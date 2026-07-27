/**
 * caffeine-clock page behaviour.
 *
 * Turns CaffeineChart.geometry output into SVG markup and wires the controls. All arithmetic
 * lives in model.js, all drawing geometry in chart.js, so this file holds no equations.
 *
 * Failure handling: window.onerror sets data-render="error: ..." on the root element and shows
 * a red banner. A successful render sets data-render="ok". Those two states are distinct and
 * observable from outside, which is what scripts/verify.sh checks with a real headless browser.
 * A page that throws on every frame while looking plausible is a documented way to ship a
 * broken chart, so "it rendered" is an assertion here rather than an assumption.
 */
(function () {
  'use strict';

  var M = window.CaffeineModel;
  var C = window.CaffeineChart;
  var root = document.documentElement;

  function reportError(where, err) {
    var msg = where + ': ' + (err && err.message ? err.message : String(err));
    root.setAttribute('data-render', 'error: ' + msg);
    var box = document.getElementById('render-error');
    if (box) {
      box.textContent = 'This page failed to render and is showing nothing rather than ' +
        'something wrong.\n\n' + msg + (err && err.stack ? '\n\n' + err.stack : '');
    }
    if (window.console) window.console.error(msg, err);
  }

  window.addEventListener('error', function (e) {
    reportError('uncaught', e.error || e.message);
  });
  window.addEventListener('unhandledrejection', function (e) {
    reportError('unhandled rejection', e.reason);
  });

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------

  var state = {
    wakeHour: 7,
    bedHour: 23,
    sleepHours: 8,
    thresholdMg: 50,
    halfLifeLow: M.HALF_LIFE.defaultLow,
    halfLifeHigh: M.HALF_LIFE.defaultHigh,
    tmaxHours: M.TMAX.defaultHours,
    mode: 'absorption',
    massKg: 70,
    latestDoseMg: 100,
    showPopulationBand: true,
    doses: [
      { kind: 'drink', drinkId: 'brewed-coffee', clockHour: 7.5 },
      { kind: 'drink', drinkId: 'espresso', clockHour: 13 }
    ]
  };

  var cursorHours = null;
  var renderCount = 0;

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function el(id) {
    var node = document.getElementById(id);
    if (!node) throw new Error('missing element #' + id);
    return node;
  }

  function clockToHour(v) {
    var m = /^([0-9]{1,2}):([0-9]{2})$/.exec(String(v));
    if (!m) throw new Error('not a clock time: ' + v);
    return parseInt(m[1], 10) + parseInt(m[2], 10) / 60;
  }

  function hourToClock(h) {
    return M.formatHour(h);
  }

  function mg(x) { return x.toFixed(x < 10 ? 1 : 0) + ' mg'; }

  function interval(lo, hi, unit) {
    var u = unit === undefined ? ' mg' : unit;
    var dp = hi < 10 ? 1 : 0;
    return lo.toFixed(dp) + ' to ' + hi.toFixed(dp) + u;
  }

  /** A dose entry in state to the shape buildScenario wants. */
  function resolveDose(d) {
    if (d.kind === 'drink') {
      var drink = M.drinkById(d.drinkId);
      if (!drink) throw new Error('unknown drink id in state: ' + d.drinkId);
      return {
        label: drink.label, mgLow: drink.lowMg, mgHigh: drink.highMg, clockHour: d.clockHour
      };
    }
    if (d.kind === 'exact') {
      return { label: d.mg + ' mg', mgLow: d.mg, mgHigh: d.mg, clockHour: d.clockHour };
    }
    throw new Error('unknown dose kind: ' + d.kind);
  }

  // ---------------------------------------------------------------------------
  // SVG assembly
  // ---------------------------------------------------------------------------

  /**
   * Hatch and cross-hatch pattern defs. Each band gets its own angle, so the chart still
   * separates its regions in greyscale or for a reader who cannot separate the hues.
   * `prefix` keeps ids unique between the chart and the legend swatches, because a pattern
   * cannot be referenced across separate svg elements.
   */
  function hatchDefs(prefix) {
    return '' +
      '<defs>' +
      '<pattern id="' + prefix + '-hatch-caffeine" width="7" height="7" ' +
        'patternTransform="rotate(45)" patternUnits="userSpaceOnUse">' +
        '<line x1="0" y1="0" x2="0" y2="7" stroke="var(--caffeine)" stroke-width="2.2"/>' +
      '</pattern>' +
      '<pattern id="' + prefix + '-hatch-felt" width="7" height="7" ' +
        'patternTransform="rotate(-45)" patternUnits="userSpaceOnUse">' +
        '<line x1="0" y1="0" x2="0" y2="7" stroke="var(--felt)" stroke-width="2"/>' +
      '</pattern>' +
      '<pattern id="' + prefix + '-hatch-debt" width="4" height="4" ' +
        'patternUnits="userSpaceOnUse">' +
        '<circle cx="1.4" cy="1.4" r="1.3" fill="var(--debt)"/>' +
      '</pattern>' +
      '<pattern id="' + prefix + '-hatch-sleep" width="8" height="8" ' +
        'patternTransform="rotate(90)" patternUnits="userSpaceOnUse">' +
        '<rect width="8" height="8" fill="var(--sleep)"/>' +
        '<line x1="0" y1="0" x2="0" y2="8" stroke="var(--rule)" stroke-width="1"/>' +
      '</pattern>' +
      '</defs>';
  }

  function svgLine(x1, y1, x2, y2, cls) {
    return '<line class="' + cls + '" x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 +
      '" y2="' + y2 + '"/>';
  }

  function svgText(x, y, cls, text, anchor) {
    return '<text class="' + cls + '" x="' + x + '" y="' + y + '"' +
      (anchor ? ' text-anchor="' + anchor + '"' : '') + '>' + esc(text) + '</text>';
  }

  function buildSvg(geo, scenario) {
    var s = '';
    s += hatchDefs('chart');

    // Sleep window behind everything, on all three panels.
    geo.panels.forEach(function (p) {
      geo.sleepRects.forEach(function (r) {
        s += '<rect class="sleep-rect" x="' + r.x + '" y="' + p.top + '" width="' + r.w +
          '" height="' + (p.bottom - p.top) + '" fill="url(#chart-hatch-sleep)"/>';
      });
    });
    if (geo.sleepRects.length) {
      s += svgText(geo.sleepRects[0].x + 5, geo.panels[0].top + 14, 'sleep-label', 'asleep');
    }

    geo.panels.forEach(function (p) {
      // Titles.
      s += svgText(geo.plotLeft, p.top - 14, 'panel-title', p.title);
      s += svgText(geo.plotRight, p.top - 14, 'panel-unit', p.unit, 'end');

      // Horizontal gridlines and y ticks.
      p.yTicks.forEach(function (t) {
        s += svgLine(geo.plotLeft, t.y, geo.plotRight, t.y, 'grid-line');
        s += svgText(geo.plotLeft - 8, t.y + 4, 'tick-label', t.label, 'end');
      });

      // Vertical gridlines from the shared time axis.
      geo.xTicks.forEach(function (t) {
        s += svgLine(t.x, p.top, t.x, p.bottom, 'grid-line');
      });

      // Bedtime marker on every panel.
      s += svgLine(geo.bedX, p.top, geo.bedX, p.bottom, 'bed-line');

      s += svgLine(geo.plotLeft, p.bottom, geo.plotRight, p.bottom, 'axis-line');
      s += svgLine(geo.plotLeft, p.top, geo.plotLeft, p.bottom, 'axis-line');
    });

    var p1 = geo.panels[0];
    if (p1.populationBand) {
      s += '<path class="pop-fill" d="' + p1.populationBand + '"/>';
      s += svgText(geo.plotRight + 6, p1.top + 12, 'series-label', 'population band');
    }
    s += '<path class="band-fill" d="' + p1.band + '" fill="url(#chart-hatch-caffeine)"/>';
    s += '<path class="mid-line" d="' + p1.midLine + '"/>';
    if (p1.thresholdY !== null) {
      s += svgLine(geo.plotLeft, p1.thresholdY, geo.plotRight, p1.thresholdY, 'threshold-line');
      s += svgText(geo.plotRight + 6, p1.thresholdY + 4, 'series-label',
        'threshold ' + state.thresholdMg + ' mg');
    }
    s += svgText(geo.plotRight + 6, p1.top + 30, 'series-label',
      'band ' + state.halfLifeLow + ' to ' + state.halfLifeHigh + ' h');
    p1.doses.forEach(function (d) {
      s += '<polygon class="dose-mark" points="' +
        (d.x - 5) + ',' + (p1.bottom + 10) + ' ' +
        (d.x + 5) + ',' + (p1.bottom + 10) + ' ' +
        d.x + ',' + (p1.bottom + 2) + '"/>';
    });

    var p2 = geo.panels[1];
    s += '<path class="debt-fill" d="' + p2.debtBand + '" fill="url(#chart-hatch-debt)"/>';
    s += '<path class="felt-fill" d="' + p2.feltBand + '" fill="url(#chart-hatch-felt)"/>';
    s += '<path class="felt-line" d="' + p2.feltMidLine + '"/>';
    s += '<path class="true-line" d="' + p2.trueLine + '"/>';
    s += svgText(geo.plotRight + 6, p2.top + 12, 'series-label', 'true process S');
    s += svgText(geo.plotRight + 6, p2.top + 28, 'series-label', 'hidden, at least');
    s += svgText(geo.plotRight + 6, p2.top + 44, 'series-label', 'what you feel');

    var p3 = geo.panels[2];
    s += svgLine(geo.plotLeft, p3.zeroY, geo.plotRight, p3.zeroY, 'axis-line');
    s += '<path class="c-line" d="' + p3.line + '"/>';
    s += svgText(geo.plotRight + 6, p3.top + 12, 'series-label', 'process C');

    // Shared time axis at the bottom.
    var axisY = geo.panels[geo.panels.length - 1].bottom;
    geo.xTicks.forEach(function (t) {
      s += svgLine(t.x, axisY, t.x, axisY + 5, 'tick-line');
      s += svgText(t.x, axisY + 18, 'tick-label', t.label, 'middle');
    });
    s += svgText((geo.plotLeft + geo.plotRight) / 2, axisY + 34, 'tick-label',
      'clock time, one shared axis for all three panels', 'middle');
    s += '<polygon class="bed-mark" points="' +
      (geo.bedX - 5) + ',' + (axisY + 8) + ' ' + (geo.bedX + 5) + ',' + (axisY + 8) + ' ' +
      geo.bedX + ',' + axisY + '"/>';

    // Hover cursor.
    if (cursorHours !== null) {
      var cx = geo.plotLeft + (cursorHours / geo.spanHours) * (geo.plotRight - geo.plotLeft);
      s += svgLine(cx, geo.panels[0].top, cx, axisY, 'cursor-line');
    }
    return s;
  }

  function swatch(kind) {
    var defs = hatchDefs('sw' + kind.replace(/[^a-z]/g, ''));
    var inner;
    if (kind === 'caffeine-band') {
      inner = '<rect x="0.5" y="1.5" width="27" height="11" ' +
        'fill="url(#swcaffeineband-hatch-caffeine)" stroke="var(--caffeine)"/>';
    } else if (kind === 'population') {
      inner = '<rect x="0.5" y="1.5" width="27" height="11" fill="none" ' +
        'stroke="var(--population)" stroke-dasharray="2 3"/>';
    } else if (kind === 'mid') {
      inner = '<line x1="0" y1="7" x2="28" y2="7" stroke="var(--caffeine)" ' +
        'stroke-width="1.6" stroke-dasharray="7 4"/>';
    } else if (kind === 'threshold') {
      inner = '<line x1="0" y1="7" x2="28" y2="7" stroke="var(--threshold)" ' +
        'stroke-width="1.5" stroke-dasharray="1 4"/>';
    } else if (kind === 'true') {
      inner = '<line x1="0" y1="7" x2="28" y2="7" stroke="var(--true-s)" stroke-width="2.2"/>';
    } else if (kind === 'felt') {
      inner = '<rect x="0.5" y="1.5" width="27" height="11" ' +
        'fill="url(#swfelt-hatch-felt)" stroke="var(--felt)"/>';
    } else if (kind === 'debt') {
      inner = '<rect x="0.5" y="1.5" width="27" height="11" ' +
        'fill="url(#swdebt-hatch-debt)" stroke="var(--rule)"/>';
    } else if (kind === 'circadian') {
      inner = '<line x1="0" y1="7" x2="28" y2="7" stroke="var(--circadian)" ' +
        'stroke-width="2" stroke-dasharray="9 3 2 3"/>';
    } else if (kind === 'sleep') {
      inner = '<rect x="0.5" y="1.5" width="27" height="11" ' +
        'fill="url(#swsleep-hatch-sleep)" stroke="var(--rule)"/>';
    } else if (kind === 'dose') {
      inner = '<polygon points="9,12 19,12 14,3" fill="var(--caffeine)"/>';
    } else {
      throw new Error('unknown swatch kind: ' + kind);
    }
    return '<svg width="28" height="14" viewBox="0 0 28 14" aria-hidden="true">' +
      defs + inner + '</svg>';
  }

  var LEGEND = [
    ['caffeine-band', 'caffeine, half-life band (diagonal hatch)'],
    ['mid', 'midpoint half-life, drawn as a reference only'],
    ['population', 'wider population band, 2 to 10 h (dotted outline)'],
    ['threshold', 'your chosen threshold (fine dots)'],
    ['dose', 'a dose (triangle under the caffeine panel)'],
    ['true', 'true process S (thick solid)'],
    ['felt', 'what process S feels like (opposite hatch)'],
    ['debt', 'sleep pressure hidden by caffeine, at its narrowest (dotted fill)'],
    ['circadian', 'process C (dash dot)'],
    ['sleep', 'the sleep window (vertical rules)']
  ];

  // ---------------------------------------------------------------------------
  // Readout
  // ---------------------------------------------------------------------------

  function stat(k, v, n) {
    return '<div class="stat"><span class="k">' + esc(k) + '</span>' +
      '<span class="v">' + esc(v) + '</span>' +
      (n ? '<span class="n">' + esc(n) + '</span>' : '') + '</div>';
  }

  function buildReadout(scenario) {
    var b = scenario.atBedtime, pop = scenario.atBedtimePopulation;
    var ratio = b.low > 0 ? (b.high / b.low).toFixed(1) + 'x' : 'undefined';
    var out = '';
    out += stat('caffeine at ' + hourToClock(scenario.bedHour) + ', half-life ' +
      state.halfLifeLow + ' to ' + state.halfLifeHigh + ' h',
      interval(b.low, b.high),
      'the top of the interval is ' + ratio + ' the bottom');
    out += stat('the same figure across the population band (2 to 10 h)',
      interval(pop.low, pop.high),
      'this is the honest width if you know nothing about your own metabolism');
    out += stat('as a plasma level at ' + state.massKg + ' kg',
      interval(M.plasmaConcentration(b.low, state.massKg),
        M.plasmaConcentration(b.high, state.massKg), ' mg/L'),
      'volume of distribution taken as ' + M.VD.litresPerKg + ' L/kg, itself uncertain');
    out += stat('peak of the band',
      mg(scenario.peak.high) + ' at ' + hourToClock(scenario.startHour + scenario.peak.hours),
      'the slow-clearance edge of the band');
    out += stat('true sleep pressure at bedtime',
      scenario.sAtBedtime.toFixed(3),
      'caffeine does not change this number at all');
    out += stat('what that pressure feels like',
      scenario.feltAtBedtime.low.toFixed(3) + ' to ' + scenario.feltAtBedtime.high.toFixed(3),
      'hidden: ' + (scenario.sAtBedtime - scenario.feltAtBedtime.high).toFixed(3) + ' to ' +
      (scenario.sAtBedtime - scenario.feltAtBedtime.low).toFixed(3) +
      ' units, from an unfitted mapping');

    var latest = M.latestDoseTimeBand({
      doses: scenario.doses, thresholdMg: state.thresholdMg, doseMg: state.latestDoseMg,
      bedOffset: scenario.bedOffset, sleepHours: state.sleepHours,
      pkOptions: scenario.pkOptions, stepMinutes: 2,
      halfLifeLow: state.halfLifeLow, halfLifeHigh: state.halfLifeHigh
    });
    var latestText, latestNote;
    if (latest.ok) {
      latestText = hourToClock(scenario.startHour + latest.conservative.hoursFromStart) +
        ' to ' + hourToClock(scenario.startHour + latest.optimistic.hoursFromStart);
      latestNote = 'the earlier time assumes a ' + state.halfLifeHigh +
        ' h half-life. Act on that one.';
    } else {
      latestText = 'no time works';
      latestNote = (latest.conservative.reason || latest.optimistic.reason || '');
    }
    out += stat('latest time for another ' + mg(state.latestDoseMg) + ', staying under ' +
      mg(state.thresholdMg) + ' all night', latestText, latestNote);

    if (scenario.crash.ok) {
      out += stat('worst unmasking while awake',
        hourToClock(scenario.startHour + scenario.crash.hours),
        'felt pressure rising ' + scenario.crash.feltRisePerHour.toFixed(4) +
        '/h while true pressure rose ' + scenario.crash.trueRisePerHour.toFixed(4) + '/h');
    } else {
      out += stat('worst unmasking while awake', 'not available', scenario.crash.reason);
    }
    return out;
  }

  function buildCursorReadout(scenario) {
    if (cursorHours === null) {
      return '<small>Point at the chart, or focus it and use the left and right arrow keys, ' +
        'for the interval at one moment.</small>';
    }
    var band = M.caffeineBandAt(scenario.doses, cursorHours,
      state.halfLifeLow, state.halfLifeHigh, scenario.pkOptions);
    var pop = M.caffeineBandAt(scenario.doses, cursorHours,
      M.HALF_LIFE.populationLow, M.HALF_LIFE.populationHigh, scenario.pkOptions);
    var trueS = M.interpolate(scenario.grid, scenario.processS.values, cursorHours);
    var feltLo = M.interpolate(scenario.grid, scenario.felt.low, cursorHours);
    var feltHi = M.interpolate(scenario.grid, scenario.felt.high, cursorHours);
    var c = M.interpolate(scenario.grid, scenario.processC, cursorHours);
    return '<strong>' + esc(hourToClock(scenario.startHour + cursorHours)) + '</strong>' +
      ' &nbsp; caffeine ' + esc(interval(band.low, band.high)) +
      ' &nbsp;(population ' + esc(interval(pop.low, pop.high)) + ')' +
      ' &nbsp; true S ' + trueS.toFixed(3) +
      ' &nbsp; felt S ' + feltLo.toFixed(3) + ' to ' + feltHi.toFixed(3) +
      ' &nbsp; process C ' + (c >= 0 ? '+' : '') + c.toFixed(2);
  }

  // ---------------------------------------------------------------------------
  // Reference sections, rendered from the model so there is one source of truth
  // ---------------------------------------------------------------------------

  function citeLinks(keys) {
    return (keys || []).map(function (k) {
      var c = M.CITATIONS[k];
      if (!c) throw new Error('unresolved citation key: ' + k);
      return c.url
        ? '<a href="' + esc(c.url) + '">' + esc(k) + '</a>'
        : esc(k);
    }).join(', ');
  }

  function buildDrinkTable() {
    var rows = M.DRINKS.map(function (d) {
      return '<tr><td>' + esc(d.label) + '<br><small>' + esc(d.serving) + '</small></td>' +
        '<td class="num">' + d.lowMg + ' to ' + d.highMg + '</td>' +
        '<td>' + esc(d.note) + '</td>' +
        '<td class="cite">' + citeLinks((d.cite || []).concat(d.wideCite || [])) + '</td></tr>';
    }).join('');
    return '<table><thead><tr><th>Drink</th><th class="num">mg</th><th>Note</th>' +
      '<th>Source</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function buildModifierTable() {
    var rows = M.HALF_LIFE_MODIFIERS.map(function (m) {
      return '<tr><td>' + esc(m.factor) + '</td><td>' + esc(m.direction) + '</td>' +
        '<td>' + esc(m.uncertainty) + '</td>' +
        '<td class="cite">' + citeLinks(m.cite) + '</td></tr>';
    }).join('');
    return '<table><thead><tr><th>Factor</th><th>Reported direction</th>' +
      '<th>How sure</th><th>Source</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function buildFindings() {
    return '<ul class="tight">' + M.FINDINGS.map(function (f) {
      return '<li>' + esc(f.claim) + ' <span class="cite">[' + citeLinks(f.cite) + ']</span>' +
        '<br><small>' + esc(f.caveat) + '</small></li>';
    }).join('') + '</ul>';
  }

  function buildSources() {
    return '<ol class="sources">' + M.citedKeys().map(function (k) {
      var c = M.CITATIONS[k];
      return '<li><span class="mono">' + esc(k) + '</span> ' + esc(c.text) +
        (c.url ? ' <a href="' + esc(c.url) + '">link</a>' : '') + '</li>';
    }).join('') + '</ol>';
  }

  function buildParameterTable() {
    var rows = [
      ['Elimination half-life band', state.halfLifeLow + ' to ' + state.halfLifeHigh + ' h',
        M.HALF_LIFE.caveat, M.HALF_LIFE.cite],
      ['Population half-life band',
        M.HALF_LIFE.populationLow + ' to ' + M.HALF_LIFE.populationHigh + ' h',
        'The spread of individual values reported across studies in healthy adults.',
        M.HALF_LIFE.cite],
      ['Time to peak (tmax)', state.tmaxHours + ' h', M.TMAX.caveat, M.TMAX.cite],
      ['Volume of distribution', M.VD.litresPerKg + ' L/kg', M.VD.caveat, M.VD.cite],
      ['Share of clearance via CYP1A2', M.CYP1A2_SHARE.percent + ' percent',
        M.CYP1A2_SHARE.note, M.CYP1A2_SHARE.cite],
      ['Process S time constants',
        'rise ' + M.PROCESS_S.tauRiseHours + ' h, fall ' + M.PROCESS_S.tauFallHours + ' h',
        M.PROCESS_S.caveat, M.PROCESS_S.cite],
      ['Process C', M.PROCESS_C.periodHours + ' h period, trough ' +
        M.PROCESS_C.troughHoursBeforeWake + ' h before wake', M.PROCESS_C.caveat,
        M.PROCESS_C.cite],
      ['Masking of process S by caffeine',
        'Emax ' + M.MASKING.emaxLow + ' to ' + M.MASKING.emaxHigh + ', EC50 ' +
        M.MASKING.ec50Low + ' to ' + M.MASKING.ec50High + ' mg',
        M.MASKING.caveat, M.MASKING.cite]
    ];
    return '<table><thead><tr><th>Parameter</th><th>Value used</th>' +
      '<th>What is uncertain about it</th><th>Source</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + esc(r[0]) + '</td><td class="mono">' + esc(r[1]) + '</td>' +
          '<td>' + esc(r[2]) + '</td><td class="cite">' + citeLinks(r[3]) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  // ---------------------------------------------------------------------------
  // Controls
  // ---------------------------------------------------------------------------

  function buildDoseControls() {
    var options = M.DRINKS.map(function (d) {
      return '<option value="' + esc(d.id) + '">' + esc(d.label) + ' (' + d.lowMg +
        ' to ' + d.highMg + ' mg)</option>';
    }).join('');
    return state.doses.map(function (d, i) {
      var isDrink = d.kind === 'drink';
      return '<div class="dose-row">' +
        '<div class="field"><label for="dose-time-' + i + '">time</label>' +
        '<input id="dose-time-' + i + '" type="time" data-dose="' + i + '" data-role="time" ' +
        'value="' + esc(hourToClock(d.clockHour)) + '"></div>' +
        '<div class="field"><label for="dose-kind-' + i + '">what</label>' +
        '<select id="dose-kind-' + i + '" data-dose="' + i + '" data-role="kind">' +
        '<option value="drink"' + (isDrink ? ' selected' : '') + '>a drink from the table</option>' +
        '<option value="exact"' + (isDrink ? '' : ' selected') + '>an exact mg figure</option>' +
        '</select></div>' +
        (isDrink
          ? '<div class="field"><label for="dose-drink-' + i + '">drink</label>' +
            '<select id="dose-drink-' + i + '" data-dose="' + i + '" data-role="drink">' +
            options.replace('value="' + esc(d.drinkId) + '"',
              'value="' + esc(d.drinkId) + '" selected') +
            '</select></div>'
          : '<div class="field"><label for="dose-mg-' + i + '">mg</label>' +
            '<input id="dose-mg-' + i + '" type="number" min="0" max="2000" step="5" ' +
            'data-dose="' + i + '" data-role="mg" value="' + (d.mg === undefined ? 100 : d.mg) +
            '"></div>') +
        '<button type="button" data-dose="' + i + '" data-role="remove">remove</button>' +
        '</div>';
    }).join('');
  }

  function readControls() {
    state.wakeHour = clockToHour(el('wake').value);
    state.bedHour = clockToHour(el('bed').value);
    state.sleepHours = Number(el('sleep').value);
    state.thresholdMg = Number(el('threshold').value);
    state.latestDoseMg = Number(el('latest').value);
    state.massKg = Number(el('mass').value);
    state.tmaxHours = Number(el('tmax').value);
    state.mode = el('mode').value;
    state.halfLifeLow = Number(el('hl-low').value);
    state.halfLifeHigh = Number(el('hl-high').value);
    state.showPopulationBand = el('show-pop').checked;

    // Validate rather than silently repairing, so a nonsense input is visible.
    var problems = [];
    if (!(state.halfLifeHigh >= state.halfLifeLow)) {
      problems.push('the half-life band runs backwards (' + state.halfLifeLow + ' to ' +
        state.halfLifeHigh + ' h)');
    }
    if (!(state.halfLifeLow >= M.HALF_LIFE.hardMin)) {
      problems.push('the low half-life is below ' + M.HALF_LIFE.hardMin + ' h');
    }
    if (!(state.halfLifeHigh <= M.HALF_LIFE.hardMax)) {
      problems.push('the high half-life is above ' + M.HALF_LIFE.hardMax + ' h');
    }
    if (!(state.tmaxHours > 0)) problems.push('tmax must be above zero');
    if (!(state.sleepHours > 0)) problems.push('the sleep window must be above zero');
    if (!(state.massKg > 0)) problems.push('body mass must be above zero');
    if (state.mode === 'absorption' && Math.LN2 / state.halfLifeLow >= 1 / state.tmaxHours) {
      problems.push('a ' + state.halfLifeLow + ' h half-life cannot peak as late as ' +
        state.tmaxHours + ' h. Lower tmax or raise the low half-life.');
    }
    return problems;
  }

  function wireControls() {
    ['wake', 'bed', 'sleep', 'threshold', 'latest', 'mass', 'tmax', 'mode',
      'hl-low', 'hl-high', 'show-pop'].forEach(function (id) {
      el(id).addEventListener('input', render);
      el(id).addEventListener('change', render);
    });

    el('hl-preset').addEventListener('change', function () {
      var v = this.value;
      if (v === 'default') { el('hl-low').value = 3; el('hl-high').value = 7; }
      else if (v === 'population') { el('hl-low').value = 2; el('hl-high').value = 10; }
      else if (v === 'smoker') { el('hl-low').value = 1.5; el('hl-high').value = 4; }
      else if (v === 'contraceptive') { el('hl-low').value = 6; el('hl-high').value = 14; }
      if (v !== 'custom') render();
    });

    el('add-dose').addEventListener('click', function () {
      state.doses.push({ kind: 'exact', mg: 100, clockHour: 15 });
      renderDoses();
      render();
    });

    el('doses').addEventListener('input', onDoseEvent);
    el('doses').addEventListener('change', onDoseEvent);
    el('doses').addEventListener('click', function (e) {
      var t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-role') === 'remove') {
        state.doses.splice(Number(t.getAttribute('data-dose')), 1);
        renderDoses();
        render();
      }
    });

    ['auto', 'light', 'dark'].forEach(function (mode) {
      el('theme-' + mode).addEventListener('click', function () {
        if (mode === 'auto') root.removeAttribute('data-theme');
        else root.setAttribute('data-theme', mode);
        ['auto', 'light', 'dark'].forEach(function (m) {
          el('theme-' + m).setAttribute('aria-pressed', String(m === mode));
        });
      });
    });

    var wrap = el('chart-wrap');
    wrap.addEventListener('pointermove', function (e) {
      var svg = document.getElementById('chart');
      if (!svg) return;
      var box = svg.getBoundingClientRect();
      var vbWidth = C.DEFAULT_LAYOUT.width;
      var px = (e.clientX - box.left) * (vbWidth / box.width);
      cursorHours = lastGeometry ? lastGeometry.xToHours(px) : null;
      render();
    });
    wrap.addEventListener('pointerleave', function () { cursorHours = null; render(); });
    wrap.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      var step = e.shiftKey ? 1 : 5 / 60;
      if (cursorHours === null) cursorHours = 8;
      cursorHours += (e.key === 'ArrowRight' ? step : -step);
      cursorHours = Math.max(0, Math.min(24, cursorHours));
      render();
    });
  }

  function onDoseEvent(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var idx = t.getAttribute('data-dose');
    if (idx === null) return;
    var d = state.doses[Number(idx)];
    if (!d) return;
    var role = t.getAttribute('data-role');
    if (role === 'time') d.clockHour = clockToHour(t.value);
    else if (role === 'mg') d.mg = Number(t.value);
    else if (role === 'drink') d.drinkId = t.value;
    else if (role === 'kind') {
      d.kind = t.value;
      if (d.kind === 'drink' && !d.drinkId) d.drinkId = 'brewed-coffee';
      if (d.kind === 'exact' && d.mg === undefined) d.mg = 100;
      renderDoses();
    }
    render();
  }

  function renderDoses() {
    el('doses').innerHTML = buildDoseControls();
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  var lastGeometry = null;

  function render() {
    try {
      var problems = readControls();
      var box = el('input-problems');
      if (problems.length) {
        box.innerHTML = '<div class="notice"><strong>These inputs cannot be modelled:</strong> ' +
          esc(problems.join('; ')) + '. The chart below is from the last usable settings.</div>';
        root.setAttribute('data-render', 'ok-with-input-problems');
        return;
      }
      box.innerHTML = '';

      var scenario = M.buildScenario({
        wakeHour: state.wakeHour, bedHour: state.bedHour, mode: state.mode,
        tmaxHours: state.tmaxHours, halfLifeLow: state.halfLifeLow,
        halfLifeHigh: state.halfLifeHigh, doses: state.doses.map(resolveDose)
      });
      var geo = C.geometry(scenario, {
        thresholdMg: state.thresholdMg,
        showPopulationBand: state.showPopulationBand
      });
      lastGeometry = geo;

      var svg = el('chart');
      svg.setAttribute('viewBox', '0 0 ' + geo.width + ' ' + geo.height);
      svg.innerHTML = buildSvg(geo, scenario);

      el('readout').innerHTML = buildReadout(scenario);
      el('cursor-readout').innerHTML = buildCursorReadout(scenario);
      el('chart-summary').textContent =
        'Three stacked panels sharing one time axis from ' +
        hourToClock(scenario.startHour) + ' to ' + hourToClock(scenario.startHour) +
        ' the next day. Top panel: caffeine in the body in mg, drawn as a band spanning a ' +
        state.halfLifeLow + ' to ' + state.halfLifeHigh + ' hour half-life, reaching ' +
        interval(scenario.atBedtime.low, scenario.atBedtime.high) + ' at bedtime. ' +
        'Middle panel: process S sleep pressure, with the true curve at ' +
        scenario.sAtBedtime.toFixed(2) + ' at bedtime and the felt curve lower by ' +
        (scenario.sAtBedtime - scenario.feltAtBedtime.mid).toFixed(2) +
        ' units because caffeine is masking it. Bottom panel: the circadian process C.';

      renderCount += 1;
      root.setAttribute('data-render', 'ok');
      root.setAttribute('data-render-count', String(renderCount));
    } catch (err) {
      reportError('render', err);
    }
  }

  function boot() {
    try {
      el('legend').innerHTML = LEGEND.map(function (pair) {
        return '<span class="legend-item">' + swatch(pair[0]) + '<span>' + esc(pair[1]) +
          '</span></span>';
      }).join('');
      el('parameters').innerHTML = buildParameterTable();
      el('modifiers').innerHTML = buildModifierTable();
      el('drinks').innerHTML = buildDrinkTable();
      el('findings').innerHTML = buildFindings();
      el('sources').innerHTML = buildSources();
      el('citation-count').textContent = String(M.citedKeys().length);
      renderDoses();
      wireControls();
      render();
    } catch (err) {
      reportError('boot', err);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}());

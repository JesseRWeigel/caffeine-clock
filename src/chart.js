/**
 * caffeine-clock chart geometry.
 *
 * Pure functions from a scenario to SVG path strings and tick positions. No DOM, no globals,
 * loadable in Node so the drawing maths can be tested without a browser. src/page.js does
 * nothing but turn this output into elements and attach event handlers.
 *
 * Two rules are enforced here rather than left to the page:
 *
 *   1. THREE STACKED PANELS, ONE SHARED TIME AXIS, NEVER A SECOND Y AXIS. Milligrams of
 *      caffeine, process S in arbitrary units and process C in arbitrary units are three
 *      incommensurable quantities. Drawing two of them against opposing y axes lets the
 *      author choose the visual relationship between them by picking scales, which is a way
 *      of asserting a correlation without measuring one. Small multiples on a shared x axis
 *      say only what the data says.
 *
 *   2. EVERY SERIES CARRIES A NON-COLOUR ENCODING. Each band gets an SVG hatch pattern at its
 *      own angle, each line a distinct dash pattern, each marker its own shape, and every
 *      series a text label placed next to it. The page stays readable in greyscale and for a
 *      reader who cannot separate the hues.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CaffeineChart = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULT_LAYOUT = {
    width: 960,
    marginLeft: 66,
    marginRight: 132,
    marginTop: 30,
    panelGap: 52,
    panelHeights: [246, 176, 104],
    marginBottom: 44
  };

  function requireFiniteArray(name, arr) {
    if (!Array.isArray(arr)) throw new TypeError(name + ' must be an array');
    for (var i = 0; i < arr.length; i++) {
      if (typeof arr[i] !== 'number' || !isFinite(arr[i])) {
        throw new RangeError(name + '[' + i + '] is not a finite number: ' + arr[i]);
      }
    }
    return arr;
  }

  /**
   * Round tick steps in the 1 / 2 / 5 / 10 family covering [min, max].
   * Always returns at least two ticks, so an axis is never drawn bare.
   */
  function niceTicks(min, max, target) {
    if (!(max > min)) max = min + 1;
    var n = target || 5;
    var raw = (max - min) / n;
    var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var norm = raw / mag;
    var step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
    var first = Math.ceil(min / step) * step;
    var ticks = [];
    for (var v = first; v <= max + step * 1e-9; v += step) {
      ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    }
    if (ticks.length < 2) ticks = [min, max];
    return ticks;
  }

  function scale(d0, d1, r0, r1) {
    var span = d1 - d0;
    return function (v) { return span === 0 ? r0 : r0 + (v - d0) * (r1 - r0) / span; };
  }

  function num(x) {
    // 2 decimal places is under a tenth of a pixel and keeps the generated file small.
    return (Math.round(x * 100) / 100).toString();
  }

  /** Polyline through (grid[i], values[i]). */
  function linePath(grid, values, sx, sy) {
    if (grid.length !== values.length) throw new RangeError('linePath: length mismatch');
    requireFiniteArray('values', values);
    var d = '';
    for (var i = 0; i < grid.length; i++) {
      d += (i === 0 ? 'M' : 'L') + num(sx(grid[i])) + ' ' + num(sy(values[i]));
    }
    return d;
  }

  /** Closed polygon between a low and a high series: the uncertainty band itself. */
  function bandPath(grid, low, high, sx, sy) {
    if (grid.length !== low.length || grid.length !== high.length) {
      throw new RangeError('bandPath: length mismatch');
    }
    requireFiniteArray('low', low);
    requireFiniteArray('high', high);
    for (var k = 0; k < low.length; k++) {
      if (low[k] > high[k] + 1e-9) {
        throw new RangeError('bandPath: the band is inverted at index ' + k +
          ' (low ' + low[k] + ' above high ' + high[k] + '), which would draw a lie');
      }
    }
    var d = '';
    for (var i = 0; i < grid.length; i++) {
      d += (i === 0 ? 'M' : 'L') + num(sx(grid[i])) + ' ' + num(sy(high[i]));
    }
    for (var j = grid.length - 1; j >= 0; j--) {
      d += 'L' + num(sx(grid[j])) + ' ' + num(sy(low[j]));
    }
    return d + 'Z';
  }

  function hoursToClock(startHour, hoursFromStart) {
    var h = ((startHour + hoursFromStart) % 24 + 24) % 24;
    var hh = Math.floor(h + 1e-9);
    var mm = Math.round((h - hh) * 60);
    if (mm === 60) { mm = 0; hh = (hh + 1) % 24; }
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }

  /**
   * Everything the page draws, as numbers and path strings.
   *
   * opts: { thresholdMg, layout, showPopulationBand }
   */
  function geometry(scenario, opts) {
    if (!scenario || !scenario.grid) throw new TypeError('geometry needs a built scenario');
    var o = opts || {};
    var L = {};
    var key;
    for (key in DEFAULT_LAYOUT) if (Object.prototype.hasOwnProperty.call(DEFAULT_LAYOUT, key)) {
      L[key] = DEFAULT_LAYOUT[key];
    }
    if (o.layout) for (key in o.layout) if (Object.prototype.hasOwnProperty.call(o.layout, key)) {
      L[key] = o.layout[key];
    }

    var showPop = o.showPopulationBand !== false;
    var grid = scenario.grid;
    var span = grid[grid.length - 1];
    var plotLeft = L.marginLeft;
    var plotRight = L.width - L.marginRight;
    var sx = scale(0, span, plotLeft, plotRight);

    var tops = [];
    var y = L.marginTop;
    for (var p = 0; p < L.panelHeights.length; p++) {
      tops.push(y);
      y += L.panelHeights[p] + L.panelGap;
    }
    var height = y - L.panelGap + L.marginBottom;

    // Shared x axis, one tick every two hours of the 24 hour window.
    var xTicks = [];
    for (var t = 0; t <= span + 1e-9; t += 2) {
      xTicks.push({ hours: t, x: sx(t), label: hoursToClock(scenario.startHour, t) });
    }

    // Sleep window, drawn on every panel so the shared axis is legible.
    var sleepSpans = [];
    var inSleep = false, spanStart = 0;
    for (var g = 0; g < grid.length; g++) {
      var asleep = scenario.awake ? !scenario.awake[g] : false;
      if (asleep && !inSleep) { inSleep = true; spanStart = grid[g]; }
      if (!asleep && inSleep) { inSleep = false; sleepSpans.push([spanStart, grid[g]]); }
    }
    if (inSleep) sleepSpans.push([spanStart, grid[grid.length - 1]]);

    // ---- panel 1: caffeine in mg ----
    var caffeineMax = 0;
    var hiSeries = showPop ? scenario.populationBand.high : scenario.band.high;
    for (var i = 0; i < hiSeries.length; i++) if (hiSeries[i] > caffeineMax) caffeineMax = hiSeries[i];
    if (o.thresholdMg !== undefined && o.thresholdMg > caffeineMax) caffeineMax = o.thresholdMg;
    if (caffeineMax <= 0) caffeineMax = 10;
    var mgTicks = niceTicks(0, caffeineMax * 1.08, 5);
    var mgTop = Math.max(mgTicks[mgTicks.length - 1], caffeineMax * 1.02);
    var syMg = scale(0, mgTop, tops[0] + L.panelHeights[0], tops[0]);

    var panel1 = {
      id: 'caffeine',
      title: 'Caffeine in the body',
      unit: 'mg',
      top: tops[0],
      bottom: tops[0] + L.panelHeights[0],
      yTicks: mgTicks.map(function (v) { return { v: v, y: syMg(v), label: String(v) }; }),
      band: bandPath(grid, scenario.band.low, scenario.band.high, sx, syMg),
      populationBand: showPop
        ? bandPath(grid, scenario.populationBand.low, scenario.populationBand.high, sx, syMg)
        : null,
      midLine: linePath(grid, scenario.band.mid, sx, syMg),
      thresholdY: o.thresholdMg === undefined ? null : syMg(o.thresholdMg),
      doses: scenario.doses.map(function (d) {
        return {
          x: sx(d.hoursFromStart),
          label: d.mgLow === d.mgHigh
            ? d.mgLow + ' mg'
            : d.mgLow + ' to ' + d.mgHigh + ' mg',
          clock: hoursToClock(0, d.clockHour)
        };
      })
    };

    // ---- panel 2: process S, true and felt ----
    var syS = scale(0, 1, tops[1] + L.panelHeights[1], tops[1]);
    var panel2 = {
      id: 'process-s',
      title: 'Process S, homeostatic sleep pressure',
      unit: 'arbitrary units, 0 to 1',
      top: tops[1],
      bottom: tops[1] + L.panelHeights[1],
      yTicks: [0, 0.25, 0.5, 0.75, 1].map(function (v) {
        return { v: v, y: syS(v), label: v.toFixed(2) };
      }),
      trueLine: linePath(grid, scenario.processS.values, sx, syS),
      feltBand: bandPath(grid, scenario.felt.low, scenario.felt.high, sx, syS),
      feltMidLine: linePath(grid, scenario.felt.mid, sx, syS),
      // The hidden debt is the gap between the true curve and the top of the felt band.
      debtBand: bandPath(grid, scenario.felt.high, scenario.processS.values, sx, syS)
    };

    // ---- panel 3: process C ----
    var syC = scale(-1, 1, tops[2] + L.panelHeights[2], tops[2]);
    var panel3 = {
      id: 'process-c',
      title: 'Process C, circadian wake-promoting signal',
      unit: 'arbitrary units, first harmonic only',
      top: tops[2],
      bottom: tops[2] + L.panelHeights[2],
      yTicks: [-1, 0, 1].map(function (v) {
        return { v: v, y: syC(v), label: v === 0 ? '0' : (v > 0 ? '+1' : '-1') };
      }),
      line: linePath(grid, scenario.processC, sx, syC),
      zeroY: syC(0)
    };

    var bedX = sx(scenario.bedOffset);

    return {
      width: L.width,
      height: height,
      plotLeft: plotLeft,
      plotRight: plotRight,
      spanHours: span,
      xTicks: xTicks,
      sleepRects: sleepSpans.map(function (s) {
        return { x: sx(s[0]), w: Math.max(1, sx(s[1]) - sx(s[0])) };
      }),
      bedX: bedX,
      bedLabel: hoursToClock(0, scenario.bedHour),
      panels: [panel1, panel2, panel3],
      // Pixel-to-time inverse, for the hover readout.
      xToHours: function (px) {
        var f = (px - plotLeft) / (plotRight - plotLeft);
        return Math.max(0, Math.min(span, f * span));
      }
    };
  }

  return {
    DEFAULT_LAYOUT: DEFAULT_LAYOUT,
    niceTicks: niceTicks,
    scale: scale,
    linePath: linePath,
    bandPath: bandPath,
    hoursToClock: hoursToClock,
    geometry: geometry
  };
});

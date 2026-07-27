#!/usr/bin/env node
/**
 * caffeine-clock command line interface.
 *
 * Answers two questions and refuses to answer either with a single number:
 *
 *   1. How much caffeine will be on board at bedtime, given the doses of the day.
 *   2. How late could one more dose be taken and still stay under a threshold.
 *
 * Both answers are intervals. The half-life you cannot measure and the dose you cannot
 * measure both go in, and both come out the other side as width.
 *
 * This is a pharmacokinetic calculator. It is not medical advice, and it works from
 * population averages that may not describe you. See the README's Limitations section.
 */
'use strict';

var path = require('path');
var M = require(path.join(__dirname, 'model.js'));

var EXIT_USAGE = 2;

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

var USAGE = [
  'caffeine-clock: caffeine pharmacokinetics with an explicit uncertainty band',
  '',
  'usage: node src/cli.js [options]',
  '',
  '  --dose MG@HH:MM         a dose in mg at a clock time. Repeatable.',
  '                          A range is allowed: --dose 51-322@08:00',
  '  --drink ID@HH:MM        a dose taken from the drink table, which supplies a',
  '                          measured mg range. Repeatable. See --list-drinks.',
  '  --wake HH:MM            habitual wake time (default 07:00)',
  '  --bed HH:MM             target bedtime (default 23:00)',
  '  --sleep HOURS           length of the sleep window (default 8)',
  '  --threshold MG          the level to stay under (default 50)',
  '  --latest MG             ask for the latest time this dose could be taken',
  '  --half-life LOW-HIGH    half-life band in hours (default 3-7)',
  '  --tmax HOURS            time to peak plasma level (default 0.75)',
  '  --mode MODE             absorption (default) or instant',
  '  --mass KG               body mass, used only for the mg/L figures (default 70)',
  '  --list-drinks           print the drink table with sources and exit',
  '  --sources               print the full citation list and exit',
  '  --json                  machine-readable output',
  '  --help                  this text',
  '',
  'example:',
  '  node src/cli.js --dose 200@07:30 --drink espresso@13:00 --bed 23:00 \\',
  '                  --threshold 50 --latest 100'
].join('\n');

function fail(msg) {
  process.stderr.write('caffeine-clock: ' + msg + '\n');
  process.stderr.write('run with --help for usage\n');
  process.exit(EXIT_USAGE);
}

/** 'HH:MM' or a bare hour to a fractional clock hour. Rejects anything else loudly. */
function parseClock(s, what) {
  var m = /^([0-9]{1,2})(?::([0-9]{2}))?$/.exec(String(s).trim());
  if (!m) fail('could not read ' + what + ' from "' + s + '", expected HH:MM');
  var h = parseInt(m[1], 10);
  var mm = m[2] === undefined ? 0 : parseInt(m[2], 10);
  if (h > 23 || mm > 59) fail(what + ' "' + s + '" is not a real clock time');
  return h + mm / 60;
}

function parseNumber(s, what) {
  var v = Number(s);
  if (!isFinite(v)) fail(what + ' "' + s + '" is not a number');
  return v;
}

/** '200@07:30' or '51-322@08:00' to a dose entry with an explicit mg range. */
function parseDose(spec) {
  var at = String(spec).split('@');
  if (at.length !== 2) fail('a dose looks like MG@HH:MM, got "' + spec + '"');
  var clockHour = parseClock(at[1], 'a dose time');
  var mgPart = at[0].trim();
  var range = /^([0-9.]+)\s*-\s*([0-9.]+)$/.exec(mgPart);
  var lo, hi;
  if (range) {
    lo = parseNumber(range[1], 'a dose');
    hi = parseNumber(range[2], 'a dose');
  } else {
    lo = hi = parseNumber(mgPart, 'a dose');
  }
  if (lo < 0) fail('a dose cannot be negative: "' + spec + '"');
  if (hi < lo) fail('a dose range runs backwards: "' + spec + '"');
  return {
    label: lo === hi ? lo + ' mg' : lo + ' to ' + hi + ' mg',
    mgLow: lo, mgHigh: hi, clockHour: clockHour,
    source: lo === hi ? 'stated exactly' : 'stated as a range'
  };
}

/** 'espresso@13:00' to a dose entry using the measured range from the drink table. */
function parseDrink(spec) {
  var at = String(spec).split('@');
  if (at.length !== 2) fail('a drink looks like ID@HH:MM, got "' + spec + '"');
  var drink = M.drinkById(at[0].trim());
  if (!drink) {
    fail('unknown drink id "' + at[0].trim() + '". Run --list-drinks for the ids.');
  }
  return {
    label: drink.label + ' (' + drink.serving + ')',
    mgLow: drink.lowMg, mgHigh: drink.highMg,
    clockHour: parseClock(at[1], 'a drink time'),
    source: 'drink table, cited to ' + drink.cite.join(', ')
  };
}

function parseArgs(argv) {
  var o = {
    doses: [], wake: '07:00', bed: '23:00', sleep: 8, threshold: 50,
    latest: null, halfLifeLow: M.HALF_LIFE.defaultLow, halfLifeHigh: M.HALF_LIFE.defaultHigh,
    tmax: M.TMAX.defaultHours, mode: 'absorption', mass: 70, json: false
  };
  for (var i = 0; i < argv.length; i++) {
    var a = argv[i];
    var next = function (what) {
      if (i + 1 >= argv.length) fail(a + ' needs a value (' + what + ')');
      return argv[++i];
    };
    switch (a) {
      case '--help': case '-h': console.log(USAGE); process.exit(0); break;
      case '--list-drinks': o.listDrinks = true; break;
      case '--sources': o.sources = true; break;
      case '--json': o.json = true; break;
      case '--dose': o.doses.push(parseDose(next('MG@HH:MM'))); break;
      case '--drink': o.doses.push(parseDrink(next('ID@HH:MM'))); break;
      case '--wake': o.wake = next('HH:MM'); break;
      case '--bed': case '--bedtime': o.bed = next('HH:MM'); break;
      case '--sleep': o.sleep = parseNumber(next('hours'), '--sleep'); break;
      case '--threshold': o.threshold = parseNumber(next('mg'), '--threshold'); break;
      case '--latest': o.latest = parseNumber(next('mg'), '--latest'); break;
      case '--tmax': o.tmax = parseNumber(next('hours'), '--tmax'); break;
      case '--mass': o.mass = parseNumber(next('kg'), '--mass'); break;
      case '--mode': o.mode = next('absorption|instant'); break;
      case '--half-life': {
        var v = next('LOW-HIGH');
        var m = /^([0-9.]+)\s*-\s*([0-9.]+)$/.exec(v);
        if (!m) fail('--half-life looks like LOW-HIGH in hours, got "' + v + '"');
        o.halfLifeLow = parseNumber(m[1], '--half-life low');
        o.halfLifeHigh = parseNumber(m[2], '--half-life high');
        break;
      }
      default: fail('unknown option "' + a + '"');
    }
  }
  if (o.mode !== 'absorption' && o.mode !== 'instant') {
    fail('--mode must be absorption or instant, got "' + o.mode + '"');
  }
  if (o.halfLifeHigh < o.halfLifeLow) fail('--half-life range runs backwards');
  if (o.halfLifeLow < M.HALF_LIFE.hardMin || o.halfLifeHigh > M.HALF_LIFE.hardMax) {
    fail('--half-life must stay inside ' + M.HALF_LIFE.hardMin + ' to ' +
      M.HALF_LIFE.hardMax + ' hours');
  }
  if (o.sleep <= 0) fail('--sleep must be positive');
  return o;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

function mg(x) { return x.toFixed(1) + ' mg'; }

function interval(lo, hi) {
  return mg(lo) + ' to ' + mg(hi);
}

function pad(s, n) {
  s = String(s);
  while (s.length < n) s += ' ';
  return s;
}

function padLeft(s, n) {
  s = String(s);
  while (s.length < n) s = ' ' + s;
  return s;
}

function wrap(text, width, indent) {
  var words = text.split(/\s+/), lines = [], line = '';
  words.forEach(function (w) {
    if (line.length + w.length + 1 > width) { lines.push(line); line = w; }
    else line = line ? line + ' ' + w : w;
  });
  if (line) lines.push(line);
  return lines.map(function (l) { return indent + l; }).join('\n');
}

function listDrinks() {
  console.log('drink table. Every entry is a range, and the range is the point.');
  console.log('');
  M.DRINKS.forEach(function (d) {
    console.log('  ' + pad(d.id, 26) + pad(d.lowMg + ' to ' + d.highMg + ' mg', 20) + d.serving);
    console.log(wrap(d.label + '. ' + d.note, 86, '      '));
    console.log('      sources: ' + d.cite.concat(d.wideCite || []).join(', '));
    console.log('');
  });
}

function printSources() {
  var keys = M.citedKeys();
  console.log('sources cited by every number this tool prints (' + keys.length + ')');
  console.log('');
  keys.forEach(function (k) {
    var c = M.CITATIONS[k];
    console.log('  [' + k + ']');
    console.log(wrap(c.text, 90, '    '));
    if (c.url) console.log('    ' + c.url);
    console.log('');
  });
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

function run(o) {
  var wakeHour = parseClock(o.wake, '--wake');
  var bedHour = parseClock(o.bed, '--bed');
  var scenario = M.buildScenario({
    wakeHour: wakeHour, bedHour: bedHour, mode: o.mode, tmaxHours: o.tmax,
    halfLifeLow: o.halfLifeLow, halfLifeHigh: o.halfLifeHigh, doses: o.doses
  });
  var startHour = scenario.startHour;
  var clock = function (hoursFromStart) { return M.formatHour(startHour + hoursFromStart); };

  var latestBand = null;
  var latestAtBedtime = null;
  if (o.latest !== null) {
    var spec = {
      doses: scenario.doses, thresholdMg: o.threshold, doseMg: o.latest,
      bedOffset: scenario.bedOffset, sleepHours: o.sleep, pkOptions: scenario.pkOptions,
      stepMinutes: 1, halfLifeLow: o.halfLifeLow, halfLifeHigh: o.halfLifeHigh
    };
    latestBand = M.latestDoseTimeBand(spec);
    latestAtBedtime = M.latestDoseTimeBand(M.assign({}, spec, { constraint: 'bedtime' }));
  }

  if (o.json) {
    console.log(JSON.stringify({
      inputs: {
        wake: M.formatHour(wakeHour), bed: M.formatHour(bedHour), sleepHours: o.sleep,
        thresholdMg: o.threshold, mode: o.mode, tmaxHours: o.tmax,
        halfLifeBandHours: [o.halfLifeLow, o.halfLifeHigh],
        populationBandHours: [M.HALF_LIFE.populationLow, M.HALF_LIFE.populationHigh],
        doses: scenario.doses.map(function (d) {
          return { clock: M.formatHour(d.clockHour), mgLow: d.mgLow, mgHigh: d.mgHigh };
        })
      },
      atBedtime: {
        clock: M.formatHour(bedHour),
        statedBandMg: [scenario.atBedtime.low, scenario.atBedtime.high],
        populationBandMg: [scenario.atBedtimePopulation.low, scenario.atBedtimePopulation.high],
        plasmaMgPerLitre: [
          M.plasmaConcentration(scenario.atBedtime.low, o.mass),
          M.plasmaConcentration(scenario.atBedtime.high, o.mass)
        ]
      },
      peakMg: scenario.peak.high,
      peakClock: clock(scenario.peak.hours),
      processS: {
        trueAtBedtime: scenario.sAtBedtime,
        feltAtBedtimeBand: [scenario.feltAtBedtime.low, scenario.feltAtBedtime.high],
        hiddenDebtBand: [
          scenario.sAtBedtime - scenario.feltAtBedtime.high,
          scenario.sAtBedtime - scenario.feltAtBedtime.low
        ]
      },
      crash: scenario.crash,
      latestDose: latestBand,
      latestDoseBedtimeConstraintOnly: latestAtBedtime,
      notMedicalAdvice: true,
      sources: M.citedKeys()
    }, null, 2));
    return 0;
  }

  var line = '--------------------------------------------------------------------------------';
  console.log('caffeine-clock');
  console.log(line);
  console.log('awake ' + M.formatHour(wakeHour) + ' to ' + M.formatHour(bedHour) +
    ', sleep window ' + o.sleep + ' h, model "' + o.mode + '", tmax ' + o.tmax + ' h');
  console.log('half-life band used: ' + o.halfLifeLow + ' to ' + o.halfLifeHigh + ' h. ' +
    'Population band: ' + M.HALF_LIFE.populationLow + ' to ' +
    M.HALF_LIFE.populationHigh + ' h.');
  console.log('');

  if (!scenario.doses.length) {
    console.log('no doses given, so there is nothing to report. Add --dose 200@07:30.');
    console.log('');
  } else {
    console.log('doses');
    scenario.doses.forEach(function (d) {
      console.log('  ' + M.formatHour(d.clockHour) + '  ' +
        padLeft(d.mgLow === d.mgHigh ? mg(d.mgLow) : interval(d.mgLow, d.mgHigh), 24) +
        '  ' + d.label);
    });
    console.log('  total swallowed: ' +
      (scenario.totalIntakeMgLow === scenario.totalIntakeMgHigh
        ? mg(scenario.totalIntakeMgLow)
        : interval(scenario.totalIntakeMgLow, scenario.totalIntakeMgHigh)));
    console.log('');
  }

  console.log('on board at ' + M.formatHour(bedHour) + ' (bedtime)');
  console.log('  with a ' + o.halfLifeLow + ' to ' + o.halfLifeHigh + ' h half-life:  ' +
    interval(scenario.atBedtime.low, scenario.atBedtime.high));
  console.log('  across the population band (' + M.HALF_LIFE.populationLow + ' to ' +
    M.HALF_LIFE.populationHigh + ' h):  ' +
    interval(scenario.atBedtimePopulation.low, scenario.atBedtimePopulation.high));
  console.log('  as a plasma level at ' + o.mass + ' kg:  ' +
    M.plasmaConcentration(scenario.atBedtime.low, o.mass).toFixed(2) + ' to ' +
    M.plasmaConcentration(scenario.atBedtime.high, o.mass).toFixed(2) + ' mg/L');
  var width = scenario.atBedtime.high - scenario.atBedtime.low;
  if (scenario.atBedtime.low > 0) {
    console.log(wrap('The top of that interval is ' +
      (scenario.atBedtime.high / scenario.atBedtime.low).toFixed(1) +
      ' times the bottom. That factor is the price of a half-life you have never ' +
      'measured. A single number here would be a guess wearing a lab coat.', 78, '  '));
  } else if (width > 0) {
    console.log('  the bottom of the interval is at zero, so no ratio is meaningful.');
  }
  console.log('');

  if (scenario.doses.length) {
    console.log(wrap('Peak of the band: ' + mg(scenario.peak.high) + ' at about ' +
      clock(scenario.peak.hours) + '. The fast-clearance edge of the band peaks lower and ' +
      'a little earlier than the slow edge.', 78, ''));
    console.log('');
  }

  console.log('sleep pressure at bedtime (process S, arbitrary units on 0 to 1)');
  console.log('  true pressure, which caffeine does not touch:  ' +
    scenario.sAtBedtime.toFixed(3));
  console.log('  what it feels like with caffeine on board:     ' +
    scenario.feltAtBedtime.low.toFixed(3) + ' to ' + scenario.feltAtBedtime.high.toFixed(3));
  console.log('  hidden by caffeine, still accumulating:        ' +
    (scenario.sAtBedtime - scenario.feltAtBedtime.high).toFixed(3) + ' to ' +
    (scenario.sAtBedtime - scenario.feltAtBedtime.low).toFixed(3));
  console.log(wrap('Caffeine is a competitive adenosine antagonist. It occupies the receptor ' +
    'the sleep-pressure signal acts on, and the pressure itself keeps accumulating ' +
    'underneath. The felt figures above come from an illustrative mapping with no fitted ' +
    'source, which is why they are a range and why you should not quote them.', 78, '  '));
  if (scenario.crash.ok) {
    console.log('');
    console.log(wrap('Worst unmasking while awake: ' + clock(scenario.crash.hours) +
      ', when felt pressure was rising at ' + scenario.crash.feltRisePerHour.toFixed(4) +
      '/h while true pressure rose at only ' + scenario.crash.trueRisePerHour.toFixed(4) +
      '/h. The difference is hidden debt being handed back, which is what a crash is.',
    78, '  '));
  } else {
    console.log('  no crash figure: ' + scenario.crash.reason);
  }
  console.log('');

  if (latestBand) {
    console.log(wrap('latest time to take ' + mg(o.latest) + ', keeping the peak during ' +
      'the ' + o.sleep + ' h sleep window at or under ' + mg(o.threshold), 78, ''));
    var ends = [
      ['if you clear caffeine slowly (h=' + o.halfLifeHigh + ' h)', latestBand.conservative],
      ['if you clear caffeine quickly (h=' + o.halfLifeLow + ' h)', latestBand.optimistic]
    ];
    ends.forEach(function (pair) {
      var res = pair[1];
      if (res.ok) {
        console.log('  ' + pad(pair[0], 42) + clock(res.hoursFromStart) +
          '   (peak then ' + mg(res.peakMg) + ')');
      } else {
        console.log('  ' + pad(pair[0], 42) + 'no time works');
        console.log(wrap(res.reason, 74, '      '));
      }
    });
    if (latestBand.ok) {
      var cons = latestBand.conservative, opt = latestBand.optimistic;
      console.log(wrap('The two answers are ' +
        ((opt.hoursFromStart - cons.hoursFromStart) * 60).toFixed(0) +
        ' minutes apart for the same drink and the same threshold. Act on the earlier ' +
        'one, because you do not know which end of the band you are on.', 78, '  '));
    }
    if (latestAtBedtime && latestAtBedtime.conservative.ok && latestBand.conservative.ok) {
      console.log(wrap('Judging only the level at the moment you get into bed would allow ' +
        clock(latestAtBedtime.conservative.hoursFromStart) + ' instead of ' +
        clock(latestBand.conservative.hoursFromStart) + '. A dose taken just before bed ' +
        'has not been absorbed yet, so that looser answer flatters itself. The peak ' +
        'during the night is the constraint that matters for sleeping.', 78, '  '));
    }
    console.log('');
  }

  console.log(line);
  console.log(wrap('This is a pharmacokinetic calculator built on population averages. It is ' +
    'not medical advice and it cannot describe you. It does not model pregnancy, oral ' +
    'contraceptives, smoking, liver disease, CYP1A2 genotype, other medications, age or ' +
    'body composition, all of which move the half-life outside the band above. Do not use ' +
    'it to make a medical decision. Sources: run --sources.', 78, ''));
  return 0;
}

function main() {
  var o = parseArgs(process.argv.slice(2));
  if (o.listDrinks) { listDrinks(); return 0; }
  if (o.sources) { printSources(); return 0; }
  return run(o);
}

process.exit(main());

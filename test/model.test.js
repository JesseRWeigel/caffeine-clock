#!/usr/bin/env node
/**
 * caffeine-clock model tests.
 *
 * Two design rules, both of which cost time somewhere else before they were written down.
 *
 * 1. Every expected value is computed independently of the implementation. Half-life decay is
 *    checked against dose / 2^n written out by hand. Total AUC is checked against D*h/ln2.
 *    Eliminated mass is checked against a Simpson integration that shares no code with the
 *    closed form it is checking. A test that reuses the expression under test cannot catch a
 *    bug in that expression.
 *
 * 2. Every check is proved capable of failing. The suite reloads the model source with the
 *    elimination stubbed out, and again with the uncertainty band collapsed to a point, and
 *    requires the relevant checks to FAIL on those builds. If a negative control passes, the
 *    suite exits nonzero and says which check is asleep.
 *
 * Numeric deviations are printed for every assertion, because "ok" tells you nothing about how
 * close to the edge the check ran.
 *
 *   node test/model.test.js            all checks, with deviations
 *   node test/model.test.js --quiet    failures only
 */
'use strict';

var fs = require('fs');
var path = require('path');

var MODEL_PATH = path.join(__dirname, '..', 'src', 'model.js');
var QUIET = process.argv.indexOf('--quiet') !== -1;

// ---------------------------------------------------------------------------
// Loading the model, optionally with the core logic broken on purpose
// ---------------------------------------------------------------------------

/**
 * Evaluate src/model.js in a fresh scope, applying literal source patches first.
 *
 * Each patch is [find, replace, expectedCount]. A patch whose target string is missing or
 * present a different number of times throws, so a refactor that renames the patched line
 * turns into a loud failure here rather than a negative control that quietly stops testing
 * anything.
 */
function loadModel(patches) {
  var src = fs.readFileSync(MODEL_PATH, 'utf8');
  (patches || []).forEach(function (p) {
    var find = p[0], replace = p[1], expect = p[2] === undefined ? 1 : p[2];
    var count = src.split(find).length - 1;
    if (count !== expect) {
      throw new Error('patch target found ' + count + ' time(s), expected ' + expect +
        ': ' + JSON.stringify(find.slice(0, 70)));
    }
    src = src.split(find).join(replace);
  });
  var mod = { exports: {} };
  /* eslint-disable no-new-func */
  new Function('module', 'exports', src)(mod, mod.exports);
  return mod.exports;
}

var PATCH_NO_ELIMINATION = [
  // Instant mode: nothing ever leaves the body.
  ['return Math.pow(0.5, hours / halfLifeHours);', 'return 1;'],
  // Absorption mode: the elimination term is replaced by 1, so the curve rises to the dose
  // and stays there.
  ['(Math.exp(-ke * hoursSince) - Math.exp(-ka * hoursSince));', '(1 - Math.exp(-ka * hoursSince));']
];

var PATCH_COLLAPSED_BAND = [
  // Every sampled half-life becomes the same half-life, so the band has zero width.
  ['halfLives.push(halfLifeLow + (halfLifeHigh - halfLifeLow) * (s / (samples - 1)));',
    'halfLives.push(halfLifeLow);'],
  // And the dose range collapses to its high end, so dose uncertainty stops propagating too.
  ["lowOpts.doseSide = 'low';", "lowOpts.doseSide = 'high';"]
];

// ---------------------------------------------------------------------------
// Assertion recorder. Prints deviations, collects failures.
// ---------------------------------------------------------------------------

function fmt(x) {
  if (typeof x !== 'number') return String(x);
  if (x === 0) return '0';
  if (!isFinite(x)) return String(x);
  if (Math.abs(x) >= 1e-4 && Math.abs(x) < 1e7) return x.toFixed(8).replace(/0+$/, '');
  return x.toExponential(6);
}

function Rec(name) {
  this.name = name;
  this.fails = [];
  this.lines = [];
}

/** |actual - expected| against an absolute and a relative tolerance. */
Rec.prototype.close = function (what, actual, expected, tol) {
  var dev = Math.abs(actual - expected);
  var rel = expected === 0 ? dev : dev / Math.abs(expected);
  var pass = dev <= tol || rel <= tol;
  this.lines.push((pass ? '    ok   ' : '    FAIL ') + what +
    ': got ' + fmt(actual) + ' want ' + fmt(expected) +
    ' abs dev ' + dev.toExponential(3) + ' rel dev ' + rel.toExponential(3) +
    ' tol ' + tol.toExponential(1));
  if (!pass) this.fails.push(what);
  return pass;
};

/** Exact equality, for the assertions where floating point slack would hide a bug. */
Rec.prototype.exact = function (what, actual, expected) {
  var pass = actual === expected;
  this.lines.push((pass ? '    ok   ' : '    FAIL ') + what +
    ': got ' + fmt(actual) + ' want ' + fmt(expected) + ' (exact equality required)' +
    (pass ? '' : ' abs dev ' + Math.abs(actual - expected).toExponential(3)));
  if (!pass) this.fails.push(what);
  return pass;
};

Rec.prototype.ok = function (what, cond, detail) {
  var pass = !!cond;
  this.lines.push((pass ? '    ok   ' : '    FAIL ') + what + (detail ? ': ' + detail : ''));
  if (!pass) this.fails.push(what);
  return pass;
};

Rec.prototype.note = function (text) {
  this.lines.push('         ' + text);
};

Rec.prototype.throws = function (what, fn) {
  var threw = false, msg = '';
  try { fn(); } catch (e) { threw = true; msg = e.message; }
  return this.ok(what, threw, threw ? 'threw: ' + msg.slice(0, 80) : 'did NOT throw');
};

// ---------------------------------------------------------------------------
// Independent reference implementations, written from the equations
// ---------------------------------------------------------------------------

/**
 * Absorption rate constant by Newton iteration on tmax = ln(ka/ke)/(ka-ke).
 *
 * The model solves the same equation by bisection. Two different root finders agreeing to
 * 1e-12 is evidence the root is right; one root finder agreeing with itself is not.
 */
function refKa(halfLife, tmax) {
  var ke = Math.log(2) / halfLife;
  var ka = 2 / tmax;
  for (var i = 0; i < 400; i++) {
    var f = Math.log(ka / ke) - tmax * (ka - ke);
    var df = 1 / ka - tmax;
    var next = ka - f / df;
    if (!(next > ke)) next = (ka + ke) / 2;
    if (Math.abs(next - ka) < 1e-15 * ka) { ka = next; break; }
    ka = next;
  }
  return ka;
}

/** One-compartment first-order in, first-order out, written straight from the equation. */
function refAmount(dose, t, halfLife, tmax) {
  if (t <= 0) return 0;
  var ke = Math.log(2) / halfLife;
  var ka = refKa(halfLife, tmax);
  return dose * (ka / (ka - ke)) * (Math.exp(-ke * t) - Math.exp(-ka * t));
}

/** Simpson integration of an arbitrary f over [0, T] with n (even) intervals. */
function simpson(f, T, n) {
  if (n % 2 !== 0) n += 1;
  var h = T / n, s = f(0) + f(T);
  for (var i = 1; i < n; i++) s += f(i * h) * (i % 2 === 0 ? 2 : 4);
  return s * h / 3;
}

function maxDeviation(a, b) {
  var m = 0, at = a.length ? 0 : -1;
  for (var i = 0; i < a.length; i++) {
    var d = Math.abs(a[i] - b[i]);
    if (d > m) { m = d; at = i; }
  }
  return { dev: m, index: at };
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

var CHECKS = [];
function check(name, groups, fn) {
  CHECKS.push({ name: name, groups: groups, fn: fn });
}

// -- pharmacokinetic core ---------------------------------------------------

check('one half-life leaves exactly half', ['decay'], function (M, r) {
  // Analytic answer, by definition of a half-life: after t = h, the fraction left is 1/2.
  r.exact('decayFraction(5, 5)', M.decayFraction(5, 5), 0.5);
  r.exact('decayFraction(3, 3)', M.decayFraction(3, 3), 0.5);
  r.exact('decayFraction(7.25, 7.25)', M.decayFraction(7.25, 7.25), 0.5);
  r.exact('200 mg, instant, t = h = 5 h', M.amountFromDose(200, 5, 5, { mode: 'instant' }), 100);
  r.exact('137 mg, instant, t = h = 4.5 h',
    M.amountFromDose(137, 4.5, 4.5, { mode: 'instant' }), 68.5);
});

check('n half-lives leave dose / 2^n', ['decay'], function (M, r) {
  var dose = 200, h = 5;
  [1, 2, 3, 10].forEach(function (n) {
    // dose / 2^n written out independently of anything in the model.
    var expected = dose / Math.pow(2, n);
    r.close('n=' + n + ' (' + (n * h) + ' h)',
      M.amountFromDose(dose, n * h, h, { mode: 'instant' }), expected, 1e-15);
  });
  // A hand-computed value with no powers of two involved, in case Math.pow(2, n) is doing
  // work the rest of the check is hiding: 200 mg, half-life 5 h, t = 12.5 h.
  // 200 * 2^-2.5 = 200 / 5.656854249492380 = 35.35533905932738 mg.
  r.close('t = 12.5 h against a hand-computed value',
    M.amountFromDose(200, 12.5, 5, { mode: 'instant' }), 35.35533905932738, 1e-13);
});

check('total AUC equals dose / ke in both modes', ['decay'], function (M, r) {
  var dose = 200;
  [3, 5, 7].forEach(function (h) {
    // AUC(0..inf) = D / ke = D * h / ln2 for any model with bioavailability 1.
    var expected = dose * h / Math.LN2;
    r.close('instant, h=' + h,
      M.aucFromDose(dose, 1e6, h, { mode: 'instant' }), expected, 1e-12);
    r.close('absorption, h=' + h,
      M.aucFromDose(dose, 1e6, h, { mode: 'absorption', tmaxHours: 0.75 }), expected, 1e-12);
    r.close('aucTotal helper, h=' + h, M.aucTotal(dose, h), expected, 1e-15);
  });
  // Absorption only reshapes the first hour. Complete absorption means identical total area.
  r.note('absorption and instant totals agree because bioavailability is 1 in both');
});

check('mass balance: remaining + eliminated + unabsorbed = dose', ['decay'], function (M, r) {
  var dose = 200, h = 5, tmax = 0.75;
  [['instant', 0], ['absorption', tmax]].forEach(function (pair) {
    var mode = pair[0];
    var opts = { mode: mode, tmaxHours: tmax };
    [0.25, 1, 3, 8, 24].forEach(function (t) {
      var mb = M.massBalance(dose, t, h, opts);
      r.close(mode + ' t=' + t + ' h, sum of the three compartments',
        mb.total, dose, 1e-9);
      // Eliminated mass recomputed by numerical integration of ke * A(t), which shares no
      // code with the closed-form AUC that massBalance uses.
      var ke = Math.LN2 / h;
      var numeric = ke * simpson(function (x) {
        return mode === 'instant'
          ? dose * Math.pow(0.5, x / h)
          : refAmount(dose, x, h, tmax);
      }, t, 12000);
      r.close(mode + ' t=' + t + ' h, eliminated vs Simpson integration',
        mb.eliminated, numeric, 1e-8);
    });
  });
});

check('an independent implementation agrees', ['decay'], function (M, r) {
  // Two root finders on the same equation.
  [2, 3, 5, 7, 10].forEach(function (h) {
    r.close('ka by bisection vs Newton, h=' + h,
      M.absorptionRate(h, 0.75), refKa(h, 0.75), 1e-12);
  });
  // Three doses at three times, summed by the model, against the closed form summed here.
  var doses = [
    { mg: 200, hoursFromStart: 0 },
    { mg: 90, hoursFromStart: 4.5 },
    { mg: 160, hoursFromStart: 9.25 }
  ];
  var worst = 0, worstT = -1;
  for (var t = 0; t <= 24; t += 0.05) {
    var got = M.totalAmount(doses, t, 5, { mode: 'absorption', tmaxHours: 0.75 });
    var want = refAmount(200, t, 5, 0.75) + refAmount(90, t - 4.5, 5, 0.75) +
      refAmount(160, t - 9.25, 5, 0.75);
    var d = Math.abs(got - want);
    if (d > worst) { worst = d; worstT = t; }
  }
  r.close('three-dose schedule, worst deviation over 24 h (at t=' + worstT.toFixed(2) + ' h)',
    worst, 0, 1e-9);
});

check('superposition: 100 + 100 at one instant equals 200', ['decay'], function (M, r) {
  var opts = { mode: 'absorption', tmaxHours: 0.75 };
  var split = [{ mg: 100, hoursFromStart: 3 }, { mg: 100, hoursFromStart: 3 }];
  var single = [{ mg: 200, hoursFromStart: 3 }];
  var grid = M.timeGrid(24, 5 / 60);
  var a = [], b = [];
  for (var i = 0; i < grid.length; i++) {
    a.push(M.totalAmount(split, grid[i], 5, opts));
    b.push(M.totalAmount(single, grid[i], 5, opts));
  }
  var md = maxDeviation(a, b);
  r.close('worst pointwise deviation over 24 h (at t=' +
    (md.index < 0 ? 'n/a' : grid[md.index].toFixed(2) + ' h') + ')', md.dev, 0, 1e-9);
  // The same must hold for the band, which is where an accumulation bug would actually show.
  var bandSplit = M.caffeineBand(split, grid, 3, 7, opts);
  var bandSingle = M.caffeineBand(single, grid, 3, 7, opts);
  r.close('band low, worst deviation', maxDeviation(bandSplit.low, bandSingle.low).dev, 0, 1e-9);
  r.close('band high, worst deviation', maxDeviation(bandSplit.high, bandSingle.high).dev, 0, 1e-9);
  // Four 50s as well, in case the bug needs more than two terms to show up.
  var four = [0, 0, 0, 0].map(function () { return { mg: 50, hoursFromStart: 3 }; });
  r.close('four 50 mg doses at one instant, at t = 8 h',
    M.totalAmount(four, 8, 5, opts), M.totalAmount(single, 8, 5, opts), 1e-9);
});

check('with no further doses the curve strictly decreases', ['decay'], function (M, r) {
  var h = 5, tmax = 0.75;
  var step = 5 / 60;
  // Instant mode decays from t = 0.
  var worstRise = -Infinity, worstAt = -1, smallestDrop = Infinity;
  var prev = M.amountFromDose(200, step, h, { mode: 'instant' });
  for (var t = 2 * step; t <= 24; t += step) {
    var v = M.amountFromDose(200, t, h, { mode: 'instant' });
    var delta = v - prev;
    if (delta > worstRise) { worstRise = delta; worstAt = t; }
    if (-delta < smallestDrop) smallestDrop = -delta;
    prev = v;
  }
  r.ok('instant mode: every one of the 5-minute steps is a fall',
    worstRise < 0, 'largest step change was ' + worstRise.toExponential(3) +
    ' mg at t=' + worstAt.toFixed(2) + ' h (must be negative); smallest fall ' +
    smallestDrop.toExponential(3) + ' mg');
  // Absorption mode rises to tmax and falls after it.
  var rises = true, falls = true;
  var pv = 0;
  for (var u = step; u <= tmax; u += step) {
    var vv = M.amountFromDose(200, u, h, { mode: 'absorption', tmaxHours: tmax });
    if (vv <= pv) rises = false;
    pv = vv;
  }
  r.ok('absorption mode strictly rises up to tmax', rises);
  pv = M.amountFromDose(200, tmax, h, { mode: 'absorption', tmaxHours: tmax });
  var maxRiseAfterPeak = -Infinity;
  for (var w = tmax + step; w <= 24; w += step) {
    var vw = M.amountFromDose(200, w, h, { mode: 'absorption', tmaxHours: tmax });
    if (vw - pv > maxRiseAfterPeak) maxRiseAfterPeak = vw - pv;
    if (vw >= pv) falls = false;
    pv = vw;
  }
  r.ok('absorption mode strictly falls after tmax', falls,
    'largest step change after the peak was ' + maxRiseAfterPeak.toExponential(3) + ' mg');
});

check('the absorption peak lands on tmax', ['decay'], function (M, r) {
  [0.25, 0.75, 1.5].forEach(function (tmax) {
    [3, 5, 7].forEach(function (h) {
      var step = 1 / 600; // 6 seconds
      var best = { v: -1, t: 0 };
      for (var t = step; t < 4; t += step) {
        var v = M.amountFromDose(200, t, h, { mode: 'absorption', tmaxHours: tmax });
        if (v > best.v) best = { v: v, t: t };
      }
      r.close('argmax of the curve, tmax=' + tmax + ' h=' + h, best.t, tmax, 2 * step);
    });
  });
});

// -- the uncertainty band --------------------------------------------------

check('the uncertainty band widens with time', ['band'], function (M, r) {
  var opts = { mode: 'absorption', tmaxHours: 0.75 };
  var doses = [{ mg: 200, hoursFromStart: 0 }];
  function at(t) { return M.caffeineBandAt(doses, t, 3, 7, opts); }

  // The ratio of the bounds grows without bound: for instantaneous dosing it is exactly
  // 2^(t*(1/3 - 1/7)), which is strictly increasing in t forever. Checked here on the
  // absorption model, from t = 2 h onward, past the absorption transient.
  var prevRatio = 0, ratioMonotone = true, firstBreak = null;
  var ratios = [];
  for (var t = 2; t <= 24.0001; t += 0.5) {
    var b = at(t);
    var ratio = b.high / b.low;
    ratios.push(t.toFixed(1) + 'h:' + ratio.toFixed(3));
    if (ratio <= prevRatio && firstBreak === null) {
      ratioMonotone = false;
      firstBreak = t;
    }
    prevRatio = ratio;
  }
  r.ok('high/low ratio strictly increases from 2 h to 24 h', ratioMonotone,
    firstBreak === null
      ? 'ratio ran ' + at(2).high / at(2).low + ' at 2 h to ' + (at(24).high / at(24).low) + ' at 24 h'
      : 'stopped increasing at t=' + firstBreak + ' h');
  r.note('ratios: ' + ratios.filter(function (_, i) { return i % 6 === 0; }).join('  '));

  // The absolute width in mg rises, peaks, then falls, because everything eventually goes to
  // zero. It must genuinely rise over the first several hours.
  var widths = [2, 3, 4, 5, 6].map(function (x) { var b = at(x); return b.high - b.low; });
  var widening = true;
  for (var i = 1; i < widths.length; i++) if (!(widths[i] > widths[i - 1])) widening = false;
  r.ok('absolute width in mg strictly increases over 2 to 6 h', widening,
    'widths ' + widths.map(function (w) { return w.toFixed(2); }).join(' -> ') + ' mg');
  var w6 = at(6).high - at(6).low, w24 = at(24).high - at(24).low;
  r.ok('absolute width later falls again, as every curve decays to zero', w24 < w6,
    'width at 6 h ' + w6.toFixed(2) + ' mg, at 24 h ' + w24.toFixed(2) + ' mg');

  // An interval whose width does not grow is the failure this check exists to catch.
  var growth = (at(12).high - at(12).low) / (at(2).high - at(2).low);
  r.ok('width at 12 h is at least 1.4x the width at 2 h', growth > 1.4,
    'growth factor ' + growth.toFixed(4));
});

check('a shorter half-life gives a LOWER level at bedtime', ['band'], function (M, r) {
  // Negative control, stated as the false claim it refutes: "a shorter half-life gives a
  // higher level at bedtime" must be false.
  var opts = { mode: 'absorption', tmaxHours: 0.75 };
  var doses = [{ mg: 200, hoursFromStart: 0.5 }];
  var bed = 16; // 16 h after waking
  var fast = M.totalAmount(doses, bed, 3, opts);
  var slow = M.totalAmount(doses, bed, 7, opts);
  r.ok('level at bedtime with h=3 is below the level with h=7', fast < slow,
    'h=3 gives ' + fast.toFixed(4) + ' mg, h=7 gives ' + slow.toFixed(4) +
    ' mg, difference ' + (slow - fast).toFixed(4) + ' mg');
  r.ok('the claim "shorter half-life, higher level at bedtime" is FALSE',
    !(fast > slow), 'ratio slow/fast = ' + (slow / fast).toFixed(4));
  // And the ordering holds at every hour after the peak, not only at one convenient time.
  var inversions = [];
  for (var t = 1; t <= 24; t += 0.25) {
    if (M.totalAmount(doses, t, 3, opts) > M.totalAmount(doses, t, 7, opts)) inversions.push(t);
  }
  r.ok('no inversion at any hour from 1 h to 24 h', inversions.length === 0,
    inversions.length ? 'inverted at ' + inversions.slice(0, 5).join(', ') : 'checked 93 times');
  // The band must bracket both.
  var b = M.caffeineBandAt(doses, bed, 3, 7, opts);
  r.ok('the band brackets both half-lives', b.low <= fast + 1e-12 && b.high >= slow - 1e-12,
    'band ' + b.low.toFixed(4) + ' to ' + b.high.toFixed(4) + ' mg');
});

check('dose uncertainty propagates alongside half-life uncertainty', ['band'], function (M, r) {
  var opts = { mode: 'absorption', tmaxHours: 0.75 };
  // Measured espresso from twenty shops in one city: 51 to 322 mg.
  var ranged = [{ mgLow: 51, mgHigh: 322, hoursFromStart: 0 }];
  // With the half-life pinned, the band ratio must be exactly the dose ratio, because the
  // model is linear in dose.
  var pinned = M.caffeineBandAt(ranged, 8, 5, 5, opts);
  r.close('with h pinned at 5 h, the band ratio equals 322/51',
    pinned.high / pinned.low, 322 / 51, 1e-12);
  // With both uncertain, the band must be strictly wider than either alone.
  var both = M.caffeineBandAt(ranged, 8, 3, 7, opts);
  var hlOnly = M.caffeineBandAt([{ mg: 200, hoursFromStart: 0 }], 8, 3, 7, opts);
  r.ok('dose plus half-life is wider than half-life alone',
    both.high / both.low > hlOnly.high / hlOnly.low,
    'combined ratio ' + (both.high / both.low).toFixed(3) +
    ' vs half-life-only ratio ' + (hlOnly.high / hlOnly.low).toFixed(3));
  r.close('combined ratio equals the product of the two ratios',
    both.high / both.low, (322 / 51) * (hlOnly.high / hlOnly.low), 1e-9);
});

check('no headline number is ever reported as a point', ['band'], function (M, r) {
  var sc = M.buildScenario({
    wakeHour: 7, bedHour: 23,
    doses: [{ mgLow: 80, mgHigh: 100, clockHour: 7.5 }, { mg: 150, clockHour: 13 }]
  });
  r.ok('caffeine at bedtime is an interval of nonzero width',
    sc.atBedtime.high > sc.atBedtime.low,
    sc.atBedtime.low.toFixed(3) + ' to ' + sc.atBedtime.high.toFixed(3) + ' mg, width ' +
    (sc.atBedtime.high - sc.atBedtime.low).toFixed(3) + ' mg');
  r.ok('the population band is wider than the default band',
    sc.atBedtimePopulation.high - sc.atBedtimePopulation.low >
      sc.atBedtime.high - sc.atBedtime.low,
    'population ' + sc.atBedtimePopulation.low.toFixed(2) + ' to ' +
    sc.atBedtimePopulation.high.toFixed(2) + ' mg, default ' +
    sc.atBedtime.low.toFixed(2) + ' to ' + sc.atBedtime.high.toFixed(2) + ' mg');
  r.ok('the population band contains the default band',
    sc.atBedtimePopulation.low <= sc.atBedtime.low &&
    sc.atBedtimePopulation.high >= sc.atBedtime.high);
  r.ok('felt sleep pressure at bedtime is an interval',
    sc.feltAtBedtime.high > sc.feltAtBedtime.low,
    sc.feltAtBedtime.low.toFixed(4) + ' to ' + sc.feltAtBedtime.high.toFixed(4));
  // Every grid point of the drawn band must have positive width once caffeine is present.
  var zeroWidth = 0, present = 0;
  for (var i = 0; i < sc.grid.length; i++) {
    if (sc.band.mid[i] > 1) {
      present++;
      if (!(sc.band.high[i] > sc.band.low[i])) zeroWidth++;
    }
    if (sc.band.low[i] > sc.band.high[i]) r.fails.push('band inverted at index ' + i);
  }
  r.ok('every drawn point with caffeine present has a nonzero band width',
    zeroWidth === 0 && present > 100,
    present + ' points above 1 mg, ' + zeroWidth + ' of them with zero width');
});

// -- the two-process model and masking -------------------------------------

check('caffeine never touches process S itself', ['masking'], function (M, r) {
  // Structural: the process S functions take (s0, hours) and nothing else. If a caffeine
  // argument ever appears here, the central claim of this project has been broken in code.
  r.exact('processSWake arity', M.processSWake.length, 2);
  r.exact('processSSleep arity', M.processSSleep.length, 2);

  // Behavioural: the same schedule with and without a large dose must give a bit-identical
  // process S curve.
  var base = { wakeHour: 7, bedHour: 23 };
  var without = M.buildScenario(M.assign({}, base, { doses: [] }));
  var with400 = M.buildScenario(M.assign({}, base, {
    doses: [{ mg: 400, clockHour: 8 }, { mg: 400, clockHour: 15 }]
  }));
  var md = maxDeviation(without.processS.values, with400.processS.values);
  r.exact('worst deviation between the two process S curves', md.dev, 0);
  r.ok('the caffeinated scenario really does have caffeine on board',
    with400.peak.high > 500, 'peak of the band was ' + with400.peak.high.toFixed(1) + ' mg');

  // Felt pressure is lower than true pressure while caffeine is present, and the hidden debt
  // is the difference.
  var f = M.feltSleepPressure(0.8, 150);
  r.ok('felt pressure is below true pressure with caffeine on board', f.felt < f.trueS,
    'true ' + f.trueS + ', felt ' + f.felt.toFixed(6) + ', hidden debt ' + f.debt.toFixed(6));
  r.exact('trueS is returned unmodified', f.trueS, 0.8);
  r.close('felt + debt = true', f.felt + f.debt, 0.8, 1e-15);
  r.exact('zero caffeine masks exactly nothing', M.maskedFraction(0), 0);
  r.exact('zero caffeine leaves felt pressure equal to true',
    M.feltSleepPressure(0.8, 0).felt, 0.8);
  // Emax saturation: masking approaches emax and never reaches or exceeds it.
  var huge = M.maskedFraction(1e9);
  r.ok('masking saturates below emax', huge < M.MASKING.emax && huge > M.MASKING.emax * 0.999,
    'at 1e9 mg the masked fraction is ' + huge.toFixed(8) + ', emax is ' + M.MASKING.emax);
  // Half the EC50 story, computed by hand: at C = EC50 the masked fraction is emax/2.
  r.close('at C = EC50 exactly half of emax is masked',
    M.maskedFraction(M.MASKING.ec50Mg), M.MASKING.emax / 2, 1e-15);
});

check('the crash is unmasking, not new sleep pressure', ['masking'], function (M, r) {
  var sc = M.buildScenario({
    wakeHour: 7, bedHour: 23, doses: [{ mg: 200, clockHour: 7.5 }, { mg: 150, clockHour: 13 }]
  });
  r.ok('crash metrics computed', sc.crash.ok, sc.crash.ok ? '' : sc.crash.reason);
  r.ok('there is a moment when felt pressure rises faster than true pressure',
    sc.crash.unmaskingPerHour > 0,
    'worst unmasking ' + sc.crash.unmaskingPerHour.toFixed(6) + '/h at ' +
    M.formatHour(sc.startHour + sc.crash.hours) + ', where true S was rising at only ' +
    sc.crash.trueRisePerHour.toFixed(6) + '/h');
  r.ok('felt pressure rise exceeds true pressure rise at that moment',
    sc.crash.feltRisePerHour > sc.crash.trueRisePerHour);
  r.ok('hidden debt peaks at a real value',
    sc.crash.peakHiddenDebt > 0.05,
    'peak hidden debt ' + sc.crash.peakHiddenDebt.toFixed(4) + ' units of S at ' +
    M.formatHour(sc.startHour + sc.crash.peakHiddenDebtHours));
  // With no caffeine there is nothing to unmask, so the rate must be exactly zero.
  var none = M.buildScenario({ wakeHour: 7, bedHour: 23, doses: [] });
  r.exact('with no caffeine the unmasking rate is exactly zero',
    none.crash.unmaskingPerHour, 0);
  r.exact('with no caffeine the hidden debt is exactly zero', none.crash.peakHiddenDebt, 0);
  // A short series has no defined rate and must say so rather than return zero.
  var bad = M.crashMetrics([0], [0.5], [0.5]);
  r.ok('a one-sample series returns ok:false with a reason',
    bad.ok === false && typeof bad.reason === 'string', bad.reason);
});

check('process S reaches a 24 hour steady state', ['sleep'], function (M, r) {
  var c = M.processSCurve({ bedHour: 23, wakeHour: 7, startHour: 7, hoursSpan: 24 });
  r.close('S at the start and 24 h later', c.values[c.values.length - 1], c.values[0], 1e-6);
  r.ok('S rises through the day', c.values[Math.floor(c.values.length / 2)] > c.values[0]);
  r.ok('S stays inside its asymptotes',
    Math.min.apply(null, c.values) >= 0 && Math.max.apply(null, c.values) <= 1,
    'range ' + Math.min.apply(null, c.values).toFixed(4) + ' to ' +
    Math.max.apply(null, c.values).toFixed(4));
  // Analytic spot check of the wake equation: S(t) = U - (U - s0) e^(-t/tau).
  var expected = 1 - (1 - 0.3) * Math.exp(-4 / M.PROCESS_S.tauRiseHours);
  r.close('processSWake(0.3, 4) against the closed form', M.processSWake(0.3, 4), expected, 1e-15);
  var expectedFall = 0 + (0.9 - 0) * Math.exp(-3 / M.PROCESS_S.tauFallHours);
  r.close('processSSleep(0.9, 3) against the closed form',
    M.processSSleep(0.9, 3), expectedFall, 1e-15);
  // Sleep window arithmetic across midnight.
  r.ok('asleep at 23:30 with bed 23:00 wake 07:00', M.isAsleep(23.5, 23, 7));
  r.ok('asleep at 02:00', M.isAsleep(2, 23, 7));
  r.ok('awake at 07:00', !M.isAsleep(7, 23, 7));
  r.ok('awake at 22:59', !M.isAsleep(22.98, 23, 7));
  // Process C trough sits the documented distance before wake.
  var trough = M.PROCESS_C.troughHoursBeforeWake;
  r.close('process C is at its minimum ' + trough + ' h before wake',
    M.processC(7 - trough, 7), -1, 1e-15);
  r.close('process C is at its maximum 12 h after that', M.processC(7 - trough + 12, 7), 1, 1e-12);
});

// -- the latest-dose answer ------------------------------------------------

check('latest dose time behaves and is reported as an interval', ['latest'], function (M, r) {
  var sc = M.buildScenario({ wakeHour: 7, bedHour: 23, doses: [{ mg: 100, clockHour: 8 }] });
  var spec = {
    doses: sc.doses, thresholdMg: 50, doseMg: 100, bedOffset: sc.bedOffset,
    sleepHours: 8, pkOptions: sc.pkOptions, stepMinutes: 1
  };
  var band = M.latestDoseTimeBand(M.assign({}, spec, { halfLifeLow: 3, halfLifeHigh: 7 }));
  r.ok('both ends resolved', band.ok, band.ok ? '' :
    'conservative: ' + (band.conservative.reason || '') + ' / optimistic: ' +
    (band.optimistic.reason || ''));
  if (band.ok) {
    r.ok('the slow-metaboliser answer is earlier than the fast one',
      band.conservative.hoursFromStart < band.optimistic.hoursFromStart,
      'h=7 says ' + M.formatHour(sc.startHour + band.conservative.hoursFromStart) +
      ', h=3 says ' + M.formatHour(sc.startHour + band.optimistic.hoursFromStart));
    r.ok('both ends are at or under the threshold',
      band.conservative.peakMg <= 50 + 1e-9 && band.optimistic.peakMg <= 50 + 1e-9,
      'peaks ' + band.conservative.peakMg.toFixed(4) + ' and ' +
      band.optimistic.peakMg.toFixed(4) + ' mg');
    r.ok('the boundary was verified: one step later breaks the threshold',
      band.conservative.boundaryChecked === true && band.optimistic.boundaryChecked === true,
      'conservative ' + band.conservative.boundaryChecked +
      ', optimistic ' + band.optimistic.boundaryChecked);
  }
  // Later dose time means more caffeine at bedtime. Monotone in the direction that matters.
  var earlier = M.totalAmount(
    [{ mg: 100, hoursFromStart: 8 }], sc.bedOffset, 5, sc.pkOptions);
  var later = M.totalAmount(
    [{ mg: 100, hoursFromStart: 12 }], sc.bedOffset, 5, sc.pkOptions);
  r.ok('a later dose leaves more at bedtime', later > earlier,
    '08:00 dose leaves ' + earlier.toFixed(3) + ' mg, 12:00 dose leaves ' + later.toFixed(3) + ' mg');

  // The 'bedtime' constraint gives a systematically later, and more misleading, answer than
  // the sleep-window constraint, because a dose taken at bedtime is not absorbed yet.
  var atBed = M.latestDoseTime(M.assign({}, spec, { halfLifeHours: 5, constraint: 'bedtime' }));
  var window = M.latestDoseTime(M.assign({}, spec, { halfLifeHours: 5, constraint: 'sleep-window' }));
  r.ok('the bedtime-only constraint is looser than the sleep-window constraint',
    atBed.ok && window.ok && atBed.hoursFromStart > window.hoursFromStart,
    'bedtime-only allows ' + M.formatHour(sc.startHour + atBed.hoursFromStart) +
    ', sleep-window allows ' + M.formatHour(sc.startHour + window.hoursFromStart));

  // Impossible requests must come back as ok:false with a reason.
  var over = M.latestDoseTime(M.assign({}, spec, {
    halfLifeHours: 7, thresholdMg: 5,
    doses: [{ mg: 400, hoursFromStart: 10 }]
  }));
  r.ok('an already-over-threshold baseline returns ok:false with a reason',
    over.ok === false && /already listed/.test(over.reason), over.reason);
  var huge = M.latestDoseTime(M.assign({}, spec, {
    halfLifeHours: 7, thresholdMg: 10, doseMg: 400, doses: []
  }));
  r.ok('a dose too large to fit under the threshold returns ok:false with a reason',
    huge.ok === false && /earliest allowed time/.test(huge.reason), huge.reason);
});

// -- failing loudly --------------------------------------------------------

check('bad input fails loudly rather than silently', ['guards'], function (M, r) {
  r.throws('negative dose', function () { M.amountFromDose(-1, 1, 5); });
  r.throws('zero half-life', function () { M.amountFromDose(100, 1, 0); });
  r.throws('NaN half-life', function () { M.amountFromDose(100, 1, NaN); });
  r.throws('unknown mode', function () { M.amountFromDose(100, 1, 5, { mode: 'magic' }); });
  r.throws('inverted half-life band', function () {
    M.caffeineBand([], [0, 1], 7, 3);
  });
  r.throws('inverted dose range', function () {
    M.doseMgOf({ mgLow: 300, mgHigh: 100 }, 'low');
  });
  r.throws('unknown dose side', function () { M.doseMgOf({ mg: 100 }, 'sideways'); });
  r.throws('unknown constraint', function () {
    M.latestDoseTime({ thresholdMg: 50, doseMg: 100, bedOffset: 16, halfLifeHours: 5,
      constraint: 'whenever' });
  });
  // tmax physically incompatible with the half-life must throw rather than silently
  // substituting a different curve.
  r.throws('tmax that no absorption rate can produce', function () {
    M.solveAbsorptionRate(0.2, 3);
  });
  r.ok('a solvable tmax does not throw', M.solveAbsorptionRate(5, 0.75) > 0);
  r.throws('mismatched series lengths in crashMetrics', function () {
    M.crashMetrics([0, 1], [0.5], [0.5, 0.6]);
  });
  r.ok('an unknown drink id returns null rather than a plausible default',
    M.drinkById('flat white with three sugars') === null);
  r.ok('a known drink id resolves', M.drinkById('espresso') !== null);
});

check('plasma concentration conversion', ['guards'], function (M, r) {
  // 200 mg in 0.6 L/kg * 70 kg = 42 L gives 4.761904... mg/L, computed by hand.
  r.close('200 mg, 70 kg, 0.6 L/kg', M.plasmaConcentration(200, 70, 0.6), 200 / 42, 1e-15);
  r.close('same figure written out', M.plasmaConcentration(200, 70, 0.6), 4.761904761904762, 1e-15);
  r.throws('zero body mass', function () { M.plasmaConcentration(200, 0, 0.6); });
});

check('every citation resolves and every citation is used', ['citations'], function (M, r) {
  var used = M.citedKeys();
  var missing = used.filter(function (k) { return !M.CITATIONS[k]; });
  r.ok('all ' + used.length + ' cited keys resolve in CITATIONS', missing.length === 0,
    missing.length ? 'unresolved: ' + missing.join(', ') : '');
  var defined = Object.keys(M.CITATIONS);
  var unused = defined.filter(function (k) { return used.indexOf(k) === -1; });
  r.ok('no citation is defined but unused', unused.length === 0,
    unused.length ? 'unused: ' + unused.join(', ') : defined.length + ' defined, all used');
  var noText = defined.filter(function (k) {
    return !M.CITATIONS[k].text || M.CITATIONS[k].text.length < 20;
  });
  r.ok('every citation has real text', noText.length === 0, noText.join(', '));
  // Every drink carries a range and a citation.
  var badDrinks = M.DRINKS.filter(function (d) {
    return !(d.highMg >= d.lowMg) || !d.cite || !d.cite.length || !d.serving;
  });
  r.ok('every drink has a low/high range, a serving size and a citation',
    badDrinks.length === 0, badDrinks.map(function (d) { return d.id; }).join(', '));
  r.ok('the masking parameters are flagged as unfitted', M.MASKING.fitted === false,
    'MASKING.fitted is ' + M.MASKING.fitted);
});

check('no em dash anywhere in the model source', ['style'], function (M, r) {
  var src = fs.readFileSync(MODEL_PATH, 'utf8');
  var count = (src.match(/—/g) || []).length;
  r.exact('em dash count in src/model.js', count, 0);
});

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function runAll(M, only) {
  var results = [];
  CHECKS.forEach(function (c) {
    if (only && only.indexOf(c.name) === -1) return;
    var r = new Rec(c.name);
    try {
      c.fn(M, r);
    } catch (e) {
      r.fails.push('threw: ' + e.message);
      r.lines.push('    FAIL threw ' + e.stack.split('\n').slice(0, 3).join(' | '));
    }
    results.push(r);
  });
  return results;
}

function report(title, results) {
  var failed = results.filter(function (r) { return r.fails.length; });
  console.log(title);
  results.forEach(function (r) {
    var bad = r.fails.length > 0;
    if (QUIET && !bad) return;
    console.log('  ' + (bad ? 'FAIL  ' : 'ok    ') + r.name);
    if (!QUIET || bad) r.lines.forEach(function (l) { console.log(l); });
  });
  return failed;
}

function main() {
  var real = loadModel();
  var results = runAll(real);
  var failed = report('caffeine-clock model checks (' + CHECKS.length + ' checks)', results);

  console.log('');
  console.log('negative controls: the checks above must FAIL on a deliberately broken model');

  var ncFailures = [];

  // Negative control 1: no elimination at all.
  var stubbed = loadModel(PATCH_NO_ELIMINATION);
  var mustFailDecay = [
    'one half-life leaves exactly half',
    'n half-lives leave dose / 2^n',
    'with no further doses the curve strictly decreases',
    'mass balance: remaining + eliminated + unabsorbed = dose'
  ];
  var nc1 = runAll(stubbed, mustFailDecay);
  console.log('  1. elimination stubbed out (the curve never decays)');
  mustFailDecay.forEach(function (name) {
    var r = nc1.filter(function (x) { return x.name === name; })[0];
    if (!r) { ncFailures.push('negative control 1 could not find check: ' + name); return; }
    if (r.fails.length === 0) {
      console.log('     BROKEN  "' + name + '" still passed on a model that never eliminates');
      ncFailures.push('check cannot fail: ' + name);
    } else {
      console.log('     ok      "' + name + '" failed as required (' + r.fails.length +
        ' assertion(s): ' + r.fails.slice(0, 2).join('; ') + ')');
    }
  });
  // The stub must also still be a working program, so a syntax error cannot masquerade as a
  // successful negative control.
  try {
    var v = stubbed.amountFromDose(200, 50, 5, { mode: 'instant' });
    if (v !== 200) {
      ncFailures.push('the no-elimination stub did not behave as intended: got ' + v +
        ' mg left after 50 h, expected the full 200 mg');
      console.log('     BROKEN  the stub itself is wrong: ' + v + ' mg after 50 h');
    } else {
      console.log('     ok      the stub is a running model: 200 mg still 200 mg after 50 h');
    }
  } catch (e) {
    ncFailures.push('the no-elimination stub threw instead of running: ' + e.message);
  }

  // Negative control 2: the band collapsed to a single line.
  var collapsed = loadModel(PATCH_COLLAPSED_BAND);
  var mustFailBand = [
    'the uncertainty band widens with time',
    'no headline number is ever reported as a point',
    'dose uncertainty propagates alongside half-life uncertainty'
  ];
  var nc2 = runAll(collapsed, mustFailBand);
  console.log('  2. the uncertainty band collapsed to a single point');
  mustFailBand.forEach(function (name) {
    var r = nc2.filter(function (x) { return x.name === name; })[0];
    if (!r) { ncFailures.push('negative control 2 could not find check: ' + name); return; }
    if (r.fails.length === 0) {
      console.log('     BROKEN  "' + name + '" still passed on a model with no band at all');
      ncFailures.push('check cannot fail: ' + name);
    } else {
      console.log('     ok      "' + name + '" failed as required (' + r.fails.length +
        ' assertion(s): ' + r.fails.slice(0, 2).join('; ') + ')');
    }
  });
  try {
    var cb = collapsed.caffeineBandAt([{ mg: 200, hoursFromStart: 0 }], 8, 3, 7,
      { mode: 'absorption', tmaxHours: 0.75 });
    if (cb.high !== cb.low) {
      ncFailures.push('the collapsed-band stub still produced a band of width ' +
        (cb.high - cb.low));
      console.log('     BROKEN  the stub still has a band of width ' + (cb.high - cb.low));
    } else {
      console.log('     ok      the stub is a running model with a zero-width band at 8 h');
    }
  } catch (e) {
    ncFailures.push('the collapsed-band stub threw instead of running: ' + e.message);
  }

  console.log('');
  var total = 0;
  results.forEach(function (r) { total += r.lines.length; });
  console.log('summary: ' + (results.length - failed.length) + '/' + results.length +
    ' checks passed, ' + total + ' assertions printed, ' +
    ncFailures.length + ' negative-control problem(s)');
  if (failed.length) {
    console.log('failed checks: ' + failed.map(function (r) { return r.name; }).join(', '));
  }
  ncFailures.forEach(function (m) { console.log('negative control problem: ' + m); });
  if (failed.length || ncFailures.length) process.exit(1);
  console.log('PASS');
}

main();

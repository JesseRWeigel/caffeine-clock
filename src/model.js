/**
 * caffeine-clock core model.
 *
 * Pure deterministic math. No I/O, no network, no DOM. Loadable in Node for tests and
 * inlined verbatim into index.html by scripts/build.js.
 *
 * Two independent pieces of published science live here:
 *
 *   1. Caffeine pharmacokinetics. First-order elimination, optionally with a first-order
 *      absorption phase. The elimination half-life is an INPUT with a wide default band,
 *      because it varies between healthy adults by a factor of several (see CITATIONS.nehlig2018).
 *      Every curve this file produces for display is a band over that range, never one line.
 *
 *   2. The two-process model of sleep regulation (CITATIONS.borbely1982, CITATIONS.daan1984).
 *      Process S is homeostatic sleep pressure. Process C is the circadian signal. Caffeine
 *      appears nowhere in the process S equations, which is the point: caffeine antagonises
 *      adenosine receptors (CITATIONS.fredholm1999) and blunts the EEG expression of sleep
 *      pressure (CITATIONS.landolt2008), while S itself keeps accumulating.
 *
 * Every numeric constant below carries a `cite` key that resolves in CITATIONS.
 * test/model.test.js fails if any cite key does not resolve.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CaffeineModel = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Citations. Keys are referenced by every displayed number.
  // ---------------------------------------------------------------------------

  var CITATIONS = {
    borbely1982: {
      text: 'Borbély AA (1982). A two process model of sleep regulation. Human Neurobiology 1(3):195-204.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/7185792/'
    },
    daan1984: {
      text: 'Daan S, Beersma DGM, Borbély AA (1984). Timing of human sleep: recovery process gated by a circadian pacemaker. American Journal of Physiology 246(2):R161-R183.',
      url: 'https://doi.org/10.1152/ajpregu.1984.246.2.R161'
    },
    borbely2016: {
      text: 'Borbély AA, Daan S, Wirz-Justice A, Deboer T (2016). The two-process model of sleep regulation: a reappraisal. Journal of Sleep Research 25(2):131-143.',
      url: 'https://doi.org/10.1111/jsr.12371'
    },
    dijk1994: {
      text: 'Dijk DJ, Czeisler CA (1994). Paradoxical timing of the circadian rhythm of sleep propensity serves to consolidate sleep and wakefulness in humans. Neuroscience Letters 166(1):63-68.',
      url: 'https://doi.org/10.1016/0304-3940(94)90841-9'
    },
    strogatz1987: {
      text: 'Strogatz SH, Kronauer RE, Czeisler CA (1987). Circadian pacemaker interferes with sleep onset at specific times each day: role in insomnia. American Journal of Physiology 253(1):R172-R178.',
      url: 'https://doi.org/10.1152/ajpregu.1987.253.1.R172'
    },
    fredholm1999: {
      text: 'Fredholm BB, Bättig K, Holmén J, Nehlig A, Zvartau EE (1999). Actions of caffeine in the brain with special reference to factors that contribute to its widespread use. Pharmacological Reviews 51(1):83-133.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/10049999/'
    },
    blanchard1983: {
      text: 'Blanchard J, Sawers SJA (1983). The absolute bioavailability of caffeine in man. European Journal of Clinical Pharmacology 24(1):93-98.',
      url: 'https://doi.org/10.1007/BF00613933'
    },
    arnaud2011: {
      text: 'Arnaud MJ (2011). Pharmacokinetics and metabolism of natural methylxanthines in animal and man. Handbook of Experimental Pharmacology 200:33-91.',
      url: 'https://doi.org/10.1007/978-3-642-13443-2_3'
    },
    nehlig2018: {
      text: 'Nehlig A (2018). Interindividual differences in caffeine metabolism and factors driving caffeine consumption. Pharmacological Reviews 70(2):384-411.',
      url: 'https://doi.org/10.1124/pr.117.014407'
    },
    gu1992: {
      text: 'Gu L, Gonzalez FJ, Kalow W, Tang BK (1992). Biotransformation of caffeine, paraxanthine, theobromine and theophylline by cDNA-expressed human CYP1A2 and CYP2E1. Pharmacogenetics 2(2):73-77.',
      url: 'https://doi.org/10.1097/00008571-199204000-00004'
    },
    sachse1999: {
      text: 'Sachse C, Brockmöller J, Bauer S, Roots I (1999). Functional significance of a C to A polymorphism in intron 1 of the cytochrome P450 CYP1A2 gene tested with caffeine. British Journal of Clinical Pharmacology 47(4):445-449.',
      url: 'https://doi.org/10.1046/j.1365-2125.1999.00898.x'
    },
    landolt1995: {
      text: 'Landolt HP, Werth E, Borbély AA, Dijk DJ (1995). Caffeine intake (200 mg) in the morning affects human sleep and EEG power spectra at night. Brain Research 675(1-2):67-74.',
      url: 'https://doi.org/10.1016/0006-8993(95)00040-W'
    },
    landolt2008: {
      text: 'Landolt HP (2008). Sleep homeostasis: a role for adenosine in humans? Biochemical Pharmacology 75(11):2070-2079.',
      url: 'https://doi.org/10.1016/j.bcp.2008.02.024'
    },
    drake2013: {
      text: 'Drake C, Roehrs T, Shambroom J, Roth T (2013). Caffeine effects on sleep taken 0, 3, or 6 hours before going to bed. Journal of Clinical Sleep Medicine 9(11):1195-1200.',
      url: 'https://doi.org/10.5664/jcsm.3170'
    },
    efsa2015: {
      text: 'EFSA Panel on Dietetic Products, Nutrition and Allergies (2015). Scientific Opinion on the safety of caffeine. EFSA Journal 13(5):4102.',
      url: 'https://doi.org/10.2903/j.efsa.2015.4102'
    },
    fda2018: {
      text: 'U.S. Food and Drug Administration. Spilling the Beans: How Much Caffeine is Too Much? FDA Consumer Update.',
      url: 'https://www.fda.gov/consumers/consumer-updates/spilling-beans-how-much-caffeine-too-much'
    },
    mccusker2003: {
      text: 'McCusker RR, Goldberger BA, Cone EJ (2003). Caffeine content of specialty coffees. Journal of Analytical Toxicology 27(7):520-522.',
      url: 'https://doi.org/10.1093/jat/27.7.520'
    },
    mccusker2006: {
      text: 'McCusker RR, Fuehrlein B, Goldberger BA, Gold MS, Cone EJ (2006). Caffeine content of decaffeinated coffee. Journal of Analytical Toxicology 30(8):611-613.',
      url: 'https://doi.org/10.1093/jat/30.8.611'
    },
    crozier2012: {
      text: 'Crozier TWM, Stalmach A, Lean MEJ, Crozier A (2012). Espresso coffees, caffeine and chlorogenic acid intake: potential health implications. Food & Function 3(1):30-33.',
      url: 'https://doi.org/10.1039/c1fo10240k'
    },
    usda: {
      text: 'U.S. Department of Agriculture, Agricultural Research Service. FoodData Central.',
      url: 'https://fdc.nal.usda.gov/'
    },
    label: {
      text: 'Manufacturer declared caffeine content printed on the product label or published on the manufacturer product page.',
      url: ''
    }
  };

  // ---------------------------------------------------------------------------
  // Pharmacokinetic parameters
  // ---------------------------------------------------------------------------

  // Reported elimination half-lives in healthy non-pregnant adults. Reported means cluster
  // near 5 h. Individual values across studies span roughly 2 to 10 h before any of the
  // modifiers in HALF_LIFE_MODIFIERS are applied. Two nested bands are published here and
  // every headline number in this project is reported against both of them:
  //
  //   default band    3 to 7 h    the range most reviews summarise for healthy adults
  //   population band 2 to 10 h   the spread of individual values reported across studies
  //
  // There is no default single value anywhere in this file. A point estimate is available
  // only as `midOf`, and it exists to draw a reference line inside a band that is always
  // drawn with it.
  var HALF_LIFE = {
    defaultLow: 3,
    defaultHigh: 7,
    populationLow: 2,
    populationHigh: 10,
    hardMin: 1,
    hardMax: 24,
    cite: ['fredholm1999', 'nehlig2018', 'arnaud2011'],
    caveat: 'Reported half-life in healthy adults is commonly summarised as 3 to 7 hours, ' +
      'around a mean near 5 hours, and individual values span roughly 2 to 10 hours across ' +
      'studies. There is no way for this page to know yours. Roughly 95 percent of caffeine ' +
      'clearance runs through the liver enzyme CYP1A2, so anything that changes CYP1A2 ' +
      'activity moves the whole curve.'
  };

  // Time to peak plasma concentration after oral ingestion. Absorption is rapid and
  // essentially complete, with bioavailability near 100 percent.
  var TMAX = {
    defaultHours: 0.75,
    hardMin: 0.1,
    hardMax: 3,
    cite: ['blanchard1983', 'fredholm1999', 'arnaud2011'],
    caveat: 'Peak plasma caffeine is reported roughly 15 to 120 minutes after ingestion, ' +
      'depending on the drink, stomach contents and the individual. Absorption is close to ' +
      'complete, so the total area under the curve barely depends on this number, but the ' +
      'shape of the first hour does.'
  };

  // Documented, directional modifiers. Displayed as a read-only reference table. The tool
  // deliberately does not apply these for you, because doing so would amount to estimating
  // your personal pharmacokinetics, which it cannot do.
  var HALF_LIFE_MODIFIERS = [
    {
      factor: 'CYP1A2 genotype (rs762551, the intron 1 C to A variant)',
      direction: 'Associated with differences in CYP1A2 inducibility and caffeine metabolism.',
      uncertainty: 'How much of the between-person variance in caffeine pharmacokinetics this ' +
        'variant actually explains is contested, and reported effects are inconsistent. Treat a ' +
        'consumer genotype report as weak evidence about your own curve.',
      cite: ['sachse1999', 'nehlig2018']
    },
    {
      factor: 'Combined oral contraceptives',
      direction: 'Caffeine clearance is reduced, with half-life reported roughly doubled.',
      uncertainty: 'Effect size varies with formulation and dose.',
      cite: ['nehlig2018']
    },
    {
      factor: 'Pregnancy',
      direction: 'Clearance falls progressively; half-life is reported to rise several-fold by the third trimester.',
      uncertainty: 'This tool is not built for pregnancy. Reported third-trimester values vary widely.',
      cite: ['nehlig2018', 'arnaud2011']
    },
    {
      factor: 'Cigarette smoking',
      direction: 'Induces CYP1A2. Half-life is reported roughly 30 to 50 percent shorter.',
      uncertainty: 'Depends on amount smoked, and reverses over days to weeks after quitting.',
      cite: ['nehlig2018']
    },
    {
      factor: 'Liver disease',
      direction: 'Clearance falls; half-life is reported prolonged many-fold in severe cirrhosis.',
      uncertainty: 'Ranges reported in liver disease are far outside this page’s default band. ' +
        'Do not use this page to reason about caffeine with liver disease.',
      cite: ['nehlig2018', 'arnaud2011']
    },
    {
      factor: 'Infancy and early childhood',
      direction: 'CYP1A2 is immature; neonatal half-life is measured in days, not hours.',
      uncertainty: 'This page is for adults. The equations here do not describe a child.',
      cite: ['arnaud2011']
    }
  ];

  // Apparent volume of distribution, used only to convert modelled body content in mg into a
  // plasma concentration in mg/L so the numbers can be compared with the concentrations
  // reported in pharmacology papers. Caffeine distributes into total body water.
  var VD = {
    litresPerKg: 0.6,
    hardMin: 0.4,
    hardMax: 0.9,
    cite: ['blanchard1983', 'arnaud2011'],
    caveat: 'Roughly 0.6 L/kg is the commonly reported apparent volume of distribution. ' +
      'Converting body content to a plasma concentration therefore inherits both this ' +
      'uncertainty and the uncertainty in your body mass, so the mg/L figures here are ' +
      'coarser than the mg figures they come from.'
  };

  var CYP1A2_SHARE = {
    percent: 95,
    cite: ['gu1992', 'nehlig2018'],
    note: 'Approximately 95 percent of caffeine’s primary metabolism is CYP1A2-mediated.'
  };

  // ---------------------------------------------------------------------------
  // Two-process model parameters
  // ---------------------------------------------------------------------------

  // Process S rises during wake as a saturating exponential toward an upper asymptote and
  // falls during sleep toward a lower asymptote, with the time constants of the classic
  // formulation. Units are arbitrary and normalised to 0..1.
  var PROCESS_S = {
    tauRiseHours: 18.2,
    tauFallHours: 4.2,
    upperAsymptote: 1,
    lowerAsymptote: 0,
    cite: ['borbely1982', 'daan1984', 'borbely2016'],
    caveat: 'Process S is in arbitrary units on 0 to 1. It has no reading in milligrams and ' +
      'it is not a clinical measurement. ' +
      'The time constants are the population values of the classic formulation. Individual ' +
      'kinetics of sleep pressure differ, and the reappraisal of the model discusses where the ' +
      'single-exponential form breaks down.'
  };

  // Process C. The classic model modulates the sleep thresholds with a skewed sinusoid.
  // This page draws the first harmonic only, which is a visible simplification: a pure
  // sinusoid puts the wake-promoting peak exactly 12 h from the trough, whereas the measured
  // wake maintenance zone sits in the 2 to 3 h before habitual bedtime, later than that.
  var PROCESS_C = {
    periodHours: 24,
    troughHoursBeforeWake: 2,
    cite: ['daan1984', 'dijk1994', 'strogatz1987', 'borbely2016'],
    caveat: 'Drawn as a single sinusoid in arbitrary units. Its amplitude is NOT on the same ' +
      'scale as process S and the two are deliberately not added together here, because the ' +
      'relative weighting is a model-fitting choice this page will not invent. The phase is ' +
      'guessed from your stated wake time using the clinical approximation that the circadian ' +
      'trough falls about 2 hours before habitual wake. Real phase needs melatonin or ' +
      'temperature measurement.'
  };

  // Caffeine's effect on process S.
  //
  // Read this before reading the code below it, because the arithmetic is easy and the
  // interpretation is where people go wrong.
  //
  // Adenosine accumulates during wake and is one of the signals that carries homeostatic
  // sleep pressure. Caffeine is a competitive antagonist at adenosine A1 and A2A receptors,
  // so it occupies the receptor the signal would otherwise act on. The accumulated pressure
  // stays exactly where it was. What changes is how much of it reaches you.
  //
  // Two consequences follow, and both are modelled here:
  //
  //   1. Caffeine appears NOWHERE in processSWake or processSSleep. Those functions describe
  //      the true underlying process S, and they are written so that no caffeine argument
  //      can be passed to them. If a future edit adds one, that is a bug.
  //   2. The crash is the gap closing. Felt pressure is true S minus the masked part. As
  //      caffeine clears, the masked part shrinks back toward zero and felt pressure rises
  //      to meet a true S that has been climbing the whole time. Felt pressure can therefore
  //      rise faster than true S ever does, which is what a crash is.
  //
  // The occupancy curve below is a plain Hill/Emax saturation in modelled body content. Its
  // two numbers are a STATED ILLUSTRATIVE ASSUMPTION and are not fitted to any dataset. No
  // published model gives a validated quantitative mapping from plasma caffeine to a
  // fraction of process S masked. They are exposed as inputs, and the page draws the felt
  // curve as a band over them, precisely so that nobody reads a number off this part of the
  // model and believes it. The direction of the effect is well supported. The scale is not.
  var MASKING = {
    ec50Mg: 100,
    ec50Low: 50,
    ec50High: 200,
    emax: 0.7,
    emaxLow: 0.4,
    emaxHigh: 0.9,
    hill: 1,
    fitted: false,
    cite: ['fredholm1999', 'landolt2008', 'landolt1995'],
    caveat: 'The mechanism (competitive adenosine receptor antagonism, reduced EEG ' +
      'expression of sleep pressure) is well supported. The two numbers that turn milligrams ' +
      'into a fraction of process S masked are an illustrative assumption of this page with ' +
      'no fitted source, which is why they are drawn as a band and exposed as inputs. Do not ' +
      'quote a masked-pressure figure from this page as a measurement.'
  };

  // ---------------------------------------------------------------------------
  // Caffeine content of common drinks. Ranges, never single values.
  // ---------------------------------------------------------------------------

  var DRINKS = [
    {
      id: 'brewed-coffee',
      label: 'Brewed coffee',
      serving: '8 fl oz / 240 mL',
      lowMg: 80,
      highMg: 100,
      cite: ['fda2018', 'usda'],
      note: 'The FDA quotes 80 to 100 mg for an 8 oz cup. Measured retail specialty coffee is ' +
        'far wider than that: the same 16 oz brewed coffee from one shop was measured between ' +
        '259 and 564 mg on six consecutive days, so 130 to 282 mg per 8 oz.',
      wideCite: ['mccusker2003']
    },
    {
      id: 'specialty-drip-large',
      label: 'Large specialty drip coffee, as actually measured',
      serving: '16 fl oz / 470 mL',
      lowMg: 259,
      highMg: 564,
      cite: ['mccusker2003'],
      note: 'Same shop, same menu item, six consecutive days. This entry exists to show that ' +
        'brew variability is larger than most of the differences people worry about.'
    },
    {
      id: 'espresso',
      label: 'Espresso, one shot',
      serving: '~30 mL',
      lowMg: 51,
      highMg: 322,
      cite: ['crozier2012'],
      note: 'Twenty espressos bought from twenty coffee shops in one city contained 51 to 322 mg ' +
        'of caffeine per serving. Serving volume also varied. A label figure near 60 to 80 mg is ' +
        'a convention that says nothing about the cup in front of you.'
    },
    {
      id: 'instant-coffee',
      label: 'Instant coffee',
      serving: '8 fl oz / 240 mL',
      lowMg: 27,
      highMg: 173,
      cite: ['usda', 'mccusker2003'],
      note: 'Depends entirely on how much powder went in.'
    },
    {
      id: 'decaf-coffee',
      label: 'Decaffeinated coffee',
      serving: '8 fl oz / 240 mL',
      lowMg: 2,
      highMg: 15,
      cite: ['fda2018', 'mccusker2006'],
      note: 'Decaffeinated is not caffeine free. Measured 16 oz decaf servings contained ' +
        'roughly 9 to 14 mg.'
    },
    {
      id: 'black-tea',
      label: 'Black tea',
      serving: '8 fl oz / 240 mL',
      lowMg: 30,
      highMg: 50,
      cite: ['fda2018', 'usda'],
      note: 'Steep time and leaf quantity dominate.'
    },
    {
      id: 'green-tea',
      label: 'Green tea',
      serving: '8 fl oz / 240 mL',
      lowMg: 30,
      highMg: 50,
      cite: ['fda2018', 'usda'],
      note: 'The FDA quotes the same 30 to 50 mg range for green and black tea.'
    },
    {
      id: 'energy-drink',
      label: 'Energy drink, generic',
      serving: '8 fl oz / 240 mL',
      lowMg: 40,
      highMg: 250,
      cite: ['fda2018'],
      note: 'The widest labelled range of anything in this table. Read the can.'
    },
    {
      id: 'red-bull',
      label: 'Red Bull',
      serving: '8.4 fl oz / 250 mL can',
      lowMg: 80,
      highMg: 80,
      cite: ['label'],
      note: 'Single declared label value, not a measured range. Declared values are not ' +
        'guaranteed to match any individual can.'
    },
    {
      id: 'monster',
      label: 'Monster Energy, original',
      serving: '16 fl oz / 473 mL can',
      lowMg: 160,
      highMg: 160,
      cite: ['label'],
      note: 'Single declared label value, not a measured range.'
    },
    {
      id: 'cola',
      label: 'Cola soft drink',
      serving: '12 fl oz / 355 mL can',
      lowMg: 30,
      highMg: 47,
      cite: ['usda', 'label'],
      note: 'Diet colas are often at the higher end of this range than their sugared versions.'
    },
    {
      id: 'dark-chocolate',
      label: 'Dark chocolate, 70 to 85 percent cacao',
      serving: '1 oz / 28 g',
      lowMg: 15,
      highMg: 25,
      cite: ['usda'],
      note: 'Scales with cacao percentage.'
    },
    {
      id: 'caffeine-tablet',
      label: 'Caffeine tablet',
      serving: '1 tablet',
      lowMg: 100,
      highMg: 200,
      cite: ['label'],
      note: 'Declared label strength. Tablets are the only entry here whose dose is actually known.'
    }
  ];

  // Population-level findings worth knowing, quoted as findings and not as instructions.
  var FINDINGS = [
    {
      claim: '400 mg of caffeine taken 6 hours before bedtime measurably disrupted sleep in a ' +
        'controlled trial, reducing objectively measured total sleep time by more than an hour ' +
        'relative to placebo. Participants did not reliably notice.',
      cite: ['drake2013'],
      caveat: 'Twelve healthy normal sleepers, one dose level. It says an effect exists at that ' +
        'timing, not what will happen to you.'
    },
    {
      claim: '200 mg of caffeine taken in the morning still altered sleep EEG the following ' +
        'night, including reduced slow-wave activity.',
      cite: ['landolt1995'],
      caveat: 'Small crossover study in young men.'
    },
    {
      claim: 'Caffeine is a competitive antagonist at adenosine A1 and A2A receptors. It blocks ' +
        'the signal that accumulated sleep pressure uses, and it reduces the EEG expression of ' +
        'that pressure. It does not metabolise or discharge the pressure itself.',
      cite: ['fredholm1999', 'landolt2008'],
      caveat: 'The adenosine account of sleep homeostasis in humans is well supported but not complete.'
    },
    {
      claim: 'EFSA concluded that single doses up to 200 mg, and habitual intake up to 400 mg ' +
        'per day, do not raise safety concerns for healthy non-pregnant adults, and noted that ' +
        'doses around 100 mg close to bedtime may affect sleep onset and duration in some adults.',
      cite: ['efsa2015'],
      caveat: 'A population safety assessment. It is not a recommendation for you and this page ' +
        'is not making one.'
    }
  ];

  // ---------------------------------------------------------------------------
  // Pharmacokinetics
  // ---------------------------------------------------------------------------

  /** ES5-safe shallow copy, so this file needs no transpile step to run in a browser. */
  function assign(target) {
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i];
      if (!src) continue;
      for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k];
    }
    return target;
  }

  function requireFinite(name, value) {
    if (typeof value !== 'number' || !isFinite(value)) {
      throw new TypeError(name + ' must be a finite number, got ' + String(value));
    }
    return value;
  }

  function requirePositive(name, value) {
    requireFinite(name, value);
    if (value <= 0) throw new RangeError(name + ' must be greater than zero, got ' + value);
    return value;
  }

  /** Elimination rate constant, per hour, from a half-life in hours. */
  function eliminationRate(halfLifeHours) {
    return Math.LN2 / requirePositive('halfLifeHours', halfLifeHours);
  }

  /**
   * Fraction of an instantaneously absorbed dose still in the body after `hours`.
   * Exactly 0.5 after one half-life, 0.25 after two. Hand-checkable by construction.
   */
  function decayFraction(hours, halfLifeHours) {
    requireFinite('hours', hours);
    requirePositive('halfLifeHours', halfLifeHours);
    if (hours <= 0) return hours === 0 ? 1 : 0;
    return Math.pow(0.5, hours / halfLifeHours);
  }

  /**
   * Absorption rate constant ka, per hour, such that the one-compartment model with
   * first-order absorption peaks exactly at tmaxHours.
   *
   * tmax = ln(ka/ke) / (ka - ke), so ka is the root of f(ka) = ln(ka/ke) - tmax*(ka - ke)
   * above ka = 1/tmax, where f is strictly decreasing. Bisection, no dependencies.
   *
   * Throws when the request is physically inconsistent, which happens when elimination is
   * fast enough that no absorption rate can put the peak that late (ke >= 1/tmax). Callers
   * must handle this rather than silently substituting a different curve.
   */
  function solveAbsorptionRate(halfLifeHours, tmaxHours) {
    var ke = eliminationRate(halfLifeHours);
    requirePositive('tmaxHours', tmaxHours);
    if (ke >= 1 / tmaxHours) {
      throw new RangeError(
        'no absorption rate can place the peak at tmax=' + tmaxHours + ' h with a half-life of ' +
        halfLifeHours + ' h (elimination rate ' + ke.toFixed(4) + '/h is at or above 1/tmax). ' +
        'Reduce tmax or raise the half-life.'
      );
    }
    var f = function (ka) { return Math.log(ka / ke) - tmaxHours * (ka - ke); };
    var lo = 1 / tmaxHours;   // f(lo) > 0 whenever ke < 1/tmax
    var hi = lo * 2;
    var guard = 0;
    while (f(hi) > 0) {
      hi *= 2;
      if (++guard > 200) throw new RangeError('absorption rate solve failed to bracket a root');
    }
    for (var i = 0; i < 200; i++) {
      var mid = 0.5 * (lo + hi);
      if (f(mid) > 0) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  // The bisection above costs 200 iterations and the dose-timing search calls it hundreds of
  // thousands of times with the same two arguments. Memoised on the exact argument pair, so
  // the cached value is bit-identical to the computed one. Cleared by clearCaches() in tests.
  var kaCache = {};
  var kaCacheHits = 0;

  function absorptionRate(halfLifeHours, tmaxHours) {
    var key = halfLifeHours + '|' + tmaxHours;
    if (Object.prototype.hasOwnProperty.call(kaCache, key)) {
      kaCacheHits++;
      return kaCache[key];
    }
    var v = solveAbsorptionRate(halfLifeHours, tmaxHours);
    kaCache[key] = v;
    return v;
  }

  function clearCaches() {
    kaCache = {};
    kaCacheHits = 0;
    return true;
  }

  /**
   * Caffeine in the body from one dose, `hoursSince` hours after ingestion, in mg.
   *
   * mode 'instant'    : A(t) = D * 2^(-t/h). The idealised bolus. Overstates the first hour.
   * mode 'absorption' : one-compartment, first-order in and first-order out,
   *                     A(t) = D * ka/(ka-ke) * (e^(-ke t) - e^(-ka t)),
   *                     with bioavailability taken as 1 (absorption is near complete).
   *
   * Both are real code paths reachable from the UI.
   */
  function amountFromDose(doseMg, hoursSince, halfLifeHours, options) {
    requireFinite('doseMg', doseMg);
    if (doseMg < 0) throw new RangeError('doseMg must not be negative, got ' + doseMg);
    requireFinite('hoursSince', hoursSince);
    requirePositive('halfLifeHours', halfLifeHours);
    var opts = options || {};
    var mode = opts.mode || 'absorption';
    if (mode !== 'instant' && mode !== 'absorption') {
      throw new RangeError('unknown mode: ' + String(mode));
    }
    if (hoursSince < 0 || doseMg === 0) return 0;
    if (mode === 'instant') return doseMg * decayFraction(hoursSince, halfLifeHours);

    var ke = eliminationRate(halfLifeHours);
    var tmax = opts.tmaxHours === undefined ? TMAX.defaultHours : opts.tmaxHours;
    var ka = absorptionRate(halfLifeHours, tmax);
    if (hoursSince === 0) return 0;
    // ka > ke strictly, guaranteed by solveAbsorptionRate, so the denominator is safe.
    return doseMg * (ka / (ka - ke)) *
      (Math.exp(-ke * hoursSince) - Math.exp(-ka * hoursSince));
  }

  /**
   * Mass balance for one dose at time `hoursSince`, in mg.
   *
   * Every milligram swallowed is in exactly one of three places: still in the gut and not yet
   * absorbed, in the body, or eliminated. Bioavailability is taken as 1, so nothing leaves by
   * a fourth route and the three must sum to the dose exactly. That identity is not a
   * modelling choice, it is arithmetic, so the test suite asserts it to floating point
   * tolerance and any accumulation bug in amountFromDose breaks it.
   *
   *   instant mode:    unabsorbed is 0 by definition
   *   absorption mode: unabsorbed(t) = D * e^(-ka t)
   *
   * `eliminated` is derived from the closed-form AUC. test/model.test.js recomputes the same
   * quantity by numerically integrating amountFromDose with Simpson's rule, which shares no
   * code with the closed form, because a check that reuses the expression it is checking
   * cannot catch an error in that expression.
   */
  function aucFromDose(doseMg, hours, halfLifeHours, options) {
    requireFinite('doseMg', doseMg);
    requireFinite('hours', hours);
    requirePositive('halfLifeHours', halfLifeHours);
    var opts = options || {};
    var mode = opts.mode || 'absorption';
    if (hours <= 0 || doseMg === 0) return 0;
    var ke = eliminationRate(halfLifeHours);
    if (mode === 'instant') return doseMg * (1 - Math.exp(-ke * hours)) / ke;
    if (mode !== 'absorption') throw new RangeError('unknown mode: ' + String(mode));
    var tmax = opts.tmaxHours === undefined ? TMAX.defaultHours : opts.tmaxHours;
    var ka = absorptionRate(halfLifeHours, tmax);
    return doseMg * (ka / (ka - ke)) *
      ((1 - Math.exp(-ke * hours)) / ke - (1 - Math.exp(-ka * hours)) / ka);
  }

  /** Total AUC from time zero to infinity. Equals dose / ke for any bioavailable-1 model. */
  function aucTotal(doseMg, halfLifeHours) {
    return requireFinite('doseMg', doseMg) / eliminationRate(halfLifeHours);
  }

  function massBalance(doseMg, hours, halfLifeHours, options) {
    var opts = options || {};
    var mode = opts.mode || 'absorption';
    var ke = eliminationRate(halfLifeHours);
    var remaining = amountFromDose(doseMg, hours, halfLifeHours, opts);
    var eliminated = ke * aucFromDose(doseMg, hours, halfLifeHours, opts);
    var unabsorbed = 0;
    if (mode === 'absorption' && hours > 0) {
      var tmax = opts.tmaxHours === undefined ? TMAX.defaultHours : opts.tmaxHours;
      unabsorbed = doseMg * Math.exp(-absorptionRate(halfLifeHours, tmax) * hours);
    } else if (mode === 'absorption') {
      unabsorbed = doseMg;
    }
    return {
      dose: doseMg,
      remaining: remaining,
      eliminated: eliminated,
      unabsorbed: unabsorbed,
      total: remaining + eliminated + unabsorbed,
      residualMg: remaining + eliminated + unabsorbed - doseMg
    };
  }

  /** Plasma concentration in mg/L implied by a body content in mg. See VD.caveat. */
  function plasmaConcentration(bodyMg, bodyMassKg, litresPerKg) {
    requireFinite('bodyMg', bodyMg);
    requirePositive('bodyMassKg', bodyMassKg);
    var vd = litresPerKg === undefined ? VD.litresPerKg : requirePositive('litresPerKg', litresPerKg);
    return bodyMg / (vd * bodyMassKg);
  }

  /**
   * The milligrams of one dose entry, taking the low, high or middle of its range.
   *
   * A dose may be given as an exact figure (`mg`, a weighed tablet) or as a range
   * (`mgLow`/`mgHigh`, anything poured from a pot). Dose uncertainty is often larger than
   * half-life uncertainty: measured espresso from twenty shops in one city spanned 51 to
   * 322 mg. A tool that propagates one and silently fixes the other is misleading about
   * which unknown dominates.
   */
  function doseMgOf(d, which) {
    var lo = d.mgLow === undefined ? d.mg : d.mgLow;
    var hi = d.mgHigh === undefined ? d.mg : d.mgHigh;
    requireFinite('dose mg low', lo);
    requireFinite('dose mg high', hi);
    if (hi < lo) throw new RangeError('dose mgHigh (' + hi + ') is below mgLow (' + lo + ')');
    if (which === 'low') return lo;
    if (which === 'high') return hi;
    if (which === undefined || which === 'mid') return 0.5 * (lo + hi);
    throw new RangeError('unknown dose side: ' + String(which));
  }

  /**
   * Total caffeine in the body at `hours` past the window origin, summing all doses.
   *
   * Superposition holds because the compartment model is linear: doses do not interact, so
   * the total is the plain sum of the individual curves. That is asserted directly by the
   * test suite, since an off-by-one or an overwrite in this loop is the classic accumulation
   * bug and it looks perfectly reasonable in a plot.
   */
  function totalAmount(doses, hours, halfLifeHours, options) {
    if (!Array.isArray(doses)) throw new TypeError('doses must be an array');
    var opts = options || {};
    var which = opts.doseSide;
    var sum = 0;
    for (var i = 0; i < doses.length; i++) {
      var d = doses[i];
      var t = hours - (d.hoursFromStart === undefined ? 0 : d.hoursFromStart);
      sum += amountFromDose(doseMgOf(d, which), t, halfLifeHours, opts);
    }
    return sum;
  }

  /** Evenly spaced time grid in hours from the window origin. */
  function timeGrid(hoursSpan, stepHours) {
    requirePositive('hoursSpan', hoursSpan);
    requirePositive('stepHours', stepHours);
    var n = Math.round(hoursSpan / stepHours);
    var grid = new Array(n + 1);
    for (var i = 0; i <= n; i++) grid[i] = i * stepHours;
    return grid;
  }

  /**
   * Envelope of caffeine curves across a half-life range.
   *
   * The band is computed as the pointwise min and max over `samples` half-lives spanning
   * [halfLifeLow, halfLifeHigh], rather than by assuming that the extreme half-lives give the
   * extreme amounts. With an absorption phase that assumption is not obviously true near t=0,
   * and a band that quietly inverted would be worse than a wide one. min <= max therefore
   * holds by construction, and the test suite checks it anyway.
   *
   * Returns { grid, low, high, mid, halfLives } with all arrays the same length as the grid.
   */
  function caffeineBand(doses, grid, halfLifeLow, halfLifeHigh, options) {
    requirePositive('halfLifeLow', halfLifeLow);
    requirePositive('halfLifeHigh', halfLifeHigh);
    if (halfLifeHigh < halfLifeLow) {
      throw new RangeError('halfLifeHigh (' + halfLifeHigh + ') is below halfLifeLow (' + halfLifeLow + ')');
    }
    var opts = options || {};
    var samples = opts.samples === undefined ? 9 : opts.samples;
    if (samples < 2) samples = 2;
    var halfLives = [];
    if (halfLifeHigh === halfLifeLow) {
      halfLives.push(halfLifeLow);
    } else {
      for (var s = 0; s < samples; s++) {
        halfLives.push(halfLifeLow + (halfLifeHigh - halfLifeLow) * (s / (samples - 1)));
      }
    }
    var midHalfLife = 0.5 * (halfLifeLow + halfLifeHigh);
    // Dose enters amountFromDose as a positive linear factor, so the amount is strictly
    // increasing in dose at every time. The minimum over the joint (dose, half-life) space is
    // therefore reached with every dose at its low end, and the maximum with every dose at its
    // high end. Only the half-life needs searching.
    var lowOpts = assign({}, opts); lowOpts.doseSide = 'low';
    var highOpts = assign({}, opts); highOpts.doseSide = 'high';
    var midOpts = assign({}, opts); midOpts.doseSide = 'mid';
    var low = [], high = [], mid = [];
    for (var i = 0; i < grid.length; i++) {
      var t = grid[i];
      var lo = Infinity, hi = -Infinity;
      for (var j = 0; j < halfLives.length; j++) {
        var a = totalAmount(doses, t, halfLives[j], lowOpts);
        var b = totalAmount(doses, t, halfLives[j], highOpts);
        if (a < lo) lo = a;
        if (b > hi) hi = b;
      }
      low.push(lo);
      high.push(hi);
      mid.push(totalAmount(doses, t, midHalfLife, midOpts));
    }
    return {
      grid: grid, low: low, high: high, mid: mid,
      halfLives: halfLives, midHalfLife: midHalfLife,
      halfLifeLow: halfLifeLow, halfLifeHigh: halfLifeHigh
    };
  }

  /** Band values at one arbitrary time, for example a bedtime that is off the grid. */
  function caffeineBandAt(doses, hours, halfLifeLow, halfLifeHigh, options) {
    var b = caffeineBand(doses, [hours], halfLifeLow, halfLifeHigh, options);
    return { low: b.low[0], high: b.high[0], mid: b.mid[0] };
  }

  // ---------------------------------------------------------------------------
  // Two-process model
  // ---------------------------------------------------------------------------

  /** Process S during wake: saturating rise toward the upper asymptote. */
  function processSWake(s0, hours) {
    requireFinite('s0', s0);
    requireFinite('hours', hours);
    var U = PROCESS_S.upperAsymptote;
    return U - (U - s0) * Math.exp(-hours / PROCESS_S.tauRiseHours);
  }

  /** Process S during sleep: exponential decay toward the lower asymptote. */
  function processSSleep(s0, hours) {
    requireFinite('s0', s0);
    requireFinite('hours', hours);
    var L = PROCESS_S.lowerAsymptote;
    return L + (s0 - L) * Math.exp(-hours / PROCESS_S.tauFallHours);
  }

  /** True when clock hour `h` falls inside the sleep window, handling midnight wrap. */
  function isAsleep(hour, bedHour, wakeHour) {
    var h = ((hour % 24) + 24) % 24;
    if (bedHour === wakeHour) return false;
    if (bedHour < wakeHour) return h >= bedHour && h < wakeHour;
    return h >= bedHour || h < wakeHour;
  }

  /**
   * Process S over a 24 hour window, run to a steady state so that S(t) == S(t+24).
   *
   * Integrated forward through repeated days with the exact analytic solution applied
   * stepwise, which is exact for a fixed sleep schedule because each step is entirely
   * inside wake or inside sleep.
   */
  function processSCurve(options) {
    var o = options || {};
    var bedHour = requireFinite('bedHour', o.bedHour === undefined ? 23 : o.bedHour);
    var wakeHour = requireFinite('wakeHour', o.wakeHour === undefined ? 7 : o.wakeHour);
    var startHour = requireFinite('startHour', o.startHour === undefined ? wakeHour : o.startHour);
    var span = o.hoursSpan === undefined ? 24 : requirePositive('hoursSpan', o.hoursSpan);
    var step = o.stepHours === undefined ? 5 / 60 : requirePositive('stepHours', o.stepHours);
    var settleDays = o.settleDays === undefined ? 30 : o.settleDays;

    var s = 0.5;
    var hour = startHour;
    var i, steps = Math.round(24 / step);
    for (var day = 0; day < settleDays; day++) {
      for (i = 0; i < steps; i++) {
        s = isAsleep(hour + step / 2, bedHour, wakeHour) ? processSSleep(s, step) : processSWake(s, step);
        hour += step;
      }
    }
    var grid = timeGrid(span, step);
    var values = [s];
    for (i = 1; i < grid.length; i++) {
      s = isAsleep(startHour + grid[i] - step / 2, bedHour, wakeHour)
        ? processSSleep(s, step)
        : processSWake(s, step);
      values.push(s);
    }
    return { grid: grid, values: values, startHour: startHour, stepHours: step };
  }

  /**
   * Process C, the circadian signal, drawn as wake-promoting strength in arbitrary units
   * on [-1, 1]. Trough (maximum sleep propensity) is placed PROCESS_C.troughHoursBeforeWake
   * before habitual wake. See PROCESS_C.caveat: first harmonic only, phase inferred.
   */
  function processC(clockHour, wakeHour) {
    requireFinite('clockHour', clockHour);
    requireFinite('wakeHour', wakeHour);
    var trough = wakeHour - PROCESS_C.troughHoursBeforeWake;
    return -Math.cos(2 * Math.PI * (clockHour - trough) / PROCESS_C.periodHours);
  }

  function processCCurve(startHour, grid, wakeHour) {
    var out = [];
    for (var i = 0; i < grid.length; i++) out.push(processC(startHour + grid[i], wakeHour));
    return out;
  }

  // ---------------------------------------------------------------------------
  // Caffeine acting on process S: masking, not removal
  // ---------------------------------------------------------------------------

  /**
   * Fraction of process S that a given body content of caffeine masks from you.
   *
   * Emax saturation: occupancy = emax * C^h / (EC50^h + C^h). Returns 0 at zero caffeine and
   * approaches emax, never 1, because antagonism is competitive and incomplete.
   *
   * See MASKING.caveat. These numbers are an illustrative assumption of this page.
   */
  function maskedFraction(caffeineMg, params) {
    requireFinite('caffeineMg', caffeineMg);
    var p = assign({}, MASKING, params || {});
    if (caffeineMg <= 0) return 0;
    var c = Math.pow(caffeineMg, p.hill);
    var e = Math.pow(p.ec50Mg, p.hill);
    return p.emax * c / (e + c);
  }

  /**
   * Felt sleep pressure: what process S feels like with caffeine on board.
   *
   *   feltS = trueS * (1 - maskedFraction(caffeine))
   *
   * trueS is passed in and returned untouched. Caffeine scales what reaches you and leaves
   * the underlying quantity alone, which is the entire distinction this project exists to
   * make. `debt` is the part of your true sleep pressure that caffeine is currently hiding.
   * It is still there and it is still growing.
   */
  function feltSleepPressure(trueS, caffeineMg, params) {
    requireFinite('trueS', trueS);
    var masked = maskedFraction(caffeineMg, params);
    var felt = trueS * (1 - masked);
    return { trueS: trueS, felt: felt, maskedFraction: masked, debt: trueS - felt };
  }

  /**
   * The crash, quantified from a felt-pressure series.
   *
   * The quantity reported is the unmasking rate, the rate at which felt pressure is rising
   * faster than true pressure is:
   *
   *     unmasking(t) = d(felt)/dt - d(trueS)/dt
   *
   * That difference is the hidden debt being handed back. It is zero with no caffeine on
   * board, negative while a dose is being absorbed (pressure is being hidden), and positive
   * while a dose is clearing. Its maximum is the worst moment of the crash, and it comes with
   * the hour it happens and the two component rates so the reader can see the arithmetic.
   *
   * A rate of change is undefined for a series of fewer than two points, so that case returns
   * ok:false with a reason rather than a zero that reads like a measurement.
   *
   * `options.awake` is an optional boolean array the same length as the grid. Steps that touch
   * sleep are skipped when it is supplied, because at sleep onset true S starts falling fast
   * while the masked fraction of it falls more slowly, which makes the difference above
   * positive for a reason that has nothing to do with a crash. Leaving that step in produced a
   * confident 'worst crash at 23:05' on a scenario whose last dose was ten hours earlier.
   */
  function crashMetrics(grid, feltValues, trueValues, options) {
    if (grid.length !== feltValues.length || grid.length !== trueValues.length) {
      throw new RangeError('crashMetrics: series lengths differ');
    }
    if (grid.length < 2) {
      return { ok: false, reason: 'a rate of change needs at least two samples, got ' + grid.length };
    }
    var awake = (options || {}).awake;
    if (awake !== undefined && awake.length !== grid.length) {
      throw new RangeError('crashMetrics: awake flags length differs from grid');
    }
    var best = null;
    var peakDebt = { debt: -Infinity, hours: grid[0] };
    for (var i = 1; i < grid.length; i++) {
      var dt = grid[i] - grid[i - 1];
      if (dt <= 0) continue;
      if (awake !== undefined && !(awake[i] && awake[i - 1])) continue;
      var feltRate = (feltValues[i] - feltValues[i - 1]) / dt;
      var trueRate = (trueValues[i] - trueValues[i - 1]) / dt;
      var unmasking = feltRate - trueRate;
      if (best === null || unmasking > best.unmasking) {
        best = { unmasking: unmasking, feltRate: feltRate, trueRate: trueRate, hours: grid[i] };
      }
      var debt = trueValues[i] - feltValues[i];
      if (debt > peakDebt.debt) peakDebt = { debt: debt, hours: grid[i] };
    }
    if (best === null) {
      return {
        ok: false,
        reason: 'no time step in the grid was both positive in duration and entirely awake'
      };
    }
    return {
      ok: true,
      unmaskingPerHour: best.unmasking,
      feltRisePerHour: best.feltRate,
      trueRisePerHour: best.trueRate,
      hours: best.hours,
      peakHiddenDebt: peakDebt.debt,
      peakHiddenDebtHours: peakDebt.hours,
      ratio: best.trueRate === 0 ? null : best.feltRate / best.trueRate
    };
  }

  // ---------------------------------------------------------------------------
  // Latest usable dose time
  // ---------------------------------------------------------------------------

  /**
   * The latest time you could take one more dose and still be under a threshold.
   *
   * Two different questions get answered here, because the obvious one has a stupid answer.
   *
   *   constraint 'bedtime'      : the level at the moment you get into bed
   *   constraint 'sleep-window' : the highest level at any point between bedtime and wake
   *
   * A dose swallowed one minute before bed contributes almost nothing at bedtime, because it
   * has not been absorbed yet, so the 'bedtime' constraint happily tells you to drink an
   * espresso on the way to the bedroom. The peak over the sleep window is the constraint that
   * matters for sleeping, and it is the one this project headlines. Both are returned so the
   * difference is visible instead of hidden.
   *
   * Searched by scanning candidate times backwards from bedtime on a fine grid, which assumes
   * nothing about monotonicity. The result carries `boundaryChecked`: the level one step later
   * must exceed the threshold, otherwise the scan has not found a boundary and says so.
   *
   * Returns a discriminated result. `ok:false` carries a reason, so a caller cannot confuse
   * "no time works" with "any time works", which a sentinel number would do.
   */
  function latestDoseTime(spec) {
    var s = spec || {};
    var doses = s.doses || [];
    var thresholdMg = requireFinite('thresholdMg', s.thresholdMg);
    var bedOffset = requireFinite('bedOffset', s.bedOffset);
    var halfLifeHours = requirePositive('halfLifeHours', s.halfLifeHours);
    var sleepHours = s.sleepHours === undefined ? 8 : requirePositive('sleepHours', s.sleepHours);
    var earliest = s.earliestOffset === undefined ? 0 : requireFinite('earliestOffset', s.earliestOffset);
    var stepMinutes = s.stepMinutes === undefined ? 1 : requirePositive('stepMinutes', s.stepMinutes);
    var constraint = s.constraint === undefined ? 'sleep-window' : s.constraint;
    var doseSide = s.doseSide === undefined ? 'high' : s.doseSide;
    var newDose = { mgLow: 0, mgHigh: 0, hoursFromStart: 0 };
    var mgLow = s.doseMgLow === undefined ? requireFinite('doseMg', s.doseMg) : s.doseMgLow;
    var mgHigh = s.doseMgHigh === undefined ? (s.doseMg === undefined ? mgLow : s.doseMg) : s.doseMgHigh;
    if (mgHigh < mgLow) throw new RangeError('doseMgHigh is below doseMgLow');
    var opts = assign({}, s.pkOptions || {});
    opts.doseSide = doseSide;

    if (constraint !== 'bedtime' && constraint !== 'sleep-window') {
      throw new RangeError('unknown constraint: ' + String(constraint));
    }

    // Sample times at which the constraint is evaluated.
    var probe = [];
    if (constraint === 'bedtime') {
      probe.push(bedOffset);
    } else {
      var probeStep = 5 / 60;
      for (var t = bedOffset; t <= bedOffset + sleepHours + 1e-9; t += probeStep) probe.push(t);
    }

    function worst(candidateOffset) {
      var list = doses.slice();
      if (candidateOffset !== null) {
        list.push({ mgLow: mgLow, mgHigh: mgHigh, hoursFromStart: candidateOffset });
      }
      var m = -Infinity;
      for (var i = 0; i < probe.length; i++) {
        var v = totalAmount(list, probe[i], halfLifeHours, opts);
        if (v > m) m = v;
      }
      return m;
    }

    var baseline = worst(null);
    if (baseline > thresholdMg) {
      return {
        ok: false,
        reason: 'the doses already listed put you over ' + thresholdMg + ' mg without any ' +
          'further dose (peak ' + baseline.toFixed(2) + ' mg)',
        baselineMg: baseline,
        thresholdMg: thresholdMg,
        constraint: constraint,
        halfLifeHours: halfLifeHours
      };
    }

    var step = stepMinutes / 60;
    var atEarliest = worst(earliest);
    if (atEarliest > thresholdMg) {
      return {
        ok: false,
        reason: 'even taken at the earliest allowed time (' + earliest.toFixed(2) + ' h after ' +
          'the window start) this dose peaks at ' + atEarliest.toFixed(2) + ' mg, above ' +
          thresholdMg + ' mg',
        baselineMg: baseline,
        earliestPeakMg: atEarliest,
        thresholdMg: thresholdMg,
        constraint: constraint,
        halfLifeHours: halfLifeHours
      };
    }

    var found = null;
    for (var c = bedOffset; c >= earliest - 1e-9; c -= step) {
      if (worst(c) <= thresholdMg) { found = c; break; }
    }
    if (found === null) {
      return {
        ok: false,
        reason: 'the scan found no dose time between ' + earliest.toFixed(2) + ' h and bedtime ' +
          'that stays at or under ' + thresholdMg + ' mg, yet the earliest time was under it. ' +
          'This is a contradiction and indicates a bug rather than a physiological result.',
        baselineMg: baseline,
        thresholdMg: thresholdMg,
        constraint: constraint,
        halfLifeHours: halfLifeHours
      };
    }

    var later = found + step;
    var boundaryChecked = later > bedOffset ? 'at-bedtime' : (worst(later) > thresholdMg);
    return {
      ok: true,
      hoursFromStart: found,
      peakMg: worst(found),
      baselineMg: baseline,
      thresholdMg: thresholdMg,
      constraint: constraint,
      halfLifeHours: halfLifeHours,
      stepMinutes: stepMinutes,
      boundaryChecked: boundaryChecked
    };
  }

  /**
   * The latest dose time across a half-life range, as an interval of times.
   *
   * A slow metaboliser has to stop earlier than a fast one, so the answer is a window of
   * clock times and its conservative end is the one to act on. Reporting the midpoint alone
   * would be the same lie as reporting a single milligram figure.
   */
  function latestDoseTimeBand(spec) {
    var s = spec || {};
    var lo = requirePositive('halfLifeLow', s.halfLifeLow);
    var hi = requirePositive('halfLifeHigh', s.halfLifeHigh);
    if (hi < lo) throw new RangeError('halfLifeHigh is below halfLifeLow');
    var slow = latestDoseTime(assign({}, s, { halfLifeHours: hi }));
    var fast = latestDoseTime(assign({}, s, { halfLifeHours: lo }));
    return {
      // `conservative` assumes you clear caffeine slowly, so it is the earlier time.
      conservative: slow,
      optimistic: fast,
      ok: slow.ok && fast.ok,
      halfLifeLow: lo,
      halfLifeHigh: hi
    };
  }

  /** Interpolate a curve produced on `grid` at an arbitrary hour offset. */
  function interpolate(grid, values, hours) {
    if (grid.length !== values.length) throw new RangeError('grid and values length mismatch');
    if (grid.length === 0) throw new RangeError('empty grid');
    if (hours <= grid[0]) return values[0];
    var last = grid.length - 1;
    if (hours >= grid[last]) return values[last];
    for (var i = 1; i <= last; i++) {
      if (grid[i] >= hours) {
        var span = grid[i] - grid[i - 1];
        var w = span === 0 ? 0 : (hours - grid[i - 1]) / span;
        return values[i - 1] + w * (values[i] - values[i - 1]);
      }
    }
    return values[last];
  }

  // ---------------------------------------------------------------------------
  // Scenario assembly
  // ---------------------------------------------------------------------------

  function normaliseHour(h) {
    return ((h % 24) + 24) % 24;
  }

  /**
   * Hours from the window origin for a clock hour. The window starts at wake time, so a
   * clock hour earlier than the start belongs to the following night, not the previous day.
   */
  function hoursFromStart(clockHour, startHour) {
    var d = normaliseHour(clockHour) - normaliseHour(startHour);
    return d < 0 ? d + 24 : d;
  }

  /**
   * Everything the page draws, from one scenario object.
   *
   * scenario = {
   *   wakeHour, bedHour, halfLifeLow, halfLifeHigh, tmaxHours, mode,
   *   doses: [{ label, mg, clockHour }]
   * }
   */
  function buildScenario(scenario) {
    var s = scenario || {};
    var wakeHour = normaliseHour(s.wakeHour === undefined ? 7 : requireFinite('wakeHour', s.wakeHour));
    var bedHour = normaliseHour(s.bedHour === undefined ? 23 : requireFinite('bedHour', s.bedHour));
    var halfLifeLow = s.halfLifeLow === undefined ? HALF_LIFE.defaultLow : s.halfLifeLow;
    var halfLifeHigh = s.halfLifeHigh === undefined ? HALF_LIFE.defaultHigh : s.halfLifeHigh;
    var mode = s.mode || 'absorption';
    var tmaxHours = s.tmaxHours === undefined ? TMAX.defaultHours : s.tmaxHours;
    var stepHours = s.stepHours === undefined ? 5 / 60 : s.stepHours;
    var startHour = wakeHour;

    var doses = (s.doses || []).map(function (d, i) {
      var lo = d.mgLow === undefined ? d.mg : d.mgLow;
      var hi = d.mgHigh === undefined ? d.mg : d.mgHigh;
      requireFinite('doses[' + i + '].mgLow', lo);
      requireFinite('doses[' + i + '].mgHigh', hi);
      if (lo < 0) throw new RangeError('doses[' + i + '] mg must not be negative');
      if (hi < lo) throw new RangeError('doses[' + i + '] mgHigh is below mgLow');
      return {
        label: d.label || 'dose ' + (i + 1),
        mg: 0.5 * (lo + hi),
        mgLow: lo,
        mgHigh: hi,
        exactDose: lo === hi,
        clockHour: normaliseHour(requireFinite('doses[' + i + '].clockHour', d.clockHour)),
        hoursFromStart: hoursFromStart(d.clockHour, startHour)
      };
    });

    var pkOptions = { mode: mode, tmaxHours: tmaxHours };
    var grid = timeGrid(24, stepHours);
    var band = caffeineBand(doses, grid, halfLifeLow, halfLifeHigh, pkOptions);
    var populationBand = caffeineBand(
      doses, grid, HALF_LIFE.populationLow, HALF_LIFE.populationHigh, pkOptions);
    var sleep = processSCurve({
      bedHour: bedHour, wakeHour: wakeHour, startHour: startHour, hoursSpan: 24, stepHours: stepHours
    });
    var circadian = processCCurve(startHour, grid, wakeHour);

    // Felt sleep pressure, as a band. Two independent uncertainties widen it: how fast you
    // clear caffeine (band.low to band.high) and how strongly a given body content masks
    // process S (MASKING.emax/ec50 low to high). The high end of felt pressure pairs the
    // lowest caffeine with the weakest masking, and the low end pairs the highest caffeine
    // with the strongest masking, because masking is increasing in both.
    var weakMask = { emax: MASKING.emaxLow, ec50Mg: MASKING.ec50High };
    var strongMask = { emax: MASKING.emaxHigh, ec50Mg: MASKING.ec50Low };
    var feltLow = [], feltHigh = [], feltMid = [], maskedMid = [], awake = [];
    for (var k = 0; k < grid.length; k++) {
      var trueS = sleep.values[k];
      awake.push(!isAsleep(startHour + grid[k], bedHour, wakeHour));
      feltLow.push(feltSleepPressure(trueS, band.high[k], strongMask).felt);
      feltHigh.push(feltSleepPressure(trueS, band.low[k], weakMask).felt);
      var m = feltSleepPressure(trueS, band.mid[k], null);
      feltMid.push(m.felt);
      maskedMid.push(m.maskedFraction);
    }

    var bedOffset = hoursFromStart(bedHour, startHour);
    var atBedtime = caffeineBandAt(doses, bedOffset, halfLifeLow, halfLifeHigh, pkOptions);
    var atBedtimePopulation = caffeineBandAt(
      doses, bedOffset, HALF_LIFE.populationLow, HALF_LIFE.populationHigh, pkOptions);
    var totalIntakeLow = doses.reduce(function (a, d) { return a + d.mgLow; }, 0);
    var totalIntakeHigh = doses.reduce(function (a, d) { return a + d.mgHigh; }, 0);

    var peak = { high: 0, hours: 0 };
    for (var i = 0; i < grid.length; i++) {
      if (band.high[i] > peak.high) peak = { high: band.high[i], hours: grid[i] };
    }

    var sAtBedtime = interpolate(sleep.grid, sleep.values, bedOffset);

    return {
      startHour: startHour,
      wakeHour: wakeHour,
      bedHour: bedHour,
      bedOffset: bedOffset,
      mode: mode,
      tmaxHours: tmaxHours,
      halfLifeLow: halfLifeLow,
      halfLifeHigh: halfLifeHigh,
      doses: doses,
      totalIntakeMgLow: totalIntakeLow,
      totalIntakeMgHigh: totalIntakeHigh,
      grid: grid,
      band: band,
      populationBand: populationBand,
      processS: sleep,
      processC: circadian,
      felt: { low: feltLow, high: feltHigh, mid: feltMid, maskedFractionMid: maskedMid },
      awake: awake,
      crash: crashMetrics(grid, feltMid, sleep.values, { awake: awake }),
      atBedtime: atBedtime,
      atBedtimePopulation: atBedtimePopulation,
      sAtBedtime: sAtBedtime,
      feltAtBedtime: {
        low: interpolate(grid, feltLow, bedOffset),
        high: interpolate(grid, feltHigh, bedOffset),
        mid: interpolate(grid, feltMid, bedOffset)
      },
      sAtWake: sleep.values[0],
      peak: peak,
      pkOptions: pkOptions
    };
  }

  function formatHour(h) {
    var x = normaliseHour(h);
    var hh = Math.floor(x + 1e-9);
    var mm = Math.round((x - hh) * 60);
    if (mm === 60) { mm = 0; hh = (hh + 1) % 24; }
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }

  /** Every cite key used by any displayed datum, for the drift test and the page footer. */
  function citedKeys() {
    var keys = {};
    var add = function (list) { (list || []).forEach(function (k) { keys[k] = true; }); };
    add(HALF_LIFE.cite);
    add(TMAX.cite);
    add(VD.cite);
    add(PROCESS_S.cite);
    add(PROCESS_C.cite);
    add(MASKING.cite);
    add(CYP1A2_SHARE.cite);
    HALF_LIFE_MODIFIERS.forEach(function (m) { add(m.cite); });
    DRINKS.forEach(function (d) { add(d.cite); add(d.wideCite); });
    FINDINGS.forEach(function (f) { add(f.cite); });
    return Object.keys(keys).sort();
  }

  /** Drink table lookup. Returns null when the id is unknown, never a silent default. */
  function drinkById(id) {
    for (var i = 0; i < DRINKS.length; i++) if (DRINKS[i].id === id) return DRINKS[i];
    return null;
  }

  return {
    CITATIONS: CITATIONS,
    HALF_LIFE: HALF_LIFE,
    HALF_LIFE_MODIFIERS: HALF_LIFE_MODIFIERS,
    TMAX: TMAX,
    VD: VD,
    MASKING: MASKING,
    CYP1A2_SHARE: CYP1A2_SHARE,
    PROCESS_S: PROCESS_S,
    PROCESS_C: PROCESS_C,
    DRINKS: DRINKS,
    FINDINGS: FINDINGS,
    drinkById: drinkById,
    assign: assign,
    eliminationRate: eliminationRate,
    decayFraction: decayFraction,
    solveAbsorptionRate: solveAbsorptionRate,
    absorptionRate: absorptionRate,
    clearCaches: clearCaches,
    kaCacheHits: function () { return kaCacheHits; },
    amountFromDose: amountFromDose,
    aucFromDose: aucFromDose,
    aucTotal: aucTotal,
    massBalance: massBalance,
    plasmaConcentration: plasmaConcentration,
    doseMgOf: doseMgOf,
    totalAmount: totalAmount,
    maskedFraction: maskedFraction,
    feltSleepPressure: feltSleepPressure,
    crashMetrics: crashMetrics,
    latestDoseTime: latestDoseTime,
    latestDoseTimeBand: latestDoseTimeBand,
    timeGrid: timeGrid,
    caffeineBand: caffeineBand,
    caffeineBandAt: caffeineBandAt,
    processSWake: processSWake,
    processSSleep: processSSleep,
    processSCurve: processSCurve,
    processC: processC,
    processCCurve: processCCurve,
    isAsleep: isAsleep,
    interpolate: interpolate,
    hoursFromStart: hoursFromStart,
    normaliseHour: normaliseHour,
    buildScenario: buildScenario,
    formatHour: formatHour,
    citedKeys: citedKeys
  };
});

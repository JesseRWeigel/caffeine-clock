# caffeine-clock

**Live page: https://jesserweigel.github.io/caffeine-clock/**

That URL is where this page will live and it is **not serving yet**. Checked just now, it
returns 404, because this repo has deliberately not been pushed and no GitHub repo has been
created. Publishing it means creating `caffeine-clock` under that account and enabling Pages
on `docs/`. Until then the page runs from disk: open `docs/index.html` in a browser.

The 20 citation links inside the page were checked against the live web. All 20 resolve. Nine
of them return 403 to `curl` after the DOI redirect, which is publisher anti-bot behaviour and
not a dead link: `10.1111/jsr.12371` resolves to
`onlinelibrary.wiley.com/doi/10.1111/jsr.12371`, and the rest behave the same way.

Caffeine pharmacokinetics and a two-process sleep pressure model, where every answer comes
out as an interval.

Catalog task: `HLTH-008`. Part of [thousand](../../README.md).

> **This is a pharmacokinetic calculator. It is not medical advice.** It runs population
> averages through a textbook model. Individual variation in caffeine clearance is large,
> mostly through the liver enzyme CYP1A2. The model ignores pregnancy, oral contraceptives,
> smoking, liver disease, other medications, age and body composition, and every one of
> those moves the curve. Do not use it to make a medical decision.

## What this is

Ask most caffeine calculators how much will be in you at bedtime and they answer with a
number. That number is fiction. It is built on an elimination half-life that the tool has
not measured and cannot measure, and that varies several-fold between healthy adults.

This project reports the interval instead. Give it your doses and a bedtime and it tells you
that you will be somewhere between 11 mg and 166 mg, and that the top of that interval is
roughly fifteen times the bottom. That width is the honest content of the answer.

Three pieces:

- `src/model.js`, the math. One-compartment first-order pharmacokinetics with an absorption
  phase, Borbély's two-process model of sleep regulation, and caffeine acting on process S
  as an adenosine antagonist that masks pressure without discharging it.
- `src/cli.js`, a command line report.
- `docs/index.html`, a single self-contained page with a chart of the band. No CDN, no remote
  fonts, no network requests of any kind. It works opened straight from disk.

## The model

### Caffeine

One compartment, first order in and first order out, bioavailability taken as 1 because oral
caffeine absorption is essentially complete.

```
A(t) = D * ka/(ka - ke) * (e^(-ke.t) - e^(-ka.t))          absorption mode, the default
A(t) = D * 2^(-t/h)                                        instant mode, an idealised bolus
ke   = ln2 / h
```

`ka` is solved so that the curve peaks exactly at `tmax`, from `tmax = ln(ka/ke)/(ka - ke)`.
The model bisects for it; the test suite and `scripts/independent_check.py` each solve the
same equation by Newton iteration and compare, because one root finder agreeing with itself
is not evidence.

Multiple doses sum by superposition, which is exact for a linear compartment model and is
asserted as an exact equality rather than a tolerance.

### The uncertainty band, which is the point

| Parameter | Value used | Source |
|---|---|---|
| Half-life, default band | 3 to 7 h | Fredholm 1999, Nehlig 2018, Arnaud 2011 |
| Half-life, population band | 2 to 10 h | as above |
| Time to peak plasma level | 0.75 h, adjustable 0.1 to 3 h | Blanchard 1983, Arnaud 2011 |
| Volume of distribution | 0.6 L/kg | Blanchard 1983, Arnaud 2011 |
| Share of clearance via CYP1A2 | about 95 percent | Gu 1992, Nehlig 2018 |

Reported elimination half-life in healthy non-pregnant adults clusters around a mean near
5 hours. Reviews commonly summarise the range as **3 to 7 hours**, and individual values
reported across studies span roughly **2 to 10 hours** before any of the modifiers below are
applied. Both bands are computed and both are reported, side by side, on every headline
figure. There is no default single value anywhere in `src/model.js`. A midpoint exists only
to draw a reference line inside a band that is always drawn with it.

Documented modifiers, which the tool deliberately does **not** apply for you, because
applying them would amount to estimating your personal pharmacokinetics:

| Factor | Reported direction |
|---|---|
| Combined oral contraceptives | clearance reduced, half-life roughly doubled |
| Pregnancy | clearance falls progressively, half-life several-fold higher by the third trimester |
| Cigarette smoking | CYP1A2 induced, half-life roughly 30 to 50 percent shorter |
| Liver disease | half-life prolonged many-fold in severe cirrhosis |
| CYP1A2 genotype (rs762551) | associated with metabolic differences, effect size contested |
| Infancy | half-life measured in days, a different model entirely |

Dose uncertainty is propagated alongside half-life uncertainty, and it is frequently the
larger of the two. Twenty espressos bought from twenty coffee shops in one city contained 51
to 322 mg (Crozier 2012). The same 16 oz brewed coffee from one shop measured between 259 and
564 mg on six consecutive days (McCusker 2003). A tool that propagates the half-life and
silently pins the dose to a label figure is misleading about which unknown dominates.

### Sleep pressure, and what caffeine does to it

Borbély's two-process model. Process S is homeostatic sleep pressure, rising during wake
toward an upper asymptote with a time constant of 18.2 h and falling during sleep with a time
constant of 4.2 h. Process C is the circadian signal, drawn here as a first harmonic with its
trough placed 2 hours before habitual wake.

Caffeine is a competitive antagonist at adenosine A1 and A2A receptors. Adenosine is one of
the signals that carries accumulated sleep pressure, so caffeine occupies the receptor that
signal would otherwise act on. The pressure itself keeps accumulating exactly as it would
have.

That distinction is enforced in the code, and not only described in the prose:

- `processSWake` and `processSSleep` take a starting value and a duration. There is no
  argument you could pass either of them to represent a coffee. A test asserts their arity is
  exactly 2.
- A test runs the same schedule with 800 mg of caffeine and with none, and requires the two
  process S curves to be **bit-for-bit identical**, deviation exactly 0.
- What caffeine changes is a separate quantity, felt pressure:
  `felt = trueS * (1 - masked(caffeine))`, with `masked` an Emax saturation in body content.
  The hidden debt is `trueS - felt`. It is still there and it is still growing.

This is also the mechanism behind the crash. As a dose clears, the masked fraction shrinks
and felt pressure rises to meet a true pressure that has been climbing the whole time, so
felt pressure can rise faster than true pressure ever does. The tool reports that as an
unmasking rate, `d(felt)/dt - d(trueS)/dt`, with the hour it peaks and both component rates
printed so you can see the arithmetic.

**One honest caveat.** The mechanism is well supported. The two numbers that turn milligrams
into a fraction of process S masked (an EC50 near 100 mg and an Emax near 0.7) are an
illustrative assumption of this project with no fitted source. No published model gives a
validated quantitative mapping from plasma caffeine to a fraction of process S masked. They
are exposed as inputs and the felt curve is drawn as a band over them, precisely so that
nobody reads a number off that part of the model and believes it. `MASKING.fitted` is `false`
in the source and a test asserts that it stays false.

## Running it

Node 18 or newer. No dependencies, no install step, no network access.

```bash
# a day of coffee, and how late one more 100 mg dose could go
node src/cli.js --dose 200@07:30 --drink espresso@13:00 --bed 23:00 \
                --threshold 50 --latest 100

node src/cli.js --list-drinks     # the measured caffeine ranges, with sources
node src/cli.js --sources         # every citation behind every number
node src/cli.js --json            # machine-readable, intervals throughout
node src/cli.js --help
```

The page needs no server, but if you want one:

```bash
node scripts/build.js             # rebuild docs/index.html from src/
python3 -m http.server 0 --directory docs
```

Verify:

```bash
bash scripts/verify.sh
```

## Status

`bash scripts/verify.sh` exits **0**. Real pasted output below, 262 lines of it. The full run
is 425 lines and prints a deviation for every one of its 138 model assertions and 84
independent assertions, so four runs of lines with the same shape are cut and each cut says
how many lines it removed and what they were. Every remaining line is byte-for-byte what the
command printed.

```
caffeine-clock verify
repo:   /home/jesse/Projects/thousand/projects/caffeine-clock
node:   v24.13.0
python: Python 3.12.3

================================================================================
1. model test suite (independent expected values, two negative controls)
================================================================================
caffeine-clock model checks (20 checks)
  ok    one half-life leaves exactly half
    ok   decayFraction(5, 5): got 0.5 want 0.5 (exact equality required)
    ok   decayFraction(3, 3): got 0.5 want 0.5 (exact equality required)
    ok   decayFraction(7.25, 7.25): got 0.5 want 0.5 (exact equality required)
    ok   200 mg, instant, t = h = 5 h: got 100. want 100. (exact equality required)
    ok   137 mg, instant, t = h = 4.5 h: got 68.5 want 68.5 (exact equality required)
  ok    n half-lives leave dose / 2^n
    ok   n=1 (5 h): got 100. want 100. abs dev 0.000e+0 rel dev 0.000e+0 tol 1.0e-15
    ok   n=2 (10 h): got 50. want 50. abs dev 0.000e+0 rel dev 0.000e+0 tol 1.0e-15
    ok   n=3 (15 h): got 25. want 25. abs dev 0.000e+0 rel dev 0.000e+0 tol 1.0e-15
    ok   n=10 (50 h): got 0.1953125 want 0.1953125 abs dev 0.000e+0 rel dev 0.000e+0 tol 1.0e-15
[... 128 lines elided: 18 more checks, 138 assertions in total, each with its own deviation ...]
    ok   inverted dose range: threw: dose mgHigh (100) is below mgLow (300)
    ok   unknown dose side: threw: unknown dose side: sideways
    ok   unknown constraint: threw: unknown constraint: whenever
    ok   tmax that no absorption rate can produce: threw: no absorption rate can place the peak at tmax=3 h with a half-life of 0.2 h (eli
    ok   a solvable tmax does not throw
    ok   mismatched series lengths in crashMetrics: threw: crashMetrics: series lengths differ
    ok   an unknown drink id returns null rather than a plausible default
    ok   a known drink id resolves
  ok    plasma concentration conversion
    ok   200 mg, 70 kg, 0.6 L/kg: got 4.76190476 want 4.76190476 abs dev 0.000e+0 rel dev 0.000e+0 tol 1.0e-15
    ok   same figure written out: got 4.76190476 want 4.76190476 abs dev 0.000e+0 rel dev 0.000e+0 tol 1.0e-15
    ok   zero body mass: threw: bodyMassKg must be greater than zero, got 0
  ok    every citation resolves and every citation is used
    ok   all 21 cited keys resolve in CITATIONS
    ok   no citation is defined but unused: 21 defined, all used
    ok   every citation has real text
    ok   every drink has a low/high range, a serving size and a citation
    ok   the masking parameters are flagged as unfitted: MASKING.fitted is false
  ok    no em dash anywhere in the model source
    ok   em dash count in src/model.js: got 0 want 0 (exact equality required)

negative controls: the checks above must FAIL on a deliberately broken model
  1. elimination stubbed out (the curve never decays)
     ok      "one half-life leaves exactly half" failed as required (5 assertion(s): decayFraction(5, 5); decayFraction(3, 3))
     ok      "n half-lives leave dose / 2^n" failed as required (5 assertion(s): n=1 (5 h); n=2 (10 h))
     ok      "with no further doses the curve strictly decreases" failed as required (2 assertion(s): instant mode: every one of the 5-minute steps is a fall; absorption mode strictly falls after tmax)
     ok      "mass balance: remaining + eliminated + unabsorbed = dose" failed as required (10 assertion(s): instant t=0.25 h, sum of the three compartments; instant t=1 h, sum of the three compartments)
     ok      the stub is a running model: 200 mg still 200 mg after 50 h
  2. the uncertainty band collapsed to a single point
     ok      "the uncertainty band widens with time" failed as required (4 assertion(s): high/low ratio strictly increases from 2 h to 24 h; absolute width in mg strictly increases over 2 to 6 h)
     ok      "no headline number is ever reported as a point" failed as required (4 assertion(s): caffeine at bedtime is an interval of nonzero width; the population band is wider than the default band)
     ok      "dose uncertainty propagates alongside half-life uncertainty" failed as required (3 assertion(s): with h pinned at 5 h, the band ratio equals 322/51; dose plus half-life is wider than half-life alone)
     ok      the stub is a running model with a zero-width band at 8 h

summary: 20/20 checks passed, 138 assertions printed, 0 negative-control problem(s)
PASS

stage 1 passed

================================================================================
2. independent cross-check, recomputed in Python from the equations
================================================================================
independent cross-check of caffeine-clock, recomputed in Python

  1. after n half-lives, dose / 2^n, computed here as a literal
    ok   n= 1, t=  5.0 h                                            got 100 want 100  abs 0.000e+00  rel 0.000e+00  tol 1.0e-13
    ok   n= 2, t= 10.0 h                                            got 50 want 50  abs 0.000e+00  rel 0.000e+00  tol 1.0e-13
    ok   n= 3, t= 15.0 h                                            got 25 want 25  abs 0.000e+00  rel 0.000e+00  tol 1.0e-13
[... 8 lines elided: the rest of the decay identities ...]
  2. one-compartment absorption model against a Newton-solved ka
    ok   ka, half-life 2 h (bisection vs Newton)                    got 3.38542719141 want 3.38542719141  abs 4.441e-16  rel 1.312e-16  tol 1.0e-12
    ok   ka, half-life 3 h (bisection vs Newton)                    got 4.04926229159 want 4.04926229159  abs 0.000e+00  rel 0.000e+00  tol 1.0e-12
    ok   ka, half-life 5 h (bisection vs Newton)                    got 4.88929459927 want 4.88929459927  abs 8.882e-16  rel 1.817e-16  tol 1.0e-12
[... 4 lines elided: ka at the other half-lives, and the absorption sample sweep ...]
  3. mass balance, eliminated mass by Gauss-Legendre quadrature
    ok   instant t=0.25  sum of the three compartments              got 200 want 200  abs 0.000e+00  rel 0.000e+00  tol 1.0e-09
    ok   instant t=0.25  eliminated vs quadrature                   got 6.81273421503 want 6.81273421503  abs 9.770e-15  rel 1.434e-15  tol 1.0e-09
    ok   instant t=0.25  unabsorbed vs D*e^(-ka t)                  got 0 want 0  abs 0.000e+00  rel 0.000e+00  tol 1.0e-09
    ok   instant t=1     sum of the three compartments              got 200 want 200  abs 0.000e+00  rel 0.000e+00  tol 1.0e-09
    ok   instant t=1     eliminated vs quadrature                   got 25.8898873408 want 25.8898873408  abs 3.553e-14  rel 1.372e-15  tol 1.0e-09
    ok   instant t=1     unabsorbed vs D*e^(-ka t)                  got 0 want 0  abs 0.000e+00  rel 0.000e+00  tol 1.0e-09
[... 24 lines elided: the remaining mass balance times and modes ...]
  4. superposition of doses, which must be exact
    ok   two 100 mg at one instant vs one 200 mg, worst over 24 h   got 0 want 0  abs 0.000e+00  rel 0.000e+00  tol 1.0e-12
    ok   four 50 mg at one instant, at t=8 h                        got 102.918105804 want 102.918105804  abs 0.000e+00  rel 0.000e+00  tol 1.0e-10
    ok   three-dose schedule, worst over 24 h (at t=0.5 h)          got 2.84217094304e-14 want 0  abs 2.842e-14  rel 2.842e-14  tol 1.0e-10
  5. the uncertainty band against a 2001-point half-life sweep
    ok   band at t= 1 h is not inverted  [41.9852 to 295.6272 mg]
    ok   band at t= 2 h is not inverted  [34.0557 to 269.0383 mg]
    ok   band at t= 4 h is not inverted  [21.4641 to 220.7067 mg]
    ok   band at t= 8 h is not inverted  [61.5431 to 224.2016 mg]
    ok   band at t=12 h is not inverted  [24.4236 to 150.8765 mg]
    ok   band at t=16 h is not inverted  [9.6925 to 101.5324 mg]
    ok   band at t=20 h is not inverted  [3.8465 to 68.3262 mg]
    ok   band at t=24 h is not inverted  [1.5265 to 45.9801 mg]
    ok   band low vs the swept envelope, worst (at t=None h)        got 0 want 0  abs 0.000e+00  rel 0.000e+00  tol 1.0e-06
    ok   band high vs the swept envelope, worst                     got 0 want 0  abs 0.000e+00  rel 0.000e+00  tol 1.0e-06
  6. the band must genuinely WIDEN, or uncertainty is not propagating
         high/low ratio: 2h:1.251  4h:1.629  6h:2.121  8h:2.762  10h:3.596  12h:4.683  16h:7.941  20h:13.466  24h:22.835
    ok   the high/low ratio strictly increases from 2 h to 24 h  [1.2512 at 2 h to 22.8349 at 24 h]
    ok   instant mode, ratio at t= 4 h vs exact 2^(t(1/3-1/7))      got 1.69572798376 want 1.69572798376  abs 2.220e-16  rel 1.309e-16  tol 1.0e-12
    ok   instant mode, ratio at t= 8 h vs exact 2^(t(1/3-1/7))      got 2.87549339489 want 2.87549339489  abs 4.441e-16  rel 1.544e-16  tol 1.0e-12
    ok   instant mode, ratio at t=12 h vs exact 2^(t(1/3-1/7))      got 4.87605461682 want 4.87605461682  abs 8.882e-16  rel 1.822e-16  tol 1.0e-12
    ok   instant mode, ratio at t=16 h vs exact 2^(t(1/3-1/7))      got 8.26846226406 want 8.26846226406  abs 0.000e+00  rel 0.000e+00  tol 1.0e-12
    ok   instant mode, ratio at t=20 h vs exact 2^(t(1/3-1/7))      got 14.0210628438 want 14.0210628438  abs 1.776e-15  rel 1.267e-16  tol 1.0e-12
    ok   instant mode, ratio at t=24 h vs exact 2^(t(1/3-1/7))      got 23.7759086262 want 23.7759086262  abs 3.553e-15  rel 1.494e-16  tol 1.0e-12
         absorption prefactor ka/(ka-ke): h=3 gives 1.060512351, h=7 gives 1.018536996, ratio 0.960419740
    ok   absorption mode, ratio at t=12 h vs its analytic tail      got 4.68305910513 want 4.68305910513  abs 8.882e-16  rel 1.897e-16  tol 1.0e-09
    ok   absorption mode, ratio at t=16 h vs its analytic tail      got 7.94119437415 want 7.94119437415  abs 0.000e+00  rel 0.000e+00  tol 1.0e-09
    ok   absorption mode, ratio at t=20 h vs its analytic tail      got 13.4661055247 want 13.4661055247  abs 1.776e-15  rel 1.319e-16  tol 1.0e-09
    ok   absorption mode, ratio at t=24 h vs its analytic tail      got 22.8348519704 want 22.8348519704  abs 3.553e-15  rel 1.556e-16  tol 1.0e-09
         absolute width mg: 2h:33.55  4h:52.91  6h:59.43  8h:58.85  10h:54.63  12h:48.82  16h:36.52  20h:26.03  24h:18.09
    ok   width at 12 h is at least 1.4x the width at 2 h  [growth 1.4551]
  7. the end-to-end CLI, recomputed here from its own stated inputs
         CLI reported doses: [(200, 200, 0.5), (51, 322, 6.0)]
    ok   stated band 3 to 7 h, bottom of the interval at bedtime    got 11.2710805594 want 11.2710805594  abs 0.000e+00  rel 0.000e+00  tol 1.0e-06
    ok   stated band 3 to 7 h, top of the interval at bedtime       got 165.737543254 want 165.737543254  abs 0.000e+00  rel 0.000e+00  tol 1.0e-06
    ok   population band 2 to 10 h, bottom of the interval at bedtime got 2.81053909651 want 2.81053909651  abs 0.000e+00  rel 0.000e+00  tol 1.0e-06
    ok   population band 2 to 10 h, top of the interval at bedtime  got 231.972066384 want 231.972066384  abs 0.000e+00  rel 0.000e+00  tol 1.0e-06
    ok   plasma mg/L at the bottom of the interval                  got 0.268359060939 want 0.268359060939  abs 0.000e+00  rel 0.000e+00  tol 1.0e-12
    ok   the CLI reports bedtime as an interval, not a point  [11.2711 to 165.7375 mg, width 154.4665 mg]
    ok   the CLI states it is not medical advice in its JSON
    ok   the CLI lists its sources  [21 sources]
    ok   recomputed peak over the sleep window at the fast-clearance answer got 49.9870800029 want 49.9870800029  abs 7.105e-15  rel 1.421e-16  tol 1.0e-06
    ok   that peak really is at or under the 50 mg threshold  [peak 49.9871 mg]
    ok   two minutes later really does break the threshold, so this is a boundary  [peak 50.0660 mg two minutes later]

independent check passed: 84 assertions, all deviations inside tolerance

stage 2 passed

================================================================================
3. docs/index.html is a current build of src/
================================================================================
docs/index.html matches a fresh build of src/ (123034 bytes)
stage 3 passed

================================================================================
4. the CLI, end to end, against a hand-computed number
================================================================================
    ok   bottom of the interval: got 21.763764082403 mg, hand value 200*2^-3.2 = 21.763764082403 mg, abs dev 0.000e+00 mg, rel dev 0.000e+00
    ok   top of the interval: got 21.763764082403 mg, hand value 200*2^-3.2 = 21.763764082403 mg, abs dev 0.000e+00 mg, rel dev 0.000e+00
    ok   statedBandMg       11.271081 to 165.737543, width 154.466463
    ok   populationBandMg   2.810539 to 231.972066, width 229.161527
    ok   plasmaMgPerLitre   0.268359 to 3.946132, width 3.677773
    ok   the 2 to 10 h population band strictly contains and exceeds the 3 to 7 h band (widths 229.1615 vs 154.4665 mg)
    exit codes: malformed dose 2, backwards half-life band 2, unknown option 2,
                --help 0, --sources 0, --list-drinks 0
    ok   the CLI report contains "not medical advice"
    ok   the CLI report contains "population averages"
    ok   the CLI report contains "CYP1A2"
    ok   the CLI report contains "pregnancy"
    ok   the CLI report contains "liver disease"

================================================================================
5. the page is self-contained
================================================================================
    page size: 123045 bytes
    ok   no external script (pattern <script[^>]+\bsrc[[:space:]]*=)
    ok   no external stylesheet (pattern <link[^>]+stylesheet)
    ok   no remote image (pattern <(img|image)[^>]+(src|href)="[a-z]+:)
    ok   no css @import (pattern ^[[:space:]]*@import)
    ok   no webfont (pattern ^[[:space:]]*@font-face)
    ok   no remote css url() (pattern url\([[:space:]]*.?https?:)
    ok   no fetch call (pattern [^a-zA-Z.]fetch[[:space:]]*\()
    ok   no XMLHttpRequest (pattern XMLHttpRequest)
    ok   no WebSocket (pattern new[[:space:]]+WebSocket)
    ok   no importScripts (pattern importScripts)
    ok   no iframe (pattern <iframe)
    1 <link> tag(s) in the page
      <link rel="icon" href="data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20...
    ok   every <link> is an inline data: URI, so nothing is fetched
    20 distinct remote URL(s) in the file, all of them citation links the reader may click
      https://doi.org/10.1007/978-3-642-13443-2_3
      https://doi.org/10.1007/BF00613933
      https://doi.org/10.1016/0006-8993(95
      https://doi.org/10.1016/0304-3940(94
      https://doi.org/10.1016/j.bcp.2008.02.024
      https://doi.org/10.1039/c1fo10240k
      ... and 14 more
    ok   every remote URL is https and none of them is fetched by the page
    ok   the page carries  @media (prefers-color-scheme: dark)
    ok   the page carries  :root:not([data-theme="light"])
    ok   the page carries  :root[data-theme="dark"]
    ok   the page carries  :root[data-theme="light"]
    stacked panels declared in src/chart.js: 3

================================================================================
6. writing style and no secrets
================================================================================
    ok   no em dash in any prose or source file
    ok   no antithetical parallelism in README.md or the page
    ok   the page says "not medical advice"
    ok   the page says "population averages"
    ok   the page says "CYP1A2"
    ok   the page says "pregnancy"
    ok   the page says "liver disease"
    ok   the page says "oral contraceptives"
    ok   README.md says "not medical advice"
    ok   README.md says "CYP1A2"
    ok   README.md says "2 to 10 hours"
    ok   README.md says "3 to 7 hours"
    ok   README.md says "pregnancy"
    ok   README.md says "liver disease"
    ok   README.md says "https://jesserweigel.github.io/caffeine-clock/"
    ok   README.md Status carries pasted verify output
    ok   swept 15 tracked files, no credential-shaped strings

================================================================================
7. the page in a real browser at 390 and 1280 CSS px
================================================================================
browser: /home/jesse/.cache/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell
page:    /home/jesse/Projects/thousand/projects/caffeine-clock/docs/index.html

  viewport 390x844
    data-check-bandpaths = 1
    data-check-bodyscrollw = 390
    data-check-chartwrap-scrolls = yes
    data-check-clientw = 390
    data-check-darkbg = rgb(20, 22, 26)
    data-check-darkink = rgb(236, 234, 230)
    data-check-doserows = 2>3>2
    data-check-errcount = 0
    data-check-errtext = 
    data-check-lightbg = rgb(251, 250, 248)
    data-check-lightink = rgb(27, 26, 24)
    data-check-readoutlen = 820>821
    data-check-render = ok
    data-check-rendercount = 1>4
    data-check-scrollw = 390
    data-check-svgheight = 528
    data-render = ok
    data-render-count = 4
    horizontal body overflow: 0 px (document scrollWidth 390 vs clientWidth 390)
    background mean channel: dark 22.666666666666668, light 249.66666666666666

  viewport 1280x900
    data-check-bandpaths = 1
    data-check-bodyscrollw = 1280
    data-check-chartwrap-scrolls = no
    data-check-clientw = 1280
    data-check-darkbg = rgb(20, 22, 26)
    data-check-darkink = rgb(236, 234, 230)
    data-check-doserows = 2>3>2
    data-check-errcount = 0
    data-check-errtext = 
    data-check-lightbg = rgb(251, 250, 248)
    data-check-lightink = rgb(27, 26, 24)
    data-check-readoutlen = 820>821
    data-check-render = ok
    data-check-rendercount = 1>4
    data-check-scrollw = 1280
    data-check-svgheight = 751
    data-render = ok
    data-render-count = 4
    horizontal body overflow: 0 px (document scrollWidth 1280 vs clientWidth 1280)
    background mean channel: dark 22.666666666666668, light 249.66666666666666

browser check passed at 390px and 1280px: clean render, no console errors, no sideways body scroll, the dose controls change the output, both themes render distinctly.

stage 7 passed

================================================================================
VERIFY PASSED: all 7 stages ran and passed
================================================================================
```

### The verify was attacked, twice

Two deliberate breakages were applied to `src/model.js`, `docs/index.html` was rebuilt each
time so the drift check could not be what caught them, and the whole verify was run.

| Attack | `bash scripts/verify.sh` exit code | Lines containing FAIL |
|---|---|---|
| Elimination stubbed out, so the curve never decays | **1** | 104 |
| Uncertainty band collapsed to a single point | **1** | 28 |
| Neither, the real code | **0** | 0 |

Attack 1, elimination stubbed (`decayFraction` returns `1`, and the `e^(-ke.t)` term becomes
`1`):

```
    FAIL decayFraction(5, 5): got 1. want 0.5 (exact equality required) abs dev 5.000e-1
    FAIL 200 mg, instant, t = h = 5 h: got 200. want 100. (exact equality required) abs dev 1.000e+2
    FAIL n=1 (5 h): got 200. want 100. abs dev 1.000e+2 rel dev 1.000e+0 tol 1.0e-15
VERIFY FAIL  the model test suite did not pass
VERIFY FAIL  the independent Python cross-check did not pass
VERIFY FAIL  the CLI bedtime figure does not match the hand-computed value
VERIFY FAILED
```

Attack 2, band collapsed (every sampled half-life becomes the low one, and the low dose edge
becomes the high one):

```
    FAIL high/low ratio strictly increases from 2 h to 24 h: stopped increasing at t=2.5 h
    FAIL absolute width in mg strictly increases over 2 to 6 h: widths 0.00 -> 0.00 -> 0.00 -> 0.00 -> 0.00 mg
    FAIL width at 12 h is at least 1.4x the width at 2 h: growth factor NaN
    FAIL with h pinned at 5 h, the band ratio equals 322/51: got 1. want 6.31372549 abs dev 5.314e+0 rel dev 8.416e-1 tol 1.0e-12
    FAIL dose plus half-life is wider than half-life alone: combined ratio 1.000 vs half-life-only ratio 1.000
VERIFY FAIL  the model test suite did not pass
VERIFY FAIL  the independent Python cross-check did not pass
VERIFY FAIL  the CLI reported a bedtime figure that is not a genuine interval
VERIFY FAILED
```

`src/model.js` was restored with `git checkout` and `docs/index.html` rebuilt after each
attack, and `node scripts/build.js --check` confirms the tree is clean.

### Verified in a real browser over HTTP

Separately from the headless stage inside `verify.sh`, the page was served from `docs/` on a
port obtained by binding to port 0 and driven with the Playwright MCP tools. The served bytes
were confirmed **byte-identical to `docs/index.html`** with `cmp` before any assertion was
made, because a stale server on a guessed port serves a different project's page and every
check then passes against the wrong file.

- **Console: 0 errors, 0 warnings** on a fresh load. The first run found one, a 404 on
  `/favicon.ico` that a browser requests on its own. Fixed with an inline `data:` URI icon,
  which keeps the page self-contained. Nothing is fetched.
- **Horizontal body scroll: 0 px** at both widths measured
  (`documentElement.scrollWidth - clientWidth`). The wide chart scrolls inside its own
  container: 720 px of content in a 351 px viewport at the narrow width.
- **The dose interaction really recomputes.** Adding a dose, setting it to 21:00 and 300 mg,
  then removing it, moved the bedtime interval `8 to 144 mg` to `75 to 227 mg` to
  `208 to 394 mg` and back to `8 to 144 mg`, with the render counter advancing 1 to 5.
- **Both themes render, overriding in both directions.** On a system reporting
  `prefers-color-scheme: dark`, `auto` gave `rgb(20, 22, 26)`, forcing light gave
  `rgb(251, 250, 248)` with `color-scheme: light`, and returning to auto restored dark. The
  direction a naive implementation gets wrong, a dark-system reader asking for light, works.

One caveat on that run, reported rather than hidden: the MCP browser window was shared with
other agents working concurrently, which repeatedly resized it and navigated the tab away.
Several measurements therefore came back at a 375 px viewport instead of 390 px. 375 px is
narrower, so zero overflow there is the stronger result, and the headless stage inside
`verify.sh` measures exactly 390 px and 1280 px with a browser process of its own.

### Run record

`tools/logrun.py` runs the verify command itself and records the true exit code, so the
number below is not a claim about the run, it is the run.

```
$ python3 tools/logrun.py --task HLTH-008 --slug caffeine-clock \
    --verify "bash scripts/verify.sh" --notes "..."
PASS  HLTH-008  caffeine-clock  2.2s
```

The appended row in `logs/runs.jsonl`:

```
task         HLTH-008
slug         caffeine-clock
verify       bash scripts/verify.sh
exit_code    0
ts           2026-07-26T20:38:17
```

## Limitations

- **A one-compartment first-order model is a textbook approximation.** Real caffeine
  disposition involves saturable metabolism at high doses, active metabolites (paraxanthine,
  theobromine, theophylline) with their own kinetics and their own effects, and distribution
  that is not instantaneous. None of that is here.
- **Your half-life is unknown to this project and cannot be inferred from anything it asks
  you.** The band is the whole answer. A tool that hands you a single milligram figure for
  bedtime is asserting a precision it does not have.
- **Pregnancy, oral contraceptives, liver disease, smoking, other medications and CYP1A2
  genotype move the half-life outside the default band.** The modifier table is reference
  material and the tool does not apply it for you.
- **Process S and process C are in arbitrary units on 0 to 1.** They are not a measurement of
  anything about you. The phase of process C is inferred from your stated wake time using the
  clinical approximation that the circadian trough falls about 2 hours before habitual wake.
  Real phase needs melatonin or core temperature measurement.
- **Process C is drawn as a single sinusoid**, which puts its wake-promoting peak exactly 12 h
  from the trough. The measured wake maintenance zone sits in the 2 to 3 hours before habitual
  bedtime, later than a pure sinusoid puts it.
- **The two processes are never added together.** The relative weighting between S and C is a
  model-fitting choice this project will not invent, so they are drawn as separate panels on a
  shared time axis. For the same reason there is no dual-axis chart anywhere: choosing two
  y-scales lets an author assert a relationship without measuring one.
- **The masking mapping is an illustrative assumption with no fitted source.** Treat the
  felt-pressure numbers as an illustration of a mechanism rather than as a quantity.
- **The band is an envelope over a parameter range and it is not a confidence interval.** It
  says "somewhere in here if your half-life is somewhere in that range". It carries no
  probability and there is no distribution behind it.
- **The drink table mixes measured ranges with declared label values.** Red Bull, Monster and
  caffeine tablets carry a single manufacturer figure, which is a declaration rather than a
  measurement of the can in front of you. Each row says which it is.
- **Nothing here is medical advice**, and the project has not been reviewed by a clinician or
  a pharmacologist.

## How the verification is built

`AGENTS.md` in this workspace records that a verify command which passes on a broken
implementation is the default failure mode, so this one is built to be attacked.

- Every expected value in `test/model.test.js` is written independently of the implementation.
  Decay is checked against `dose / 2^n` written out as a literal. Total AUC is checked against
  `D*h/ln2`. Eliminated mass is checked against a Simpson integration that shares no code with
  the closed form it is checking.
- The suite carries **two negative controls**. It reloads `src/model.js` with the elimination
  term patched out, and again with the uncertainty band collapsed to a point, and requires the
  relevant checks to FAIL on those builds. If a negative control passes, the suite exits
  nonzero and names the check that is asleep.
- `scripts/independent_check.py` recomputes everything in Python, from the equations, sharing
  no code with the JavaScript. It calls the model and the CLI as black boxes. Its band check
  compares against a 2001-point sweep of the half-life range rather than against the model's
  own sampling.
- `scripts/browser-check.js` runs the committed `docs/index.html` in a real headless Chromium
  at 390 and 1280 CSS px and asserts a clean render, zero console errors, no sideways body
  scroll, the wide chart scrolling inside its own container, the dose controls actually
  changing the output, and both themes rendering distinctly. It exits nonzero when no browser
  can be found, because "could not check" is different from "checked".
- `scripts/verify.sh` was attacked twice, once by stubbing elimination and once by collapsing
  the band, and confirmed to fail both times. Those exit codes are in the Status section.

The real-browser check earned its place immediately. It found 53 CSS px of horizontal body
scroll at a 390 px viewport, caused by the UA stylesheet's `min-inline-size: min-content` on
`fieldset` combined with a long `<option>` label. Nothing else in the suite could see it.

## Sources

Full list with links: `node src/cli.js --sources`. The main ones behind the numbers above:

- Borbély AA (1982). A two process model of sleep regulation. *Human Neurobiology* 1(3):195-204.
- Daan S, Beersma DGM, Borbély AA (1984). Timing of human sleep: recovery process gated by a
  circadian pacemaker. *Am J Physiol* 246(2):R161-R183.
- Borbély AA, Daan S, Wirz-Justice A, Deboer T (2016). The two-process model of sleep
  regulation: a reappraisal. *J Sleep Res* 25(2):131-143.
- Fredholm BB et al. (1999). Actions of caffeine in the brain. *Pharmacol Rev* 51(1):83-133.
- Nehlig A (2018). Interindividual differences in caffeine metabolism and factors driving
  caffeine consumption. *Pharmacol Rev* 70(2):384-411.
- Arnaud MJ (2011). Pharmacokinetics and metabolism of natural methylxanthines. *Handb Exp
  Pharmacol* 200:33-91.
- Blanchard J, Sawers SJA (1983). The absolute bioavailability of caffeine in man. *Eur J Clin
  Pharmacol* 24(1):93-98.
- Landolt HP (2008). Sleep homeostasis: a role for adenosine in humans? *Biochem Pharmacol*
  75(11):2070-2079.
- Drake C, Roehrs T, Shambroom J, Roth T (2013). Caffeine effects on sleep taken 0, 3, or 6
  hours before going to bed. *J Clin Sleep Med* 9(11):1195-1200.
- Crozier TWM et al. (2012). Espresso coffees, caffeine and chlorogenic acid intake. *Food
  Funct* 3(1):30-33.
- McCusker RR, Goldberger BA, Cone EJ (2003). Caffeine content of specialty coffees. *J Anal
  Toxicol* 27(7):520-522.

## Licence

MIT. See `LICENSE`.

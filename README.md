# caffeine-clock

**Live page: https://jesserweigel.github.io/caffeine-clock/**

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

PLACEHOLDER, replaced by the real run.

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

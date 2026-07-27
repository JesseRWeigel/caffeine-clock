#!/usr/bin/env python3
"""Independent numeric cross-check of caffeine-clock.

Written from the equations in a different language, sharing no code with src/model.js.
A validator that reuses the implementation it validates inherits that implementation's
bugs, so nothing here imports, transpiles or copies the JavaScript. It calls the model
and the CLI as black boxes, recomputes every reported number here, and prints the
absolute and relative deviation for each one.

What is checked, and where the expected value comes from:

  1. Decay identities. dose / 2**n, written out, for n = 1, 2, 3, 10.
  2. The one-compartment first-order model, A(t) = D * ka/(ka-ke) * (e^-ke.t - e^-ka.t),
     with ka found by Newton iteration here versus bisection in the model. Two different
     root finders agreeing is evidence; one root finder agreeing with itself is not.
  3. Mass balance, with the eliminated mass obtained by Gauss-Legendre quadrature of
     ke*A(t) rather than from a closed form.
  4. Superposition, exactly.
  5. The uncertainty band against a 2001-point sweep of the half-life range, which is the
     true envelope the model approximates with far fewer samples. This measures the
     approximation error instead of assuming it away.
  6. That the band genuinely widens with time, so uncertainty is really propagating.
  7. The end-to-end CLI. Its --json bedtime interval is recomputed here from the raw
     inputs it was given.

Exits 0 only if every deviation is inside tolerance. Prints the deviations either way.
"""

import json
import math
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL = os.path.join(ROOT, "src", "model.js")
CLI = os.path.join(ROOT, "src", "cli.js")

FAILURES = []
LINES = []


def record(what, actual, expected, tol):
    dev = abs(actual - expected)
    rel = dev if expected == 0 else dev / abs(expected)
    ok = dev <= tol or rel <= tol
    LINES.append(
        "    %s %-58s got %.12g want %.12g  abs %.3e  rel %.3e  tol %.1e"
        % ("ok  " if ok else "FAIL", what, actual, expected, dev, rel, tol)
    )
    if not ok:
        FAILURES.append(what)
    return ok


def assert_true(what, cond, detail=""):
    LINES.append("    %s %s%s" % ("ok  " if cond else "FAIL", what,
                                  ("  [" + detail + "]") if detail else ""))
    if not cond:
        FAILURES.append(what)
    return cond


def note(text):
    LINES.append("         " + text)


# ---------------------------------------------------------------------------
# The model, reimplemented here from the equations
# ---------------------------------------------------------------------------

def ke_of(half_life):
    return math.log(2.0) / half_life


def ka_of(half_life, tmax):
    """Solve tmax = ln(ka/ke)/(ka-ke) for ka by Newton iteration.

    The model bisects. Different algorithm, same equation, so agreement to 1e-12 says the
    root is right rather than saying the two runs of one routine agree with each other.
    """
    ke = ke_of(half_life)
    ka = 2.0 / tmax
    for _ in range(500):
        f = math.log(ka / ke) - tmax * (ka - ke)
        df = 1.0 / ka - tmax
        nxt = ka - f / df
        if not nxt > ke:
            nxt = 0.5 * (ka + ke)
        if abs(nxt - ka) < 1e-16 * ka:
            ka = nxt
            break
        ka = nxt
    return ka


def amount(dose, t, half_life, tmax=None):
    if t <= 0 or dose == 0:
        return 0.0
    ke = ke_of(half_life)
    if tmax is None:
        return dose * math.pow(0.5, t / half_life)
    ka = ka_of(half_life, tmax)
    return dose * (ka / (ka - ke)) * (math.exp(-ke * t) - math.exp(-ka * t))


def total(doses, t, half_life, tmax, side):
    s = 0.0
    for d in doses:
        mg = d[0] if side == "low" else d[1]
        s += amount(mg, t - d[2], half_life, tmax)
    return s


# 40-point Gauss-Legendre on [-1, 1], generated once by Newton on the Legendre polynomial.
def gauss_legendre(n):
    nodes, weights = [], []
    for i in range(1, n + 1):
        x = math.cos(math.pi * (i - 0.25) / (n + 0.5))
        for _ in range(100):
            p0, p1 = 1.0, 0.0
            for j in range(1, n + 1):
                p2, p1 = p1, p0
                p0 = ((2 * j - 1) * x * p1 - (j - 1) * p2) / j
            dp = n * (x * p0 - p1) / (x * x - 1.0)
            dx = -p0 / dp
            x += dx
            if abs(dx) < 1e-16:
                break
        nodes.append(x)
        weights.append(2.0 / ((1.0 - x * x) * dp * dp))
    return nodes, weights


GL_X, GL_W = gauss_legendre(40)


def integrate(f, a, b, panels=64):
    """Composite 40-point Gauss-Legendre. Machine precision on a smooth exponential."""
    step = (b - a) / panels
    acc = 0.0
    for p in range(panels):
        lo = a + p * step
        mid, half = lo + step / 2.0, step / 2.0
        for x, w in zip(GL_X, GL_W):
            acc += w * f(mid + half * x)
        acc *= 1.0
    return acc * (step / 2.0)


def node_eval(expr):
    """Evaluate a JS expression with the model loaded, and parse its JSON result."""
    src = 'var M = require(%s); process.stdout.write(JSON.stringify(%s));' % (
        json.dumps(MODEL), expr)
    out = subprocess.run(["node", "-e", src], capture_output=True, text=True, cwd=ROOT)
    if out.returncode != 0:
        print("node failed: " + out.stderr, file=sys.stderr)
        sys.exit(3)
    return json.loads(out.stdout)


# ---------------------------------------------------------------------------
# Checks
# ---------------------------------------------------------------------------

def check_decay():
    LINES.append("  1. after n half-lives, dose / 2^n, computed here as a literal")
    got = node_eval(
        "[1,2,3,10].map(function(n){return M.amountFromDose(200, n*5, 5, {mode:'instant'});})")
    for n, g in zip([1, 2, 3, 10], got):
        record("n=%2d, t=%5.1f h" % (n, n * 5), g, 200.0 / (2 ** n), 1e-13)
    # A value with no power of two in it, so Math.pow(2,n) cannot be carrying the check.
    g = node_eval("M.amountFromDose(200, 12.5, 5, {mode:'instant'})")
    record("t=12.5 h, hand value 200*2^-2.5", g, 200.0 / (2.0 ** 2.5), 1e-13)
    # Exactly half at exactly one half-life, at several half-lives.
    got = node_eval("[2,3,5,7,10,4.5].map(function(h){return M.decayFraction(h,h);})")
    for h, g in zip([2, 3, 5, 7, 10, 4.5], got):
        assert_true("decayFraction(%g, %g) is exactly 0.5" % (h, h), g == 0.5,
                    "got %r" % g)


def check_absorption():
    LINES.append("  2. one-compartment absorption model against a Newton-solved ka")
    tmax = 0.75
    for h in [2, 3, 5, 7, 10]:
        g = node_eval("M.absorptionRate(%r, %r)" % (h, tmax))
        record("ka, half-life %g h (bisection vs Newton)" % h, g, ka_of(h, tmax), 1e-12)
    ts = [0.1, 0.25, 0.75, 1, 3, 8, 16, 24]
    got = node_eval("[%s].map(function(t){return M.amountFromDose(200,t,5,"
                    "{mode:'absorption',tmaxHours:0.75});})" % ",".join(map(repr, ts)))
    worst, worst_t = 0.0, None
    for t, g in zip(ts, got):
        want = amount(200, t, 5, tmax)
        d = abs(g - want)
        if d > worst:
            worst, worst_t = d, t
    record("worst deviation over 8 sample times (at t=%g h)" % worst_t, worst, 0.0, 1e-10)
    # The peak must land on tmax, checked by a golden-section search here.
    lo, hi = 0.01, 3.0
    phi = (math.sqrt(5) - 1) / 2
    a, b = lo, hi
    c, d = b - phi * (b - a), a + phi * (b - a)
    for _ in range(200):
        if amount(200, c, 5, tmax) > amount(200, d, 5, tmax):
            b, d = d, c
            c = b - phi * (b - a)
        else:
            a, c = c, d
            d = a + phi * (b - a)
    # Near a smooth maximum the function is flat to second order, so a direct search can
    # only locate the argmax to about sqrt(machine epsilon) times the scale, roughly 1e-8.
    # The tolerance is the search's limit, not the model's, and saying otherwise would be
    # a check that fails for a reason that has nothing to do with the code under test.
    record("argmax of the analytic curve equals tmax (search limit ~1e-8)",
           0.5 * (a + b), tmax, 1e-6)


def check_mass_balance():
    LINES.append("  3. mass balance, eliminated mass by Gauss-Legendre quadrature")
    dose, h, tmax = 200.0, 5.0, 0.75
    ke = ke_of(h)
    for mode, tm in [("instant", None), ("absorption", tmax)]:
        for t in [0.25, 1, 3, 8, 24]:
            mb = node_eval(
                "M.massBalance(%r,%r,%r,{mode:%s,tmaxHours:%r})"
                % (dose, t, h, json.dumps(mode), tmax))
            record("%s t=%-5g sum of the three compartments" % (mode, t),
                   mb["total"], dose, 1e-9)
            numeric = ke * integrate(lambda x: amount(dose, x, h, tm), 0.0, t)
            record("%s t=%-5g eliminated vs quadrature" % (mode, t),
                   mb["eliminated"], numeric, 1e-9)
            unabs = 0.0 if tm is None else dose * math.exp(-ka_of(h, tmax) * t)
            record("%s t=%-5g unabsorbed vs D*e^(-ka t)" % (mode, t),
                   mb["unabsorbed"], unabs, 1e-9)


def check_superposition():
    LINES.append("  4. superposition of doses, which must be exact")
    opts = "{mode:'absorption',tmaxHours:0.75}"
    got = node_eval(
        "(function(){var a=[],b=[];for(var t=0;t<=24.0001;t+=0.25){"
        "a.push(M.totalAmount([{mg:100,hoursFromStart:3},{mg:100,hoursFromStart:3}],t,5,%s));"
        "b.push(M.totalAmount([{mg:200,hoursFromStart:3}],t,5,%s));}return [a,b];}())"
        % (opts, opts))
    worst = max(abs(x - y) for x, y in zip(got[0], got[1]))
    record("two 100 mg at one instant vs one 200 mg, worst over 24 h", worst, 0.0, 1e-12)
    got = node_eval(
        "M.totalAmount([{mg:50,hoursFromStart:3},{mg:50,hoursFromStart:3},"
        "{mg:50,hoursFromStart:3},{mg:50,hoursFromStart:3}],8,5,%s)" % opts)
    record("four 50 mg at one instant, at t=8 h", got, amount(200, 5.0, 5, 0.75), 1e-10)
    # A three-dose schedule against the sum computed here.
    doses = [(200, 200, 0.0), (90, 90, 4.5), (160, 160, 9.25)]
    ts = [x * 0.25 for x in range(0, 97)]
    got = node_eval(
        "[%s].map(function(t){return M.totalAmount([{mg:200,hoursFromStart:0},"
        "{mg:90,hoursFromStart:4.5},{mg:160,hoursFromStart:9.25}],t,5,%s);})"
        % (",".join("%g" % t for t in ts), opts))
    worst, worst_t = 0.0, None
    for t, g in zip(ts, got):
        d = abs(g - total(doses, t, 5, 0.75, "low"))
        if d > worst:
            worst, worst_t = d, t
    record("three-dose schedule, worst over 24 h (at t=%g h)" % worst_t, worst, 0.0, 1e-10)


def check_band():
    LINES.append("  5. the uncertainty band against a 2001-point half-life sweep")
    opts = "{mode:'absorption',tmaxHours:0.75}"
    doses = [(51.0, 322.0, 0.0), (100.0, 100.0, 5.0)]
    js_doses = "[{mgLow:51,mgHigh:322,hoursFromStart:0},{mg:100,hoursFromStart:5}]"
    ts = [1, 2, 4, 8, 12, 16, 20, 24]
    got = node_eval("[%s].map(function(t){return M.caffeineBandAt(%s,t,3,7,%s);})"
                    % (",".join(map(str, ts)), js_doses, opts))
    worst_lo, worst_hi, at = 0.0, 0.0, None
    for t, g in zip(ts, got):
        sweep_lo, sweep_hi = float("inf"), float("-inf")
        for i in range(2001):
            h = 3.0 + 4.0 * i / 2000.0
            sweep_lo = min(sweep_lo, total(doses, t, h, 0.75, "low"))
            sweep_hi = max(sweep_hi, total(doses, t, h, 0.75, "high"))
        # The model must not report a band NARROWER than the truth in any material way,
        # and must not invent width either.
        if abs(g["low"] - sweep_lo) > worst_lo:
            worst_lo, at = abs(g["low"] - sweep_lo), t
        worst_hi = max(worst_hi, abs(g["high"] - sweep_hi))
        assert_true("band at t=%2d h is not inverted" % t, g["low"] <= g["high"],
                    "%.4f to %.4f mg" % (g["low"], g["high"]))
    record("band low vs the swept envelope, worst (at t=%s h)" % at, worst_lo, 0.0, 1e-6)
    record("band high vs the swept envelope, worst", worst_hi, 0.0, 1e-6)

    LINES.append("  6. the band must genuinely WIDEN, or uncertainty is not propagating")
    single = "[{mg:200,hoursFromStart:0}]"
    ts = [2, 4, 6, 8, 10, 12, 16, 20, 24]
    got = node_eval("[%s].map(function(t){return M.caffeineBandAt(%s,t,3,7,%s);})"
                    % (",".join(map(str, ts)), single, opts))
    ratios = [g["high"] / g["low"] for g in got]
    note("high/low ratio: " + "  ".join("%dh:%.3f" % (t, r) for t, r in zip(ts, ratios)))
    strictly_up = all(b > a for a, b in zip(ratios, ratios[1:]))
    assert_true("the high/low ratio strictly increases from 2 h to 24 h", strictly_up,
                "%.4f at 2 h to %.4f at 24 h" % (ratios[0], ratios[-1]))
    # For an instant bolus the ratio of the bounds is exactly 2^(t*(1/3 - 1/7)), with no
    # approximation anywhere in it. That identity is checked to machine precision.
    inst = "{mode:'instant'}"
    for t in [4, 8, 12, 16, 20, 24]:
        g = node_eval("M.caffeineBandAt(%s,%d,3,7,%s)" % (single, t, inst))
        record("instant mode, ratio at t=%2d h vs exact 2^(t(1/3-1/7))" % t,
               g["high"] / g["low"], 2.0 ** (t * (1.0 / 3.0 - 1.0 / 7.0)), 1e-12)
    # With an absorption phase the amplitude prefactor ka/(ka-ke) differs between the two
    # half-lives, so the ratio is that same exponential times a constant. Getting this
    # wrong the first time produced a clean 3.958 percent error at every single t, which
    # is the signature of a missing constant factor rather than a modelling problem.
    p_lo = (lambda ka, ke: ka / (ka - ke))(ka_of(3.0, 0.75), ke_of(3.0))
    p_hi = (lambda ka, ke: ka / (ka - ke))(ka_of(7.0, 0.75), ke_of(7.0))
    note("absorption prefactor ka/(ka-ke): h=3 gives %.9f, h=7 gives %.9f, ratio %.9f"
         % (p_lo, p_hi, p_hi / p_lo))
    for t in [12, 16, 20, 24]:
        g = node_eval("M.caffeineBandAt(%s,%d,3,7,%s)" % (single, t, opts))
        analytic = (p_hi / p_lo) * 2.0 ** (t * (1.0 / 3.0 - 1.0 / 7.0))
        record("absorption mode, ratio at t=%2d h vs its analytic tail" % t,
               g["high"] / g["low"], analytic, 1e-9)
    widths = [g["high"] - g["low"] for g in got]
    note("absolute width mg: " + "  ".join("%dh:%.2f" % (t, w) for t, w in zip(ts, widths)))
    assert_true("width at 12 h is at least 1.4x the width at 2 h",
                widths[ts.index(12)] / widths[0] > 1.4,
                "growth %.4f" % (widths[ts.index(12)] / widths[0]))


def check_cli():
    LINES.append("  7. the end-to-end CLI, recomputed here from its own stated inputs")
    args = ["node", CLI, "--dose", "200@07:30", "--drink", "espresso@13:00",
            "--bed", "23:00", "--wake", "07:00", "--threshold", "50",
            "--latest", "100", "--mass", "70", "--json"]
    out = subprocess.run(args, capture_output=True, text=True, cwd=ROOT)
    if out.returncode != 0:
        FAILURES.append("the CLI exited %d" % out.returncode)
        LINES.append("    FAIL the CLI exited %d: %s" % (out.returncode, out.stderr[:300]))
        return
    j = json.loads(out.stdout)
    bed_offset = 23.0 - 7.0
    parsed = []
    for d in j["inputs"]["doses"]:
        hh, mm = d["clock"].split(":")
        clock = int(hh) + int(mm) / 60.0
        off = clock - 7.0
        if off < 0:
            off += 24.0
        parsed.append((d["mgLow"], d["mgHigh"], off))
    note("CLI reported doses: " + repr(parsed))
    for label, lo_h, hi_h, key in [
        ("stated band 3 to 7 h", 3.0, 7.0, "statedBandMg"),
        ("population band 2 to 10 h", 2.0, 10.0, "populationBandMg"),
    ]:
        sweep_lo, sweep_hi = float("inf"), float("-inf")
        for i in range(2001):
            h = lo_h + (hi_h - lo_h) * i / 2000.0
            sweep_lo = min(sweep_lo, total(parsed, bed_offset, h, 0.75, "low"))
            sweep_hi = max(sweep_hi, total(parsed, bed_offset, h, 0.75, "high"))
        record("%s, bottom of the interval at bedtime" % label,
               j["atBedtime"][key][0], sweep_lo, 1e-6)
        record("%s, top of the interval at bedtime" % label,
               j["atBedtime"][key][1], sweep_hi, 1e-6)
    # Plasma conversion, done by hand: mg / (0.6 L/kg * 70 kg).
    record("plasma mg/L at the bottom of the interval",
           j["atBedtime"]["plasmaMgPerLitre"][0],
           j["atBedtime"]["statedBandMg"][0] / (0.6 * 70), 1e-12)
    lo, hi = j["atBedtime"]["statedBandMg"]
    assert_true("the CLI reports bedtime as an interval, not a point", hi > lo,
                "%.4f to %.4f mg, width %.4f mg" % (lo, hi, hi - lo))
    assert_true("the CLI states it is not medical advice in its JSON",
                j.get("notMedicalAdvice") is True)
    assert_true("the CLI lists its sources", len(j.get("sources", [])) >= 15,
                "%d sources" % len(j.get("sources", [])))
    # The latest-dose answer must actually satisfy its own constraint, rechecked here.
    lb = j.get("latestDose") or {}
    opt = lb.get("optimistic") or {}
    if opt.get("ok"):
        t0 = opt["hoursFromStart"]
        sched = parsed + [(100.0, 100.0, t0)]
        peak = max(total(sched, bed_offset + k * 5.0 / 60.0, 3.0, 0.75, "high")
                   for k in range(0, 97))
        record("recomputed peak over the sleep window at the fast-clearance answer",
               peak, opt["peakMg"], 1e-6)
        assert_true("that peak really is at or under the 50 mg threshold", peak <= 50 + 1e-6,
                    "peak %.4f mg" % peak)
        later = parsed + [(100.0, 100.0, t0 + 2.0 / 60.0)]
        peak_later = max(total(later, bed_offset + k * 5.0 / 60.0, 3.0, 0.75, "high")
                         for k in range(0, 97))
        assert_true("two minutes later really does break the threshold, so this is a boundary",
                    peak_later > 50, "peak %.4f mg two minutes later" % peak_later)


def main():
    print("independent cross-check of caffeine-clock, recomputed in Python")
    print("")
    check_decay()
    check_absorption()
    check_mass_balance()
    check_superposition()
    check_band()
    check_cli()
    for line in LINES:
        print(line)
    print("")
    checked = sum(1 for line in LINES if line.strip().startswith(("ok", "FAIL")))
    if FAILURES:
        print("INDEPENDENT CHECK FAILED: %d of %d assertions" % (len(FAILURES), checked))
        for f in FAILURES:
            print("  failed: " + f)
        sys.exit(1)
    print("independent check passed: %d assertions, all deviations inside tolerance"
          % checked)


if __name__ == "__main__":
    main()

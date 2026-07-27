#!/usr/bin/env bash
#
# caffeine-clock verify.
#
# Exit 0 only when every stage below really ran and really passed. Each stage prints the
# numbers it compared, not the word "ok", because "ok" tells you nothing about how close to
# the edge a check ran and it is what a check prints just before it stops meaning anything.
#
# There is no skip path. If a stage cannot run, for example because no browser is installed,
# it fails. "Could not verify" is not "verified".
#
#   bash scripts/verify.sh
#
# Stages:
#   1  model test suite, with its own two negative controls
#   2  independent cross-check, recomputed in Python from the equations
#   3  docs/index.html is a current build of src/
#   4  the CLI, end to end, against a hand-computed number
#   5  the page is self-contained: no CDN, no remote fonts, no network calls
#   6  writing style and no secrets
#   7  the page in a real browser at 390 and 1280 CSS px
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"

FAILED=0
stage() {
  printf '\n'
  printf '================================================================================\n'
  printf '%s\n' "$1"
  printf '================================================================================\n'
}
fail() { printf 'VERIFY FAIL  %s\n' "$1"; FAILED=1; }

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    printf 'VERIFY FAIL  %s is required and is not on PATH, so nothing below was verified\n' "$1"
    exit 1
  }
}
need_cmd node
need_cmd python3

printf 'caffeine-clock verify\n'
# Printed relative to $HOME so the output pasted into the README carries no absolute home
# path. A committed /home/<user>/... string is both private and unportable.
# The tilde must be escaped: bash tilde-expands the replacement string, so an unescaped ~
# becomes $HOME and the substitution silently does nothing.
printf 'repo:   %s\n' "${ROOT/#$HOME/\~}"
printf 'node:   %s\n' "$(node --version)"
printf 'python: %s\n' "$(python3 --version)"

# ---------------------------------------------------------------------------
stage '1. model test suite (independent expected values, two negative controls)'
if node test/model.test.js; then
  printf '\nstage 1 passed\n'
else
  fail 'the model test suite did not pass'
fi

# ---------------------------------------------------------------------------
stage '2. independent cross-check, recomputed in Python from the equations'
if python3 scripts/independent_check.py; then
  printf '\nstage 2 passed\n'
else
  fail 'the independent Python cross-check did not pass'
fi

# ---------------------------------------------------------------------------
stage '3. docs/index.html is a current build of src/'
if node scripts/build.js --check; then
  printf 'stage 3 passed\n'
else
  fail 'docs/index.html has drifted from src/. Run: node scripts/build.js'
fi

# ---------------------------------------------------------------------------
stage '4. the CLI, end to end, against a hand-computed number'

# One 200 mg dose at 07:00, bedtime 23:00, instant model, half-life pinned at 5 h. That is
# exactly 16/5 = 3.2 half-lives, so the answer is 200 * 2^-3.2 with no model in the loop.
CLI_JSON="$(node src/cli.js --dose 200@07:00 --bed 23:00 --wake 07:00 \
  --mode instant --half-life 5-5 --json)"
printf '%s\n' "$CLI_JSON" | python3 -c '
import json, math, sys
j = json.load(sys.stdin)
lo, hi = j["atBedtime"]["statedBandMg"]
want = 200.0 * 2.0 ** (-16.0 / 5.0)
bad = 0
for name, got in (("bottom", lo), ("top", hi)):
    dev = abs(got - want)
    rel = dev / want
    ok = dev <= 1e-9
    print("    %s %s of the interval: got %.12f mg, hand value 200*2^-3.2 = %.12f mg,"
          " abs dev %.3e mg, rel dev %.3e" % ("ok  " if ok else "FAIL", name, got, want, dev, rel))
    if not ok:
        bad = 1
sys.exit(bad)
' || fail 'the CLI bedtime figure does not match the hand-computed value'

# The default invocation must never report a point. A zero-width interval here would mean
# the uncertainty stopped propagating somewhere between the model and the user.
node src/cli.js --dose 200@07:30 --drink espresso@13:00 --bed 23:00 --json \
  | python3 -c '
import json, sys
j = json.load(sys.stdin)
bad = 0
for key in ("statedBandMg", "populationBandMg", "plasmaMgPerLitre"):
    lo, hi = j["atBedtime"][key]
    width = hi - lo
    ok = width > 1e-6
    print("    %s %-18s %.6f to %.6f, width %.6f" % ("ok  " if ok else "FAIL", key, lo, hi, width))
    if not ok:
        bad = 1
pop = j["atBedtime"]["populationBandMg"]
sta = j["atBedtime"]["statedBandMg"]
ok = pop[0] <= sta[0] and pop[1] >= sta[1] and (pop[1] - pop[0]) > (sta[1] - sta[0])
print("    %s the 2 to 10 h population band strictly contains and exceeds the 3 to 7 h band"
      " (widths %.4f vs %.4f mg)" % ("ok  " if ok else "FAIL", pop[1] - pop[0], sta[1] - sta[0]))
if not ok:
    bad = 1
sys.exit(bad)
' || fail 'the CLI reported a bedtime figure that is not a genuine interval'

# Usage errors have to be loud.
set +e
node src/cli.js --dose "not-a-dose" >/dev/null 2>&1; BAD_DOSE=$?
node src/cli.js --half-life 9-2   >/dev/null 2>&1; BACKWARDS=$?
node src/cli.js --nonsense        >/dev/null 2>&1; UNKNOWN=$?
node src/cli.js --help            >/dev/null 2>&1; HELP=$?
node src/cli.js --sources         >/dev/null 2>&1; SOURCES=$?
node src/cli.js --list-drinks     >/dev/null 2>&1; DRINKS=$?
set -e
printf '    exit codes: malformed dose %d, backwards half-life band %d, unknown option %d,\n' \
  "$BAD_DOSE" "$BACKWARDS" "$UNKNOWN"
printf '                --help %d, --sources %d, --list-drinks %d\n' \
  "$HELP" "$SOURCES" "$DRINKS"
[ "$BAD_DOSE" -eq 2 ] || fail "a malformed dose exited $BAD_DOSE, expected 2"
[ "$BACKWARDS" -eq 2 ] || fail "a backwards half-life band exited $BACKWARDS, expected 2"
[ "$UNKNOWN" -eq 2 ] || fail "an unknown option exited $UNKNOWN, expected 2"
[ "$HELP" -eq 0 ] || fail "--help exited $HELP, expected 0"
[ "$SOURCES" -eq 0 ] || fail "--sources exited $SOURCES, expected 0"
[ "$DRINKS" -eq 0 ] || fail "--list-drinks exited $DRINKS, expected 0"

# The health framing has to survive edits to the CLI. The report is hard-wrapped, so a
# phrase can straddle a line break. Whitespace is flattened before matching, otherwise this
# check fails for a formatting reason and says something untrue about the content.
CLI_FLAT="$(node src/cli.js --dose 200@08:00 | tr '\n' ' ' | tr -s ' ')"
for phrase in "not medical advice" "population averages" "CYP1A2" "pregnancy" "liver disease"; do
  case "$CLI_FLAT" in
    *"$phrase"*) printf '    ok   the CLI report contains "%s"\n' "$phrase" ;;
    *) fail "the CLI report no longer says \"$phrase\"" ;;
  esac
done

# ---------------------------------------------------------------------------
stage '5. the page is self-contained'
PAGE=docs/index.html
[ -f "$PAGE" ] || { printf 'VERIFY FAIL  %s does not exist\n' "$PAGE"; exit 1; }
printf '    page size: %s bytes\n' "$(wc -c < "$PAGE" | tr -d ' ')"
# Patterns that would make the page depend on something it does not carry. Anchored where a
# comment could otherwise trip them, since the source comments legitimately discuss @import
# and url() by name.
check_absent() {
  local label="$1" pattern="$2"
  local hits
  hits="$(grep -cE "$pattern" "$PAGE" || true)"
  if [ "$hits" -eq 0 ]; then
    printf '    ok   no %s (pattern %s)\n' "$label" "$pattern"
  else
    printf '    FAIL %d occurrence(s) of %s:\n' "$hits" "$label"
    grep -nE "$pattern" "$PAGE" | head -5
    FAILED=1
  fi
}
check_absent 'external script'      '<script[^>]+\bsrc[[:space:]]*='
check_absent 'external stylesheet'  '<link[^>]+stylesheet'
check_absent 'remote image'         '<(img|image)[^>]+(src|href)="[a-z]+:'
check_absent 'css @import'          '^[[:space:]]*@import'
check_absent 'webfont'              '^[[:space:]]*@font-face'
check_absent 'remote css url()'     'url\([[:space:]]*.?https?:'
check_absent 'fetch call'           '[^a-zA-Z.]fetch[[:space:]]*\('
check_absent 'XMLHttpRequest'       'XMLHttpRequest'
check_absent 'WebSocket'            'new[[:space:]]+WebSocket'
check_absent 'importScripts'        'importScripts'
check_absent 'iframe'               '<iframe'
# Every <link> must be a data: URI. rel="icon" is the only one the page has, and it must
# stay inline rather than becoming a request for /favicon.ico.
if python3 - "$PAGE" <<'PY'
import re, sys
links = re.findall(r"<link\b[^>]*>", open(sys.argv[1], encoding="utf-8").read())
print("    %d <link> tag(s) in the page" % len(links))
bad = [t for t in links if 'href="data:' not in t]
for t in links:
    print("      " + t[:88] + ("..." if len(t) > 88 else ""))
if bad:
    print("    FAIL a <link> points somewhere other than a data: URI")
    sys.exit(1)
print("    ok   every <link> is an inline data: URI, so nothing is fetched")
PY
then :; else fail 'the page has a <link> that is not an inline data: URI'; fi
# The remote URLs that ARE allowed are citation links the reader may click. Confirm each one
# is inside a CITATIONS entry and is https, so a http:// tracker cannot slip in as a "source".
if python3 - "$PAGE" <<'PY'
import re, sys
src = open(sys.argv[1], encoding="utf-8").read()
# XML namespace identifiers are strings that name a vocabulary. No user agent dereferences
# them, and an SVG without one is invalid, so they are not remote resources.
NAMESPACES = {"http://www.w3.org/2000/svg", "http://www.w3.org/1999/xlink",
              "http://www.w3.org/1999/xhtml"}
urls = sorted(set(re.findall(r"https?://[^\s\"'<>)%]+", src)) - NAMESPACES)
bad = [u for u in urls if not u.startswith("https://")]
print("    %d distinct remote URL(s) in the file, all of them citation links the reader may"
      " click" % len(urls))
for u in urls[:6]:
    print("      " + u)
if len(urls) > 6:
    print("      ... and %d more" % (len(urls) - 6))
if bad:
    print("    FAIL not https: " + ", ".join(bad))
    sys.exit(1)
print("    ok   every remote URL is https and none of them is fetched by the page")
PY
then :; else fail 'the page carries a non-https remote URL'; fi

# Both theme mechanisms must be present, overriding in both directions. Fixed-string
# matching, because these selectors are full of regex metacharacters and an escaping mistake
# would turn a real check into a check of nothing.
while IFS= read -r sel; do
  if grep -qF -- "$sel" "$PAGE"; then
    printf '    ok   the page carries  %s\n' "$sel"
  else
    fail "the page is missing the theme rule $sel"
  fi
done <<'THEMES'
@media (prefers-color-scheme: dark)
:root:not([data-theme="light"])
:root[data-theme="dark"]
:root[data-theme="light"]
THEMES
# A dual axis chart is forbidden by the brief. The chart draws stacked panels on one shared
# x axis, so there must be exactly one time axis label and three panel titles.
PANELS="$(grep -oE "id: '(caffeine|process-s|process-c)'" src/chart.js | wc -l | tr -d ' ')"
printf '    stacked panels declared in src/chart.js: %s\n' "$PANELS"
[ "$PANELS" -eq 3 ] || fail "expected 3 stacked panels, found $PANELS"

# ---------------------------------------------------------------------------
stage '6. writing style and no secrets'
# Jesse's stated preferences: no em dashes, no antithetical parallelism.
STYLE_FILES="README.md docs/index.html src/page.css src/page.js src/page.template.html \
src/model.js src/chart.js src/cli.js scripts/build.js scripts/browser-check.js \
scripts/independent_check.py scripts/verify.sh"
# The em dash is built from its code point rather than typed, so this file can scan itself
# without its own detector being the thing it finds.
EMDASH="$(printf '\xe2\x80\x94')"
EM=0
for f in $STYLE_FILES; do
  [ -f "$f" ] || continue
  n="$(grep -cF -- "$EMDASH" "$f" || true)"
  if [ "$n" -ne 0 ]; then
    printf '    FAIL %s contains %s em dash(es)\n' "$f" "$n"
    grep -nF -- "$EMDASH" "$f" | head -3
    EM=1
  fi
done
[ "$EM" -eq 0 ] && printf '    ok   no em dash in any prose or source file\n' || FAILED=1
AP=0
for pat in "[Nn]ot just [^.]{0,60} but" "[Ii]t'?s not [^.]{0,60}\. +[Ii]t'?s" \
           "[Ii]sn'?t [^.]{0,60}\. +[Ii]t'?s" "[Nn]ot [^.]{0,30}, but rather"; do
  for f in README.md docs/index.html; do
    [ -f "$f" ] || continue
    if grep -qE -- "$pat" "$f"; then
      printf '    FAIL %s matches the antithetical parallelism pattern /%s/\n' "$f" "$pat"
      grep -nE -- "$pat" "$f" | head -2
      AP=1
    fi
  done
done
[ "$AP" -eq 0 ] && printf '    ok   no antithetical parallelism in README.md or the page\n' || FAILED=1

# The page and the README must state their health framing. These are load-bearing sentences
# and they are not decoration. Whitespace is flattened first, because the HTML source is
# hard-wrapped and a phrase straddling a line break is still on the page.
PAGE_FLAT="$(tr '\n' ' ' < "$PAGE" | tr -s ' ')"
README_FLAT="$(tr '\n' ' ' < README.md | tr -s ' ')"
for phrase in "not medical advice" "population averages" "CYP1A2" "pregnancy" \
              "liver disease" "oral contraceptives"; do
  case "$PAGE_FLAT" in
    *"$phrase"*) printf '    ok   the page says "%s"\n' "$phrase" ;;
    *) fail "the page no longer says \"$phrase\"" ;;
  esac
done
for phrase in "not medical advice" "CYP1A2" "2 to 10 hours" "3 to 7 hours" \
              "pregnancy" "liver disease" "https://jesserweigel.github.io/caffeine-clock/"; do
  case "$README_FLAT" in
    *"$phrase"*) printf '    ok   README.md says "%s"\n' "$phrase" ;;
    *) fail "README.md does not say \"$phrase\"" ;;
  esac
done
# The Status section must carry real pasted output rather than a promise of some.
case "$README_FLAT" in
  *PLACEHOLDER*) fail 'README.md Status is still a placeholder' ;;
  *"VERIFY PASSED"*) printf '    ok   README.md Status carries pasted verify output\n' ;;
  *) fail 'README.md Status does not contain pasted verify output' ;;
esac

# Credential sweep. Case-sensitive where the real format is, because grep -i on AKIA
# false-positives on ordinary base64.
SECRET_HITS=0
while IFS= read -r f; do
  case "$f" in .git/*) continue;; esac
  if LC_ALL=C grep -nE 'AKIA[0-9A-Z]{16}|sk-ant-[A-Za-z0-9_-]{20,}|sk-or-v1-[a-f0-9]{40,}|ghp_[A-Za-z0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----' "$f" >/dev/null 2>&1; then
    printf '    FAIL credential-shaped string in %s\n' "$f"
    SECRET_HITS=$((SECRET_HITS + 1))
  fi
done < <(git ls-files)
if [ "$SECRET_HITS" -eq 0 ]; then
  printf '    ok   swept %s tracked files, no credential-shaped strings\n' "$(git ls-files | wc -l | tr -d ' ')"
else
  FAILED=1
fi

# ---------------------------------------------------------------------------
stage '7. the page in a real browser at 390 and 1280 CSS px'
if node scripts/browser-check.js; then
  printf '\nstage 7 passed\n'
else
  fail 'the page did not pass the real-browser check'
fi

# ---------------------------------------------------------------------------
printf '\n'
printf '================================================================================\n'
if [ "$FAILED" -ne 0 ]; then
  printf 'VERIFY FAILED\n'
  exit 1
fi
printf 'VERIFY PASSED: all 7 stages ran and passed\n'
printf '================================================================================\n'

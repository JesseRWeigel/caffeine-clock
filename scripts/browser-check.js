#!/usr/bin/env node
/**
 * Real-browser check for docs/index.html.
 *
 * A canvas or SVG bug that throws on every render survives unit tests and a Node harness,
 * because neither of them runs the draw loop. This stage runs the actual committed file in
 * a real Chromium at two viewport widths and reads measurements back out of the DOM.
 *
 * How it works, and why this shape:
 *
 *   - A copy of docs/index.html is written to a temp directory with two extra scripts
 *     injected: one immediately after <body> that installs error counters BEFORE the page
 *     scripts run, and one at the very end that drives the controls and writes measurements
 *     onto the <html> element as data-check-* attributes.
 *   - Chromium is run with --dump-dom, which prints the DOM after scripts have executed.
 *     The measurements are then parsed from that output. No CDP, no WebSocket, no npm
 *     dependency.
 *   - The page under test is byte-identical apart from the two injected scripts, and the
 *     injection points are asserted to exist, so a template change cannot silently turn this
 *     into a check of nothing.
 *
 * If no Chromium can be found this exits NONZERO. "Could not check" is not "checked, fine",
 * and a verify stage that quietly skips itself is the failure mode this project is written
 * against.
 *
 *   node scripts/browser-check.js            check docs/index.html at 390 and 1280 CSS px
 *   node scripts/browser-check.js --file F   check some other html file
 */
'use strict';

var fs = require('fs');
var os = require('os');
var path = require('path');
var cp = require('child_process');

var ROOT = path.join(__dirname, '..');

var CANDIDATES = [
  path.join(os.homedir(),
    '.cache/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell'),
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable'
];

function findBrowser() {
  // A glob-free sweep of the playwright cache, so a version bump does not break this.
  var cache = path.join(os.homedir(), '.cache/ms-playwright');
  if (fs.existsSync(cache)) {
    fs.readdirSync(cache).forEach(function (d) {
      if (d.indexOf('chromium_headless_shell') !== 0) return;
      var p = path.join(cache, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (CANDIDATES.indexOf(p) === -1) CANDIDATES.push(p);
    });
  }
  for (var i = 0; i < CANDIDATES.length; i++) {
    if (fs.existsSync(CANDIDATES[i])) return CANDIDATES[i];
  }
  return null;
}

var PRE = [
  '<script>',
  'window.__errs = [];',
  'window.addEventListener("error", function (e) {',
  '  window.__errs.push("uncaught: " + (e.message || String(e)));',
  '});',
  'window.addEventListener("unhandledrejection", function (e) {',
  '  window.__errs.push("rejection: " + String(e.reason));',
  '});',
  '(function () {',
  '  var real = console.error;',
  '  console.error = function () {',
  '    window.__errs.push("console.error: " + Array.prototype.join.call(arguments, " "));',
  '    real.apply(console, arguments);',
  '  };',
  '}());',
  '</script>'
].join('\n');

var POST = [
  '<script>',
  '(function () {',
  '  var r = document.documentElement;',
  '  function set(k, v) { r.setAttribute("data-check-" + k, String(v)); }',
  '  function finish() {',
  '    set("scrollw", document.documentElement.scrollWidth);',
  '    set("clientw", document.documentElement.clientWidth);',
  '    set("bodyscrollw", document.body.scrollWidth);',
  '    set("chartwrap-scrolls", (function () {',
  '      var w = document.getElementById("chart-wrap");',
  '      return w ? (w.scrollWidth > w.clientWidth ? "yes" : "no") : "missing";',
  '    }()));',
  '    set("errcount", window.__errs.length);',
  '    set("errtext", window.__errs.join(" ~ ").slice(0, 400));',
  '  }',
  '  setTimeout(function () {',
  '    try {',
  '      var rows = function () { return document.querySelectorAll("#doses .dose-row").length; };',
  '      var before = rows();',
  '      var renderBefore = r.getAttribute("data-render-count");',
  '      document.getElementById("add-dose").click();',
  '      var afterAdd = rows();',
  '      var readoutBefore = document.getElementById("readout").textContent.length;',
  '      var t = document.querySelector("#doses input[data-role=\\"time\\"]");',
  '      t.value = "21:30";',
  '      t.dispatchEvent(new Event("input", { bubbles: true }));',
  '      var readoutAfter = document.getElementById("readout").textContent.length;',
  '      var rm = document.querySelector("#doses button[data-role=\\"remove\\"]");',
  '      rm.click();',
  '      var afterRemove = rows();',
  '      set("doserows", before + ">" + afterAdd + ">" + afterRemove);',
  '      set("rendercount", renderBefore + ">" + r.getAttribute("data-render-count"));',
  '      set("readoutlen", readoutBefore + ">" + readoutAfter);',
  '      set("bandpaths", document.querySelectorAll("#chart path.band-fill").length);',
  '      set("svgheight", document.getElementById("chart").getBoundingClientRect().height.toFixed(0));',
  '      document.getElementById("theme-dark").click();',
  '      set("darkbg", getComputedStyle(document.body).backgroundColor);',
  '      set("darkink", getComputedStyle(document.body).color);',
  '      document.getElementById("theme-light").click();',
  '      set("lightbg", getComputedStyle(document.body).backgroundColor);',
  '      set("lightink", getComputedStyle(document.body).color);',
  '      document.getElementById("theme-auto").click();',
  '      set("render", r.getAttribute("data-render"));',
  '    } catch (e) {',
  '      set("driverfail", (e && e.message) || String(e));',
  '    }',
  '    setTimeout(finish, 60);',
  '  }, 150);',
  '}());',
  '</script>'
].join('\n');

function inject(html) {
  var bodyAt = html.indexOf('<body>');
  if (bodyAt === -1) throw new Error('the page has no <body> tag to inject before');
  var closeAt = html.lastIndexOf('</body>');
  if (closeAt === -1) throw new Error('the page has no </body> tag to inject before');
  var out = html.slice(0, bodyAt + 6) + '\n' + PRE + html.slice(bodyAt + 6);
  closeAt = out.lastIndexOf('</body>');
  return out.slice(0, closeAt) + POST + '\n' + out.slice(closeAt);
}

function attrs(dom) {
  var m = /<html\b[^>]*>/.exec(dom);
  if (!m) throw new Error('no <html> tag in the dumped DOM');
  var tag = m[0];
  var out = {};
  var re = /([a-zA-Z-]+)="([^"]*)"/g, a;
  // --dump-dom serialises attribute values, so &, < and > come back as entities. Decoding
  // them here rather than choosing separators that happen to survive keeps the injected
  // driver free to write whatever it likes.
  function decode(s) {
    return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  }
  while ((a = re.exec(tag)) !== null) out[a[1]] = decode(a[2]);
  return out;
}

function run(browser, file, width, height) {
  var profile = fs.mkdtempSync(path.join(os.tmpdir(), 'caffeine-clock-profile-'));
  try {
    var res = cp.spawnSync(browser, [
      '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
      '--user-data-dir=' + profile,
      '--window-size=' + width + ',' + height,
      '--virtual-time-budget=6000',
      '--dump-dom', 'file://' + file
    ], { encoding: 'utf8', timeout: 90000, maxBuffer: 64 * 1024 * 1024 });
    if (res.error) throw res.error;
    if (res.status !== 0) {
      throw new Error('chromium exited ' + res.status + ': ' + String(res.stderr).slice(-400));
    }
    return { dom: res.stdout, attrs: attrs(res.stdout) };
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

function main() {
  var args = process.argv.slice(2);
  var fi = args.indexOf('--file');
  var target = fi === -1 ? path.join(ROOT, 'docs', 'index.html') : args[fi + 1];
  if (!target || !fs.existsSync(target)) {
    console.error('browser-check: no such file: ' + target);
    process.exit(2);
  }
  var browser = findBrowser();
  if (!browser) {
    console.error('browser-check: found no Chromium to run the page in, so the page is');
    console.error('  UNVERIFIED rather than verified. Looked at:');
    CANDIDATES.forEach(function (c) { console.error('    ' + c); });
    process.exit(1);
  }
  // Relative to home, so pasted output never carries an absolute personal path.
  const tilde = (s) => String(s).replace(process.env.HOME, '~');
  console.log('browser: ' + tilde(browser));
  console.log('page:    ' + tilde(target));

  var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caffeine-clock-page-'));
  var instrumented = path.join(tmp, 'index.html');
  var original = fs.readFileSync(target, 'utf8');
  fs.writeFileSync(instrumented, inject(original));

  var problems = [];
  var VIEWPORTS = [[390, 844], [1280, 900]];
  try {
    VIEWPORTS.forEach(function (v) {
      var w = v[0], h = v[1];
      var out = run(browser, instrumented, w, h);
      var a = out.attrs;
      console.log('');
      console.log('  viewport ' + w + 'x' + h);
      Object.keys(a).sort().forEach(function (k) {
        if (k.indexOf('data-') === 0) console.log('    ' + k + ' = ' + a[k]);
      });

      function need(cond, msg) { if (!cond) problems.push(w + 'px: ' + msg); }

      need(a['data-render'] === 'ok',
        'the page did not finish a clean render, data-render is ' + a['data-render']);
      need(a['data-check-driverfail'] === undefined,
        'the interaction driver threw: ' + a['data-check-driverfail']);
      need(a['data-check-errcount'] === '0',
        a['data-check-errcount'] + ' console error(s) or uncaught exception(s): ' +
        a['data-check-errtext']);

      var scrollw = Number(a['data-check-scrollw']);
      var clientw = Number(a['data-check-clientw']);
      var overflow = scrollw - clientw;
      console.log('    horizontal body overflow: ' + overflow.toFixed(0) + ' px' +
        ' (document scrollWidth ' + scrollw + ' vs clientWidth ' + clientw + ')');
      need(clientw === w, 'the viewport did not come out at ' + w + ' CSS px, got ' + clientw);
      need(overflow <= 0, 'the document scrolls sideways by ' + overflow + ' px');
      need(Number(a['data-check-bodyscrollw']) <= clientw,
        'body scrollWidth ' + a['data-check-bodyscrollw'] + ' exceeds the viewport');

      need(a['data-check-doserows'] === '2>3>2',
        'adding then removing a dose did not change the dose list as expected, got ' +
        a['data-check-doserows']);
      var rc = String(a['data-check-rendercount']).split('>');
      need(rc.length === 2 && Number(rc[1]) > Number(rc[0]),
        'the render count did not advance when a dose was added: ' +
        a['data-check-rendercount']);
      need(Number(a['data-check-bandpaths']) >= 1,
        'no caffeine band path was drawn');
      need(Number(a['data-check-svgheight']) > 100,
        'the chart has no height: ' + a['data-check-svgheight'] + ' px');

      need(a['data-check-darkbg'] !== a['data-check-lightbg'],
        'the dark and light themes render the same background: ' + a['data-check-darkbg']);
      need(a['data-check-darkink'] !== a['data-check-lightink'],
        'the dark and light themes render the same text colour');
      // A dark theme has to be darker than the light one. Parsed straight from rgb().
      function lum(s) {
        var m = /rgba?\(([0-9.]+),\s*([0-9.]+),\s*([0-9.]+)/.exec(String(s));
        return m ? (Number(m[1]) + Number(m[2]) + Number(m[3])) / 3 : NaN;
      }
      var dl = lum(a['data-check-darkbg']), ll = lum(a['data-check-lightbg']);
      console.log('    background mean channel: dark ' + dl + ', light ' + ll);
      need(dl < ll, 'the dark theme background is not darker than the light one');

      if (w === 390) {
        need(a['data-check-chartwrap-scrolls'] === 'yes',
          'the wide chart is not scrolling inside its own container at 390 px, so it is ' +
          'either squashed or pushing the body sideways');
      }
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log('');
  if (problems.length) {
    problems.forEach(function (p) { console.error('BROWSER FAIL  ' + p); });
    process.exit(1);
  }
  console.log('browser check passed at ' + VIEWPORTS.map(function (v) { return v[0] + 'px'; })
    .join(' and ') + ': clean render, no console errors, no sideways body scroll, the dose ' +
    'controls change the output, both themes render distinctly.');
}

main();

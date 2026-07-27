#!/usr/bin/env node
/**
 * Build docs/index.html from src/page.template.html by inlining the CSS and the three scripts.
 *
 * The page must be self-contained: no CDN, no remote fonts, no remote images, no fetch. That
 * rules out a <script src> even for a local file, because the page has to work opened straight
 * from disk with no server.
 *
 * Inlining creates a drift risk: docs/index.html can fall behind src/. So this script is the
 * only writer of docs/index.html, and scripts/verify.sh rebuilds into a temporary directory
 * and fails if the committed file differs. It writes exactly one file and never removes
 * anything, because docs/ may hold other things that are not ours to delete.
 *
 *   node scripts/build.js            write docs/index.html
 *   node scripts/build.js --check    exit 1 if docs/index.html is not what we would write
 *   node scripts/build.js --out DIR  write into DIR instead
 */
'use strict';

var fs = require('fs');
var path = require('path');

var ROOT = path.join(__dirname, '..');
var SRC = path.join(ROOT, 'src');

var PARTS = [
  ['/* __PAGE_CSS__ */', path.join(SRC, 'page.css')],
  ['/* __MODEL_JS__ */', path.join(SRC, 'model.js')],
  ['/* __CHART_JS__ */', path.join(SRC, 'chart.js')],
  ['/* __PAGE_JS__ */', path.join(SRC, 'page.js')]
];

function build() {
  var html = fs.readFileSync(path.join(SRC, 'page.template.html'), 'utf8');
  PARTS.forEach(function (p) {
    var token = p[0], file = p[1];
    if (html.indexOf(token) === -1) {
      throw new Error('the template is missing the placeholder ' + token);
    }
    var body = fs.readFileSync(file, 'utf8');
    // A literal </script> inside an inlined script would end the block early. None of our
    // sources contain one, and this check keeps it that way rather than trusting it.
    if (/<\/script/i.test(body)) {
      throw new Error(path.basename(file) + ' contains a closing script tag, which cannot be ' +
        'inlined safely');
    }
    html = html.replace(token, function () { return body; });
  });
  return html;
}

function main() {
  var args = process.argv.slice(2);
  var check = args.indexOf('--check') !== -1;
  var outIdx = args.indexOf('--out');
  var outDir = outIdx === -1 ? path.join(ROOT, 'docs') : args[outIdx + 1];
  if (outIdx !== -1 && !outDir) {
    console.error('--out needs a directory');
    process.exit(2);
  }
  var target = path.join(outDir, 'index.html');
  var html = build();

  if (check) {
    if (!fs.existsSync(target)) {
      console.error('docs/index.html does not exist. Run: node scripts/build.js');
      process.exit(1);
    }
    var current = fs.readFileSync(target, 'utf8');
    if (current !== html) {
      console.error('docs/index.html is stale: it differs from a fresh build of src/.');
      console.error('  committed: ' + current.length + ' bytes, fresh build: ' + html.length +
        ' bytes');
      for (var i = 0; i < Math.min(current.length, html.length); i++) {
        if (current[i] !== html[i]) {
          console.error('  first difference at byte ' + i + ': committed ' +
            JSON.stringify(current.slice(i, i + 40)) + ' vs fresh ' +
            JSON.stringify(html.slice(i, i + 40)));
          break;
        }
      }
      console.error('Run: node scripts/build.js');
      process.exit(1);
    }
    console.log('docs/index.html matches a fresh build of src/ (' + html.length + ' bytes)');
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(target, html);
  console.log('wrote ' + path.relative(ROOT, target) + ' (' + html.length + ' bytes)');
}

main();

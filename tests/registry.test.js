'use strict';
/* SP-VOX v7.1 M0.2 — Registry consistency test.
   Machine-checks:
   (a) Every key in tools_build.js map points to an existing file in engine/
   (b) Keys referenced in app.js useInlineWorklets() match tools_build.js map keys
   (c) engine/worklets-inline.js matches freshly rendered output
   (d) Every pure core script loaded by the main thread has a <script> tag in index.html */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { files, render } = require(path.join(ROOT, 'tools_build.js'));

// (a) tools_build map -> existing files in engine/
const mapKeys = Object.keys(files).sort();
assert(mapKeys.length > 0, 'tools_build.js files map is empty');
for (const [k, f] of Object.entries(files)) {
  const full = path.join(ROOT, 'engine', f);
  assert(fs.existsSync(full), `tools_build.js maps "${k}" -> missing file engine/${f}`);
}
console.log(`PASS (a): all ${mapKeys.length} tools_build.js map entries exist in engine/`);

// (b) useInlineWorklets() keys in app.js == tools_build.js map keys
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const fnMatch = appSrc.match(/function\s+useInlineWorklets\s*\(\)\s*\{([\s\S]*?)\n  \}/);
assert(fnMatch, 'useInlineWorklets() not found in app.js');
const inlineKeys = [];
const re = /blob\(\s*s\.([A-Za-z0-9_]+)\s*\)/g;
let m;
while ((m = re.exec(fnMatch[1])) !== null) inlineKeys.push(m[1]);
const sortedInline = Array.from(new Set(inlineKeys)).sort();

const missingInApp = mapKeys.filter((k) => !sortedInline.includes(k));
const extraInApp = sortedInline.filter((k) => !mapKeys.includes(k));
assert.strictEqual(
  missingInApp.length,
  0,
  `Keys in tools_build.js missing from app.js useInlineWorklets(): ${missingInApp.join(', ')}`
);
assert.strictEqual(
  extraInApp.length,
  0,
  `Keys in app.js useInlineWorklets() missing from tools_build.js: ${extraInApp.join(', ')}`
);
console.log(`PASS (b): useInlineWorklets() keys match tools_build.js map (${sortedInline.length} keys)`);

// (c) engine/worklets-inline.js freshness
const currentInline = fs.readFileSync(path.join(ROOT, 'engine', 'worklets-inline.js'), 'utf8');
const freshInline = render();
assert.strictEqual(
  currentInline,
  freshInline,
  'engine/worklets-inline.js is stale — run: node tools_build.js'
);
console.log('PASS (c): engine/worklets-inline.js is fresh and matches tools_build.js output');

// (d) Pure core files that index.html must load via <script>
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const requiredScripts = [
  'engine/limits.js',
  'engine/vocoder-core.js',
  'engine/carrier-core.js',
  'engine/sampler-core.js',
  'engine/note-owner.js',
  'engine/note-map.js',
  'engine/arp.js',
  'engine/mod-core.js',
  'engine/fx-rack.js',
  'engine/presets.js',
  'engine/wav-codec.js',
  'engine/hq-core.js',
  'engine/schedule.js',
  'engine/carrier.js',
  'engine/worklets-inline.js'
];
for (const rel of requiredScripts) {
  assert(
    indexHtml.includes(`./${rel}`) || indexHtml.includes(`"${rel}"`),
    `index.html is missing required <script> for ${rel}`
  );
}
console.log(`PASS (d): index.html loads all ${requiredScripts.length} required pure/inline scripts`);

console.log('REGISTRY TESTS PASSED');

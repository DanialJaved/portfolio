// Converts a Claude Design canvas export (self-extracting bundle) into a plain
// static site: index.html + assets/css/site.css + assets/js/app.js + fonts.
//
//   node tools/unpack-dc-bundle.mjs <export.html>
//
// The export ships the page as a base64/gzip manifest plus an <x-dc> template
// that is compiled in the browser by dc-runtime on top of React. None of that
// runtime is needed: the component renders nothing and every behaviour lives in
// a plain-JS engine that mutates the DOM directly. This script lifts the markup,
// styles and engine out and rewrites asset references to real files.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const src = process.argv[2];
if (!src) { console.error('usage: node tools/unpack-dc-bundle.mjs <export.html>'); process.exit(1); }

const die = (msg) => { console.error('FATAL: ' + msg); process.exit(1); };

// ---------------------------------------------------------------- read bundle
const raw = fs.readFileSync(src, 'utf8');
const grab = (type) => {
  const re = new RegExp('<script type="__bundler/' + type + '">(.*?)</script>', 's');
  const m = raw.match(re);
  if (!m) die('missing __bundler/' + type + ' block');
  return JSON.parse(m[1]);
};
const manifest = grab('manifest');
let template = grab('template');

const decode = (entry) => {
  const buf = Buffer.from(entry.data, 'base64');
  return entry.compressed ? zlib.gunzipSync(buf) : buf;
};

// ------------------------------------------------- map image assets to repo
// Every embedded image is byte-identical to a file already in the repo, so we
// reuse those (optimised into assets/img) instead of writing the blobs back out.
const repoImages = fs.readdirSync(ROOT).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
const byHash = new Map();
for (const f of repoImages) {
  byHash.set(crypto.createHash('md5').update(fs.readFileSync(path.join(ROOT, f))).digest('hex'), f);
}

// Originals are kept out of the repo, so cache them next to the tools for reruns.
const CACHE = path.join(ROOT, '.cache', 'originals');
fs.mkdirSync(CACHE, { recursive: true });
const cachedOriginals = new Map();
for (const f of fs.readdirSync(CACHE)) {
  cachedOriginals.set(crypto.createHash('md5').update(fs.readFileSync(path.join(CACHE, f))).digest('hex'), f);
}

const assetPath = new Map();   // uuid -> path used in the emitted html/css
const usedImages = new Map();  // repo filename -> emitted webp name

for (const [uuid, entry] of Object.entries(manifest)) {
  if (!/^image\//.test(entry.mime)) continue;
  const bytes = decode(entry);
  const hash = crypto.createHash('md5').update(bytes).digest('hex');
  const repoFile = byHash.get(hash) || cachedOriginals.get(hash);
  if (!repoFile) die('embedded image ' + uuid + ' has no match in the repo or cache');
  // Stash the untouched original so the optimiser can still run once the
  // full-size files have been cleared out of the repo root.
  const cached = path.join(CACHE, repoFile);
  if (!fs.existsSync(cached)) fs.writeFileSync(cached, bytes);
  const out = repoFile.toLowerCase().replace(/\.(jpe?g|png|webp)$/i, '.webp');
  usedImages.set(repoFile, out);
  assetPath.set(uuid, 'assets/img/' + out);
}

// --------------------------------------------------------------- style blocks
const styles = [...template.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
if (styles.length !== 3) die('expected 3 <style> blocks, found ' + styles.length);
const [textFontCss, faCss, appCss] = styles;

// ------------------------------------------------------------ text webfonts
// Keep every subset: unicode-range means the browser only fetches what it needs.
const fontDir = path.join(ROOT, 'assets/fonts');
fs.mkdirSync(fontDir, { recursive: true });

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
let rewrittenTextFontCss = textFontCss;
{
  // Blocks are preceded by a /* subset */ comment; use it for a readable filename.
  const blocks = [...textFontCss.matchAll(/\/\*\s*([a-z-]+)\s*\*\/\s*@font-face\s*\{([\s\S]*?)\}/g)];
  if (!blocks.length) die('no @font-face blocks in the text font stylesheet');
  for (const [, subset, body] of blocks) {
    const fam = body.match(/font-family:\s*'([^']+)'/);
    const uuid = body.match(/url\("([0-9a-f-]{36})"\)/);
    if (!fam || !uuid) continue;
    if (assetPath.has(uuid[1])) continue;
    const name = slug(fam[1]) + '-' + subset + '.woff2';
    fs.writeFileSync(path.join(fontDir, name), decode(manifest[uuid[1]]));
    assetPath.set(uuid[1], 'assets/fonts/' + name);
  }
  rewrittenTextFontCss = textFontCss.replace(/url\("([0-9a-f-]{36})"\)/g, (m, u) =>
    assetPath.has(u) ? 'url("../fonts/' + path.basename(assetPath.get(u)) + '")' : m);
}
// -------------------------------------------------------- Font Awesome subset
// Every icon on the page is fa-solid or fa-brands, so keep only those two faces
// (woff2 only, no truetype duplicates) and only the icon rules actually used.
const faWanted = [
  { fam: 'Font Awesome 6 Free',   weight: 900, file: 'fa-solid-900.woff2'  },
  { fam: 'Font Awesome 6 Brands', weight: 400, file: 'fa-brands-400.woff2' },
];
let faFontCss = '';
for (const want of faWanted) {
  const re = new RegExp('@font-face\{font-family:"' + want.fam + '";[^}]*font-weight:' + want.weight + ';[^}]*\}');
  const block = faCss.match(re);
  if (!block) die('no @font-face for ' + want.fam + ' ' + want.weight);
  const uuid = block[0].match(/url\("([0-9a-f-]{36})"\) format\("woff2"\)/);
  if (!uuid) die('no woff2 url for ' + want.fam);
  fs.writeFileSync(path.join(fontDir, want.file), decode(manifest[uuid[1]]));
  faFontCss += '@font-face{font-family:"' + want.fam + '";font-style:normal;font-weight:' + want.weight +
    ';font-display:block;src:url("../fonts/' + want.file + '") format("woff2")}\n';
}

// ------------------------------------------------------------------ body html
const xdc = template.match(/<x-dc>([\s\S]*)<\/x-dc>/);
if (!xdc) die('no <x-dc> element in the template');
let body = xdc[1].replace(/<helmet>[\s\S]*?<\/helmet>/, '')
                 .replace(/<script[\s\S]*?<\/script>/g, '')
                 .trim();

// icons actually referenced, so we can emit only those content rules
const iconNames = new Set();
for (const m of body.matchAll(/class="fa-(?:solid|brands|regular)\s+fa-([a-z0-9-]+)"/g)) iconNames.add(m[1]);

// FA groups icon aliases into shared rules (.fa-bars:before,.fa-navicon:before{...}),
// so index every selector in every group, then emit only the icons in use.
const iconContent = new Map();
for (const [, sel, ch] of faCss.matchAll(/((?:\.fa-[a-z0-9-]+:{1,2}before,?)+)\{content:"([^"]*)"\}/g)) {
  for (const [, n] of sel.matchAll(/\.fa-([a-z0-9-]+):{1,2}before/g)) {
    if (!iconContent.has(n)) iconContent.set(n, ch);
  }
}
let faIconCss = '';
for (const name of [...iconNames].sort()) {
  if (!iconContent.has(name)) die('no content rule for icon fa-' + name);
  faIconCss += '.fa-' + name + ':before{content:"' + iconContent.get(name) + '"}\n';
}

const faBaseCss =
  '.fa-brands,.fa-solid{-moz-osx-font-smoothing:grayscale;-webkit-font-smoothing:antialiased;' +
  'display:inline-block;font-style:normal;font-variant:normal;line-height:1;text-rendering:auto}\n' +
  '.fa-solid{font-family:"Font Awesome 6 Free";font-weight:900}\n' +
  '.fa-brands{font-family:"Font Awesome 6 Brands";font-weight:400}\n';

// -------------------------------------------------------------- hover styles
// dc-runtime turned style-hover="..." into real :hover rules. Base styles are
// inline (specificity 1000), so the generated rules need !important to win.
const hoverClass = new Map();  // declaration string -> class name
body = body.replace(/<([a-z][a-z0-9-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi, (full, tag, attrs) => {
  const hm = attrs.match(/\s*style-hover="([^"]*)"/);
  if (!hm) return full;
  const decls = hm[1].trim().replace(/;$/, '');
  if (!hoverClass.has(decls)) hoverClass.set(decls, 'hv-' + (hoverClass.size + 1));
  const cls = hoverClass.get(decls);
  let rest = attrs.replace(hm[0], '');
  rest = /\sclass="/.test(rest)
    ? rest.replace(/\sclass="([^"]*)"/, (m, c) => ' class="' + c + ' ' + cls + '"')
    : ' class="' + cls + '"' + rest;
  return '<' + tag + rest + '>';
});

let hoverCss = '';
for (const [decls, cls] of hoverClass) {
  const important = decls.split(';').map((d) => d.trim()).filter(Boolean)
    .map((d) => d + ' !important').join(';');
  hoverCss += '.' + cls + ':hover{' + important + '}\n';
}

// ------------------------------------------------------- rewrite asset refs
const rewriteRefs = (s, prefix) => s.replace(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/g,
  (m) => assetPath.has(m) ? prefix + assetPath.get(m) : m);
body = rewriteRefs(body, '');

// ------------------------------------------------ intrinsic size + lazy load
// Dimensions come from the optimised files, so run tools/optimize-images.py first.
const webpSize = (file) => {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') return null;
  const kind = b.toString('ascii', 12, 16);
  if (kind === 'VP8X') return { w: (b.readUIntLE(24, 3) + 1), h: (b.readUIntLE(27, 3) + 1) };
  if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  if (kind === 'VP8L') {
    const n = b.readUInt32LE(21);
    return { w: (n & 0x3fff) + 1, h: ((n >> 14) & 0x3fff) + 1 };
  }
  return null;
};

let firstImg = true;
body = body.replace(/<img\b([^>]*)>/g, (full, attrs) => {
  const srcm = attrs.match(/src="([^"]+)"/);
  if (!srcm) return full;
  const dim = webpSize(path.join(ROOT, srcm[1]));
  if (!dim) die('could not read dimensions for ' + srcm[1] + ' (run tools/optimize-images.py first)');
  // The hero portrait is above the fold; everything else can wait.
  const loading = firstImg ? ' fetchpriority="high"' : ' loading="lazy" decoding="async"';
  firstImg = false;
  return '<img' + attrs + ' width="' + dim.w + '" height="' + dim.h + '"' + loading + '>';
});

console.log('hover classes: ' + hoverClass.size);
console.log('icons kept: ' + iconNames.size);
console.log('body html: ' + body.length + ' bytes');
console.log('unresolved uuids in body: ' +
  (body.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) || []).length);

// ------------------------------------------------------------------- copy
// Wording fixes applied to the export's text, kept as data so that re-exporting
// the design and re-running this script reproduces them. Every edit must land.
const edits = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/copy-edits.json'), 'utf8'));
for (const e of edits) {
  const want = e.count || 1;
  const got = body.split(e.from).length - 1;
  if (got !== want) {
    die('copy edit wanted ' + want + ' hit(s), found ' + got + ': ' + JSON.stringify(e.from.slice(0, 70)));
  }
  body = body.split(e.from).join(e.to);
}

// The canvas labelled its artboard; nothing on the page reads it.
body = body.replace(/\s*data-screen-label="[^"]*"/g, '');

// Drop the GrabCAD model count. The profile link elsewhere on the page stays.
{
  let marker = body.indexOf('data-count="5"');
  if (marker < 0) die('GrabCAD counter not found');

  // Narrow the stats row from four tiles to three, before indices move.
  const g = body.lastIndexOf('data-grid4="1"', marker);
  if (g < 0) die('stats grid not found');
  body = body.slice(0, g) + body.slice(g)
    .replace('data-grid4="1"', 'data-grid3="1"')
    .replace('repeat(4,1fr)', 'repeat(3,1fr)');

  marker = body.indexOf('data-count="5"');
  // out of the <span>, past the value <div>, to the tile wrapper
  const open = body.lastIndexOf('<div', body.lastIndexOf('<div', marker) - 1);
  const tagRe = /<(\/?)div\b[^>]*>/g;
  tagRe.lastIndex = open;
  let depth = 0, close = -1, m;
  while ((m = tagRe.exec(body))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) { close = m.index + m[0].length; break; }
  }
  if (close < 0) die('unbalanced divs around the GrabCAD tile');
  const tile = body.slice(open, close);
  if (!tile.includes('GRABCAD')) die('GrabCAD tile boundary looks wrong: ' + tile.slice(0, 140));
  body = body.slice(0, open) + body.slice(close);
}

const strays = (body.match(/\u2014/g) || []).length;
if (strays) die(strays + ' em dash(es) left in the markup');

// ----------------------------------------------------------------- app.js
// The export wraps the engine in `class Component extends DCLogic`, but the
// component renders nothing (renderVals returns {}). Lift createEngine out and
// run it directly, with the canvas editor's prop defaults hardcoded.
const xdcScript = template.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/);
if (!xdcScript) die('no text/x-dc script in the template');
const engineSrc = xdcScript[1];

const at = engineSrc.indexOf('createEngine(cfg) {');
if (at < 0) die('createEngine(cfg) not found');
let depth = 0, start = engineSrc.indexOf('{', at), end = -1;
for (let i = start; i < engineSrc.length; i++) {
  if (engineSrc[i] === '{') depth++;
  else if (engineSrc[i] === '}' && --depth === 0) { end = i; break; }
}
if (end < 0) die('unbalanced braces in createEngine');
let engine = engineSrc.slice(start + 1, end).replace(/^\n+|\s+$/g, '');
{
  // The body was indented as a class method; strip that common indent so the
  // emitted file reads as a normal top-level function.
  const indents = engine.split('\n').filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length);
  const base = Math.min(...indents);
  engine = engine.split('\n').map((l) => l.slice(base)).join('\n');
}

// Patches: each must apply, so a future re-export fails loudly instead of
// silently shipping the unpatched engine.
const patch = (from, to, label) => {
  if (!engine.includes(from)) die('engine patch failed: ' + label);
  engine = engine.replace(from, to);
};

// ~60fps instead of up to 125fps of full-canvas triangle redraw.
patch('if (now - lastTick < 8) return;', 'if (now - lastTick < 15) return;', 'frame cap');
// rAF alone is correct for a plain page; the interval existed for the editor.
patch('setInterval(function () { const n = performance.now(); if (n - lastTick > 90) run(n); }, 28);',
  '', 'drop interval ticker');
// Don't burn battery animating a background tab.
patch('const loop = function (now) { requestAnimationFrame(loop); run(now); };',
  'const loop = function (now) { requestAnimationFrame(loop); if (!document.hidden) run(now); };',
  'pause when hidden');
// Placeholder-agnostic: the HTML uses a typographic placeholder, not a number.
// (Matched by regex so the em-dash escape in the export stays out of this file.)
{
  const before = engine;
  engine = engine.replace(/D\.(rNodes|rElems)\.textContent === '[^']*'/g,
    (m, n) => '!/[0-9]/.test(D.' + n + '.textContent)');
  if (engine === before) die('engine patch failed: readout sentinels');
}
// Budget the mesh: unlimited with a real cursor, a short settle on touch, a
// single frame under reduced motion. The readouts still get real numbers.
patch("if (D.rSigma && S.frame % 6 === 0) D.rSigma.textContent = S.sigma.toFixed(1) + ' MPa';",
  "if (D.rSigma && S.frame % 6 === 0) D.rSigma.textContent = S.sigma.toFixed(1) + ' MPa';\n    return true;",
  'drawMesh reports painting');
patch('drawMesh(t);',
  'if (C.meshFrames === Infinity || S.meshDrawn < C.meshFrames) { if (drawMesh(C.instant ? 0 : t)) S.meshDrawn++; }',
  'mesh budget');
// Counters and the radar resolve instantly when motion is not wanted.
patch('const p = Math.min(1, (now - cs.t0) / 1200);',
  'const p = Math.min(1, (now - cs.t0) / (C.instant ? 1 : 1200));', 'counter duration');
patch('const p = Math.min(1, (now - S.radarT) / 1100);',
  'const p = Math.min(1, (now - S.radarT) / (C.instant ? 1 : 1100));', 'radar duration');

const appJs = [
  '// GENERATED by tools/unpack-dc-bundle.mjs from the Claude Design export.',
  '// Edit the export and re-run the script rather than editing this file.',
  "(function () {",
  "  'use strict';",
  '  var mq = function (q) { return window.matchMedia && window.matchMedia(q).matches; };',
  "  var coarse = mq('(pointer: coarse)');",
  "  var reduced = mq('(prefers-reduced-motion: reduce)');",
  '',
  '  var cfg = {',
  "    accent: '#4EA8FF', hot: '#FF7A45',",
  '    showMesh: true, meshIntensity: 1, showGrid: true,',
  '    reveals: !reduced,',
  '    instant: reduced,',
  '    meshFrames: reduced ? 40 : (coarse ? 90 : Infinity)',
  '  };',
  '',
  '  ' + engine.split('\n').join('\n  '),
  '})();',
  '',
].join('\n');

// S.meshUntil / resize handling live alongside the engine's own state setup.
const appJsFinal = appJs
  .replace('const eng = { cfg: cfg };',
    'const eng = { cfg: cfg };\n  var _resetMesh = function () { S.meshDrawn = 0; };')
  .replace("document.addEventListener('mousemove'",
    "window.addEventListener('resize', _resetMesh, { passive: true });\n  _resetMesh();\n  document.addEventListener('mousemove'");

if (!appJsFinal.includes('_resetMesh')) die('failed to wire the mesh budget reset');

fs.mkdirSync(path.join(ROOT, 'assets/js'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'assets/js/app.js'), appJsFinal);

// ------------------------------------------------------------------ site.css
const css = [
  '/* GENERATED by tools/unpack-dc-bundle.mjs. Do not edit by hand. */',
  '',
  '/* ---- Space Grotesk + JetBrains Mono (subset by unicode-range) ---- */',
  rewrittenTextFontCss.trim(),
  '',
  '/* ---- Font Awesome 6.5.0 Free, subset to the icons in use ---- */',
  '/* Icons: CC BY 4.0, Fonts: SIL OFL 1.1, Code: MIT. https://fontawesome.com/license/free */',
  faFontCss.trim(),
  faBaseCss.trim(),
  faIconCss.trim(),
  '',
  '/* ---- page ---- */',
  appCss.trim(),
  '',
  '/* ---- hover states (were style-hover attributes in the export) ---- */',
  hoverCss.trim(),
  '',
].join('\n');
fs.mkdirSync(path.join(ROOT, 'assets/css'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'assets/css/site.css'), css);

console.log('app.js: ' + appJsFinal.length + ' bytes');
console.log('site.css: ' + css.length + ' bytes');

// ---------------------------------------------------------------- index.html
const SITE = 'https://danialjaved.github.io/portfolio/';
const TITLE = 'Muhammad Danial Javed \u00b7 Mechanical Engineer';
const DESC = 'Mechanical engineer with three years in industry. Starting the MSc in Mechanical ' +
  'Engineering at Aalto University, September 2026. FEM, CFD and data-driven analysis.';

const head = [
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<title>' + TITLE + '</title>',
  '<meta name="description" content="' + DESC + '">',
  '<meta name="author" content="Muhammad Danial Javed">',
  '<meta name="theme-color" content="#070A10">',
  '<link rel="canonical" href="' + SITE + '">',
  '<link rel="icon" href="assets/favicon.svg" type="image/svg+xml">',
  '',
  '<meta property="og:type" content="website">',
  '<meta property="og:title" content="' + TITLE + '">',
  '<meta property="og:description" content="' + DESC + '">',
  '<meta property="og:url" content="' + SITE + '">',
  '<meta property="og:image" content="' + SITE + 'assets/img/hero-dp.webp">',
  '<meta name="twitter:card" content="summary_large_image">',
  '',
  '<link rel="preload" href="assets/fonts/space-grotesk-latin.woff2" as="font" type="font/woff2" crossorigin>',
  '<link rel="preload" href="assets/fonts/jetbrains-mono-latin.woff2" as="font" type="font/woff2" crossorigin>',
  '<link rel="stylesheet" href="assets/css/site.css">',
  '<script src="assets/js/app.js" defer></' + 'script>',
].map((l) => l && '  ' + l).join('\n');

const html = '<!DOCTYPE html>\n<html lang="en">\n<head>\n' + head +
  '\n</head>\n<body>\n' + body + '\n</body>\n</html>\n';
fs.writeFileSync(path.join(ROOT, 'index.html'), html);

console.log('index.html: ' + html.length + ' bytes');
console.log('images to optimise: ' + [...usedImages.entries()].map((e) => e.join('->')).join(', '));

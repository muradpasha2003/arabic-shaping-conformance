#!/usr/bin/env node
/* build.mjs - generate the site from the repository, not from memory.
 *
 * Every number on the page is read out of the kit's own generated files or
 * produced by a run made during this build:
 *
 *   RESULTS.md, bidi/RESULTS.md   parsed into the tables the page shows
 *   vectors/vectors.json          copied, and run against the reference port
 *   README.md                     the scope paragraphs are quoted, not retyped
 *   harf src/*.c                  compiled to WebAssembly here
 *   UnicodeData.txt,              the tables the expected-value derivation uses
 *   DerivedJoiningType.txt
 *   python arabic-reshaper,       run once per seeded example; the page marks
 *   python-bidi                   those rows as recorded, never as live
 *
 *   node build.mjs [--ucd DIR] [--harf DIR] [--zig PATH] [--skip-wasm]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeReference } from './src/reference.js';

const siteDir = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(siteDir, '..');
const distDir = path.join(siteDir, 'dist');
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? dflt : argv[i + 1];
};
const ucdDir = path.resolve(arg('ucd', process.env.UCD_DIR || path.join(kitDir, 'ucd')));
const harfDir = path.resolve(arg('harf', process.env.HARF_DIR || path.join(kitDir, '..', 'harf')));
const zig = arg('zig', process.env.ZIG || 'zig');
const skipWasm = argv.includes('--skip-wasm');

const read = (p) => fs.readFileSync(p, 'utf8');
const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const hex = (cp) => cp.toString(16).toUpperCase().padStart(4, '0');
const hexs = (cps) => cps.map(hex).join(' ');

/* ---------- 1. the generated result tables ---------- */

function parseTable(lines, startIdx) {
  const header = lines[startIdx].split('|').slice(1, -1).map((s) => s.trim());
  const rows = [];
  let i = startIdx + 2;
  while (i < lines.length && lines[i].trim().startsWith('|')) {
    rows.push(lines[i].split('|').slice(1, -1).map((s) => s.trim()));
    i++;
  }
  return { header, rows, end: i };
}

function parseResultsMd(file) {
  const lines = read(file).split('\n');
  const generatedLine = lines.find((l) => /^Generated /.test(l)) || '';
  const tables = [];
  let intro = [];
  let notes = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('|')) {
      const t = parseTable(lines, i);
      tables.push(t);
      i = t.end - 1;
    } else if (lines[i].startsWith('## ')) {
      // remember section headings so notes can be attributed
    }
  }
  // the "## Notes" bullet list, verbatim
  const noteStart = lines.findIndex((l) => l.trim() === '## Notes');
  if (noteStart !== -1) {
    for (let i = noteStart + 1; i < lines.length && !lines[i].startsWith('## '); i++) {
      if (lines[i].trim()) notes.push(lines[i].trim());
    }
  }
  intro = lines.filter((l) => /^(Generated|\S)/.test(l)).slice(0, 0);
  return { generatedLine, tables, notes, file: path.relative(kitDir, file) };
}

function parseBidiResults(file) {
  const lines = read(file).split('\n');
  const out = { sections: [], file: path.relative(kitDir, file) };
  out.generatedLine = lines.find((l) => /^Generated /.test(l)) || '';
  out.basis = [];               // the paragraph above each table
  let currentHeading = null;
  let prose = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('## ')) {
      currentHeading = l.replace(/^## /, '').trim();
      prose = [];
      continue;
    }
    if (l.startsWith('|')) {
      const t = parseTable(lines, i);
      out.sections.push({ heading: currentHeading, prose: prose.filter(Boolean), ...t });
      i = t.end - 1;
      prose = [];
      continue;
    }
    if (l.trim() && !l.startsWith('<!--') && !l.startsWith('# ') && !l.startsWith('---')) {
      prose.push(l.trim());
    }
  }
  // "Smallest failing case for each implementation" bullet list, verbatim
  const idx = lines.findIndex((l) => l.startsWith('## Smallest failing case'));
  out.smallest = [];
  if (idx !== -1) {
    for (let i = idx + 1; i < lines.length && !lines[i].startsWith('## '); i++) {
      if (lines[i].startsWith('- ')) out.smallest.push(lines[i].slice(2).trim());
      else if (lines[i].startsWith('  ') && out.smallest.length) out.smallest[out.smallest.length - 1] += ' ' + lines[i].trim();
    }
  }
  const rIdx = lines.findIndex((l) => l.startsWith('## Reading this table'));
  out.reading = [];
  if (rIdx !== -1) {
    for (let i = rIdx + 1; i < lines.length && !lines[i].startsWith('## '); i++) {
      if (lines[i].trim()) out.reading.push(lines[i].trim());
    }
  }
  return out;
}

/* ---------- 2. the scope paragraphs, quoted from the README ---------- */

function readScope() {
  const md = read(path.join(kitDir, 'README.md'));
  const lines = md.split('\n');
  const grab = (heading) => {
    const i = lines.findIndex((l) => l.trim() === heading);
    if (i === -1) return null;
    const out = [];
    for (let k = i + 1; k < lines.length && !/^#{2,4} /.test(lines[k]); k++) out.push(lines[k]);
    return out.join('\n').trim();
  };
  const scope = grab('### Scope');
  const inScope = (scope || '').match(/In scope:([\s\S]*?)\n\n/);
  const outScope = (scope || '').match(/Out of scope:([\s\S]*?)(\n\n|$)/);
  return {
    intro: grab('## The vectors'),
    inScope: inScope ? inScope[1].replace(/\s+/g, ' ').trim() : null,
    outOfScope: outScope ? outScope[1].replace(/\s+/g, ' ').trim() : null,
    vectorLine: (md.match(/(\d+) vectors across (\d+) categories/) || [])[0] || null,
  };
}

/* ---------- 3. Unicode tables for the reference port ---------- */

function buildUcd() {
  const uni = path.join(ucdDir, 'UnicodeData.txt');
  const djt = path.join(ucdDir, 'DerivedJoiningType.txt');
  for (const f of [uni, djt]) if (!fs.existsSync(f)) throw new Error(`missing ${f}; pass --ucd DIR`);

  const formRows = new Map();     // cp -> [iso, fin, ini, med]
  const ligRows = new Map();      // first*0x110000+second -> [iso, fin]
  const bidiClass = new Map();
  const kindIndex = { isolated: 1, final: 2, initial: 3, medial: 4 };

  for (const line of read(uni).split('\n')) {
    const f = line.split(';');
    if (f.length < 6) continue;
    const cp = parseInt(f[0], 16);
    if (Number.isNaN(cp)) continue;
    bidiClass.set(cp, f[4]);
    const dec = f[5].trim();
    if (!dec.startsWith('<')) continue;
    const m = dec.match(/^<([a-z]+)>\s+(.+)$/);
    if (!m || !(m[1] in kindIndex)) continue;
    const parts = m[2].split(/\s+/);
    if (parts.length === 1) {
      const base = parseInt(parts[0], 16);
      if (!formRows.has(base)) formRows.set(base, [base, 0, 0, 0, 0]);
      formRows.get(base)[kindIndex[m[1]]] = cp;
    } else if (
      parts.length === 2 &&
      parseInt(parts[0], 16) === 0x0644 &&
      [0x0622, 0x0623, 0x0625, 0x0627].includes(parseInt(parts[1], 16))
    ) {
      const key = parseInt(parts[0], 16) * 0x110000 + parseInt(parts[1], 16);
      if (!ligRows.has(key)) ligRows.set(key, [parseInt(parts[0], 16), parseInt(parts[1], 16), 0, 0]);
      const row = ligRows.get(key);
      if (m[1] === 'isolated') row[2] = cp;
      if (m[1] === 'final') row[3] = cp;
    }
  }

  const joining = [];
  for (const raw of read(djt).split('\n')) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const f = line.split(';').map((s) => s.trim());
    if (f.length < 2 || f[1] === 'U') continue;
    const [a, b] = f[0].includes('..') ? f[0].split('..') : [f[0], f[0]];
    joining.push([parseInt(a, 16), parseInt(b, 16), f[1]]);
  }
  joining.sort((x, y) => x[0] - y[0]);

  // bidi groups over the whole code space, merged into ranges
  const group = (cp) => {
    let cls = bidiClass.get(cp);
    if (!cls) {
      if (cp >= 0xfe70 && cp <= 0xfeff) cls = 'AL';
      else if ((cp >= 0x0660 && cp <= 0x0669) || (cp >= 0x06f0 && cp <= 0x06f9)) cls = 'AN';
      else cls = 'ON';
    }
    if (cls === 'R' || cls === 'AL') return 1;
    if (cls === 'L' || cls === 'EN' || cls === 'AN') return 2;
    return 0;
  };
  const bidi = [];
  let rangeStart = 0, rangeGroup = group(0);
  for (let cp = 1; cp <= 0x10ffff; cp++) {
    const g = group(cp);
    if (g !== rangeGroup) {
      if (rangeGroup) bidi.push([rangeStart, cp - 1, rangeGroup]);
      rangeStart = cp;
      rangeGroup = g;
    }
  }
  if (rangeGroup) bidi.push([rangeStart, 0x10ffff, rangeGroup]);

  const djtHeader = read(djt).split('\n').slice(0, 2).join(' ').replace(/^#\s*/, '');
  return {
    unicode: { joining_file: djtHeader.trim(), ucd_dir: path.basename(ucdDir) },
    forms: [...formRows.values()],
    ligatures: [...ligRows.values()],
    joining,
    bidi,
  };
}

/* ---------- 4. harf, compiled for the browser ---------- */

function buildWasm() {
  const shim = 'tools/shim.c';
  const out = 'dist/harf.wasm';
  const harfSrc = path.relative(siteDir, path.join(harfDir, 'src')) || '.';
  const src = ['harf.c', 'harf_tables.c'].map((f) => `${harfSrc}/${f}`);
  for (const f of src) if (!fs.existsSync(path.join(siteDir, f))) throw new Error(`missing ${f}; pass --harf DIR`);
  const exportFlags = ['harfjs_in', 'harfjs_out', 'harfjs_cap', 'harfjs_shape', 'harfjs_render', 'harfjs_version']
    .map((e) => `-Wl,--export=${e}`);
  const args = ['cc', '-target', 'wasm32-freestanding', '-Os', '-nostdlib', '-Wl,--no-entry',
    '-Wl,--export-memory', ...exportFlags, `-I${harfSrc}`, '-o', out, shim, ...src];
  const res = spawnSync(zig, args, { cwd: siteDir, encoding: 'utf8' });
  if (res.status !== 0) {
    console.error(res.stdout || '');
    console.error(res.stderr || '');
    throw new Error(`the WebAssembly build failed: ${zig} exited ${res.status}`);
  }
  let version = '';
  try { version = execFileSync(zig, ['version'], { encoding: 'utf8' }).trim(); } catch {}
  let commit = '';
  try {
    commit = execFileSync('git', ['-C', harfDir, 'log', '-1', '--format=%h'], { encoding: 'utf8' }).trim();
  } catch {}
  const bytes = fs.statSync(path.join(siteDir, out)).size;
  const sha256 = createHash('sha256').update(fs.readFileSync(path.join(siteDir, out))).digest('hex').slice(0, 16);
  const shown = [path.basename(zig), ...args].join(' ');
  return { built: true, compiler: `zig ${version}`, commit, bytes, sha256, command: shown };
}

/* ---------- 5. the Python rows, recorded once per example ---------- */

function recordPython(examples) {
  const script = path.join(siteDir, 'tools', 'record_python.py');
  const payload = JSON.stringify({
    kit: kitDir,
    examples: examples.map((e) => ({ id: e.id, text: e.text })),
  });
  try {
    const out = execFileSync('python3', [script], {
      input: payload,
      encoding: 'utf8',
      env: { ...process.env, UCD_DIR: ucdDir },
    });
    return JSON.parse(out);
  } catch (err) {
    return { error: String(err.stderr || err.message).slice(0, 400), rows: [] };
  }
}

/* ---------- 6. vendor bundles, one file per library ---------- */

function bundleVendor() {
  const esbuild = path.join(siteDir, 'node_modules', 'esbuild', 'bin', 'esbuild');
  if (!fs.existsSync(esbuild)) throw new Error('run npm install in site/ first');
  const entries = [
    ['vendor-arabic-persian-reshaper.js', "import * as m from 'arabic-persian-reshaper'; window.APReshaper = m;"],
    ['vendor-javascript-arabic-reshaper.js', "import m from 'arabic-reshaper'; window.JsArabicReshaper = m;"],
    ['vendor-naqqash.js', "import * as m from 'naqqash'; window.Naqqash = m;"],
    ['vendor-bidi-js.js', "import f from 'bidi-js'; window.BidiJs = f;"],
  ];
  const versions = {};
  for (const [file, contents] of entries) {
    const tmp = path.join(siteDir, '.vendor-entry.mjs');
    fs.writeFileSync(tmp, contents + '\n');
    execFileSync(esbuild, [tmp, '--bundle', '--format=iife', '--minify', '--target=es2019',
      `--outfile=${path.join(distDir, file)}`, '--log-level=warning'], { stdio: 'inherit' });
    fs.unlinkSync(tmp);
  }
  for (const pkg of ['arabic-persian-reshaper', 'arabic-reshaper', 'naqqash', 'bidi-js']) {
    const p = path.join(siteDir, 'node_modules', pkg, 'package.json');
    const j = JSON.parse(read(p));
    versions[pkg] = { version: j.version, license: j.license || '', homepage: j.homepage || '', repo: j.repository?.url || '' };
  }
  return versions;
}

/* ---------- 7. assemble ---------- */

function main() {
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  const vectors = JSON.parse(read(path.join(kitDir, 'vectors', 'vectors.json')));
  const ucd = buildUcd();
  const reference = makeReference(ucd);

  // the reference port must reproduce every expected value in the vector file
  const mismatches = [];
  for (const v of vectors.vectors) {
    const cps = v.input.trim().split(/\s+/).map((h) => parseInt(h, 16));
    const got = hexs(v.category === 'bidi' ? reference.render(cps, v.base !== 'ltr') : reference.shape(cps));
    if (got !== v.expected.trim()) mismatches.push({ id: v.id, expected: v.expected.trim(), got });
  }
  if (mismatches.length) {
    console.error('the reference port does not reproduce the vector file:', JSON.stringify(mismatches, null, 2));
    process.exit(1);
  }

  const examples = JSON.parse(read(path.join(siteDir, 'src', 'examples.json'))).examples;
  const results = parseResultsMd(path.join(kitDir, 'RESULTS.md'));
  const bidiResults = parseBidiResults(path.join(kitDir, 'bidi', 'RESULTS.md'));
  const scope = readScope();
  const wasm = skipWasm
    ? { built: false, note: 'built earlier; see the command in site/README.md' }
    : buildWasm();
  const recorded = recordPython(examples);
  const versions = bundleVendor();

  let kitCommit = '';
  try { kitCommit = execFileSync('git', ['-C', kitDir, 'log', '-1', '--format=%h'], { encoding: 'utf8' }).trim(); } catch {}

  const data = {
    built: now,
    kit: { repo: 'https://github.com/muradpasha2003/arabic-shaping-conformance', commit: kitCommit, vectors: vectors.vectors.length, unicode_version: vectors.unicode_version },
    scope,
    examples,
    vectors: vectors.vectors,
    results,
    bidiResults,
    recorded,
    wasm,
    versions,
    referenceCheck: { checked: vectors.vectors.length, mismatches: mismatches.length },
    ucd,
  };

  const html = read(path.join(siteDir, 'src', 'index.html'))
    .replace('/*__DATA__*/null', JSON.stringify(data).replace(/</g, '\\u003c'));
  fs.writeFileSync(path.join(distDir, 'index.html'), html);
  for (const f of ['app.js', 'style.css', 'reference.js']) fs.copyFileSync(path.join(siteDir, 'src', f), path.join(distDir, f));

  const kb = (p) => (fs.statSync(p).size / 1024).toFixed(1) + ' KB';
  console.log(`reference port: ${vectors.vectors.length - mismatches.length}/${vectors.vectors.length} expected values reproduced`);
  console.log(`wasm: ${wasm.built ? wasm.bytes + ' bytes, ' + wasm.compiler + ', harf ' + wasm.commit : 'skipped'}`);
  console.log(`python rows: ${recorded.rows ? recorded.rows.length : 0}${recorded.error ? ' (error: ' + recorded.error + ')' : ''}`);
  console.log(`dist/index.html ${kb(path.join(distDir, 'index.html'))}`);
}

main();

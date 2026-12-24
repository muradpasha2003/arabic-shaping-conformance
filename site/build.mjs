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
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeReference } from './src/reference.js';
import { runVectors } from './src/vectors.js';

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
// --check-only runs the one check that decides whether the page may ship: the counts
// derived from the vectors against the counts RESULTS.md publishes. Nothing is built
// and nothing is written, so it is cheap enough to run on every push. It reads the
// committed site/dist/harf.wasm, which is the file the page actually ships.
const checkOnly = argv.includes('--check-only');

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
  // Unicode publishes the joining types under extracted/; accept either layout
  const djt = [path.join(ucdDir, 'DerivedJoiningType.txt'),
               path.join(ucdDir, 'extracted', 'DerivedJoiningType.txt')].find((f) => fs.existsSync(f))
    || path.join(ucdDir, 'DerivedJoiningType.txt');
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

/* ---------- 7. the vector counts, derived once and checked against RESULTS.md ----------
 *
 * The page must not carry its own idea of how many vectors an implementation
 * passes. The count is derived here, in Node, with the same module the page
 * uses in the browser (src/vectors.js), from vectors/vectors.json; and then it
 * is compared with the row RESULTS.md publishes for that implementation. If the
 * two disagree, or a page implementation has no published row at all, the build
 * stops instead of shipping a badge that contradicts the table.
 */

function nodeImplementations() {
  const require = createRequire(path.join(siteDir, 'package.json'));
  const bytes = fs.readFileSync(path.join(distDir, 'harf.wasm'));
  const ex = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
  const cap = ex.harfjs_cap();
  const call = (cps, fn) => {
    if (cps.length > cap) throw new Error(`harf.wasm takes ${cap} code points per call`);
    const m = new Uint32Array(ex.memory.buffer);
    const ip = ex.harfjs_in() / 4, op = ex.harfjs_out() / 4;
    cps.forEach((c, i) => { m[ip + i] = c; });
    const n = fn(cps.length);
    if (n < 0) throw new Error('harf returned an error');
    const view = new Uint32Array(ex.memory.buffer);
    const out = [];
    for (let i = 0; i < n; i++) out.push(view[op + i]);
    return out;
  };
  const naqqash = require('naqqash');
  const apReshaper = require('arabic-persian-reshaper');
  const louy = require('arabic-reshaper');
  const cpsOf = (s) => Array.from(s).map((c) => c.codePointAt(0));
  const strOf = (cps) => cps.map((c) => String.fromCodePoint(c)).join('');
  return {
    shape: {
      harf: { run: (cps) => call(cps, (len) => ex.harfjs_shape(len)) },
      naqqash: { run: (cps) => cpsOf(naqqash.shapeArabicText(strOf(cps))) },
      'ap-reshaper': { run: (cps) => cpsOf(apReshaper.ArabicShaper.convertArabic(strOf(cps))) },
      'js-arabic-reshaper': { run: (cps) => cpsOf(louy.convertArabic(strOf(cps))) },
    },
    order: {
      harf: { run: (cps, rtl) => call(cps, (len) => ex.harfjs_render(len, rtl ? 1 : 0)) },
    },
  };
}

/* the id the page uses -> the name RESULTS.md publishes the row under */
const RESULTS_ROW = {
  harf: 'harf',
  naqqash: 'naqqash',
  'ap-reshaper': 'arabic-persian-reshaper',
  'js-arabic-reshaper': 'Javascript-Arabic-Reshaper',
};

function deriveVectorScores(vectors, reference, results) {
  const impls = nodeImplementations();
  const scores = {};
  for (const [id, impl] of Object.entries(impls.shape)) {
    scores[id] = scores[id] || {};
    scores[id].shape = runVectors({ vectors: vectors.vectors, impl, mode: 'shape', reference });
  }
  for (const [id, impl] of Object.entries(impls.order)) {
    scores[id] = scores[id] || {};
    scores[id].order = runVectors({ vectors: vectors.vectors, impl, mode: 'order', reference });
  }

  const rows = new Map((results.tables[0] ? results.tables[0].rows : []).map((r) => [r[0], r]));
  const problems = [];
  for (const [id, name] of Object.entries(RESULTS_ROW)) {
    const row = rows.get(name);
    if (!row) {
      problems.push(`${id}: RESULTS.md has no row named "${name}", so the page would show a count the table does not publish`);
      continue;
    }
    const [passCell, failCell, unsupportedCell] = [row[2], row[3], row[4]];
    const [rowPass, rowTotal] = passCell.split('/').map((x) => parseInt(x.trim(), 10));
    const rowFail = parseInt(failCell, 10);
    const rowUnsupported = parseInt(unsupportedCell, 10);
    const shape = scores[id].shape;
    const order = scores[id].order;
    // A library with no ordering mode answers UNSUPPORTED for the bidi vectors,
    // which is what run.mjs records in that column. A library that has one is
    // measured on them instead, so they are not unsupported at all.
    const derived = {
      pass: shape.pass + (order ? order.pass : 0),
      fail: shape.fail + (order ? order.fail : 0),
      unsupported: shape.unsupported + (order ? order.unsupported : shape.outOfMode),
      disputed: shape.disputed + (order ? order.disputed : 0),
      total: shape.total,
    };
    scores[id].row = { pass: rowPass, fail: rowFail, unsupported: rowUnsupported, total: rowTotal, name };
    const say = (field, a, b) => problems.push(`${id}: ${field} derived ${a}, RESULTS.md says ${b}`);
    if (derived.pass !== rowPass) say('pass', derived.pass, rowPass);
    if (derived.fail !== rowFail) say('fail', derived.fail, rowFail);
    if (derived.unsupported !== rowUnsupported) say('unsupported', derived.unsupported, rowUnsupported);
    if (derived.total !== rowTotal) say('total vectors', derived.total, rowTotal);
    if (derived.pass + derived.fail + derived.unsupported + derived.disputed !== derived.total) {
      problems.push(`${id}: derived counts do not add up to ${derived.total} vectors`);
    }
  }
  return { scores, problems };
}

/* ---------- 8. the weekly census, read from the repo ---------- */

function readWeekly() {
  const hist = path.join(kitDir, 'results', 'weekly.jsonl');
  const censusFile = path.join(kitDir, 'results', 'census.json');
  if (!fs.existsSync(hist)) throw new Error('missing results/weekly.jsonl; run python3 tools/weekly.py');
  if (!fs.existsSync(censusFile)) throw new Error('missing results/census.json; run python3 tools/census.py --discover');
  const records = read(hist).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  const census = JSON.parse(read(censusFile));

  const problems = [];
  for (const r of records) {
    if (r.status === 'tested' && (!r.version || !r.command)) {
      problems.push(`${r.library} (${r.kind}) is tested but has no ${!r.version ? 'version' : 'command'}`);
    }
    if (r.status === 'tested' && r.census && !r.entry) {
      problems.push(`${r.library} was measured by the census but the entry point it called is not recorded`);
    }
    if (!['tested', 'not_tested', 'error', 'dropped'].includes(r.status)) {
      problems.push(`${r.library} has an unknown status: ${r.status}`);
    }
    if (r.status !== 'tested' && !r.reason) {
      problems.push(`${r.library} is not tested and gives no reason`);
    }
    if (r.status === 'dropped' && !r.last_seen) {
      problems.push(`${r.library} left the census but the row does not say when it was last measured`);
    }
  }
  // A package that was in the census on an earlier run and has no row at all in
  // the latest one has vanished from the page without anyone being told. The
  // measurement run is supposed to write a "dropped" row instead; if it did not,
  // refuse to publish rather than let the row disappear quietly.
  const dates = [...new Set(records.map((r) => r.date))].sort();
  const latestDate = dates[dates.length - 1];
  if (latestDate) {
    const inLatest = new Set(records.filter((r) => r.date === latestDate).map((r) => r.library));
    const earlier = new Map();
    for (const r of records) {
      if (r.census && r.kind === 'shaping' && r.date < latestDate) earlier.set(r.library, r.date);
    }
    for (const [library, when] of earlier) {
      if (!inLatest.has(library)) {
        problems.push(`${library} was in the census on ${when} and has no row for ${latestDate}: ` +
          'it vanished instead of being reported as dropped (run python3 tools/weekly.py)');
      }
    }
  }
  if (problems.length) {
    console.error('results/weekly.jsonl has rows the page cannot attribute:');
    for (const p of problems) console.error('  - ' + p);
    process.exit(1);
  }
  // The page shows the counts, the terms and the bidi bucket. The full census
  // file (every candidate, every description) stays in the repo where it can be
  // read; shipping it to a phone would be two megabytes of nothing.
  const slimCensus = {
    generated: census.generated,
    terms: census.terms,
    counts: census.counts,
    candidates: (census.candidates || [])
      .filter((c) => c.bucket === 'bidi')
      .map((c) => ({ name: c.name, registry: c.registry, summary: (c.summary || '').slice(0, 160) })),
  };
  return { records, census: slimCensus, latest: dates[dates.length - 1] || null, dates };
}

/* ---------- 9. assemble ---------- */

function main() {
  if (!checkOnly) {
    fs.rmSync(distDir, { recursive: true, force: true });
    fs.mkdirSync(distDir, { recursive: true });
  }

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
  const wasm = skipWasm || checkOnly
    ? { built: false, note: checkOnly ? 'not built in --check-only' : 'built earlier; see the command in site/README.md' }
    : buildWasm();
  const recorded = checkOnly ? { rows: [] } : recordPython(examples);
  const versions = checkOnly ? {} : bundleVendor();

  const weekly = readWeekly();
  const derived = deriveVectorScores(vectors, reference, results);
  if (derived.problems.length) {
    console.error('The page would show counts that disagree with RESULTS.md:');
    for (const p of derived.problems) console.error('  - ' + p);
    console.error('Regenerate the table (python3 tools/results.py) or fix the page; not shipping a badge that contradicts it.');
    process.exit(1);
  }
  if (checkOnly) {
    const checkedIds = Object.keys(derived.scores);
    console.log(`reference port: ${vectors.vectors.length - mismatches.length}/${vectors.vectors.length} expected values reproduced`);
    console.log(`vector counts derived for ${checkedIds.length} implementations and checked against RESULTS.md: ${checkedIds.map((id) => `${id} ${derived.scores[id].shape.pass}+${(derived.scores[id].order || { pass: 0 }).pass}`).join(', ')}`);
    console.log('check-only: the page and RESULTS.md agree; nothing was built or written');
    return;
  }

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
    vectorScores: derived.scores,
    weekly,
    ucd,
  };

  const html = read(path.join(siteDir, 'src', 'index.html'))
    .replace('/*__DATA__*/null', JSON.stringify(data).replace(/</g, '\\u003c'));
  fs.writeFileSync(path.join(distDir, 'index.html'), html);
  for (const f of ['app.js', 'style.css', 'reference.js', 'vectors.js']) fs.copyFileSync(path.join(siteDir, 'src', f), path.join(distDir, f));

  const kb = (p) => (fs.statSync(p).size / 1024).toFixed(1) + ' KB';
  console.log(`reference port: ${vectors.vectors.length - mismatches.length}/${vectors.vectors.length} expected values reproduced`);
  const ids = Object.keys(derived.scores);
  console.log(`vector counts derived for ${ids.length} implementations and checked against RESULTS.md: ${ids.map((id) => `${id} ${derived.scores[id].shape.pass}+${(derived.scores[id].order || { pass: 0 }).pass}`).join(', ')}`);
  console.log(`wasm: ${wasm.built ? wasm.bytes + ' bytes, ' + wasm.compiler + ', harf ' + wasm.commit : 'skipped'}`);
  console.log(`python rows: ${recorded.rows ? recorded.rows.length : 0}${recorded.error ? ' (error: ' + recorded.error + ')' : ''}`);
  const tested = weekly.records.filter((r) => r.status === 'tested');
  const censusTested = tested.filter((r) => r.census).length;
  console.log(`weekly: ${weekly.records.length} records for ${weekly.latest}, ${tested.length} tested (${censusTested} from the census), census of ${weekly.census.counts.npm + weekly.census.counts.pypi} packages`);
  console.log(`dist/index.html ${kb(path.join(distDir, 'index.html'))}`);
}

main();

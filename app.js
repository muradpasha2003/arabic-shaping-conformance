/* app.js - the page.
 *
 * Everything on this page is computed from the files next to it: the vectors,
 * the tables the kit generates, the Unicode tables the derivation uses, and the
 * implementations themselves. Nothing is fetched from anywhere else.
 */
import { makeReference } from './reference.js';
import { diff, orderDiff, runVectors } from './vectors.js';

const DATA = JSON.parse(document.getElementById('page-data').textContent);
const reference = makeReference(DATA.ucd);
const $ = (sel) => document.querySelector(sel);
const hex = (cp) => cp.toString(16).toUpperCase().padStart(4, '0');
const hexs = (cps) => cps.map(hex).join(' ');
const cpsOf = (s) => Array.from(s).map((c) => c.codePointAt(0));
const strOf = (cps) => cps.map((c) => String.fromCodePoint(c)).join('');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const V = DATA.versions || {};
const ver = (pkg, fallback) => (V[pkg] ? `${pkg} ${V[pkg].version}` : fallback);

/* ---------- harf, compiled from the C source for this page ---------- */
let harf = null;
let harfError = null;
const harfReady = fetch('harf.wasm')
  .then((r) => { if (!r.ok) throw new Error(`harf.wasm: HTTP ${r.status}`); return r.arrayBuffer(); })
  .then((bytes) => WebAssembly.instantiate(bytes, {}))
  .then(({ instance }) => {
    const ex = instance.exports;
    const cap = ex.harfjs_cap();
    const run = (cps, fn) => {
      if (cps.length > cap) throw new Error(`this build takes ${cap} code points per call`);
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
    harf = {
      cap,
      shape: (cps) => run(cps, (len) => ex.harfjs_shape(len)),
      render: (cps, rtl) => run(cps, (len) => ex.harfjs_render(len, rtl ? 1 : 0)),
    };
  })
  .catch((err) => { harfError = err.message; });

/* ---------- the implementations ---------- */

const shapers = [
  {
    id: 'harf',
    name: 'harf',
    version: DATA.wasm && DATA.wasm.commit ? `harf ${DATA.wasm.commit}, its C source compiled to WebAssembly for this page` : 'harf',
    run: (cps) => harf.shape(cps),
    ready: () => harfReady,
    why: () => harfError,
  },
  {
    id: 'naqqash',
    name: 'naqqash',
    version: ver('naqqash', 'naqqash'),
    run: (cps) => cpsOf(window.Naqqash.shapeArabicText(strOf(cps))),
  },
  {
    id: 'ap-reshaper',
    name: 'arabic-persian-reshaper',
    version: ver('arabic-persian-reshaper', 'arabic-persian-reshaper'),
    run: (cps) => cpsOf(window.APReshaper.ArabicShaper.convertArabic(strOf(cps))),
  },
  {
    id: 'js-arabic-reshaper',
    name: 'Javascript-Arabic-Reshaper',
    version: ver('arabic-reshaper', 'Javascript-Arabic-Reshaper'),
    run: (cps) => cpsOf(window.JsArabicReshaper.convertArabic(strOf(cps))),
  },
];

/* Order is measured against bidi-js, and the page says why: it is the one
 * engine here that has been measured against Unicode's own conformance file and
 * passed all of it. The kit's own one-line derivation does not implement bracket
 * pairing, so it cannot be the reference for order. The count comes from
 * bidi/RESULTS.md, not from this file. */
const bidiJsRun = (cps, rtl) => {
  const bidi = window.BidiJs();
  const text = strOf(cps);
  const levels = bidi.getEmbeddingLevels(text, rtl ? 'rtl' : 'ltr');
  return cpsOf(bidi.getReorderedString(text, levels));
};

const orderers = [
  {
    id: 'harf',
    name: 'harf',
    version: DATA.wasm && DATA.wasm.commit ? `harf ${DATA.wasm.commit}, its C source compiled to WebAssembly for this page` : 'harf',
    run: (cps, rtl) => harf.render(cps, rtl),
    ready: () => harfReady,
    why: () => harfError,
  },
];

function bidiReferenceEvidence() {
  const total = (DATA.bidiResults.generatedLine.match(/(\d+) cases/) || [])[1];
  for (const s of DATA.bidiResults.sections) {
    for (const row of s.rows) {
      if (row[0] === 'bidi-js' && row[2]) {
        return { version: row[1].replace(/`/g, ''), mismatches: row[2], total: total || '?', heading: s.heading };
      }
    }
  }
  return null;
}

/* ---------- the Python rows: recorded, never live ---------- */
const recorded = DATA.recorded || { rows: [] };
const recordedRows = recorded.rows || [];
const exampleById = new Map(DATA.examples.map((e) => [e.id, e]));

function recordedFor(id, mode) {
  return recordedRows.find((r) => r.id === id && r.mode === mode) || null;
}

function exampleIdFor(text) {
  const hit = DATA.examples.find((e) => e.text === text);
  return hit ? hit.id : null;
}

/* ---------- comparison ---------- */

/* ---------- code point rendering ---------- */

function cpsHtml(cps, bad) {
  return cps
    .map((cp, i) => `<span class="cp${bad && bad.includes(i) ? ' bad' : ''}">${hex(cp)}</span>`)
    .join(' ');
}

function verdictHtml(result) {
  switch (result.kind) {
    case 'match':
      return `<span class="badge ok">${esc(result.label || 'same as the derivation')}</span>`;
    case 'match-mirrored':
      return '<span class="badge ok">same order as the reference; bracket glyphs mirrored</span>';
    case 'differs': {
      if (result.lengths) {
        return `<span class="badge no">differs: ${result.lengths[0]} code point${result.lengths[0] === 1 ? '' : 's'} against ${result.lengths[1]}</span>`;
      }
      const n = result.bad.length;
      const total = result.of;
      return `<span class="badge no">differs at ${n} of ${total} position${total === 1 ? '' : 's'}</span>`;
    }
    case 'recorded':
      return `<span class="badge rec">recorded at build time, ${esc(result.note)}</span>`;
    case 'cannot':
      return `<span class="badge na">cannot run in your browser</span><span class="reason">${esc(result.reason)}</span>`;
    case 'error':
      return `<span class="badge no">error</span><span class="reason">${esc(result.reason)}</span>`;
    case 'reference':
      return `<span class="badge ref">${esc(result.label || 'this is the derivation')}</span>`;
    default:
      return '';
  }
}

/* ---------- the vector badge ----------
 *
 * The number comes from the build, which derived it from vectors/vectors.json
 * and checked it against the row RESULTS.md publishes. The browser re-measures
 * the same vectors with the same rule (src/vectors.js, the file the build used)
 * and says so if it ever disagrees, so a stale number cannot sit on the page
 * unnoticed.
 */
const liveScores = new Map();

function buildScore(id, mode) {
  const s = DATA.vectorScores && DATA.vectorScores[id];
  return s ? s[mode] : null;
}

function measure(impl, mode) {
  return runVectors({ vectors: DATA.vectors, impl, mode, reference });
}

function vectorBadge(impl, mode) {
  const built = buildScore(impl.id, mode);
  const live = liveScores.get(`${impl.id}:${mode}`);
  if (!built) return '';
  const bits = [`${built.pass}/${built.tested} ${mode === 'shape' ? 'shaping' : 'bidi'} vectors`];
  if (built.disputed) bits.push(`${built.disputed} disputed miss`);
  const cls = built.fail ? 'no' : built.disputed ? 'rec' : 'ok';
  const disagree = live && (live.pass !== built.pass || live.fail !== built.fail || live.disputed !== built.disputed);
  const list = built.failures.length ? `<ul>${built.failures.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : '<p>No failures.</p>';
  const warn = disagree
    ? `<p class="tiny no">Re-measured in this browser just now: ${live.pass}/${live.tested}, which differs from the build's number. One of the two is stale.</p>`
    : '';
  const row = built.row
    ? `RESULTS.md publishes ${built.row.pass} pass, ${built.row.fail} fail, ${built.row.unsupported} unsupported of ${built.row.total} for ${built.row.name}; this badge is the ${mode === 'shape' ? 'shaping' : 'bidi'} part of that same run.`
    : '';
  return `<details class="vectors"><summary><span class="badge ${cls}">${bits.join(', ')}</span></summary>${list}${warn}<p class="tiny">${row} Derived at build time from the ${DATA.vectors.length} vectors in the kit, and re-measured here on load.</p></details>`;
}

/* ---------- rows ---------- */

const INVISIBLE = new Set([0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x061c, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff]);

/* Invisible controls are drawn as a small dot in the glyph line so that a
 * difference in the code points is visible on the page. The dot is a display
 * convention, not a character the implementation returned. */
function glyphs(cps) {
  return cps
    .map((cp) => (INVISIBLE.has(cp) ? `<span class="inv" title="U+${hex(cp)}">&#183;</span>` : esc(String.fromCodePoint(cp))))
    .join('');
}

function rowHtml({ name, version, result, cps, bad, badge, note }) {
  const output = cps
    ? `<div class="mono">${cpsHtml(cps, bad)}</div><div class="glyphs" dir="ltr">${glyphs(cps)}</div>`
    : '<span class="dash">&mdash;</span>';
  return `<tr>
  <td data-label="Implementation"><span class="impl">${esc(name)}</span><span class="version">${esc(version)}</span>${note ? `<span class="version">${note}</span>` : ''}${badge || ''}</td>
  <td data-label="What it returned">${output}</td>
  <td data-label="Verdict">${verdictHtml(result)}</td>
</tr>`;
}

function renderShaping(text) {
  const cps = cpsOf(text);
  const expected = reference.shape(cps);
  const body = $('#table-shaping tbody');
  const rows = [];
  const stats = { differ: 0, total: 0 };

  rows.push(rowHtml({
    name: 'Unicode derivation',
    version: 'tools/reference.py, ported for this page',
    result: { kind: 'reference' },
    cps: expected,
  }));

  for (const impl of shapers) {
    if (impl.ready && impl.why && impl.why()) {
      rows.push(rowHtml({ name: impl.name, version: impl.version, result: { kind: 'cannot', reason: impl.why() } }));
      continue;
    }
    try {
      const got = impl.run(cps);
      const bad = diff(expected, got, false);
      stats.total++;
      if (bad.length) stats.differ++;
      rows.push(rowHtml({
        name: impl.name,
        version: impl.version,
        result: bad.length
          ? { kind: 'differs', bad, of: Math.max(expected.length, got.length), lengths: got.length === expected.length ? null : [got.length, expected.length] }
          : { kind: 'match' },
        cps: got,
        bad,
        badge: vectorBadge(impl, 'shape'),
      }));
    } catch (err) {
      rows.push(rowHtml({ name: impl.name, version: impl.version, result: { kind: 'error', reason: err.message } }));
    }
  }

  const rec = recordedFor('python-arabic-reshaper', 'shape');
  const exId = exampleIdFor(text);
  if (rec) {
    if (exId && rec.results[exId]) {
      const got = rec.results[exId].trim().split(/\s+/).map((h) => parseInt(h, 16));
      const bad = diff(expected, got, false);
      rows.push(rowHtml({
        name: rec.impl,
        version: rec.version,
        result: bad.length
          ? { kind: 'differs', bad, of: Math.max(expected.length, got.length), lengths: got.length === expected.length ? null : [got.length, expected.length] }
          : { kind: 'match' },
        cps: got,
        bad,
        note: `recorded ${recorded.generated}; the command is in "How each number here was produced" below`,
      }));
    } else {
      rows.push(rowHtml({
        name: rec.impl,
        version: rec.version,
        result: { kind: 'cannot', reason: 'A Python package, and this page has no Python runtime. It is recorded for the seeded examples only; the results table below carries what it scored across every vector in the set.' },
      }));
    }
  }

  body.innerHTML = rows.join('');
  return { differs: stats.differ, total: stats.total };
}

function renderOrdering(text, rtl) {
  const cps = cpsOf(text);
  const shaped = reference.shape(cps);
  const body = $('#table-ordering tbody');
  const rows = [];
  const stats = { differ: 0, total: 0 };
  const ev = bidiReferenceEvidence();

  let expected = null;
  let refNote = '';
  try {
    expected = bidiJsRun(shaped, rtl);
  } catch (err) {
    expected = reference.render(cps, rtl);
    refNote = 'bidi-js failed to load, so the reference here is the kit\'s own one-line derivation, which does not implement bracket pairing.';
  }

  rows.push(rowHtml({
    name: 'Reference order',
    version: ev
      ? `bidi-js ${ev.version}: ${(ev.mismatches.split('/')[0] || '').trim()} mismatches in ${Number(ev.total).toLocaleString('en-US')} cases of Unicode's own conformance file (bidi/RESULTS.md)`
      : 'bidi-js, the engine measured against Unicode\'s conformance file',
    result: { kind: 'reference', label: 'this is the reference order' },
    cps: expected,
    note: refNote,
  }));

  for (const impl of orderers) {
    if (impl.ready && impl.why && impl.why()) {
      rows.push(rowHtml({ name: impl.name, version: impl.version, result: { kind: 'cannot', reason: impl.why() } }));
      continue;
    }
    try {
      const got = impl.run(shaped, rtl);
      const d = orderDiff(expected, got);
      stats.total++;
      if (d.kind === 'differs') stats.differ++;
      rows.push(rowHtml({
        name: impl.name,
        version: impl.version,
        result: d.kind === 'differs'
          ? { kind: 'differs', bad: d.bad, of: Math.max(expected.length, got.length), lengths: got.length === expected.length ? null : [got.length, expected.length] }
          : { kind: d.kind, label: 'same order as the reference' },
        cps: got,
        bad: d.bad,
        badge: vectorBadge(impl, 'order'),
      }));
    } catch (err) {
      rows.push(rowHtml({ name: impl.name, version: impl.version, result: { kind: 'error', reason: err.message } }));
    }
  }

  for (const id of ['python-bidi-python-path', 'python-bidi-rust-path']) {
    const rec = recordedFor(id, 'order');
    if (!rec) continue;
    const exId = exampleIdFor(text);
    if (exId && rec.results[exId]) {
      const got = rec.results[exId].trim().split(/\s+/).map((h) => parseInt(h, 16));
      const d = orderDiff(expected, got);
      rows.push(rowHtml({
        name: rec.impl,
        version: rec.version,
        result: d.kind === 'differs'
          ? { kind: 'differs', bad: d.bad, of: Math.max(expected.length, got.length), lengths: got.length === expected.length ? null : [got.length, expected.length] }
          : { kind: d.kind, label: 'same order as the reference' },
        cps: got,
        bad: d.bad,
        note: `recorded ${recorded.generated}; the command is in "How each number here was produced" below`,
      }));
    } else {
      rows.push(rowHtml({
        name: rec.impl,
        version: rec.version,
        result: { kind: 'cannot', reason: 'A Python package, and this page has no Python runtime. It is recorded for the seeded examples only; the results table below carries what it scored across the conformance file.' },
      }));
    }
  }

  body.innerHTML = rows.join('');
  return { differs: stats.differ, total: stats.total };
}

/* ---------- the rest of the page ---------- */

function renderExamples() {
  $('#examples').innerHTML = DATA.examples
    .map((e) => `<button type="button" class="chip" data-text="${esc(e.text)}" aria-label="${esc(e.name)}"><span class="chip-text" dir="auto">${esc(e.label)}</span><span class="chip-name">${esc(e.name)}</span></button>`)
    .join('');
  $('#examples').addEventListener('click', (ev) => {
    const btn = ev.target.closest('button.chip');
    if (!btn) return;
    const text = btn.dataset.text;
    $('#input').value = text;
    update();
  });
}

function renderResults() {
  const out = [];
  const r = DATA.results;
  out.push(`<p class="gen">Shaping vectors, from <code>${esc(r.file)}</code>. ${esc(r.generatedLine)}</p>`);
  for (const t of r.tables) {
    out.push('<div class="table-wrap"><table class="published">');
    out.push(`<thead><tr>${t.header.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>`);
    for (const row of t.rows) out.push(`<tr>${row.map((c, i) => `<td${i === 0 ? ' class="impl-cell"' : ''}>${fmtCell(c)}</td>`).join('')}</tr>`);
    out.push('</tbody></table></div>');
  }
  if (r.notes && r.notes.length) {
    out.push(`<ul class="notes">${r.notes.map((n) => `<li>${mdInline(n.replace(/^- /, ''))}</li>`).join('')}</ul>`);
  }

  const b = DATA.bidiResults;
  out.push(`<p class="gen">Bidi, from <code>${esc(b.file)}</code>. ${esc(b.generatedLine)}</p>`);
  for (const s of b.sections) {
    if (s.heading) out.push(`<h3>${esc(s.heading)}</h3>`);
    if (s.prose && s.prose.length) out.push(`<p>${esc(s.prose.join(' '))}</p>`);
    out.push('<div class="table-wrap"><table class="published">');
    out.push(`<thead><tr>${s.header.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>`);
    for (const row of s.rows) out.push(`<tr>${row.map((c, i) => `<td${i === 0 ? ' class="impl-cell"' : ''}>${fmtCell(c)}</td>`).join('')}</tr>`);
    out.push('</tbody></table></div>');
  }
  if (b.smallest && b.smallest.length) {
    out.push('<h3>Smallest failing case for each implementation</h3>');
    out.push(`<ul class="notes">${b.smallest.map((n) => `<li>${mdInline(n)}</li>`).join('')}</ul>`);
  }
  if (b.reading && b.reading.length) {
    out.push('<h3>Reading these tables</h3>');
    out.push(`<p>${esc(b.reading.join(' '))}</p>`);
  }
  out.push(`<p class="gen">Every row above was produced by a run against the implementation it names, at the version and on the date in the row. Rerun the row's command and you get the same numbers.</p>`);
  $('#results').innerHTML = out.join('');
}

function mdInline(s) {
  return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
}

function fmtCell(c) {
  const s = String(c);
  const code = s.match(/^`([^`]*)`$/);
  if (code) return `<code>${esc(code[1])}</code>`;
  if (/^\d+ \/ \d+$|^\d+\s*\/\s*\d+$/.test(s)) return `<span class="num">${esc(s)}</span>`;
  return esc(s);
}

function renderWeekly() {
  const w = DATA.weekly;
  if (!w) return;
  const rows = w.records.filter((r) => r.date === w.latest);
  const curated = rows.filter((r) => !r.census && r.kind === 'shaping');
  const bidi = rows.filter((r) => r.kind === 'bidi');
  const censusTested = rows.filter((r) => r.census && r.status === 'tested');
  const censusUntested = rows.filter((r) => r.census && r.status !== 'tested' && r.status !== 'dropped');
  const censusDropped = rows.filter((r) => r.census && r.status === 'dropped');
  const bidiCensus = (w.census.candidates || []);
  const counts = w.census.counts || {};
  const out = [];
  const table = (head, body) => `<div class="table-wrap"><table class="published"><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;

  out.push(`<p class="gen">Measured ${esc(w.latest)} by <code>python3 tools/weekly.py</code> in a scheduled GitHub Actions run, at whatever version each registry was serving that day. The same run writes <code>results/WEEKLY.md</code>, and this page reads it back.</p>`);
  out.push('<p>A pass here means the vectors passed, nothing more. They cover joining, ligatures, marks, tatweel, alef maksura, hamza forms, the Arabic-Indic digit boundary and one line of bidi. They do not cover bracket pairing, explicit embedding controls, multiple paragraphs, or contextual forms outside the presentation forms block.</p>');

  const moved = rows.filter((r) => r.changes || r.status === 'dropped');
  out.push('<h3>Changed since the last run</h3>');
  if (moved.length) {
    out.push('<ul class="notes">' + moved.map((r) => {
      if (r.status === 'dropped') return `<li><strong>${esc(r.library)}</strong> left the census: ${esc(r.reason || '')}</li>`;
      const c = r.changes || {};
      const bits = [];
      if (c.version) bits.push(`version <code>${esc(c.version[0])}</code> to <code>${esc(c.version[1])}</code>`);
      if (c.entry) bits.push(`entry point <code>${esc(c.entry[0])}</code> to <code>${esc(c.entry[1])}</code>`);
      if (c.pass) bits.push(`${c.pass[0]} to ${c.pass[1]} passing`);
      if (c.status) bits.push(`was ${esc(c.status[0])}, now measured`);
      return `<li><strong>${esc(r.library)}</strong>: ${bits.join(', ')}</li>`;
    }).join('') + '</ul>');
  } else {
    out.push('<p class="gen">Nothing moved since the last run: no version changed, no entry point moved, and nothing left the set. A package that leaves the set stays on this page as a change, so an absence here is never silent.</p>');
  }

  out.push('<h3>The implementations we configure ourselves</h3>');
  out.push(table(['Library', 'Version', 'Pass', 'Fail', 'Unsupported', 'Command'],
    curated.map((r) => r.status === 'tested'
      ? `<tr><td class="impl-cell">${esc(r.library)}</td><td><code>${esc(r.version)}</code></td><td><span class="num">${r.pass}/${r.total}</span></td><td>${r.fail}</td><td>${r.unsupported}</td><td><code>${esc(r.command)}</code></td></tr>`
      : `<tr><td class="impl-cell">${esc(r.library)}</td><td>&mdash;</td><td colspan="3"><span class="badge na">not tested this week</span> ${esc(r.reason || '')}</td><td>&mdash;</td></tr>`).join('')));

  out.push('<h3>Census: every package that claims to shape Arabic text</h3>');
  out.push(`<p>${esc(w.latest)} search of npm (${(w.census.terms.npm || []).length} queries) and the PyPI index: ${counts.npm} npm packages and ${counts.pypi} PyPI packages found, ${counts.shaping} of them claiming to shape Arabic text, ${counts.bidi} claiming to reorder bidirectional text, ${counts.excluded} excluded as namesakes or unrelated work. Every candidate and the reason it sits in its bucket is in <code>results/census.json</code>.</p>`);
  out.push(`<p>${censusTested.length} of those ${counts.shaping} installed and ran. Each row names the entry point that was called, because the census cannot know how a package spells "shape this string".</p>`);
  if (censusTested.length) {
    out.push(table(['Package', 'Registry', 'Version', 'Entry point called', 'Pass', 'Fail', 'Unsupported'],
      [...censusTested].sort((a, b) => b.pass - a.pass).map((r) => `<tr><td class="impl-cell">${esc(r.library)}</td><td>${esc(r.registry || '')}</td><td><code>${esc(r.version)}</code></td><td><code>${esc(r.entry)}</code></td><td><span class="num">${r.pass}/${r.total}</span></td><td>${r.fail}</td><td>${r.unsupported}</td></tr>`).join('')));
  }
  if (censusUntested.length) {
    out.push(`<details class="vectors"><summary><span class="badge na">${censusUntested.length} installed but not measured</span></summary>`);
    out.push(table(['Package', 'Registry', 'What happened'],
      [...censusUntested].sort((a, b) => a.library.localeCompare(b.library)).map((r) => `<tr><td class="impl-cell">${esc(r.library)}</td><td>${esc(r.registry || '')}</td><td>${esc(r.reason || '')}</td></tr>`).join('')));
    out.push('</details>');
  }
  if (censusDropped.length) {
    out.push('<h3>No longer in the census</h3>');
    out.push(`<p>These were measured on an earlier run and did not appear in this one. They stay here, with the version that was last measured, so that a package leaving the set is a change you can see rather than a row that quietly went missing.</p>`);
    out.push(table(['Package', 'Registry', 'Last measured', 'What happened'],
      [...censusDropped].sort((a, b) => a.library.localeCompare(b.library)).map((r) => `<tr><td class="impl-cell">${esc(r.library)}</td><td>${esc(r.registry || '')}</td><td><code>${esc(r.last_seen || '')}</code>, <code>${esc(r.version || '')}</code></td><td>${esc(r.reason || '')}</td></tr>`).join('')));
  }
  if (bidiCensus.length) {
    out.push(`<details class="vectors"><summary><span class="badge na">${bidiCensus.length} bidi packages the shaping vectors cannot measure</span></summary>`);
    out.push(`<p class="tiny">The 37 vectors test shaping. They cannot measure a bidi engine, which is what these packages claim to be, so they are listed rather than scored. Bidi is measured against Unicode's own conformance file, in the table below and in <a href="https://github.com/muradpasha2003/arabic-shaping-conformance/blob/main/bidi/RESULTS.md">bidi/RESULTS.md</a>.</p>`);
    out.push(table(['Package', 'Registry', 'Claim'],
      [...bidiCensus].sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<tr><td class="impl-cell">${esc(c.name)}</td><td>${esc(c.registry)}</td><td>${esc(c.summary || '')}</td></tr>`).join('')));
    out.push('</details>');
  }

  out.push("<h3>Bidi: Unicode's own conformance file</h3>");
  out.push(`<p>The two bases are not comparable with each other: one measures the resolved embedding levels an engine produces, the other measures visual order, because that engine exposes no levels. The basis is named in the row; the full table is <a href="https://github.com/muradpasha2003/arabic-shaping-conformance/blob/main/bidi/RESULTS.md">bidi/RESULTS.md</a>.</p>`);
  out.push(table(['Engine', 'Version', 'Basis', 'Mismatches', 'Cases'],
    bidi.filter((r) => r.status === 'tested').map((r) => `<tr><td class="impl-cell">${esc(r.library)}</td><td><code>${esc(r.version)}</code></td><td>${esc(r.basis || '')}</td><td><span class="num">${r.mismatches}</span></td><td><span class="num">${r.cases}</span></td></tr>`).join('')));

  $('#weekly').innerHTML = out.join('');
}

function renderScope() {
  const s = DATA.scope;
  const parts = [];
  if (s.vectorLine) parts.push(`<p>${esc(s.vectorLine)}.</p>`);
  if (s.inScope) parts.push(`<h3>In scope</h3><p>${esc(s.inScope)}</p>`);
  if (s.outOfScope) parts.push(`<h3>Out of scope</h3><p>${esc(s.outOfScope)}</p>`);
  parts.push(`<p>Passing every vector here is not a claim that an implementation is correct. It is a claim about these ${DATA.vectors.length} cases. The kit says plainly what they do not cover, because the largest defects turn up just outside them: bracket pairing is not in the vector set at all, which is why the bidi section above exists.</p>`);
  $('#scope').innerHTML = parts.join('');
}

function renderRepro() {
  const w = DATA.wasm || {};
  const lines = [];
  lines.push('<p>The commands that produce everything the page reports:</p>');
  lines.push('<pre><code>python3 tools/results.py            # regenerates RESULTS.md\npython3 bidi/run_conformance.py     # regenerates bidi/RESULTS.md\nnode run.mjs --adapter "&lt;command&gt;"   # one implementation, by hand</code></pre>');
  lines.push(`<p>The page's port of <code>tools/reference.py</code> reproduced all ${DATA.referenceCheck.checked} expected values in <code>vectors/vectors.json</code> when this build ran. If it had not, the build would have failed instead of shipping.</p>`);
  if (w.built) {
    lines.push(`<p>harf runs here as WebAssembly built from the same C source, ${w.bytes} bytes, with <code>${esc(w.compiler)}</code> at commit <code>${esc(w.commit)}</code>. The command, for anyone who wants the same bytes:</p>`);
    lines.push(`<pre><code>${esc(w.command)}</code></pre>`);
    lines.push(`<p>SHA-256 of <code>harf.wasm</code>, first 16 hex digits: <code>${esc(w.sha256)}</code>.</p>`);
  }
  lines.push('<p>The Python rows are recorded, not live: this page has no Python runtime, so <code>site/tools/record_python.py</code> ran those packages once during the build, on the seeded examples, and the page says so on the row. The commands behind those rows:</p>');
  const rec = (DATA.recorded && DATA.recorded.rows) || [];
  if (rec.length) {
    lines.push(`<ul class="notes">${rec.map((r) => `<li>${esc(r.impl)}, ${esc(r.version)}, recorded ${esc(DATA.recorded.generated)}: <code>${esc(r.command)}</code></li>`).join('')}</ul>`);
  }
  $('#repro').innerHTML = lines.join('');
}

function renderFooter() {
  const kit = DATA.kit;
  $('#footer-links').innerHTML = `Vectors, runner and adapters: <a href="${esc(kit.repo)}">${esc(kit.repo.replace('https://', ''))}</a>. harf, the C implementation these vectors were built against, is at <a href="https://github.com/muradpasha2003/harf">github.com/muradpasha2003/harf</a>.`;
  $('#footer-privacy').textContent =
    'No analytics, no trackers, no third-party requests, no fonts loaded from anywhere but your own device. The only files this page fetches are the ones in its own directory.';
  const v = DATA.versions || {};
  const list = Object.keys(v).map((k) => `${k} ${v[k].version}`).join(', ');
  $('#footer-build').textContent = `Built ${DATA.built} from kit ${kit.commit || 'unknown'}, Unicode ${kit.unicode_version}. ${list}. MIT licensed; each library keeps its own license.`;
}

/* ---------- wiring ---------- */

function update() {
  const text = $('#input').value;
  $('#input-cps').textContent = text ? hexs(cpsOf(text)) : '';
  const ex = DATA.examples.find((e) => e.text === text);
  if (ex) $('#why').innerHTML = ex.why; else $('#why').textContent = '';
  $('#why').hidden = !ex;
  if (!text.trim()) {
    $('#why-extra').textContent = '';
    $('#table-shaping tbody').innerHTML = '<tr><td colspan="4" class="empty">Type something, or pick an example above.</td></tr>';
    $('#table-ordering tbody').innerHTML = '';
    return;
  }
  const sh = renderShaping(text);
  const ord = renderOrdering(text, document.querySelector('input[name=dir]:checked').value === 'rtl');
  const parts = [];
  if (sh && sh.total) {
    parts.push(sh.differs
      ? `${sh.differs} of the ${sh.total} shapers here differ from the derivation on this text.`
      : `All ${sh.total} shapers here agree with the derivation on this text.`);
  }
  if (ord && ord.total) {
    if (ord.differs) parts.push(`${ord.differs} of the ${ord.total} ordering engine${ord.total === 1 ? '' : 's'} differ${ord.total === 1 ? 's' : ''} from the reference order.`);
    else parts.push(ord.total === 1 ? 'The one ordering engine agrees with the reference order.' : `All ${ord.total} ordering engines agree with the reference order.`);
  }
  $('#why-extra').textContent = parts.join(' ');
}

function init() {
  renderExamples();
  renderResults();
  renderWeekly();
  renderScope();
  renderRepro();
  renderFooter();
  const params = new URLSearchParams(location.search);
  $('#input').value = params.get('t') || DATA.examples[0].text;
  $('#input').addEventListener('input', update);
  document.querySelectorAll('input[name=dir]').forEach((el) => el.addEventListener('change', update));
  harfReady.then(() => {
    for (const impl of shapers) liveScores.set(`${impl.id}:shape`, measure(impl, 'shape'));
    for (const impl of orderers) liveScores.set(`${impl.id}:order`, measure(impl, 'order'));
    update();
  });
  update();
}

init();

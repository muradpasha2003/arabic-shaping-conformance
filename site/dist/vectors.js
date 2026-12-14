/* vectors.js - the one place a vector count is computed.
 *
 * Used twice: by build.mjs in Node, to derive the numbers the page shows and to
 * check them against RESULTS.md, and by app.js in the browser, to re-measure and
 * say so if the two ever disagree. Because both sides run this file, a badge
 * cannot be produced by a different rule from the published table.
 */

const MIRROR = new Map([
  [0x29, 0x28], [0x5d, 0x5b], [0x7d, 0x7b], [0x3e, 0x3c], [0xbb, 0xab], [0x203a, 0x2039],
]);

export const canon = (cp) => (MIRROR.has(cp) ? MIRROR.get(cp) : cp);

export function diff(expected, got, allowMirror = false) {
  const bad = [];
  const n = Math.max(expected.length, got.length);
  for (let i = 0; i < n; i++) {
    const a = i < expected.length ? expected[i] : null;
    const b = i < got.length ? got[i] : null;
    if (a === b) continue;
    if (allowMirror && a !== null && b !== null && canon(a) === canon(b)) continue;
    bad.push(i);
  }
  return bad;
}

export function orderDiff(expected, got) {
  const strict = diff(expected, got, false);
  if (!strict.length) return { kind: 'match', bad: [] };
  const loose = diff(expected, got, true);
  if (!loose.length) return { kind: 'match-mirrored', bad: [] };
  return { kind: 'differs', bad: loose };
}

const hexs = (cps) => cps.map((c) => c.toString(16).toUpperCase().padStart(4, '0')).join(' ');

/* Run every vector that belongs to one mode against one implementation.
 *
 * mode 'shape' takes the shaping vectors; mode 'order' takes the bidi vectors,
 * feeding the implementation the reference shaping of each so the comparison is
 * about order alone. Anything the implementation cannot do is counted as
 * unsupported, exactly as run.mjs counts it, and never as a pass or a failure.
 */
export function runVectors({ vectors, impl, mode, reference }) {
  let pass = 0, fail = 0, unsupported = 0, disputed = 0, outOfMode = 0;
  const failures = [];
  for (const v of vectors) {
    const isBidi = v.category === 'bidi';
    // a vector this mode does not test is skipped, not declined by the library
    if (mode === 'shape' && isBidi) { outOfMode++; continue; }
    if (mode === 'order' && !isBidi) { outOfMode++; continue; }
    const cps = v.input.trim().split(/\s+/).map((h) => parseInt(h, 16));
    let got;
    try {
      got = mode === 'shape' ? impl.run(cps) : impl.run(reference.shape(cps), v.base !== 'ltr');
    } catch (err) {
      fail++;
      failures.push(`${v.id}: ${err.message}`);
      continue;
    }
    if (got === null || got === undefined) { unsupported++; continue; }
    const want = isBidi ? reference.render(cps, v.base !== 'ltr') : reference.shape(cps);
    const gotHex = hexs(got);
    const order = isBidi ? orderDiff(want, got) : null;
    const agrees = order ? order.kind !== 'differs' : diff(want, got).length === 0;
    const listed = v.expected.trim() === gotHex || (v.accept || []).some((a) => a.trim() === gotHex);
    if (agrees || listed) pass++;
    else if (v.status === 'disputed') { disputed++; failures.push(`${v.id}: disputed, got ${gotHex}`); }
    else { fail++; failures.push(`${v.id}: got ${gotHex}, expected ${v.expected.trim()}`); }
  }
  const tested = pass + fail + disputed;
  return { pass, fail, unsupported, disputed, outOfMode, tested, total: vectors.length, failures };
}

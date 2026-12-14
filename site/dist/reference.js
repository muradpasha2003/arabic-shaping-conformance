/* reference.js - the expected answer, derived from the Unicode data files.
 *
 * A line-for-line port of tools/reference.py from the conformance kit, which is
 * the script that derives every `expected` value in vectors/vectors.json. The
 * tables it needs are generated at build time from UnicodeData.txt and
 * extracted/DerivedJoiningType.txt, so this file contains no Unicode facts of
 * its own: it is rules only, exactly like the Python.
 *
 * The build runs this against every vector and fails if a single expected
 * value does not come back out.
 */

const ISOLATED = 0, FINAL = 1, INITIAL = 2, MEDIAL = 3;
const KIND_INDEX = { isolated: ISOLATED, final: FINAL, initial: INITIAL, medial: MEDIAL };

export function makeReference(ucd) {
  // forms: [[cp, isolated, final, initial, medial], ...] with 0 for "no form"
  const forms = new Map();
  for (const row of ucd.forms) {
    const cp = row[0];
    const map = {};
    for (const [kind, i] of Object.entries(KIND_INDEX)) {
      if (row[i + 1]) map[kind] = row[i + 1];
    }
    forms.set(cp, map);
  }

  // ligatures: [[first, second, isolated, final], ...]
  const ligatures = new Map();
  for (const row of ucd.ligatures) {
    ligatures.set(row[0] * 0x110000 + row[1], { isolated: row[2], final: row[3] });
  }

  // joining: [[start, end, type], ...] from DerivedJoiningType.txt
  const joining = new Map();
  for (const [a, b, t] of ucd.joining) for (let cp = a; cp <= b; cp++) joining.set(cp, t);

  // bidi: [[start, end, group], ...] group 1 = R or AL, 2 = L, EN or AN, 0 = neutral
  const bidiRanges = ucd.bidi;

  function jt(cp) {
    const t = joining.get(cp);
    if (t) return t;
    return "U";
  }
  const isTransparent = (cp) => jt(cp) === "T";
  const joinsForward = (cp) => { const t = jt(cp); return t === "D" || t === "L" || t === "C"; };
  const joinsBackward = (cp) => { const t = jt(cp); return t === "D" || t === "R" || t === "C"; };

  function shape(cps) {
    const out = [];
    let i = 0;
    const n = cps.length;
    while (i < n) {
      const cp = cps[i];
      const form = forms.get(cp);
      if (!form || Object.keys(form).length === 0) { out.push(cp); i++; continue; }

      let prev = i - 1;
      while (prev >= 0 && isTransparent(cps[prev])) prev--;
      let next = i + 1;
      while (next < n && isTransparent(cps[next])) next++;

      const prevJoins = prev >= 0 && joinsForward(cps[prev]);
      const nextJoins = next < n && joinsBackward(cps[next]);

      if (next < n) {
        const lig = ligatures.get(cp * 0x110000 + cps[next]);
        if (lig) {
          out.push(prevJoins ? lig.final : lig.isolated);
          for (let k = i + 1; k < next; k++) if (isTransparent(cps[k])) out.push(cps[k]);
          i = next + 1;
          continue;
        }
      }

      let kind = null;
      const t = jt(cp);
      if (t === "D") {
        if (prevJoins && nextJoins) kind = "medial";
        else if (nextJoins) kind = "initial";
        else if (prevJoins) kind = "final";
        else kind = "isolated";
      } else if (t === "R") kind = prevJoins ? "final" : "isolated";
      else if (t === "L") kind = nextJoins ? "initial" : "isolated";
      else kind = "isolated";

      out.push(form[kind] || cp);
      i++;
    }
    return out;
  }

  function bidiGroup(cp) {
    // binary search the range table
    let lo = 0, hi = bidiRanges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const [a, b, g] = bidiRanges[mid];
      if (cp < a) hi = mid - 1;
      else if (cp > b) lo = mid + 1;
      else return g;
    }
    return 0;
  }

  function render(cps, baseRtl) {
    const shaped = shape(cps);
    const para = baseRtl ? 1 : 0;
    const levels = shaped.map((cp) => {
      const g = bidiGroup(cp);
      if (g === 1) return 1;
      if (g === 2) return 2;
      return null;
    });
    let i = 0;
    while (i < levels.length) {
      if (levels[i] !== null) { i++; continue; }
      let j = i;
      while (j < levels.length && levels[j] === null) j++;
      const before = i > 0 ? levels[i - 1] : para;
      const after = j < levels.length ? levels[j] : para;
      const fill = before === after ? before : para;
      for (let k = i; k < j; k++) levels[k] = fill;
      i = j;
    }
    const order = [...shaped.keys()];
    const highest = levels.length ? Math.max(...levels) : 0;
    const odds = levels.filter((l) => l % 2 === 1);
    const lowestOdd = odds.length ? Math.min(...odds) : highest + 1;
    for (let level = highest; level >= lowestOdd; level--) {
      let k = 0;
      while (k < order.length) {
        if (levels[order[k]] >= level) {
          let m = k;
          while (m < order.length && levels[order[m]] >= level) m++;
          const slice = order.slice(k, m).reverse();
          for (let q = 0; q < slice.length; q++) order[k + q] = slice[q];
          k = m;
        } else k++;
      }
    }
    return order.map((k) => shaped[k]);
  }

  return { shape, render };
}

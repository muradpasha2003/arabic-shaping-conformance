#!/usr/bin/env node
/* auto.mjs - run the vectors against a package whose API nobody told us.
 *
 * The census cannot know how a package spells "shape this string", so it tries
 * the names these libraries use, in a fixed order, and keeps the first one that
 * turns a probe of two BEHs into something else. The entry point it picked is
 * printed with --entry, so the published row can say what was actually called
 * instead of claiming the package was measured in the abstract.
 */
import { serve } from './stdin-adapter.mjs';

const NAMES = [
  'convertArabic', 'reshape', 'shape', 'shapeArabic', 'shapeArabicText',
  'arabicShape', 'arabicShapeText', 'shapeText', 'convert', 'render',
  'convertArabicBack', 'reshapeArabic', 'toPresentationForms',
];

const pkg = process.argv[2] === '--entry' ? process.argv[3] : process.argv[2];
if (!pkg) {
  console.error('usage: auto.mjs [--entry] <package>');
  process.exit(2);
}

let mod;
try {
  mod = await import(pkg);
} catch (err) {
  console.error(`could not import ${pkg}: ${err.message}`);
  process.exit(3);
}

const candidates = [];
function consider(owner, label) {
  if (!owner) return;
  for (const name of NAMES) {
    if (typeof owner[name] === 'function') candidates.push([`${label}.${name}`, owner[name].bind(owner)]);
  }
}
consider(mod.default, 'default');
consider(mod, 'module');
// one level down: CJS interop and namespaced exports put the callable on an
// object, as in arabic-persian-reshaper's { ArabicShaper: { convertArabic } }
for (const [key, value] of [...Object.entries(mod), ...Object.entries(mod.default || {})]) {
  if (value && typeof value === 'object' && !Array.isArray(value)) consider(value, key);
}
for (const key of Object.keys(mod)) {
  const value = mod[key];
  if (typeof value === 'function' && value.prototype) {
    for (const name of NAMES) {
      if (typeof value.prototype[name] === 'function') {
        try { candidates.push([`new ${key}().${name}`, value.prototype[name].bind(new value())]); } catch {}
      }
    }
  }
}

// Prefer an entry point that names Arabic: arabic-persian-reshaper exports
// both PersianShaper and ArabicShaper, and the Persian one answers with the
// wrong character set for Arabic input.
const rank = (label) =>
  /arabic_?shaper|arabicreshaper/i.test(label) ? 0 : /persian|farsi|urdu/i.test(label) ? 2 : 1;
candidates.sort((a, b) => rank(a[0]) - rank(b[0]));

const probe = 'بب';
let chosen = null;
for (const [label, fn] of candidates) {
  try {
    const out = fn(probe);
    if (typeof out === 'string' && out.length && out !== probe) { chosen = [label, fn]; break; }
  } catch {}
}

if (process.argv[2] === '--entry') {
  console.log(chosen ? chosen[0] : 'NONE');
  process.exit(chosen ? 0 : 4);
}

serve({
  shape: (text) => (chosen ? chosen[1](text) : null),
  render: null,
  version: chosen ? `${pkg} (entry ${chosen[0]})` : `${pkg} (no entry point)`,
});

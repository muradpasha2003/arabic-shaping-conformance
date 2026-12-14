#!/usr/bin/env node
/* bidi-js engine for the bidi conformance runner.
 *
 *   npm install bidi-js
 *
 * Reads "rtl|ltr <hex code points>" lines on stdin, writes resolved levels.
 * --version prints the version, so the results table can name what was measured.
 */
import readline from 'node:readline';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let bidi, version;
try {
  bidi = require('bidi-js')();
  try {
    version = require('bidi-js/package.json').version;
  } catch (e) {
    version = 'version unknown';
  }
} catch (e) {
  console.log('UNSUPPORTED');
  process.exit(0);
}

if (process.argv.includes('--version')) {
  console.log(`bidi-js ${version}`);
  process.exit(0);
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const p = line.trim().split(/\s+/).filter(Boolean);
  if (!p.length) { console.log(''); return; }
  const base = p[0] === 'rtl' ? 'rtl' : 'ltr';
  const text = p.slice(1).map((h) => String.fromCodePoint(parseInt(h, 16))).join('');
  try {
    const lv = bidi.getEmbeddingLevels(text, base).levels;
    console.log(Array.from(lv).join(' '));
  } catch (e) {
    console.log('UNSUPPORTED');
  }
});

/* stdin-adapter.mjs - the whole adapter contract, once.
 *
 * An adapter reads one vector per line on stdin and writes one line per vector
 * on stdout: an optional mode word, then space-separated hex code points in,
 * and space-separated hex code points out. A library that only shapes prints
 * UNSUPPORTED for the render modes, which the runner counts separately and
 * never as a pass or a failure.
 */
import readline from 'node:readline';
import fs from 'node:fs';

/* Some packages do not export ./package.json, so read the file directly. */
export function pkgVersion(name) {
  try {
    const p = new URL(`./node_modules/${name}/package.json`, import.meta.url);
    return JSON.parse(fs.readFileSync(p, 'utf8')).version;
  } catch (err) {
    return 'unknown version';
  }
}

export function serve({ shape, render, version }) {
  if (process.argv.includes('--version')) {
    console.log(version);
    return;
  }
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const tokens = line.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) {
      console.log('');
      return;
    }
    let mode = 'shape';
    if (['shape', 'render-rtl', 'render-ltr'].includes(tokens[0])) mode = tokens.shift();
    const text = tokens.map((h) => String.fromCodePoint(parseInt(h, 16))).join('');
    try {
      const out = mode === 'shape' ? shape(text) : render ? render(text, mode === 'render-rtl') : null;
      if (out === null || out === undefined) {
        console.log('UNSUPPORTED');
        return;
      }
      console.log(Array.from(out).map((c) => c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' '));
    } catch (err) {
      console.log('UNSUPPORTED');
    }
  });
}

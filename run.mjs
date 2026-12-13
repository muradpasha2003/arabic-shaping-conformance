#!/usr/bin/env node
/* run.mjs - run the conformance vectors against any implementation.
 *
 * Usage:
 *   node run.mjs --adapter "adapters/harf/harf_adapter" [--json] [--verbose]
 *
 * The adapter is any command that reads lines on stdin and writes one line on
 * stdout per line read. Line format, both directions, is space-separated hex
 * code points with an optional mode word in front:
 *
 *   shape      0644 0627          ->  FEFB
 *   render-rtl 0645 0631 0628     ->  shaped and reordered for a right-to-left paragraph
 *   render-ltr 0061 0628          ->  shaped and reordered for a left-to-right paragraph
 *
 * An adapter that cannot do a mode prints UNSUPPORTED for that line. Those are
 * counted separately, never as passes or failures.
 *
 * Exit code: 0 when every non-disputed vector passes, 1 otherwise.
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? dflt : args[i + 1];
};
const flag = (name) => args.includes(`--${name}`);

const adapter = opt("adapter");
if (!adapter) {
  console.error('usage: node run.mjs --adapter "<command>" [--json] [--verbose]');
  process.exit(2);
}

const data = JSON.parse(readFileSync(join(here, "vectors", "vectors.json"), "utf8"));
const vectors = data.vectors;

const norm = (line) =>
  line
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((t) => parseInt(t.replace(/^U\+/i, ""), 16))
    .filter((n) => !Number.isNaN(n));

const modeFor = (v) =>
  v.category === "bidi" ? `render-${v.base === "ltr" ? "ltr" : "rtl"}` : "shape";

const input = vectors.map((v) => `${modeFor(v)} ${v.input}`).join("\n") + "\n";

const res = spawnSync(adapter, { shell: true, input, encoding: "utf8", maxBuffer: 1 << 24 });
if (res.error) {
  console.error(`adapter failed to start: ${res.error.message}`);
  process.exit(2);
}
if (res.status !== 0) {
  console.error(`adapter exited ${res.status}\n${res.stderr || ""}`);
  process.exit(2);
}

const lines = res.stdout.split("\n");
while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
if (lines.length !== vectors.length) {
  console.error(
    `adapter returned ${lines.length} lines for ${vectors.length} inputs; it must answer one line per line read`
  );
  process.exit(2);
}

const same = (a, b) => a.length === b.length && a.every((n, k) => n === b[k]);

const results = vectors.map((v, i) => {
  const raw = lines[i].trim();
  if (/^unsupported$/i.test(raw)) return { v, outcome: "unsupported", got: raw };
  const got = norm(raw);
  const want = norm(v.expected);
  const altHit = (v.accept || []).some((a) => same(got, norm(a)));
  if (same(got, want)) return { v, outcome: "pass", got, want };
  if (altHit) return { v, outcome: "pass-alt", got, want };
  return { v, outcome: v.status === "disputed" ? "disputed-miss" : "fail", got, want };
});

const count = (o) => results.filter((r) => r.outcome === o).length;
const passTotal = count("pass") + count("pass-alt");
const categories = [...new Set(vectors.map((v) => v.category))].sort();

const hex = (a) =>
  Array.isArray(a) ? a.map((n) => n.toString(16).toUpperCase().padStart(4, "0")).join(" ") : String(a);

const summary = {
  adapter,
  vectors: vectors.length,
  disputed: vectors.filter((v) => v.status === "disputed").length,
  pass: passTotal,
  pass_exact: count("pass"),
  pass_alternative: count("pass-alt"),
  fail: count("fail"),
  unsupported: count("unsupported"),
  disputed_misses: count("disputed-miss"),
  by_category: Object.fromEntries(
    categories.map((c) => {
      const rows = results.filter((r) => r.v.category === c);
      return [
        c,
        {
          total: rows.length,
          pass: rows.filter((r) => r.outcome === "pass" || r.outcome === "pass-alt").length,
          fail: rows.filter((r) => r.outcome === "fail").length,
          unsupported: rows.filter((r) => r.outcome === "unsupported").length,
          disputed_misses: rows.filter((r) => r.outcome === "disputed-miss").length,
        },
      ];
    })
  ),
};

if (flag("json")) {
  const failures = results
    .filter((r) => r.outcome === "fail" || r.outcome === "disputed-miss")
    .map((r) => ({
      id: r.v.id,
      category: r.v.category,
      input: r.v.input,
      expected: r.v.expected,
      got: hex(r.got),
      disputed: r.v.status === "disputed",
      rule: r.v.rule,
    }));
  console.log(JSON.stringify({ ...summary, failures }, null, 2));
} else {
  console.log(`adapter: ${adapter}`);
  console.log(`vectors: ${summary.vectors}  disputed: ${summary.disputed}`);
  for (const c of categories) {
    const s = summary.by_category[c];
    const extra = [
      s.fail ? `fail ${s.fail}` : "",
      s.unsupported ? `unsupported ${s.unsupported}` : "",
      s.disputed_misses ? `disputed-miss ${s.disputed_misses}` : "",
    ]
      .filter(Boolean)
      .join("  ");
    console.log(`  ${c.padEnd(14)} ${String(s.pass).padStart(2)}/${s.total} pass${extra ? "  " + extra : ""}`);
  }
  console.log(
    `\npass ${summary.pass} (exact ${summary.pass_exact}, accepted alternative ${summary.pass_alternative})  fail ${summary.fail}  unsupported ${summary.unsupported}  disputed-miss ${summary.disputed_misses}`
  );
  const shown = results.filter(
    (r) =>
      r.outcome === "fail" ||
      r.outcome === "disputed-miss" ||
      (flag("verbose") && (r.outcome === "pass" || r.outcome === "pass-alt"))
  );
  if (shown.length) {
    console.log("");
    for (const r of shown) {
      const tag =
        r.outcome === "pass"
          ? "pass "
          : r.outcome === "pass-alt"
            ? "pass*"
            : r.outcome === "disputed-miss"
              ? "DISP "
              : "FAIL ";
      console.log(`${tag}${r.v.id.padEnd(11)} in  ${r.v.input}`);
      console.log(`                want ${r.v.expected}`);
      console.log(`                got  ${hex(r.got)}`);
      if (r.outcome !== "pass") console.log(`                rule ${r.v.rule}`);
    }
  }
}

process.exit(summary.fail > 0 ? 1 : 0);

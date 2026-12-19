#!/usr/bin/env python3
"""Run Unicode's bidi conformance file against real implementations.

    python3 bidi/run_conformance.py              # rewrite bidi/RESULTS.md
    python3 bidi/run_conformance.py --check      # exit 1 if RESULTS.md is stale
    python3 bidi/run_conformance.py --allow-partial   # write even if an engine could not run

Exit codes: 0 written or up to date, 1 the file is stale, 2 an engine could not run here. Code 2
exists because a missing engine used to replace its row with a line under "Not run", silently:
the ICU row disappeared that way, and the profile kept citing a number the table no longer held.
    python3 bidi/run_conformance.py --limit 500  # quick pass

The test file is Unicode's BidiCharacterTest.txt, the official conformance data
for UAX #9. It is downloaded once into bidi/.cache/ and its version line is
recorded in the results, because a conformance number without the file version
it was measured against is not checkable.

An engine is any command that reads "rtl|ltr <hex code points>" lines on stdin
and writes, per line, either the resolved embedding levels or the visual order,
as declared by "mode" below. An engine that cannot run is listed under "Not run"
with the reason it gave, never dropped and never counted as a pass.
"""

import argparse
import os
import subprocess
import sys
import urllib.request
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
RESULTS = os.path.join(HERE, "RESULTS.md")
CACHE = os.path.join(HERE, ".cache", "BidiCharacterTest.txt")
URL = "https://www.unicode.org/Public/UCD/latest/ucd/BidiCharacterTest.txt"

BRACKETS = {0x28, 0x29, 0x5B, 0x5D, 0x7B, 0x7D, 0x2329, 0x232A, 0x3008, 0x3009}
MIRROR = {"(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{",
          "\u2329": "\u232a", "\u232a": "\u2329", "\u3008": "\u3009", "\u3009": "\u3008"}

ENGINES = [
    {
        "name": "ICU (ubidi)",
        "cmd": ["python3", "engines/icu.py"],
        "mode": "levels",
        "setup": "system libicuuc (no install; ctypes)",
        "notes": "the implementation browsers and most desktop toolkits sit on",
    },
    {
        "name": "bidi-js",
        "cmd": ["node", "engines/bidi_js.mjs"],
        "mode": "levels",
        "setup": "npm install bidi-js",
        "notes": "the engine pdf.js uses",
    },
    {
        "name": "python-bidi, Python path",
        "cmd": ["python3", "engines/python_bidi.py"],
        "mode": "levels",
        "setup": "pip install python-bidi",
        "notes": "bidi.algorithm, the implementation that has been there since 0.4",
    },
    {
        "name": "python-bidi, Rust path",
        "cmd": ["python3", "engines/python_bidi_rust.py"],
        "mode": "order",
        "setup": "pip install python-bidi",
        "notes": "wraps the unicode-bidi crate and exposes no levels, so it is measured on order",
    },
]


def load_cases(path):
    cases, version, date = [], "unknown", "unknown"
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line.startswith("#"):
                if "BidiCharacterTest" in line:
                    version = line.lstrip("# ").replace(".txt", "")
                elif line.startswith("# Date:"):
                    date = line.split(":", 1)[1].strip()
                continue
            if not line:
                continue
            f = line.split(";")
            if len(f) < 5:
                continue
            if f[1] not in ("0", "1") or "x" in f[3]:
                continue
            cps = [int(x, 16) for x in f[0].split()]
            if any(c > 0xFFFF for c in cps):
                continue
            cases.append({
                "cps": cps,
                "rtl": f[1] == "1",
                "levels": [int(x) for x in f[3].split()],
                "order": [int(x) for x in f[4].split()],
            })
    return cases, version, date


def run_engine(engine, cases):
    lines = "".join(("%s %s\n" % ("rtl" if c["rtl"] else "ltr",
                                  " ".join("%04X" % cp for cp in c["cps"]))) for c in cases)
    p = subprocess.run(engine["cmd"], input=lines, capture_output=True, text=True, cwd=HERE)
    out = p.stdout.splitlines()
    if not out:
        return None, (p.stderr.strip().splitlines() or ["no output"])[0]
    if out[0].strip().upper() == "UNSUPPORTED":
        return None, "engine reported UNSUPPORTED (dependency missing)"
    if len(out) != len(cases):
        return None, "engine answered %d of %d cases" % (len(out), len(cases))
    return out, None


def compare(engine, cases, out):
    bad = []
    for case, line in zip(cases, out):
        raw = line.strip()
        if raw.upper() == "UNSUPPORTED":
            bad.append((case, None))
            continue
        try:
            got = ([int(x) for x in raw.split()] if engine["mode"] == "levels"
                   else [int(x, 16) for x in raw.split()])
        except ValueError:
            bad.append((case, None))
            continue
        if engine["mode"] == "levels":
            ok = got == case["levels"]
        else:
            want = [case["cps"][i] for i in case["order"]]
            ok = len(got) == len(want) and all(
                g == w or MIRROR.get(chr(w)) == chr(g) for g, w in zip(got, want))
        if not ok:
            bad.append((case, got))
    return bad


def version_of(engine):
    p = subprocess.run(engine["cmd"] + ["--version"], capture_output=True, text=True, cwd=HERE)
    return (p.stdout.strip() or "unknown")


def hexs(cps):
    return " ".join("%04X" % c for c in cps)


def build(cases, version, date):
    rows, skipped = [], []
    for engine in ENGINES:
        out, why = run_engine(engine, cases)
        if out is None:
            skipped.append((engine, why))
            continue
        bad = compare(engine, cases, out)
        brackets = [b for b in bad if set(b[0]["cps"]) & BRACKETS]
        smallest = min(bad, key=lambda b: len(b[0]["cps"])) if bad else None
        rows.append({
            "engine": engine,
            "version": version_of(engine),
            "total": len(cases),
            "bad": len(bad),
            "brackets": len(brackets),
            "smallest": smallest,
        })

    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    lines = [
        "<!-- generated by bidi/run_conformance.py; do not edit by hand -->",
        "# Bidi conformance results",
        "",
        "Generated %s by `python3 bidi/run_conformance.py` against %s (dated %s), %d cases."
        % (now, version, date, len(cases)),
        "",
        "Cases are Unicode's own: every line of the conformance file with an explicit paragraph",
        "direction, no characters removed by rule X9, and no supplementary-plane characters. The",
        "expected values are the file's, not ours.",
        "",
        "The two tables below are not comparable with each other. One measures the resolved embedding",
        "levels an engine produces; the other measures the visual order, because that engine exposes no",
        "levels. A number from one table does not belong in a sentence about the other.",
        "",
    ]
    for mode, heading, blurb in (
        ("levels", "Compared on resolved embedding levels",
         "The algorithm's own output: the level of every character, checked against the level list in the file."),
        ("order", "Compared on visual order",
         "For engines that expose no levels. The order they produce is checked against the file's own "
         "visual order, allowing the bracket glyphs such an engine mirrors."),
    ):
        group = [r for r in rows if r["engine"]["mode"] == mode]
        if not group:
            continue
        lines += ["## " + heading, "", blurb, "",
                  "| Implementation | Version | Mismatches | Of those, containing a bracket pair |",
                  "| --- | --- | --- | --- |"]
        for r in group:
            lines.append("| %s | `%s` | %d / %d | %d |"
                         % (r["engine"]["name"], r["version"], r["bad"], r["total"], r["brackets"]))
        lines.append("")
    lines += ["## Smallest failing case for each implementation", ""]
    for r in rows:
        if not r["smallest"]:
            lines.append("- %s: none." % r["engine"]["name"])
            continue
        case, got = r["smallest"]
        lines.append("- %s: `%s` (%s paragraph)"
                     % (r["engine"]["name"], hexs(case["cps"]), "right-to-left" if case["rtl"] else "left-to-right"))
        if r["engine"]["mode"] == "levels":
            lines.append("  expected levels `%s`, got `%s`"
                         % (" ".join(map(str, case["levels"])),
                            " ".join(map(str, got)) if got else "no answer"))
        else:
            lines.append("  expected order `%s`, got `%s`"
                         % (hexs([case["cps"][i] for i in case["order"]]), hexs(got) if got else "no answer"))
    if skipped:
        lines += ["", "## Not run", "",
                  "Declared in `ENGINES` but not measured in the environment that generated this file:",
                  ""]
        for engine, why in skipped:
            lines.append("- %s: %s. Setup: `%s`" % (engine["name"], why, engine["setup"]))
    lines += [
        "",
        "## Reading this table",
        "",
        "A mismatch here is a disagreement with Unicode's conformance file, not a bug report: some of",
        "them are deliberate deviations, some are version lag (an engine built against older data), and",
        "some are real. The row names the exact path measured, because a package with two",
        "implementations can pass on one and fail on the other, and citing the wrong one is worse than",
        "citing nothing.",
        "",
        "Two notes on reading a count. A mismatch on a case that merely contains a bracket is not",
        "automatically a bracket-resolution failure: ICU's seven are all the clause about combining",
        "marks that follow a closing bracket, and an ICU build from 2021 is not evidence about the",
        "current one. And a library that scores zero here has passed this file, not every rule in",
        "UAX #9: the file does not cover every case, only every case it lists.",
        "",
    ]
    return "\n".join(lines), rows, skipped


def partial_guard(rows, skipped, allow_partial):
    """Return 2 and explain when a run here would quietly drop a row; 0 when it may write.

    A row that silently becomes "Not run" is worse than a failed run: the number the page and the
    profile quote disappears from the evidence without anyone deciding to drop it. That is how the
    ICU row went missing.
    """
    if not rows:
        print("refusing to write: no engine could run here, so the table would be empty.",
              file=sys.stderr)
        return 2
    if skipped and not allow_partial:
        print("refusing to write: %d of %d engines could not run here, so their rows would be "
              "replaced by a line under \"Not run\". Nothing was written. Install them, or pass "
              "--allow-partial if dropping them is what you mean:"
              % (len(skipped), len(skipped) + len(rows)), file=sys.stderr)
        for engine, why in skipped:
            print("  - %s: %s. Setup: `%s`" % (engine["name"], why, engine["setup"]), file=sys.stderr)
        return 2
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--test-file", default=CACHE)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--allow-partial", action="store_true",
                    help="write the table even though an engine could not run here")
    args = ap.parse_args()

    path = args.test_file
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        print("downloading %s" % URL, file=sys.stderr)
        urllib.request.urlretrieve(URL, path)

    cases, version, date = load_cases(path)
    if args.limit:
        cases = cases[:args.limit]
    text, rows, skipped = build(cases, version, date)
    blocked = partial_guard(rows, skipped, args.allow_partial)
    if blocked:
        return blocked

    if args.check:
        current = open(RESULTS, encoding="utf-8").read() if os.path.exists(RESULTS) else ""
        strip = lambda s: [l for l in s.splitlines() if not l.startswith("Generated ")]
        if strip(current) != strip(text):
            print("bidi/RESULTS.md is out of date; run python3 bidi/run_conformance.py")
            return 1
        print("bidi/RESULTS.md is up to date")
        return 0
    open(RESULTS, "w", encoding="utf-8").write(text)
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())

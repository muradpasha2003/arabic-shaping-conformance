#!/usr/bin/env python3
"""census.py - find every package on npm and PyPI that claims to handle Arabic
text, and decide what to do with each one.

    python3 tools/census.py --discover          # write results/census.json
    python3 tools/census.py --discover --print  # ... and print the candidates

Discovery is name and metadata based, so it is reproducible: the search terms
and the date are written into the file it produces. Every candidate lands in
exactly one bucket, and the buckets are what the page shows:

  shaping / bidi   claims to shape Arabic text, or to reorder bidirectional
                   text. These are the ones the vectors are run against.
  excluded         matched the search but does something else (a translator, a
                   font, an NLP model, a prayer-time app). The reason is kept,
                   because a silent exclusion is indistinguishable from a
                   package that does not exist.
  not run          claims to shape but could not be installed, or exposes no
                   callable that shapes a string. The reason is kept.

Nothing here runs anything; weekly.py does that from the file this writes.
"""

import argparse
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "results", "census.json")

NPM_QUERIES = [
    "arabic text",
    "arabic shaping",
    "arabic reshaper",
    "bidi",
    "rtl text",
    "persian reshaper",
    "urdu text",
    "arabic letters",
]
NPM_SEARCH = "https://registry.npmjs.org/-/v1/search?text={}&size=250"
PYPI_SIMPLE = "https://pypi.org/simple/"
PYPI_JSON = "https://pypi.org/pypi/{}/json"

# What makes a package a candidate at all: it has to be about Arabic script
# *and* about shaping it. Matching "shape" alone pulls in turtle graphics and
# data-reshaping libraries, and matching "arabic" alone pulls in translators,
# OCR and diacritizers, which the vectors cannot say anything about.
ARABIC_SCRIPT = re.compile(
    r"\b(arab(ic|i)|persian|farsi|urdu|uyghur|kurdish|pashto|sindhi|hebrew|rtl)\b", re.I)
SHAPING_WORDS = re.compile(
    r"(reshape|reshaper|reshaping|presentation form|contextual form|joining|ligature|"
    r"shap(e|ing) arabic|arabic shap(e|ing)|connected letters|connect(ed)? (arabic )?letters)", re.I)
# A package mentioning "bidi" is usually a stylesheet helper or a UI wrapper.
# The vectors are about reordering text, so the summary has to say that.
BIDI_WORDS = re.compile(
    r"(\bbidi\b|bidirectional).{0,80}\b(text|algorithm|unicode|reorder|visual|display|string|paragraph)\b"
    r"|\b(text|algorithm|unicode|reorder|visual|display|string|paragraph)\b.{0,80}(\bbidi\b|bidirectional)", re.I)
PYPI_NAME_HINT = re.compile(r"(arab|bidi|reshaper|rtl|farsi|persian|urdu|kashida|hijri?text)", re.I)


def get(url, timeout=90):
    req = urllib.request.Request(url, headers={"User-Agent": "arabic-shaping-conformance-census"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def discover_npm():
    found = {}
    for q in NPM_QUERIES:
        try:
            data = json.loads(get(NPM_SEARCH.format(urllib.parse.quote(q))))
        except Exception as exc:
            print(f"  npm search '{q}' failed: {exc}", file=sys.stderr)
            continue
        for obj in data.get("objects", []):
            pkg = obj.get("package", {})
            name = pkg.get("name")
            if not name or name in found:
                continue
            found[name] = {
                "registry": "npm",
                "name": name,
                "version": pkg.get("version"),
                "summary": (pkg.get("description") or "").strip(),
                "homepage": (pkg.get("links") or {}).get("homepage") or (pkg.get("links") or {}).get("npm") or "",
                "query": q,
            }
    return found


def discover_pypi():
    found = {}
    try:
        index = get(PYPI_SIMPLE, timeout=180)
    except Exception as exc:
        print(f"  PyPI index failed: {exc}", file=sys.stderr)
        return found
    names = re.findall(r">([A-Za-z0-9._-]+)</a>", index)
    for name in names:
        if PYPI_NAME_HINT.search(name):
            found[name.lower()] = {"registry": "pypi", "name": name, "version": None,
                                   "summary": "", "homepage": "", "query": "name matches " + PYPI_NAME_HINT.pattern}
    return found


def enrich_pypi(candidates, workers=8):
    """PyPI's index has no descriptions, so ask each candidate for its metadata.

    Done in parallel: the index yields a few hundred name matches and a serial
    pass takes minutes.
    """
    from concurrent.futures import ThreadPoolExecutor

    def one(c):
        try:
            meta = json.loads(get(PYPI_JSON.format(c["name"]), timeout=30))
        except Exception as exc:
            c["summary"] = f"(metadata unavailable: {exc})"
            return
        info = meta.get("info", {})
        c["version"] = info.get("version")
        c["summary"] = (info.get("summary") or "").strip()
        c["homepage"] = info.get("home_page") or (info.get("project_urls") or {}).get("Homepage") or ""
        c["description_head"] = (info.get("description") or "")[:2000]

    with ThreadPoolExecutor(max_workers=workers) as pool:
        list(pool.map(one, candidates.values()))


def classify(c):
    text = " ".join([c.get("name", ""), c.get("summary", ""), c.get("description_head", "")])
    if not ARABIC_SCRIPT.search(text):
        return "excluded"
    if SHAPING_WORDS.search(text):
        return "shaping"
    if BIDI_WORDS.search(text):
        return "bidi"
    return "excluded"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--discover", action="store_true")
    ap.add_argument("--print", action="store_true", dest="show")
    args = ap.parse_args()
    if not args.discover:
        ap.print_help()
        return 2

    npm = discover_npm()
    print(f"npm: {len(npm)} unique packages across {len(NPM_QUERIES)} queries")
    pypi = discover_pypi()
    print(f"PyPI: {len(pypi)} packages whose name matches the Arabic-text hints")
    enrich_pypi(pypi)

    candidates = list(npm.values()) + list(pypi.values())
    for c in candidates:
        c["bucket"] = classify(c)

    out = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "terms": {"npm": NPM_QUERIES, "pypi": PYPI_SIMPLE + " filtered by " + PYPI_NAME_HINT.pattern,
                  "arabic_script": ARABIC_SCRIPT.pattern,
                  "shaping_words": SHAPING_WORDS.pattern, "bidi_words": BIDI_WORDS.pattern},
        "counts": {
            "npm": len(npm), "pypi": len(pypi),
            "shaping": sum(1 for c in candidates if c["bucket"] == "shaping"),
            "bidi": sum(1 for c in candidates if c["bucket"] == "bidi"),
            "excluded": sum(1 for c in candidates if c["bucket"] == "excluded"),
        },
        "candidates": sorted(candidates, key=lambda c: (c["bucket"], c["name"].lower())),
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(json.dumps(out["counts"], indent=1))
    if args.show:
        for c in out["candidates"]:
            print(f"  [{c['bucket']:<8}] {c['registry']:<4} {c['name']:<32} {c['summary'][:80]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

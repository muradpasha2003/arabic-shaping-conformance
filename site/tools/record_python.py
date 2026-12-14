#!/usr/bin/env python3
"""record_python.py - run the Python implementations once, for the page.

The page runs what it can in the visitor's browser. The Python packages cannot
run there, so for the seeded examples the page shows a recorded run instead and
labels it as recorded. This script is what makes that recording: it imports the
real packages, on the examples the page ships, and writes what they returned.

Reads a JSON object {"kit": "<kit dir>", "examples": [{"id", "text"}]} on stdin,
writes the recorded rows as JSON on stdout.

Ordering rows are given the reference shaping of the example, the same input the
page gives its in-browser ordering engines, so the comparison is about order and
not about shaping.
"""
import importlib
import importlib.metadata as md
import json
import os
import sys
from datetime import datetime, timezone


def version(name):
    try:
        return md.version(name)
    except Exception:
        return None


def hexs(s):
    return " ".join("%04X" % ord(c) for c in s)


def main():
    payload = json.load(sys.stdin)
    kit = payload["kit"]
    examples = payload["examples"]
    sys.path.insert(0, os.path.join(kit, "tools"))
    import reference  # the kit's own derivation, so ordering rows get the same input

    out = {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "rows": [], "unavailable": []}

    try:
        import arabic_reshaper
    except Exception:
        arabic_reshaper = None
        out["unavailable"].append({"impl": "arabic-reshaper", "reason": "not installed for this build"})

    try:
        from bidi import algorithm as bidi_algorithm
    except Exception:
        bidi_algorithm = None

    try:
        from bidi import get_display as bidi_rust_get_display
    except Exception:
        bidi_rust_get_display = None

    if arabic_reshaper is not None:
        row = {
            "id": "python-arabic-reshaper",
            "impl": "arabic-reshaper (Python)",
            "version": "arabic-reshaper " + (version("arabic-reshaper") or "unknown"),
            "mode": "shape",
            "command": 'python3 -c "import arabic_reshaper; print(arabic_reshaper.reshape(s))"',
            "package": "pip install arabic-reshaper",
            "results": {},
        }
        for ex in examples:
            try:
                row["results"][ex["id"]] = hexs(arabic_reshaper.reshape(ex["text"]))
            except Exception as exc:  # never silently drop a row
                row["results"][ex["id"]] = None
                row.setdefault("errors", {})[ex["id"]] = str(exc)
        out["rows"].append(row)

    if bidi_algorithm is not None:
        row = {
            "id": "python-bidi-python-path",
            "impl": "python-bidi, Python path (bidi.algorithm)",
            "version": "python-bidi " + (version("python-bidi") or "unknown"),
            "mode": "order",
            "command": 'python3 -c "from bidi.algorithm import get_display; print(get_display(s, base_dir=\'R\'))"',
            "package": "pip install python-bidi",
            "results": {},
        }
        for ex in examples:
            shaped = "".join(chr(c) for c in reference.shape([ord(c) for c in ex["text"]]))
            try:
                row["results"][ex["id"]] = hexs(bidi_algorithm.get_display(shaped, base_dir="R"))
            except Exception as exc:
                row["results"][ex["id"]] = None
                row.setdefault("errors", {})[ex["id"]] = str(exc)
        out["rows"].append(row)

    if bidi_rust_get_display is not None:
        row = {
            "id": "python-bidi-rust-path",
            "impl": "python-bidi, Rust path (unicode-bidi)",
            "version": "python-bidi " + (version("python-bidi") or "unknown"),
            "mode": "order",
            "command": 'python3 -c "from bidi import get_display; print(get_display(s, base_dir=\'R\'))"',
            "package": "pip install python-bidi",
            "results": {},
        }
        for ex in examples:
            shaped = "".join(chr(c) for c in reference.shape([ord(c) for c in ex["text"]]))
            try:
                row["results"][ex["id"]] = hexs(bidi_rust_get_display(shaped, base_dir="R"))
            except Exception as exc:
                row["results"][ex["id"]] = None
                row.setdefault("errors", {})[ex["id"]] = str(exc)
        out["rows"].append(row)

    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()

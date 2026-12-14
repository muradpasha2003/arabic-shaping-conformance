#!/usr/bin/env python3
"""python-bidi engine for the bidi conformance runner.

Runs python-bidi's own pipeline up to resolved levels, which is everything
get_display does except the reorder and the glyph mirroring, so the numbers
compare like for like with the other engines.

    pip install python-bidi
"""

import sys

try:
    from bidi import algorithm as A
except ImportError:
    print("UNSUPPORTED")
    raise SystemExit(0)


def levels(text, base):
    st = A.get_empty_storage()
    st["base_level"] = A.PARAGRAPH_LEVELS[base]
    st["base_dir"] = base
    A.get_embedding_levels(text, st, False, False)
    A.explicit_embed_and_overrides(st, False)
    A.resolve_weak_types(st, False)
    A.resolve_neutral_types(st, False)
    A.resolve_implicit_levels(st, False)
    return [c["level"] for c in st["chars"]]


def main():
    if "--version" in sys.argv:
        try:
            import importlib.metadata as m
            v = m.version("python-bidi")
        except Exception:
            v = "unknown version"
        print("python-bidi %s, Python path (bidi.algorithm)" % v)
        return 0
    for line in sys.stdin:
        parts = line.split()
        if not parts:
            print()
            continue
        base = "R" if parts[0] == "rtl" else "L"
        text = "".join(chr(int(x, 16)) for x in parts[1:])
        try:
            print(" ".join(str(l) for l in levels(text, base)))
        except Exception:
            print("UNSUPPORTED")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())

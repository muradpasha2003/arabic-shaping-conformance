#!/usr/bin/env python3
"""python-bidi, Rust path, for the bidi conformance runner.

This path wraps the unicode-bidi Rust crate and exposes no resolved levels, so
it is measured on visual order instead: the runner compares the order it prints
against the order the conformance file gives, allowing for the bracket glyphs it
mirrors.

    pip install python-bidi
"""

import sys

try:
    from bidi import get_display
except ImportError:
    print("UNSUPPORTED")
    raise SystemExit(0)


def main():
    if "--version" in sys.argv:
        try:
            import importlib.metadata as m
            v = m.version("python-bidi")
        except Exception:
            v = "unknown version"
        print("python-bidi %s, Rust path (unicode-bidi), measured on visual order" % v)
        return 0
    for line in sys.stdin:
        parts = line.split()
        if not parts:
            print()
            continue
        text = "".join(chr(int(x, 16)) for x in parts[1:])
        try:
            out = get_display(text, base_dir="R" if parts[0] == "rtl" else "L")
            print(" ".join("%04X" % ord(c) for c in out))
        except Exception:
            print("UNSUPPORTED")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())

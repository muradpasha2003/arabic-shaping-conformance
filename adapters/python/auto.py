#!/usr/bin/env python3
"""auto.py - run the vectors against a Python package whose API nobody told us.

    python3 adapters/python/auto.py --entry <module>
    python3 adapters/python/auto.py <module>          # adapter mode, reads stdin

Same idea as adapters/js/auto.mjs: try the names these libraries use, keep the
first that turns two BEHs into something else, and report which one that was.
"""

import importlib
import sys

NAMES = [
    "reshape", "shape", "convert", "shape_arabic", "arabic_shape",
    "convertArabic", "shape_arabic_text", "shape_text", "render",
    "reshape_arabic", "to_presentation_forms", "reshaper",
]


def candidates(module):
    found = []
    for name in NAMES:
        fn = getattr(module, name, None)
        if callable(fn):
            found.append((f"module.{name}", fn))
    for attr in dir(module):
        obj = getattr(module, attr)
        if isinstance(obj, type):
            for name in NAMES:
                if hasattr(obj, name):
                    try:
                        instance = obj()
                        fn = getattr(instance, name)
                        if callable(fn):
                            found.append((f"new {attr}().{name}", fn))
                    except Exception:
                        pass
    return found


def main() -> int:
    entry_mode = "--entry" in sys.argv
    args = [a for a in sys.argv[1:] if a != "--entry"]
    if not args:
        print("usage: auto.py [--entry] <module>", file=sys.stderr)
        return 2
    name = args[0]
    try:
        module = importlib.import_module(name)
    except Exception as exc:
        print(f"could not import {name}: {exc}", file=sys.stderr)
        return 3

    found = candidates(module)
    # an entry point that names Arabic wins over one that does not
    def rank(label):
        low = label.lower()
        if "arabic" in low and "persian" not in low:
            return 0
        if "persian" in low or "farsi" in low or "urdu" in low:
            return 2
        return 1

    found.sort(key=lambda pair: rank(pair[0]))

    chosen = None
    for label, fn in found:
        try:
            out = fn("بب")
            if isinstance(out, str) and out and out != "بب":
                chosen = (label, fn)
                break
        except Exception:
            pass

    if entry_mode:
        print(chosen[0] if chosen else "NONE")
        return 0 if chosen else 4

    for line in sys.stdin:
        tokens = line.split()
        if not tokens:
            print()
            continue
        if tokens[0] in ("shape", "render-rtl", "render-ltr"):
            mode = tokens.pop(0)
            if mode != "shape":
                print("UNSUPPORTED")
                sys.stdout.flush()
                continue
        text = "".join(chr(int(t, 16)) for t in tokens)
        try:
            print(" ".join("%04X" % ord(c) for c in chosen[1](text)))
        except Exception:
            print("UNSUPPORTED")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())

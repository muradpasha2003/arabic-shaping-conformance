#!/usr/bin/env python3
"""arabic-reshaper on its own: shaping, no reordering.

    pip install arabic-reshaper
    node run.mjs --adapter "python3 adapters/arabic_reshaper/shape_only.py"

The kit's other arabic-reshaper adapter pairs the reshaper with python-bidi,
because that is how the two are usually used together. This one measures the
reshaper alone, so a weekly run can say which of the two moved.
"""

import sys

import arabic_reshaper

RESHAPER = arabic_reshaper.ArabicReshaper(
    configuration={"delete_harakat": False, "support_ligatures": True}
)


def main() -> int:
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
        print(" ".join("%04X" % ord(c) for c in RESHAPER.reshape(text)))
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())

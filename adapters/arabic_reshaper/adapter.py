#!/usr/bin/env python3
"""arabic_reshaper adapter for the Arabic shaping conformance vectors.

    pip install arabic-reshaper python-bidi
    chmod +x adapter.py
    node run.mjs --adapter "adapters/arabic_reshaper/adapter.py"

arabic_reshaper does the shaping; python-bidi does the reordering. Neither is
part of the vector set: this adapter exists so the vectors can be checked
against a second, unrelated implementation.
"""

import sys

import arabic_reshaper
from bidi.algorithm import get_display

RESHAPER = arabic_reshaper.ArabicReshaper(
    configuration={"delete_harakat": False, "support_ligatures": True}
)


def main() -> int:
    for line in sys.stdin:
        tokens = line.split()
        if not tokens:
            print()
            continue
        mode = "shape"
        if tokens[0] in ("shape", "render-rtl", "render-ltr"):
            mode = tokens.pop(0)
        text = "".join(chr(int(t, 16)) for t in tokens)
        shaped = RESHAPER.reshape(text)
        if mode != "shape":
            shaped = get_display(shaped, base_dir="R" if mode == "render-rtl" else "L")
        print(" ".join("%04X" % ord(c) for c in shaped))
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())

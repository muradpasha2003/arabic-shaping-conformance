#!/usr/bin/env python3
"""reference.py - derive expected shaping from the Unicode data files themselves.

The vectors are not hand-typed: every expected value in vectors/vectors.json can
be regenerated from UnicodeData.txt and DerivedJoiningType.txt with this script.
If the two disagree, the vector is wrong.

    python3 tools/reference.py --check-vectors          # verify the vector file
    python3 tools/reference.py --shape 0644 0627        # print the derived output
    python3 tools/reference.py --render rtl 0645 0631 0628

Data files, from https://www.unicode.org/Public/UCD/latest/ucd/ :
    UnicodeData.txt
    extracted/DerivedJoiningType.txt

Point --ucd at the directory holding them (default: ./ucd, then /tmp).
"""

import argparse
import json
import os
import sys

ISOLATED, FINAL, INITIAL, MEDIAL = 0, 1, 2, 3


# Where to look when --ucd is not given: the documented ./ucd, then the two places a checkout
# or a scratch download tends to leave the files.
SEARCH = ["ucd", "/tmp", "."]


def find_ucd(hint, search=None):
    # Unicode ships DerivedJoiningType.txt under extracted/, which is the layout the docstring
    # above and the workflows both use; accept it beside UnicodeData.txt as well.
    dirs = ([hint] if hint else []) + (SEARCH if search is None else list(search))
    for d in dirs:
        if not d:
            continue
        u = os.path.join(d, "UnicodeData.txt")
        if not os.path.exists(u):
            continue
        for j in (os.path.join(d, "DerivedJoiningType.txt"),
                  os.path.join(d, "extracted", "DerivedJoiningType.txt")):
            if os.path.exists(j):
                return d, u, j
    sys.exit("could not find UnicodeData.txt and DerivedJoiningType.txt; pass --ucd DIR "
             "(DerivedJoiningType.txt may sit beside UnicodeData.txt or in extracted/)")


def load_ucd(d):
    _, uni, djt = find_ucd(d)

    forms = {}  # cp -> {kind: presentation form}
    ligatures = {}  # (first, second) -> {kind: presentation form}
    bidi_class = {}
    for line in open(uni, encoding="utf-8"):
        f = line.split(";")
        if len(f) < 6:
            continue
        cp = int(f[0], 16)
        bidi_class[cp] = f[4]
        dec = f[5].strip()
        if not dec.startswith("<"):
            continue
        kind, _, rest = dec.partition(">")
        parts = rest.split()
        k = kind.strip().strip("<>")
        if k not in ("isolated", "final", "initial", "medial"):
            continue
        if len(parts) == 1:
            forms.setdefault(int(parts[0], 16), {})[k] = cp
        elif (
            len(parts) == 2
            and int(parts[0], 16) == 0x0644
            and int(parts[1], 16) in (0x0622, 0x0623, 0x0625, 0x0627)
        ):
            # LAM + ALEF variant is the one mandatory ligature set
            # (U+FEF5..U+FEFC). The FCxx compatibility ligatures that
            # UnicodeData also lists are optional font features, out of scope.
            #
            # The four alef variants are named explicitly because UnicodeData
            # lists 23 two-part decompositions that start with LAM, including
            # the optional FC3F..FCED ligatures (lam+jeem, lam+meem, lam+yeh).
            # Taking every lam pair fused ordinary words: "عليكم" came out as
            # FECB FC87 FEDC FEE2 instead of FECB FEE0 FEF4 FEDC FEE2. No
            # vector in this file covers it, which is how it survived.
            ligatures.setdefault((int(parts[0], 16), int(parts[1], 16)), {})[k] = cp

    joining = {}
    for line in open(djt, encoding="utf-8"):
        line = line.split("#")[0].strip()
        if not line:
            continue
        f = [x.strip() for x in line.split(";")]
        if len(f) < 2:
            continue
        rng, j = f[0], f[1]
        if ".." in rng:
            a, b = rng.split("..")
            for cp in range(int(a, 16), int(b, 16) + 1):
                joining[cp] = j
        else:
            joining[int(rng, 16)] = j
    return forms, ligatures, joining, bidi_class


FORMS, LIGATURES, JOINING, BIDI = load_ucd(os.environ.get("UCD_DIR", ""))


def jt(cp):
    if cp in JOINING:
        return JOINING[cp]
    if cp in FORMS:
        # Letters outside DerivedJoiningType.txt are non-joining.
        return "U"
    return "U"


def is_transparent(cp):
    return jt(cp) == "T"


def joins_forward(cp):
    return jt(cp) in ("D", "L", "C")


def joins_backward(cp):
    return jt(cp) in ("D", "R", "C")


def shape(cps):
    out = []
    i = 0
    n = len(cps)
    while i < n:
        cp = cps[i]
        if cp not in FORMS or not FORMS[cp]:
            out.append(cp)
            i += 1
            continue

        prev = i - 1
        while prev >= 0 and is_transparent(cps[prev]):
            prev -= 1
        nxt = i + 1
        while nxt < n and is_transparent(cps[nxt]):
            nxt += 1

        prev_joins = prev >= 0 and joins_forward(cps[prev])
        next_joins = nxt < n and joins_backward(cps[nxt])

        if nxt < n and (cp, cps[nxt]) in LIGATURES:
            lig = LIGATURES[(cp, cps[nxt])]
            out.append(lig["final"] if prev_joins else lig["isolated"])
            # Marks between the two letters are kept, after the ligature.
            out.extend(c for c in cps[i + 1 : nxt] if is_transparent(c))
            i = nxt + 1
            continue

        kind = None
        t = jt(cp)
        if t == "D":
            if prev_joins and next_joins:
                kind = "medial"
            elif next_joins:
                kind = "initial"
            elif prev_joins:
                kind = "final"
            else:
                kind = "isolated"
        elif t == "R":
            kind = "final" if prev_joins else "isolated"
        elif t == "L":
            kind = "initial" if next_joins else "isolated"
        else:
            kind = "isolated"

        out.append(FORMS[cp].get(kind, cp))
        i += 1
    return out


def bidi_class(cp):
    if cp in BIDI:
        return BIDI[cp]
    if 0xFE70 <= cp <= 0xFEFF:
        return "AL"
    if 0x0660 <= cp <= 0x0669 or 0x06F0 <= cp <= 0x06F9:
        return "AN"
    return "ON"


def render(cps, base_rtl):
    shaped = shape(cps)
    para = 1 if base_rtl else 0
    levels = []
    for cp in shaped:
        c = bidi_class(cp)
        if c in ("AL", "R"):
            levels.append(1)
        elif c in ("L", "EN", "AN"):
            levels.append(2)
        else:
            levels.append(None)  # neutral: resolved below
    # W/N subset: a neutral run between two equal levels takes that level,
    # otherwise it takes the paragraph level.
    i = 0
    while i < len(levels):
        if levels[i] is not None:
            i += 1
            continue
        j = i
        while j < len(levels) and levels[j] is None:
            j += 1
        before = levels[i - 1] if i > 0 else para
        after = levels[j] if j < len(levels) else para
        fill = before if before == after else para
        for k in range(i, j):
            levels[k] = fill
        i = j

    order = list(range(len(shaped)))
    highest = max(levels) if levels else 0
    lowest_odd = min([l for l in levels if l % 2 == 1], default=highest + 1)
    for level in range(highest, lowest_odd - 1, -1):
        k = 0
        while k < len(order):
            if levels[order[k]] >= level:
                m = k
                while m < len(order) and levels[order[m]] >= level:
                    m += 1
                order[k:m] = order[k:m][::-1]
                k = m
            else:
                k += 1
    return [shaped[k] for k in order]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ucd", default="")
    ap.add_argument("--shape", nargs="+")
    ap.add_argument("--render", nargs="+", metavar="DIR CP...")
    ap.add_argument("--check-vectors", action="store_true")
    ap.add_argument("--vectors", default="vectors/vectors.json")
    a = ap.parse_args()

    if a.ucd:
        global FORMS, LIGATURES, JOINING, BIDI
        FORMS, LIGATURES, JOINING, BIDI = load_ucd(a.ucd)

    if a.shape:
        print(" ".join("%04X" % c for c in shape([int(t, 16) for t in a.shape])))
    if a.render:
        d = a.render[0]
        print(" ".join("%04X" % c for c in render([int(t, 16) for t in a.render[1:]], d == "rtl")))
    if a.check_vectors:
        data = json.load(open(a.vectors, encoding="utf-8"))
        bad = 0
        for v in data["vectors"]:
            cps = [int(t, 16) for t in v["input"].split()]
            got = render(cps, v.get("base") != "ltr") if v["category"] == "bidi" else shape(cps)
            got_s = " ".join("%04X" % c for c in got)
            if got_s != v["expected"].strip():
                bad += 1
                print(f"MISMATCH {v['id']}  ({v['status']})")
                print(f"  vector   {v['expected']}")
                print(f"  derived  {got_s}")
        print(f"\n{len(data['vectors']) - bad}/{len(data['vectors'])} vectors match the derivation")
        return 1 if bad else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())

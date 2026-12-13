# Arabic shaping conformance vectors

A small, explicit set of test cases for the part of Arabic text handling that breaks first on
constrained systems: turning logical-order code points into Unicode presentation forms
(U+FE70..U+FEFF) and putting a single line into visual order.

It is meant for engines that shape text themselves because the renderer cannot: LVGL, TFT_eSPI,
LovyanGFX, Adafruit_GFX, e-paper libraries, terminal renderers, bitmap fonts.

- 36 vectors across 10 categories
- every expected value is derived from the Unicode data files, not copied from an implementation
  (`tools/reference.py` regenerates all of them; the current set derives 36/36)
- one disputed case is marked disputed and shows both positions instead of picking one
- a runner that checks any implementation that can read a line and write a line

## Quick start

```sh
# check the vectors still match their derivation from the UCD
python3 tools/reference.py --check-vectors        # needs UnicodeData.txt + DerivedJoiningType.txt

# build the adapter for harf and run the vectors against it
make -C adapters/harf HARF_DIR=/path/to/harf
node run.mjs --adapter "adapters/harf/harf_adapter"

# a second, unrelated implementation
pip install arabic-reshaper python-bidi
node run.mjs --adapter "python3 adapters/arabic_reshaper/adapter.py"
```

Files arrive from the GitHub web editor without the executable bit, so run the Python
adapter through `python3` as shown; the C adapter is built, so it runs directly.

`run.mjs` prints a per-category pass count, the failures with the expected and actual code points,
and the rule behind each failing vector. `--json` gives the same as machine-readable output.
Exit code is 0 when every non-disputed vector passes.

## Results

Checked on 2026-12-13 against Unicode 18.0.0 data.

| Implementation | Pass | Fail | Notes |
| --- | --- | --- | --- |
| harf 0.1.1 | 36/36 | 0 | after the three fixes below |
| harf 0.1.0 | 31/36 | 4 + 1 disputed miss | see below |
| arabic-reshaper 3.1.0 (+ python-bidi) | 36/36 | 0 | 34 exact, 2 accepted alternatives (it drops ZWJ) |

What the vectors found in harf 0.1.0:

1. `zwj-001`, `zwj-002` — U+200D ZERO WIDTH JOINER was not treated as join-causing, because the
   joining-type table only carried Arabic-range code points. `ب<ZWJ>ب` came out as two isolated
   BEHs. Fixed by carrying join-causing format characters in their own table.
2. `hamza-003`, `hamza-004` — U+0621 HAMZA has an isolated presentation form (U+FE80) but joining
   type U, and the table generator skipped every non-joining letter, so the base code point leaked
   into the output. Fixed by keeping non-joining letters that have a presentation form.
3. `lig-004` (disputed) — a mark between a lam and an alef was dropped: `لَ+ا` produced the
   ligature and lost the fatha. Fixed by emitting the marks between the pair after the ligature.

## Vector format

`vectors/vectors.json`:

```json
{
  "id": "zwj-001",
  "category": "zwnj-zwj",
  "input": "0628 200D 0628",
  "expected": "FE91 200D FE90",
  "accept": ["FE91 FE90"],
  "status": "agreed",
  "rule": "U+200D ZERO WIDTH JOINER has joining type C (join-causing), so the BEHs on either side join through it."
}
```

- `input` / `expected`: space-separated hex code points, logical order in, display order out for
  `bidi` vectors, shaped logical order out for everything else.
- `accept` (optional): other outputs that are defensible. A vector passes on `expected` or on any
  `accept` entry; the runner reports which one matched.
- `status`: `agreed` or `disputed`. A disputed vector carries a `disputed` object with
  `position_a`, `position_b` and a note. A miss on a disputed vector is reported as
  `disputed-miss`, not as a failure, because the vector set should not pretend the question is
  settled.
- `rule`: the reason the expected value is what it is. Every vector has one.

## Adapter contract

An adapter is any command that reads lines on stdin and writes one line per line read:

```
shape       0644 0627          ->  FEFB
render-rtl  0645 0631 0628     ->  shaped and reordered for a right-to-left paragraph
render-ltr  0061 0628          ->  shaped and reordered for a left-to-right paragraph
```

Print `UNSUPPORTED` for a mode the implementation cannot do; those lines are counted separately
and never as passes or failures. Two adapters are included, in C and in Python, and each is about
40 lines.

## The rules behind the vectors

- **Joining types** come from `DerivedJoiningType.txt`: D dual, R right, L left, C join-causing,
  T transparent, U non-joining. A dual-joining letter takes its isolated, initial, medial or final
  form depending on whether its neighbours can join; a right-joining letter joins only to the
  letter before it, a left-joining letter only to the letter after it.
- **Presentation forms** come from the single-code-point decompositions in `UnicodeData.txt`
  (`<isolated>`, `<final>`, `<initial>`, `<medial>`).
- **The lam-alef ligature** is the one mandatory ligature set (U+FEF5..U+FEFC). The other Arabic
  ligatures in the presentation forms block (the FCxx range) are optional font features and are out
  of scope for these vectors.
- **Transparent marks** (joining type T) do not break a join: the letters on either side of a mark
  join as if it were not there, and the mark keeps its place in the output.
- **Visual order** for a single line follows UAX #9 rule L2: right-to-left text is level 1,
  embedded Latin and digits are level 2, and runs are reversed from the highest level down to the
  lowest odd level.

## Scope

In scope: joining across ZWNJ and ZWJ, lam-alef formation, tatweel, alef maksura versus yeh, hamza
forms, the Arabic-Indic digit boundary, marks that must not break joining, and one line of bidi with
Latin and digits inside Arabic.

Out of scope: explicit bidi embedding controls, bracket pairing (rule N0), multiple paragraphs,
contextual forms beyond the presentation forms block, and the optional FCxx ligatures.

## License

MIT. The vectors are facts about the Unicode Standard; the runner and adapters are ours.

# Bidi conformance

Unicode's own conformance file for UAX #9, run against real implementations.

```sh
python3 bidi/run_conformance.py             # write bidi/RESULTS.md
python3 bidi/run_conformance.py --check     # fail if RESULTS.md is stale
python3 bidi/run_conformance.py --limit 500 # quick pass
```

The first run downloads `BidiCharacterTest.txt` from the UCD into `bidi/.cache/`. The file's own
version and date are recorded in the results, because a conformance number without the file it was
measured against cannot be checked.

Cases used: every line with an explicit paragraph direction, no characters removed by rule X9, and
no supplementary-plane characters. The expected values are the file's, never ours.

## Two tables, not one

`bidi/RESULTS.md` has a table for engines measured on resolved levels and a separate table for
engines measured on visual order, because those are different measurements. A number from one does
not belong in a sentence about the other. An engine that exposes no levels (python-bidi's Rust path,
for one) goes in the second table rather than being left out.

## Engines

An engine is a command that reads `rtl|ltr <hex code points>` lines on stdin and writes, per line,
either the resolved embedding levels or the visual order, whichever its entry in `ENGINES` declares.
`--version` is called once per engine so the table can name the exact path measured.

`engines/` holds four: ICU through ctypes against the system library, bidi-js, and both paths of
python-bidi. The two python-bidi paths are listed separately on purpose: the Python one and the Rust
one behave differently, and a citation that names the wrong one is worse than no citation.

An engine that cannot run is listed under "Not run" with the reason it gave. Nothing is dropped
silently and nothing untested is counted as a pass.

## What this is not

It is not a verdict. A mismatch is a disagreement with the conformance file: some are deliberate
deviations, some are version lag, some are real defects. The table says which path was measured and
how many cases disagreed; deciding what that means for a given library is the reader's call.

# Unicode data files

The two files the kit measures against, committed so a run in CI uses exactly the data
a run on a laptop uses, and so a check never goes red because unicode.org was
unreachable.

| file | what it is |
| --- | --- |
| `UnicodeData.txt` | the UCD character database: bidi class, combining marks, decompositions |
| `extracted/DerivedJoiningType.txt` | the derived joining-type table the shaper's expected values depend on |

## Version

**Unicode 18.0.0.** `DerivedJoiningType.txt` states it in its own header
(`# DerivedJoiningType-18.0.0.txt`, dated 2026-06-29). `UnicodeData.txt` carries no
version line of its own; it was fetched from the same release directory on the same
run. `vectors/vectors.json` records `"unicode_version": "18.0.0"`, and the page prints
that version. If these files change, that field changes with them.

## Where they came from

- https://www.unicode.org/Public/18.0.0/ucd/UnicodeData.txt
- https://www.unicode.org/Public/18.0.0/ucd/extracted/DerivedJoiningType.txt

## Refreshing them

`tools/refresh-ucd.sh [version]` downloads both files for a version, with `curl -f` so
a bad URL fails the script instead of writing an error page into the file the next run
would measure against. Refreshing is a deliberate act, not a scheduled one:

1. run `tools/refresh-ucd.sh 19.0.0` (or whatever the new version is),
2. read the header of `ucd/extracted/DerivedJoiningType.txt` to confirm what arrived,
3. update the version above and `unicode_version` in `vectors/vectors.json`,
4. regenerate the tables with `python3 tools/results.py` and rebuild the page,
5. commit all of it together.

`.github/workflows/refresh-ucd.yml` runs the same script by hand from the Actions tab
and commits the two files, for when no checkout is to hand. Every other workflow reads
these files from the tree and never touches the network for them.

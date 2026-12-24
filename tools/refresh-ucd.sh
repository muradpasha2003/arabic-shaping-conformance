#!/bin/sh
# Download the Unicode data files the kit measures against, into ucd/.
#
#     tools/refresh-ucd.sh            # the version recorded in ucd/README.md
#     tools/refresh-ucd.sh 19.0.0     # a specific version
#
# -f, so a 404 fails here instead of writing an error page into the file that the next
# run would then measure against.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
VERSION=${1:-18.0.0}
BASE="https://www.unicode.org/Public/${VERSION}/ucd"

mkdir -p "$ROOT/ucd/extracted"
curl -fsSL -o "$ROOT/ucd/UnicodeData.txt" "${BASE}/UnicodeData.txt"
curl -fsSL -o "$ROOT/ucd/extracted/DerivedJoiningType.txt" "${BASE}/extracted/DerivedJoiningType.txt"

echo "ucd/ now holds Unicode ${VERSION}"
echo "next: check the header of ucd/extracted/DerivedJoiningType.txt, then update the"
echo "version in ucd/README.md and unicode_version in vectors/vectors.json, and"
echo "regenerate the tables with python3 tools/results.py"

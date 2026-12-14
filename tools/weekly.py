#!/usr/bin/env python3
"""weekly.py - test every library we track against the vectors, at whatever
version is published today, and record what came back.

    python3 tools/weekly.py            # measure, append to results/weekly.jsonl, rewrite results/WEEKLY.md
    python3 tools/weekly.py --check    # exit 1 if WEEKLY.md does not match the history
    python3 tools/weekly.py --dry-run  # measure and print, write nothing

Nothing here is pinned. Each library is resolved from its registry, installed
into its own directory, and run through the same `run.mjs` the rest of the kit
uses, so a row is always a version, a command and a date.

Two kinds of trouble are kept apart on purpose:

  not_tested  the library could not be resolved, installed or downloaded. The
              row says so, with the reason, and the run still succeeds: a
              dashboard that cannot check something must say that, not drop it.
  error       the vectors ran and the runner failed. That is a bug in this
              script or in an adapter, the number is unknown, and the run exits
              non-zero rather than publish anything.

    GITHUB_TOKEN is not needed; the workflow commits the results itself.
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HISTORY = os.path.join(ROOT, "results", "weekly.jsonl")
CENSUS = os.path.join(ROOT, "results", "census.json")
WEEKLY = os.path.join(ROOT, "results", "WEEKLY.md")
HARF_REPO = "https://github.com/muradpasha2003/harf"
NPM = "https://registry.npmjs.org/{}/latest"
PYPI = "https://pypi.org/pypi/{}/json"

# ---------------------------------------------------------------- tracked set
#
# Every entry is a library we can run headlessly today. "source" says where the
# current version comes from; "package" is the registry name, which is not
# always the project's name (Javascript-Arabic-Reshaper is arabic-reshaper on
# npm). Adding one is a new entry plus a few lines of glue in the adapter
# templates below, and the run either measures it or says why not.

TRACKED = [
    {"id": "harf", "kind": "shaping", "source": "git", "repo": HARF_REPO,
     "homepage": HARF_REPO},
    {"id": "naqqash", "kind": "shaping", "source": "npm", "package": "naqqash",
     "homepage": "https://www.npmjs.com/package/naqqash"},
    {"id": "arabic-persian-reshaper", "kind": "shaping", "source": "npm",
     "package": "arabic-persian-reshaper",
     "homepage": "https://www.npmjs.com/package/arabic-persian-reshaper"},
    {"id": "Javascript-Arabic-Reshaper", "kind": "shaping", "source": "npm",
     "package": "arabic-reshaper",
     "homepage": "https://github.com/louy/Javascript-Arabic-Reshaper"},
    {"id": "arabic-reshaper", "kind": "shaping", "source": "pypi",
     "package": "arabic-reshaper",
     "homepage": "https://pypi.org/project/arabic-reshaper/"},
    {"id": "bidi-js", "kind": "bidi", "source": "npm", "package": "bidi-js",
     "homepage": "https://www.npmjs.com/package/bidi-js"},
    {"id": "python-bidi", "kind": "bidi", "source": "pypi", "package": "python-bidi",
     "homepage": "https://pypi.org/project/python-bidi/"},
    {"id": "ICU", "kind": "bidi", "source": "system",
     "homepage": "https://icu.unicode.org/"},
]

JS_ADAPTER = {
    "naqqash": "import { shapeArabicText } from 'naqqash';\n"
               "serve({ shape: (t) => shapeArabicText(t), render: null, version: LIB_VERSION });\n",
    "arabic-persian-reshaper": "import pkg from 'arabic-persian-reshaper';\n"
                               "serve({ shape: (t) => pkg.ArabicShaper.convertArabic(t), render: null, version: LIB_VERSION });\n",
    "Javascript-Arabic-Reshaper": "import pkg from 'arabic-reshaper';\n"
                       "serve({ shape: (t) => pkg.convertArabic(t), render: null, version: LIB_VERSION });\n",
}

PY_ADAPTER = {
    "arabic-reshaper": """import sys
import arabic_reshaper
RESHAPER = arabic_reshaper.ArabicReshaper(configuration={"delete_harakat": False, "support_ligatures": True})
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
""",
}


# ---------------------------------------------------------------- utilities

def shell(cmd, cwd=None, timeout=900):
    p = subprocess.run(cmd, shell=True, cwd=cwd, capture_output=True, text=True, timeout=timeout)
    return p.stdout.strip(), p.stderr.strip(), p.returncode


def get_json(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": "arabic-shaping-conformance-weekly"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def today():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


class NotTested(Exception):
    """The library could not be resolved, installed or downloaded."""


class RunFailed(Exception):
    """The vectors ran and the runner did not come back with a number."""


# ---------------------------------------------------------------- per source

def resolve(entry, workdir):
    """Return (version, how_to_run_it). Raises NotTested with the reason."""
    src = entry["source"]
    if src == "npm":
        try:
            meta = get_json(NPM.format(entry["package"]))
            version = meta["version"]
        except Exception as exc:
            raise NotTested(f"could not read the current version from npm: {exc}")
        prefix = os.path.join(workdir, "npm")
        os.makedirs(prefix, exist_ok=True)
        with open(os.path.join(prefix, "package.json"), "w") as f:
            json.dump({"private": True, "type": "module"}, f)
        out, err, code = shell(
            f"npm install --prefix {prefix} --no-audit --no-fund --loglevel=error "
            f"{entry['package']}@{version}", timeout=600)
        if code != 0:
            raise NotTested(f"npm install {entry['package']}@{version} failed: {(err or out).splitlines()[-1] if (err or out) else 'no output'}")
        return version, {"npm_prefix": prefix}

    if src == "pypi":
        try:
            meta = get_json(PYPI.format(entry["package"]))
            version = meta["info"]["version"]
        except Exception as exc:
            raise NotTested(f"could not read the current version from PyPI: {exc}")
        target = os.path.join(workdir, "py")
        os.makedirs(target, exist_ok=True)
        out, err, code = shell(
            f"pip install --quiet --no-compile --target {target} "
            f"{entry['package']}=={version}", timeout=600)
        if code != 0:
            raise NotTested(f"pip install {entry['package']}=={version} failed: {(err or out).splitlines()[-1] if (err or out) else 'no output'}")
        return version, {"py_target": target}

    if src == "git":
        clone = os.path.join(workdir, "git")
        out, err, code = shell(f"git clone --depth 1 {entry['repo']} {clone}", timeout=600)
        if code != 0:
            raise NotTested(f"git clone {entry['repo']} failed: {(err or out).splitlines()[-1] if (err or out) else 'no output'}")
        out, _, _ = shell("git rev-parse --short HEAD", cwd=clone)
        version = out or "unknown commit"
        return version, {"git_clone": clone}

    if src == "system":
        # ICU is measured by bidi/run_conformance.py through the installed
        # libicu; its version comes from the engine itself.
        return "system", {}

    raise NotTested(f"unknown source {src}")


def shape_command(entry, how, version):
    """Write the adapter for one library and return the command run.mjs should run."""
    if entry["source"] == "npm":
        adapter = os.path.join(how["npm_prefix"], "adapter.mjs")
        serve = os.path.join(ROOT, "adapters", "js", "stdin-adapter.mjs")
        body = JS_ADAPTER[entry["id"]]
        with open(adapter, "w") as f:
            f.write(f"import {{ serve }} from {json.dumps(serve)};\n")
            f.write("const LIB_VERSION = %s;\n" % json.dumps(f"{entry['id']} {version}"))
            f.write(body)
        return f"node {adapter}"

    if entry["source"] == "pypi":
        adapter = os.path.join(how["py_target"], "adapter.py")
        with open(adapter, "w") as f:
            f.write("import sys\nsys.path.insert(0, %r)\n" % how["py_target"])
            f.write(PY_ADAPTER[entry["id"]])
        return f"python3 {adapter}"

    if entry["source"] == "git":
        clone = how["git_clone"]
        exe = os.path.join(how["git_clone"], "harf_adapter")
        out, err, code = shell(
            f"cc -std=c99 -O2 -I{clone}/src -o {exe} "
            f"{ROOT}/adapters/harf/harf_adapter.c {clone}/src/harf.c {clone}/src/harf_tables.c")
        if code != 0:
            raise NotTested(f"could not build harf: {(err or out).splitlines()[-1] if (err or out) else 'no output'}")
        return exe

    raise NotTested("no adapter for this source")


def run_vectors(command):
    out, err, code = shell(f'node run.mjs --adapter "{command}" --json', cwd=ROOT, timeout=900)
    if not out:
        raise RunFailed(f"the runner produced nothing (exit {code}): {(err or '').splitlines()[:1]}")
    try:
        data = json.loads(out)
    except json.JSONDecodeError:
        raise RunFailed("the runner did not return JSON")
    return {
        "pass": data["pass"],
        "fail": data["fail"],
        "unsupported": data["unsupported"],
        "disputed": data.get("disputed_miss", data.get("disputed", 0)),
        "total": data.get("total", len(json.load(open(os.path.join(ROOT, "vectors", "vectors.json")))["vectors"])),
    }


def run_bidi(workdir):
    """The bidi engines are measured on Unicode's own conformance file.

    bidi/run_conformance.py already does that and regenerates bidi/RESULTS.md;
    this reads the numbers back out of the file it just wrote, so the weekly
    record and the published table cannot disagree.
    """
    # bidi-js and python-bidi have to be installed at their current versions
    # first, or the runner measures whatever happens to be around.
    versions = {}
    for entry in [e for e in TRACKED if e["kind"] == "bidi" and e["source"] in ("npm", "pypi")]:
        try:
            if entry["source"] == "npm":
                versions[entry["id"]] = get_json(NPM.format(entry["package"]))["version"]
                shell(f"npm install --prefix {ROOT} --no-save --no-package-lock --no-audit "
                      f"--no-fund --loglevel=error {entry['package']}@{versions[entry['id']]}", timeout=600)
            else:
                versions[entry["id"]] = get_json(PYPI.format(entry["package"]))["info"]["version"]
                shell(f"pip install --quiet --upgrade {entry['package']}=={versions[entry['id']]}", timeout=600)
        except Exception as exc:
            raise NotTested(f"{entry['id']}: {exc}")

    out, err, code = shell("python3 bidi/run_conformance.py", cwd=ROOT, timeout=1800)
    if code != 0:
        raise RunFailed(f"bidi/run_conformance.py failed: {(err or out).splitlines()[-1] if (err or out) else 'no output'}")

    md = open(os.path.join(ROOT, "bidi", "RESULTS.md"), encoding="utf-8").read()
    cases = int(re.search(r"(\d+) cases", md).group(1)) if re.search(r"(\d+) cases", md) else None
    rows = []
    section = None
    for line in md.splitlines():
        if line.startswith("## "):
            section = line[3:].strip()
        if not line.startswith("|") or line.startswith("| ---") or "Implementation" in line:
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        if len(cells) < 4:
            continue
        name = cells[0]
        mismatch = cells[2]
        m = re.match(r"(\d+)\s*/\s*(\d+)", mismatch)
        if not m:
            continue
        rows.append({
            "library": name,
            "version": cells[1].strip("`"),
            "mismatches": int(m.group(1)),
            "cases": int(m.group(2)),
            "basis": section,
            "command": "python3 bidi/run_conformance.py",
        })
    return rows, cases, versions


# ---------------------------------------------------------------- the run

def measure(date, only="all"):
    records = []
    bidi_rows = None
    for entry in TRACKED:
        if entry["kind"] != "shaping" or only == "bidi":
            continue
        workdir = tempfile.mkdtemp(prefix=f"weekly-{entry['id']}-")
        try:
            version, how = resolve(entry, workdir)
            command = shape_command(entry, how, version)
            counts = run_vectors(command)
            command = portable(command, workdir)
            records.append({
                "date": date, "kind": "shaping", "library": entry["id"],
                "version": version, "command": command, "status": "tested",
                "homepage": entry.get("homepage"), **counts,
            })
        except NotTested as exc:
            records.append({"date": date, "kind": "shaping", "library": entry["id"],
                            "status": "not_tested", "reason": str(exc),
                            "homepage": entry.get("homepage")})
        except RunFailed as exc:
            records.append({"date": date, "kind": "shaping", "library": entry["id"],
                            "status": "error", "reason": str(exc),
                            "homepage": entry.get("homepage")})
        finally:
            shutil.rmtree(workdir, ignore_errors=True)

    if only == "shaping":
        return records

    workdir = tempfile.mkdtemp(prefix="weekly-bidi-")
    try:
        bidi_rows, cases, versions = run_bidi(workdir)
        for row in bidi_rows:
            records.append({
                "date": date, "kind": "bidi", "library": row["library"],
                "version": row["version"], "command": row["command"], "status": "tested",
                "cases": row["cases"], "mismatches": row["mismatches"], "basis": row["basis"],
            })
    except NotTested as exc:
        for entry in [e for e in TRACKED if e["kind"] == "bidi"]:
            records.append({"date": date, "kind": "bidi", "library": entry["id"],
                            "status": "not_tested", "reason": str(exc),
                            "homepage": entry.get("homepage")})
    except RunFailed as exc:
        for entry in [e for e in TRACKED if e["kind"] == "bidi"]:
            records.append({"date": date, "kind": "bidi", "library": entry["id"],
                            "status": "error", "reason": str(exc),
                            "homepage": entry.get("homepage")})
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    return records


def install_candidate(c, workdir):
    """Install one census candidate into its own directory. Returns (version, command, entry)."""
    if c["registry"] == "npm":
        prefix = os.path.join(workdir, "npm")
        os.makedirs(prefix, exist_ok=True)
        with open(os.path.join(prefix, "package.json"), "w") as f:
            json.dump({"private": True, "type": "module"}, f)
        out, err, code = shell(f"npm install --prefix {prefix} --no-audit --no-fund --loglevel=error "
                               f"{c['name']}@{c['version']}", timeout=600)
        if code != 0:
            raise NotTested(f"npm install failed: {(err or out).splitlines()[-1] if (err or out) else 'no output'}")
        adapter = os.path.join(prefix, "auto.mjs")
        shutil.copy(os.path.join(ROOT, "adapters", "js", "auto.mjs"), adapter)
        shutil.copy(os.path.join(ROOT, "adapters", "js", "stdin-adapter.mjs"), os.path.join(prefix, "stdin-adapter.mjs"))
        with open(adapter) as f:
            body = f.read().replace("from './stdin-adapter.mjs'", "from './stdin-adapter.mjs'")
        with open(adapter, "w") as f:
            f.write(body)
        entry_out, entry_err, entry_code = shell(f"node {adapter} --entry {c['name']}", timeout=120)
        entry = entry_out.strip() if entry_code == 0 else "NONE"
        return c["version"], f"node {adapter} {c['name']}", entry

    if c["registry"] == "pypi":
        target = os.path.join(workdir, "py")
        os.makedirs(target, exist_ok=True)
        out, err, code = shell(f"pip install --quiet --no-compile --target {target} "
                               f"{c['name']}=={c['version']}", timeout=600)
        if code != 0:
            raise NotTested(f"pip install failed: {(err or out).splitlines()[-1] if (err or out) else 'no output'}")
        module = c["name"].replace("-", "_")
        adapter = os.path.join(ROOT, "adapters", "python", "auto.py")
        entry_out, _, entry_code = shell(f"PYTHONPATH={target} python3 {adapter} --entry {module}", timeout=120)
        entry = entry_out.strip() if entry_code == 0 else "NONE"
        return c["version"], f"PYTHONPATH={target} python3 {adapter} {module}", entry

    raise NotTested(f"unknown registry {c['registry']}")


def measure_census(date, limit=None, offset=0):
    """Every shaping candidate the census found, installed and run.

    A package that installs but exposes nothing that shapes a string is recorded
    as not_tested with the entry points that were tried, never as a zero score:
    a zero would say "it failed the vectors", which is a different claim.
    """
    if not os.path.exists(CENSUS):
        return []
    data = json.load(open(CENSUS, encoding="utf-8"))
    records = []
    # The libraries we configure ourselves are measured above, with the setup
    # their users would use. Measuring them again here, with whatever the
    # package exposes by default, would put two different numbers for one
    # package on one page. They are named in the census section instead.
    curated = {(e["source"], e.get("package")) for e in TRACKED if e.get("package")}
    candidates = [c for c in data["candidates"]
                  if c["bucket"] == "shaping" and (c["registry"], c["name"]) not in curated]
    if offset:
        candidates = candidates[offset:]
    if limit:
        candidates = candidates[:limit]
    for c in candidates:
        workdir = tempfile.mkdtemp(prefix="census-")
        try:
            version, command, entry = install_candidate(c, workdir)
            version = version
            if entry == "NONE":
                raise NotTested("installed, but no callable that turns two BEHs into presentation forms "
                                "(tried convertArabic, reshape, shape, shapeArabic, shapeText, and class "
                                "methods of the same names)")
            counts = run_vectors(command)
            command = portable(command, workdir)
            if counts["unsupported"] == counts["total"]:
                raise NotTested("installed, but every vector came back UNSUPPORTED")
            record = {"date": date, "kind": "shaping", "library": c["name"],
                      "registry": c["registry"], "version": version, "entry": entry,
                      "command": command, "status": "tested", "census": True,
                      "homepage": c.get("homepage") or "", **counts}
            previous = [r for r in load_history()
                        if r.get("census") and r.get("library") == c["name"] and r["date"] < date]
            if previous:
                old = previous[-1]
                changes = {}
                if old.get("entry") != entry:
                    changes["entry"] = [old.get("entry"), entry]
                if old.get("version") != version:
                    changes["version"] = [old.get("version"), version]
                if old.get("status") != "tested":
                    changes["status"] = [old.get("status"), "tested"]
                if old.get("pass") is not None and old.get("pass") != counts["pass"]:
                    changes["pass"] = [old.get("pass"), counts["pass"]]
                if changes:
                    record["changes"] = changes
            records.append(record)
        except NotTested as exc:
            records.append({"date": date, "kind": "shaping", "library": c["name"],
                            "registry": c["registry"], "version": c.get("version"),
                            "status": "not_tested", "census": True, "reason": str(exc),
                            "homepage": c.get("homepage") or ""})
        except RunFailed as exc:
            records.append({"date": date, "kind": "shaping", "library": c["name"],
                            "registry": c["registry"], "version": c.get("version"),
                            "status": "error", "census": True, "reason": str(exc),
                            "homepage": c.get("homepage") or ""})
        finally:
            shutil.rmtree(workdir, ignore_errors=True)

    # A library that was in the census last time and is not in it now must not
    # vanish: delisted, renamed, or its description stopped mentioning shaping.
    seen = {r["library"] for r in records}
    history = load_history()
    latest_before = {}
    for r in history:
        if r.get("census") and r.get("kind") == "shaping" and r["date"] < date:
            latest_before[r["library"]] = r
    for library, old in sorted(latest_before.items()):
        if library in seen:
            continue
        if any(c["name"] == library for c in candidates_all(data)):
            continue
        records.append({
            "date": date, "kind": "shaping", "library": library,
            "registry": old.get("registry"), "version": old.get("version"),
            "status": "dropped", "census": True, "last_seen": old["date"],
            "reason": ("was in the census on " + old["date"] + " and did not appear in this run's "
                       "discovery: delisted, renamed, or its description no longer mentions shaping"),
            "homepage": old.get("homepage") or "",
        })
    return records


def portable(command, workdir):
    """The recorded command should read the same for anyone: the install directory
    and the checkout path are per-machine, the package and version are not."""
    command = command.replace(workdir, "<install-dir>")
    return command.replace(ROOT + os.sep, "<repo>/")


def candidates_all(data):
    return [c for c in data["candidates"] if c["bucket"] == "shaping"]


def load_history():
    if not os.path.exists(HISTORY):
        return []
    rows = []
    with open(HISTORY, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def append_history(records):
    rows = [r for r in load_history()
            if not any(r["date"] == n["date"] and r["kind"] == n["kind"] and r["library"] == n["library"]
                       for n in records)]
    rows.extend(records)
    rows.sort(key=lambda r: (r["date"], r["kind"], r["library"]))
    with open(HISTORY, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n")
    return rows


def previous(rows, record):
    """The last tested number for this library before the record's date."""
    older = [r for r in rows
             if r["kind"] == record["kind"] and r["library"] == record["library"]
             and r["date"] < record["date"] and r.get("status") == "tested"]
    return older[-1] if older else None


def movement(record, prev):
    if record.get("status") != "tested":
        return "&mdash;"
    if not prev:
        return "first record"
    if record["kind"] == "shaping":
        d = record["pass"] - prev["pass"]
        if d == 0:
            return "no change"
        return f"{'+' if d > 0 else ''}{d} pass"
    d = prev["mismatches"] - record["mismatches"]
    if d == 0:
        return "no change"
    return f"{'+' if d > 0 else ''}{d} fewer mismatches"


def render(rows):
    """WEEKLY.md, generated from the history and never edited by hand."""
    dates = sorted({r["date"] for r in rows})
    latest = dates[-1] if dates else None
    current = [r for r in rows if r["date"] == latest]
    out = []
    out.append("<!-- generated by tools/weekly.py; do not edit by hand -->")
    out.append("# Weekly conformance")
    out.append("")
    out.append(f"Measured {latest or 'never'}. Every row was produced by `python3 tools/weekly.py` in a "
               "scheduled GitHub Actions run, at whatever version the registry was serving that day, "
               "against the vectors in `vectors/vectors.json`.")
    out.append("")
    out.append("A pass here means the vectors passed, nothing more. They cover joining, ligatures, marks, "
               "tatweel, alef maksura, hamza forms, the Arabic-Indic digit boundary and one line of bidi; "
               "they do not cover bracket pairing, explicit embedding controls, multiple paragraphs, or "
               "contextual forms outside the presentation forms block. See README.md.")
    out.append("")
    # What moved since the last run, including anything that dropped out of the
    # census. A package that disappears is a change, not an absence.
    changes = []
    for r in sorted([c for c in current if c.get("census")], key=lambda r: r["library"].lower()):
        prev = previous(rows, r)
        if r.get("status") == "dropped":
            changes.append(f"**{r['library']}** was in the census on {prev['date'] if prev else 'an earlier run'} "
                           f"and did not appear in this run: {(r.get('reason') or '').split(': ', 1)[-1]}.")
            continue
        if r.get("status") == "not_tested" and prev:
            changes.append(f"**{r['library']}** was measured on {prev['date']} and could not be this time: "
                           f"{r.get('reason')}.")
            continue
        if r.get("status") != "tested":
            continue
        if r.get("changes"):
            bits = []
            if "version" in r["changes"]:
                bits.append(f"version {r['changes']['version'][0]} to {r['changes']['version'][1]}")
            if "entry" in r["changes"]:
                bits.append(f"entry point `{r['changes']['entry'][0]}` to `{r['changes']['entry'][1]}`")
            if "pass" in r["changes"]:
                bits.append(f"{r['changes']['pass'][0]} to {r['changes']['pass'][1]} passing")
            if "status" in r["changes"]:
                bits.append(f"was {r['changes']['status'][0]}, now measured")
            changes.append(f"**{r['library']}**: " + ", ".join(bits) + ".")
    out.append("## Changed since the last run")
    out.append("")
    if changes:
        out.extend(f"- {c}" for c in changes)
    else:
        out.append("Nothing changed in the census: no version moved, no entry point moved, and nothing "
                   "left the set. The first run after a change is what will say so.")
    out.append("")
    out.append("## Shaping vectors")
    out.append("")
    out.append("| Library | Version | Pass | Fail | Unsupported | Moved since the last run | Tested |")
    out.append("| --- | --- | --- | --- | --- | --- | --- |")
    for r in sorted([c for c in current if c["kind"] == "shaping" and not c.get("census")], key=lambda r: r["library"]):
        if r.get("status") == "tested":
            out.append(f"| {r['library']} | `{r['version']}` | {r['pass']}/{r['total']} | {r['fail']} | "
                       f"{r['unsupported']} | {movement(r, previous(rows, r))} | {r['date']} |")
        else:
            why = (r.get("reason") or "").replace("|", "\\|")
            label = "not tested this week" if r.get("status") == "not_tested" else "run failed"
            out.append(f"| {r['library']} | &mdash; | {label} | &mdash; | &mdash; | &mdash; | {r['date']} |")
            out.append(f"| | | _{why}_ | | | | |")
    out.append("")
    out.append("## Census: every package that claims to shape Arabic text")
    out.append("")
    census = [r for r in current if r.get("census")]
    tested = [r for r in census if r.get("status") == "tested"]
    out.append(f"Discovered on {latest or 'never'} by searching npm (8 queries) and the PyPI index, then kept if the "
               "package's own description mentions Arabic script and shaping. The terms are in "
               "`results/census.json` with every candidate and the reason it is in its bucket, including the "
               "ones excluded as namesakes. Each package below was installed at its published version and run "
               "against the same 37 vectors through the entry point named in the row.")
    out.append("")
    out.append("The seven libraries we configure ourselves are measured above with the setup their users would "
               "use, and are not repeated here: running them again with whatever the package exposes by default "
               "would put two different numbers for one package on one page.")
    out.append("")
    if tested:
        out.append("| Package | Registry | Version | Entry point called | Pass | Fail | Unsupported | Tested |")
        out.append("| --- | --- | --- | --- | --- | --- | --- | --- |")
        for r in sorted(tested, key=lambda r: (-r["pass"], r["library"].lower())):
            out.append(f"| {r['library']} | {r.get('registry','')} | `{r['version']}` | `{r.get('entry','')}` | "
                       f"{r['pass']}/{r['total']} | {r['fail']} | {r['unsupported']} | {r['date']} |")
        out.append("")
    untested = [r for r in census if r.get("status") not in ("tested", "dropped")]
    dropped = [r for r in census if r.get("status") == "dropped"]
    if untested:
        out.append("### Installed but not measured")
        out.append("")
        out.append("These packages claim to shape Arabic text and could not be run against the vectors. They are "
                   "not zero scores: nothing was measured. The reason is what the run found.")
        out.append("")
        out.append("| Package | Registry | What happened |")
        out.append("| --- | --- | --- |")
        for r in sorted(untested, key=lambda r: r["library"].lower()):
            reason = (r.get("reason") or "").replace("|", "\\|")
            out.append("| %s | %s | %s |" % (r["library"], r.get("registry", ""), reason))
        out.append("")
    if dropped:
        out.append("### No longer in the census")
        out.append("")
        out.append("These were measured on an earlier run and did not appear in this one. They stay on the page so "
                   "that a package leaving the set is visible as a change.")
        out.append("")
        out.append("| Package | Registry | Last seen | Why it is gone |")
        out.append("| --- | --- | --- | --- |")
        for r in sorted(dropped, key=lambda r: r["library"].lower()):
            prev = previous(rows, r)
            out.append("| %s | %s | %s | %s |" % (r["library"], r.get("registry", ""),
                                                  prev["date"] if prev else "", r.get("reason", "")))
        out.append("")
    bidi_census = [c for c in json.load(open(CENSUS, encoding="utf-8"))["candidates"] if c["bucket"] == "bidi"]
    if bidi_census:
        out.append("### Bidi packages: not measured by these vectors")
        out.append("")
        out.append("The 37 vectors test shaping, and four of them test one line of ordering. They cannot measure a "
                   "bidi engine, which is what these packages claim to be. Bidi is measured separately, against "
                   "Unicode's own conformance file, in the table above and in [`bidi/RESULTS.md`](../bidi/RESULTS.md). "
                   "Listing them here is the honest alternative to dropping them or scoring them zero.")
        out.append("")
        out.append("| Package | Registry | Claim |")
        out.append("| --- | --- | --- |")
        for c in sorted(bidi_census, key=lambda c: c["name"].lower()):
            claim = (c.get("summary") or "").replace("|", "\\|")[:120]
            out.append("| %s | %s | %s |" % (c["name"], c["registry"], claim))
        out.append("")
    out.append("## Bidi conformance file")
    out.append("")
    out.append("Unicode's own BidiCharacterTest, every case with an explicit paragraph direction. The two "
               "tables in `bidi/RESULTS.md` are not comparable with each other: one measures resolved "
               "embedding levels, the other visual order, and an engine that exposes no levels can only be "
               "measured on order. The basis is named in the row.")
    out.append("")
    out.append("| Engine | Version | Basis | Mismatches | Cases | Moved since the last run | Tested |")
    out.append("| --- | --- | --- | --- | --- | --- | --- |")
    for r in sorted([c for c in current if c["kind"] == "bidi"], key=lambda r: r["library"]):
        if r.get("status") == "tested":
            out.append(f"| {r['library']} | `{r['version']}` | {r.get('basis') or '&mdash;'} | "
                       f"{r['mismatches']} | {r['cases']} | {movement(r, previous(rows, r))} | {r['date']} |")
        else:
            why = (r.get("reason") or "").replace("|", "\\|")
            label = "not tested this week" if r.get("status") == "not_tested" else "run failed"
            out.append(f"| {r['library']} | &mdash; | &mdash; | {label} | &mdash; | &mdash; | {r['date']} |")
            out.append(f"| | | | _{why}_ | | | |")
    out.append("")
    out.append("## History")
    out.append("")
    for kind, heading in (("shaping", "Shaping vectors"), ("bidi", "Bidi conformance file")):
        libs = sorted({r["library"] for r in rows
                       if r["kind"] == kind and (not r.get("census") or r.get("status") == "tested")})
        if not libs:
            continue
        out.append(f"### {heading}")
        out.append("")
        out.append("| Library | " + " | ".join(dates) + " |")
        out.append("| --- | " + " | ".join("---" for _ in dates) + " |")
        for lib in libs:
            cells = []
            for d in dates:
                hit = next((r for r in rows if r["date"] == d and r["kind"] == kind and r["library"] == lib), None)
                if hit is None:
                    cells.append("")
                elif hit.get("status") == "dropped":
                    cells.append("gone")
                elif hit.get("status") != "tested":
                    cells.append("not tested")
                elif kind == "shaping":
                    cells.append(f"{hit['pass']}/{hit['total']}")
                else:
                    cells.append(f"{hit['mismatches']} mismatches")
            out.append(f"| {lib} | " + " | ".join(cells) + " |")
        out.append("")
    out.append("## The commands")
    out.append("")
    out.append("Each row's command is recorded with it in `results/weekly.jsonl`. The shaping rows are run by")
    out.append("`node run.mjs --adapter \"<command>\"`, and the bidi rows by `python3 bidi/run_conformance.py`,")
    out.append("which is the same runner the rest of the kit uses.")
    out.append("")
    return "\n".join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="fail if WEEKLY.md does not match the history")
    ap.add_argument("--dry-run", action="store_true", help="measure and print, write nothing")
    ap.add_argument("--render", action="store_true", help="rewrite WEEKLY.md from the history, measuring nothing")
    ap.add_argument("--date", default=today(), help="date to record (default: today, UTC)")
    ap.add_argument("--census", action="store_true",
                    help="also run every shaping package the census found")
    ap.add_argument("--census-limit", type=int, default=None,
                    help="stop after N census candidates (for debugging; the scheduled run does all)")
    ap.add_argument("--census-offset", type=int, default=0,
                    help="skip the first N census candidates (used to run the census in chunks)")
    ap.add_argument("--only", choices=["all", "shaping", "bidi", "census"], default="all",
                    help="measure one half only (for debugging; the scheduled run does all)")
    args = ap.parse_args()

    if args.check:
        rows = load_history()
        expected = render(rows)
        actual = open(WEEKLY, encoding="utf-8").read() if os.path.exists(WEEKLY) else ""
        if expected.strip() != actual.strip():
            print("results/WEEKLY.md does not match the history; run: python3 tools/weekly.py")
            return 1
        print("results/WEEKLY.md is up to date")
        return 0

    if args.render:
        rows = load_history()
        with open(WEEKLY, "w", encoding="utf-8") as f:
            f.write(render(rows))
        print(f"rewrote results/WEEKLY.md from {len(rows)} records")
        return 0

    records = []
    if args.only in ("all", "shaping", "bidi"):
        records += measure(args.date, args.only)
    if args.census or args.only == "census":
        records += measure_census(args.date, args.census_limit, args.census_offset)
    for r in records:
        if r.get("status") == "tested" and r["kind"] == "shaping":
            print(f"  {r['library']:<28} {r['version']:<18} {r['pass']}/{r['total']} pass, "
                  f"{r['fail']} fail, {r['unsupported']} unsupported")
        elif r.get("status") == "tested":
            print(f"  {r['library']:<28} {r['version']:<18} {r['mismatches']} mismatches of {r['cases']}")
        else:
            print(f"  {r['library']:<28} {r['status']}: {r.get('reason')}")

    if args.dry_run:
        return 0

    rows = append_history(records)
    with open(WEEKLY, "w", encoding="utf-8") as f:
        f.write(render(rows))
    print(f"\nwrote results/weekly.jsonl ({len(rows)} records) and results/WEEKLY.md")

    broken = [r for r in records if r.get("status") == "error"]
    if broken:
        print("\nthe vectors ran and the runner failed for: " +
              ", ".join(r["library"] for r in broken) + " - not publishing a number for those")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

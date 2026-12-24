# The site

One page that runs the kit in a visitor's browser: type Arabic, see the code points each
implementation returns, next to the answer it should have returned.

```sh
npm install                 # esbuild and the four JavaScript libraries
node build.mjs              # writes dist/
python3 -m http.server --directory dist 8080
```

`build.mjs` needs two things outside this directory:

- `../harf` (or `--harf DIR`), the harf sources, which it compiles to WebAssembly with `zig cc`
  (`--zig PATH` if zig is not on `PATH`; built with 0.17.1)
- a Unicode data directory holding `UnicodeData.txt` and `extracted/DerivedJoiningType.txt`
  (`--ucd DIR`, default `../ucd`). The kit's `.gitignore` already ignores `ucd/`:

  ```sh
  mkdir -p ucd && cd ucd
  curl -O https://www.unicode.org/Public/UCD/latest/ucd/UnicodeData.txt
  mkdir -p extracted && curl -o extracted/DerivedJoiningType.txt \
    https://www.unicode.org/Public/UCD/latest/ucd/extracted/DerivedJoiningType.txt
  ```

The build fails rather than shipping a wrong page: if the page's port of `tools/reference.py`
does not reproduce every `expected` value in `vectors/vectors.json`, or if the WebAssembly build
fails, or if `npm install` has not run.

## Where the numbers come from

| on the page | source |
| --- | --- |
| shaping results table | `RESULTS.md`, parsed at build time |
| bidi results tables | `bidi/RESULTS.md`, parsed at build time |
| in scope / out of scope | the `### Scope` paragraphs of `README.md` |
| vector pass counts in a row | those vectors, run in the visitor's browser on load |
| the "Unicode derivation" row | `tools/reference.py`, ported to `src/reference.js`, checked against every vector in `vectors/vectors.json` at build time |
| the harf row | the C sources compiled to WebAssembly during the build |
| Python rows | `tools/record_python.py`, which runs `arabic-reshaper` and `python-bidi` once per seeded example |
| the ordering reference | bidi-js, the engine `bidi/RESULTS.md` records as passing all 91,610 cases of Unicode's conformance file |

Nothing is typed in by hand and nothing is fetched at runtime from another host.

## Deploying

The output in `dist/` is plain static files with relative paths, so it works at a domain root or
in a subdirectory. Two free routes, both static:

**GitHub Pages**, from the `pages` workflow. The repository is public, Pages is free for public
repositories, and deploying needs no new account: `pages.yml` uploads `site/dist` and deploys it
whenever `site/dist` changes on `main`. The repository's Pages source is set to "GitHub Actions",
so there is no branch to push to:

```sh
node build.mjs
git add site/dist && git commit -m "Build the site"
git push
```

The URL is then `https://muradpasha2003.github.io/arabic-shaping-conformance/`, which is a
subdirectory, so every path in `dist/` stays relative.

**Cloudflare Pages**, by direct upload, which needs an API token for the account:

```sh
npx wrangler pages deploy dist --project-name arabic-shaping-conformance
```

The page is deliberately one HTML file plus a handful of local assets: no analytics, no
third-party requests, no fonts from anywhere but the visitor's device. Keep it that way; the
project's claim is that it tells the truth about text.

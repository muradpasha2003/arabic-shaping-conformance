# Convenience targets. The real work is in run.mjs and tools/reference.py.
#
#   make check    derive every expected value from the UCD again
#   make harf     build the harf adapter (HARF_DIR=/path/to/harf)
#   make test     run the vectors against every adapter that built
#   make bidi     run the UAX #9 conformance file and regenerate bidi/RESULTS.md
#   make results  regenerate RESULTS.md from real runs
#   make check-results  fail if RESULTS.md is out of date
#   make site     build the site in site/dist (needs npm install in site/ and zig)

HARF_DIR ?= ../harf

check:
	python3 tools/reference.py --check-vectors

harf:
	$(MAKE) -C adapters/harf HARF_DIR=$(HARF_DIR)

test:
	@if [ -x adapters/harf/harf_adapter ]; then \
		node run.mjs --adapter "adapters/harf/harf_adapter"; \
	else \
		echo "harf adapter not built; run: make harf HARF_DIR=/path/to/harf"; \
	fi
	@if python3 -c "import arabic_reshaper" 2>/dev/null; then \
		node run.mjs --adapter "python3 adapters/arabic_reshaper/adapter.py"; \
	else \
		echo "arabic-reshaper not installed; run: pip install arabic-reshaper python-bidi"; \
	fi

results:
	python3 tools/results.py

check-results:
	python3 tools/results.py --check

bidi:
	python3 bidi/run_conformance.py

check-bidi:
	python3 bidi/run_conformance.py --check

site:
	cd site && node build.mjs

clean:
	$(MAKE) -C adapters/harf clean

.PHONY: check harf test results check-results bidi check-bidi site clean

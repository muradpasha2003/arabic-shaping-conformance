# Convenience targets. The real work is in run.mjs and tools/reference.py.
#
#   make check    derive every expected value from the UCD again
#   make harf     build the harf adapter (HARF_DIR=/path/to/harf)
#   make test     run the vectors against every adapter that built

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

clean:
	$(MAKE) -C adapters/harf clean

.PHONY: check harf test clean

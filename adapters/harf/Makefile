# Build the harf adapter against a harf checkout.
#
#   make HARF_DIR=/path/to/harf
#
# HARF_DIR must contain src/harf.c, src/harf_tables.c and src/harf.h.

HARF_DIR ?= ../../harf
CC ?= cc
CFLAGS ?= -std=c99 -O2 -Wall -Wextra -I$(HARF_DIR)/src

harf_adapter: harf_adapter.c $(HARF_DIR)/src/harf.c $(HARF_DIR)/src/harf_tables.c
	$(CC) $(CFLAGS) -o $@ harf_adapter.c $(HARF_DIR)/src/harf.c $(HARF_DIR)/src/harf_tables.c

clean:
	rm -f harf_adapter

.PHONY: clean

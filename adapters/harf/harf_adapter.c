/* harf_adapter.c - conformance adapter for harf (https://github.com/muradpasha2003/harf)
 *
 * Reads "<mode> <hex code point>..." lines on stdin, writes one line per input
 * with the shaped (or shaped and reordered) code points as hex.
 *
 * Build:
 *   make HARF_DIR=/path/to/harf
 * which produces ./harf_adapter here.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "harf.h"

#define MAX_CP 256

/* Split one line into whitespace-separated tokens, in place. Returns the
 * number of tokens; tokens point into the buffer. */
static size_t tokenize(char *line, char **tokens, size_t cap) {
    size_t n = 0;
    char *p = line;
    while (*p && n < cap) {
        while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
        if (!*p) break;
        tokens[n++] = p;
        while (*p && *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n') p++;
        if (*p) *p++ = '\0';
    }
    return n;
}

int main(void) {
    static char line[8192];
    char *tokens[1024];

    while (fgets(line, sizeof line, stdin)) {
        size_t nt = tokenize(line, tokens, sizeof tokens / sizeof tokens[0]);
        if (nt == 0) {
            putchar('\n');
            fflush(stdout);
            continue;
        }

        size_t first = 0;
        int mode_shape = 1, base_rtl = 1;
        if (strcmp(tokens[0], "shape") == 0) {
            first = 1;
        } else if (strcmp(tokens[0], "render-rtl") == 0) {
            first = 1;
            mode_shape = 0;
            base_rtl = 1;
        } else if (strcmp(tokens[0], "render-ltr") == 0) {
            first = 1;
            mode_shape = 0;
            base_rtl = 0;
        }

        uint32_t src[MAX_CP];
        size_t n = 0;
        for (size_t i = first; i < nt && n < MAX_CP; i++) {
            char *end = NULL;
            unsigned long v = strtoul(tokens[i], &end, 16);
            if (end == tokens[i] || *end != '\0' || v > 0x10FFFFUL) {
                fprintf(stderr, "bad token: %s\n", tokens[i]);
                return 2;
            }
            src[n++] = (uint32_t)v;
        }

        uint32_t dst[MAX_CP * 2];
        size_t dst_len = 0;
        harf_status st =
            mode_shape
                ? harf_shape(src, n, dst, sizeof dst / sizeof dst[0], &dst_len)
                : harf_render(src, n, base_rtl, dst, sizeof dst / sizeof dst[0], &dst_len);
        if (st != HARF_OK) {
            printf("ERROR %d\n", (int)st);
            fflush(stdout);
            continue;
        }

        for (size_t i = 0; i < dst_len; i++) {
            printf(i ? " %04X" : "%04X", (unsigned)dst[i]);
        }
        putchar('\n');
        fflush(stdout);
    }
    return 0;
}

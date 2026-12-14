/* shim.c - the small C surface the page needs to call harf from JavaScript.
 *
 * Not part of harf. It exists because a freestanding wasm build has no libc and
 * therefore no way to hand a pointer back to the caller: these few functions
 * own the input and output buffers and expose them.
 */
#include <stdint.h>
#include <stddef.h>
#include "harf.h"

#define HARFJS_CAP 1024
static uint32_t in_buf[HARFJS_CAP];
static uint32_t out_buf[HARFJS_CAP];

uint32_t *harfjs_in(void) { return in_buf; }
uint32_t *harfjs_out(void) { return out_buf; }
int harfjs_cap(void) { return HARFJS_CAP; }

int harfjs_shape(int len) {
    size_t n = 0;
    if (harf_shape(in_buf, (size_t)len, out_buf, HARFJS_CAP, &n) != HARF_OK) return -1;
    return (int)n;
}

int harfjs_render(int len, int rtl) {
    size_t n = 0;
    if (harf_render(in_buf, (size_t)len, rtl, out_buf, HARFJS_CAP, &n) != HARF_OK) return -1;
    return (int)n;
}

const char *harfjs_version(void) { return harf_version(); }

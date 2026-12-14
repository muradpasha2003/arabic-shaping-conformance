#!/usr/bin/env python3
"""ICU engine for the bidi conformance runner.

Reads "rtl|ltr <hex code points>" lines on stdin, writes the resolved embedding
levels on stdout, one line per case, or UNSUPPORTED if ICU is not loadable.

    pip install nothing; this uses ctypes against the system libicuuc.
"""

import ctypes
import sys


def load():
    for name in ("libicuuc.so.76", "libicuuc.so.75", "libicuuc.so.74", "libicuuc.so.73",
                 "libicuuc.so.72", "libicuuc.so.71", "libicuuc.so.70", "libicuuc.so",
                 "libicuuc.dylib"):
        try:
            lib = ctypes.CDLL(name)
        except OSError:
            continue
        suffix = ""
        try:
            lib.ubidi_openSized
        except AttributeError:
            for cand in ("_76", "_75", "_74", "_73", "_72", "_71", "_70"):
                if hasattr(lib, "ubidi_openSized" + cand):
                    suffix = cand
                    break
            else:
                continue
        get = lambda n: getattr(lib, n + suffix)
        api = {
            "open": get("ubidi_openSized"),
            "set": get("ubidi_setPara"),
            "levels": get("ubidi_getLevels"),
            "close": get("ubidi_close"),
        }
        api["open"].argtypes = [ctypes.c_int32, ctypes.c_int32, ctypes.POINTER(ctypes.c_int32)]
        api["open"].restype = ctypes.c_void_p
        api["set"].argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint16), ctypes.c_int32,
                               ctypes.c_uint8, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int32)]
        api["set"].restype = None
        api["levels"].argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_int32)]
        api["levels"].restype = ctypes.POINTER(ctypes.c_uint8)
        api["close"].argtypes = [ctypes.c_void_p]
        api["close"].restype = None
        api["libname"] = name
        return api
    return None


def main():
    api = load()
    if api is None:
        print("UNSUPPORTED")
        return 0
    if "--version" in sys.argv:
        print("ICU via %s" % api["libname"])
        return 0
    for line in sys.stdin:
        parts = line.split()
        if not parts:
            print()
            continue
        rtl = parts[0] == "rtl"
        cps = [int(x, 16) for x in parts[1:]]
        n = len(cps)
        err = ctypes.c_int32(0)
        bidi = api["open"](n, 0, ctypes.byref(err))
        if not bidi or err.value > 0:
            print("UNSUPPORTED")
            continue
        try:
            src = (ctypes.c_uint16 * n)(*cps)
            api["set"](bidi, src, n, 1 if rtl else 0, None, ctypes.byref(err))
            if err.value > 0:
                print("UNSUPPORTED")
                continue
            lv = api["levels"](bidi, ctypes.byref(err))
            if err.value > 0:
                print("UNSUPPORTED")
                continue
            print(" ".join(str(lv[i]) for i in range(n)))
        finally:
            api["close"](bidi)
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""A run that cannot measure an engine must not rewrite the table without saying so.

The ICU row disappeared from bidi/RESULTS.md this way: an environment without libicuuc wrote the
table with ICU under "Not run", the profile kept quoting ICU's number, and the link the profile
gave no longer held it. partial_guard makes that an error instead of a silent edit.

Run: python3 -m unittest discover -s tests -v
"""

import importlib.util
import io
import os
import sys
import unittest
from contextlib import redirect_stderr

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load():
    spec = importlib.util.spec_from_file_location(
        "run_conformance", os.path.join(ROOT, "bidi", "run_conformance.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


ENGINE = {"name": "ICU (ubidi)", "setup": "system libicuuc (no install; ctypes)"}
ROW = {"engine": ENGINE}


class Guard(unittest.TestCase):
    def setUp(self):
        self.mod = load()

    def guard(self, rows, skipped, allow_partial=False):
        err = io.StringIO()
        with redirect_stderr(err):
            code = self.mod.partial_guard(rows, skipped, allow_partial)
        return code, err.getvalue()

    def test_every_engine_ran(self):
        code, err = self.guard([ROW, ROW], [])
        self.assertEqual(code, 0)
        self.assertEqual(err, "")

    def test_one_engine_missing_refuses(self):
        code, err = self.guard([ROW, ROW], [(ENGINE, "dependency missing")])
        self.assertEqual(code, 2)
        self.assertIn("refusing to write", err)
        self.assertIn("ICU (ubidi)", err)

    def test_nothing_ran_refuses(self):
        code, err = self.guard([], [(ENGINE, "dependency missing")])
        self.assertEqual(code, 2)
        self.assertIn("table would be empty", err)

    def test_partial_is_allowed_when_asked_for(self):
        code, err = self.guard([ROW], [(ENGINE, "dependency missing")], allow_partial=True)
        self.assertEqual(code, 0)


if __name__ == "__main__":
    unittest.main()

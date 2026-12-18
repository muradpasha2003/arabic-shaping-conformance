"""The results generator must never replace the published table with an empty one.

Two ways it used to happen, both silent: run `python3 tools/results.py` on a machine where no
adapter is installed, and the table is rewritten with every implementation under "Not run"; then
`--check` on that same machine reports the file as stale, which reads like drift and is not.

Run: python3 -m unittest discover -s tests -v
"""

import importlib.util
import io
import os
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load():
    spec = importlib.util.spec_from_file_location("results", os.path.join(ROOT, "tools", "results.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class Guard(unittest.TestCase):
    def setUp(self):
        self.mod = load()
        self.tmp = tempfile.mkdtemp()
        self.target = os.path.join(self.tmp, "RESULTS.md")
        with open(self.target, "w", encoding="utf-8") as f:
            f.write("# Results\n\n| harf | `abc` | 37/37 | 0 | 0 | `x` |\n")
        self.mod.RESULTS = self.target
        with open(self.target, encoding="utf-8") as f:
            self.before = f.read()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_main(self, argv):
        err, out = io.StringIO(), io.StringIO()
        old = sys.argv
        sys.argv = ["results.py"] + argv
        try:
            with redirect_stderr(err), redirect_stdout(out):
                code = self.mod.main()
        finally:
            sys.argv = old
        return code, err.getvalue(), out.getvalue()

    def test_nothing_declared_refuses_to_write(self):
        self.mod.ADAPTERS = []
        code, err, _ = self.run_main([])
        self.assertEqual(code, 2)
        self.assertIn("refusing to write", err)
        with open(self.target, encoding="utf-8") as f:
            self.assertEqual(f.read(), self.before)

    def test_nothing_declared_says_it_cannot_check(self):
        self.mod.ADAPTERS = []
        code, err, _ = self.run_main(["--check"])
        self.assertEqual(code, 2)
        self.assertIn("cannot check", err)
        self.assertNotIn("out of date", err)
        with open(self.target, encoding="utf-8") as f:
            self.assertEqual(f.read(), self.before)

    @unittest.skipUnless(shutil.which("node") and shutil.which("cat"), "needs node and cat")
    def test_one_adapter_that_runs_still_writes(self):
        # `cat` echoes the vectors back unshaped: every case fails, which is a real measurement.
        self.mod.ADAPTERS = [{"name": "cat", "run": "cat", "version": "echo test",
                              "setup": "coreutils", "notes": "test double"}]
        code, err, _ = self.run_main([])
        self.assertEqual(code, 0, err)
        with open(self.target, encoding="utf-8") as f:
            text = f.read()
        self.assertIn("| cat |", text)
        self.assertNotIn("## Not run", text)


if __name__ == "__main__":
    unittest.main()

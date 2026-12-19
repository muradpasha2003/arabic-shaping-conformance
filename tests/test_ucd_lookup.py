"""The Unicode data files are found in the layout Unicode and the workflows actually use.

Unicode publishes DerivedJoiningType.txt under extracted/, and both workflows download it there.
find_ucd used to look for it only beside UnicodeData.txt, so `make check` failed with "could not
find UnicodeData.txt and DerivedJoiningType.txt" on a tree that had both files in the documented
places. Nothing ran `make check` in CI, so it went unnoticed.

Run: python3 -m unittest discover -s tests -v
"""

import importlib.util
import os
import tempfile
import shutil
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load():
    # reference.py loads the tables when it is imported, so importing it needs a directory with
    # the two files in it. Give it a scratch one; the tests below pass their own hint anyway.
    scratch = tempfile.mkdtemp()
    with open(os.path.join(scratch, "UnicodeData.txt"), "w", encoding="utf-8") as f:
        f.write("")
    os.makedirs(os.path.join(scratch, "extracted"))
    with open(os.path.join(scratch, "extracted", "DerivedJoiningType.txt"), "w", encoding="utf-8") as f:
        f.write("")
    os.environ["UCD_DIR"] = scratch
    spec = importlib.util.spec_from_file_location("reference", os.path.join(ROOT, "tools", "reference.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class UcdLookup(unittest.TestCase):
    def setUp(self):
        self.mod = load()
        self.tmp = tempfile.mkdtemp()
        self.uni = os.path.join(self.tmp, "UnicodeData.txt")
        with open(self.uni, "w", encoding="utf-8") as f:
            f.write("")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_finds_the_joining_table_under_extracted(self):
        os.makedirs(os.path.join(self.tmp, "extracted"))
        djt = os.path.join(self.tmp, "extracted", "DerivedJoiningType.txt")
        with open(djt, "w", encoding="utf-8") as f:
            f.write("")
        d, u, j = self.mod.find_ucd(self.tmp, search=[])
        self.assertEqual(d, self.tmp)
        self.assertEqual(u, self.uni)
        self.assertEqual(j, djt)

    def test_finds_the_joining_table_beside_it(self):
        djt = os.path.join(self.tmp, "DerivedJoiningType.txt")
        with open(djt, "w", encoding="utf-8") as f:
            f.write("")
        d, u, j = self.mod.find_ucd(self.tmp, search=[])
        self.assertEqual(j, djt)

    def test_says_so_when_neither_is_there(self):
        with self.assertRaises(SystemExit):
            self.mod.find_ucd(self.tmp, search=[])


if __name__ == "__main__":
    unittest.main()

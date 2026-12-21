"""Tiny, synthetic fixtures only. No trial data or scoring code is needed."""
from decimal import Decimal, localcontext
import hashlib
import json
from math import factorial
from pathlib import Path
import sys
import unittest

from mpmath import iv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from geometry_audit import audit, audit_snapshot


class GeometryAudit(unittest.TestCase):
    def test_snapshot_bytes_are_bound_to_the_report(self):
        data = b"[[0,0,0]]"
        digest = hashlib.sha256(data).hexdigest()
        self.assertEqual(audit_snapshot(data, 1, digest)["status"], "certified")
        for altered in (data + b"\n", b"[[1,0,0]]", data + b" " * 65536):
            with self.assertRaisesRegex(ValueError, "digest mismatch"):
                audit_snapshot(altered, 1, digest)

    def test_exact_translated_edges_and_corners(self):
        text = "[[0.1,0.3,0],[1.1,0.3,0],[0.1,1.3,0],[1.1,1.3,0]]"
        result = audit(text, 4)
        self.assertEqual(result["status"], "certified")
        for key in ("decimal", "float64"):
            row = result[key]
            self.assertEqual((row["pairs"], row["separated"], row["unresolved"]), (6, 6, 0))
            self.assertEqual((row["sideLower"], row["sideUpper"]), ("2", "2"))
        json.dumps(result, allow_nan=False)

    def test_distinct_input_round_trips_can_each_invalidate_a_layout(self):
        decimal = audit("[[0,0,0],[0.999999999999999999999999999,0,0]]", 2)
        rounded = audit("[[1.0000000000000002,0,0],[2.0000000000000002,0,0]]", 2)
        self.assertEqual(decimal["decimal"]["status"], "overlap")
        self.assertEqual(decimal["float64"]["status"], "certified")
        self.assertEqual(rounded["decimal"]["status"], "certified")
        self.assertEqual(rounded["float64"]["status"], "overlap")
        for result in (decimal, rounded):
            self.assertEqual(result["status"], "overlap")

    def test_separation_requires_both_axes_of_both_squares(self):
        # The center offsets overlap on x and y. Only a rotated normal separates.
        for sign in ("", "-"):
            origin = "[0,0,0]"
            diagonal = f"[0.86,{sign}0.86,0.7853981633974483]"
            for first, second in ((origin, diagonal), (diagonal, origin)):
                text = f"[{first},{second}]"
                self.assertEqual(audit(text, 2)["status"], "certified")
                self.assertEqual(audit(text.replace("0.86", "0.85"), 2)["status"], "overlap")

    def test_side_bound_encloses_an_independent_series_and_preserves_precision(self):
        before = iv.dps
        result = audit("[[-23.45,14.28,1]]", 1)
        self.assertEqual(before, iv.dps)
        self.assertEqual(result["status"], "certified")
        self.assertEqual(result["decimal"]["pairs"], 0)
        with localcontext() as ctx:
            ctx.prec = 90
            # cos(1) + sin(1), with truncation smaller than 1/100!
            extent = sum(Decimal((-1)**(k//2)) / factorial(k) for k in range(100))
            lower, upper = (Decimal(result["decimal"][key]) for key in ("sideLower", "sideUpper"))
            self.assertLess(lower, extent)
            self.assertGreater(upper, extent)
            self.assertLessEqual(upper - lower, Decimal("1e-49"))

    def test_inconclusive_is_never_rounding_based_certification(self):
        # The true projection is cos(1e-400) < 1. Its interval touches 1.
        result = audit("[[0,0,1e-400],[1,0,1e-400]]", 2)
        self.assertEqual(result["status"], "inconclusive")
        self.assertEqual(result["decimal"]["unresolvedPairs"], [[0, 1]])
        self.assertEqual(result["decimal"]["separated"], 0)
        self.assertEqual(result["decimal"]["overlaps"], 0)
        self.assertEqual(result["float64"]["status"], "certified")

    def test_every_pair_counts_even_after_an_overlap(self):
        row = audit("[[0,0,0],[0,0,0],[5,0,0],[5,0,0.01]]", 4)["decimal"]
        self.assertEqual(row["overlapPairs"], [[0, 1], [2, 3]])
        self.assertEqual((row["pairs"], row["separated"], row["overlaps"]), (6, 4, 2))

    def test_rejects_oversized_or_non_numeric_inputs(self):
        for text in ("no", "{}", "[]", "[[0,1]]", "[[0,1,2,3]]", "[[false,0,0]]",
                     '[["0",0,0]]', "[[Infinity,0,0]]", "[[0,NaN,0]]", "[[0,1e-50000,0]]",
                     "[[0,1001,0]]", "[[0,0,0]]" + " " * 65536):
            self.assertEqual(audit(text, 1)["status"], "invalid")
        for n in (False, True, 0, 2, 65, 1.0):
            self.assertEqual(audit("[[0,0,0]]", n)["status"], "invalid")


if __name__ == "__main__":
    unittest.main()

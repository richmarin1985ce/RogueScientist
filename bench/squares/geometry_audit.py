"""Independent, all-pairs geometry check of a small saved Squares layout.

The caller verifies the snapshot hash. Angles are radians. The two inputs are
the original decimal literals and the shortest decimal strings obtained after
a binary64 round trip. Touching is allowed. No tolerance is used.
"""
from decimal import Decimal
from fractions import Fraction
import hashlib
from itertools import combinations
import json

from mpmath import iv


PRECISION = 80
BOUND_DIGITS = 50
MAX_N = 64
MAX_BYTES = 65536


def _bound(endpoint, upper):
    """Round a positive interval endpoint outward for JSON, without a float."""
    scale = 10 ** BOUND_DIGITS
    scaled = endpoint * scale
    # int truncates toward zero. All side lengths are positive.
    units = int(scaled.b if upper else scaled.a)
    if upper and scaled.b > units:
        units += 1
    return f"{units // scale}.{units % scale:0{BOUND_DIGITS}d}".rstrip("0").rstrip(".")


def _geometry(rows, ctx):
    # Keep differences exact before interval conversion, including sub-ulp
    # offsets from a common translation and equality of parallel angles.
    points = [tuple(map(Fraction, row)) for row in rows]

    def interval(q):
        return ctx.mpf(q.numerator) / ctx.mpf(q.denominator)

    def axes(angle):
        a = interval(angle)
        return ctx.cos(a), ctx.sin(a)

    directions = [axes(angle) for _, _, angle in points]
    # A unit square has the same half-extent along both coordinate axes.
    extents = [(abs(c) + abs(s)) / 2 for c, s in directions]
    spans = [2 * radius for radius in extents]
    uncertain, overlaps = [], []
    pairs = 0
    for i, j in combinations(range(len(points)), 2):
        pairs += 1
        x, y, a = points[i]
        u, v, b = points[j]
        dx, dy = x - u, y - v
        distance = max(abs(dx), abs(dy))
        # The two outermost edges can belong to any pair, including i == j.
        spans.append(interval(distance) + extents[i] + extents[j])
        if a == b == 0:
            if distance < 1:
                overlaps.append([i, j])
            continue

        # On either square's own axes its radius is 1/2. The other radius is
        # (|cos(a-b)| + |sin(a-b)|)/2 on either axis, in either direction.
        c, s = axes(a - b)
        radii = (1 + abs(c) + abs(s)) / 2
        dx, dy = interval(dx), interval(dy)
        gaps = []
        for c, s in (directions[i], directions[j]):
            gaps.extend((abs(dx*c + dy*s) - radii, abs(dy*c - dx*s) - radii))
        if any(g.a >= 0 for g in gaps):
            continue
        if all(g.b < 0 for g in gaps):
            overlaps.append([i, j])
        else:
            uncertain.append([i, j])

    return dict(status="overlap" if overlaps else "inconclusive" if uncertain else "certified",
                pairs=pairs, separated=pairs - len(overlaps) - len(uncertain),
                overlaps=len(overlaps), unresolved=len(uncertain),
                overlapPairs=overlaps[:8], unresolvedPairs=uncertain[:8],
                sideLower=_bound(max(span.a for span in spans), False),
                sideUpper=_bound(max(span.b for span in spans), True))


def audit(text, n):
    """Return JSON-safe evidence. Only 'certified' proves both representations."""
    if type(n) is not int or not 1 <= n <= MAX_N or not isinstance(text, str) or len(text) > MAX_BYTES:
        return dict(status="invalid", reason="expected a small layout and 1 to 64 squares")
    try:
        rows = json.loads(text, parse_float=Decimal, parse_int=Decimal)
        if not isinstance(rows, list) or len(rows) != n or any(
                not isinstance(row, list) or len(row) != 3 or any(
                    type(x) is not Decimal or not x.is_finite() or x.copy_abs() > 1000
                    or len(x.as_tuple().digits) > 256 or abs(x.as_tuple().exponent) > 512
                    for x in row) for row in rows):
            raise ValueError
    except (ValueError, ArithmeticError, RecursionError):
        return dict(status="invalid", reason="expected bounded numeric [x,y,angle] triples")
    rounded = [[Decimal(str(float(x))) for x in row] for row in rows]
    ctx = type(iv)()  # Keep the caller's precision and any concurrent scoring untouched.
    ctx.dps = PRECISION
    decimal, float64 = _geometry(rows, ctx), _geometry(rounded, ctx)
    statuses = {decimal["status"], float64["status"]}
    status = "overlap" if "overlap" in statuses else "inconclusive" if "inconclusive" in statuses else "certified"
    return dict(status=status, n=n, precisionDigits=PRECISION, decimal=decimal, float64=float64)


def audit_snapshot(data, n, expected):
    """Accept just the bytes named in the comparison, never code from a trial."""
    if len(data) > MAX_BYTES or hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("snapshot size or digest mismatch")
    return dict(sha256=expected, **audit(data.decode("utf-8"), n))


if __name__ == "__main__":
    import argparse
    import sys

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("n", type=int, help="number of squares")
    parser.add_argument("sha256", help="hash from the checked trial report")
    args = parser.parse_args()
    try:
        result = audit_snapshot(sys.stdin.buffer.read(MAX_BYTES + 1), args.n, args.sha256)
    except ValueError as exc:
        parser.error(str(exc))
    print(json.dumps(result, indent=2, allow_nan=False))
    sys.exit(0 if result["status"] == "certified" else 1)

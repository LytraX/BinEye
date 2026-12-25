#!/usr/bin/env python3
"""The Math ops' cases Words has no operation for, from Python's standard library only.

    python -I scripts/bitsmixer/math-rules-oracle.py            # checks each op's vectors
    python -I scripts/bitsmixer/math-rules-oracle.py --write    # writes them

Everything else is Words' own code's (src-app/features/tools/bitsmixer/oracle/math-oracle.test.ts).
- **Compare, an integer and a float:** exactly, by fractions.Fraction (2^53 + 1 is above the float
  2^53; a NaN is unordered: only ≠ holds; ±∞ beyond every integer).
- **A float where integers are taken:** MOD, Bitwise, Bits of one integer, Shift, Bit test, Width
  and sign refuse it, naming the port.
- **Mixed integer arithmetic:** calculate by value, then encode at the widest operand's width
  with the chosen operand's reading.
- **Integer MIN and MAX:** compare values and keep the selected operand's original encoding.
- **Float conversions:** a float given to To float comes out as it is; an integer given to To
  integer is its value clamped to the width's range (as FTOI clamps a float).
- **Logic and Not** on bools: Python's and, or, !=, not.
- **Reduce's variances and standard deviations:** the statistics module, which rounds the square
  root correctly from Python 3.11 on (3.10's can be one unit off), so this needs 3.11. Each root is
  also checked against the exact variance.
- **Running total:** itertools.accumulate over the integer and float rules, written here.
"""
import itertools
import json
import math
import os
import random
import statistics
import struct
import sys
from fractions import Fraction

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops", "math")


def ival(n, width=None, signed=None, chosen=True):
    if width is None:
        for w in (8, 16, 32, 64, 128, 256, 512, 1024):
            if 0 <= n < (1 << w):
                width, signed = w, False
                break
            if n < 0 and n >= -(1 << (w - 1)):
                width, signed = w, True
                break
    return (bytes([0, int(signed) | (2 if chosen else 0), width & 255, width >> 8]) +
            (n % (1 << width)).to_bytes(width // 8, "little")).hex()


def fval(d):
    return (bytes([1, 1, 64, 0]) + struct.pack("<d", d)).hex()


def nanval():
    return (bytes([1, 1, 64, 0]) + (0x7FF8000000000000).to_bytes(8, "little")).hex()


INTS = [0, 1, -1, 5, (1 << 53) + 1, 1 << 53, (1 << 53) - 1, -(1 << 63), (1 << 64) - 1, 1 << 1000, -(1 << 1000)]
FLOATS = [0.0, -0.0, 0.5, -0.5, 1.0, 5.0, 4.999999999999999, float(1 << 53), float((1 << 53) + 2),
          1e300, -1e300, math.inf, -math.inf, math.nan]


def holds(op, a, b):
    if (isinstance(a, float) and math.isnan(a)) or (isinstance(b, float) and math.isnan(b)):
        return op == "ne"
    def key(x):
        if isinstance(x, float) and math.isinf(x):
            return (1 if x > 0 else -1, 0)
        return (0, Fraction(x))
    ka, kb = key(a), key(b)
    return {"eq": ka == kb, "ne": ka != kb, "lt": ka < kb, "le": ka <= kb,
            "gt": ka > kb, "ge": ka >= kb}[op]


def hexof(x):
    if isinstance(x, float):
        return nanval() if math.isnan(x) else fval(x)
    return ival(x)


def compare_cases():
    out = []
    for op in ("eq", "ne", "lt", "le", "gt", "ge"):
        for i in INTS:
            for f in FLOATS:
                for a, b in ((i, f), (f, i)):
                    out.append({"name": "%s %r, %r" % (op, a, b), "params": {"operation": op},
                                "in": {"a": {"hex": hexof(a)}, "b": {"hex": hexof(b)}},
                                "out": {"out": {"hex": "01" if holds(op, a, b) else "00"}}})
    return out


def refused(op_id, folder, params_list, two):
    out = []
    for params in params_list:
        for port in (("a", "b") if two else ("a",)):
            ins = {"a": {"hex": ival(6)}}
            if two:
                ins["b"] = {"hex": ival(3)}
            ins[port] = {"hex": fval(2.5)}
            key = op_id + (".errors.modFloat" if folder == "arithmetic" else ".errors.notInteger")
            out.append({"name": "%s: a float in %s is refused" % (json.dumps(params), port),
                        "params": params, "in": ins,
                        "error": {"key": key, "values": {"name": port}}})
    return out


def arithmetic_cases():
    out = refused("math.arithmetic.two", "arithmetic", [{"operation": "mod"}], True)
    for operation, calculate in (("mul", lambda x, y: x * y),
                                 ("mod", lambda x, y: -(abs(x) % y))):
        x, y = -300, 200
        out.append({
            "name": "%s of adapted -300 and chosen u8 200" % operation,
            "params": {"operation": operation},
            "in": {"a": {"hex": ival(x, chosen=False)}, "b": {"hex": ival(y, 8, False)}},
            "out": {"out": {"hex": ival(calculate(x, y), 16, False)}},
        })
    for x, y, a, b in (
        (200, -1, ival(200, 8, False), ival(-1, chosen=False)),
        (-5, 200, ival(-5, 8, True), ival(200, chosen=False)),
        (5, 5, ival(5, 8, True), ival(5, 16, False)),
        (5, 5, ival(5, chosen=False), ival(5, 16, False)),
    ):
        for select in (min, max):
            operation = select.__name__
            _, selected = select(((x, a), (y, b)), key=lambda operand: operand[0])
            out.append({
                "name": "%s keeps the selected operand of %s and %s" % (operation, a, b),
                "params": {"operation": operation},
                "in": {"a": {"hex": a}, "b": {"hex": b}},
                "out": {"out": {"hex": selected}},
            })
    return out


def convert_cases():
    out = []
    for f in FLOATS:
        out.append({"name": "to float: the float %r as it is" % f, "params": {"operation": "toFloat"},
                    "in": {"a": {"hex": hexof(f)}}, "out": {"out": {"hex": hexof(f)}}})
    for n in INTS + [300, -129, 255]:
        for w in (8, 16, 64, 1024):
            for signed in (True, False):
                lo, hi = (-(1 << (w - 1)), (1 << (w - 1)) - 1) if signed else (0, (1 << w) - 1)
                v = min(max(n, lo), hi)
                out.append({"name": "to %s%d: the integer %d, clamped" % ("s" if signed else "u", w, n),
                            "params": {"operation": "toInteger", "target": "w%d" % w, "isSigned": signed},
                            "in": {"a": {"hex": ival(n, chosen=True)}},
                            "out": {"out": {"hex": ival(v, w, signed, chosen=True)}}})
    return out


def logic_cases():
    out = []
    fns = {"and": lambda a, b: a and b, "or": lambda a, b: a or b, "xor": lambda a, b: a != b}
    for op, fn in fns.items():
        for a in (False, True):
            for b in (False, True):
                out.append({"name": "%s %s %s" % (a, op, b), "params": {"operation": op},
                            "in": {"a": {"hex": "01" if a else "00"}, "b": {"hex": "01" if b else "00"}},
                            "out": {"out": {"hex": "01" if fn(a, b) else "00"}}})
    return out


def not_cases():
    return [{"name": "not %s" % a, "params": {}, "in": {"a": {"hex": "01" if a else "00"}},
             "out": {"out": {"hex": "00" if a else "01"}}} for a in (False, True)]


# ---- Reduce's rules, and All / Any --------------------------------------------------------------

def lst(items):
    return {"list": {"type": "number", "items": [{"hex": hexof(x)} for x in items]}}


def exact_mean(xs):
    """The exact mean rounded once to binary64 (float(Fraction) rounds to nearest, ties to even)"""
    nans = [x for x in xs if isinstance(x, float) and math.isnan(x)]
    if nans:
        return math.nan
    infs = {x for x in xs if isinstance(x, float) and math.isinf(x)}
    if len(infs) == 2:
        return math.nan
    if infs:
        return infs.pop()
    return float(sum(Fraction(x) for x in xs) / len(xs))


def order_key(x):
    if isinstance(x, float) and math.isinf(x):
        return (1 if x > 0 else -1, 0)
    return (0, Fraction(x))


REDUCE_LISTS = [
    [3, 1, 2], [5], [2.5, 1, 1.0, 3], [1, 1.0], [1.0, 1], [-0.0, 0.0], [0.0, -0.0], [19.99, 20, 5.01],
    [0.1, 0.2, 0.3], [1 << 1000, -(1 << 1000), 7], [(1 << 53) + 1, float(1 << 53)], [1e308, 1e308],
    [5e-324, 0.0], [5e-324, 5e-324, 0.0], [1, 2, 3, 4], [4, 1, 3, 2], [math.inf, 1], [math.inf, -math.inf, 1],
    [1, 2, -7, 2 ** 64 - 1, 0.5], [7, 7, 7], list(range(1, 101)),
]
# Integers that share a binary64
CLOSE_LISTS = [
    [2 ** 54 + 2, 2 ** 54, 2 ** 54 + 3, 2 ** 54 + 5], [-(2 ** 54) - 2, -(2 ** 54), -(2 ** 54) - 3, -(2 ** 54) - 5],
    [2 ** 60 + 1, 2.0 ** 60, 2 ** 60 - 1, 2 ** 60 + 2, 2 ** 60], [1 << 1023, (1 << 1023) + 1, math.inf],
]


def reduce_rule_cases():
    out = []
    for xs in REDUCE_LISTS + CLOSE_LISTS:
        label = repr(xs) if len(xs) < 20 else "1 to %d" % len(xs)
        for by in ("min", "max"):
            best = xs[0]
            for x in xs[1:]:
                if (order_key(x) < order_key(best)) if by == "min" else (order_key(x) > order_key(best)):
                    best = x
            out.append({"name": "%s %s" % (by, label), "params": {"by": by}, "in": {"in": lst(xs)},
                        "out": {"out": {"hex": hexof(best)}}})
        out.append({"name": "average %s" % label, "params": {"by": "average"}, "in": {"in": lst(xs)},
                    "out": {"out": {"hex": hexof(exact_mean(xs))}}})
        srt = sorted(xs, key=order_key)
        m = len(srt) // 2
        med = float(srt[m]) if len(srt) % 2 else exact_mean([srt[m - 1], srt[m]])
        out.append({"name": "median %s" % label, "params": {"by": "median"}, "in": {"in": lst(xs)},
                    "out": {"out": {"hex": hexof(med)}}})
    # A NaN wins Min and Max (the first, as it is), and gives Average and Median the quiet NaN
    out.append({"name": "min with a NaN", "params": {"by": "min"}, "in": {"in": lst([1, math.nan, -5])},
                "out": {"out": {"hex": nanval()}}})
    for by in ("average", "median"):
        out.append({"name": "%s with a NaN" % by, "params": {"by": by}, "in": {"in": lst([1, math.nan])},
                    "out": {"out": {"hex": nanval()}}})
    # Empty lists: Sum 0, Product 1, AND 255, OR and XOR 0 (8 bits, unsigned); the rest no answer
    for by, v in (("sum", 0), ("product", 1), ("and", 255), ("or", 0), ("xor", 0)):
        out.append({"name": "%s of an empty list" % by, "params": {"by": by}, "in": {"in": lst([])},
                    "out": {"out": {"hex": ival(v, 8, False, chosen=False)}}})
    for by in ("min", "max", "average", "median"):
        out.append({"name": "%s of an empty list" % by, "params": {"by": by}, "in": {"in": lst([])},
                    "error": "list.reduce.numbers.errors.noItems"})
    # One item: the gates give its bits, unsigned at its width (Words' gates take two or more)
    for by in ("and", "or", "xor"):
        out.append({"name": "%s of one item" % by, "params": {"by": by},
                    "in": {"in": {"list": {"type": "number", "items": [{"hex": ival(-1, chosen=True)}]}}},
                    "out": {"out": {"hex": ival(255, 8, False, chosen=True)}}})
        out.append({"name": "%s with a float" % by, "params": {"by": by}, "in": {"in": lst([1, 2.5])},
                    "error": {"key": "list.reduce.numbers.errors.notInteger", "values": {"position": "2"}}})
    for by in ("sum", "product", "and", "or", "xor"):
        wide = {"hex": ival(-1, 16, True, chosen=False)}
        out.append({"name": "%s narrows a single adapted integer" % by, "params": {"by": by},
                    "in": {"in": {"list": {"type": "number", "items": [wide]}}},
                    "out": {"out": {"hex": ival(-1, chosen=False)}}})
    return out


# ---- Reduce's variances, deviations and Distinct --------------------------------------------------

def nearest(root, exact):
    """Whether the double `root` is the one nearest to the square root of `exact`"""
    if exact == 0:
        return root == 0
    largest = sys.float_info.max
    if root == math.inf:
        return exact >= (Fraction(largest) + Fraction(math.ulp(largest)) / 2) ** 2
    r = Fraction(root)
    below = (r + Fraction(math.nextafter(root, 0.0))) / 2 if root else Fraction(0)
    above = r + Fraction(math.ulp(root)) / 2
    even = struct.unpack("<Q", struct.pack("<d", root))[0] % 2 == 0
    low, high = below * below, above * above
    return low <= exact <= high if even else low < exact < high


def spread(by, xs):
    if any(isinstance(x, float) and not math.isfinite(x) for x in xs):
        return math.nan
    of = {"variance": statistics.pvariance, "varianceSample": statistics.variance,
          "stdev": statistics.pstdev, "stdevSample": statistics.stdev}[by]
    try:
        got = float(of(xs))
    except OverflowError:
        got = math.inf  # past the largest double: rounded to nearest, an infinity
    n = len(xs)
    mean = sum(map(Fraction, xs)) / n
    exact = sum((x - mean) ** 2 for x in map(Fraction, xs)) / (n - 1 if by.endswith("Sample") else n)
    if by.startswith("stdev"):
        assert nearest(got, exact), (by, xs)
    elif got != math.inf:
        assert got == float(exact), (by, xs)
    return got


def different(xs):
    return len({"nan" if isinstance(x, float) and math.isnan(x) else order_key(x) for x in xs})


def spread_lists():
    rnd = random.Random(285)
    lists = REDUCE_LISTS + [
        [2, 4, 4, 4, 5, 5, 7, 9], [1.5, 2.5, 2.5, 2.75, 3.25, 4.75], [1, 2], [0, 1], [10, 12, 23, 23, 16, 23, 21, 16],
        # Far from 0: a running sum in doubles loses these
        [1e9 + 4, 1e9 + 7, 1e9 + 13, 1e9 + 16], [1e16, 1e16 + 2, 1e16 + 4], [1e300, 1.0, -1e300],
        # The ends of binary64, and past its largest value
        [5e-324, 1e-323, 5e-324, 2e-323], [2.2250738585072014e-308, 5e-324], [1.7976931348623157e308, -1.7976931348623157e308],
        [1e-160, 3e-160, 2e-160], [1e160, 3e160], [(1 << 1024) - 1, -(1 << 1023)], [(1 << 1024) - 1, (1 << 1024) - 2],
        [(1 << 1024) - 1, 5e-324], [(1 << 500) + 1, (1 << 500) + 3, 1 << 500],
        [math.nan, 1], [math.inf, 2, 3], [math.nan, 5, math.nan], [0.0, -0.0, 0], [math.inf, math.inf, -math.inf],
    ]
    for _ in range(40):
        n = rnd.randint(2, 40)
        e = rnd.randint(-1000, 900)
        lists.append([rnd.choice((-1, 1)) * math.ldexp(rnd.getrandbits(53), e + rnd.randint(-60, 60) - 52) for _ in range(n)])
    for _ in range(20):
        bits = rnd.choice((8, 53, 64, 200, 1023))
        lists.append([rnd.getrandbits(bits) - (rnd.getrandbits(bits) if rnd.random() < 0.5 else 0)
                      if rnd.random() < 0.8 else rnd.uniform(-10, 10) for _ in range(rnd.randint(2, 30))])
    return lists


def spread_cases():
    out = []
    for at, xs in enumerate(spread_lists()):
        label = repr(xs) if len(repr(xs)) < 80 else "list %d, %d items" % (at, len(xs))
        for by in ("variance", "varianceSample", "stdev", "stdevSample"):
            sample = by.endswith("Sample")
            if sample and len(xs) < 2:
                continue
            out.append({"name": "%s %s" % (by, label), "params": {"by": by}, "in": {"in": lst(xs)},
                        "out": {"out": {"hex": hexof(spread(by, xs))}}})
        out.append({"name": "distinct %s" % label, "params": {"by": "distinct"}, "in": {"in": lst(xs)},
                    "out": {"out": {"hex": ival(different(xs), chosen=False)}}})
    for by in ("variance", "varianceSample", "stdev", "stdevSample"):
        out.append({"name": "%s of an empty list" % by, "params": {"by": by}, "in": {"in": lst([])},
                    "error": "list.reduce.numbers.errors.noItems"})
    for by in ("varianceSample", "stdevSample"):
        for x in (5, math.nan):
            out.append({"name": "%s of one item, %r" % (by, x), "params": {"by": by}, "in": {"in": lst([x])},
                        "error": "list.reduce.numbers.errors.oneItem"})
    # The first NaN's own bits, made quiet, as Average gives them
    signaling = "01014000" + struct.pack("<Q", 0xFFF0000000000123).hex()
    quiet = "01014000" + struct.pack("<Q", 0xFFF8000000000123).hex()
    for by in ("variance", "stdev", "stdevSample"):
        out.append({"name": "%s keeps the first NaN's bits" % by, "params": {"by": by},
                    "in": {"in": {"list": {"type": "number", "items": [
                        {"hex": fval(math.inf)}, {"hex": signaling}, {"hex": nanval()}]}}},
                    "out": {"out": {"hex": quiet}}})
    out.append({"name": "distinct of an empty list", "params": {"by": "distinct"}, "in": {"in": lst([])},
                "out": {"out": {"hex": ival(0, 8, False, chosen=False)}}})
    many = list(range(300)) + [float(x) for x in range(100)]
    out.append({"name": "distinct needs 16 bits", "params": {"by": "distinct"}, "in": {"in": lst(many)},
                "out": {"out": {"hex": ival(300, chosen=False)}}})
    return out


# ---- Running total --------------------------------------------------------------------------------
# A number here: a float, or an integer (value, width, signed, chosen)

def adapted(n):
    for w in (8, 16, 32, 64, 128, 256, 512, 1024):
        if 0 <= n < (1 << w):
            return (n, w, False, False)
        if -(1 << (w - 1)) <= n < 0:
            return (n, w, True, False)
    raise OverflowError(n)


def wrapped(n, width, signed):
    n %= 1 << width
    return (n - (1 << width) if signed and n >> (width - 1) else n, width, signed, True)


def as_float(x):
    if isinstance(x, float):
        return x
    try:
        return float(x[0])
    except OverflowError:
        return math.copysign(math.inf, x[0])


def two(calculate, a, b):
    """ADD or MUL of two numbers: an integer meeting a float is rounded to one first"""
    if isinstance(a, float) or isinstance(b, float):
        return calculate(as_float(a), as_float(b))
    n = calculate(a[0], b[0])
    if not (a[3] or b[3]):
        return adapted(n)
    return wrapped(n, max(a[1], b[1]), (a[3] and a[2]) or (b[3] and b[2]))


def gate(calculate, a, b):
    """AND, OR or XOR: a chosen operand's bits, an adapted one's two's complement"""
    n = calculate(*(x[0] % (1 << x[1]) if x[3] else x[0] for x in (a, b)))
    return wrapped(n, max(a[1], b[1]), False) if a[3] or b[3] else adapted(n)


def pick(better, a, b):
    if any(isinstance(x, float) and math.isnan(x) for x in (a, b)):
        return a if isinstance(a, float) and math.isnan(a) else b
    ka, kb = (order_key(x if isinstance(x, float) else x[0]) for x in (a, b))
    return b if better(kb, ka) else a


def first_of(by, x):
    """One item alone: itself; a gate's as unsigned bits when its width is chosen"""
    if by in ("and", "or", "xor") and x[3]:
        return wrapped(x[0], x[1], False)
    return x


def running(by, xs):
    # An integer with no chosen width is read at the narrowest that holds it, however it's stored
    xs = [adapted(x[0]) if not isinstance(x, float) and not x[3] else x for x in xs]
    if by == "average":
        plain = [x if isinstance(x, float) else x[0] for x in xs]
        return [exact_mean(plain[:i + 1]) for i in range(len(xs))]
    step = {
        "sum": lambda a, b: two(lambda x, y: x + y, a, b),
        "product": lambda a, b: two(lambda x, y: x * y, a, b),
        "min": lambda a, b: pick(lambda x, y: x < y, a, b),
        "max": lambda a, b: pick(lambda x, y: x > y, a, b),
        "and": lambda a, b: gate(lambda x, y: x & y, a, b),
        "or": lambda a, b: gate(lambda x, y: x | y, a, b),
        "xor": lambda a, b: gate(lambda x, y: x ^ y, a, b),
    }[by]
    totals = list(itertools.accumulate(xs, step))
    return [first_of(by, x) for x in totals[:1]] + totals[1:]


def number_hex(x):
    return hexof(x) if isinstance(x, float) else ival(*x)


def numbers(xs):
    return {"list": {"type": "number", "items": [{"hex": number_hex(x)} for x in xs]}}


def running_cases():
    a, u, s = adapted, lambda n, w: wrapped(n, w, False), lambda n, w: wrapped(n, w, True)
    integers = [
        [a(1), a(2), a(3)], [a(5)], [a(100), a(100), a(100), a(-300), a(-1)], [u(200, 8), u(100, 8), u(7, 8)],
        [s(-5, 8), u(200, 8), u(70000, 32)], [a(300), u(1, 8), s(-1, 16)], [u(255, 8), a(1), a(1000)],
        [u(1 << 63, 64), u(1 << 63, 64), u(1, 128), a(3)], [(-1, 16, True, False), u(1, 8)], [(-1, 16, True, False)],
        [s(-1, 8)], [a(1 << 1000), a(-(1 << 1000)), a(6)], [u(3, 64), u((1 << 64) - 1, 64), a(2), s(-7, 64)],
        [s(-128, 8), s(-1, 8), s(127, 8), s(2, 8)], [a(0b1100), a(0b1010), a(-1), a(0b0110)],
    ]
    mixed = [
        [a(20), 19.99, 19.99, a(3)], [0.1, 0.2, 0.3, 0.4], [u(3, 8), u(4, 8), 0.5, u(1 << 60, 64)], [1e308, 1e308, -1e308],
        [a((1 << 53) + 1), 1.0, a(1)], [-0.0, 0.0], [a(1), math.nan, a(5)], [math.inf, a(1), -math.inf, a(2)], [a(2), 2.0, a(2)],
        [2.5, a(1), 1.0, a(3), a(-4)],
    ]
    out = []
    for xs in integers + mixed:
        label = ", ".join(repr(x) if isinstance(x, float) else
                          "%d%s" % (x[0], " (%s%d)" % ("s" if x[2] else "u", x[1]) if x[3] or x != a(x[0]) else "")
                          for x in xs)
        for by in ("sum", "product", "min", "max", "average", "and", "or", "xor"):
            if by in ("and", "or", "xor") and any(isinstance(x, float) for x in xs):
                continue
            try:
                want = running(by, xs)
            except OverflowError:
                out.append({"name": "%s %s" % (by, label), "params": {"by": by}, "in": {"in": numbers(xs)},
                            "error": "engine.errors.integerResultTooWide"})
                continue
            out.append({"name": "%s %s" % (by, label), "params": {"by": by}, "in": {"in": numbers(xs)},
                        "out": {"out": numbers(want)}})
    for by in ("sum", "product", "min", "max", "average", "and", "or", "xor"):
        out.append({"name": "%s of an empty list" % by, "params": {"by": by}, "in": {"in": numbers([])},
                    "out": {"out": numbers([])}})
    for by in ("and", "or", "xor"):
        out.append({"name": "%s with a float" % by, "params": {"by": by}, "in": {"in": numbers([a(1), a(3), 2.5])},
                    "error": {"key": "list.accumulate.numbers.errors.notInteger", "values": {"position": "3"}}})
    return out


def bools_cases():
    out = []
    for items in ([], [True], [False], [True, True], [True, False], [False, False], [False, True, True]):
        for by, fn in (("all", all), ("any", any)):
            out.append({"name": "%s %r" % (by, items), "params": {"by": by},
                        "in": {"in": {"list": {"type": "bool", "items": [{"bool": b} for b in items]}}},
                        "out": {"out": {"hex": "01" if fn(items) else "00"}}})
    return out


FILES = {
    "compare": compare_cases,
    "arithmetic": arithmetic_cases,
    "bitwise": lambda: refused("math.bits.bitwise", "bitwise",
                               [{"operation": o} for o in ("and", "or", "xor")], True),
    "bits-one": lambda: refused("math.bits.one", "bits-one", [{"operation": "not"}, {"operation": "popcount"}], False),
    "shift": lambda: refused("math.bits.shift", "shift", [{"operation": "shiftLeft"}], False),
    "bit-test": lambda: refused("math.bits.test", "bit-test", [{"operation": "parity"}], False),
    "width": lambda: refused("math.width.change", "width", [{"operation": "asSigned"}], False),
    "float-convert": convert_cases,
    "logic": logic_cases,
    "logic-not": not_cases,
    "../list/reduce": reduce_rule_cases,
    "../list/all-any": bools_cases,
    "../list/reduce/vectors/spread.json": spread_cases,
    "../list/accumulate": running_cases,
}
SOURCE = ("Made for task 133: the Math ops' cases Words has no operation for, by rule "
          "(scripts/bitsmixer/math-rules-oracle.py): an integer and a float compared exactly with "
          "Python's fractions.Fraction; a float refused where integers are taken; Float "
          "conversions' pass-through and clamp; Logic and Not by Python's own operators")

SOURCES = {
    "../list/reduce/vectors/spread.json":
        "Python 3.11's statistics module (pvariance, variance, pstdev, stdev: exact fractions, rounded once; its "
        "square root is correctly rounded from 3.11 on, and each is checked here against the exact variance), and a "
        "set of exact values for Distinct (scripts/bitsmixer/math-rules-oracle.py)",
    "../list/accumulate":
        "Python's itertools.accumulate over the integer and float rules written in "
        "scripts/bitsmixer/math-rules-oracle.py, and fractions.Fraction for the averages",
}


def main():
    if sys.version_info < (3, 11):
        sys.exit("math-rules-oracle: needs Python 3.11 or later, whose statistics rounds a square root correctly")
    write = "--write" in sys.argv
    problems = total = 0
    for folder, make in FILES.items():
        doc = {"source": SOURCES.get(folder, SOURCE), "made": True, "cases": make()}
        total += len(doc["cases"])
        names = [c["name"] for c in doc["cases"]]
        assert len(names) == len(set(names)), folder
        path = os.path.normpath(os.path.join(OPS, folder) if folder.endswith(".json") else
                                os.path.join(OPS, folder, "vectors", "rules.json"))
        if write:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="") as f:
                json.dump(doc, f, ensure_ascii=False, indent=2)
                f.write("\n")
            continue
        try:
            have = json.load(open(path, encoding="utf-8"))
        except FileNotFoundError:
            have = None
        if have != doc:
            print("differs:", os.path.relpath(path, REPO))
            problems += 1
    print("math-rules-oracle: %d cases, %d problems" % (total, problems))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

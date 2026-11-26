#!/usr/bin/env python3
"""The wired integer parameters' vectors (task 133), from Python's standard library only.

    python -I scripts/bitsmixer/wired-oracle.py            # checks each op's vectors/wired.json
    python -I scripts/bitsmixer/wired-oracle.py --write    # writes them

Every size, count, offset, length, amount, shift and index takes a `number` wire (ENGINE.md, "Wired
integer parameters"). For each such parameter of each op, three cases:

- **wired equals typed:** a case of the op's own vectors that types the parameter (the first one
  with an expected output, in the order of the op's vectors files: made.json first, then by name;
  the committed wired.json's choice while that case exists, task 153), the same in every way but the
  parameter, given as a number on its wire. Its expected output is that case's, so it keeps that
  file's source (a standard's table, or an oracle run apart);
- **out of range:** the parameter's max + 1 (or min - 1 when the max is past 2^62), refused as
  `engine.errors.wiredRange`, naming the parameter and the value, never clamped;
- **a float:** the typed value + 0.5 as a binary64, refused as `engine.errors.wiredFloat`, naming
  the parameter and the value, never rounded.

The number values are written by this script (ENGINE.md, "The number value"): an integer at the
narrowest width that holds it, or a binary64.
"""
import json
import os
import re
import struct
import sys

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")

# The wireable integer parameters (task 133): op folder -> parameter ids
WIRED = {
    "bits/rotate-bits": ["amount"],
    "bits/rotate-bytes": ["amount"],
    "bytes/pad": ["block"],
    "bytes/unpad": ["block"],
    "bytes/reverse": ["unit"],
    "bytes/slice": ["start", "length"],
    "cipher/caesar": ["shift"],
    "cipher/rc4": ["drop"],
    "generate/counter": ["start", "step", "count"],
    "generate/pattern": ["size"],
    "generate/random": ["size", "seed"],
    "generate/zeros": ["size"],
    "list/chunk": ["size"],
    "list/slice": ["start", "end"],
    "list/split": ["limit"],
    "text/pad": ["length"],
    # Task 136: the hashes' lengths and the KDFs' integers
    "hash/shake": ["length"],
    "hash/blake2b": ["length"],
    "hash/blake2s": ["length"],
    "hash/blake3": ["length"],
    "kdf/pbkdf2": ["iterations", "length"],
    "kdf/scrypt": ["n", "r", "p", "length"],
    "kdf/hkdf": ["length"],
}

SOURCE = ("Made for task 133 (scripts/bitsmixer/wired-oracle.py): each wired case is a typed case "
          "of this op's own vectors, its expected output from that file's source, with the "
          "parameter given as a number on its wire; out of range and a float are refused by the "
          "engine's rule (ENGINE.md, \"Wired integer parameters\")")


def int_value(n):
    for w in (8, 16, 32, 64, 128):
        if 0 <= n < (1 << w):
            return bytes([0, 0, w & 255, w >> 8]) + n.to_bytes(w // 8, "little")
        if n < 0 and n >= -(1 << (w - 1)):
            return bytes([0, 1, w & 255, w >> 8]) + (n % (1 << w)).to_bytes(w // 8, "little")
    raise ValueError(n)


def float_value(d):
    return bytes([1, 1, 64, 0]) + struct.pack("<d", d)


def shown_float(d):
    """The value as the engine's message shows it: the shortest that reads back (repr), as
    std::to_chars writes it (a whole one never comes here: each is a typed value + 0.5)"""
    return repr(d)


def load(folder):
    path = os.path.join(OPS, folder)
    spec = json.load(open(os.path.join(path, "op.json"), encoding="utf-8"))
    # In a fixed order (task 153): made.json first, then the others by name
    files = sorted((f for f in os.listdir(os.path.join(path, "vectors"))
                    if f.endswith(".json") and f != "wired.json"),
                   key=lambda f: (f != "made.json", f))
    cases = []
    for f in files:
        doc = json.load(open(os.path.join(path, "vectors", f), encoding="utf-8"))
        for c in doc.get("cases", []):
            cases.append((f, c))
    return spec, cases


def small(c):
    """A case whose inputs and output are written in the file (no generated or large value)"""
    text = json.dumps(c)
    return '"generate"' not in text and '"sha256"' not in text and '"file"' not in text


def spec_int(v):
    """A bound as op.json writes it (task 150): a JSON integer, or past 2^53 a string of decimal
    digits, 0x, 0b or 0o (Words' readInt)"""
    if isinstance(v, int):
        return v
    return int(v, 0) if v[:2].lower() in ("0x", "0b", "0o") else int(v)


CHOSEN = re.compile(r"""^(\w+) wired: -?\d+, as (.+?)'s "(.*)" types it$""")


def chosen(folder):
    """The cases the committed wired.json was made from (task 153), by parameter, in its order: the
    typed case, then the negative one. A vectors file added later (146's legacy.json, before
    made.json by name) leaves them as they are while they exist; a new parameter, or a case that's
    gone, takes the first in the fixed order"""
    try:
        have = json.load(open(os.path.join(OPS, folder, "vectors", "wired.json"), encoding="utf-8"))
    except FileNotFoundError:
        return {}
    out = {}
    for c in have.get("cases", []):
        m = CHOSEN.match(c.get("name", ""))
        if m:
            out.setdefault(m.group(1), []).append((m.group(2), m.group(3)))
    return out


def prefer(found, want):
    """`found` with the case named by `want` (a file and a case name), if it's there, first"""
    return sorted(found, key=lambda fc: (fc[0], fc[1]["name"]) != want)


def make(folder):
    spec, cases = load(folder)
    params = {p["id"]: p for p in spec["params"]}
    before = chosen(folder)
    out = []
    for pid in WIRED[folder]:
        was = before.get(pid, [])
        p = params[pid]
        assert p.get("port", {}).get("type") == "number", (folder, pid)
        typed = [(f, c) for f, c in cases
                 if pid in c.get("params", {}) and isinstance(c["params"][pid], int)
                 and "out" in c and small(c)]
        if not typed:
            # The default: a case that leaves the parameter to its default
            typed = [(f, c) for f, c in cases
                     if pid not in c.get("params", {}) and "out" in c and small(c)]
            assert typed, (folder, pid)
            f, c = prefer(typed, was[0] if was else None)[0]
            v = p["default"]
        else:
            f, c = prefer(typed, was[0] if was else None)[0]
            v = c["params"][pid]
        base = {k: v2 for k, v2 in c.get("params", {}).items() if k != pid}
        ins = dict(c.get("in", {}))
        wired = dict(ins)
        wired[pid] = {"hex": int_value(v).hex()}
        out.append({"name": "%s wired: %d, as %s's \"%s\" types it" % (pid, v, f, c["name"]),
                    "params": base, "in": wired, "out": c["out"]})
        # A signed parameter: a negative value too, from a case that types one
        negative = [(nf, nc) for nf, nc in typed if nc["params"].get(pid, 0) < 0]
        if spec_int(p["min"]) < 0 and negative:
            nf, nc = prefer(negative, was[-1] if len(was) > 1 else None)[0]
            nv = nc["params"][pid]
            nins = dict(nc.get("in", {}))
            nins[pid] = {"hex": int_value(nv).hex()}
            out.append({"name": "%s wired: %d, as %s's \"%s\" types it" % (pid, nv, nf, nc["name"]),
                        "params": {k: x for k, x in nc["params"].items() if k != pid},
                        "in": nins, "out": nc["out"]})
        # One past the top, whatever its width (task 150: 2^64 past a seed's 2^64 - 1)
        lo, hi = spec_int(p["min"]), spec_int(p["max"])
        bad = hi + 1
        rng = dict(ins)
        rng[pid] = {"hex": int_value(bad).hex()}
        out.append({"name": "%s wired: %d is out of its range" % (pid, bad), "params": base,
                    "in": rng, "error": {"key": "engine.errors.wiredRange",
                                         "values": {"name": pid, "value": str(bad),
                                                    "min": str(lo), "max": str(hi)}}})
        fl = dict(ins)
        d = v + 0.5
        fl[pid] = {"hex": float_value(d).hex()}
        out.append({"name": "%s wired: the float %s is refused" % (pid, repr(d)), "params": base,
                    "in": fl, "error": {"key": "engine.errors.wiredFloat",
                                        "values": {"name": pid, "value": shown_float(d)}}})
    return out


def main():
    write = "--write" in sys.argv
    problems = 0
    total = 0
    for folder in WIRED:
        doc = {"source": SOURCE, "made": True, "cases": make(folder)}
        total += len(doc["cases"])
        path = os.path.join(OPS, folder, "vectors", "wired.json")
        if write:
            with open(path, "w", encoding="utf-8", newline="") as f:
                json.dump(doc, f, ensure_ascii=False, indent=2)
                f.write("\n")
            print("wrote", os.path.relpath(path, REPO), len(doc["cases"]), "cases")
            continue
        try:
            have = json.load(open(path, encoding="utf-8"))
        except FileNotFoundError:
            have = None
        if have != doc:
            print("differs:", os.path.relpath(path, REPO))
            problems += 1
    print("%d cases, %d problems" % (total, problems))
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()

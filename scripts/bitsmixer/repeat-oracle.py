#!/usr/bin/env python3
"""Repeat's graph scenarios, with their expected values computed outside the engine.

    python -I scripts/bitsmixer/repeat-oracle.py [--write]

Repeat runs a node's op again on its own output (bitsmixer-nodes.md 2.7, ENGINE.md "Repeat"). The
scenarios here are made; each pass's expected value comes from:

- Base64: Python's base64.b64encode makes the layers. Decoding is RFC 4648 section 4 with the op's
  rules, written out below (Python's own decoder skips characters the op refuses): the standard
  alphabet; spaces and line breaks skipped; padding optional, except with Strict, which also
  wants the unused bits zero (section 3.5); any other character an error.
- URL decode: urllib.parse.unquote_to_bytes (RFC 3986 section 2.1 percent-decoding).
- ROT13 and Reverse: their definitions, below.
- The generated "mix" input: splitmix64 of seed + i per 8-byte word, little-endian (the runner's
  GeneratedSource, tests/graph_json.h).
- Readable text (repeat's text rule): Python's UTF-8 decoder (strict), and no control character
  but tab, LF and CR (C0, DEL, C1).

Without --write it checks that src-shared/ops/graphs/<name>.json are what it makes; with --write it
writes them (prettier formats them afterwards; the check compares the JSON, not the text).
"""
import base64
import hashlib
import json
import os
import sys
import urllib.parse

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OPS = os.path.join(REPO, "src-shared", "ops")
GRAPHS = os.path.join(OPS, "graphs")

STD = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
SPACE = b" \t\r\n\f\v"
B64 = "encode.base64.decode"


class OpFailure(Exception):
    def __init__(self, key, values=None):
        super().__init__(key)
        self.key = key
        self.values = values or {}


def op_version(op_id):
    for root, _, files in os.walk(OPS):
        if "op.json" in files:
            with open(os.path.join(root, "op.json"), encoding="utf-8") as f:
                spec = json.load(f)
            if spec["id"] == op_id:
                return spec["version"]
    raise KeyError(op_id)


def b64_decode(data, strict):
    """RFC 4648 section 4, with the op's rules (see the module's text)"""
    key = B64 + ".errors."
    out = bytearray()
    acc = count = pads = 0
    last = 0
    ended = False  # a group closed by its padding: nothing may follow but spaces

    def group():
        if strict and acc & (0xF if count == 2 else 0x3):
            raise OpFailure(key + "nonZeroBits", {"offset": str(last)})
        return bytes([acc >> 4 & 255]) if count == 2 else bytes([acc >> 10 & 255, acc >> 2 & 255])

    for offset, c in enumerate(data):
        if c in STD:
            if pads or ended:
                raise OpFailure(key + "dataAfterPadding", {"offset": str(offset)})
            acc = acc << 6 | STD.index(c)
            last = offset
            count += 1
            if count == 4:
                out += bytes([acc >> 16 & 255, acc >> 8 & 255, acc & 255])
                acc = count = 0
        elif c == ord("="):
            if ended or count < 2:
                raise OpFailure(key + "badPadding", {"offset": str(offset)})
            pads += 1
            if pads + count == 4:
                out += group()
                acc = count = pads = 0
                ended = True
        elif c in SPACE:
            continue
        else:
            raise OpFailure(key + "invalidCharacter", {"offset": str(offset), "byte": "%02x" % c})
    if pads:
        raise OpFailure(key + "badPadding", {"offset": str(len(data))})
    if count == 1:
        raise OpFailure(key + "truncated", {"offset": str(last)})
    if count >= 2:
        if strict:
            raise OpFailure(key + "missingPadding")
        out += group()
    return bytes(out)


def rot13(data):
    out = bytearray(data)
    for i, c in enumerate(out):
        if 65 <= c <= 90:
            out[i] = (c - 65 + 13) % 26 + 65
        elif 97 <= c <= 122:
            out[i] = (c - 97 + 13) % 26 + 97
    return bytes(out)


def readable(data):
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    for ch in text:
        cp = ord(ch)
        if (cp < 0x20 and ch not in "\t\n\r") or cp == 0x7F or 0x80 <= cp <= 0x9F:
            return False
    return True


def mix(size, seed):
    """GeneratedSource's "mix": word i is splitmix64(seed + i), little-endian"""
    mask = (1 << 64) - 1
    out = bytearray()
    for i in range((size + 7) // 8):
        z = (seed + i + 0x9E3779B97F4A7C15) & mask
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & mask
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & mask
        z ^= z >> 31
        out += z.to_bytes(8, "little")
    return bytes(out[:size])


def facts_of(passes, last, stop, error=None, output=None, past=False):
    """The repeat facts a scenario expects: passes run, the last that counts, why it stopped"""
    f = {
        "passes": len(passes) + (1 if error else 0),
        "last": last,
        "output": last if output is None else output,
        "stop": stop,
        "list": [{"size": len(p), "head": p[:16].hex()} for p in passes],
    }
    if past:
        f["past"] = True
    if error:
        f["error"] = error
    return f


def repeat_fails(data, step, max_passes=64, text=False):
    """Runs `step` until it fails (or the text rule): (passes' values, last, stop, error key)"""
    passes = []
    while True:
        if len(passes) == max_passes:
            return passes, len(passes), "max", None
        try:
            v = step(passes[-1] if passes else data)
        except OpFailure as e:
            if not passes:
                raise
            return passes, len(passes), "fails", e.key
        if text and not readable(v):
            passes.append(v)
            return passes, max(1, len(passes) - 1), "text", None
        passes.append(v)


def counted(inputs, seen):
    """Runs and hits of passes reading `inputs`: a pass whose input has the bytes of one run
    before is a hit by content (the evaluator's early cutoff, ENGINE.md), whatever its recipe"""
    runs = hits = 0
    for x in inputs:
        if x in seen:
            hits += 1
        else:
            runs += 1
            seen.add(x)
    return runs, hits


def out_of(v):
    try:
        return {"text": v.decode("ascii")} if v.isascii() and readable(v) else {"hex": v.hex()}
    except UnicodeDecodeError:
        return {"hex": v.hex()}


def layered(message, layers):
    v = message
    for _ in range(layers):
        v = base64.b64encode(v)
    return v


SENTENCE = b"The quick brown fox jumps over the lazy dog"


def scenario_base64():
    """Base64 decode repeated until it fails, over 1, 3 and 5 layers of b64encode, Strict on and
    off; with Strict off the plain sentence decodes too (its 35 letters are valid Base64 without
    padding), and the text rule stops before it; then `pass` steps back and forward"""
    v = op_version(B64)
    steps = []
    for layers in (1, 3, 5):
        text_in = layered(SENTENCE, layers)
        steps.append({"name": f"{layers} layers", "edit": {"setInput": {"node": "in", "value": {"text": text_in.decode()}}}})
        for strict in (True, False):
            steps.append({"name": f"{layers} layers: Strict {'on' if strict else 'off'}",
                          "edit": {"setParam": {"node": "b64", "param": "strict", "value": strict}}})
            passes, last, stop, err = repeat_fails(text_in, lambda d: b64_decode(d, strict))
            steps.append({
                "name": f"{layers} layers, Strict {'on' if strict else 'off'}: until it fails",
                "request": {"node": "b64"},
                "expect": {"outcome": "value", "out": out_of(passes[last - 1]), "status": {"b64": "done"},
                           "repeat": {"b64": facts_of(passes, last, stop, err)}},
            })
            if not strict:
                tp, tl, ts, te = repeat_fails(text_in, lambda d: b64_decode(d, False), text=True)
                steps.append({"name": f"{layers} layers, Strict off: stop at readable text",
                              "edit": {"setRepeat": {"node": "b64", "repeat": {"until": "fails", "text": True}}}})
                steps.append({
                    "name": f"{layers} layers, Strict off, text: the sentence, not the over-decode",
                    "request": {"node": "b64"},
                    "expect": {"outcome": "value", "out": out_of(tp[tl - 1]), "runs": {"b64": 0},
                               "repeat": {"b64": {"passes": len(tp), "last": tl, "stop": ts, "output": tl}}},
                })
                steps.append({"name": f"{layers} layers: the text rule off",
                              "edit": {"setRepeat": {"node": "b64", "repeat": {"until": "fails"}}}})
        steps.append({"name": f"{layers} layers: Strict on again",
                      "edit": {"setParam": {"node": "b64", "param": "strict", "value": True}}})
    # Stepping back: 5 layers, Strict on, pass 3 of 5, then the last again; both from the cache
    text_in = layered(SENTENCE, 5)
    passes, last, stop, err = repeat_fails(text_in, lambda d: b64_decode(d, True))
    steps.append({"name": "pass 3 of 5", "edit": {"setRepeat": {"node": "b64", "repeat": {"pass": 3}}}})
    steps.append({"name": "stepping back to pass 3: a cache hit",
                  "request": {"node": "b64"},
                  "expect": {"outcome": "value", "out": out_of(passes[2]), "runs": {"b64": 0}, "hits": {"b64": 1},
                             "repeat": {"b64": {"output": 3, "last": 5, "passes": 6, "stop": "fails"}}}})
    steps.append({"name": "the last again", "edit": {"setRepeat": {"node": "b64", "repeat": {"pass": "last"}}}})
    steps.append({"name": "back to the last: a cache hit",
                  "request": {"node": "b64"},
                  "expect": {"outcome": "value", "out": out_of(passes[-1]), "runs": {"b64": 0}, "hits": {"b64": 1},
                             "repeat": {"b64": {"output": 5, "last": 5}}}})
    steps.append({"name": "pass 9, past the last", "edit": {"setRepeat": {"node": "b64", "repeat": {"pass": 9}}}})
    steps.append({"name": "a pass past the last gives the last, with a note",
                  "request": {"node": "b64"},
                  "expect": {"outcome": "value", "out": out_of(passes[-1]), "runs": {"b64": 0},
                             "repeat": {"b64": {"output": 5, "last": 5, "past": True}}}})
    # Pass 1 failing is the node's error, as without repeat
    steps.append({"name": "not Base64", "edit": {"setInput": {"node": "in", "value": {"text": "{\"a\": 1}"}}}})
    try:
        b64_decode(b'{"a": 1}', True)
        raise AssertionError("expected a failure")
    except OpFailure as e:
        first = e.key
    steps.append({"name": "pass 1 fails: the node's error",
                  "request": {"node": "b64"},
                  "expect": {"outcome": "error", "error": first, "errorNode": "b64", "status": {"b64": "error"},
                             "repeat": {"b64": {"passes": 1, "last": 0, "stop": "fails", "error": first}}}})
    return {
        "source": "made (task 123): Base64 decode repeated until it fails over 1, 3 and 5 layers of Python's "
        "base64.b64encode of a sentence, Strict on and off, the text rule, stepping back with pass; expected values "
        "from scripts/bitsmixer/repeat-oracle.py (RFC 4648 section 4 decoding with the op's rules)",
        "graph": {
            "nodes": {
                "in": {"type": "input", "value": {"text": "x"}},
                "b64": {"type": "op", "op": B64, "opVersion": v, "params": {"strict": True},
                        "repeat": {"until": "fails"}},
            },
            "wires": [{"from": "in.out", "to": "b64.in"}],
        },
        "steps": steps,
    }


def scenario_modes():
    """`same` on URL decode (a fixpoint once no percent sign is left), `count` on Reverse, the pass
    limit on ROT13 (raised 10x), bypass winning over repeat, and repeat off (pass 1's key: a hit).
    Reverse's third pass and ROT13's passes after the second read bytes an earlier pass read: hits
    by content (counted)"""
    url_in = b"%2525252541"
    seq = []
    v = url_in
    while True:
        n = urllib.parse.unquote_to_bytes(v)
        seq.append(n)
        if n == v:
            break
        v = n
    same_last = len(seq) - 1
    rev_in = b"abcdef"
    rev = [rev_in[::-1], rev_in, rev_in[::-1]]
    rot_in = b"Hello"
    rot = []
    r = rot_in
    for _ in range(5):
        r = rot13(r)
        rot.append(r)
    rot50 = rot_in
    rot50_inputs = []
    for _ in range(50):
        rot50_inputs.append(rot50)
        rot50 = rot13(rot50)
    rev_runs, rev_hits = counted([rev_in] + rev[:2], set())
    rot_seen = set()
    rot_runs, rot_hits = counted([rot_in] + rot[:4], rot_seen)
    rot50_runs, rot50_hits = counted(rot50_inputs, rot_seen)
    steps = [
        {"name": "URL decode until nothing changes",
         "request": {"node": "url"},
         "expect": {"outcome": "value", "out": {"text": seq[-1].decode()}, "status": {"url": "done"},
                    "runs": {"url": len(seq)},
                    "repeat": {"url": facts_of(seq, same_last, "same")}}},
        {"name": "Reverse exactly 3 times",
         "request": {"node": "rev"},
         "expect": {"outcome": "value", "out": {"text": rev[-1].decode()},
                    "runs": {"rev": rev_runs}, "hits": {"rev": rev_hits},
                    "repeat": {"rev": facts_of(rev, 3, "count")}}},
        {"name": "ROT13 until nothing changes, at most 5: the pass limit, the last pass kept",
         "request": {"node": "rot"},
         "expect": {"outcome": "value", "out": {"text": rot[-1].decode()}, "status": {"rot": "cut"},
                    "cut": {"limit": "passes", "value": "5"}, "runs": {"rot": rot_runs},
                    "hits": {"rot": rot_hits},
                    "repeat": {"rot": facts_of(rot, 5, "max")}}},
        {"name": "Run with 10x: at most 50",
         "edit": {"setRepeat": {"node": "rot", "repeat": {"until": "same", "max": 50}}}},
        {"name": "the pass limit again, at 50; every pass reads bytes a pass before read: hits",
         "request": {"node": "rot"},
         "expect": {"outcome": "value", "out": {"text": rot50.decode()}, "cut": {"limit": "passes", "value": "50"},
                    "runs": {"rot": rot50_runs}, "hits": {"rot": rot50_hits},
                    "repeat": {"rot": {"passes": 50, "last": 50, "stop": "max"}}}},
        {"name": "bypass Reverse, still repeating", "edit": {"setBypass": {"node": "rev", "bypass": True}}},
        {"name": "bypass wins: the input passes through, nothing runs",
         "request": {"node": "rev"},
         "expect": {"outcome": "value", "out": {"text": rev_in.decode()}, "status": {"rev": "bypassed"},
                    "totalRuns": 0}},
        {"name": "bypass off", "edit": {"setBypass": {"node": "rev", "bypass": False}}},
        {"name": "repeat off", "edit": {"setRepeat": {"node": "rev", "repeat": None}}},
        {"name": "Reverse once: pass 1's key, so a hit",
         "request": {"node": "rev"},
         "expect": {"outcome": "value", "out": {"text": rev[0].decode()}, "runs": {"rev": 0}, "hits": {"rev": 1}}},
    ]
    return {
        "source": "made (task 123): repeat's stop rules: until nothing changes (URL decode, RFC 3986 2.1, a "
        "fixpoint), exactly N times (Reverse), the pass limit and raising it (ROT13), bypass over repeat, repeat "
        "off; expected values from scripts/bitsmixer/repeat-oracle.py (urllib.parse.unquote_to_bytes, ROT13 and "
        "Reverse by their definitions)",
        "graph": {
            "nodes": {
                "u": {"type": "input", "value": {"text": url_in.decode()}},
                "url": {"type": "op", "op": "encode.url.decode", "opVersion": op_version("encode.url.decode"),
                        "repeat": {"until": "same"}},
                "r": {"type": "input", "value": {"text": rev_in.decode()}},
                "rev": {"type": "op", "op": "bytes.order.reverse", "opVersion": op_version("bytes.order.reverse"),
                        "repeat": {"until": "count", "max": 3}},
                "h": {"type": "input", "value": {"text": rot_in.decode()}},
                "rot": {"type": "op", "op": "cipher.rot.rot13", "opVersion": op_version("cipher.rot.rot13"),
                        "repeat": {"until": "same", "max": 5}},
            },
            "wires": [
                {"from": "u.out", "to": "url.in"},
                {"from": "r.out", "to": "rev.in"},
                {"from": "h.out", "to": "rot.in"},
            ],
        },
        "steps": steps,
    }


def scenario_cancel():
    """A long repeat cancelled while it runs; asked again with fewer passes, it runs from pass 1.
    1 is added to every byte: 256 passes give 256 different values. An op that comes back to an earlier
    value, such as ROT13, takes the later passes from the cache and can end before the cancel."""
    size, seed = 64 << 20, 21
    plus_two = mix(size, seed).translate(bytes((b + 2) & 0xFF for b in range(256)))
    return {
        "source": "made (task 123): a repeat cancelled during its passes (1 added to every byte of 64 MiB "
        "generated); expected values from scripts/bitsmixer/repeat-oracle.py (splitmix64's mix, 2 added to every byte)",
        "graph": {
            "nodes": {
                "mix": {"type": "input", "value": {"lazy": {"pattern": "mix", "size": size, "seed": seed}}},
                "add": {"type": "op", "op": "bits.arithmetic.add-key",
                        "opVersion": op_version("bits.arithmetic.add-key"),
                        "params": {"key": {"hex": "01"}}, "repeat": {"until": "count", "max": 256}},
            },
            "wires": [{"from": "mix.out", "to": "add.in"}],
        },
        "steps": [
            {"name": "256 passes, cancelled after 30 ms",
             "cancel": {"request": {"node": "add"}, "afterMs": 30},
             "expect": {"outcome": "cancelled", "status": {"add": "cancelled"}}},
            {"name": "2 passes", "edit": {"setRepeat": {"node": "add", "repeat": {"until": "count", "max": 2}}}},
            {"name": "asked again: 2 added to every byte",
             "request": {"node": "add", "length": 16},
             "expect": {"outcome": "value", "out": {"hex": plus_two[:16].hex()}, "size": size,
                        "repeat": {"add": {"passes": 2, "last": 2, "stop": "count"}}}},
            {"name": "all of it",
             "request": {"node": "add"},
             "expect": {"outcome": "value", "out": {"sha256": hashlib.sha256(plus_two).hexdigest()},
                        "runs": {"add": 0}}},
        ],
    }


def scenario_no_pair():
    """A graph repeating an op that can't (Parse JSON: bytes in, record out) loads; the node fails
    with repeatNoPair; repeat off is the way out; turning it on is refused"""
    return {
        "source": "made (task 123): a graph that repeats an op with no repeat pair (Parse JSON: bytes in, record "
        "out; a hand edit or a later spec) loads, the node failing with repeatNoPair; repeat off is the way out, "
        "and turning it on again is refused (bitsmixer-nodes.md 2.7, 2.10)",
        "graph": {
            "nodes": {
                "in": {"type": "input", "value": {"text": "[1,2]"}},
                "parse": {"type": "op", "op": "parse.json.parse", "opVersion": op_version("parse.json.parse"),
                          "repeat": {"until": "fails"}},
                "rev": {"type": "op", "op": "bytes.order.reverse", "opVersion": op_version("bytes.order.reverse")},
            },
            "wires": [{"from": "in.out", "to": "parse.in"}, {"from": "in.out", "to": "rev.in"}],
        },
        "steps": [
            {"name": "the node repeats without a pair: its error, nothing runs",
             "request": {"node": "parse"},
             "expect": {"outcome": "error", "error": "engine.errors.repeatNoPair", "errorNode": "parse",
                        "status": {"parse": "error"}, "totalRuns": 0}},
            {"name": "the rest of the graph runs",
             "request": {"node": "rev"},
             "expect": {"outcome": "value", "out": {"text": "]2,1["}}},
            {"name": "repeat off", "edit": {"setRepeat": {"node": "parse", "repeat": None}}},
            {"name": "the node parses",
             "request": {"node": "parse"},
             "expect": {"outcome": "value", "status": {"parse": "done"}, "runs": {"parse": 1}}},
            {"name": "repeat on again is refused",
             "edit": {"setRepeat": {"node": "parse", "repeat": {"until": "fails"}}},
             "expect": {"refused": "engine.errors.repeatNoPair"}},
        ],
    }


def scenario_limits():
    """`until: fails` on Base64 encode (it accepts any input) loads with the node
    failing, and the edit asking for it is refused; N times works; the size limit stops the passes
    before the one that would pass it, keeping the last under it; raising it 10x goes further"""
    b64e = "encode.base64.encode"
    data = b"hello"

    def under(limit):
        passes = []
        v = data
        while True:
            v = base64.b64encode(v)
            if len(v) > limit:
                return passes
            passes.append(v)

    small = under(1000)
    big = under(10000)
    two = [base64.b64encode(data)]
    two.append(base64.b64encode(two[0]))
    return {
        "source": "made (task 123 fix 1): repeat on an op that never fails (Base64 encode, "
        "failsOnInput false) and the size limit of a pass; expected values from "
        "scripts/bitsmixer/repeat-oracle.py (Python's base64.b64encode)",
        "graph": {
            "nodes": {
                "in": {"type": "input", "value": {"text": data.decode()}},
                "enc": {"type": "op", "op": b64e, "opVersion": op_version(b64e),
                        "repeat": {"until": "fails"}},
            },
            "wires": [{"from": "in.out", "to": "enc.in"}],
        },
        "steps": [
            {"name": "until it fails, loaded on an encoder: the node's error, nothing runs",
             "request": {"node": "enc"},
             "expect": {"outcome": "error", "error": "engine.errors.repeatNeverFails",
                        "errorNode": "enc", "status": {"enc": "error"}, "totalRuns": 0}},
            {"name": "N times, 2", "edit": {"setRepeat": {"node": "enc", "repeat": {"until": "count", "max": 2}}}},
            {"name": "two passes",
             "request": {"node": "enc"},
             "expect": {"outcome": "value", "out": {"text": two[1].decode()}, "runs": {"enc": 2},
                        "repeat": {"enc": facts_of(two, 2, "count")}}},
            {"name": "until it fails, asked by an edit: refused",
             "edit": {"setRepeat": {"node": "enc", "repeat": {"until": "fails"}}},
             "expect": {"refused": "engine.errors.repeatNeverFails"}},
            {"name": "64 times, at most 1000 bytes a pass",
             "edit": {"setRepeat": {"node": "enc", "repeat": {"until": "count", "max": 64, "maxSize": 1000}}}},
            {"name": "the size limit: the last pass under it, cut",
             "request": {"node": "enc"},
             "expect": {"outcome": "value", "out": {"text": small[-1].decode()}, "status": {"enc": "cut"},
                        "cut": {"limit": "passSize", "value": "1000"},
                        "repeat": {"enc": {"passes": len(small) + 1, "last": len(small), "output": len(small),
                                           "stop": "size",
                                           "list": [{"size": len(p), "head": p[:16].hex()} for p in small]}}}},
            {"name": "Run with 10x: 10000 bytes",
             "edit": {"setRepeat": {"node": "enc", "repeat": {"until": "count", "max": 64, "maxSize": 10000}}}},
            {"name": "further: the passes under 1000 bytes from the cache, then on",
             "request": {"node": "enc"},
             "expect": {"outcome": "value", "out": {"sha256": hashlib.sha256(big[-1]).hexdigest()},
                        "cut": {"limit": "passSize", "value": "10000"},
                        "repeat": {"enc": {"passes": len(big) + 1, "last": len(big), "stop": "size"}}}},
        ],
    }


SCENARIOS = {
    "repeat-limits": scenario_limits,
    "repeat-base64": scenario_base64,
    "repeat-modes": scenario_modes,
    "repeat-cancel": scenario_cancel,
    "load-repeat-no-pair": scenario_no_pair,
}


def main():
    write = "--write" in sys.argv[1:]
    bad = 0
    for name, make in SCENARIOS.items():
        doc = make()
        path = os.path.join(GRAPHS, name + ".json")
        if write:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                json.dump(doc, f, indent=2, ensure_ascii=False)
                f.write("\n")
            print("wrote", os.path.relpath(path, REPO))
            continue
        try:
            with open(path, encoding="utf-8") as f:
                have = json.load(f)
        except FileNotFoundError:
            have = None
        if have != doc:
            bad += 1
            print("differs:", os.path.relpath(path, REPO))
        else:
            print("ok:", os.path.relpath(path, REPO))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

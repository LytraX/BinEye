#!/usr/bin/env python3
"""Verify or regenerate byte-op fixtures using only the Python standard library.

Run with python -I -B. --range-root copies the fixtures into scratch and adds every
compatible length through 4,100 to the round trips.
"""

import argparse
import base64
import hashlib
import json
from pathlib import Path
import random
import shutil


OPS = Path(__file__).resolve().parents[2] / "src-shared" / "ops"
RADIX_OUT = "encode/radix-encode"
RADIX_IN = "encode/radix-decode"
B85_OUT = "encode/base85-encode"
B85_IN = "encode/base85-decode"
ADD = "bits/add-key"
STRIDE = "bytes/stride"
IDS = {
    RADIX_OUT: "encode.radix.encode", RADIX_IN: "encode.radix.decode",
    B85_OUT: "encode.base85.encode", B85_IN: "encode.base85.decode",
    ADD: "bits.arithmetic.add-key", STRIDE: "bytes.range.stride",
}
GROUPS = (1, 2, 4, 8)
SEPARATORS = {"space": " ", "comma": ",", "semicolon": ";", "lineBreak": "\n", "none": ""}
DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"
Z85 = b"0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#"
SOURCES = {
    RADIX_OUT: "Python int.from_bytes and format for bases 2, 8, 10 and 16; divmod for other bases.",
    RADIX_IN: "Python int and int.to_bytes for bases 2 through 36, with delimiter and size checks.",
    B85_OUT: "Python base64.a85encode and b85encode, and the ZeroMQ Z85 reference vector.",
    B85_IN: "Python base64.a85decode and b85decode, and the ZeroMQ Z85 reference vector.",
    ADD: "Python unsigned integer arithmetic modulo the unit width.",
    STRIDE: "Python slices of the selected ranges and their complement.",
}


def value(data):
    return {"text": data} if isinstance(data, str) else {"hex": data.hex()}


def success(name, data, result, params=None, wired=None):
    inputs = {"in": value(data)}
    if wired is not None:
        inputs["key"] = value(wired)
    return {"name": name, "params": params or {}, "in": inputs, "out": {"out": value(result)}}


def refusal(op, title, data, error, params=None, wired=None, **values):
    case = success(title, data, b"", params, wired)
    del case["out"]
    key = error if error.startswith("engine.") else f"{IDS[op]}.errors.{error}"
    case["error"] = {"key": key, "values": {k: str(v) for k, v in values.items()}}
    return case


def digits(number, base):
    if base in (2, 8, 10, 16):
        return format(number, {2: "b", 8: "o", 10: "d", 16: "x"}[base])
    result = ""
    while number:
        number, residue = divmod(number, base)
        result = DIGITS[residue] + result
    return result or "0"


def parts(data, size):
    return (data[i:i + size] for i in range(0, len(data), size))


def radix_vectors(rng):
    encode = [success("Empty bytes", b"", "")]
    decode = [success("Empty numbers", "", b"")]
    for base in range(2, 37):
        for group in GROUPS:
            maximum = (1 << (8 * group)) - 1
            width = len(digits(maximum, base))
            for order in ("big", "little"):
                name = f"Base {base}, {group}-byte groups, {order}-endian"
                delimiter = list(SEPARATORS)[(base + group + (order == "big")) % len(SEPARATORS)]
                data = bytes(group) + rng.randbytes(5 * group) + b"\xff" * group
                numbers = [digits(int.from_bytes(unit, order), base) for unit in parts(data, group)]
                params = {"base": f"b{base}", "group": f"g{group}", "order": order,
                          "delimiter": delimiter}
                padding = (base + group) % 2 == 0
                upper = order == "little"
                if padding or delimiter == "none":
                    numbers = [n.zfill(width) for n in numbers]
                if upper:
                    numbers = [n.upper() for n in numbers]
                text = SEPARATORS[delimiter].join(numbers)
                encode.append(success(name, data, text, {**params, "padding": padding,
                                                          "letterCase": "upper" if upper else "lower"}))
                back = b"".join(int(n, base).to_bytes(group, order) for n in numbers)
                assert back == data
                decode.append(success(name, text, back, params))
    for base, prefix in ((2, "0B"), (8, "0o"), (16, "0X")):
        width = len(digits(255, base))
        for delim, sep in (("space", " \t "), ("lineBreak", "\r\n\n"), ("comma", " , "),
                           ("semicolon", " ; "), ("none", "\t")):
            numbers = [prefix + digits(n, base).zfill(width) for n in (0, 9, 255)]
            text = " \t" + sep.join(numbers) + "\r\n"
            out = b"".join(int(n, base).to_bytes(1, "big") for n in numbers)
            decode.append(success(f"Base {base} prefixes and {delim} whitespace", text, out,
                                  {"base": f"b{base}", "delimiter": delim}))
    encode.append(refusal(RADIX_OUT, "Partial byte group", b"012", "partialGroup", {"group": "g2"},
                          group=2, remaining=1))
    decode.extend([
        refusal(RADIX_IN, "Digit outside base", "1 0b2", "badDigit", {"base": "b2"},
                number=2, offset=4, base=2),
        refusal(RADIX_IN, "Non-ASCII character", "1 é", "badDigit", number=2, offset=2, base=10),
        refusal(RADIX_IN, "Byte overflow", "0 256", "overflow", number=2, offset=2, group=1),
        refusal(RADIX_IN, "64-bit overflow", "18446744073709551616", "overflow",
                {"group": "g8"}, number=1, offset=0, group=8),
        refusal(RADIX_IN, "A comma without a number", "1,,2", "emptyNumber", {"delimiter": "comma"},
                number=2, offset=2),
        refusal(RADIX_IN, "A trailing semicolon", "1; ", "emptyNumber", {"delimiter": "semicolon"},
                number=2, offset=3),
        refusal(RADIX_IN, "A prefix without digits", "0x", "emptyNumber", {"base": "b16"},
                number=1, offset=0),
        refusal(RADIX_IN, "Missing comma", "1 2", "missingDelimiter", {"delimiter": "comma"},
                number=2, offset=2),
        refusal(RADIX_IN, "Short fixed-width number", "255 12", "partialNumber",
                {"delimiter": "none"}, number=2, offset=4, width=3),
        refusal(RADIX_IN, "Whitespace inside a fixed-width number", "12 3", "partialNumber",
                {"delimiter": "none"}, number=1, offset=0, width=3),
    ])
    return encode, decode


def z85_encode(data):
    assert len(data) % 4 == 0
    return bytes(Z85[(int.from_bytes(block, "big") // (85 ** power)) % 85]
                 for block in parts(data, 4) for power in range(4, -1, -1))


def z85_decode(data):
    assert len(data) % 5 == 0
    return b"".join(sum(Z85.index(c) * 85 ** i for i, c in enumerate(block[::-1])).to_bytes(4, "big")
                    for block in parts(data, 5))


def base85_vectors(rng):
    encode, decode = [], []
    reference = bytes.fromhex("864fd26fb559f75b")
    assert z85_encode(reference) == b"HelloWorld" and z85_decode(b"HelloWorld") == reference
    datasets = [("ZeroMQ reference bytes", reference), ("Zero and space groups", b"\0" * 8 + b" " * 8)]
    datasets += [(f"{n} random bytes", rng.randbytes(n)) for n in range(18)]
    for name, data in datasets:
        for adobe, fold, wrap in ((False, False, 0), (False, True, 1), (False, True, 9),
                                  (True, False, 0), (True, False, 1), (True, False, 7)):
            case = f"{name}, Ascii85 adobe={adobe}, fold={fold}, wrap={wrap}"
            params = {"variant": "ascii85", "adobe": adobe, "foldSpaces": fold}
            text = base64.a85encode(data, adobe=adobe, foldspaces=fold, wrapcol=wrap)
            back = base64.a85decode(text, adobe=adobe, foldspaces=fold)
            assert back == data
            encode.append(success(case, data, text.decode("ascii"), {**params, "wrap": wrap}))
            decode.append(success(case, text.decode("ascii"), back, params))
        for pad in (False, True):
            case = f"{name}, RFC 1924 padding={pad}"
            text = base64.b85encode(data, pad=pad)
            back = base64.b85decode(text)
            assert back == (data + bytes(-len(data) % 4) if pad else data)
            params = {"variant": "rfc1924"}
            encode.append(success(case, data, text.decode("ascii"), {**params, "padding": pad}))
            decode.append(success(case, text.decode("ascii"), back, params))
        if len(data) % 4 == 0:
            text = z85_encode(data).decode("ascii")
            back = z85_decode(text.encode("ascii"))
            assert back == data
            encode.append(success(name + ", Z85", data, text, {"variant": "z85"}))
            decode.append(success(name + ", Z85", text, back, {"variant": "z85"}))
    encode.append(refusal(B85_OUT, "Z85 needs whole units", b"012", "partialGroup",
                          {"variant": "z85"}, remaining=3))
    text = " \t<~\rz\v~>\n"
    decode.append(success("Framed Ascii85 with surrounding white space", text,
                          base64.a85decode(text.strip(), adobe=True), {"adobe": True}))
    for name, text, error, params, offset in (
        ("Non-ASCII digit", "!!é", "badCharacter", {}, 2),
        ("Form feed in Ascii85", "!!\f", "badCharacter", {}, 2),
        ("Space in Z85", "Hello World", "badCharacter", {"variant": "z85"}, 5),
        ("Line break in RFC 1924", "00000\n", "badCharacter", {"variant": "rfc1924"}, 5),
        ("Wrong opening marker", "<!z~>", "frame", {"adobe": True}, 1),
        ("Missing ending marker", "<~z", "frame", {"adobe": True}, 3),
        ("Trailing data after the marker", "<~z~>x", "frame", {"adobe": True}, 5),
        ("Shortcut inside a group", "!z", "shortcut", {}, 1),
        ("btoa shortcut with Adobe markers", "<~y~>", "badCharacter",
         {"adobe": True, "foldSpaces": True}, 2),
        ("Partial Z85 group", "HelloWor", "partialZ85", {"variant": "z85"}, 5),
        ("Single digit", "!", "partialGroup", {}, 0),
        ("Ascii85 overflow", "uuuuu", "overflow", {}, 0),
        ("Z85 overflow", "#####", "overflow", {"variant": "z85"}, 0),
        ("RFC 1924 overflow", "~~~~~", "overflow", {"variant": "rfc1924"}, 0),
    ):
        decode.append(refusal(B85_IN, name, text, error, params, offset=offset))
    return encode, decode


def arithmetic(data, key, size, order, mode):
    units = [int.from_bytes(k, order) for k in parts(key, size)]
    sign = 1 if mode == "add" else -1
    return b"".join(((int.from_bytes(chunk, order) + sign * units[i % len(units)])
                     % (1 << (8 * size))).to_bytes(size, order)
                    for i, chunk in enumerate(parts(data, size)))


def add_vectors(rng):
    cases = []
    for size in GROUPS:
        for order in ("big", "little"):
            for mode in ("add", "subtract"):
                key = (1).to_bytes(size, order) + rng.randbytes(size)
                data = bytes(size) + b"\xff" * size * 2 + rng.randbytes(size * 5)
                expected = arithmetic(data, key, size, order, mode)
                inverse = "subtract" if mode == "add" else "add"
                assert arithmetic(expected, key, size, order, inverse) == data
                params = {"width": f"w{size * 8}", "order": order, "mode": mode}
                cases.append(success(f"{size * 8} bits, {order}-endian, {mode}, repeating wired key",
                                     data, expected, params, key))
    cases += [
        success("Empty input with a key", b"", b"", {"key": value(b"\xff")}),
        refusal(ADD, "Partial key unit", b"abcd", "partialKey",
                {"width": "w32", "key": value(b"abc")}, unit=4, size=3),
        refusal(ADD, "Partial input unit", b"abc", "partialInput",
                {"width": "w16", "key": value(b"ab")}, unit=2, remaining=1),
        refusal(ADD, "Empty key", b"abc", "engine.errors.constraintLen",
                {"key": value(b"")}, name="key", actual=0, expected="at least 1"),
        refusal(ADD, "Empty wired key", b"abc", "engine.errors.constraintLen",
                wired=b"", name="key", actual=0, expected="at least 1"),
    ]
    return cases


def stride(data, offset, n, length, mode):
    if mode == "take":
        return b"".join(data[i:i + length] for i in range(offset, len(data), n))
    return data[:offset] + b"".join(data[i + length:i + n] for i in range(offset, len(data), n))


def stride_vectors(rng):
    cases = []
    for offset, n, length in ((0, 2, 1), (1, 2, 1), (2, 4, 2), (5, 6, 4), (0, 1, 1),
                              (3, 5, 0), (3, 5, 5), (100, 4, 2),
                              (1, 9007199254740991, 9007199254740990)):
        for size in (0, 1, 2, 19, 41):
            data = rng.randbytes(size)
            for mode in ("take", "drop"):
                params = {"offset": offset, "n": n, "length": length, "mode": mode}
                out = stride(data, **params)
                name = f"{size} bytes, {mode} {length} per {n} from {offset}"
                cases.append(success(name, data, out, params))
    cases += [
        refusal(STRIDE, "Zero stride", b"x", "zeroStride", {"n": 0}),
        refusal(STRIDE, "Selection longer than stride", b"x", "longLength", {"length": 3},
                n=2, length=3),
    ]
    size = 1_048_581
    result = stride((bytes(range(256)) * (size // 256 + 1))[:size], 2, 4, 2, "take")
    cases.append({
        "name": "A generated counter across storage chunks",
        "params": {"offset": 2, "n": 4, "length": 2},
        "in": {"in": {"generate": {"size": size, "pattern": "counter"}}},
        "out": {"out": {"sha256": hashlib.sha256(result).hexdigest()}},
    })
    return cases


def trips(op, config, exhaustive):
    entries = []
    for i, (name, unit, there, back_op, back) in enumerate(config):
        sizes = sorted({n // unit * unit for n in (0, 1, 2, 3, 4, 5, 7, 17, 127, 4095, 4096,
                                                   4097, 4100)})
        if exhaustive:
            sizes = list(range(0, 4101, unit))
        if i == 0:
            sizes.append(1_048_584)
        entries.append({"name": name, "there": {"params": there},
                        "back": {"op": IDS[back_op], "params": back}, "sizes": sizes, "seed": 117 + i})
    return {"source": f"Seeded random bytes through {IDS[op]} and its inverse.", "trips": entries}


def fixtures(exhaustive=False):
    rng = random.Random(239)
    rad_enc, rad_dec = radix_vectors(rng)
    b85_enc, b85_dec = base85_vectors(rng)
    for op, cases in ((RADIX_OUT, rad_enc), (RADIX_IN, rad_dec), (B85_OUT, b85_enc),
                      (B85_IN, b85_dec), (ADD, add_vectors(rng)), (STRIDE, stride_vectors(rng))):
        yield op, "vectors/made.json", {"source": SOURCES[op], "made": True,
                                       "finePieces": True, "cases": cases}
    rad_configs = []
    for unit, base, order, delim in ((1, 36, "big", "none"), (2, 16, "little", "comma"),
                                     (4, 3, "big", "lineBreak"), (8, 2, "little", "none")):
        params = {"base": f"b{base}", "group": f"g{unit}", "order": order, "delimiter": delim}
        rad_configs.append((f"Base {base}, {unit}-byte groups", unit, params, RADIX_IN, params))
    yield RADIX_OUT, "roundtrips.json", trips(RADIX_OUT, rad_configs, exhaustive)

    b85_configs = []
    for variant, unit in (("ascii85", 1), ("z85", 4), ("rfc1924", 1)):
        params = {"variant": variant}
        if variant == "ascii85":
            params["adobe"] = True
        b85_configs.append((variant, unit, {**params, "wrap": 19}, B85_IN, params))
    yield B85_OUT, "roundtrips.json", trips(B85_OUT, b85_configs, exhaustive)

    add_configs = []
    for unit in GROUPS:
        order = "big" if unit <= 2 else "little"
        params = {"width": f"w{unit * 8}", "order": order, "key": value(rng.randbytes(2 * unit))}
        add_configs.append((f"{unit * 8} bits, {order}-endian", unit, params, ADD,
                            {**params, "mode": "subtract"}))
    yield ADD, "roundtrips.json", trips(ADD, add_configs, exhaustive)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--range-root", type=Path)
    args = parser.parse_args()
    root = args.range_root or OPS
    if args.range_root:
        for op in IDS:
            (root / op).mkdir(parents=True, exist_ok=True)
            shutil.copyfile(OPS / op / "op.json", root / op / "op.json")
            shutil.copyfile(OPS / op / "texts.en.json", root / op / "texts.en.json")
    mismatches = []
    for op, rel, expected in fixtures(exhaustive=args.range_root is not None):
        path = root / op / rel
        if args.check:
            if not path.exists() or json.loads(path.read_text(encoding="utf-8")) != expected:
                mismatches.append(str(path))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(expected, indent=2) + "\n", encoding="utf-8", newline="\n")
        count = (f"{len(expected['cases'])} vectors" if "cases" in expected
                 else f"{len(expected['trips'])} trips, {sum(len(t['sizes']) for t in expected['trips'])} sizes")
        print(f"{op}/{rel}: {count}")
    if mismatches:
        raise SystemExit("Oracle differs from " + ", ".join(mismatches))


if __name__ == "__main__":
    main()

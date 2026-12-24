#!/usr/bin/env python3
"""The vectors and examples of the protocol ops: Checksum, Luhn, CMAC.

    python -I -B scripts/bitsmixer/protocol-oracle.py                     # checks every case
    python -I -B scripts/bitsmixer/protocol-oracle.py --write             # writes them
    python -I -B scripts/bitsmixer/protocol-oracle.py --cavp <folder>     # writes CMAC's cavp.json

Each op's answer is worked out here from its standard's text, in Python's integers and never the
engine's way, and held to the standard's own examples first (`selftest`), so an oracle that is
wrong stops before it writes or checks anything. SOURCES.md says where each example is.

- **Checksum:** the sums and the XOR by definition; RFC 1071's sum as Python's sum of the words with
  its carries folded in; Fletcher's second sum as each word times the number of words from it to the
  end, not as a running sum.
- **Luhn:** the check digit is the one of the ten that makes the whole number's sum a multiple of 10,
  counted from the right.
- **CMAC:** SP 800-38B section 6 with the block ciphers of cipher-oracle.py and legacy-oracle.py, the
  subkeys as polynomials over GF(2). `--cavp` takes the folder with NIST's CMACGen*.rsp and
  CMACVer*.rsp, holds the oracle to all of them, the cut MACs too, and writes those that are whole.
"""
import functools
import hashlib
import importlib.util
import json
import operator
import os
import re
import sys

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")


class Refused(Exception):
    """An op's own error: its name in texts.en.json and its values"""

    def __init__(self, key, **values):
        super().__init__(key, values)
        self.key = key
        self.values = {k: str(v) for k, v in values.items()}


# ---- values as the vectors write them ------------------------------------------------------------


def hexv(b):
    return {"hex": b.hex()}


def textv(s):
    return {"text": s}


def number(n, width=None, signed=False):
    """A number value (ENGINE.md, "The number value"): at a chosen width, or the narrowest"""
    flags = 2 | signed if width else n < 0
    if not width:
        width = 8
        while not (-(1 << (width - 1)) <= n if n < 0 else n < 1 << width):
            width *= 2
    return bytes([0, flags, width & 255, width >> 8]) + (n % (1 << width)).to_bytes(width // 8, "little")


def random_bytes(size, seed):
    """op-oracle.py's (scripts/bitsmixer/lib/generate.mjs's `random`)"""
    mask = (1 << 64) - 1
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & mask
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & mask
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & mask
        out[i:i + 8] = v.to_bytes(8, "little")[: min(8, size - i)]
    return bytes(out)


def gen(size, seed):
    return {"generate": {"pattern": "random", "size": size, "seed": seed}}


BIG = 1048576 + 4099  # past 1 MiB: the store's chunks


def value(v):
    """A vector's value: bytes, or a list of them"""
    if "text" in v:
        return v["text"].encode("utf-8")
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "generate" in v:
        g = v["generate"]
        assert g["pattern"] == "random", v
        return random_bytes(g["size"], g["seed"])
    raise ValueError(v)


# ---- Checksum ------------------------------------------------------------------------------------


def words_of(data, size, order):
    data = data + bytes(-len(data) % size)
    return [int.from_bytes(data[i:i + size], order) for i in range(0, len(data), size)]


def fletcher(data, bits, order):
    half = bits // 2
    words = words_of(data, half // 8, order)
    m = (1 << half) - 1
    first = sum(words) % m
    second = sum(w * (len(words) - i) for i, w in enumerate(words)) % m
    return second << half | first


def internet_sum(data):
    s = sum(words_of(data, 2, "big"))
    while s >> 16:
        s = (s & 0xFFFF) + (s >> 16)
    return s


def checksum(p, ins):
    data, kind = ins["in"], p["kind"]
    if kind.startswith("sum"):
        bits = int(kind[3:])
        s = sum(data)
        s = {"none": s, "ones": (1 << bits) - 1 - s % (1 << bits), "twos": -s}[p["complement"]]
        return {"out": number(s % (1 << bits), bits)}
    if kind == "xor8":
        return {"out": number(functools.reduce(operator.xor, data, 0), 8)}
    if kind == "internet":
        return {"out": number(0xFFFF - internet_sum(data), 16)}
    bits = int(kind[len("fletcher"):])
    return {"out": number(fletcher(data, bits, p["order"]), bits)}


# Known answers: (parameters, input, the checksum)
FLETCHER = [
    ("abcde", 0xC8F0, 0xF04FC729, 0xC8C6C527646362C6),
    ("abcdef", 0x2057, 0x56502D2A, 0xC8C72B276463C8C6),
    ("abcdefgh", 0x0627, 0xEBE19591, 0x312E2B28CCCAC8C6),
]
RFC1071 = bytes.fromhex("0001f203f4f5f6f7")
IP_HEADER = bytes.fromhex("450000730000400040110000c0a80001c0a800c7")
HEX_RECORDS = ["10010000214601360121470136007EFE09D2190140", "100110002146017E17C20001FF5F16002148011928",
               "10012000194E79234623965778239EDA3F01B2CAA7", "100130003F0156702B5E712B722B732146013421C7",
               "00000001FF", "0300300002337A1E", "0B0010006164647265737320676170A7"]
NMEA = [("GPGGA,092750.000,5321.6802,N,00630.3372,W,1,8,1.03,61.7,M,55.2,M,,", 0x76),
        ("GPGSA,A,3,10,07,05,02,29,04,08,13,,,,,1.72,1.03,1.38", 0x0A),
        ("GPRMC,092750.000,A,5321.6802,N,00630.3372,W,0.02,31.66,280511,,,A", 0x43)]


def checksum_standard():
    cases = [case("RFC 1071 section 3's eight bytes: the sum ddf2, its complement", {"kind": "internet"},
                  {"in": hexv(RFC1071)}, {"out": number(0x220D, 16)}),
             case("an IPv4 header, its checksum field zero", {"kind": "internet"},
                  {"in": hexv(IP_HEADER)}, {"out": number(0xB861, 16)}),
             case("the same header with its checksum in it: 0", {"kind": "internet"},
                  {"in": hexv(IP_HEADER.replace(b"\x40\x11\0\0", b"\x40\x11\xb8\x61"))}, {"out": number(0, 16)})]
    for text, want in NMEA:
        cases.append(case(f"the NMEA 0183 sentence ${text}*{want:02X}", {"kind": "xor8"}, {"in": textv(text)},
                          {"out": number(want, 8)}))
    for text, *sums in FLETCHER:
        for bits, want in zip((16, 32, 64), sums):
            cases.append(case(f"Fletcher-{bits} of {text}", {"kind": f"fletcher{bits}"}, {"in": textv(text)},
                              {"out": number(want, bits)}))
    for record in HEX_RECORDS:
        b = bytes.fromhex(record)
        cases.append(case(f"the Intel HEX record :{record}", {"kind": "sum8", "complement": "twos"},
                          {"in": hexv(b[:-1])}, {"out": number(b[-1], 8)}))
    return {"source": "RFC 1071 section 3's worked sum (ddf2) and its complement; Fletcher's three "
                      "texts, the IPv4 header, the Intel HEX records and the NMEA 0183 sentences as "
                      "their Wikipedia articles give them (read 2026-12-24)",
            "cases": cases}


def checksum_made():
    op, cases = "hash.simple.checksum", []
    kinds = [{"kind": f"sum{b}", "complement": c} for b in (8, 16, 32) for c in ("none", "ones", "twos")]
    kinds += [{"kind": "xor8"}, {"kind": "internet"}, {"kind": "fletcher16"}]
    kinds += [{"kind": f"fletcher{b}", "order": o} for b in (32, 64) for o in ("little", "big")]
    for i, params in enumerate(kinds):
        name = ", ".join(params.values())
        for n in (0, 1, 2, 3, 4, 5, 7, 8, 17, 255, 4099):
            seed = 2990 + 20 * i + n
            data = gen(n, seed) if n > 255 else hexv(random_bytes(n, seed))
            cases.append(answer(op, f"{name}, {n} bytes", params, {"in": data}))
        cases.append(answer(op, f"{name}, {BIG} bytes (past 1 MiB)", params, {"in": gen(BIG, 2990 + i)}))
        for byte, n in ((0, 8), (0xFF, 8), (0xFF, 7)):
            v = hexv(bytes([byte]) * n)
            cases.append(answer(op, f"{name}, {n} bytes of {byte:02X}", params, {"in": v}))
    # The largest second sum there is between two reductions, 4096 words of 32 bits
    cases.append(answer(op, "fletcher64, 16,400 bytes of FF", {"kind": "fletcher64"}, {"in": hexv(b"\xff" * 16400)}))
    return cases


# ---- Luhn ----------------------------------------------------------------------------------------


def shown(c):
    """A character as a message shows it"""
    return f"U+{ord(c):04X}" if ord(c) < 32 or ord(c) == 127 else c


def luhn_sum(digits):
    total = 0
    for i, d in enumerate(reversed(digits)):
        total += sum(map(int, str(int(d) * 2))) if i % 2 else int(d)
    return total % 10


def luhn(p, ins):
    text = ins["in"].decode("utf-8")
    for i, c in enumerate(text, 1):
        if c not in "0123456789 -":
            raise Refused("notDigit", found=shown(c), position=i)
    digits = text.replace(" ", "").replace("-", "")
    if not digits:
        raise Refused("noDigits")
    check = next(d for d in "0123456789" if luhn_sum(digits + d) == 0)
    return {"out": number(int(check)), "valid": bytes([luhn_sum(digits) == 0])}


def luhn_standard():
    def one(name, text, digit, valid):
        return case(name, {}, {"in": textv(text)}, {"out": number(digit), "valid": bytes([valid])})
    return {"source": "3GPP TS 23.003 annex B.3 (the IMEI 26053179 311383, its check digit 7) and the "
                      "Wikipedia article on the algorithm (1789372997, its check digit 4), read "
                      "2026-12-24. The digit after each whole number by hand: 35 + 28 = 63, so 7, "
                      "and 36 + 39 = 75, so 5",
            "cases": [one("TS 23.003 annex B.3: an IMEI's 14 digits", "26053179311383", 7, False),
                      one("the same IMEI with its check digit", "260531793113837", 7, True),
                      one("1789372997", "1789372997", 4, False),
                      one("17893729974, whole", "17893729974", 5, True)]}


def luhn_made():
    op, cases = "hash.luhn.check-digit", []

    def add(name, text):
        cases.append(answer(op, name, {}, {"in": textv(text)}))
    for d in "0123456789":
        add(f"one digit, {d}", d)
    for n in (2, 3, 15, 16, 17, 19, 100, 4097):
        digits = "".join(str(b % 10) for b in random_bytes(n, 3100 + n))
        add(f"{n} digits", digits)
        for d in "0123456789":
            if luhn_sum(digits + d) == 0:
                add(f"{n} digits and their check digit", digits + d)
    add("only zeros", "0000000000000000")
    add("a card number in groups", "4111 1111 1111 1111")
    add("a card number with hyphens", "4111-1111-1111-1111")
    add("the same, one digit wrong", "4111 1111 1111 1112")
    add("09 for 90, the change of places it can't find", "4111 1109 1111")
    add("90, the same", "4111 1190 1111")
    add("spaces and hyphens at both ends", " - 7 9-9  2 - ")
    for name, text, found, at in (("a letter", "4111 1111 1l11", "l", 12), ("a line break", "4111\n", "U+000A", 5),
                                  ("a tab", "\t4111", "U+0009", 1), ("a dot", "4111.1111", ".", 5),
                                  ("a letter after two of several bytes", "1-π", "π", 3),
                                  ("a digit of another script", "12٣", "٣", 3),
                                  ("a no-break space", "41\u00a011", "\u00a0", 3),
                                  ("a character of four bytes", "7992😀", "😀", 5)):
        cases.append(refuses(op, f"{name} is refused", {}, {"in": textv(text)}, "notDigit", found=found, position=at))
    for name, text in (("an empty text", ""), ("only spaces and hyphens", " - ")):
        cases.append(refuses(op, f"{name} is refused", {}, {"in": textv(text)}, "noDigits"))
    return cases


# ---- CMAC ----------------------------------------------------------------------------------------


@functools.cache
def module(name):
    """Another oracle here, for its block ciphers"""
    path = os.path.join(REPO, "scripts", "bitsmixer", name + ".py")
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# id: (the key's bytes, the name a message gives it)
CMAC_KEYS = {"aes128": (16, "AES-128"), "aes192": (24, "AES-192"), "aes256": (32, "AES-256"),
             "tdes2key": (16, "3DES with two keys"), "tdes3key": (24, "3DES with three keys")}


def cmac_of(encrypt, size, data):
    bits, poly = 8 * size, {16: 0x87, 8: 0x1B}[size]

    def times_x(v):
        return v * 2 ^ ((1 << bits) | poly if v >> (bits - 1) else 0)
    k1 = times_x(int.from_bytes(encrypt(bytes(size)), "big"))
    blocks = [data[i:i + size] for i in range(0, len(data), size)] or [b""]
    last = blocks.pop()
    if len(last) == size:
        last = int.from_bytes(last, "big") ^ k1
    else:
        last = int.from_bytes((last + b"\x80").ljust(size, b"\0"), "big") ^ times_x(k1)
    c = 0
    for b in [int.from_bytes(b, "big") for b in blocks] + [last]:
        c = int.from_bytes(encrypt((c ^ b).to_bytes(size, "big")), "big")
    return c.to_bytes(size, "big")


def cmac(p, ins):
    need, name = CMAC_KEYS[p["cipher"]]
    if len(p["key"]) != need:
        raise Refused("keyLength", cipher=name, need=need, size=len(p["key"]))
    if p["cipher"].startswith("aes"):
        return {"out": cmac_of(module("cipher-oracle").Aes(p["key"]).encrypt, 16, ins["in"])}
    return {"out": cmac_of(module("legacy-oracle").Des3(p["key"]).encrypt, 8, ins["in"])}


CMAC_TEXT = ("6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e51"
             "30c81c46a35ce411e5fbc1191a0a52eff69f2445df4f9b17ad2b417be66c3710")
# SP 800-38B's examples: (the cipher, its key, the MAC of the first 0, 16, ... bytes of CMAC_TEXT)
CMAC_STANDARD = [
    ("aes128", "2b7e151628aed2a6abf7158809cf4f3c", {
        0: "bb1d6929e95937287fa37d129b756746",
        16: "070a16b46b4d4144f79bdd9dd04a287c",
        20: "7d85449ea6ea19c823a7bf78837dfade",
        64: "51f0bebf7e3b9d92fc49741779363cfe",
    }),
    ("aes192", "8e73b0f7da0e6452c810f32b809079e562f8ead2522c6b7b", {
        0: "d17ddf46adaacde531cac483de7a9367",
        16: "9e99a7bf31e710900662f65e617c5184",
        20: "3d75c194ed96070444a9fa7ec740ecf8",
        64: "a1d5df0eed790f794d77589659f39a11",
    }),
    ("aes256", "603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4", {
        0: "028962f61b7bf89efc6b551f4667d983",
        16: "28a7023f452e8f82bd4bf28d8c37c35c",
        20: "156727dc0878944a023c1fe03bad6d93",
        64: "e1992190549f6ed5696a2c056c315410",
    }),
    ("tdes3key", "0123456789abcdef23456789abcdef01456789abcdef0123", {
        0: "7db0d37df936c550",
        16: "30239cf1f52e6609",
        20: "6c9f3ee4923f6be2",
        32: "99429bd0bf7904e5",
    }),
    ("tdes2key", "0123456789abcdef23456789abcdef01", {
        0: "79ce52a7f786a960",
        16: "cc18a0b79af2413b",
        20: "c06d377ecd101969",
        32: "9cd33580f9b64dfb",
    }),
]


def cmac_standard():
    cases = []
    for cipher, key, macs in CMAC_STANDARD:
        for n, mac in macs.items():
            cases.append(case(f"SP 800-38B, {CMAC_KEYS[cipher][1]}, {n} bytes", {"cipher": cipher, "key": {"hex": key}},
                              {"in": {"hex": CMAC_TEXT[:2 * n]}}, {"out": bytes.fromhex(mac)}))
    cases.append(case("RFC 4493 section 4, example 3: 40 bytes",
                      {"cipher": "aes128", "key": {"hex": CMAC_STANDARD[0][1]}}, {"in": {"hex": CMAC_TEXT[:80]}},
                      {"out": bytes.fromhex("dfa66747de9ae63030ca32611497c827")}))
    return {"source": "NIST's examples with intermediate values for SP 800-38B (AES_CMAC.pdf and "
                      "TDES_CMAC.pdf) and RFC 4493 section 4, whose other three are NIST's too",
            "cases": cases}


def cmac_made():
    op, cases = "hash.cmac.digest", []
    for i, (cipher, (size, _)) in enumerate(CMAC_KEYS.items()):
        block = 16 if cipher.startswith("aes") else 8
        key = {"hex": random_bytes(size, 3200 + i).hex()}
        for n in (0, 1, block - 1, block, block + 1, 2 * block, 2 * block + 1, 3 * block - 1, 255, 256, 4096, 16400, 16401):
            seed = 3210 + 20 * i + n
            data = gen(n, seed) if n > 256 else hexv(random_bytes(n, seed))
            cases.append(answer(op, f"{cipher}, {n} bytes", {"cipher": cipher, "key": key}, {"in": data}))
        cases.append(answer(op, f"{cipher}, {BIG} bytes (past 1 MiB)", {"cipher": cipher, "key": key},
                            {"in": gen(BIG, 3205 + i)}))
        for n in (16, 24, 32):  # any other length the engine refuses
            if n != size:
                name = f"{cipher}: a key of {n} bytes is refused"
                cases.append(refuses(op, name, {"cipher": cipher, "key": {"hex": "5a" * n}}, {"in": textv("a")},
                                     "keyLength", cipher=CMAC_KEYS[cipher][1], need=size, size=n))
    k = random_bytes(8, 3290).hex()
    k2 = random_bytes(8, 3291).hex()
    for name, cipher, key in (("two equal halves: single DES", "tdes2key", k + k),
                              ("three keys with K3 = K1, as 2-key gives it", "tdes3key", k + k2 + k),
                              ("the same two keys", "tdes2key", k + k2)):
        cases.append(answer(op, f"3DES, {name}", {"cipher": cipher, "key": {"hex": key}}, {"in": textv("BinEye's CMAC")}))
    # The two values of the subkey's top bit, for each block size
    for cipher, (size, _) in CMAC_KEYS.items():
        for b in range(4):
            key = {"hex": bytes([b * 2] * size).hex()}
            for n in (8, 16, 17):
                cases.append(answer(op, f"{cipher}, the key all {b * 2:02X}, {n} bytes", {"cipher": cipher, "key": key},
                                    {"in": {"hex": "00" * n}}))
    return cases


def cavp(folder):
    """CMAC's cavp.json from the .rsp files"""
    held, cases = 0, []
    for name in sorted(os.listdir(folder)):
        m = re.fullmatch(r"CMAC(Gen|Ver)(AES|TDES)(\d+)\.rsp", name)
        if not m:
            continue
        cipher = f"aes{m[3]}" if m[2] == "AES" else f"tdes{m[3]}key"
        with open(os.path.join(folder, name), encoding="ascii") as f:
            blocks = re.split(r"\n(?=Count = )", f.read())[1:]
        for block in blocks:
            v = dict(re.findall(r"^(\w+) = (\w+)", block, re.M))
            key = v["Key"] if "Key" in v else v["Key1"] + v["Key2"] + (v["Key3"] if m[3] == "3" else "")
            data = v["Msg"] if int(v["Mlen"]) else ""
            out, refused = compute("hash.cmac.digest", {"cipher": cipher, "key": {"hex": key}}, {"in": {"hex": data}})
            assert not refused, (name, v["Count"])
            right = out["out"].hex().startswith(v["Mac"])
            assert right == (not v.get("Result", "P").startswith("F")), (name, v["Count"])
            held += 1
            if m[1] == "Gen" and len(v["Mac"]) == 2 * len(out["out"]):
                cases.append(case(f"{name[:-4]}, count {v['Count']}, {v['Mlen']} bytes",
                                  {"cipher": cipher, "key": {"hex": key}}, {"in": {"hex": data}}, out))
    assert cases, f"no CMACGen*.rsp in {folder}"
    store(OPS_HERE["hash.cmac.digest"][0], "cavp.json", {
        "source": "NIST's CAVP response files for CMAC (cmactestvectors.zip, CAVS 11.0): the generated "
                  "MACs that aren't cut", "cases": cases})
    print(f"the CAVP files: the oracle holds to {held} cases")


# ---- the ops -------------------------------------------------------------------------------------

# id: (folder, the oracle, the made cases, the standards' files)
OPS_HERE = {
    "hash.simple.checksum": ("hash/checksum", checksum, checksum_made, {"standard.json": checksum_standard}),
    "hash.luhn.check-digit": ("hash/luhn", luhn, luhn_made, {"standard.json": luhn_standard}),
    "hash.cmac.digest": ("hash/cmac", cmac, cmac_made, {"standard.json": cmac_standard}),
}


def spec_of(op):
    with open(os.path.join(OPS, *OPS_HERE[op][0].split("/"), "op.json"), encoding="utf-8") as f:
        return json.load(f)


@functools.cache
def defaults_of(op):
    return {q["id"]: value(q["default"]) if isinstance(q["default"], dict) else q["default"]
            for q in spec_of(op)["params"]}


def compute(op, params, ins):
    """(the outputs, None) or (None, the refusal)"""
    p = dict(defaults_of(op))
    p.update({k: value(v) if isinstance(v, dict) else v for k, v in params.items()})
    ins = {k: value(v) for k, v in ins.items()}
    p.update({k: ins.pop(k) for k in list(ins) if k in p})
    try:
        return OPS_HERE[op][1](p, ins), None
    except Refused as e:
        return None, e


def written(v):
    """An output as a vector writes it"""
    if isinstance(v, bytes):
        return {"sha256": hashlib.sha256(v).hexdigest()} if len(v) > 4096 else hexv(v)
    return v


def case(name, params, ins, out):
    return {"name": name, "params": params, "in": ins, "out": {k: written(v) for k, v in out.items()}}


def answer(op, name, params, ins):
    """A made case: the oracle's outputs, or its refusal"""
    out, refused = compute(op, params, ins)
    if refused:
        return {"name": name, "params": params, "in": ins,
                "error": {"key": f"{op}.errors.{refused.key}", "values": refused.values}}
    return case(name, params, ins, out)


def refuses(op, name, params, ins, key, **values):
    """A made case that must be refused, its words said here and not only by the oracle"""
    got = answer(op, name, params, ins)
    want = {"key": f"{op}.errors.{key}", "values": {k: str(v) for k, v in values.items()}}
    assert got.get("error") == want, (name, got, want)
    return got


def same(got, want):
    """Whether an output is the one a vector writes"""
    if isinstance(got, bytes):
        if "sha256" in want:
            return hashlib.sha256(got).hexdigest() == want["sha256"]
        return got == value(want)
    return got == want


def problem_of(op, c):
    out, refused = compute(op, c.get("params", {}), c["in"])
    if "error" in c:
        want = c["error"]
        if want["key"].startswith("engine."):
            return None
        got = refused and {"key": f"{op}.errors.{refused.key}", "values": refused.values}
        return None if got == want else f"{got}, not {want}"
    if refused:
        return f"refused: {refused}"
    wrong = [k for k, want in c["out"].items() if not same(out[k], want)]
    return f"different: {', '.join(wrong)}" if wrong else None


def selftest():
    """The oracle against the standards' own examples, before anything else"""
    for op, (folder, _, _, files) in OPS_HERE.items():
        for name, make in files.items():
            for c in make()["cases"]:
                problem = problem_of(op, c)
                assert problem is None, f"{op}, {name}, {c['name']}: {problem}"
    assert internet_sum(RFC1071) == 0xDDF2


def store(folder, name, doc):
    path = os.path.join(OPS, *folder.split("/"), "vectors", name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"wrote {folder}/vectors/{name}: {len(doc['cases'])} cases, {len(text)} bytes")


def write():
    source = ("scripts/bitsmixer/protocol-oracle.py: each expected value worked out from the standard's "
              "text in Python's integers, by an oracle held to the standard's own examples first")
    for op, (folder, _, made, files) in OPS_HERE.items():
        docs = {name: make() for name, make in files.items()}
        cases = made()
        large = [c for c in cases if any("generate" in v and v["generate"]["size"] >= BIG for v in c["in"].values())]
        docs["made.json"] = {"source": source, "made": True, "finePieces": True,
                             "cases": [c for c in cases if c not in large]}
        if large:
            docs["large.json"] = {"source": source, "made": True, "cases": large}
        for name, doc in docs.items():
            store(folder, name, doc)


def check():
    checked = failures = 0
    for op, (folder, *_) in OPS_HERE.items():
        vectors = os.path.join(OPS, *folder.split("/"), "vectors")
        for name in sorted(os.listdir(vectors)):
            if not name.endswith(".json"):
                continue
            with open(os.path.join(vectors, name), encoding="utf-8") as f:
                cases = json.load(f)["cases"]
            for c in cases:
                checked += 1
                problem = problem_of(op, c)
                if problem:
                    failures += 1
                    print(f"DIFFERENT {op} / {name} / {c['name']}: {problem}")
    print(f"protocol-oracle.py: {checked} cases checked, {failures} different")
    return failures


def main():
    selftest()
    if "--write" in sys.argv[1:]:
        write()
    if "--cavp" in sys.argv[1:]:
        cavp(sys.argv[sys.argv.index("--cavp") + 1])
    sys.exit(1 if check() else 0)


if __name__ == "__main__":
    main()

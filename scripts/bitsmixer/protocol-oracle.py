#!/usr/bin/env python3
"""The vectors and examples of the protocol ops: Checksum, Luhn, CMAC, BCD, LEB128, Parse TLV.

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
- **BCD:** as the hex text of its bytes, whose digits are the half bytes.
- **LEB128:** encoded by working out how many groups of 7 bits a number takes, then writing it in
  base 128; decoded as the sum of its groups, the sign taken from the length.
- **Parse TLV:** each element cut off the front of what is left, an EMV value read again as elements
  on its own.
"""
import functools
import hashlib
import importlib.util
import itertools
import json
import operator
import os
import re
import struct
import sys
import unicodedata

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")


class Refused(Exception):
    """An op's own error: its name in texts.en.json and its values"""

    def __init__(self, key, **values):
        super().__init__(key, values)
        self.key = key
        self.values = {k: capped(str(v)) for k, v in values.items()}


def capped(s):
    """A message's value as the engine shows a long one"""
    return s if len(s) <= 256 else f"{s[:256]}…({len(s):,} characters)"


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


def integer(b):
    """An integer value read back"""
    assert b[0] == 0, b
    return int.from_bytes(b[4:], "little", signed=b[1] & 1 == 1)


def listv(kind, items):
    return {"list": {"type": kind, "items": items}}


def numbers(ns, width=None, signed=False):
    return listv("number", [hexv(number(n, width, signed)) for n in ns])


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


def repeated(size, text):
    return {"generate": {"pattern": "repeat", "size": size, "text": text}}


BIG = 1048576 + 4099  # past 1 MiB: the store's chunks


def value(v):
    """A vector's value: bytes, or a list as (its items' type, their bytes)"""
    if "list" in v:
        return v["list"]["type"], [value(i) for i in v["list"]["items"]]
    if "text" in v:
        return v["text"].encode("utf-8")
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "generate" in v:
        g = v["generate"]
        if g["pattern"] == "repeat":
            text = g["text"].encode("ascii")
            return (text * (g["size"] // len(text) + 1))[:g["size"]]
        if g["pattern"] == "counter":
            return bytes(i & 255 for i in range(g["size"]))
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
    """A character as a message shows it: quoted, or by its name when it can't be seen"""
    named = {" ": "a space", "\t": "a tab", "\n": "a line break", "\r": "a line break", "\u00a0": "a no-break space"}
    if c in named:
        return named[c]
    if 0xDC80 <= ord(c) <= 0xDCFF:
        return f"the byte 0x{ord(c) - 0xDC00:02X}"
    return f"U+{ord(c):04X}" if unicodedata.category(c) in ("Cc", "Cf", "Zs", "Zl", "Zp") else f'"{c}"'


def characters(data):
    """UTF-8's characters, a byte that is none of one as a lone surrogate"""
    return data.decode("utf-8", errors="surrogateescape")


def luhn_sum(digits):
    total = 0
    for i, d in enumerate(reversed(digits)):
        total += sum(map(int, str(int(d) * 2))) if i % 2 else int(d)
    return total % 10


def luhn(p, ins):
    text = characters(ins["in"])
    for i, c in enumerate(text, 1):
        if c not in "0123456789 -":
            raise Refused("notDigit", found=shown(c), position=i)
    digits = text.replace(" ", "").replace("-", "")
    if not digits:
        raise Refused("noDigits")
    check = next(d for d in "0123456789" if luhn_sum(digits + d) == 0)
    return {"valid": bytes([luhn_sum(digits) == 0]), "out": number(int(check))}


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


# Bytes that aren't UTF-8 after a digit: (what they are, the bytes, the first wrong one, its place)
NOT_UTF8 = [("a byte of Latin-1", b"\xe91", "E9", 1), ("a lone continuation byte", b"2\x80", "80", 2),
            ("half a character at the end", b"\xe2\x82", "E2", 1), ("a byte no character has", b"\xff", "FF", 1),
            ("a surrogate", b"\xed\xa0\x80", "ED", 1), ("an overlong zero", b"\xc0\x80", "C0", 1)]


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
    for name, text, found, at in (("a letter", "4111 1111 1l11", '"l"', 12), ("a line break", "4111\n", "a line break", 5),
                                  ("a tab", "\t4111", "a tab", 1), ("a dot", "4111.1111", '"."', 5),
                                  ("a letter after two of several bytes", "1-π", '"π"', 3),
                                  ("a digit of another script", "12٣", '"٣"', 3),
                                  ("a no-break space", "41\u00a011", "a no-break space", 3),
                                  ("a zero width space", "41\u200b11", "U+200B", 3), ("a byte order mark", "\ufeff41", "U+FEFF", 1),
                                  ("an ideographic space", "4\u3000", "U+3000", 2), ("a zero byte", "4\0", "U+0000", 2),
                                  ("a character of four bytes", "7992😀", '"😀"', 5)):
        cases.append(refuses(op, f"{name} is refused", {}, {"in": textv(text)}, "notDigit", found=found, position=at))
    for name, data, byte, at in NOT_UTF8:
        cases.append(refuses(op, f"{name} is refused", {}, {"in": hexv(b"41 1" + data)}, "notDigit",
                             found=f"the byte 0x{byte}", position=4 + at))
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
    cases.append(answer(op, "aes128, the key wired", {}, {"in": textv("a"), "key": {"hex": random_bytes(16, 3292).hex()}}))
    cases.append(refuses(op, "aes256: a wired key of 16 bytes", {"cipher": "aes256"}, {"in": textv("a"), "key": {"hex": "5a" * 16}},
                         "keyLength", cipher="AES-256", need=32, size=16))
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


# ---- BCD -----------------------------------------------------------------------------------------


def swapped(p, text):
    """Hex text with each byte's halves changed over when the low one is first"""
    return "".join(b + a for a, b in zip(text[::2], text[1::2])) if p["order"] == "low" else text


def bcd_encode(p, ins):
    digits, sign, written = "", "", ""
    for i, c in enumerate(characters(ins["in"]), 1):
        if c == " ":
            continue
        if c in "+-" and not digits and not written:
            if p["format"] != "signed":
                raise Refused("sign", found=shown(c))
            written = {"+": "C", "-": "D"}[c]
        elif c in "0123456789":
            digits += c
        else:
            raise Refused("notDigit", found=shown(c), position=i)
    if p["format"] == "signed":
        sign = written or p["plain"].upper()
        if not digits:
            raise Refused("noDigits")
    if p["format"] == "unpacked":
        return {"out": bytes(int(d) for d in digits)}
    halves = digits + sign
    if len(halves) % 2:
        fill = "zeroFirst" if sign else p["odd"]
        halves = {"zeroFirst": "0" + halves, "zeroLast": halves + "0", "fLast": halves + "F"}[fill]
    return {"out": bytes.fromhex(swapped(p, halves))}


def bcd_decode(p, ins):
    data = ins["in"]
    if p["format"] == "unpacked":
        for i, b in enumerate(data):
            if b > 9:
                raise Refused("notUnpacked", byte=f"{b:02X}", offset=i)
        return {"out": "".join(map(str, data)).encode()}
    halves, minus = swapped(p, data.hex().upper()), ""

    def refuse(key, i):
        raise Refused(key, byte=f"{data[i // 2]:02X}", offset=i // 2, nibble=halves[i])
    if p["format"] == "signed":
        if not data:
            raise Refused("noSign")
        if halves[-1] not in "CDF":
            refuse("notSign", len(halves) - 1)
        minus, halves = "-" if halves[-1] == "D" else "", halves[:-1]
        end = len(halves)
    else:
        end = halves.index("F") if p["filler"] and "F" in halves else len(halves)
    for i, h in enumerate(halves):
        if i >= end and h != "F":
            refuse("afterFiller", i)
        if i < end and h not in "0123456789":
            if p["format"] == "packed" and not halves[i:].strip("F"):
                raise Refused("endF")
            if p["format"] == "packed" and halves[i:] in ("C", "D"):
                raise Refused("signAtEnd", nibble=h)
            refuse("notDigit", i)
    return {"out": (minus + halves[:end]).encode()}


# (the digits, the parameters, the bytes)
BCD_STANDARD = [
    ("packed BCD, 91", "91", {"format": "packed"}, "91"),
    ("packed BCD, 12345, a zero in front", "12345", {"format": "packed"}, "012345"),
    ("unpacked BCD, 91", "91", {"format": "unpacked"}, "0901"),
    ("signed packed, 127", "+127", {"format": "signed"}, "127C"),
    ("signed packed, -127", "-127", {"format": "signed"}, "127D"),
    ("signed packed, +1,234.567 with its point implied", "+1234567", {"format": "signed"}, "1234567C"),
    ("GSM 03.40's +1 555 123 4567, its last F the filler", "15551234567",
     {"format": "packed", "order": "low", "odd": "fLast"}, "5155214365F7"),
]
BCD_SOURCE = ("the Wikipedia articles on binary-coded decimal (91, 12345, 127C, 127D and 1234567C) and "
              "on GSM 03.40 (the phone number), read 2026-12-24")


def bcd_encode_standard():
    return {"source": BCD_SOURCE, "cases": [
        case(name, params, {"in": textv(digits)}, {"out": bytes.fromhex(b)}) for name, digits, params, b in BCD_STANDARD]}


def bcd_decode_standard():
    cases = []
    for name, digits, params, b in BCD_STANDARD:
        params = {k: v for k, v in params.items() if k != "odd"} | ({"filler": True} if "odd" in params else {})
        text = ("0" if len(digits) % 2 and digits[0] == "1" and params == {"format": "packed"} else "") + digits
        cases.append(case(name, params, {"in": {"hex": b.lower()}}, {"out": textv(text.removeprefix("+"))}))
    return {"source": BCD_SOURCE, "cases": cases}


def bcd_formats(op):
    """Every choice of the op's parameters that counts"""
    orders = [{}, {"order": "low"}]
    if op.endswith("encode"):
        return ([{"format": "packed", "odd": o} | r for o in ("zeroFirst", "zeroLast", "fLast") for r in orders]
                + [{"format": "signed", "plain": s} | r for s in ("c", "f") for r in orders] + [{"format": "unpacked"}])
    return ([{"format": "packed", "filler": f} | r for f in (False, True) for r in orders]
            + [{"format": "signed"} | r for r in orders] + [{"format": "unpacked"}])


def digits_of(n, seed):
    return "".join(str(b % 10) for b in random_bytes(n, seed))


def said(params):
    return ", ".join(str(v) if not isinstance(v, bool) else f"{k} {str(v).lower()}" for k, v in params.items())


def bcd_encode_made():
    op, cases = "encode.bcd.encode", []
    for i, params in enumerate(bcd_formats(op)):
        texts = [""] if params["format"] != "signed" else []
        texts += ["0", "7", "00", "0123456789", "90210"] + [digits_of(n, 3300 + i) for n in (2, 3, 16, 17, 255)]
        if params["format"] == "signed":
            texts += [s + t for s in "+-" for t in ("0", "7", "42", "001", "123456789")]
        for t in texts:
            name = t if len(t) < 20 else f"{len(t)} digits"
            cases.append(answer(op, f"{said(params)}: {name or 'an empty text'}", params, {"in": textv(t)}))
        for t in ("1 2", " 12 34 5 ", "9  0"):
            cases.append(answer(op, f"{said(params)}: {t!r}, its spaces skipped", params, {"in": textv(t)}))
        for t, found, at in (("12.5", '"."', 3), ("12\n", "a line break", 3), ("1٣", '"٣"', 2), ("4x", '"x"', 2),
                             ("7😀", '"😀"', 2), ("1-2", '"-"', 2), ("1é2", '"é"', 2), ("1\t2", "a tab", 2),
                             ("12 a", '"a"', 4), ("1\u00a02", "a no-break space", 2), ("1\u202f2", "U+202F", 2)):
            cases.append(refuses(op, f"{said(params)}: {t!r} is refused", params, {"in": textv(t)}, "notDigit",
                                 found=found, position=at))
        for name, data, byte, at in NOT_UTF8:
            cases.append(refuses(op, f"{said(params)}: {name} is refused", params, {"in": hexv(b"4 1" + data)}, "notDigit",
                                 found=f"the byte 0x{byte}", position=3 + at))
        if params["format"] == "signed":
            for t in (" -12", "- 1 2", "+ 123"):
                cases.append(answer(op, f"{said(params)}: {t!r}, its spaces skipped", params, {"in": textv(t)}))
            for t in ("", "+", "-", "  ", "- "):
                cases.append(refuses(op, f"{said(params)}: {t!r} has no digits", params, {"in": textv(t)}, "noDigits"))
            cases.append(refuses(op, f"{said(params)}: two signs", params, {"in": textv("+-1")}, "notDigit",
                                 found='"-"', position=2))
        else:
            for t, found in (("-1", '"-"'), (" +12", '"+"'), ("-", '"-"')):
                cases.append(refuses(op, f"{said(params)}: {t!r}, a sign, is refused", params, {"in": textv(t)}, "sign",
                                     found=found))
        cases.append(answer(op, f"{said(params)}: {BIG} digits (past 1 MiB)", params, {"in": repeated(BIG, "1234567")}))
    return cases


def bcd_decode_made():
    op, cases = "encode.bcd.decode", []

    def add(params, b):
        shown_bytes = b.hex(" ").upper() if len(b) < 12 else f"{len(b)} bytes"
        cases.append(answer(op, f"{said(params)}: {shown_bytes or 'no bytes'}", params, {"in": hexv(b)}))
    for i, params in enumerate(bcd_formats(op)):
        for n in (0, 1, 2, 3, 8, 9, 255):
            d = digits_of(2 * n, 3350 + i)
            if params["format"] == "unpacked":
                add(params, bytes(map(int, d[:n])))
            else:
                add(params, bytes.fromhex(d))
                for end in "CDF":
                    add(params, bytes.fromhex(swapped(params | {"order": params.get("order")}, d[:-1] + end)) if n else b"")
        for b in ("FF", "12FF", "12F3FF", "123FFF", "1F23", "F1", "1F", "12A4", "4B", "0C0C", "0D", "1E", "AA", "00A0",
                  "0A", "09", "99", "10", "FFFF", "12FFFF", "F2FF", "12FC", "2C", "C2", "D2", "120C", "1FFC", "12F0", "120F"):
            add(params, bytes.fromhex(b))
        # Bytes that are digits in every format but the signed one, whose sign is refused after them
        text = "\x01\x05\x09" if params["format"] == "unpacked" else "\x12\x34\x56\x78\x09"
        cases.append(answer(op, f"{said(params)}: {BIG} bytes (past 1 MiB)", params, {"in": repeated(BIG, text)}))
    unique = {c["name"]: c for c in cases}
    return list(unique.values())


# ---- LEB128 --------------------------------------------------------------------------------------


def leb128(n, form):
    if form == "int64":  # Protobuf's: the 64 bits as an unsigned number
        assert -(1 << 63) <= n < 1 << 63
        n, form = n % (1 << 64), "unsigned"
    if form == "zigzag":
        n = 2 * n if n >= 0 else 2 * -n - 1
    groups = 1
    while not (-(1 << 7 * groups - 1) <= n < 1 << 7 * groups - 1 if form == "signed" else n < 1 << 7 * groups):
        groups += 1
    n %= 1 << 7 * groups
    return bytes(n // 128**i % 128 | (128 if i < groups - 1 else 0) for i in range(groups))


def is_float(b):
    return b[0] == 1


def leb128_encode(p, ins):
    v, out = ins["in"], b""
    is_list = isinstance(v, tuple)
    if is_list and v[1] and v[0] != "number":
        raise Refused("itemType", position=1, type=v[0])
    for i, b in enumerate(v[1] if is_list else [v], 1):
        at = {"position": i} if is_list else {}
        if is_float(b):
            raise Refused("isFloatItem" if is_list else "isFloat", value=repr(struct.unpack("<d", b[4:])[0]), **at)
        n = integer(b)
        if n < 0 and p["form"] == "unsigned":
            raise Refused("negativeItem" if is_list else "negative", value=n, **at)
        if p["form"] == "int64" and not -(1 << 63) <= n < 1 << 63:
            raise Refused("notInt64Item" if is_list else "notInt64", value=n, **at)
        out += leb128(n, p["form"])
    return {"out": out}


def leb128_numbers(p, data):
    """The numbers one by one: (the number, the offset after it)"""
    bits = {"w32": 32, "w64": 64, "w128": 128, "any": 1024}[p["width"]]
    chosen, bits = bits, 64 if p["form"] == "int64" else bits
    most, at = -(-bits // 7), 0
    while at < len(data):
        end = next((i for i in range(at, len(data)) if data[i] < 128), len(data))
        if end - at >= most and at + most < len(data):
            raise Refused("tooLong", offset=at, bytes=most, bits=bits)
        if end == len(data):
            raise Refused("cut", offset=at)
        groups = end + 1 - at
        n = sum((b & 127) * 128**i for i, b in enumerate(data[at:end + 1]))
        if p["form"] == "signed":
            n -= 128**groups if data[end] & 64 else 0
            low, high = -(1 << bits - 1), 1 << bits - 1
            if p["width"] == "any" and n >= 0:
                high = 1 << bits  # an adapted number is signed only below zero
        else:
            low, high = 0, 1 << bits
        if not low <= n < high:
            raise Refused("tooWide", offset=at, bits=bits)
        if p["form"] == "zigzag":
            n = -(n + 1) // 2 if n % 2 else n // 2
        if p["form"] == "int64":
            n -= 1 << 64 if n >> 63 else 0
            if not -(1 << chosen - 1) <= n < 1 << chosen - 1:
                raise Refused("tooWide", offset=at, bits=chosen)
        at = end + 1
        yield n, at


def failed(op, refused):
    """An output that fails while others don't"""
    return {"error": {"key": f"{op}.errors.{refused.key}", "values": refused.values}}


def leb128_decode(p, ins):
    data, found, at, fault = ins["in"], [], 0, None
    reader = leb128_numbers(p, data)
    while not p["count"] or len(found) < p["count"]:
        try:
            n, at = next(reader)
        except StopIteration:
            break
        except Refused as e:
            if not found:
                raise
            fault = Refused(e.key + "Later", **e.values, before=len(found))
            break
        found.append(n)
    if not fault and len(found) < p["count"]:
        if not found:
            raise Refused("noNumbers")
        fault = Refused("tooFew", count=len(found), expected=p["count"])
    width = {"w32": 32, "w64": 64, "w128": 128, "any": None}[p["width"]]
    signed = p["form"] != "unsigned"
    op = "bridge.leb128.decode"
    if fault:  # the first number is right whatever comes after it
        return {"first": number(found[0], width, signed), "out": failed(op, fault), "rest": failed(op, fault)}
    out = {"first": number(found[0], width, signed) if found else failed(op, Refused("noNumbers")),
           "out": numbers(found, width, signed), "rest": data[at:]}
    if len(found) > 1000:  # too many to write one by one: the list value itself (engine/list.h)
        items = [number(n, width, signed) for n in found]
        ends = list(itertools.accumulate(map(len, items)))
        index = b"".join(struct.pack("<2Q", end - len(i), len(i)) for end, i in zip(ends, items))
        assert len({len(i) for i in items}) > 1  # of one length they have no index
        out["out"] = b"".join(items) + index + b"BML1" + bytes([1, 0, 3, 0]) + struct.pack(
            "<7Q", len(found), ends[-1], 0, 0, 0, 0, 0)
    return out


# (the form, the numbers and their bytes): DWARF 5's tables 7.7 and 7.8, then Protobuf's page
LEB128_TABLES = [
    ("DWARF 5, table 7.7", "unsigned",
     [(2, "02"), (127, "7f"), (128, "8001"), (129, "8101"), (12857, "b964")]),
    ("DWARF 5, table 7.8", "signed",
     [(2, "02"), (-2, "7e"), (127, "ff00"), (-127, "817f"), (128, "8001"), (-128, "807f"), (129, "8101"), (-129, "ff7e")]),
    ("the LEB128 article", "unsigned", [(624485, "e58e26")]),
    ("the LEB128 article", "signed", [(-123456, "c0bb78")]),
    ("Protobuf's Encoding page", "unsigned", [(1, "01"), (150, "9601")]),
    ("Protobuf's Encoding page", "zigzag",
     [(0, "00"), (-1, "01"), (1, "02"), (-2, "03"), (0x7FFFFFFF, "feffffff0f"), (-0x80000000, "ffffffff0f"), (-500, "e707")]),
    ("Protobuf's Encoding page, an int64", "int64", [(-2, "feffffffffffffffff01")]),
]
LEB128_SOURCE = ("DWARF Debugging Information Format 5, tables 7.7 and 7.8; the Encoding page of Protobuf's "
                 "documentation (150, -2 as an int64, and ZigZag's table with its varints, 0xfffffffe, 0xffffffff and 999, "
                 "in groups by hand); the Wikipedia article on LEB128 (624485, -123456); read 2026-12-24")


def leb128_encode_standard():
    cases = [case(f"{source}: {n}", {"form": form}, {"in": hexv(number(n))}, {"out": bytes.fromhex(b)})
             for source, form, rows in LEB128_TABLES for n, b in rows]
    cases += [case(f"{source}, all in one list, {form}", {"form": form}, {"in": numbers([n for n, _ in rows])},
                   {"out": bytes.fromhex("".join(b for _, b in rows))}) for source, form, rows in LEB128_TABLES[:2]]
    return {"source": LEB128_SOURCE, "cases": cases}


def leb128_decode_standard():
    cases = []
    for source, form, rows in LEB128_TABLES:
        signed = form != "unsigned"
        cases.append(case(f"{source}, {form}", {"form": form}, {"in": {"hex": "".join(b for _, b in rows)}},
                          {"out": numbers([n for n, _ in rows], 64, signed), "first": number(rows[0][0], 64, signed),
                           "rest": b""}))
    return {"source": LEB128_SOURCE, "cases": cases}


def edges(bits):
    return sorted({s * ((1 << k) + d) for k in range(0, bits + 1, 7) for d in (-1, 0, 1) for s in (1, -1)}
                  | {s * ((1 << k) + d) for k in (6, 13, 31, 32, 63, 64, 127, 128) for d in (-1, 0, 1) for s in (1, -1)})


def leb128_encode_made():
    op, cases = "bridge.leb128.encode", []
    for form in ("unsigned", "signed", "zigzag", "int64"):
        ns = [n for n in edges(70) if (n >= 0 or form != "unsigned") and (form != "int64" or -(1 << 63) <= n < 1 << 63)]
        cases.append(answer(op, f"{form}: the edges of every length to 70 bits", {"form": form}, {"in": numbers(ns)}))
        for n in (0, 1, 63, 64, 127, 128, 300, (1 << 64) - 1, 1 << 64, (1 << 128) - 1, (1 << 1024) - 1):
            cases.append(answer(op, f"{form}: {n if n < 1 << 65 else f'a number of {n.bit_length()} bits'}",
                                {"form": form}, {"in": hexv(number(n))}))
        for width, signed, n in ((8, False, 255), (8, True, 127), (32, True, 5), (64, False, 0), (1024, True, 1)):
            cases.append(answer(op, f"{form}: {n} at a chosen width of {width} bits, {'' if signed else 'un'}signed",
                                {"form": form}, {"in": hexv(number(n, width, signed))}))
        for width, n in ((8, -1), (8, -128), (64, -(1 << 63)), (1024, -(1 << 1023))):
            name = n if width < 1024 else "the lowest number of 1024 bits"
            cases.append(answer(op, f"{form}: {name}, {width} bits", {"form": form}, {"in": hexv(number(n, width, True))}))
        cases.append(answer(op, f"{form}: an empty list gives no bytes", {"form": form}, {"in": numbers([])}))
        cases.append(answer(op, f"{form}: a float in a list", {"form": form},
                            {"in": listv("number", [hexv(number(1)), hexv(FLOAT_1_5)])}))
        cases.append(refuses(op, f"{form}: a float", {"form": form}, {"in": hexv(FLOAT_1_5)}, "isFloat", value="1.5"))
        cases.append(refuses(op, f"{form}: a list of texts", {"form": form}, {"in": listv("text", [textv("1")])},
                             "itemType", position=1, type="text"))
    cases.append(refuses(op, "unsigned: the third item is below zero", {}, {"in": numbers([1, 2, -3])}, "negativeItem",
                         position=3, value=-3))
    for n in (1 << 63, -(1 << 63) - 1):
        cases.append(refuses(op, f"int64: {n}", {"form": "int64"}, {"in": hexv(number(n))}, "notInt64", value=n))
        cases.append(refuses(op, f"int64: a list with {n}", {"form": "int64"}, {"in": numbers([1, n])}, "notInt64Item",
                             position=2, value=n))
    cases.append(refuses(op, "unsigned: -1", {}, {"in": hexv(number(-1))}, "negative", value=-1))
    return cases


FLOAT_1_5 = bytes([1, 1, 64, 0]) + struct.pack("<d", 1.5)


def leb128_decode_made():
    op, cases = "bridge.leb128.decode", []

    def add(name, data, **params):
        cases.append(answer(op, name, params, {"in": hexv(data) if isinstance(data, bytes) else data}))
    for form in ("unsigned", "signed", "zigzag", "int64"):
        for width, bits in (("w32", 32), ("w64", 64), ("w128", 128), ("any", 1024)):
            unsigned = form == "unsigned"
            most = -(-bits // 7)
            if form == "int64":
                most, bits = 10, min(bits, 64)
            top, low = (1 << bits) - 1 if unsigned else (1 << bits - 1) - 1, 0 if unsigned else -(1 << bits - 1)
            ns = [n for n in edges(min(bits, 140)) if low <= n <= top] + [top, low]
            both = dict(form=form, width=width)
            add(f"{form}, {width}: every length to the width", b"".join(leb128(n, form) for n in ns), **both)
            if form == "int64":  # past them its 64 bits come round to the other sign
                add(f"{form}, {width}: 2^64", leb128(1 << 64, "unsigned"), **both)
                add(f"{form}, {width}: -2 cut to 32 bits, 4294967294", bytes.fromhex("feffffff0f"), **both)
                for n in (1 << 31, -(1 << 31) - 1):
                    add(f"{form}, {width}: {n}, an int32's bounds passed by one", leb128(n, form), **both)
                    add(f"{form}, {width}: the same after a number", b"\x07" + leb128(n, form), **both)
            else:
                add(f"{form}, {width}: one past the highest", leb128(top + 1, form), **both)
            if not unsigned and form != "int64":
                add(f"{form}, {width}: one past the lowest", leb128(low - 1, form), **both)
            for pad, name in ((b"\x80", "zeros"), (b"\xff", "ones")):
                for n in (most - 1, most, most + 1):
                    for last in (b"\x00", b"\x01", b"\x0f", b"\x7f"):
                        add(f"{form}, {width}: {n} bytes of {name}, then {last.hex().upper()}", pad * n + last, **both)
                add(f"{form}, {width}: {most} bytes of {name} and no more", pad * most, **both)
        add(f"{form}: random bytes, any width", bytes(b if i % 9 else b & 127 for i, b in enumerate(random_bytes(255, 3400))) + b"\0",
            form=form, width="any")
        add(f"{form}: {BIG} bytes (past 1 MiB) counting up, 300,000 numbers of them",
            {"generate": {"pattern": "counter", "size": BIG}}, form=form, width="any", count=300000)
    add("no bytes: an empty list, and no first number", b"")
    add("no bytes, one number asked for", b"", count=1)
    add("cut after two whole numbers", bytes.fromhex("0196018080"))
    add("a text read as numbers: the first is right", bytes.fromhex("03e4bda0"))
    add("the same, one number", bytes.fromhex("03e4bda0"), count=1)
    add("cut before the number Count asks for", bytes.fromhex("0196018080"), count=3)
    add("a number too long after a whole one", b"\x05" + b"\x80" * 11 + b"\x01")
    add("a number too wide after two whole ones", b"\x05\x06" + leb128(1 << 64, "unsigned") + b"\x07")
    for n in (62, 63, 64, 69, 70):  # where 64 bits stop being enough to read a number
        for form in ("unsigned", "signed", "zigzag"):
            for v in ((1 << n) - 1, 1 << n) + ((-(1 << n), -(1 << n) - 1) if form != "unsigned" else ()):
                for width in ("w64", "w128", "any"):
                    add(f"{form}, {width}: {v}, then 1", leb128(v, form) + leb128(1, form), form=form, width=width)
    add("a cut number after the ones asked for is Rest", bytes.fromhex("0196018080"), count=2)
    add("fewer than asked for", bytes.fromhex("010203"), count=4)
    add("one, and two asked for", b"\x05", count=2)
    add("as many as asked for", bytes.fromhex("010203"), count=3)
    add("one, and the text after it", b"\x05Hello", count=1)
    add("zero written in two bytes", bytes.fromhex("8000"))
    three = {"in": hexv(bytes.fromhex("010203"))}
    cases.append(answer(op, "Count wired: 2", {}, three | {"count": hexv(number(2))}))
    # ENGINE.md, "Wired integer parameters": out of the range or a float, never clamped or rounded
    for name, v, key, more in (("16777217", number(16777217), "wiredRange", {"min": "0", "max": "16777216"}),
                               ("1.5", FLOAT_1_5, "wiredFloat", {})):
        cases.append({"name": f"Count wired: {name}", "params": {}, "in": three | {"count": hexv(v)},
                      "error": {"key": f"engine.errors.{key}", "values": {"name": "count", "value": name} | more}})
    return cases


# ---- Parse TLV -----------------------------------------------------------------------------------


def treev(v):
    """A record as a vector's "tree" writes it"""
    if isinstance(v, dict):
        return {"object": [[k, treev(x)] for k, x in v.items()]}
    if isinstance(v, list):
        return [treev(x) for x in v]
    return {"number": str(v)} if isinstance(v, int) and not isinstance(v, bool) else v


def hex_members(data):
    return {"hex": data[:65536].hex()} | ({"hexCut": True} if len(data) > 65536 else {})


class Cut(Exception):
    """The bytes end inside a header"""


def fixed_header(p, rest, offset):
    tag_size, length_size = int(p["tagSize"][1:]), int(p["lengthSize"][1:])
    header = tag_size + length_size
    if len(rest) < header:
        raise Cut
    tag = int.from_bytes(rest[:tag_size], p["order"])
    length = int.from_bytes(rest[tag_size:header], p["order"])
    whole = length if p["lengthCounts"] == "all" else header + length
    if whole < header:
        raise Refused("lengthShort", offset=offset, length=length, header=header)
    return {"tag": f"{tag:0{2 * tag_size}X}", "tagNumber": tag}, header, whole - header, length, False


def emv_header(p, rest, offset):
    tag_size = 1
    if rest[0] & 31 == 31:
        while True:
            if tag_size == len(rest):
                raise Cut
            if tag_size == 4:
                raise Refused("tagLong", offset=offset)
            tag_size += 1
            if rest[tag_size - 1] < 128:
                break
    if tag_size == len(rest):
        raise Cut
    first = rest[tag_size]
    if first == 128:
        raise Refused("lengthIndefinite", offset=offset)
    more = 0 if first < 128 else first - 128
    if first >= 128 and not 1 <= more <= 4:
        raise Refused("lengthForm", offset=offset, byte=f"{first:02X}")
    if tag_size + 1 + more > len(rest):
        raise Cut
    length = int.from_bytes(rest[tag_size + 1:tag_size + 1 + more], "big") if more else first
    return {"tag": rest[:tag_size].hex().upper()}, tag_size + 1 + more, length, length, rest[0] & 32 != 0


def tlv_elements(p, data, start, depth):
    """The elements of `data`, a view that starts at `start` in the input"""
    out, at, read = [], 0, False
    count = 0
    where = "Parent" if depth > 1 else "End"
    while at < len(data):
        rest, offset = data[at:], start + at
        count += 1
        if count > 1000000:
            raise Refused("limitElements", offset=offset)
        if p["form"] == "emv" and rest[0] == 0:
            zeros = next((i for i, b in enumerate(rest) if b), len(rest))
            out.append({"padding": True, "offset": offset, "length": zeros})
            at += zeros
            continue
        if p["form"] == "emv" and set(rest) == {255}:
            out.append({"padding": True, "offset": offset, "length": len(rest)})
            break
        try:
            said_tag, header, length, written_length, nested = (
                emv_header if p["form"] == "emv" else fixed_header)(p, rest, offset)
        except Cut:
            if depth > 1:
                raise Refused("headerPastParent", offset=offset, end=start + len(data)) from None
            if not read:
                raise Refused("headerCut", offset=offset) from None
            out.append({"trailing": True, "offset": offset, "length": len(rest),
                        "note": "These bytes after the last element are too few for a tag and a length"} | hex_members(rest))
            break
        if header + length > len(rest):
            raise Refused(f"lengthPast{where}", offset=offset, length=written_length, end=start + len(data))
        if depth > 64:
            raise Refused("depth", offset=offset)
        read = True
        body = rest[header:header + length]
        item = said_tag | {"offset": offset, "headerLength": header, "length": length}
        out.append(item | ({"children": tlv_elements(p, body, offset + header, depth + 1)} if nested else hex_members(body)))
        at += header + length
    return out


def tlv_parse(p, ins):
    if not ins["in"]:
        raise Refused("empty")
    tree = treev(tlv_elements(p, memoryview(ins["in"]), 0, 1))
    text = json.dumps(tree, ensure_ascii=False, separators=(",", ":"))
    return {"out": {"treeSha256": hashlib.sha256(text.encode()).hexdigest()} if len(text) > 4096 else {"tree": tree}}


# The phone call of the TLV article, version 2's message
PHONE_CALL = bytes.fromhex("000000040000002000110 00c3631332d3731352d39373139001000083732322d34323436".replace(" ", ""))
# RFC 2865 section 7.1's Access-Request without its 20 bytes of header
RADIUS = bytes.fromhex("01066e656d6f02120dbe708d93d413ce3196e43f782a0aee0406c0a80110050600000003")
FCI = bytes.fromhex("6F468407A0000000031010A53B500B56495341204352454449548701015F2D02656E9F38189F66049F02069F03069F1A02"
                    "95055F2A029A039C019F3704BF0C089F5A051108400840")


def tlv_standard():
    def item(tag, offset, header, value, number_too=False):
        names = {"tag": tag} | ({"tagNumber": int(tag, 16)} if number_too else {})
        return names | {"offset": offset, "headerLength": header, "length": len(value)} | {"hex": value.hex()}
    call = [item("0000", 0, 4, b"\0\0\0\x20", True), item("0011", 8, 4, b"613-715-9719", True),
            item("0010", 24, 4, b"722-4246", True)]
    radius = [item("01", 0, 2, b"nemo", True), item("02", 6, 2, bytes.fromhex("0dbe708d93d413ce3196e43f782a0aee"), True),
              item("04", 24, 2, bytes([192, 168, 1, 16]), True), item("05", 30, 2, bytes([0, 0, 0, 3]), True)]
    pdol = bytes.fromhex("9F66049F02069F03069F1A0295055F2A029A039C019F3704")
    card = [{"tag": "6F", "offset": 0, "headerLength": 2, "length": 70, "children": [
        item("84", 2, 2, bytes.fromhex("A0000000031010")),
        {"tag": "A5", "offset": 11, "headerLength": 2, "length": 59, "children": [
            item("50", 13, 2, b"VISA CREDIT"), item("87", 26, 2, b"\1"), item("5F2D", 29, 3, b"en"),
            item("9F38", 34, 3, pdol),
            {"tag": "BF0C", "offset": 61, "headerLength": 3, "length": 8, "children": [
                item("9F5A", 64, 3, bytes.fromhex("1108400840"))]}]}]}]
    return {"source": "the Wikipedia article on type-length-value (its phone call, version 2); RFC 2865 section 7.1 (the "
                      "attributes of the first Access-Request); the card's answer in the README of the bertlv Go "
                      "library, its tree by hand; read 2026-12-24",
            "cases": [case("the phone call: 2-byte tags and lengths", {"tagSize": "t2", "lengthSize": "l2"},
                           {"in": hexv(PHONE_CALL)}, {"out": {"tree": treev(call)}}),
                      case("RFC 2865 section 7.1: a length that counts the whole element", {"lengthCounts": "all"},
                           {"in": hexv(RADIUS)}, {"out": {"tree": treev(radius)}}),
                      case("a payment card's answer to SELECT", {"form": "emv"}, {"in": hexv(FCI)},
                           {"out": {"tree": treev(card)}})]}


def tlv(tag, value, form=None):
    """An EMV element, its length in the shortest form or in `form` bytes after 80 + form"""
    n = len(value)
    form = (0 if n < 128 else -(-n.bit_length() // 8)) if form is None else form
    return bytes.fromhex(tag) + (bytes([n]) if not form else bytes([128 + form]) + n.to_bytes(form, "big")) + value


def tlv_made():
    op, cases = "parse.tlv.parse", []

    def add(name, data, **params):
        cases.append(answer(op, name, params, {"in": hexv(data) if isinstance(data, bytes) else data}))
    sizes = [(t, n, o, c) for t in (1, 2, 4) for n in (1, 2, 4) for o in ("big", "little") for c in ("value", "all")]
    for i, (t, n, o, c) in enumerate(sizes):
        params = dict(tagSize=f"t{t}", lengthSize=f"l{n}", order=o, lengthCounts=c)
        name = f"tag {t}, length {n}, {o}, counting {'the value' if c == 'value' else 'all'}"

        def element(tag, value, add_to=0):
            return tag.to_bytes(t, o) + (len(value) + (t + n if c == "all" else 0) + add_to).to_bytes(n, o) + value
        top = 256**t - 1
        whole = b"".join(element(tag, random_bytes(size, 3500 + i + size)) for tag, size in ((1, 3), (top, 0), (0x81, 40)))
        add(f"{name}: three elements", whole, **params)
        add(f"{name}: one byte left over", whole + b"\x01", **params)
        add(f"{name}: all of a header but its last byte left over", whole + bytes(t + n - 1), **params)
        add(f"{name}: the last length is one too many", whole + element(2, b"abc", 1), **params)
        add(f"{name}: the first header is cut", b"\x01" * (t + n - 1), **params)
        if c == "all":
            add(f"{name}: a length of less than the header", whole + element(2, b"", -1), **params)
        else:
            add(f"{name}: zeros are elements too", bytes(2 * (t + n)), **params)
    add("no bytes", b"")
    # The first five bytes are the header: tag 1, a length of 0x11170
    add("a value of 70,000 bytes, longer than the hex shown", repeated(70005, "\1\0\1\x11\x70"), lengthSize="l4")
    add("a length of FFFFFFFF", b"\1" + b"\xff" * 4 + b"abc", lengthSize="l4")
    add(f"{BIG} zeros (past 1 MiB), over a million elements of tag 0 and no value: past the limit", repeated(2200000, "\0"))
    add("a million bytes, 300,000 and more elements", repeated(BIG, "\1\2ab"), order="big")

    emv = [
        ("an element", tlv("5A", bytes.fromhex("4111111111111111"))),
        ("tags of 1 to 4 bytes", tlv("5A", b"1") + tlv("9F38", b"2") + tlv("DFAE22", b"3") + tlv("DF818102", b"4")),
        ("a tag of 5 bytes", tlv("5A", b"1") + tlv("DF81818102", b"5")),
        ("lengths of 0, 127, 128, 255, 256", b"".join(tlv("50", bytes([65]) * n) for n in (0, 127, 128, 255, 256))),
        ("a length of 3 in each longer form", b"".join(tlv("50", b"abc", f) for f in (0, 1, 2, 3, 4))),
        ("a length starting with 80", bytes.fromhex("5080414200 00".replace(" ", ""))),
        ("a length starting with 85", bytes.fromhex("50850000000001 41".replace(" ", ""))),
        ("a length starting with FF", bytes.fromhex("5A0131 50FF41".replace(" ", ""))),
        ("zeros before, between and after the elements", b"\0" + tlv("50", b"A") + b"\0\0\0" + tlv("87", b"\1") + b"\0\0"),
        ("zeros inside a constructed one", tlv("A5", b"\0\0" + tlv("50", b"A") + b"\0")),
        ("only zeros", bytes(5)),
        ("FF to the end", tlv("50", b"A") + b"\xff" * 9),
        ("one FF at the end", tlv("50", b"A") + b"\xff"),
        ("only FF", b"\xff" * 6),
        ("zeros, then FF to the end", tlv("50", b"A") + b"\0\0\xff\xff\xff"),
        ("FF to its parent's end", tlv("70", tlv("50", b"A") + b"\xff" * 5) + tlv("87", b"\1")),
        ("FF between two elements: a tag too long", tlv("50", b"A") + b"\xff" * 5 + tlv("87", b"\1")),
        ("a tag of FF 21", bytes.fromhex("FF2103500141")),
        ("two FF and a byte that is none", tlv("50", b"A") + b"\xff\xff\1"),
        ("an empty constructed one", tlv("A5", b"")),
        ("a constructed one inside two", tlv("6F", tlv("84", b"\1") + tlv("A5", tlv("BF0C", tlv("9F5A", b"\2"))))),
        ("a child past its parent", tlv("6F", bytes.fromhex("8405A0")) + tlv("50", b"after")),
        ("a child's tag past its parent", tlv("6F", b"\x9f") + tlv("50", b"after")),
        ("a child's length past its parent", tlv("6F", b"\x84") + tlv("50", b"after")),
        ("a child's long length past its parent", tlv("6F", b"\x84\x82\1") + tlv("50", b"after")),
        ("a tag and no length at the end", tlv("50", b"A") + b"\x5a"),
        ("half a tag at the end", tlv("50", b"A") + b"\x9f"),
        ("half a length at the end", tlv("50", b"A") + b"\x5a\x82\1"),
        ("the first header is cut", b"\x9f"),
        ("zeros, then a cut header", b"\0\0\x9f"),
        ("a length past the end", tlv("50", b"A") + b"\x5a\x08\x41"),
        ("a length of FFFFFFFF", b"\x5a\x84\xff\xff\xff\xff\x41"),
    ]
    for name, data in emv:
        add(f"EMV: {name}", data, form="emv")
    deep = b""
    for _ in range(64):
        deep = tlv("A5", deep)
    add("EMV: 64 levels", deep, form="emv")
    add("EMV: 65 levels", tlv("A5", deep), form="emv")
    return cases


# ---- the ops -------------------------------------------------------------------------------------

# id: (folder, the oracle, the made cases, the standards' files)
OPS_HERE = {
    "hash.simple.checksum": ("hash/checksum", checksum, checksum_made, {"standard.json": checksum_standard}),
    "hash.luhn.check-digit": ("hash/luhn", luhn, luhn_made, {"standard.json": luhn_standard}),
    "hash.cmac.digest": ("hash/cmac", cmac, cmac_made, {"standard.json": cmac_standard}),
    "encode.bcd.encode": ("encode/bcd-encode", bcd_encode, bcd_encode_made, {"standard.json": bcd_encode_standard}),
    "encode.bcd.decode": ("encode/bcd-decode", bcd_decode, bcd_decode_made, {"standard.json": bcd_decode_standard}),
    "bridge.leb128.encode": ("bridge/leb128-encode", leb128_encode, leb128_encode_made,
                             {"standard.json": leb128_encode_standard}),
    "bridge.leb128.decode": ("bridge/leb128-decode", leb128_decode, leb128_decode_made,
                             {"standard.json": leb128_decode_standard}),
    "parse.tlv.parse": ("parse/tlv-parse", tlv_parse, tlv_made, {"standard.json": tlv_standard}),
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
    # A wired parameter: a number value where it's an integer
    p.update({k: integer(v) if isinstance(p[k], int) else v for k, v in ((k, ins.pop(k)) for k in list(ins) if k in p)})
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
    if c.get("error", {}).get("key", "").startswith("engine."):
        return None  # refused before the op runs
    out, refused = compute(op, c.get("params", {}), c["in"])
    if "error" in c:
        want = c["error"]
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

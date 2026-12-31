#!/usr/bin/env python3
"""The hashes', checksums', HMAC's and KDFs' vectors, from Python's standard library.

    python -I scripts/bitsmixer/hash-oracle.py                      # checks every case
    python -I scripts/bitsmixer/hash-oracle.py --write              # writes the made cases
    python -I scripts/bitsmixer/hash-oracle.py --standards <dir>    # writes the standards' cases

**The standards' cases** come from the standards' own files, read as data from `<dir>` (never
run): RFC 1321 section A.5 (MD5), RFC 6234 section 8.4's tests (SHA-1, SHA-2), NIST CAVP's SHA,
SHA-3 and SHAKE byte vectors (a subset: the short messages at the block edges, the first long
ones, under 1 MB together; SOURCES.md has the files and their dates), RFC 7693 Appendices A and B
(BLAKE2), the BLAKE3 repository's test_vectors/test_vectors.json, RFC 2202 and RFC 4231 (HMAC),
RFC 6070 and RFC 7914 section 11 (PBKDF2), RFC 7914 section 12 (scrypt), RFC 5869 Appendix A
(HKDF), and the CRC RevEng catalogue's check and residue of each preset. Each expected value is
the standard's, and the check below computes it again here.

**The oracles** (`ORACLES`, which op-oracle.py runs too): CPython's own MD5, SHA-1, SHA-2, SHA-3 and
BLAKE2 modules (_md5, _sha1, _sha256, _sha512, _sha3, _blake2: not OpenSSL), hashlib for SHA-512/t
and SHAKE where CPython has no module of its own, `hmac` on those (its Python construction),
hashlib.pbkdf2_hmac and hashlib.scrypt, zlib.adler32, and two written here from their standards,
not from the engine's code: HKDF from RFC 5869 section 2, and a CRC bit by bit from the RevEng
catalogue's model (Williams's section 15), both checked against their standards' cases first.
BLAKE3 has no standard-library oracle: its cases are its repository's vectors only.

**The made cases** (`--write`): empty input, lengths around each block (55, 56, 63, 64, 65, 111,
112, 127, 128, 135, 136, 137 bytes), past 1 MiB (a generated input: its digest is committed, never
its bytes), keys longer than the block, every variant, and every error.
"""
import base64
import hashlib
import hmac
import html
import json
import os
import re
import struct
import sys
import zlib

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")

# ---- the digests, CPython's own modules where it has them ---------------------------------------


def _ctor(name):
    builtin = {
        "md5": ("_md5", "md5"), "sha1": ("_sha1", "sha1"),
        "sha224": ("_sha256", "sha224"), "sha256": ("_sha256", "sha256"),
        "sha384": ("_sha512", "sha384"), "sha512": ("_sha512", "sha512"),
        "sha3_224": ("_sha3", "sha3_224"), "sha3_256": ("_sha3", "sha3_256"),
        "sha3_384": ("_sha3", "sha3_384"), "sha3_512": ("_sha3", "sha3_512"),
    }.get(name)
    if builtin:
        try:
            mod = __import__(builtin[0])
            return getattr(mod, builtin[1])
        except (ImportError, AttributeError):
            pass
    return lambda data=b"": hashlib.new(name, data)


# The ops' Hash values (HMAC, PBKDF2, HKDF) as Python's names
HASHES = {
    "md5": "md5", "sha1": "sha1", "sha224": "sha224", "sha256": "sha256", "sha384": "sha384",
    "sha512": "sha512", "sha512t224": "sha512_224", "sha512t256": "sha512_256",
    "sha3v224": "sha3_224", "sha3v256": "sha3_256", "sha3v384": "sha3_384", "sha3v512": "sha3_512",
}
# The Hash values whose cases legacy-oracle.py checks, with these hashes written there: an OpenSSL
# can lack them
LEGACY_HASHES = ("md4", "ripemd160", "whirlpool")


def digest(name, data):
    return _ctor(name)(data).digest()


def hmac_(name, key, msg):
    return hmac.new(key, msg, _ctor(name)).digest()


# ---- the number value (ENGINE.md, "The number value"): an unsigned integer at a width ---------

def number_at(v, width):
    stored = next(w for w in (8, 16, 32, 64) if w >= width)
    return bytes([0, 2, stored & 0xFF, stored >> 8]) + v.to_bytes(stored // 8, "little")


# ---- HKDF, from RFC 5869 section 2 --------------------------------------------------------------

def hkdf(name, ikm, salt, info, length, mode="both"):
    size = len(digest(name, b""))
    if mode == "expand":
        prk = ikm
    else:
        prk = hmac_(name, salt or bytes(size), ikm)
        if mode == "extract":
            return prk
    out, t, i = b"", b"", 1
    while len(out) < length:
        t = hmac_(name, prk, t + info + bytes([i]))
        out += t
        i += 1
    return out[:length]


# ---- a CRC bit by bit, from the RevEng catalogue's model (Williams, section 15) -----------------

PRESETS = {
    # value: (catalogue name, width, poly, init, refin, refout, xorout)
    "crc32IsoHdlc": ("CRC-32/ISO-HDLC", 32, 0x04C11DB7, 0xFFFFFFFF, True, True, 0xFFFFFFFF),
    "crc32Iscsi": ("CRC-32/ISCSI", 32, 0x1EDC6F41, 0xFFFFFFFF, True, True, 0xFFFFFFFF),
    "crc32Bzip2": ("CRC-32/BZIP2", 32, 0x04C11DB7, 0xFFFFFFFF, False, False, 0xFFFFFFFF),
    "crc32Mpeg2": ("CRC-32/MPEG-2", 32, 0x04C11DB7, 0xFFFFFFFF, False, False, 0),
    "crc32Jamcrc": ("CRC-32/JAMCRC", 32, 0x04C11DB7, 0xFFFFFFFF, True, True, 0),
    "crc24Openpgp": ("CRC-24/OPENPGP", 24, 0x864CFB, 0xB704CE, False, False, 0),
    "crc16Arc": ("CRC-16/ARC", 16, 0x8005, 0, True, True, 0),
    "crc16Ibm3740": ("CRC-16/IBM-3740", 16, 0x1021, 0xFFFF, False, False, 0),
    "crc16Xmodem": ("CRC-16/XMODEM", 16, 0x1021, 0, False, False, 0),
    "crc16Modbus": ("CRC-16/MODBUS", 16, 0x8005, 0xFFFF, True, True, 0),
    "crc16Kermit": ("CRC-16/KERMIT", 16, 0x1021, 0, True, True, 0),
    "crc16Usb": ("CRC-16/USB", 16, 0x8005, 0xFFFF, True, True, 0xFFFF),
    "crc8Smbus": ("CRC-8/SMBUS", 8, 0x07, 0, False, False, 0),
    "crc8MaximDow": ("CRC-8/MAXIM-DOW", 8, 0x31, 0, True, True, 0),
    "crc64Xz": ("CRC-64/XZ", 64, 0x42F0E1EBA9EA3693, 2**64 - 1, True, True, 2**64 - 1),
    "crc64Ecma182": ("CRC-64/ECMA-182", 64, 0x42F0E1EBA9EA3693, 0, False, False, 0),
}


def reflect(v, width):
    return int(format(v, f"0{width}b")[::-1], 2)


def crc_bits(data, width, poly, init, refin, refout, xorout):
    """The model's register, a bit at a time, most significant first, never a table"""
    top = 1 << (width - 1)
    mask = (1 << width) - 1
    reg = init
    for byte in data:
        if refin:
            byte = reflect(byte, 8)
        for k in range(7, -1, -1):
            bit = (byte >> k) & 1
            fb = bool(reg & top) ^ bool(bit)
            reg = (reg << 1) & mask
            if fb:
                reg ^= poly
    if refout:
        reg = reflect(reg, width)
    return (reg ^ xorout) & mask


def model_of(p):
    if p["preset"] != "custom":
        return PRESETS[p["preset"]][1:]
    w = p["width"]
    val = lambda b: int.from_bytes(b, "big") if b else 0
    return (w, val(p["poly"]), val(p["init"]), p["refin"], p["refout"], val(p["xorout"]))


# ---- the oracles (params decoded as op-oracle.py decodes them: bytes as bytes) ------------------

def _sha2(p, ins):
    return digest({"sha512t224": "sha512_224", "sha512t256": "sha512_256"}.get(
        p["variant"], p["variant"]), ins["in"])


def _blake2(fn):
    def run(p, ins):
        return fn(ins["in"], digest_size=p["length"], key=p["key"], salt=p["salt"],
                  person=p["person"]).digest()
    return run


def _blake2_ctor(name):
    try:
        import _blake2
        return getattr(_blake2, name)
    except (ImportError, AttributeError):
        return getattr(hashlib, name)


def _crc(p, ins):
    w, poly, init, refin, refout, xorout = model_of(p)
    v = crc_bits(ins["in"], w, poly, init, refin, refout, xorout)
    return number_at(v, w)


def _scrypt(p, ins):
    return hashlib.scrypt(ins["in"], salt=p["salt"], n=p["n"], r=p["r"], p=p["p"],
                          dklen=p["length"], maxmem=2**31 - 1)


ORACLES = {
    "hash.md5.digest": lambda p, ins: digest("md5", ins["in"]),
    "hash.sha1.digest": lambda p, ins: digest("sha1", ins["in"]),
    "hash.sha2.digest": _sha2,
    "hash.sha3.digest": lambda p, ins: digest(HASHES[p["variant"]], ins["in"]),
    "hash.shake.digest": lambda p, ins: hashlib.new(
        "shake_128" if p["variant"] == "shake128" else "shake_256", ins["in"]).digest(p["length"]),
    "hash.blake2.blake2b": _blake2(_blake2_ctor("blake2b")),
    "hash.blake2.blake2s": _blake2(_blake2_ctor("blake2s")),
    "hash.hmac.digest": lambda p, ins: hmac_(HASHES[p["hash"]], p["key"], ins["in"]),
    "hash.crc.checksum": _crc,
    "hash.adler32.checksum": lambda p, ins: number_at(zlib.adler32(ins["in"]), 32),
    "kdf.pbkdf2.derive": lambda p, ins: hashlib.pbkdf2_hmac(
        HASHES[p["hash"]], ins["in"], p["salt"], p["iterations"], p["length"]),
    "kdf.scrypt.derive": _scrypt,
    "kdf.hkdf.derive": lambda p, ins: hkdf(HASHES[p["hash"]], ins["in"], p["salt"], p["info"],
                                           p["length"], p["mode"]),
}

FOLDERS = {
    "hash.md5.digest": "hash/md5", "hash.sha1.digest": "hash/sha1", "hash.sha2.digest": "hash/sha2",
    "hash.sha3.digest": "hash/sha3", "hash.shake.digest": "hash/shake",
    "hash.blake2.blake2b": "hash/blake2b", "hash.blake2.blake2s": "hash/blake2s",
    "hash.blake3.digest": "hash/blake3", "hash.hmac.digest": "hash/hmac",
    "hash.crc.checksum": "hash/crc", "hash.adler32.checksum": "hash/adler32",
    "kdf.pbkdf2.derive": "kdf/pbkdf2", "kdf.scrypt.derive": "kdf/scrypt",
    "kdf.hkdf.derive": "kdf/hkdf",
}

# ---- values as the vectors write them ----------------------------------------------------------


def hexv(b):
    return {"hex": b.hex()}


def textv(s):
    return {"text": s}


def bytesv(b):
    """Text when it reads as plain ASCII, else hex"""
    try:
        s = b.decode("ascii")
        if all(32 <= ord(c) < 127 for c in s):
            return textv(s)
    except UnicodeDecodeError:
        pass
    return hexv(b)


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


def write(rel, doc):
    path = os.path.join(OPS, *rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"wrote {rel}: {len(doc['cases'])} cases, {len(text)} bytes")


# ---- the standards' cases ------------------------------------------------------------------------

def read(d, name):
    with open(os.path.join(d, name), encoding="latin-1") as f:
        return f.read()


def rfc_value(s):
    """A value as RFC 2202 writes it: 0x hex, "text", or 0xNN repeated K times"""
    s = s.strip()
    m = re.fullmatch(r"0x([0-9a-fA-F]{2}) repeated (\d+) times", s)
    if m:
        return bytes([int(m.group(1), 16)]) * int(m.group(2))
    if s.startswith("0x"):
        return bytes.fromhex(s[2:])
    if s.startswith('"') and s.endswith('"'):
        return s[1:-1].encode("ascii")
    raise ValueError(s)


def std_md5(d):
    text = read(d, "rfc1321.txt")
    text = text[text.index("A.5 Test suite"):]
    cases = []
    for m in re.finditer(r'MD5 \("((?:[^"]|\n)*?)"\) =\s*([0-9a-f]{32})', text):
        msg = re.sub(r"\s*\n\s*", "", m.group(1))
        cases.append({"name": f'A.5: MD5 ("{msg[:24]}{"…" if len(msg) > 24 else ""}")',
                      "params": {}, "in": {"in": textv(msg)}, "out": {"out": {"hex": m.group(2)}}})
    return {"source": "RFC 1321 section A.5, its test suite", "cases": cases}


def std_rfc6234(d):
    """RFC 6234 section 8.4's TEST1, TEST2_1, TEST2_2, TEST3 and TEST4 with their results"""
    text = read(d, "rfc6234.txt")
    text = re.sub(r"\n\n\n+Eastlake & Hansen[^\n]*\n\nRFC 6234[^\n]*\n", "\n", text)
    tests = {
        "TEST1": b"abc",
        "TEST2_1": b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
        "TEST2_2": b"abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmno"
                   b"ijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
        "TEST3": b"a",
        "TEST4": b"01234567012345670123456701234567" * 2,
    }
    # Each hash's table (shatest.c's `hashes`): /* n */ { TESTn, length(TESTn), repeat, 0, 0, "HEX" }
    out = {}
    for algo, key in (("SHA1", "sha1"), ("SHA224", "sha224"), ("SHA256", "sha256"),
                      ("SHA384", "sha384"), ("SHA512", "sha512")):
        body = text[text.index(f'{{ "{algo}", {algo}, {algo}HashSize,'):]
        for n in range(1, 5):
            m = re.search(r"/\* " + str(n) + r" \*/ \{ (TEST\w+), length\(\1\), (\d+), 0, 0,\s*"
                          r'((?:"[0-9A-F]+"\s*)+)\}', body)
            hexes = "".join(re.findall(r'"([0-9A-F]+)"', m.group(3))).lower()
            out.setdefault(key, []).append((m.group(1), int(m.group(2)), hexes))
    return out, tests


def cavp_dir(d, name):
    """The folder under <dir>/cavp that holds a .rsp file (the zips unpacked there)"""
    for root, _dirs, files in os.walk(os.path.join(d, "cavp")):
        if name in files:
            return root
    raise FileNotFoundError(name)


def cavp(d, name):
    """A CAVP .rsp file's cases: (byte length, message, digest or output)"""
    text = read(cavp_dir(d, name), name)
    cases = []
    for m in re.finditer(r"Len = (\d+)\s+Msg = ([0-9a-f]*)\s+(?:MD|Output) = ([0-9a-f]+)", text):
        bits = int(m.group(1))
        msg = bytes.fromhex(m.group(2))[: bits // 8]
        cases.append((bits // 8, msg, m.group(3)))
    return cases


EDGES = {0, 1, 3, 55, 56, 63, 64, 65, 71, 72, 73, 103, 104, 111, 112, 127, 128, 129, 135, 136, 137,
         143, 144, 167, 168, 169}


def cavp_subset(d, short, long, longs=2):
    picked = [c for c in cavp(d, short) if c[0] in EDGES]
    for c in cavp(d, long)[:longs]:
        picked.append(c)
    return picked


def std_sha(d):
    out, tests = std_rfc6234(d)
    docs = {}

    def rfc_cases(key, params):
        cases = []
        for t, n, want in out.get(key, []):
            msg = tests[t] * n
            if len(msg) > 1000:
                continue  # TEST3, a million "a"s: too long to commit as typed text
            cases.append({"name": f"RFC 6234 {t}" + (f" × {n}" if n > 1 else ""), "params": params,
                          "in": {"in": textv(msg.decode())}, "out": {"out": {"hex": want}}})
        return cases

    def cavp_cases(files, params, label):
        cases = []
        for short, long in files:
            for n, msg, want in cavp_subset(d, short, long):
                cases.append({"name": f"{label} {short if n <= 200 else long}: {n} bytes",
                              "params": params, "in": {"in": hexv(msg)},
                              "out": {"out": {"hex": want}}})
        return cases

    docs["hash/sha1/vectors/rfc6234.json"] = {
        "source": "RFC 6234 section 8.4 (the FIPS 180 examples: TEST1, TEST2_1, TEST4; TEST3's million \"a\"s is in made.json, generated)",
        "cases": rfc_cases("sha1", {})}
    docs["hash/sha1/vectors/cavp.json"] = {
        "source": "NIST CAVP SHA byte vectors (shabytetestvectors.zip, 2011-05-12): SHA1ShortMsg.rsp at the block edges, SHA1LongMsg.rsp's first two",
        "cases": cavp_cases([("SHA1ShortMsg.rsp", "SHA1LongMsg.rsp")], {}, "CAVP")}
    sha2 = []
    for key, v in (("sha224", "sha224"), ("sha256", "sha256"), ("sha384", "sha384"), ("sha512", "sha512")):
        sha2 += rfc_cases(key, {"variant": v})
    docs["hash/sha2/vectors/rfc6234.json"] = {
        "source": "RFC 6234 section 8.4 (the FIPS 180 examples: TEST1, TEST2_1, TEST2_2, TEST4)",
        "cases": sha2}
    cav = []
    for prefix, v in (("SHA224", "sha224"), ("SHA256", "sha256"), ("SHA384", "sha384"),
                      ("SHA512", "sha512"), ("SHA512_224", "sha512t224"), ("SHA512_256", "sha512t256")):
        cav += cavp_cases([(f"{prefix}ShortMsg.rsp", f"{prefix}LongMsg.rsp")], {"variant": v}, "CAVP")
    docs["hash/sha2/vectors/cavp.json"] = {
        "source": "NIST CAVP SHA byte vectors (shabytetestvectors.zip: the SHA-224 to SHA-512 files of 2011-05-12, SHA-512/224 and SHA-512/256 of 2017-07-10): each ShortMsg.rsp at the block edges, each LongMsg.rsp's first two",
        "cases": cav}
    cav = []
    for prefix, v in (("SHA3_224", "sha3v224"), ("SHA3_256", "sha3v256"), ("SHA3_384", "sha3v384"),
                      ("SHA3_512", "sha3v512")):
        cav += cavp_cases([(f"{prefix}ShortMsg.rsp", f"{prefix}LongMsg.rsp")], {"variant": v}, "CAVP")
    docs["hash/sha3/vectors/cavp.json"] = {
        "source": "NIST CAVP SHA-3 byte vectors (sha-3bytetestvectors.zip, 2016-01-28): each ShortMsg.rsp at the block edges (the rates 144, 136, 104 and 72 bytes), each LongMsg.rsp's first two",
        "cases": cav}
    cav = []
    for prefix, v, outlen in (("SHAKE128", "shake128", 16), ("SHAKE256", "shake256", 32)):
        for n, msg, want in cavp_subset(d, f"{prefix}ShortMsg.rsp", f"{prefix}LongMsg.rsp"):
            cav.append({"name": f"CAVP {prefix}: {n} bytes", "params": {"variant": v, "length": outlen},
                        "in": {"in": hexv(msg)}, "out": {"out": {"hex": want}}})
        text = read(cavp_dir(d, f"{prefix}VariableOut.rsp"), f"{prefix}VariableOut.rsp")
        for m in list(re.finditer(r"Outputlen = (\d+)\s+Msg = ([0-9a-f]+)\s+Output = ([0-9a-f]+)", text))[:6]:
            cav.append({"name": f"CAVP {prefix}VariableOut: {int(m.group(1)) // 8} bytes out",
                        "params": {"variant": v, "length": int(m.group(1)) // 8},
                        "in": {"in": {"hex": m.group(2)}}, "out": {"out": {"hex": m.group(3)}}})
    docs["hash/shake/vectors/cavp.json"] = {
        "source": "NIST CAVP SHAKE byte vectors (shakebytetestvectors.zip, 2016-01-28): ShortMsg.rsp at the block edges and LongMsg.rsp's first two (their 128- and 256-bit outputs), VariableOut.rsp's first six",
        "cases": cav}
    return docs


def std_blake2(d):
    text = read(d, "rfc7693.txt")
    docs = {}
    for name, op, folder, size in (("BLAKE2b-512", "b", "hash/blake2b", 64),
                                   ("BLAKE2s-256", "s", "hash/blake2s", 32)):
        m = re.search(re.escape(name) + r'\("abc"\) =((?:\s+[0-9A-F]{2})+)', text)
        want = "".join(m.group(1).split()).lower()
        docs[f"{folder}/vectors/rfc7693.json"] = {
            "source": f"RFC 7693 Appendix {'A' if op == 'b' else 'B'}, the example computation",
            "cases": [{"name": f'{name}("abc")', "params": {"length": size}, "in": {"in": textv("abc")},
                       "out": {"out": {"hex": want}}}]}
    return docs


def std_blake3(d):
    with open(os.path.join(d, "blake3_test_vectors.json"), encoding="utf-8") as f:
        tv = json.load(f)
    cases = []
    key = tv["key"].encode("ascii")
    for c in tv["cases"]:
        n = c["input_len"]
        data = bytes(i % 251 for i in range(n))
        if n <= 1024:
            value = hexv(data)
        else:
            # The longer inputs as files beside the vectors, each used by the three modes
            name = f"input-{n}.bin"
            with open(os.path.join(OPS, "hash", "blake3", "vectors", name), "wb") as f:
                f.write(data)
            value = {"file": name}
        for mode, field, extra in (("hash", "hash", {}), ("keyed", "keyed_hash", {"key": hexv(key)}),
                                   ("derive", "derive_key", {"context": tv["context_string"]})):
            want = c[field]
            lengths_ = (32, len(want) // 2) if n in (0, 1, 1024, 1025, 102400) else (len(want) // 2,)
            for length in lengths_:
                cases.append({"name": f"{mode}, {n} bytes, {length} out",
                              "params": {"mode": mode, **extra, "length": length},
                              "in": {"in": value}, "out": {"out": {"hex": want[: 2 * length]}}})
    return {"hash/blake3/vectors/test-vectors.json": {
        "source": "The BLAKE3 repository's test_vectors/test_vectors.json (BLAKE3-team/BLAKE3, read as data): every input length (bytes i mod 251, the longer ones as input-<n>.bin), each in its three modes with its 131-byte extended output, and for five lengths the default 32 bytes too. BLAKE3 has no standard-library oracle: these are its only vectors",
        "cases": cases}}


def std_hmac(d):
    docs = {}
    text = read(d, "rfc2202.txt")
    for section, hash_, nextsec in (("2. Test Cases for HMAC-MD5", "md5", "3. Test Cases for HMAC-SHA-1"),
                                    ("3. Test Cases for HMAC-SHA-1", "sha1", "4. Security Considerations")):
        body = text[text.index(section):text.index(nextsec)]
        cases = []
        seen = set()
        # RFC 2202's SHA-1 section repeats test cases 5 to 7 after the 7th, with stray lines
        # after its digest: a case ends at its first blank line, and the first of each number counts
        for block in re.split(r"\ntest_case =\s+", body)[1:]:
            number = block.split()[0]
            if number in seen:
                continue
            seen.add(number)
            lines = block.split("\n\n")[0].splitlines()
            fields = {}
            i = 0
            while i < len(lines):
                m = re.match(r"(key|data|digest)\s+=\s+(.*)$", lines[i])
                if m and m.group(1) not in fields:
                    v = m.group(2).strip()
                    while v.startswith('"') and not v.endswith('"'):
                        i += 1
                        v += " " + lines[i].strip()
                    fields[m.group(1)] = v
                i += 1
            n = len(cases) + 1
            cases.append({"name": f"RFC 2202 HMAC-{hash_.upper()} test case {n}",
                          "params": {"hash": hash_, "key": bytesv(rfc_value(fields["key"]))},
                          "in": {"in": bytesv(rfc_value(fields["data"]))},
                          "out": {"out": hexv(rfc_value(fields["digest"]))}})
        docs[hash_] = cases
    text = read(d, "rfc4231.txt")
    c4231 = []
    for n in range(1, 8):
        start = text.index(f"Test Case {n}\n")
        body = text[start:text.index("Test Case", start + 20) if n < 7 else text.index("5.  Security", start)]
        body = re.sub(r"\n+Nystrom.*?\n\nRFC 4231.*?\n", "\n", body, flags=re.S)
        fields, cur = {}, None
        for line in body.splitlines():
            m = re.match(r"\s+(Key|Data|HMAC-SHA-\d+)\s*=?\s+([0-9a-f]+)", line)  # case 3 has no "="
            if m:
                cur = m.group(1)
                fields[cur] = m.group(2)
                continue
            m = re.match(r"\s+([0-9a-f]{2,})(\s|$)", line)
            if cur and m and "=" not in line:
                fields[cur] += m.group(1)
            elif not line.strip():
                cur = None
        if n == 5:
            continue  # its outputs are truncated to 128 bits: this op gives the whole MAC
        for h in ("224", "256", "384", "512"):
            c4231.append({"name": f"RFC 4231 test case {n}, HMAC-SHA-{h}",
                          "params": {"hash": f"sha{h}", "key": hexv(bytes.fromhex(fields["Key"]))},
                          "in": {"in": hexv(bytes.fromhex(fields["Data"]))},
                          "out": {"out": {"hex": fields[f"HMAC-SHA-{h}"]}}})
    return {
        "hash/hmac/vectors/rfc2202.json": {
            "source": "RFC 2202, HMAC-MD5 and HMAC-SHA-1's seven test cases each (keys of 80 bytes: longer than the block, hashed first)",
            "cases": docs["md5"] + docs["sha1"]},
        "hash/hmac/vectors/rfc4231.json": {
            "source": "RFC 4231 section 4, test cases 1 to 4, 6 and 7 for HMAC-SHA-224, -256, -384 and -512 (test case 5 is truncated to 128 bits: this op gives the whole MAC)",
            "cases": c4231}}


def unescape(s):
    return s.encode("ascii").decode("unicode_escape").encode("latin-1")


def std_pbkdf2(d):
    text = read(d, "rfc6070.txt")
    cases = []
    for m in re.finditer(r'P = "(.*?)" \(\d+ octets\)\s+S = "(.*?)" \(\d+ octets\)\s+c = (\d+)\s+'
                         r'dkLen = (\d+)\s+Output:\s+DK = ((?:[0-9a-f]{2}\s+)+)', text):
        p, s, c, dk = unescape(m.group(1)), unescape(m.group(2)), int(m.group(3)), int(m.group(4))
        want = "".join(re.findall(r"[0-9a-f]{2}", m.group(5)))[: 2 * dk]
        cases.append({"name": f"RFC 6070: c = {c}, {len(p)}-byte password",
                      "params": {"salt": bytesv(s), "iterations": c, "hash": "sha1", "length": dk},
                      "in": {"in": bytesv(p)}, "out": {"out": {"hex": want}}})
    text = read(d, "rfc7914.txt")
    for m in re.finditer(r'PBKDF2-HMAC-SHA-256 \(P="(.*?)", S="(.*?)",\s+c=(\d+), dkLen=(\d+)\) =\s+'
                         r'((?:[0-9a-f]{2}\s+)+)', text):
        dk = int(m.group(4))
        want = "".join(re.findall(r"[0-9a-f]{2}", m.group(5)))[: 2 * dk]
        cases.append({"name": f"RFC 7914 section 11: c = {m.group(3)}",
                      "params": {"salt": textv(m.group(2)), "iterations": int(m.group(3)),
                                 "hash": "sha256", "length": dk},
                      "in": {"in": textv(m.group(1))}, "out": {"out": {"hex": want}}})
    return {"kdf/pbkdf2/vectors/rfc.json": {
        "source": "RFC 6070 (PBKDF2-HMAC-SHA1: its six cases, 16,777,216 iterations and a password with a zero byte among them) and RFC 7914 section 11 (PBKDF2-HMAC-SHA256)",
        "cases": cases}}


def std_scrypt(d):
    text = read(d, "rfc7914.txt")
    cases = []
    for m in re.finditer(r'scrypt \(P="(.*?)", S="(.*?)",\s+N=(\d+), r=(\d+), p=(\d+), dk[Ll]en=(\d+)\) =\s+'
                         r'((?:[0-9a-f]{2}\s+)+)', text):
        n, r, p, dk = (int(m.group(i)) for i in (3, 4, 5, 6))
        want = "".join(re.findall(r"[0-9a-f]{2}", m.group(7)))[: 2 * dk]
        case = {"name": f"RFC 7914 section 12: N = {n}, r = {r}, p = {p}",
                "params": {"salt": textv(m.group(2)), "n": n, "r": r, "p": p, "length": dk},
                "in": {"in": textv(m.group(1))}}
        if 128 * n * r > 256 << 20:
            # 1 GiB: past the default budget of 256 MiB, refused before it starts
            # Its own budget, the default 256 MiB, in both runners (the WebAssembly runner's is
            # 512 MiB otherwise): the refusal names it
            case["error"] = {"key": "kdf.scrypt.derive.errors.memory",
                             "values": {"needed": str(128 * n * r), "budget": str(256 << 20)}}
            case["budget"] = 256 << 20
            case["name"] += " (1 GiB: refused under the default 256 MiB budget)"
            case["oracle"] = False
        else:
            case["out"] = {"out": {"hex": want}}
        cases.append(case)
    return {"kdf/scrypt/vectors/rfc7914.json": {
        "source": "RFC 7914 section 12, its four cases; the fourth (N = 1,048,576, r = 8: 1 GiB) is past the default memory budget and refused before it starts",
        "cases": cases}}


def std_hkdf(d):
    text = read(d, "rfc5869.txt")
    text = text[text.index("Appendix A.  Test Vectors"):]
    cases = []
    for block in re.split(r"\nA\.\d+\.  Test Case \d+", text)[1:]:
        block = re.sub(r"\n+Krawczyk.*?\n\nRFC 5869.*?\n", "\n", block, flags=re.S)
        fields, cur = {}, None
        for line in block.splitlines():
            m = re.match(r"\s+(Hash|IKM|salt|info|L|PRK|OKM)\s*=\s*(.*)$", line)
            if m:
                cur = m.group(1)
                fields[cur] = m.group(2).strip()
                continue
            m = re.match(r"\s+([0-9a-f]+)(\s|$)", line)
            if cur and m and "=" not in line and not fields[cur].rstrip().endswith("octets)"):
                fields[cur] += " " + m.group(1)
            else:
                cur = None
        def hx(v):
            v = re.sub(r"\(\d+ octets\)", "", v).strip()
            return bytes.fromhex(v[2:].replace(" ", "")) if v.startswith("0x") else b""
        hash_ = {"SHA-256": "sha256", "SHA-1": "sha1"}[fields["Hash"]]
        n = len(cases) // 3 + 1
        base = {"hash": hash_, "salt": hexv(hx(fields["salt"])), "info": hexv(hx(fields["info"]))}
        L = int(fields["L"])
        cases.append({"name": f"RFC 5869 A.{n}: extract and expand", "params": {"mode": "both", **base, "length": L},
                      "in": {"in": hexv(hx(fields["IKM"]))}, "out": {"out": hexv(hx(fields["OKM"]))}})
        cases.append({"name": f"RFC 5869 A.{n}: extract only (the PRK)",
                      "params": {"mode": "extract", "hash": hash_, "salt": base["salt"]},
                      "in": {"in": hexv(hx(fields["IKM"]))}, "out": {"out": hexv(hx(fields["PRK"]))}})
        cases.append({"name": f"RFC 5869 A.{n}: expand only (from the PRK)",
                      "params": {"mode": "expand", "hash": hash_, "info": base["info"], "length": L},
                      "in": {"in": hexv(hx(fields["PRK"]))}, "out": {"out": hexv(hx(fields["OKM"]))}})
    return {"kdf/hkdf/vectors/rfc5869.json": {
        "source": "RFC 5869 Appendix A, its seven test cases (SHA-256 and SHA-1), each whole, extract only (its PRK) and expand only (from its PRK)",
        "cases": cases}}


def std_crc(d):
    page = html.unescape(re.sub(r"<[^>]+>", "", read(d, "crc-catalogue.htm")))
    cases = []
    for value, (name, w, poly, init, refin, refout, xorout) in PRESETS.items():
        m = re.search(r"width=(\d+)\s+poly=0x([0-9a-f]+)\s+init=0x([0-9a-f]+)\s+refin=(\w+)\s+"
                      r"refout=(\w+)\s+xorout=0x([0-9a-f]+)\s+check=0x([0-9a-f]+)\s+"
                      r"residue=0x([0-9a-f]+)\s+name=\"" + re.escape(name) + '"', page)
        if not m:
            raise ValueError(f"{name} isn't in the catalogue")
        got = (int(m.group(1)), int(m.group(2), 16), int(m.group(3), 16), m.group(4) == "true",
               m.group(5) == "true", int(m.group(6), 16))
        if got != (w, poly, init, refin, refout, xorout):
            raise ValueError(f"{name}: the catalogue says {got}")
        check, residue = int(m.group(7), 16), int(m.group(8), 16)
        width = w
        cases.append({"name": f"{name}: check (\"123456789\")", "params": {"preset": value},
                      "in": {"in": textv("123456789")}, "out": {"out": hexv(number_at(check, width))}})
        # The residue: the register after a codeword (the message and its CRC, in the order the
        # CRC is sent: least significant byte first when reflected), before the final XOR
        crc = check
        code = crc.to_bytes(w // 8, "little" if refout else "big")
        cases.append({"name": f"{name}: residue (\"123456789\" and its CRC)", "params": {"preset": value},
                      "in": {"in": hexv(b"123456789" + code)},
                      "out": {"out": hexv(number_at(residue ^ xorout, width))}})
        # The same model as Custom
        cases.append({"name": f"{name} as Custom: check", "params": {
            "preset": "custom", "width": w, "poly": hexv(poly.to_bytes((w + 7) // 8, "big")),
            "init": hexv(init.to_bytes((w + 7) // 8, "big")), "refin": refin, "refout": refout,
            "xorout": hexv(xorout.to_bytes((w + 7) // 8, "big"))},
            "in": {"in": textv("123456789")}, "out": {"out": hexv(number_at(check, width))}})
    # Adler-32: RFC 1950 gives no vectors; zlib's own (Wikipedia's "Wikipedia") are made.json's
    return {"hash/crc/vectors/reveng.json": {
        "source": "The CRC RevEng catalogue (reveng.sourceforge.io/crc-catalogue/all.htm, read 2026-11-24): each preset's parameters, its check (the CRC of \"123456789\") and its residue (the register after a codeword, before the final XOR: the op gives it XORed with xorout), and the same model typed as Custom",
        "cases": cases}}


def standards(d):
    docs = {}
    docs["hash/md5/vectors/rfc1321.json"] = std_md5(d)
    docs.update(std_sha(d))
    docs.update(std_blake2(d))
    docs.update(std_blake3(d))
    docs.update(std_hmac(d))
    docs.update(std_pbkdf2(d))
    docs.update(std_scrypt(d))
    docs.update(std_hkdf(d))
    docs.update(std_crc(d))
    for rel, doc in docs.items():
        write(rel, doc)


# ---- the made cases -------------------------------------------------------------------------------

LENGTHS = [0, 1, 3, 55, 56, 63, 64, 65, 111, 112, 127, 128, 135, 136, 137]
BIG = 1048576 + 4099  # past 1 MiB: the store's chunks


def oracle_case(op, name, params, data_value, data):
    p = dict(DEFAULTS[op])
    for k, v in params.items():
        p[k] = bytes.fromhex(v["hex"]) if isinstance(v, dict) and "hex" in v else (
            v["text"].encode() if isinstance(v, dict) and "text" in v else v)
    out = ORACLES[op](p, {"in": data})
    # A large output as its SHA-256 (ENGINE.md, "How to add an op")
    want = {"sha256": hashlib.sha256(out).hexdigest()} if len(out) > 4096 else hexv(out)
    return {"name": name, "params": params, "in": {"in": data_value}, "out": {"out": want}}


def lengths(op, params, label, seed):
    cases = []
    for n in LENGTHS:
        data = random_bytes(n, seed + n)
        cases.append(oracle_case(op, f"{label}{n} bytes", params, hexv(data), data))
    data = random_bytes(BIG, seed)
    cases.append(oracle_case(op, f"{label}{BIG} bytes (past 1 MiB)", params, gen(BIG, seed), data))
    return cases


def defaults_of(op):
    with open(os.path.join(OPS, *FOLDERS[op].split("/"), "op.json"), encoding="utf-8") as f:
        spec = json.load(f)
    out = {}
    for q in spec["params"]:
        d = q["default"]
        out[q["id"]] = bytes.fromhex(d["hex"]) if isinstance(d, dict) else d
    return out


DEFAULTS = {}


def made():
    for op in ORACLES:
        DEFAULTS[op] = defaults_of(op)
    src = "Made for task 136: every expected value from Python's standard library (scripts/bitsmixer/hash-oracle.py: CPython's own hash modules, hmac, hashlib's pbkdf2_hmac and scrypt, zlib.adler32, and its own HKDF and CRC from their standards)"
    docs = {}
    docs["hash/md5/vectors/made.json"] = lengths("hash.md5.digest", {}, "", 1360)
    docs["hash/sha1/vectors/made.json"] = lengths("hash.sha1.digest", {}, "", 1361)
    cases = []
    for i, v in enumerate(["sha224", "sha256", "sha384", "sha512", "sha512t224", "sha512t256"]):
        cases += lengths("hash.sha2.digest", {"variant": v}, f"{v}, ", 1370 + 20 * i)
    docs["hash/sha2/vectors/made.json"] = cases
    cases = []
    for i, v in enumerate(["sha3v224", "sha3v256", "sha3v384", "sha3v512"]):
        cases += lengths("hash.sha3.digest", {"variant": v}, f"{v}, ", 1500 + 20 * i)
    docs["hash/sha3/vectors/made.json"] = cases
    cases = []
    for i, v in enumerate(["shake128", "shake256"]):
        cases += lengths("hash.shake.digest", {"variant": v, "length": 32}, f"{v}, ", 1600 + 20 * i)
        for n in (1, 167, 168, 169, 4096, 1048576):
            data = random_bytes(200, 1650 + n)
            cases.append(oracle_case("hash.shake.digest", f"{v}, {n} bytes out", {"variant": v, "length": n},
                                     hexv(data), data))
    docs["hash/shake/vectors/made.json"] = cases
    for op, folder, mx, salt, seed in (("hash.blake2.blake2b", "hash/blake2b", 64, 16, 1700),
                                       ("hash.blake2.blake2s", "hash/blake2s", 32, 8, 1800)):
        cases = lengths(op, {}, "", seed)
        key = random_bytes(mx, seed + 1)
        cases += lengths(op, {"key": hexv(key)}, f"a {mx}-byte key, ", seed + 2)
        for length in (1, mx // 2, mx):
            data = random_bytes(100, seed + length)
            cases.append(oracle_case(op, f"{length} bytes out", {"length": length}, hexv(data), data))
            cases.append(oracle_case(op, f"keyed, {length} bytes out", {"length": length, "key": hexv(key[:7])},
                                     hexv(data), data))
        s = random_bytes(salt, seed + 3)
        data = random_bytes(300, seed + 4)
        cases.append(oracle_case(op, "a key, a salt and a personalisation", {
            "key": hexv(key[:16]), "salt": hexv(s), "person": textv("BinEye" + "!" * (salt - 6))}, hexv(data), data))
        cases.append(oracle_case(op, "a short salt and personalisation (zero-padded)", {
            "key": hexv(key[:16]), "salt": hexv(s[:3]), "person": textv("ab")}, hexv(data), data))
        cases.append({"name": "a salt without a key is refused", "params": {"salt": hexv(s)},
                      "in": {"in": hexv(data)}, "error": f"{op}.errors.needsKey"})
        cases.append({"name": "a personalisation without a key is refused", "params": {"person": textv("x")},
                      "in": {"in": hexv(data)}, "error": f"{op}.errors.needsKey"})
        docs[f"{folder}/vectors/made.json"] = cases
    docs["hash/blake3/vectors/made.json"] = [
        {"name": "a 31-byte key is refused", "params": {"mode": "keyed", "key": hexv(bytes(31))},
         "in": {"in": textv("abc")}, "error": {"key": "engine.errors.constraintLen",
                                               "values": {"name": "key", "actual": "31", "expected": "32"}}},
        {"name": "an empty key is refused", "params": {"mode": "keyed"},
         "in": {"in": textv("abc")}, "error": {"key": "engine.errors.constraintLen",
                                               "values": {"name": "key", "actual": "0", "expected": "32"}}},
        {"name": "a wired 5-byte key is refused", "params": {"mode": "keyed"},
         "in": {"in": textv("abc"), "key": hexv(bytes(5))},
         "error": {"key": "engine.errors.constraintLen",
                   "values": {"name": "key", "actual": "5", "expected": "32"}}},
    ]
    # The key is hidden in the other two modes, and its length isn't looked at there. The digests
    # are test_vectors.json's for the 0-byte input
    context = "BLAKE3 2019-12-27 16:29:52 test vectors context"
    for mode, more, known in (
        ("hash", {}, "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262"),
        ("derive", {"context": context}, "2cc39783c223154fea8dfb7c1b1660f2ac2dcbd1c1de8277b0b0dd39b7e50d7d"),
    ):
        docs["hash/blake3/vectors/made.json"] += [
            {"name": f"{mode}: a hidden 5-byte key, typed", "params": {"mode": mode, "key": hexv(bytes(5)), **more},
             "in": {"in": hexv(b"")}, "out": {"out": {"hex": known}}},
            {"name": f"{mode}: a hidden 5-byte key, wired", "params": {"mode": mode, **more},
             "in": {"in": hexv(b""), "key": hexv(bytes(5))}, "out": {"out": {"hex": known}}},
        ]
    cases = []
    for i, h in enumerate(HASHES):
        key = random_bytes(20, 1900 + i)
        cases += lengths("hash.hmac.digest", {"hash": h, "key": hexv(key)}, f"{h}, ", 1900 + 30 * i)[::4]
        long_key = random_bytes(200, 1950 + i)
        data = random_bytes(77, 1960 + i)
        cases.append(oracle_case("hash.hmac.digest", f"{h}, a 200-byte key (hashed first)",
                                 {"hash": h, "key": hexv(long_key)}, hexv(data), data))
        cases.append(oracle_case("hash.hmac.digest", f"{h}, an empty key", {"hash": h}, hexv(data), data))
    cases += lengths("hash.hmac.digest", {"hash": "sha256", "key": textv("key")}, "sha256, every length, ", 2100)
    docs["hash/hmac/vectors/made.json"] = cases
    cases = []
    for i, preset in enumerate(PRESETS):
        for n in (0, 1, 7, 8, 9, 63, 64, 65, 1000):
            data = random_bytes(n, 2200 + 10 * i + n)
            cases.append(oracle_case("hash.crc.checksum", f"{PRESETS[preset][0]}, {n} bytes",
                                     {"preset": preset}, hexv(data), data))
        data = random_bytes(BIG, 2300 + i)
        cases.append(oracle_case("hash.crc.checksum", f"{PRESETS[preset][0]}, {BIG} bytes (past 1 MiB)",
                                 {"preset": preset}, gen(BIG, 2300 + i), data))
    # Custom: widths the presets don't have, a reflected input with a plain output and back
    for w, poly, init, ri, ro, xo in ((3, 0x3, 0x7, True, True, 0), (5, 0x15, 0, False, False, 0x1F),
                                      (7, 0x09, 0, False, False, 0), (12, 0x80F, 0, False, True, 0),
                                      (13, 0x1CF5, 0, False, False, 0), (31, 0x04C11DB7, 0x7FFFFFFF, True, True, 0x7FFFFFFF),
                                      (40, 0x0004820009, 0, False, False, 0xFFFFFFFFFF),
                                      (16, 0x1021, 0xFFFF, True, False, 0), (64, 0x000000000000001B, 0, True, True, 0)):
        nb = (w + 7) // 8
        params = {"preset": "custom", "width": w, "poly": hexv(poly.to_bytes(nb, "big")),
                  "init": hexv(init.to_bytes(nb, "big")), "refin": ri, "refout": ro,
                  "xorout": hexv(xo.to_bytes(nb, "big"))}
        for n in (0, 9, 100, 1031):
            data = b"123456789" if n == 9 else random_bytes(n, 2400 + w + n)
            cases.append(oracle_case("hash.crc.checksum", f"Custom width {w}{', refin' if ri else ''}{', refout' if ro else ''}, {n} bytes",
                                     params, bytesv(data), data))
    cases.append({"name": "Custom: a poly wider than the width is refused", "params": {
        "preset": "custom", "width": 8, "poly": hexv(b"\x01\x07")}, "in": {"in": textv("x")},
        "error": {"key": "hash.crc.checksum.errors.tooWide", "values": {"name": "poly", "bits": "9", "width": "8"}}})
    cases.append({"name": "Custom: an init wider than the width is refused", "params": {
        "preset": "custom", "width": 16, "poly": hexv(b"\x10\x21"), "init": hexv(b"\x01\x00\x00")}, "in": {"in": textv("x")},
        "error": {"key": "hash.crc.checksum.errors.tooWide", "values": {"name": "init", "bits": "17", "width": "16"}}})
    docs["hash/crc/vectors/made.json"] = cases
    cases = []
    for n in (0, 1, 3, 5551, 5552, 5553, 65536, 100000):
        data = random_bytes(n, 2500 + n) if n != 3 else b"abc"
        cases.append(oracle_case("hash.adler32.checksum", f"{n} bytes", {}, hexv(data) if n <= 6000 else gen(n, 2500 + n), data))
    data = b"\xff" * 20000
    cases.append(oracle_case("hash.adler32.checksum", "20,000 bytes of 0xFF (the sums' largest steps)", {},
                             {"base64": base64.b64encode(data).decode()}, data))
    data = b"Wikipedia"
    cases.append(oracle_case("hash.adler32.checksum", "\"Wikipedia\" (0x11E60398)", {}, textv("Wikipedia"), data))
    data = random_bytes(BIG, 2600)
    cases.append(oracle_case("hash.adler32.checksum", f"{BIG} bytes (past 1 MiB)", {}, gen(BIG, 2600), data))
    docs["hash/adler32/vectors/made.json"] = cases
    cases = []
    for i, h in enumerate(HASHES):
        pw = random_bytes(13 + i, 2700 + i)
        salt = random_bytes(16, 2720 + i)
        for it, length in ((1, 16), (2, 100), (1000, 32)):
            cases.append(oracle_case("kdf.pbkdf2.derive", f"{h}, {it} iterations, {length} bytes",
                                     {"hash": h, "salt": hexv(salt), "iterations": it, "length": length},
                                     hexv(pw), pw))
    pw = random_bytes(300, 2750)
    cases.append(oracle_case("kdf.pbkdf2.derive", "a 300-byte password (longer than the block: hashed first)",
                             {"hash": "sha256", "salt": textv("salt"), "iterations": 10, "length": 32}, hexv(pw), pw))
    cases.append(oracle_case("kdf.pbkdf2.derive", "an empty password and salt",
                             {"hash": "sha256", "iterations": 5, "length": 32}, hexv(b""), b""))
    cases.append(oracle_case("kdf.pbkdf2.derive", "20,000 iterations, 3 blocks (sha256)",
                             {"hash": "sha256", "salt": textv("NaCl"), "iterations": 20000, "length": 80},
                             textv("password"), b"password"))
    docs["kdf/pbkdf2/vectors/made.json"] = cases
    cases = []
    for n, r, p, length in ((2, 1, 1, 16), (4, 2, 3, 40), (16, 1, 1, 64), (32, 3, 2, 33), (256, 1, 1, 64),
                            (1024, 8, 1, 64), (16384, 1, 1, 32)):
        pw = random_bytes(9, 2800 + n + r)
        salt = random_bytes(16, 2810 + n + p)
        cases.append(oracle_case("kdf.scrypt.derive", f"N = {n}, r = {r}, p = {p}, {length} bytes",
                                 {"salt": hexv(salt), "n": n, "r": r, "p": p, "length": length}, hexv(pw), pw))
    err = lambda name, params, key, values: {"name": name, "params": params, "in": {"in": textv("pw")},
                                             "error": {"key": f"kdf.scrypt.derive.errors.{key}", "values": values}}
    cases.append(err("N = 3 isn't a power of two", {"n": 3}, "notPowerOfTwo", {"n": "3"}))
    cases.append(err("N = 1000 isn't a power of two", {"n": 1000}, "notPowerOfTwo", {"n": "1000"}))
    cases.append(err("r × p = 2^30 is refused", {"n": 2, "r": 32768, "p": 32768}, "rp", {"rp": "1073741824"}))
    cases.append(err("N = 65536 with r = 1 is refused (N < 2^16)", {"n": 65536, "r": 1}, "nr", {"n": "65536", "r": "1"}))
    # Its own budget, 256 MiB, in both runners: the refusal names it and the memory needed
    cases.append({"name": "N = 2^21, r = 8: 2 GiB, past a 256 MiB budget", "params": {"n": 2097152, "r": 8},
                  "in": {"in": textv("pw")}, "budget": 256 << 20,
                  "error": {"key": "kdf.scrypt.derive.errors.memory",
                            "values": {"needed": str(128 * 2097152 * 8), "budget": str(256 << 20)}}})
    docs["kdf/scrypt/vectors/made.json"] = cases
    cases = []
    for i, h in enumerate(HASHES):
        ikm = random_bytes(22, 2900 + i)
        salt = random_bytes(13, 2920 + i)
        info = random_bytes(10, 2940 + i)
        size = len(digest(HASHES[h], b""))
        for mode, params in (("both", {"salt": hexv(salt), "info": hexv(info), "length": 42}),
                             ("both", {"length": 255 * size}),
                             ("extract", {"salt": hexv(salt)}),
                             ("extract", {}),
                             ("expand", {"info": hexv(info), "length": 100})):
            data = ikm if mode != "expand" else random_bytes(size, 2960 + i)
            label = ", ".join(k for k in params if k != "length")
            cases.append(oracle_case("kdf.hkdf.derive", f"{h}, {mode}{', ' + label if label else ', no salt'}, {params.get('length', size)} bytes",
                                     {"mode": mode, "hash": h, **params}, hexv(data), data))
    cases.append({"name": "255 × 32 + 1 bytes of SHA-256 is refused", "params": {"hash": "sha256", "length": 8161},
                  "in": {"in": textv("ikm")}, "error": {"key": "kdf.hkdf.derive.errors.tooLong", "values": {
                      "length": "8161", "hash": "SHA-256", "max": "8160", "size": "32"}}})
    cases.append({"name": "expand only from a PRK shorter than the hash is refused", "params": {
        "mode": "expand", "hash": "sha256", "length": 16}, "in": {"in": hexv(bytes(31))},
        "error": {"key": "kdf.hkdf.derive.errors.shortPrk", "values": {"size": "31", "min": "32"}}})
    docs["kdf/hkdf/vectors/made.json"] = cases
    for rel, cs in docs.items():
        write(rel, {"source": src, "made": True, "cases": cs})


# ---- checking: every case of these ops, computed here ---------------------------------------------

def value(v, folder):
    if "text" in v:
        return v["text"].encode("utf-8")
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "base64" in v:
        return base64.b64decode(v["base64"])
    if "generate" in v:
        g = v["generate"]
        if g["pattern"] == "random":
            return random_bytes(g["size"], g.get("seed", 0))
        if g["pattern"] == "counter":
            return bytes(i & 0xFF for i in range(g["size"]))
    raise ValueError(v)


def check():
    failures = checked = 0
    for op, folder in FOLDERS.items():
        DEFAULTS[op] = defaults_of(op)
        vdir = os.path.join(OPS, *folder.split("/"), "vectors")
        for name in sorted(os.listdir(vdir)):
            if not name.endswith(".json") or name == "wired.json":
                continue
            with open(os.path.join(vdir, name), encoding="utf-8") as f:
                doc = json.load(f)
            for case in doc["cases"]:
                if "out" not in case or op not in ORACLES:
                    continue
                p = dict(DEFAULTS[op])
                for k, v in case.get("params", {}).items():
                    p[k] = value(v, vdir) if isinstance(v, dict) else v
                if p.get("hash") in LEGACY_HASHES:
                    continue
                ins = {k: value(v, vdir) for k, v in case["in"].items()}
                got = ORACLES[op](p, ins)
                want = case["out"]["out"]
                ok = (hashlib.sha256(got).hexdigest() == want["sha256"]) if "sha256" in want else got == value(want, vdir)
                checked += 1
                if not ok:
                    failures += 1
                    print(f"DIFFERENT {op} / {name} / {case['name']}: {got.hex()[:80]}")
    print(f"hash-oracle.py: {checked} cases checked, {failures} different")
    return failures


def main():
    args = sys.argv[1:]
    if "--standards" in args:
        standards(args[args.index("--standards") + 1])
    if "--write" in args:
        made()
    sys.exit(1 if check() else 0)


if __name__ == "__main__":
    main()

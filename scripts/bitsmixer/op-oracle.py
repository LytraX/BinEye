#!/usr/bin/env python3
"""The expected outputs of BitsMixer's op vectors, computed outside the engine.

    python -I scripts/bitsmixer/op-oracle.py [--write] [--op <id>]

For each op this script knows, every vector case that expects an output (src-shared/ops/**/vectors/
*.json) is computed here from the case's own parameters and input, with Python's standard library
(base64, binascii, quopri, urllib.parse) or, for an op no library has, a short implementation of its
own written from the standard (its integers, for Base58). The engine's output is never read.

- Without --write it checks: every computed output must equal the case's `out` (its bytes, or its
  `sha256` for a large case). It fails on any difference.
- With --write it fills in the `sha256` of cases whose `out` is a hash (to add a large case, write
  any hash and run it), then checks.

The ops that only Node can check (RC4, Node's PKCS #7) are in op-oracle.mjs. Cases a library can't
make (an error, a case the standard's table gives) are skipped: they're checked by the runner.
"""
import base64
import binascii
import hashlib
import json
import os
import re
import sys
import urllib.parse
from email import quoprimime

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OPS = os.path.join(REPO, "src-shared", "ops")
MASK = (1 << 64) - 1


# ---- the vectors' values (as src-shared/cpp/bitsmixer/tests/vectors.cpp reads them) ----------------

def random_bytes(size, seed):
    """scripts/bitsmixer/lib/generate.mjs's `random`: xorshift64* from the seed"""
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & MASK
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & MASK
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & MASK
        chunk = v.to_bytes(8, "little")
        out[i:i + 8] = chunk[: min(8, size - i)]
    return bytes(out)


def generate(g):
    pattern, size, seed = g["pattern"], g["size"], g.get("seed", 0)
    line = g.get("lineLength", 0)
    if pattern == "random":
        return random_bytes(size, seed)
    if pattern == "counter":
        return bytes(i & 0xFF for i in range(size))
    if pattern == "xxhsanity":
        # xxHash's sanity buffer (task 149): byte i is the top byte of PRIME32 * PRIME64^i
        out, g = bytearray(size), 2654435761
        for i in range(size):
            out[i] = g >> 56
            g = (g * 11400714785074694797) & MASK
        return bytes(out)
    if pattern == "repeat":
        unit = g["text"].encode("latin-1")
        return (unit * (size // len(unit) + 1))[:size]
    if pattern == "base64":
        text = base64.b64encode(random_bytes(size, seed))
        if line:
            text = b"\n".join(text[i:i + line] for i in range(0, len(text), line))
        return text
    if pattern == "hex":
        text = random_bytes(size, seed).hex().encode("ascii")
        if line:
            text = b"\n".join(text[i:i + line] for i in range(0, len(text), line))
        return text
    raise ValueError(f"unknown pattern {pattern}")


def value(v, folder):
    if "text" in v:
        return v["text"].encode("utf-8")
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "base64" in v:
        return base64.b64decode(v["base64"])
    if "file" in v:
        with open(os.path.join(folder, v["file"]), "rb") as f:
            return f.read()
    if "generate" in v:
        return generate(v["generate"])
    raise ValueError(f"a value without bytes: {v}")


# ---- the ops ------------------------------------------------------------------------------------

# The alphabets of task 118, each from its definition (core/alphabet.h names the sources); a
# variant is Python's standard encoding with its letters translated, so the bits are RFC 4648's
B64_ALPHABETS = {
    "standard": b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
    "url": b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
    "imap": b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,",
    "crypt": b"./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
}
B64_NO_PAD = ("imap", "crypt")


def letters(table, p):
    return p["custom"].encode("ascii") if p["alphabet"] == "custom" else table[p["alphabet"]]


def base64_encode(p, ins):
    out = base64.b64encode(ins["in"]).translate(
        bytes.maketrans(B64_ALPHABETS["standard"], letters(B64_ALPHABETS, p)))
    pad = p["padding"] and p["alphabet"] not in B64_NO_PAD
    return out if pad else out.rstrip(b"=")


SEPARATORS = {"none": "", "space": " ", "colon": ":", "dash": "-", "comma": ","}


def hex_encode(p, ins):
    sep = SEPARATORS[p["separator"]]
    out = ins["in"].hex(sep) if sep else ins["in"].hex()
    return (out.upper() if p["letterCase"] == "upper" else out).encode("ascii")


B32 = {
    "standard": b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",
    "hex": b"0123456789ABCDEFGHIJKLMNOPQRSTUV",
    "crockford": b"0123456789ABCDEFGHJKMNPQRSTVWXYZ",
    "zbase32": b"ybndrfg8ejkmcpqxot1uwisza345h769",
    "geohash": b"0123456789bcdefghjkmnpqrstuvwxyz",
}
B32_NO_PAD = ("crockford", "zbase32", "geohash")


def base32_encode(p, ins):
    out = base64.b32encode(ins["in"]).translate(
        bytes.maketrans(B32["standard"], letters(B32, p)))
    pad = p["padding"] and p["alphabet"] not in B32_NO_PAD
    return out if pad else out.rstrip(b"=")


def base32_decode(p, ins):
    # Python's decoder wants upper case, no spaces and the padding: the case's text is made so
    # first, by the op's rules (what Skip passes over, lower case unless Strict)
    text = ins["in"]
    alpha = letters(B32, p)
    single = p["alphabet"] != "custom" and (alpha == alpha.upper() or alpha == alpha.lower())
    if p["alphabet"] == "crockford":
        # Crockford's decoding: either case, I and L are 1, O is 0, hyphens skipped
        text = text.upper().translate(bytes.maketrans(b"ILO", b"110")).replace(b"-", b" ")
    elif single and not p["strict"]:
        text = text.upper() if alpha == alpha.upper() else text.lower()
    if p["ignore"] == "whitespace":
        text = bytes(c for c in text if c not in b" \t\r\n\f\v")
    elif p["ignore"] == "nonAlphabet":
        text = bytes(c for c in text if c in alpha or c == ord("="))
    text = text.translate(bytes.maketrans(alpha, B32["standard"]))
    text += b"=" * (-len(text) % 8)
    return base64.b32decode(text)


# Each set's characters that stay, besides the letters, digits and - . _ ~ that urllib.parse.quote
# always keeps (RFC 3986 2.3); from the WHATWG URL Standard's percent-encode sets (1.3)
PRINTABLE = "".join(chr(c) for c in range(0x21, 0x7F))
URL_SAFE = {
    "unreserved": "",
    "component": "!'()*",
    "form": "*",
    "path": "".join(c for c in PRINTABLE if c not in '"#<>?^`{}'),
    "query": "".join(c for c in PRINTABLE if c not in '"#<>'),
    "fragment": "".join(c for c in PRINTABLE if c not in '"<>`'),
}


def url_encode(p, ins):
    s = p["set"]
    if s == "form":
        # quote_plus writes a space as +; the form set also encodes ~, which quote never does
        return urllib.parse.quote_plus(ins["in"], safe="*").replace("~", "%7E").encode("ascii")
    return urllib.parse.quote(ins["in"], safe=URL_SAFE[s]).encode("ascii")


def url_decode(p, ins):
    data = ins["in"].replace(b"+", b" ") if p["plus"] else ins["in"]
    return urllib.parse.unquote_to_bytes(data)


def qp_binary(data):
    """email.quoprimime.body_encode of binary data: CR and LF stand in as 0B and 0C (which it
    encodes as 3 characters too, so the lines break in the same places), then go back"""
    s = data.replace(b"\r", b"\x0b").replace(b"\n", b"\x0c").decode("latin-1")
    out = quoprimime.body_encode(s, maxlinelen=76, eol="\r\n").encode("latin-1")
    tokens, i, k = [], 0, 0
    while i < len(out):
        if out[i:i + 3] == b"=\r\n":
            tokens.append(out[i:i + 3])
            i += 3
            continue
        n = 3 if out[i:i + 1] == b"=" else 1
        tok = out[i:i + n]
        if data[k:k + 1] == b"\r":
            tok = b"=0D"
        elif data[k:k + 1] == b"\n":
            tok = b"=0A"
        tokens.append(tok)
        i += n
        k += 1
    assert k == len(data), "a token per byte"
    return b"".join(tokens)


def qp_encode(p, ins):
    data = ins["in"]
    if p["mode"] == "binary":
        out = qp_binary(data)
        canonical = data
    else:
        out = quoprimime.body_encode(data.decode("latin-1"), maxlinelen=76, eol="\r\n").encode("latin-1")
        canonical = re.sub(rb"\r\n|\r|\n", b"\r\n", data)
    # A second library's check: binascii decodes it back, and no line is longer than 76
    assert binascii.a2b_qp(out) == canonical, "binascii.a2b_qp gives the input back"
    assert all(len(line) <= 76 for line in out.split(b"\r\n")), "lines of at most 76"
    return out


def qp_decode(p, ins):
    # RFC 2045 rule 3 first: spaces and tabs at the end of a line are the transport's
    data = re.sub(rb"[ \t]+(?=\r\n|\r|\n|\Z)", b"", ins["in"])
    return binascii.a2b_qp(data)


B58 = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


B58_ALPHABETS = {
    "bitcoin": b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz",
    "ripple": b"rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz",
    "flickr": b"123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ",
}


def base58_encode(p, ins):
    """draft-msporny-base58-03 section 3, with Python's integers"""
    data = ins["in"]
    alpha = letters(B58_ALPHABETS, p)
    zeros = len(data) - len(data.lstrip(b"\0"))
    n = int.from_bytes(data, "big")
    digits = bytearray()
    while n:
        n, r = divmod(n, 58)
        digits.append(alpha[r])
    return alpha[:1] * zeros + bytes(reversed(digits))


def base58_decode(p, ins):
    """draft-msporny-base58-03 section 4, with Python's integers (spaces skipped, as the op does)"""
    text = bytes(c for c in ins["in"] if c not in b" \t\r\n\f\v")
    alpha = letters(B58_ALPHABETS, p)
    zeros = len(text) - len(text.lstrip(alpha[:1]))
    n = 0
    for c in text[zeros:]:
        n = n * 58 + alpha.index(c)
    return b"\0" * zeros + (n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b"")


def slice_(p, ins):
    """Python's slices (task 141 fix 1): b[start:] to the end, b[start:length] for a negative
    length (that many bytes before the end), else `length` bytes from where b[start:] starts"""
    data, start = ins["in"], p["start"]
    if p["toEnd"]:
        return data[start:]
    if p["length"] < 0:
        return data[start:p["length"]]
    at = len(data) - len(data[start:])
    return data[at:at + p["length"]]


def pad(p, ins):
    """RFC 5652 6.3 (PKCS #7), ISO/IEC 7816-4's 0x80 then zeros, or zeros"""
    data, k = ins["in"], p["block"]
    n = k - len(data) % k
    if p["scheme"] == "pkcs7":
        return data + bytes([n]) * n
    if p["scheme"] == "iso7816":
        return data + b"\x80" + b"\0" * (n - 1)
    return data + b"\0" * (n % k)


def unpad(p, ins):
    data, k = ins["in"], p["block"]
    assert len(data) % k == 0
    if not data:
        return data
    last = data[-k:]
    if p["scheme"] == "pkcs7":
        n = last[-1]
        assert 1 <= n <= k and last[-n:] == bytes([n]) * n
        return data[:-n]
    if p["scheme"] == "iso7816":
        body = last.rstrip(b"\0")
        assert body.endswith(b"\x80")
        return data[: len(data) - k + len(body) - 1]
    body = last.rstrip(b"\0") or last[:1]  # at most k - 1 zeros go
    return data[: len(data) - k + len(body)]


def keyed(fn):
    def run(p, ins):
        key = ins.get("key", p["key"])
        assert key, "a key of at least one byte"
        return bytes(fn(b, key[i % len(key)]) for i, b in enumerate(ins["in"]))
    return run


def rotate_bits(p, ins):
    data = ins["in"]
    w = {"w8": 1, "w16": 2, "w32": 4, "w64": 8}[p["width"]]
    bits = 8 * w
    n = p["amount"] % bits
    if p["direction"] == "right":
        n = (bits - n) % bits
    order = "little" if p["order"] == "little" else "big"
    assert len(data) % w == 0
    out = bytearray()
    for i in range(0, len(data), w):
        v = int.from_bytes(data[i:i + w], order)
        v = ((v << n) | (v >> (bits - n))) & ((1 << bits) - 1)
        out += v.to_bytes(w, order)
    return bytes(out)


def rotate_bytes(p, ins):
    data = ins["in"]
    if not data:
        return data
    n = p["amount"] % len(data)
    if p["direction"] == "right":
        n = (len(data) - n) % len(data)
    return data[n:] + data[:n]


def rot13(p, ins):
    import codecs
    return codecs.encode(ins["in"].decode("latin-1"), "rot_13").encode("latin-1")


PRINT94 = "".join(chr(c) for c in range(33, 127))
LOWER = "abcdefghijklmnopqrstuvwxyz"


def rot47(p, ins):
    table = str.maketrans(PRINT94, PRINT94[47:] + PRINT94[:47])
    return ins["in"].decode("latin-1").translate(table).encode("latin-1")


def caesar(p, ins):
    n = p["shift"] % 26
    if p["direction"] == "decrypt":
        n = (26 - n) % 26
    upper = LOWER.upper()
    table = str.maketrans(LOWER + upper, LOWER[n:] + LOWER[:n] + upper[n:] + upper[:n])
    return ins["in"].decode("latin-1").translate(table).encode("latin-1")


def random_xoshiro(p, ins):
    """SplitMix64 from the seed fills the state; xoshiro256** 1.0's outputs, 8 bytes each,
    little-endian, cut at the size (Blackman and Vigna's algorithms, with Python's integers)"""
    m = (1 << 64) - 1
    rotl = lambda v, k: ((v << k) | (v >> (64 - k))) & m
    x, s = p["seed"], []
    for _ in range(4):
        x = (x + 0x9E3779B97F4A7C15) & m
        z = x
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & m
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & m
        s.append(z ^ (z >> 31))
    out = bytearray()
    while len(out) < p["size"]:
        out += (rotl((s[1] * 5) & m, 7) * 9 & m).to_bytes(8, "little")
        t = (s[1] << 17) & m
        s[2] ^= s[0]
        s[3] ^= s[1]
        s[1] ^= s[2]
        s[0] ^= s[3]
        s[2] ^= t
        s[3] = rotl(s[3], 45)
    return bytes(out[: p["size"]])


def pattern(p, ins):
    pat = ins.get("pattern", p["pattern"])
    assert pat
    return (pat * (p["size"] // len(pat) + 1))[: p["size"]]


def counter(p, ins):
    w = {"w8": 1, "w16": 2, "w32": 4, "w64": 8}[p["width"]]
    m = (1 << (8 * w)) - 1
    return b"".join(((p["start"] + i * p["step"]) & m).to_bytes(w, p["order"]) for i in range(p["count"]))


NEWLINES = {
    "byte": b"\n",
    "utf16le": b"\n\x00",
    "utf16be": b"\x00\n",
    "utf32le": b"\n\x00\x00\x00",
    "utf32be": b"\x00\x00\x00\n",
}


def lines_index(p, ins):
    """The text monitor's line index: LF units per 64 KiB block, a u32 LE each"""
    data, unit = ins["in"], p["unit"]
    w = {"byte": 1, "utf16le": 2, "utf16be": 2, "utf32le": 4, "utf32be": 4}[unit]
    nl = NEWLINES[unit]
    out = bytearray()
    for b in range(0, len(data), 65536):
        blk = data[b:b + 65536]
        if w == 1:
            c = blk.count(nl)
        else:
            c = sum(1 for i in range(0, len(blk) - w + 1, w) if blk[i:i + w] == nl)
        out += c.to_bytes(4, "little")
    return bytes(out)


def _encoding_oracle():
    """encoding-oracle.py's Decode text and Encode text (it holds the encodings' tables)"""
    import importlib.util
    sys.dont_write_bytecode = True  # no __pycache__ beside the scripts
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "encoding-oracle.py")
    spec = importlib.util.spec_from_file_location("encoding_oracle", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_ENC = _encoding_oracle()


def _hash_oracle():
    """hash-oracle.py's (task 136): the hashes, the checksums, HMAC and the KDFs"""
    import importlib.util
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hash-oracle.py")
    spec = importlib.util.spec_from_file_location("hash_oracle", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_HASH = _hash_oracle()


def _legacy_oracle():
    """legacy-oracle.py's (task 146): MD4, RIPEMD-160, Whirlpool, DES and 3DES, Blowfish, and HMAC
    and PBKDF2 on the three hashes"""
    import importlib.util
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "legacy-oracle.py")
    spec = importlib.util.spec_from_file_location("legacy_oracle", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_LEGACY = _legacy_oracle()


def _fast_oracle():
    """fast-hash-oracle.py's (task 149): xxHash, MurmurHash3, FNV"""
    import importlib.util
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fast-hash-oracle.py")
    spec = importlib.util.spec_from_file_location("fast_hash_oracle", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_FAST = _fast_oracle()


def _on_legacy(op, legacy):
    """hash-oracle.py's op, with task 146's hashes from legacy-oracle.py"""
    base = _HASH.ORACLES[op]
    return lambda p, ins: legacy(p, ins) if p["hash"] in _LEGACY.HASHES else base(p, ins)

ORACLES = {
    "text.encoding.decode": _ENC.decode_op,
    "text.encoding.encode": _ENC.encode_op,
    "text.lines.index": lines_index,
    "bytes.lines.index": lines_index,
    "generate.random.bytes": random_xoshiro,
    "generate.fill.pattern": pattern,
    "generate.fill.zeros": lambda p, ins: bytes(p["size"]),
    "generate.fill.counter": counter,
    "cipher.rot.rot13": rot13,
    "cipher.rot.rot47": rot47,
    "cipher.rot.caesar": caesar,
    "bits.logic.xor": keyed(lambda a, k: a ^ k),
    "bits.logic.and": keyed(lambda a, k: a & k),
    "bits.logic.or": keyed(lambda a, k: a | k),
    "bits.logic.not": lambda p, ins: bytes(b ^ 0xFF for b in ins["in"]),
    "bits.rotate.bits": rotate_bits,
    "bits.rotate.bytes": rotate_bytes,
    "bytes.range.slice": slice_,
    "bytes.join.concat": lambda p, ins: ins["a"] + ins["b"],
    "bytes.pad.pad": pad,
    "bytes.pad.unpad": unpad,
    "encode.base58.encode": base58_encode,
    "encode.base58.decode": base58_decode,
    "encode.qp.encode": qp_encode,
    "encode.qp.decode": qp_decode,
    "encode.url.encode": url_encode,
    "encode.url.decode": url_decode,
    "encode.base64.encode": base64_encode,
    "encode.hex.encode": hex_encode,
    "encode.base32.encode": base32_encode,
    "encode.base32.decode": base32_decode,
    **_HASH.ORACLES,
    **_LEGACY.ORACLES,
    **_FAST.ORACLES,
    "hash.hmac.digest": _on_legacy("hash.hmac.digest", _LEGACY.hmac_op),
    "kdf.pbkdf2.derive": _on_legacy("kdf.pbkdf2.derive", _LEGACY.pbkdf2_op),
}


# ---- the input files this script makes ---------------------------------------------------------

def lines(text, n):
    return b"\r\n".join(text[i:i + n] for i in range(0, len(text), n)) + b"\r\n"


INPUTS = {
    "encode/base32-decode/vectors/random-lines.txt": lambda: lines(
        base64.b32encode(random_bytes(30000, 84)), 72),
    "bytes/unpad/vectors/padded-random.bin": lambda: pad(
        {"scheme": "pkcs7", "block": 16}, {"in": random_bytes(10007, 133)}),
    "encode/base58-decode/vectors/random.txt": lambda: base58_encode(
        {}, {"in": random_bytes(4000, 114)}),
    "encode/qp-decode/vectors/random-crlf.txt": lambda: qp_binary(random_bytes(20000, 105)),
    "encode/qp-decode/vectors/random-b2a.txt": lambda: binascii.b2a_qp(
        random_bytes(20000, 106), istext=False),
    "encode/url-decode/vectors/random-quoted.txt": lambda: urllib.parse.quote(
        random_bytes(12000, 94), safe="").encode("ascii"),
}


# ---- checking and writing -----------------------------------------------------------------------

def number_value(data):
    """A wired parameter's number (ENGINE.md, "The number value"): a 4-byte header (kind: 0 an
    integer, 1 a binary64; signed; the width in bits, little-endian) and its bytes. An int, or a
    float"""
    kind, signed, width = data[0], data[1], data[2] | (data[3] << 8)
    body = data[4:4 + width // 8]
    if kind == 1:
        import struct
        return struct.unpack("<d", body)[0]
    return int.from_bytes(body, "little", signed=bool(signed))


def spec_int(v):
    """An int parameter's value or bound as op.json and the sheets write it (task 150, Words'
    readInt): a JSON integer, or a string of decimal digits (an optional minus), 0x, 0b or 0o"""
    if isinstance(v, int):
        return v
    t = str(v)
    return int(t, 0) if t[:2].lower() in ("0x", "0b", "0o") else int(t)


def int_params(spec, params):
    """The case's int parameters as Python's integers (a value past 2^53 is a string)"""
    for q in spec["params"]:
        if q["type"] == "int" and isinstance(params.get(q["id"]), str):
            try:
                params[q["id"]] = spec_int(params[q["id"]])
            except ValueError:
                pass  # not an int: the engine refuses it (a refusal case)
    return params


def wired(spec, ins):
    """The case's wired parameters (task 133's wired.json: a number on a parameter's port) as
    (params, refusal): an integer in the parameter's range is its value; out of range or a float is
    what the engine refuses (`engine.errors.wiredRange`, `wiredFloat`), never clamped or rounded"""
    ports = {q["id"]: q for q in spec["params"] if q.get("port", {}).get("type") == "number"}
    params, refusal = {}, None
    for k in list(ins):
        if k not in ports:
            continue
        n = number_value(ins.pop(k))
        q = ports[k]
        if q["type"] == "text":
            # A text parameter's number (task 133's Range, task 149's xxHash seed): its text, which
            # the op reads and checks itself
            params[k] = repr(n) if isinstance(n, float) else str(n)
            continue
        if isinstance(n, float):
            refusal = refusal or ("engine.errors.wiredFloat", k)
        elif not spec_int(q["min"]) <= n <= spec_int(q["max"]):
            refusal = refusal or ("engine.errors.wiredRange", k)
        else:
            params[k] = n
    return params, refusal


def defaults(spec):
    out = {}
    for q in spec["params"]:
        d = q["default"]
        out[q["id"]] = value(d, "") if isinstance(d, dict) else d
    return out


def main():
    args = sys.argv[1:]
    write = "--write" in args
    only = args[args.index("--op") + 1] if "--op" in args else None
    failures = checked = 0
    if write:
        for rel, make in INPUTS.items():
            path = os.path.join(OPS, *rel.split("/"))
            data = make()
            old = open(path, "rb").read() if os.path.exists(path) else None
            if old != data:
                with open(path, "wb") as f:
                    f.write(data)
                print(f"made {rel} ({len(data)} bytes)")
    for root, _dirs, files in sorted(os.walk(OPS)):
        if "op.json" not in files:
            continue
        with open(os.path.join(root, "op.json"), encoding="utf-8") as f:
            spec = json.load(f)
        fn = ORACLES.get(spec["id"])
        if not fn or (only and spec["id"] != only):
            continue
        vdir = os.path.join(root, "vectors")
        for name in sorted(os.listdir(vdir)):
            if not name.endswith(".json"):
                continue
            path = os.path.join(vdir, name)
            with open(path, encoding="utf-8") as f:
                doc = json.load(f)
            with open(path, encoding="utf-8") as f:
                text = f.read()
            changed = False
            # A `series` (task 149) is its cases; their digests are the series' own, never written
            for case in _FAST.expand_series(doc):
                if case.get("oracle") is False:
                    continue
                params = defaults(spec)
                for k, v in case.get("params", {}).items():
                    params[k] = value(v, vdir) if isinstance(v, dict) else v
                ins = {k: value(v, vdir) for k, v in case["in"].items()}
                # A number wired to a parameter's port (task 133's wired.json) is its value, or
                # the engine's refusal
                int_params(spec, params)
                wired_params, refusal = wired(spec, ins)
                params.update(wired_params)
                if "out" not in case:
                    # A refusal the oracle can decide: a wired number out of range or a float
                    err = case.get("error")
                    if isinstance(err, dict) and err.get("key") in (
                        "engine.errors.wiredRange",
                        "engine.errors.wiredFloat",
                    ):
                        checked += 1
                        where = f"{spec['id']} / {name} / {case['name']}"
                        named = err.get("values", {}).get("name")
                        if not refusal or refusal[0] != err["key"] or refusal[1] != named:
                            failures += 1
                            print(f"DIFFERENT {where}: {refusal!r}, not {err['key']}")
                    continue
                if refusal:
                    failures += 1
                    print(f"DIFFERENT {spec['id']} / {name} / {case['name']}: refused {refusal!r}")
                    continue
                got = fn(params, ins)
                want = case["out"]["out"]
                where = f"{spec['id']} / {name} / {case['name']}"
                checked += 1
                if "sha256" in want:
                    sha = hashlib.sha256(got).hexdigest()
                    if sha != want["sha256"]:
                        if write:
                            # In place, after the case's name: the file keeps its formatting
                            named = '"name": ' + json.dumps(case["name"], ensure_ascii=False)
                            mark = '"sha256": "' + want["sha256"] + '"'
                            at = text.index(mark, text.index(named))
                            text = text[:at] + '"sha256": "' + sha + '"' + text[at + len(mark):]
                            changed = True
                            print(f"wrote {where}: {sha}")
                        else:
                            failures += 1
                            print(f"DIFFERENT {where}: {sha}")
                elif got != value(want, vdir):
                    failures += 1
                    print(f"DIFFERENT {where}: {got[:64]!r}")
            if changed:
                with open(path, "w", encoding="utf-8", newline="\n") as f:
                    f.write(text)
    print(f"op-oracle.py: {checked} cases checked, {failures} different")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()

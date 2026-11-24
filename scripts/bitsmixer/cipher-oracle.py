#!/usr/bin/env python3
"""The ciphers' vectors (task 139): AES encrypt and decrypt, ChaCha20, ChaCha20-Poly1305.

    python -I scripts/bitsmixer/cipher-oracle.py                      # checks every case
    python -I scripts/bitsmixer/cipher-oracle.py --write              # writes the made cases
    python -I scripts/bitsmixer/cipher-oracle.py --standards <dir>    # writes the standards' cases

Python's standard library has no AES, ChaCha20 or Poly1305, so **the oracle is written here**, from
the standards, not from the engine's code (which is OpenSSL's): AES from FIPS 197 (the S-box from
its section 5.1.1's inverse and affine map, the key expansion of 5.2, the equivalent inverse cipher
of 5.3.5), the modes from NIST SP 800-38A (ECB, CBC, CFB128, OFB, CTR with appendix B.1's 128-bit
incrementing function), GCM from SP 800-38D (GHASH, GCTR, J0 for any IV length, section 7), and
ChaCha20, Poly1305 and the AEAD from RFC 8439 (sections 2.3 to 2.8). Each is checked against its
standard's own vectors before any made case is written or checked (`selftest`).

**The standards' cases** (`--standards <dir>`, read from the files as data, never run;
src-shared/ops/SOURCES.md has them and their dates): FIPS 197 (2001) appendix C, SP 800-38A
appendix F (F.1 ECB, F.2 CBC, F.3.13 to F.3.18 CFB128, F.4 OFB, F.5 CTR, every key size), NIST
CAVP's AESAVS KAT (GFSbox, KeySbox, and the first VarKey and VarTxt of each file) and MMT files
for ECB, CBC, CFB128 and OFB, CAVP's GCM vectors (gcmEncryptExtIV and gcmDecrypt: a subset of
each IV, plaintext, AAD and tag length, FAIL cases among them), and RFC 8439's examples (2.3.2,
2.4.2, 2.5.2, 2.6.2, 2.8.2, A.1, A.2, A.3, A.4, A.5).

**The made cases** (`--write`): empty input under each mode's rule; 1, 15, 16, 17, 31, 32, 33 bytes;
past 1 MiB (a generated input: only its SHA-256 is committed); every key size; the padding's
edges; CTR's counter wrapping at 2^128; GCM nonces of 1, 12, 16 and 60 bytes, AADs, tag lengths;
ChaCha20's counter at its last block, and past it; every error.

**Errors** are computed too: the ops' own (badPadding with its offset, notBlocks, badTag,
counterOverflow) and the engine's length refusals (constraintLen).
"""
import hashlib
import json
import os
import re
import struct
import sys

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")


class OracleError(Exception):
    """An error the engine must give: its key and values"""

    def __init__(self, key, values=None):
        super().__init__(key)
        self.key = key
        self.values = values or {}


# ---- AES (FIPS 197) --------------------------------------------------------------------------------

def _xtime(a):
    a <<= 1
    return (a ^ 0x11B) if a & 0x100 else a


def _gmul(a, b):
    r = 0
    while b:
        if b & 1:
            r ^= a
        a = _xtime(a)
        b >>= 1
    return r


def _sbox():
    """Section 5.1.1: the multiplicative inverse in GF(2^8), then the affine transformation"""
    box = [0] * 256
    for x in range(256):
        inv = 0
        if x:
            inv = 1
            for _ in range(254):  # x^254 = x^-1
                inv = _gmul(inv, x)
        s = inv
        for k in range(1, 5):
            s ^= ((inv << k) | (inv >> (8 - k))) & 0xFF
        box[x] = s ^ 0x63
    return box


SBOX = _sbox()
INV_SBOX = [0] * 256
for _i, _s in enumerate(SBOX):
    INV_SBOX[_s] = _i


def _tables(box, coeffs):
    """Four lookup tables of a round: SubBytes then one MixColumns column, rotated per row"""
    t0 = []
    for x in range(256):
        s = box[x]
        c = [_gmul(s, k) for k in coeffs]
        t0.append((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | c[3])
    rot = lambda w, n: ((w >> (8 * n)) | (w << (32 - 8 * n))) & 0xFFFFFFFF
    return [t0, [rot(w, 1) for w in t0], [rot(w, 2) for w in t0], [rot(w, 3) for w in t0]]


TE = _tables(SBOX, (2, 1, 1, 3))
TD = _tables(INV_SBOX, (14, 9, 13, 11))


def _inv_mix_word(w):
    b = [(w >> 24) & 255, (w >> 16) & 255, (w >> 8) & 255, w & 255]
    out = []
    for r in range(4):
        # Row r of section 5.3.3's matrix: [0e 0b 0d 09] rotated right r times
        out.append(_gmul(b[0], (14, 9, 13, 11)[r]) ^ _gmul(b[1], (11, 14, 9, 13)[r]) ^
                   _gmul(b[2], (13, 11, 14, 9)[r]) ^ _gmul(b[3], (9, 13, 11, 14)[r]))
    return (out[0] << 24) | (out[1] << 16) | (out[2] << 8) | out[3]


class Aes:
    """The cipher of section 5.1 and the equivalent inverse cipher of 5.3.5, on 32-bit columns"""

    def __init__(self, key):
        nk = len(key) // 4
        if len(key) not in (16, 24, 32):
            raise ValueError("an AES key is 16, 24 or 32 bytes")
        self.nr = nk + 6
        w = [int.from_bytes(key[4 * i:4 * i + 4], "big") for i in range(nk)]
        rcon = 1
        for i in range(nk, 4 * (self.nr + 1)):
            t = w[i - 1]
            if i % nk == 0:
                t = ((t << 8) | (t >> 24)) & 0xFFFFFFFF
                t = (SBOX[t >> 24] << 24) | (SBOX[(t >> 16) & 255] << 16) | (SBOX[(t >> 8) & 255] << 8) | SBOX[t & 255]
                t ^= rcon << 24
                rcon = _xtime(rcon)
            elif nk > 6 and i % nk == 4:
                t = (SBOX[t >> 24] << 24) | (SBOX[(t >> 16) & 255] << 16) | (SBOX[(t >> 8) & 255] << 8) | SBOX[t & 255]
            w.append(w[i - nk] ^ t)
        self.w = [w[4 * r:4 * r + 4] for r in range(self.nr + 1)]
        self.dw = [self.w[0]] + [[_inv_mix_word(x) for x in self.w[r]] for r in range(1, self.nr)] + [self.w[self.nr]]

    def encrypt(self, block):
        t0, t1, t2, t3 = TE
        k = self.w
        s0, s1, s2, s3 = (int.from_bytes(block[i:i + 4], "big") ^ k[0][i // 4] for i in (0, 4, 8, 12))
        for r in range(1, self.nr):
            kr = k[r]
            s0, s1, s2, s3 = (
                t0[s0 >> 24] ^ t1[(s1 >> 16) & 255] ^ t2[(s2 >> 8) & 255] ^ t3[s3 & 255] ^ kr[0],
                t0[s1 >> 24] ^ t1[(s2 >> 16) & 255] ^ t2[(s3 >> 8) & 255] ^ t3[s0 & 255] ^ kr[1],
                t0[s2 >> 24] ^ t1[(s3 >> 16) & 255] ^ t2[(s0 >> 8) & 255] ^ t3[s1 & 255] ^ kr[2],
                t0[s3 >> 24] ^ t1[(s0 >> 16) & 255] ^ t2[(s1 >> 8) & 255] ^ t3[s2 & 255] ^ kr[3])
        b, kr = SBOX, k[self.nr]
        out = b""
        for c, (a0, a1, a2, a3) in enumerate(((s0, s1, s2, s3), (s1, s2, s3, s0), (s2, s3, s0, s1), (s3, s0, s1, s2))):
            v = (b[a0 >> 24] << 24) | (b[(a1 >> 16) & 255] << 16) | (b[(a2 >> 8) & 255] << 8) | b[a3 & 255]
            out += (v ^ kr[c]).to_bytes(4, "big")
        return out

    def decrypt(self, block):
        t0, t1, t2, t3 = TD
        k = self.dw
        n = self.nr
        s0, s1, s2, s3 = (int.from_bytes(block[i:i + 4], "big") ^ k[n][i // 4] for i in (0, 4, 8, 12))
        for r in range(n - 1, 0, -1):
            kr = k[r]
            s0, s1, s2, s3 = (
                t0[s0 >> 24] ^ t1[(s3 >> 16) & 255] ^ t2[(s2 >> 8) & 255] ^ t3[s1 & 255] ^ kr[0],
                t0[s1 >> 24] ^ t1[(s0 >> 16) & 255] ^ t2[(s3 >> 8) & 255] ^ t3[s2 & 255] ^ kr[1],
                t0[s2 >> 24] ^ t1[(s1 >> 16) & 255] ^ t2[(s0 >> 8) & 255] ^ t3[s3 & 255] ^ kr[2],
                t0[s3 >> 24] ^ t1[(s2 >> 16) & 255] ^ t2[(s1 >> 8) & 255] ^ t3[s0 & 255] ^ kr[3])
        b, kr = INV_SBOX, k[0]
        out = b""
        for c, (a0, a1, a2, a3) in enumerate(((s0, s3, s2, s1), (s1, s0, s3, s2), (s2, s1, s0, s3), (s3, s2, s1, s0))):
            v = (b[a0 >> 24] << 24) | (b[(a1 >> 16) & 255] << 16) | (b[(a2 >> 8) & 255] << 8) | b[a3 & 255]
            out += (v ^ kr[c]).to_bytes(4, "big")
        return out


def _xor(a, b):
    return bytes(x ^ y for x, y in zip(a, b))


# ---- the modes (SP 800-38A) ------------------------------------------------------------------------

def ecb(key, data, enc):
    a = Aes(key)
    f = a.encrypt if enc else a.decrypt
    return b"".join(f(data[i:i + 16]) for i in range(0, len(data), 16))


def cbc(key, iv, data, enc):
    a = Aes(key)
    out, prev = [], iv
    for i in range(0, len(data), 16):
        blk = data[i:i + 16]
        if enc:
            prev = a.encrypt(_xor(blk, prev))
            out.append(prev)
        else:
            out.append(_xor(a.decrypt(blk), prev))
            prev = blk
    return b"".join(out)


def ctr(key, iv, data):
    """Appendix B.1: the counter block is a 128-bit big-endian number, counted modulo 2^128"""
    a = Aes(key)
    c = int.from_bytes(iv, "big")
    out = []
    for i in range(0, len(data), 16):
        ks = a.encrypt(c.to_bytes(16, "big"))
        out.append(_xor(data[i:i + 16], ks))
        c = (c + 1) % (1 << 128)
    return b"".join(out)


def cfb(key, iv, data, enc):
    """CFB128 (s = 128): the last segment may be short"""
    a = Aes(key)
    out, prev = [], iv
    for i in range(0, len(data), 16):
        blk = data[i:i + 16]
        o = _xor(blk, a.encrypt(prev))
        out.append(o)
        prev = o if enc else blk
    return b"".join(out)


def ofb(key, iv, data):
    a = Aes(key)
    out, o = [], iv
    for i in range(0, len(data), 16):
        o = a.encrypt(o)
        out.append(_xor(data[i:i + 16], o))
    return b"".join(out)


# ---- GCM (SP 800-38D) ------------------------------------------------------------------------------

_R = 0xE1 << 120


def _gf_mul(x, y):
    """Section 6.3: the product in GF(2^128), bit 0 the leftmost"""
    z, v = 0, y
    for i in range(127, -1, -1):
        if (x >> i) & 1:
            z ^= v
        v = (v >> 1) ^ _R if v & 1 else v >> 1
    return z


class _Ghash:
    """GHASH_H (6.4), with a table of H times each byte at each position for speed"""

    def __init__(self, h):
        # H times each single bit, the leftmost first: _gf_mul's V at each step
        basis, v = [], h
        for _ in range(128):
            basis.append(v)
            v = (v >> 1) ^ _R if v & 1 else v >> 1
        self.t = []
        for pos in range(16):
            row = [0] * 256
            for b in range(1, 256):
                low = b & -b
                row[b] = row[b ^ low] ^ basis[8 * pos + 7 - (low.bit_length() - 1)]
            self.t.append(row)
        assert self.mul(1 << 127) == h and self.mul(0x1234 << 64) == _gf_mul(0x1234 << 64, h)

    def mul(self, x):
        z = 0
        for pos in range(16):
            z ^= self.t[pos][(x >> (8 * (15 - pos))) & 255]
        return z

    def run(self, data):
        y = 0
        for i in range(0, len(data), 16):
            y = self.mul(y ^ int.from_bytes(data[i:i + 16], "big"))
        return y


def _pad16(b):
    return b + bytes((-len(b)) % 16)


def _inc32(c):
    return (c & ~0xFFFFFFFF) | ((c + 1) & 0xFFFFFFFF)


def _gctr(a, icb, data):
    out, c = [], icb
    for i in range(0, len(data), 16):
        out.append(_xor(data[i:i + 16], a.encrypt(c.to_bytes(16, "big"))))
        c = _inc32(c)
    return b"".join(out)


def gcm(key, iv, aad, data, enc, tag_len=16, tag=None):
    """Algorithms 4 and 5 (section 7): (output, tag); a different tag raises badTag"""
    a = Aes(key)
    gh = _Ghash(int.from_bytes(a.encrypt(bytes(16)), "big"))
    if len(iv) == 12:
        j0 = int.from_bytes(iv + b"\x00\x00\x00\x01", "big")
    else:
        j0 = gh.run(_pad16(iv) + bytes(8) + struct.pack(">Q", len(iv) * 8))
    out = _gctr(a, _inc32(j0), data)
    c = out if enc else data
    s = gh.run(_pad16(aad) + _pad16(c) + struct.pack(">QQ", len(aad) * 8, len(c) * 8))
    t = _gctr(a, j0, s.to_bytes(16, "big"))
    if enc:
        return out, t[:tag_len]
    if t[:len(tag)] != tag:
        raise OracleError("badTag")
    return out, tag


# ---- ChaCha20 and Poly1305 (RFC 8439) --------------------------------------------------------------

def _rotl(v, n):
    return ((v << n) | (v >> (32 - n))) & 0xFFFFFFFF


def chacha20_block(key, counter, nonce):
    """Section 2.3"""
    st = [0x61707865, 0x3320646E, 0x79622D32, 0x6B206574]
    st += list(struct.unpack("<8I", key)) + [counter] + list(struct.unpack("<3I", nonce))
    x = st[:]

    def qr(a, b, c, d):
        x[a] = (x[a] + x[b]) & 0xFFFFFFFF
        x[d] = _rotl(x[d] ^ x[a], 16)
        x[c] = (x[c] + x[d]) & 0xFFFFFFFF
        x[b] = _rotl(x[b] ^ x[c], 12)
        x[a] = (x[a] + x[b]) & 0xFFFFFFFF
        x[d] = _rotl(x[d] ^ x[a], 8)
        x[c] = (x[c] + x[d]) & 0xFFFFFFFF
        x[b] = _rotl(x[b] ^ x[c], 7)

    for _ in range(10):
        qr(0, 4, 8, 12), qr(1, 5, 9, 13), qr(2, 6, 10, 14), qr(3, 7, 11, 15)
        qr(0, 5, 10, 15), qr(1, 6, 11, 12), qr(2, 7, 8, 13), qr(3, 4, 9, 14)
    return struct.pack("<16I", *((x[i] + st[i]) & 0xFFFFFFFF for i in range(16)))


def chacha20(key, counter, nonce, data):
    """Section 2.4: the block counter is 32 bits; past 2^32 - 1 it's an error, never a wrap"""
    blocks = (len(data) + 63) // 64
    if counter + blocks > (1 << 32):
        raise OracleError("counterOverflow")
    out = []
    for j in range(blocks):
        out.append(_xor(data[64 * j:64 * j + 64], chacha20_block(key, counter + j, nonce)))
    return b"".join(out)


def poly1305(key, msg):
    """Section 2.5"""
    r = int.from_bytes(key[:16], "little") & 0x0FFFFFFC0FFFFFFC0FFFFFFC0FFFFFFF
    s = int.from_bytes(key[16:32], "little")
    p = (1 << 130) - 5
    acc = 0
    for i in range(0, len(msg), 16):
        n = int.from_bytes(msg[i:i + 16] + b"\x01", "little")
        acc = (acc + n) * r % p
    return ((acc + s) % (1 << 128)).to_bytes(16, "little")


def aead(key, nonce, aad, data, enc, tag=None):
    """Section 2.8: (output, tag); a different tag raises badTag"""
    otk = chacha20_block(key, 0, nonce)[:32]
    out = chacha20(key, 1, nonce, data)
    c = out if enc else data
    mac = poly1305(otk, _pad16(aad) + _pad16(c) + struct.pack("<QQ", len(aad), len(c)))
    if not enc and mac != tag:
        raise OracleError("badTag")
    return out, mac


# ---- the ops -----------------------------------------------------------------------------------------

MODE_NAME = {"ecb": "ECB", "cbc": "CBC", "ctr": "CTR", "gcm": "GCM", "cfb": "CFB", "ofb": "OFB"}


def _len_check(name, data, allowed):
    """The engine's constraintLen, as it words the expected lengths"""
    n = len(data)
    if isinstance(allowed, tuple):
        lo, hi = allowed
        if lo <= n <= hi:
            return
        expected = f"{lo} to {hi}"
    else:
        if n in allowed:
            return
        expected = (", ".join(str(x) for x in allowed[:-1]) + " or " + str(allowed[-1])) if len(allowed) > 1 else str(allowed[0])
    raise OracleError("engine.errors.constraintLen", {"name": name, "actual": str(n), "expected": expected})


def _aes_params(p):
    # The engine checks each parameter's value first, then the lengths of those shown
    for name, values in (("mode", MODE_NAME), ("padding", ("pkcs7", "none"))):
        if p[name] not in values:
            raise OracleError("engine.errors.paramValue", {"name": name, "value": p[name]})
    _len_check("key", p["key"], [16, 24, 32])
    mode = p["mode"]
    if mode in ("cbc", "ctr", "cfb", "ofb"):
        _len_check("iv", p["iv"], [16])
    if mode == "gcm":
        _len_check("nonce", p["nonce"], (1, 128))
        if "tag" in p:
            _len_check("tag", p["tag"], (12, 16))
    return mode


def aes_encrypt(p, ins):
    mode = _aes_params(p)
    data = ins["in"]
    key = p["key"]
    if mode in ("ecb", "cbc"):
        if p["padding"] == "pkcs7":
            n = 16 - len(data) % 16
            data = data + bytes([n]) * n
        elif len(data) % 16:
            raise OracleError("notBlocks", {"mode": MODE_NAME[mode], "size": str(len(data)), "rest": str(len(data) % 16)})
        out = ecb(key, data, True) if mode == "ecb" else cbc(key, p["iv"], data, True)
        return {"out": out, "tag": b""}
    if mode == "ctr":
        return {"out": ctr(key, p["iv"], data), "tag": b""}
    if mode == "cfb":
        return {"out": cfb(key, p["iv"], data, True), "tag": b""}
    if mode == "ofb":
        return {"out": ofb(key, p["iv"], data), "tag": b""}
    out, tag = gcm(key, p["nonce"], p["aad"], data, True, p["tagLength"])
    return {"out": out, "tag": tag}


def aes_decrypt(p, ins):
    mode = _aes_params(p)
    data = ins["in"]
    key = p["key"]
    if mode in ("ecb", "cbc"):
        if len(data) % 16:
            raise OracleError("notBlocks", {"mode": MODE_NAME[mode], "size": str(len(data)), "rest": str(len(data) % 16)})
        out = ecb(key, data, False) if mode == "ecb" else cbc(key, p["iv"], data, False)
        if p["padding"] == "pkcs7":
            last = str(max(len(data) - 16, 0))
            if not out:
                raise OracleError("badPadding", {"offset": last})
            n = out[-1]
            if not 1 <= n <= 16 or out[-n:] != bytes([n]) * n:
                raise OracleError("badPadding", {"offset": last})
            out = out[:-n]
        return {"out": out}
    if mode == "ctr":
        return {"out": ctr(key, p["iv"], data)}
    if mode == "cfb":
        return {"out": cfb(key, p["iv"], data, False)}
    if mode == "ofb":
        return {"out": ofb(key, p["iv"], data)}
    out, _ = gcm(key, p["nonce"], p["aad"], data, False, tag=p["tag"])
    return {"out": out}


def chacha20_op(p, ins):
    _len_check("key", p["key"], [32])
    _len_check("nonce", p["nonce"], [12])
    try:
        return {"out": chacha20(p["key"], p["counter"], p["nonce"], ins["in"])}
    except OracleError as e:
        # The bytes the counter has left from where it starts
        raise OracleError("counterOverflow", {"counter": str(p["counter"]),
                                              "limit": str(((1 << 32) - p["counter"]) * 64)}) from e


def aead_encrypt(p, ins):
    _len_check("key", p["key"], [32])
    _len_check("nonce", p["nonce"], [12])
    out, tag = aead(p["key"], p["nonce"], p["aad"], ins["in"], True)
    return {"out": out, "tag": tag}


def aead_decrypt(p, ins):
    _len_check("key", p["key"], [32])
    _len_check("nonce", p["nonce"], [12])
    _len_check("tag", p["tag"], [16])
    out, _ = aead(p["key"], p["nonce"], p["aad"], ins["in"], False, p["tag"])
    return {"out": out}


OUTPUTS = {
    "cipher.aes.encrypt": aes_encrypt,
    "cipher.aes.decrypt": aes_decrypt,
    "cipher.chacha20.crypt": chacha20_op,
    "cipher.chacha20.poly1305-encrypt": aead_encrypt,
    "cipher.chacha20.poly1305-decrypt": aead_decrypt,
}
FOLDERS = {
    "cipher.aes.encrypt": "cipher/aes-encrypt",
    "cipher.aes.decrypt": "cipher/aes-decrypt",
    "cipher.chacha20.crypt": "cipher/chacha20",
    "cipher.chacha20.poly1305-encrypt": "cipher/chacha20-poly1305-encrypt",
    "cipher.chacha20.poly1305-decrypt": "cipher/chacha20-poly1305-decrypt",
}
# op-oracle.py's form: the first output's bytes
ORACLES = {op: (lambda f: lambda p, ins: f(p, ins)["out"])(f) for op, f in OUTPUTS.items()}


# ---- the oracle against the standards' own vectors, before anything else ----------------------------

def selftest():
    """Values typed from the standards' texts: FIPS 197 C.1 to C.3, SP 800-38A F.5.1's first block
    and F.2.1's, SP 800-38D's test case 4 (the GCM paper's, as the standard's revision cites it is
    in CAVP instead: see --standards), RFC 8439 2.3.2, 2.5.2, 2.8.2"""
    pt = bytes.fromhex("00112233445566778899aabbccddeeff")
    for key, want in (("000102030405060708090a0b0c0d0e0f", "69c4e0d86a7b0430d8cdb78070b4c55a"),
                      ("000102030405060708090a0b0c0d0e0f1011121314151617", "dda97ca4864cdfe06eaf70a0ec0d7191"),
                      ("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "8ea2b7ca516745bfeafc49904b496089")):
        a = Aes(bytes.fromhex(key))
        assert a.encrypt(pt).hex() == want, key
        assert a.decrypt(bytes.fromhex(want)) == pt, key
    k = bytes.fromhex("2b7e151628aed2a6abf7158809cf4f3c")
    p1 = bytes.fromhex("6bc1bee22e409f96e93d7e117393172a")
    assert ctr(k, bytes.fromhex("f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff"), p1).hex() == "874d6191b620e3261bef6864990db6ce"
    assert cbc(k, bytes.fromhex("000102030405060708090a0b0c0d0e0f"), p1, True).hex() == "7649abac8119b246cee98e9b12e9197d"
    # RFC 8439 2.3.2
    key = bytes(range(32))
    blk = chacha20_block(key, 1, bytes.fromhex("000000090000004a00000000"))
    assert blk.hex().startswith("10f1e7e4d13b5915500fdd1fa32071c4"), blk.hex()
    # 2.5.2
    tag = poly1305(bytes.fromhex("85d6be7857556d337f4452fe42d506a80103808afb0db2fd4abff6af4149f51b"),
                   b"Cryptographic Forum Research Group")
    assert tag.hex() == "a8061dc1305136c6c22b8baf0c0127a9", tag.hex()


# ---- values as the vectors write them --------------------------------------------------------------

def hexv(b):
    return {"hex": b.hex()}


def bytesv(b):
    try:
        s = b.decode("ascii")
        if s and all(32 <= ord(c) < 127 for c in s):
            return {"text": s}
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


def outv(b):
    """A large output as its SHA-256 (ENGINE.md, "How to add an op")"""
    return {"sha256": hashlib.sha256(b).hexdigest()} if len(b) > 4096 else hexv(b)


def write(rel, doc):
    path = os.path.join(OPS, *rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"wrote {rel}: {len(doc['cases'])} cases, {len(text)} bytes")


def defaults_of(op):
    with open(os.path.join(OPS, *FOLDERS[op].split("/"), "op.json"), encoding="utf-8") as f:
        spec = json.load(f)
    out = {}
    for q in spec["params"]:
        d = q["default"]
        out[q["id"]] = bytes.fromhex(d["hex"]) if isinstance(d, dict) and "hex" in d else d
    return out


def case_of(op, name, params, ins, wanted=None):
    """A case with its expected outputs or error, computed by the oracle from its own params"""
    p = dict(defaults_of(op))
    for k, v in params.items():
        p[k] = bytes.fromhex(v["hex"]) if isinstance(v, dict) and "hex" in v else (
            v["text"].encode() if isinstance(v, dict) and "text" in v else v)
    data = {k: (random_bytes(v["generate"]["size"], v["generate"]["seed"]) if "generate" in v else
                (bytes.fromhex(v["hex"]) if "hex" in v else v["text"].encode())) for k, v in ins.items()}
    c = {"name": name, "params": params, "in": ins}
    try:
        outs = OUTPUTS[op](p, data)
        c["out"] = {k: outv(v) for k, v in outs.items() if k in (wanted or outs)}
    except OracleError as e:
        key = e.key if e.key.startswith("engine.") else f"{op}.errors.{e.key}"
        c["error"] = {"key": key, "values": e.values} if e.values else key
    return c


# ---- the standards' cases ---------------------------------------------------------------------------

def read(d, *path):
    """A file as text; a PDF's pulled-out text has control characters after its values"""
    with open(os.path.join(d, *path), encoding="latin-1") as f:
        return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", f.read())


def std_fips197(d):
    """Appendix C of the 2001 text (fips-197.pdf, its text pulled out: fips197-2001.txt)"""
    text = read(d, "fips197-2001.txt")
    cases = []
    for m in re.finditer(r"AES-(128|192|256) \(Nk=\d, Nr=(\d+)\) PLAINTEXT: ([0-9a-f]{32})\s+KEY:\s+([0-9a-f]+)", text):
        bits, nr, pt, key = m.group(1), int(m.group(2)), m.group(3), m.group(4)
        # Its last round's output: Nr is its own (10, 12, 14), and the pages come in any order
        out = re.search(r"round\[\s*%d\]\.output ([0-9a-f]{32})" % nr, text).group(1)
        cases.append((f"FIPS 197 C ({'C.1' if bits == '128' else 'C.2' if bits == '192' else 'C.3'}) AES-{bits}", key, pt, out))
    return cases


def std_sp800_38a(d):
    """Appendix F (the PDF's text pulled out: sp800-38a.txt). Each Encrypt section's blocks; its
    Decrypt section has the same values the other way"""
    text = read(d, "sp800-38a.txt")
    # The pages joined: a page's number and the break between pages go (pdftext.py's "=====")
    text = re.sub(r"\s+\d+\s*\n=====\s*", " ", text)
    found = {}
    heads = list(re.finditer(r"(F\.\d\.\d+)\s+(ECB|CBC|CFB\d+|OFB|CTR)-AES(128|192|256)\.(Encrypt|Decrypt)", text))
    for i, m in enumerate(heads):
        sec, mode, bits, way = m.groups()
        if way != "Encrypt" or mode not in AES_MODES:
            continue
        body = text[m.end():heads[i + 1].start() if i + 1 < len(heads) else m.end() + 3000]
        # The key on one line, or two (AES-256's: 32 hex digits each)
        km = re.match(r"\s*Key\s+([0-9a-f]{32,64})(?:\s+([0-9a-f]{32})(?=\s))?", body)
        if not km or (mode, bits) in found:
            continue  # the table of contents' line, or a section seen already
        key = km.group(1) + (km.group(2) or "")
        key = key[: int(bits) // 4]
        pts = re.findall(r"Plaintext\s+([0-9a-f]{32})", body)[:4]
        cts = re.findall(r"Ciphertext\s+([0-9a-f]{32})", body)[:4]
        # The IV from the first block's input (its label is sometimes laid out after it): the IV
        # itself for CFB, OFB and CTR (the initial counter), the IV XOR the first plaintext for CBC
        first = re.search(r"Input Block\s+([0-9a-f]{32})", body)
        iv = None
        if mode != "ECB" and first:
            iv = first.group(1)
            if mode == "CBC":
                iv = _xor(bytes.fromhex(iv), bytes.fromhex(pts[0])).hex()
        if len(pts) == 4 and len(cts) == 4:
            found[(mode, bits)] = (sec, key, iv, "".join(pts), "".join(cts))
    return found


def rsp(d, folder, name):
    """A CAVP .rsp file's cases: dicts of its fields, with the section ([ENCRYPT], [Keylen = ...])"""
    text = read(d, "cavp", folder, name)
    cases, section, cur = [], {}, None
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("["):
            if "=" in line:
                k, v = line[1:-1].split("=")
                section[k.strip()] = v.strip()
            else:
                section = {"op": line[1:-1]}
            continue
        if line == "FAIL" and cur is not None:
            cur["FAIL"] = True
            continue
        m = re.match(r"(\w+) = ?(.*)", line)
        if not m:
            continue
        k, v = m.groups()
        if k.upper() == "COUNT":
            cur = dict(section)
            cases.append(cur)
        if cur is not None:
            cur[k.upper()] = v.strip()
    return cases


def gcm_wanted(c):
    """The GCM groups kept: every IV length with each plaintext length (AAD 0 and 128 bits) at a
    128-bit tag; every AAD length at 128 bits of plaintext; and each tag length at a 96-bit IV,
    128 bits of plaintext and of AAD"""
    iv, pt, aad, tag = (int(c[k]) for k in ("IVlen", "PTlen", "AADlen", "Taglen"))
    if pt % 8 or aad % 8:
        return False
    if tag == 128 and aad in (0, 128):
        return True
    if tag == 128 and pt == 128:
        return True
    return iv == 96 and pt == 128 and aad == 128


AES_MODES = {"ECB": "ecb", "CBC": "cbc", "CFB128": "cfb", "OFB": "ofb", "CTR": "ctr"}


def standards(d):
    src_dir = d
    enc, dec = [], []
    # FIPS 197 appendix C: ECB of one block
    for name, key, pt, ct in std_fips197(d):
        enc.append(case_of("cipher.aes.encrypt", name, {"mode": "ecb", "key": {"hex": key}, "padding": "none"},
                           {"in": {"hex": pt}}, ["out"]))
        dec.append(case_of("cipher.aes.decrypt", name, {"mode": "ecb", "key": {"hex": key}, "padding": "none"},
                           {"in": {"hex": ct}}))
        assert enc[-1]["out"]["out"]["hex"] == ct and dec[-1]["out"]["out"]["hex"] == pt, name
    write("cipher/aes-encrypt/vectors/fips197.json", {"source": "FIPS 197 (2001) appendix C: the example vectors of AES-128, AES-192 and AES-256, as ECB of one block", "cases": enc})
    write("cipher/aes-decrypt/vectors/fips197.json", {"source": "FIPS 197 (2001) appendix C: the example vectors, decrypted, as ECB of one block", "cases": dec})
    # SP 800-38A appendix F
    enc, dec = [], []
    secs = std_sp800_38a(d)
    for (mode, bits), (sec, key, iv, pt, ct) in sorted(secs.items()):
        m = AES_MODES[mode]
        params = {"mode": m, "key": {"hex": key}}
        if iv:
            params["iv"] = {"hex": iv}
        if m in ("ecb", "cbc"):
            params["padding"] = "none"
        dsec = sec[:-len(sec.split(".")[-1])] + str(int(sec.split(".")[-1]) + 1)
        e = case_of("cipher.aes.encrypt", f"{sec} {mode}-AES{bits}.Encrypt", params, {"in": {"hex": pt}}, ["out"])
        assert e["out"]["out"]["hex"] == ct, sec
        enc.append(e)
        dc = case_of("cipher.aes.decrypt", f"{dsec} {mode}-AES{bits}.Decrypt", params, {"in": {"hex": ct}})
        assert dc["out"]["out"]["hex"] == pt, dsec
        dec.append(dc)
    print(f"SP 800-38A: {len(secs)} sections of 15")
    write("cipher/aes-encrypt/vectors/nist-sp800-38a.json", {"source": "NIST SP 800-38A appendix F: F.1 (ECB), F.2 (CBC), F.3.13 to F.3.17 (CFB128), F.4 (OFB) and F.5 (CTR), each Encrypt section, every key size (the PDF's text, read by cipher-oracle.py --standards)", "cases": enc})
    write("cipher/aes-decrypt/vectors/nist-sp800-38a.json", {"source": "NIST SP 800-38A appendix F: each Decrypt section (F.1.2 ... F.5.6), every key size; its values are its Encrypt section's the other way (the PDF's text, read by cipher-oracle.py --standards)", "cases": dec})
    # CAVP AESAVS KAT and MMT
    enc, dec = [], []
    for mode in ("ECB", "CBC", "CFB128", "OFB"):
        m = AES_MODES[mode]
        for bits in ("128", "192", "256"):
            picked = []
            for kind, limit in (("GFSbox", 99), ("KeySbox", 99), ("VarKey", 2), ("VarTxt", 2)):
                cs = rsp(d, "KAT_AES", f"{mode}{kind}{bits}.rsp")
                picked += [(f"{mode}{kind}{bits}", c) for c in cs if c["op"] == "ENCRYPT"][:limit]
                picked += [(f"{mode}{kind}{bits}", c) for c in cs if c["op"] == "DECRYPT"][:limit]
            for c in rsp(d, "aesmmt", f"{mode}MMT{bits}.rsp"):
                if len(c["PLAINTEXT"]) <= 160:  # up to 5 blocks
                    picked.append((f"{mode}MMT{bits}", c))
            for fname, c in picked:
                params = {"mode": m, "key": {"hex": c["KEY"]}}
                if "IV" in c:
                    params["iv"] = {"hex": c["IV"]}
                if m in ("ecb", "cbc"):
                    params["padding"] = "none"
                name = f"{fname}.rsp {c['op'].lower()} {c['COUNT']}"
                if c["op"] == "ENCRYPT":
                    e = case_of("cipher.aes.encrypt", name, params, {"in": {"hex": c["PLAINTEXT"]}}, ["out"])
                    assert e["out"]["out"]["hex"] == c["CIPHERTEXT"].lower(), name
                    enc.append(e)
                else:
                    dc = case_of("cipher.aes.decrypt", name, params, {"in": {"hex": c["CIPHERTEXT"]}})
                    assert dc["out"]["out"]["hex"] == c["PLAINTEXT"].lower(), name
                    dec.append(dc)
    write("cipher/aes-encrypt/vectors/cavp-aesavs.json", {"source": "NIST CAVP AESAVS (KAT_AES.zip and aesmmt.zip, CAVS 11.1, generated 2011-04-22): every GFSbox and KeySbox case, the first two VarKey and VarTxt, and the MMT cases up to 5 blocks, of ECB, CBC, CFB128 and OFB, each key size; their [ENCRYPT] sections", "cases": enc})
    write("cipher/aes-decrypt/vectors/cavp-aesavs.json", {"source": "NIST CAVP AESAVS (KAT_AES.zip and aesmmt.zip, CAVS 11.1, generated 2011-04-22): the same files' [DECRYPT] sections", "cases": dec})
    # CAVP GCM: a subset of each (IVlen, PTlen, AADlen, Taglen) group
    enc, dec = [], []
    for bits in ("128", "192", "256"):
        seen = set()
        for c in rsp(d, "gcmtestvectors", f"gcmEncryptExtIV{bits}.rsp"):
            tag_bytes = int(c["Taglen"]) // 8
            group = (c["IVlen"], c["PTlen"], c["AADlen"], c["Taglen"])
            if tag_bytes < 12 or int(c["IVlen"]) % 8 or int(c["PTlen"]) % 8 or int(c["AADlen"]) % 8 or group in seen:
                continue
            if not gcm_wanted(c):
                continue
            seen.add(group)
            params = {"mode": "gcm", "key": {"hex": c["KEY"]}, "nonce": {"hex": c["IV"]}, "aad": {"hex": c["AAD"]},
                      "tagLength": tag_bytes}
            name = f"gcmEncryptExtIV{bits}.rsp Keylen {bits} IVlen {c['IVlen']} PTlen {c['PTlen']} AADlen {c['AADlen']} Taglen {c['Taglen']} count {c['COUNT']}"
            e = case_of("cipher.aes.encrypt", name, params, {"in": {"hex": c["PT"]}})
            assert e["out"]["out"]["hex"] == c["CT"].lower() and e["out"]["tag"]["hex"] == c["TAG"].lower(), name
            enc.append(e)
        seen = set()
        for c in rsp(d, "gcmtestvectors", f"gcmDecrypt{bits}.rsp"):
            tag_bytes = int(c["Taglen"]) // 8
            group = (c["IVlen"], c["PTlen"], c["AADlen"], c["Taglen"], "FAIL" in c)
            if tag_bytes < 12 or int(c["IVlen"]) % 8 or group in seen:
                continue
            if not gcm_wanted(c):
                continue
            seen.add(group)
            params = {"mode": "gcm", "key": {"hex": c["KEY"]}, "nonce": {"hex": c["IV"]}, "aad": {"hex": c["AAD"]},
                      "tag": {"hex": c["TAG"]}}
            name = f"gcmDecrypt{bits}.rsp Keylen {bits} IVlen {c['IVlen']} PTlen {c['PTlen']} AADlen {c['AADlen']} Taglen {c['Taglen']} count {c['COUNT']}{' FAIL' if 'FAIL' in c else ''}"
            dc = case_of("cipher.aes.decrypt", name, params, {"in": {"hex": c["CT"]}})
            if "FAIL" in c:
                assert dc.get("error") == "cipher.aes.decrypt.errors.badTag", name
            else:
                assert dc["out"]["out"]["hex"] == c["PT"].lower(), name
            dec.append(dc)
    write("cipher/aes-encrypt/vectors/cavp-gcm.json", {"source": "NIST CAVP GCM test vectors (gcmtestvectors.zip, CAVS 14.0, generated 2012-08-31): gcmEncryptExtIV128/192/256.rsp, the first case of each IV, plaintext, AAD and tag length (tags of 96 to 128 bits, plaintexts up to 408 bits, AADs up to 720 bits)", "cases": enc})
    write("cipher/aes-decrypt/vectors/cavp-gcm.json", {"source": "NIST CAVP GCM test vectors (gcmtestvectors.zip, CAVS 14.0, generated 2012-08-31): gcmDecrypt128/192/256.rsp, the first case of each IV, plaintext, AAD and tag length, and of their FAIL cases (the tag doesn't match: badTag)", "cases": dec})
    std_rfc8439(d)


def _rfc_hex(block):
    """RFC 8439's hex dumps: "000  4c 61 ..." lines, or runs of "xx:xx:..." and plain hex"""
    out = []
    for line in block.splitlines():
        line = line.strip()
        m = re.match(r"^[0-9a-f]{3}\s+((?:[0-9a-f]{2}\s){1,16})", line + " ")
        if m:
            out.append(m.group(1).replace(" ", ""))
    return "".join(out)


def std_rfc8439(d):
    text = read(d, "rfc8439.txt")
    # A section's text: after the table of contents (its title's last place), up to the next title
    sect = lambda title, nxt: text[text.rindex(title):text.rindex(nxt)]
    between = lambda s, a, b: s[s.index(a):s.index(b, s.index(a))]
    # Section 2.4.2: the sunscreen with counter 1
    pt = b"Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it."
    sec = sect("2.4.2.  Example and Test Vector for the ChaCha20 Cipher", "2.5.  The Poly1305 Algorithm")
    ct = _rfc_hex(sec[sec.index("Ciphertext Sunscreen:"):])
    cc, enc_aead, dec_aead = [], [], []
    c = case_of("cipher.chacha20.crypt", "RFC 8439 2.4.2: the sunscreen, counter 1",
                {"key": {"hex": bytes(range(32)).hex()}, "nonce": {"hex": "000000000000004a00000000"}, "counter": 1},
                {"in": {"text": pt.decode()}})
    assert c["out"]["out"]["hex"] == ct, "2.4.2"
    cc.append(c)
    # Appendix A.1: the block function's keystreams, as ChaCha20 of 64 zero bytes
    a1 = sect("A.1.  The ChaCha20 Block Functions", "A.2.  ChaCha20 Encryption")
    for i, part in enumerate(re.split(r"Test Vector #\d+:", a1)[1:], 1):
        key = _rfc_hex(between(part, "Key:", "Nonce:"))
        nonce = _rfc_hex(between(part, "Nonce:", "Block Counter"))
        counter = int(re.search(r"Block Counter = (\d+)", part).group(1))
        ks = _rfc_hex(part[part.index("Keystream:"):])
        c = case_of("cipher.chacha20.crypt", f"RFC 8439 A.1 test vector #{i} (64 zero bytes: the block's keystream)",
                    {"key": {"hex": key}, "nonce": {"hex": nonce}, "counter": counter}, {"in": {"hex": "00" * 64}})
        assert c["out"]["out"]["hex"] == ks, f"A.1 #{i}"
        cc.append(c)
    # Appendix A.2: three test vectors of the cipher
    a2 = sect("A.2.  ChaCha20 Encryption", "A.3.  Poly1305 Message Authentication Code")
    for i, part in enumerate(re.split(r"Test Vector #\d+:", a2)[1:], 1):
        key = _rfc_hex(between(part, "Key:", "Nonce:"))
        nonce = _rfc_hex(between(part, "Nonce:", "Initial Block Counter"))
        counter = int(re.search(r"Initial Block Counter = (\d+)", part).group(1))
        ptx = _rfc_hex(between(part, "Plaintext:", "Ciphertext:"))
        ctx = _rfc_hex(part[part.index("Ciphertext:"):])
        c = case_of("cipher.chacha20.crypt", f"RFC 8439 A.2 test vector #{i}",
                    {"key": {"hex": key}, "nonce": {"hex": nonce}, "counter": counter}, {"in": {"hex": ptx}})
        assert c["out"]["out"]["hex"] == ctx, f"A.2 #{i}"
        cc.append(c)
    write("cipher/chacha20/vectors/rfc8439.json", {"source": "RFC 8439 section 2.4.2 and appendix A.1 (the block function's keystreams, as ChaCha20 of 64 zero bytes) and A.2 (the cipher)", "cases": cc})
    # Section 2.8.2 and appendix A.5: the AEAD
    s = sect("2.8.2.  Example and Test Vector for AEAD_CHACHA20_POLY1305", "3.  Implementation Advice")
    aad = _rfc_hex(between(s, "AAD:", "Key:"))
    key = _rfc_hex(between(s, "Key:", "IV:"))
    nonce = _rfc_hex(between(s, "32-bit fixed-common part:", "Setup for generating")) + _rfc_hex(between(s, "IV:", "32-bit fixed-common part:"))
    ct = _rfc_hex(between(s, "Ciphertext:", "AEAD Construction for Poly1305"))
    tag = re.search(r"Tag:\s*((?:[0-9a-f]{2}:){15}[0-9a-f]{2})", s).group(1).replace(":", "")
    e = case_of("cipher.chacha20.poly1305-encrypt", "RFC 8439 2.8.2",
                {"key": {"hex": key}, "nonce": {"hex": nonce}, "aad": {"hex": aad}}, {"in": {"text": pt.decode()}})
    assert e["out"]["out"]["hex"] == ct and e["out"]["tag"]["hex"] == tag, "2.8.2"
    enc_aead.append(e)
    dc = case_of("cipher.chacha20.poly1305-decrypt", "RFC 8439 2.8.2",
                 {"key": {"hex": key}, "nonce": {"hex": nonce}, "aad": {"hex": aad}, "tag": {"hex": tag}}, {"in": {"hex": ct}})
    assert dc["out"]["out"]["hex"] == pt.hex(), "2.8.2 decrypt"
    dec_aead.append(dc)
    a5 = sect("A.5.  ChaCha20-Poly1305 AEAD Decryption", "Appendix B.  Performance Measurements of ChaCha20")
    dpart = a5[a5.index("Below we see decrypting a message"):]
    key = _rfc_hex(between(dpart, "The ChaCha20 Key", "Ciphertext:"))
    ct = _rfc_hex(between(dpart, "Ciphertext:", "The nonce:"))
    nonce = _rfc_hex(between(dpart, "The nonce:", "The AAD:"))
    aad = _rfc_hex(between(dpart, "The AAD:", "Received Tag:"))
    tag = _rfc_hex(between(dpart, "Received Tag:", "First, we calculate"))
    ptx = _rfc_hex(dpart[dpart.index("Plaintext::"):])
    dc = case_of("cipher.chacha20.poly1305-decrypt", "RFC 8439 A.5",
                 {"key": {"hex": key}, "nonce": {"hex": nonce}, "aad": {"hex": aad}, "tag": {"hex": tag}}, {"in": {"hex": ct}})
    assert dc["out"]["out"]["hex"] == ptx, "A.5"
    dec_aead.append(dc)
    e = case_of("cipher.chacha20.poly1305-encrypt", "RFC 8439 A.5, encrypted back",
                {"key": {"hex": key}, "nonce": {"hex": nonce}, "aad": {"hex": aad}}, {"in": {"hex": ptx}})
    assert e["out"]["out"]["hex"] == ct and e["out"]["tag"]["hex"] == tag, "A.5 encrypt"
    enc_aead.append(e)
    write("cipher/chacha20-poly1305-encrypt/vectors/rfc8439.json", {"source": "RFC 8439 section 2.8.2 and appendix A.5 (encrypted back from its plaintext)", "cases": enc_aead})
    write("cipher/chacha20-poly1305-decrypt/vectors/rfc8439.json", {"source": "RFC 8439 section 2.8.2 and appendix A.5", "cases": dec_aead})


# ---- the made cases ---------------------------------------------------------------------------------

LENGTHS = [0, 1, 15, 16, 17, 31, 32, 33]
BIG = 1048576 + 4099  # past 1 MiB: the store's chunks
KEYS = {16: random_bytes(16, 901), 24: random_bytes(24, 902), 32: random_bytes(32, 903)}
IV = random_bytes(16, 904)


def made():
    src = "Made for task 139: every expected value from cipher-oracle.py's own AES (FIPS 197), modes (SP 800-38A), GCM (SP 800-38D), ChaCha20 and Poly1305 (RFC 8439), written from the standards and checked against their vectors first"
    enc, dec = [], []
    for mode in ("ecb", "cbc", "ctr", "gcm", "cfb", "ofb"):
        for kl in (16, 24, 32):
            base = {"mode": mode, "key": hexv(KEYS[kl])}
            if mode in ("cbc", "ctr", "cfb", "ofb"):
                base["iv"] = hexv(IV)
            if mode == "gcm":
                base["nonce"] = hexv(random_bytes(12, 905))
                base["aad"] = hexv(random_bytes(20, 906))
            pads = ["pkcs7", "none"] if mode in ("ecb", "cbc") else [None]
            for pad in pads:
                params = dict(base, **({"padding": pad} if pad else {}))
                label = f"{mode.upper()} AES-{kl * 8}{', ' + pad if pad else ''}: "
                for n in LENGTHS:
                    if pad == "none" and n % 16:
                        continue
                    data = random_bytes(n, 1000 + n + kl)
                    e = case_of("cipher.aes.encrypt", f"{label}{n} bytes", params, {"in": hexv(data)})
                    enc.append(e)
                    ct = bytes.fromhex(e["out"]["out"]["hex"])
                    dparams = dict(params)
                    if mode == "gcm":
                        dparams["tag"] = e["out"]["tag"]
                    dec.append(case_of("cipher.aes.decrypt", f"{label}{n} bytes", dparams, {"in": hexv(ct)}))
            # Past 1 MiB, once per mode at AES-128 and AES-256
            if kl in (16, 32):
                params = dict(base, **({"padding": "pkcs7"} if mode in ("ecb", "cbc") else {}))
                enc.append(case_of("cipher.aes.encrypt", f"{mode.upper()} AES-{kl * 8}: {BIG} bytes (past 1 MiB)", params, {"in": gen(BIG, 1100 + kl)}))
                params = dict(base, **({"padding": "none"} if mode in ("ecb", "cbc") else {}))
                if mode == "gcm":
                    # A decryption past 1 MiB needs its tag: the generated input is the ciphertext,
                    # and the tag the oracle's for it
                    data = random_bytes(BIG - BIG % 16, 1200 + kl)
                    full = dict((k, bytes.fromhex(v["hex"])) for k, v in base.items() if isinstance(v, dict))
                    _, tag = gcm(full["key"], full["nonce"], full["aad"], data, True, 16)
                    params["tag"] = hexv(tag)
                dec.append(case_of("cipher.aes.decrypt", f"{mode.upper()} AES-{kl * 8}: {BIG - BIG % 16} bytes (past 1 MiB)", params, {"in": gen(BIG - BIG % 16, 1200 + kl)}))
    # The padding's edges (decrypt): PKCS #7 of 1 and 16 bytes, bad bytes, a padding byte of 0 or 17
    k = KEYS[16]
    for name, last in (("PKCS #7: one byte of padding", b"fifteen bytes!!\x01"), ("PKCS #7: a whole block of padding", b"\x10" * 16),
                       ("PKCS #7: the padding bytes disagree", b"0123456789abc\x03\x02\x03"),
                       ("PKCS #7: a padding byte of 0", b"0123456789abcde\x00"), ("PKCS #7: a padding byte of 17", b"0123456789abcde\x11")):
        for mode in ("ecb", "cbc"):
            data = random_bytes(32, 1300) + last
            ct = ecb(k, data, True) if mode == "ecb" else cbc(k, IV, data, True)
            params = {"mode": mode, "key": hexv(k), **({"iv": hexv(IV)} if mode == "cbc" else {})}
            dec.append(case_of("cipher.aes.decrypt", f"{mode.upper()} {name}", params, {"in": hexv(ct)}))
    # Empty input: each mode's rule
    for mode in ("ecb", "cbc"):
        params = {"mode": mode, "key": hexv(k), **({"iv": hexv(IV)} if mode == "cbc" else {})}
        dec.append(case_of("cipher.aes.decrypt", f"{mode.upper()} PKCS #7 on nothing", params, {"in": {"hex": ""}}))
        dec.append(case_of("cipher.aes.decrypt", f"{mode.upper()} no padding on nothing", dict(params, padding="none"), {"in": {"hex": ""}}))
        for n in (15, 17, 33):
            dec.append(case_of("cipher.aes.decrypt", f"{mode.upper()}: {n} bytes isn't whole blocks", params, {"in": hexv(random_bytes(n, 1400 + n))}))
            enc.append(case_of("cipher.aes.encrypt", f"{mode.upper()} no padding: {n} bytes isn't whole blocks", dict(params, padding="none"), {"in": hexv(random_bytes(n, 1400 + n))}))
    # CTR's counter wraps at 2^128
    for iv, label in ((b"\xff" * 16, "all ones"), (b"\x00" * 8 + b"\xff" * 8, "the low 64 bits all ones"), (b"\xff" * 15 + b"\xfe", "two blocks from the wrap")):
        data = random_bytes(80, 1500)
        params = {"mode": "ctr", "key": hexv(k), "iv": hexv(iv)}
        enc.append(case_of("cipher.aes.encrypt", f"CTR's counter wraps at 2^128: {label}", params, {"in": hexv(data)}))
        dec.append(case_of("cipher.aes.decrypt", f"CTR's counter wraps at 2^128: {label}", params, {"in": enc[-1]["out"]["out"]}))
    # GCM: nonces of 1, 12, 16, 60 bytes; AADs; tag lengths
    for nl in (1, 12, 16, 60, 128):
        for al in (0, 1, 16, 17, 70):
            for tl in (12, 13, 16):
                if nl not in (12, 60) and al not in (0, 17):
                    continue
                if tl == 13 and (nl, al) != (12, 17):
                    continue
                data = random_bytes(45, 1600 + nl + al)
                params = {"mode": "gcm", "key": hexv(KEYS[32]), "nonce": hexv(random_bytes(nl, 1700 + nl)),
                          "aad": hexv(random_bytes(al, 1800 + al)), "tagLength": tl}
                e = case_of("cipher.aes.encrypt", f"GCM: a {nl}-byte nonce, {al} bytes of AAD, a {tl}-byte tag", params, {"in": hexv(data)})
                enc.append(e)
                dp = {k2: v for k2, v in params.items() if k2 != "tagLength"}
                dp["tag"] = e["out"]["tag"]
                dec.append(case_of("cipher.aes.decrypt", f"GCM: a {nl}-byte nonce, {al} bytes of AAD, a {tl}-byte tag", dp, {"in": e["out"]["out"]}))
    # GCM's wrong tags: a flipped ciphertext byte, a flipped tag byte, another AAD, a shorter tag
    data = random_bytes(64, 1900)
    gp = {"mode": "gcm", "key": hexv(KEYS[16]), "nonce": hexv(random_bytes(12, 1901)), "aad": {"text": "header"}}
    e = case_of("cipher.aes.encrypt", "GCM, for the wrong tags", gp, {"in": hexv(data)})
    ct, tag = bytes.fromhex(e["out"]["out"]["hex"]), bytes.fromhex(e["out"]["tag"]["hex"])
    flip = lambda b, i: b[:i] + bytes([b[i] ^ 1]) + b[i + 1:]
    for name, c2, t2, a2 in (("a flipped ciphertext byte", flip(ct, 40), tag, None), ("a flipped tag byte", ct, flip(tag, 15), None),
                             ("other associated data", ct, tag, {"text": "Header"}), ("a tag cut to 12 bytes of another's", ct, flip(tag, 0)[:12], None)):
        dp = dict(gp, tag=hexv(t2))
        if a2:
            dp["aad"] = a2
        dec.append(case_of("cipher.aes.decrypt", f"GCM's tag doesn't match: {name}", dp, {"in": hexv(c2)}))
    dec.append(case_of("cipher.aes.decrypt", "GCM's tag, the right one cut to 12 bytes", dict(gp, tag=hexv(tag[:12])), {"in": hexv(ct)}))
    # Length errors
    for op, out in (("cipher.aes.encrypt", enc), ("cipher.aes.decrypt", dec)):
        out.append(case_of(op, "A 15-byte key", {"key": hexv(KEYS[16][:15]), "iv": hexv(IV)}, {"in": hexv(random_bytes(16, 1))}))
        out.append(case_of(op, "No key: the default is empty", {}, {"in": hexv(random_bytes(16, 1))}))
        out.append(case_of(op, "A 33-byte key", {"key": hexv(random_bytes(33, 2))}, {"in": hexv(random_bytes(16, 1))}))
        out.append(case_of(op, "CTR with a 15-byte IV", {"mode": "ctr", "key": hexv(KEYS[16]), "iv": hexv(IV[:15])}, {"in": hexv(random_bytes(16, 1))}))
        out.append(case_of(op, "GCM with an empty nonce", {"mode": "gcm", "key": hexv(KEYS[16]), "nonce": {"hex": ""},
                                                            **({"tag": hexv(tag)} if op.endswith("decrypt") else {})}, {"in": hexv(random_bytes(16, 1))}))
        out.append(case_of(op, "GCM with a 129-byte nonce", {"mode": "gcm", "key": hexv(KEYS[16]), "nonce": hexv(random_bytes(129, 3)),
                                                              **({"tag": hexv(tag)} if op.endswith("decrypt") else {})}, {"in": hexv(random_bytes(16, 1))}))
    dec.append(case_of("cipher.aes.decrypt", "GCM with no tag: the default is empty", {"mode": "gcm", "key": hexv(KEYS[16])}, {"in": hexv(random_bytes(16, 1))}))
    dec.append(case_of("cipher.aes.decrypt", "GCM with an 11-byte tag", {"mode": "gcm", "key": hexv(KEYS[16]), "tag": hexv(tag[:11])}, {"in": hexv(ct)}))
    dec.append(case_of("cipher.aes.decrypt", "GCM with a 17-byte tag", {"mode": "gcm", "key": hexv(KEYS[16]), "tag": hexv(tag + b"!")}, {"in": hexv(ct)}))
    for op, out in (("cipher.aes.encrypt", enc), ("cipher.aes.decrypt", dec)):
        out.append(case_of(op, "An unknown padding", {"key": hexv(KEYS[16]), "padding": "zeros"}, {"in": hexv(random_bytes(16, 1))}))
        out.append(case_of(op, "An unknown mode", {"key": hexv(KEYS[16]), "mode": "xts"}, {"in": hexv(random_bytes(16, 1))}))
    dec.append(case_of("cipher.aes.decrypt", "CBC: a hidden empty tag isn't checked", {"mode": "cbc", "key": hexv(KEYS[16]), "padding": "none"}, {"in": hexv(random_bytes(32, 4))}))
    write("cipher/aes-encrypt/vectors/made.json", {"source": src, "made": True, "cases": enc})
    write("cipher/aes-decrypt/vectors/made.json", {"source": src, "made": True, "cases": dec})

    # ChaCha20
    cc = []
    key, nonce = random_bytes(32, 2000), random_bytes(12, 2001)
    for counter in (0, 1, 7):
        for n in LENGTHS + [63, 64, 65, 127, 128, 129]:
            cc.append(case_of("cipher.chacha20.crypt", f"counter {counter}: {n} bytes", {"key": hexv(key), "nonce": hexv(nonce), "counter": counter},
                              {"in": hexv(random_bytes(n, 2100 + n + counter))}))
    cc.append(case_of("cipher.chacha20.crypt", f"{BIG} bytes (past 1 MiB)", {"key": hexv(key), "nonce": hexv(nonce)}, {"in": gen(BIG, 2200)}))
    last = (1 << 32) - 1
    cc.append(case_of("cipher.chacha20.crypt", "the last block: counter 2^32 - 1, 64 bytes", {"key": hexv(key), "nonce": hexv(nonce), "counter": last}, {"in": hexv(random_bytes(64, 2300))}))
    cc.append(case_of("cipher.chacha20.crypt", "the last block, a short one: counter 2^32 - 1, 10 bytes", {"key": hexv(key), "nonce": hexv(nonce), "counter": last}, {"in": hexv(random_bytes(10, 2301))}))
    cc.append(case_of("cipher.chacha20.crypt", "past the counter: 2^32 - 1, 65 bytes", {"key": hexv(key), "nonce": hexv(nonce), "counter": last}, {"in": hexv(random_bytes(65, 2302))}))
    cc.append(case_of("cipher.chacha20.crypt", "past the counter: 2^32 - 2, 129 bytes", {"key": hexv(key), "nonce": hexv(nonce), "counter": last - 1}, {"in": hexv(random_bytes(129, 2303))}))
    cc.append(case_of("cipher.chacha20.crypt", "empty, at the last counter", {"key": hexv(key), "nonce": hexv(nonce), "counter": last}, {"in": {"hex": ""}}))
    cc.append(case_of("cipher.chacha20.crypt", "a 31-byte key", {"key": hexv(key[:31]), "nonce": hexv(nonce)}, {"in": hexv(random_bytes(8, 1))}))
    cc.append(case_of("cipher.chacha20.crypt", "no key: the default is empty", {"nonce": hexv(nonce)}, {"in": hexv(random_bytes(8, 1))}))
    cc.append(case_of("cipher.chacha20.crypt", "an 8-byte nonce (the original ChaCha's)", {"key": hexv(key), "nonce": hexv(nonce[:8])}, {"in": hexv(random_bytes(8, 1))}))
    write("cipher/chacha20/vectors/made.json", {"source": src, "made": True, "cases": cc})

    # ChaCha20-Poly1305
    enc, dec = [], []
    for al in (0, 1, 12, 16, 17):
        for n in LENGTHS + [63, 64, 65]:
            if al not in (0, 12) and n not in (0, 17, 64):
                continue
            params = {"key": hexv(key), "nonce": hexv(nonce), "aad": hexv(random_bytes(al, 2400 + al))}
            e = case_of("cipher.chacha20.poly1305-encrypt", f"{al} bytes of AAD, {n} bytes", params, {"in": hexv(random_bytes(n, 2500 + n + al))})
            enc.append(e)
            dec.append(case_of("cipher.chacha20.poly1305-decrypt", f"{al} bytes of AAD, {n} bytes", dict(params, tag=e["out"]["tag"]), {"in": e["out"]["out"]}))
    params = {"key": hexv(key), "nonce": hexv(nonce), "aad": {"text": "header"}}
    data = random_bytes(BIG, 2600)
    enc.append(case_of("cipher.chacha20.poly1305-encrypt", f"{BIG} bytes (past 1 MiB)", params, {"in": gen(BIG, 2600)}))
    ct, tag = aead(key, nonce, b"header", random_bytes(BIG, 2601), True)
    dec.append(case_of("cipher.chacha20.poly1305-decrypt", f"{BIG} bytes (past 1 MiB)", dict(params, tag=hexv(tag)), {"in": gen(BIG, 2601)}))
    e = case_of("cipher.chacha20.poly1305-encrypt", "for the wrong tags", params, {"in": hexv(random_bytes(50, 2700))})
    ct, tag = bytes.fromhex(e["out"]["out"]["hex"]), bytes.fromhex(e["out"]["tag"]["hex"])
    for name, c2, t2, a2 in (("a flipped ciphertext byte", flip(ct, 20), tag, None), ("a flipped tag byte", ct, flip(tag, 0), None),
                             ("other associated data", ct, tag, {"text": "Header"})):
        dp = dict(params, tag=hexv(t2))
        if a2:
            dp["aad"] = a2
        dec.append(case_of("cipher.chacha20.poly1305-decrypt", f"the tag doesn't match: {name}", dp, {"in": hexv(c2)}))
    for op, out in (("cipher.chacha20.poly1305-encrypt", enc), ("cipher.chacha20.poly1305-decrypt", dec)):
        extra = {"tag": hexv(tag)} if op.endswith("decrypt") else {}
        out.append(case_of(op, "a 16-byte key", dict({"key": hexv(key[:16]), "nonce": hexv(nonce)}, **extra), {"in": hexv(ct)}))
        out.append(case_of(op, "no key: the default is empty", dict({"nonce": hexv(nonce)}, **extra), {"in": hexv(ct)}))
        out.append(case_of(op, "an 11-byte nonce", dict({"key": hexv(key), "nonce": hexv(nonce[:11])}, **extra), {"in": hexv(ct)}))
    dec.append(case_of("cipher.chacha20.poly1305-decrypt", "a 12-byte tag", {"key": hexv(key), "nonce": hexv(nonce), "tag": hexv(tag[:12])}, {"in": hexv(ct)}))
    dec.append(case_of("cipher.chacha20.poly1305-decrypt", "no tag: the default is empty", {"key": hexv(key), "nonce": hexv(nonce)}, {"in": hexv(ct)}))
    write("cipher/chacha20-poly1305-encrypt/vectors/made.json", {"source": src, "made": True, "cases": enc})
    write("cipher/chacha20-poly1305-decrypt/vectors/made.json", {"source": src, "made": True, "cases": dec})


# ---- checking: every case of these ops, computed here -----------------------------------------------

def value(v, folder):
    if "text" in v:
        return v["text"].encode("utf-8")
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "file" in v:
        with open(os.path.join(folder, v["file"]), "rb") as f:
            return f.read()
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
        vdir = os.path.join(OPS, *folder.split("/"), "vectors")
        if not os.path.isdir(vdir):
            continue
        with open(os.path.join(OPS, *folder.split("/"), "op.json"), encoding="utf-8") as f:
            spec = json.load(f)
        numbers = {q["id"] for q in spec["params"] if q.get("port", {}).get("type") == "number"}
        for name in sorted(os.listdir(vdir)):
            if not name.endswith(".json") or name == "wired.json":
                continue
            with open(os.path.join(vdir, name), encoding="utf-8") as f:
                doc = json.load(f)
            for case in doc["cases"]:
                if case.get("oracle") is False:
                    continue
                p = dict(defaults_of(op))
                for k, v in case.get("params", {}).items():
                    p[k] = value(v, vdir) if isinstance(v, dict) else v
                ins = {}
                for k, v in case["in"].items():
                    if k in numbers:
                        p[k] = v  # a wired number, as given
                    elif k in p:
                        p[k] = value(v, vdir)  # a wired bytes parameter
                    else:
                        ins[k] = value(v, vdir)
                where = f"{op} / {name} / {case['name']}"
                checked += 1
                try:
                    got = OUTPUTS[op](p, ins)
                    err = None
                except OracleError as e:
                    got, err = None, e
                if "out" in case:
                    if err:
                        failures += 1
                        print(f"DIFFERENT {where}: the oracle refuses it: {err.key} {err.values}")
                        continue
                    for port, want in case["out"].items():
                        b = got[port]
                        ok = hashlib.sha256(b).hexdigest() == want["sha256"] if "sha256" in want else b == value(want, vdir)
                        if not ok:
                            failures += 1
                            print(f"DIFFERENT {where} ({port}): {b.hex()[:80]}")
                else:
                    want = case["error"]
                    wkey = want if isinstance(want, str) else want["key"]
                    wvals = {} if isinstance(want, str) else want.get("values", {})
                    if not err:
                        failures += 1
                        print(f"DIFFERENT {where}: the oracle gives an output, not {wkey}")
                        continue
                    key = err.key if err.key.startswith("engine.") else f"{op}.errors.{err.key}"
                    if key != wkey or (wvals and err.values != wvals):
                        failures += 1
                        print(f"DIFFERENT {where}: {key} {err.values}, not {wkey} {wvals}")
    print(f"cipher-oracle.py: {checked} cases checked, {failures} different")
    return failures


def main():
    args = sys.argv[1:]
    selftest()
    if "--standards" in args:
        standards(args[args.index("--standards") + 1])
    if "--write" in args:
        made()
    sys.exit(1 if check() else 0)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""The legacy algorithms' vectors (task 146): MD4, RIPEMD-160, Whirlpool, HMAC and PBKDF2 on them,
DES and Triple DES, Blowfish.

    python -I scripts/bitsmixer/legacy-oracle.py                       # checks every case
    python -I scripts/bitsmixer/legacy-oracle.py --write [--blowfish]  # writes the made cases
    python -I scripts/bitsmixer/legacy-oracle.py --standards <dir>     # writes the standards' cases
    python -I scripts/bitsmixer/legacy-oracle.py --openssl <openssl> [--sweep <ops copy>]

**The oracles here** are written from the standards, never from the engine's code: MD4 (RFC 1320),
RIPEMD-160 (Dobbertin, Bosselaers and Preneel's specification), Whirlpool (the final version, from
its three mini-boxes and its matrix), DES (FIPS 46-3's tables), Triple DES (SP 800-67's E, D, E),
Blowfish (Schneier, its pi words computed by gen-blowfish-pi.py), FIPS 81's ECB, CBC, CFB64 and OFB,
PKCS #7 (RFC 5652 section 6.3), HMAC (Python's hmac on them) and PBKDF2 (RFC 8018 section 5.2).
Each is checked against its standard's own vectors first (`selftest()`), and against every
standards' file as it's read. op-oracle.py runs these oracles too (`ORACLES`).

**The system's openssl is the second oracle** (`--openssl`): dgst -md4, -ripemd160, -whirlpool;
mac HMAC; kdf PBKDF2; enc in every DES variant and mode (des-*, des-ede-*, des-ede3-*) and Blowfish's
with a 16-byte key (enc's own length), each with the legacy provider. Every committed case it can
run is compared; `--sweep <dir>` also compares every length from 0 to 65 and 1 MiB in every
variant, mode and padding (made at the time, never committed), and writes them as sweep.json into
a copy of src-shared (its ops/ and the files beside it) at <dir>, for the engine's runner (`--ops
<dir>/ops --op <id>`): the engine against openssl.

**The standards' cases** (`--standards <dir>`, read as data, never run): RFC 1320 A.5 (MD4), the
RIPEMD-160 page's hash and HMAC results, ISO/IEC 10118-3's examples and the NESSIE set (Whirlpool's
reference package, 2003), RFC 2286 (HMAC-RIPEMD-160), FIPS 81's Tables B1, C1 and D3, NIST's DES
known answers (CAVP KAT_TDES.zip: SP 800-20's form of NBS SP 500-20's tests, each value also found
in SP 500-20's own text), CAVP tdesmmt.zip (two- and three-key, ECB, CBC, CFB64, OFB), Eric Young's
Blowfish set.

**The made cases** (`--write`): lengths around the blocks, past 1 MiB (generated, the output's
SHA-256 committed), keys around the block, every variant, mode and padding, the weak keys, and every
error.
"""
import hashlib
import hmac
import importlib.util
import json
import os
import re
import subprocess
import sys
import zipfile
import zlib

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")
MASK32 = 0xFFFFFFFF
MASK64 = (1 << 64) - 1


def _pi_words():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gen-blowfish-pi.py")
    spec = importlib.util.spec_from_file_location("gen_blowfish_pi", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.pi_words()


def rol32(x, n):
    x &= MASK32
    return ((x << n) | (x >> (32 - n))) & MASK32


# ---- MD4 (RFC 1320) -----------------------------------------------------------------------------

class _MdBase:
    """A 64-byte-block Merkle-Damgård hash with hashlib's interface (for hmac)"""
    block_size = 64

    def __init__(self, data=b""):
        self._buf = b""
        self._n = 0
        self.update(data)

    def update(self, data):
        data = bytes(data)
        self._n += len(data)
        buf = self._buf + data
        whole = len(buf) // 64 * 64
        for i in range(0, whole, 64):
            self._block(buf[i:i + 64])
        self._buf = buf[whole:]
        return self

    def copy(self):
        c = self.__class__.__new__(self.__class__)
        c.__dict__ = {k: (list(v) if isinstance(v, list) else v) for k, v in self.__dict__.items()}
        return c


class MD4(_MdBase):
    digest_size = 16
    name = "md4"

    def __init__(self, data=b""):
        self._h = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476]
        super().__init__(data)

    def _block(self, b):
        x = [int.from_bytes(b[i:i + 4], "little") for i in range(0, 64, 4)]
        a, bb, c, d = self._h
        f = lambda x_, y, z: (x_ & y) | (~x_ & z)
        g = lambda x_, y, z: (x_ & y) | (x_ & z) | (y & z)
        h = lambda x_, y, z: x_ ^ y ^ z
        for i in range(16):
            s = (3, 7, 11, 19)[i % 4]
            a, bb, c, d = d, rol32(a + f(bb, c, d) + x[i], s), bb, c
        for i in range(16):
            s = (3, 5, 9, 13)[i % 4]
            k = (i % 4) * 4 + i // 4
            a, bb, c, d = d, rol32(a + g(bb, c, d) + x[k] + 0x5A827999, s), bb, c
        order = (0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15)
        for i in range(16):
            s = (3, 9, 11, 15)[i % 4]
            a, bb, c, d = d, rol32(a + h(bb, c, d) + x[order[i]] + 0x6ED9EBA1, s), bb, c
        self._h = [(u + v) & MASK32 for u, v in zip(self._h, (a, bb, c, d))]

    def digest(self):
        c = self.copy()
        n = c._n
        c.update(b"\x80" + b"\0" * ((55 - n) % 64) + (n * 8 & MASK64).to_bytes(8, "little"))
        return b"".join(v.to_bytes(4, "little") for v in c._h)


# ---- RIPEMD-160 (Dobbertin, Bosselaers, Preneel, 1996) -------------------------------------------

_RL = [list(range(16)),
       [7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8],
       [3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12],
       [1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2],
       [4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13]]
_RR = [[5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12],
       [6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2],
       [15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13],
       [8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14],
       [12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11]]
_SL = [[11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8],
       [7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12],
       [11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5],
       [11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12],
       [9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6]]
_SR = [[8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6],
       [9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11],
       [9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5],
       [15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8],
       [8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11]]
_KL = [0x00000000, 0x5A827999, 0x6ED9EBA1, 0x8F1BBCDC, 0xA953FD4E]
_KR = [0x50A28BE6, 0x5C4DD124, 0x6D703EF3, 0x7A6D76E9, 0x00000000]
_RF = [lambda x, y, z: x ^ y ^ z,
       lambda x, y, z: (x & y) | (~x & z),
       lambda x, y, z: (x | ~y) ^ z,
       lambda x, y, z: (x & z) | (y & ~z),
       lambda x, y, z: x ^ (y | ~z)]


class RIPEMD160(_MdBase):
    digest_size = 20
    name = "ripemd160"

    def __init__(self, data=b""):
        self._h = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0]
        super().__init__(data)

    def _block(self, b):
        x = [int.from_bytes(b[i:i + 4], "little") for i in range(0, 64, 4)]
        al, bl, cl, dl, el = self._h
        ar, br, cr, dr, er = self._h
        for rnd in range(5):
            for j in range(16):
                t = rol32(al + (_RF[rnd](bl, cl, dl) & MASK32) + x[_RL[rnd][j]] + _KL[rnd],
                          _SL[rnd][j]) + el
                al, el, dl, cl, bl = el, dl, rol32(cl, 10), bl, t & MASK32
                t = rol32(ar + (_RF[4 - rnd](br, cr, dr) & MASK32) + x[_RR[rnd][j]] + _KR[rnd],
                          _SR[rnd][j]) + er
                ar, er, dr, cr, br = er, dr, rol32(cr, 10), br, t & MASK32
        h = self._h
        t = (h[1] + cl + dr) & MASK32
        h[1] = (h[2] + dl + er) & MASK32
        h[2] = (h[3] + el + ar) & MASK32
        h[3] = (h[4] + al + br) & MASK32
        h[4] = (h[0] + bl + cr) & MASK32
        h[0] = t

    def digest(self):
        c = self.copy()
        n = c._n
        c.update(b"\x80" + b"\0" * ((55 - n) % 64) + (n * 8 & MASK64).to_bytes(8, "little"))
        return b"".join(v.to_bytes(4, "little") for v in c._h)


# ---- Whirlpool (ISO/IEC 10118-3, the final version) ----------------------------------------------

def _whirlpool_tables():
    e = [1, 11, 9, 12, 13, 6, 15, 3, 14, 8, 7, 4, 10, 2, 5, 0]
    r = [7, 12, 11, 13, 14, 4, 9, 15, 6, 3, 8, 10, 2, 5, 1, 0]
    ei = [e.index(i) for i in range(16)]

    def mul(a, b):
        p = 0
        while b:
            if b & 1:
                p ^= a
            a <<= 1
            if a & 0x100:
                a ^= 0x11D
            b >>= 1
        return p

    sbox = []
    for u in range(256):
        hi, lo = e[u >> 4], ei[u & 15]
        x = r[hi ^ lo]
        sbox.append(e[hi ^ x] << 4 | ei[lo ^ x])
    row = [1, 1, 4, 1, 8, 5, 2, 9]
    c = []
    for t in range(8):
        # Column t's table: the row rotated right by t bytes
        rot = row[-t:] + row[:-t] if t else row
        c.append([int.from_bytes(bytes(mul(sbox[u], m) for m in rot), "big") for u in range(256)])
    rc = [0] + [int.from_bytes(bytes(sbox[8 * (k - 1):8 * k]), "big") for k in range(1, 11)]
    return sbox, c, rc


_WP_S, _WP_C, _WP_RC = _whirlpool_tables()


class Whirlpool(_MdBase):
    digest_size = 64
    name = "whirlpool"

    def __init__(self, data=b""):
        self._h = [0] * 8
        super().__init__(data)

    @staticmethod
    def _rho(a):
        return [_WP_C[0][a[i] >> 56] ^ _WP_C[1][(a[(i - 1) % 8] >> 48) & 255] ^
                _WP_C[2][(a[(i - 2) % 8] >> 40) & 255] ^ _WP_C[3][(a[(i - 3) % 8] >> 32) & 255] ^
                _WP_C[4][(a[(i - 4) % 8] >> 24) & 255] ^ _WP_C[5][(a[(i - 5) % 8] >> 16) & 255] ^
                _WP_C[6][(a[(i - 6) % 8] >> 8) & 255] ^ _WP_C[7][a[(i - 7) % 8] & 255]
                for i in range(8)]

    def _block(self, b):
        m = [int.from_bytes(b[i:i + 8], "big") for i in range(0, 64, 8)]
        k = list(self._h)
        st = [u ^ v for u, v in zip(m, k)]
        for rnd in range(1, 11):
            k = self._rho(k)
            k[0] ^= _WP_RC[rnd]
            st = [u ^ v for u, v in zip(self._rho(st), k)]
        self._h = [h ^ s ^ x for h, s, x in zip(self._h, st, m)]

    def digest(self):
        c = self.copy()
        n = c._n
        c.update(b"\x80" + b"\0" * ((31 - n) % 64) + (n * 8).to_bytes(32, "big"))
        return b"".join(v.to_bytes(8, "big") for v in c._h)


HASHES = {"md4": MD4, "ripemd160": RIPEMD160, "whirlpool": Whirlpool}


def hmac_(name, key, msg):
    return hmac.new(key, msg, HASHES[name]).digest()


def pbkdf2(name, password, salt, iterations, length):
    """RFC 8018 section 5.2 with HMAC on one of HASHES"""
    proto = hmac.new(password, digestmod=HASHES[name])
    out = b""
    i = 1
    while len(out) < length:
        h = proto.copy()
        h.update(salt + i.to_bytes(4, "big"))
        u = h.digest()
        t = int.from_bytes(u, "big")
        for _ in range(iterations - 1):
            h = proto.copy()
            h.update(u)
            u = h.digest()
            t ^= int.from_bytes(u, "big")
        out += t.to_bytes(len(u), "big")
        i += 1
    return out[:length]


# ---- DES (FIPS 46-3) and Triple DES (SP 800-67) --------------------------------------------------

_IP = [58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22, 14, 6,
       64, 56, 48, 40, 32, 24, 16, 8, 57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
       61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7]
_FP = [_IP.index(i) + 1 for i in range(1, 65)]
_E = [32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9, 8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17, 16, 17, 18,
      19, 20, 21, 20, 21, 22, 23, 24, 25, 24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1]
_P = [16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19,
      13, 30, 6, 22, 11, 4, 25]
_PC1 = [57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35, 27, 19, 11, 3,
        60, 52, 44, 36, 63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45,
        37, 29, 21, 13, 5, 28, 20, 12, 4]
_PC2 = [14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2, 41,
        52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32]
_SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1]
_SBOX = [
    [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11,
     9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5,
     11, 3, 14, 10, 0, 6, 13],
    [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10,
     6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2,
     11, 6, 7, 12, 0, 5, 14, 9],
    [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14,
     12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7,
     4, 15, 14, 3, 11, 5, 2, 12],
    [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12,
     1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 1, 13, 8,
     9, 4, 5, 11, 12, 7, 2, 14],
    [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10,
     3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13,
     6, 15, 0, 9, 10, 4, 5, 3],
    [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14,
     0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10,
     11, 14, 1, 7, 6, 0, 8, 13],
    [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12,
     2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7,
     9, 5, 0, 15, 14, 2, 3, 12],
    [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11,
     0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13,
     15, 12, 9, 0, 3, 5, 6, 11],
]


def _perm(x, table, width):
    """Bit i of the result (from the left, 1-based as FIPS 46 counts) is bit table[i] of x"""
    out = 0
    for t in table:
        out = (out << 1) | ((x >> (width - t)) & 1)
    return out


def _sp_tables():
    """S-box j with P applied, by its 6-bit input: the round function as eight lookups"""
    sp = []
    for j in range(8):
        tab = []
        for v in range(64):
            row = ((v >> 4) & 2) | (v & 1)
            col = (v >> 1) & 15
            s = _SBOX[j][row * 16 + col] << (4 * (7 - j))
            tab.append(_perm(s, _P, 32))
        sp.append(tab)
    return sp


_SP = _sp_tables()
_IP_T = [[_perm(b << (56 - 8 * i), _IP, 64) for b in range(256)] for i in range(8)]
_FP_T = [[_perm(b << (56 - 8 * i), _FP, 64) for b in range(256)] for i in range(8)]


def _perm8(x, tabs):
    out = 0
    for i in range(8):
        out |= tabs[i][(x >> (56 - 8 * i)) & 255]
    return out


def des_subkeys(key8):
    k = _perm(int.from_bytes(key8, "big"), _PC1, 64)
    c, d = k >> 28, k & 0xFFFFFFF
    out = []
    for s in _SHIFTS:
        c = ((c << s) | (c >> (28 - s))) & 0xFFFFFFF
        d = ((d << s) | (d >> (28 - s))) & 0xFFFFFFF
        out.append(_perm((c << 28) | d, _PC2, 56))
    return out


def _f(r, k):
    # E's eight 6-bit groups are R's bits 4j to 4j + 5 (bit 0 being bit 32): slices of R with its
    # last bit before it and its first after it (checked against the table _E in selftest())
    x = ((r & 1) << 33) | (r << 1) | (r >> 31)
    s = _SP
    return (s[0][((x >> 28) ^ (k >> 42)) & 63] | s[1][((x >> 24) ^ (k >> 36)) & 63] |
            s[2][((x >> 20) ^ (k >> 30)) & 63] | s[3][((x >> 16) ^ (k >> 24)) & 63] |
            s[4][((x >> 12) ^ (k >> 18)) & 63] | s[5][((x >> 8) ^ (k >> 12)) & 63] |
            s[6][((x >> 4) ^ (k >> 6)) & 63] | s[7][(x ^ k) & 63])


def _check_e():
    """The slices above are FIPS 46-3's E table"""
    for r in (1, 1 << 31, 0x12345678, 0xF0F0A5A5, 0x80000001):
        x = ((r & 1) << 33) | (r << 1) | (r >> 31)
        assert sum(((x >> (28 - 4 * j)) & 63) << (42 - 6 * j) for j in range(8)) == \
            _perm(r, _E, 32), hex(r)


def des_block(x, subkeys):
    x = _perm8(x, _IP_T)
    left, right = x >> 32, x & MASK32
    for k in subkeys:
        left, right = right, left ^ _f(right, k)
    return _perm8((right << 32) | left, _FP_T)


class Des3:
    """Triple DES E(K3, D(K2, E(K1, x))) from a key of 8 (K K K), 16 (K1 K2 K1) or 24 bytes"""
    block = 8

    def __init__(self, key):
        k1, k2 = key[:8], key[8:16] if len(key) >= 16 else key[:8]
        k3 = key[16:24] if len(key) == 24 else key[:8]
        self.e = [des_subkeys(k) for k in (k1, k2, k3)]
        self.single = len(key) == 8

    def encrypt(self, b):
        x = int.from_bytes(b, "big")
        if self.single:
            return des_block(x, self.e[0]).to_bytes(8, "big")
        x = des_block(x, self.e[0])
        x = des_block(x, self.e[1][::-1])
        return des_block(x, self.e[2]).to_bytes(8, "big")

    def decrypt(self, b):
        x = int.from_bytes(b, "big")
        if self.single:
            return des_block(x, self.e[0][::-1]).to_bytes(8, "big")
        x = des_block(x, self.e[2][::-1])
        x = des_block(x, self.e[1])
        return des_block(x, self.e[0][::-1]).to_bytes(8, "big")


# ---- Blowfish (Schneier, 1993) ------------------------------------------------------------------

_PI = None


class Blowfish:
    block = 8

    def __init__(self, key):
        global _PI
        if _PI is None:
            _PI = _pi_words()
        self.p = list(_PI[:18])
        self.s = [list(_PI[18 + 256 * i:18 + 256 * (i + 1)]) for i in range(4)]
        j = 0
        for i in range(18):
            w = 0
            for _ in range(4):
                w = (w << 8) | key[j]
                j = (j + 1) % len(key)
            self.p[i] ^= w
        lr = (0, 0)
        for i in range(0, 18, 2):
            lr = self._enc(*lr)
            self.p[i], self.p[i + 1] = lr
        for k in range(4):
            for i in range(0, 256, 2):
                lr = self._enc(*lr)
                self.s[k][i], self.s[k][i + 1] = lr

    def _f(self, x):
        s = self.s
        return (((s[0][x >> 24] + s[1][(x >> 16) & 255]) & MASK32) ^ s[2][(x >> 8) & 255]) + \
            s[3][x & 255] & MASK32

    def _enc(self, left, right):
        for i in range(16):
            left ^= self.p[i]
            right ^= self._f(left)
            left, right = right, left
        left, right = right, left
        return left ^ self.p[17], right ^ self.p[16]

    def _dec(self, left, right):
        for i in range(17, 1, -1):
            left ^= self.p[i]
            right ^= self._f(left)
            left, right = right, left
        left, right = right, left
        return left ^ self.p[0], right ^ self.p[1]

    def encrypt(self, b):
        left, right = self._enc(int.from_bytes(b[:4], "big"), int.from_bytes(b[4:], "big"))
        return left.to_bytes(4, "big") + right.to_bytes(4, "big")

    def decrypt(self, b):
        left, right = self._dec(int.from_bytes(b[:4], "big"), int.from_bytes(b[4:], "big"))
        return left.to_bytes(4, "big") + right.to_bytes(4, "big")


# ---- FIPS 81's modes with an 8-byte block, and PKCS #7 --------------------------------------------

def xor(a, b):
    return bytes(x ^ y for x, y in zip(a, b))


def crypt(c, mode, encrypt, iv, data):
    """ECB and CBC take whole blocks; CFB (64-bit) and OFB any length"""
    out = bytearray()
    if mode == "ecb":
        for i in range(0, len(data), 8):
            out += (c.encrypt if encrypt else c.decrypt)(data[i:i + 8])
    elif mode == "cbc":
        reg = iv
        for i in range(0, len(data), 8):
            blk = data[i:i + 8]
            if encrypt:
                reg = c.encrypt(xor(reg, blk))
                out += reg
            else:
                out += xor(c.decrypt(blk), reg)
                reg = blk
    elif mode == "cfb":
        reg = iv
        for i in range(0, len(data), 8):
            blk = data[i:i + 8]
            ks = c.encrypt(reg)
            o = xor(blk, ks)
            out += o
            reg = (o if encrypt else blk) if len(blk) == 8 else reg
    elif mode == "ofb":
        reg = iv
        for i in range(0, len(data), 8):
            reg = c.encrypt(reg)
            out += xor(data[i:i + 8], reg)
    return bytes(out)


class OracleError(Exception):
    def __init__(self, key, values=None):
        super().__init__(key)
        self.key, self.values = key, values or {}


MODE_NAMES = {"ecb": "ECB", "cbc": "CBC", "cfb": "CFB", "ofb": "OFB"}
VARIANT_NAMES = {"des": "DES", "tdes2key": "3DES with two keys", "tdes3key": "3DES with three keys"}
VARIANT_KEY = {"des": 8, "tdes2key": 16, "tdes3key": 24}


def cipher64(op, p, data):
    """A DES or Blowfish op's output for its parameters, or its OracleError"""
    des = ".des." in op
    encrypt = op.endswith("encrypt")
    key = p["key"]
    if des:
        if len(key) not in (8, 16, 24):
            raise OracleError("engine.errors.constraintLen",
                              {"name": "key", "actual": str(len(key)), "expected": "8, 16 or 24"})
        need = VARIANT_KEY[p.get("variant", "des")]
        if len(key) != need:
            raise OracleError(op + ".errors.keyLength", {
                "variant": VARIANT_NAMES[p.get("variant", "des")], "need": str(need),
                "size": str(len(key))})
        c = Des3(key)
    else:
        # 1 to 72 bytes, as OpenSSL's BF_set_key (task 146 fix 1): the reference's key schedule
        # takes the key's bytes cyclically into the 18 words, so past 72 nothing more is used
        if not 1 <= len(key) <= 72:
            raise OracleError("engine.errors.constraintLen",
                              {"name": "key", "actual": str(len(key)), "expected": "1 to 72"})
        c = Blowfish(key)
    mode = p.get("mode", "cbc")
    iv = p.get("iv", bytes(8))
    if mode != "ecb" and len(iv) != 8:
        raise OracleError("engine.errors.constraintLen",
                          {"name": "iv", "actual": str(len(iv)), "expected": "8"})
    blocks = mode in ("ecb", "cbc")
    pad = blocks and p.get("padding", "pkcs7") == "pkcs7"
    if encrypt:
        if pad:
            n = 8 - len(data) % 8
            data = data + bytes([n]) * n
        elif blocks and len(data) % 8:
            raise OracleError(op + ".errors.notBlocks", {
                "mode": MODE_NAMES[mode], "size": str(len(data)), "rest": str(len(data) % 8)})
        return crypt(c, mode, True, iv, data)
    if blocks and len(data) % 8:
        raise OracleError(op + ".errors.notBlocks", {
            "mode": MODE_NAMES[mode], "size": str(len(data)), "rest": str(len(data) % 8)})
    out = crypt(c, mode, False, iv, data)
    if pad:
        last = str(max(len(data) - 8, 0))
        if not out:
            raise OracleError(op + ".errors.badPadding", {"offset": last})
        n = out[-1]
        if not 1 <= n <= 8 or out[-n:] != bytes([n]) * n:
            raise OracleError(op + ".errors.badPadding", {"offset": last})
        out = out[:-n]
    return out


# ---- DES's weak keys (FIPS 74 section 3.6), as the DES ops' weakKey output says -------------------

WEAK = ["0101010101010101", "fefefefefefefefe", "e0e0e0e0f1f1f1f1", "1f1f1f1f0e0e0e0e"]
SEMI_WEAK = ["01fe01fe01fe01fe", "fe01fe01fe01fe01", "1fe01fe00ef10ef1", "e01fe01ff10ef10e",
             "01e001e001f101f1", "e001e001f101f101", "1ffe1ffe0efe0efe", "fe1ffe1ffe0efe0e",
             "011f011f010e010e", "1f011f010e010e01", "e0fee0fef1fef1fe", "fee0fee0fef1fef1"]


def _masked(k):
    return bytes(b & 0xFE for b in k)


def weakness(key):
    """0 none, 1 weak, 2 semi-weak, 3 a 3DES key whose parts make it single DES"""
    weak = {_masked(bytes.fromhex(k)) for k in WEAK}
    semi = {_masked(bytes.fromhex(k)) for k in SEMI_WEAK}
    for i in range(0, len(key), 8):
        part = _masked(key[i:i + 8])
        if part in weak:
            return 1
        if part in semi:
            return 2
    if len(key) >= 16 and _masked(key[:8]) == _masked(key[8:16]):
        return 3
    if len(key) == 24 and _masked(key[8:16]) == _masked(key[16:24]):
        return 3
    return 0


def check_weak_keys():
    """Each weak key encrypts twice back to the plaintext; each semi-weak key's pair decrypts what
    it encrypts (FIPS 74 section 3.6): the lists above, proved with this DES"""
    x = bytes.fromhex("0123456789abcdef")
    for k in WEAK:
        c = Des3(bytes.fromhex(k))
        assert c.encrypt(c.encrypt(x)) == x, k
    for i in range(0, len(SEMI_WEAK), 2):
        a, b = Des3(bytes.fromhex(SEMI_WEAK[i])), Des3(bytes.fromhex(SEMI_WEAK[i + 1]))
        assert b.encrypt(a.encrypt(x)) == x, SEMI_WEAK[i]


# ---- the vectors' values (op-oracle.py's, vectors.cpp's) -------------------------------------------

def random_bytes(size, seed):
    """scripts/bitsmixer/lib/generate.mjs's `random`: xorshift64* from the seed"""
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & MASK64
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & MASK64
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & MASK64
        out[i:i + 8] = v.to_bytes(8, "little")[:min(8, size - i)]
    return bytes(out)


def value(v):
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "text" in v:
        return v["text"].encode("utf-8")
    if "generate" in v:
        g = v["generate"]
        if g["pattern"] == "random":
            return random_bytes(g["size"], g.get("seed", 0))
        if g["pattern"] == "repeat":
            unit = g["text"].encode("latin-1")
            return (unit * (g["size"] // len(unit) + 1))[:g["size"]]
    raise ValueError("a value this oracle can't read: %r" % v)


def hexv(b):
    return {"hex": b.hex()}


def gen(size, seed):
    return {"generate": {"pattern": "random", "size": size, "seed": seed}}


def outv(b):
    """An expected output: its bytes, or its SHA-256 past 4 KiB"""
    return {"sha256": hashlib.sha256(b).hexdigest()} if len(b) > 4096 else hexv(b)


def number_value(n):
    """ENGINE.md's number value: an integer, signed, 64 bits, little-endian"""
    return bytes([0, 1, 64, 0]) + int(n).to_bytes(8, "little", signed=True)


# ---- the oracles, by op (op-oracle.py's interface: params and inputs to the first output) --------

DIGEST_OPS = {"hash.md4.digest": MD4, "hash.ripemd160.digest": RIPEMD160,
              "hash.whirlpool.digest": Whirlpool}
CIPHER_OPS = ["cipher.des.encrypt", "cipher.des.decrypt", "cipher.blowfish.encrypt",
              "cipher.blowfish.decrypt"]
FOLDERS = {"hash.md4.digest": "hash/md4", "hash.ripemd160.digest": "hash/ripemd160",
           "hash.whirlpool.digest": "hash/whirlpool", "hash.hmac.digest": "hash/hmac",
           "kdf.pbkdf2.derive": "kdf/pbkdf2", "cipher.des.encrypt": "cipher/des-encrypt",
           "cipher.des.decrypt": "cipher/des-decrypt",
           "cipher.blowfish.encrypt": "cipher/blowfish-encrypt",
           "cipher.blowfish.decrypt": "cipher/blowfish-decrypt"}


def _cipher_oracle(op):
    def fn(p, ins):
        try:
            return cipher64(op, p, ins["in"])
        except OracleError as e:
            raise ValueError(e.key) from e
    return fn


ORACLES = {
    **{op: (lambda h: lambda p, ins: h(ins["in"]).digest())(h) for op, h in DIGEST_OPS.items()},
    **{op: _cipher_oracle(op) for op in CIPHER_OPS},
}
# HMAC's and PBKDF2's cases on this task's hashes (hash-oracle.py has the others)
LEGACY_HASHES = set(HASHES)


def hmac_op(p, ins):
    return hmac_(p["hash"], p["key"], ins["in"])


def pbkdf2_op(p, ins):
    return pbkdf2(p["hash"], ins["in"], p["salt"], p["iterations"], p["length"])


# ---- the standards' own vectors, checked first ----------------------------------------------------

def selftest():
    """A few of each standard's vectors, typed from them (the full sets are in the vectors files,
    checked by --standards as they're read and by check())"""
    assert MD4(b"abc").digest().hex() == "a448017aaf21d8525fc10ae87aa6729d"
    assert MD4(b"message digest").digest().hex() == "d9130a8164549fe818874806e1c7014b"
    assert RIPEMD160(b"abc").digest().hex() == "8eb208f7e05d987a9b044a8e98c6b087f15a0bfc"
    assert RIPEMD160(b"").digest().hex() == "9c1185a5c5e9fc54612808977ee8f548b2258d31"
    assert Whirlpool(b"abc").digest().hex().startswith("4e2448a4c6f486bb16b6562c73b4020b")
    assert Whirlpool(b"").digest().hex().endswith("ea8964e59b63d93708b138cc42a66eb3")
    k = bytes.fromhex("0123456789abcdef")
    pt = b"Now is the time for all "
    assert crypt(Des3(k), "ecb", True, None, pt).hex() == \
        "3fa40e8a984d48156a271787ab8883f9893d51ec4b563b53"
    assert crypt(Des3(k), "cbc", True, bytes.fromhex("1234567890abcdef"), pt).hex() == \
        "e5c7cdde872bf27c43e934008c389c0f683788499a7c05f6"
    assert Blowfish(bytes(8)).encrypt(bytes(8)).hex() == "4ef997456198dd78"
    assert Blowfish(b"\xff" * 8).encrypt(b"\xff" * 8).hex() == "51866fd5b85ecb8a"
    assert hmac_("ripemd160", b"Jefe", b"what do ya want for nothing?").hex() == \
        "dda6c0213a485a9e24f4742064a7f033b43c4069"
    check_weak_keys()
    _check_e()


# ---- the standards' files (--standards <dir>) ----------------------------------------------------

def case(name, params, ins, out=None, error=None):
    c = {"name": name, "params": params, "in": ins}
    if error:
        c["error"] = error
    else:
        c["out"] = out
    return c


def pdf_text(path):
    """A PDF's text operators' strings (its deflated streams), line by line: enough for FIPS 81's
    and SP 500-20's tables"""
    data = open(path, "rb").read()
    out = []
    for m in re.finditer(rb"stream\r?\n", data):
        end = data.find(b"endstream", m.end())
        try:
            s = zlib.decompress(data[m.end():end])
        except zlib.error:
            continue
        for t in re.findall(rb"\[(.*?)\]\s*TJ|\((.*?)\)\s*Tj", s, re.S):
            if t[0]:
                out.append(b"".join(re.findall(rb"\(((?:\\.|[^\\)])*)\)", t[0])))
            else:
                out.append(t[1])
    # A line broken inside a value ends in a backslash: joined again
    return re.sub(r"\\\s+", "", b"\n".join(out).decode("latin-1"))


def must(got, want, where):
    if got != want:
        raise SystemExit("the oracle differs from the standard at %s: %s, not %s" %
                         (where, got.hex() if isinstance(got, bytes) else got, want))


def std_md4(d):
    text = open(os.path.join(d, "rfc1320.txt"), encoding="latin-1").read()
    a5 = text[text.index("A.5 Test suite"):]
    cases = []
    for m in re.finditer(r'MD4 \("((?:[^"]|\n)*?)"\) =\s*([0-9a-f]{32})', a5):
        msg = re.sub(r"\s+", "", m.group(1)) if "\n" in m.group(1) else m.group(1)
        must(MD4(msg.encode()).digest().hex(), m.group(2), "RFC 1320 " + msg[:20])
        cases.append(case('A.5: MD4 ("%s")' % (msg if len(msg) <= 26 else msg[:24] + "…"), {},
                          {"in": {"text": msg}}, {"out": {"hex": m.group(2)}}))
    assert len(cases) == 7, len(cases)
    return {"hash/md4/vectors/rfc1320.json": {
        "source": "RFC 1320 (April 1992) section A.5, its test suite", "cases": cases}}


RMD_MESSAGES = {
    '"" (empty string)': "", '"a"': "a", '"abc"': "abc", '"message digest"': "message digest",
    '"a...z"1': "abcdefghijklmnopqrstuvwxyz",
    '"abcdbcde...nopq"2': "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
    '"A...Za...z0...9"3': "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
    '8 times "1234567890"': "1234567890" * 8,
    '1 million times "a"': None,
}


def html_cells(html):
    text = html.replace("&nbsp;", " ")
    return [re.sub(r"<[^>]*>", "", c).strip() for c in re.findall(r"<TD[^>]*>(.*?)</TD>", text,
                                                                  re.S | re.I)]


def std_ripemd(d):
    html = open(os.path.join(d, "ripemd160.html"), encoding="latin-1").read()
    table = html[html.index("Hash result using RIPEMD-160"):]
    cells = html_cells(table[:table.upper().index("</TABLE>")])
    cases, hcases = [], []
    i = 0
    while i < len(cells):
        label = cells[i]
        if label in RMD_MESSAGES and i + 1 < len(cells) and re.fullmatch(r"[0-9a-f]{40}",
                                                                          cells[i + 1]):
            msg = RMD_MESSAGES[label]
            digest = cells[i + 1]
            if msg is None:
                ins = {"in": {"generate": {"pattern": "repeat", "text": "a", "size": 1000000}}}
                must(RIPEMD160(b"a" * 1000000).digest().hex(), digest, "a million a")
            else:
                ins = {"in": {"text": msg}}
                must(RIPEMD160(msg.encode()).digest().hex(), digest, "RIPEMD-160 " + label)
            cases.append(case("RIPEMD-160 (%s)" % label.rstrip("123"), {}, ins,
                              {"out": {"hex": digest}}))
            i += 3
            continue
        i += 1
    assert len(cases) == 9, len(cases)
    # The page's HMAC-RIPEMD-160 table: a message, then its MAC under each of the two keys
    sec = html[html.index('<A NAME="HMAC">'):]
    sec = sec[:sec.index("MAC result using HMAC-RIPEMD128")]
    keys = re.findall(r"with key\s*(?:<[^>]*>\s*)*([0-9a-f]{40})", sec)
    assert len(keys) == 2, keys
    cells = html_cells(sec)
    i = 0
    while i < len(cells):
        label = cells[i]
        if label in RMD_MESSAGES and i + 2 < len(cells) and re.fullmatch(r"[0-9a-f]{40}",
                                                                          cells[i + 1]):
            msg = RMD_MESSAGES[label]
            for k, mac in zip(keys, cells[i + 1:i + 3]):
                data = b"a" * 1000000 if msg is None else msg.encode()
                must(hmac_("ripemd160", bytes.fromhex(k), data).hex(), mac, "HMAC " + label)
                ins = ({"in": {"generate": {"pattern": "repeat", "text": "a", "size": 1000000}}}
                       if msg is None else {"in": {"text": msg}})
                hcases.append(case("HMAC-RIPEMD-160, key %s…, %s" % (k[:8], label.rstrip("123")),
                                   {"hash": "ripemd160", "key": {"hex": k}}, ins,
                                   {"out": {"hex": mac}}))
            i += 3
            continue
        i += 1
    assert len(hcases) == 18, len(hcases)
    return {
        "hash/ripemd160/vectors/authors.json": {
            "source": "The RIPEMD-160 page (Bosselaers, homes.esat.kuleuven.be/~bosselae/"
                      "ripemd160.html), its table of hash results: the authors' test set, the "
                      "million \"a\"s generated",
            "cases": cases},
        "hash/hmac/vectors/ripemd160-page.json": {
            "source": "The RIPEMD-160 page's HMAC-RIPEMD-160 test vectors: two keys, the hash "
                      "results' messages (the million \"a\"s generated)",
            "cases": hcases},
    }


def std_whirlpool(d):
    z = zipfile.ZipFile(os.path.join(d, "whirlpool.zip"))
    iso = z.read("iso-test-vectors.txt").decode("latin-1")
    msgs = ["", "a", "abc", "message digest", "abcdefghijklmnopqrstuvwxyz",
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", "1234567890" * 8,
            "abcdbcdecdefdefgefghfghighijhijk", None]
    hexes = [re.sub(r"\s+", "", h) for h in re.findall(
        r"The hash-code is the following 512-bit string\.\s*((?:[0-9A-F]{16}\s+){8})", iso)]
    assert len(hexes) == 9, len(hexes)
    cases = []
    for n, (msg, h) in enumerate(zip(msgs, hexes), 1):
        h = h.lower()
        if msg is None:
            must(Whirlpool(b"a" * 1000000).digest().hex(), h, "ISO example 9")
            ins = {"in": {"generate": {"pattern": "repeat", "text": "a", "size": 1000000}}}
            label = 'a million "a"s'
        else:
            must(Whirlpool(msg.encode()).digest().hex(), h, "ISO example %d" % n)
            ins = {"in": {"text": msg}}
            label = '"%s"' % (msg if len(msg) <= 26 else msg[:24] + "…")
        cases.append(case("Example %d: %s" % (n, label), {}, ins, {"out": {"hex": h}}))
    nes = z.read("nessie-test-vectors.txt").decode("latin-1")
    ncases = []
    for m in re.finditer(r"L =\s*(\d+): ([0-9A-F]{128})", nes):
        bits = int(m.group(1))
        if bits % 8:
            continue  # the ops take bytes
        data = bytes(bits // 8)
        must(Whirlpool(data).digest().hex(), m.group(2).lower(), "NESSIE L=%d" % bits)
        ncases.append(case("NESSIE: %d zero bits" % bits, {}, {"in": hexv(data)},
                           {"out": {"hex": m.group(2).lower()}}))
    single = nes[nes.index("single 1-bit"):]
    for n, m in enumerate(re.finditer(r"S = ([0-9A-F]{128}): ([0-9A-F]{128})", single)):
        data = bytes.fromhex(m.group(1))
        must(Whirlpool(data).digest().hex(), m.group(2).lower(), "NESSIE single bit %d" % n)
        ncases.append(case("NESSIE: 512 bits, bit %d set" % n, {}, {"in": hexv(data)},
                           {"out": {"hex": m.group(2).lower()}}))
    assert len(ncases) == 128 + 512, len(ncases)
    dated = "%04d-%02d-%02d" % z.getinfo("nessie-test-vectors.txt").date_time[:3]
    return {
        "hash/whirlpool/vectors/iso-10118-3.json": {
            "source": "ISO/IEC 10118-3:2004's examples, as Whirlpool's reference package gives "
                      "them (whirlpool.zip, iso-test-vectors.txt, 2003); the million \"a\"s "
                      "generated", "cases": cases},
        "hash/whirlpool/vectors/nessie.json": {
            "source": "The NESSIE test vectors in Whirlpool's reference package "
                      "(nessie-test-vectors.txt, %s): the strings of zero bits whose length is "
                      "whole bytes (0 to 1,016 bits), and the 512-bit strings with one bit set"
                      % dated, "cases": ncases},
    }


def std_hmac2286(d):
    text = open(os.path.join(d, "rfc2286.txt"), encoding="latin-1").read()
    sec = text[text.index("2. Test Cases for HMAC-RIPEMD160"):text.index("3. Test Cases for HMAC-RIPEMD128")]
    sec = re.sub(r"\n\n[^\n]*RFC 2286[^\n]*\n\x0c?\n?[^\n]*\n", "\n", sec)
    sec = re.sub(r"\x0c", "", sec)

    def val(s):
        s = s.strip()
        m = re.fullmatch(r"0x([0-9a-f]{2}) repeated (\d+) times", s)
        if m:
            return bytes.fromhex(m.group(1)) * int(m.group(2))
        if s.startswith("0x"):
            return bytes.fromhex(s[2:])
        if s.startswith('"'):
            return s.strip('"').encode()
        raise ValueError(s)

    cases = []
    for block in re.split(r"\n(?=test_case =)", sec)[1:]:
        f = dict(re.findall(r"^(\w+) =\s+(.*(?:\n {20}.*)*)", block, re.M))
        n = int(f["test_case"])
        # A quoted text broken over lines is one space there (data_len says so)
        key, data = val(f["key"]), val(re.sub(r"\n\s+", " ", f["data"]))
        assert len(data) == int(f["data_len"]) and len(key) == int(f["key_len"]), n
        digest = f["digest"].strip()[2:]
        must(hmac_("ripemd160", key, data).hex(), digest, "RFC 2286 case %d" % n)
        cases.append(case("RFC 2286 test case %d" % n, {"hash": "ripemd160", "key": hexv(key)},
                          {"in": hexv(data)}, {"out": {"hex": digest}}))
    assert len(cases) == 7, len(cases)
    return {"hash/hmac/vectors/rfc2286.json": {
        "source": "RFC 2286 (February 1998) section 2: HMAC-RIPEMD160's seven test cases",
        "cases": cases}}


def des_params(variant, mode, key, iv=None, padding="none"):
    p = {"variant": variant, "mode": mode, "key": hexv(key)}
    if mode != "ecb":
        p["iv"] = hexv(iv)
    if mode in ("ecb", "cbc"):
        p["padding"] = padding
    return p


def std_fips81(d):
    """FIPS 81's encrypt-state examples of ECB, CBC and 64-bit CFB. The PDF's text isn't in page
    order, so each table's three rows (time, plain text, DES input, DES output[, cipher text]) are
    found by what they hold, never by the heading: ECB's DES input is the plain text; CBC's is the
    plain text XOR the IV or the cipher text before; CFB's is the IV or the cipher text before"""
    text = re.sub(r"\s+", " ", pdf_text(os.path.join(d, "fips81.pdf")))
    key = bytes.fromhex("0123456789abcdef")
    iv = bytes.fromhex("1234567890abcdef")
    pt = b"Now is the time for all "
    rows = re.findall(r"\b([1-3]) ([0-9a-f]{16}) ([0-9a-f]{16}) ([0-9a-f]{16})(?: ([0-9a-f]{16}))?",
                      text)
    found = {}
    for i in range(len(rows) - 2):
        group = rows[i:i + 3]
        if [r[0] for r in group] != ["1", "2", "3"]:
            continue
        p_ = [bytes.fromhex(r[1]) for r in group]
        if b"".join(p_) != pt:
            continue
        din = [bytes.fromhex(r[2]) for r in group]
        dout = [bytes.fromhex(r[3]) for r in group]
        if not all(r[4] for r in group):
            continue
        ct = [bytes.fromhex(r[4]) for r in group]
        if din == p_ and ct == dout:
            found.setdefault("ecb", b"".join(ct))
        elif din[0] == xor(p_[0], iv) and din[1] == xor(p_[1], ct[0]) and ct == dout:
            found.setdefault("cbc", b"".join(ct))
        elif din[0] == iv and din[1] == ct[0] and ct[0] == xor(p_[0], dout[0]):
            found.setdefault("cfb", b"".join(ct))
    assert sorted(found) == ["cbc", "cfb", "ecb"], sorted(found)
    tables = {"ecb": "Table B1", "cbc": "Table C1", "cfb": "Table D3"}
    enc, dec = [], []
    for mode in ("ecb", "cbc", "cfb"):
        ct = found[mode]
        must(crypt(Des3(key), mode, True, iv, pt), ct, "FIPS 81 " + tables[mode])
        p = des_params("des", mode, key, iv)
        name = "FIPS 81 %s: %s" % (tables[mode], MODE_NAMES[mode])
        enc.append(case(name, p, {"in": hexv(pt)}, {"out": hexv(ct)}))
        dec.append(case(name, p, {"in": hexv(ct)}, {"out": hexv(pt)}))
    src = ("FIPS 81 (December 1980), DES Modes of Operation: Tables B1 (ECB), C1 (CBC) and D3 "
           "(64-bit CFB), encrypt state, the key 0123456789abcdef and IV 1234567890abcdef, \"Now is "
           "the time for all \" (the PDF's text pulled out)")
    return {"cipher/des-encrypt/vectors/fips81.json": {"source": src, "cases": enc},
            "cipher/des-decrypt/vectors/fips81.json": {"source": src, "cases": dec}}


def rsp_cases(text):
    """A CAVP .rsp file's cases: (section, {name: value})"""
    out, section, cur = [], None, None
    for line in text.splitlines():
        line = line.strip()
        m = re.fullmatch(r"\[(ENCRYPT|DECRYPT)\]", line)
        if m:
            section = m.group(1)
            continue
        m = re.fullmatch(r"(\w+) = (.*)", line)
        if m:
            if m.group(1) == "COUNT":
                cur = {}
                out.append((section, cur))
            if cur is not None:
                cur[m.group(1)] = m.group(2)
    return out


def std_cavp(d):
    files = {}
    kat = zipfile.ZipFile(os.path.join(d, "KAT_TDES.zip"))
    sp500 = pdf_text(os.path.join(d, "nbsspecialpublication500-20e1980.pdf")).upper()
    enc, dec = [], []
    found = total = 0
    kat_names = []
    for mode, prefix in (("ecb", "TECB"), ("cbc", "TCBC"), ("cfb", "TCFB64"), ("ofb", "TOFB")):
        for test in ("varkey", "vartext", "invperm", "permop", "subtab"):
            name = "KAT_TDES/%s%s.rsp" % (prefix, test)
            kat_names.append(name)
            for section, c in rsp_cases(kat.read(name).decode("latin-1")):
                key = bytes.fromhex(c["KEYs"])
                iv = bytes.fromhex(c.get("IV", "0" * 16))
                pt, ct = bytes.fromhex(c["PLAINTEXT"]), bytes.fromhex(c["CIPHERTEXT"])
                if section == "ENCRYPT":
                    must(crypt(Des3(key), mode, True, iv, pt), ct, name + " " + c["COUNT"])
                else:
                    must(crypt(Des3(key), mode, False, iv, ct), pt, name + " " + c["COUNT"])
                p = des_params("des", mode, key, iv)
                label = "%s%s %s %s" % (prefix, test, section.lower(), c["COUNT"])
                if section == "ENCRYPT":
                    enc.append(case(label, p, {"in": hexv(pt)}, {"out": hexv(ct)}))
                else:
                    dec.append(case(label, p, {"in": hexv(ct)}, {"out": hexv(pt)}))
                if mode == "ecb" and section == "ENCRYPT":
                    total += 1
                    found += all(v.hex().upper() in sp500 for v in (key, pt, ct))
    src = ("NIST CAVP KAT_TDES.zip (CAVS 11.1, 2011-04-21): the known-answer tests of SP 800-20 "
           "(NBS SP 500-20's variable plaintext, inverse permutation, variable key, permutation "
           "operation and substitution table tests, with K1 = K2 = K3, so single DES) in ECB, "
           "CBC, CFB64 and OFB. Of the ECB encryptions, %d of %d have their key, plaintext and "
           "ciphertext in NBS SP 500-20's own text (1980, the PDF's text pulled out)" % (found, total))
    files["cipher/des-encrypt/vectors/cavp-tdes-kat.json"] = {"source": src, "cases": enc}
    files["cipher/des-decrypt/vectors/cavp-tdes-kat.json"] = {"source": src, "cases": dec}
    mmt = zipfile.ZipFile(os.path.join(d, "tdesmmt.zip"))
    enc, dec = [], []
    for mode, prefix in (("ecb", "TECB"), ("cbc", "TCBC"), ("cfb", "TCFB64"), ("ofb", "TOFB")):
        for keys in ("2", "3"):
            name = "%sMMT%s.rsp" % (prefix, keys)
            for section, c in rsp_cases(mmt.read(name).decode("latin-1")):
                k1, k2, k3 = (bytes.fromhex(c[k]) for k in ("KEY1", "KEY2", "KEY3"))
                key = k1 + k2 if keys == "2" else k1 + k2 + k3
                if keys == "2":
                    assert k3 == k1
                variant = "tdes2key" if keys == "2" else "tdes3key"
                iv = bytes.fromhex(c.get("IV", "0" * 16))
                pt, ct = bytes.fromhex(c["PLAINTEXT"]), bytes.fromhex(c["CIPHERTEXT"])
                if section == "ENCRYPT":
                    must(crypt(Des3(key), mode, True, iv, pt), ct, name + " " + c["COUNT"])
                else:
                    must(crypt(Des3(key), mode, False, iv, ct), pt, name + " " + c["COUNT"])
                p = des_params(variant, mode, key, iv)
                label = "%sMMT%s %s %s" % (prefix, keys, section.lower(), c["COUNT"])
                if section == "ENCRYPT":
                    enc.append(case(label, p, {"in": hexv(pt)}, {"out": hexv(ct)}))
                else:
                    dec.append(case(label, p, {"in": hexv(ct)}, {"out": hexv(pt)}))
    src = ("NIST CAVP tdesmmt.zip (CAVS 18.0, 2016-01-04): the TDES multi-block message tests with "
           "two keys (MMT2, K3 = K1) and three (MMT3) in ECB, CBC, CFB64 and OFB, both ways")
    files["cipher/des-encrypt/vectors/cavp-tdes-mmt.json"] = {"source": src, "cases": enc}
    files["cipher/des-decrypt/vectors/cavp-tdes-mmt.json"] = {"source": src, "cases": dec}
    print("SP 500-20: %d of %d ECB known answers found in its text" % (found, total))
    return files


def std_blowfish(d):
    text = open(os.path.join(d, "vectors-2.txt"), encoding="latin-1").read()
    enc, dec = [], []
    ecb = text[text.index("key bytes"):text.index("set_key test data")]
    for n, (k, p, c) in enumerate(re.findall(r"([0-9A-F]{16})\s+([0-9A-F]{16})\s+([0-9A-F]{16})",
                                             ecb)):
        key, pt, ct = bytes.fromhex(k), bytes.fromhex(p), bytes.fromhex(c)
        must(Blowfish(key).encrypt(pt), ct, "Blowfish ECB %d" % n)
        prm = {"mode": "ecb", "key": hexv(key), "padding": "none"}
        enc.append(case("ECB %d" % n, prm, {"in": hexv(pt)}, {"out": hexv(ct)}))
        dec.append(case("ECB %d" % n, prm, {"in": hexv(ct)}, {"out": hexv(pt)}))
    assert len(enc) == 34, len(enc)
    sk = text[text.index("set_key test data"):text.index("chaining mode test data")]
    data = bytes.fromhex(re.search(r"data\[8\]= ([0-9A-F]{16})", sk).group(1))
    for c, k in re.findall(r"c=([0-9A-F]{16}) k\[\s*\d+\]=([0-9A-F]+)", sk):
        key, ct = bytes.fromhex(k), bytes.fromhex(c)
        must(Blowfish(key).encrypt(data), ct, "Blowfish set_key %d" % len(key))
        prm = {"mode": "ecb", "key": hexv(key), "padding": "none"}
        enc.append(case("set_key, a %d-byte key" % len(key), prm, {"in": hexv(data)},
                        {"out": hexv(ct)}))
        dec.append(case("set_key, a %d-byte key" % len(key), prm, {"in": hexv(ct)},
                        {"out": hexv(data)}))
    ch = text[text.index("chaining mode test data"):]
    key = bytes.fromhex(re.search(r"key\[16\]\s*= ([0-9A-F]{32})", ch).group(1))
    iv = bytes.fromhex(re.search(r"iv\[8\]\s*= ([0-9A-F]{16})", ch).group(1))
    data = bytes.fromhex(re.search(r"data\[29\]\s*= ([0-9A-F]{58})", ch).group(1))
    cbc = bytes.fromhex(re.search(r"cipher\[32\]= ([0-9A-F]{64})", ch).group(1))
    cfb = bytes.fromhex(re.search(r"cfb64 cipher text cipher\[29\]=\s*([0-9A-F]{58})", ch).group(1))
    ofb = bytes.fromhex(re.search(r"ofb64 cipher text cipher\[29\]=\s*([0-9A-F]{58})", ch).group(1))
    padded = data + bytes(3)  # the set's CBC: the 29 bytes and three zeros, no padding
    must(crypt(Blowfish(key), "cbc", True, iv, padded), cbc, "Blowfish CBC")
    must(crypt(Blowfish(key), "cfb", True, iv, data), cfb, "Blowfish CFB64")
    must(crypt(Blowfish(key), "ofb", True, iv, data), ofb, "Blowfish OFB64")
    for mode, pt, ct, label in (("cbc", padded, cbc, "CBC (the 29 bytes and three zeros)"),
                                ("cfb", data, cfb, "CFB64"), ("ofb", data, ofb, "OFB64")):
        prm = {"mode": mode, "key": hexv(key), "iv": hexv(iv)}
        if mode == "cbc":
            prm["padding"] = "none"
        enc.append(case("Chaining: " + label, prm, {"in": hexv(pt)}, {"out": hexv(ct)}))
        dec.append(case("Chaining: " + label, prm, {"in": hexv(ct)}, {"out": hexv(pt)}))
    src = ("Eric Young's Blowfish test vectors (schneier.com, vectors-2.txt): the ECB set (taken "
           "from the DES validation tests), set_key with keys of 1 to 24 bytes (all 24 taken since "
           "task 146 fix 1), and the CBC, CFB64 and OFB64 chaining examples")
    return {"cipher/blowfish-encrypt/vectors/eric-young.json": {"source": src, "cases": enc},
            "cipher/blowfish-decrypt/vectors/eric-young.json": {"source": src, "cases": dec}}


def write_files(files):
    for rel, doc in files.items():
        path = os.path.join(OPS, *rel.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
        print("wrote %s: %d cases" % (rel, len(doc["cases"])))


def standards(d):
    files = {}
    for fn in (std_md4, std_ripemd, std_whirlpool, std_hmac2286, std_fips81, std_cavp,
               std_blowfish):
        files.update(fn(d))
    write_files(files)


# ---- the made cases (--write) ---------------------------------------------------------------------

LENGTHS = [0, 1, 7, 8, 9, 15, 16, 17, 55, 56, 63, 64, 65, 119, 120, 127, 128, 129]
MADE_SOURCE = ("Made for task 146: every expected value from scripts/bitsmixer/legacy-oracle.py's "
               "own MD4, RIPEMD-160, Whirlpool, DES, Triple DES and Blowfish, written from their "
               "standards and checked against their vectors first; the system's openssl (with its "
               "legacy provider) compared on Ubuntu and macOS (legacy-oracle.py --openssl)")
BIG = (1 << 20) + 3  # past 1 MiB, not whole blocks


def made_digests():
    files = {}
    for n, (op, h) in enumerate(DIGEST_OPS.items()):
        cases = []
        for size in LENGTHS:
            data = random_bytes(size, 1460 + 7 * n + size)
            cases.append(case("%d bytes" % size, {}, {"in": hexv(data)},
                              {"out": hexv(h(data).digest())}))
        data = random_bytes(BIG, 1461 + n)
        cases.append(case("%d bytes (past 1 MiB)" % BIG, {}, {"in": gen(BIG, 1461 + n)},
                          {"out": hexv(h(data).digest())}))
        files[FOLDERS[op] + "/vectors/made.json"] = {"source": MADE_SOURCE, "made": True,
                                                     "cases": cases}
    return files


def made_hmac_pbkdf2():
    hm, pb = [], []
    for n, name in enumerate(HASHES):
        block = HASHES[name].block_size
        for klen in (0, 1, 20, block - 1, block, block + 1, 100):
            key = random_bytes(klen, 1462 + 13 * n + klen)
            for size in (0, 3, 64, 65):
                msg = random_bytes(size, 1463 + 17 * n + size)
                hm.append(case("%s, a %d-byte key, %d bytes" % (name, klen, size),
                               {"hash": name, "key": hexv(key)}, {"in": hexv(msg)},
                               {"out": hexv(hmac_(name, key, msg))}))
        data = random_bytes(BIG, 1464 + n)
        hm.append(case("%s, %d bytes (past 1 MiB)" % (name, BIG),
                       {"hash": name, "key": {"text": "key"}}, {"in": gen(BIG, 1464 + n)},
                       {"out": hexv(hmac_(name, b"key", data))}))
        size = HASHES[name].digest_size
        for it, length, plen, slen in ((1, size, 8, 8), (2, size, 8, 8), (1000, 32, 12, 16),
                                       (3, 2 * size + 5, 70, 0), (4096, 16, 0, 16)):
            pw = random_bytes(plen, 1465 + n * 31 + plen)
            salt = random_bytes(slen, 1466 + n * 37 + slen)
            pb.append(case("%s, %d iterations, %d bytes, a %d-byte password, a %d-byte salt" % (
                name, it, length, plen, slen),
                {"hash": name, "salt": hexv(salt), "iterations": it, "length": length},
                {"in": hexv(pw)}, {"out": hexv(pbkdf2(name, pw, salt, it, length))}))
    src = MADE_SOURCE.replace("Made for task 146", "Made for task 146 (MD4, RIPEMD-160 and "
                                                   "Whirlpool)")
    return {"hash/hmac/vectors/legacy.json": {"source": src, "made": True, "cases": hm},
            "kdf/pbkdf2/vectors/legacy.json": {"source": src, "made": True, "cases": pb}}


def combos(des):
    """(variant, mode, padding) of each op's runs"""
    variants = ["des", "tdes2key", "tdes3key"] if des else [None]
    out = []
    for v in variants:
        for mode in ("ecb", "cbc", "cfb", "ofb"):
            for padding in (("pkcs7", "none") if mode in ("ecb", "cbc") else (None,)):
                out.append((v, mode, padding))
    return out


def cparams(v, mode, padding, key, iv):
    p = {}
    if v:
        p["variant"] = v
    p["mode"] = mode
    p["key"] = hexv(key)
    if mode != "ecb":
        p["iv"] = hexv(iv)
    if padding:
        p["padding"] = padding
    return p


def label(v, mode, padding):
    return " ".join(x for x in ((VARIANT_NAMES[v] if v else None), MODE_NAMES[mode],
                                {"pkcs7": "PKCS #7", "none": "no padding"}.get(padding)) if x)


def err(e):
    return {"key": e.key, "values": e.values}


def made_ciphers(families=(True, False)):
    files = {}
    for des in families:
        fam = "des" if des else "blowfish"
        enc_op, dec_op = "cipher.%s.encrypt" % fam, "cipher.%s.decrypt" % fam
        enc, dec, trips = [], [], []
        for n, (v, mode, padding) in enumerate(combos(des)):
            klen = VARIANT_KEY[v] if des else 16
            key = random_bytes(klen, 1470 + n)
            iv = random_bytes(8, 1480 + n)
            p = cparams(v, mode, padding, key, iv)
            pv = {"variant": v, "mode": mode, "key": key, "iv": iv, "padding": padding or "pkcs7"}
            tag = label(v, mode, padding)
            for size in LENGTHS + [BIG]:
                seed = 1490 + 97 * n + size
                data = random_bytes(size, seed)
                ins = {"in": gen(size, seed) if size > 4096 else hexv(data)}
                name = "%s: %d bytes" % (tag, size) + (" (past 1 MiB)" if size == BIG else "")
                try:
                    ct = cipher64(enc_op, pv, data)
                    enc.append(case(name, p, ins, {"out": outv(ct)}))
                except OracleError as e:
                    if size in (1, 9, 17, 65):  # not whole blocks: a few of the refusals
                        enc.append(case(name, p, ins, error=err(e)))
                    continue
                # Decrypt the ciphertext back (as hex up to 4 KiB; past it, a generated
                # ciphertext's own output: the bytes decrypted are random, so no padding
                # check applies, and its plaintext's hash)
                if len(ct) <= 4096:
                    dec.append(case(name, p, {"in": hexv(ct)}, {"out": hexv(data)}))
            # Random bytes past 1 MiB decrypted, whole blocks: with no padding (or a stream
            # mode) their plaintext, with PKCS #7 what its last block says
            size = BIG - 3
            seed = 1495 + n
            data = random_bytes(size, seed)
            name = "%s: %d random bytes decrypted (past 1 MiB)" % (tag, size)
            try:
                dec.append(case(name, p, {"in": gen(size, seed)},
                                {"out": outv(cipher64(dec_op, pv, data))}))
            except OracleError as e:
                dec.append(case(name, p, {"in": gen(size, seed)}, error=err(e)))
            there = {"params": p}
            back = {"op": dec_op, "params": p}
            if mode in ("ecb", "cbc") and padding == "none":
                continue  # whole blocks only: the sizes below aren't
            trips.append({"name": tag, "there": there, "back": back,
                          "sizes": [0, 1, 7, 8, 9, 4095, 4096, 4097, 65537, 1048577],
                          "seed": 1500 + n})
        if not des:
            # Task 146 fix 1: keys of 1, 2, 3, 57, 64 and 72 bytes in every mode, both ways
            for klen in (1, 2, 3, 57, 64, 72):
                for n, (v, mode, padding) in enumerate(combos(False)):
                    key = random_bytes(klen, 1530 + klen)
                    iv = random_bytes(8, 1540 + n)
                    p = cparams(v, mode, padding, key, iv)
                    pv = {"mode": mode, "key": key, "iv": iv, "padding": padding or "pkcs7"}
                    for size in ((0, 16, 64) if padding == "none" else (0, 9, 65)):
                        data = random_bytes(size, 1550 + 7 * klen + 13 * n + size)
                        name = "a %d-byte key, %s: %d bytes" % (klen, label(v, mode, padding), size)
                        ct = cipher64(enc_op, pv, data)
                        enc.append(case(name, p, {"in": hexv(data)}, {"out": hexv(ct)}))
                        dec.append(case(name, p, {"in": hexv(ct)}, {"out": hexv(data)}))
            for klen in (1, 72):
                for n, (v, mode, padding) in enumerate(combos(False)):
                    if mode in ("ecb", "cbc") and padding == "none":
                        continue
                    p = cparams(v, mode, padding, random_bytes(klen, 1560 + klen),
                                random_bytes(8, 1570 + n))
                    trips.append({"name": "a %d-byte key, %s" % (klen, label(v, mode, padding)),
                                  "there": {"params": p}, "back": {"op": dec_op, "params": p},
                                  "sizes": [0, 1, 7, 8, 9, 4097, 65537], "seed": 1580 + klen + n})
        enc += cipher_errors(enc_op, des)
        dec += cipher_errors(dec_op, des)
        files["cipher/%s-encrypt/vectors/made.json" % fam] = {"source": MADE_SOURCE, "made": True,
                                                              "cases": enc}
        files["cipher/%s-decrypt/vectors/made.json" % fam] = {"source": MADE_SOURCE, "made": True,
                                                              "cases": dec}
        files["cipher/%s-encrypt/roundtrips.json" % fam] = {
            "source": "Made: random bytes through %s encrypt and %s decrypt with the same "
                      "parameters, in every %smode and padding that takes any length%s" % (
                          "DES" if des else "Blowfish", "DES" if des else "Blowfish",
                          "variant, " if des else "",
                          "" if des else ", and with keys of 1 and 72 bytes (task 146 fix 1)"),
            "trips": trips}
    return files


def cipher_errors(op, des):
    """Every refusal in words, and the weak keys (a note, never a refusal)"""
    out = []
    enc = op.endswith("encrypt")

    def add(name, p, data, expect_out=None):
        pv = {k: (bytes.fromhex(v["hex"]) if isinstance(v, dict) else v) for k, v in p.items()}
        try:
            got = cipher64(op, pv, data)
            out.append(case(name, p, {"in": hexv(data)}, {"out": hexv(got)}))
        except OracleError as e:
            out.append(case(name, p, {"in": hexv(data)}, error=err(e)))

    k8, k16, k24 = random_bytes(8, 1510), random_bytes(16, 1511), random_bytes(24, 1512)
    iv = random_bytes(8, 1513)
    data = random_bytes(24, 1514)
    if des:
        for v, k in (("des", k16), ("des", k24), ("tdes2key", k8), ("tdes2key", k24),
                     ("tdes3key", k8), ("tdes3key", k16)):
            add("%s with a %d-byte key" % (VARIANT_NAMES[v], len(k)),
                cparams(v, "cbc", "pkcs7", k, iv), data)
        add("a 12-byte key", cparams("des", "cbc", "pkcs7", random_bytes(12, 1515), iv), data)
        add("an empty key", cparams("des", "ecb", "pkcs7", b"", iv), data)
    else:
        # Task 146 fix 1: 1 to 72 bytes; 0 and 73 refused
        for klen in (0, 73, 100):
            add("a %d-byte key" % klen, cparams(None, "cbc", "pkcs7", random_bytes(klen, 1516),
                                                iv), data)
        for klen in (1, 4, 5, 55, 56, 57, 72):
            add("a %d-byte key" % klen, cparams(None, "cbc", "pkcs7",
                                                random_bytes(klen, 1517 + klen), iv), data)
    v = "des" if des else None
    k = k8 if des else k16
    add("CBC with a 7-byte IV", cparams(v, "cbc", "pkcs7", k, random_bytes(7, 1518)), data)
    if enc:
        add("ECB with no padding, 23 bytes", cparams(v, "ecb", "none", k, iv), data[:23])
        add("CBC with no padding, 1 byte", cparams(v, "cbc", "none", k, iv), data[:1])
    else:
        for mode in ("ecb", "cbc"):
            add("%s, 23 bytes" % MODE_NAMES[mode], cparams(v, mode, "pkcs7", k, iv), data[:23])
            add("%s with no padding, 9 bytes" % MODE_NAMES[mode], cparams(v, mode, "none", k, iv),
                data[:9])
        add("CBC PKCS #7, empty: no padding block", cparams(v, "cbc", "pkcs7", k, iv), b"")
        # The wrong key: random bytes decrypted (a padding of 0 or past 8 is refused)
        for seed in range(1520, 1600):
            ct = random_bytes(16, seed)
            pv = {"variant": v, "mode": "cbc", "key": k, "iv": iv, "padding": "pkcs7"}
            try:
                cipher64(op, pv, ct)
            except OracleError:
                add("CBC PKCS #7: bytes that aren't this key's", cparams(v, "cbc", "pkcs7", k, iv),
                    ct)
                break
        # The padding's edges: a last block ending in 8 eights, in 1, in 9 (refused), in 0
        c = Des3(k) if des else Blowfish(k)
        for last, name in ((bytes([8]) * 8, "a whole block of padding"),
                           (b"abcdefg\x01", "one byte of padding"),
                           (b"abcdefg\x09", "a padding byte of 9"),
                           (b"abcdefg\x00", "a padding byte of 0"),
                           (b"abcde\x03\x02\x03", "padding bytes that disagree")):
            ct = crypt(c, "ecb", True, None, b"12345678" + last)
            add("ECB PKCS #7: " + name, cparams(v, "ecb", "pkcs7", k, iv), ct)
        add("CFB, 0 bytes", cparams(v, "cfb", None, k, iv), b"")
    if des:
        # Weak and semi-weak keys are accepted: the output as any key's, and the internal
        # weakKey output says why (0 none, 1 weak, 2 semi-weak, 3 3DES parts that cancel)
        k_a, k_b = random_bytes(8, 1601), random_bytes(8, 1602)
        keys = [("des", bytes.fromhex(w), "the weak key " + w) for w in WEAK]
        keys += [("des", bytes.fromhex(w), "the semi-weak key " + w) for w in SEMI_WEAK[:4]]
        keys += [("des", bytes.fromhex("0001010101010101"), "a weak key with other parity bits"),
                 ("des", k8, "an ordinary key"),
                 ("tdes2key", k_a + k_a, "3DES with two keys, K1 = K2"),
                 ("tdes3key", k_a + k_a + k_b, "3DES with three keys, K1 = K2"),
                 ("tdes3key", k_a + k_b + k_b, "3DES with three keys, K2 = K3"),
                 ("tdes3key", k_a + k_b + k_a, "3DES with three keys, K1 = K3 (two-key 3DES)"),
                 ("tdes3key", bytes.fromhex(WEAK[1]) + k_a + k_b, "3DES, K1 a weak key"),
                 ("tdes3key", k24, "3DES with three ordinary keys")]
        for v, key, name in keys:
            p = cparams(v, "ecb", "none", key, iv)
            pv = {"variant": v, "mode": "ecb", "key": key, "padding": "none"}
            got = cipher64(op, pv, data[:16])
            out.append(case(name, p, {"in": hexv(data[:16])},
                            {"out": hexv(got), "weakKey": hexv(bytes([0, 0, 8, 0, weakness(key)]))}))
    return out


def made(blowfish_only=False):
    files = {}
    if blowfish_only:
        # Task 146 fix 1: Blowfish's files alone (the others' are unchanged by it)
        files.update(made_ciphers((False,)))
    else:
        files.update(made_digests())
        files.update(made_hmac_pbkdf2())
        files.update(made_ciphers())
    write_files({k: v for k, v in files.items() if not k.endswith("roundtrips.json")})
    for k, v in files.items():
        if k.endswith("roundtrips.json"):
            path = os.path.join(OPS, *k.split("/"))
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(v, ensure_ascii=False, indent=2) + "\n")
            print("wrote %s: %d trips" % (k, len(v["trips"])))


# ---- checking every case here (the default) -------------------------------------------------------

def case_params(spec, c):
    p = {}
    for q in spec["params"]:
        d = q["default"]
        p[q["id"]] = value(d) if isinstance(d, dict) else d
    for k, v in c.get("params", {}).items():
        p[k] = value(v) if isinstance(v, dict) else v
    return p


def compute(op, p, data):
    """The oracle's (output, error) for a case"""
    try:
        if op in DIGEST_OPS:
            return DIGEST_OPS[op](data).digest(), None
        if op == "hash.hmac.digest":
            return hmac_op(p, {"in": data}), None
        if op == "kdf.pbkdf2.derive":
            return pbkdf2_op(p, {"in": data}), None
        return cipher64(op, p, data), None
    except OracleError as e:
        return None, {"key": e.key, "values": e.values}


def cases_of(op, only_files=None):
    folder = os.path.join(OPS, *FOLDERS[op].split("/"))
    spec = json.load(open(os.path.join(folder, "op.json"), encoding="utf-8"))
    vdir = os.path.join(folder, "vectors")
    for name in sorted(os.listdir(vdir)):
        if not name.endswith(".json") or (only_files and name not in only_files):
            continue
        doc = json.load(open(os.path.join(vdir, name), encoding="utf-8"))
        for c in doc["cases"]:
            p = case_params(spec, c)
            if op in ("hash.hmac.digest", "kdf.pbkdf2.derive") and p.get("hash") not in HASHES:
                continue  # hash-oracle.py's
            yield name, c, p


def same(got, err, c):
    if "error" in c:
        e = c["error"] if isinstance(c["error"], dict) else {"key": c["error"], "values": {}}
        return err is not None and err["key"] == e["key"] and err["values"] == e.get("values",
                                                                                      err["values"])
    want = c["out"]["out"]
    if got is None:
        return False
    if "sha256" in want:
        return hashlib.sha256(got).hexdigest() == want["sha256"]
    return got.hex() == want["hex"]


def check():
    failures = total = 0
    for op in FOLDERS:
        n = 0
        for name, c, p in cases_of(op):
            data = value(c["in"]["in"])
            got, err = compute(op, p, data)
            n += 1
            if not same(got, err, c):
                failures += 1
                print("DIFFERENT %s / %s / %s: %s" % (op, name, c["name"],
                                                       err if err else (got or b"").hex()[:80]))
        total += n
        print("%-26s %5d cases" % (op, n))
    print("legacy-oracle: %d cases, %d different" % (total, failures))
    return failures == 0


# ---- the system's openssl (--openssl) -------------------------------------------------------------

class OpenSsl:
    def __init__(self, exe):
        self.exe = exe
        self.prov = ["-provider", "legacy", "-provider", "default"]
        self.runs = 0

    def run(self, args, data=b""):
        self.runs += 1
        r = subprocess.run([self.exe] + args, input=data, capture_output=True)
        if r.returncode:
            raise RuntimeError("openssl %s: %s" % (" ".join(args), r.stderr.decode()[:300]))
        return r.stdout

    def version(self):
        return self.run(["version"]).decode().strip()

    def digest(self, name, data):
        md = {"md4": "-md4", "ripemd160": "-ripemd160", "whirlpool": "-whirlpool"}[name]
        return self.run(["dgst", md, "-binary"] + self.prov, data)

    def hmac(self, name, key, data):
        md = {"md4": "MD4", "ripemd160": "RIPEMD160", "whirlpool": "WHIRLPOOL"}[name]
        return self.run(["mac", "-digest", md, "-macopt", "hexkey:" + (key.hex() or "00"),
                         "-binary"] + self.prov + ["HMAC"], data) if key else \
            self.run(["mac", "-digest", md, "-macopt", "key:", "-binary"] + self.prov + ["HMAC"],
                     data)

    def pbkdf2(self, name, pw, salt, it, length):
        md = {"md4": "MD4", "ripemd160": "RIPEMD160", "whirlpool": "WHIRLPOOL"}[name]
        args = ["kdf", "-keylen", str(length), "-kdfopt", "digest:" + md, "-kdfopt",
                "iter:%d" % it, "-binary"]
        args += ["-kdfopt", "hexpass:" + pw.hex()] if pw else ["-kdfopt", "pass:"]
        args += ["-kdfopt", "hexsalt:" + salt.hex()] if salt else ["-kdfopt", "salt:"]
        return self.run(args + self.prov + ["PBKDF2"])

    def enc(self, op, p, data):
        """openssl enc's output, or None where enc can't run the case (a Blowfish key of other
        than 16 bytes: enc pads or cuts a key to the cipher's 16)"""
        des = ".des." in op
        mode = p["mode"]
        key = p["key"]
        if des:
            v = p.get("variant", "des")
            base = {"des": "des", "tdes2key": "des-ede", "tdes3key": "des-ede3"}[v]
            name = base + ("-" + mode if not (v != "des" and mode == "ecb") else "")
        else:
            if len(key) != 16:
                return None
            name = "bf-" + mode
        args = ["enc", "-" + name, "-K", key.hex(), "-nosalt"]
        if mode != "ecb":
            args += ["-iv", p["iv"].hex()]
        if mode in ("ecb", "cbc") and p.get("padding", "pkcs7") == "none":
            args += ["-nopad"]
        if op.endswith("decrypt"):
            args += ["-d"]
        return self.run(args + self.prov, data)


def oracle_openssl(o, op, p, data):
    """openssl's output for a case, or None where it can't run it"""
    if op in DIGEST_OPS:
        return o.digest({"hash.md4.digest": "md4", "hash.ripemd160.digest": "ripemd160",
                         "hash.whirlpool.digest": "whirlpool"}[op], data)
    if op == "hash.hmac.digest":
        return o.hmac(p["hash"], p["key"], data)
    if op == "kdf.pbkdf2.derive":
        return o.pbkdf2(p["hash"], data, p["salt"], p["iterations"], p["length"])
    return o.enc(op, p, data)


def compare_openssl(o):
    """Every committed case openssl can run: an output, the same bytes; an error, openssl refuses
    it too (exits non-zero)"""
    failures = total = skipped = 0
    for op in FOLDERS:
        n = 0
        for name, c, p in cases_of(op):
            data = value(c["in"]["in"])
            if "error" in c:
                key = c["error"]["key"] if isinstance(c["error"], dict) else c["error"]
                if key.startswith("engine.") or ".keyLength" in key or "blowfish" in op:
                    skipped += 1  # the engine's checks, or a key enc would pad: not enc's
                    continue
                try:
                    got = oracle_openssl(o, op, p, data)
                except RuntimeError:
                    got = "refused"
                n += 1
                if got != "refused":
                    failures += 1
                    print("DIFFERENT %s / %s / %s: openssl gave %d bytes" % (op, name, c["name"],
                                                                             len(got or b"")))
                continue
            try:
                got = oracle_openssl(o, op, p, data)
            except RuntimeError as e:
                failures += 1
                print("DIFFERENT %s / %s / %s: %s" % (op, name, c["name"], e))
                continue
            if got is None:
                skipped += 1
                continue
            n += 1
            if not same(got, None, c):
                failures += 1
                print("DIFFERENT %s / %s / %s: openssl %s" % (op, name, c["name"], got.hex()[:64]))
        total += n
        print("%-26s %5d cases compared with openssl" % (op, n))
    print("openssl: %d cases, %d different, %d it can't run (%d runs)" % (total, failures, skipped,
                                                                        o.runs))
    return failures == 0


def sweep(o, out_dir):
    """Every length from 0 to 65 and 1 MiB, in every variant, mode and padding (DES; Blowfish with
    a 16-byte key), and the hashes, HMAC and PBKDF2 there: openssl's output against this oracle's,
    then written as sweep.json into a copy of src-shared/ops, openssl's values the expected ones"""
    import shutil
    if os.path.exists(out_dir):
        shutil.rmtree(out_dir)
    # All of src-shared: the runner's other suites read files beside ops/ (encodings/, cpp/'s and
    # typescript/'s vectors)
    shutil.copytree(os.path.dirname(OPS), out_dir)
    ops_copy = os.path.join(out_dir, "ops")
    failures = total = 0
    per = {}
    sizes = list(range(66)) + [1 << 20]

    def add(op, name, p, ins_v, data, got_ssl, err):
        nonlocal failures, total
        mine, my_err = compute(op, {k: (value(v) if isinstance(v, dict) else v)
                                    for k, v in p.items()}, data)
        total += 1
        if err:
            if my_err is None:
                failures += 1
                print("DIFFERENT %s / %s: openssl refused, the oracle gave bytes" % (op, name))
            per.setdefault(op, []).append(case(name, p, {"in": ins_v}, error=my_err))
            return
        if mine != got_ssl:
            failures += 1
            print("DIFFERENT %s / %s: openssl and the oracle" % (op, name))
        per.setdefault(op, []).append(case(name, p, {"in": ins_v}, {"out": outv(got_ssl)}))

    for op in DIGEST_OPS:
        for size in sizes:
            data = random_bytes(size, 1600 + size)
            ins_v = gen(size, 1600 + size) if size > 4096 else hexv(data)
            add(op, "sweep: %d bytes" % size, {}, ins_v, data, oracle_openssl(o, op, {}, data),
                None)
    for name in HASHES:
        for size in sizes:
            data = random_bytes(size, 1700 + size)
            key = random_bytes(size % 70 + 1, 1800 + size)
            p = {"hash": name, "key": hexv(key)}
            ins_v = gen(size, 1700 + size) if size > 4096 else hexv(data)
            add("hash.hmac.digest", "sweep: %s, %d bytes" % (name, size), p, ins_v, data,
                o.hmac(name, key, data), None)
    for fam in ("des", "blowfish"):
        for n, (v, mode, padding) in enumerate(combos(fam == "des")):
            key = random_bytes(VARIANT_KEY[v] if v else 16, 1900 + n)
            iv = random_bytes(8, 1950 + n)
            p = cparams(v, mode, padding, key, iv)
            pv = {"variant": v, "mode": mode, "key": key, "iv": iv, "padding": padding or "pkcs7"}
            for size in sizes:
                seed = 2000 + 101 * n + size
                data = random_bytes(size, seed)
                ins_v = gen(size, seed) if size > 4096 else hexv(data)
                for op in ("cipher.%s.encrypt" % fam, "cipher.%s.decrypt" % fam):
                    nm = "sweep: %s, %d bytes" % (label(v, mode, padding), size)
                    try:
                        got = o.enc(op, pv, data)
                        e = None
                    except RuntimeError:
                        got, e = None, True
                    add(op, nm, p, ins_v, data, got, e)
    for op, cases in per.items():
        path = os.path.join(ops_copy, *FOLDERS[op].split("/"), "vectors", "sweep.json")
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            json.dump({"source": "The sweep against the system's openssl (" + o.version() + ")",
                       "cases": cases}, f)
        print("%-26s %5d sweep cases" % (op, len(cases)))
    print("sweep: %d cases, %d different between openssl and the oracle (%d openssl runs)" % (
        total, failures, o.runs))
    return failures == 0


def main():
    args = sys.argv[1:]
    selftest()
    print("selftest: the standards' vectors typed here, and FIPS 74's weak keys, pass")
    if "--standards" in args:
        standards(args[args.index("--standards") + 1])
    if "--write" in args:
        made("--blowfish" in args)
    ok = check()
    if "--openssl" in args:
        o = OpenSsl(args[args.index("--openssl") + 1])
        print(o.version())
        ok = compare_openssl(o) and ok
        if "--sweep" in args:
            ok = sweep(o, args[args.index("--sweep") + 1]) and ok
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

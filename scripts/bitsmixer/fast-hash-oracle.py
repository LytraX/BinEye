#!/usr/bin/env python3
"""The fast hashes' vectors (task 149): xxHash (XXH32, XXH64, XXH3-64, XXH3-128), MurmurHash3
(x86_32, x86_128, x64_128) and FNV (FNV-1 and FNV-1a, 32 and 64 bits).

    python -I scripts/bitsmixer/fast-hash-oracle.py                      # checks every case
    python -I scripts/bitsmixer/fast-hash-oracle.py --write              # writes the made cases
    python -I scripts/bitsmixer/fast-hash-oracle.py --standards <dir>    # writes the standards' cases
    python -I scripts/bitsmixer/fast-hash-oracle.py --xxhsum <xxhsum> [--sweep <ops copy>]
    python -I scripts/bitsmixer/fast-hash-oracle.py --7z <7z> [--sweep <ops copy>]

**The oracles here** are Python's standard library only, written from the references, never from
the engine's code:
- xxHash from its reference (xxhash.h of xxHash 0.8.4, read as the description of the algorithm:
  XXH32's and XXH64's rounds; XXH3's paths for 0 to 16, 17 to 128, 129 to 240 bytes and the long
  loop of stripes and blocks; the seeded secret), a whole buffer at a time;
- MurmurHash3 from Austin Appleby's MurmurHash3.cpp (SMHasher, public domain): the blocks, the tail
  and the finalization over a whole buffer, as the reference does it;
- FNV from Fowler, Noll and Vo's description (draft-eastlake-fnv-35, Noll's FNV page).
Each is checked first (`selftest()`): xxHash against its 37,449 sanity values (sanity.json, from
the library's tests/sanity_test_vectors.h), MurmurHash3 against SMHasher's verification values,
FNV against the draft's and Noll's test_fnv.c values. op-oracle.py runs MurmurHash3's and FNV's
(`ORACLES`); xxHash's too.

**xxhsum is the second oracle for xxHash** (`--xxhsum`; installed tools only): -H0 (XXH32), -H1
(XXH64), -H3 (XXH3-64), -H2 (XXH3-128). It takes no seed, so it checks seed 0: every committed case
at seed 0, and with `--sweep <dir>` every length from 0 to 300 (XXH3's paths change at 16, 128 and
240 bytes) and 1 MiB, made at the time and never committed. 7-Zip (`--7z`, `7z h -scrcXXH64`) checks
XXH64 the same way where xxhsum isn't. `--sweep` writes those cases, and the seeds 0, 1, 2^32 - 1,
2^64 - 1 and one random seed per run (printed) at a few lengths each, as sweep.json into a copy of
src-shared (its ops/ and the files beside it) at <dir>, for the engine's runner (`--ops <dir>/ops
--op hash.xxhash.digest`): the engine against xxhsum and this oracle.

**The standards' cases** (`--standards <dir>`, read as data, never run): xxHash's
tests/sanity_test_vectors.h (as a `series`: one generated buffer, every length, one digest each),
draft-eastlake-fnv-35's test values, Noll's test_fnv.c.

**The made cases** (`--write`): lengths around each block and path, past 1 MiB (generated), every
variant, the seeds, the seeds wired as numbers, and every error.
"""
import hashlib
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")
M32 = 0xFFFFFFFF
M64 = (1 << 64) - 1


def rotl32(x, r):
    return ((x << r) | (x >> (32 - r))) & M32


def rotl64(x, r):
    return ((x << r) | (x >> (64 - r))) & M64


def le32(b, i):
    return int.from_bytes(b[i:i + 4], "little")


def le64(b, i):
    return int.from_bytes(b[i:i + 8], "little")


def swap32(x):
    return int.from_bytes(x.to_bytes(4, "little"), "big")


def swap64(x):
    return int.from_bytes(x.to_bytes(8, "little"), "big")


# ---- xxHash (xxhash.h, 0.8.4) --------------------------------------------------------------------

P32_1, P32_2, P32_3, P32_4, P32_5 = 0x9E3779B1, 0x85EBCA77, 0xC2B2AE3D, 0x27D4EB2F, 0x165667B1
P64_1 = 0x9E3779B185EBCA87
P64_2 = 0xC2B2AE3D27D4EB4F
P64_3 = 0x165667B19E3779F9
P64_4 = 0x85EBCA77C2B2AE63
P64_5 = 0x27D4EB2F165667C5


def xxh32(data, seed=0):
    n = len(data)
    i = 0

    def rnd(acc, v):
        acc = (acc + v * P32_2) & M32
        return (rotl32(acc, 13) * P32_1) & M32

    if n >= 16:
        a = [(seed + P32_1 + P32_2) & M32, (seed + P32_2) & M32, seed & M32,
             (seed - P32_1) & M32]
        while i + 16 <= n:
            for k in range(4):
                a[k] = rnd(a[k], le32(data, i + 4 * k))
            i += 16
        h = (rotl32(a[0], 1) + rotl32(a[1], 7) + rotl32(a[2], 12) + rotl32(a[3], 18)) & M32
    else:
        h = (seed + P32_5) & M32
    h = (h + n) & M32
    while i + 4 <= n:
        h = (h + le32(data, i) * P32_3) & M32
        h = (rotl32(h, 17) * P32_4) & M32
        i += 4
    while i < n:
        h = (h + data[i] * P32_5) & M32
        h = (rotl32(h, 11) * P32_1) & M32
        i += 1
    h ^= h >> 15
    h = (h * P32_2) & M32
    h ^= h >> 13
    h = (h * P32_3) & M32
    h ^= h >> 16
    return h


def _r64(acc, v):
    acc = (acc + v * P64_2) & M64
    return (rotl64(acc, 31) * P64_1) & M64


def _avalanche64(h):
    h ^= h >> 33
    h = (h * P64_2) & M64
    h ^= h >> 29
    h = (h * P64_3) & M64
    h ^= h >> 32
    return h


def xxh64(data, seed=0):
    n = len(data)
    i = 0
    if n >= 32:
        a = [(seed + P64_1 + P64_2) & M64, (seed + P64_2) & M64, seed & M64,
             (seed - P64_1) & M64]
        while i + 32 <= n:
            for k in range(4):
                a[k] = _r64(a[k], le64(data, i + 8 * k))
            i += 32
        h = (rotl64(a[0], 1) + rotl64(a[1], 7) + rotl64(a[2], 12) + rotl64(a[3], 18)) & M64
        for k in range(4):
            h ^= _r64(0, a[k])
            h = (h * P64_1 + P64_4) & M64
    else:
        h = (seed + P64_5) & M64
    h = (h + n) & M64
    while i + 8 <= n:
        h ^= _r64(0, le64(data, i))
        h = (rotl64(h, 27) * P64_1 + P64_4) & M64
        i += 8
    if i + 4 <= n:
        h ^= (le32(data, i) * P64_1) & M64
        h = (rotl64(h, 23) * P64_2 + P64_3) & M64
        i += 4
    while i < n:
        h ^= (data[i] * P64_5) & M64
        h = (rotl64(h, 11) * P64_1) & M64
        i += 1
    return _avalanche64(h)


K_SECRET = bytes.fromhex(
    "b8fe6c3923a44bbe7c01812cf721ad1cded46de9839097db7240a4a4b7b3671f"
    "cb79e64eccc0e578825ad07dccff7221b8084674f743248ee03590e6813a264c"
    "3c2852bb91c300cb88d0658b1b532ea371644897a20df94e3819ef46a9deacd8"
    "a8fa763fe39c343ff9dcbbc7c70b4f1d8a51e04bcdb45931c89f7ec9d9787364"
    "eac5ac8334d3ebc3c581a0fffa1363eb170ddd51b7f0da49d316552629d4689e"
    "2b16be587d47a1fc8ff8b8d17ad031ce45cb3a8f95160428afd7fbcabb4b407e")
PRIME_MX1 = 0x165667919E3779F9
PRIME_MX2 = 0x9FB21C651E98DF25
SECRET_SIZE_MIN = 136
MIDSIZE_MAX = 240
STRIPE = 64


def _fold64(a, b):
    p = (a & M64) * (b & M64)
    return (p & M64) ^ (p >> 64)


def _xavalanche(h):
    h ^= h >> 37
    h = (h * PRIME_MX1) & M64
    return h ^ (h >> 32)


def _rrmxmx(h, n):
    h ^= rotl64(h, 49) ^ rotl64(h, 24)
    h = (h * PRIME_MX2) & M64
    h ^= ((h >> 35) + n) & M64
    h = (h * PRIME_MX2) & M64
    return h ^ (h >> 28)


def _mix16(d, i, s, j, seed):
    return _fold64(le64(d, i) ^ ((le64(s, j) + seed) & M64),
                   le64(d, i + 8) ^ ((le64(s, j + 8) - seed) & M64))


def _secret_of(seed):
    if seed == 0:
        return K_SECRET
    out = bytearray()
    for i in range(0, len(K_SECRET), 16):
        out += ((le64(K_SECRET, i) + seed) & M64).to_bytes(8, "little")
        out += ((le64(K_SECRET, i + 8) - seed) & M64).to_bytes(8, "little")
    return bytes(out)


def _long_accs(d, s):
    """The long input's eight accumulators (xxhash.h's hashLong loop, scalar)"""
    acc = [P32_3, P64_1, P64_2, P64_3, P64_4, P32_2, P64_5, P32_1]
    n = len(d)
    per_block = (len(s) - STRIPE) // 8
    block = STRIPE * per_block

    def stripe(at, sj):
        for lane in range(8):
            v = le64(d, at + 8 * lane)
            key = v ^ le64(s, sj + 8 * lane)
            acc[lane ^ 1] = (acc[lane ^ 1] + v) & M64
            acc[lane] = (acc[lane] + (key & M32) * (key >> 32)) & M64

    blocks = (n - 1) // block
    for b in range(blocks):
        for k in range(per_block):
            stripe(b * block + k * STRIPE, k * 8)
        for lane in range(8):
            a = acc[lane]
            a ^= a >> 47
            a ^= le64(s, len(s) - STRIPE + 8 * lane)
            acc[lane] = (a * P32_1) & M64
    stripes = ((n - 1) - block * blocks) // STRIPE
    for k in range(stripes):
        stripe(blocks * block + k * STRIPE, k * 8)
    stripe(n - STRIPE, len(s) - STRIPE - 7)
    return acc


def _merge(acc, s, j, start):
    r = start & M64
    for i in range(4):
        r = (r + _fold64(acc[2 * i] ^ le64(s, j + 16 * i), acc[2 * i + 1] ^ le64(s, j + 16 * i + 8))) & M64
    return _xavalanche(r)


def xxh3_64(d, seed=0):
    n, s = len(d), K_SECRET
    if n <= 16:
        if n > 8:
            lo = le64(d, 0) ^ (((le64(s, 24) ^ le64(s, 32)) + seed) & M64)
            hi = le64(d, n - 8) ^ (((le64(s, 40) ^ le64(s, 48)) - seed) & M64)
            return _xavalanche((n + swap64(lo) + hi + _fold64(lo, hi)) & M64)
        if n >= 4:
            sd = seed ^ (swap32(seed & M32) << 32)
            bitflip = ((le64(s, 8) ^ le64(s, 16)) - sd) & M64
            v = (le32(d, n - 4) + (le32(d, 0) << 32)) & M64
            return _rrmxmx(v ^ bitflip, n)
        if n:
            c = (d[0] << 16) | (d[n >> 1] << 24) | d[n - 1] | (n << 8)
            return _avalanche64(c ^ (((le32(s, 0) ^ le32(s, 4)) + seed) & M64))
        return _avalanche64(seed ^ le64(s, 56) ^ le64(s, 64))
    if n <= 128:
        acc = (n * P64_1) & M64
        pairs = [(0, 0)]
        if n > 32:
            pairs.append((16, 32))
        if n > 64:
            pairs.append((32, 64))
        if n > 96:
            pairs.append((48, 96))
        for off, sj in reversed(pairs):
            acc = (acc + _mix16(d, off, s, sj, seed) + _mix16(d, n - off - 16, s, sj + 16, seed)) & M64
        return _xavalanche(acc)
    if n <= MIDSIZE_MAX:
        acc = (n * P64_1) & M64
        for i in range(8):
            acc = (acc + _mix16(d, 16 * i, s, 16 * i, seed)) & M64
        end = _mix16(d, n - 16, s, SECRET_SIZE_MIN - 17, seed)
        acc = _xavalanche(acc)
        for i in range(8, n // 16):
            end = (end + _mix16(d, 16 * i, s, 16 * (i - 8) + 3, seed)) & M64
        return _xavalanche((acc + end) & M64)
    s = _secret_of(seed)
    return _merge(_long_accs(d, s), s, 11, n * P64_1)


def _mix32(lo, hi, d, i1, i2, s, sj, seed):
    lo = (lo + _mix16(d, i1, s, sj, seed)) & M64
    lo ^= (le64(d, i2) + le64(d, i2 + 8)) & M64
    hi = (hi + _mix16(d, i2, s, sj + 16, seed)) & M64
    hi ^= (le64(d, i1) + le64(d, i1 + 8)) & M64
    return lo, hi


def _mid128_end(lo, hi, n, seed):
    a = (lo + hi) & M64
    b = (lo * P64_1 + hi * P64_4 + ((n - seed) & M64) * P64_2) & M64
    return _xavalanche(a), (-_xavalanche(b)) & M64


def xxh3_128(d, seed=0):
    """(high, low), as XXH128_hash_t's high64 and low64"""
    n, s = len(d), K_SECRET
    if n <= 16:
        if n > 8:
            bl = ((le64(s, 32) ^ le64(s, 40)) - seed) & M64
            bh = ((le64(s, 48) ^ le64(s, 56)) + seed) & M64
            ilo, ihi = le64(d, 0), le64(d, n - 8)
            m = (ilo ^ ihi ^ bl) * P64_1
            mlo, mhi = m & M64, m >> 64
            mlo = (mlo + ((n - 1) << 54)) & M64
            ihi ^= bh
            mhi = (mhi + ihi + (ihi & M32) * (P32_2 - 1)) & M64
            mlo ^= swap64(mhi)
            h = mlo * P64_2
            hlo, hhi = h & M64, h >> 64
            hhi = (hhi + mhi * P64_2) & M64
            return _xavalanche(hhi), _xavalanche(hlo)
        if n >= 4:
            sd = seed ^ (swap32(seed & M32) << 32)
            v = (le32(d, 0) + (le32(d, n - 4) << 32)) & M64
            keyed = v ^ (((le64(s, 16) ^ le64(s, 24)) + sd) & M64)
            m = keyed * ((P64_1 + (n << 2)) & M64)
            mlo, mhi = m & M64, m >> 64
            mhi = (mhi + (mlo << 1)) & M64
            mlo ^= mhi >> 3
            mlo ^= mlo >> 35
            mlo = (mlo * PRIME_MX2) & M64
            mlo ^= mlo >> 28
            return _xavalanche(mhi), mlo
        if n:
            cl = (d[0] << 16) | (d[n >> 1] << 24) | d[n - 1] | (n << 8)
            ch = rotl32(swap32(cl), 13)
            kl = cl ^ (((le32(s, 0) ^ le32(s, 4)) + seed) & M64)
            kh = ch ^ (((le32(s, 8) ^ le32(s, 12)) - seed) & M64)
            return _avalanche64(kh), _avalanche64(kl)
        return (_avalanche64(seed ^ le64(s, 80) ^ le64(s, 88)),
                _avalanche64(seed ^ le64(s, 64) ^ le64(s, 72)))
    if n <= 128:
        lo, hi = (n * P64_1) & M64, 0
        pairs = [0]
        if n > 32:
            pairs.append(16)
        if n > 64:
            pairs.append(32)
        if n > 96:
            pairs.append(48)
        for off in reversed(pairs):
            lo, hi = _mix32(lo, hi, d, off, n - off - 16, s, 2 * off, seed)
        a, b = _mid128_end(lo, hi, n, seed)
        return b, a
    if n <= MIDSIZE_MAX:
        lo, hi = (n * P64_1) & M64, 0
        for i in range(32, 160, 32):
            lo, hi = _mix32(lo, hi, d, i - 32, i - 16, s, i - 32, seed)
        lo, hi = _xavalanche(lo), _xavalanche(hi)
        i = 160
        while i <= n:
            lo, hi = _mix32(lo, hi, d, i - 32, i - 16, s, 3 + i - 160, seed)
            i += 32
        lo, hi = _mix32(lo, hi, d, n - 16, n - 32, s, SECRET_SIZE_MIN - 17 - 16, (-seed) & M64)
        a, b = _mid128_end(lo, hi, n, seed)
        return b, a
    s = _secret_of(seed)
    acc = _long_accs(d, s)
    low = _merge(acc, s, 11, n * P64_1)
    high = _merge(acc, s, len(s) - STRIPE - 11, ~(n * P64_2) & M64)
    return high, low


XXH_NAMES = {"xxh32": "XXH32", "xxh64": "XXH64", "xxh3v64": "XXH3-64", "xxh3v128": "XXH3-128"}


def xxhash(variant, data, seed):
    """The canonical form (big-endian; XXH128's high half first), as xxhsum prints it"""
    if variant == "xxh32":
        return xxh32(data, seed).to_bytes(4, "big")
    if variant == "xxh64":
        return xxh64(data, seed).to_bytes(8, "big")
    if variant == "xxh3v64":
        return xxh3_64(data, seed).to_bytes(8, "big")
    hi, lo = xxh3_128(data, seed)
    return hi.to_bytes(8, "big") + lo.to_bytes(8, "big")


# ---- MurmurHash3 (MurmurHash3.cpp, SMHasher) -----------------------------------------------------

def _fmix32(h):
    h ^= h >> 16
    h = (h * 0x85EBCA6B) & M32
    h ^= h >> 13
    h = (h * 0xC2B2AE35) & M32
    return h ^ (h >> 16)


def _fmix64(k):
    k ^= k >> 33
    k = (k * 0xFF51AFD7ED558CCD) & M64
    k ^= k >> 33
    k = (k * 0xC4CEB9FE1A85EC53) & M64
    return k ^ (k >> 33)


def murmur3_x86_32(key, seed):
    n = len(key)
    c1, c2 = 0xCC9E2D51, 0x1B873593
    h1 = seed & M32
    nblocks = n // 4
    for i in range(nblocks):
        k1 = le32(key, 4 * i)
        k1 = (rotl32((k1 * c1) & M32, 15) * c2) & M32
        h1 ^= k1
        h1 = (rotl32(h1, 13) * 5 + 0xE6546B64) & M32
    tail = key[4 * nblocks:]
    k1 = 0
    for j in reversed(range(len(tail))):
        k1 ^= tail[j] << (8 * j)
    if tail:
        k1 = (rotl32((k1 * c1) & M32, 15) * c2) & M32
        h1 ^= k1
    h1 ^= n & M32
    return _fmix32(h1).to_bytes(4, "little")


def murmur3_x86_128(key, seed):
    n = len(key)
    c = [0x239B961B, 0xAB0E9789, 0x38B34AE5, 0xA1E38B93]
    h = [seed & M32] * 4
    rot_k = [15, 16, 17, 18]
    rot_h = [19, 17, 15, 13]
    add = [0x561CCD1B, 0x0BCAA747, 0x96CD1C35, 0x32AC3B17]
    nblocks = n // 16
    for b in range(nblocks):
        k = [le32(key, 16 * b + 4 * j) for j in range(4)]
        for j in range(4):
            kj = (rotl32((k[j] * c[j]) & M32, rot_k[j]) * c[(j + 1) % 4]) & M32
            h[j] ^= kj
            h[j] = rotl32(h[j], rot_h[j])
            h[j] = (h[j] + h[(j + 1) % 4]) & M32
            h[j] = (h[j] * 5 + add[j]) & M32
    tail = key[16 * nblocks:]
    k = [0, 0, 0, 0]
    for j in range(len(tail)):
        k[j // 4] ^= tail[j] << (8 * (j % 4))
    for j in reversed(range(4)):
        if len(tail) > 4 * j:
            kj = (rotl32((k[j] * c[j]) & M32, rot_k[j]) * c[(j + 1) % 4]) & M32
            h[j] ^= kj
    h = [x ^ (n & M32) for x in h]
    h[0] = (h[0] + h[1] + h[2] + h[3]) & M32
    for j in (1, 2, 3):
        h[j] = (h[j] + h[0]) & M32
    h = [_fmix32(x) for x in h]
    h[0] = (h[0] + h[1] + h[2] + h[3]) & M32
    for j in (1, 2, 3):
        h[j] = (h[j] + h[0]) & M32
    return b"".join(x.to_bytes(4, "little") for x in h)


def murmur3_x64_128(key, seed):
    n = len(key)
    c1, c2 = 0x87C37B91114253D5, 0x4CF5AD432745937F
    h1 = h2 = seed & M32
    nblocks = n // 16
    for b in range(nblocks):
        k1, k2 = le64(key, 16 * b), le64(key, 16 * b + 8)
        k1 = (rotl64((k1 * c1) & M64, 31) * c2) & M64
        h1 ^= k1
        h1 = (((rotl64(h1, 27) + h2) & M64) * 5 + 0x52DCE729) & M64
        k2 = (rotl64((k2 * c2) & M64, 33) * c1) & M64
        h2 ^= k2
        h2 = (((rotl64(h2, 31) + h1) & M64) * 5 + 0x38495AB5) & M64
    tail = key[16 * nblocks:]
    k1 = k2 = 0
    for j in range(len(tail)):
        if j < 8:
            k1 ^= tail[j] << (8 * j)
        else:
            k2 ^= tail[j] << (8 * (j - 8))
    if len(tail) > 8:
        h2 ^= (rotl64((k2 * c2) & M64, 33) * c1) & M64
    if tail:
        h1 ^= (rotl64((k1 * c1) & M64, 31) * c2) & M64
    h1 ^= n & M64
    h2 ^= n & M64
    h1 = (h1 + h2) & M64
    h2 = (h2 + h1) & M64
    h1, h2 = _fmix64(h1), _fmix64(h2)
    h1 = (h1 + h2) & M64
    h2 = (h2 + h1) & M64
    return h1.to_bytes(8, "little") + h2.to_bytes(8, "little")


MURMUR = {"x86v32": murmur3_x86_32, "x86v128": murmur3_x86_128, "x64v128": murmur3_x64_128}
SMHASHER = {"x86v32": 0xB0F57EE3, "x86v128": 0xB3ECE62A, "x64v128": 0x6384BA69}


def smhasher_verification(fn, size):
    """SMHasher's VerificationTest: keys 0, 0 1, ... (i bytes) hashed with the seed 256 - i, the
    hashes one after another hashed with seed 0, its first four bytes little-endian"""
    hashes = b"".join(fn(bytes(range(i)), 256 - i) for i in range(256))
    assert len(hashes) == 256 * size
    return int.from_bytes(fn(hashes, 0)[:4], "little")


# ---- FNV (draft-eastlake-fnv-35; Noll's FNV page) ------------------------------------------------

def fnv(variant, data):
    bits = 32 if variant.endswith("32") else 64
    mask = (1 << bits) - 1
    h = 0x811C9DC5 if bits == 32 else 0xCBF29CE484222325
    prime = 0x01000193 if bits == 32 else 0x100000001B3
    one_a = variant.startswith("fnv1a")
    for b in data:
        if one_a:
            h = ((h ^ b) * prime) & mask
        else:
            h = ((h * prime) & mask) ^ b
    return h.to_bytes(bits // 8, "big")


FNV_VARIANTS = ["fnv1v32", "fnv1av32", "fnv1v64", "fnv1av64"]

# draft-eastlake-fnv-35 section 8.3's test driver: FNV-1a of "", "a", "foobar" and
# "Hello!\x01\xFF\xED", as strings (svalues) and with their terminating NUL (bvalues)
DRAFT_STRINGS = [b"", b"a", b"foobar", b"Hello!\x01\xff\xed"]
DRAFT_VALUES = {
    "fnv1av32": ([0x811C9DC5, 0xE40C292C, 0xBF9CF968, 0xFD9D3881],
                 [0x050C5D1F, 0x2B24D044, 0x0C1C9EB8, 0xBF7FF313]),
    "fnv1av64": ([0xCBF29CE484222325, 0xAF63DC4C8601EC8C, 0x85944171F73967E8, 0xBD51EA7094EE6FA1],
                 [0xAF63BD4C8601B7DF, 0x089BE207B544F1E4, 0x34531CA7168B8F38, 0xA0A0FE4D1127AE93]),
}


# ---- the vectors' values (vectors.cpp's, op-oracle.py's) -------------------------------------------

def random_bytes(size, seed):
    """scripts/bitsmixer/lib/generate.mjs's `random`: xorshift64* from the seed"""
    out = bytearray(size)
    x = (seed * 0x9E3779B97F4A7C15 + 1) & M64
    for i in range(0, size, 8):
        x ^= x >> 12
        x ^= (x << 25) & M64
        x ^= x >> 27
        v = (x * 0x2545F4914F6CDD1D) & M64
        out[i:i + 8] = v.to_bytes(8, "little")[:min(8, size - i)]
    return bytes(out)


def xxh_sanity_buffer(size):
    """xxHash's sanity buffer (tests/sanity_test_vectors_generator.c, fillTestBuffer): byte i is the
    top byte of PRIME32 times PRIME64^i, modulo 2^64; the `xxhsanity` pattern"""
    out = bytearray(size)
    g = P32_1
    for i in range(size):
        out[i] = g >> 56
        g = (g * 11400714785074694797) & M64
    return bytes(out)


_SANITY = xxh_sanity_buffer(4161)


def value(v, vdir=None):
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "text" in v:
        return v["text"].encode("utf-8")
    if "file" in v:
        with open(os.path.join(vdir, v["file"]), "rb") as f:
            return f.read()
    if "generate" in v:
        g = v["generate"]
        if g["pattern"] == "random":
            return random_bytes(g["size"], g.get("seed", 0))
        if g["pattern"] == "xxhsanity":
            return _SANITY[:g["size"]] if g["size"] <= len(_SANITY) else xxh_sanity_buffer(g["size"])
        if g["pattern"] == "repeat":
            unit = g["text"].encode("latin-1")
            return (unit * (g["size"] // len(unit) + 1))[:g["size"]]
        if g["pattern"] == "counter":
            return bytes(i & 0xFF for i in range(g["size"]))
    raise ValueError("a value this oracle can't read: %r" % v)


def expand_series(doc):
    """A vectors file's `series` (task 149): one generated input at every length from `from`, one
    expected hex digest each, as vectors.cpp and op-spec.test.ts expand it"""
    out = list(doc.get("cases", []))
    for s in doc.get("series", []):
        for k, h in enumerate(s["hex"]):
            size = s.get("from", 0) + k
            g = dict(s["generate"], size=size)
            out.append({"name": "%s, %d bytes" % (s["name"], size), "params": s.get("params", {}),
                        "in": {s.get("in", "in"): {"generate": g}},
                        "out": {s.get("out", "out"): {"hex": h}}})
    return out


def int_value(n):
    """ENGINE.md's number value of an integer: the narrowest width of 8, 16, ... that holds it"""
    for w in (8, 16, 32, 64, 128):
        if 0 <= n < (1 << w):
            return bytes([0, 0, w & 255, w >> 8]) + n.to_bytes(w // 8, "little")
        if n < 0 and n >= -(1 << (w - 1)):
            return bytes([0, 1, w & 255, w >> 8]) + (n % (1 << w)).to_bytes(w // 8, "little")
    raise ValueError(n)


def float_value(d):
    import struct
    return bytes([1, 1, 64, 0]) + struct.pack("<d", d)


def number_of(data):
    """A number value back: an int, or a float"""
    kind, signed, width = data[0], data[1], data[2] | (data[3] << 8)
    body = data[4:4 + width // 8]
    if kind == 1:
        import struct
        return struct.unpack("<d", body)[0]
    return int.from_bytes(body, "little", signed=bool(signed))


# ---- the oracles, by op (op-oracle.py's interface: params and inputs to the first output) --------

class OracleError(Exception):
    def __init__(self, key, values):
        super().__init__(key)
        self.key, self.values = key, values


# An int parameter's value as documents write it (task 150; Words' readInt): a JSON integer, or
# a string of decimal digits (an optional minus), 0x, 0b or 0o
INT_TEXT = re.compile(r"(-?\d+|0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+)")
SEED_RANGE = {"name": "seed", "min": "0", "max": str(M64)}


def seed_param(value):
    """A seed as the page and the sheet write it (task 150): a JSON number to 2^53 - 1, past it
    "0x" and lowercase hex, as Words writes integers"""
    return value if abs(value) <= 2 ** 53 - 1 else "0x%x" % value if value >= 0 else str(value)


def seed_of(value, variant):
    """xxHash's Seed as the engine reads it (task 150): an int parameter from 0 to 2^64 - 1 (a
    number, or an integer's text; anything else engine.errors.paramType, out of the range
    paramRange); then XXH32 takes 0 to 2^32 - 1 (the op's seedRange)"""
    if isinstance(value, bool) or isinstance(value, float) and value != int(value):
        raise OracleError("engine.errors.paramType", {"name": "seed", "type": "int"})
    if isinstance(value, (int, float)):
        n = int(value)
    elif isinstance(value, str) and INT_TEXT.fullmatch(value):
        n = int(value, 0) if value[:2].lower() in ("0x", "0b", "0o") else int(value)
    else:
        raise OracleError("engine.errors.paramType", {"name": "seed", "type": "int"})
    if not 0 <= n <= M64:
        raise OracleError("engine.errors.paramRange", dict(SEED_RANGE))
    return xxh32_seed(n, variant)


def xxh32_seed(n, variant):
    if variant == "xxh32" and n > M32:
        raise OracleError("hash.xxhash.digest.errors.seedRange", {
            "value": str(n), "variant": XXH_NAMES[variant], "max": "4294967295 (0xFFFFFFFF)"})
    return n


def wired_seed(n, variant):
    """A number wired into the seed (the engine's wired int): a float refused, an integer outside
    0 to 2^64 - 1 refused naming it, then XXH32's own range"""
    if isinstance(n, float):
        shown = repr(n)
        raise OracleError("engine.errors.wiredFloat", {"name": "seed", "value": shown})
    if not 0 <= n <= M64:
        raise OracleError("engine.errors.wiredRange", dict(SEED_RANGE, value=str(n)))
    return xxh32_seed(n, variant)


def xxhash_op(p, ins):
    variant = p.get("variant", "xxh64")
    seed = p.get("seed", 0)
    if isinstance(seed, (bytes, bytearray)):  # wired: the number value
        return xxhash(variant, ins["in"], wired_seed(number_of(seed), variant))
    return xxhash(variant, ins["in"], seed_of(seed, variant))


def murmur_op(p, ins):
    return MURMUR[p.get("variant", "x86v32")](ins["in"], int(p.get("seed", 0)))


def fnv_op(p, ins):
    return fnv(p.get("variant", "fnv1av32"), ins["in"])


ORACLES = {
    "hash.xxhash.digest": xxhash_op,
    "hash.murmur3.digest": murmur_op,
    "hash.fnv.digest": fnv_op,
}
FOLDERS = {"hash.xxhash.digest": "hash/xxhash", "hash.murmur3.digest": "hash/murmur3",
           "hash.fnv.digest": "hash/fnv"}


# ---- the references' own values, checked first ----------------------------------------------------

def selftest():
    """SMHasher's verification values; the draft's FNV-1a values; a few of xxHash's sanity values
    (all of them are checked by check() through sanity.json)"""
    for v, want in SMHASHER.items():
        got = smhasher_verification(MURMUR[v], 4 if v == "x86v32" else 16)
        assert got == want, "SMHasher %s: %08X, not %08X" % (v, got, want)
    for v, (sv, bv) in DRAFT_VALUES.items():
        for s, a, b in zip(DRAFT_STRINGS, sv, bv):
            assert int.from_bytes(fnv(v, s), "big") == a, (v, s)
            assert int.from_bytes(fnv(v, s + b"\0"), "big") == b, (v, s)
    # xxHash's sanity_test_vectors.h, its first entries (0 and 1 bytes) and its last (4160 bytes)
    assert xxh32(b"", 0) == 0x02CC5D05 and xxh32(_SANITY[:1], 0) == 0xCF65B03E
    assert xxh32(_SANITY[:4160], P32_1) == 0xCCA10DF5
    assert xxh64(b"", 0) == 0xEF46DB3751D8E999
    assert xxh3_128(_SANITY[:4160], 0x9E3779B185EBCA8D) == (0xEE430626BA3B2F3C, 0x1BF6F5FAF9EECABD)


# ---- the standards' files (--standards <dir>) ------------------------------------------------------

def case(name, params, data, out=None, error=None):
    c = {"name": name, "params": params, "in": {"in": data}}
    if error:
        c["error"] = error
    else:
        c["out"] = {"out": out}
    return c


def text_or_hex(b):
    try:
        t = b.decode("ascii")
        if all(32 <= ord(ch) < 127 for ch in t):
            return {"text": t}
    except UnicodeDecodeError:
        pass
    return {"hex": b.hex()}


def write_doc(rel, doc, compact_series=False):
    path = os.path.join(OPS, *rel.split("/"))
    text = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print("wrote %s: %d cases, %s bytes" % (rel, len(expand_series(doc)), format(len(text), ",")))


def std_sanity(d):
    """xxHash's tests/sanity_test_vectors.h (0.8.4; the same file since 0.8.3): every length 0 to
    4160 of its sanity buffer at its seeds, as a series per variant and seed"""
    text = open(os.path.join(d, "sanity_test_vectors.h"), encoding="utf-8").read()

    def table(name):
        m = re.search(r"static const \w+ %s\[\] = \{(.*?)\n\};" % name, text, re.S)
        return m.group(1)

    series = []
    for name, variant, width in (("XSUM_XXH32_testdata", "xxh32", 32),
                                 ("XSUM_XXH64_testdata", "xxh64", 64),
                                 ("XSUM_XXH3_testdata", "xxh3v64", 64),
                                 ("XSUM_XXH128_testdata", "xxh3v128", 128)):
        rows = {}
        body = table(name)
        if width == 128:
            pat = r"\{\s*(\d+),\s*0x([0-9A-F]+)ULL,\s*\{\s*0x([0-9A-F]+)ULL,\s*0x([0-9A-F]+)ULL\s*\}\s*\}"
            for ln, seed, lo, hi in re.findall(pat, body):
                rows.setdefault(int(seed, 16), []).append((int(ln), hi.lower() + lo.lower()))
        else:
            pat = r"\{\s*(\d+),\s*0x([0-9A-F]+)U(?:LL)?,\s*0x([0-9A-F]+)U(?:LL)?\s*\}"
            for ln, seed, h in re.findall(pat, body):
                rows.setdefault(int(seed, 16), []).append((int(ln), h.lower().rjust(width // 4, "0")))
        for seed, rs in sorted(rows.items()):
            lens = [ln for ln, _ in rs]
            assert lens == list(range(len(lens))), (name, seed)
            digests = []
            for ln, h in rs:
                if xxhash(variant, _SANITY[:ln], seed).hex() != h:
                    raise SystemExit("%s %d bytes seed %d: the oracle gives %s" % (
                        name, ln, seed, xxhash(variant, _SANITY[:ln], seed).hex()))
                digests.append(h)
            series.append({"name": "%s, seed %d (0x%X)" % (XXH_NAMES[variant], seed, seed),
                           "params": {"variant": variant, "seed": seed_param(seed)},
                           "generate": {"pattern": "xxhsanity"}, "from": 0, "hex": digests})
    doc = {"source": "xxHash's tests/sanity_test_vectors.h (Yann Collet, BSD-2-Clause; tag v0.8.4 "
                     "of github.com/Cyan4973/xxHash, the same file as v0.8.3's), downloaded "
                     "2026-11-26: XSUM_XXH32_testdata, XSUM_XXH64_testdata, XSUM_XXH3_testdata and "
                     "XSUM_XXH128_testdata, every length 0 to 4160 of its sanity buffer (the "
                     "xxhsanity pattern: fillTestBuffer's bytes) at each seed it lists, in xxHash's "
                     "canonical form; the custom-secret tables are left out (the op has no "
                     "secret). Each value also checked by fast-hash-oracle.py's own xxHash",
           "series": series}
    write_doc("hash/xxhash/vectors/sanity.json", doc)


def c_string_literals(src):
    """The bytes of C string literals one after another (adjacent ones joined), with C's escapes"""
    out = bytearray()
    for lit in re.findall(r'"((?:[^"\\]|\\.)*)"', src):
        i = 0
        while i < len(lit):
            ch = lit[i]
            if ch != "\\":
                out.append(ord(ch))
                i += 1
                continue
            nxt = lit[i + 1]
            if nxt == "x":
                j = i + 2
                while j < len(lit) and lit[j] in "0123456789abcdefABCDEF":
                    j += 1
                out.append(int(lit[i + 2:j], 16) & 0xFF)
                i = j
            elif nxt in "01234567":
                j = i + 1
                while j < len(lit) and j < i + 4 and lit[j] in "01234567":
                    j += 1
                out.append(int(lit[i + 1:j], 8))
                i = j
            else:
                out.append({"n": 10, "t": 9, "r": 13, "0": 0, "\\": 92, '"': 34, "'": 39}[nxt])
                i += 2
    return bytes(out)


def test_fnv_strings(text):
    """test_fnv.c's fnv_test_str[]: TEST(x) (no NUL), TEST0(x) (with its NUL), R10 and R500"""
    body = re.search(r"struct test_vector fnv_test_str\[\] = \{(.*?)\{NULL, 0\}", text, re.S).group(1)
    out = []
    for m in re.finditer(r"TEST(0?)\(", body):
        # The macro's argument: to its closing parenthesis, string literals skipped whole (some hold
        # parentheses, and two TESTs can share a line)
        i, depth = m.end(), 1
        while depth:
            ch = body[i]
            if ch == '"':
                i += 1
                while body[i] != '"':
                    i += 2 if body[i] == "\\" else 1
            elif ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
            i += 1
        arg = body[m.end():i - 1]
        reps = 1
        while True:
            r = re.fullmatch(r"R(10|100|500)\((.*)\)", arg.strip())
            if not r:
                break
            reps *= int(r.group(1))
            arg = r.group(2)
        b = c_string_literals(arg) * reps
        out.append(b + (b"\0" if m.group(1) else b""))
    return out


def std_fnv(d):
    text = open(os.path.join(d, "test_fnv.c"), encoding="utf-8").read()
    strings = test_fnv_strings(text)
    cases = []
    for variant, table in (("fnv1v32", "fnv1_32_vector"), ("fnv1av32", "fnv1a_32_vector"),
                           ("fnv1v64", "fnv1_64_vector"), ("fnv1av64", "fnv1a_64_vector")):
        # The first table of that name: the one with 64-bit integers (test_fnv.c has both forms)
        m = re.search(r"struct \w+ %s\[\] = \{(.*?)\n\};" % table, text, re.S)
        rows = re.findall(r"\{ &fnv_test_str\[(\d+)\], \(Fnv\d+_t\) 0x([0-9a-f]+)UL", m.group(1))
        assert len(rows) == len(strings), (table, len(rows), len(strings))
        for idx, h in rows:
            s = strings[int(idx)]
            h = h.rjust(8 if variant.endswith("32") else 16, "0")
            assert fnv(variant, s).hex() == h, (variant, idx)
            name = "%s: fnv_test_str[%s] (%d bytes)" % (variant, idx, len(s))
            cases.append(case(name, {"variant": variant}, text_or_hex(s), {"hex": h}))
    write_doc("hash/fnv/vectors/test-fnv.json", {
        "source": "Landon Curt Noll's test_fnv.c (the FNV test suite, public domain; "
                  "github.com/lcn2/fnv, its last change 2025-11-19), downloaded 2026-11-26: "
                  "fnv_test_str[] with the FNV-1 and FNV-1a 32- and 64-bit tables "
                  "(fnv1_32_vector, fnv1a_32_vector, fnv1_64_vector, fnv1a_64_vector), read as data",
        "cases": cases})
    cases = []
    for v, (sv, bv) in DRAFT_VALUES.items():
        width = 8 if v.endswith("32") else 16
        for s, a, b in zip(DRAFT_STRINGS, sv, bv):
            cases.append(case('%s: "%s"' % (v, s.decode("latin-1").encode("unicode_escape").decode()),
                              {"variant": v}, text_or_hex(s), {"hex": format(a, "0%dx" % width)}))
            cases.append(case('%s: "%s" with its NUL' % (
                v, s.decode("latin-1").encode("unicode_escape").decode()), {"variant": v},
                {"hex": (s + b"\0").hex()}, {"hex": format(b, "0%dx" % width)}))
    write_doc("hash/fnv/vectors/draft-eastlake.json", {
        "source": "draft-eastlake-fnv-35 (The FNV Non-Cryptographic Hash Algorithm, Fowler, Noll, "
                  "Vo, Eastlake, Hansen; IETF, 2026-02-27), downloaded 2026-11-26: section 8.3's "
                  "test driver, FNV32svalues and FNV32bvalues, FNV64svalues and FNV64bvalues "
                  "(FNV-1a of four strings, without and with their terminating NUL)",
        "cases": cases})


def standards(d):
    std_sanity(os.path.join(d, "xxhash"))
    std_fnv(os.path.join(d, "fnv"))


# ---- the made cases (--write) ---------------------------------------------------------------------

MADE = ("Made for task 149: every expected value from scripts/bitsmixer/fast-hash-oracle.py's own "
        "xxHash, MurmurHash3 and FNV, written from their references and checked against xxHash's "
        "sanity values, SMHasher's verification values and the FNV authors' test values first; "
        "xxHash's at seed 0 compared with xxhsum and 7-Zip (fast-hash-oracle.py --xxhsum, --7z)")
LENGTHS = [0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 15, 16, 17, 31, 32, 33, 63, 64, 65, 96, 97, 127, 128,
           129, 160, 239, 240, 241, 255, 256, 1023, 1024, 1025, 4096, 65537]
BIG = 1048583  # past 1 MiB, so the store's chunks split it
SEEDS64 = [0, 1, M32, M64, 0x0123456789ABCDEF]
SEEDS32 = [0, 1, M32, 0x9747B28C]


def gen(size, seed):
    return {"generate": {"pattern": "random", "size": size, "seed": seed}}


def err(e):
    return {"key": e.key, "values": e.values}


def made_xxhash():
    cases = []
    for variant in XXH_NAMES:
        for ln in LENGTHS + [BIG]:
            data = random_bytes(ln, 149 + ln)
            for seed in ([0] if ln == BIG else SEEDS32 if variant == "xxh32" else SEEDS64):
                p = {"variant": variant, "seed": seed_param(seed)}
                cases.append(case("%s, seed %d, %d bytes" % (XXH_NAMES[variant], seed, ln), p,
                                  gen(ln, 149 + ln), {"hex": xxhash(variant, data, seed).hex()}))
        # The seed written in hex reads as the number (as a hand-made sheet may write it)
        p = {"variant": variant, "seed": "0xFFFFFFFF"}
        data = random_bytes(65, 7)
        cases.append(case("%s, seed 0xFFFFFFFF (hex)" % XXH_NAMES[variant], p, gen(65, 7),
                          {"hex": xxhash(variant, data, M32).hex()}))
    errors = []
    bad = [("xxh32", 4294967296), ("xxh32", "0xffffffffffffffff"), ("xxh64", "0x10000000000000000"),
           ("xxh64", "18446744073709551616"), ("xxh3v64", -1),
           ("xxh3v128", "340282366920938463463374607431768211455"),
           ("xxh64", 1.5), ("xxh32", "2.5"), ("xxh64", "abc"), ("xxh3v128", ""), ("xxh64", "-0x1")]
    for variant, s in bad:
        try:
            seed_of(s, variant)
            raise SystemExit("the oracle took %r" % s)
        except OracleError as e:
            errors.append(case("%s, seed %r refused" % (XXH_NAMES[variant], s),
                               {"variant": variant, "seed": s}, {"text": "abc"}, error=err(e)))
    cases += errors
    write_doc("hash/xxhash/vectors/made.json", {"source": MADE, "made": True, "cases": cases})
    # The seed on its number port (wired): the number's text, read as typed
    wired = []
    for variant, n in (("xxh64", M64), ("xxh3v128", M64), ("xxh32", M32), ("xxh3v64", 1),
                       ("xxh32", M32 + 1), ("xxh64", M64 + 1), ("xxh64", -1)):
        data = random_bytes(100, 3)
        c = {"name": "%s, seed wired: %d" % (XXH_NAMES[variant], n), "params": {"variant": variant},
             "in": {"in": gen(100, 3), "seed": {"hex": int_value(n).hex()}}}
        try:
            c["out"] = {"out": {"hex": xxhash(variant, data, wired_seed(n, variant)).hex()}}
        except OracleError as e:
            c["error"] = err(e)
        wired.append(c)
    c = {"name": "XXH64, seed wired: the float 1.5 is refused", "params": {"variant": "xxh64"},
         "in": {"in": gen(100, 3), "seed": {"hex": float_value(1.5).hex()}}}
    try:
        wired_seed(1.5, "xxh64")
    except OracleError as e:
        c["error"] = err(e)
    wired.append(c)
    write_doc("hash/xxhash/vectors/wired.json", {"source": MADE, "made": True, "cases": wired})


def made_murmur():
    cases = []
    for variant, fn in MURMUR.items():
        for ln in LENGTHS[:24] + [BIG]:
            data = random_bytes(ln, 3 + ln)
            for seed in ([0] if ln == BIG else SEEDS32):
                cases.append(case("%s, seed %d, %d bytes" % (variant, seed, ln),
                                  {"variant": variant, "seed": seed}, gen(ln, 3 + ln),
                                  {"hex": fn(data, seed).hex()}))
        for t in ("", "hello", "The quick brown fox jumps over the lazy dog", "foo"):
            cases.append(case('%s, "%s"' % (variant, t), {"variant": variant, "seed": 0},
                              {"text": t}, {"hex": fn(t.encode(), 0).hex()}))
    write_doc("hash/murmur3/vectors/made.json", {"source": MADE, "made": True, "cases": cases})
    wired = []
    for n in (M32, 1):
        data = random_bytes(33, 5)
        wired.append({"name": "x86v32, seed wired: %d" % n, "params": {"variant": "x86v32"},
                      "in": {"in": gen(33, 5), "seed": {"hex": int_value(n).hex()}},
                      "out": {"out": {"hex": murmur3_x86_32(data, n).hex()}}})
    wired.append({"name": "x64v128, seed wired: 4294967296 is out of its range",
                  "params": {"variant": "x64v128"},
                  "in": {"in": gen(33, 5), "seed": {"hex": int_value(M32 + 1).hex()}},
                  "error": {"key": "engine.errors.wiredRange",
                            "values": {"name": "seed", "value": "4294967296", "min": "0",
                                       "max": "4294967295"}}})
    wired.append({"name": "x86v128, seed wired: the float 0.5 is refused",
                  "params": {"variant": "x86v128"},
                  "in": {"in": gen(33, 5), "seed": {"hex": float_value(0.5).hex()}},
                  "error": {"key": "engine.errors.wiredFloat",
                            "values": {"name": "seed", "value": "0.5"}}})
    write_doc("hash/murmur3/vectors/wired.json", {"source": MADE, "made": True, "cases": wired})


def made_fnv():
    cases = []
    for variant in FNV_VARIANTS:
        for ln in LENGTHS[:20] + [BIG]:
            data = random_bytes(ln, 11 + ln)
            cases.append(case("%s, %d bytes" % (variant, ln), {"variant": variant},
                              gen(ln, 11 + ln), {"hex": fnv(variant, data).hex()}))
    write_doc("hash/fnv/vectors/made.json", {"source": MADE, "made": True, "cases": cases})


# ---- checking every case here (the default) -------------------------------------------------------

def spec_of(op):
    return json.load(open(os.path.join(OPS, *FOLDERS[op].split("/"), "op.json"), encoding="utf-8"))


def compute(op, spec, c, vdir):
    p = {q["id"]: q["default"] for q in spec["params"]}
    p.update(c.get("params", {}))
    ins = {k: value(v, vdir) for k, v in c["in"].items()}
    wired = [q["id"] for q in spec["params"] if q["id"] in ins]
    for k in wired:
        raw = ins.pop(k)
        if op == "hash.xxhash.digest":
            p[k] = raw
            continue
        n = number_of(raw)
        q = next(q for q in spec["params"] if q["id"] == k)
        if isinstance(n, float):
            return None, {"key": "engine.errors.wiredFloat", "values": {"name": k, "value": repr(n)}}
        if not q["min"] <= n <= q["max"]:
            return None, {"key": "engine.errors.wiredRange", "values": {
                "name": k, "value": str(n), "min": str(q["min"]), "max": str(q["max"])}}
        p[k] = n
    try:
        return ORACLES[op](p, ins), None
    except OracleError as e:
        return None, {"key": e.key, "values": e.values}


def same(got, error, c):
    if "error" in c:
        return error is not None and error["key"] == c["error"]["key"] and \
            error["values"] == c["error"].get("values", error["values"])
    want = c["out"]["out"]
    if got is None:
        return False
    if "sha256" in want:
        return hashlib.sha256(got).hexdigest() == want["sha256"]
    return got.hex() == want["hex"]


def check():
    failures = total = 0
    for op, folder in FOLDERS.items():
        spec = spec_of(op)
        vdir = os.path.join(OPS, *folder.split("/"), "vectors")
        n = 0
        for name in sorted(os.listdir(vdir)):
            if not name.endswith(".json"):
                continue
            doc = json.load(open(os.path.join(vdir, name), encoding="utf-8"))
            for c in expand_series(doc):
                got, error = compute(op, spec, c, vdir)
                n += 1
                if not same(got, error, c):
                    failures += 1
                    print("DIFFERENT %s / %s / %s: %s" % (op, name, c["name"],
                                                           error or (got or b"").hex()))
        print("%-22s %6d cases" % (op, n))
        total += n
    print("fast-hash-oracle: %d cases, %d different" % (total, failures))
    return failures == 0


# ---- xxhsum and 7-Zip (--xxhsum, --7z) -------------------------------------------------------------

XXHSUM_H = {"xxh32": "0", "xxh64": "1", "xxh3v64": "3", "xxh3v128": "2"}


class Tool:
    def __init__(self, path, kind):
        self.path, self.kind = path, kind
        self.tmp = tempfile.mkdtemp(prefix="bm149-")

    def version(self):
        if self.kind == "xxhsum":
            r = subprocess.run([self.path, "-V"], capture_output=True, text=True)
            return (r.stdout + r.stderr).strip().splitlines()[0]
        r = subprocess.run([self.path, "i"], capture_output=True, text=True)
        return r.stdout.strip().splitlines()[0]

    def variants(self):
        return list(XXHSUM_H) if self.kind == "xxhsum" else ["xxh64"]

    def run(self, variant, datas):
        """The digests of several inputs at once, by their files"""
        paths = []
        for i, d in enumerate(datas):
            path = os.path.join(self.tmp, "in%05d.bin" % i)
            with open(path, "wb") as f:
                f.write(d)
            paths.append(path)
        out = []
        if self.kind == "xxhsum":
            for k in range(0, len(paths), 200):
                r = subprocess.run([self.path, "-H" + XXHSUM_H[variant]] + paths[k:k + 200],
                                   capture_output=True, text=True, check=True)
                for line in r.stdout.splitlines():
                    h = line.split()[0]
                    out.append(h.split("_")[-1] if "_" in h else h)
        else:
            for p in paths:
                r = subprocess.run([self.path, "h", "-scrcXXH64", p], capture_output=True, text=True,
                                   check=True)
                m = re.search(r"^([0-9A-F]{16})\s+\d+\s+in\d+\.bin", r.stdout, re.M)
                # 7-Zip prints XXH64 in the canonical form (big-endian), as xxhsum does
                out.append(m.group(1).lower())
        for p in paths:
            os.remove(p)
        return out


def compare_tool(t):
    """Every committed xxHash case at seed 0 that the tool can run"""
    spec = spec_of("hash.xxhash.digest")
    vdir = os.path.join(OPS, "hash", "xxhash", "vectors")
    by_variant = {}
    for name in sorted(os.listdir(vdir)):
        if not name.endswith(".json"):
            continue
        for c in expand_series(json.load(open(os.path.join(vdir, name), encoding="utf-8"))):
            p = c.get("params", {})
            v = p.get("variant", "xxh64")
            if "out" not in c or str(p.get("seed", "0")) != "0" or v not in t.variants() or \
                    "seed" in c["in"]:
                continue
            by_variant.setdefault(v, []).append((value(c["in"]["in"], vdir), c["out"]["out"]["hex"],
                                                 c["name"]))
    failures = total = 0
    for v, rows in by_variant.items():
        got = t.run(v, [d for d, _, _ in rows])
        for (d, want, name), g in zip(rows, got):
            total += 1
            if g != want:
                failures += 1
                print("DIFFERENT %s: %s says %s, the vector %s" % (name, t.kind, g, want))
    print("%s (%s): %d committed cases compared, %d different" % (t.kind, t.version(), total,
                                                                   failures))
    return failures == 0


def sweep(t, out_dir):
    """Every length 0 to 300 and 1 MiB at seed 0 (the tool and the oracle), and the seeds 0, 1,
    2^32 - 1, 2^64 - 1 and a random one (the oracle), written as sweep.json for the engine"""
    rnd = random.SystemRandom().getrandbits(64)
    print("the random seed of this run: %d (0x%016X)" % (rnd, rnd))
    cases, failures = [], 0
    lengths = list(range(301)) + [1 << 20]
    for v in XXH_NAMES:
        datas = [random_bytes(n, 1490 + n) for n in lengths]
        tool = t.run(v, datas) if v in t.variants() else [None] * len(datas)
        for n, d, g in zip(lengths, datas, tool):
            mine = xxhash(v, d, 0).hex()
            if g is not None and g != mine:
                failures += 1
                print("DIFFERENT %s %d bytes: %s %s, the oracle %s" % (v, n, t.kind, g, mine))
            cases.append(case("sweep %s, seed 0, %d bytes" % (XXH_NAMES[v], n),
                              {"variant": v, "seed": 0}, gen(n, 1490 + n), {"hex": mine}))
        seeds = [1, M32, rnd & M32] if v == "xxh32" else [1, M32, M64, rnd]
        for seed in seeds:
            for n in (0, 3, 8, 16, 17, 128, 129, 240, 241, 1024, 1 << 20):
                d = random_bytes(n, 1490 + n)
                cases.append(case("sweep %s, seed %d, %d bytes" % (XXH_NAMES[v], seed, n),
                                  {"variant": v, "seed": seed_param(seed)}, gen(n, 1490 + n),
                                  {"hex": xxhash(v, d, seed).hex()}))
    print("%s sweep: %d lengths x %d variants compared, %d different; %d cases for the engine" % (
        t.kind, len(lengths), len(t.variants()), failures, len(cases)))
    if out_dir:
        path = os.path.join(out_dir, "ops", "hash", "xxhash", "vectors", "sweep.json")
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            json.dump({"source": "fast-hash-oracle.py --sweep (made at test time, never committed): "
                                 "xxhsum and the oracle at seed 0, the oracle at the other seeds",
                       "made": True, "cases": cases}, f, indent=1)
        print("wrote", path)
    return failures == 0


def main():
    args = sys.argv[1:]
    selftest()
    ok = True
    if "--standards" in args:
        standards(args[args.index("--standards") + 1])
    if "--write" in args:
        made_xxhash()
        made_murmur()
        made_fnv()
    for flag, kind in (("--xxhsum", "xxhsum"), ("--7z", "7z")):
        if flag in args:
            t = Tool(args[args.index(flag) + 1], kind)
            try:
                ok = compare_tool(t) and ok
                if "--sweep" in args:
                    ok = sweep(t, args[args.index("--sweep") + 1]) and ok
            finally:
                # Its inputs' folder (each file is removed after its run; the folder too)
                shutil.rmtree(t.tmp, ignore_errors=True)
    if not any(a in args for a in ("--standards", "--write", "--xxhsum", "--7z")):
        ok = check()
    print("selftest passed (SMHasher's verification values, the draft's FNV-1a values)")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()

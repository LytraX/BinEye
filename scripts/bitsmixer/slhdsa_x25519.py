"""SLH-DSA (FIPS 205, the twelve sets, pure) and X25519 (RFC 7748), written from the two standards on
Python's hashlib: the oracle of the ops' vectors (pq-vectors.py), with no OpenSSL signature or
key-agreement code in it. Slow and not constant-time: for checks only.
"""
import hashlib
import hmac

# FIPS 205 table 2: n, h, d, h', a, k, m (lg w is 4 in every set)
SIZES = {
    "128s": (16, 63, 7, 9, 12, 14, 30),
    "128f": (16, 66, 22, 3, 6, 33, 34),
    "192s": (24, 63, 7, 9, 14, 17, 39),
    "192f": (24, 66, 22, 3, 8, 33, 42),
    "256s": (32, 64, 8, 8, 14, 22, 47),
    "256f": (32, 68, 17, 4, 9, 35, 49),
}
SETS = [f"SLH-DSA-{family}-{size}" for family in ("SHA2", "SHAKE") for size in SIZES]


def signature_size(name):
    """R, the FORS part, then the hypertree's WOTS+ signatures and paths"""
    n, h, d, _, a, k, _ = SIZES[name.split("-")[3]]
    return n * (1 + k * (a + 1) + h + d * (2 * n + 3))


class SlhDsa:
    """One public seed's hash functions (11.1, 11.2) and the trees over them"""

    WOTS_HASH, WOTS_PK, TREE, FORS_TREE, FORS_ROOTS, WOTS_PRF, FORS_PRF = range(7)

    def __init__(self, name, pk_seed):
        _, _, family, size = name.split("-")
        self.n, self.h, self.d, self.hp, self.a, self.k, self.m = SIZES[size]
        self.len = 2 * self.n + 3
        self.shake = family == "SHAKE"
        self.pk_seed = pk_seed
        big = not self.shake and self.n > 16
        self.sha = hashlib.sha512 if big else hashlib.sha256
        self.small = hashlib.sha256(pk_seed + bytes(64 - self.n))
        self.wide = self.sha(pk_seed + bytes((128 if big else 64) - self.n))

    def adrs(self, layer, tree, kind, a, b, c):
        """4.2's ADRS from its parts, or 11.2's compressed one"""
        words = a.to_bytes(4, "big") + b.to_bytes(4, "big") + c.to_bytes(4, "big")
        if self.shake:
            return (
                layer.to_bytes(4, "big")
                + tree.to_bytes(12, "big")
                + kind.to_bytes(4, "big")
                + words
            )
        return bytes([layer]) + tree.to_bytes(8, "big") + bytes([kind]) + words

    def f(self, adrs, x):
        """F, and PRF on SK.seed"""
        if self.shake:
            return hashlib.shake_256(self.pk_seed + adrs + x).digest(self.n)
        h = self.small.copy()
        h.update(adrs + x)
        return h.digest()[: self.n]

    def t(self, adrs, x):
        """H and T_l"""
        if self.shake:
            return hashlib.shake_256(self.pk_seed + adrs + x).digest(self.n)
        h = self.wide.copy()
        h.update(adrs + x)
        return h.digest()[: self.n]

    def prf_msg(self, sk_prf, opt_rand, m):
        if self.shake:
            return hashlib.shake_256(sk_prf + opt_rand + m).digest(self.n)
        return hmac.new(sk_prf, opt_rand + m, self.sha).digest()[: self.n]

    def h_msg(self, r, root, m):
        if self.shake:
            return hashlib.shake_256(r + self.pk_seed + root + m).digest(self.m)
        seed = r + self.pk_seed + self.sha(r + self.pk_seed + root + m).digest()
        out = b"".join(self.sha(seed + i.to_bytes(4, "big")).digest() for i in range(3))  # MGF1
        return out[: self.m]

    def chain(self, x, start, steps, layer, tree, pair, i):
        for j in range(start, start + steps):
            x = self.f(self.adrs(layer, tree, self.WOTS_HASH, pair, i, j), x)
        return x

    @staticmethod
    def digits(m):
        """The message's base-16 digits and its checksum's (algorithm 7, lines 1 to 7)"""
        d = [v for b in m for v in (b >> 4, b & 15)]
        c = sum(15 - v for v in d)
        return d + [c >> 8 & 15, c >> 4 & 15, c & 15]

    def wots_pk(self, sk_seed, layer, tree, pair):
        ends = b""
        for i in range(self.len):
            x = self.f(self.adrs(layer, tree, self.WOTS_PRF, pair, i, 0), sk_seed)
            ends += self.chain(x, 0, 15, layer, tree, pair, i)
        return self.t(self.adrs(layer, tree, self.WOTS_PK, pair, 0, 0), ends)

    def merkle(self, leaves, node, at):
        """A tree's root, and the path beside leaf `at`"""
        path, height = [], 0
        while len(leaves) > 1:
            path.append(leaves[at ^ 1])
            height, at = height + 1, at >> 1
            leaves = [
                self.t(node(height, i), leaves[2 * i] + leaves[2 * i + 1])
                for i in range(len(leaves) // 2)
            ]
        return leaves[0], path

    def climb(self, x, at, path, node):
        for height, other in enumerate(path, 1):
            pair = other + x if at & 1 else x + other
            at >>= 1
            x = self.t(node(height, at), pair)
        return x

    def xmss(self, sk_seed, layer, tree, at):
        leaves = [self.wots_pk(sk_seed, layer, tree, i) for i in range(1 << self.hp)]
        return self.merkle(leaves, self.tree_node(layer, tree), at)

    def tree_node(self, layer, tree):
        return lambda height, i: self.adrs(layer, tree, self.TREE, 0, height, i)

    def fors_node(self, tree, leaf, base):
        return lambda height, j: self.adrs(
            0, tree, self.FORS_TREE, leaf, height, (base >> height) + j
        )

    def split(self, digest):
        """FORS's indices, the tree and the leaf (algorithm 19, lines 6 to 10)"""
        ka, tb = (self.k * self.a + 7) // 8, (self.h - self.hp + 7) // 8
        bits = int.from_bytes(digest[:ka], "big") >> (8 * ka - self.k * self.a)
        md = [bits >> (self.a * (self.k - 1 - i)) & ((1 << self.a) - 1) for i in range(self.k)]
        tree = int.from_bytes(digest[ka : ka + tb], "big") & ((1 << (self.h - self.hp)) - 1)
        leaf = int.from_bytes(digest[ka + tb :], "big") & ((1 << self.hp) - 1)
        return md, tree, leaf


def keygen(name, seed):
    """slh_keygen_internal of SK.seed, SK.prf and PK.seed one after another: the two keys"""
    n = len(seed) // 3
    s = SlhDsa(name, seed[2 * n :])
    root, _ = s.xmss(seed[:n], s.d - 1, 0, 0)
    return seed[2 * n :] + root, seed + root


def sign(name, sk, message, context=b"", rnd=None):
    """slh_sign; with no `rnd`, the deterministic one"""
    n = len(sk) // 4
    sk_seed, sk_prf, pk_seed, root = (sk[i * n : i * n + n] for i in range(4))
    s = SlhDsa(name, pk_seed)
    m = bytes([0, len(context)]) + context + message
    r = s.prf_msg(sk_prf, pk_seed if rnd is None else rnd, m)
    md, tree, leaf = s.split(s.h_msg(r, root, m))
    out, roots = [r], b""
    for i, at in enumerate(md):
        base, node = i << s.a, s.fors_node(tree, leaf, i << s.a)
        each = range(base, base + (1 << s.a))
        secrets = [s.f(s.adrs(0, tree, s.FORS_PRF, leaf, 0, j), sk_seed) for j in each]
        top, path = s.merkle([s.f(node(0, j), x) for j, x in enumerate(secrets)], node, at)
        out += [secrets[at], *path]
        roots += top
    x = s.t(s.adrs(0, tree, s.FORS_ROOTS, leaf, 0, 0), roots)
    for layer in range(s.d):
        for i, v in enumerate(s.digits(x)):
            start = s.f(s.adrs(layer, tree, s.WOTS_PRF, leaf, i, 0), sk_seed)
            out.append(s.chain(start, 0, v, layer, tree, leaf, i))
        x, path = s.xmss(sk_seed, layer, tree, leaf)
        out += path
        leaf, tree = tree & ((1 << s.hp) - 1), tree >> s.hp
    return b"".join(out)


def verify(name, pk, message, sig, context=b""):
    """slh_verify"""
    n = len(pk) // 2
    if len(sig) != signature_size(name):
        return False
    s = SlhDsa(name, pk[:n])
    parts = iter([sig[i : i + n] for i in range(0, len(sig), n)])

    def take(count):
        return [next(parts) for _ in range(count)]

    m = bytes([0, len(context)]) + context + message
    md, tree, leaf = s.split(s.h_msg(next(parts), pk[n:], m))
    roots = b""
    for i, at in enumerate(md):
        node = s.fors_node(tree, leaf, i << s.a)
        x = s.f(node(0, at), next(parts))
        roots += s.climb(x, at, take(s.a), node)
    x = s.t(s.adrs(0, tree, s.FORS_ROOTS, leaf, 0, 0), roots)
    for layer in range(s.d):
        ends = [
            s.chain(next(parts), v, 15 - v, layer, tree, leaf, i)
            for i, v in enumerate(s.digits(x))
        ]
        x = s.t(s.adrs(layer, tree, s.WOTS_PK, leaf, 0, 0), b"".join(ends))
        x = s.climb(x, leaf, take(s.hp), s.tree_node(layer, tree))
        leaf, tree = tree & ((1 << s.hp) - 1), tree >> s.hp
    return x == pk[n:]


P25519 = 2**255 - 19
BASE = (9).to_bytes(32, "little")


def x25519(k, u):
    """RFC 7748 section 5: the Montgomery ladder, the scalar and the coordinate decoded as it says"""
    k = int.from_bytes(k, "little") & ~(7 | 1 << 255) | 1 << 254
    u = (int.from_bytes(u, "little") & ((1 << 255) - 1)) % P25519
    p, x2, z2, x3, z3, swap = P25519, 1, 0, u, 1, 0
    for t in range(254, -1, -1):
        bit = k >> t & 1
        if swap ^ bit:
            x2, x3, z2, z3 = x3, x2, z3, z2
        swap = bit
        a, b, c, d = x2 + z2, x2 - z2, x3 + z3, x3 - z3
        aa, bb, da, cb = a * a % p, b * b % p, d * a % p, c * b % p
        e = aa - bb
        x3, z3 = (da + cb) ** 2 % p, u * (da - cb) ** 2 % p
        x2, z2 = aa * bb % p, e * (aa + 121665 * e) % p
    if swap:
        x2, z2 = x3, z3
    return (x2 * pow(z2, p - 2, p) % p).to_bytes(32, "little")

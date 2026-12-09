#!/usr/bin/env python3
"""Read PQ key's parts, worked out from FIPS 203 and FIPS 204 outside the engine (the standard
library only).

    python -I -B scripts/bitsmixer/pq-key-oracle.py [--write] [--check]
    python -I -B scripts/bitsmixer/pq-key-oracle.py --engine <build> --scratch <dir> [--count n]

**The parts.** Each kind's parts, their offsets and lengths, come from the standards' encodings,
written here again from their parameters (FIPS 203 8, Table 3; FIPS 204 4, Table 2), never from the
descriptions (src-shared/formats/*.bmf) the op runs:
- ML-KEM (k, du, dv): ek = ByteEncode12(t-hat) || rho, 384k + 32 bytes (Algorithm 13);
  dk = dk_PKE || ek || H(ek) || z, 768k + 96 (Algorithm 16); c = c1 || c2, 32(du k + dv)
  (Algorithm 14);
- ML-DSA (k, l, eta, gamma1, omega, lambda): pk = rho || t1, 32 + 320k (Algorithm 22);
  sk = rho || K || tr || s1 || s2 || t0, 128 + 32 bitlen(2 eta)(l + k) + 416k (Algorithm 24);
  sigma = c-tilde || z || h, lambda/4 + 32(1 + bitlen(gamma1 - 1)) l + omega + k (Algorithm 26).
Each part is its slice of the key, and the expected record is the runner's "tree" form (vectors.h):
the computed values first (k, the parameter set, and each kind's own), then the parts as hex.

**The facts.** Over every key the vectors hold, ACVP's keyGen outputs among them
(pq/mlkem-keygen and pq/mldsa-keygen's acvp.json), the parts must agree with each other:
- an ML-KEM decapsulation key's H(ek) is SHA3-256 of its ek, and its ek is the key pair's
  encapsulation key;
- an ML-DSA private key's rho is the public key's rho, and its tr is SHAKE256 of the public key,
  64 bytes.

**The vectors.** pq/key-read/vectors/acvp.json reads the ACVP keyGen pairs, and ciphertexts and
signatures of ACVP's encapsulation and signing cases, one of each parameter set; made.json is the
sizes refused, in the op's words. Without --write both must equal what this script makes.

**--engine.** Keys made by BinEye's own ops: random seeds through ML-KEM and ML-DSA key generation,
their keys through encapsulation and signing, run by the engine's test runner (<build>'s
bm-engine-tests) from vectors written under <dir> (kept cases: the runner writes the outputs out,
BM_COMPRESS_OUT); then the facts, and Read PQ key over every key, ciphertext and signature with
this script's expected records, run by the runner again.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys

sys.dont_write_bytecode = True
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")
OP = "pq.key.read"
OP_DIR = os.path.join(OPS, "pq", "key-read")
MASK = (1 << 64) - 1

# FIPS 203 8, Table 3: k, du, dv
KEM = {512: (2, 10, 4), 768: (3, 10, 4), 1024: (4, 11, 5)}
# FIPS 204 4, Table 2: k, l, eta, gamma1, omega, lambda
DSA = {44: (4, 4, 2, 1 << 17, 80, 128), 65: (6, 5, 4, 1 << 19, 55, 192), 87: (8, 7, 2, 1 << 19, 75, 256)}
KIND = {
    "mlkemEk": ("ML-KEM encapsulation key", "ekSize"),
    "mlkemDk": ("ML-KEM decapsulation key", "dkSize"),
    "mlkemCt": ("ML-KEM ciphertext", "ctSize"),
    "mldsaPk": ("ML-DSA public key", "pkSize"),
    "mldsaSk": ("ML-DSA private key", "skSize"),
    "mldsaSig": ("ML-DSA signature", "sigSize"),
}
SOURCE_ACVP = ("scripts/bitsmixer/pq-key-oracle.py: the ACVP keyGen pairs (pq/mlkem-keygen and pq/mldsa-keygen's "
               "acvp.json, NIST ACVP-Server) and the ciphertexts and signatures of ACVP's encapsulation and signing "
               "cases, one of each parameter set; each record's parts worked out from FIPS 203's and FIPS 204's "
               "encodings, never from the engine")
SOURCE_MADE = ("scripts/bitsmixer/pq-key-oracle.py: sizes no parameter set has, each refused with the kind's "
               "three sizes (FIPS 203 8, Table 3; FIPS 204 4, Table 2), from the ACVP keys cut or grown")


def bitlen(n):
    return n.bit_length()


def parts(kind, n):
    """The kind's computed values and parts for a size n: ([(name, value)], [(name, offset, length)]),
    or None when no parameter set has that size"""
    if kind in ("mlkemEk", "mlkemDk", "mlkemCt"):
        for ps, (k, du, dv) in KEM.items():
            if kind == "mlkemEk" and n == 384 * k + 32:
                return [("k", k), ("parameter_set", ps)], lay([("t_hat", 384 * k), ("rho", 32)])
            if kind == "mlkemDk" and n == 768 * k + 96:
                return [("k", k), ("parameter_set", ps)], lay(
                    [("dk_PKE", 384 * k), ("ek", 384 * k + 32), ("h_ek", 32), ("z", 32)])
            if kind == "mlkemCt" and n == 32 * (du * k + dv):
                return [("k", k), ("parameter_set", ps), ("du", du), ("dv", dv)], lay(
                    [("c1", 32 * du * k), ("c2", 32 * dv)])
        return None
    for ps, (k, l, eta, g1, omega, lam) in DSA.items():
        eb = bitlen(2 * eta)
        zb = 1 + bitlen(g1 - 1)
        if kind == "mldsaPk" and n == 32 + 320 * k:
            return [("k", k), ("parameter_set", ps)], lay([("rho", 32), ("t1", 320 * k)])
        if kind == "mldsaSk" and n == 128 + 32 * eb * (l + k) + 416 * k:
            return [("k", k), ("parameter_set", ps), ("l", l), ("eta_bits", eb)], lay(
                [("rho", 32), ("K", 32), ("tr", 64), ("s1", 32 * eb * l), ("s2", 32 * eb * k), ("t0", 416 * k)])
        if kind == "mldsaSig" and n == lam // 4 + 32 * zb * l + omega + k:
            return [("k", k), ("parameter_set", ps), ("l", l), ("omega", omega), ("z_bits", zb)], lay(
                [("c_tilde", lam // 4), ("z", 32 * zb * l), ("h", omega + k)])
    return None


def lay(sizes):
    out, at = [], 0
    for name, size in sizes:
        out.append((name, at, size))
        at += size
    return out


def sizes(kind):
    s = []
    for n in range(0, 6000):
        if parts(kind, n):
            s.append(n)
    return s


def tree(kind, data):
    """The runner's "tree" form of the record Read PQ key makes of `data`"""
    p = parts(kind, len(data))
    computed, fields = p
    members = [[name, {"number": str(v)}] for name, v in computed]
    assert fields[-1][1] + fields[-1][2] == len(data), (kind, len(data))
    for name, at, size in fields:
        members.append([name, data[at:at + size].hex()])
    return {"object": members}


def part(kind, data, name):
    for n, at, size in parts(kind, len(data))[1]:
        if n == name:
            return data[at:at + size]
    raise KeyError(name)


def facts_kem(ek, dk):
    """An ML-KEM pair's parts agree: dk's ek is ek, and its H(ek) is SHA3-256 of it"""
    bad = []
    if part("mlkemDk", dk, "ek") != ek:
        bad.append("dk's ek isn't the key pair's encapsulation key")
    if part("mlkemDk", dk, "h_ek") != hashlib.sha3_256(part("mlkemDk", dk, "ek")).digest():
        bad.append("dk's H(ek) isn't SHA3-256 of its ek")
    return bad


def facts_dsa(pk, sk):
    """An ML-DSA pair's parts agree: sk's rho is pk's, and its tr is SHAKE256(pk), 64 bytes"""
    bad = []
    if part("mldsaSk", sk, "rho") != part("mldsaPk", pk, "rho"):
        bad.append("sk's rho isn't the public key's")
    if part("mldsaSk", sk, "tr") != hashlib.shake_256(pk).digest(64):
        bad.append("sk's tr isn't SHAKE256 of the public key")
    return bad


def hexv(b):
    return {"hex": b.hex()}


def grouped(n):
    return f"{n:,}"


def cases_of(rel):
    with open(os.path.join(OPS, *rel.split("/")), encoding="utf-8") as f:
        return json.load(f)["cases"]


def acvp_keys():
    """Every key the ACVP vectors hold, as (label, kind, bytes), and the pairs' facts' failures"""
    keys, bad, pairs = [], [], 0
    for c in cases_of("pq/mlkem-keygen/vectors/acvp.json"):
        ek, dk = bytes.fromhex(c["out"]["ek"]["hex"]), bytes.fromhex(c["out"]["dk"]["hex"])
        keys += [(c["name"] + ": ek", "mlkemEk", ek), (c["name"] + ": dk", "mlkemDk", dk)]
        bad += [c["name"] + ": " + b for b in facts_kem(ek, dk)]
        pairs += 1
    for c in cases_of("pq/mldsa-keygen/vectors/acvp.json"):
        pk = bytes.fromhex(c["out"]["publicKey"]["hex"])
        sk = bytes.fromhex(c["out"]["privateKey"]["hex"])
        keys += [(c["name"] + ": pk", "mldsaPk", pk), (c["name"] + ": sk", "mldsaSk", sk)]
        bad += [c["name"] + ": " + b for b in facts_dsa(pk, sk)]
        pairs += 1
    for c in cases_of("pq/mlkem-encapsulate/vectors/acvp.json"):
        keys.append((c["name"] + ": c", "mlkemCt", bytes.fromhex(c["out"]["ciphertext"]["hex"])))
    for c in cases_of("pq/mlkem-decapsulate/vectors/acvp.json"):
        keys.append((c["name"] + ": dk", "mlkemDk", bytes.fromhex(c["in"]["dk"]["hex"])))
        keys.append((c["name"] + ": c", "mlkemCt", bytes.fromhex(c["in"]["ciphertext"]["hex"])))
    for c in cases_of("pq/mldsa-sign/vectors/acvp.json"):
        keys.append((c["name"] + ": sk", "mldsaSk", bytes.fromhex(c["in"]["privateKey"]["hex"])))
        keys.append((c["name"] + ": signature", "mldsaSig", bytes.fromhex(c["out"]["signature"]["hex"])))
    for c in cases_of("pq/mldsa-verify/vectors/acvp.json"):
        keys.append((c["name"] + ": pk", "mldsaPk", bytes.fromhex(c["in"]["publicKey"]["hex"])))
        if c["out"]["valid"]["hex"] == "01":
            keys.append((c["name"] + ": signature", "mldsaSig", bytes.fromhex(c["in"]["signature"]["hex"])))
    return keys, bad, pairs


def first_of_each_set(keys, kind):
    seen, out = set(), []
    for label, k, data in keys:
        if k == kind and len(data) not in seen:
            seen.add(len(data))
            out.append((label, k, data))
    return sorted(out, key=lambda x: len(x[2]))


def make_acvp():
    keys, _, _ = acvp_keys()
    cases = []
    for kind in KIND:
        for label, k, data in first_of_each_set(keys, kind):
            cases.append({"name": f"{KIND[kind][0]}, {len(data):,} bytes: {label}", "params": {"kind": kind},
                          "in": {"in": hexv(data)}, "out": {"fields": {"tree": tree(kind, data)}}})
    return {"source": SOURCE_ACVP, "cases": cases}


def article(words):
    return ("an " if words[0] in "AEFHILMNORSX" else "a ") + words


def fits_of(n):
    """The kinds n bytes is, in words: "an ML-KEM-768 decapsulation key", two joined by "or" """
    out = []
    for kind, (words, _) in KIND.items():
        p = parts(kind, n)
        if p:
            family, noun = words.split(" ", 1)
            out.append(f"an {family}-{dict(p[0])['parameter_set']} {noun}")
    return " or ".join(out)


def make_made():
    keys, _, _ = acvp_keys()
    cases = []

    def refuse(name, kind, data):
        s = sizes(kind)
        values = {"small": grouped(s[0]), "middle": grouped(s[1]), "large": grouped(s[2]), "got": grouped(len(data))}
        key = KIND[kind][1]
        # A size another kind has: that kind named, its set from the size (FIPS 203's and 204's)
        fits = fits_of(len(data))
        if fits:
            key += "Fits"
            values["fits"] = fits
        cases.append({"name": name, "params": {"kind": kind}, "in": {"in": hexv(data)},
                      "error": {"key": f"{OP}.errors.{key}", "values": values}})

    for kind in KIND:
        label, _, data = first_of_each_set(keys, kind)[1]
        refuse(f"{KIND[kind][0]}: the middle set's a byte short", kind, data[:-1])
        refuse(f"{KIND[kind][0]}: the middle set's a byte long", kind, data + b"\0")
    ek = first_of_each_set(keys, "mlkemEk")[1][2]
    refuse("an ML-KEM-768 encapsulation key read as a decapsulation key", "mlkemDk", ek)
    # Each of the 18 sizes read as a kind it isn't: the refusal names what it is
    order = list(KIND)
    for kind in KIND:
        for label, _, data in first_of_each_set(keys, kind):
            wrong = next(k for k in order[order.index(kind) + 1:] + order if not parts(k, len(data)))
            refuse(f"{KIND[kind][0]}, {len(data):,} bytes ({label}), read as {article(KIND[wrong][0])}", wrong, data)
    refuse("an empty input", "mldsaSig", b"")
    # Sizes repeat across kinds: an ML-KEM-1024 encapsulation key is a ciphertext's size too, and
    # reads as one with the ciphertext's names
    ek1024 = first_of_each_set(keys, "mlkemEk")[2][2]
    cases.append({"name": "an ML-KEM-1024 encapsulation key read as a ciphertext: the sizes are the same",
                  "params": {"kind": "mlkemCt"}, "in": {"in": hexv(ek1024)},
                  "out": {"fields": {"tree": tree("mlkemCt", ek1024)}}})
    return {"source": SOURCE_MADE, "cases": cases}


def dump(doc):
    return json.dumps(doc, ensure_ascii=False, indent=2) + "\n"


def check_sizes():
    """The sizes the op refuses with are the ones FIPS 203 and 204 give"""
    want = {
        "mlkemEk": [800, 1184, 1568], "mlkemDk": [1632, 2400, 3168], "mlkemCt": [768, 1088, 1568],
        "mldsaPk": [1312, 1952, 2592], "mldsaSk": [2560, 4032, 4896], "mldsaSig": [2420, 3309, 4627],
    }
    bad = 0
    for kind, s in want.items():
        if sizes(kind) != s:
            print(f"DIFFERENT sizes of {kind}: {sizes(kind)}")
            bad += 1
    return bad


def files(write):
    bad = 0
    for name, doc in (("acvp.json", make_acvp()), ("made.json", make_made())):
        path = os.path.join(OP_DIR, "vectors", name)
        text = dump(doc)
        if write:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(text)
            print(f"wrote pq/key-read/vectors/{name}: {len(doc['cases'])} cases, {len(text):,} bytes")
        else:
            # Compared as JSON: the repository's formatter may lay the written file out again
            try:
                with open(path, encoding="utf-8") as f:
                    same = json.load(f) == json.loads(text)
            except FileNotFoundError:
                same = False
            print(f"pq/key-read/vectors/{name}: {len(doc['cases'])} cases, {'the same' if same else 'DIFFERENT'}")
            bad += 0 if same else 1
    return bad


# ---- --engine: keys made by BinEye's own ops -----------------------------------------------------

def fnv(s):
    h = 1469598103934665603
    for c in s.encode("utf-8"):
        h = ((h ^ c) * 1099511628211) & MASK
    return h


def runner(build):
    for name in ("bm-engine-tests.exe", "bm-engine-tests"):
        p = os.path.join(build, name)
        if os.path.exists(p):
            return [p]
    js = os.path.join(build, "bm-engine-tests.cjs")
    if os.path.exists(js):
        return ["node", js]
    raise SystemExit(f"no bm-engine-tests in {build}")


def run_vectors(build, ops, rel, outdir):
    """The runner over one op folder's vectors under `ops` (its item alone: none of the suites
    that read the files beside the ops folder); its outputs kept in `outdir`"""
    env = dict(os.environ, BM_COMPRESS_OUT=outdir)
    folder = rel.split("/vectors/")[0]
    p = subprocess.run(runner(build) + ["--ops", ops, "--vectors", "--item", "op/" + folder], env=env,
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    tail = (p.stdout + p.stderr).strip().splitlines()[-3:]
    return p.returncode, tail


def stage(ops, rel, cases):
    """An op folder under the scratch ops tree: its op.json, and one vectors file of `cases`"""
    src = os.path.join(OPS, *rel.split("/"))
    dst = os.path.join(ops, *rel.split("/"))
    os.makedirs(os.path.join(dst, "vectors"), exist_ok=True)
    shutil.copyfile(os.path.join(src, "op.json"), os.path.join(dst, "op.json"))
    with open(os.path.join(dst, "vectors", "fresh.json"), "w", encoding="utf-8", newline="\n") as f:
        f.write(dump({"source": "pq-key-oracle.py --engine: random seeds", "cases": cases}))
    return f"{rel}/vectors/fresh.json"


def kept(outdir, op, rel, name, port=None):
    label = f"{op} / {rel} / {name}" + (f" / {port}" if port else "")
    with open(os.path.join(outdir, "%016x.bin" % fnv(label)), "rb") as f:
        return f.read()


def engine(build, scratch, count):
    ops = os.path.join(scratch, "ops")
    outdir = os.path.join(scratch, "out")
    for d in (ops, outdir):
        if os.path.exists(d):
            shutil.rmtree(d)
        os.makedirs(d)
    bad = 0
    # Key generation from random seeds
    kg = [{"name": f"mlkem{ps} #{i}", "params": {"set": f"mlkem{ps}", "seed": hexv(os.urandom(64))}, "in": {},
           "keep": True} for ps in KEM for i in range(count)]
    dg = [{"name": f"mldsa{ps} #{i}", "params": {"set": f"mldsa{ps}", "seed": hexv(os.urandom(32))}, "in": {},
           "keep": True} for ps in DSA for i in range(count)]
    rk = stage(ops, "pq/mlkem-keygen", kg)
    rd = stage(ops, "pq/mldsa-keygen", dg)
    for op, rel in (("pq.mlkem.keygen", rk), ("pq.mldsa.keygen", rd)):
        code, tail = run_vectors(build, ops, rel, outdir)
        print(f"{op}: the runner exits {code}: {' | '.join(tail)}")
        bad += 1 if code else 0
    kem = [(c["params"]["set"], kept(outdir, "pq.mlkem.keygen", rk, c["name"]),
            kept(outdir, "pq.mlkem.keygen", rk, c["name"], "dk")) for c in kg]
    dsa = [(c["params"]["set"], kept(outdir, "pq.mldsa.keygen", rd, c["name"]),
            kept(outdir, "pq.mldsa.keygen", rd, c["name"], "privateKey")) for c in dg]
    facts = 0
    for s, ek, dk in kem:
        for b in facts_kem(ek, dk):
            print(f"WRONG {s}: {b}")
            bad += 1
        facts += 2
    for s, pk, sk in dsa:
        for b in facts_dsa(pk, sk):
            print(f"WRONG {s}: {b}")
            bad += 1
        facts += 2
    # Their keys through encapsulation and signing
    en = [{"name": f"{s} #{i}", "params": {"set": s, "randomness": hexv(os.urandom(32))}, "in": {"ek": hexv(ek)},
           "keep": True} for i, (s, ek, _) in enumerate(kem)]
    sg = [{"name": f"{s} #{i}", "params": {"set": s}, "in": {"in": hexv(os.urandom(100)), "privateKey": hexv(sk)},
           "keep": True} for i, (s, _, sk) in enumerate(dsa)]
    re_ = stage(ops, "pq/mlkem-encapsulate", en)
    rs = stage(ops, "pq/mldsa-sign", sg)
    for op, rel in (("pq.mlkem.encapsulate", re_), ("pq.mldsa.sign", rs)):
        code, tail = run_vectors(build, ops, rel, outdir)
        print(f"{op}: the runner exits {code}: {' | '.join(tail)}")
        bad += 1 if code else 0
    cts = [kept(outdir, "pq.mlkem.encapsulate", re_, c["name"]) for c in en]
    sigs = [kept(outdir, "pq.mldsa.sign", rs, c["name"]) for c in sg]
    # Read PQ key over all of them, against this script's records
    items = []
    for i, (s, ek, dk) in enumerate(kem):
        items += [(f"{s} #{i} ek", "mlkemEk", ek), (f"{s} #{i} dk", "mlkemDk", dk), (f"{s} #{i} c", "mlkemCt", cts[i])]
    for i, (s, pk, sk) in enumerate(dsa):
        items += [(f"{s} #{i} pk", "mldsaPk", pk), (f"{s} #{i} sk", "mldsaSk", sk),
                  (f"{s} #{i} signature", "mldsaSig", sigs[i])]
    rr = stage(ops, "pq/key-read", [{"name": n, "params": {"kind": k}, "in": {"in": hexv(d)},
                                     "out": {"fields": {"tree": tree(k, d)}}} for n, k, d in items])
    code, tail = run_vectors(build, ops, rr, outdir)
    print(f"{OP}: {len(items)} keys, ciphertexts and signatures; the runner exits {code}: {' | '.join(tail)}")
    bad += 1 if code else 0
    print(f"--engine: {len(kem)} ML-KEM and {len(dsa)} ML-DSA key pairs, {facts} facts, "
          f"{len(items)} records; {bad} wrong")
    return bad


def main():
    a = sys.argv[1:]
    if "--engine" in a:
        build = a[a.index("--engine") + 1]
        scratch = a[a.index("--scratch") + 1]
        count = int(a[a.index("--count") + 1]) if "--count" in a else 4
        sys.exit(1 if engine(build, scratch, count) else 0)
    bad = check_sizes()
    keys, wrong, pairs = acvp_keys()
    for w in wrong:
        print(f"WRONG {w}")
    bad += len(wrong)
    unread = [label for label, kind, data in keys if not parts(kind, len(data))]
    for u in unread:
        print(f"NO PARAMETER SET for {u}")
    bad += len(unread)
    print(f"the ACVP vectors: {len(keys)} keys, ciphertexts and signatures, each of a parameter set's size; "
          f"{pairs} key pairs, {2 * pairs} facts, {len(wrong)} wrong")
    bad += files("--write" in a)
    print("all the same" if not bad else f"{bad} DIFFERENT")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()

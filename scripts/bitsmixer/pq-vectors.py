#!/usr/bin/env python3
"""ML-KEM's, ML-DSA's, SLH-DSA's and X25519's vectors, from NIST's ACVP-Server JSON files and
RFC 7748, read as data.

    python -I scripts/bitsmixer/pq-vectors.py --acvp <dir>   # writes the vectors from <dir>
    python -I scripts/bitsmixer/pq-vectors.py --rfc <dir>    # writes X25519's from its rfc7748.txt
    python -I scripts/bitsmixer/pq-vectors.py --write        # writes the made cases
    python -I scripts/bitsmixer/pq-vectors.py                # checks the files, SLH-DSA's and
                                                             # X25519's values too (a minute or two)

SLH-DSA and X25519 have an oracle, slhdsa_x25519.py beside this file, written from FIPS 205 and
RFC 7748: the check works out every committed value of their five ops with it.

ML-KEM and ML-DSA have none: they are too large to write again from FIPS 203 and 204 for
this, and Python's standard library has neither. **Their cases are ACVP's only** (as the BLAKE3
cases are its repository's): `<dir>/<ML-KEM-keyGen-FIPS203 ...>/internalProjection.json`
from github.com/usnistgov/ACVP-Server, gen-val/json-files (SOURCES.md has the commit and date).

A subset of each: the first cases of every group the ops take, under 1 MB a file:
- ML-KEM keyGen: d ‖ z as the seed, ek and dk out, each set;
- ML-KEM encapDecap: encapsulation (ek and m in, c and k out) and decapsulation (dk and c in, k
  out, ACVP's modified ciphertexts among them: implicit rejection), each set;
- ML-DSA keyGen: ξ as the seed, pk and sk out;
- ML-DSA sigGen: the external interface's pure groups (the op's ML-DSA.Sign with a context),
  deterministic and hedged (rnd), each set;
- ML-DSA sigVer: the same groups' cases, valid and not, each with the reason the op gives;
- SLH-DSA keyGen: SK.seed ‖ SK.prf ‖ PK.seed as the seed, the first 2 cases of each of the 12 sets;
- SLH-DSA sigGen: the external interface's pure groups, the case with the shortest message over one
  byte: deterministic and hedged for each f set, one of the two for each s set. The published
  signature is kept as its SHA-256 (a signature is up to 49,856 bytes);
- SLH-DSA sigVer: the same groups' valid case with the shortest such message for each set, and a
  case of each of ACVP's six modifications for the two 128s sets (the smallest signatures).

ACVP's preHash (HashML-DSA, HashSLH-DSA) and internal-interface groups are left out: the ops are the
pure forms.
"""
import base64
import hashlib
import importlib.util
import json
import os
import re
import sys

sys.dont_write_bytecode = True
_spec = importlib.util.spec_from_file_location(
    "slhdsa_x25519", os.path.join(os.path.dirname(os.path.abspath(__file__)), "slhdsa_x25519.py"))
own = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(own)
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OPS = os.path.join(REPO, "src-shared", "ops")
KEM = {"ML-KEM-512": "mlkem512", "ML-KEM-768": "mlkem768", "ML-KEM-1024": "mlkem1024"}
DSA = {"ML-DSA-44": "mldsa44", "ML-DSA-65": "mldsa65", "ML-DSA-87": "mldsa87"}
SIG = {"ML-DSA-44": 2420, "ML-DSA-65": 3309, "ML-DSA-87": 4627}
FILES = {
    "pq/mlkem-keygen/vectors/acvp.json": "pq.mlkem.keygen",
    "pq/mlkem-encapsulate/vectors/acvp.json": "pq.mlkem.encapsulate",
    "pq/mlkem-decapsulate/vectors/acvp.json": "pq.mlkem.decapsulate",
    "pq/mldsa-keygen/vectors/acvp.json": "pq.mldsa.keygen",
    "pq/mldsa-sign/vectors/acvp.json": "pq.mldsa.sign",
    "pq/mldsa-verify/vectors/acvp.json": "pq.mldsa.verify",
    "pq/slhdsa-keygen/vectors/acvp.json": "pq.slhdsa.keygen",
    "pq/slhdsa-sign/vectors/acvp.json": "pq.slhdsa.sign",
    "pq/slhdsa-verify/vectors/acvp.json": "pq.slhdsa.verify",
}
X_FILES = [f"pki/x25519-{op}/vectors/{f}.json" for op in ("keygen", "agree") for f in ("rfc7748", "made")]
# The ops' value for each SLH-DSA set: SLH-DSA-SHA2-128s is sha2v128s, SLH-DSA-SHAKE-128s shake128s
SLH = {s: s[8:].lower().replace("sha2-", "sha2v").replace("-", "") for s in own.SETS}
SLH_NAME = {v: k for k, v in SLH.items()}
SLH_REFUSED = "The signature doesn't verify: another message, context, key or parameter set, or a changed signature"



def hexv(h):
    return {"hex": h.lower()}


def b64(b):
    """A signature: base64 is a third shorter than hex"""
    return {"base64": base64.b64encode(b).decode()}


def bytes_of(v):
    if "base64" in v:
        return base64.b64decode(v["base64"])
    return v["text"].encode() if "text" in v else bytes.fromhex(v["hex"])


def cases_of(rel):
    with open(os.path.join(OPS, *rel.split("/")), encoding="utf-8") as f:
        return json.load(f)["cases"]


def load(d, name):
    with open(os.path.join(d, name, "internalProjection.json"), encoding="utf-8") as f:
        return json.load(f)


def write(rel, source, cases):
    path = os.path.join(OPS, *rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    text = json.dumps({"source": source, "cases": cases}, ensure_ascii=False, indent=2) + "\n"
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"wrote {rel}: {len(cases)} cases, {len(text)} bytes")


def acvp(d):
    src = "NIST ACVP-Server gen-val/json-files ({}/internalProjection.json, revision FIPS{}): {}"
    j = load(d, "ML-KEM-keyGen-FIPS203")
    cases = []
    for g in j["testGroups"]:
        for t in g["tests"][:4]:
            cases.append({"name": f"{g['parameterSet']} keyGen tcId {t['tcId']}",
                          "params": {"set": KEM[g["parameterSet"]], "seed": hexv(t["d"] + t["z"])}, "in": {},
                          "out": {"ek": hexv(t["ek"]), "dk": hexv(t["dk"])}})
    write("pq/mlkem-keygen/vectors/acvp.json", src.format("ML-KEM-keyGen-FIPS203", "203", "the first 4 cases of each set; the seed is d ‖ z"), cases)
    j = load(d, "ML-KEM-encapDecap-FIPS203")
    enc, dec = [], []
    for g in j["testGroups"]:
        s = KEM[g["parameterSet"]]
        if g["function"] == "encapsulation":
            for t in g["tests"][:4]:
                enc.append({"name": f"{g['parameterSet']} encapsulation tcId {t['tcId']}",
                            "params": {"set": s, "randomness": hexv(t["m"])}, "in": {"ek": hexv(t["ek"])},
                            "out": {"ciphertext": hexv(t["c"]), "secret": hexv(t["k"])}})
        elif g["function"] == "decapsulation":
            for t in g["tests"][:5]:
                dec.append({"name": f"{g['parameterSet']} decapsulation tcId {t['tcId']}",
                            "params": {"set": s}, "in": {"dk": hexv(g.get("dk", t.get("dk"))), "ciphertext": hexv(t["c"])},
                            "out": {"secret": hexv(t["k"])}})
    write("pq/mlkem-encapsulate/vectors/acvp.json", src.format("ML-KEM-encapDecap-FIPS203", "203", "the first 4 encapsulation cases of each set"), enc)
    write("pq/mlkem-decapsulate/vectors/acvp.json", src.format("ML-KEM-encapDecap-FIPS203", "203", "the first 5 decapsulation cases of each set, ACVP's modified ciphertexts among them (implicit rejection: a pseudo-random secret)"), dec)
    j = load(d, "ML-DSA-keyGen-FIPS204")
    cases = []
    for g in j["testGroups"]:
        for t in g["tests"][:3]:
            cases.append({"name": f"{g['parameterSet']} keyGen tcId {t['tcId']}",
                          "params": {"set": DSA[g["parameterSet"]], "seed": hexv(t["seed"])}, "in": {},
                          "out": {"publicKey": hexv(t["pk"]), "privateKey": hexv(t["sk"])}})
    write("pq/mldsa-keygen/vectors/acvp.json", src.format("ML-DSA-keyGen-FIPS204", "204", "the first 3 cases of each set"), cases)
    j = load(d, "ML-DSA-sigGen-FIPS204")
    cases = []
    for g in j["testGroups"]:
        if g.get("signatureInterface") != "external" or g.get("preHash") != "pure":
            continue
        for t in g["tests"][:3]:
            params = {"set": DSA[g["parameterSet"]], "context": hexv(t["context"])}
            if not g["deterministic"]:
                params["randomness"] = "hedged"
                params["rnd"] = hexv(t["rnd"])
            cases.append({"name": f"{g['parameterSet']} sigGen {'deterministic' if g['deterministic'] else 'hedged'} tcId {t['tcId']}",
                          "params": params, "in": {"in": hexv(t["message"]), "privateKey": hexv(t["sk"])},
                          "out": {"signature": hexv(t["signature"])}})
    write("pq/mldsa-sign/vectors/acvp.json", src.format("ML-DSA-sigGen-FIPS204", "204", "the external interface's pure groups (ML-DSA.Sign with a context), deterministic and hedged, the first 3 cases of each"), cases)
    j = load(d, "ML-DSA-sigVer-FIPS204")
    cases = []
    for g in j["testGroups"]:
        if g.get("signatureInterface") != "external" or g.get("preHash") != "pure":
            continue
        picked = [t for t in g["tests"] if t["testPassed"]][:2] + [t for t in g["tests"] if not t["testPassed"]][:3]
        for t in picked:
            sig = t["signature"]
            n = len(sig) // 2
            if t["testPassed"]:
                reason = ""
            elif n != SIG[g["parameterSet"]]:
                reason = f"The signature is {n:,} bytes; an {g['parameterSet']} signature is {SIG[g['parameterSet']]:,}"
            else:
                reason = "The signature doesn't verify: another message, context or key, or a changed signature"
            cases.append({"name": f"{g['parameterSet']} sigVer tcId {t['tcId']}: {t.get('reason', '')}",
                          "params": {"set": DSA[g["parameterSet"]], "context": hexv(t["context"])},
                          "in": {"in": hexv(t["message"]), "publicKey": hexv(t["pk"]), "signature": hexv(sig)},
                          "out": {"valid": hexv("01" if t["testPassed"] else "00"), "reason": {"text": reason}}})
    write("pq/mldsa-verify/vectors/acvp.json", src.format("ML-DSA-sigVer-FIPS204", "204", "the external interface's pure groups, 2 valid and 3 modified cases of each (ACVP's reason in the name, the op's in Reason)"), cases)


    slh_acvp(d, src)


def slh_acvp(d, src):
    def pure(j):
        return [g for g in j["testGroups"] if g.get("signatureInterface") == "external" and g.get("preHash") == "pure"]

    def shortest(tests):
        return min((t for t in tests if len(t["message"]) > 2), key=lambda t: len(t["message"]))

    def at(g):
        return own.SETS.index(g["parameterSet"])

    cases = []
    for g in sorted(load(d, "SLH-DSA-keyGen-FIPS205")["testGroups"], key=at):
        for t in g["tests"][:2]:
            cases.append({"name": f"{g['parameterSet']} keyGen tcId {t['tcId']}",
                          "params": {"set": SLH[g["parameterSet"]], "seed": hexv(t["skSeed"] + t["skPrf"] + t["pkSeed"])}, "in": {},
                          "out": {"publicKey": hexv(t["pk"]), "privateKey": hexv(t["sk"])}})
    write("pq/slhdsa-keygen/vectors/acvp.json", src.format("SLH-DSA-keyGen-FIPS205", "205", "the first 2 cases of each set; the seed is skSeed ‖ skPrf ‖ pkSeed"), cases)
    cases = []
    for g in sorted(pure(load(d, "SLH-DSA-sigGen-FIPS205")), key=lambda g: (at(g), not g["deterministic"])):
        s = g["parameterSet"]
        # An s set signs slowly: one case each, SHA2's deterministic and SHAKE's hedged
        if s[-1] == "s" and g["deterministic"] != ("SHA2" in s):
            continue
        t = shortest(g["tests"])
        params = {"set": SLH[s], "context": hexv(t["context"])}
        if not g["deterministic"]:
            params["randomness"] = "hedged"
            params["rnd"] = hexv(t["additionalRandomness"])
        cases.append({"name": f"{s} sigGen {'deterministic' if g['deterministic'] else 'hedged'} tcId {t['tcId']}", "params": params,
                      "in": {"in": hexv(t["message"]), "privateKey": hexv(t["sk"])},
                      "out": {"signature": {"sha256": hashlib.sha256(bytes.fromhex(t["signature"])).hexdigest()}}})
    write("pq/slhdsa-sign/vectors/acvp.json", src.format("SLH-DSA-sigGen-FIPS205", "205", "the external interface's pure groups (slh_sign with a context), the case with the shortest message over one byte: deterministic and hedged for each f set, one of the two for each s set; the published signature by its SHA-256"), cases)
    cases = []
    for g in sorted(pure(load(d, "SLH-DSA-sigVer-FIPS205")), key=at):
        s, want = g["parameterSet"], own.signature_size(g["parameterSet"])
        kinds = sorted({t["reason"] for t in g["tests"] if not t["testPassed"]}) if s.endswith("128s") else []
        picked = [shortest([t for t in g["tests"] if t["testPassed"]])]
        for t in picked + [shortest([t for t in g["tests"] if t["reason"] == k]) for k in kinds]:
            sig = bytes.fromhex(t["signature"])
            if t["testPassed"]:
                reason = ""
            elif len(sig) != want:
                reason = f"The signature is {len(sig):,} bytes; an {s} signature is {want:,}"
            else:
                reason = SLH_REFUSED
            cases.append({"name": f"{s} sigVer tcId {t['tcId']}: {t['reason']}", "params": {"set": SLH[s], "context": hexv(t["context"])},
                          "in": {"in": hexv(t["message"]), "publicKey": hexv(t["pk"]), "signature": b64(sig)},
                          "out": {"valid": hexv("01" if t["testPassed"] else "00"), "reason": {"text": reason}}})
    write("pq/slhdsa-verify/vectors/acvp.json", src.format("SLH-DSA-sigVer-FIPS205", "205", "the external interface's pure groups: for each set the valid case with the shortest message over one byte, and for the two 128s sets a case of each of ACVP's six modifications (its reason in the name, the op's in Reason)"), cases)


def rfc7748(d):
    """X25519's vectors, read from the RFC's own text"""
    with open(os.path.join(d, "rfc7748.txt"), encoding="ascii") as f:
        text = f.read()

    def hexes(a, b):
        return re.findall(r"\b[0-9a-f]{64}\b", text[text.rindex(a) : text.rindex(b)])

    def agree(name, k, u, out):
        return {"name": name, "params": {}, "in": {"privateKey": hexv(k), "publicKey": hexv(u)}, "out": {"secret": hexv(out)}}

    k1, u1, o1, k2, u2, o2, start, once, thousand, _million = hexes("5.2.  Test Vectors", "6.  Diffie-Hellman")
    a, a_pub, b, b_pub, k = hexes("6.1.  Curve25519", "6.2.  Curve448")
    src = "RFC 7748 (January 2016), section {}: {}"
    write("pki/x25519-agree/vectors/rfc7748.json", src.format("5.2 and 6.1", "the two test vectors, the iterated one after one round, and the Diffie-Hellman example from both sides (the graph tests run the 1,000 rounds)"), [
        agree("5.2, the first vector", k1, u1, o1),
        agree("5.2, the second vector: the u-coordinate's top bit is set, and ignored", k2, u2, o2),
        agree("5.2, the iterated vector, one round", start, start, once),
        agree("6.1, Alice's private key and Bob's public key", a, b_pub, k),
        agree("6.1, Bob's private key and Alice's public key", b, a_pub, k)])

    def pair(name, k, p):
        return {"name": name, "params": {"key": hexv(k)}, "in": {}, "out": {"publicKey": hexv(p), "privateKey": hexv(k)}}

    write("pki/x25519-keygen/vectors/rfc7748.json", src.format("6.1", "Alice's and Bob's key pairs; the private keys are given unclamped"), [
        pair("6.1, Alice", a, a_pub), pair("6.1, Bob", b, b_pub)])
    k = u = bytes.fromhex(start)
    for _ in range(1000):
        k, u = own.x25519(k, u), k
    assert k.hex() == thousand, "the oracle's 1,000 rounds aren't the RFC's"
    print("the oracle's 1,000 rounds give the RFC's value:", thousand)


def engine_length(name, got, want):
    return {"key": "engine.errors.constraintLen", "values": {"name": name, "actual": str(got), "expected": want}}


def made_slh(src, err):
    def length(op, key, name, want, got):
        return err(op, key, {"set": name, "want": f"{want:,}", "got": f"{got:,}"})

    def by_hash(sig):
        return {"signature": {"sha256": hashlib.sha256(sig).hexdigest()}}

    def flip(b, at):
        at %= len(b)
        return b[:at] + bytes([b[at] ^ 1]) + b[at + 1 :]

    seed = bytes(range(96))
    op, key = "pq.slhdsa.keygen", "seedLength"
    write("pq/slhdsa-keygen/vectors/made.json", src, [
        {"name": "no seed: the default is empty", "params": {"set": "sha2v128f"}, "in": {}, "error": length(op, key, "SLH-DSA-SHA2-128f", 48, 0)},
        {"name": "a 47-byte seed", "params": {"set": "sha2v128s", "seed": hexv(seed[:47].hex())}, "in": {}, "error": length(op, key, "SLH-DSA-SHA2-128s", 48, 47)},
        {"name": "a 128-bit set's seed for a 192-bit set", "params": {"set": "shake192f", "seed": hexv(seed[:48].hex())}, "in": {}, "error": length(op, key, "SLH-DSA-SHAKE-192f", 72, 48)},
        {"name": "a 97-byte seed", "params": {"set": "sha2v256f", "seed": hexv(seed.hex() + "00")}, "in": {}, "error": length(op, key, "SLH-DSA-SHA2-256f", 96, 97)}])
    op, name = "pq.slhdsa.sign", "SLH-DSA-SHA2-128f"
    _, sk = own.keygen(name, seed[:48])
    empty = own.sign(name, sk, b"")
    long = bytes(i % 251 for i in range(5000))
    given = {"in": {"text": "a message"}, "privateKey": hexv(sk.hex())}
    write("pq/slhdsa-sign/vectors/made.json", src + "; the signatures are slhdsa_x25519.py's", [
        {"name": "an empty message", "params": {"set": "sha2v128f"}, "in": {**given, "in": hexv("")}, "out": by_hash(empty)},
        {"name": "a 5,000-byte message with the longest context", "params": {"set": "sha2v128f", "context": hexv("5a" * 255)}, "in": {**given, "in": hexv(long.hex())},
         "out": by_hash(own.sign(name, sk, long, b"\x5a" * 255))},
        {"name": "a hedged signature whose rnd is PK.seed is the deterministic one", "params": {"set": "sha2v128f", "randomness": "hedged", "rnd": hexv(sk[32:48].hex())},
         "in": {**given, "in": hexv("")}, "out": by_hash(empty)},
        {"name": "a private key a byte short", "params": {"set": "sha2v128f"}, "in": {**given, "privateKey": hexv(sk[:-1].hex())}, "error": length(op, "skLength", name, 64, 63)},
        {"name": "a 128-bit set's private key for a 256-bit set", "params": {"set": "shake256s"}, "in": given, "error": length(op, "skLength", "SLH-DSA-SHAKE-256s", 128, 64)},
        {"name": "a hedged signature with no rnd", "params": {"set": "sha2v128f", "randomness": "hedged"}, "in": given, "error": length(op, "rndLength", name, 16, 0)},
        {"name": "a 16-byte rnd for a 192-bit set", "params": {"set": "sha2v192f", "randomness": "hedged", "rnd": hexv("00" * 16)}, "in": given,
         "error": length(op, "rndLength", "SLH-DSA-SHA2-192f", 24, 16)},
        {"name": "a 256-byte context", "params": {"set": "sha2v128f", "context": hexv("00" * 256)}, "in": given, "error": engine_length("context", 256, "0 to 255")}])
    op, name = "pq.slhdsa.verify", "SLH-DSA-SHA2-128s"
    v = next(c for c in cases_of("pq/slhdsa-verify/vectors/acvp.json") if c["params"]["set"] == "sha2v128s" and c["out"]["valid"]["hex"] == "01")
    message, pk, sig = (bytes_of(v["in"][k]) for k in ("in", "publicKey", "signature"))

    def case(case_name, result=None, params=None, **ins):
        out = {"out": {"valid": hexv("00"), "reason": {"text": result or SLH_REFUSED}}} if not isinstance(result, dict) else {"error": result}
        return {"name": case_name, "params": {**v["params"], **(params or {})}, "in": {**v["in"], **ins}, **out}

    write("pq/slhdsa-verify/vectors/made.json", src, [
        case("the valid case with one bit of its message changed: false", **{"in": hexv(flip(message, 0).hex())}),
        case("the signature's last bit changed: false", signature=b64(flip(sig, -1))),
        case("another context: false", params={"context": hexv("ff")}),
        case("another key, its root changed: false", publicKey=hexv(flip(pk, -1).hex())),
        case("another key, its seed changed: false", publicKey=hexv(flip(pk, 0).hex())),
        case("as SHAKE-128s, whose sizes are the same: false", params={"set": "shake128s"}),
        case("as SHA2-128f, whose signature is another size: false", "The signature is 7,856 bytes; an SLH-DSA-SHA2-128f signature is 17,088", {"set": "sha2v128f"}),
        case("an empty signature: false", "The signature is 0 bytes; an SLH-DSA-SHA2-128s signature is 7,856", signature=hexv("")),
        case("a public key a byte long", length(op, "pkLength", name, 32, 33), publicKey=hexv(pk.hex() + "00")),
        case("as SHA2-192s: the public key's length refused", length(op, "pkLength", "SLH-DSA-SHA2-192s", 48, 32), {"set": "sha2v192s"}),
        case("a 256-byte context", engine_length("context", 256, "0 to 255"), {"context": hexv("00" * 256)})])


# The u-coordinates whose points have an order that divides the cofactor, on Curve25519 and its
# twist, and those past p that stand for the same ones
P = own.P25519
LOW_ORDER = [
    ("0", 0), ("1", 1), ("p - 1", P - 1), ("p, which is 0", P), ("p + 1, which is 1", P + 1),
    ("a point of order 8", 325606250916557431795983626356110631294008115727848805560023387167927233504),
    ("the other point of order 8", 39382357235489614581723060781553021112529911719440698176882885853963445705823)]


def made_x25519(src, err):
    def little(n):
        return n.to_bytes(32, "little")

    def pair(name, k):
        return {"name": name, "params": {"key": hexv(k.hex())}, "in": {}, "out": {"publicKey": hexv(own.x25519(k, own.BASE).hex()), "privateKey": hexv(k.hex())}}

    def keys(name, k, u):
        return {"name": name, "params": {}, "in": {"privateKey": hexv(k.hex()), "publicKey": hexv(u.hex())}}

    def agree(name, k, u):
        return {**keys(name, k, u), "out": {"secret": hexv(own.x25519(k, u).hex())}}

    sk, other = bytes(range(1, 33)), bytes(range(64, 96))
    clamped = bytes([sk[0] & 248]) + sk[1:31] + bytes([sk[31] & 127 | 64])
    src += "; the values are slhdsa_x25519.py's"
    write("pki/x25519-keygen/vectors/made.json", src, [
        pair("a private key whose clamping changes it comes out as it went in", sk), pair("its clamped form: the same public key", clamped),
        pair("a private key of zeros", bytes(32)), pair("a private key of ones", b"\xff" * 32),
        {"name": "no private key: the default is empty", "params": {}, "in": {}, "error": engine_length("key", 0, "32")},
        {"name": "a 31-byte private key", "params": {"key": hexv(sk[:31].hex())}, "in": {}, "error": engine_length("key", 31, "32")},
        {"name": "a 33-byte private key", "params": {"key": hexv(sk.hex() + "00")}, "in": {}, "error": engine_length("key", 33, "32")}])
    op = "pki.x25519.agree"
    theirs, mine = own.x25519(other, own.BASE), own.x25519(sk, own.BASE)
    cases = [agree("an unclamped private key", sk, theirs), agree("its clamped form: the same secret", clamped, theirs), agree("the other side: the same secret", other, mine),
             agree("a public key past p: 9 + p is the base point", sk, little(P + 9)), agree("a public key on the twist", sk, little(2))]
    for name, u in LOW_ORDER:
        for top, said in ((0, ""), (1 << 255, ", its top bit set")):
            assert own.x25519(sk, little(u | top)) == own.x25519(other, little(u | top)) == bytes(32), name
            cases.append({**keys(f"a public key of low order: {name}{said}", sk, little(u | top)), "error": err(op, "zeroSecret", {})})
    for n in (0, 31, 33):
        cut = lambda b: (b + b"\0")[:n]
        cases.append({**keys(f"a {n}-byte private key", cut(sk), theirs), "error": err(op, "privateKeyLength", {"got": str(n)})})
        cases.append({**keys(f"a {n}-byte public key", sk, cut(theirs)), "error": err(op, "publicKeyLength", {"got": str(n)})})
    write("pki/x25519-agree/vectors/made.json", src, cases)


def made():
    """The errors, from ACVP's own inputs cut or grown: each length refused in words (FIPS 203's and
    204's sizes), a key OpenSSL's check refuses, a signature of another length (false, its
    reason), the seeds' and the randomness' lengths (the engine's constraint)"""
    src = "Made for task 139: the errors, from the ACVP vectors' own inputs (pq/*/vectors/acvp.json) cut or grown; each expected error is the op's rule (FIPS 203's and 204's sizes, in words), never an engine's output"
    def first(rel):
        with open(os.path.join(OPS, *rel.split("/")), encoding="utf-8") as f:
            return json.load(f)["cases"]
    g = lambda n: f"{n:,}"
    kg = first("pq/mlkem-keygen/vectors/acvp.json")
    enc = first("pq/mlkem-encapsulate/vectors/acvp.json")
    dec = first("pq/mlkem-decapsulate/vectors/acvp.json")
    e768 = next(c for c in enc if c["params"]["set"] == "mlkem768")
    d768 = next(c for c in dec if c["params"]["set"] == "mlkem768")
    ek, dk, ct = e768["in"]["ek"]["hex"], d768["in"]["dk"]["hex"], d768["in"]["ciphertext"]["hex"]
    m = e768["params"]["randomness"]["hex"]
    err = lambda op, key, vals: {"key": f"{op}.errors.{key}", "values": vals}
    write("pq/mlkem-keygen/vectors/made.json", src, [
        {"name": "a 63-byte seed", "params": {"set": "mlkem768", "seed": hexv(kg[4]["params"]["seed"]["hex"][:126])}, "in": {},
         "error": {"key": "engine.errors.constraintLen", "values": {"name": "seed", "actual": "63", "expected": "64"}}},
        {"name": "no seed: the default is empty", "params": {"set": "mlkem768"}, "in": {},
         "error": {"key": "engine.errors.constraintLen", "values": {"name": "seed", "actual": "0", "expected": "64"}}},
    ])
    op = "pq.mlkem.encapsulate"
    write("pq/mlkem-encapsulate/vectors/made.json", src, [
        {"name": "an ML-KEM-768 encapsulation key a byte short", "params": {"set": "mlkem768", "randomness": hexv(m)}, "in": {"ek": hexv(ek[:-2])},
         "error": err(op, "ekLength", {"set": "ML-KEM-768", "want": g(1184), "got": g(1183)})},
        {"name": "an ML-KEM-768 key as ML-KEM-512's", "params": {"set": "mlkem512", "randomness": hexv(m)}, "in": {"ek": hexv(ek)},
         "error": err(op, "ekLength", {"set": "ML-KEM-512", "want": g(800), "got": g(1184)})},
        {"name": "an encapsulation key whose coefficients aren't reduced mod q (FIPS 203's check)", "params": {"set": "mlkem768", "randomness": hexv(m)},
         "in": {"ek": hexv("ff" * 1152 + ek[2304:])}, "error": err(op, "badKey", {"set": "ML-KEM-768"})},
        {"name": "a 31-byte randomness", "params": {"set": "mlkem768", "randomness": hexv(m[:62])}, "in": {"ek": hexv(ek)},
         "error": {"key": "engine.errors.constraintLen", "values": {"name": "randomness", "actual": "31", "expected": "32"}}},
    ])
    op = "pq.mlkem.decapsulate"
    write("pq/mlkem-decapsulate/vectors/made.json", src, [
        {"name": "an ML-KEM-768 decapsulation key a byte long", "params": {"set": "mlkem768"}, "in": {"dk": hexv(dk + "00"), "ciphertext": hexv(ct)},
         "error": err(op, "dkLength", {"set": "ML-KEM-768", "want": g(2400), "got": g(2401)})},
        {"name": "an ML-KEM-768 ciphertext a byte short", "params": {"set": "mlkem768"}, "in": {"dk": hexv(dk), "ciphertext": hexv(ct[:-2])},
         "error": err(op, "ctLength", {"set": "ML-KEM-768", "want": g(1088), "got": g(1087)})},
        {"name": "a decapsulation key whose hash of its encapsulation key differs (FIPS 203's check)", "params": {"set": "mlkem768"},
         "in": {"dk": hexv(dk[:-128] + "00" * 32 + dk[-64:]), "ciphertext": hexv(ct)}, "error": err(op, "badKey", {"set": "ML-KEM-768"})},
    ])
    kd = first("pq/mldsa-keygen/vectors/acvp.json")
    sg = first("pq/mldsa-sign/vectors/acvp.json")
    vf = first("pq/mldsa-verify/vectors/acvp.json")
    s65 = next(c for c in sg if c["params"]["set"] == "mldsa65")
    v65 = next(c for c in vf if c["params"]["set"] == "mldsa65" and c["out"]["valid"]["hex"] == "01")
    write("pq/mldsa-keygen/vectors/made.json", src, [
        {"name": "a 33-byte seed", "params": {"set": "mldsa65", "seed": hexv(kd[3]["params"]["seed"]["hex"] + "00")}, "in": {},
         "error": {"key": "engine.errors.constraintLen", "values": {"name": "seed", "actual": "33", "expected": "32"}}},
    ])
    op = "pq.mldsa.sign"
    write("pq/mldsa-sign/vectors/made.json", src, [
        {"name": "an ML-DSA-65 private key a byte short", "params": s65["params"], "in": {"in": s65["in"]["in"], "privateKey": hexv(s65["in"]["privateKey"]["hex"][:-2])},
         "error": err(op, "skLength", {"set": "ML-DSA-65", "want": g(4032), "got": g(4031)})},
        {"name": "a hedged signature with no rnd", "params": {"set": "mldsa65", "randomness": "hedged"}, "in": s65["in"],
         "error": {"key": "engine.errors.constraintLen", "values": {"name": "rnd", "actual": "0", "expected": "32"}}},
        {"name": "a 256-byte context", "params": {"set": "mldsa65", "context": hexv("00" * 256)}, "in": s65["in"],
         "error": {"key": "engine.errors.constraintLen", "values": {"name": "context", "actual": "256", "expected": "0 to 255"}}},
    ])
    op = "pq.mldsa.verify"
    sig = v65["in"]["signature"]["hex"]
    write("pq/mldsa-verify/vectors/made.json", src, [
        {"name": "an ML-DSA-65 public key a byte long", "params": v65["params"], "in": dict(v65["in"], publicKey=hexv(v65["in"]["publicKey"]["hex"] + "00")),
         "error": err(op, "pkLength", {"set": "ML-DSA-65", "want": g(1952), "got": g(1953)})},
        {"name": "a signature a byte short: false, its reason", "params": v65["params"], "in": dict(v65["in"], signature=hexv(sig[:-2])),
         "out": {"valid": hexv("00"), "reason": {"text": "The signature is 3,308 bytes; an ML-DSA-65 signature is 3,309"}}},
        {"name": "the valid case under another context: false", "params": dict(v65["params"], context=hexv("ff")), "in": v65["in"],
         "out": {"valid": hexv("00"), "reason": {"text": "The signature doesn't verify: another message, context or key, or a changed signature"}}},
        {"name": "the valid case as ML-DSA-44's: the public key's length refused", "params": dict(v65["params"], set="mldsa44"), "in": v65["in"],
         "error": err(op, "pkLength", {"set": "ML-DSA-44", "want": g(1312), "got": g(1952)})},
    ])
    src = "Made by pq-vectors.py: the errors and the edges of {}; each expected error is the op's rule, never an engine's output"
    made_slh(src.format("FIPS 205's sizes, keys and signatures"), err)
    made_x25519(src.format("RFC 7748's X25519"), err)


def again():
    """Every committed value of the SLH-DSA and X25519 ops, worked out by slhdsa_x25519.py"""
    bad = count = 0

    def each(op, files, work):
        nonlocal bad, count
        for f in files:
            for c in cases_of(f"{op}/vectors/{f}.json"):
                if "out" not in c:
                    continue
                count += 1
                given = {k: bytes_of(v) for k, v in {**c["params"], **c["in"]}.items() if isinstance(v, dict)}
                for port, value in work(SLH_NAME.get(c["params"].get("set")), c["params"], given).items():
                    want = c["out"][port]
                    if want != {"sha256": hashlib.sha256(value).hexdigest()} and ("sha256" in want or bytes_of(want) != value):
                        bad += 1
                        print(f"BAD {op}: {c['name']}: {port}")

    def two(pk, sk):
        return {"publicKey": pk, "privateKey": sk}

    made_and_acvp, made_and_rfc = ("acvp", "made"), ("rfc7748", "made")
    each("pq/slhdsa-keygen", made_and_acvp, lambda s, p, g: two(*own.keygen(s, g["seed"])))
    each("pq/slhdsa-sign", made_and_acvp, lambda s, p, g: {
        "signature": own.sign(s, g["privateKey"], g["in"], g.get("context", b""), g["rnd"] if p.get("randomness") == "hedged" else None)})
    each("pq/slhdsa-verify", made_and_acvp, lambda s, p, g: {"valid": bytes([own.verify(s, g["publicKey"], g["in"], g["signature"], g.get("context", b""))])})
    each("pki/x25519-keygen", made_and_rfc, lambda s, p, g: two(own.x25519(g["key"], own.BASE), g["key"]))
    each("pki/x25519-agree", made_and_rfc, lambda s, p, g: {"secret": own.x25519(g["privateKey"], g["publicKey"])})
    print(f"SLH-DSA and X25519 worked out again: {count} cases, {bad} bad")
    return bad


def check():
    bad = 0
    for rel in list(FILES) + [r.replace("acvp.json", "made.json") for r in FILES] + X_FILES:
        path = os.path.join(OPS, *rel.split("/"))
        size = os.path.getsize(path)
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
        if size > 1_000_000 or not doc["cases"]:
            bad += 1
            print(f"BAD {rel}: {size} bytes, {len(doc['cases'])} cases")
        else:
            print(f"{rel}: {len(doc['cases'])} cases, {size} bytes")
    return bad


def main():
    args = sys.argv[1:]
    if "--acvp" in args:
        acvp(args[args.index("--acvp") + 1])
    if "--rfc" in args:
        rfc7748(args[args.index("--rfc") + 1])
    if "--write" in args:
        made()
    sys.exit(1 if check() + again() else 0)


if __name__ == "__main__":
    main()

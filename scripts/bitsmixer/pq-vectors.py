#!/usr/bin/env python3
"""ML-KEM's and ML-DSA's vectors (task 139), from NIST's ACVP-Server JSON files, read as data.

    python -I scripts/bitsmixer/pq-vectors.py --acvp <dir>   # writes the vectors from <dir>
    python -I scripts/bitsmixer/pq-vectors.py --write         # writes the made error cases
    python -I scripts/bitsmixer/pq-vectors.py                 # checks the files' shape

There is no oracle here: ML-KEM and ML-DSA are too large to write again from FIPS 203 and 204 for
this, and Python's standard library has neither. **Their cases are ACVP's only** (as task 136's
BLAKE3 cases are its repository's): `<dir>/<ML-KEM-keyGen-FIPS203 ...>/internalProjection.json`
from github.com/usnistgov/ACVP-Server, gen-val/json-files (SOURCES.md has the commit and date).

A subset of each: the first cases of every group the ops take, under 1 MB a file:
- ML-KEM keyGen: d ‖ z as the seed, ek and dk out, each set;
- ML-KEM encapDecap: encapsulation (ek and m in, c and k out) and decapsulation (dk and c in, k
  out, ACVP's modified ciphertexts among them: implicit rejection), each set;
- ML-DSA keyGen: ξ as the seed, pk and sk out;
- ML-DSA sigGen: the external interface's pure groups (the op's ML-DSA.Sign with a context),
  deterministic and hedged (rnd), each set;
- ML-DSA sigVer: the same groups' cases, valid and not, each with the reason the op gives.

ACVP's preHash (HashML-DSA) and internal-interface groups are left out: the ops are pure ML-DSA.
"""
import json
import os
import sys

sys.dont_write_bytecode = True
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
}


def hexv(h):
    return {"hex": h.lower()}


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


def check():
    bad = 0
    for rel in list(FILES) + [r.replace("acvp.json", "made.json") for r in FILES]:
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
    if "--write" in args:
        made()
    sys.exit(1 if check() else 0)


if __name__ == "__main__":
    main()

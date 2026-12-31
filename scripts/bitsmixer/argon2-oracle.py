#!/usr/bin/env python3
"""Argon2's and Argon2 verify's vectors and examples, worked out outside the engine.

    python -I -B scripts/bitsmixer/argon2-oracle.py [--write] [--openssl <openssl>]

- **The standard's:** RFC 9106 sections 5.1 to 5.3, one tag for each variant, as printed there.
- **OpenSSL's command line** (`openssl kdf`, 3.2 or later; Git for Windows' by default) gives every
  other tag whose salt it takes: it refuses one under 8 bytes, which RFC 9106 allows.
- **argon2() below**, written from RFC 9106 on Python's hashlib.blake2b, gives those with a shorter
  salt. It must first give the RFC's three tags and every one of OpenSSL's here.

Without --write the files must hold what this script makes (as JSON values: check-format lays them
out); --write writes them.
"""
import argparse
import base64
import hashlib
import json
import os
import struct
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OPS = os.path.join(REPO, "src-shared", "ops", "kdf")
TYPES = {"argon2d": 0, "argon2i": 1, "argon2id": 2}
M64 = (1 << 64) - 1


# ---- RFC 9106 ------------------------------------------------------------------------------------

def variable_hash(data, length):
    prefix = struct.pack("<I", length)
    if length <= 64:
        return hashlib.blake2b(prefix + data, digest_size=length).digest()
    v = hashlib.blake2b(prefix + data).digest()
    out = b""
    while length > 64:
        out += v[:32]
        length -= 32
        v = hashlib.blake2b(v, digest_size=min(length, 64)).digest()
    return out + v


def quarter(v, a, b, c, d):
    for r1, r2 in ((32, 24), (16, 63)):
        for x, y, z, r in ((a, b, d, r1), (c, d, b, r2)):
            v[x] = (v[x] + v[y] + 2 * (v[x] & 0xFFFFFFFF) * (v[y] & 0xFFFFFFFF)) & M64
            t = v[z] ^ v[x]
            v[z] = (t >> r) | (t << (64 - r)) & M64


def permute(v, at):
    for a, b, c, d in ((0, 4, 8, 12), (1, 5, 9, 13), (2, 6, 10, 14), (3, 7, 11, 15),
                       (0, 5, 10, 15), (1, 6, 11, 12), (2, 7, 8, 13), (3, 4, 9, 14)):
        quarter(v, at[a], at[b], at[c], at[d])


ROWS = [[16 * r + k for k in range(16)] for r in range(8)]
COLUMNS = [[16 * r + 2 * c + k for r in range(8) for k in range(2)] for c in range(8)]


def compress(x, y):
    r = [a ^ b for a, b in zip(x, y)]
    q = list(r)
    for at in ROWS + COLUMNS:
        permute(q, at)
    return [a ^ b for a, b in zip(r, q)]


def argon2(variant, password, salt, memory, passes, lanes, length, secret=b"", associated=b"", version=0x13):
    y = TYPES[variant]
    h0 = hashlib.blake2b(struct.pack("<6I", lanes, length, memory, passes, version, y) + b"".join(
        struct.pack("<I", len(v)) + v for v in (password, salt, secret, associated))).digest()
    width = 4 * (memory // (4 * lanes))
    segment = width // 4
    blocks = [[None] * width for _ in range(lanes)]
    for lane in range(lanes):
        for c in (0, 1):
            blocks[lane][c] = list(struct.unpack("<128Q", variable_hash(h0 + struct.pack("<II", c, lane), 1024)))
    for t in range(passes):
        for s in range(4):
            for lane in range(lanes):
                independent = y == 1 or (y == 2 and t == 0 and s < 2)
                for i in range(segment):
                    if independent and i % 128 == 0:
                        z = [t, lane, s, width * lanes, passes, y, i // 128 + 1] + [0] * 121
                        addresses = compress([0] * 128, compress([0] * 128, z))
                    if t == 0 and s == 0 and i < 2:
                        continue
                    c = s * segment + i
                    previous = blocks[lane][c - 1]
                    j = addresses[i % 128] if independent else previous[0]
                    j1, j2 = j & 0xFFFFFFFF, j >> 32
                    other = lane if t == 0 and s == 0 else j2 % lanes
                    # The columns it may read, oldest first (section 3.4.2)
                    first = 0 if t == 0 else (s + 1) * segment
                    count = s * segment if t == 0 else 3 * segment
                    if other == lane:
                        count += i - 1
                    elif i == 0:
                        count -= 1
                    zz = count - 1 - (count * (j1 * j1 >> 32) >> 32)
                    new = compress(previous, blocks[other][(first + zz) % width])
                    if t and version != 0x10:
                        new = [a ^ b for a, b in zip(new, blocks[lane][c])]
                    blocks[lane][c] = new
    last = [0] * 128
    for lane in range(lanes):
        last = [a ^ b for a, b in zip(last, blocks[lane][-1])]
    return variable_hash(struct.pack("<128Q", *last), length)


def by_openssl(openssl, variant, password, salt, memory, passes, lanes, length, secret=b"", associated=b"",
               version=0x13):
    opts = [f"hexpass:{password.hex()}", f"hexsalt:{salt.hex()}", f"memcost:{memory}", f"iter:{passes}",
            f"lanes:{lanes}", f"version:{version}"]
    if secret:
        opts.append(f"hexsecret:{secret.hex()}")
    if associated:
        opts.append(f"hexad:{associated.hex()}")
    args = [openssl, "kdf", "-keylen", str(length), "-binary"]
    for o in opts:
        args += ["-kdfopt", o]
    r = subprocess.run(args + [variant.upper()], capture_output=True)
    if r.returncode:
        raise SystemExit("openssl kdf failed: " + r.stderr.decode(errors="replace"))
    return r.stdout


# ---- the cases -----------------------------------------------------------------------------------

def b64(b):
    return base64.b64encode(b).decode().rstrip("=")


def encoded(variant, salt, memory, passes, lanes, tag, version=0x13):
    return f"${variant}$v={version}$m={memory},t={passes},p={lanes}${b64(salt)}${b64(tag)}"


RFC = {
    "argon2d": "512b391b6f1162975371d30919734294f868e3be3984f3c1a13a4db9fabe4acb",
    "argon2i": "c814d9d1dc7f37aa13f0d77f2494bda1c8de6b016dd388d29952a4c4672b6ce8",
    "argon2id": "0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659",
}
RFC_IN = dict(password=b"\x01" * 32, salt=b"\x02" * 16, memory=32, passes=3, lanes=4, length=32,
              secret=b"\x03" * 8, associated=b"\x04" * 12)

SALT = bytes(range(16))
WORDS = b"correct horse battery staple"
# (name, variant, settings that differ from the base)
BASE = dict(password=WORDS, salt=SALT, memory=256, passes=2, lanes=1, length=32)
MADE = [(f"{v}, 256 KiB, 2 passes, 1 lane", v, {}) for v in TYPES]
MADE += [(f"{v}, 1 pass, 3 lanes", v, dict(passes=1, lanes=3)) for v in TYPES]
MADE += [
    # 4 slices of 160 blocks: a second block of addresses in every segment
    ("argon2i, segments longer than 128 blocks", "argon2i", dict(memory=640, passes=2)),
    ("argon2id, segments longer than 128 blocks, 2 lanes", "argon2id", dict(memory=1500, lanes=2)),
    ("a memory that is rounded down to whole slices", "argon2id", dict(memory=271, lanes=4)),
    ("the least memory for its lanes", "argon2id", dict(memory=40, lanes=5, passes=4)),
    ("4 bytes, the shortest", "argon2id", dict(length=4)),
    ("64 bytes, BLAKE2b's longest", "argon2id", dict(length=64)),
    ("65 bytes, one more", "argon2id", dict(length=65)),
    ("1,000 bytes", "argon2id", dict(length=1000)),
    ("no password", "argon2id", dict(password=b"")),
    ("a password longer than a BLAKE2b block, not text", "argon2id", dict(password=bytes(range(256)) * 2)),
    ("a secret", "argon2id", dict(secret=b"pepper")),
    ("associated data", "argon2id", dict(associated=b"user 17")),
    ("no salt", "argon2id", dict(salt=b"")),
    ("a salt of 7 bytes", "argon2i", dict(salt=bytes(range(7)))),
    ("the op's defaults: 64 MiB, 3 passes, 4 lanes", "argon2id",
     dict(memory=65536, passes=3, lanes=4)),
]
DEFAULTS = dict(variant="argon2id", salt=b"", memory=65536, passes=3, lanes=4, length=32, secret=b"", associated=b"")


def value(b):
    try:
        s = b.decode("ascii")
        if s and all(32 <= ord(c) < 127 for c in s):
            return {"text": s}
    except UnicodeDecodeError:
        pass
    return {"hex": b.hex()}


def params(variant, s):
    out = {}
    for k, v in dict(s, variant=variant).items():
        if k != "password" and DEFAULTS[k] != v:
            out[k] = {"hex": v.hex()} if isinstance(v, bytes) else v
    return out


def derive_case(name, variant, s, tag):
    return {"name": name, "params": params(variant, s), "in": {"in": value(s["password"])},
            "out": {"out": {"hex": tag.hex()},
                    "encoded": {"text": encoded(variant, s["salt"], s["memory"], s["passes"], s["lanes"], tag)}}}


def details(variant, s, version=0x13):
    return {"json": {"variant": variant.replace("argon", "Argon"), "version": "1.3" if version == 0x13 else "1.0",
                     "memory": s["memory"], "passes": s["passes"], "lanes": s["lanes"], "salt": s["salt"].hex(),
                     "length": s["length"]}}


def files(openssl):
    def tag_of(variant, s, version=0x13):
        tag = None
        if len(s["salt"]) >= 8:
            tag = by_openssl(openssl, variant, version=version, **s)
        if tag is None or s["memory"] <= 4096:
            own = argon2(variant, version=version, **s)
            assert tag is None or tag == own, (variant, s)
            tag = own
        return tag

    rfc = []
    for i, (variant, want) in enumerate(RFC.items()):
        assert argon2(variant, **RFC_IN).hex() == want and by_openssl(openssl, variant, **RFC_IN).hex() == want
        rfc.append(derive_case(f"RFC 9106 section 5.{i + 1}: {variant.replace('argon', 'Argon')}", variant, RFC_IN,
                               bytes.fromhex(want)))
    made = []
    for name, variant, change in MADE:
        s = dict(BASE, **change)
        made.append(derive_case(name, variant, s, tag_of(variant, s)))
    key = "kdf.argon2.derive.errors."
    few = {"salt": {"hex": SALT.hex()}}
    made += [
        {"name": "less than 8 KiB a lane", "params": dict(few, memory=31, lanes=4), "in": {"in": value(WORDS)},
         "error": {"key": key + "memoryLow", "values": {"memory": "31", "lanes": "4", "least": "32"}}},
        # RFC 9106's first recommended setting, 2 GiB; the default budget named, as scrypt's case does
        {"name": "2 GiB, past the default budget of 256 MiB", "params": dict(few, memory=2097152, passes=1),
         "in": {"in": value(WORDS)}, "budget": 256 << 20,
         "error": {"key": key + "memory", "values": {"needed": str(2 << 30), "budget": str(256 << 20)}}},
    ]

    ver = "kdf.argon2.verify.errors."
    stored = tag_of("argon2id", BASE)
    good = encoded("argon2id", SALT, 256, 2, 1, stored)
    cases = []

    def verify(name, password, text, valid, info, **p):
        cases.append({"name": name, "params": {k: {"hex": v.hex()} for k, v in p.items()},
                      "in": {"in": value(password), "encoded": {"text": text}},
                      "out": {"valid": {"hex": "01" if valid else "00"}, "info": info}})

    for i, (variant, want) in enumerate(RFC.items()):
        verify(f"RFC 9106 section 5.{i + 1}'s tag, with its secret and associated data", RFC_IN["password"],
               encoded(variant, RFC_IN["salt"], 32, 3, 4, bytes.fromhex(want)), True, details(variant, RFC_IN),
               secret=RFC_IN["secret"], associated=RFC_IN["associated"])
    verify("the right password", WORDS, good, True, details("argon2id", BASE))
    verify("another password", WORDS + b"r", good, False, details("argon2id", BASE))
    verify("a secret the hash wasn't made with", WORDS, good, False, details("argon2id", BASE), secret=b"pepper")
    verify("white space around it, m, t and p in another order", WORDS,
           " \t" + good.replace("m=256,t=2,p=1", "p=1,m=256,t=2") + "\r\n", True, details("argon2id", BASE))
    changed = bytes([stored[0] ^ 1]) + stored[1:]
    verify("one bit of the hash changed", WORDS, encoded("argon2id", SALT, 256, 2, 1, changed), False,
           details("argon2id", BASE))
    for variant in ("argon2i", "argon2d"):
        old = tag_of(variant, BASE, version=0x10)
        text = encoded(variant, SALT, 256, 2, 1, old, 0x10)
        verify(f"{variant}, version 1.0", WORDS, text, True, details(variant, BASE, 0x10))
        verify(f"{variant}, version 1.0 written without v=", WORDS, text.replace("$v=16", ""), True,
               details(variant, BASE, 0x10))
    short = dict(BASE, length=4)
    verify("a hash of 4 bytes", WORDS, encoded("argon2id", SALT, 256, 2, 1, tag_of("argon2id", short)), True,
           details("argon2id", short))

    def refused(title, stored_text, error, past_budget=None, **values):
        c = {"name": title, "params": {}, "in": {"in": value(WORDS), "encoded": {"text": stored_text}},
             "error": {"key": ver + error, "values": values}}
        if past_budget:
            c["budget"] = past_budget
        cases.append(c)

    refused("nothing", " \n", "empty")
    refused("not the form", "argon2id", "notEncoded")
    refused("the hash missing", good.rsplit("$", 1)[0], "notEncoded")
    refused("one part too many", good + "$", "notEncoded")
    refused("a bcrypt hash", "$2b$12$" + "A" * 53, "notArgon2", name="2b")
    refused("a version there isn't", good.replace("v=19", "v=20"), "version", text="v=20")
    for settings in ("m=256,t=2", "m=256,t=2,p=0", "m=256,t=2,p=1,m=256", "m=256,t=2,p=1,data=AAAA", "m=0256,t=2,p=1",
                     "m=4294967296,t=2,p=1", ""):
        refused(f"settings “{settings}”", good.replace("m=256,t=2,p=1", settings), "settings", text=settings)
    refused("a salt that isn't Base64", good.replace(b64(SALT), "AA-A"), "badSalt")
    refused("a salt with padding", good.replace(b64(SALT), b64(SALT) + "=="), "badSalt")
    refused("a hash of 3 bytes", good.rsplit("$", 1)[0] + "$AAAA", "badTag")
    refused("less than 8 KiB a lane", good.replace("m=256,t=2,p=1", "m=256,t=2,p=33"), "memoryLow",
            memory="256", lanes="33", least="264")
    refused("4 TiB asked for", good.replace("m=256", "m=4294967292"), "memory", 256 << 20,
            needed=str(4294967292 * 1024), budget=str(256 << 20))

    def text_node(b):
        return {"type": "input", "value": {"text": b.decode(), "valueType": "text"}}

    def hex_node(b):
        return {"type": "input", "value": {"hex": b.hex(), "valueType": "bytes"}}

    def step(name, node, out, port=None):
        request = {"node": node, **({"port": port} if port else {})}
        return {"name": name, "request": request, "expect": {"outcome": "value", "out": out}}

    wire = lambda a, b: {"from": a, "to": b}
    small = dict(BASE, memory=1024, salt=b"0123456789abcdef")
    small_text = encoded("argon2id", small["salt"], 1024, 2, 1, tag_of("argon2id", small))
    derive_examples = [
        {"id": "rfc-9106", "source": "RFC 9106 section 5.3",
         "graph": {"nodes": {"password": hex_node(RFC_IN["password"]), "key": {
             "type": "op", "op": "kdf.argon2.derive", "opVersion": 1, "params": params("argon2id", RFC_IN)}},
             "wires": [wire("password.out", "key.in")]},
         "steps": [step("Key", "key", {"hex": RFC["argon2id"]})]},
        {"id": "encoded", "source": "OpenSSL's openssl kdf",
         "graph": {"nodes": {"password": text_node(WORDS), "salt": text_node(small["salt"]), "key": {
             "type": "op", "op": "kdf.argon2.derive", "opVersion": 1,
             "params": {"memory": 1024, "passes": 2, "lanes": 1}}},
             "wires": [wire("password.out", "key.in"), wire("salt.out", "key.salt")]},
         "steps": [step("Encoded", "key", {"text": small_text}, "encoded")]},
    ]
    check = {"type": "op", "op": "kdf.argon2.verify", "opVersion": 1, "params": {}}
    verify_examples = [
        {"id": "right-and-wrong", "source": "OpenSSL's openssl kdf",
         "graph": {"nodes": {"password": text_node(WORDS), "other": text_node(b"incorrect horse"),
                             "stored": text_node(small_text.encode()), "right": check, "wrong": check},
                   "wires": [wire("password.out", "right.in"), wire("stored.out", "right.encoded"),
                             wire("other.out", "wrong.in"), wire("stored.out", "wrong.encoded")]},
         "steps": [step("Valid", "right", {"hex": "01"}), step("Valid, another password", "wrong", {"hex": "00"})]},
    ]
    source = ("Made by scripts/bitsmixer/argon2-oracle.py: each tag from OpenSSL's command line (openssl kdf), "
              "those with a salt under 8 bytes, which it refuses, from the script's own Argon2")
    examples = lambda e: {"$schema": "../../examples.schema.json", "examples": e}
    return {
        "argon2/vectors/rfc9106.json": {"source": "RFC 9106 sections 5.1 to 5.3", "cases": rfc},
        "argon2/vectors/made.json": {"source": source, "made": True, "cases": made},
        "argon2/examples.json": examples(derive_examples),
        "argon2-verify/vectors/made.json": {"source": source + "; the first three are RFC 9106's own", "made": True,
                                            "cases": cases},
        "argon2-verify/examples.json": examples(verify_examples),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--openssl", default="C:/Program Files/Git/usr/bin/openssl.exe")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    bad = 0
    for name, doc in files(args.openssl).items():
        path = os.path.join(OPS, name)
        if args.write:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
        else:
            with open(path, encoding="utf-8") as f:
                if json.load(f) != doc:
                    print("differs:", name)
                    bad += 1
    print("written" if args.write else "argon2-oracle: " + (f"{bad} files differ" if bad else "all as made"))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()

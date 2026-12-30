#!/usr/bin/env python3
"""Open key's vectors and examples, worked out outside the engine.

    python -I -B scripts/bitsmixer/key-files-oracle.py [--write] [--make] [--legacy <openssl>]

- **The files** (`vectors/`) are the test keys of public-key/vectors, encrypted under
  TEST_PASSWORD, a test value: by OpenSSL's command line (Git for Windows'; the old schemes by
  another OpenSSL 3 that has its legacy provider beside it) and by Windows' ssh-keygen, which is
  LibreSSL's code. `--make` makes them again, with new salts. Nothing comes from the network.
- **What must come out** is the key as it was before: public-key/vectors has it.
- **The details** (iterations, salt, cipher) are read from the files by der() below.
- What no tool here writes is built below, its key by Python's hashlib and its bytes by
  `openssl enc`.

Without --write the vectors must be what this script makes (as JSON values: check-format lays them
out); --write writes them.
"""
import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PKI = os.path.join(REPO, "src-shared", "ops", "pki")
KEYS = os.path.join(PKI, "public-key", "vectors")
CERTS = os.path.join(PKI, "x509-parse", "vectors")
OPEN = os.path.join(PKI, "key-open", "vectors")
OPENSSL = "C:/Program Files/Git/usr/bin/openssl.exe"
SSH_KEYGEN = "C:/Windows/System32/OpenSSH/ssh-keygen.exe"

# The password of the encrypted test keys: a test value, never a secret
TEST_PASSWORD = "test-passphrase-not-a-secret"
GREEK = "δοκιμή-κωδικός"


# ---- DER and PEM, read and written ---------------------------------------------------------------

def der(d):
    """The elements of `d`, one after another: [(tag byte, content, whole)]"""
    out, at = [], 0
    while at < len(d):
        n, head = d[at + 1], 2
        if n & 0x80:
            size = n & 0x7F
            n, head = int.from_bytes(d[at + 2:at + 2 + size], "big"), 2 + size
        out.append((d[at], d[at + head:at + head + n], d[at:at + head + n]))
        assert len(out[-1][1]) == n, "cut"
        at += head + n
    return out


def tlv(tag, content):
    n = len(content)
    if n < 0x80:
        return bytes([tag, n]) + content
    size = (n.bit_length() + 7) // 8
    return bytes([tag, 0x80 | size]) + n.to_bytes(size, "big") + content


def seq(*parts):
    return tlv(0x30, b"".join(parts))


def integer(n):
    return tlv(2, n.to_bytes(n.bit_length() // 8 + 1, "big"))


def oid(text):
    arcs = [int(a) for a in text.split(".")]
    out = b""
    for a in [arcs[0] * 40 + arcs[1]] + arcs[2:]:
        part = [a & 0x7F]
        while a > 0x7F:
            a >>= 7
            part.insert(0, a & 0x7F | 0x80)
        out += bytes(part)
    return tlv(6, out)


def oid_text(c):
    arcs, a = [], 0
    for b in c:
        a = a << 7 | b & 0x7F
        if not b & 0x80:
            arcs.append(a)
            a = 0
    first = min(arcs[0] // 40, 2)
    return ".".join(map(str, [first, arcs[0] - 40 * first] + arcs[1:]))


def pem(label, data):
    text = base64.b64encode(data).decode()
    return "".join([f"-----BEGIN {label}-----\n"] + [text[i:i + 64] + "\n" for i in range(0, len(text), 64)]
                   + [f"-----END {label}-----\n"])


def unpem(text):
    m = re.search(r"-----BEGIN ([^-]+)-----(.*?)-----END", text, re.S)
    return m[1], base64.b64decode("".join(ln for ln in m[2].split("\n") if ":" not in ln))


def read(*path):
    with open(os.path.join(*path), "rb") as f:
        return f.read()


def run(args, data=None, env=None):
    done = subprocess.run(args, input=data, capture_output=True, env=env)
    if done.returncode:
        raise SystemExit(f"{args}: {done.stderr.decode(errors='replace')}")
    return done.stdout


# ---- the files -----------------------------------------------------------------------------------

def pkcs8(name, key, words, *args, legacy=False, password=TEST_PASSWORD, form="PEM"):
    return dict(file=name, key=key, name=words, tool="pkcs8", args=args, legacy=legacy, password=password, form=form)


def old(name, key, words, *args, legacy=False):
    return dict(file=name, key=key, name=words, tool="traditional", args=args, legacy=legacy,
                password=TEST_PASSWORD, form="PEM")


EC, RSA, ED = "ec-p256", "rsa", "ed25519"
FILES = [
    pkcs8("pbes2-aes256.pem", EC, "PBES2, AES-256, HMAC-SHA-256: openssl pkcs8's default"),
    pkcs8("pbes2-aes128-sha1.der", EC, "PBES2, AES-128, HMAC-SHA-1 left out as the default, DER",
          "-v2", "aes-128-cbc", "-v2prf", "hmacWithSHA1", form="DER"),
    pkcs8("pbes2-aes192-sha512.pem", ED, "PBES2, AES-192, HMAC-SHA-512",
          "-v2", "aes-192-cbc", "-v2prf", "hmacWithSHA512"),
    pkcs8("pbes2-des3.pem", ED, "PBES2, 3DES", "-v2", "des3"),
    pkcs8("pbes2-600000.pem", ED, "600,000 iterations", "-iter", "600000"),
    pkcs8("pbes2-2000000.pem", ED, "2,000,000 iterations", "-iter", "2000000"),
    pkcs8("pbes2-greek.pem", ED, "a password past ASCII", password=GREEK),
    pkcs8("scrypt.pem", EC, "scrypt, N 16,384, r 8, p 1: openssl pkcs8 -scrypt's default", "-scrypt"),
    pkcs8("scrypt-small.pem", ED, "scrypt, N 1,024, r 4, p 2",
          "-scrypt", "-scrypt_N", "1024", "-scrypt_r", "4", "-scrypt_p", "2"),
    pkcs8("pbes1-md5-des.pem", EC, "PBES1, MD5 and DES", "-v1", "PBE-MD5-DES", legacy=True),
    pkcs8("pbes1-sha1-des.pem", ED, "PBES1, SHA-1 and DES", "-v1", "PBE-SHA1-DES", legacy=True),
    pkcs8("pkcs12-3des.pem", EC, "PKCS #12's scheme with 3DES", "-v1", "PBE-SHA1-3DES"),
    pkcs8("pkcs12-2des.pem", ED, "PKCS #12's scheme with 3DES of two keys", "-v1", "PBE-SHA1-2DES"),
    pkcs8("pkcs12-rc2-128.pem", ED, "PKCS #12's scheme with RC2-128", "-v1", "PBE-SHA1-RC2-128", legacy=True),
    pkcs8("pkcs12-rc2-40.pem", EC, "PKCS #12's scheme with RC2-40", "-v1", "PBE-SHA1-RC2-40", legacy=True),
    old("rsa-aes256.pem", RSA, "RSA PRIVATE KEY, AES-256", "-aes256"),
    old("ec-aes192.pem", EC, "EC PRIVATE KEY, AES-192", "-aes192"),
    old("ec-des3.pem", EC, "EC PRIVATE KEY, 3DES", "-des3"),
    old("ec-des.pem", EC, "EC PRIVATE KEY, DES", "-des", legacy=True),
    dict(file="ssh-keygen-pem.pem", key=EC, name="EC PRIVATE KEY, by ssh-keygen -m PEM", tool="ssh", args=("PEM",),
         password=TEST_PASSWORD, form="PEM"),
    dict(file="ssh-keygen-pkcs8.pem", key=EC, name="PBES2 by ssh-keygen -m PKCS8", tool="ssh", args=("PKCS8",),
         password=TEST_PASSWORD, form="PEM"),
]
# Encryptions no op reads, for the words that name them
OTHERS = [
    pkcs8("camellia.pem", ED, "PBES2 with Camellia", "-v2", "camellia-256-cbc"),
    pkcs8("rc4.pem", ED, "PKCS #12's scheme with RC4", "-v1", "PBE-SHA1-RC4-128", legacy=True),
    old("ec-camellia.pem", EC, "a DEK-Info of Camellia", "-camellia128"),
]


def make(f, legacy, work):
    source = os.path.join(KEYS, f["key"] + ("-pkcs8.pem" if f["tool"] == "pkcs8" else "-traditional.pem"))
    out = os.path.join(work, f["file"])
    secret = os.path.join(work, "password.txt")
    with open(secret, "w", encoding="utf-8", newline="") as s:
        s.write(f["password"])
    if f["tool"] == "ssh":
        shutil.copyfile(source, out)
        run(["icacls", out, "/inheritance:r", "/grant:r", os.environ["USERNAME"] + ":F"])
        run([SSH_KEYGEN, "-p", "-m", f["args"][0], "-P", "", "-N", f["password"], "-f", out])
    else:
        openssl, env, provider = OPENSSL, dict(os.environ), []
        if f["legacy"]:
            openssl, provider = legacy, ["-provider", "legacy", "-provider", "default"]
            env["OPENSSL_MODULES"] = os.path.dirname(legacy)
        verb = ["pkcs8", "-topk8", "-outform", f["form"]] if f["tool"] == "pkcs8" else \
            ["rsa", "-traditional"] if f["key"] == RSA else ["ec"]
        run([openssl, *verb, "-in", source, "-passout", "file:" + secret, *f["args"], *provider, "-out", out], env=env)
    with open(os.path.join(OPEN, f["file"]), "wb") as o:
        o.write(read(out).replace(b"\r\n", b"\n") if f["form"] == "PEM" else read(out))


# ---- what a file says ------------------------------------------------------------------------------

HMACS = {"1.2.840.113549.2.6": ("md5", "MD5"), "1.2.840.113549.2.7": ("sha1", "SHA-1"),
         "1.2.840.113549.2.8": ("sha224", "SHA-224"), "1.2.840.113549.2.9": ("sha256", "SHA-256"),
         "1.2.840.113549.2.10": ("sha384", "SHA-384"), "1.2.840.113549.2.11": ("sha512", "SHA-512"),
         "1.2.840.113549.2.12": ("sha512_224", "SHA-512/224"), "1.2.840.113549.2.13": ("sha512_256", "SHA-512/256"),
         "2.16.840.1.101.3.4.2.14": ("sha3_256", "SHA3-256")}
CIPHERS = {"2.16.840.1.101.3.4.1.2": "AES-128-CBC", "2.16.840.1.101.3.4.1.22": "AES-192-CBC",
           "2.16.840.1.101.3.4.1.42": "AES-256-CBC", "1.2.840.113549.3.7": "3DES-CBC"}
# The schemes that name everything themselves, with OpenSSL's long names
OLD = {"1.2.840.113549.1.5.3": ("pbeWithMD5AndDES-CBC", "PBKDF1", "MD5", "DES-CBC"),
       "1.2.840.113549.1.5.10": ("pbeWithSHA1AndDES-CBC", "PBKDF1", "SHA-1", "DES-CBC"),
       "1.2.840.113549.1.12.1.3": ("pbeWithSHA1And3-KeyTripleDES-CBC", "PKCS #12 KDF", "SHA-1", "3DES-CBC"),
       "1.2.840.113549.1.12.1.4": ("pbeWithSHA1And2-KeyTripleDES-CBC", "PKCS #12 KDF", "SHA-1", "3DES-CBC"),
       "1.2.840.113549.1.12.1.5": ("pbeWithSHA1And128BitRC2-CBC", "PKCS #12 KDF", "SHA-1", "RC2-128-CBC"),
       "1.2.840.113549.1.12.1.6": ("pbeWithSHA1And40BitRC2-CBC", "PKCS #12 KDF", "SHA-1", "RC2-40-CBC")}
ALGORITHMS = {EC: ("1.2.840.10045.2.1", "id-ecPublicKey"), RSA: ("1.2.840.113549.1.1.1", "rsaEncryption"),
              ED: ("1.3.101.112", "ED25519")}
OWN_FORMS = {"RSA PRIVATE KEY": "PKCS #1", "EC PRIVATE KEY": "SEC 1", "PRIVATE KEY": "PKCS #8"}


def num(n):
    return {"number": str(n)}


def scheme(identifier):
    """An AlgorithmIdentifier's encryption, as the op's record writes it"""
    which, parameters = der(identifier)[:2]
    name = oid_text(which[1])
    p = der(parameters[1])
    if name in OLD:
        title, kdf, digest, cipher = OLD[name]
        return [["scheme", title], ["kdf", kdf], ["hash", digest], ["iterations", num(int.from_bytes(p[1][1], "big"))],
                ["salt", p[0][1].hex()], ["cipher", cipher]]
    assert name == "1.2.840.113549.1.5.13", name
    kdf, cipher = der(p[0][1]), der(p[1][1])
    k = der(kdf[1][1])
    ints = [int.from_bytes(t[1], "big") for t in k[1:] if t[0] == 2]
    if oid_text(kdf[0][1]) == "1.3.6.1.4.1.11591.4.11":
        middle = [["kdf", "scrypt"], ["n", num(ints[0])], ["r", num(ints[1])], ["p", num(ints[2])]]
    else:
        prf = [t for t in k if t[0] == 0x30]
        digest = HMACS[oid_text(der(prf[0][1])[0][1])][1] if prf else "SHA-1"
        middle = [["kdf", "PBKDF2"], ["hash", "HMAC-" + digest], ["iterations", num(ints[0])]]
    return [["scheme", "PBES2"], *middle, ["salt", k[0][1].hex()], ["cipher", CIPHERS[oid_text(cipher[0][1])]]]


def details(key, label, encryption):
    return {"tree": {"object": [
        ["form", OWN_FORMS[label]],
        ["algorithm", {"object": [["oid", ALGORITHMS[key][0]], ["name", ALGORITHMS[key][1]]]}],
        ["encrypted", encryption is not None],
        *([["encryption", {"object": encryption}]] if encryption else [])]}}


def encryption_of(data):
    if not data.startswith(b"-----"):
        return scheme(der(der(data)[0][1])[0][1])
    label, inner = unpem(data.decode())
    if label == "ENCRYPTED PRIVATE KEY":
        return scheme(der(der(inner)[0][1])[0][1])
    cipher, iv = re.search(r"DEK-Info: ([^,]+),(\w+)", data.decode()).groups()
    return [["scheme", "DEK-Info"], ["kdf", "EVP_BytesToKey"], ["hash", "MD5"], ["iterations", num(1)],
            ["salt", iv[:16].lower()], ["cipher", cipher.replace("DES-EDE3", "3DES")]]


# ---- files built here ------------------------------------------------------------------------------

def encrypted(cipher, key, iv, data):
    return run([OPENSSL, "enc", "-e", "-" + cipher, "-K", key.hex(), "-iv", iv.hex()], data)


def pbes2(kdf, cipher, iv, data):
    return seq(seq(oid("1.2.840.113549.1.5.13"), seq(kdf, seq(oid(cipher), tlv(4, iv)))), tlv(4, data))


def pbkdf2(salt, iterations, prf=None, length=None):
    parts = [tlv(4, salt), integer(iterations)]
    if length is not None:
        parts.append(integer(length))
    if prf:
        parts.append(seq(oid(prf), b"\x05\x00"))
    return seq(oid("1.2.840.113549.1.5.12"), seq(*parts))


def scrypt_kdf(n, r, p):
    return seq(oid("1.3.6.1.4.1.11591.4.11"), seq(tlv(4, SALT), integer(n), integer(r), integer(p)))


SALT, IV = bytes(range(1, 17)), bytes(range(16, 32))
AES256 = "2.16.840.1.101.3.4.1.42"


def built(prf, length=None, iterations=1000):
    key = hashlib.pbkdf2_hmac(HMACS[prf][0], TEST_PASSWORD.encode(), SALT, iterations, 32)
    plain = unpem(read(KEYS, "ed25519-pkcs8.pem").decode())[1]
    return pbes2(pbkdf2(SALT, iterations, prf, length), AES256, IV, encrypted("aes-256-cbc", key, IV, plain))


# ---- the vectors -----------------------------------------------------------------------------------

def as_input(data):
    return {"text": data.decode()} if data.startswith(b"-----") else {"hex": data.hex()}


def files():
    cases = []

    def opens(name, data, password, key, label, encryption, given=None):
        plain = unpem(read(KEYS, key + ("-pkcs8.pem" if label == "PRIVATE KEY" else "-traditional.pem")).decode())[1]
        cases.append({"name": name, "params": {"password": password} if password else {},
                      "in": {"in": given or as_input(data)},
                      "out": {"pem": {"text": pem(label, plain)}, "der": {"hex": plain.hex()},
                              "info": details(key, label, encryption)}})

    def refused(name, data, error, password=TEST_PASSWORD, budget=None, **values):
        cases.append({"name": name, "params": {"password": password} if password else {},
                      "in": {"in": data if isinstance(data, dict) else as_input(data)},
                      **({"budget": budget} if budget else {}),
                      "error": {"key": "pki.key.open.errors." + error, "values": values}})

    label_of = lambda data: OWN_FORMS and ("PRIVATE KEY" if data[:1] == b"\x30" or b"BEGIN ENCRYPTED" in data
                                           else unpem(data.decode())[0])
    for f in FILES:
        data = read(OPEN, f["file"])
        opens(f["name"], data, f["password"], f["key"], label_of(data), encryption_of(data), {"file": f["file"]})
    rsa = read(KEYS, "rsa-encrypted-pkcs8.pem")
    opens("an RSA key", rsa, TEST_PASSWORD, RSA, "PRIVATE KEY", encryption_of(rsa))
    for prf, name in (("1.2.840.113549.2.8", "SHA-224"), ("1.2.840.113549.2.10", "SHA-384"),
                      ("1.2.840.113549.2.13", "SHA-512/256"), ("2.16.840.1.101.3.4.2.14", "SHA3-256")):
        data = built(prf)
        opens(f"PBES2, HMAC-{name}, built by the script", data, TEST_PASSWORD, ED, "PRIVATE KEY", encryption_of(data))
    data = built("1.2.840.113549.2.9", 32)
    opens("the key's length said too", data, TEST_PASSWORD, ED, "PRIVATE KEY", encryption_of(data))
    aes = read(OPEN, "pbes2-aes256.pem")
    opens("text before the block, CR LF, and a certificate before the key",
          b"-----BEGIN CERTIFICATE-----\r\nMAA=\r\n-----END CERTIFICATE-----\r\nnotes\r\n" + aes.replace(b"\n", b"\r\n"),
          TEST_PASSWORD, EC, "PRIVATE KEY", encryption_of(aes))
    for key, form, label in ((ED, "-pkcs8.pem", "PRIVATE KEY"), (RSA, "-traditional.pem", "RSA PRIVATE KEY"),
                             (EC, "-traditional.pem", "EC PRIVATE KEY")):
        data = read(KEYS, key + form)
        opens(f"a plain {label} passes through", data, "", key, label, None)
        opens(f"a plain {label} in DER", unpem(data.decode())[1], "", key, label, None)

    small = read(OPEN, "scrypt-small.pem")
    whole = unpem(small.decode())[1]
    refused("another password", small, "wrongPassword", TEST_PASSWORD + "s")
    refused("another password for the older form", read(OPEN, "ec-aes192.pem"), "wrongPassword", "other")
    refused("no password", small, "noPassword", "", scheme="PBES2, AES-256-CBC")
    refused("no password for the older form", read(OPEN, "ec-aes192.pem"), "noPassword", "", scheme="AES-192-CBC")
    refused("one bit changed", whole[:-20] + bytes([whole[-20] ^ 1]) + whole[-19:], "wrongPassword")
    refused("nothing", {"hex": ""}, "empty")
    for f, words in zip(OTHERS, ("camellia-256-cbc (1.2.392.200011.61.1.1.1.4)",
                                 "pbeWithSHA1And128BitRC4 (1.2.840.113549.1.12.1.1)", "CAMELLIA-128-CBC")):
        refused(f["name"], {"file": f["file"]}, "unknownScheme", scheme=words)
    block = b"\0" * 16
    refused("an HMAC there isn't", pbes2(pbkdf2(SALT, 1, "1.2.840.113549.2.99"), AES256, IV, block), "unknownScheme",
            scheme="1.2.840.113549.2.99")
    refused("the wrong length said", built("1.2.840.113549.2.9", 24), "badScheme", scheme="PBES2")
    refused("an IV of 15 bytes", pbes2(pbkdf2(SALT, 1), AES256, IV[:15], block), "badScheme", scheme="PBES2")
    refused("no iterations", pbes2(pbkdf2(SALT, 0), AES256, IV, block), "badScheme", scheme="PBES2")
    refused("10,000,001 iterations", pbes2(pbkdf2(SALT, 10000001), AES256, IV, block), "iterations",
            count="10000001", limit="10000000")
    refused("2^70 iterations", pbes2(pbkdf2(SALT, 1 << 70), AES256, IV, block), "iterations",
            count=str((1 << 64) - 1), limit="10000000")
    refused("scrypt's N 1,000", pbes2(scrypt_kdf(1000, 8, 1), AES256, IV, block), "scryptNumbers", n="1000", r="8",
            p="1")
    refused("scrypt's N 16,384 with p 8,192", pbes2(scrypt_kdf(16384, 8, 8192), AES256, IV, block), "scryptWork",
            n="16384", r="8", p="8192")
    refused("scrypt with 1 GiB, past a budget of 256 MiB", pbes2(scrypt_kdf(1 << 20, 8, 1), AES256, IV, block),
            "memory", budget=256 << 20, needed=str(1 << 30), budget_=str(256 << 20))
    refused("data cut short", pbes2(pbkdf2(SALT, 1), AES256, IV, b"\0" * 47), "cutData", length="47", block="16")
    refused("no data", pbes2(pbkdf2(SALT, 1), AES256, IV, b""), "cutData", length="0", block="16")
    old_form = read(OPEN, "ec-aes192.pem").decode()
    refused("a DEK-Info without an IV", re.sub(r"(DEK-Info: [^,]+),\w+", r"\1", old_form).encode(), "badDekInfo")
    refused("a DEK-Info that isn't hex", re.sub(r"(DEK-Info: [^,]+,)\w\w", r"\1xy", old_form).encode(), "badDekInfo")
    refused("no DEK-Info", re.sub(r"DEK-Info: .*\n", "", old_form).encode(), "badDekInfo")
    refused("another structure under the label", pem("ENCRYPTED PRIVATE KEY", seq(integer(1))).encode(), "badKey",
            label="ENCRYPTED PRIVATE KEY")
    refused("a plain key's label over something else", pem("PRIVATE KEY", seq(integer(1))).encode(), "badKey",
            label="PRIVATE KEY")
    refused("a public key", read(KEYS, "ed25519.pub.pem"), "noKey", labels="PUBLIC KEY")
    refused("a public key in DER", unpem(read(KEYS, "ed25519.pub.pem").decode())[1], "otherItem", what="a public key")
    refused("a certificate in DER", unpem(read(CERTS, "ed25519.pem").decode())[1], "otherItem", what="a certificate")
    refused("DER that is something else", seq(integer(1), integer(2)), "notKey")
    refused("two elements", whole + b"\x05\x00", "trailingBytes", offset=str(len(whole)))
    refused("DER cut short", whole[:-1], "derCut", offset="0", length=str(len(whole) - 3), have=str(len(whole) - 4))
    refused("a text", {"text": "a text"}, "notDer", byte="61")
    refused("OpenSSH's own form", pem("OPENSSH PRIVATE KEY", b"openssh-key-v1\0").encode(), "openssh")
    refused("a PKCS #12 file", seq(integer(3), seq(oid("1.2.840.113549.1.7.1"))), "isPkcs12")
    for c in cases:
        values = c.get("error", {}).get("values", {})
        if "budget_" in values:
            values["budget"] = values.pop("budget_")

    node = {"type": "op", "op": "pki.key.open", "opVersion": 1, "params": {}}
    text = lambda t: {"type": "input", "value": {"text": t, "valueType": "text"}}
    public = {"type": "op", "op": "pki.key.public", "opVersion": 1}
    sha1 = read(OPEN, "ssh-keygen-pkcs8.pem").decode()
    examples = [
        {"id": "public-key", "source": "ssh-keygen -m PKCS8",
         "graph": {"nodes": {"key": text(sha1), "password": text(TEST_PASSWORD), "open": node, "public": public},
                   "wires": [{"from": "key.out", "to": "open.in"}, {"from": "password.out", "to": "open.password"},
                             {"from": "open.out", "to": "public.in"}]},
         "steps": [{"name": "Its public key", "request": {"node": "public", "port": "pem"},
                    "expect": {"outcome": "value", "out": {"text": read(KEYS, "ec-p256.pub.pem").decode()}}}]},
    ]
    examples[0]["graph"]["wires"][2]["from"] = "open.pem"
    source = ("Made by scripts/bitsmixer/key-files-oracle.py: files written by OpenSSL's command line and by Windows' "
              "ssh-keygen, and some built by the script with Python's hashlib and openssl enc; each key as "
              "public-key/vectors has it")
    return {"key-open/vectors/made.json": {"source": source, "made": True, "cases": cases},
            "key-open/examples.json": {"$schema": "../../examples.schema.json", "examples": examples}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--legacy", default="C:/Program Files/OpenSSL-Win64/bin/openssl.exe")
    parser.add_argument("--make", action="store_true")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    if args.make:
        with tempfile.TemporaryDirectory() as work:
            for f in FILES + OTHERS:
                make(f, args.legacy, work)
    bad = 0
    for name, doc in files().items():
        path = os.path.join(PKI, name)
        if args.write:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
        else:
            with open(path, encoding="utf-8") as f:
                if json.load(f) != doc:
                    print("differs:", name)
                    bad += 1
    print("written" if args.write else "key-files-oracle: " + (f"{bad} files differ" if bad else "all as made"))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()

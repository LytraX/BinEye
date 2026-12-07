#!/usr/bin/env python3
"""The JWT ops' oracle: tokens signed and checked outside the engine, with Python's standard library
(hmac and hashlib for HS256, HS384, HS512) and OpenSSL's command line (RS*, PS*, ES*, ES256K,
EdDSA: `openssl dgst`, `openssl pkeyutl`), written as the ops' vectors.

  python -I -B scripts/bitsmixer/jwt-oracle.py --keys <dir>
      makes the test keys with `openssl genpkey` in <dir> and writes them to KEYS (made for the
      tests, never a real key)
  python -I -B scripts/bitsmixer/jwt-oracle.py --write [--work <dir>]
      writes the vectors from KEYS
  python -I -B scripts/bitsmixer/jwt-oracle.py --check [--work <dir>]
      checks the RFC vectors' signatures (typed in from the RFCs), then that every vectors file is
      what --write would write

OpenSSL: BM_OPENSSL, else Git for Windows' (C:/Program Files/Git/mingw64/bin/openssl.exe), else
`openssl` on the PATH; its version is printed. --work holds the files the command line reads
(keys, messages, signatures): a new temporary folder when it isn't given.

Both directions for every algorithm: the oracle's tokens go into JWT Verify (valid), and JWT Sign
must give the oracle's token byte for byte (every algorithm here is deterministic: RFC 6979's
nonces for ECDSA through `-sigopt nonce-type:1`, and RSA-PSS's salt given: EMSA-PSS-ENCODE
(RFC 8017 9.1.1) written here, then OpenSSL's raw RSA, each such token checked by `openssl dgst
-verify` with PSS's options). Every token the oracle signs is verified by the command line before
it is written. The expected words (a reason, a check's detail, an error) are the ops' rules
written out, never an engine's output.
"""

import argparse
import base64
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

REPO = Path(__file__).resolve().parents[2]
OPS = REPO / "src-shared" / "ops"
SOURCE = "scripts/bitsmixer/jwt-oracle.py"
KEYS = REPO / "scripts" / "bitsmixer" / "jwt-oracle-keys.json"
DECODE, VERIFY, SIGN, NOW = "token.jwt.decode", "token.jwt.verify", "token.jwt.sign", "date.clock.now"
FOLDER = {DECODE: OPS / "token/jwt-decode", VERIFY: OPS / "token/jwt-verify",
          SIGN: OPS / "token/jwt-sign"}

# ---- OpenSSL's command line ------------------------------------------------------------------


def openssl_path():
    if os.environ.get("BM_OPENSSL"):
        return os.environ["BM_OPENSSL"]
    git = Path("C:/Program Files/Git/mingw64/bin/openssl.exe")
    if git.exists():
        return str(git)
    found = shutil.which("openssl")
    if not found:
        sys.exit("no openssl: set BM_OPENSSL")
    return found


OPENSSL = openssl_path()
WORK = None
_count = [0]


def ossl(*args, data=None):
    r = subprocess.run([OPENSSL, *args], input=data, capture_output=True)
    if r.returncode != 0:
        sys.exit("openssl %s failed: %s" % (" ".join(args), r.stderr.decode(errors="replace")))
    return r.stdout


def tmp(content, suffix=""):
    _count[0] += 1
    p = WORK / ("f%05d%s" % (_count[0], suffix))
    p.write_bytes(content if isinstance(content, bytes) else content.encode())
    return str(p)


# ---- base64url, DER, PEM ---------------------------------------------------------------------


def b64e(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def b64d(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def der_len(n):
    if n < 128:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def tlv(tag, v):
    return bytes([tag]) + der_len(len(v)) + v


def der_int(i):
    return tlv(2, i.to_bytes(max(1, (i.bit_length() + 8) // 8), "big"))


def seq(*xs):
    return tlv(0x30, b"".join(xs))


def der_oid(s):
    p = [int(x) for x in s.split(".")]
    out = bytes([40 * p[0] + p[1]])
    for x in p[2:]:
        enc = [x & 0x7F]
        x >>= 7
        while x:
            enc.append(0x80 | (x & 0x7F))
            x >>= 7
        out += bytes(reversed(enc))
    return tlv(6, out)


def parse(der, at=0):
    """One TLV: (tag, value, next offset)"""
    tag, n = der[at], der[at + 1]
    at += 2
    if n & 0x80:
        k = n & 0x7F
        n = int.from_bytes(der[at:at + k], "big")
        at += k
    return tag, der[at:at + n], at + n


def items(der):
    out, at = [], 0
    while at < len(der):
        tag, v, at = parse(der, at)
        out.append((tag, v))
    return out


def oid_text(v):
    first = v[0]
    parts = [first // 40, first % 40]
    x = 0
    for b in v[1:]:
        x = (x << 7) | (b & 0x7F)
        if not b & 0x80:
            parts.append(x)
            x = 0
    return ".".join(map(str, parts))


def pem_der(text):
    lines = [l for l in text.strip().splitlines() if not l.startswith("-----")]
    return base64.b64decode("".join(lines))


def pem(der, label):
    s = base64.b64encode(der).decode()
    body = "\n".join(s[i:i + 64] for i in range(0, len(s), 64))
    return "-----BEGIN %s-----\n%s\n-----END %s-----\n" % (label, body, label)


RSA_OID, EC_OID, ED_OID = "1.2.840.113549.1.1.1", "1.2.840.10045.2.1", "1.3.101.112"
CURVES = {"P-256": ("1.2.840.10045.3.1.7", 32), "P-384": ("1.3.132.0.34", 48),
          "P-521": ("1.3.132.0.35", 66), "secp256k1": ("1.3.132.0.10", 32)}

# ---- keys ------------------------------------------------------------------------------------


class Key:
    """A test key from its PKCS #8 PEM and its SubjectPublicKeyInfo PEM: its JWKs and other forms"""

    def __init__(self, name, private_pem, public_pem):
        self.name, self.private_pem, self.public_pem = name, private_pem, public_pem
        (_, info, _), = [parse(pem_der(private_pem))]
        (_, _ver), (_, alg), (_, inner) = items(info)[:3]
        alg = items(alg)
        self.oid = oid_text(alg[0][1])
        spki = items(parse(pem_der(public_pem))[1])
        pub = spki[1][1][1:]
        if self.oid == RSA_OID:
            v = [int.from_bytes(x[1], "big") for x in items(parse(inner)[1])]
            self.kind = "RSA"
            self.n, self.e, self.d, self.p, self.q, self.dp, self.dq, self.qi = v[1:9]
            self.bits = self.n.bit_length()
        elif self.oid == EC_OID:
            curve = oid_text(alg[1][1])
            self.crv = next(k for k, (o, _) in CURVES.items() if o == curve)
            self.size = CURVES[self.crv][1]
            ec = items(parse(inner)[1])
            self.d = ec[1][1]
            self.x, self.y = pub[1:1 + self.size], pub[1 + self.size:]
            self.kind = "EC"
        elif self.oid == ED_OID:
            self.kind = "OKP"
            self.d = parse(inner)[1]
            self.x = pub
        self.path = tmp(private_pem, ".pem")
        self.pub_path = tmp(public_pem, ".pem")

    def jwk(self, private=False, **extra):
        def big(i):
            return b64e(i.to_bytes((i.bit_length() + 7) // 8, "big"))
        if self.kind == "RSA":
            j = {"kty": "RSA", "n": big(self.n), "e": big(self.e)}
            if private:
                j.update(d=big(self.d), p=big(self.p), q=big(self.q), dp=big(self.dp),
                         dq=big(self.dq), qi=big(self.qi))
        elif self.kind == "EC":
            j = {"kty": "EC", "crv": self.crv, "x": b64e(self.x), "y": b64e(self.y)}
            if private:
                j["d"] = b64e(self.d)
        else:
            j = {"kty": "OKP", "crv": "Ed25519", "x": b64e(self.x)}
            if private:
                j["d"] = b64e(self.d)
        j.update(extra)
        return j

    def traditional(self):
        """RSA PRIVATE KEY (PKCS #1) or EC PRIVATE KEY (SEC 1, with its curve)"""
        if self.kind == "RSA":
            return pem(seq(*[der_int(x) for x in (0, self.n, self.e, self.d, self.p, self.q,
                                                  self.dp, self.dq, self.qi)]), "RSA PRIVATE KEY")
        oid = CURVES[self.crv][0]
        return pem(seq(der_int(1), tlv(4, self.d), tlv(0xA0, der_oid(oid)),
                       tlv(0xA1, tlv(3, b"\0\x04" + self.x + self.y))), "EC PRIVATE KEY")

    def rsa_public(self):
        return pem(seq(der_int(self.n), der_int(self.e)), "RSA PUBLIC KEY")

    def describe(self, private=False):
        who = "private" if private else "public"
        if self.kind == "RSA":
            return "an RSA %s key of %d bits" % (who, self.bits)
        if self.kind == "EC":
            return "an EC %s %s key" % (self.crv, who)
        return "an Ed25519 %s key" % who


def make_keys(folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    specs = {"rsa2048": ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"],
             "rsa1024": ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:1024"],
             "p256": ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"],
             "p256b": ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"],
             "p384": ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-384"],
             "p521": ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-521"],
             "k256": ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:secp256k1"],
             "ed25519": ["-algorithm", "ED25519"]}
    out = {"note": "Made for the JWT ops' tests by %s --keys (openssl genpkey); never a real key"
                   % SOURCE, "keys": {}}
    for name, args in specs.items():
        p = folder / (name + ".pem")
        ossl("genpkey", *args, "-out", str(p))
        priv = p.read_text()
        pub = ossl("pkey", "-in", str(p), "-pubout").decode()
        out["keys"][name] = {"private": priv, "public": pub}
    # req's own configuration, so an OPENSSL_CONF elsewhere isn't read
    conf = tmp("[req]\ndistinguished_name = dn\n[dn]\n", ".cnf")
    cert = ossl("req", "-config", conf, "-x509", "-key", str(folder / "rsa2048.pem"),
                "-subj", "/CN=jwt-oracle",
                "-days", "3650", "-set_serial", "1", "-sha256").decode()
    out["certificate"] = cert
    KEYS.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8", newline="\n")
    print("wrote", KEYS.relative_to(REPO), "with", len(out["keys"]), "keys and a certificate")


# ---- signing and checking ----------------------------------------------------------------------

ALGS = {"HS256": ("hmac", "sha256"), "HS384": ("hmac", "sha384"), "HS512": ("hmac", "sha512"),
        "RS256": ("rsa", "sha256"), "RS384": ("rsa", "sha384"), "RS512": ("rsa", "sha512"),
        "PS256": ("pss", "sha256"), "PS384": ("pss", "sha384"), "PS512": ("pss", "sha512"),
        "ES256": ("ec", "sha256"), "ES384": ("ec", "sha384"), "ES512": ("ec", "sha512"),
        "ES256K": ("ec", "sha256"), "EdDSA": ("ed", None)}
COORD = {"ES256": 32, "ES384": 48, "ES512": 66, "ES256K": 32}
CURVE_OF = {"ES256": "P-256", "ES384": "P-384", "ES512": "P-521", "ES256K": "secp256k1"}
ORDER = {"ES256": 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551,
         "ES384": int("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFC7634D81F4372DDF"
                      "581A0DB248B0A77AECEC196ACCC52973", 16),
         "ES512": int("01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF"
                      "FA51868783BF2F966B7FCC0148F709A5D03BB5C9B8899C47AEBB6FB71E91386409", 16),
         "ES256K": 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141}


def check_orders():
    """The group orders the ops and this file type in, against OpenSSL's curves' own"""
    for alg, crv in CURVE_OF.items():
        text = ossl("ecparam", "-name", {"P-256": "prime256v1", "P-384": "secp384r1",
                                         "P-521": "secp521r1", "secp256k1": "secp256k1"}[crv],
                    "-param_enc", "explicit", "-text", "-noout").decode()
        lines = text.splitlines()
        at = next(i for i, l in enumerate(lines) if l.strip().startswith("Order:"))
        hexes = ""
        for l in lines[at + 1:]:
            if not l.startswith("    "):
                break
            hexes += l.strip().replace(":", "")
        assert int(hexes, 16) == ORDER[alg], alg


def der_of_jose(sig, n):
    return seq(der_int(int.from_bytes(sig[:n], "big")), der_int(int.from_bytes(sig[n:], "big")))


def jose_of_der(der, n):
    (_, body, _), = [parse(der)]
    (_, r), (_, s) = items(body)
    return int.from_bytes(r, "big").to_bytes(n, "big") + int.from_bytes(s, "big").to_bytes(n, "big")


def emsa_pss(md, msg, salt, bits):
    h = hashlib.new(md)
    hlen = h.digest_size
    em_bits = bits - 1
    em_len = (em_bits + 7) // 8
    mhash = hashlib.new(md, msg).digest()
    hh = hashlib.new(md, b"\0" * 8 + mhash + salt).digest()
    db = b"\0" * (em_len - len(salt) - hlen - 2) + b"\x01" + salt
    mask, c = b"", 0
    while len(mask) < len(db):
        mask += hashlib.new(md, hh + c.to_bytes(4, "big")).digest()
        c += 1
    masked = bytearray(x ^ y for x, y in zip(db, mask))
    masked[0] &= 0xFF >> (8 * em_len - em_bits)
    em = bytes(masked) + hh + b"\xbc"
    return b"\0" * ((bits + 7) // 8 - em_len) + em


def sign(alg, key, msg, salt=None):
    """The signature of msg (bytes): Python's hmac, or OpenSSL's command line"""
    family, md = ALGS[alg]
    if family == "hmac":
        return hmac.new(key, msg, md).digest()
    m = tmp(msg)
    if family == "rsa":
        return ossl("dgst", "-" + md, "-sign", key.path, m)
    if family == "pss":
        salt = SALT if salt is None else salt
        em = emsa_pss(md, msg, salt[:hashlib.new(md).digest_size], key.bits)
        # RSA's private operation on the encoded message, unpadded (m^d mod n): pkeyutl's
        # -sign takes a digest, -decrypt with padding none takes the whole block
        return ossl("pkeyutl", "-decrypt", "-inkey", key.path, "-pkeyopt",
                    "rsa_padding_mode:none", "-in", tmp(em))
    if family == "ec":
        der = ossl("dgst", "-" + md, "-sign", key.path, "-sigopt", "nonce-type:1", m)
        return jose_of_der(der, COORD[alg])
    return ossl("pkeyutl", "-sign", "-inkey", key.path, "-rawin", "-in", m)


def verifies(alg, key, msg, sig):
    """OpenSSL's command line (or hmac) on a signature, independent of the signing"""
    family, md = ALGS[alg]
    if family == "hmac":
        return hmac.compare_digest(hmac.new(key, msg, md).digest(), sig)
    m = tmp(msg)
    pub = key.pub_path
    if family in ("rsa", "pss"):
        opts = ["-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:digest"] \
            if family == "pss" else []
        r = subprocess.run([OPENSSL, "dgst", "-" + md, "-verify", pub, "-signature", tmp(sig),
                            *opts, m], capture_output=True)
    elif family == "ec":
        r = subprocess.run([OPENSSL, "dgst", "-" + md, "-verify", pub, "-signature",
                            tmp(der_of_jose(sig, COORD[alg])), m], capture_output=True)
    else:
        r = subprocess.run([OPENSSL, "pkeyutl", "-verify", "-pubin", "-inkey", pub, "-rawin",
                            "-in", m, "-sigfile", tmp(sig)], capture_output=True)
    return r.returncode == 0


def compact(obj):
    return json.dumps(obj, separators=(",", ":"), ensure_ascii=False)


def token(alg, key, header, payload, salt=None, check=True):
    """A compact JWS of the header and payload texts; verified before it is used"""
    si = b64e(header.encode()) + "." + b64e(payload.encode())
    sig = sign(alg, key, si.encode(), salt)
    if check:
        assert verifies(alg, key, si.encode(), sig), (alg, "the oracle's own token")
    return si + "." + b64e(sig)


# ---- the ops' words ----------------------------------------------------------------------------


def iso(sec):
    return datetime.fromtimestamp(sec, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def span(a, b):
    s = abs(b - a)
    if s <= 0:
        return "less than a second"
    out, shown = [], 0
    for size, name in ((86400, "d"), (3600, "h"), (60, "min"), (1, "s")):
        if s >= size or shown:
            n, s = divmod(s, size)
            if n:
                out.append("%d %s" % (n, name))
            shown += 1
            if shown == 2:
                break
    return " ".join(out)


def quoted(s):
    return '"%s"' % s


NOT_CHECKED = {
    "exp": ("not checked", "no time given"), "nbf": ("not checked", "no time given"),
    "iss": ("not checked", "no issuer given"), "aud": ("not checked", "no audience given"),
    "sub": ("not checked", "no subject given"), "required": ("not checked", "none required")}


def checks(signature, **claims):
    """Checks's record: the signature's result and detail, then each claim's (not checked by
    default)"""
    out = {"signature": {"result": signature[0], "detail": signature[1]}}
    for name in ("exp", "nbf", "iss", "aud", "sub", "required"):
        r, d = claims.get(name, NOT_CHECKED[name])
        out[name] = {"result": r, "detail": d}
    return out


def unreadable():
    return {name: ("not checked", "the token can't be read") for name in NOT_CHECKED}


def reason(chk, notes=()):
    parts = []
    for name, c in chk.items():
        if c["result"] == "failed":
            parts.append(c["detail"] if name == "signature" else name + ": " + c["detail"])
    return "; ".join(parts + list(notes))


def verify_out(tok, chk, notes=("time not checked",), header=True):
    """Verify's outputs for a readable token"""
    h, p, _ = tok.split(".")
    out = {"valid": {"hex": "01" if all(c["result"] != "failed" for c in chk.values())
                     else "00"},
           "reason": {"text": reason(chk, notes)},
           "checks": {"json": chk}}
    if header:
        out["header"] = {"json": json.loads(b64d(h))}
    try:
        out["payload"] = {"json": json.loads(b64d(p))}
    except ValueError:
        pass
    return out


def text(s):
    return {"text": s}


# ---- the vectors -------------------------------------------------------------------------------

CLAIMS = {"sub": "1234567890", "name": "Ada", "iat": 1516239022}
PAYLOAD = compact(CLAIMS)
SALT = bytes(range(64))
SECRET = b"a secret of thirty-two bytes ok!"


def keyset():
    k = json.loads(KEYS.read_text(encoding="utf-8"))
    keys = {name: Key(name, v["private"], v["public"]) for name, v in k["keys"].items()}
    return keys, k["certificate"]


def key_for(alg, keys):
    family = ALGS[alg][0]
    if family in ("rsa", "pss"):
        return keys["rsa2048"]
    if family == "ec":
        return keys[{"ES256": "p256", "ES384": "p384", "ES512": "p521", "ES256K": "k256"}[alg]]
    if family == "ed":
        return keys["ed25519"]
    return SECRET


def sign_params(alg, **more):
    p = {"alg": alg.lower()}
    if ALGS[alg][0] == "pss":
        p["rnd"] = {"hex": SALT.hex()}
    p.update(more)
    return p


def oracle_cases(keys, cert):
    """Both directions for each algorithm and key form"""
    sign_cases, verify_cases = [], []
    header_of = lambda alg, **m: compact({"alg": alg, "typ": "JWT", **m})
    for alg, (family, md) in ALGS.items():
        key = key_for(alg, keys)
        # RFC 7518 3.2: a secret shorter than the hash is verified, with a note
        notes = ("time not checked",)
        if family == "hmac" and len(SECRET) < hashlib.new(md).digest_size:
            notes = ("the secret is %d bytes, shorter than the hash's %d (RFC 7518 3.2)"
                     % (len(SECRET), hashlib.new(md).digest_size),) + notes
        tok = token(alg, key, header_of(alg), PAYLOAD, SALT)
        # Sign: the oracle's token, byte for byte, from each form of the private key
        if family == "hmac":
            forms = [("the secret's bytes", {"text": SECRET.decode()}),
                     ("a JWK of kty oct", text(compact({"kty": "oct", "k": b64e(SECRET)})))]
        else:
            forms = [("a PKCS #8 PEM", text(key.private_pem)),
                     ("a private JWK", text(compact(key.jwk(private=True))))]
            if family in ("rsa", "pss", "ec"):
                forms.append(("a traditional PEM", text(key.traditional())))
        for what, k in forms:
            sign_cases.append({
                "name": "%s with %s: the oracle's token" % (alg, what),
                "params": sign_params(alg), "types": {"in": "text"},
                "in": {"in": text('{"sub": "1234567890", "name": "Ada", "iat": 1516239022}'),
                       "key": k},
                "out": {"out": text(tok)}})
        # Verify: the oracle's token under each form of the key
        if family == "hmac":
            vforms = [("the secret's bytes", text(SECRET.decode()), "a secret of 32 bytes"),
                      ("a JWK of kty oct", text(compact({"kty": "oct", "k": b64e(SECRET)})),
                       "a secret of 32 bytes")]
        else:
            vforms = [("a public PEM", text(key.public_pem), key.describe()),
                      ("a PKCS #8 private PEM", text(key.private_pem), key.describe(True)),
                      ("a public JWK", text(compact(key.jwk())), key.describe())]
            if family in ("rsa", "pss"):
                vforms.append(("an RSA PUBLIC KEY PEM", text(key.rsa_public()), key.describe()))
                vforms.append(("its certificate", text(cert), key.describe()))
            if family == "ec":
                vforms.append(("an EC PRIVATE KEY PEM", text(key.traditional()),
                               key.describe(True)))
        for what, k, desc in vforms:
            verify_cases.append({
                "name": "%s, the oracle's token, under %s: valid" % (alg, what),
                "params": {}, "in": {"in": text(tok), "key": k},
                "out": verify_out(tok, checks(("passed", alg + " with " + desc)), notes)})
        # The same token, the payload changed: false
        h, p, s = tok.split(".")
        bad = h + "." + b64e(compact({**CLAIMS, "name": "Eve"}).encode()) + "." + s
        k = vforms[0][1]
        verify_cases.append({
            "name": "%s, the oracle's token with another payload: false" % alg,
            "params": {}, "in": {"in": text(bad), "key": k},
            "out": verify_out(bad, checks(("failed", "the signature doesn't verify: another "
                                                     "key, or a changed token")), notes)})
        # A fixed algorithm, the token's own: valid
        verify_cases.append({
            "name": "%s under the fixed algorithm %s: valid" % (alg, alg),
            "params": {"alg": alg.lower()}, "in": {"in": text(tok), "key": vforms[0][1]},
            "out": verify_out(tok, checks(("passed", alg + " with " + vforms[0][2])), notes)})

    # A JWK Set: the key by kid, and by its type when the token has no kid
    jwks = compact({"keys": [
        keys["p256"].jwk(kid="ec-1", use="sig"), keys["rsa2048"].jwk(kid="rsa-1"),
        keys["ed25519"].jwk(kid="ed-1"), keys["p384"].jwk(kid="ec-2", alg="ES384"),
        keys["rsa1024"].jwk(kid="rsa-enc", use="enc")]})
    for alg, kid, key in (("ES256", "ec-1", keys["p256"]), ("RS256", "rsa-1", keys["rsa2048"]),
                          ("PS512", "rsa-1", keys["rsa2048"]), ("EdDSA", "ed-1", keys["ed25519"]),
                          ("ES384", "ec-2", keys["p384"])):
        tok = token(alg, key, header_of(alg, kid=kid), PAYLOAD, SALT)
        verify_cases.append({
            "name": "%s with kid %s, a JWK Set of five: the kid's key" % (alg, kid),
            "params": {}, "in": {"in": text(tok), "key": text(jwks)},
            "out": verify_out(tok, checks(("passed", "%s with %s, kid %s of the set"
                                           % (alg, key.describe(), quoted(kid)))))})
        # Sign with kid gives the same token
        sign_cases.append({
            "name": "%s with kid %s: the oracle's token" % (alg, kid),
            "params": sign_params(alg, kid=kid), "types": {"in": "text"},
            "in": {"in": text(PAYLOAD), "key": text(key.private_pem)},
            "out": {"out": text(tok)}})
    tok = token("ES256K", keys["k256"], header_of("ES256K"), PAYLOAD)
    one = compact({"keys": [keys["k256"].jwk(kid="k"), keys["p256"].jwk(kid="p")]})
    verify_cases.append({
        "name": "ES256K with no kid, a JWK Set with one secp256k1 key: that key",
        "params": {}, "in": {"in": text(tok), "key": text(one)},
        "out": verify_out(tok, checks(("passed", "ES256K with %s, kid \"k\" of the set"
                                       % keys["k256"].describe())))})
    return sign_cases, verify_cases


def key_files(rsa, cert):
    """The RSA key's public half as real files hold it, with something before its PEM block: a
    byte order mark, openssl pkcs12 -nokeys's Bag Attributes, openssl x509 -text's dump, comment
    lines"""
    p12 = tmp(b"", ".p12")
    ossl("pkcs12", "-export", "-in", tmp(cert, ".pem"), "-inkey", rsa.path, "-passout", "pass:x",
         "-out", p12)
    bag = ossl("pkcs12", "-in", p12, "-nokeys", "-passin", "pass:x").decode()
    dump = ossl("x509", "-in", tmp(cert, ".pem"), "-text").decode()
    return [("a byte order mark before the PEM", "﻿" + rsa.public_pem),
            ("openssl pkcs12 -nokeys output (Bag Attributes)", bag.replace("\r\n", "\n")),
            ("openssl x509 -text output", dump.replace("\r\n", "\n")),
            ("a PEM after # comment lines",
             "# The API's token key\n# rotated yearly\n" + rsa.public_pem)]


def other_pems(rsa, cert):
    """Public PEM blocks under labels that carry no key Auto reads: openssl x509 -trustout's
    TRUSTED CERTIFICATE and openssl req's CERTIFICATE REQUEST (each deterministic: no nonce)"""
    trusted = ossl("x509", "-in", tmp(cert, ".pem"), "-trustout").decode()
    conf = tmp("[req]\ndistinguished_name = dn\n[dn]\n", ".cnf")
    csr = ossl("req", "-config", conf, "-new", "-key", rsa.path, "-subj", "/CN=jwt-oracle",
               "-sha256").decode()
    return [("TRUSTED CERTIFICATE", trusted.replace("\r\n", "\n")),
            ("CERTIFICATE REQUEST", csr.replace("\r\n", "\n"))]


def attack_cases(keys, cert):
    """RFC 8725's attacks and the algorithm rule, each with its refusal's words"""
    cases = []
    p256, rsa = keys["p256"], keys["rsa2048"]

    def case(name, tok, key, sig, params=None, notes=("time not checked",)):
        cases.append({"name": name, "params": params or {}, "in": {"in": text(tok), "key": key},
                      "out": verify_out(tok, checks(sig), notes)})

    # alg none (RFC 7515 A.5), under a secret and under a fixed algorithm
    none = b64e(b'{"alg":"none"}') + "." + b64e(PAYLOAD.encode()) + "."
    case("alg none, an unsecured token: never valid", none, text(SECRET.decode()),
         ("failed", "an unsecured token (alg none)"))
    case("alg none under a fixed HS256: never valid", none, text(SECRET.decode()),
         ("failed", "an unsecured token (alg none)"), {"alg": "hs256"})
    # HS256 keyed with the RSA public key's PEM: the classic confusion
    conf = token("HS256", rsa.public_pem.encode(), compact({"alg": "HS256", "typ": "JWT"}),
                 PAYLOAD)
    case("HS256 signed with the RSA public key's PEM as its secret: refused by key", conf,
         text(rsa.public_pem),
         ("failed", "an HS256 token needs a secret; the key is " + rsa.describe()))
    case("the same under Key format Secret: refused, the secret is a PEM", conf,
         text(rsa.public_pem), ("failed", "an HS256 token needs a secret; the key is a PEM"),
         {"keyFormat": "secret"})
    case("HS256 keyed with the RSA public JWK: refused", conf, text(compact(rsa.jwk())),
         ("failed", "an HS256 token needs a secret; the key is " + rsa.describe()))
    # The same confusion with the public key as files hold it, text before the block: found under
    # Auto, refused under Secret; each file still verifies its own RS256 token
    rs = token("RS256", rsa, compact({"alg": "RS256", "typ": "JWT"}), PAYLOAD)
    jwk_bom = "﻿" + compact(rsa.jwk())
    for what, body in key_files(rsa, cert) + [("a public JWK after a byte order mark", jwk_bom)]:
        forged = token("HS256", body.encode(), compact({"alg": "HS256", "typ": "JWT"}), PAYLOAD)
        is_jwk = body is jwk_bom
        case("HS256 forged with %s as its secret: refused by key" % what, forged, text(body),
             ("failed", "an HS256 token needs a secret; the key is " + rsa.describe()))
        case("HS256 forged with %s, under Key format Secret: refused" % what, forged, text(body),
             ("failed", "an HS256 token needs a secret; the key is "
              + ("a JWK" if is_jwk else "a PEM")), {"keyFormat": "secret"})
        case("RS256 under %s: valid" % what, rs, text(body),
             ("passed", "RS256 with " + rsa.describe()))
    # An empty secret keys HMAC with nothing: never valid
    empty = token("HS256", b"", compact({"alg": "HS256", "typ": "JWT"}), PAYLOAD)
    case("HS256 MACed with no key, under an empty key: refused", empty, text(""),
         ("failed", "an HS256 token needs a secret; the key is empty"))
    case("HS256 MACed with no key, under an empty key as a Secret: refused", empty, text(""),
         ("failed", "an HS256 token needs a secret; the key is empty"), {"keyFormat": "secret"})
    case("HS256 MACed with no key, under a JWK of kty oct with k empty: refused", empty,
         text('{"kty":"oct","k":""}'),
         ("failed", "an HS256 token needs a secret; the key is empty"))
    # A key file holding only a line break is as empty
    blank = token("HS256", b"\n", compact({"alg": "HS256", "typ": "JWT"}), PAYLOAD)
    case("HS256 MACed with a line break, under a key of only that line break: refused", blank,
         text("\n"), ("failed", "an HS256 token needs a secret; the key is empty"))
    # A JWK with white space before its byte order mark: still a JWK, never a secret
    jwk_ws = "\n﻿" + compact(rsa.jwk())
    forged = token("HS256", jwk_ws.encode(), compact({"alg": "HS256", "typ": "JWT"}), PAYLOAD)
    case("HS256 forged with a public JWK after a line break and a byte order mark, under Key "
         "format Secret: refused", forged, text(jwk_ws),
         ("failed", "an HS256 token needs a secret; the key is a JWK"), {"keyFormat": "secret"})
    case("HS256 forged with a public JWK after a line break and a byte order mark: refused by key",
         forged, text(jwk_ws),
         ("failed", "an HS256 token needs a secret; the key is " + rsa.describe()))
    # A PEM block of any label is public text: never a secret. At the start, Auto reads it as a PEM
    # and finds no key in it; after text, it is a secret that holds a PEM
    for label, body in other_pems(rsa, cert):
        for where, t in (("at the start", body), ("after text", "# issued for the API\n" + body)):
            forged = token("HS256", t.encode(), compact({"alg": "HS256", "typ": "JWT"}), PAYLOAD)
            what = "HS256 forged with a %s %s as its secret" % (label, where)
            if where == "at the start":
                cases.append({"name": what + ": refused, no key in the PEM", "params": {},
                              "in": {"in": text(forged), "key": text(t)},
                              "error": {"key": VERIFY + ".errors.keyPemNone",
                                        "values": {"labels": label}}})
            else:
                case(what + ": refused", forged, text(t),
                     ("failed", "an HS256 token needs a secret; the key is a PEM"))
            case(what + ", under Key format Secret: refused", forged, text(t),
                 ("failed", "an HS256 token needs a secret; the key is a PEM"),
                 {"keyFormat": "secret"})
    # A header jwk with the attacker's key: never used
    attacker = keys["p256b"]
    tok = token("ES256", attacker, compact({"alg": "ES256", "jwk": attacker.jwk()}), PAYLOAD)
    case("a header jwk with the attacker's key, signed by it: not used, false", tok,
         text(p256.public_pem),
         ("failed", "the signature doesn't verify: another key, or a changed token "
                    "(the header's jwk isn't used)"))
    tok = token("ES256", p256, compact({"alg": "ES256", "jku": "https://x.test/k",
                                        "x5u": "https://x.test/c"}), PAYLOAD)
    case("jku and x5u in the header: nothing fetched, the key given verifies", tok,
         text(p256.public_pem),
         ("passed", "ES256 with " + p256.describe() + " (the header's jku, x5u isn't used)"))
    # crit (RFC 7515 4.1.11) and b64 (RFC 7797)
    for hdr, words in (
            ({"alg": "HS256", "crit": ["exp2"], "exp2": 1},
             'the header\'s crit lists "exp2", an extension this node doesn\'t implement'),
            ({"alg": "HS256", "crit": ["exp2"]},
             'the header\'s crit lists "exp2", which the header doesn\'t have'),
            ({"alg": "HS256", "crit": ["alg"]},
             'the header\'s crit lists "alg", a name RFC 7515 defines'),
            ({"alg": "HS256", "crit": []}, "the header's crit isn't a list of extension names"),
            ({"alg": "HS256", "crit": "exp2", "exp2": 1},
             "the header's crit isn't a list of extension names"),
            ({"alg": "HS256", "b64": False, "crit": ["b64"]},
             "unencoded payloads (b64: false) aren't supported"),
            ({"alg": "HS256", "b64": False}, "unencoded payloads (b64: false) aren't supported")):
        tok = token("HS256", SECRET, compact(hdr), PAYLOAD)
        case("crit and b64: " + compact(hdr), tok, text(SECRET.decode()), ("failed", words))
    tok = token("HS256", SECRET, compact({"alg": "HS256", "b64": True, "crit": ["b64"]}), PAYLOAD)
    case("b64 true in crit: understood, valid", tok, text(SECRET.decode()),
         ("passed", "HS256 with a secret of 32 bytes"))
    # A JWK Set whose kid points at a key of another type
    jwks = compact({"keys": [p256.jwk(kid="k1"), rsa.jwk(kid="k2")]})
    tok = token("RS256", rsa, compact({"alg": "RS256", "kid": "k1"}), PAYLOAD)
    case("a JWK Set's kid that names an EC key, for an RS256 token: refused", tok, text(jwks),
         ("failed", 'the key with kid "k1" is an EC P-256 key; RS256 needs an RSA key'))
    tok = token("RS256", rsa, compact({"alg": "RS256", "kid": "zz"}), PAYLOAD)
    case("a kid no key in the set has: false", tok, text(jwks),
         ("failed", 'no key in the set has kid "zz"'))
    two = compact({"keys": [rsa.jwk(kid="a"), keys["rsa1024"].jwk(kid="b")]})
    tok = token("RS256", rsa, compact({"alg": "RS256"}), PAYLOAD)
    case("no kid, two RSA keys in the set: several match", tok, text(two),
         ("failed", "several keys match; the token has no kid"))
    enc = compact({"keys": [rsa.jwk(kid="a", use="enc")]})
    case("no kid, the set's one RSA key is for encryption: none fits", tok, text(enc),
         ("failed", "no key in the set fits RS256 (it needs an RSA key)"))
    other = compact({"keys": [rsa.jwk(kid="a", alg="RS512")]})
    tok = token("RS256", rsa, compact({"alg": "RS256", "kid": "a"}), PAYLOAD)
    case("a set key whose own alg is another: not picked", tok, text(other),
         ("failed", 'the key with kid "a" is a key for RS512; RS256 needs an RSA key'))
    case("a single JWK whose own alg is another: false", tok,
         text(compact(rsa.jwk(alg="PS256"))),
         ("failed", "the key is for PS256; the token's alg is RS256"))
    case("a single JWK for encryption: false", tok, text(compact(rsa.jwk(use="enc"))),
         ("failed", "the key is for encryption (use: enc)"))
    # ECDSA's signature in DER, and r and s out of range
    si = b64e(b'{"alg":"ES256"}') + "." + b64e(PAYLOAD.encode())
    jose = sign("ES256", p256, si.encode())
    der = der_of_jose(jose, 32)
    tok = si + "." + b64e(der)
    case("ES256 with its signature in DER instead of r and s: refused", tok,
         text(p256.public_pem),
         ("failed", "the signature is %d bytes; ES256's is 64 (r and s, 32 bytes each, "
                    "RFC 7518 3.4)" % len(der)))
    n = ORDER["ES256"]
    for what, r, s in (("r zero", 0, int.from_bytes(jose[32:], "big")),
                       ("s zero", int.from_bytes(jose[:32], "big"), 0),
                       ("r the group's order", n, int.from_bytes(jose[32:], "big")),
                       ("s past the order", int.from_bytes(jose[:32], "big"), (1 << 256) - 1)):
        tok = si + "." + b64e(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
        case("ES256 with " + what + ": refused", tok, text(p256.public_pem),
             ("failed", "the signature's r or s is zero or not below the curve's order"))
    # r + n wraps as r for a verifier that reduces it: still refused
    r = int.from_bytes(jose[:32], "big")
    if r + n < (1 << 256):
        tok = si + "." + b64e((r + n).to_bytes(32, "big") + jose[32:])
        case("ES256 with r + n (the same r modulo n): refused", tok, text(p256.public_pem),
             ("failed", "the signature's r or s is zero or not below the curve's order"))
    # r or s equal to the order on the other curves (P-521's is 66 bytes with a leading 01)
    for alg in ("ES384", "ES512", "ES256K"):
        key, size, n2 = key_for(alg, keys), COORD[alg], ORDER[alg]
        si2 = b64e(compact({"alg": alg}).encode()) + "." + b64e(PAYLOAD.encode())
        j2 = sign(alg, key, si2.encode())
        r2, s2 = int.from_bytes(j2[:size], "big"), int.from_bytes(j2[size:], "big")
        for what, r, s in (("r the group's order", n2, s2), ("s the group's order", r2, n2)):
            tok = si2 + "." + b64e(r.to_bytes(size, "big") + s.to_bytes(size, "big"))
            case("%s with %s: refused" % (alg, what), tok, text(key.public_pem),
                 ("failed", "the signature's r or s is zero or not below the curve's order"))
    tok = si + "." + b64e(jose)
    case("the same signature as r and s: valid", tok, text(p256.public_pem),
         ("passed", "ES256 with " + p256.describe()))
    # The curve must be the algorithm's
    case("an ES256 token under a P-384 key: refused", tok, text(keys["p384"].public_pem),
         ("failed", "an ES256 token needs an EC P-256 key; the key is "
                    + keys["p384"].describe()))
    case("an ES256 token under an Ed25519 key: refused", tok, text(keys["ed25519"].public_pem),
         ("failed", "an ES256 token needs an EC P-256 key; the key is "
                    + keys["ed25519"].describe()))
    # A fixed algorithm refuses another
    tok = token("HS256", SECRET, compact({"alg": "HS256"}), PAYLOAD)
    case("an HS256 token under a fixed RS256: refused", tok, text(SECRET.decode()),
         ("failed", "the header's alg is HS256; this node verifies RS256 only"), {"alg": "rs256"})
    # Header problems
    for hdr, words in (('{"alg":"HS256","alg":"none"}', 'the header names "alg" twice'),
                       ('{"typ":"JWT"}', "the header has no alg"),
                       ('{"alg":256}', "the header's alg isn't a string"),
                       ('{"alg":"HS1"}', 'the header\'s alg "HS1" isn\'t one this node verifies')):
        tok = token("HS256", SECRET, hdr, PAYLOAD)
        case("header " + hdr, tok, text(SECRET.decode()), ("failed", words))
    # Short keys: verified, with a note
    tok = token("RS256", keys["rsa1024"], compact({"alg": "RS256"}), PAYLOAD)
    case("RS256 under a 1024-bit key: valid, with a note", tok,
         text(keys["rsa1024"].public_pem),
         ("passed", "RS256 with " + keys["rsa1024"].describe()),
         notes=("the RSA key is 1024 bits, under 2048 (RFC 7518 3.3)", "time not checked"))
    tok = token("HS512", b"secret", compact({"alg": "HS512"}), PAYLOAD)
    case("HS512 under a 6-byte secret: valid, with a note", tok, text("secret"),
         ("passed", "HS512 with a secret of 6 bytes"),
         notes=("the secret is 6 bytes, shorter than the hash's 64 (RFC 7518 3.2)",
                "time not checked"))
    return cases


EXP = 1765098843  # 2025-12-07T09:14:03Z


def claims_cases():
    """exp, nbf, iss, aud, sub and required, each against its value"""
    cases = []
    ok = ("passed", "HS256 with a secret of 32 bytes")

    def case(name, claims, params, expect, payload=None):
        body = payload if payload is not None else compact(claims)
        tok = token("HS256", SECRET, '{"alg":"HS256"}', body)
        notes = () if params.get("time") else ("time not checked",)
        cases.append({"name": name, "params": params,
                      "in": {"in": text(tok), "key": text(SECRET.decode())},
                      "out": verify_out(tok, checks(ok, **expect), notes)})

    def exp_words(now, exp, leeway):
        if now < exp:
            return "passed", "expires %s, %s after the time checked" % (iso(exp), span(exp, now))
        if now < exp + leeway:
            return "passed", "expired %s, %s before the time checked, within the leeway of %d s" \
                % (iso(exp), span(exp, now), leeway)
        if now == exp:
            return "failed", "expired %s, at the time checked" % iso(exp)
        return "failed", "expired %s, %s before the time checked" % (iso(exp), span(exp, now))

    def nbf_words(now, nbf, leeway):
        if now >= nbf:
            return "passed", "valid from %s, %s" % (
                iso(nbf), "the time checked" if now == nbf
                else span(nbf, now) + " before the time checked")
        if now >= nbf - leeway:
            return "passed", "valid from %s, %s after the time checked, within the leeway of " \
                             "%d s" % (iso(nbf), span(nbf, now), leeway)
        return "failed", "not valid before %s, %s after the time checked" % (iso(nbf),
                                                                            span(nbf, now))

    for delta in (-1, 0, 1, 10800):
        for leeway in (0, 30):
            now = EXP + delta
            cases_time = [str(now), iso(now)]
            for t in cases_time[:1] if leeway else cases_time:
                case("exp at the time checked %+d s, leeway %d (time %s)" % (delta, leeway, t),
                     {"exp": EXP}, {"time": t, "leeway": leeway},
                     {"exp": exp_words(now, EXP, leeway), "nbf": ("not checked",
                                                                  "the token has no nbf")})
                case("nbf at the time checked %+d s, leeway %d (time %s)" % (-delta, leeway, t),
                     {"nbf": EXP}, {"time": str(EXP - delta), "leeway": leeway},
                     {"nbf": nbf_words(EXP - delta, EXP, leeway),
                      "exp": ("not checked", "the token has no exp")})
    # Past the leeway, and a time with an offset and a fraction
    case("exp 31 s before the time checked, leeway 30", {"exp": EXP},
         {"time": str(EXP + 31), "leeway": 30},
         {"exp": exp_words(EXP + 31, EXP, 30), "nbf": ("not checked", "the token has no nbf")})
    case("nbf 31 s after the time checked, leeway 30", {"nbf": EXP},
         {"time": str(EXP - 31), "leeway": 30},
         {"nbf": nbf_words(EXP - 31, EXP, 30), "exp": ("not checked", "the token has no exp")})
    case("a time with an offset: the same instant", {"exp": EXP},
         {"time": "2025-12-07T11:14:02+02:00"},
         {"exp": exp_words(EXP - 1, EXP, 0), "nbf": ("not checked", "the token has no nbf")})
    case("a time half a second before exp: not yet expired", {"exp": EXP},
         {"time": str(EXP - 1) + ".5"},
         {"exp": ("passed", "expires %s, less than a second after the time checked" % iso(EXP)),
          "nbf": ("not checked", "the token has no nbf")})
    case("a fractional exp: compared with its fraction", {"exp": 1765098843.5},
         {"time": str(EXP) + ".25"},
         {"exp": ("passed", "expires 2025-12-07T09:14:03.5Z, less than a second after the "
                            "time checked"),
          "nbf": ("not checked", "the token has no nbf")})
    case("exp and nbf both, inside them", {"nbf": EXP - 3600, "exp": EXP + 86400 + 7200},
         {"time": str(EXP)},
         {"exp": ("passed", "expires %s, 1 d 2 h after the time checked" % iso(EXP + 93600)),
          "nbf": ("passed", "valid from %s, 1 h before the time checked" % iso(EXP - 3600))})
    # Not numbers
    case("exp a string: fails", {"exp": "tomorrow"}, {"time": str(EXP)},
         {"exp": ("failed", "exp isn't a number"), "nbf": ("not checked", "the token has no nbf")})
    case("nbf null: fails", {"nbf": None}, {"time": str(EXP)},
         {"nbf": ("failed", "nbf isn't a number"), "exp": ("not checked", "the token has no exp")})
    case("exp twice in the payload: fails", None, {"time": str(EXP)},
         {"exp": ("failed", "exp is in the payload twice"),
          "nbf": ("not checked", "the token has no nbf")},
         payload='{"exp":%d,"exp":%d}' % (EXP + 10, EXP - 10))
    case("no time: exp not checked, said in Reason", {"exp": 1}, {},
         {})
    # iss, sub, aud, required
    claims = {"iss": "https://issuer.test", "sub": "user-7", "aud": ["api", "web"],
              "exp": EXP}
    case("iss, sub and aud (a list) all as expected", claims,
         {"issuer": "https://issuer.test", "subject": "user-7", "audience": "web"},
         {"iss": ("passed", 'iss is "https://issuer.test"'), "sub": ("passed", 'sub is "user-7"'),
          "aud": ("passed", 'aud holds "web"')})
    case("another issuer and an audience the list doesn't hold", claims,
         {"issuer": "https://other.test", "audience": "mobile"},
         {"iss": ("failed", 'iss is "https://issuer.test", not "https://other.test"'),
          "aud": ("failed", 'aud ["api", "web"] doesn\'t hold "mobile"')})
    case("aud a string, the same", {"aud": "api"}, {"audience": "api"},
         {"aud": ("passed", 'aud is "api"')})
    case("aud a string, another", {"aud": "api"}, {"audience": "web"},
         {"aud": ("failed", 'aud is "api", not "web"')})
    case("aud a number: fails", {"aud": 7}, {"audience": "7"},
         {"aud": ("failed", "aud isn't a string or a list of strings")})
    case("aud a list with a number: fails", {"aud": ["api", 7]}, {"audience": "api"},
         {"aud": ("failed", "aud isn't a string or a list of strings")})
    case("no iss when one is expected: fails", {"sub": "x"}, {"issuer": "me"},
         {"iss": ("failed", "the token has no iss")})
    case("sub a number: fails", {"sub": 7}, {"subject": "7"},
         {"sub": ("failed", "sub isn't a string")})
    case("required, all present", claims, {"required": "iss, exp ,aud"},
         {"required": ("passed", "all present: iss, exp, aud")})
    case("required, two missing", claims, {"required": "iss,jti,nbf"},
         {"required": ("failed", "missing: jti, nbf")})
    case("a payload that is a list: the claims can't be checked", None,
         {"issuer": "me", "required": "iss"},
         {"iss": ("failed", "the payload isn't a JSON object"),
          "required": ("failed", "the payload isn't a JSON object")},
         payload='["iss", "me"]')
    return cases


def time_refusals():
    tok = token("HS256", SECRET, '{"alg":"HS256"}', PAYLOAD)
    out = []
    for t in ("tomorrow", "2025-12-07T09:14:03", "17650988431234", "1765098843.1234567890",
              "1765098843."):
        out.append({"name": "Time %s: refused" % quoted(t), "params": {"time": t},
                    "in": {"in": text(tok), "key": text(SECRET.decode())},
                    "error": {"key": VERIFY + ".errors.badTime"}})
    return out


def unreadable_cases():
    """Tokens Verify can't read: false, the header and payload failing with Decode's words"""
    cases = []
    for name, tok, words in (
            ("two parts", "eyJhbGciOiJIUzI1NiJ9.e30",
             "a JWT has three parts separated by dots; this has 2"),
            ("five parts (JWE)", "a.b.c.d.e", "an encrypted token (JWE) can't be read"),
            ("a + in the signature", "eyJhbGciOiJIUzI1NiJ9.e30.ab+c",
             "the signature isn't base64url (the URL alphabet, no padding, no spaces)"),
            ("a header that is a list", b64e(b"[1]") + ".e30.",
             "the header isn't a JSON object")):
        chk = {"signature": {"result": "failed", "detail": words}}
        for n, (r, d) in unreadable().items():
            chk[n] = {"result": r, "detail": d}
        cases.append({"name": "a token with " + name + ": false", "params": {},
                      "in": {"in": text(tok), "key": text(SECRET.decode())},
                      "out": {"valid": {"hex": "00"},
                              "reason": text(words + "; time not checked"),
                              "checks": {"json": chk}}})
    return cases


def decode_cases():
    """Decode's reading and its refusals"""
    cases = []
    tok = token("HS256", SECRET, '{"alg":"HS256","typ":"JWT"}', PAYLOAD)
    h, p, s = tok.split(".")

    def ok(name, t, header, payload, pbytes, sig, si):
        out = {"header": {"json": header}, "payloadBytes": {"hex": pbytes.hex()},
               "signature": {"hex": sig.hex()}, "signingInput": text(si)}
        if payload is not None:
            out["payload"] = {"json": payload}
        cases.append({"name": name, "params": {}, "in": {"in": text(t)}, "out": out})

    ok("an HS256 token", tok, {"alg": "HS256", "typ": "JWT"}, CLAIMS, PAYLOAD.encode(), b64d(s),
       h + "." + p)
    ok("Bearer and white space around it", "  Bearer\t" + tok + "\r\n",
       {"alg": "HS256", "typ": "JWT"}, CLAIMS, PAYLOAD.encode(), b64d(s), h + "." + p)
    ok("bearer in lower case", "bearer " + tok, {"alg": "HS256", "typ": "JWT"}, CLAIMS,
       PAYLOAD.encode(), b64d(s), h + "." + p)
    none = b64e(b'{"alg":"none"}') + "." + p + "."
    ok("alg none decodes like any other", none, {"alg": "none"}, CLAIMS, PAYLOAD.encode(), b"",
       b64e(b'{"alg":"none"}') + "." + p)
    ok("an empty payload part", h + ".." + s, {"alg": "HS256", "typ": "JWT"}, None, b"",
       b64d(s), h + ".")
    for name, t, err, values in (
            ("two parts", h + "." + p, "notThreeParts", {"count": "2"}),
            ("four parts", h + "." + p + "." + s + ".x", "notThreeParts", {"count": "4"}),
            ("one part", h, "notThreeParts", {"count": "1"}),
            ("five parts (JWE)", "eyJhbGciOiJSU0EtT0FFUCJ9.a.b.c.d", "encrypted", None),
            ("a + in the payload (Base64, not base64url)", h + ".ab+c." + s, "badPart",
             {"part": "payload"}),
            ("a / in the header", "ab/c." + p + "." + s, "badPart", {"part": "header"}),
            ("padding in the signature", h + "." + p + "." + s + "=", "badPart",
             {"part": "signature"}),
            ("a space inside", h + ". " + p + "." + s, "badPart", {"part": "payload"}),
            ("a part of 4n+1 characters", h + "." + p + ".abcde", "badPart",
             {"part": "signature"}),
            ("bits past the last byte not zero", h + "." + p + ".AB", "badPart",
             {"part": "signature"}),
            ("a header that isn't JSON", b64e(b"{alg}") + "." + p + "." + s, "headerNotObject",
             None),
            ("a header that is a string", b64e(b'"HS256"') + "." + p + "." + s,
             "headerNotObject", None),
            ("an empty header", "." + p + "." + s, "headerNotObject", None),
            ("a header that isn't UTF-8", b64e(b'{"alg":"\xff"}') + "." + p + "." + s,
             "headerNotObject", None)):
        e = {"key": DECODE + ".errors." + err}
        if values:
            e["values"] = values
        cases.append({"name": name + ": refused", "params": {}, "in": {"in": text(t)},
                      "error": e})
    return cases


RFC7515_A5 = ("eyJhbGciOiJub25lIn0.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGF"
              "tcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.")


def decode_rfc():
    """Decode of the RFCs' tokens (Verify's rfc.json, and RFC 7515 A.5's unsecured one): each
    part from Python's base64 and json; RFC 8037 A.4's payload isn't JSON, so Payload fails alone
    (left out here: graphs/jwt.json checks its error)"""
    doc = json.loads((FOLDER[VERIFY] / "vectors/rfc.json").read_text(encoding="utf-8"))
    toks = [(c["name"], c["in"]["in"]["text"]) for c in doc["cases"]]
    toks.append(("RFC 7515 A.5: an unsecured JWS (alg none)", RFC7515_A5))
    cases = []
    for name, tok in toks:
        h, p, sig = tok.split(".")
        out = {"header": {"json": json.loads(b64d(h))}, "payloadBytes": {"hex": b64d(p).hex()},
               "signature": {"hex": b64d(sig).hex()}, "signingInput": text(h + "." + p)}
        try:
            out["payload"] = {"json": json.loads(b64d(p))}
        except ValueError:
            pass
        cases.append({"name": name, "params": {}, "in": {"in": text(tok)}, "out": out})
    return cases


def sign_refusals(keys, cert):
    cases = []
    rsa = keys["rsa2048"]

    def refused(name, params, payload, key, err, values=None, types="text"):
        e = {"key": err if err.startswith("engine.") else SIGN + ".errors." + err}
        if values is not None:
            e["values"] = values
        c = {"name": name + ": refused", "params": params, "in": {"in": text(payload),
                                                                  "key": key}, "error": e}
        if types:
            c["types"] = {"in": types}
        cases.append(c)

    s = text(SECRET.decode())
    refused("a payload that isn't JSON", {}, "{sub: 1}", s, "payloadNotJson")
    refused("a payload that is a list", {}, "[1,2]", s, "payloadNotObject")
    refused("a payload that is a string", {}, '"x"', s, "payloadNotObject")
    refused("alg in Header", {"header": '{"alg":"none"}'}, PAYLOAD, s, "headerAlg")
    refused("typ in Header", {"header": '{"typ":"x"}'}, PAYLOAD, s, "headerOwn", {"name": "typ"})
    refused("kid in Header", {"header": '{"kid":"x"}'}, PAYLOAD, s, "headerOwn", {"name": "kid"})
    refused("b64 in Header", {"header": '{"b64":false}'}, PAYLOAD, s, "headerB64")
    refused("a name twice in Header", {"header": '{"cty":"a","cty":"b"}'}, PAYLOAD, s,
            "headerTwice", {"name": "cty"})
    refused("Header not an object", {"header": "[1]"}, PAYLOAD, s, "headerNotObject")
    refused("Header not JSON", {"header": "{cty}"}, PAYLOAD, s, "headerNotObject")
    refused("Set from time with no time", {"iat": "setFromTime"}, PAYLOAD, s, "emptyTime")
    refused("Set from time with a time that isn't one", {"iat": "setFromTime", "time": "soon"},
            PAYLOAD, s, "badTime")
    refused("HS256 with an RSA private PEM", {}, PAYLOAD, text(rsa.private_pem), "keyNotFit",
            {"alg": "HS256", "need": "a secret", "key": rsa.describe(True)})
    # HS* takes a secret only: never a key's text, wherever its block starts, and never nothing
    bag_file = key_files(rsa, cert)[1][1]
    refused("HS256 with openssl pkcs12 -nokeys output (Bag Attributes)", {}, PAYLOAD,
            text(bag_file), "keyNotFit",
            {"alg": "HS256", "need": "a secret", "key": rsa.describe()})
    refused("HS256 with a public JWK after a byte order mark", {}, PAYLOAD,
            text("﻿" + compact(rsa.jwk())), "keyNotFit",
            {"alg": "HS256", "need": "a secret", "key": rsa.describe()})
    refused("HS256 with a JWK of kty oct whose k is a PEM", {}, PAYLOAD,
            text(compact({"kty": "oct", "k": b64e(rsa.public_pem.encode())})), "keyNotFit",
            {"alg": "HS256", "need": "a secret", "key": "a PEM"})
    refused("HS256 with an empty key", {}, PAYLOAD, text(""), "keyEmpty", {"alg": "HS256"})
    refused("HS256 with a key of only a line break", {}, PAYLOAD, text("\n"), "keyEmpty",
            {"alg": "HS256"})
    refused("HS256 with a TRUSTED CERTIFICATE after text", {}, PAYLOAD,
            text("# issued for the API\n" + other_pems(rsa, cert)[0][1]), "keyNotFit",
            {"alg": "HS256", "need": "a secret", "key": "a PEM"})
    refused("HS384 with a JWK of kty oct whose k is empty", {"alg": "hs384"}, PAYLOAD,
            text('{"kty":"oct","k":""}'), "keyEmpty", {"alg": "HS384"})
    refused("RS256 with a secret", {"alg": "rs256"}, PAYLOAD, s, "keyNotFit",
            {"alg": "RS256", "need": "an RSA key", "key": "a secret of 32 bytes"})
    refused("ES256 with a P-384 key", {"alg": "es256"}, PAYLOAD,
            text(keys["p384"].private_pem), "keyNotFit",
            {"alg": "ES256", "need": "an EC P-256 key", "key": keys["p384"].describe(True)})
    refused("EdDSA with an RSA key", {"alg": "eddsa"}, PAYLOAD, text(rsa.private_pem),
            "keyNotFit", {"alg": "EdDSA", "need": "an Ed25519 key", "key": rsa.describe(True)})
    refused("RS256 with a public PEM", {"alg": "rs256"}, PAYLOAD, text(rsa.public_pem),
            "keyPublic", {"alg": "RS256"})
    refused("ES256 with a public JWK", {"alg": "es256"}, PAYLOAD,
            text(compact(keys["p256"].jwk())), "keyPublic", {"alg": "ES256"})
    refused("a JWK Set", {"alg": "rs256"}, PAYLOAD,
            text(compact({"keys": [rsa.jwk(private=True)]})), "keySet")
    # Rnd is 64 bytes whenever it shows (PS*): the engine's own length check
    refused("PS256 with no Rnd", {"alg": "ps256"}, PAYLOAD, text(rsa.private_pem),
            "engine.errors.constraintLen", {"name": "rnd", "actual": "0", "expected": "64"})
    refused("PS512 with 32 bytes of Rnd", {"alg": "ps512", "rnd": {"hex": SALT[:32].hex()}},
            PAYLOAD, text(rsa.private_pem), "engine.errors.constraintLen",
            {"name": "rnd", "actual": "32", "expected": "64"})
    refused("a PEM that isn't a key", {"alg": "rs256"}, PAYLOAD,
            text("-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n"), "keyPem")
    refused("an encrypted private key", {"alg": "rs256"}, PAYLOAD,
            text("-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n"
                 "-----END ENCRYPTED PRIVATE KEY-----\n"), "keyPemEncrypted")
    refused("a PEM of EC parameters only", {"alg": "es256"}, PAYLOAD,
            text("-----BEGIN EC PARAMETERS-----\nBggqhkjOPQMBBw==\n-----END EC PARAMETERS-----\n"),
            "keyPemNone", {"labels": "EC PARAMETERS"})
    refused("a JWK with kty AES", {"alg": "rs256"}, PAYLOAD, text('{"kty":"AES","k":"AA"}'),
            "keyJwkKty", {"kty": "AES"})
    refused("a JWK with crv X25519", {"alg": "eddsa"}, PAYLOAD,
            text('{"kty":"OKP","crv":"X25519","x":"AA"}'), "keyJwkCrv", {"crv": "X25519"})
    refused("an EC JWK whose x is short", {"alg": "es256"}, PAYLOAD,
            text(compact({**keys["p256"].jwk(private=True), "x": b64e(b"\1" * 31)})),
            "keyJwkMember", {"member": "x"})
    refused("an EC JWK whose point isn't on the curve", {"alg": "es256"}, PAYLOAD,
            text(compact({**keys["p256"].jwk(private=True), "y": b64e(b"\1" * 32)})),
            "keyJwkValues", {"kty": "EC"})
    refused("an RSA JWK with padding in n", {"alg": "rs256"}, PAYLOAD,
            text(compact({**rsa.jwk(private=True), "n": rsa.jwk()["n"] + "=="})),
            "keyJwkMember", {"member": "n"})
    refused("a record that isn't an object", {}, "[1]", s, "payloadNotObject", types=None)
    return cases


def sign_made(keys):
    """Sign's parameters: kid, typ, Header, iat, the payload's text kept as written"""
    cases = []

    def case(name, params, payload, header, body, key=SECRET, alg="HS256"):
        tok = token(alg, key, header, body)
        k = text(key.decode()) if isinstance(key, bytes) else text(key.private_pem)
        cases.append({"name": name, "params": {"alg": alg.lower(), **params},
                      "types": {"in": "text"}, "in": {"in": text(payload), "key": k},
                      "out": {"out": text(tok)}})

    case("typ empty, kid set", {"typ": "", "kid": "k-1"}, PAYLOAD, '{"alg":"HS256","kid":"k-1"}',
         PAYLOAD)
    case("Header's members after alg, typ and kid, in their order",
         {"kid": "k", "header": '{ "cty": "JWT", "x-n": [1, 2.50, {"a": null}] }'}, PAYLOAD,
         '{"alg":"HS256","typ":"JWT","kid":"k","cty":"JWT","x-n":[1,2.50,{"a":null}]}', PAYLOAD)
    case("the payload's own text: numbers and escapes as written, white space left out", {},
         '{\n  "n": 1.50,\n  "e": 1E3,\n  "s": "\\u00e9\\n",\n  "z": [ ]\n}',
         '{"alg":"HS256","typ":"JWT"}', '{"n":1.50,"e":1E3,"s":"\\u00e9\\n","z":[]}')
    case("iat set from an ISO time, replacing the payload's", {"iat": "setFromTime",
                                                               "time": "2025-12-07T09:14:03.9Z"},
         PAYLOAD, '{"alg":"HS256","typ":"JWT"}',
         compact({"sub": "1234567890", "name": "Ada", "iat": EXP}))
    case("iat set from Unix seconds, added at the end", {"iat": "setFromTime",
                                                         "time": str(EXP)},
         '{"sub":"x"}', '{"alg":"HS256","typ":"JWT"}', '{"sub":"x","iat":%d}' % EXP)
    case("iat set on an empty payload", {"iat": "setFromTime", "time": str(EXP)}, "{}",
         '{"alg":"HS256","typ":"JWT"}', '{"iat":%d}' % EXP)
    case("a non-ASCII claim, as UTF-8", {}, '{"name":"Ελένη"}', '{"alg":"HS256","typ":"JWT"}',
         '{"name":"Ελένη"}')
    case("PS256 with 64 bytes of Rnd: its first 32 are the salt", {"rnd": {"hex": SALT.hex()}},
         PAYLOAD, '{"alg":"PS256","typ":"JWT"}', PAYLOAD, keys["rsa2048"], "PS256")
    return cases


PATH = "record.path.text"


def path_node(path):
    """A Record path to text node: a scenario or an example expects text, not a record"""
    return {"type": "op", "op": PATH, "opVersion": 7, "params": {"path": path}}


def round_trip_scenario(keys):
    """Graph scenarios: Decode of a token, Sign into Verify for each key family, Now into
    Verify's time, a JWK Set picked by kid"""
    ed, p256, rsa = keys["ed25519"], keys["p256"], keys["rsa2048"]
    tok = token("HS256", SECRET, '{"alg":"HS256","typ":"JWT"}', PAYLOAD)
    nodes = {
        "payload": {"type": "input", "value": {"text": PAYLOAD, "valueType": "text"}},
        "secret": {"type": "input", "value": {"text": SECRET.decode()}},
        "pasted": {"type": "input", "value": {"text": "Bearer " + tok, "valueType": "text"}},
        "decode": {"type": "op", "op": DECODE, "opVersion": 1},
        "edKey": {"type": "input", "value": {"text": ed.private_pem}},
        "edPub": {"type": "input", "value": {"text": compact(ed.jwk())}},
        "ecKey": {"type": "input", "value": {"text": compact(p256.jwk(private=True))}},
        "rsaKey": {"type": "input", "value": {"text": rsa.traditional()}},
        "set": {"type": "input", "value": {"text": compact({"keys": [
            p256.jwk(kid="ec"), rsa.jwk(kid="rsa"), ed.jwk(kid="ed")]})}},
        "now": {"type": "op", "op": NOW, "opVersion": 1, "params": {"time": iso(EXP)}},
        "alg": path_node("$.alg"), "name": path_node("$.name"),
    }
    ed_rfc = json.loads((FOLDER[VERIFY] / "vectors/rfc.json").read_text(encoding="utf-8"))
    ed_tok = next(c["in"]["in"]["text"] for c in ed_rfc["cases"] if "8037" in c["name"])
    nodes["edToken"] = {"type": "input", "value": {"text": ed_tok, "valueType": "text"}}
    nodes["edDecode"] = {"type": "op", "op": DECODE, "opVersion": 1}
    wires = [{"from": "pasted.out", "to": "decode.in"}, {"from": "edToken.out", "to": "edDecode.in"},
             {"from": "decode.header", "to": "alg.in"}, {"from": "decode.payload", "to": "name.in"}]
    steps = [{"name": "Decode a pasted token: its header's alg",
              "request": {"node": "alg"},
              "expect": {"outcome": "value", "out": text("HS256")}},
             {"name": "Decode a pasted token: a claim",
              "request": {"node": "name"},
              "expect": {"outcome": "value", "out": text("Ada")}},
             {"name": "Decode RFC 8037 A.4's token: its payload isn't JSON, so Payload fails",
              "request": {"node": "edDecode", "port": "payload"},
              "expect": {"outcome": "error", "error": DECODE + ".errors.payloadNotJson"}},
             {"name": "and Payload bytes has it",
              "request": {"node": "edDecode", "port": "payloadBytes"},
              "expect": {"outcome": "value", "out": text("Example of Ed25519 signing")}}]
    for fam, alg, key, pub, params in (
            ("hs", "HS256", "secret", "secret", {}),
            ("ed", "EdDSA", "edKey", "edPub", {}),
            ("ec", "ES256", "ecKey", "set", {"kid": "ec"}),
            ("rsa", "PS384", "rsaKey", "set", {"kid": "rsa", "rnd": {"hex": SALT.hex()}})):
        keyobj = {"secret": SECRET, "edKey": ed, "ecKey": p256, "rsaKey": rsa}[key]
        header = compact({"alg": alg, "typ": "JWT", **({"kid": params["kid"]}
                                                        if "kid" in params else {})})
        want = token(alg, keyobj, header, PAYLOAD, SALT)
        nodes["sign_" + fam] = {"type": "op", "op": SIGN, "opVersion": 1,
                                "params": {"alg": alg.lower(), **params}}
        nodes["verify_" + fam] = {"type": "op", "op": VERIFY, "opVersion": 1}
        wires += [{"from": "payload.out", "to": "sign_%s.in" % fam},
                  {"from": key + ".out", "to": "sign_%s.key" % fam},
                  {"from": "sign_%s.out" % fam, "to": "verify_%s.in" % fam},
                  {"from": pub + ".out", "to": "verify_%s.key" % fam},
                  {"from": "now.out", "to": "verify_%s.time" % fam}]
        steps.append({"name": "Sign %s: the oracle's token" % alg,
                      "request": {"node": "sign_" + fam},
                      "expect": {"outcome": "value", "out": text(want)}})
        steps.append({"name": "Verify the %s token with Now wired into Time: valid" % alg,
                      "request": {"node": "verify_" + fam, "port": "valid"},
                      "expect": {"outcome": "value", "out": {"hex": "01"}}})
    steps.append({"name": "The JWK Set's key picked by kid, iat checked against nothing: "
                          "Reason says no claim failed",
                  "request": {"node": "verify_rsa", "port": "reason"},
                  "expect": {"outcome": "value", "out": text("")}})
    return {"source": SOURCE, "graph": {"nodes": nodes, "wires": wires}, "steps": steps}


def examples(keys):
    """Each op's examples (examples.json)"""
    tok = token("HS256", SECRET, '{"alg":"HS256","typ":"JWT"}', PAYLOAD)
    rfc_a1 = ("eyJ0eXAiOiJKV1QiLA0KICJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTk"
              "zODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.dBjftJeZ4CVP-mB92K27uhbU"
              "JU1p1r_wW1gFWFOEjXk")
    rfc_key = ('{"kty":"oct","k":"AyM1SysPpbyDfgZld3umj1qzKObwVMkoqQ-EstJQLr_T-1qS0gZH75aKtMN3Yj'
               '0iPS4hcgUuTwjAzZr1Z9CAow"}')
    rfc_claims = {"iss": "joe", "exp": 1300819380, "http://example.com/is_root": True}

    def ex(id_, nodes, wires, steps):
        return {"id": id_, "source": SOURCE, "graph": {"nodes": nodes, "wires": wires},
                "steps": steps}

    def inp(t, kind="text"):
        v = {"text": t}
        if kind == "text":
            v["valueType"] = "text"
        return {"type": "input", "value": v}

    def key(t):
        return inp(t, "bytes")

    def step(name, node, port, out):
        r = {"node": node}
        if port:
            r["port"] = port
        return {"name": name, "request": r, "expect": {"outcome": "value", "out": out}}

    decode = [
        ex("rfc7519", {"token": inp(rfc_a1), "decode": {"type": "op", "op": DECODE,
                                                         "opVersion": 1},
                       "alg": path_node("$.alg"), "issuer": path_node("$.iss")},
           [{"from": "token.out", "to": "decode.in"}, {"from": "decode.header", "to": "alg.in"},
            {"from": "decode.payload", "to": "issuer.in"}],
           [step("The header's alg", "alg", None, text("HS256")),
            step("A claim, not verified", "issuer", None, text(rfc_claims["iss"]))]),
        ex("bearer", {"token": inp("Bearer " + tok), "decode": {"type": "op", "op": DECODE,
                                                                "opVersion": 1},
                      "name": path_node("$.name")},
           [{"from": "token.out", "to": "decode.in"}, {"from": "decode.payload", "to": "name.in"}],
           [step("A claim", "name", None, text(CLAIMS["name"]))])]
    vnodes = lambda t, k, time, extra=None: {
        "token": inp(t), "key": key(k),
        "verify": {"type": "op", "op": VERIFY, "opVersion": 1,
                   "params": {"time": time, **(extra or {})}}}
    vw = [{"from": "token.out", "to": "verify.in"}, {"from": "key.out", "to": "verify.key"}]
    rsa = keys["rsa2048"]
    conf = token("HS256", rsa.public_pem.encode(), '{"alg":"HS256","typ":"JWT"}', PAYLOAD)
    verify = [
        ex("hs256", {**vnodes(rfc_a1, rfc_key, "2011-03-22T18:00:00Z"),
                     "exp": path_node("$.exp.detail")},
           vw + [{"from": "verify.checks", "to": "exp.in"}],
           [step("Valid", "verify", "valid", {"hex": "01"}),
            step("The exp check", "exp", None,
                 text("expires 2011-03-22T18:43:00Z, 43 min after the time checked"))]),
        ex("expired", vnodes(rfc_a1, rfc_key, "2011-03-22T21:43:00Z"), vw,
           [step("Not valid", "verify", "valid", {"hex": "00"}),
            step("Why", "verify", "reason",
                 text("exp: expired 2011-03-22T18:43:00Z, 3 h before the time checked"))]),
        ex("now", {**vnodes(rfc_a1, rfc_key, ""),
                   "now": {"type": "op", "op": NOW, "opVersion": 1,
                           "params": {"time": "2011-03-22T18:42:30.000Z"}},
                   "exp": path_node("$.exp.detail")},
           vw + [{"from": "now.out", "to": "verify.time"},
                 {"from": "verify.checks", "to": "exp.in"}],
           [step("Valid at Now's time", "verify", "valid", {"hex": "01"}),
            step("The exp check", "exp", None,
                 text("expires 2011-03-22T18:43:00Z, 30 s after the time checked"))]),
        ex("confusion", vnodes(conf, rsa.public_pem, ""), vw,
           [step("Not valid", "verify", "valid", {"hex": "00"}),
            step("Why", "verify", "reason",
                 text("an HS256 token needs a secret; the key is %s; time not checked"
                      % rsa.describe()))])]
    ed = keys["ed25519"]
    edtok = token("EdDSA", ed, '{"alg":"EdDSA","typ":"JWT"}', PAYLOAD)
    sign = [
        ex("hs256", {"claims": inp(PAYLOAD), "key": key(SECRET.decode()),
                     "sign": {"type": "op", "op": SIGN, "opVersion": 1}},
           [{"from": "claims.out", "to": "sign.in"}, {"from": "key.out", "to": "sign.key"}],
           [step("The token", "sign", None, text(tok))]),
        ex("round-trip", {"claims": inp(PAYLOAD), "key": key(ed.private_pem),
                          "public": key(compact(ed.jwk())),
                          "sign": {"type": "op", "op": SIGN, "opVersion": 1,
                                   "params": {"alg": "eddsa"}},
                          "verify": {"type": "op", "op": VERIFY, "opVersion": 1}},
           [{"from": "claims.out", "to": "sign.in"}, {"from": "key.out", "to": "sign.key"},
            {"from": "sign.out", "to": "verify.in"}, {"from": "public.out", "to": "verify.key"}],
           [step("The token", "sign", None, text(edtok)),
            step("Verified", "verify", "valid", {"hex": "01"})])]
    return {DECODE: decode, VERIFY: verify, SIGN: sign}


# ---- files -------------------------------------------------------------------------------------


def rfc_check():
    """Each RFC vector's signature, checked by hmac or OpenSSL's command line from its JWK"""
    doc = json.loads((FOLDER[VERIFY] / "vectors/rfc.json").read_text(encoding="utf-8"))
    n = 0
    for c in doc["cases"]:
        tok, jwk = c["in"]["in"]["text"], json.loads(c["in"]["key"]["text"])
        h, p, s = tok.split(".")
        alg = json.loads(b64d(h))["alg"]
        si, sig = (h + "." + p).encode(), b64d(s)
        if jwk["kty"] == "oct":
            assert verifies(alg, b64d(jwk["k"]), si, sig), c["name"]
        else:
            key = PublicOnly(jwk)
            assert verifies(alg, key, si, sig), c["name"]
        n += 1
    return n


class PublicOnly:
    """A JWK's public key as a PEM for the command line"""

    def __init__(self, jwk):
        if jwk["kty"] == "RSA":
            n, e = (int.from_bytes(b64d(jwk[m]), "big") for m in ("n", "e"))
            der = seq(seq(der_oid(RSA_OID), tlv(5, b"")), tlv(3, b"\0" + seq(der_int(n),
                                                                             der_int(e))))
        elif jwk["kty"] == "EC":
            der = seq(seq(der_oid(EC_OID), der_oid(CURVES[jwk["crv"]][0])),
                      tlv(3, b"\0\x04" + b64d(jwk["x"]) + b64d(jwk["y"])))
        else:
            der = seq(seq(der_oid(ED_OID)), tlv(3, b"\0" + b64d(jwk["x"])))
        self.pub_path = tmp(pem(der, "PUBLIC KEY"), ".pem")


def files(keys, cert):
    sign_cases, verify_cases = oracle_cases(keys, cert)
    made = "python -I -B %s --write" % SOURCE
    src = ("%s: the tokens signed by Python's hmac (HS*) and OpenSSL's command line (RS*, ES*, "
           "EdDSA; PS* as EMSA-PSS here and OpenSSL's raw RSA), each checked by the command line "
           "before it is written; the keys made by openssl genpkey for these tests "
           "(jwt-oracle-keys.json)") % SOURCE
    words = " The expected words are the op's rules written out, never an engine's output."
    out = {
        FOLDER[SIGN] / "vectors/oracle.json": {
            "source": src + ": JWT Sign must give the oracle's token byte for byte, from each "
                            "form of the key", "made": made, "cases": sign_cases + sign_made(keys)},
        FOLDER[SIGN] / "vectors/made.json": {
            "source": "Made for JWT Sign's refusals, each with its words (" + SOURCE + ")." + words,
            "made": made, "cases": sign_refusals(keys, cert)},
        FOLDER[VERIFY] / "vectors/oracle.json": {
            "source": src + ": JWT Verify must accept each, under each form of the key, and "
                            "refuse it changed", "made": made, "cases": verify_cases},
        FOLDER[VERIFY] / "vectors/attacks.json": {
            "source": "RFC 8725's attacks (algorithm confusion, alg none, keys in the header, "
                      "crit, the ECDSA signature's form and range) and the algorithm rule, the "
                      "tokens made by " + SOURCE + "." + words,
            "made": made, "cases": attack_cases(keys, cert)},
        FOLDER[VERIFY] / "vectors/claims.json": {
            "source": "RFC 7519 4.1's claims against the time and values given, the tokens "
                      "signed by Python's hmac (" + SOURCE + "); the dates from Python's "
                      "datetime." + words,
            "made": made, "cases": claims_cases() + time_refusals() + unreadable_cases()},
        FOLDER[DECODE] / "vectors/rfc.json": {
            "source": "The tokens of RFC 7515 appendix A (A.1 to A.5), RFC 8037 A.4 and RFC 7520 "
                      "4.1 to 4.4, typed in from the RFCs (JWT Verify's rfc.json, whose "
                      "signatures " + SOURCE + " --check verifies), each part from Python's "
                      "base64 and json",
            "made": made, "cases": decode_rfc()},
        FOLDER[DECODE] / "vectors/made.json": {
            "source": "Made for JWT Decode: tokens read and refused (" + SOURCE + "), the parts "
                      "from Python's base64 and json." + words,
            "made": made, "cases": decode_cases()},
        OPS / "graphs/jwt.json": round_trip_scenario(keys),
    }
    ex = examples(keys)
    for op, items_ in ex.items():
        out[FOLDER[op] / "examples.json"] = {"$schema": "../../examples.schema.json",
                                             "examples": items_}
    return out


def layout(v, ind=0, before=0, after=0):
    """JSON as the repository's prettier lays it out (printWidth 100): an object a member a line,
    an array of scalars on one line when it fits there, any other array an item a line"""
    pad = " " * (ind + 2)
    if isinstance(v, dict):
        if not v:
            return "{}"
        rows = []
        for i, (k, x) in enumerate(v.items()):
            key = json.dumps(k, ensure_ascii=False) + ": "
            tail = 1 if i < len(v) - 1 else 0
            rows.append(pad + key + layout(x, ind + 2, ind + 2 + len(key), tail))
        return "{\n" + ",\n".join(rows) + "\n" + " " * ind + "}"
    if isinstance(v, list):
        if not v:
            return "[]"
        if all(not isinstance(x, (dict, list)) for x in v):
            one = "[" + ", ".join(json.dumps(x, ensure_ascii=False) for x in v) + "]"
            if before + len(one) + after <= 100:
                return one
        rows = [pad + layout(x, ind + 2, ind + 2, 1 if i < len(v) - 1 else 0)
                for i, x in enumerate(v)]
        return "[\n" + ",\n".join(rows) + "\n" + " " * ind + "]"
    return json.dumps(v, ensure_ascii=False)


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(layout(value) + "\n", encoding="utf-8", newline="\n")


def main():
    global WORK
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--keys")
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("--work")
    args = parser.parse_args()
    version = ossl("version").decode().strip()
    with tempfile.TemporaryDirectory() as t:
        WORK = Path(args.work or t)
        WORK.mkdir(parents=True, exist_ok=True)
        if args.keys:
            make_keys(args.keys)
            return
        check_orders()
        rfc = rfc_check()
        keys, cert = keyset()
        docs = files(keys, cert)
        for path, want in docs.items():
            if args.write:
                write_json(path, want)
            else:
                got = json.loads(path.read_text(encoding="utf-8"))
                assert got == want, path.relative_to(REPO)
        counts = {str(p.relative_to(OPS)).replace("\\", "/"):
                  len(d.get("cases", d.get("steps", d.get("examples", [])))) for p, d in
                  docs.items()}
        print("%s; the curves' orders as OpenSSL's; %d RFC signatures verified" % (version, rfc))
        for p, n in counts.items():
            print("  %-40s %d" % (p, n))
        print("written" if args.write else "every file is as --write writes it")


if __name__ == "__main__":
    main()

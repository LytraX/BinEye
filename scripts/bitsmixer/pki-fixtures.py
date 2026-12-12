#!/usr/bin/env python3
"""The PKI ops' test material (ENGINE.md, "Keys and certificates"), made on this machine with
OpenSSL's command line: no file comes from the network. Each run makes new keys, so the files
differ from run to run; the vectors are written again from them by pki-oracle.py --write.

What it makes, beside the vectors that read it:

- src-shared/ops/pki/public-key/vectors/: the test keys, unencrypted (PKCS #8, and the traditional
  RSA PRIVATE KEY and EC PRIVATE KEY forms; PEM and DER), each key's public half as OpenSSL writes
  it (`*.pub.pem`, the oracle's expected SubjectPublicKeyInfo), two encrypted keys under
  TEST_PASSPHRASE (a test value, named as such), and a DSA key (an algorithm the trimmed OpenSSL
  doesn't build).
- src-shared/ops/pki/x509-parse/vectors/: a self-signed RSA CA; an EC P-256 leaf it signs, with
  SAN, EKU, AIA, CRL distribution points and policies; a self-signed Ed25519 certificate; a CSR
  with requested extensions; a CRL with three revoked entries and their reasons; a bundle of three
  certificates with text before them; and a certificate built here by hand with unusual but valid
  DER (long-form lengths, a GeneralizedTime past 2050, a BMPString, a 20-byte serial), signed by
  the CA's key.
- Made from those, without new keys (`--derived` makes only these, from the files already there):
  the CA as a TRUSTED CERTIFICATE (openssl x509 -trustout: trusted for server authentication,
  rejected for client authentication, an alias); a leaf with an empty subject and its name in a
  critical SAN, as short-lived certificates are; the leaf's certificate with its private key
  in one PEM, as servers such as haproxy read them; and files of nothing but blocks as openssl
  writes them, LF and CR LF: the CA's key and certificate, and a chain of three certificates.
- DER that isn't a certificate, a CRL, a CSR or a key but has a layout like one, for the ops'
  words: DH parameters (RFC 7919's ffdhe2048 through `openssl dhparam -outform DER`: a prime and
  its generator 2, two INTEGERs as an RSA public key is), an ECDSA signature value (two INTEGERs), and a BasicOCSPResponse from
  `openssl ocsp` answering for the leaf with the CA's key (no network; its signed part holds a
  time, as a CRL's does). The signature and the response are made only when missing: they differ
  from run to run.

    python -I -B scripts/bitsmixer/pki-fixtures.py [--openssl <openssl>] [--work <dir>] [--derived]

The default OpenSSL is Git for Windows' (`C:/Program Files/Git/usr/bin/openssl.exe`); any
OpenSSL 3.4 or later works (`-not_before`, `-crl_lastupdate`).
"""
import argparse
import os
import shutil
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
OPS = os.path.normpath(os.path.join(HERE, "..", "..", "src-shared", "ops"))
KEYS = os.path.join(OPS, "pki", "public-key", "vectors")
CERTS = os.path.join(OPS, "pki", "x509-parse", "vectors")

# The passphrase of the two encrypted test keys: a test value, never a secret
TEST_PASSPHRASE = "test-passphrase-not-a-secret"

NOT_BEFORE = "20260101000000Z"
NOT_AFTER = "20360101000000Z"

CONFIG = """\
[req]
distinguished_name = dn_leaf
prompt = no
utf8 = yes
string_mask = utf8only

[dn_ca]
C = GR
O = BinEye Test
CN = BinEye Test Root CA

[dn_leaf]
C = GR
O = BinEye Test
OU = Δοκιμή
CN = leaf.example.test

[dn_csr]
C = GR
O = BinEye Test
CN = csr.example.test
emailAddress = csr@example.test

[dn_ed]
CN = BinEye Test Ed25519

[v3_ca]
basicConstraints = critical, CA:TRUE
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
certificatePolicies = 2.5.29.32.0

[v3_leaf]
basicConstraints = CA:FALSE
keyUsage = critical, digitalSignature, keyAgreement
extendedKeyUsage = serverAuth, clientAuth
subjectAltName = DNS:leaf.example.test, DNS:*.example.test, IP:192.0.2.1, IP:2001:db8::1, \
email:admin@example.test, URI:https://example.test/
authorityInfoAccess = OCSP;URI:http://ocsp.example.test/, caIssuers;URI:http://ca.example.test/ca.cer
crlDistributionPoints = URI:http://ca.example.test/ca.crl
certificatePolicies = 2.23.140.1.2.1, @policy_cps
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid, issuer

[v3_short]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectAltName = critical, DNS:short.example.test
authorityKeyIdentifier = keyid

[policy_cps]
policyIdentifier = 1.3.6.1.4.1.55555.1.1
CPS.1 = "https://example.test/cps"

[v3_ed]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
subjectKeyIdentifier = hash

[v3_req]
subjectAltName = DNS:csr.example.test, DNS:www.csr.example.test
keyUsage = critical, digitalSignature
extendedKeyUsage = clientAuth
basicConstraints = CA:FALSE

[ca]
default_ca = test_ca

[test_ca]
dir = {work}
database = {work}/index.txt
crlnumber = {work}/crlnumber
default_md = sha256
crl_extensions = crl_ext

[crl_ext]
authorityKeyIdentifier = keyid:always
"""

# The CRL's revoked entries: serial, revocation date, reason (openssl ca's index file)
REVOKED = [
    ("1A2B", "260201000000Z", "keyCompromise"),
    ("00C0FFEE", "260215120000Z", "superseded"),
    ("7F000001", "260301083000Z", "cessationOfOperation"),
]


def run(openssl, *args, data=None):
    r = subprocess.run([openssl, *args], input=data, capture_output=True)
    if r.returncode != 0:
        raise SystemExit("openssl " + " ".join(args) + " failed:\n" + r.stderr.decode(errors="replace"))
    return r.stdout


def read(path):
    with open(path, "rb") as f:
        return f.read()


def write(path, data):
    with open(path, "wb") as f:
        f.write(data)


# ---- DER, for the hand-built certificate ----------------------------------------------------------


def der_len(n):
    if n < 0x80:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def tlv(tag, content):
    return bytes([tag]) + der_len(len(content)) + content


def seq(*parts):
    return tlv(0x30, b"".join(parts))


def oid(dotted):
    arcs = [int(a) for a in dotted.split(".")]
    out = bytearray()
    for i, arc in enumerate([arcs[0] * 40 + arcs[1]] + arcs[2:]):
        chunk = [arc & 0x7F]
        arc >>= 7
        while arc:
            chunk.append(0x80 | (arc & 0x7F))
            arc >>= 7
        out += bytes(reversed(chunk))
    return tlv(0x06, bytes(out))


def element(data, at):
    """The element at `at`: (its whole bytes, its content's start, its end)"""
    n = data[at + 1]
    start = at + 2
    if n & 0x80:
        k = n & 0x7F
        n = int.from_bytes(data[start:start + k], "big")
        start += k
    return data[at:start + n], start, start + n


def children(data, at):
    _, start, end = element(data, at)
    out = []
    while start < end:
        whole, _, nxt = element(data, start)
        out.append(whole)
        start = nxt
    return out


def hand_certificate(openssl, work, ca_der, ed_der, ca_key):
    """A certificate with unusual but valid DER, signed by the CA's key"""
    ca_tbs = children(ca_der, 0)[0]
    # version, serial, signature, issuer, validity, subject, the public key, extensions
    issuer = children(ca_tbs, 0)[3]
    ed_spki = children(children(ed_der, 0)[0], 0)[6]
    sha256_rsa = seq(oid("1.2.840.113549.1.1.11"), b"\x05\x00")
    # A 20-byte serial whose top bit is set: a leading zero keeps it positive (21 content bytes)
    serial = tlv(0x02, b"\x00" + bytes(range(0x80, 0x94)))
    # UTCTime 2049 (the last year it can say) and GeneralizedTime 2099 (RFC 5280 4.1.2.5)
    validity = seq(tlv(0x17, b"491231235959Z"), tlv(0x18, b"20991231235959Z"))
    subject = seq(
        tlv(0x31, seq(oid("2.5.4.3"), tlv(0x1E, "Hand-built Ω".encode("utf-16-be")))),
        tlv(0x31, seq(oid("2.5.4.5"), tlv(0x13, b"SN-0001"))),
    )
    # A private extension of 200 bytes (a one-byte long-form length, 81 C8) and one of 300 (82 01 2C)
    ext_a = seq(oid("1.3.6.1.4.1.55555.9.1"), tlv(0x04, tlv(0x04, bytes(range(197)))))
    ext_b = seq(oid("1.3.6.1.4.1.55555.9.2"), tlv(0x04, tlv(0x04, bytes(i & 0xFF for i in range(296)))))
    basic = seq(oid("2.5.29.19"), tlv(0x01, b"\xff"), tlv(0x04, seq(tlv(0x01, b"\xff"), tlv(0x02, b"\x00"))))
    extensions = tlv(0xA3, seq(basic, ext_a, ext_b))
    tbs = seq(tlv(0xA0, tlv(0x02, b"\x02")), serial, sha256_rsa, issuer, validity, subject,
              ed_spki, extensions)
    write(os.path.join(work, "hand.tbs"), tbs)
    sig = run(openssl, "dgst", "-sha256", "-sign", ca_key, os.path.join(work, "hand.tbs"))
    return seq(tbs, sha256_rsa, tlv(0x03, b"\x00" + sig))


def derived(o, cnf, k, c):
    """The fixtures made from the CA, the leaf and their keys, with no new key"""
    dates = ["-not_before", NOT_BEFORE, "-not_after", NOT_AFTER]
    # The CA with OpenSSL's trust settings after it (X509_CERT_AUX)
    run(o, "x509", "-in", c("ca-rsa.pem"), "-trustout", "-addtrust", "serverAuth",
        "-addreject", "clientAuth", "-setalias", "BinEye Test Root", "-out", c("trusted.pem"))
    # A leaf whose subject is empty: its name is only in the SAN, which is then critical
    # (RFC 5280 4.2.1.6)
    run(o, "x509", "-new", "-subj", "/", "-force_pubkey", k("ec-p256.pub.pem"), "-CA", c("ca-rsa.pem"),
        "-CAkey", k("rsa-pkcs8.pem"), "-set_serial", "0x3001", *dates, "-extfile", cnf,
        "-extensions", "v3_short", "-sha256", "-out", c("empty-subject.pem"))
    run(o, "verify", "-CAfile", c("ca-rsa.pem"), "-no_check_time", c("empty-subject.pem"))
    # The leaf and its private key in one file
    write(c("combined.pem"), read(c("leaf-ec.pem")) + read(k("ec-p256-pkcs8.pem")))
    # Files of nothing but blocks, as openssl writes each one, and the same with CR LF line ends:
    # the CA's key and certificate, and a chain of three certificates (PEM decode's lists and
    # PEM encode's, back byte for byte), in PEM encode's vectors folder
    key_cert = run(o, "pkey", "-in", k("rsa-pkcs8.pem")) + run(o, "x509", "-in", c("ca-rsa.pem"))
    chain = b"".join(run(o, "x509", "-in", c(name)) for name in ("leaf-ec.pem", "ca-rsa.pem", "ed25519.pem"))
    pem_dir = os.path.join(os.path.dirname(c("ca-rsa.pem")), "..", "..", "..", "encode", "pem-encode",
                           "vectors")
    for name, data in (("key-and-cert", key_cert), ("chain", chain)):
        assert b"\r" not in data, "openssl wrote CR LF"
        write(os.path.join(pem_dir, name + ".pem"), data)
        write(os.path.join(pem_dir, name + "-crlf.pem"), data.replace(b"\n", b"\r\n"))
    look_alikes(o, os.path.dirname(cnf), k, c)


def der_element(d, at):
    """(content start, content end) of the DER element at d[at]"""
    n = d[at + 1]
    if n < 0x80:
        return at + 2, at + 2 + n
    m = n & 0x7F
    length = int.from_bytes(d[at + 2:at + 2 + m], "big")
    return at + 2 + m, at + 2 + m + length


def look_alikes(o, work, k, c):
    """DER laid out like a key or a CRL that is neither, each made once (see the docstring)"""
    # RFC 7919's ffdhe2048 (the same bytes every run): a prime and 2, as PKCS #3 writes them; a
    # prime openssl dhparam makes is written with a third INTEGER, its privateValueLength
    params = os.path.join(work, "dh-params.pem")
    run(o, "genpkey", "-genparam", "-algorithm", "DH", "-pkeyopt", "group:ffdhe2048", "-out", params)
    run(o, "dhparam", "-in", params, "-outform", "DER", "-out", c("dh-params.der"))
    if not os.path.exists(c("ecdsa-signature.der")):
        run(o, "dgst", "-sha256", "-sign", k("ec-p256-pkcs8.pem"), "-out", c("ecdsa-signature.der"),
            data=b"BinEye")
    if not os.path.exists(c("ocsp-basic.der")):
        index = os.path.join(work, "ocsp-index.txt")
        write(index, b"")
        req, resp = os.path.join(work, "ocsp-req.der"), os.path.join(work, "ocsp-resp.der")
        run(o, "ocsp", "-issuer", c("ca-rsa.pem"), "-cert", c("leaf-ec.pem"), "-no_nonce", "-reqout", req)
        run(o, "ocsp", "-index", index, "-rsigner", c("ca-rsa.pem"), "-rkey", k("rsa-pkcs8.pem"),
            "-CA", c("ca-rsa.pem"), "-resp_no_certs", "-reqin", req, "-respout", resp, "-ndays", "1")
        # OCSPResponse {status, [0] {id-pkix-ocsp-basic, OCTET STRING {BasicOCSPResponse}}}
        d = read(resp)
        oid = bytes.fromhex("06092b0601050507300101")
        at = d.index(oid) + len(oid)
        assert d[at] == 0x04, "the response's OCTET STRING"
        start, end = der_element(d, at)
        write(c("ocsp-basic.der"), d[start:end])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--openssl", default="C:/Program Files/Git/usr/bin/openssl.exe")
    parser.add_argument("--work")
    parser.add_argument("--derived", action="store_true",
                        help="make only the files made from the ones already there")
    args = parser.parse_args()
    o = args.openssl
    work = args.work or tempfile.mkdtemp(prefix="pki-fixtures-")
    os.makedirs(work, exist_ok=True)
    os.makedirs(KEYS, exist_ok=True)
    os.makedirs(CERTS, exist_ok=True)
    w = work.replace("\\", "/")
    cnf = os.path.join(work, "openssl.cnf")
    with open(cnf, "w", encoding="utf-8", newline="\n") as f:
        f.write(CONFIG.replace("{work}", w))
    # Every command reads this configuration, never one the machine's environment names
    os.environ["OPENSSL_CONF"] = cnf
    print("OpenSSL:", run(o, "version").decode().strip())

    k = lambda name: os.path.join(KEYS, name)
    c = lambda name: os.path.join(CERTS, name)
    if args.derived:
        derived(o, cnf, k, c)
        if not args.work:
            shutil.rmtree(work)
        return

    # The keys, each with its public half as OpenSSL writes it
    gen = [
        ("rsa", ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"]),
        ("ec-p256", ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"]),
        ("ec-p384", ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-384"]),
        ("ec-p521", ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-521"]),
        ("ec-secp256k1", ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:secp256k1"]),
        ("ed25519", ["-algorithm", "ED25519"]),
        ("ed448", ["-algorithm", "ED448"]),
        ("x25519", ["-algorithm", "X25519"]),
        ("x448", ["-algorithm", "X448"]),
    ]
    for name, opts in gen:
        run(o, "genpkey", *opts, "-out", k(f"{name}-pkcs8.pem"))
        run(o, "pkey", "-in", k(f"{name}-pkcs8.pem"), "-pubout", "-out", k(f"{name}.pub.pem"))
    # The traditional forms (PKCS #1's RSA PRIVATE KEY, SEC 1's EC PRIVATE KEY)
    run(o, "pkey", "-in", k("rsa-pkcs8.pem"), "-traditional", "-out", k("rsa-traditional.pem"))
    run(o, "pkey", "-in", k("ec-p256-pkcs8.pem"), "-traditional", "-out", k("ec-p256-traditional.pem"))
    # DER forms
    # (openssl pkey -outform DER writes an RSA key's traditional form; pkcs8 -topk8 writes PKCS #8)
    run(o, "pkcs8", "-topk8", "-nocrypt", "-in", k("rsa-pkcs8.pem"), "-outform", "DER",
        "-out", k("rsa-pkcs8.der"))
    run(o, "pkey", "-in", k("ec-p256-pkcs8.pem"), "-traditional", "-outform", "DER",
        "-out", k("ec-p256-traditional.der"))
    run(o, "pkey", "-in", k("rsa-pkcs8.pem"), "-traditional", "-outform", "DER",
        "-out", k("rsa-traditional.der"))
    run(o, "pkey", "-pubin", "-in", k("ec-p256.pub.pem"), "-outform", "DER",
        "-out", k("ec-p256.pub.der"))
    # RSA PUBLIC KEY (PKCS #1)
    run(o, "rsa", "-pubin", "-in", k("rsa.pub.pem"), "-RSAPublicKey_out", "-out",
        k("rsa-pkcs1.pub.pem"))
    # Encrypted, under the test passphrase: PKCS #8's ENCRYPTED PRIVATE KEY, and a traditional
    # EC PRIVATE KEY with RFC 1421's Proc-Type and DEK-Info headers
    run(o, "pkcs8", "-topk8", "-in", k("rsa-pkcs8.pem"), "-v2", "aes-128-cbc",
        "-passout", "pass:" + TEST_PASSPHRASE, "-out", k("rsa-encrypted-pkcs8.pem"))
    run(o, "ec", "-in", k("ec-p256-pkcs8.pem"), "-aes128", "-passout", "pass:" + TEST_PASSPHRASE,
        "-out", k("ec-p256-encrypted-traditional.pem"))
    run(o, "pkcs8", "-topk8", "-in", k("rsa-pkcs8.pem"), "-v2", "aes-128-cbc",
        "-passout", "pass:" + TEST_PASSPHRASE, "-outform", "DER", "-out",
        k("rsa-encrypted-pkcs8.der"))
    # DSA: a key this build's OpenSSL doesn't read (no-dsa)
    run(o, "genpkey", "-genparam", "-algorithm", "DSA", "-pkeyopt", "dsa_paramgen_bits:2048",
        "-out", os.path.join(work, "dsa.param"))
    run(o, "genpkey", "-paramfile", os.path.join(work, "dsa.param"), "-out", k("dsa-pkcs8.pem"))

    # The certificates
    dates = ["-not_before", NOT_BEFORE, "-not_after", NOT_AFTER]
    run(o, "req", "-x509", "-new", "-config", cnf, "-key", k("rsa-pkcs8.pem"), "-sha256",
        "-subj", "/C=GR/O=BinEye Test/CN=BinEye Test Root CA", "-set_serial", "0x1001",
        *dates, "-extensions", "v3_ca", "-out", c("ca-rsa.pem"))
    leaf_csr = os.path.join(work, "leaf.csr")
    run(o, "req", "-new", "-config", cnf, "-key", k("ec-p256-pkcs8.pem"), "-sha256",
        "-out", leaf_csr)
    run(o, "x509", "-req", "-in", leaf_csr, "-CA", c("ca-rsa.pem"), "-CAkey", k("rsa-pkcs8.pem"),
        "-set_serial", "0x0123456789ABCDEF01", *dates, "-extfile", cnf, "-extensions", "v3_leaf",
        "-sha256", "-out", c("leaf-ec.pem"))
    run(o, "req", "-x509", "-new", "-config", cnf, "-key", k("ed25519-pkcs8.pem"),
        "-subj", "/CN=BinEye Test Ed25519", "-set_serial", "0x2001", *dates,
        "-extensions", "v3_ed", "-out", c("ed25519.pem"))
    # The CSR, with requested extensions, on P-384
    with open(cnf, "a", encoding="utf-8", newline="\n") as f:
        f.write("\n[req_csr]\ndistinguished_name = dn_csr\nprompt = no\nutf8 = yes\n"
                "req_extensions = v3_req\n")
    csr_cnf = os.path.join(work, "csr.cnf")
    with open(cnf, encoding="utf-8") as f:
        text = f.read().replace("distinguished_name = dn_leaf", "distinguished_name = dn_csr\n"
                                "req_extensions = v3_req", 1)
    with open(csr_cnf, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    run(o, "req", "-new", "-config", csr_cnf, "-key", k("ec-p384-pkcs8.pem"), "-sha384",
        "-out", c("csr-ec.pem"))
    # The CRL: three revoked entries with their reasons
    with open(os.path.join(work, "index.txt"), "w", newline="\n") as f:
        for serial, when, reason in REVOKED:
            f.write(f"R\t360101000000Z\t{when},{reason}\t{serial}\tunknown\t/CN=revoked {serial}\n")
    with open(os.path.join(work, "crlnumber"), "w", newline="\n") as f:
        f.write("1000\n")
    run(o, "ca", "-gencrl", "-config", cnf, "-keyfile", k("rsa-pkcs8.pem"), "-cert",
        c("ca-rsa.pem"), "-crl_lastupdate", "20260601000000Z", "-crl_nextupdate",
        "20260701000000Z", "-out", c("crl.pem"))
    # DER forms
    run(o, "x509", "-in", c("leaf-ec.pem"), "-outform", "DER", "-out", c("leaf-ec.der"))
    run(o, "crl", "-in", c("crl.pem"), "-outform", "DER", "-out", c("crl.der"))
    run(o, "req", "-in", c("csr-ec.pem"), "-outform", "DER", "-out", c("csr-ec.der"))
    # The bundle: the leaf, the CA and the Ed25519 certificate, each after the subject and issuer
    # lines openssl x509 writes (text before a block is allowed)
    parts = []
    for name in ("leaf-ec.pem", "ca-rsa.pem", "ed25519.pem"):
        parts.append(run(o, "x509", "-in", c(name), "-subject", "-issuer"))
    write(c("bundle.pem"), b"".join(parts))
    # The hand-built certificate
    ca_der = run(o, "x509", "-in", c("ca-rsa.pem"), "-outform", "DER")
    ed_der = run(o, "x509", "-in", c("ed25519.pem"), "-outform", "DER")
    hand = hand_certificate(o, work, ca_der, ed_der, k("rsa-pkcs8.pem"))
    write(c("hand.der"), hand)
    # OpenSSL reads it back, and the CA's key verifies it
    run(o, "x509", "-in", c("hand.der"), "-inform", "DER", "-noout")
    write(os.path.join(work, "hand.pem"), run(o, "x509", "-in", c("hand.der"), "-inform", "DER"))
    run(o, "verify", "-CAfile", c("ca-rsa.pem"), "-no_check_time", "-partial_chain",
        os.path.join(work, "hand.pem"))
    run(o, "verify", "-CAfile", c("ca-rsa.pem"), "-no_check_time", c("leaf-ec.pem"))
    derived(o, cnf, k, c)
    if not args.work:
        shutil.rmtree(work)
    for folder in (KEYS, CERTS):
        for name in sorted(os.listdir(folder)):
            if not name.endswith(".json"):
                print(os.path.relpath(os.path.join(folder, name), OPS).replace("\\", "/"),
                      os.path.getsize(os.path.join(folder, name)))


if __name__ == "__main__":
    main()

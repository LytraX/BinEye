// The JWT ops: a libFuzzer target. The fuzzer's bytes: a mode byte, three parameter bytes, then
// the rest. The keys are test keys written in below (made by openssl genpkey for the tests); the
// algorithm, the key's form and the other parameters come from the parameter bytes.
// - Mode 0: hostile bytes into JWT Decode: its outputs or one of its errors, whole and in pieces
//   the same.
// - Mode 1: hostile bytes as a token into JWT Verify under each key form (a secret, a PEM, a JWK,
//   the JWK Set), a fixed algorithm or by key, a time or none: Valid is one byte, 0 or 1; the
//   same whole and in pieces; when it is 1 under a PEM or a JWK, the other form gives 1 too; when
//   it is 1, the header's alg reads and is for the kind of key given.
// - Mode 2: hostile bytes as the key into JWT Verify (a fixed HS256 token) and JWT Sign (an
//   algorithm from the parameters): an output or a key error, never a crash. Then an HS* token
//   MACed with a public key's own text (its PEM after the bytes or a byte order mark, its JWK after
//   a byte order mark) never verifies, by key or as a Secret.
// - Mode 3: the bytes as the payload text into JWT Sign under each algorithm (iat kept or set,
//   a kid, PSS's salt from the parameters): refused only as not JSON or not an object; else the
//   same token twice and in pieces, JWT Verify under the public key says 1, and JWT Decode's
//   Payload bytes are the payload signed.
// - Mode 4: a signed token changed at one place (a position and a character from the bytes):
//   JWT Verify never says 1 for it.
// - Mode 5: the bytes as Sign's Header parameter: a token or one of the header's errors; a token
//   verifies unless its header has crit or b64.
// The rules: no crash, no leak, no hang.
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"
#include "record/json_value.h"

#include <openssl/evp.h>

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <set>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;

namespace {

[[noreturn]] void fail(const char* what) {
    std::fprintf(stderr, "jwt: %s\n", what);
    std::abort();
}

Store* gStore = nullptr;
void closeStore() {
    if (gStore && gStore->stats().chunksLive == 0) {
        delete gStore;
        gStore = nullptr;
    }
}
Store& store() {
    static Store* s = [] {
        StoreConfig c;
        c.memoryBudget = 32u << 20;
        c.chunkSize = 4u << 10;
        c.spillLimit = 64u << 20;
        gStore = new Store(c);
        std::atexit(closeStore);
        return gStore;
    }();
    return *s;
}

// Test keys, made for these tests by scripts/bitsmixer/jwt-oracle.py --keys (never a real key)
const char* const kRsaPrivate = R"(-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQDHj6kYUu9fo8AC
EZdWfp9tksdDqyobUS3ZZ1aVVZm07cIHu2I7TGsTX7Gcis/xX9tfTiiyFzpmE/Wz
WLmMu1H1EB6/JJ5DqPM5+Ebyj/sw5S11IvWnF8kaY6F/J0ZTIN7NLOwdR6R8vTo3
XTpgWOC8UNj6BFAJkxhfeG7cPJfgBD7KYkWVJd/IXK3Eapj/gI5v81381SsXwvO1
8aDCkFknEiSkBMobzubFhqLbalJXSy03bu4BGqD+d5gjcELTRN26re/HdL5on16u
Qt/lBEiMOUkgr6y0vvoqBTieFC5rf8Jw1BFMAU3XQEZOrD1zpx+kiZps+NofN4IM
yErKdr4ZAgMBAAECggEABdwTr3WB9o/PMin0XmapHw79n5PkHUZT/3hfrB9ffDCB
PCsvpKuaakiq5UlhkGx+4cYtZW6CrIW+0KJIKOTelw1/Em0Me59qn7b8Ie1Orb5Q
+4mummMu28Hb3fXk6slCJlanF54BEbH+hpElejfdE3jkdVG3Zh/F8HzpQZ/2DeHf
8aXZmEBF6UXaGaZI1ELgB2p7RmHKB/ZDU9+6WZBHPv7mueQ2GDfPItEbERojGWia
ovGSCu03eM2GiHdnedk04JmcnX6B9nuS4YgRGD9ISmj/sqRuNumQFNweA+xvC5sj
O5I2ygojhinMvbaMqzhww8zbEHTx/Bffsgm/FiA6vQKBgQDru9iErSeqJ+Y7JS4W
N4irfg9uaxcect/V+ql9IRYb/9FynLpCUrzZ3F8U/tW4gh8gH1muGv6P092/AFsH
Fwdgts1ipxLR7Z9IJ9R5FpKQPxGcf9isfz0FOPQLYGZ/3+pEDfzQA5xSNM6LdmTp
qJWuULLn2OfthEBsnka9K2siHQKBgQDYt7V+1EFed9imGuzC1HWdxPvqgXGv9DVP
sYXt6eIOQ1YLTO9dkFhe3ke+T5KgDXGzXvmMKpz5poHblf2wDSp0ZoPfX2j10F5k
eyufapLTmAiM6iZks8jZr+Nlp4MaOQAAJO9TZQTrNG/d6QxuCav2Exv3In0j42Zh
NjONpsyLLQKBgDcMPpt88+5AMvtMy15UyY2CeogGafeqS6rkRf/6YfdX3ckt4DDs
sT0OwQVeHPphKHOP3plRpHBhwT6BDsCxF//1sDCBY1uyaaen5W4BX2hf0fUBxc9C
RzWY/yRI9qaV21bZDVhl/3MS8ciPdTE7NPjnz19kv4QvhfvXWh2CrhnhAoGAHcmi
eLxT/9gZPzuUL3NkdzsMJT+FkNnQOhP8hKcRG0TGHueEPygH/YIv+kiVrsoqRq1X
P5zb1rS8RKJpLDmjDDzLA3jpxF/PmaAUbuUHKW5MPpIwlMbhZIp4hxBvRLtw9JQf
ESdhdbLPbYEK5FUP/dLClUV4TeaDu/jnPSEgHEECgYBa08KKQGs2zJbu1zcXmtCz
ps97oEGCB8fsAKZWzXJQpi5cxmmzkSYZRBS8PWzO2pBIT8lz+HNyQZIx/U94d25P
zo2WWcS5fvVc7mEoB33GS1wuwrJcrM/NABr3i6ySOVJoQnjdSQr+nT14qfkejNyu
WIS0ZdWJ5PeshU1X71Orog==
-----END PRIVATE KEY-----
)";
const char* const kRsaPublic = R"(-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAx4+pGFLvX6PAAhGXVn6f
bZLHQ6sqG1Et2WdWlVWZtO3CB7tiO0xrE1+xnIrP8V/bX04oshc6ZhP1s1i5jLtR
9RAevySeQ6jzOfhG8o/7MOUtdSL1pxfJGmOhfydGUyDezSzsHUekfL06N106YFjg
vFDY+gRQCZMYX3hu3DyX4AQ+ymJFlSXfyFytxGqY/4COb/Nd/NUrF8LztfGgwpBZ
JxIkpATKG87mxYai22pSV0stN27uARqg/neYI3BC00Tduq3vx3S+aJ9erkLf5QRI
jDlJIK+stL76KgU4nhQua3/CcNQRTAFN10BGTqw9c6cfpImabPjaHzeCDMhKyna+
GQIDAQAB
-----END PUBLIC KEY-----
)";
const char* const kRsaJwk =
    R"({"kty":"RSA","n":"x4-pGFLvX6PAAhGXVn6fbZLHQ6sqG1Et2WdWlVWZtO3CB7tiO0xrE1-xnIrP8V_bX04oshc6ZhP1s1i5jLtR9RAevySeQ6jzOfhG8o_7MOUtdSL1pxfJGmOhfydGUyDezSzsHUekfL06N106YFjgvFDY-gRQCZMYX3hu3DyX4AQ-ymJFlSXfyFytxGqY_4COb_Nd_NUrF8LztfGgwpBZJxIkpATKG87mxYai22pSV0stN27uARqg_neYI3BC00Tduq3vx3S-aJ9erkLf5QRIjDlJIK-stL76KgU4nhQua3_CcNQRTAFN10BGTqw9c6cfpImabPjaHzeCDMhKyna-GQ","e":"AQAB"})";
const char* const kP256Private = R"(-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgVDzcfeIpc0/56eDx
WwmG98jcm87f0RBM4Fw9omfyPSShRANCAARv6rahXep5U41mI2QsWE1cPaGLSW49
BuHr7lF58fJvFguAVLnvHD6+t1wNsA8jDL2I8ZldDMhjw0+lsvpBccjX
-----END PRIVATE KEY-----
)";
const char* const kP256Public = R"(-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEb+q2oV3qeVONZiNkLFhNXD2hi0lu
PQbh6+5RefHybxYLgFS57xw+vrdcDbAPIwy9iPGZXQzIY8NPpbL6QXHI1w==
-----END PUBLIC KEY-----
)";
const char* const kP256Jwk =
    R"({"kty":"EC","crv":"P-256","x":"b-q2oV3qeVONZiNkLFhNXD2hi0luPQbh6-5RefHybxY","y":"C4BUue8cPr63XA2wDyMMvYjxmV0MyGPDT6Wy-kFxyNc"})";
const char* const kP384Private = R"(-----BEGIN PRIVATE KEY-----
MIG2AgEAMBAGByqGSM49AgEGBSuBBAAiBIGeMIGbAgEBBDADqduE4LQooVZVY7oq
GOKSFokCUdjszuiRVJfsLpsHPWDIhzULpdak1+4wIBPSjDChZANiAAS6RyYsuqCE
vm+lYweEybRSLvC7tFNMfRsPwB7/fOSDJbOQvsLpv6G+BIX9fT1t+BKgV76z33tw
N821ichqWgUdrXZ0ohz+Agk79Jnq8U/eMtfFn79SDz5o6cJ2rj0v284=
-----END PRIVATE KEY-----
)";
const char* const kP384Public = R"(-----BEGIN PUBLIC KEY-----
MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAEukcmLLqghL5vpWMHhMm0Ui7wu7RTTH0b
D8Ae/3zkgyWzkL7C6b+hvgSF/X09bfgSoFe+s997cDfNtYnIaloFHa12dKIc/gIJ
O/SZ6vFP3jLXxZ+/Ug8+aOnCdq49L9vO
-----END PUBLIC KEY-----
)";
const char* const kP384Jwk =
    R"({"kty":"EC","crv":"P-384","x":"ukcmLLqghL5vpWMHhMm0Ui7wu7RTTH0bD8Ae_3zkgyWzkL7C6b-hvgSF_X09bfgS","y":"oFe-s997cDfNtYnIaloFHa12dKIc_gIJO_SZ6vFP3jLXxZ-_Ug8-aOnCdq49L9vO"})";
const char* const kP521Private = R"(-----BEGIN PRIVATE KEY-----
MIHuAgEAMBAGByqGSM49AgEGBSuBBAAjBIHWMIHTAgEBBEIBSGds4dk0H3wPEyoW
G/QfV6JFSjjJfkTYyhsgK2KHsW22eQRCcL/bKr84haJOt5nIdiTZira9UZ4GSGx/
pyJydQmhgYkDgYYABACEuajneyiHdhDOI4LXoaztJBVV2JXVnB8lbDLzzlYjvVit
RCDrVTlTrPMwtqQ+KlExjlkOiC3gogvUBDgIxFYeigGNQAuPM5zM51T6IkUTCXcy
p2V+m1KL55i3j4I+G6pbX5kUcc+z8FS3Nth1MwjcYgJhhuwrd2mzHhN9pCWPb6ge
Bw==
-----END PRIVATE KEY-----
)";
const char* const kP521Public = R"(-----BEGIN PUBLIC KEY-----
MIGbMBAGByqGSM49AgEGBSuBBAAjA4GGAAQAhLmo53soh3YQziOC16Gs7SQVVdiV
1ZwfJWwy885WI71YrUQg61U5U6zzMLakPipRMY5ZDogt4KIL1AQ4CMRWHooBjUAL
jzOczOdU+iJFEwl3MqdlfptSi+eYt4+CPhuqW1+ZFHHPs/BUtzbYdTMI3GICYYbs
K3dpsx4TfaQlj2+oHgc=
-----END PUBLIC KEY-----
)";
const char* const kP521Jwk =
    R"({"kty":"EC","crv":"P-521","x":"AIS5qOd7KId2EM4jgtehrO0kFVXYldWcHyVsMvPOViO9WK1EIOtVOVOs8zC2pD4qUTGOWQ6ILeCiC9QEOAjEVh6K","y":"AY1AC48znMznVPoiRRMJdzKnZX6bUovnmLePgj4bqltfmRRxz7PwVLc22HUzCNxiAmGG7Ct3abMeE32kJY9vqB4H"})";
const char* const kK256Private = R"(-----BEGIN PRIVATE KEY-----
MIGEAgEAMBAGByqGSM49AgEGBSuBBAAKBG0wawIBAQQggYtHCv0/bsuym3RZepe/
sMEjC/XPNJ6+LJrwm/6sL1ihRANCAATRzCHnS6JGwcNNC74U7Yv8P2pk52ndNrw+
xleaKE4Baxz3/WOXzSF/JL6l+OupDUoDrQ9rgsefhDffj6gJf+bZ
-----END PRIVATE KEY-----
)";
const char* const kK256Public = R"(-----BEGIN PUBLIC KEY-----
MFYwEAYHKoZIzj0CAQYFK4EEAAoDQgAE0cwh50uiRsHDTQu+FO2L/D9qZOdp3Ta8
PsZXmihOAWsc9/1jl80hfyS+pfjrqQ1KA60Pa4LHn4Q334+oCX/m2Q==
-----END PUBLIC KEY-----
)";
const char* const kK256Jwk =
    R"({"kty":"EC","crv":"secp256k1","x":"0cwh50uiRsHDTQu-FO2L_D9qZOdp3Ta8PsZXmihOAWs","y":"HPf9Y5fNIX8kvqX466kNSgOtD2uCx5-EN9-PqAl_5tk"})";
const char* const kEdPrivate = R"(-----BEGIN PRIVATE KEY-----
MC4CAQAwBQYDK2VwBCIEIFWPe44WO+XVwaLJDe+EYCHnsGuhKDieVdgUz8JzSuZm
-----END PRIVATE KEY-----
)";
const char* const kEdPublic = R"(-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAeENZ2odG3CNR7lgEJTuLo3AS2khaG1NtrpJE17HmVqs=
-----END PUBLIC KEY-----
)";
const char* const kEdJwk =
    R"({"kty":"OKP","crv":"Ed25519","x":"eENZ2odG3CNR7lgEJTuLo3AS2khaG1NtrpJE17HmVqs"})";
const char* const kJwks =
    R"({"keys":[{"kty":"EC","crv":"P-256","x":"b-q2oV3qeVONZiNkLFhNXD2hi0luPQbh6-5RefHybxY","y":"C4BUue8cPr63XA2wDyMMvYjxmV0MyGPDT6Wy-kFxyNc","kid":"ec"},{"kty":"RSA","n":"x4-pGFLvX6PAAhGXVn6fbZLHQ6sqG1Et2WdWlVWZtO3CB7tiO0xrE1-xnIrP8V_bX04oshc6ZhP1s1i5jLtR9RAevySeQ6jzOfhG8o_7MOUtdSL1pxfJGmOhfydGUyDezSzsHUekfL06N106YFjgvFDY-gRQCZMYX3hu3DyX4AQ-ymJFlSXfyFytxGqY_4COb_Nd_NUrF8LztfGgwpBZJxIkpATKG87mxYai22pSV0stN27uARqg_neYI3BC00Tduq3vx3S-aJ9erkLf5QRIjDlJIK-stL76KgU4nhQua3_CcNQRTAFN10BGTqw9c6cfpImabPjaHzeCDMhKyna-GQ","e":"AQAB","kid":"rsa"},{"kty":"OKP","crv":"Ed25519","x":"eENZ2odG3CNR7lgEJTuLo3AS2khaG1NtrpJE17HmVqs","kid":"ed"},{"kty":"EC","crv":"P-384","x":"ukcmLLqghL5vpWMHhMm0Ui7wu7RTTH0bD8Ae_3zkgyWzkL7C6b-hvgSF_X09bfgS","y":"oFe-s997cDfNtYnIaloFHa12dKIc_gIJO_SZ6vFP3jLXxZ-_Ug8-aOnCdq49L9vO","kid":"ec2"},{"kty":"EC","crv":"P-521","x":"AIS5qOd7KId2EM4jgtehrO0kFVXYldWcHyVsMvPOViO9WK1EIOtVOVOs8zC2pD4qUTGOWQ6ILeCiC9QEOAjEVh6K","y":"AY1AC48znMznVPoiRRMJdzKnZX6bUovnmLePgj4bqltfmRRxz7PwVLc22HUzCNxiAmGG7Ct3abMeE32kJY9vqB4H","kid":"ec3"},{"kty":"EC","crv":"secp256k1","x":"0cwh50uiRsHDTQu-FO2L_D9qZOdp3Ta8PsZXmihOAWs","y":"HPf9Y5fNIX8kvqX466kNSgOtD2uCx5-EN9-PqAl_5tk","kid":"k"}]})";

const char* const kSecret = "a fuzz secret of thirty-two byte";

std::vector<uint8_t> bytesOf(const std::string& s) {
    return {s.begin(), s.end()};
}
std::string textOf(const std::vector<uint8_t>& b) {
    return {b.begin(), b.end()};
}

std::vector<uint8_t> readAll(const Rope& r) {
    std::vector<uint8_t> b(static_cast<size_t>(r.size()));
    if (!b.empty()) r.read(0, b.size(), b.data());
    return b;
}

// Bytes from a seed: splitmix64
std::vector<uint8_t> stream(uint64_t seed, size_t n) {
    std::vector<uint8_t> out(n);
    uint64_t x = seed;
    for (size_t i = 0; i < n; i += 8) {
        uint64_t z = (x += 0x9E3779B97F4A7C15ull);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
        z ^= z >> 31;
        for (size_t k = 0; k < 8 && i + k < n; ++k) out[i + k] = static_cast<uint8_t>(z >> (8 * k));
    }
    return out;
}

std::vector<size_t> cutsOf(size_t n, uint64_t seed) {
    std::vector<size_t> cuts;
    if (n < 2) return cuts;
    uint64_t x = seed * 0x9E3779B97F4A7C15ull + 1;
    size_t count = static_cast<size_t>(seed % 9);
    for (size_t k = 0; k < count; ++k) {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        cuts.push_back(1 + static_cast<size_t>((x * 0x2545F4914F6CDD1Dull) % (n - 1)));
    }
    std::sort(cuts.begin(), cuts.end());
    cuts.erase(std::unique(cuts.begin(), cuts.end()), cuts.end());
    return cuts;
}

struct Out {
    std::vector<std::vector<uint8_t>> values; // by output, in the spec's order
    std::string error;                        // an OpError's name, else empty
};

// One run: the main input `in` (text) whole (`pieces` 0) or fed in pieces on a rope cut at
// places, the key as bytes
Out run(const char* id, const RawParams& params, const std::vector<uint8_t>& in,
        const std::vector<uint8_t>* key, size_t pieces, uint8_t seed) {
    const OpSpec* op = findOp(id);
    if (!op) fail("an op isn't in the table");
    RunInputs inputs;
    inputs["in"] = ropeFromBytesCut(store(), in.data(), in.size(),
                                    pieces ? cutsOf(in.size(), seed) : std::vector<size_t>{});
    if (key) inputs["key"] = ropeFromBytes(store(), key->data(), key->size());
    RunOptions o;
    o.inputTypes["in"] = VType(ValueType::Text);
    if (pieces) {
        o.feed.kind = FeedPlan::Kind::Random;
        o.feed.size = pieces;
        o.feed.seed = seed;
    }
    Out r;
    try {
        RunResult res = runOp(store(), *op, params, inputs, o);
        for (auto& v : res.outputs) r.values.push_back(readAll(v));
    } catch (const OpError& e) {
        r.error = e.id().name;
    }
    return r;
}

const char* const kDecode = "token.jwt.decode";
const char* const kVerify = "token.jwt.verify";
const char* const kSign = "token.jwt.sign";

const char* const kAlgs[14] = {"hs256", "hs384", "hs512", "rs256", "rs384", "rs512",  "ps256",
                               "ps384", "ps512", "es256", "es384", "es512", "es256k", "eddsa"};

// The private key and its public forms (PEM, JWK) for an algorithm
struct KeyForms {
    std::string priv, pem, jwk;
};
KeyForms keyFor(size_t alg) {
    if (alg < 3)
        return {kSecret, kSecret,
                std::string("{\"kty\":\"oct\",\"k\":\"") +
                    "YSBmdXp6IHNlY3JldCBvZiB0aGlydHktdHdvIGJ5dGU\"}"};
    if (alg < 9) return {kRsaPrivate, kRsaPublic, kRsaJwk};
    switch (alg) {
    case 9:
        return {kP256Private, kP256Public, kP256Jwk};
    case 10:
        return {kP384Private, kP384Public, kP384Jwk};
    case 11:
        return {kP521Private, kP521Public, kP521Jwk};
    case 12:
        return {kK256Private, kK256Public, kK256Jwk};
    default:
        return {kEdPrivate, kEdPublic, kEdJwk};
    }
}

bool oneOf(const std::string& e, std::initializer_list<const char*> names) {
    for (const char* n : names)
        if (e == n) return true;
    return false;
}

// Verify's outputs: valid, reason, header, payload, checks; the target reads valid
constexpr size_t kValid = 0;

RawParams verifyParams(uint8_t a, uint8_t c) {
    RawParams p;
    static const char* const times[] = {"",  "1765098843",   "2025-12-07T09:14:03Z",
                                        "0", "-62135596800", "1765098843.5"};
    p["alg"] = RawParam::ofString(a % 3 ? "byKey" : kAlgs[(a / 3) % 14]);
    p["time"] = RawParam::ofString(times[c % 6]);
    p["leeway"] = RawParam::ofInt(c / 6 % 4 == 3 ? 86400 : c / 6 % 4 * 30);
    return p;
}

// A Verify run's Valid: 0 or 1 (a token it can't read is 0, not an error); its key errors are
// key errors
int validOf(const Out& o) {
    if (!o.error.empty()) {
        if (o.error.rfind("key", 0) != 0 && o.error != "badTime")
            fail("Verify refused with an error that isn't the key's or the time's");
        return -1;
    }
    if (o.values.at(kValid).size() != 1 || o.values[kValid][0] > 1) fail("Valid isn't 0 or 1");
    return o.values[kValid][0];
}

// base64url without padding (RFC 7515 2), written here so the checks don't lean on the ops' own
std::string b64url(const std::string& s) {
    static const char* abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    std::string out;
    size_t i = 0;
    for (; i + 2 < s.size(); i += 3) {
        uint32_t v = static_cast<uint8_t>(s[i]) << 16 | static_cast<uint8_t>(s[i + 1]) << 8 |
                     static_cast<uint8_t>(s[i + 2]);
        for (int k = 18; k >= 0; k -= 6) out += abc[v >> k & 63];
    }
    if (size_t r = s.size() - i) {
        uint32_t v =
            static_cast<uint8_t>(s[i]) << 16 | (r > 1 ? static_cast<uint8_t>(s[i + 1]) << 8 : 0);
        out += abc[v >> 18 & 63];
        out += abc[v >> 12 & 63];
        if (r > 1) out += abc[v >> 6 & 63];
    }
    return out;
}

std::string unb64url(const std::string& s) {
    std::string out;
    uint32_t v = 0;
    int bits = 0;
    for (char ch : s) {
        int d = ch >= 'A' && ch <= 'Z'   ? ch - 'A'
                : ch >= 'a' && ch <= 'z' ? ch - 'a' + 26
                : ch >= '0' && ch <= '9' ? ch - '0' + 52
                : ch == '-'              ? 62
                : ch == '_'              ? 63
                                         : -1;
        if (d < 0) return {};
        v = v << 6 | static_cast<uint32_t>(d);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out += static_cast<char>(v >> bits & 0xFF);
        }
    }
    return out;
}

// An HS* token MACed with the given key bytes, by OpenSSL's HMAC directly
std::string hsToken(int bits, const std::string& key, const std::string& payload) {
    const std::string si =
        b64url("{\"alg\":\"HS" + std::to_string(bits) + "\"}") + "." + b64url(payload);
    unsigned char mac[64];
    size_t n = 0;
    const std::string md = "SHA" + std::to_string(bits);
    if (!EVP_Q_mac(nullptr, "HMAC", nullptr, md.c_str(), nullptr, key.data(), key.size(),
                   reinterpret_cast<const unsigned char*>(si.data()), si.size(), mac, sizeof mac,
                   &n))
        fail("HMAC failed");
    return si + "." + b64url(std::string(reinterpret_cast<char*>(mac), n));
}

// The kind of key an algorithm needs, as the target names the keys it feeds (RFC 8725 3.1)
std::string familyOfAlg(const std::string& alg) {
    if (alg.rfind("HS", 0) == 0) return "secret";
    if (alg.rfind("RS", 0) == 0 || alg.rfind("PS", 0) == 0) return "rsa";
    if (alg == "ES256") return "P-256";
    if (alg == "ES384") return "P-384";
    if (alg == "ES512") return "P-521";
    if (alg == "ES256K") return "secp256k1";
    if (alg == "EdDSA") return "Ed25519";
    return "none";
}
// The kind of key keyFor(alg) gives
std::string familyOfKey(size_t alg) {
    static const char* const kinds[14] = {"secret", "secret", "secret",    "rsa",    "rsa",
                                          "rsa",    "rsa",    "rsa",       "rsa",    "P-256",
                                          "P-384",  "P-521",  "secp256k1", "Ed25519"};
    return kinds[alg];
}

// The token's header alg, read here from its first part (empty when it can't be read)
std::string headerAlg(const std::vector<uint8_t>& token) {
    auto space = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n'; };
    std::string t = textOf(token);
    while (!t.empty() && space(t.front())) t.erase(0, 1);
    if (t.size() > 6 && space(t[6])) {
        std::string w = t.substr(0, 6);
        for (char& ch : w) ch = static_cast<char>(ch >= 'A' && ch <= 'Z' ? ch - 'A' + 'a' : ch);
        if (w == "bearer") t.erase(0, 6);
    }
    while (!t.empty() && space(t.front())) t.erase(0, 1);
    const std::string h = unb64url(t.substr(0, t.find('.')));
    try {
        record::JsonValue v = record::parseJsonValue(h, 1024);
        const record::JsonValue* a = v.isObject() ? v.find("alg") : nullptr;
        return a && a->isString() ? a->text : std::string();
    } catch (const record::JsonValueError&) {
        return {};
    }
}

std::string signToken(size_t alg, const std::vector<uint8_t>& payload, const RawParams& more,
                      uint64_t seed, std::string* error = nullptr) {
    RawParams p = more;
    p["alg"] = RawParam::ofString(kAlgs[alg]);
    p["rnd"] = RawParam::ofBytes(stream(seed, 64));
    const auto key = bytesOf(keyFor(alg).priv);
    Out o = run(kSign, p, payload, &key, 0, 0);
    if (!o.error.empty()) {
        if (error) *error = o.error;
        return {};
    }
    return textOf(o.values.at(0));
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (size < 4) return 0;
    uint8_t mode = data[0] % 6, a = data[1], b = data[2], c = data[3];
    std::vector<uint8_t> in(data + 4, data + size);
    uint64_t seed = (uint64_t{a} << 16) | (uint64_t{b} << 8) | c;
    size_t pieces = 1 + (static_cast<size_t>(b) * 13 + c) % 300;
    const size_t alg = b % 14;

    switch (mode) {
    case 0: {
        Out w = run(kDecode, {}, in, nullptr, 0, c);
        Out p = run(kDecode, {}, in, nullptr, pieces, c);
        if (w.error != p.error || w.values != p.values) fail("Decode in pieces differs");
        if (!w.error.empty() && !oneOf(w.error, {"notThreeParts", "encrypted", "badPart",
                                                 "headerNotObject", "limitInput"}))
            fail("Decode refused with another error");
        break;
    }
    case 1: {
        const RawParams p = verifyParams(a, c);
        const KeyForms k = keyFor(alg);
        const std::string forms[4] = {k.pem, k.jwk, kJwks, kSecret};
        const auto key = bytesOf(forms[b / 14 % 4]);
        Out w = run(kVerify, p, in, &key, 0, c);
        Out q = run(kVerify, p, in, &key, pieces, c);
        if (w.error != q.error || w.values != q.values) fail("Verify in pieces differs");
        // Valid only when the header's alg is for the kind of key given (the set's keys are
        // several kinds: its pick is the vectors')
        if (validOf(w) == 1 && b / 14 % 4 != 2) {
            const std::string kind = b / 14 % 4 == 3 ? "secret" : familyOfKey(alg);
            // A valid token's header is readable and names its alg: one this can't read is a fault
            const std::string h = headerAlg(in);
            if (h.empty()) fail("valid with a header alg that can't be read");
            if (familyOfAlg(h) != kind) fail("valid with an alg the key isn't for");
        }
        // The PEM and the JWK are the same key: the same answer
        if (validOf(w) == 1 && alg >= 3 && b / 14 % 4 < 2) {
            const auto other = bytesOf(b / 14 % 4 == 0 ? k.jwk : k.pem);
            if (validOf(run(kVerify, p, in, &other, 0, c)) != 1)
                fail("a token valid under one form of a key isn't under the other");
        }
        break;
    }
    case 2: {
        const auto token = bytesOf(
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.1xFPvQf1uU_Fv6eHb0E5uNG2t0Oz1Y5O6sPpXK7vb4A");
        validOf(run(kVerify, verifyParams(a, c), token, &in, 0, c));
        RawParams p;
        p["alg"] = RawParam::ofString(kAlgs[alg]);
        p["rnd"] = RawParam::ofBytes(stream(seed, 64));
        Out s = run(kSign, p, bytesOf("{\"sub\":\"x\"}"), &in, 0, c);
        if (!s.error.empty() && s.error.rfind("key", 0) != 0)
            fail("Sign refused a key with an error that isn't a key's");
        // Algorithm confusion: an HS* token MACed with a public key's own text, the PEM after a
        // byte order mark or after the fuzzer's bytes, the JWK after a byte order mark. Never
        // valid, by key or as a Secret
        const KeyForms k = keyFor(3 + alg % 11);
        const std::string bom = "\xEF\xBB\xBF";
        std::string confused;
        if (a & 1)
            confused = (a & 2 ? bom : "") + k.jwk;
        else
            confused = (a & 2 ? bom : "") + textOf(in) + "\n" + k.pem;
        const auto forged = bytesOf(hsToken(256 + 128 * (c % 3), confused, "{\"sub\":\"x\"}"));
        const auto keyBytes = bytesOf(confused);
        for (const char* format : {"auto", "secret"}) {
            RawParams vp;
            vp["keyFormat"] = RawParam::ofString(format);
            if (validOf(run(kVerify, vp, forged, &keyBytes, 0, c)) == 1)
                fail("an HS token MACed with a public key's text verifies");
        }
        break;
    }
    case 3: {
        RawParams more;
        if (a & 1) more["kid"] = RawParam::ofString(std::string("k") + std::to_string(a));
        if (a & 2) {
            more["iat"] = RawParam::ofString("setFromTime");
            more["time"] = RawParam::ofString(std::to_string(1700000000 + seed));
        }
        std::string err;
        const std::string tok = signToken(alg, in, more, seed, &err);
        if (!err.empty()) {
            if (!oneOf(err, {"payloadNotJson", "payloadNotObject", "limitInput"}))
                fail("Sign refused a payload with another error");
            break;
        }
        if (signToken(alg, in, more, seed) != tok) fail("the same inputs gave another token");
        RawParams p;
        p["alg"] = RawParam::ofString(kAlgs[alg]);
        p["rnd"] = RawParam::ofBytes(stream(seed, 64));
        for (auto& [n, v] : more) p[n] = v;
        const auto priv = bytesOf(keyFor(alg).priv);
        Out pc = run(kSign, p, in, &priv, pieces, c);
        if (!pc.error.empty() || textOf(pc.values.at(0)) != tok) fail("Sign in pieces differs");
        const auto pub = bytesOf(b / 14 % 2 ? keyFor(alg).jwk : keyFor(alg).pem);
        if (validOf(run(kVerify, {}, bytesOf(tok), &pub, 0, c)) != 1)
            fail("a token Sign made doesn't verify");
        Out d = run(kDecode, {}, bytesOf(tok), nullptr, 0, c);
        if (!d.error.empty()) fail("Decode refused a token Sign made");
        if (!(a & 2)) {
            // Payload bytes (Decode's third output) are the payload signed: JSON's text, white
            // space between tokens left out, so never longer than the input
            if (d.values.at(2).size() > in.size()) fail("the payload signed is longer");
        }
        break;
    }
    case 4: {
        const std::string tok =
            signToken(alg, bytesOf("{\"sub\":\"1234567890\",\"iat\":1516239022}"), {}, seed);
        if (tok.empty()) fail("Sign refused a plain payload");
        if (in.empty()) break;
        std::string bad = tok;
        const size_t at =
            (static_cast<size_t>(in[0]) << 8 | (in.size() > 1 ? in[1] : 0)) % bad.size();
        const char to = static_cast<char>(in.back());
        if (bad[at] == to) break;
        bad[at] = to;
        const auto pub = bytesOf(keyFor(alg).pem);
        if (validOf(run(kVerify, {}, bytesOf(bad), &pub, 0, c)) == 1)
            fail("a changed token verifies");
        break;
    }
    default: {
        RawParams more;
        more["header"] = RawParam::ofString(textOf(in));
        std::string err;
        const std::string tok = signToken(alg, bytesOf("{\"sub\":\"x\"}"), more, seed, &err);
        if (!err.empty()) {
            if (!oneOf(err,
                       {"headerNotObject", "headerAlg", "headerOwn", "headerTwice", "headerB64"}))
                fail("Sign refused a Header with another error");
            break;
        }
        const auto pub = bytesOf(keyFor(alg).pem);
        const int v = validOf(run(kVerify, {}, bytesOf(tok), &pub, 0, c));
        const std::string h = textOf(in);
        if (v != 1 && h.find("crit") == std::string::npos)
            fail("a token Sign made with a Header doesn't verify");
        break;
    }
    }
    return 0;
}

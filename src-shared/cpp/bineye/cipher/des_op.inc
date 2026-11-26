// DES encrypt's and decrypt's shared part (task 146), after block64_op.inc in the op's namespace:
// the variant's key length checked in words, its 24-byte DES-EDE3 key, the cipher for the mode, and
// the weakKey output. The spec has Variant (des, 3des-2key, 3des-3key) and the error keyLength.

inline const char* variantName(spec::Variant v) {
    switch (v) {
    case spec::Variant::des:
        return "DES";
    case spec::Variant::tdes2key:
        return "3DES with two keys";
    case spec::Variant::tdes3key:
        return "3DES with three keys";
    }
    return "";
}

inline const char* edeName(spec::Mode m) {
    switch (m) {
    case spec::Mode::ecb:
        return "DES-EDE3-ECB";
    case spec::Mode::cbc:
        return "DES-EDE3-CBC";
    case spec::Mode::cfb:
        return "DES-EDE3-CFB"; // CFB64
    case spec::Mode::ofb:
        return "DES-EDE3-OFB";
    }
    return "";
}

// The cipher for the variant and mode; `weakness` gets the key's
inline std::unique_ptr<Crypt64> desSetup(spec::Params& p, bool encrypt, const uint8_t* iv,
                                         bineye::cipher::DesWeakness& weakness) {
    size_t need = p.variant == spec::Variant::des        ? 8
                  : p.variant == spec::Variant::tdes2key ? 16
                                                         : 24;
    if (p.key.size() != need) {
        OPENSSL_cleanse(p.key.data(), p.key.size());
        throw InputError(spec::errors::keyLength, {{"variant", variantName(p.variant)},
                                                   {"need", std::to_string(need)},
                                                   {"size", std::to_string(p.key.size())}});
    }
    weakness = bineye::cipher::desWeakness(p.key.data(), need);
    uint8_t k[24];
    bineye::cipher::desEde3Key(p.key.data(), need, k);
    auto c = std::make_unique<CryptOf<bineye::cipher::Cipher>>();
    // CFB and OFB use the encryption in both directions; OpenSSL's contexts know their direction
    c->c.init(edeName(p.mode), encrypt, k, iv);
    OPENSSL_cleanse(k, sizeof k);
    return c;
}

inline void writeWeakness(OpContext& ctx, bineye::cipher::DesWeakness w) {
    auto n = record::numberValue(std::to_string(static_cast<int>(w)));
    ctx.out(spec::outputs::weakKey).write(n.value.data(), n.value.size());
}

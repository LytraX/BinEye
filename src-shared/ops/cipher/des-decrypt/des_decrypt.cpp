// DES decrypt (task 146): DES (FIPS 46-3) and Triple DES (SP 800-67) on OpenSSL's default
// provider's DES-EDE3, in FIPS 81's modes (ECB, CBC, CFB64, OFB). Single DES is DES-EDE3 with its
// key three times (E, D, E under one key is one E), and 3DES with two keys is K1 K2 K1, so no
// legacy provider is needed (ENGINE.md, "The legacy algorithms"). The run (block64_op.inc) is
// Blowfish's too: PKCS #7 here, not OpenSSL's; seekable in ECB and CBC.
//
// A weak or semi-weak key is accepted, as the standard does: the internal weakKey output says
// so, and the status notes it. The key never reaches an error or a log.
#include "bm_ops_gen.h"
#include "engine/op.h"
#include "record/record.h"

#include "cipher/des_keys.h"
#include "cipher/evp.h"
#include "cipher/modes64.h"

#include <openssl/crypto.h>

#include <algorithm>
#include <cstring>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_des_decrypt;

#define BM_CIPHER64_DECRYPT
#include "cipher/block64_op.inc"
#include "cipher/des_op.inc"

class DesDecrypt : public Decrypt64 {
protected:
    std::unique_ptr<Crypt64> setup(OpContext&, bool encrypt, const uint8_t* iv) override {
        return desSetup(p_, encrypt, iv, weakness_);
    }
    void ended(OpContext& ctx) override { writeWeakness(ctx, weakness_); }

private:
    cipher::DesWeakness weakness_ = cipher::DesWeakness::none;
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_des_decrypt, DesDecrypt)

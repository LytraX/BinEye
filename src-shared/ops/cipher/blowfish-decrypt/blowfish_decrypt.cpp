// Blowfish decrypt (task 146): Blowfish written here (cipher/blowfish.h; OpenSSL keeps it in its
// legacy provider, ENGINE.md "The legacy algorithms"), in ECB, CBC, CFB64 and OFB
// (cipher/modes64.h), with a key of 1 to 72 bytes as OpenSSL's BF_set_key takes (task 146 fix 1;
// the standard's 4 to 56 is in the key's hover). The run (block64_op.inc) is DES's too: PKCS #7
// padding, seekable in ECB and CBC. The key never reaches an error or a log.
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "cipher/blowfish.h"
#include "cipher/modes64.h"

#include <openssl/crypto.h>

#include <algorithm>
#include <cstring>
#include <memory>
#include <string>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::cipher_blowfish_decrypt;

#define BM_CIPHER64_DECRYPT
#include "cipher/block64_op.inc"

class BlowfishDecrypt : public Decrypt64 {
protected:
    std::unique_ptr<Crypt64> setup(OpContext&, bool encrypt, const uint8_t* iv) override {
        auto c = std::make_unique<CryptOf<cipher::Modes64<cipher::Blowfish>>>();
        c->c.cipher().setKey(p_.key.data(), p_.key.size());
        c->c.init(mode64(p_.mode), encrypt, iv);
        return c;
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(cipher_blowfish_decrypt, BlowfishDecrypt)

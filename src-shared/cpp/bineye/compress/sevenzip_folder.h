#pragma once
// 7z's encrypted folders (task 147 fix 1; ENGINE.md, "7z and RAR", Encryption): a folder of 7zAES
// under one chain of one-in, one-out coders, as 7-Zip writes it with a password (7zAES, then LZMA2
// or LZMA, with a filter before it for executables), decoded here beside libarchive, which
// decrypts none:
// - the key from the password and 7zAES's properties (sevenzip_aes.h), once;
// - AES-256-CBC over the packed stream on OpenSSL, a piece at a time, its padding cut at the
//   coder's output size;
// - liblzma's raw decoder with the chain after it: LZMA or LZMA2, and the filters liblzma has
//   (BCJ, ARM, ARMT, ARM64, PPC, SPARC, IA64, RISC-V, Delta);
// - in steps, as libarchive's path: a solid block's earlier entries are decoded first and dropped.
//
// 7z has no check value for a password: a wrong one shows as a decoding error or a CRC-32 that
// doesn't match (the op checks the CRC-32), in the same words as damage. Header-only, for the ops'
// TUs (OpenSSL is theirs, not bineye_shared's).
#include "compress/archive.h"
#include "compress/sevenzip_aes.h"
#include "core/rope.h"

#include <lzma.h>
#include <openssl/crypto.h>
#include <openssl/evp.h>

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <exception>
#include <memory>
#include <vector>

namespace bineye::compress::archive {

// liblzma's filter for a 7z coder (7zFormat.txt's Methods), or LZMA_VLI_UNKNOWN for one it
// doesn't decode (PPMd, BZip2, Deflate, BCJ2's four streams, another 7zAES)
inline lzma_vli sevenZipLzmaFilter(uint64_t id) {
    switch (id) {
    case 0x030101:
        return LZMA_FILTER_LZMA1;
    case 0x21:
        return LZMA_FILTER_LZMA2;
    case 0x03:
        return LZMA_FILTER_DELTA;
    case 0x04:
    case 0x03030103:
        return LZMA_FILTER_X86;
    case 0x05:
    case 0x03030205:
        return LZMA_FILTER_POWERPC;
    case 0x06:
    case 0x03030401:
        return LZMA_FILTER_IA64;
    case 0x07:
    case 0x03030501:
        return LZMA_FILTER_ARM;
    case 0x08:
    case 0x03030701:
        return LZMA_FILTER_ARMTHUMB;
    case 0x09:
    case 0x03030805:
        return LZMA_FILTER_SPARC;
    case 0x0A:
        return LZMA_FILTER_ARM64;
    case 0x0B:
        return LZMA_FILTER_RISCV;
    default:
        return LZMA_VLI_UNKNOWN;
    }
}

// Whether the engine decodes this chain: an LZMA or LZMA2 coder last (on 7zAES's side), every
// other a filter liblzma has
inline bool sevenZipChainDecoded(const Entry::SevenZipChain& c) {
    if (c.coders.empty() || c.coders.size() >= LZMA_FILTERS_MAX) return false;
    lzma_vli last = sevenZipLzmaFilter(c.coders.back().first);
    if (last != LZMA_FILTER_LZMA1 && last != LZMA_FILTER_LZMA2) return false;
    for (size_t i = 0; i + 1 < c.coders.size(); ++i) {
        lzma_vli f = sevenZipLzmaFilter(c.coders[i].first);
        if (f == LZMA_VLI_UNKNOWN || f == LZMA_FILTER_LZMA1 || f == LZMA_FILTER_LZMA2) return false;
    }
    return true;
}

// What fails: the key (its SevenZipKey), or the data, from a wrong password or damage alike
struct SevenZipFolderError : std::exception {
    explicit SevenZipFolderError(SevenZipKey k) : key(k) {}
    const char* what() const noexcept override { return "7z folder"; }
    SevenZipKey key; // Ok: the data doesn't decode
};

class SevenZipAesData {
public:
    // The key is derived here (2^19 rounds of SHA-256 by 7-Zip's default). Throws
    // SevenZipFolderError
    SevenZipAesData(const Rope& a, const Entry& e, const std::vector<uint8_t>& password)
        : a_(a), hold_(e.sevenZip), c_(*hold_), size_(e.size) {
        if (c_.packSize % 16 || c_.aesOut > c_.packSize) throw SevenZipFolderError(SevenZipKey::Ok);
        uint8_t key[32], iv[16];
        SevenZipKey k = sevenZipKey(password, c_.aesProps, key, iv);
        if (k != SevenZipKey::Ok) {
            OPENSSL_cleanse(key, sizeof key);
            throw SevenZipFolderError(k);
        }
        aes_.reset(EVP_CIPHER_CTX_new());
        int ok = aes_ && EVP_DecryptInit_ex(aes_.get(), EVP_aes_256_cbc(), nullptr, key, iv);
        OPENSSL_cleanse(key, sizeof key);
        if (!ok) throw SevenZipFolderError(SevenZipKey::Ok);
        EVP_CIPHER_CTX_set_padding(aes_.get(), 0);
        // liblzma's chain in its own order: the filters first, LZMA or LZMA2 last, as 7-Zip's
        // coders run from the output's side
        lzma_filter filters[LZMA_FILTERS_MAX + 1];
        size_t n = 0;
        bool good = true;
        for (auto& [id, props] : c_.coders) {
            filters[n].id = sevenZipLzmaFilter(id);
            filters[n].options = nullptr;
            if (lzma_properties_decode(&filters[n], nullptr, props.data(), props.size()) != LZMA_OK)
                good = false;
            ++n;
        }
        filters[n].id = LZMA_VLI_UNKNOWN;
        filters[n].options = nullptr;
        if (good) good = lzma_raw_decoder(&lz_, filters) == LZMA_OK;
        for (size_t i = 0; i < n; ++i) free(filters[i].options);
        if (!good) throw SevenZipFolderError(SevenZipKey::Ok);
        ready_ = true;
        at_ = c_.packStart;
        skip_ = c_.offset;
        in_.resize(kPiece);
        out_.resize(kPiece);
    }

    ~SevenZipAesData() {
        if (ready_) lzma_end(&lz_);
        if (!in_.empty()) OPENSSL_cleanse(in_.data(), in_.size());
    }

    SevenZipAesData(const SevenZipAesData&) = delete;
    SevenZipAesData& operator=(const SevenZipAesData&) = delete;

    // About `bytes` of work: the entry's bytes, as they come, to `sink(p, n)`; true once all of
    // them are given. Throws SevenZipFolderError (Ok: the data doesn't decode)
    template <class Sink>
    bool step(uint64_t bytes, Sink&& sink) {
        uint64_t spent = 0;
        while (given_ < size_ && spent < bytes) {
            if (lz_.avail_in == 0 && decrypted_ < c_.aesOut) refill(spent);
            bool last = decrypted_ >= c_.aesOut && lz_.avail_in == 0;
            lz_.next_out = out_.data();
            lz_.avail_out = out_.size();
            size_t before = lz_.avail_in;
            lzma_ret r = lzma_code(&lz_, last ? LZMA_FINISH : LZMA_RUN);
            size_t made = out_.size() - lz_.avail_out;
            spent += (before - lz_.avail_in) + made;
            if (r != LZMA_OK && r != LZMA_STREAM_END && !(r == LZMA_BUF_ERROR && made))
                throw SevenZipFolderError(SevenZipKey::Ok);
            give(made, sink);
            // The stream ended, or nothing more comes, before the entry's last byte
            if (given_ < size_ && (r == LZMA_STREAM_END || (last && made == 0)))
                throw SevenZipFolderError(SevenZipKey::Ok);
        }
        return given_ >= size_;
    }

    // How far in the packed stream, for the progress
    uint64_t read() const { return at_ - c_.packStart; }

private:
    static constexpr size_t kPiece = 64 << 10; // a multiple of AES's 16-byte block

    // The next piece of the packed stream, decrypted; the padding past 7zAES's output cut
    void refill(uint64_t& spent) {
        uint64_t end = c_.packStart + c_.packSize;
        size_t n = static_cast<size_t>(std::min<uint64_t>(kPiece, end - at_));
        if (n == 0) throw SevenZipFolderError(SevenZipKey::Ok);
        if (a_.read(at_, n, in_.data()) != n) throw SevenZipFolderError(SevenZipKey::Ok);
        int got = 0;
        if (!EVP_DecryptUpdate(aes_.get(), in_.data(), &got, in_.data(), static_cast<int>(n)))
            throw SevenZipFolderError(SevenZipKey::Ok);
        at_ += n;
        spent += n;
        uint64_t use = std::min<uint64_t>(static_cast<uint64_t>(got), c_.aesOut - decrypted_);
        decrypted_ += use;
        lz_.next_in = in_.data();
        lz_.avail_in = static_cast<size_t>(use);
    }

    template <class Sink>
    void give(size_t made, Sink& sink) {
        const uint8_t* p = out_.data();
        if (skip_) {
            size_t k = static_cast<size_t>(std::min<uint64_t>(skip_, made));
            skip_ -= k;
            p += k;
            made -= k;
        }
        size_t k = static_cast<size_t>(std::min<uint64_t>(made, size_ - given_));
        if (k) sink(p, k);
        given_ += k;
    }

    struct FreeCipher {
        void operator()(EVP_CIPHER_CTX* c) const { EVP_CIPHER_CTX_free(c); }
    };

    Rope a_;
    std::shared_ptr<const Entry::SevenZipChain> hold_;
    const Entry::SevenZipChain& c_;
    uint64_t size_;
    std::unique_ptr<EVP_CIPHER_CTX, FreeCipher> aes_;
    lzma_stream lz_ = LZMA_STREAM_INIT;
    bool ready_ = false;
    uint64_t at_ = 0, decrypted_ = 0, skip_ = 0, given_ = 0;
    std::vector<uint8_t> in_, out_;
};

} // namespace bineye::compress::archive

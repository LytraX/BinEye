// The compression formats' shared part (codec.h, chain.h): the names, the headers that prove a
// format, and the chain of streams every decoder follows.
#include "compress/chain.h"

#include <algorithm>
#include <cstdio>

namespace bineye::compress {

const char* formatName(Format f) {
    switch (f) {
    case Format::Gzip:
        return "gzip";
    case Format::Zlib:
        return "zlib";
    case Format::RawDeflate:
        return "raw deflate";
    case Format::Bzip2:
        return "bzip2";
    case Format::Xz:
        return "xz";
    case Format::Lzma:
        return ".lzma";
    case Format::Zstd:
        return "zstd";
    }
    return "";
}

std::string headHex(const uint8_t* p, size_t n) {
    std::string s;
    char b[4];
    for (size_t i = 0; i < n && i < 8; ++i) {
        std::snprintf(b, sizeof b, "%02X", p[i]);
        if (i) s += ' ';
        s += b;
    }
    return s;
}

std::string identify(const uint8_t* p, size_t n) {
    auto starts = [&](std::initializer_list<uint8_t> m) {
        if (n < m.size()) return false;
        return std::equal(m.begin(), m.end(), p);
    };
    if (starts({0x1F, 0x8B})) return "gzip";
    if (starts({0xFD, 0x37, 0x7A, 0x58, 0x5A, 0x00})) return "xz";
    if (starts({0x28, 0xB5, 0x2F, 0xFD})) return "zstd";
    if (n >= 4 && p[0] == 'B' && p[1] == 'Z' && p[2] == 'h' && p[3] >= '1' && p[3] <= '9')
        return "bzip2";
    if (starts({0x50, 0x4B, 0x03, 0x04}) || starts({0x50, 0x4B, 0x05, 0x06})) return "ZIP";
    if (starts({0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C})) return "7z";
    // zlib (RFC 1950): deflate, a window up to 32 KiB, the check bits, no preset dictionary
    if (n >= 2 && (p[0] & 0x0F) == 8 && (p[0] >> 4) <= 7 && ((p[0] << 8) | p[1]) % 31 == 0 &&
        !(p[1] & 0x20))
        return "zlib";
    return "";
}

// ---- the chain
// ------------------------------------------------------------------------------------

namespace {
// A failure in the first bytes, waiting for them all (its words name what they are)
struct DeferSignal {};
} // namespace

void ChainDecoder::accept(const uint8_t* p, size_t n) {
    for (size_t i = 0; i < n && taken_ + i < 8; ++i) {
        first_[taken_ + i] = p[i];
        firstLen_ = static_cast<size_t>(taken_ + i + 1);
    }
    taken_ += n;
}

Failure ChainDecoder::finalize(Failure f) const {
    std::string own = formatName(fmt_);
    std::string other = identify(first_, firstLen_);
    if (other == own) other.clear();
    bool early = firstStream_ && f.offset < 8 &&
                 (f.why == Failure::Why::Damaged || f.why == Failure::Why::Truncated ||
                  f.why == Failure::Why::BadCheck);
    if (f.why == Failure::Why::NotFormat || (early && !other.empty())) {
        Failure g;
        g.why = Failure::Why::NotFormat;
        g.head = headHex(first_, std::min<size_t>(firstLen_, 4));
        g.other = other;
        return g;
    }
    return f;
}

void ChainDecoder::fail(Failure f) {
    raise(std::move(f));
}

void ChainDecoder::raise(Failure f) {
    bool early = f.why == Failure::Why::NotFormat || (firstStream_ && f.offset < 8);
    if (early && firstLen_ < 8 && !ended_) {
        deferred_ = std::move(f);
        throw DeferSignal{};
    }
    st_ = State::Failed;
    throw DecodeError(finalize(std::move(f)));
}

void ChainDecoder::beginStream(uint64_t at) {
    streamStart_ = at;
    startStream();
    st_ = State::Stream;
}

Decoder::Step ChainDecoder::decode(const uint8_t* in, size_t n, uint8_t* out, size_t room) {
    Step s;
    pending_ = false;
    auto take = [&](size_t k) {
        accept(in + s.in, k);
        s.in += k;
    };
    try {
        for (;;) {
            switch (st_) {
            case State::Failed:
                throw DecodeError(finalize(deferred_));
            case State::Deferred:
                take(n - s.in);
                if (firstLen_ >= 8) {
                    st_ = State::Failed;
                    throw DecodeError(finalize(deferred_));
                }
                return s;
            case State::Trailing:
                trailCount_ += n - s.in;
                take(n - s.in);
                return s;
            case State::Start:
            case State::Between: {
                size_t m = magicLen();
                bool between = st_ == State::Between;
                if (m == 0 && !between) {
                    beginStream(taken_);
                    continue;
                }
                if (s.in == n) return s;
                if (between && (m == 0 || !concatenated())) {
                    trailStart_ = taken_;
                    st_ = State::Trailing;
                    continue;
                }
                // xz's stream padding: zero bytes, in fours, before the next stream
                if (between && padded() && held_.empty()) {
                    while (s.in < n && in[s.in] == 0) {
                        if (!padCount_) padStart_ = taken_;
                        ++padCount_;
                        take(1);
                    }
                    if (s.in == n) return s;
                    if (padCount_ % 4) damaged(padStart_);
                }
                if (held_.empty()) heldStart_ = taken_;
                bool match = true;
                while (held_.size() < m && s.in < n) {
                    held_.push_back(in[s.in]);
                    take(1);
                    if (!(match = magicMatch(held_.data(), held_.size()))) break;
                }
                if (!match) {
                    if (!between) notFormat();
                    // Not a stream's start: everything from here on trails
                    trailStart_ = heldStart_;
                    trailCount_ = held_.size();
                    held_.clear();
                    st_ = State::Trailing;
                    continue;
                }
                if (held_.size() < m) return s;
                heldAt_ = 0;
                beginStream(heldStart_);
                continue;
            }
            case State::Stream: {
                bool fromHeld = heldAt_ < held_.size();
                const uint8_t* src = fromHeld ? held_.data() + heldAt_ : in + s.in;
                size_t len = fromHeld ? held_.size() - heldAt_ : n - s.in;
                bool ended = false;
                Step r = run(src, len, out + s.out, room - s.out, ended);
                if (fromHeld) {
                    heldAt_ += r.in;
                } else {
                    take(r.in);
                }
                s.out += r.out;
                if (ended) {
                    firstStream_ = false;
                    padCount_ = 0;
                    held_.clear();
                    heldAt_ = 0;
                    st_ = State::Between;
                    continue;
                }
                if (fromHeld && heldAt_ == held_.size()) {
                    held_.clear();
                    heldAt_ = 0;
                }
                if (room > 0 && s.out == room) {
                    pending_ = true;
                    return s;
                }
                if (r.in == 0 && r.out == 0) return s;
                if (!fromHeld && s.in == n && r.out == 0) return s;
                continue;
            }
            }
        }
    } catch (const DeferSignal&) {
        st_ = State::Deferred;
        take(n - s.in);
        if (firstLen_ >= 8) {
            st_ = State::Failed;
            throw DecodeError(finalize(deferred_));
        }
        pending_ = false;
        return s;
    }
}

void ChainDecoder::finish() {
    ended_ = true;
    Failure f;
    switch (st_) {
    case State::Failed:
    case State::Deferred:
        st_ = State::Failed;
        throw DecodeError(finalize(deferred_));
    case State::Trailing:
        f.why = Failure::Why::Trailing;
        f.offset = trailStart_;
        f.count = trailCount_;
        break;
    case State::Start:
        if (taken_ == 0) {
            f.why = Failure::Why::Empty;
            break;
        }
        f.why = Failure::Why::Truncated;
        f.offset = taken_;
        break;
    case State::Stream:
        f.why = Failure::Why::Truncated;
        f.offset = taken_;
        break;
    case State::Between:
        if (!held_.empty()) {
            f.why = Failure::Why::Truncated;
            f.offset = taken_;
            break;
        }
        if (padded() && padCount_ % 4) {
            f.why = Failure::Why::Damaged;
            f.offset = padStart_;
            break;
        }
        return;
    }
    st_ = State::Failed;
    throw DecodeError(finalize(std::move(f)));
}

} // namespace bineye::compress

// ---- the factories
// ---------------------------------------------------------------------------------

namespace bineye::compress {

std::unique_ptr<Decoder> makeDecoder(Format f, const DecodeOptions& o) {
    switch (f) {
    case Format::Gzip:
    case Format::Zlib:
    case Format::RawDeflate:
        return makeDeflateDecoder(f);
    case Format::Bzip2:
        return makeBzip2Decoder();
    case Format::Xz:
    case Format::Lzma:
        return makeXzDecoder(f, o);
    case Format::Zstd:
        return makeZstdDecoder(o);
    }
    return nullptr;
}

std::unique_ptr<Encoder> makeEncoder(Format f, const EncodeOptions& o) {
    switch (f) {
    case Format::Gzip:
    case Format::Zlib:
    case Format::RawDeflate:
        return makeDeflateEncoder(f, o);
    case Format::Bzip2:
        return makeBzip2Encoder(o);
    case Format::Xz:
    case Format::Lzma:
        return makeXzEncoder(f, o);
    case Format::Zstd:
        return makeZstdEncoder(o);
    }
    return nullptr;
}

} // namespace bineye::compress

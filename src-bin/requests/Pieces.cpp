#include "Pieces.h"

#include "../../src-shared/cpp/bineye/secrets/json_text.h"

#include <algorithm>

namespace bineye::requests {

namespace json = secrets::json;
using secrets::SecretBytes;
using secrets::view;

namespace {

constexpr int kDeepest = 8;

const char kDigits[] = "0123456789ABCDEF";

void addHex(SecretBytes& to, char c) {
    to.push_back(kDigits[(c >> 4) & 15]);
    to.push_back(kDigits[c & 15]);
}

bool isOneOf(char c, std::string_view others) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
           others.find(c) != std::string_view::npos;
}

// Each but Base64 writes a byte alone, so that what is made of several can be written in parts
SecretBytes written(std::string_view bytes, Piece::Is as) {
    SecretBytes out;
    out.reserve(bytes.size());
    for (const char c : bytes) {
        switch (as) {
        case Piece::Is::percent: // RFC 3986, 2.3
        case Piece::Is::form:    // the WHATWG URL Standard, 5.2
            if (isOneOf(c, as == Piece::Is::form ? "*-._" : "-._~")) {
                out.push_back(c);
            } else if (as == Piece::Is::form && c == ' ') {
                out.push_back('+');
            } else {
                out.push_back('%');
                addHex(out, c);
            }
            break;
        case Piece::Is::json:
            if (c == '"' || c == '\\') {
                out.push_back('\\');
                out.push_back(c);
            } else if (static_cast<unsigned char>(c) < 0x20) {
                const size_t known = std::string_view("\b\f\n\r\t").find(c);
                out.push_back('\\');
                if (known != std::string_view::npos) {
                    out.push_back("bfnrt"[known]);
                } else {
                    secrets::append(out, "u00");
                    addHex(out, c);
                }
            } else {
                out.push_back(c);
            }
            break;
        case Piece::Is::xml:
            switch (c) {
            case '&':
                secrets::append(out, "&amp;");
                break;
            case '<':
                secrets::append(out, "&lt;");
                break;
            case '>':
                secrets::append(out, "&gt;");
                break;
            case '"':
                secrets::append(out, "&quot;");
                break;
            case '\'':
                secrets::append(out, "&apos;");
                break;
            default:
                out.push_back(c);
            }
            break;
        default:
            out.push_back(c);
        }
    }
    return out;
}

SecretBytes base64(std::string_view bytes) {
    static const char* const digits =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    SecretBytes out;
    out.reserve((bytes.size() + 2) / 3 * 4);
    for (size_t at = 0; at < bytes.size(); at += 3) {
        const size_t left = bytes.size() - at;
        const auto byte = [&](size_t k) {
            return k < left ? static_cast<unsigned char>(bytes[at + k]) : 0u;
        };
        const unsigned three = byte(0) << 16 | byte(1) << 8 | byte(2);
        for (size_t k = 0; k < 4; ++k)
            out.push_back(k <= left ? digits[(three >> (18 - 6 * k)) & 63] : '=');
    }
    return out;
}

bool readPiece(std::string_view text, Piece& out, int depth);

bool readAll(std::string_view text, std::vector<Piece>& out, int depth) {
    const auto all = json::items(text);
    return all && depth < kDeepest &&
           std::all_of(
               all->begin(), all->end(),
               [&](std::string_view one) { return readPiece(one, out.emplace_back(), depth); });
}

bool readPiece(std::string_view text, Piece& out, int depth) {
    const auto object = json::members(text);
    if (!object) return false;
    if (const auto as = json::getText(*object, "as"); !as.empty()) {
        static const std::pair<const char*, Piece::Is> ways[] = {{"base64", Piece::Is::base64},
                                                                 {"percent", Piece::Is::percent},
                                                                 {"form", Piece::Is::form},
                                                                 {"json", Piece::Is::json},
                                                                 {"xml", Piece::Is::xml}};
        const auto way = std::find_if(std::begin(ways), std::end(ways),
                                      [&](const auto& one) { return as == one.first; });
        if (way == std::end(ways)) return false;
        out.is = way->second;
        return readAll(json::get(*object, "of"), out.of, depth + 1);
    }
    if (const auto node = json::getText(*object, "node"); !node.empty()) {
        out.is = Piece::Is::value;
        out.node = node;
        out.port = json::getText(*object, "port");
        return true;
    }
    if (const auto value = json::text(json::get(*object, "text"))) {
        out.bytes = *value;
        return true;
    }
    const auto coded = json::text(json::get(*object, "bytes"));
    const auto bytes = coded ? secrets::fromBase64(view(*coded)) : std::nullopt;
    if (!bytes) return false;
    out.bytes = secrets::secretBytes(*bytes);
    return true;
}

void addStretch(Made& to, std::string_view bytes, const std::vector<std::string>& madeWith) {
    if (bytes.empty() && madeWith.empty()) return;
    const size_t from = to.bytes.size();
    secrets::append(to.bytes, bytes);
    if (!to.stretches.empty() && to.stretches.back().madeWith == madeWith)
        to.stretches.back().size += bytes.size();
    else
        to.stretches.push_back({from, bytes.size(), madeWith});
}

} // namespace

bool readPieces(std::string_view json, std::vector<Piece>& out) {
    return readAll(json, out, 0);
}

void append(Made& to, const Made& from, size_t at, size_t size) {
    const size_t start = to.bytes.size(), end = at + size;
    secrets::append(to.bytes, view(from.bytes).substr(at, size));
    for (Stretch one : from.stretches) {
        const size_t first = std::max(one.from, at), last = std::min(one.from + one.size, end);
        if (first >= last) continue;
        one.from = start + first - at;
        one.size = last - first;
        to.stretches.push_back(std::move(one));
    }
}

Made make(const std::vector<Piece>& pieces, uint64_t most, const ReadValue& read) {
    Made out;
    const auto failed = [&out](Value::Is fault, const std::string& node) {
        out.fault = fault;
        out.node = node;
        return std::move(out);
    };
    for (const Piece& piece : pieces) {
        if (piece.is == Piece::Is::bytes) {
            addStretch(out, view(piece.bytes), {});
        } else if (piece.is == Piece::Is::value) {
            const Value value = read(piece.node, piece.port, most - out.bytes.size());
            if (value.is != Value::Is::there) return failed(value.is, piece.node);
            addStretch(out, view(value.bytes), value.madeWith);
        } else {
            const Made inner = make(piece.of, most, read);
            if (inner.fault != Value::Is::there) return failed(inner.fault, inner.node);
            if (piece.is == Piece::Is::base64) {
                std::vector<std::string> all;
                for (const auto& one : inner.stretches)
                    for (const auto& node : one.madeWith)
                        if (std::find(all.begin(), all.end(), node) == all.end())
                            all.push_back(node);
                addStretch(out, view(base64(view(inner.bytes))), all);
            } else {
                for (const auto& one : inner.stretches)
                    addStretch(
                        out, view(written(view(inner.bytes).substr(one.from, one.size), piece.is)),
                        one.madeWith);
            }
        }
        if (out.bytes.size() > most) return failed(Value::Is::tooLarge, {});
    }
    return out;
}

} // namespace bineye::requests

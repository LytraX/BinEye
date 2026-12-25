// Parse media's PNG reader: the chunks in order (PNG, W3C's third edition): IHDR, PLTE's
// count, tRNS, gAMA, cHRM, sRGB, cICP, iCCP, sBIT, pHYs, tIME, tEXt, zTXt, iTXt (XMP's too), eXIf,
// acTL (APNG's frames); every chunk's CRC checked but the image data's (IDAT, fdAT: reading them
// would read the file); IDAT's total size, never inflated. A chunk out of the order the
// specification gives is a warning, as is anything after IEND.
#include "media/internal.h"
#include "media/png_chunks.h"

#include <algorithm>
#include <cstdio>

namespace bineye::media {
namespace {

const char* colorTypeWords(uint8_t t) {
    switch (t) {
    case 0:
        return "greyscale";
    case 2:
        return "truecolour";
    case 3:
        return "indexed-colour";
    case 4:
        return "greyscale with alpha";
    case 6:
        return "truecolour with alpha";
    default:
        return nullptr;
    }
}

// A keyword: 1 to 79 Latin-1 printable bytes (PNG 11.3.2.2)
bool keywordOk(const std::string& k) {
    if (k.empty() || k.size() > 79) return false;
    for (unsigned char ch : k)
        if (!((ch >= 32 && ch <= 126) || ch >= 161)) return false;
    return true;
}

const char* commonOf(const std::string& keyword) {
    if (keyword == "Title") return "title";
    if (keyword == "Author") return "artist";
    if (keyword == "Description") return "description";
    if (keyword == "Copyright") return "copyright";
    if (keyword == "Software") return "software";
    if (keyword == "Comment") return "comment";
    return nullptr;
}

std::string fixed5(uint32_t v) {
    // A value times 100,000 (gAMA, cHRM), as its exact decimal
    return exactDecimal(v, 100000);
}

} // namespace

void parsePng(Ctx& c) {
    Bytes& in = c.in;
    const uint64_t size = in.size();
    c.node("signature", 0, 8);
    uint64_t at = 8;
    bool ihdr = false, plte = false, idat = false, iend = false, afterIdat = false;
    // "No IDAT chunk" only when the walk proves it: not when the cut chunk is an
    // IDAT (the image data is there, cut), nor when a chunk's length stops the walk (the rest,
    // unread, may hold one)
    bool idatUnproven = false;
    uint8_t colorType = 0;
    uint64_t idatStart = 0, idatBytes = 0, idatChunks = 0, idatRun = 0, idatRunStart = 0,
             idatRunEnd = 0;
    std::string lastType;
    auto& d = c.details();
    auto flushIdat = [&]() {
        if (!idatRun) return;
        c.node(idatRun == 1 ? "IDAT" : "IDAT (" + grouped(idatRun) + " chunks)", idatRunStart,
               idatRunEnd - idatRunStart);
        idatRun = 0;
    };
    while (at < size) {
        PngChunk chunk;
        const PngStep step = pngChunk(in, at, chunk);
        if (step == PngStep::CutHead) {
            flushIdat();
            c.say("truncated", at, "The PNG ends inside a chunk's header, at {}", {at});
            break;
        }
        c.count();
        uint64_t len = chunk.length();
        std::string type = chunk.type();
        if (step == PngStep::TooLong) {
            flushIdat();
            idatUnproven = true;
            c.say("chunkLength", at,
                  "The chunk {} at {} says it's {,} bytes long, past PNG's 2^31 - 1: the rest "
                  "isn't read",
                  {type, at, len});
            break;
        }
        uint64_t data = chunk.data(), end = chunk.end();
        if (step == PngStep::Cut) {
            flushIdat();
            idatUnproven = type == "IDAT";
            c.say("truncated", at,
                  "The chunk {} at {} is {,} bytes long, past the end of the file ({})",
                  {type, at, len + 12, size});
            c.node(type, at, size - at);
            break;
        }
        bool image = type == "IDAT" || type == "fdAT";
        if (type != "IDAT") flushIdat();
        if (iend) {
            c.say("afterIend", at, "{,} bytes after IEND, from {}: not read", {size - at, at});
            break;
        }
        // Its data, and its CRC over its type and data (not the image data's)
        std::string body;
        if (!image) {
            if (len <= kMaxInflate) {
                body = in.str(data, static_cast<size_t>(len));
                const uint32_t crc = crc32Update(
                    pngTypeCrc(chunk), reinterpret_cast<const uint8_t*>(body.data()), body.size());
                const uint32_t saidCrc = pngSaidCrc(in, chunk);
                if (crc != saidCrc) {
                    char got[16], said[16];
                    std::snprintf(got, sizeof got, "%08X", crc);
                    std::snprintf(said, sizeof said, "%08X", saidCrc);
                    c.say("crc", at,
                          "The chunk {} at {} fails its CRC (its bytes give {}, it says {}): it's "
                          "damaged",
                          {type, at, got, said});
                }
            } else {
                c.say("crcNotChecked", at,
                      "The chunk {} at {} is {,} bytes: its CRC isn't checked, nor its data read",
                      {type, at, len});
            }
        }
        // The order PNG gives the chunks
        auto order = [&](const std::string& rule) {
            c.say("order", at, "The chunk {} at {} is out of order: {}", {type, at, rule});
        };
        if (type == "IDAT") {
            if (afterIdat) order("the IDAT chunks must be consecutive");
            if (!idat) idatStart = at;
            idat = true;
            ++idatChunks;
            idatBytes += len;
            if (!idatRun) idatRunStart = at;
            ++idatRun;
            idatRunEnd = end;
        } else if (idat) {
            afterIdat = true;
        }
        if (type == "IHDR") {
            c.node("IHDR", at, len + 12);
            if (ihdr) {
                order("a second IHDR");
            } else if (len < 13) {
                throw MediaError("pngIhdr", {{"length", std::to_string(len)}});
            } else {
                ihdr = true;
                const auto* p = reinterpret_cast<const uint8_t*>(body.data());
                c.image.hasWidth = c.image.hasHeight = true;
                c.image.width = be32(p);
                c.image.height = be32(p + 4);
                c.image.bitDepth = std::to_string(p[8]);
                colorType = p[9];
                if (const char* w = colorTypeWords(p[9])) {
                    c.image.colorKey = "colorType";
                    c.image.colorText = w;
                }
                d.number("colorType", p[9]);
                d.number("compression", p[10]);
                d.number("filter", p[11]);
                d.number("interlace", p[12]);
                d.string("interlaceMeaning", p[12] == 0   ? "none"
                                             : p[12] == 1 ? "Adam7"
                                                          : "unknown");
            }
        } else if (!ihdr) {
            throw MediaError("pngIhdrFirst", {{"type", type}});
        } else if (type == "PLTE") {
            c.node(type, at, len + 12);
            if (idat) order("PLTE comes before the image data");
            plte = true;
            d.number("paletteEntries", len / 3);
            if (len % 3)
                c.say("plte", at, "The PLTE chunk's length ({}) isn't a multiple of 3", {len});
        } else if (type == "IEND") {
            c.node(type, at, len + 12);
            iend = true;
        } else if (type == "IDAT") {
            // In the run's node
        } else {
            if (type == "eXIf")
                c.openNode(type, at, len + 12);
            else
                c.node(type, at, len + 12);
            const auto* p = reinterpret_cast<const uint8_t*>(body.data());
            bool beforePlteAndIdat = type == "gAMA" || type == "cHRM" || type == "sRGB" ||
                                     type == "iCCP" || type == "cICP" || type == "mDCV" ||
                                     type == "cLLI" || type == "sBIT";
            if (beforePlteAndIdat && (plte || idat))
                order("it comes before PLTE and the image data");
            if ((type == "tRNS" || type == "pHYs" || type == "sPLT" || type == "acTL" ||
                 type == "eXIf" || type == "bKGD" || type == "hIST") &&
                idat)
                order("it comes before the image data");
            if (type == "tRNS" && colorType == 3 && !plte)
                order("an indexed image's tRNS comes after PLTE");
            if (type == "tRNS") {
                d.number("transparencyBytes", len);
            } else if (type == "gAMA" && len == 4) {
                d.numberText("gamma", fixed5(be32(p)), false);
            } else if (type == "cHRM" && len == 32) {
                d.beginObject("chromaticities");
                const char* names[] = {"whiteX", "whiteY", "redX",  "redY",
                                       "greenX", "greenY", "blueX", "blueY"};
                for (int k = 0; k < 8; ++k) d.numberText(names[k], fixed5(be32(p + 4 * k)), false);
                d.end();
            } else if (type == "sRGB" && len == 1) {
                static const char* intents[] = {"perceptual", "relative colorimetric", "saturation",
                                                "absolute colorimetric"};
                d.number("srgbIntent", p[0]);
                if (p[0] < 4) d.string("srgbIntentMeaning", intents[p[0]]);
            } else if (type == "cICP" && len == 4) {
                d.beginObject("cicp");
                d.number("colourPrimaries", p[0]);
                d.number("transferFunction", p[1]);
                d.number("matrixCoefficients", p[2]);
                d.number("videoFullRange", p[3]);
                d.end();
            } else if (type == "sBIT") {
                d.beginArray("significantBits");
                for (char ch : body) d.number("", static_cast<uint8_t>(ch));
                d.end();
            } else if (type == "pHYs" && len == 9) {
                c.image.hasResolution = true;
                c.image.resX = std::to_string(be32(p));
                c.image.resY = std::to_string(be32(p + 4));
                c.image.resUnit = p[8] == 1 ? "metre" : "";
                c.image.resSource = "png:pHYs";
                d.number("physUnit", p[8]);
            } else if (type == "tIME" && len == 7) {
                char buf[32];
                std::snprintf(buf, sizeof buf, "%04u-%02u-%02uT%02u:%02u:%02uZ", be16(p), p[2],
                              p[3], p[4], p[5], p[6]);
                d.string("modified", buf);
            } else if (type == "acTL" && len == 8) {
                c.image.hasFrames = true;
                c.image.frames = be32(p);
                d.number("plays", be32(p + 4));
            } else if (type == "eXIf") {
                // Its node holds the TIFF's
                parseExif(c, data, len);
                c.closeNode();
            } else if (type == "iCCP") {
                size_t z = body.find('\0');
                if (z == std::string::npos || z + 2 > body.size()) {
                    c.say("iccp", at, "The iCCP chunk at {} has no profile after its name", {at});
                } else if (!c.icc.present) {
                    c.icc.present = true;
                    c.icc.source = "png:iCCP";
                    c.icc.offset = data + z + 2;
                    c.icc.size = len - z - 2;
                    c.icc.parts = 1;
                    std::string profile, why;
                    if (inflateZlib(body.substr(z + 2), kMaxInflate, profile, why)) {
                        c.icc.profileSize = profile.size();
                        readIcc(c, profile, c.icc.offset);
                    } else {
                        c.say("inflate", c.icc.offset,
                              "The iCCP chunk's profile doesn't inflate ({})", {why});
                    }
                    d.string("iccName", latin1(body.substr(0, z)));
                }
            } else if (type == "tEXt" || type == "zTXt" || type == "iTXt") {
                size_t z = body.find('\0');
                if (z == std::string::npos) {
                    c.say("text", at, "The {} chunk at {} has no NUL after its keyword",
                          {type, at});
                } else {
                    std::string keyword = body.substr(0, z);
                    std::string text, lang, translated, why;
                    bool compressed = false, ok = true, utf8 = type == "iTXt";
                    uint64_t textAt = data + z + 1;
                    if (type == "tEXt") {
                        text = body.substr(z + 1);
                    } else if (type == "zTXt") {
                        compressed = true;
                        textAt = data + z + 2;
                        if (z + 2 > body.size() || body[z + 1] != 0)
                            ok = false, why = "method";
                        else
                            ok = inflateZlib(body.substr(z + 2), kMaxComment, text, why);
                    } else {
                        // iTXt: a compression flag and method, a language tag, a translated
                        // keyword, then the text (UTF-8)
                        if (z + 3 > body.size()) {
                            ok = false;
                            why = "cut";
                        } else {
                            compressed = body[z + 1] != 0;
                            size_t l = body.find('\0', z + 3);
                            size_t t =
                                l == std::string::npos ? std::string::npos : body.find('\0', l + 1);
                            if (t == std::string::npos) {
                                ok = false;
                                why = "cut";
                            } else {
                                lang = body.substr(z + 3, l - z - 3);
                                translated = body.substr(l + 1, t - l - 1);
                                textAt = data + t + 1;
                                std::string raw = body.substr(t + 1);
                                if (compressed)
                                    ok = inflateZlib(raw, kMaxComment, text, why);
                                else
                                    text = raw;
                            }
                        }
                    }
                    if (!keywordOk(keyword))
                        c.say("keyword", at,
                              "The {} chunk at {}'s keyword isn't 1 to 79 Latin-1 characters",
                              {type, at});
                    std::string key = latin1(keyword);
                    if (!ok) {
                        c.say("inflate", at, "The {} chunk at {} ({}) doesn't inflate ({})",
                              {type, at, key, why});
                    }
                    if (ok && type == "iTXt" && keyword == "XML:com.adobe.xmp") {
                        // XMP's packet (XMP part 3)
                        if (!c.xmp.present) {
                            c.xmp.present = true;
                            c.xmp.source = "png:iTXt";
                            c.xmp.offset = textAt;
                            c.xmp.size = data + len - textAt;
                            if (compressed) {
                                c.xmp.hasText = true;
                                c.xmp.text = text;
                            }
                            readXmpTags(c, text, textAt);
                        }
                    } else if (ok) {
                        std::string t = utf8 ? text : latin1(text);
                        bool valid = record::validUtf8(t);
                        auto& cm = c.comments();
                        cm.objectAt(data, len);
                        cm.string("source", "png:" + type);
                        cm.string("keyword", key);
                        if (!lang.empty() && record::validUtf8(lang)) cm.string("language", lang);
                        if (!translated.empty() && record::validUtf8(translated))
                            cm.string("translatedKeyword", translated);
                        if (valid) {
                            cm.string("text", c.capText(t, kMaxComment, data,
                                                        "The " + type + " text (" + key + ")"));
                        } else {
                            cm.null("text");
                            cm.string("textError", "notUtf8");
                        }
                        if (compressed) cm.boolean("compressed", true);
                        cm.number("start", data);
                        cm.number("end", data + len);
                        cm.end();
                        if (valid && !t.empty())
                            if (const char* common = commonOf(keyword))
                                c.tag("png:" + type, common, cutUtf8(t, kMaxText));
                    }
                }
            } else if (type == "fcTL" || type == "fdAT" || type == "bKGD" || type == "hIST" ||
                       type == "sPLT" || type == "mDCV" || type == "cLLI") {
                // Their nodes only
            } else if (!type.empty() && type[0] >= 'A' && type[0] <= 'Z') {
                c.say("unknownCritical", at,
                      "The chunk {} at {} is critical (its first letter upper case) and isn't one "
                      "PNG defines",
                      {type, at});
            }
        }
        lastType = type;
        at = end;
    }
    flushIdat();
    if (idat) {
        d.number("idatChunks", idatChunks);
        d.number("idatBytes", idatBytes);
        d.number("idatStart", idatStart);
    } else if (!idatUnproven) {
        c.say("noIdat", at, "No IDAT chunk: the PNG has no image data");
    }
    if (!iend && at >= size)
        c.say("noIend", size, "The PNG ends at {} without IEND: it's cut short", {size});
}

} // namespace bineye::media

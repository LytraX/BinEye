// 7z and RAR on cut ropes (task 147): Extract file gives libarchive the archive through callbacks
// over the rope, and its result must not depend on the rope's pieces. The fuzz target found one
// that did (7z's PPMd, one cut: libarchive re-reads a symbol across its read blocks), fixed by
// giving it fixed blocks (compress/libarchive_data.cpp). Here every file entry of a few archives,
// solid and not, is extracted whole, then from the archive cut into pieces at many places (one-byte
// pieces among them), and each outcome must be the whole one's: its bytes, or its error and values.
// Task 147 fix 1: 7zAES's entries too (the engine's own folder decoder), with their password.
#include "check.h"
#include "engine/list.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "core/store.h"

#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

namespace {

struct Outcome {
    std::vector<uint8_t> bytes;
    std::string error;
    bool operator==(const Outcome& o) const { return bytes == o.bytes && error == o.error; }
};

std::vector<uint8_t> readAll(const Rope& r) {
    std::vector<uint8_t> b(static_cast<size_t>(r.size()));
    if (!b.empty()) r.read(0, b.size(), b.data());
    return b;
}

Rope passwordOf(Store& store, const char* password) {
    return ropeFromBytes(store, reinterpret_cast<const uint8_t*>(password), std::strlen(password));
}

Outcome extract(Store& store, const std::vector<uint8_t>& archive, const std::vector<size_t>& cuts,
                const std::string& format, const std::string& entry, const char* password) {
    RunInputs in;
    in["in"] = ropeFromBytesCut(store, archive.data(), archive.size(), cuts);
    if (password) in["password"] = passwordOf(store, password);
    RawParams p{{"format", RawParam::ofString(format)}, {"entry", RawParam::ofString(entry)}};
    Outcome o;
    try {
        o.bytes = readAll(runOp(store, *findOp("compress.archive.extract"), p, in).outputs.at(0));
    } catch (const OpError& e) {
        o.error = e.id().name;
        for (auto& v : e.values()) o.error += " " + v.name + "=" + v.value;
    }
    return o;
}

// The names of the archive's entries, from List archive's Names (a list of texts)
std::vector<std::string> fileNames(Store& store, const std::vector<uint8_t>& archive,
                                   const std::string& format, const char* password) {
    RunInputs in;
    in["in"] = ropeFromBytes(store, archive.data(), archive.size());
    if (password) in["password"] = passwordOf(store, password);
    RunResult r = runOp(store, *findOp("compress.archive.list"),
                        {{"format", RawParam::ofString(format)}}, in);
    list::Reader names(r.outputs.at(1));
    std::vector<std::string> out;
    for (uint64_t i = 0; i < names.count(); ++i) {
        std::vector<uint8_t> b = names.itemBytes(i);
        out.emplace_back(b.begin(), b.end());
    }
    return out;
}

std::vector<uint8_t> uudecode(const std::vector<uint8_t>& in) {
    std::vector<uint8_t> out;
    size_t i = 0;
    bool begun = false;
    while (i < in.size()) {
        size_t a = i;
        while (i < in.size() && in[i] != '\n') ++i;
        size_t b = i;
        if (i < in.size()) ++i;
        if (b > a && in[b - 1] == '\r') --b;
        std::string l(in.begin() + static_cast<long>(a), in.begin() + static_cast<long>(b));
        if (!begun) {
            begun = l.rfind("begin ", 0) == 0;
            continue;
        }
        if (l == "end" || l.empty()) {
            if (l == "end") break;
            continue;
        }
        auto six = [&](size_t k) -> uint32_t {
            return k < l.size() ? (static_cast<uint32_t>(static_cast<uint8_t>(l[k])) - 32) & 63 : 0;
        };
        uint32_t len = six(0);
        for (size_t k = 1, got = 0; got < len; k += 4) {
            uint32_t c0 = six(k), c1 = six(k + 1), c2 = six(k + 2), c3 = six(k + 3);
            uint8_t v[3] = {static_cast<uint8_t>((c0 << 2) | (c1 >> 4)),
                            static_cast<uint8_t>(((c1 & 15) << 4) | (c2 >> 2)),
                            static_cast<uint8_t>(((c2 & 3) << 6) | c3)};
            for (int j = 0; j < 3 && got < len; ++j, ++got) out.push_back(v[j]);
        }
    }
    return out;
}

} // namespace

void runArchiveCutTests(Tally& t, const std::string& opsDir) {
    namespace fs = std::filesystem;
    fs::path dir = fs::path(opsDir) / "compress" / "archive-extract" / "vectors" / "sevenzip-rar";
    StoreConfig c;
    c.memoryBudget = 256ull << 20;
    c.chunkSize = 4u << 10;
    Store store(c);
    struct Case {
        const char* file;
        const char* format;
        const char* password = nullptr; // 7zAES's (task 147 fix 1)
    };
    const char* pw = "tool pass";
    int archives = 0, runs = 0;
    for (const Case& k :
         {Case{"7z-ppmd.7z", "sevenZip"}, Case{"7z-lzma2.7z", "sevenZip"},
          Case{"7z-bcj2.7z", "sevenZip"}, Case{"7z-bzip2.7z", "sevenZip"},
          Case{"7z-deflate.7z", "sevenZip"},
          Case{"test_read_format_rar5_multiple_files_solid.rar.uu", "rar"},
          Case{"test_read_format_rar_compress_best.rar.uu", "rar"},
          Case{"7z-encrypted.7z", "sevenZip", pw}, Case{"7z-aes-lzma.7z", "sevenZip", pw},
          Case{"7z-aes-bcj.7z", "sevenZip", pw},
          Case{"7z-aes-lzma2-nonsolid-mhe.7z", "sevenZip", pw}}) {
        std::ifstream f(dir / k.file, std::ios::binary);
        if (!t.check(!!f, std::string("archive cuts: ") + k.file + " is there")) continue;
        std::vector<uint8_t> a((std::istreambuf_iterator<char>(f)),
                               std::istreambuf_iterator<char>());
        std::string file = k.file;
        if (file.size() > 3 && file.compare(file.size() - 3, 3, ".uu") == 0) a = uudecode(a);
        ++archives;
        for (const std::string& name : fileNames(store, a, k.format, k.password)) {
            Outcome whole = extract(store, a, {}, k.format, name, k.password);
            // An encrypted entry is decoded whole (not refused): the cuts are then of its decoding
            if (k.password && name != "empty.txt" && name.find('/') == std::string::npos &&
                name != "dir" && name != "emptydir")
                t.check(whole.error.empty(), std::string("archive cuts: ") + k.file + " / " + name +
                                                 " is decoded (" + whole.error + ")");
            // Pieces of one byte at places through the archive, and a cut every 97 bytes
            for (size_t step : {size_t{97}, size_t{1009}, size_t{4093}}) {
                std::vector<size_t> cuts;
                for (size_t p = step; p + 1 < a.size(); p += step) {
                    cuts.push_back(p);
                    cuts.push_back(p + 1);
                }
                Outcome cut = extract(store, a, cuts, k.format, name, k.password);
                ++runs;
                t.check(cut == whole, std::string("archive cuts: ") + k.file + " / " + name +
                                          ", cut every " + std::to_string(step) +
                                          ": the whole archive's outcome (" +
                                          (cut.error.empty() ? "bytes" : cut.error) + ")");
            }
        }
    }
    std::printf("archive cuts: %d archives, %d runs on cut ropes\n", archives, runs);
}

} // namespace bineye::bitsmixer::test

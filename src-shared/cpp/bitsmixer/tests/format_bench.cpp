// The format interpreter's speed numbers (never in CI): `--bench-formats <out.json>` in the test
// runner, natively and in WebAssembly, with `--ops <dir>` for Read PQ key's vectors.
// - Read PQ key on each ACVP key, ciphertext and signature of its vectors (acvp.json), by runOp:
//   the op whole (the description's parse and the record written), the mean of 200 runs each;
// - the PNG and ZIP test descriptions over files made here: a PNG of 100,000 chunks (the spec's
//   largest case under the fields cap) and a ZIP of 10,000 entries, each parsed once, with the
//   record written, its fields and steps beside the time;
// - Read format on each file in the folder BM_BENCH_FORMAT_FILES names (format-read-oracle.py's
//   --large: a ZIP of 20,000 entries, a 100 MB tar), by runOp with Format on Detected: the op
//   whole, once each.
#include "check.h"
#include "core/chunk_sink.h"
#include "core/store.h"
#include "engine/format_descriptions.h"
#include "engine/op_spec.h"
#include "engine/run.h"
#include "format/interp.h"
#include "record/fields.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

using Clock = std::chrono::steady_clock;

double msSince(Clock::time_point a) {
    return std::chrono::duration<double, std::milli>(Clock::now() - a).count();
}

Rope ropeOf(Store& st, const std::vector<uint8_t>& b) {
    ChunkSink s(st);
    if (!b.empty()) s.write(b.data(), b.size());
    return s.finish();
}

void put(std::vector<uint8_t>& b, uint64_t v, int width, bool big) {
    for (int k = 0; k < width; ++k) {
        int shift = 8 * (big ? width - 1 - k : k);
        b.push_back(static_cast<uint8_t>(v >> shift));
    }
}
void text(std::vector<uint8_t>& b, const std::string& s) {
    b.insert(b.end(), s.begin(), s.end());
}

// IHDR, then tEXt and IDAT chunks in turn, then IEND: `chunks` in all (CRCs left zero: the test
// description doesn't check them)
std::vector<uint8_t> makePng(size_t chunks) {
    std::vector<uint8_t> f = {0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};
    auto chunk = [&](const std::string& type, const std::vector<uint8_t>& data) {
        put(f, data.size(), 4, true);
        text(f, type);
        f.insert(f.end(), data.begin(), data.end());
        put(f, 0, 4, true);
    };
    std::vector<uint8_t> ihdr;
    put(ihdr, 640, 4, true);
    put(ihdr, 480, 4, true);
    ihdr.insert(ihdr.end(), {8, 6, 0, 0, 0});
    chunk("IHDR", ihdr);
    std::vector<uint8_t> note;
    text(note, "Comment");
    note.push_back(0);
    text(note, "made for the bench");
    std::vector<uint8_t> idat(64, 0x55);
    for (size_t k = 0; k + 2 < chunks; ++k) chunk(k % 2 ? "IDAT" : "tEXt", k % 2 ? idat : note);
    chunk("IEND", {});
    return f;
}

// `entries` stored files of 32 bytes, their central directory and its end record
std::vector<uint8_t> makeZip(size_t entries) {
    std::vector<uint8_t> f, cd;
    for (size_t k = 0; k < entries; ++k) {
        uint32_t at = static_cast<uint32_t>(f.size());
        std::string name = "dir/file-" + std::to_string(k) + ".txt";
        std::string data(32, static_cast<char>('a' + k % 26));
        text(f, "PK\x03\x04");
        put(f, 10, 2, false);
        put(f, 0, 2, false);
        put(f, 0, 2, false);
        put(f, 0, 4, false);
        put(f, 0, 4, false);
        put(f, data.size(), 4, false);
        put(f, data.size(), 4, false);
        put(f, name.size(), 2, false);
        put(f, 0, 2, false);
        text(f, name);
        text(f, data);
        text(cd, "PK\x01\x02");
        put(cd, 20, 2, false);
        put(cd, 10, 2, false);
        put(cd, 0, 2, false);
        put(cd, 0, 2, false);
        put(cd, 0, 4, false);
        put(cd, 0, 4, false);
        put(cd, data.size(), 4, false);
        put(cd, data.size(), 4, false);
        put(cd, name.size(), 2, false);
        put(cd, 0, 2, false);
        put(cd, 0, 2, false);
        put(cd, 0, 2, false);
        put(cd, 0, 2, false);
        put(cd, 0, 4, false);
        put(cd, at, 4, false);
        text(cd, name);
    }
    uint32_t cdAt = static_cast<uint32_t>(f.size());
    f.insert(f.end(), cd.begin(), cd.end());
    text(f, "PK\x05\x06");
    put(f, 0, 2, false);
    put(f, 0, 2, false);
    put(f, entries, 2, false);
    put(f, entries, 2, false);
    put(f, cd.size(), 4, false);
    put(f, cdAt, 4, false);
    put(f, 0, 2, false);
    return f;
}

json timeSample(Store& st, const char* id, const std::vector<uint8_t>& bytes) {
    auto d = formatDescription(id);
    if (!d) return {{"case", id}, {"error", "no description"}};
    Rope in = ropeOf(st, bytes);
    auto t0 = Clock::now();
    format::ParseResult r = format::parse(*d, in);
    double parseMs = msSince(t0);
    auto t1 = Clock::now();
    ChunkSink out(st);
    record::writeFieldsRecord(r.tree, st, in, UINT64_MAX, out);
    Rope rec = out.finish();
    double writeMs = msSince(t1);
    json j = {{"case", id},         {"bytes", bytes.size()},    {"fields", r.tree.nodes.size()},
              {"steps", r.steps},   {"stopped", r.message},     {"parseMs", parseMs},
              {"writeMs", writeMs}, {"recordBytes", rec.size()}};
    std::printf("%-4s %9zu B  %7zu fields  parse %8.2f ms  record %8.2f ms  %s\n", id, bytes.size(),
                r.tree.nodes.size(), parseMs, writeMs, r.message.c_str());
    return j;
}

} // namespace

void runFormatBench(const std::string& path, const std::string& opsDir) {
    StoreConfig c;
    c.spill = false;
    Store st(c);
    json cases = json::array();

    const OpSpec* op = findOp("pq.key.read");
    std::ifstream vf(std::filesystem::path(opsDir) / "pq" / "key-read" / "vectors" / "acvp.json",
                     std::ios::binary);
    json vectors = json::parse(vf, nullptr, false);
    if (op && !vectors.is_discarded()) {
        for (const auto& v : vectors.at("cases")) {
            std::string hex = v.at("in").at("in").at("hex");
            std::vector<uint8_t> key(hex.size() / 2);
            for (size_t k = 0; k < key.size(); ++k)
                key[k] = static_cast<uint8_t>(std::stoi(hex.substr(2 * k, 2), nullptr, 16));
            RawParams params{
                {"kind", RawParam::ofString(v.at("params").at("kind").get<std::string>())}};
            RunInputs ri;
            ri["in"] = ropeOf(st, key);
            const int n = 200;
            auto t0 = Clock::now();
            for (int k = 0; k < n; ++k) (void)runOp(st, *op, params, ri);
            double us = msSince(t0) * 1000.0 / n;
            std::string name = v.at("name");
            cases.push_back({{"case", name}, {"bytes", key.size()}, {"meanUs", us}, {"runs", n}});
            std::printf("%-70.70s %5zu B  %7.1f us\n", name.c_str(), key.size(), us);
        }
    } else {
        std::printf("Read PQ key's vectors not found under %s\n", opsDir.c_str());
    }
    cases.push_back(timeSample(st, "png", makePng(100'000)));
    cases.push_back(timeSample(st, "zip", makeZip(10'000)));

    const OpSpec* reader = findOp("parse.format.read");
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: only read here, on the runner's thread
#endif
    const char* files = std::getenv("BM_BENCH_FORMAT_FILES");
#ifdef _MSC_VER
#pragma warning(pop)
#endif
    if (reader && files) {
        std::vector<std::filesystem::path> found;
        for (const auto& e : std::filesystem::directory_iterator(files))
            if (e.is_regular_file()) found.push_back(e.path());
        std::sort(found.begin(), found.end());
        for (const auto& file : found) {
            std::vector<uint8_t> bytes;
            {
                std::ifstream f(file, std::ios::binary);
                bytes.assign(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
            }
            RawParams params{{"format", RawParam::ofString("detected")}};
            RunInputs ri;
            ri["in"] = ropeOf(st, bytes);
            auto t0 = Clock::now();
            (void)runOp(st, *reader, params, ri);
            double ms = msSince(t0);
            std::string name = file.filename().string();
            cases.push_back(
                {{"case", "Read format, " + name}, {"bytes", bytes.size()}, {"ms", ms}});
            std::printf("Read format %-20s %11zu B  %9.2f ms\n", name.c_str(), bytes.size(), ms);
        }
    }

    std::ofstream out(path, std::ios::binary);
    out << json{{"cases", cases}}.dump(1) << "\n";
}

} // namespace bineye::bitsmixer::test

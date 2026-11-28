#include "check.h"
#include "detect/catalog.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstring>
#include <filesystem>
#include <iterator>
#include <random>
#include <span>
#include <sstream>

namespace bineye::bitsmixer::test {
namespace {
using namespace bineye::detect;

Source memory(std::span<const uint8_t> bytes, bool complete = true) {
    return {bytes.size(), bytes.data(),
            [](const void* p, uint64_t at, size_t n, uint8_t* out) {
                std::memcpy(out, static_cast<const uint8_t*>(p) + at, n);
                return n;
            },
            complete};
}

using Bytes = std::vector<uint8_t>;

struct Ends {
    static constexpr uint64_t length = uint64_t{2} << 30;
    Bytes head, tail;

    Source source() const {
        return {length, this, [](const void* context, uint64_t at, size_t n, uint8_t* out) {
                    const auto& e = *static_cast<const Ends*>(context);
                    const auto tailAt = length - e.tail.size();
                    if (at < e.head.size() && n <= e.head.size() - at)
                        std::memcpy(out, e.head.data() + at, n);
                    else if (at >= tailAt && n <= length - at)
                        std::memcpy(out, e.tail.data() + at - tailAt, n);
                    else
                        std::memset(out, 0, n);
                    return n;
                }};
    }
};

Ends worstCase() {
    std::mt19937 random(1203791);
    Ends e{Bytes(1 << 20), Bytes(1 << 20)};
    for (auto* bytes : {&e.head, &e.tail})
        for (auto& b : *bytes) b = static_cast<uint8_t>(random());
    return e;
}

std::string idsOf(const Result& result) {
    std::string ids;
    for (const auto& match : result.matches) {
        if (!ids.empty()) ids += ',';
        ids += match.id;
    }
    return ids;
}

std::string decoy(uint32_t seed, uint8_t first) {
    char word[19];
    std::snprintf(word, sizeof word, "%02X%08XFFFFFFFF", static_cast<unsigned>(first), seed);
    return word;
}

void measure(const char* name, const Source& s) {
    using Clock = std::chrono::steady_clock;
    Work work;
    auto result = detect::detect(s, &work);
    std::vector<double> times;
    for (size_t i = 0; i < 2000; ++i) {
        auto start = Clock::now();
        result = detect::detect(s);
        times.push_back(std::chrono::duration<double, std::micro>(Clock::now() - start).count());
    }
    std::sort(times.begin(), times.end());
    std::printf("%s\t%.3f\t%.3f\t%llu\t%llu\t%llu\t%s\n", name, times[999], times[1979],
                static_cast<unsigned long long>(work.bytesRead),
                static_cast<unsigned long long>(work.comparisons),
                static_cast<unsigned long long>(work.confirmations), idsOf(result).c_str());
}

Bytes read(const std::filesystem::path& path) {
    std::ifstream in(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
}
} // namespace

void runFormatTests(Tally& t) {
    const Ends e = worstCase();
    const Source worst = e.source();
    Work normal;
    const auto result = detect::detect(worst, &normal);
    t.check(result.matches.empty(), "random ends of a 2 GiB value have no match");
    t.check(normal.bytesRead == 32775 + detail::kMaxTail &&
                normal.comparisons >= 1024 + detail::kMaxTail && normal.confirmations == 0,
            "the sparse worst case reads the head and tail once");
    std::printf("formats: 2 GiB random ends: %llu bytes, %llu comparisons, %llu confirmations\n",
                static_cast<unsigned long long>(normal.bytesRead),
                static_cast<unsigned long long>(normal.comparisons),
                static_cast<unsigned long long>(normal.confirmations));

    auto base = detail::catalog();
    std::vector<detail::Entry> extra(base.begin(), base.end());
    std::vector<std::string> names, signatures;
    names.reserve(1000);
    signatures.reserve(1000);
    for (uint32_t i = 0; i < 1000; ++i) {
        names.push_back("decoy-" + std::to_string(i));
        uint8_t initial = i % 5 == 0 ? e.head[0] : i % 5 == 1 ? e.tail[e.tail.size() - 512] : 0x6B;
        signatures.push_back(decoy(i, initial));
        std::string_view pattern = signatures.back();
        detail::Rule rule;
        switch (i % 5) {
        case 0:
            rule = {detail::head(0, pattern)};
            break;
        case 1:
            rule = {detail::tail(512, pattern)};
            break;
        case 2:
            rule = {detail::inHead(0, 1024, pattern)};
            break;
        case 3:
            rule = {detail::inTail(detail::kMaxTail, 0, pattern)};
            break;
        case 4:
            rule = {detail::head(0, "4D5A"), detail::indirect(60, 0, pattern)};
            break;
        }
        extra.push_back({names.back(), "Decoy", Family::Disk, Strength::Strong, "Test", {rule}});
    }
    Work expanded;
    const auto grown = detail::detectWith(extra, worst, &expanded);
    t.check(grown == result && expanded == normal,
            "1,000 absent signatures leave the result and counters identical");

    Bytes overlap(33000, 0x41);
    Work small;
    detect::detect(memory(overlap), &small);
    t.check(small.bytesRead == overlap.size(), "overlapping bookends are read once");
    const detail::Entry budget{"probe",
                               "Budget probe",
                               Family::Disk,
                               Strength::Strong,
                               "Test",
                               {{detail::head(0, "41")}},
                               4,
                               [](detail::Reader& in, detail::Evidence&, detail::Profile,
                                  std::vector<detail::Refinement>&) {
                                   uint8_t b[5];
                                   return !in.read(100, 5, b) && in.read(100, 4, b) &&
                                                  !in.read(104, 1, b)
                                              ? detail::Verdict::Pass
                                              : detail::Verdict::Reject;
                               }};
    Work bounded;
    const auto probe = detail::detectWith(std::span(&budget, 1), memory(overlap), &bounded);
    t.check(idsOf(probe) == "probe" && bounded.bytesRead == 5 && bounded.confirmations == 1,
            "confirmation data beyond the shared windows is charged to its declared budget");
    const auto pdf = std::array<uint8_t, 8>{'%', 'P', 'D', 'F', '-', '1', '.', '7'};
    std::copy(pdf.begin(), pdf.end(), overlap.begin() + 17);
    const auto prefix = detect::detect(memory(overlap, false));
    t.check(!prefix.complete && idsOf(prefix) == "pdf", "a prefix gives head evidence");

    std::mt19937 random(44171);
    size_t trials = 0, weak = 0, stronger = 0;
    for (size_t size : {0u, 1u, 2u, 8u, 32u, 512u, 4096u, 97999u}) {
        Bytes input(size);
        for (size_t k = 0; k < 1024; ++k) {
            for (auto& b : input) b = static_cast<uint8_t>(random());
            ++trials;
            for (const auto& m : detect::detect(memory(input)).matches) {
                if (m.strength == Strength::Weak)
                    ++weak;
                else
                    ++stronger;
            }
        }
    }
    t.check(stronger == 0, "random inputs give only weak matches");
    std::printf("formats: %zu random values, %zu weak matches, %zu stronger\n", trials, weak,
                stronger);
}

void runFormatCorpus(Tally& t, const std::string& manifest, bool timed) {
    auto path = std::filesystem::path(std::u8string(manifest.begin(), manifest.end()));
    std::ifstream in(path);
    if (!t.check(static_cast<bool>(in), "open detection corpus")) return;
    if (timed) {
        const auto e = worstCase();
        std::printf("sample\tmedian_us\tp99_us\tbytes\tcomparisons\tconfirmations\tids\n");
        measure("2 GiB random ends", e.source());
    }
    size_t samples = 0, cuts = 0;
    for (std::string line; std::getline(in, line);) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty() || line[0] == '#') continue;
        std::istringstream fields(line);
        std::string name, expected, timing;
        std::getline(fields, name, '\t');
        std::getline(fields, expected, '\t');
        if (expected == "-") expected.clear();
        std::getline(fields, timing, '\t');
        auto bytes = read(path.parent_path() /
                          std::filesystem::path(std::u8string(name.begin(), name.end())));
        auto result = detect::detect(memory(bytes));
        auto got = idsOf(result);
        t.check(got == expected, name + ": expected [" + expected + "], got [" + got + "]");
        ++samples;
        if (timed && timing == "time") measure(name.c_str(), memory(bytes));
        for (const auto& m : result.matches) {
            for (size_t i = 0; i < m.length; ++i) {
                const auto cut = std::span(bytes).first(static_cast<size_t>(m.offset + i));
                const auto truncated = detect::detect(memory(cut));
                t.check(std::ranges::none_of(truncated.matches,
                                             [&](const Match& x) { return x.id == m.id; }),
                        name + ": " + m.id + " signature cut at byte " + std::to_string(i));
                ++cuts;
            }
        }
    }
    t.check(samples > 0, "detection corpus contains samples");
    std::printf("formats: %zu corpus values, %zu signature truncations\n", samples, cuts);
}
} // namespace bineye::bitsmixer::test

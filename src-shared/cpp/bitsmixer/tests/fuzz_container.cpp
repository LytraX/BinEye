// The document container's reader under libFuzzer + AddressSanitizer (engine/container.h, 7.3 of
// bitsmixer-sources.md). The fuzzer's first byte picks how its bytes become a file:
// - 0: patches (offset, byte) to a valid container this target builds once, so the mutations
//   start from a real structure (no seed files needed);
// - 1: the bytes themselves, as the file;
// - 2: the valid container with the bytes appended, a torn tail.
// The file is opened read-only, its manifest and every entry's head read; then opened writable,
// which cuts a torn tail off, and saved once. The rules: no crash, no leak, no hang, and no
// exception that isn't a ContainerError.
#include "engine/container.h"
#include "core/platform.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

using namespace bineye;
using namespace bineye::bitsmixer;
using namespace bineye::bitsmixer::doc;

namespace {

std::string tempPath() {
    static const std::string p =
        plat::tempDir() + "/bm-fuzz-container-" + std::to_string(plat::processId()) + ".bin";
    return p;
}

ContainerLimits limits() {
    ContainerLimits l;
    l.maxDirectory = 1u << 20;
    l.maxEntries = 1000;
    l.maxManifest = 1u << 20;
    l.maxCandidates = 8;
    return l;
}

std::vector<uint8_t> readFile(const plat::File& f) {
    std::vector<uint8_t> b(static_cast<size_t>(plat::fileLength(f)));
    if (!b.empty()) plat::readAt(f, 0, b.data(), b.size());
    return b;
}

NewEntry bytesEntry(const std::string& name, std::vector<uint8_t> bytes,
                    std::optional<MaskKey> mask) {
    auto held = std::make_shared<std::vector<uint8_t>>(std::move(bytes));
    NewEntry e;
    e.name = name;
    e.size = held->size();
    e.mask = mask;
    e.read = [held](uint64_t off, uint8_t* p, size_t n) {
        std::memcpy(p, held->data() + off, n);
        return true;
    };
    return e;
}

// A valid container of two saves: a masked source, a plain entry, two manifests
const std::vector<uint8_t>& base() {
    static const std::vector<uint8_t> b = [] {
        plat::File f = plat::openFile(tempPath(), plat::OpenMode::Create);
        auto c = Container::create(f, nullptr, limits());
        SaveSpec s;
        s.manifest = R"({"tool":"bitsmixer","version":1,"sheets":[]})";
        s.dosStamp = 0x5B731000;
        s.add.push_back(bytesEntry("sources/a/1.bin", std::vector<uint8_t>(300, 7), MaskKey{1, 2}));
        s.add.push_back(bytesEntry("notes.txt", {'h', 'i'}, std::nullopt));
        c->save(s);
        s.add.clear();
        s.manifest = R"({"tool":"bitsmixer","version":1,"sheets":[{"id":"x"}]})";
        c->save(s);
        c.reset();
        auto out = readFile(f);
        plat::closeFile(f);
        return out;
    }();
    return b;
}

void exercise(const plat::File& f, bool writable) {
    try {
        auto c = Container::open(f, nullptr, writable, limits());
        try {
            c->readManifest();
        } catch (const ContainerError&) {
        }
        uint8_t head[64];
        for (auto& e : c->entries()) {
            size_t n = static_cast<size_t>(e.size < 64 ? e.size : 64);
            c->readEntry(e.name, 0, head, n);
            c->readEntry(e.name, e.size, head, 1); // past the end: refused
        }
        (void)c->deadBytes();
        if (writable) {
            SaveSpec s;
            s.manifest = "{}";
            s.dosStamp = 0x5B731000;
            c->save(s);
        }
    } catch (const ContainerError&) {
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    const auto& b = base();
    std::vector<uint8_t> file;
    uint8_t mode = size ? data[0] % 3 : 0;
    const uint8_t* p = size ? data + 1 : data;
    size_t n = size ? size - 1 : 0;
    if (mode == 0) {
        file = b;
        for (size_t i = 0; i + 3 <= n; i += 3) {
            size_t at =
                (static_cast<size_t>(p[i]) | static_cast<size_t>(p[i + 1]) << 8) % file.size();
            file[at] = p[i + 2];
        }
    } else if (mode == 1) {
        file.assign(p, p + n);
    } else {
        file = b;
        file.insert(file.end(), p, p + n);
    }
    // One file for the process, emptied and written again for each input: creating a file per
    // input ran at about 150 inputs a second on Windows (its antivirus scans each new file)
    static plat::File f = plat::openFile(tempPath(), plat::OpenMode::CreateTempDeleteOnClose);
    if (!f.ok() || !plat::truncateFile(f, 0)) std::abort();
    if (!file.empty() && !plat::writeAt(f, 0, file.data(), file.size())) std::abort();
    exercise(f, false);
    exercise(f, true);
    return 0;
}

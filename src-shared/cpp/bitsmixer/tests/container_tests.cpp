// The document container (engine/container.h, DOCUMENT.md): round trips, appended saves, a torn
// save at several points (the last committed state comes back), compaction, unknown entries kept,
// masking, and hostile containers, each refused with its code and never a crash. Every case
// writes one report line (its result: the error code, or the BLAKE3 of the file's bytes), which
// compare-reports.mjs compares between the native and the WebAssembly runs: the bytes written
// must be the same on both (the tests fix the time stamp and the masks).
#include "check.h"
#include "engine/container.h"
#include "core/crc32.h"
#include "core/rope.h"
#include "session/session.h"

#include <blake3.h>
#include <nlohmann/json.hpp>

#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;
using namespace bineye::bitsmixer::doc;

namespace {

constexpr uint32_t kStamp = (46u << 25 | 11u << 21 | 19u << 16) | (12u << 11 | 0u << 5 | 0u);

std::string g_root;
std::ofstream* g_report = nullptr;
int g_counter = 0;

std::string tmpPath(const std::string& name) {
    return g_root + "/bm-container-" + std::to_string(plat::processId()) + "-" +
           std::to_string(++g_counter) + "-" + name;
}

std::vector<uint8_t> readAll(const std::string& path) {
    std::ifstream f(path, std::ios::binary);
    return std::vector<uint8_t>((std::istreambuf_iterator<char>(f)),
                                std::istreambuf_iterator<char>());
}

void writeAll(const std::string& path, const std::vector<uint8_t>& b) {
    std::ofstream f(path, std::ios::binary | std::ios::trunc);
    f.write(reinterpret_cast<const char*>(b.data()), static_cast<std::streamsize>(b.size()));
}

std::string blake3Hex(const uint8_t* p, size_t n) {
    blake3_hasher h;
    blake3_hasher_init(&h);
    blake3_hasher_update(&h, p, n);
    uint8_t out[32];
    blake3_hasher_finalize(&h, out, 32);
    static const char* hx = "0123456789abcdef";
    std::string s;
    for (uint8_t b : out) {
        s.push_back(hx[b >> 4]);
        s.push_back(hx[b & 15]);
    }
    return s;
}

void report(const std::string& group, const std::string& name, const json& result) {
    if (g_report && g_report->is_open()) {
        *g_report
            << json{{"op", "container"}, {"file", group}, {"case", name}, {"result", result}}.dump()
            << "\n";
    }
}

json fileResult(const std::string& path) {
    auto b = readAll(path);
    return json{{"size", b.size()}, {"blake3", blake3Hex(b.data(), b.size())}};
}

struct Opened {
    std::shared_ptr<FileSource> file;
    std::shared_ptr<Container> c;
};

Opened openAt(const std::string& path, bool writable, const ContainerLimits& limits = {},
              OpenInfo* info = nullptr) {
    Opened o;
    o.file = FileSource::adopt(
        plat::openFile(path, writable ? plat::OpenMode::ReadWrite : plat::OpenMode::Read));
    if (!o.file) throw ContainerError("ioError", "the test couldn't open " + path);
    o.c = Container::open(o.file->file(), o.file, writable, limits, info);
    return o;
}

Opened createAt(const std::string& path) {
    Opened o;
    o.file = FileSource::adopt(plat::openFile(path, plat::OpenMode::Create));
    o.c = Container::create(o.file->file(), o.file);
    return o;
}

// `from`'s live entries in another container, in one step
std::shared_ptr<Container> compacted(const std::shared_ptr<Container>& from,
                                     const std::shared_ptr<FileSource>& to, const SaveSpec& spec,
                                     SaveResult* result = nullptr) {
    return Compaction(from, to->file(), to, spec).step(UINT64_MAX, result);
}

NewEntry bytesEntry(const std::string& name, std::shared_ptr<std::vector<uint8_t>> b,
                    std::optional<MaskKey> mask = std::nullopt) {
    NewEntry e;
    e.name = name;
    e.size = b->size();
    e.mask = mask;
    e.read = [b](uint64_t off, uint8_t* p, size_t n) {
        std::memcpy(p, b->data() + off, n);
        return true;
    };
    return e;
}

std::shared_ptr<std::vector<uint8_t>> pattern(size_t n, uint32_t seed) {
    auto b = std::make_shared<std::vector<uint8_t>>(n);
    uint32_t x = seed * 2654435761u + 1;
    for (size_t i = 0; i < n; ++i) {
        x = x * 1664525u + 1013904223u;
        (*b)[i] = static_cast<uint8_t>(x >> 24);
    }
    return b;
}

const MaskKey kKeyA{0x0123456789abcdefull, 0xfedcba9876543210ull};
const MaskKey kKeyB{0x1111111111111111ull, 0x2222222222222222ull};

std::vector<uint8_t> entryBytes(const Container& c, const std::string& name) {
    auto e = c.find(name);
    std::vector<uint8_t> b(e ? static_cast<size_t>(e->size) : 0);
    if (e && !b.empty()) c.readEntry(name, 0, b.data(), b.size());
    return b;
}

// Runs `f`; the ContainerError's code it threw ("" if none)
std::string codeOf(const std::function<void()>& f) {
    try {
        f();
    } catch (const ContainerError& e) {
        return e.code();
    }
    return "";
}

uint32_t rd32(const uint8_t* p) {
    return uint32_t(p[0]) | uint32_t(p[1]) << 8 | uint32_t(p[2]) << 16 | uint32_t(p[3]) << 24;
}
void wr32(uint8_t* p, uint32_t v) {
    for (int k = 0; k < 4; ++k) p[k] = static_cast<uint8_t>(v >> (8 * k));
}
void wr64(uint8_t* p, uint64_t v) {
    for (int k = 0; k < 8; ++k) p[k] = static_cast<uint8_t>(v >> (8 * k));
}

// Positions of a signature in the bytes
std::vector<size_t> findSig(const std::vector<uint8_t>& b, uint32_t sig) {
    std::vector<size_t> out;
    for (size_t i = 0; i + 4 <= b.size(); ++i) {
        if (rd32(b.data() + i) == sig) out.push_back(i);
    }
    return out;
}

// The directory entry of `name` in a file's last directory
size_t centralOf(const std::vector<uint8_t>& b, const std::string& name) {
    size_t found = std::string::npos;
    for (size_t at : findSig(b, 0x02014b50)) {
        uint16_t n = static_cast<uint16_t>(b[at + 28] | b[at + 29] << 8);
        if (at + 46 + n <= b.size() &&
            std::string(reinterpret_cast<const char*>(b.data() + at + 46), n) == name)
            found = at;
    }
    return found;
}

// A three-entry container: a masked source, a plain unknown entry, the manifest
std::string makeBasic(const std::string& name) {
    std::string path = tmpPath(name);
    auto o = createAt(path);
    SaveSpec s;
    s.manifest = R"({"tool":"bitsmixer","version":1,"sheets":[]})";
    s.dosStamp = kStamp;
    s.add.push_back(bytesEntry("sources/src-a/1.bin", pattern(300000, 1), kKeyA));
    s.add.push_back(bytesEntry("notes/readme.txt", std::make_shared<std::vector<uint8_t>>(
                                                       std::vector<uint8_t>{'h', 'i', '\n'})));
    s.add.push_back(bytesEntry("notes/readme.tx2",
                               std::make_shared<std::vector<uint8_t>>(std::vector<uint8_t>{'2'})));
    o.c->save(s);
    return path;
}

// The same XML embedded in two documents: what the second asks for is found by its inputs'
// contents, so a value that reads the first's container must not be given once that was let go of
void valuesOfClosedDocuments(Tally& t, const std::string& spillRoot,
                             const std::function<std::string(const std::string&)>& keep) {
    // Long enough that a record reads its text in the entry instead of copying it
    std::string xml = "<catalog>";
    for (int k = 0; k < 400; ++k)
        xml += "<book><title>Book " + std::to_string(k) + "</title></book>";
    xml += "</catalog>";
    enum class Closing { KeptThenClosed, Kept, Closed, Open };
    const std::pair<Closing, const char*> cases[] = {
        {Closing::KeptThenClosed, "let go of, then closed"},
        {Closing::Kept, "let go of"},
        {Closing::Closed, "closed"},
        {Closing::Open, "still open"},
    };
    for (const auto& [closing, what] : cases) {
        SessionConfig sc;
        sc.store.memoryBudget = 64u << 20;
        sc.store.spillRoot = spillRoot;
        sc.sliced = true;
        Session s(sc);
        uint64_t rid = 0;
        auto make = [&](const std::string& doc, const std::string& file) {
            const std::string path = keep(tmpPath(doc + ".bitsmixer.bineye"));
            s.addFile(file, FileSource::adopt(plat::openFile(path, plat::OpenMode::Create)), file,
                      true);
            s.command({{"cmd", "docCreate"}, {"doc", doc}, {"file", file}});
            s.command(
                {{"cmd", "docSave"},
                 {"doc", doc},
                 {"manifest", "{}"},
                 {"add", json::array({{{"name", "sources/s/1.bin"}, {"from", {{"text", xml}}}}})}});
        };
        auto result = [&](const std::string& doc) {
            json graph = json::parse(R"({"nodes":{
                "in":{"type":"input"},
                "xml":{"type":"op","op":"parse.xml.parse"},
                "query":{"type":"op","op":"record.path.query",
                         "params":{"expression":"/catalog/book[2]/title"}}},
                "wires":[{"from":"in.out","to":"xml.in"},{"from":"xml.out","to":"query.in"}]})");
            graph["nodes"]["in"]["value"] = {
                {"entry", {{"doc", doc}, {"name", "sources/s/1.bin"}}}};
            s.command({{"cmd", "load"}, {"graph", graph}});
            Request rq;
            rq.node = "query";
            rq.length = 1u << 20;
            s.request(++rid, rq, 0);
            for (int k = 0; k < 5000; ++k) {
                for (auto& c : s.takeCompletions()) {
                    if (c.rid != rid) continue;
                    if (c.outcome != Ticket::Outcome::Value) return c.status.errorKey;
                    std::string got(static_cast<size_t>(c.window.size()), '\0');
                    try {
                        c.window.read(0, got.size(), reinterpret_cast<uint8_t*>(got.data()));
                    } catch (const std::exception&) {
                        return std::string("(unreadable)");
                    }
                    return got;
                }
                s.pump(16);
            }
            return std::string("(no answer)");
        };
        const std::string name = std::string("the same entry in a document ") + what;
        make("first", "f1");
        const std::string first = result("first");
        t.check(first.find(xml) != std::string::npos, name + ": the first's value");
        if (closing == Closing::KeptThenClosed || closing == Closing::Kept) {
            s.command({{"cmd", "docClose"}, {"doc", "first"}, {"keep", true}});
            s.removeFile("f1");
        }
        if (closing == Closing::KeptThenClosed || closing == Closing::Closed)
            s.command({{"cmd", "docClose"}, {"doc", "first"}});
        if (closing == Closing::Closed) s.removeFile("f1");
        make("second", "f2");
        const std::string second = result("second");
        t.check(second == first,
                name + ": the second's value is the same (" + second.substr(0, 40) + ")");
    }
}

// A document let go of just as a run reads its entry, then opened again under the same id: the
// request that waited is told, and the next one gets the value. Closed for good (what the app does
// when it closes a document), the run reads on and the request has its value
void documentClosedDuringRun(Tally& t, const std::string& spillRoot,
                             const std::function<std::string(const std::string&)>& keep,
                             bool letGo) {
    SessionConfig sc;
    sc.store.memoryBudget = 64u << 20;
    sc.store.spillRoot = spillRoot;
    sc.sliced = true;
    Session s(sc);
    const std::string path = keep(tmpPath("reopened.bitsmixer.bineye"));
    s.addFile("f1", FileSource::adopt(plat::openFile(path, plat::OpenMode::Create)), "f1", true);
    s.command({{"cmd", "docCreate"}, {"doc", "d"}, {"file", "f1"}});
    s.command({{"cmd", "docSave"},
               {"doc", "d"},
               {"manifest", "{}"},
               {"add", json::array({{{"name", "sources/s/1.bin"}, {"from", {{"text", "abc"}}}}})}});
    json graph = json::parse(R"({"nodes":{"in":{"type":"input"},
        "rev":{"type":"op","op":"bytes.order.reverse"}},
        "wires":[{"from":"in.out","to":"rev.in"}]})");
    graph["nodes"]["in"]["value"] = {{"entry", {{"doc", "d"}, {"name", "sources/s/1.bin"}}}};
    s.command({{"cmd", "load"}, {"graph", graph}});
    auto open = [&](const std::string& file) {
        s.addFile(file, FileSource::adopt(plat::openFile(path, plat::OpenMode::ReadWrite)), file,
                  true);
        s.command({{"cmd", "docOpen"}, {"doc", "d"}, {"file", file}});
    };
    uint64_t rid = 0;
    auto result = [&]() -> std::string {
        Request rq;
        rq.node = "rev";
        s.request(++rid, rq, 0);
        for (int k = 0; k < 1000; ++k) {
            for (auto& c : s.takeCompletions()) {
                if (c.rid != rid) continue;
                if (c.outcome != Ticket::Outcome::Value) return c.status.errorKey;
                std::string got(static_cast<size_t>(c.window.size()), '\0');
                c.window.read(0, got.size(), reinterpret_cast<uint8_t*>(got.data()));
                return got;
            }
            s.pump(16);
        }
        return "(no answer)";
    };
    EvaluatorHooks hooks;
    hooks.sliceStart = [&](const std::vector<NodeId>&) {
        s.command({{"cmd", "docClose"}, {"doc", "d"}, {"keep", letGo}});
        s.removeFile("f1");
    };
    s.evaluator().setHooks(hooks);
    const std::string during = result();
    if (!letGo) {
        t.check(during == "cba",
                "a document closed for good as a run reads it: its value: " + during);
        return;
    }
    t.check(during == "engine.errors.ioError",
            "a document closed as a run reads it: the request is told: " + during);
    s.evaluator().setHooks({});
    open("f2");
    const std::string again = result();
    t.check(again == "cba", "opened again: the value: " + again);
}

// A masked entry written into a file in steps, a save having put it into another container
// meanwhile
void exportedEntry(Tally& t, const std::string& spillRoot,
                   const std::function<std::string(const std::string&)>& keep) {
    SessionConfig sc;
    sc.store.memoryBudget = 64u << 20;
    sc.store.spillRoot = spillRoot;
    sc.sliced = true; // the WebAssembly runner has no threads
    Session s(sc);
    const std::string entry = "sources/src-1/1.bin";
    const std::string out = keep(tmpPath("exported.bin"));
    std::vector<uint8_t> value((2u << 20) + 77);
    for (size_t k = 0; k < value.size(); ++k) value[k] = static_cast<uint8_t>(k * 7 + (k >> 8));
    const std::string from = keep(tmpPath("export-from.bin"));
    writeAll(from, value);
    auto add = [&](const std::string& id, const std::string& path, plat::OpenMode mode) {
        s.addFile(id, FileSource::adopt(plat::openFile(path, mode)), id, true);
    };
    add("from", from, plat::OpenMode::Read);
    add("fa", keep(tmpPath("export-a.bitsmixer.bineye")), plat::OpenMode::Create);
    add("fb", keep(tmpPath("export-b.bitsmixer.bineye")), plat::OpenMode::Create);
    s.command({{"cmd", "docCreate"}, {"doc", "a"}, {"file", "fa"}});
    s.command({{"cmd", "docSave"},
               {"doc", "a"},
               {"manifest", "{}"},
               {"add", json::array({{{"name", entry},
                                     {"from", {{"file", "from"}}},
                                     {"mask", maskKeyHex(kKeyA)}}})}});
    s.command(
        {{"cmd", "docCompact"}, {"doc", "a"}, {"into", "b"}, {"file", "fb"}, {"manifest", "{}"}});
    auto exported = [&](const std::string& doc, const json& more) {
        json cmd{{"cmd", "docExport"},
                 {"doc", doc},
                 {"entry", entry},
                 {"mask", maskKeyHex(kKeyA)},
                 {"file", "out"}};
        cmd.update(more);
        return s.command(cmd);
    };
    auto refused = [&](const json& more) {
        try {
            exported("a", more);
        } catch (const FormError&) {
            return true;
        }
        return false;
    };
    // What the file held goes: it was longer
    writeAll(out, std::vector<uint8_t>(value.size() + 5, 1));
    add("out", out, plat::OpenMode::ReadWrite);
    std::string steps;
    json r = exported("a", {{"step", 1u << 20}});
    for (; r["more"] == true && steps.size() < 100;
         r = exported("b", {{"at", r["written"]}, {"step", 1u << 20}}))
        steps += std::to_string(r["written"].get<uint64_t>()) + " ";
    t.check(steps == "1048576 2097152 " && r["written"] == value.size(),
            "docExport: a step writes at most what it's told, and says how far it is: " + steps);
    t.check(refused({{"at", value.size() + 1}}) && refused({{"at", -1}}) && refused({{"step", 0u}}),
            "docExport: a step that no answer gave is refused");
    s.removeFile("out");
    t.check(readAll(out) == value, "docExport: the steps make the whole value, unmasked");
    writeAll(out, {});
    add("out", out, plat::OpenMode::ReadWrite);
    t.check(refused({{"at", 1u}}), "docExport: a step past the file's end is refused");
    t.check(exported("a", json::object())["more"] == false, "docExport: with no step, all at once");
    s.removeFile("out");
    t.check(readAll(out) == value, "docExport: and the same bytes");
}

// A byte changed in a file that a released version wrote: which entries docCheck finds damaged, and
// that every way the entry is written on keeps it so
void damagedEntries(Tally& t, const std::string& spillRoot, const std::string& opsDir,
                    const std::function<std::string(const std::string&)>& keep) {
    const std::vector<uint8_t> released = readAll(
        opsDir + "/../typescript/format/__fixtures__/4.3.0/embedded-values.bitsmixer.bineye");
    const std::string text = "sources/src-1/1.bin", list = "sources/src-2/1.bin",
                      picture = "sources/src-3/1.bin", empty = "sources/src-4/1.bin",
                      note = "notes/readme.txt";
    const std::string path = keep(tmpPath("damaged.bitsmixer.bineye"));
    const std::string next = keep(tmpPath("damaged-next.bitsmixer.bineye"));
    SessionConfig sc;
    sc.store.memoryBudget = 64u << 20;
    sc.store.spillRoot = spillRoot;
    sc.sliced = true; // the WebAssembly runner has no threads
    Session s(sc);
    int files = 0;
    auto addFile = [&](const std::string& at, plat::OpenMode mode) {
        const std::string id = "f" + std::to_string(++files);
        s.addFile(id, FileSource::adopt(plat::openFile(at, mode)), id, true);
        return id;
    };
    struct At {
        std::string entry;
        uint64_t byte;
    };
    // The released file with these bytes of its entries changed, open as `d`
    auto open = [&](const std::vector<At>& changed) {
        auto bytes = released;
        writeAll(path, bytes);
        {
            auto o = openAt(path, false);
            for (const auto& [entry, byte] : changed)
                bytes[static_cast<size_t>(o.c->find(entry)->data + byte)] ^= 1;
        }
        writeAll(path, bytes);
        s.command({{"cmd", "docOpen"},
                   {"doc", "d"},
                   {"file", addFile(path, plat::OpenMode::ReadWrite)},
                   {"writable", true}});
    };
    // Its files too, so that they can be written again
    auto close = [&](const std::vector<std::string>& docs) {
        for (const auto& doc : docs) s.command({{"cmd", "docClose"}, {"doc", doc}});
        for (; files > 0; --files) s.removeFile("f" + std::to_string(files));
    };
    // "right", "damaged" or the error's code, in steps of `step` bytes
    auto checked = [&](const std::string& doc, const std::string& entry, uint64_t step) {
        json cmd{{"cmd", "docCheck"}, {"doc", doc}, {"entry", entry}, {"step", step}};
        try {
            for (;;) {
                const json r = s.command(cmd);
                if (r["more"] != true)
                    return std::string(r["damaged"] == true ? "damaged" : "right");
                cmd["at"] = r["at"];
                cmd["crc"] = r["crc"];
            }
        } catch (const ContainerError& e) {
            return e.code();
        } catch (const FormError&) {
            return std::string("form");
        }
    };
    auto all = [&](const std::string& doc, uint64_t step = 1u << 20) {
        return checked(doc, text, step) + " " + checked(doc, list, step) + " " +
               checked(doc, picture, step) + " " + checked(doc, empty, step);
    };
    auto same = [&](const std::string& got, const std::string& want, const std::string& what) {
        t.check(got == want, "damaged: " + what + ": " + got);
    };

    open({});
    same(all("d"), "right right right right", "a file as it was written");
    same(checked("d", note, 1u << 20), "entryUnreadable", "an entry another tool deflated");
    same(checked("d", "sources/src-9/1.bin", 1), "entryMissing", "an entry that isn't there");
    const uint64_t size = s.command({{"cmd", "docCheck"}, {"doc", "d"}, {"entry", text}})["at"];
    t.check(size == 4319, "damaged: with no step, all of the entry at once");
    auto refused = [&](const json& more) {
        json cmd{{"cmd", "docCheck"}, {"doc", "d"}, {"entry", text}};
        cmd.update(more);
        try {
            s.command(cmd);
        } catch (const FormError&) {
            return true;
        }
        return false;
    };
    t.check(refused({{"at", size + 1}}) && refused({{"at", -1}}) && refused({{"step", 0u}}) &&
                refused({{"crc", 1ull << 32}}) && refused({{"entry", nullptr}}),
            "damaged: a step that no answer gave is refused");
    close({"d"});

    // A masked entry's first and last byte, and a byte that ends a step or begins one
    for (uint64_t byte : {uint64_t(0), uint64_t(511), uint64_t(512), size - 1}) {
        open({{text, byte}});
        const std::string which = "byte " + std::to_string(byte) + " of the text";
        same(all("d"), "damaged right right right", which);
        same(all("d", 512), "damaged right right right", which + ", in steps");
        close({"d"});
    }
    open({{list, 7}, {picture, 40}});
    same(all("d"), "right damaged damaged right", "two of three");

    // A save, a compaction, and a copy into another document write it on: the bytes with their CRC
    s.command({{"cmd", "docSave"},
               {"doc", "d"},
               {"manifest", "{}"},
               {"add", json::array({{{"name", "sources/src-5/1.bin"}, {"from", {{"text", "new"}}}},
                                    {{"name", "sources/src-6/1.bin"},
                                     {"from", {{"doc", "d"}, {"entry", list}}}}})}});
    same(all("d") + " " + checked("d", "sources/src-5/1.bin", 1) + " " +
             checked("d", "sources/src-6/1.bin", 1000),
         "right damaged damaged right right damaged", "after a save, with a new value and a copy");
    json step = s.command({{"cmd", "docCompact"},
                           {"doc", "d"},
                           {"into", "n"},
                           {"file", addFile(next, plat::OpenMode::Create)},
                           {"manifest", "{}"},
                           {"step", 1000u}});
    while (step.value("more", false))
        step = s.command({{"cmd", "docCompactMore"}, {"into", "n"}, {"step", 1000u}});
    same(all("n"), "right damaged damaged right", "after a compaction");
    // Checked on from where the check in the first container was
    const json half =
        s.command({{"cmd", "docCheck"}, {"doc", "d"}, {"entry", list}, {"step", 2000u}});
    const json rest = s.command({{"cmd", "docCheck"},
                                 {"doc", "n"},
                                 {"entry", list},
                                 {"at", half["at"]},
                                 {"crc", half["crc"]}});
    t.check(half["more"] == true && rest["damaged"] == true,
            "damaged: a check goes on in the container the entry was copied into");
    close({"d", "n"});
    s.command({{"cmd", "docOpen"}, {"doc", "r"}, {"file", addFile(next, plat::OpenMode::Read)}});
    same(all("r"), "right damaged damaged right", "and its file opened again");
    close({"r"});
}

} // namespace

void runContainerTests(Tally& t, const std::string& spillRoot, const std::string& opsDir,
                       std::ofstream* reportOut) {
    g_root = spillRoot;
    g_report = reportOut;
    std::vector<std::string> made;
    auto keep = [&](const std::string& p) {
        made.push_back(p);
        return p;
    };

    // ---- the mask and the CRC
    {
        auto b = pattern(1000, 7);
        auto m = *b;
        maskXor(kKeyA, 3, m.data(), m.size());
        t.check(m != *b, "mask: changes the bytes");
        // Any window unmasks alone
        std::vector<uint8_t> w(m.begin() + 101, m.begin() + 517);
        maskXor(kKeyA, 104, w.data(), w.size());
        t.check(std::equal(w.begin(), w.end(), b->begin() + 101), "mask: a window unmasks alone");
        maskXor(kKeyA, 3, m.data(), m.size());
        t.check(m == *b, "mask: the same call unmasks");
        const char* nine = "123456789";
        t.check(crc32Update(0, reinterpret_cast<const uint8_t*>(nine), 9) == 0xCBF43926u,
                "crc32: the check value of 123456789");
        MaskKey k;
        t.check(parseMaskKey(maskKeyHex(kKeyA), k) && k == kKeyA, "mask: its hex round trip");
        uint8_t z[16] = {};
        maskXor(kKeyA, 0, z, 16);
        report("mask", "keystream-16", json{{"hex", blake3Hex(z, 16)}});
    }

    // ---- a round trip
    std::string basic = keep(makeBasic("basic.bitsmixer.bineye"));
    {
        auto o = openAt(basic, false);
        auto es = o.c->entries();
        t.check(es.size() == 5 && es[0].name == kMimetypeEntry,
                "round trip: five entries, mimetype first");
        t.check(o.c->readManifest() == R"({"tool":"bitsmixer","version":1,"sheets":[]})",
                "round trip: the manifest");
        auto raw = entryBytes(*o.c, "sources/src-a/1.bin");
        auto orig = pattern(300000, 1);
        t.check(raw.size() == orig->size() && raw != *orig, "round trip: the source is masked");
        maskXor(kKeyA, 0, raw.data(), raw.size());
        t.check(raw == *orig, "round trip: unmasked, the source's bytes");
        auto e = o.c->find("sources/src-a/1.bin");
        auto stored = entryBytes(*o.c, "sources/src-a/1.bin");
        t.check(e && e->crc == crc32Update(0, stored.data(), stored.size()),
                "round trip: the CRC is the stored bytes'");
        t.check(entryBytes(*o.c, "notes/readme.txt") == std::vector<uint8_t>{'h', 'i', '\n'},
                "round trip: a plain entry");
        auto bytes = readAll(basic);
        const std::string head = "PK\x03\x04";
        t.check(bytes.size() > 38 && std::memcmp(bytes.data(), head.data(), 4) == 0 &&
                    std::string(reinterpret_cast<const char*>(bytes.data() + 38), 30) == kMimetype,
                "round trip: the mimetype at byte 38, as EPUB's");
        t.check(o.c->deadBytes() == 0, "round trip: no dead space");
        report("roundtrip", "basic", fileResult(basic));
    }

    // ---- appended saves: a one-entry edit writes only a manifest and a directory
    std::string appended = keep(tmpPath("append.bitsmixer.bineye"));
    std::filesystem::copy_file(basic, appended);
    {
        auto o = openAt(appended, true);
        auto before = o.c->entries();
        uint64_t size0 = o.c->fileSize();
        SaveSpec s;
        s.manifest = R"({"tool":"bitsmixer","version":1,"sheets":[{"id":"s1"}]})";
        s.dosStamp = kStamp;
        auto r = o.c->save(s);
        t.check(r.written < 1024, "append: a manifest edit writes under 1 KB (" +
                                      std::to_string(r.written) + " bytes)");
        t.check(o.c->fileSize() == size0 + r.written, "append: the file grows by what it wrote");
        auto after = o.c->entries();
        bool same = true;
        for (auto& e : before) {
            if (e.name == kManifestEntry) continue;
            auto f = o.c->find(e.name);
            same = same && f && f->header == e.header && f->crc == e.crc;
        }
        t.check(same && after.size() == before.size(), "append: the entries stay where they were");
        t.check(o.c->deadBytes() > 0, "append: the old manifest and directory are dead space");
        // A new source, and one dropped
        SaveSpec s2;
        s2.manifest = R"({"tool":"bitsmixer","version":1,"sheets":[{"id":"s2"}]})";
        s2.dosStamp = kStamp;
        s2.add.push_back(bytesEntry("sources/src-b/1.bin", pattern(5000, 2), kKeyB));
        s2.drop.insert("sources/src-a/1.bin");
        auto r2 = o.c->save(s2);
        t.check(r2.entries.size() == 2 && r2.entries[0].blake3.rfind("blake3:", 0) == 0,
                "append: the new entry's BLAKE3 is given");
        auto orig = pattern(5000, 2);
        t.check(r2.entries[0].blake3 == "blake3:" + blake3Hex(orig->data(), orig->size()),
                "append: its BLAKE3 is of the bytes before masking");
        t.check(!o.c->find("sources/src-a/1.bin") && o.c->find("sources/src-b/1.bin") &&
                    o.c->find("notes/readme.txt"),
                "append: dropped, added, and the unknown entry kept");
    }
    {
        auto o = openAt(appended, false);
        t.check(o.c->readManifest() == R"({"tool":"bitsmixer","version":1,"sheets":[{"id":"s2"}]})",
                "append: reopened, the last manifest");
        report("append", "two-saves", fileResult(appended));
    }

    // ---- an entry given twice: refused with nothing written, by a save and by a compaction
    {
        std::string twice = keep(tmpPath("twice.bitsmixer.bineye"));
        std::filesystem::copy_file(basic, twice);
        std::string into = keep(tmpPath("twice-into.bitsmixer.bineye"));
        const auto before = readAll(twice);
        const auto refused = [&](std::vector<NewEntry> add, const std::string& what) {
            SaveSpec s;
            s.manifest = "{}";
            s.dosStamp = kStamp;
            s.add = std::move(add);
            auto o = openAt(twice, true);
            std::string save = codeOf([&] { o.c->save(s); });
            t.check(save == "duplicateName", "twice: a save refuses " + what + " (" + save + ")");
            t.check(readAll(twice) == before, "twice: a refused save wrote nothing, " + what);
            auto dst = FileSource::adopt(plat::openFile(into, plat::OpenMode::Create));
            std::string compact = codeOf([&] { compacted(o.c, dst, s); });
            t.check(compact == "duplicateName",
                    "twice: a compaction refuses " + what + " (" + compact + ")");
            t.check(readAll(into).empty(), "twice: a refused compaction wrote nothing, " + what);
        };
        auto entry = [](const std::string& name) {
            return bytesEntry(name, pattern(5000, 2), kKeyB);
        };
        refused({entry("sources/src-b/1.bin"), entry("sources/src-b/1.bin")}, "two new entries");
        refused({entry(kManifestEntry)}, "a second manifest");
        // One that is there already is replaced, as before
        SaveSpec s;
        s.manifest = "{}";
        s.dosStamp = kStamp;
        s.add.push_back(entry("sources/src-a/1.bin"));
        openAt(twice, true).c->save(s);
        t.check(openAt(twice, false).c->find("sources/src-a/1.bin").has_value(),
                "twice: an entry given again replaces its old one");
    }

    // ---- a torn save, at several points: the last committed state comes back
    {
        std::string full = keep(tmpPath("torn-full.bitsmixer.bineye"));
        std::filesystem::copy_file(basic, full);
        uint64_t committed;
        {
            auto o = openAt(full, true);
            committed = o.c->fileSize();
            SaveSpec s;
            s.manifest = R"({"tool":"bitsmixer","version":1,"sheets":[{"id":"next"}]})";
            s.dosStamp = kStamp;
            s.add.push_back(bytesEntry("sources/src-c/1.bin", pattern(200000, 3), kKeyB));
            o.c->save(s);
        }
        auto whole = readAll(full);
        uint64_t added = whole.size() - committed;
        std::vector<uint64_t> cuts = {1, 4, 30, 1000, added / 2, added - 23, added - 22, added - 1};
        for (uint64_t k : cuts) {
            std::string p = keep(tmpPath("torn.bitsmixer.bineye"));
            writeAll(p, std::vector<uint8_t>(whole.begin(), whole.begin() + (committed + k)));
            OpenInfo info;
            std::string manifest;
            std::string code = codeOf([&] {
                auto o = openAt(p, true, {}, &info);
                manifest = o.c->readManifest();
            });
            bool ok =
                code.empty() && manifest == R"({"tool":"bitsmixer","version":1,"sheets":[]})" &&
                info.torn == k && info.truncated && std::filesystem::file_size(p) == committed;
            // And a save after it works
            std::string code2 = codeOf([&] {
                auto o = openAt(p, true);
                SaveSpec s;
                s.manifest = "{\"after\":1}";
                s.dosStamp = kStamp;
                o.c->save(s);
            });
            auto o2 = openAt(p, false);
            ok = ok && code2.empty() && o2.c->readManifest() == "{\"after\":1}";
            t.check(ok, "torn: cut " + std::to_string(k) + " bytes into a save");
            report("torn", "cut-" + std::to_string(k), json{{"ok", ok}, {"torn", info.torn}});
        }
        // Junk with an end record's signature in it
        std::string junk = keep(tmpPath("junk.bitsmixer.bineye"));
        auto b = readAll(basic);
        std::vector<uint8_t> tail(5000, 0x41);
        wr32(tail.data() + 100, 0x06054b50);
        wr32(tail.data() + 4000, 0x06054b50);
        b.insert(b.end(), tail.begin(), tail.end());
        writeAll(junk, b);
        OpenInfo info;
        std::string code = codeOf([&] { openAt(junk, false, {}, &info); });
        t.check(code.empty() && info.torn == 5000 && info.candidates == 3 && !info.truncated,
                "torn: junk with end-record signatures; a read-only open leaves it");
        report("torn", "junk-signatures", json{{"code", code}, {"torn", info.torn}});
    }

    // ---- compaction
    {
        std::string dst = keep(tmpPath("compact.bitsmixer.bineye"));
        auto src = openAt(appended, false);
        auto out = FileSource::adopt(plat::openFile(dst, plat::OpenMode::Create));
        SaveSpec s;
        s.manifest = R"({"compacted":true})";
        s.dosStamp = kStamp;
        SaveResult r;
        auto c = compacted(src.c, out, s, &r);
        t.check(c->deadBytes() == 0 && src.c->deadBytes() > 0, "compact: no dead space left");
        bool same = true;
        for (auto& e : src.c->entries()) {
            if (e.name == kManifestEntry) continue;
            same = same && entryBytes(*c, e.name) == entryBytes(*src.c, e.name) &&
                   c->find(e.name)->crc == e.crc;
        }
        t.check(same, "compact: every live entry copied as stored, the unknown one too");
        size_t live = src.c->entries().size();
        c.reset(); // its handle writes, and Windows lets no reader in beside it
        out.reset();
        auto re = openAt(dst, false);
        t.check(re.c->readManifest() == R"({"compacted":true})" && re.c->entries().size() == live,
                "compact: reopened, the same entries and the new manifest");
        // Dropping a source at compaction
        std::string dst2 = keep(tmpPath("compact2.bitsmixer.bineye"));
        auto out2 = FileSource::adopt(plat::openFile(dst2, plat::OpenMode::Create));
        SaveSpec s2 = s;
        s2.drop.insert("sources/src-b/1.bin");
        auto c2 = compacted(src.c, out2, s2);
        t.check(!c2->find("sources/src-b/1.bin") && c2->find("notes/readme.txt"),
                "compact: a dropped source goes, the unknown entry stays");
        report("compact", "appended", fileResult(dst));

        // In steps: the same file, whatever a step's size, and one saved to between two steps
        // gives what it had at the start
        for (uint64_t most : {uint64_t{1000}, uint64_t{4096}, uint64_t{1} << 20}) {
            std::string by = keep(tmpPath("compact-steps.bitsmixer.bineye"));
            std::string own = keep(tmpPath("compact-from.bitsmixer.bineye"));
            std::filesystem::copy_file(appended, own);
            {
                auto from = openAt(own, true);
                auto to = FileSource::adopt(plat::openFile(by, plat::OpenMode::Create));
                Compaction run(from.c, to->file(), to, s);
                uint64_t before = 0;
                int steps = 0;
                bool rises = true;
                std::shared_ptr<Container> whole;
                while (!(whole = run.step(most))) {
                    rises = rises && run.done() == before + most && run.done() < run.total();
                    before = run.done();
                    if (++steps == 1) {
                        SaveSpec less;
                        less.manifest = "{}";
                        less.dosStamp = kStamp;
                        for (auto& e : from.c->entries()) less.drop.insert(e.name);
                        from.c->save(less);
                    }
                }
                t.check(rises && run.done() == run.total() &&
                            steps == static_cast<int>((run.total() - 1) / most),
                        "compact: steps of " + std::to_string(most) + " (" + std::to_string(steps) +
                            " before the last)");
            }
            t.check(readAll(by) == readAll(dst), "compact: in steps, the same bytes");
        }
    }

    // ---- an unknown compressed entry (another tool's), kept as it is by saves and compaction
    {
        std::string p = keep(tmpPath("deflated.bitsmixer.bineye"));
        std::filesystem::copy_file(basic, p);
        auto b = readAll(p);
        size_t cd = centralOf(b, "notes/readme.txt");
        // Method 8 in both headers: the bytes stay as they are, only no longer "plain"
        size_t lh = rd32(b.data() + cd + 42) == 0xFFFFFFFF ? 0 : rd32(b.data() + cd + 42);
        if (!lh) {
            uint16_t n = static_cast<uint16_t>(b[cd + 28] | b[cd + 29] << 8);
            const uint8_t* x = b.data() + cd + 46 + n;
            lh = static_cast<size_t>(rd32(x + 4 + 16));
        }
        b[cd + 10] = 8;
        b[lh + 8] = 8;
        writeAll(p, b);
        {
            auto o = openAt(p, true);
            auto e = o.c->find("notes/readme.txt");
            t.check(e && !e->plain() && e->method == 8, "unknown: a compressed entry opens");
            SaveSpec s;
            s.manifest = "{}";
            s.dosStamp = kStamp;
            o.c->save(s);
            std::string dst = keep(tmpPath("deflated-compact.bitsmixer.bineye"));
            auto out = FileSource::adopt(plat::openFile(dst, plat::OpenMode::Create));
            auto c = compacted(o.c, out, s);
            auto f = c->find("notes/readme.txt");
            t.check(f && f->method == 8 && f->crc == e->crc &&
                        entryBytes(*c, "notes/readme.txt") == entryBytes(*o.c, "notes/readme.txt"),
                    "unknown: saved and compacted with its method, CRC and bytes");
        }
    }

    // ---- hostile containers: each refused with its code
    struct Hostile {
        std::string name, code;
        std::function<std::vector<uint8_t>()> make;
        ContainerLimits limits;
        bool manifest = false; // refused when the manifest is read
    };
    auto basicBytes = readAll(basic);
    auto patched = [&](std::function<void(std::vector<uint8_t>&)> f) {
        return [=, &basicBytes]() {
            auto b = basicBytes;
            f(b);
            return b;
        };
    };
    // Replace a name in place (both headers), same length
    auto rename = [&](const std::string& from, const std::string& to) {
        return patched([=](std::vector<uint8_t>& b) {
            for (size_t i = 0; i + from.size() <= b.size(); ++i) {
                if (std::memcmp(b.data() + i, from.data(), from.size()) == 0)
                    std::memcpy(b.data() + i, to.data(), to.size());
            }
        });
    };
    std::vector<Hostile> cases;
    cases.push_back({"empty", "notContainer", [] { return std::vector<uint8_t>(); }, {}});
    cases.push_back({"json",
                     "notContainer",
                     [] {
                         std::string s = R"({"tool":"words","version":2,"sheets":[]})";
                         return std::vector<uint8_t>(s.begin(), s.end());
                     },
                     {}});
    cases.push_back({"wrong-mimetype",
                     "notBitsMixer",
                     rename("application/x-bineye-bitsmixer", "application/x-bineye-bitsmixeR"),
                     {}});
    cases.push_back({"mimetype-not-first", "notBitsMixer", rename("mimetype", "mimetypx"), {}});
    cases.push_back({"no-end-record",
                     "noDirectory",
                     patched([](std::vector<uint8_t>& b) {
                         for (size_t at : findSig(b, 0x06054b50)) wr32(b.data() + at, 0x01010101);
                     }),
                     {}});
    cases.push_back({"directory-too-large", "directoryTooLarge", [&] { return basicBytes; },
                     [] {
                         ContainerLimits l;
                         l.maxDirectory = 64;
                         return l;
                     }()});
    cases.push_back({"too-many-entries", "tooManyEntries", [&] { return basicBytes; },
                     [] {
                         ContainerLimits l;
                         l.maxEntries = 2;
                         return l;
                     }()});
    cases.push_back({"dot-dot", "badName", rename("notes/readme.txt", "../es/readme.txt"), {}});
    cases.push_back({"absolute", "badName", rename("notes/readme.txt", "/otes/readme.txt"), {}});
    cases.push_back({"backslash", "badName", rename("notes/readme.txt", "notes\\readme.txt"), {}});
    cases.push_back({"drive-colon", "badName", rename("notes/readme.txt", "C:tes/readme.txt"), {}});
    cases.push_back(
        {"control-byte", "badName", rename("notes/readme.txt", "notes/read\x01e.txt"), {}});
    cases.push_back(
        {"duplicate-name", "duplicateName", rename("notes/readme.tx2", "notes/readme.txt"), {}});
    cases.push_back({"entry-past-directory",
                     "entryOutside",
                     patched([&](std::vector<uint8_t>& b) {
                         size_t cd = centralOf(b, "notes/readme.txt");
                         uint16_t n = static_cast<uint16_t>(b[cd + 28] | b[cd + 29] << 8);
                         // The ZIP64 field's sizes: 2^40 bytes, past the file
                         wr64(b.data() + cd + 46 + n + 4, 1ull << 40);
                         wr64(b.data() + cd + 46 + n + 12, 1ull << 40);
                     }),
                     {}});
    cases.push_back({"header-past-directory",
                     "entryOutside",
                     patched([&](std::vector<uint8_t>& b) {
                         size_t cd = centralOf(b, "notes/readme.txt");
                         uint16_t n = static_cast<uint16_t>(b[cd + 28] | b[cd + 29] << 8);
                         wr64(b.data() + cd + 46 + n + 20, b.size() * 4);
                     }),
                     {}});
    cases.push_back({"zip64-locator-outside",
                     "badZip64",
                     patched([](std::vector<uint8_t>& b) {
                         size_t loc = findSig(b, 0x07064b50).back();
                         wr64(b.data() + loc + 8, uint64_t(1) << 50);
                     }),
                     {}});
    cases.push_back({"overlap",
                     "entriesOverlap",
                     patched([&](std::vector<uint8_t>& b) {
                         // readme's directory entry points into the source's bytes, where a local
                         // header naming it is planted
                         size_t src = centralOf(b, "sources/src-a/1.bin");
                         size_t cd = centralOf(b, "notes/readme.txt");
                         uint16_t sn = static_cast<uint16_t>(b[src + 28] | b[src + 29] << 8);
                         uint64_t srcHeader = 0;
                         std::memcpy(&srcHeader, b.data() + src + 46 + sn + 20, 8);
                         uint64_t at = srcHeader + 30 + sn + 20 + 1000;
                         std::string nm = "notes/readme.txt";
                         std::vector<uint8_t> lh(30, 0);
                         wr32(lh.data(), 0x04034b50);
                         lh[26] = static_cast<uint8_t>(nm.size());
                         std::memcpy(b.data() + at, lh.data(), 30);
                         std::memcpy(b.data() + at + 30, nm.data(), nm.size());
                         uint16_t n = static_cast<uint16_t>(b[cd + 28] | b[cd + 29] << 8);
                         wr64(b.data() + cd + 46 + n + 20, at);
                     }),
                     {}});
    cases.push_back(
        {"manifest-missing", "manifestMissing", rename("manifest.json", "manifest.jsox"), {}});
    cases.push_back({"manifest-too-large", "manifestTooLarge", [&] { return basicBytes; },
                     [] {
                         ContainerLimits l;
                         l.maxManifest = 8;
                         return l;
                     }(),
                     true});
    cases.push_back({"manifest-damaged",
                     "manifestDamaged",
                     rename(R"("tool":"bitsmixer")", R"("tool":"bitsmixeR")"),
                     {},
                     true});
    {
        // A manifest nested 65 deep
        std::string deep(65, '[');
        deep += std::string(65, ']');
        std::string p = keep(tmpPath("deep.bitsmixer.bineye"));
        auto o = createAt(p);
        SaveSpec s;
        s.manifest = deep;
        s.dosStamp = kStamp;
        o.c->save(s);
        auto b = readAll(p);
        cases.push_back({"manifest-too-deep", "manifestTooDeep", [b] { return b; }, {}, true});
    }
    cases.push_back({"many-end-records",
                     "badDirectory",
                     patched([](std::vector<uint8_t>& b) {
                         // The real end record broken, then 40 fake ones after it
                         for (size_t at : findSig(b, 0x06054b50)) wr32(b.data() + at, 0x01010101);
                         for (int k = 0; k < 40; ++k) {
                             std::vector<uint8_t> e(22, 0);
                             wr32(e.data(), 0x06054b50);
                             wr32(e.data() + 12, 0x7FFFFFFF); // a directory before the file
                             b.insert(b.end(), e.begin(), e.end());
                         }
                     }),
                     {}});
    cases.push_back({"comment-past-end",
                     "badDirectory",
                     patched([](std::vector<uint8_t>& b) { b[b.size() - 2] = 0xFF; }),
                     {}});
    for (auto& h : cases) {
        std::string p = keep(tmpPath("hostile-" + h.name));
        writeAll(p, h.make());
        std::string code = codeOf([&] {
            auto o = openAt(p, false, h.limits);
            o.c->readManifest();
        });
        t.check(code == h.code, "hostile " + h.name + ": " + (code.empty() ? "opened" : code) +
                                    " (expected " + h.code + ")");
        report("hostile", h.name, json{{"code", code}});
    }

    // ---- a file that another program has open for writing is read all the same
    {
        plat::File writer = plat::openFile(basic, plat::OpenMode::ReadWrite);
        const auto reader = FileSource::open(basic);
        t.check(writer.ok() && reader && reader->size() == writer.size,
                "a file open for writing elsewhere opens for reading");
        plat::closeFile(writer);
        const plat::File none = plat::openFile(tmpPath("none.bin"), plat::OpenMode::Read);
        t.check(!none.ok() && none.error != 0, "a file that doesn't open says why");
    }
#ifdef __linux__
    {
        plat::File device = plat::openFile("/dev/full", plat::OpenMode::ReadWrite);
        t.check(device.ok() && !plat::writeAt(device, 0, "x", 1) &&
                    writeError("a write").code() == "diskFull",
                "a write with no room left says so");
        plat::closeFile(device);
    }
#endif

    // ---- the session: a document's commands, and an embedded source as an input
    {
        SessionConfig sc;
        sc.store.memoryBudget = 64u << 20;
        sc.store.spillRoot = spillRoot;
        sc.sliced = true;
        Session s(sc);
        std::string work = keep(tmpPath("work.bitsmixer.bineye"));
        s.addFile("w1", FileSource::adopt(plat::openFile(work, plat::OpenMode::Create)), "w1",
                  true);
        s.addFile("ro", FileSource::adopt(plat::openFile(basic, plat::OpenMode::Read)), "ro",
                  false);
        auto code = [&](const json& cmd) {
            try {
                s.command(cmd);
            } catch (const ContainerError& e) {
                return e.code();
            } catch (const FormError&) {
                return std::string("form");
            }
            return std::string();
        };
        t.check(code({{"cmd", "docCreate"}, {"doc", "d1"}, {"file", "ro"}}) == "form",
                "session: a read-only file can't be created as a container");
        // fileWrite: only into a save target, in order from 0, never past the file's end
        {
            std::string saved = keep(tmpPath("saved.bin"));
            s.addFile("sv", FileSource::adopt(plat::openFile(saved, plat::OpenMode::Create)), "sv",
                      true, true);
            auto write = [&](const std::string& file, uint64_t at, const std::string& hex,
                             bool last) {
                return code({{"cmd", "fileWrite"},
                             {"file", file},
                             {"at", at},
                             {"hex", hex},
                             {"last", last}});
            };
            t.check(write("w1", 0, "00", true) == "notSaveTarget",
                    "fileWrite: a document's writable file is refused");
            t.check(write("ro", 0, "00", true) == "notSaveTarget",
                    "fileWrite: a read-only file is refused");
            t.check(write("sv", 0, "aabbcc", false).empty(), "fileWrite: the first window");
            t.check(write("sv", 4, "dd", false) == "writeGap",
                    "fileWrite: a write past the file's end is refused");
            t.check(write("sv", 3, "ddee", false).empty(), "fileWrite: the next window at the end");
            t.check(write("sv", 5, "", true).empty(), "fileWrite: the last, empty write");
            // Closed before it's read: Windows shares a file being written only with writers
            s.removeFile("sv");
            plat::File in = plat::openFile(saved, plat::OpenMode::Read);
            uint8_t got[8] = {};
            const uint64_t length = plat::fileLength(in);
            t.check(length == 5 && plat::readAt(in, 0, got, 5) && got[0] == 0xaa &&
                        got[2] == 0xcc && got[3] == 0xdd && got[4] == 0xee,
                    "fileWrite: the file holds the windows in order");
            plat::closeFile(in);
            // A save again from 0 empties what was there
            s.addFile("sv", FileSource::adopt(plat::openFile(saved, plat::OpenMode::ReadWrite)),
                      "sv2", true, true);
            t.check(write("sv", 0, "11", true).empty(), "fileWrite: a new save from 0");
            s.removeFile("sv");
            in = plat::openFile(saved, plat::OpenMode::Read);
            t.check(plat::fileLength(in) == 1, "fileWrite: at 0 the file is emptied first");
            plat::closeFile(in);
        }
        s.command({{"cmd", "docCreate"}, {"doc", "d1"}, {"file", "w1"}});
        s.command({{"cmd", "docOpen"}, {"doc", "b"}, {"file", "ro"}});
        json r =
            s.command({{"cmd", "docSave"},
                       {"doc", "d1"},
                       {"manifest", "{\"v\":1}"},
                       {"dosStamp", kStamp},
                       {"add", json::array({
                                   {{"name", "sources/s1/1.bin"},
                                    {"from", {{"hex", "68656c6c6f"}}},
                                    {"mask", maskKeyHex(kKeyA)}},
                                   {{"name", "sources/s2/1.bin"},
                                    {"from", {{"doc", "b"}, {"entry", "sources/src-a/1.bin"}}}},
                               })}});
        t.check(r["entries"].size() == 3, "session: docSave writes two sources and the manifest");
        // An embedded source as an input: Reverse of "hello"
        s
            .command({{"cmd", "load"}, {"graph", json::parse(R"({"nodes":{
                      "in":{"type":"input","value":{"entry":{"doc":"d1","name":"sources/s1/1.bin",
                            "mask":")" + maskKeyHex(kKeyA) + R"("}}},
                      "rev":{"type":"op","op":"bytes.order.reverse"}},
                      "wires":[{"from":"in.out","to":"rev.in"}]})")}});
        Request rq;
        rq.node = "rev";
        rq.length = 64;
        s.request(1, rq, 0);
        std::string got;
        for (int k = 0; k < 2000 && got.empty(); ++k) {
            for (auto& c : s.takeCompletions()) {
                got.resize(static_cast<size_t>(c.window.size()));
                c.window.read(0, got.size(), reinterpret_cast<uint8_t*>(got.data()));
                if (got.empty()) got = "(empty)";
            }
            s.pump(16);
        }
        t.check(got == "olleh",
                "session: an embedded, masked source read through the graph (" + got + ")");
        {
            // Closed with `keep`: the container lets go of its file, and the same file opened
            // again under the id serves its entries
            s.command({{"cmd", "docClose"}, {"doc", "d1"}, {"keep", true}});
            s.removeFile("w1");
            std::weak_ptr<const FileSource> held;
            {
                auto again = FileSource::adopt(plat::openFile(work, plat::OpenMode::ReadWrite));
                t.check(again != nullptr, "session: the file opens again once it's let go of");
                if (!again) return;
                held = again;
                s.addFile("w1b", again, "w1b", true);
            }
            s.command({{"cmd", "docOpen"}, {"doc", "d1"}, {"file", "w1b"}});
            s.command({{"cmd", "docClose"}, {"doc", "d1"}, {"keep", true}});
            s.removeFile("w1b");
            t.check(held.expired(), "session: docClose with keep lets go of the file");
            auto reopened = FileSource::adopt(plat::openFile(work, plat::OpenMode::ReadWrite));
            s.addFile("w1c", reopened, "w1c", true);
            s.command({{"cmd", "docOpen"}, {"doc", "d1"}, {"file", "w1c"}});
            Request again;
            again.node = "rev";
            again.length = 64;
            s.request(2, again, 0);
            std::string read;
            for (int k = 0; k < 2000 && read.empty(); ++k) {
                for (auto& c : s.takeCompletions()) {
                    read.resize(static_cast<size_t>(c.window.size()));
                    c.window.read(0, read.size(), reinterpret_cast<uint8_t*>(read.data()));
                    if (read.empty()) read = "(empty)";
                }
                s.pump(16);
            }
            t.check(read == "olleh",
                    "session: opened again under its id, its entry reads (" + read + ")");
        }
        // The copy kept its stored form: unmasked with the first container's key, the pattern
        auto opened = s.command({{"cmd", "docInfo"}, {"doc", "d1"}});
        t.check(opened["entries"].size() == 4, "session: docInfo lists the entries");
        t.check(opened["dead"] == 0, "session: a first save has no dead space");
        t.check(code({{"cmd", "load"},
                      {"graph", json::parse(R"({"nodes":{"in":{"type":"input","value":{"entry":
                         {"doc":"d1","name":"sources/none.bin"}}}}})")}}) == "entryMissing",
                "session: a missing entry is refused by its code");
        t.check(code({{"cmd", "docSave"}, {"doc", "b"}, {"manifest", "{}"}}) == "readOnly",
                "session: a read-only container refuses a save");
        s.command({{"cmd", "docClose"}, {"doc", "b"}});

        // A compaction in steps: how far it is, and given up half way it lets go of its file
        std::string steps = keep(tmpPath("steps.bitsmixer.bineye"));
        std::weak_ptr<const FileSource> into;
        auto start = [&] {
            auto to = FileSource::adopt(plat::openFile(steps, plat::OpenMode::Create));
            into = to;
            s.addFile("steps", to, "steps", true);
            return s.command({{"cmd", "docCompact"},
                              {"doc", "d1"},
                              {"into", "d2"},
                              {"file", "steps"},
                              {"manifest", "{}"},
                              {"step", 1u}});
        };
        const json more{{"cmd", "docCompactMore"}, {"into", "d2"}, {"step", 3u}};
        json first = start();
        json second = s.command(more);
        t.check(first["more"] == true && first["done"] == 1 && second["done"] == 4 &&
                    second["total"] == first["total"],
                "session: a compaction in steps says how far it is");
        t.check(code({{"cmd", "docInfo"}, {"doc", "d2"}}) == "form",
                "session: it isn't a document before its last step");
        t.check(s.command({{"cmd", "docClose"}, {"doc", "d2"}})["found"] == true &&
                    code(more) == "form",
                "session: given up, there's no more of it");
        s.removeFile("steps");
        t.check(into.expired(), "session: given up, its file is let go of");
        json last = start();
        while (last.value("more", false)) last = s.command(more);
        t.check(last["fileSize"] == std::filesystem::file_size(steps) &&
                    s.command({{"cmd", "docInfo"}, {"doc", "d2"}})["entries"].size() == 4,
                "session: its last step gives the open document");
        s.command({{"cmd", "docClose"}, {"doc", "d2"}});
        s.removeFile("steps");
        report("session", "work", fileResult(work));
    }

    valuesOfClosedDocuments(t, spillRoot, keep);
    documentClosedDuringRun(t, spillRoot, keep, true);
    documentClosedDuringRun(t, spillRoot, keep, false);
    exportedEntry(t, spillRoot, keep);
    damagedEntries(t, spillRoot, opsDir, keep);

    // BM_KEEP_CONTAINERS=<dir> keeps three of them there, for the outside tools (7-Zip, tar,
    // Python's zipfile: DOCUMENT.md, "Outside tools")
#ifdef _MSC_VER
#pragma warning(push)
#pragma warning(disable : 4996) // getenv: only read here, on the test's own thread
#endif
    const char* keepDir = std::getenv("BM_KEEP_CONTAINERS");
#ifdef _MSC_VER
#pragma warning(pop)
#endif
    if (keepDir) {
        std::error_code ec;
        for (auto& [from, to] : std::vector<std::pair<std::string, std::string>>{
                 {basic, "basic.bitsmixer.bineye"},
                 {appended, "appended.bitsmixer.bineye"},
                 {appended + ".torn", "torn.bitsmixer.bineye"}}) {
            if (from == appended + ".torn") {
                // The appended file with half a save after it: what a killed save leaves
                auto b = readAll(appended);
                auto more = pattern(70000, 9);
                b.insert(b.end(), more->begin(), more->end());
                writeAll(std::string(keepDir) + "/" + to, b);
            } else {
                std::filesystem::copy_file(from, std::string(keepDir) + "/" + to,
                                           std::filesystem::copy_options::overwrite_existing, ec);
            }
        }
    }
    for (auto& p : made) {
        std::error_code ec;
        std::filesystem::remove(p, ec);
    }
}

} // namespace bineye::bitsmixer::test

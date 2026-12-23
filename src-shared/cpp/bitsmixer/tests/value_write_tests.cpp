// A session's writes of a value into a file the user chose (Session::write): in stretches the file
// is the value, only a save target is written, and a cancel, an edit or a failure midway leaves
// what the stretches before it wrote.
#include "check.h"
#include "engine/container.h"
#include "session/session.h"

#include <atomic>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <thread>

namespace bineye::bitsmixer::test {

using json = nlohmann::json;

namespace {

constexpr uint64_t kStretch = 3u << 20;

uint8_t byteAt(uint64_t i) {
    return static_cast<uint8_t>((i * 2654435761u) >> 13);
}

// Bytes by their offset. While `held`, a read past `free` waits
struct Pattern : ChunkSource {
    uint64_t length = 0;
    uint64_t free = UINT64_MAX;
    std::atomic<bool> held{false};
    mutable std::atomic<bool> waiting{false};
    uint64_t size() const override { return length; }
    bool readAt(uint64_t o, uint8_t* d, size_t n) const override {
        if (o > length || n > length - o) return false;
        if (o + n > free) {
            waiting = true;
            while (held) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        for (size_t i = 0; i < n; ++i) d[i] = byteAt(o + i);
        return true;
    }
};

struct Answer {
    bool came = false;
    std::string outcome;
    std::string code; // of a refusal
    uint64_t written = 0;
    int64_t size = -1;
};

struct Saving {
    Session s;
    std::string path;
    bool sliced;
    uint64_t rid = 0;

    Saving(const std::string& root, bool sliced_, const std::string& name)
        : s([&] {
              SessionConfig c;
              c.store.memoryBudget = 64u << 20;
              c.store.spillRoot = root;
              c.store.spillLimit = 1ull << 30;
              c.sliced = sliced_;
              c.threads = 2;
              return c;
          }()),
          path(root + "/bm-value-write-" + std::to_string(plat::processId()) + "-" + name),
          sliced(sliced_) {
        s.addFile("out", FileSource::adopt(plat::openFile(path, plat::OpenMode::Create)), "out",
                  true, true);
    }
    ~Saving() {
        s.removeFile("out");
        std::remove(path.c_str());
    }
    void load(const std::shared_ptr<Pattern>& source, const char* op) {
        s.addFile("in", source, "in:" + std::to_string(source->length));
        json g{{"nodes",
                {{"in", {{"type", "input"}, {"value", {{"file", "in"}}}}},
                 {"n", {{"type", "op"}, {"op", op}}},
                 {"other", {{"type", "input"}, {"value", {{"text", "a"}}}}}}},
               {"wires", {{{"from", "in.out"}, {"to", "n.in"}}}}};
        s.command({{"cmd", "load"}, {"graph", g}});
    }
    void ask(uint64_t at, uint64_t length, bool last, const char* file = "out",
             uint64_t from = UINT64_MAX) {
        json cmd{{"cmd", "valueWrite"},
                 {"node", "n"},
                 {"port", "out"},
                 {"file", file},
                 {"at", at},
                 {"length", length},
                 {"last", last},
                 {"offset", from == UINT64_MAX ? at : from}};
        s.write(++rid, cmd, 0);
    }
    Answer wait(int ms = 20000) {
        Answer a;
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(ms);
        while (std::chrono::steady_clock::now() < deadline) {
            for (auto& c : s.takeCompletions()) {
                if (c.rid != rid) continue;
                a.came = true;
                a.written = c.written;
                a.size = c.size;
                a.outcome = c.outcome == Ticket::Outcome::Value       ? "value"
                            : c.outcome == Ticket::Outcome::Stale     ? "stale"
                            : c.outcome == Ticket::Outcome::Cancelled ? "cancelled"
                                                                      : "error";
                try {
                    if (c.failure) std::rethrow_exception(c.failure);
                } catch (const doc::ContainerError& e) {
                    a.code = e.code();
                } catch (const std::exception& e) {
                    a.code = e.what();
                }
                return a;
            }
            if (s.pump(16) == 0) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        return a;
    }
    std::string close() {
        s.removeFile("out");
        std::ifstream f(path, std::ios::binary);
        return std::string((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
    }
};

std::string value(uint64_t from, uint64_t length, uint64_t size, bool reversed = false) {
    std::string v(static_cast<size_t>(length), '\0');
    for (uint64_t i = 0; i < length; ++i)
        v[static_cast<size_t>(i)] =
            static_cast<char>(byteAt(reversed ? size - 1 - from - i : from + i));
    return v;
}

std::string said(const Answer& a) {
    return " (" + (a.came ? a.outcome : std::string("no answer")) + " " + a.code + " " +
           std::to_string(a.written) + " of " + std::to_string(a.size) + ")";
}

void sizes(Tally& t, const std::string& root, bool sliced, const std::string& mode) {
    for (uint64_t size : {uint64_t{0}, uint64_t{1}, kStretch, kStretch + 1}) {
        const std::string name = mode + std::to_string(size) + " bytes in stretches";
        Saving w(root, sliced, "sizes.bin");
        auto source = std::make_shared<Pattern>();
        source->length = size;
        w.load(source, "bytes.order.reverse");
        uint64_t at = 0;
        Answer a;
        do {
            w.ask(at, kStretch, false);
            a = w.wait();
            at += a.written;
        } while (a.came && a.outcome == "value" && a.written == kStretch);
        t.check(a.came && a.outcome == "value" && a.written == size % kStretch && at == size,
                name + ": the last answer says how much there was" + said(a));
        w.ask(at, 0, true);
        a = w.wait();
        t.check(a.outcome == "value" && a.code.empty() && a.written == 0,
                name + ": the end" + said(a));
        t.check(w.close() == value(0, size, size, true), name + ": the file is the value");
    }
}

void placed(Tally& t, const std::string& root, bool sliced, const std::string& mode) {
    Saving w(root, sliced, "placed.bin");
    auto source = std::make_shared<Pattern>();
    source->length = 5000;
    w.load(source, "bytes.order.reverse");
    w.ask(0, 3000, false);
    w.wait();
    // The same stretch asked again, as after a lost answer, and then a shorter one in its place
    w.ask(0, 3000, false);
    w.wait();
    w.ask(1000, 500, true);
    Answer a = w.wait();
    t.check(a.written == 500 && a.size == 5000, mode + "a stretch written again" + said(a));
    t.check(w.close() == value(0, 1500, 5000, true),
            mode + "a stretch ends the file where it ends");

    Saving item(root, sliced, "item.bin");
    item.load(source, "bytes.order.reverse");
    item.ask(0, 700, true, "out", 40);
    item.wait();
    t.check(item.close() == value(40, 700, 5000, true),
            mode + "a part of the value from the file's start");

    // A node inside a chain run per item, by the item
    Saving inner(root, sliced, "inner.bin");
    inner.s.command({{"cmd", "load"}, {"graph", json::parse(R"({
        "chains": { "def": { "nodes": { "i": {"type":"chainInput","port":"i1","valueType":"bytes"},
                                        "rev": {"type":"op","op":"bytes.order.reverse"} },
                             "wires": [ {"from":"i.out","to":"rev.in"} ],
                             "outputs": [ {"port":"o1","from":"rev.out","valueType":"bytes"} ] } },
        "nodes": { "in": {"type":"input","value":{"text":"abcdef"}},
                   "two": {"type":"op","op":"list.split.chunk","params":{"size":2}},
                   "g": {"type":"chain","chain":"def"} },
        "wires": [ {"from":"in.out","to":"two.in"}, {"from":"two.out","to":"g.i1"} ] })")}});
    inner.s.write(++inner.rid, json::parse(R"({ "node": "g/rev", "item": 3, "file": "out",
        "at": 0, "offset": 0, "length": 10, "last": true })"),
                  0);
    a = inner.wait();
    const std::string got = inner.close();
    t.check(got == "fe", mode + "an item's value inside a chain" + said(a) + ": " + got);
}

void refused(Tally& t, const std::string& root, bool sliced, const std::string& mode) {
    Saving w(root, sliced, "refused.bin");
    auto source = std::make_shared<Pattern>();
    source->length = 5000;
    w.load(source, "bytes.order.reverse");
    const std::string other = w.path + ".document";
    w.s.addFile("doc", FileSource::adopt(plat::openFile(other, plat::OpenMode::Create)), "doc",
                true);
    for (const char* file : {"doc", "in"}) {
        std::string code;
        try {
            w.ask(0, 100, true, file);
        } catch (const doc::ContainerError& e) {
            code = e.code();
        }
        t.check(code == "notSaveTarget",
                mode + "only a file opened to save into is written, not " + file);
    }
    w.s.removeFile("doc");
    std::remove(other.c_str());
    w.ask(0, 100, false);
    w.wait();
    w.ask(101, 100, false);
    Answer a = w.wait();
    t.check(a.code == "writeGap", mode + "a gap is refused" + said(a));
    t.check(w.close().size() == 100, mode + "a refused stretch writes nothing");
    int forms = 0;
    for (const char* bad : {R"({"node":"n","file":"out","at":-1,"offset":0,"length":1})",
                            R"({"node":"n","file":"out","at":0,"offset":0})",
                            R"({"node":"n","file":"out","at":0,"offset":0,"length":67108865})",
                            R"({"node":"n","file":"none","at":0,"offset":0,"length":1})",
                            R"({"file":"out","at":0,"offset":0,"length":1})",
                            R"({"node":"n","file":"out","at":0,"offset":0,"length":1,"last":1})"}) {
        try {
            w.s.write(++w.rid, json::parse(bad), 0);
        } catch (const FormError&) {
            ++forms;
        }
    }
    t.check(forms == 6, mode + "a malformed write is refused (" + std::to_string(forms) + " of 6)");
}

// The value's second stretch is still being computed
void waitingWrite(Tally& t, const std::string& root, const std::string& mode) {
    enum class Ends { Cancel, NodeCancel, Edit, OtherEdit, Close };
    for (Ends ends : {Ends::Cancel, Ends::NodeCancel, Ends::Edit, Ends::OtherEdit, Ends::Close}) {
        Saving w(root, false, "waiting.bin");
        auto source = std::make_shared<Pattern>();
        source->length = 4 * kStretch;
        source->free = 2 * kStretch;
        source->held = true;
        w.load(source, "bits.logic.not");
        w.ask(0, kStretch, false);
        Answer a = w.wait();
        t.check(a.written == kStretch, mode + "the stretch before a slow one" + said(a));
        w.ask(kStretch, 2 * kStretch, false);
        for (int i = 0; i < 5000 && !source->waiting; ++i)
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        const auto edit = [&](const char* json_) {
            w.s.command({{"cmd", "edit"}, {"edit", json::parse(json_)}});
        };
        std::string expected = "cancelled";
        std::string name = "a cancel";
        std::string found;
        if (ends == Ends::Cancel) w.s.cancel(w.rid);
        if (ends == Ends::NodeCancel) {
            w.s.cancelNode("n");
            name = "the node's cancel";
        }
        if (ends == Ends::Edit) {
            edit(R"({"setBypass":{"node":"n","bypass":true}})");
            name = "an edit of the value";
            expected = "stale";
        }
        if (ends == Ends::OtherEdit) {
            edit(R"({"setInput":{"node":"other","value":{"text":"b"}}})");
            name = "an edit of something else";
            expected = "value";
            source->held = false;
        }
        if (ends == Ends::Close) {
            found = w.close();
            name = "the file's close";
        }
        // Answered while the value is still held, not once it's there
        a = w.wait(5000);
        source->held = false;
        t.check(a.outcome == expected, mode + name + " midway ends it " + expected + said(a));
        if (ends != Ends::Close) found = w.close();
        const uint64_t kept = ends == Ends::OtherEdit ? 3 * kStretch : kStretch;
        t.check(found.size() == kept, mode + name + " leaves the stretches written, " +
                                          std::to_string(found.size()) + " bytes");
    }
}

// Cancelled while its bytes go to the file: what the sliced session's pump shows a step at a time
void cancelledWriting(Tally& t, const std::string& root) {
    Saving w(root, true, "writing.bin");
    auto out = FileSource::adopt(plat::openFile(w.path + ".2", plat::OpenMode::Create));
    w.s.addFile("two", out, "two", true, true);
    auto source = std::make_shared<Pattern>();
    source->length = 16u << 20;
    w.load(source, "bits.logic.not");
    w.ask(0, 16u << 20, true, "two");
    uint64_t length = 0;
    for (int i = 0; i < 100000 && length == 0; ++i) {
        w.s.pump(1);
        length = plat::fileLength(out->file());
    }
    t.check(length > 0 && length <= (1u << 20),
            "[sliced] value write: written a piece at a time (" + std::to_string(length) + ")");
    w.s.cancel(w.rid);
    const Answer a = w.wait();
    t.check(a.outcome == "cancelled" && plat::fileLength(out->file()) == length,
            "[sliced] value write: a cancel while it's written stops at the piece" + said(a));
    w.s.removeFile("two");
    out.reset();
    std::remove((w.path + ".2").c_str());
}

// Base64 whose bad character comes after the first stretch
void failingValue(Tally& t, const std::string& root, bool sliced, const std::string& mode) {
    struct Text : ChunkSource {
        uint64_t size() const override { return 4 * kStretch; }
        bool readAt(uint64_t o, uint8_t* d, size_t n) const override {
            for (size_t i = 0; i < n; ++i) d[i] = o + i == 3 * kStretch ? '!' : 'A';
            return true;
        }
    };
    Saving w(root, sliced, "failing.bin");
    w.s.addFile("in", std::make_shared<Text>(), "text");
    w.s.command({{"cmd", "load"}, {"graph", json::parse(R"({
        "nodes": { "in": {"type":"input","value":{"file":"in"}},
                   "n": {"type":"op","op":"encode.base64.decode"} },
        "wires": [ {"from":"in.out","to":"n.in"} ] })")}});
    w.ask(0, kStretch, false);
    Answer a = w.wait();
    t.check(a.outcome == "value" && a.written == kStretch,
            mode + "the stretch before the output fails" + said(a));
    w.ask(kStretch, 2 * kStretch, false);
    a = w.wait();
    t.check(a.outcome == "error" && a.written == 0,
            mode + "an output that fails midway is an error" + said(a));
    t.check(w.close() == std::string(static_cast<size_t>(kStretch), '\0'),
            mode + "a failed stretch writes nothing");
}

} // namespace

void runValueWriteTests(Tally& t, const std::string& spillRoot) {
#ifdef __EMSCRIPTEN__
    const bool modes[] = {true}; // no threads in the WebAssembly runner
#else
    const bool modes[] = {true, false};
#endif
    for (bool sliced : modes) {
        const std::string mode = std::string(sliced ? "[sliced]" : "[threads]") + " value write: ";
        sizes(t, spillRoot, sliced, mode);
        placed(t, spillRoot, sliced, mode);
        refused(t, spillRoot, sliced, mode);
        failingValue(t, spillRoot, sliced, mode);
        if (!sliced) waitingWrite(t, spillRoot, mode);
    }
    cancelledWriting(t, spillRoot);
}

} // namespace bineye::bitsmixer::test

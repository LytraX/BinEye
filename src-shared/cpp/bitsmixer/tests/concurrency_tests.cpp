// Several threads at once on the store and the evaluator, under a budget
// small enough that chunks spill, reload and get evicted while others pin them. Every byte read
// back is checked. Built natively, and run under ThreadSanitizer and AddressSanitizer
// (BM_SANITIZE, ENGINE.md).
#include "check.h"
#include "engine/evaluator.h"
#include "engine/run.h"
#include "engine/value_pool.h"
#include "graph_json.h"
#include "vectors.h"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <cstring>
#include <map>
#include <mutex>
#include <random>
#include <set>
#include <thread>

namespace bineye::bitsmixer::test {

namespace {

// A chunk's bytes, from its id: anything that comes back wrong shows
void fillPattern(uint8_t* p, size_t n, uint64_t id) {
    for (size_t i = 0; i < n; ++i) p[i] = static_cast<uint8_t>((id * 131 + i * 7) ^ (i >> 9));
}

// Ends the process if what it guards doesn't end in time: a hang in the evaluator shows as this
// test's failure, never as the CI step's deadline
class Watchdog {
public:
    ~Watchdog() {
        {
            std::lock_guard<std::mutex> l(m_);
            done_ = true;
        }
        cv_.notify_all();
        if (th_.joinable()) th_.join();
    }
    // From any thread; only the first call counts
    void arm(std::chrono::seconds limit, std::string what) {
        std::lock_guard<std::mutex> l(m_);
        if (armed_) return;
        armed_ = true;
        th_ = std::thread([this, limit, what] {
            std::unique_lock<std::mutex> l(m_);
            if (cv_.wait_for(l, limit, [this] { return done_; })) return;
            std::printf("  FAIL %s: not done after %lld s; the process ends here\n", what.c_str(),
                        static_cast<long long>(limit.count()));
            std::fflush(stdout);
            std::_Exit(3);
        });
    }

private:
    std::mutex m_;
    std::condition_variable cv_;
    bool done_ = false, armed_ = false;
    std::thread th_;
};

bool checkPattern(const Rope& r, uint64_t id) {
    std::vector<uint8_t> got = readRope(r), want(got.size());
    fillPattern(want.data(), want.size(), id);
    return got == want;
}

void storeStress(Tally& t, const std::string& spillRoot, int threads, int rounds) {
    StoreConfig c;
    c.memoryBudget = 6u << 20; // a few chunks: everything spills and reloads
    c.chunkSize = 256u << 10;
    c.spillRoot = spillRoot;
    c.spillLimit = 64u << 20; // and the disk cap is reached: the pool drops values
    c.waitMs = 2000;
    Store store(c);
    {
        ValuePool pool(store);
        std::atomic<int> bad{0}, limits{0}, ok{0};
        auto worker = [&](int w) {
            std::mt19937_64 rng(static_cast<uint64_t>(w) * 977 + 1);
            std::vector<std::pair<ValueKey, uint64_t>> mine;
            for (int i = 0; i < rounds; ++i) {
                try {
                    uint64_t id = static_cast<uint64_t>(w) << 32 | static_cast<uint64_t>(i);
                    size_t n = 1 + rng() % (700u << 10);
                    std::vector<uint8_t> buf(n);
                    fillPattern(buf.data(), n, id);
                    Rope r = ropeFromBytes(store, buf.data(), n);
                    KeyHasher h;
                    h.add(id);
                    ValueKey k = h.finish();
                    pool.put(k, r);
                    mine.emplace_back(k, id);
                    // Read back, hold and release values of its own, some dropped by now
                    auto& [ok2, oid] = mine[rng() % mine.size()];
                    Rope back;
                    if (pool.get(ok2, back)) {
                        pool.hold(ok2);
                        if (!checkPattern(back, oid)) bad++;
                        // A pinned span across the reads of the others
                        if (back.size()) {
                            SpanPin pin(back, rng() % back.size());
                            if (!pin.data()) bad++;
                        }
                        pool.release(ok2);
                    }
                    if (!checkPattern(r, id)) bad++;
                    ok++;
                } catch (const LimitError&) {
                    limits++; // the budget refused: a node error, never a crash
                }
            }
        };
        std::vector<std::thread> ts;
        for (int w = 0; w < threads; ++w) ts.emplace_back(worker, w);
        for (auto& th : ts) th.join();
        StoreStats s = store.stats();
        std::printf(
            "    store: %d rounds ok, %d refused by the budget; %llu evictions, %llu spill "
            "reads, %llu values dropped, peak %llu of %llu\n",
            ok.load(), limits.load(), static_cast<unsigned long long>(s.evictions),
            static_cast<unsigned long long>(s.spillReads),
            static_cast<unsigned long long>(pool.dropped()),
            static_cast<unsigned long long>(s.peak), static_cast<unsigned long long>(s.budget));
        t.check(bad == 0, "store under threads: every byte read back is right");
        t.check(ok > threads * rounds / 2, "store under threads: most rounds fit the budget");
        t.check(s.evictions > 0 && s.spillReads > 0,
                "store under threads: it spilled and reloaded");
        t.check(s.peak <= s.budget, "store under threads: the budget held");
    }
    t.check(store.stats().chunksLive == 0, "store under threads: every chunk freed");
}

// A ticket later than this is a hang: a window takes milliseconds natively, and seconds at most
// under the sanitizers
constexpr std::chrono::seconds kLate{30};

void evaluatorStress(Tally& t, const std::string& spillRoot, int threads, int rounds) {
    StoreConfig c;
    c.memoryBudget = 12u << 20;
    c.chunkSize = 256u << 10;
    c.spillRoot = spillRoot;
    c.spillLimit = 1u << 30;
    c.waitMs = 5000;
    Store store(c);
    // Bounds the end, the wait for idle and the evaluator's shutdown: declared first, it outlives
    // them
    Watchdog teardown;
    {
        ThreadPoolExecutor exec(4, 2);
        Evaluator ev(store, exec);
        // in (Base64 text) -> b64 -> aes (two IVs, toggled) -> rev; and a second reader of b64
        const size_t n = 3u << 20;
        auto text = generate("base64", n, 7, 76);
        auto in = InputValue::bytes(store, text.data(), text.size());
        const int kIvs = 8; // the editor cycles through them: runs, cancels and hits overlap
        std::vector<uint8_t> key(16, 0x2b);
        std::vector<std::vector<uint8_t>> ivs;
        for (int k = 0; k < kIvs; ++k) ivs.emplace_back(16, static_cast<uint8_t>(0x11 * k));
        Graph g;
        Node input;
        input.id = "in";
        input.kind = Node::Kind::Input;
        input.value = in;
        g.addNode(input);
        auto op = [&](const char* id, const char* opId, RawParams p) {
            Node x;
            x.id = id;
            x.op = opId;
            x.params = std::move(p);
            g.addNode(x);
        };
        op("b64", "encode.base64.decode", {});
        op("aes", "cipher.aes.decrypt",
           {{"key", RawParam::ofBytes(key)},
            {"iv", RawParam::ofBytes(ivs[0])},
            {"padding", RawParam::ofString("none")}});
        op("rev", "bytes.order.reverse", {});
        op("rev2", "bytes.order.reverse", {{"unit", RawParam::ofInt(3)}});
        g.connect({{"in", "out"}, {"b64", "in"}});
        g.connect({{"b64", "out"}, {"aes", "in"}});
        g.connect({{"aes", "out"}, {"rev", "in"}});
        g.connect({{"b64", "out"}, {"rev2", "in"}});
        ev.load(g);

        // The expected values, from runOp alone
        std::map<std::string, std::vector<uint8_t>> want;
        {
            RunInputs ri{{"in", in->rope}};
            Rope dec = runOp(store, *findOp("encode.base64.decode"), {}, ri).outputs[0];
            for (int k = 0; k < kIvs; ++k) {
                RawParams p{{"key", RawParam::ofBytes(key)},
                            {"iv", RawParam::ofBytes(ivs[static_cast<size_t>(k)])},
                            {"padding", RawParam::ofString("none")}};
                RunInputs ai{{"in", dec}};
                Rope a = runOp(store, *findOp("cipher.aes.decrypt"), p, ai).outputs[0];
                // "#k": by IV (a plain "rev2" would be the node rev2's)
                want["aes#" + std::to_string(k)] = readRope(a);
                std::vector<uint8_t> r = readRope(a);
                std::reverse(r.begin(), r.end());
                want["rev#" + std::to_string(k)] = r;
            }
            std::vector<uint8_t> d = readRope(dec), r2(d.size());
            for (size_t u = 0; u < d.size() / 3; ++u) {
                std::memcpy(&r2[u * 3], &d[d.size() - (u + 1) * 3], 3);
            }
            want["rev2"] = r2;
        }

        std::atomic<int> bad{0}, values{0}, cancelled{0}, stale{0}, errors{0}, unpinned{0};
        std::atomic<bool> stop{false}, late{false};
        std::atomic<int64_t> slowest{0}; // ms, the longest a ticket took
        auto reader = [&](int w) {
            std::mt19937_64 rng(static_cast<uint64_t>(w) * 31 + 5);
            const char* nodes[] = {"aes", "rev", "rev2"};
            // A late ticket fails the test at once: the first one prints the evaluator's state,
            // and every reader stops
            for (int i = 0; i < rounds && !late; ++i) {
                Request rq;
                rq.node = nodes[rng() % 3];
                uint64_t size = want["rev2"].size();
                rq.offset = rng() % size;
                // A quarter of AES's windows from its start: its first block is the IV's
                if (rq.node == std::string("aes") && rng() % 4 == 0) rq.offset = 0;
                rq.length = 1 + rng() % (300u << 10);
                rq.priority = static_cast<int>(rng() % 3);
                rq.pin = rng() % 2;
                auto asked = std::chrono::steady_clock::now();
                TicketPtr tk = ev.request(rq);
                if (rng() % 5 == 0) tk->cancel();
                bool came = false;
                while (!(came = tk->wait(100)) && !late) {
                    if (std::chrono::steady_clock::now() - asked > kLate) break;
                }
                if (!came) {
                    if (late.exchange(true)) break; // another reader's late ticket: stop
                    // From here, the dump, the readers' end, idle and the shutdown are bounded
                    teardown.arm(std::chrono::seconds(120),
                                 "evaluator under threads: its end after a late ticket");
                    NodeStatus st = ev.status(rq.node);
                    std::printf(
                        "    LATE %s [%llu, +%llu) pin %d, after %lld s: %s, waiting on "
                        "'%s'\n%s",
                        rq.node.c_str(), static_cast<unsigned long long>(rq.offset),
                        static_cast<unsigned long long>(rq.length), rq.pin ? 1 : 0,
                        static_cast<long long>(kLate.count()), nodeStateName(st.state),
                        st.waitingOn.c_str(), ev.describe().c_str());
                    std::fflush(stdout);
                    break;
                }
                int64_t took = std::chrono::duration_cast<std::chrono::milliseconds>(
                                   std::chrono::steady_clock::now() - asked)
                                   .count();
                for (int64_t s = slowest; took > s && !slowest.compare_exchange_weak(s, took);) {
                }
                switch (tk->outcome()) {
                case Ticket::Outcome::Value: {
                    std::vector<uint8_t> got = readRope(tk->window());
                    auto matches = [&](const std::vector<uint8_t>& v) {
                        if (rq.offset >= v.size()) return got.empty();
                        size_t len = static_cast<size_t>(
                            std::min<uint64_t>(rq.length, v.size() - rq.offset));
                        return got.size() == len &&
                               std::equal(got.begin(), got.end(),
                                          v.begin() + static_cast<long>(rq.offset));
                    };
                    std::string base = rq.node;
                    bool ok = base == "rev2";
                    if (ok) {
                        ok = matches(want["rev2"]);
                    } else {
                        for (int k = 0; k < kIvs && !ok; ++k)
                            ok = matches(want[base + "#" + std::to_string(k)]);
                    }
                    if (!ok && bad++ < 5) {
                        // Where it differs from the closest of the expected values
                        long best = -1;
                        int bestK = -1;
                        for (int k = 0; k < kIvs && base != "rev2"; ++k) {
                            const auto& v = want[base + "#" + std::to_string(k)];
                            for (size_t b = 0; b < got.size(); ++b) {
                                if (got[b] != v[static_cast<size_t>(rq.offset) + b]) {
                                    if (static_cast<long>(b) > best) {
                                        best = static_cast<long>(b);
                                        bestK = k;
                                    }
                                    break;
                                }
                            }
                        }
                        uint64_t vsize = want["rev2"].size();
                        std::printf(
                            "    WRONG %s [%llu, +%llu): got %zu bytes; closest IV %d differs "
                            "from byte %ld of the window, %lld from the value's end\n",
                            rq.node.c_str(), static_cast<unsigned long long>(rq.offset),
                            static_cast<unsigned long long>(rq.length), got.size(), bestK, best,
                            static_cast<long long>(vsize) -
                                static_cast<long long>(rq.offset + static_cast<uint64_t>(best)));
                    }
                    // A pinned window stays in memory while its ticket lives
                    if (rq.pin) {
                        Rope win = tk->window();
                        for (size_t k = 0; k < win.pieceCount(); ++k) {
                            if (!win.piece(k).chunk->resident()) unpinned++;
                        }
                    }
                    values++;
                    break;
                }
                case Ticket::Outcome::Cancelled:
                    cancelled++;
                    break;
                case Ticket::Outcome::Stale:
                    stale++;
                    break;
                default:
                    errors++;
                    break;
                }
            }
        };
        // Edits meanwhile: the IV toggles, so keys change and stale work is cancelled
        auto editor = [&] {
            int k = 0;
            while (!stop) {
                Edit e;
                e.kind = Edit::Kind::SetParam;
                e.nodeId = "aes";
                e.param = "iv";
                e.value = RawParam::ofBytes(ivs[static_cast<size_t>(++k % kIvs)]);
                ev.edit(e);
                std::this_thread::sleep_for(std::chrono::milliseconds(3));
            }
        };
        std::vector<std::thread> ts;
        for (int w = 0; w < threads; ++w) ts.emplace_back(reader, w);
        std::thread ed(editor);
        for (auto& th : ts) th.join();
        stop = true;
        ed.join();
        teardown.arm(std::chrono::seconds(90),
                     "evaluator under threads: its shutdown"); // if not yet
        if (!t.check(ev.waitIdle(late ? 2000 : 60000), "evaluator under threads: idle at the end"))
            std::printf("%s", ev.describe().c_str());
        StoreStats s = store.stats();
        std::printf(
            "    evaluator: %d values, %d cancelled, %d stale, %d errors, the slowest in %lld ms; "
            "%llu runs, %llu hits, %llu seeks; %llu evictions, %llu spill reads, peak %llu of "
            "%llu\n",
            values.load(), cancelled.load(), stale.load(), errors.load(),
            static_cast<long long>(slowest.load()),
            static_cast<unsigned long long>(ev.totals().runs),
            static_cast<unsigned long long>(ev.totals().hits),
            static_cast<unsigned long long>(ev.totals().seeks),
            static_cast<unsigned long long>(s.evictions),
            static_cast<unsigned long long>(s.spillReads), static_cast<unsigned long long>(s.peak),
            static_cast<unsigned long long>(s.budget));
        t.check(!late, "evaluator under threads: every ticket came in time");
        t.check(bad == 0, "evaluator under threads: every window is right");
        t.check(unpinned == 0, "evaluator under threads: pinned windows stayed in memory");
        t.check(errors == 0, "evaluator under threads: no errors");
        t.check(values > 0, "evaluator under threads: values came");
        t.check(s.peak <= s.budget, "evaluator under threads: the budget held");
    }
    t.check(store.stats().chunksLive == 0, "evaluator under threads: every chunk freed");
}

// Tickets let go of at any moment, most of them unanswered, while the workers answer them and an
// editor changes the graph. A ticket's end takes the evaluator's lock: ended by a thread that has
// it, the process ends (or hangs, which the watchdog turns into an end)
void ticketStress(Tally& t, const std::string& spillRoot, int threads, int rounds) {
    StoreConfig c;
    c.memoryBudget = 64u << 20;
    c.chunkSize = 64u << 10;
    c.spillRoot = spillRoot;
    Store store(c);
    Watchdog watchdog;
    watchdog.arm(std::chrono::seconds(120), "tickets let go of under threads");
    std::atomic<int> answered{0}, dropped{0};
    {
        ThreadPoolExecutor exec(4, 1);
        Evaluator ev(store, exec);
        auto bytes = generate("base64", 200u << 10, 3, 0);
        Graph g;
        Node in;
        in.id = "in";
        in.kind = Node::Kind::Input;
        in.value = InputValue::bytes(store, bytes.data(), bytes.size());
        g.addNode(in);
        auto op = [&](const char* id, const char* opId, const char* from, const char* port) {
            Node x;
            x.id = id;
            x.op = opId;
            g.addNode(x);
            g.connect({{from, "out"}, {id, port}});
        };
        op("xor", "bits.logic.xor", "in", "in");
        op("rev", "bytes.order.reverse", "xor", "in");
        op("sha", "hash.sha2.digest", "rev", "in");
        ev.load(g);
        // OpenSSL finds its SHA-2 at the first use. ThreadSanitizer doesn't see how it hands that
        // to other threads, as it isn't built with it, so the first use is over before they start.
        Request first;
        first.node = "sha";
        TicketPtr digest = ev.request(first);
        ev.waitIdle(60000);
        digest.reset();
        auto reader = [&](int w) {
            std::mt19937_64 rng(static_cast<uint64_t>(w) * 53 + 11);
            const char* nodes[] = {"xor", "rev", "sha"};
            std::vector<TicketPtr> held;
            for (int i = 0; i < rounds; ++i) {
                Request rq;
                rq.node = nodes[rng() % 3];
                rq.offset = rng() % (200u << 10);
                rq.length = 1 + rng() % (8u << 10);
                rq.pin = rng() % 2;
                held.push_back(ev.request(rq));
                for (uint64_t spin = rng() % 2000; spin; --spin)
                    std::atomic_signal_fence(std::memory_order_seq_cst);
                if (held.size() < 4) continue;
                (held.front()->done() ? answered : dropped)++;
                held.erase(held.begin());
            }
        };
        std::atomic<bool> stop{false};
        std::thread editor([&] {
            uint8_t key = 0;
            while (!stop) {
                Edit e;
                e.kind = Edit::Kind::SetParam;
                e.nodeId = "xor";
                e.param = "key";
                e.value = RawParam::ofBytes({++key});
                ev.edit(e);
                (void)ev.describe();
            }
        });
        std::vector<std::thread> ts;
        for (int w = 0; w < threads; ++w) ts.emplace_back(reader, w);
        for (auto& th : ts) th.join();
        stop = true;
        editor.join();
        t.check(ev.waitIdle(60000), "tickets let go of under threads: idle at the end");
    }
    std::printf("    tickets: %d answered, %d let go of before\n", answered.load(), dropped.load());
    t.check(answered > 0 && dropped > 0, "tickets let go of under threads: before and after");
    t.check(store.stats().chunksLive == 0, "tickets let go of under threads: every chunk freed");
}

// Equal repeating nodes edited while the workers run them: one that is changed or cut off mostly
// leaves its run to the others. After the last edit each has its own value, and nothing waits on.
void editStress(Tally& t, const std::string& spillRoot, int threads, int rounds) {
    StoreConfig c;
    c.memoryBudget = 64u << 20;
    c.chunkSize = 64u << 10;
    c.spillRoot = spillRoot;
    Store store(c);
    Watchdog watchdog;
    watchdog.arm(std::chrono::seconds(120), "edits under threads");
    int wrong = 0, late = 0;
    {
        ThreadPoolExecutor exec(threads, 1);
        Evaluator ev(store, exec);
        constexpr size_t kSize = 3000;
        const std::vector<uint8_t> bytes(kSize, 0x40);
        const std::vector<NodeId> nodes{"a", "b", "c", "d"};
        std::map<NodeId, std::vector<uint8_t>> key;
        std::set<NodeId> cut;
        Graph g;
        Node in;
        in.id = "in";
        in.kind = Node::Kind::Input;
        in.value = InputValue::bytes(store, bytes.data(), bytes.size());
        g.addNode(in);
        for (auto& id : nodes) {
            Node x;
            x.id = id;
            x.op = "bits.logic.xor";
            x.params["key"] = RawParam::ofBytes(key[id] = {1});
            x.repeat = RepeatMode{};
            x.repeat->until = RepeatMode::Until::Count;
            x.repeat->max = 5; // an odd number of passes: the key once
            g.addNode(x);
            g.connect({{"in", "out"}, {id, "in"}});
        }
        ev.load(g);
        std::mt19937_64 rng(7);
        auto ask = [&](const NodeId& id) {
            Request rq;
            rq.node = id;
            return ev.request(rq);
        };
        for (int i = 0; i < rounds; ++i) {
            // Every node on a key that no round before had, so that none finds its value kept
            auto setKey = [&](const NodeId& id, uint8_t last) {
                Edit e;
                e.kind = Edit::Kind::SetParam;
                e.nodeId = id;
                e.param = "key";
                key[id] = {static_cast<uint8_t>(i), static_cast<uint8_t>(i >> 8), last};
                e.value = RawParam::ofBytes(key[id]);
                return e;
            };
            std::vector<Edit> all;
            for (auto& id : nodes) all.push_back(setKey(id, 1));
            ev.edit(all);
            std::vector<TicketPtr> held;
            for (int k = 0; k < 6; ++k) {
                held.push_back(ask(nodes[rng() % nodes.size()]));
                for (uint64_t spin = rng() % 20000; spin; --spin)
                    std::atomic_signal_fence(std::memory_order_seq_cst);
                if (rng() % 5 == 0) held.back()->cancel();
                const NodeId id = nodes[rng() % nodes.size()];
                Edit e;
                if (rng() % 2) {
                    e = setKey(id, static_cast<uint8_t>(1 + rng() % 3));
                } else if (cut.erase(id)) {
                    e.kind = Edit::Kind::Connect;
                    e.wire = {{"in", "out"}, {id, "in"}};
                } else {
                    cut.insert(id);
                    e.kind = Edit::Kind::Disconnect;
                    e.wire.to = {id, "in"};
                }
                ev.edit(e);
            }
            std::map<NodeId, TicketPtr> last;
            for (auto& id : nodes) last[id] = ask(id);
            for (auto& [id, tk] : last) {
                if (!tk->wait(20000)) {
                    ++late;
                    continue;
                }
                const bool value = tk->outcome() == Ticket::Outcome::Value;
                std::vector<uint8_t> got(value ? static_cast<size_t>(tk->window().size()) : 0);
                if (!got.empty()) tk->window().read(0, got.size(), got.data());
                bool same = value != (cut.count(id) > 0);
                for (size_t k = 0; k < got.size(); ++k)
                    same = same && got[k] == (0x40 ^ key[id][k % 3]);
                wrong += !same;
            }
            for (auto& tk : held) late += !tk->wait(20000);
            if (late) break;
        }
        t.check(ev.waitIdle(20000), "edits under threads: idle at the end");
    }
    t.check(!late, "edits under threads: every ticket is answered");
    t.check(!wrong, "edits under threads: each node has its own value (" + std::to_string(wrong) +
                        " wrong)");
    t.check(store.stats().chunksLive == 0, "edits under threads: every chunk freed");
}

} // namespace

void runConcurrencyTests(Tally& t, const std::string& spillRoot, int scale) {
    storeStress(t, spillRoot, 8, 60 * scale);
    evaluatorStress(t, spillRoot, 6, 40 * scale);
    ticketStress(t, spillRoot, 6, 12000 * scale);
    editStress(t, spillRoot, 4, 400 * scale);
}

} // namespace bineye::bitsmixer::test

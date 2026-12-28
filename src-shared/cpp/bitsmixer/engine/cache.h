#pragma once
// The cache (bitsmixer-nodes.md 3.3, bitsmixer.md 14.2): finished values by key, in the value pool
// (value_pool.h), so in one budget with the store: their chunks sit in the store's LRU and spill
// under pressure, and whole values are dropped when the spill is full. A held value is never
// dropped (a pinned window keeps its chunks in memory too, evaluator.h).
//
// The key of an op node's output is BLAKE3 of:
// - the op's id and `version` (see below), and its format descriptions' versions;
// - its parameters, normalised: defaults filled in, enums as their value ids, parameters hidden by
//   `visibleWhen` dropped, so two nodes that do the same thing share a key;
// - its inputs' keys, by port; a wired parameter's key is its input's key, never its value;
// - the chunk hash's algorithm id (14.5.2), so the hash can change later;
// - the node's effective output limits (its output budget and its time): a value cut at a limit
//   is another value than the whole one, and what's computed from it differs too;
// - the output port.
// An input's key is its own (graph.h): the structural key of bytes in memory, or the host's
// identity for a file. A bypassed node's key is its input's, so the cache downstream hits.
//
// An op's version, and a description's, counts releases (check-version-bump.mjs), so two
// development builds can give different results under the same version, and so the same key.
// Results are therefore never kept longer than the running engine. If they are ever saved to disk
// or shared between engines, the key must also hold the engine's build stamp (lib/engine-stamp.ts).
//
// Keys never leave the engine (14.5.2's guard rails): no accessor gives their bits.
#include "params.h"
#include "run.h"
#include "value_pool.h"

#include <atomic>
#include <string>
#include <vector>

namespace bineye::bitsmixer {

// An input of the key: a port or a wired parameter, by id, and its value's key (absent: nothing
// is wired there)
struct KeyInput {
    std::string id;
    bool present = false;
    ValueKey key;
};

// What a run takes from the graph beside its inputs' bytes, which say nothing about it: the types
// of one run's inputs and outputs, the ports that give one item a run, in their order, and the
// parameters that take a list whole
struct RunTypes {
    std::vector<ValueType> inputs;
    std::vector<VType> outputs;
    std::vector<std::string> lifted, listParams;
    int part = -1; // the output it makes apart (PortSpec::apart), -1 for a run of the others
};

// The key of an op's run (all its outputs); the parameters normalised as above. Wired parameters
// are named in `inputs` and left out of the parameters. Parameters the spec refuses are hashed as
// they were given: the run will end in their error.
ValueKey opRunKey(const OpSpec& spec, ChunkHashAlgo algo, const RawParams& params,
                  const std::vector<KeyInput>& inputs, const EffectiveLimits& limits,
                  const RunTypes& types = {});
// One output's key
ValueKey outputKey(const ValueKey& run, size_t port);
// A finished value's key by its content (its structural key, scheme A): the evaluator keys a node
// by its inputs' contents when they're finished first, which gives early cutoff (ENGINE.md)
ValueKey contentKey(const Rope& value);

class Cache {
public:
    explicit Cache(Store& store) : pool_(store) {}

    bool get(const ValueKey& key, Rope& out) { return pool_.get(key, out); }
    void put(const ValueKey& key, const Rope& value, const ValueKey& run = {}) {
        pool_.put(key, value, run);
    }
    bool contains(const ValueKey& key) { return pool_.contains(key); }
    bool forget(const ValueKey& key) { return pool_.forget(key); }
    void hold(const ValueKey& key) { pool_.hold(key); }
    void release(const ValueKey& key) { pool_.release(key); }
    void tag(const ValueKey& key, const std::vector<std::string>& sources) {
        if (!sources.empty()) pool_.tag(key, sources);
    }
    size_t dropSource(const std::string& identity) { return pool_.dropSource(identity); }
    size_t count() { return pool_.count(); }
    uint64_t dropped() const { return pool_.dropped(); }
    ValuePool& pool() { return pool_; }

private:
    ValuePool pool_;
};

} // namespace bineye::bitsmixer

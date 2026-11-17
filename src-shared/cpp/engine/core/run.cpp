#include "run.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <stdexcept>

namespace bm {

namespace {

struct Prepared {
    ParamSet params;
    std::vector<Value> inputs;
    Limits limits;
};

Prepared prepare(const OpSpec& spec, const RawParams& raw, const RunInputs& given) {
    RawParams merged = raw;
    for (auto& [name, rope] : given) {
        if (spec.inputIndex(name) >= 0) continue;
        const ParamSpec* p = spec.param(name);
        if (!p || !p->wirable) throw InputError(engine_errors::paramUnknown, {{"name", name}});
        // A wired parameter: the wire wins. Its value is small by nature (a key, an IV).
        if (rope.size() > kMaxWiredParam) {
            throw LimitError(engine_errors::limitInput, {{"size", byteCount(rope.size())},
                                                         {"max", byteCount(kMaxWiredParam)}});
        }
        checkLength(name, p->portConstraint, rope.size());
        std::vector<uint8_t> bytes(static_cast<size_t>(rope.size()));
        rope.read(0, bytes.size(), bytes.data());
        if (p->type == ParamType::Bytes) {
            merged[name] = RawParam::ofBytes(std::move(bytes));
        } else {
            merged[name] = RawParam::ofString(std::string(bytes.begin(), bytes.end()));
        }
    }
    Prepared out{ParamSet::validate(spec, merged), {}, {}};
    uint64_t total = 0;
    for (auto& port : spec.inputs) {
        auto it = given.find(port.id);
        if (it == given.end()) {
            if (!port.optional) throw InputError(engine_errors::inputMissing, {{"name", port.id}});
            out.inputs.emplace_back();
            continue;
        }
        checkLength(port.id, port.constraint, it->second.size());
        if (spec.maxInput >= 0 && it->second.size() > static_cast<uint64_t>(spec.maxInput)) {
            throw LimitError(engine_errors::limitInput, {{"size", byteCount(it->second.size())},
                                                         {"max", byteCount(spec.maxInput)}});
        }
        total += it->second.size();
        out.inputs.emplace_back(it->second);
    }
    uint64_t budget = UINT64_MAX;
    if (spec.outputBudgetRatio > 0) {
        double b = std::ceil(static_cast<double>(total) * spec.outputBudgetRatio);
        budget = b >= 1.8e19 ? UINT64_MAX : static_cast<uint64_t>(b);
    }
    if (spec.outputBudgetAbsolute >= 0) {
        budget = std::min(budget, static_cast<uint64_t>(spec.outputBudgetAbsolute));
    }
    out.limits.outputBudget = budget;
    out.limits.maxInput = spec.maxInput;
    return out;
}

// A small, seeded generator for the random cuts (not for anything secret)
uint64_t nextRandom(uint64_t& s) {
    s ^= s << 13;
    s ^= s >> 7;
    s ^= s << 17;
    return s;
}

void feed(OpContext& ctx, StreamingOp& op, const Rope& rope, uint64_t from, const FeedPlan& plan) {
    uint64_t size = rope.size();
    ctx.progress.set(from, size);
    if (plan.kind == FeedPlan::Kind::Rope) {
        for (size_t k = rope.findPiece(from); k < rope.pieceCount(); ++k) {
            ctx.checkCancel();
            const Piece& p = rope.piece(k);
            uint64_t start = rope.pieceStart(k);
            auto skip = static_cast<size_t>(from > start ? from - start : 0);
            ChunkPin pin(p.chunk);
            op.push(ctx, ByteSpan{pin.data() + p.offset + skip, p.length - skip});
            ctx.progress.set(start + p.length, size);
        }
        return;
    }
    uint64_t state = plan.seed * 0x9E3779B97F4A7C15ull + 1;
    std::vector<uint8_t> temp;
    for (uint64_t off = from; off < size;) {
        ctx.checkCancel();
        size_t want = std::max<size_t>(plan.size, 1);
        if (plan.kind == FeedPlan::Kind::Random) want = 1 + nextRandom(state) % want;
        auto n = static_cast<size_t>(std::min<uint64_t>(want, size - off));
        // Inside one piece: no copy. Across pieces: a copy (only the checks cut this way).
        SpanPin span(rope, off);
        if (off - span.start() + n <= span.size()) {
            op.push(ctx, ByteSpan{span.data() + (off - span.start()), n});
        } else {
            temp.resize(n);
            rope.read(off, n, temp.data());
            op.push(ctx, ByteSpan{temp.data(), n});
        }
        off += n;
        ctx.progress.set(off, size);
    }
}

std::vector<ChunkSink> makeSinks(Store& store, const OpSpec& spec, const Limits& limits) {
    std::vector<ChunkSink> sinks;
    sinks.reserve(spec.outputs.size());
    for (size_t i = 0; i < spec.outputs.size(); ++i) sinks.emplace_back(store, limits.outputBudget);
    return sinks;
}

} // namespace

RunResult runOp(Store& store, const OpSpec& spec, const RawParams& params, const RunInputs& inputs,
                const RunOptions& options) {
    Prepared pr = prepare(spec, params, inputs);
    std::vector<ChunkSink> sinks = makeSinks(store, spec, pr.limits);
    CancelToken never;
    Progress progress;
    OpContext ctx(spec, pr.params, pr.inputs, sinks,
                  options.progress ? *options.progress : progress,
                  options.cancel ? *options.cancel : never, pr.limits);
    std::unique_ptr<Op> op = spec.make();
    if (spec.shape == Shape::Whole) {
        auto* whole = dynamic_cast<WholeOp*>(op.get());
        if (!whole) throw std::logic_error(spec.id + ": a whole op must be a WholeOp");
        ctx.checkCancel();
        whole->run(ctx);
    } else if (spec.shape == Shape::Streaming) {
        auto* streaming = dynamic_cast<StreamingOp*>(op.get());
        if (!streaming) throw std::logic_error(spec.id + ": a streaming op must be a StreamingOp");
        streaming->begin(ctx);
        if (!pr.inputs.empty()) feed(ctx, *streaming, pr.inputs[0].rope(), 0, options.feed);
        ctx.checkCancel();
        streaming->end(ctx);
    } else {
        throw std::logic_error(spec.id + ": the engine doesn't run this shape yet");
    }
    RunResult result;
    for (auto& s : sinks) result.outputs.push_back(s.finish());
    return result;
}

Rope runFrom(Store& store, const OpSpec& spec, const RawParams& params, const RunInputs& inputs,
             uint64_t offset, uint64_t n) {
    if (!spec.seekable) throw std::logic_error(spec.id + " isn't seekable");
    Prepared pr = prepare(spec, params, inputs);
    std::vector<ChunkSink> sinks = makeSinks(store, spec, pr.limits);
    CancelToken never;
    Progress progress;
    OpContext ctx(spec, pr.params, pr.inputs, sinks, progress, never, pr.limits);
    std::unique_ptr<Op> op = spec.make();
    if (spec.shape == Shape::Streaming) {
        auto* streaming = dynamic_cast<StreamingOp*>(op.get());
        if (!streaming) throw std::logic_error(spec.id + ": a streaming op must be a StreamingOp");
        SeekPoint sp = streaming->seek(ctx, offset);
        streaming->beginAt(ctx, sp.input);
        if (!pr.inputs.empty()) feed(ctx, *streaming, pr.inputs[0].rope(), sp.input, FeedPlan{});
        streaming->end(ctx);
        Rope all = sinks[0].finish();
        return all.slice(sp.skip, sp.skip + n);
    }
    auto* whole = dynamic_cast<WholeOp*>(op.get());
    if (!whole) throw std::logic_error(spec.id + ": a whole op must be a WholeOp");
    std::vector<uint8_t> window(static_cast<size_t>(n));
    if (!whole->readWindow(ctx, offset, window.size(), window.data())) {
        throw std::logic_error(spec.id + ": readWindow refused a window");
    }
    sinks[0].write(window.data(), window.size());
    return sinks[0].finish();
}

} // namespace bm

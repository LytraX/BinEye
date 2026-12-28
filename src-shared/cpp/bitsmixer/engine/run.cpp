#include "run.h"

#include "core/number.h"
#include "core/platform.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <stdexcept>
#include <type_traits>

namespace bineye::bitsmixer {

void CancelToken::setDeadline(int64_t ms) {
    limitMs_ = ms;
    if (ms < 0) return;
    auto now = std::chrono::steady_clock::now().time_since_epoch();
    deadlineNs_ = std::chrono::duration_cast<std::chrono::nanoseconds>(now).count() + ms * 1000000;
}

void CancelToken::checkDeadline() const {
    auto now = std::chrono::steady_clock::now().time_since_epoch();
    if (std::chrono::duration_cast<std::chrono::nanoseconds>(now).count() > deadlineNs_) {
        throw LimitError(engine_errors::limitTime, {{"limit", std::to_string(limitMs_)}});
    }
}

uint64_t OpContext::memoryAvailable() const {
    return std::min(store_ ? store_->roomForOp() : plat::memoryForOps(), memoryLimit);
}

Store& OpContext::store() const {
    if (!store_) throw std::logic_error(spec.id + ": this run has no store for a list's index");
    return *store_;
}

VType OpContext::outputType(size_t index) const {
    if (index < outputTypes_.size()) return outputTypes_[index];
    return declaredOutputType(spec, index, {}, {});
}

ValueType OpContext::inputType(size_t index) const {
    if (index < inputTypes_.size()) return inputTypes_[index];
    return spec.inputs.at(index).type;
}

VType declaredOutputType(const OpSpec& s, size_t o, const std::map<std::string, VType>& inputs,
                         const RawParams& params) {
    const PortSpec& port = s.outputs.at(o);
    if (port.itemParam >= 0) {
        const ParamSpec& p = s.params[static_cast<size_t>(port.itemParam)];
        std::string v = p.defaultValue.s;
        if (auto it = params.find(p.id);
            it != params.end() && it->second.kind == RawParam::Kind::String)
            v = it->second.s;
        ValueType t = v == "text"     ? ValueType::Text
                      : v == "number" ? ValueType::Number
                      : v == "bool"   ? ValueType::Bool
                                      : ValueType::Bytes;
        return VType::listOf(t);
    }
    if (port.typeOf >= 0) {
        const PortSpec& src = s.inputs[static_cast<size_t>(port.typeOf)];
        ValueType base = src.type == ValueType::List
                             ? (src.items.empty() ? ValueType::Bytes : src.items[0])
                             : src.type;
        if (auto it = inputs.find(src.id); it != inputs.end()) base = it->second.base;
        return port.type == ValueType::List ? VType::listOf(base) : VType(base);
    }
    if (port.type == ValueType::List)
        return VType::listOf(port.items.empty() ? ValueType::Bytes : port.items[0]);
    return port.type;
}

EffectiveLimits effectiveLimits(const OpSpec& spec, const NodeLimits& node) {
    EffectiveLimits e;
    e.outputRatio = spec.outputBudgetRatio;
    e.outputAbsolute = spec.outputBudgetAbsolute;
    e.maxInput = spec.maxInput;
    auto apply = [](const LimitOverride& o, auto& field, auto none) {
        using T = std::decay_t<decltype(field)>;
        if (o.kind == LimitOverride::Kind::None) field = none;
        if (o.kind == LimitOverride::Kind::Value) field = static_cast<T>(o.value);
    };
    apply(node.outputRatio, e.outputRatio, 0.0);
    apply(node.outputAbsolute, e.outputAbsolute, int64_t{-1});
    apply(node.maxInput, e.maxInput, int64_t{-1});
    apply(node.timeMs, e.timeMs, int64_t{-1});
    return e;
}

uint64_t outputBudget(const EffectiveLimits& lim, uint64_t total) {
    uint64_t budget = UINT64_MAX;
    if (lim.outputRatio > 0 && total != UINT64_MAX) {
        double b = std::ceil(static_cast<double>(total) * lim.outputRatio);
        budget = b >= 1.8e19 ? UINT64_MAX : static_cast<uint64_t>(b);
    }
    if (lim.outputAbsolute >= 0) {
        budget = std::min(budget, static_cast<uint64_t>(lim.outputAbsolute));
    }
    return budget;
}

PreparedRun prepareRun(const OpSpec& spec, const RawParams& raw, const RunInputs& given,
                       const EffectiveLimits& lim, const StreamedInput& streamed,
                       const std::vector<std::string>& listParams) {
    RawParams merged = raw;
    auto wholeList = [&](const std::string& name) {
        return std::find(listParams.begin(), listParams.end(), name) != listParams.end();
    };
    for (auto& [name, rope] : given) {
        if (spec.inputIndex(name) >= 0) continue;
        const ParamSpec* p = spec.param(name);
        if (!p || !p->wirable) throw InputError(engine_errors::paramUnknown, {{"name", name}});
        // A wired parameter: the wire wins. Its value is small by nature (a key, an IV).
        if (rope.size() > kMaxWiredParam) {
            throw LimitError(engine_errors::limitInput, {{"size", byteCount(rope.size())},
                                                         {"max", byteCount(kMaxWiredParam)}});
        }
        // A list taken whole: the op reads it (ParamSet::wiredList); the field keeps its value
        if (wholeList(name) && p->asPort().takesList()) continue;
        checkLength(name, p->portConstraint, rope.size());
        std::vector<uint8_t> bytes(static_cast<size_t>(rope.size()));
        rope.read(0, bytes.size(), bytes.data());
        if (p->type == ParamType::Int && p->portType == ValueType::Number) {
            // A number wired into an int (Item at's index; every size, count, offset, length,
            // amount and shift): an integer in the parameter's range. A float is
            // refused, whatever its fraction, and so is a value out of the range: never rounded,
            // never clamped. Both errors name the parameter and the value
            number::ReadResult r = number::read(bytes);
            if (r.why == "numberKind")
                throw InputError(engine_errors::numberKind, {{"kind", std::to_string(r.kind)}});
            if (!r.why.empty()) throw InputError(engine_errors::numberInvalid, {});
            // The value as the message shows it: a float with ".0" when its digits would read as
            // an integer, as Format JSON writes one
            std::string shown = number::text(bytes);
            if (r.value.kind == number::Kind::Float && std::isfinite(r.value.f) &&
                shown.find_first_of(".eE") == std::string::npos)
                shown += ".0";
            if (r.value.kind == number::Kind::Float)
                throw InputError(engine_errors::wiredFloat, {{"name", name}, {"value", shown}});
            auto range = [&] {
                return InputError(
                    engine_errors::wiredRange,
                    {{"name", name},
                     {"value", shown},
                     {"min", std::to_string(p->imin)},
                     {"max", p->uintRange ? std::to_string(p->umax) : std::to_string(p->imax)}});
            };
            // Two's complement, little-endian: past 64 bits it must be a sign extension
            const std::vector<uint8_t>& b = r.value.bits;
            uint64_t u = 0;
            for (size_t k = 0; k < std::min<size_t>(8, b.size()); ++k)
                u |= uint64_t{b[k]} << (8 * k);
            bool neg = r.value.negative && !b.empty() && (b.back() & 0x80);
            if (b.size() < 8 && neg) u |= ~uint64_t{0} << (8 * b.size());
            for (size_t k = 8; k < b.size(); ++k)
                if (b[k] != (neg ? 0xFF : 0x00)) throw range();
            // The range compared as integers: a uint64 parameter (a seed to 2^64 - 1)
            // takes a value past INT64_MAX, every other one an int64
            if (p->uintRange) {
                if (neg || u < static_cast<uint64_t>(p->imin) || u > p->umax) throw range();
                merged[name] = RawParam::ofUInt(u);
                continue;
            }
            int64_t v = static_cast<int64_t>(u);
            if (!neg && v < 0) throw range();
            if (v < p->imin || v > p->imax) throw range();
            merged[name] = RawParam::ofInt(v);
            continue;
        }
        if (p->type == ParamType::Text && p->portType == ValueType::Number) {
            // A number wired into a number typed as text (Range's From, To and Step):
            // its text, the kind kept (a float with ".0" when its digits would read as an
            // integer), so the op reads it with the one number reader
            number::ReadResult r = number::read(bytes);
            if (r.why == "numberKind")
                throw InputError(engine_errors::numberKind, {{"kind", std::to_string(r.kind)}});
            if (!r.why.empty()) throw InputError(engine_errors::numberInvalid, {});
            std::string text = number::text(bytes);
            if (r.value.kind == number::Kind::Float && std::isfinite(r.value.f) &&
                text.find_first_of(".eE") == std::string::npos)
                text += ".0";
            merged[name] = RawParam::ofString(std::move(text));
            continue;
        }
        if (p->type == ParamType::Bytes) {
            merged[name] = RawParam::ofBytes(std::move(bytes));
        } else {
            merged[name] = RawParam::ofString(std::string(bytes.begin(), bytes.end()));
        }
    }
    PreparedRun out{ParamSet::validate(spec, merged), {}, {}};
    for (auto& [name, rope] : given) {
        if (spec.inputIndex(name) >= 0) continue;
        out.params.setWired(name);
        if (wholeList(name) && spec.param(name)->asPort().takesList())
            out.params.setWiredList(name, rope);
    }
    uint64_t total = 0;
    for (size_t k = 0; k < spec.inputs.size(); ++k) {
        const PortSpec& port = spec.inputs[k];
        if (static_cast<int>(k) == streamed.index) {
            total = streamed.sizeBound == UINT64_MAX || total == UINT64_MAX
                        ? UINT64_MAX
                        : total + streamed.sizeBound;
            out.inputs.emplace_back();
            continue;
        }
        auto it = given.find(port.id);
        if (it == given.end()) {
            if (!port.optional) throw InputError(engine_errors::inputMissing, {{"name", port.id}});
            out.inputs.emplace_back();
            continue;
        }
        checkLength(port.id, port.constraint, it->second.size());
        if (lim.maxInput >= 0 && it->second.size() > static_cast<uint64_t>(lim.maxInput)) {
            throw LimitError(engine_errors::limitInput, {{"size", byteCount(it->second.size())},
                                                         {"max", byteCount(lim.maxInput)}});
        }
        if (total != UINT64_MAX) total += it->second.size();
        out.inputs.emplace_back(it->second);
    }
    out.limits.outputBudget = outputBudget(lim, total);
    out.limits.maxInput = lim.maxInput;
    out.limits.timeMs = lim.timeMs;
    return out;
}

std::vector<ChunkSink> makeSinks(Store& store, const OpSpec& spec, const Limits& limits) {
    std::vector<ChunkSink> sinks;
    sinks.reserve(spec.outputs.size());
    for (size_t i = 0; i < spec.outputs.size(); ++i) sinks.emplace_back(store, limits.outputBudget);
    return sinks;
}

namespace {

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

} // namespace

RunResult runOp(Store& store, const OpSpec& spec, const RawParams& params, const RunInputs& inputs,
                const RunOptions& options) {
    OpMemoryScope memory(store);
    // A wired parameter given a list, whose port accepts one, takes it whole (as the graph's
    // typing says); one that doesn't would be run per item by the evaluator
    std::vector<std::string> listParams;
    for (const ParamSpec& p : spec.params) {
        auto it = options.inputTypes.find(p.id);
        if (p.wirable && it != options.inputTypes.end() && it->second.list &&
            p.asPort().takesList())
            listParams.push_back(p.id);
    }
    PreparedRun pr = prepareRun(spec, params, inputs, effectiveLimits(spec, {}), {}, listParams);
    std::vector<ChunkSink> sinks = makeSinks(store, spec, pr.limits);
    CancelToken never;
    Progress progress;
    std::vector<VType> types;
    for (size_t o = 0; o < spec.outputs.size(); ++o)
        types.push_back(declaredOutputType(spec, o, options.inputTypes, params));
    std::vector<ValueType> inTypes;
    for (const PortSpec& p : spec.inputs) {
        auto it = options.inputTypes.find(p.id);
        // A list into a single-value port that takes it whole is `list`, as the graph's typing
        // says
        bool wholeList = it != options.inputTypes.end() && it->second.list &&
                         p.type != ValueType::List && p.takesList();
        inTypes.push_back(wholeList                        ? ValueType::List
                          : it != options.inputTypes.end() ? it->second.base
                                                           : p.type);
    }
    OpContext ctx(spec, pr.params, pr.inputs, sinks,
                  options.progress ? *options.progress : progress,
                  options.cancel ? *options.cancel : never, pr.limits, &store, types, inTypes);
    std::vector<bool> absent;
    for (size_t o = 0; o < spec.outputs.size(); ++o)
        absent.push_back((spec.outputs[o].apart ? static_cast<int>(o) : -1) != options.part);
    ctx.setAbsent(std::move(absent));
    std::unique_ptr<Op> op = spec.make();
    if (spec.shape == Shape::Whole) {
        auto* whole = dynamic_cast<WholeOp*>(op.get());
        if (!whole) throw std::logic_error(spec.id + ": a whole op must be a WholeOp");
        ctx.checkCancel();
        if (options.memoryLimit) ctx.memoryLimit = options.memoryLimit;
        ctx.kept = options.kept;
        if (options.stepBytes) {
            while (!whole->stepWithSourceCache(ctx, options.stepBytes)) {
                if (options.afterStep) options.afterStep();
                ctx.checkCancel();
            }
        } else {
            withSourceCache(ctx, [&] { whole->run(ctx); });
        }
    } else if (spec.shape == Shape::Streaming) {
        auto* streaming = dynamic_cast<StreamingOp*>(op.get());
        if (!streaming) throw std::logic_error(spec.id + ": a streaming op must be a StreamingOp");
        streaming->begin(ctx);
        if (!pr.inputs.empty()) feed(ctx, *streaming, pr.inputs[0].rope(), 0, options.feed);
        ctx.checkCancel();
        ctx.checkInputSources();
        streaming->end(ctx);
    } else {
        throw std::logic_error(spec.id + ": the engine doesn't run this shape yet");
    }
    RunResult result;
    for (auto& s : sinks) result.outputs.push_back(s.finish());
    for (size_t p = 0; p < spec.outputs.size(); ++p) {
        if (auto* f = ctx.outputFailure(p)) result.failures[p] = {f->key, f->values};
    }
    return result;
}

std::optional<Rope> runFrom(Store& store, const OpSpec& spec, const RawParams& params,
                            const RunInputs& inputs, uint64_t offset, uint64_t n) {
    OpMemoryScope memory(store);
    if (!spec.seekable) throw std::logic_error(spec.id + " isn't seekable");
    PreparedRun pr = prepareRun(spec, params, inputs, effectiveLimits(spec, {}));
    std::vector<ChunkSink> sinks = makeSinks(store, spec, pr.limits);
    CancelToken never;
    Progress progress;
    OpContext ctx(spec, pr.params, pr.inputs, sinks, progress, never, pr.limits, &store);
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
    bool read;
    withSourceCache(ctx,
                    [&] { read = whole->readWindow(ctx, offset, window.size(), window.data()); });
    if (!read) return std::nullopt;
    sinks[0].write(window.data(), window.size());
    return sinks[0].finish();
}

int64_t wholeWindowSize(Store& store, const OpSpec& spec, const RawParams& params,
                        const RunInputs& inputs) {
    PreparedRun pr = prepareRun(spec, params, inputs, effectiveLimits(spec, {}));
    std::vector<ChunkSink> sinks = makeSinks(store, spec, pr.limits);
    CancelToken never;
    Progress progress;
    OpContext ctx(spec, pr.params, pr.inputs, sinks, progress, never, pr.limits, &store);
    std::unique_ptr<Op> op = spec.make();
    auto* whole = dynamic_cast<WholeOp*>(op.get());
    if (!whole) throw std::logic_error(spec.id + ": a whole op must be a WholeOp");
    int64_t known;
    withSourceCache(ctx, [&] { known = whole->windowSize(ctx); });
    if (known < 0 && !pr.inputs.empty()) known = spec.outputSize.forInput(pr.inputs[0].size());
    return known;
}

} // namespace bineye::bitsmixer

#include "core/chunk_sink.h"
#include "engine/errors.h"
#include "record/convert.h"

#include <cstdlib>
#include <string>
#include <utility>

namespace {

using namespace bineye;
using namespace bineye::bitsmixer;

Store& store() {
    static Store s([] {
        StoreConfig c;
        c.spill = false;
        c.chunkSize = 4096;
        c.memoryBudget = 32u << 20;
        return c;
    }());
    return s;
}

struct Result {
    std::string text;
    std::string error;
    std::string path;
    std::string value;
    bool operator==(const Result&) const = default;
};

Result write(const Rope& rec, record::XmlWriteOptions options, uint64_t steps) {
    record::Reader r(rec);
    if (!r.valid()) return {{}, "notRecord", {}, {}};
    ChunkSink out(store(), 1u << 20);
    record::XmlWriteRun writer(r, std::move(options));
    try {
        while (!writer.step(steps, out)) {
        }
        Rope value = out.finish();
        std::string text(static_cast<size_t>(value.size()), '\0');
        value.read(0, text.size(), reinterpret_cast<uint8_t*>(text.data()));
        return {std::move(text), {}, {}, {}};
    } catch (const record::ConvertError& e) {
        return {{}, e.name, e.path, e.text};
    } catch (const OpError& e) {
        return {{}, e.key("format.xml.format"), {}, {}};
    }
}

} // namespace

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    if (!size || size > (64u << 10)) return 0;
    const Rope rec = ropeFromBytes(store(), data, size);
    for (auto convention : {record::XmlConvention::XmlToDict, record::XmlConvention::BadgerFish,
                            record::XmlConvention::JsonML}) {
        record::XmlWriteOptions options;
        options.convention = convention;
        options.layout = static_cast<record::XmlLayout>(data[0] % 3);
        options.declaration = (data[0] & 8) != 0;
        if (write(rec, options, 1 + data[0] % 7) != write(rec, options, UINT64_MAX)) std::abort();
    }
    return 0;
}

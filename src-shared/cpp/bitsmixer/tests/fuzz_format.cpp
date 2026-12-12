#include "detect/detect.h"

#include <cstdlib>
#include <cstring>

extern "C" int LLVMFuzzerTestOneInput(const uint8_t* data, size_t size) {
    using namespace bineye::detect;
    Source source{size, data, [](const void* bytes, uint64_t at, size_t n, uint8_t* out) {
                      std::memcpy(out, static_cast<const uint8_t*>(bytes) + at, n);
                      return n;
                  }};
    for (bool complete : {true, false}) {
        source.complete = complete;
        Work work;
        const auto result = detect(source, &work);
        if (result.complete != complete || result != detect(source)) std::abort();
        for (const auto& match : result.matches)
            if (!match.length || match.offset > size || match.length > size - match.offset)
                std::abort();
    }
    return 0;
}

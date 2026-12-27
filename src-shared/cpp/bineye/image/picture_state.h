#pragma once
// What a walk found, as bytes for a later walk of this build (PictureFile::found): one list of
// fields, written by Saver and read by Loader.
#include "image/picture.h"

#include <cstring>
#include <iterator>
#include <type_traits>

namespace bineye::image::state {

// What can end a walk that keeps what came before it
inline constexpr const char* kFaults[] = {
    "fileEnds",    "notChunk",   "checksum",     "badLength",  "misplaced",
    "noFrameData", "frameCount", "unknownChunk", "frameOrder", "frameOutside",
    "frameRules",  "badSegment", "badSize"};

inline size_t faultId(const Fault& f) {
    size_t id = 0;
    while (id < std::size(kFaults) && std::strcmp(kFaults[id], f.id) != 0) ++id;
    return id;
}
inline bool known(const std::optional<Fault>& f) {
    return !f || faultId(*f) < std::size(kFaults);
}

struct Saver {
    static constexpr bool kLoads = false;
    std::vector<uint8_t>& out;
    void raw(const void* p, size_t n) {
        const auto* b = static_cast<const uint8_t*>(p);
        out.insert(out.end(), b, b + n);
    }
};
struct Loader {
    static constexpr bool kLoads = true;
    const uint8_t* p;
    void raw(void* to, size_t n) {
        if (n) std::memcpy(to, p, n);
        p += n;
    }
};

template <class A, class T>
void one(A& a, T& v) {
    static_assert(std::is_trivially_copyable_v<T>);
    a.raw(&v, sizeof v);
}
template <class A, class V>
void list(A& a, V& v) {
    uint64_t n = v.size();
    one(a, n);
    v.resize(static_cast<size_t>(n));
    a.raw(v.data(), v.size() * sizeof v[0]);
}
template <class A, class T, class F>
void maybe(A& a, std::optional<T>& v, F&& f) {
    bool has = v.has_value();
    one(a, has);
    if (!has) return;
    if (!v) v.emplace();
    f(*v);
}
template <class A>
void fault(A& a, std::optional<Fault>& v) {
    maybe(a, v, [&](Fault& f) {
        size_t id = 0;
        if constexpr (!A::kLoads) id = faultId(f);
        one(a, id);
        f.id = kFaults[id];
        uint64_t n = f.values.size();
        one(a, n);
        f.values.resize(static_cast<size_t>(n));
        for (auto& [name, value] : f.values) list(a, name), list(a, value);
    });
}

} // namespace bineye::image::state

// The small blocks of memory in WebAssembly: malloc, free and the rest of the program, over
// Emscripten's own (docs/en/architecture/bitsmixer/WEB.md, "Memory").
//
// Emscripten's malloc cuts a small block from the piece it split last, which is wherever the last
// large block was. What the engine keeps of a node or a value (its state, its key, its name) then
// lies between the chunks and the pictures, and stays when they go: a few KiB of it left no piece
// of 170 MB in a memory with 390 MB free. Here the small ones have regions of their own, and the
// rest of the memory is for the large.
//
// - The first region is taken with the first block, so it lies at the memory's start, and stays.
//   Another is taken when none has room, and given back once it's empty.
// - A region is pages. A page holds blocks of one size, or is part of a run of pages with one
//   larger block. A block has no header, and is aligned to 16.
// - Chunk buffers (platform_web.cpp) and aligned blocks are Emscripten's, small or not.
//
// One thread (no pthreads): no lock.
#ifdef __EMSCRIPTEN__

#include "small_blocks_web.h"

#include <emscripten/heap.h>
#include <malloc.h>

#include <algorithm>
#include <array>
#include <cstring>

namespace {

constexpr size_t kPage = 4096;
constexpr size_t kGranule = 64u << 10; // a region starts and ends at one
constexpr size_t kFirst = 8u << 20, kMore = 4u << 20;
// The largest one: the read cache's and the spill's buffers, and the worker's reserve, stay as long
// as a node's state does
constexpr size_t kLargest = 128u << 10;

// As many of a size as a page has room for beside its head
constexpr std::array<uint16_t, 22> kSizes = {16,  32,  48,  64,   80,   96,  112, 128,
                                             144, 160, 192, 224,  256,  288, 336, 400,
                                             496, 576, 672, 1008, 1344, 2032};
constexpr size_t kMostInPage = kSizes.back();
constexpr auto kClassOf = [] {
    std::array<uint8_t, kMostInPage / 16 + 1> of{};
    size_t c = 0;
    for (size_t i = 0; i < of.size(); ++i) {
        while (kSizes[c] < i * 16) ++c;
        of[i] = static_cast<uint8_t>(c);
    }
    return of;
}();

struct Given {
    Given* next;
};

// The start of a page of small blocks
struct Page {
    Page *next, *previous; // of its size, with room
    Given* given;          // back, to take again
    uint16_t used;
    uint16_t fresh; // the blocks never given out begin here
    uint8_t size;   // an index of kSizes
};
constexpr size_t kHead = 32;
static_assert(sizeof(Page) <= kHead);

// The start of a region
struct Region {
    Region* next;
    size_t bytes;
    uint32_t pages, freePages;
    uint32_t firstFree;                    // no free page before it
    std::array<Page*, kSizes.size()> open; // the pages of each size that have room
    // For each page: 0 free, kSmall, or the pages of its run, said by the run's first
    uint16_t run[1];
};
constexpr uint16_t kSmall = 0xffff;

Region* first = nullptr;
uint64_t freeBytes = 0; // in all regions
// For each granule of the memory: 0, or 1 + how many of its region come before it
std::array<uint16_t, (uint64_t{1} << 32) / kGranule> inRegion;

uint8_t* pageAt(Region* r, uint32_t page) {
    return reinterpret_cast<uint8_t*>(r) + page * kPage;
}

Region* regionOf(const void* p) {
    const uintptr_t granule = reinterpret_cast<uintptr_t>(p) / kGranule;
    const uint16_t at = inRegion[granule];
    return at ? reinterpret_cast<Region*>((granule - (at - 1)) * kGranule) : nullptr;
}

uint32_t pageOf(const Region* r, const void* p) {
    return static_cast<uint32_t>(
        (static_cast<const uint8_t*>(p) - reinterpret_cast<const uint8_t*>(r)) / kPage);
}

Region* addRegion(size_t bytes) {
    auto* r = static_cast<Region*>(emscripten_builtin_memalign(kGranule, bytes));
    if (!r) return nullptr;
    const auto pages = static_cast<uint32_t>(bytes / kPage);
    const size_t head = offsetof(Region, run) + pages * sizeof(uint16_t);
    std::memset(static_cast<void*>(r), 0, head);
    r->bytes = bytes;
    r->pages = pages;
    r->firstFree = static_cast<uint32_t>((head + kPage - 1) / kPage);
    r->freePages = pages - r->firstFree;
    r->run[0] = static_cast<uint16_t>(r->firstFree);
    freeBytes += uint64_t{r->freePages} * kPage;
    const uintptr_t granule = reinterpret_cast<uintptr_t>(r) / kGranule;
    for (size_t i = 0; i < bytes / kGranule; ++i)
        inRegion[granule + i] = static_cast<uint16_t>(i + 1);
    Region** last = &first;
    while (*last) last = &(*last)->next;
    return *last = r;
}

void dropRegion(Region* r) {
    Region** at = &first;
    while (*at != r) at = &(*at)->next;
    *at = r->next;
    freeBytes -= uint64_t{r->freePages} * kPage;
    std::fill_n(inRegion.begin() + reinterpret_cast<uintptr_t>(r) / kGranule, r->bytes / kGranule,
                uint16_t{0});
    emscripten_builtin_free(r);
}

// The first run of `n` free pages; 0: there's none
uint32_t takePages(Region* r, uint32_t n) {
    if (r->freePages < n) return 0;
    bool skipped = false;
    for (uint32_t at = r->firstFree, length = 0; at < r->pages;) {
        if (const uint16_t used = r->run[at]) {
            skipped |= length != 0;
            length = 0;
            at += used == kSmall ? 1 : used;
            continue;
        }
        ++at;
        if (++length < n) continue;
        const uint32_t start = at - n;
        r->run[start] = static_cast<uint16_t>(n);
        if (!skipped) r->firstFree = at;
        r->freePages -= n;
        freeBytes -= uint64_t{n} * kPage;
        return start;
    }
    return 0;
}

void givePages(Region* r, uint32_t start, uint32_t n) {
    r->run[start] = 0;
    r->firstFree = std::min(r->firstFree, start);
    r->freePages += n;
    freeBytes += uint64_t{n} * kPage;
    if (r != first && r->freePages + r->run[0] == r->pages) dropRegion(r);
}

void open(Region* r, Page* p) {
    Page*& list = r->open[p->size];
    p->previous = nullptr;
    p->next = list;
    if (list) list->previous = p;
    list = p;
}

void close(Region* r, Page* p) {
    (p->previous ? p->previous->next : r->open[p->size]) = p->next;
    if (p->next) p->next->previous = p->previous;
}

void* takeSmall(Region* r, uint8_t c) {
    Page* p = r->open[c];
    if (!p) {
        const uint32_t at = takePages(r, 1);
        if (!at) return nullptr;
        r->run[at] = kSmall;
        p = reinterpret_cast<Page*>(pageAt(r, at));
        *p = {nullptr, nullptr, nullptr, 0, kHead, c};
        open(r, p);
    }
    const uint16_t size = kSizes[c];
    void* block;
    if (p->given) {
        block = p->given;
        p->given = p->given->next;
    } else {
        block = reinterpret_cast<uint8_t*>(p) + p->fresh;
        p->fresh = static_cast<uint16_t>(p->fresh + size);
    }
    ++p->used;
    if (!p->given && p->fresh + size > kPage) close(r, p);
    return block;
}

void* takeFrom(Region* r, size_t n) {
    if (n <= kMostInPage) return takeSmall(r, kClassOf[(n + 15) / 16]);
    const uint32_t at = takePages(r, static_cast<uint32_t>((n + kPage - 1) / kPage));
    return at ? pageAt(r, at) : nullptr;
}

void* take(size_t n) {
    for (Region* r = first; r; r = r->next)
        if (void* p = takeFrom(r, n)) return p;
    Region* r = addRegion(first ? kMore : kFirst);
    return r ? takeFrom(r, n) : emscripten_builtin_malloc(n);
}

size_t sizeIn(Region* r, void* p) {
    const uint32_t at = pageOf(r, p);
    return r->run[at] == kSmall ? kSizes[reinterpret_cast<Page*>(pageAt(r, at))->size]
                                : r->run[at] * kPage;
}

void give(Region* r, void* block) {
    const uint32_t at = pageOf(r, block);
    if (r->run[at] != kSmall) return givePages(r, at, r->run[at]);
    auto* p = reinterpret_cast<Page*>(pageAt(r, at));
    const bool full = !p->given && p->fresh + kSizes[p->size] > kPage;
    auto* f = static_cast<Given*>(block);
    f->next = p->given;
    p->given = f;
    if (full) open(r, p);
    // The last page of its size stays: one block taken and given again and again costs no page
    if (--p->used || (r == first && r->open[p->size] == p && !p->next)) return;
    close(r, p);
    givePages(r, at, 1);
}

} // namespace

namespace bineye::plat {
uint64_t webSmallFree() {
    return freeBytes;
}

size_t webBlockSize(void* p) {
    Region* r = regionOf(p);
    return r ? sizeIn(r, p) : malloc_usable_size(p);
}
} // namespace bineye::plat

extern "C" {

void* malloc(size_t n) {
    return n <= kLargest ? take(n) : emscripten_builtin_malloc(n);
}

void free(void* p) {
    if (Region* r = regionOf(p))
        give(r, p);
    else
        emscripten_builtin_free(p);
}

void* calloc(size_t count, size_t size) {
    size_t n = 0;
    if (__builtin_mul_overflow(count, size, &n) || n > kLargest)
        return emscripten_builtin_calloc(count, size);
    void* p = take(n);
    return p ? std::memset(p, 0, n) : nullptr;
}

void* realloc(void* p, size_t n) {
    if (!p) return malloc(n);
    const bool small = regionOf(p) != nullptr;
    if (!small && n > kLargest) return emscripten_builtin_realloc(p, n);
    const size_t had = bineye::plat::webBlockSize(p);
    if (small && n <= had && n > had / 2) return p;
    void* q = malloc(n);
    if (!q) return nullptr;
    std::memcpy(q, p, std::min(had, n));
    free(p);
    return q;
}

} // extern "C"

#endif

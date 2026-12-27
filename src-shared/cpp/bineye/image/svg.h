#pragma once
// An SVG file's drawing as pixels: SVG 1.1's shapes, paths, groups, `use`, transforms, fills,
// strokes, clip paths, gradients and style sheets. What it leaves out is counted by name. Nothing
// is loaded and nothing runs: a reference goes only to the file itself, and of the entities that
// the file declares only those of plain text are read.
//
// In steps: the XML's record, the index of its elements, the style sheets, the walk that makes the
// canvas's list, and its rows.
#include "core/chunk_sink.h"
#include "core/rope.h"
#include "image/picture.h"
#include "image/svg_canvas.h"
#include "image/svg_style.h"

#include <cstdint>
#include <functional>
#include <memory>

namespace bineye::image::svg {

// Whether the file is one: its root is `<svg`, after nothing but white space, an XML declaration,
// comments and a DOCTYPE
bool isSvg(const Rope& file);

struct Options {
    uint32_t size = 1000; // the longer side, in pixels
    Colour ground{255, 255, 255, 255};
};

class Drawing {
public:
    // `file` and `store` must outlive it; `check` throws when the run is over
    Drawing(const Rope& file, Store& store, const Options& options, std::function<void()> check);
    ~Drawing();

    // About `bytes` of the work, the rows as R, G, B, A into `out`; true once done. Throws Fault
    // and LimitError
    bool step(uint64_t bytes, ChunkSink& out);

    // The rows' bytes so far, and all of them: 0 before the first row
    uint64_t done() const;
    uint64_t total() const;
    // Known before the first row
    uint32_t width() const;
    uint32_t height() const;
    // Once done: what the node says, as JSON's members without the braces
    std::string facts() const;

private:
    struct State;
    std::unique_ptr<State> s_;
};

} // namespace bineye::image::svg

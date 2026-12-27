#pragma once
// A drawing as a list of what to fill, painted from the top row down: a row is finished before
// the next begins, so no picture of the whole is held. The list is built once, in the order the
// drawing paints; each row then goes through what touches it.
//
// How much of a pixel a shape covers is worked out in whole numbers, on places in 1/256 of a
// pixel: each row is cut where an edge begins or ends, and in eighths where one is slanted, and in
// a part the area between two edges is exact.
#include "core/chunk_sink.h"
#include "core/op_memory.h"
#include "image/svg_outline.h"

#include <cstdint>
#include <functional>
#include <vector>

namespace bineye::image::svg {

struct Colour {
    uint8_t r = 0, g = 0, b = 0, a = 255;
};

// Rows and columns of whole pixels, the ends not in it
struct Box {
    int32_t left = 0, top = 0, right = 0, bottom = 0;
    bool empty() const { return left >= right || top >= bottom; }
};
Box both(const Box& a, const Box& b);
Box around(const Box& a, const Box& b); // an empty one has no place

enum class Spread : uint8_t { Pad, Reflect, Repeat };
struct Stop {
    uint32_t at = 0; // 0 to 65536
    Colour colour;
};
// A gradient
struct Paint {
    bool radial = false;
    // From pixels to its own units, its line or its circles, and its colours
    Spread spread = Spread::Pad;
    Matrix toOwn;
    Point from, to; // a radial one's focus and centre
    double fromRadius = 0, toRadius = 0;
    size_t stops = 0, stopCount = 0;
};

class Canvas {
public:
    static constexpr uint32_t kOne = 65536;

    // `ground`: what everything is painted on; none of it for alpha 0
    Canvas(uint32_t width, uint32_t height, Colour ground);

    // ---- building it. A fill is edges, in one or more parts: what any of its parts covers
    void beginFill();
    void part(bool evenOdd);
    void edge(Point a, Point b); // in pixels
    // Some more of its edges put in order; true once done
    bool endFill(size_t parts);
    // The fill made last
    size_t fill() const { return fills_.size() - 1; }
    Box box(size_t fill) const { return fills_[fill].box; }

    size_t addStop(const Stop& s);
    const Stop& stop(size_t i) const { return stops_[i]; }
    void paint(size_t fill, Colour c, uint32_t opacity);
    void paint(size_t fill, const Paint& p, uint32_t opacity);
    // What's painted until close() goes on as one, within the fills `clips`
    void open(uint32_t opacity, const std::vector<size_t>& clips);
    void close();
    // Whether anything painted now would show
    bool hidden() const { return limits_.back().empty(); }

    // How much there is to do, in pixels and edges gone over
    uint64_t work() const { return work_; }

    // ---- painting it
    // Rows of R, G, B, A, for about `work`; true after the last
    bool step(uint64_t work, ChunkSink& out, const std::function<void()>& check);
    uint32_t row() const { return row_; }
    // Every pixel is the ground's
    bool blank() const { return blank_; }

private:
    static constexpr uint32_t kNone = UINT32_MAX;
    struct Edge {
        int64_t x, slope;    // at its top and for each step down, 2^32 a pixel
        int32_t top, bottom; // in 1/256
        uint32_t next;
        int32_t tag; // the part, twice, and 1 when it goes down
    };
    struct Fill {
        uint32_t from = 0, to = 0; // its edges
        uint32_t parts = 0, partCount = 0;
        // For each of its rows the first edge; without them (kNone) they are in order
        uint32_t starts = kNone;
        Box box;
    };
    enum class Act : uint8_t { Paint, Open, Clip, Close };
    struct Command {
        Act act;
        Colour colour;
        uint32_t opacity;
        uint32_t fill, paint; // kNone: its colour
        uint32_t last;        // an Open's Close, and its Clips'
        uint32_t next;        // the one after it that begins on the same row
        Box box;
    };
    struct Active {
        int64_t x, slope;
        int32_t top, bottom;
        int32_t tag;
        int32_t middle, above, below; // where it is in the part of the row, in 1/256
    };
    struct Live {
        size_t command = 0, edge = 0;
        OpVector<Active> active;
    };
    // What's painted into: the canvas's row or a group's
    struct Layer {
        OpVector<uint32_t> pixels;
        OpVector<uint32_t> clip;
        int32_t left = 0, right = 0;
        bool clipped = false;
        uint32_t opacity = kOne;
    };

    void paint(size_t fill, Command c, uint32_t opacity, int cost);
    void straight(double ax, double ay, double bx, double by, int wind);
    void begins(Live& live);
    bool cover(Live& live, uint64_t& work);
    void band(Live& live, int32_t above, int32_t below);
    void side(int32_t above, int32_t below, int32_t rows, int sign);
    void summed(int32_t left, int32_t right);
    void solid(Colour p, uint32_t opacity, int32_t left, int32_t right);
    void gradient(const Paint& p, uint32_t opacity, int32_t left, int32_t right);
    void colourAt(const Paint& p, int64_t t, uint32_t (&exact)[4]) const;
    void merge();
    void give(ChunkSink& out);
    bool act(uint64_t& work);

    uint32_t width_, height_;
    Colour ground_;
    Blocks<Edge> edges_;
    Blocks<Fill> fills_;
    Blocks<uint8_t> evenOdd_;
    Blocks<uint32_t> starts_;
    Blocks<Stop> stops_;
    Blocks<Paint> paints_;
    Blocks<Command> commands_;
    std::vector<Box> limits_, contents_;
    std::vector<size_t> open_;
    size_t ordered_ = 0;
    bool ordering_ = false;
    uint64_t work_ = 0;

    uint32_t row_ = 0;
    bool built_ = false, inRow_ = false, blank_ = true;
    size_t linked_ = 0;
    OpVector<uint32_t> rowStarts_;
    std::vector<Live> live_;
    std::vector<Layer> layers_;
    size_t depth_ = 0, at_ = 0;
    OpVector<int32_t> cover_;
    OpVector<uint8_t> line_;
    // The row's parts still to come of the fill that's under way
    bool covering_ = false;
    uint16_t cuts_[258] = {};
    int cutCount_ = 0, cut_ = 0;
    int32_t low_ = 0, high_ = 0;
    std::vector<int32_t> winds_;
};

} // namespace bineye::image::svg

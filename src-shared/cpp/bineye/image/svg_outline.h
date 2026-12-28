#pragma once
// An SVG shape's outline: path data, the basic shapes and transforms read into straight lines, and
// a stroke as the pieces it covers. Curves become lines that stay within a fiftieth of a pixel.
//
// Every number here comes from + - * / and square roots, which IEEE 754 rounds the same way
// everywhere: a sine or a power of the platform's library would give other pixels elsewhere. The
// files are built without fused operations for the same reason (CMakeLists.txt).
#include "core/op_memory.h"

#include <cstdint>
#include <memory>
#include <string_view>
#include <type_traits>
#include <vector>

namespace bineye::image::svg {

// A long list in blocks, counted as the op's memory: it grows without copying what it has
template <class T>
class Blocks {
    static_assert(std::is_trivially_copyable_v<T>);

public:
    static constexpr size_t kShift = 12, kBlock = size_t{1} << kShift;
    size_t size() const { return size_; }
    bool empty() const { return !size_; }
    T& operator[](size_t i) { return blocks_[i >> kShift].get()[i & (kBlock - 1)]; }
    const T& operator[](size_t i) const { return blocks_[i >> kShift].get()[i & (kBlock - 1)]; }
    T& back() { return (*this)[size_ - 1]; }
    void push_back(const T& v) {
        if (size_ == blocks_.size() << kShift) {
            blocks_.reserve(blocks_.size() + 1);
            auto* p = static_cast<T*>(opAlloc(kBlock * sizeof(T)));
            if (!p) throw std::bad_alloc();
            blocks_.emplace_back(p);
        }
        new (&(*this)[size_]) T(v);
        ++size_;
    }
    // Keeps the memory
    void resize(size_t n) {
        while (size_ < n) push_back(T{});
        size_ = n;
    }

private:
    std::vector<std::unique_ptr<T, OpFree>> blocks_;
    size_t size_ = 0;
};

struct Point {
    double x = 0, y = 0;
};

struct Matrix {
    double a = 1, b = 0, c = 0, d = 1, e = 0, f = 0;
    Point operator()(Point p) const { return {a * p.x + c * p.y + e, b * p.x + d * p.y + f}; }
    // A direction or a length, which isn't moved
    Point turn(Point p) const { return {a * p.x + c * p.y, b * p.x + d * p.y}; }
    // `o` first, then this
    Matrix operator*(const Matrix& o) const;
    bool finite() const;
    // False when it flattens everything
    bool inverse(Matrix& out) const;
    // No length grows by more
    double most() const;
};
Matrix moved(double x, double y);
Matrix scaled(double x, double y);
// In degrees
Matrix turned(double by);
Matrix slanted(double x, double y);

// SVG's white space
inline bool space(char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f';
}
std::string_view trimmed(std::string_view s);

// Numbers out of a list of them
class Scan {
public:
    explicit Scan(std::string_view s) : at_(s.data()), end_(s.data() + s.size()) {}
    bool done() const { return at_ == end_; }
    char peek() const { return at_ == end_ ? '\0' : *at_; }
    void skip() { ++at_; }
    void spaces() {
        while (at_ != end_ && space(*at_)) ++at_;
    }
    // White space with at most one comma in it
    void separator() {
        spaces();
        if (peek() == ',') ++at_, spaces();
    }
    bool number(double& v); // finite, or none
    bool flag(bool& v);     // an arc's: 0 or 1, and nothing need follow it
    std::string_view rest() const { return {at_, static_cast<size_t>(end_ - at_)}; }

private:
    const char* at_;
    const char* end_;
};

// The functions of a `transform`, as an attribute; false when it can't be read
bool readTransform(std::string_view text, Matrix& out);

struct Vertex {
    Point at;
    bool smooth; // inside a curve: no corner of the drawing's
};
struct Line {
    uint32_t from = 0, to = 0;
    bool closed = false;
};

class Outline {
public:
    // `scale`: the shape's units to pixels, for how finely a curve is cut. `half`: half the
    // stroke's width in pixels, whose outer side needs finer pieces
    void begin(const Matrix& scale, double half);

    void moveTo(Point p);
    void lineTo(Point p, bool smooth = false);
    void curveTo(Point c1, Point c2, Point p);
    void quadTo(Point c, Point p);
    // SVG 1.1, F.6: an ellipse's arc from where it is
    void arcTo(double rx, double ry, double turn, bool large, bool sweep, Point p);
    void close();
    Point at() const { return at_; }

    void rect(double x, double y, double w, double h, double rx, double ry);
    void ellipse(double cx, double cy, double rx, double ry);

    // A number too large to draw with
    bool broken() const { return broken_; }
    bool empty() const { return lines.empty(); }
    // The box around it, without a stroke
    Point low, high;

    Blocks<Vertex> points;
    Blocks<Line> lines;

private:
    void add(Point p, bool smooth);
    void arcPiece(Point u, Point v, double way, const Matrix& ellipse, Point end);

    Matrix scale_;
    double half_ = 0;
    Point at_, start_;
    bool open_ = false, broken_ = false;
};

// Path data or a polygon's points, some at a time
class PathReader {
public:
    enum class Kind : uint8_t { Path, Polyline, Polygon };
    PathReader(std::string_view text, Kind kind, Outline& out)
        : scan_(text), kind_(kind), out_(out) {}
    // About `parts` commands and points, and says how many of them are left; true at the end
    bool step(size_t& parts);
    // It ended at something that can't be read; what's before that is there
    bool damaged() const { return damaged_; }

private:
    bool command();
    bool points();

    Scan scan_;
    Kind kind_;
    Outline& out_;
    char command_ = 0, last_ = 0;
    Point start_, control_;
    bool first_ = true, damaged_ = false;
};

enum class Cap : uint8_t { Butt, Round, Square };
enum class Join : uint8_t { Miter, Round, Bevel };
struct Pen {
    double width = 1;
    Cap cap = Cap::Butt;
    Join join = Join::Miter;
    double miter = 4;
    std::vector<double> dashes; // an even number of them, or none
    double offset = 0;
};

// Takes a stroke's pieces, polygons in pixels that all go round the same way
class PieceTaker {
public:
    virtual ~PieceTaker() = default;
    virtual void piece(const Point* points, size_t count) = 0;
};

// A stroke, piece by piece: each line's rectangle, the corners between them and the ends. Where
// they overlap nothing is drawn twice, as all of them are filled together
class Stroker {
public:
    // `before` is applied to the outline, then the pen draws, then `after` goes to pixels
    Stroker(const Outline& outline, const Pen& pen, const Matrix& before, const Matrix& after,
            PieceTaker& out);
    // About `parts` lines or dashes, and says how many of them are left; true at the end
    bool step(size_t& parts);

private:
    enum class Phase : uint8_t { Next, Copy, Lines, Dash };
    void segment(const Blocks<Vertex>& line, size_t count, bool closed, size_t i);
    void spot(Point c);
    void corner(Point c, Point from, Point to, bool smooth);
    void fan(Point c, Point from, Point to);
    void between(Point from, Point to, int halves = 0);
    void give();
    bool dash();
    void startDash();
    void addTo(Blocks<Vertex>& d, Vertex v) const;
    void drawDash(const Blocks<Vertex>& d, Point way);

    const Outline& outline_;
    Pen pen_;
    Matrix before_, after_;
    PieceTaker& out_;
    double half_, flat_;
    Phase phase_ = Phase::Next;
    size_t which_ = 0, copied_ = 0, at_ = 0;
    // Its places, a dash's, and those of the dash that a closed line begins with, until its end
    Blocks<Vertex> line_, dash_, first_;
    Point firstWay_;
    bool held_ = false;
    bool closed_ = false;
    std::vector<Point> piece_;
    // The dash that's under way
    size_t dashAt_ = 0;
    double dashLeft_ = 0, along_ = 0;
    size_t given_ = 0; // points, in one part
};

} // namespace bineye::image::svg

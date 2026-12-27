#include "image/svg_canvas.h"

#include <algorithm>
#include <bit>
#include <cmath>
#include <cstring>

namespace bineye::image::svg {
namespace {
constexpr int32_t kUnit = 256;         // a pixel in the places edges are on
constexpr uint32_t kFull = 255 * 256;  // a channel, and an alpha, at its most
constexpr size_t kSortedAtOnce = 4096; // edges
constexpr int kEighth = kUnit / 8;
constexpr double kSame =
    1.0 / 2048; // of a gradient's circles, what is no difference, as in browsers
constexpr double kFine =
    4294967296.0; // an edge's own places: at 1/65536 a long one would end beside its end

// `b` over `a`, both of at most kFull, by k of 65536
uint32_t mix(uint32_t a, uint32_t b, uint32_t k) {
    return (b * k + a * (65536 - k) + 32768) >> 16;
}
// What a pixel costs, in units of about 2 ns
constexpr int kSolidCost = 2;
int costOf(const Paint& p) { // each pixel looks its colour up among the stops
    return (p.radial ? 6 : 3) + 3 * static_cast<int>(std::bit_width(p.stopCount));
}

uint32_t parts(uint32_t alpha) { // kFull to 65536
    return alpha + alpha / 255;
}
} // namespace

Box both(const Box& a, const Box& b) {
    return {std::max(a.left, b.left), std::max(a.top, b.top), std::min(a.right, b.right),
            std::min(a.bottom, b.bottom)};
}
Box around(const Box& a, const Box& b) {
    if (a.empty()) return b;
    if (b.empty()) return a;
    return {std::min(a.left, b.left), std::min(a.top, b.top), std::max(a.right, b.right),
            std::max(a.bottom, b.bottom)};
}

Canvas::Canvas(uint32_t width, uint32_t height, Colour ground)
    : width_(width), height_(height), ground_(ground) {
    limits_.push_back({0, 0, static_cast<int32_t>(width), static_cast<int32_t>(height)});
    contents_.emplace_back();
}

// ---- building -------------------------------------------------------------------------------

void Canvas::beginFill() {
    Fill f;
    f.from = f.to = static_cast<uint32_t>(edges_.size());
    f.parts = static_cast<uint32_t>(evenOdd_.size());
    fills_.push_back(f);
    ordering_ = false;
}

void Canvas::part(bool evenOdd) {
    evenOdd_.push_back(evenOdd);
    ++fills_.back().partCount;
}

void Canvas::edge(Point a, Point b) {
    const double w = width_, h = height_;
    int wind = 1;
    if (a.y > b.y) std::swap(a, b), wind = 0;
    if (!(a.y < b.y) || b.y <= 0 || a.y >= h) return;
    const double slope = (b.x - a.x) / (b.y - a.y);
    if (a.y < 0) a = {a.x + slope * (0 - a.y), 0};
    if (b.y > h) b = {b.x + slope * (h - b.y), h};
    // What's beside the canvas still counts for what's inside it: it goes straight down its side
    const auto side = [&](double at) {
        if ((a.x < at) == (b.x < at)) return;
        const double y = std::min(std::max(a.y + (at - a.x) / slope, a.y), b.y);
        const Point cut{at, y};
        straight(std::min(std::max(a.x, 0.0), w), a.y, at, y, wind);
        a = cut;
    };
    if (a.x < b.x) {
        side(0);
        side(w);
    } else {
        side(w);
        side(0);
    }
    straight(std::min(std::max(a.x, 0.0), w), a.y, std::min(std::max(b.x, 0.0), w), b.y, wind);
}

void Canvas::straight(double ax, double ay, double bx, double by, int wind) {
    const auto top = static_cast<int32_t>(std::floor(ay * kUnit + 0.5));
    const auto bottom = static_cast<int32_t>(std::floor(by * kUnit + 0.5));
    if (top >= bottom) return;
    Edge e{};
    e.top = top;
    e.bottom = bottom;
    const double slope = ax == bx ? 0 : (bx - ax) / (by - ay);
    // A line that's nearly level: from end to end, as its places were rounded
    const double step = std::abs(slope) > 256 ? (bx - ax) * kUnit / (bottom - top) : slope;
    e.slope = static_cast<int64_t>(std::floor(step * (kFine / kUnit) + 0.5));
    const double begin = std::abs(slope) > 256 ? ax : ax + slope * (double(top) / kUnit - ay);
    e.x = static_cast<int64_t>(std::floor(begin * kFine + 0.5));
    Fill& f = fills_.back();
    e.tag = static_cast<int32_t>((f.partCount - 1) * 2 + static_cast<uint32_t>(wind));
    edges_.push_back(e);
    f.to = static_cast<uint32_t>(edges_.size());
    const double l = std::min(ax, bx), r = std::max(ax, bx);
    const Box own{static_cast<int32_t>(l), top / kUnit,
                  std::min(static_cast<int32_t>(r) + 1, static_cast<int32_t>(width_)),
                  (bottom + kUnit - 1) / kUnit};
    Box& box = f.box;
    if (f.to - f.from == 1) {
        box = own;
    } else {
        box = {std::min(box.left, own.left), std::min(box.top, own.top),
               std::max(box.right, own.right), std::max(box.bottom, own.bottom)};
    }
    work_ += static_cast<uint64_t>(own.bottom - own.top) * (e.slope ? 128 : 8);
    if (std::abs(slope) > 1) work_ += static_cast<uint64_t>(r - l) * 4;
}

bool Canvas::endFill(size_t count) {
    Fill& f = fills_.back();
    if (f.to - f.from <= kSortedAtOnce) {
        std::vector<Edge> e;
        e.reserve(f.to - f.from);
        for (size_t i = f.from; i < f.to; ++i) e.push_back(edges_[i]);
        std::stable_sort(e.begin(), e.end(),
                         [](const Edge& a, const Edge& b) { return a.top < b.top; });
        for (size_t i = f.from; i < f.to; ++i) edges_[i] = e[i - f.from];
        return true;
    }
    if (!ordering_) {
        ordering_ = true;
        ordered_ = f.from;
        f.starts = static_cast<uint32_t>(starts_.size());
        for (int32_t y = f.box.top; y < f.box.bottom; ++y) starts_.push_back(kNone);
    }
    for (; count && ordered_ < f.to; --count, ++ordered_) {
        Edge& e = edges_[ordered_];
        uint32_t& first = starts_[f.starts + static_cast<size_t>(e.top / kUnit - f.box.top)];
        e.next = first;
        first = static_cast<uint32_t>(ordered_ - f.from);
    }
    return ordered_ == f.to;
}

size_t Canvas::addStop(const Stop& s) {
    stops_.push_back(s);
    return stops_.size() - 1;
}

void Canvas::paint(size_t fill, Command c, uint32_t opacity, int cost) {
    const Box box = both(fills_[fill].box, limits_.back());
    if (box.empty() || !opacity) return;
    c.act = Act::Paint;
    c.opacity = opacity;
    c.fill = static_cast<uint32_t>(fill);
    c.box = box;
    commands_.push_back(c);
    contents_.back() = around(contents_.back(), box);
    work_ += static_cast<uint64_t>(box.right - box.left) *
             static_cast<uint64_t>(box.bottom - box.top) * static_cast<uint64_t>(cost);
}

void Canvas::paint(size_t fill, Colour colour, uint32_t opacity) {
    Command c{};
    c.colour = colour;
    c.paint = kNone;
    paint(fill, c, colour.a ? opacity : 0, kSolidCost);
}

void Canvas::paint(size_t fill, const Paint& p, uint32_t opacity) {
    Command c{};
    c.paint = static_cast<uint32_t>(paints_.size());
    paints_.push_back(p);
    paint(fill, c, opacity, costOf(p));
}

void Canvas::open(uint32_t opacity, const std::vector<size_t>& clips) {
    Command c{};
    c.act = Act::Open;
    c.opacity = opacity;
    open_.push_back(commands_.size());
    commands_.push_back(c);
    Box limit = limits_.back();
    if (!opacity) limit = {};
    for (const size_t f : clips) {
        Command clip{};
        clip.act = Act::Clip;
        clip.fill = static_cast<uint32_t>(f);
        commands_.push_back(clip);
        limit = both(limit, fills_[f].box);
    }
    limits_.push_back(limit);
    contents_.emplace_back();
}

void Canvas::close() {
    const size_t from = open_.back();
    const Box box = contents_.back();
    open_.pop_back();
    limits_.pop_back();
    contents_.pop_back();
    if (box.empty()) {
        commands_.resize(from);
        return;
    }
    contents_.back() = around(contents_.back(), box);
    commands_[from].last = static_cast<uint32_t>(commands_.size());
    commands_[from].box = box;
    const auto area =
        static_cast<uint64_t>(box.right - box.left) * static_cast<uint64_t>(box.bottom - box.top);
    work_ += area * 3;
    for (size_t i = from + 1; i < commands_.size() && commands_[i].act == Act::Clip; ++i) {
        commands_[i].box = box;
        commands_[i].last = commands_[from].last;
        work_ += area;
    }
    Command c{};
    c.act = Act::Close;
    c.box = box;
    commands_.push_back(c);
}

// ---- a row's parts --------------------------------------------------------------------------

// The edges that begin on this row
void Canvas::begins(Live& live) {
    const Fill& f = fills_[commands_[live.command].fill];
    const auto row = static_cast<int32_t>(row_);
    const int32_t end = (row + 1) * kUnit;
    const auto add = [&](const Edge& e) {
        live.active.push_back({e.x, e.slope, e.top, e.bottom, e.tag, 0, 0, 0});
    };
    size_t n = 0;
    for (size_t i = 0; i < live.active.size(); ++i)
        if (live.active[i].bottom > row * kUnit) live.active[n++] = live.active[i];
    live.active.resize(n);
    if (f.starts == kNone) {
        for (; f.from + live.edge < f.to && edges_[f.from + live.edge].top < end; ++live.edge)
            // A group that begins below the fill's top has missed some that are over
            if (edges_[f.from + live.edge].bottom > row * kUnit) add(edges_[f.from + live.edge]);
        return;
    }
    const auto rows = static_cast<size_t>(row + 1 - f.box.top);
    for (; live.edge < rows && f.box.top + static_cast<int32_t>(live.edge) < f.box.bottom;
         ++live.edge)
        for (uint32_t i = starts_[f.starts + live.edge]; i != kNone; i = edges_[f.from + i].next)
            if (edges_[f.from + i].bottom > row * kUnit) add(edges_[f.from + i]);
}

// Everything right of an edge between two heights, more covered or less
void Canvas::side(int32_t above, int32_t below, int32_t rows, int sign) {
    const auto most = static_cast<int32_t>(width_) * kUnit;
    const int32_t l = std::clamp(std::min(above, below), 0, most);
    const int32_t r = std::clamp(std::max(above, below), 0, most);
    const int32_t first = l / kUnit, last = r / kUnit, full = rows * kUnit;
    low_ = std::min(low_, first);
    high_ = std::max(high_, last + 1);
    int32_t* const c = cover_.data();
    if (first == last) {
        const int32_t in = rows * (2 * kUnit - (l + r - 2 * first * kUnit)) / 2;
        c[first] += sign * in;
        c[first + 1] += sign * (full - in);
        return;
    }
    const int64_t across = r - l;
    int64_t sum = 0;
    int32_t before = 0;
    for (int32_t p = first; p <= last; ++p) {
        const int64_t x = int64_t{p + 1} * kUnit;
        const int64_t all =
            x <= r ? rows * (x - l) * (x - l) / (2 * across) : rows * (2 * x - l - r) / 2;
        const auto in = static_cast<int32_t>(all - sum);
        c[p] += sign * (in - before);
        before = in;
        sum = all;
    }
    c[last + 1] += sign * (full - before);
}

// The part of a row between two heights, on which no edge begins or ends
void Canvas::band(Live& live, int32_t above, int32_t below) {
    auto& a = live.active;
    const int32_t middle2 = above + below;
    const auto nearest = [](int64_t x) { return (x + (1 << 23)) >> 24; };
    const auto place = [&](const Active& e, int64_t y2) {
        const int64_t x = e.x + e.slope * (y2 - 2 * int64_t{e.top}) / 2;
        return static_cast<int32_t>(std::clamp<int64_t>(nearest(x), -(1 << 30), 1 << 30));
    };
    for (Active& e : a) {
        if (!e.slope) {
            e.middle = e.above = e.below = static_cast<int32_t>(nearest(e.x));
            continue;
        }
        e.middle = place(e, middle2);
        e.above = place(e, 2 * int64_t{above});
        e.below = place(e, 2 * int64_t{below});
    }
    // They are nearly in order from the part before
    size_t moves = a.size() * 8;
    for (size_t i = 1; i < a.size(); ++i) {
        if (a[i - 1].middle <= a[i].middle) continue;
        const Active e = a[i];
        size_t j = i;
        for (; j && a[j - 1].middle > e.middle; --j) a[j] = a[j - 1];
        a[j] = e;
        if (i - j < moves) {
            moves -= i - j;
            continue;
        }
        // Two at one place keep their order: which is first must not depend on the library
        std::stable_sort(a.begin(), a.end(),
                         [](const Active& p, const Active& q) { return p.middle < q.middle; });
        break;
    }
    const Fill& f = fills_[commands_[live.command].fill];
    const int32_t rows = below - above;
    if (f.partCount == 1) {
        const int32_t mask = evenOdd_[f.parts] ? 1 : -1;
        int32_t wind = 0;
        for (const Active& e : a) {
            if (2 * e.top > middle2 || 2 * e.bottom <= middle2) continue;
            const bool was = (wind & mask) != 0;
            wind += e.tag & 1 ? 1 : -1;
            const bool is = (wind & mask) != 0;
            if (was != is) side(e.above, e.below, rows, is ? 1 : -1);
        }
        return;
    }
    if (winds_.size() < f.partCount) winds_.resize(f.partCount);
    size_t in = 0;
    for (const Active& e : a) {
        if (2 * e.top > middle2 || 2 * e.bottom <= middle2) continue;
        const auto part = static_cast<size_t>(e.tag >> 1);
        const int32_t mask = evenOdd_[f.parts + part] ? 1 : -1;
        const bool was = (winds_[part] & mask) != 0;
        winds_[part] += e.tag & 1 ? 1 : -1;
        const bool is = (winds_[part] & mask) != 0;
        if (was == is) continue;
        in += is ? 1 : size_t(-1);
        if (in == (is ? 1u : 0u)) side(e.above, e.below, rows, is ? 1 : -1);
    }
}

// How much of each of the row's pixels the fill covers, in cover_ from low_ to high_ still to be
// summed up; false when `work` ended before it
bool Canvas::cover(Live& live, uint64_t& work) {
    const auto row = static_cast<int32_t>(row_);
    if (!covering_) {
        begins(live);
        low_ = static_cast<int32_t>(width_);
        high_ = 0;
        cutCount_ = cut_ = 0;
        if (live.active.empty()) return true;
        bool at[kUnit + 1] = {true};
        at[kUnit] = true;
        bool slanted = false;
        for (const Active& e : live.active) {
            if (e.top > row * kUnit) at[e.top - row * kUnit] = true;
            if (e.bottom < (row + 1) * kUnit) at[e.bottom - row * kUnit] = true;
            slanted |= e.slope != 0;
        }
        if (slanted)
            for (int y = 0; y < kUnit; y += kEighth) at[y] = true;
        for (int y = 0; y <= kUnit; ++y)
            if (at[y]) cuts_[cutCount_++] = static_cast<uint16_t>(y);
        // More than that would show nowhere, and cost as much each
        if (cutCount_ > 97)
            for (cutCount_ = 0; cutCount_ <= 32; ++cutCount_)
                cuts_[cutCount_] = static_cast<uint16_t>(cutCount_ * 8);
        covering_ = true;
    }
    while (cut_ + 1 < cutCount_) {
        band(live, row * kUnit + cuts_[cut_], row * kUnit + cuts_[cut_ + 1]);
        ++cut_;
        const uint64_t cost = live.active.size() * 2 + 8;
        work -= std::min(work, cost);
        if (!work && cut_ + 1 < cutCount_) return false;
    }
    covering_ = false;
    return true;
}

// cover_ from differences to what they add up to, of 65536; low_ and high_ within the two
void Canvas::summed(int32_t left, int32_t right) {
    int32_t sum = 0;
    const int32_t low = low_, high = std::min(high_, static_cast<int32_t>(width_));
    int32_t* const c = cover_.data();
    for (int32_t x = low; x < high; ++x) {
        sum += c[x];
        c[x] = std::clamp(sum, 0, 65536);
    }
    for (int32_t x = high; x <= high_; ++x) c[x] = 0;
    for (int32_t x = low; x < std::min(left, high); ++x) c[x] = 0;
    for (int32_t x = std::max(right, low); x < high; ++x) c[x] = 0;
    low_ = std::max(low, left);
    high_ = std::min(high, right);
}

// ---- painting -------------------------------------------------------------------------------

void Canvas::solid(Colour p, uint32_t opacity, int32_t left, int32_t right) {
    const uint32_t colour[4] = {p.r * 256u, p.g * 256u, p.b * 256u, kFull};
    const auto alpha = static_cast<uint64_t>(parts(p.a * 256u)) * opacity >> 16;
    uint32_t* d = layers_[depth_].pixels.data() + size_t(left) * 4;
    int32_t* const c = cover_.data();
    for (int32_t x = left; x < right; ++x, d += 4) {
        if (!c[x]) continue;
        const auto k = static_cast<uint32_t>(static_cast<uint64_t>(c[x]) * alpha >> 16);
        c[x] = 0;
        if (k == 65536) {
            std::memcpy(d, colour, sizeof colour);
            continue;
        }
        for (int i = 0; i < 4; ++i) d[i] = mix(d[i], colour[i], k);
    }
}

void Canvas::gradient(const Paint& p, uint32_t opacity, int32_t left, int32_t right) {
    uint32_t* d = layers_[depth_].pixels.data() + size_t(left) * 4;
    int32_t* const c = cover_.data();
    const Point way{p.to.x - p.from.x, p.to.y - p.from.y};
    const double grows = p.toRadius - p.fromRadius;
    const double square = way.x * way.x + way.y * way.y;
    // A focus on the circle's edge stays there, whatever the last bits of its numbers say
    const double apart = square - grows * grows;
    const double a = std::abs(apart) > kSame * std::max(square, grows * grows) ? apart : 0;
    for (int32_t x = left; x < right; ++x, d += 4) {
        if (!c[x]) continue;
        const auto covered = static_cast<uint64_t>(c[x]) * opacity >> 16;
        c[x] = 0;
        Point at = p.toOwn({x + 0.5, row_ + 0.5});
        at = {at.x - p.from.x, at.y - p.from.y};
        double t = 0;
        if (!p.radial) {
            t = (at.x * way.x + at.y * way.y) / square;
        } else {
            // The largest circle on the way from one to the other that goes through the point
            const double b = at.x * way.x + at.y * way.y + p.fromRadius * grows;
            const double e = at.x * at.x + at.y * at.y - p.fromRadius * p.fromRadius;
            const double root = std::sqrt(b * b - a * e);
            t = a == 0 ? e / (2 * b) : (a < 0 ? b - root : b + root) / a;
            if (!(p.fromRadius + t * grows >= 0)) t = (a < 0 ? b + root : b - root) / a;
            // Outside the cone that two circles make, when neither is in the other
            if (!(p.fromRadius + t * grows >= 0)) continue;
        }
        if (!(std::abs(t) < 1e9)) t = t > 0 ? 1e9 : -1e9;
        uint32_t exact[4];
        colourAt(p, static_cast<int64_t>(std::floor(t * 65536 + 0.5)), exact);
        const auto k = static_cast<uint32_t>(covered * parts(exact[3]) >> 16);
        for (int i = 0; i < 3; ++i) d[i] = mix(d[i], exact[i], k);
        d[3] = mix(d[3], kFull, k);
    }
}

void Canvas::colourAt(const Paint& p, int64_t t, uint32_t (&exact)[4]) const {
    if (p.spread == Spread::Pad) {
        t = std::clamp<int64_t>(t, 0, 65536);
    } else if (p.spread == Spread::Repeat) {
        t &= 65535;
    } else {
        t &= 131071;
        if (t > 65536) t = 131072 - t;
    }
    // The last stop that isn't past it
    size_t low = p.stops, high = p.stops + p.stopCount;
    while (high - low > 1) {
        const size_t m = low + (high - low) / 2;
        (stops_[m].at <= t ? low : high) = m;
    }
    const Stop& s = stops_[low];
    const uint32_t from[4] = {s.colour.r * 256u, s.colour.g * 256u, s.colour.b * 256u,
                              s.colour.a * 256u};
    if (low + 1 == p.stops + p.stopCount || t <= s.at) {
        std::memcpy(exact, from, sizeof exact);
        return;
    }
    const Stop& n = stops_[low + 1];
    const uint32_t to[4] = {n.colour.r * 256u, n.colour.g * 256u, n.colour.b * 256u,
                            n.colour.a * 256u};
    const uint32_t whole = n.at - s.at, in = static_cast<uint32_t>(t) - s.at;
    for (int i = 0; i < 4; ++i) exact[i] = (from[i] * (whole - in) + to[i] * in) / whole;
}

// ---- the rows -------------------------------------------------------------------------------

// What begins on this row comes among what's there, in the drawing's order
void Canvas::merge() {
    const size_t before = live_.size();
    for (uint32_t i = rowStarts_[row_]; i != kNone; i = commands_[i].next) {
        live_.emplace_back();
        live_.back().command = i;
    }
    if (live_.size() == before) return;
    std::inplace_merge(live_.begin(), live_.begin() + static_cast<ptrdiff_t>(before), live_.end(),
                       [](const Live& a, const Live& b) { return a.command < b.command; });
}

// One of the row's; false when `work` ended before it did
bool Canvas::act(uint64_t& work) {
    Live& live = live_[at_];
    const Command& c = commands_[live.command];
    Layer& layer = layers_[depth_];
    const auto spend = [&](int64_t pixels) {
        work -= std::min(work, static_cast<uint64_t>(std::max<int64_t>(pixels, 0)) + 4);
    };
    switch (c.act) {
    case Act::Open: {
        if (++depth_ == layers_.size()) layers_.emplace_back();
        Layer& l = layers_[depth_];
        if (l.pixels.empty()) l.pixels.resize(size_t{width_} * 4);
        l.left = c.box.left;
        l.right = c.box.right;
        l.opacity = c.opacity;
        l.clipped = false;
        std::fill(l.pixels.begin() + size_t(l.left) * 4, l.pixels.begin() + size_t(l.right) * 4, 0);
        spend(l.right - l.left);
        break;
    }
    case Act::Clip: {
        if (!cover(live, work)) return false;
        summed(layer.left, layer.right);
        if (layer.clip.empty()) layer.clip.resize(width_);
        for (int32_t x = low_; x < high_; ++x) {
            const auto k = static_cast<uint32_t>(cover_[x]);
            cover_[x] = 0;
            layer.clip[x] =
                layer.clipped ? static_cast<uint32_t>(uint64_t{layer.clip[x]} * k >> 16) : k;
        }
        layer.clipped = true;
        layer.left = low_;
        layer.right = std::max(low_, high_);
        spend(high_ - low_);
        // Nothing of the group shows on this row
        if (layer.left >= layer.right)
            while (live_[at_ + 1].command != c.last) ++at_;
        break;
    }
    case Act::Paint: {
        if (!cover(live, work)) return false;
        summed(std::max(layer.left, c.box.left), std::min(layer.right, c.box.right));
        if (c.paint == kNone) {
            solid(c.colour, c.opacity, low_, high_);
            spend(high_ - low_);
        } else {
            gradient(paints_[c.paint], c.opacity, low_, high_);
            spend(int64_t{high_ - low_} * costOf(paints_[c.paint]) / kSolidCost);
        }
        break;
    }
    case Act::Close: {
        const uint32_t* s = layer.pixels.data() + size_t(layer.left) * 4;
        uint32_t* d = layers_[depth_ - 1].pixels.data() + size_t(layer.left) * 4;
        for (int32_t x = layer.left; x < layer.right; ++x, s += 4, d += 4) {
            if (!s[3]) continue;
            const uint32_t k =
                layer.clipped ? static_cast<uint32_t>(uint64_t{layer.clip[x]} * layer.opacity >> 16)
                              : layer.opacity;
            const auto left = 65536 - static_cast<uint32_t>(uint64_t{parts(s[3])} * k >> 16);
            for (int i = 0; i < 4; ++i)
                d[i] = std::min(kFull,
                                static_cast<uint32_t>(
                                    (uint64_t{s[i]} * k + uint64_t{d[i]} * left + 32768) >> 16));
        }
        spend(layer.right - layer.left);
        --depth_;
        break;
    }
    }
    return true;
}

void Canvas::give(ChunkSink& out) {
    const uint32_t* s = layers_[0].pixels.data();
    uint8_t* d = line_.data();
    const uint8_t ground[4] = {ground_.r, ground_.g, ground_.b, ground_.a};
    bool same = true;
    for (uint32_t x = 0; x < width_; ++x, s += 4, d += 4) {
        const uint32_t a = s[3];
        if (a == kFull) {
            for (int i = 0; i < 4; ++i) d[i] = static_cast<uint8_t>((s[i] + 128) >> 8);
        } else {
            d[3] = static_cast<uint8_t>((a + 128) >> 8);
            for (int i = 0; i < 3; ++i)
                d[i] = d[3] ? static_cast<uint8_t>(std::min(255u, (s[i] * 255 + a / 2) / a)) : 0;
        }
        same = same && !std::memcmp(d, ground, 4);
    }
    blank_ = blank_ && same;
    out.write(line_.data(), line_.size());
}

bool Canvas::step(uint64_t work, ChunkSink& out, const std::function<void()>& check) {
    if (!built_) {
        if (rowStarts_.empty()) {
            rowStarts_.assign(height_, kNone);
            linked_ = commands_.size();
            layers_.emplace_back();
            layers_[0].pixels.resize(size_t{width_} * 4);
            cover_.resize(size_t{width_} + 2);
            line_.resize(size_t{width_} * 4);
        }
        // From the last back, so that each row's first comes first
        for (; linked_; --linked_, work -= std::min<uint64_t>(work, 4)) {
            if (!work) return false;
            Command& c = commands_[linked_ - 1];
            uint32_t& first = rowStarts_[static_cast<size_t>(c.box.top)];
            c.next = first;
            first = static_cast<uint32_t>(linked_ - 1);
        }
        built_ = true;
    }
    while (row_ < height_) {
        if (!inRow_) {
            check();
            merge();
            Layer& l = layers_[0];
            l.left = 0;
            l.right = static_cast<int32_t>(width_);
            const uint32_t k = ground_.a ? 256 : 0;
            const uint32_t g[4] = {ground_.r * k, ground_.g * k, ground_.b * k, ground_.a * k};
            for (size_t x = 0; x < width_; ++x) std::memcpy(&l.pixels[x * 4], g, sizeof g);
            at_ = 0;
            inRow_ = true;
        }
        while (at_ < live_.size()) {
            if (!work) return false;
            if (!act(work)) return false;
            ++at_;
            if (!(at_ & 255)) check();
        }
        give(out);
        size_t n = 0;
        for (size_t i = 0; i < live_.size(); ++i) {
            if (commands_[live_[i].command].box.bottom <= static_cast<int32_t>(row_) + 1) continue;
            if (n != i) live_[n] = std::move(live_[i]);
            ++n;
        }
        live_.resize(n);
        inRow_ = false;
        ++row_;
        work -= std::min<uint64_t>(work, width_);
        if (!work && row_ < height_) return false;
    }
    return true;
}

} // namespace bineye::image::svg

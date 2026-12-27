#include "image/svg_outline.h"

#include "fast_float/fast_float.h"

#include <algorithm>
#include <cmath>

namespace bineye::image::svg {
namespace {
constexpr double kFlat = 1.0 / 50; // how far a line may be from its curve, in pixels
constexpr double kFar = 1e30;      // past it a square would leave the numbers there are
constexpr double kHalfPi = 1.57079632679489661923;
constexpr size_t kMostLines = 5000; // for one curve
constexpr int kMostHalves = 12;     // of a quarter turn

Point operator+(Point a, Point b) {
    return {a.x + b.x, a.y + b.y};
}
Point operator-(Point a, Point b) {
    return {a.x - b.x, a.y - b.y};
}
Point operator*(Point a, double k) {
    return {a.x * k, a.y * k};
}
double dot(Point a, Point b) {
    return a.x * b.x + a.y * b.y;
}
double cross(Point a, Point b) {
    return a.x * b.y - a.y * b.x;
}
double length(Point a) {
    return std::sqrt(dot(a, a));
}
Point unit(Point a) {
    const double l = length(a);
    return l > 0 ? Point{a.x / l, a.y / l} : Point{};
}
// A quarter turn; `way` 1 or -1
Point quarter(Point a, double way) {
    return {-a.y * way, a.x * way};
}
bool near(Point p) {
    return std::abs(p.x) < kFar && std::abs(p.y) < kFar; // false for NaN too
}

// Sine and cosine of an angle in degrees, by their series on an eighth of a turn at most
void sineCosine(double degrees, double& s, double& c) {
    double left = std::fmod(degrees, 360.0); // exact
    if (left < 0) left += 360;
    const int turns = static_cast<int>((left + 45) / 90);
    const double x = (left - turns * 90.0) * (kHalfPi / 90), xx = x * x;
    double sine = 0, cosine = 0, term = 1;
    for (int i = 0; i < 20; i += 2) {
        cosine += term;
        sine += term / (i + 1);
        term = -term * xx / ((i + 1) * (i + 2));
    }
    sine *= x;
    switch (turns & 3) {
    case 0:
        s = sine, c = cosine;
        break;
    case 1:
        s = cosine, c = -sine;
        break;
    case 2:
        s = -sine, c = -cosine;
        break;
    default:
        s = -cosine, c = sine;
    }
}
} // namespace

Matrix Matrix::operator*(const Matrix& o) const {
    return {a * o.a + c * o.b, b * o.a + d * o.b,     a * o.c + c * o.d,
            b * o.c + d * o.d, a * o.e + c * o.f + e, b * o.e + d * o.f + f};
}
bool Matrix::finite() const {
    return near({a, b}) && near({c, d}) && near({e, f});
}
bool Matrix::inverse(Matrix& out) const {
    const double det = a * d - b * c;
    if (det == 0 || !std::isfinite(det)) return false;
    out = {d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det};
    return out.finite();
}
double Matrix::most() const {
    return std::sqrt(a * a + b * b + c * c + d * d);
}
Matrix moved(double x, double y) {
    return {1, 0, 0, 1, x, y};
}
Matrix scaled(double x, double y) {
    return {x, 0, 0, y, 0, 0};
}

std::string_view trimmed(std::string_view s) {
    while (!s.empty() && space(s.front())) s.remove_prefix(1);
    while (!s.empty() && space(s.back())) s.remove_suffix(1);
    return s;
}

bool Scan::number(double& v) {
    const char* p = at_;
    const bool minus = p != end_ && *p == '-';
    if (p != end_ && (*p == '-' || *p == '+')) ++p;
    // Its own words for infinity and NaN are no numbers of SVG's
    if (p == end_ || !((*p >= '0' && *p <= '9') || *p == '.')) return false;
    double read = 0;
    const auto r = fast_float::from_chars(p, end_, read);
    if (r.ec == std::errc::invalid_argument || !std::isfinite(read)) return false;
    v = minus ? -read : read;
    at_ = r.ptr;
    return true;
}

bool Scan::flag(bool& v) {
    if (peek() != '0' && peek() != '1') return false;
    v = peek() == '1';
    skip();
    return true;
}

bool readTransform(std::string_view text, Matrix& out) {
    out = {};
    text = trimmed(text);
    if (text == "none") return true;
    while (!text.empty()) {
        const size_t open = text.find('('), close = text.find(')');
        if (open == text.npos || close == text.npos || close < open) return false;
        const auto name = trimmed(text.substr(0, open));
        Scan in(text.substr(open + 1, close - open - 1));
        double v[6] = {};
        size_t n = 0;
        for (in.spaces(); !in.done(); in.separator()) {
            if (n == 6 || !in.number(v[n++])) return false;
            // CSS writes its units
            for (const std::string_view u : {"px", "deg"})
                if (in.rest().starts_with(u))
                    for (size_t i = 0; i < u.size(); ++i) in.skip();
        }
        Matrix m;
        double s = 0, c = 0;
        if (name == "matrix" && n == 6) {
            m = {v[0], v[1], v[2], v[3], v[4], v[5]};
        } else if (name == "translate" && (n == 1 || n == 2)) {
            m = moved(v[0], v[1]);
        } else if (name == "scale" && (n == 1 || n == 2)) {
            m = scaled(v[0], n == 1 ? v[0] : v[1]);
        } else if (name == "rotate" && (n == 1 || n == 3)) {
            sineCosine(v[0], s, c);
            m = moved(v[1], v[2]) * Matrix{c, s, -s, c, 0, 0} * moved(-v[1], -v[2]);
        } else if (name == "skewX" && n == 1) {
            sineCosine(v[0], s, c);
            m.c = s / c;
        } else if (name == "skewY" && n == 1) {
            sineCosine(v[0], s, c);
            m.b = s / c;
        } else {
            return false;
        }
        out = out * m;
        text = trimmed(text.substr(close + 1));
        if (text.starts_with(',')) text = trimmed(text.substr(1));
    }
    return out.finite();
}

// ---- an outline -----------------------------------------------------------------------------

void Outline::begin(const Matrix& scale, double half) {
    scale_ = scale;
    half_ = half;
    points.resize(0);
    lines.resize(0);
    at_ = start_ = {};
    low = {kFar, kFar};
    high = {-kFar, -kFar};
    open_ = broken_ = false;
}

void Outline::add(Point p, bool smooth) {
    if (!near(p)) {
        broken_ = true;
        return;
    }
    points.push_back({p, smooth});
    lines.back().to = static_cast<uint32_t>(points.size());
    low = {std::min(low.x, p.x), std::min(low.y, p.y)};
    high = {std::max(high.x, p.x), std::max(high.y, p.y)};
}

void Outline::moveTo(Point p) {
    at_ = start_ = p;
    open_ = false;
}

void Outline::lineTo(Point p, bool smooth) {
    if (!open_) {
        const auto n = static_cast<uint32_t>(points.size());
        lines.push_back({n, n, false});
        open_ = true;
        start_ = at_;
        add(at_, false);
    }
    add(p, smooth);
    at_ = p;
}

void Outline::close() {
    if (!open_) lineTo(at_); // a dot, for the stroke's ends
    lines.back().closed = true;
    at_ = start_;
    open_ = false;
}

void Outline::curveTo(Point c1, Point c2, Point p) {
    const Point from = at_;
    const auto bend = [&](Point a, Point b, Point c) {
        return length(scale_.turn({a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y}));
    };
    double n = std::sqrt(0.75 / kFlat * std::max(bend(from, c1, c2), bend(c1, c2, p)));
    if (half_ > 0) {
        // The angle it turns by, at most
        Point way[3] = {unit(c1 - from), unit(c2 - c1), unit(p - c2)};
        if (dot(way[0], way[0]) == 0) way[0] = way[1];
        if (dot(way[2], way[2]) == 0) way[2] = way[1];
        const double turn = kHalfPi * (length(way[1] - way[0]) + length(way[2] - way[1]));
        n = std::max(n, turn * std::sqrt(half_ / (8 * kFlat)));
    }
    if (!(n < kMostLines)) n = kMostLines;
    const auto count = static_cast<size_t>(n) + 1;
    for (size_t i = 1; i < count; ++i) {
        const double t = static_cast<double>(i) / static_cast<double>(count), s = 1 - t;
        lineTo(from * (s * s * s) + c1 * (3 * s * s * t) + c2 * (3 * s * t * t) + p * (t * t * t),
               true);
    }
    lineTo(p);
}

void Outline::quadTo(Point c, Point p) {
    const Point a = at_;
    curveTo(a + (c - a) * (2.0 / 3), p + (c - p) * (2.0 / 3), p);
}

// An arc of the unit circle from u to v, an eighth of a turn at most, as one curve
void Outline::arcPiece(Point u, Point v, double way, const Matrix& ellipse, Point end) {
    const double c = std::sqrt(std::max(0.0, (1 + dot(u, v)) / 2)), s = length(v - u) / 2;
    const double k = 4.0 / 3 * s / (1 + c);
    curveTo(ellipse(u + quarter(u, way) * k), ellipse(v - quarter(v, way) * k), end);
}

void Outline::arcTo(double rx, double ry, double turn, bool large, bool sweep, Point p) {
    const Point from = at_;
    rx = std::abs(rx), ry = std::abs(ry);
    if (from.x == p.x && from.y == p.y) return;
    if (rx == 0 || ry == 0) return lineTo(p);
    double s = 0, c = 0;
    sineCosine(turn, s, c);
    const Point half = (from - p) * 0.5, middle = (from + p) * 0.5;
    Point u{(c * half.x + s * half.y) / rx, (-s * half.x + c * half.y) / ry};
    double q = dot(u, u);
    if (!std::isfinite(q) || q == 0) return lineTo(p);
    if (q > 1) {
        const double k = std::sqrt(q);
        rx *= k, ry *= k;
        u = u * (1 / k);
        q = 1;
    }
    const double k = std::sqrt((1 - q) / q) * (large == sweep ? -1 : 1);
    const Point centre{k * u.y, -k * u.x};
    const Matrix circle{c * rx, s * rx, -s * ry, c * ry, middle.x, middle.y};
    const Matrix ellipse = circle * moved(centre.x, centre.y);
    const double way = sweep ? 1 : -1;
    Point at = unit(u - centre);
    const Point last = unit(Point{-u.x, -u.y} - centre);
    const auto same = [&](Point a) { return length(a - last) < 1e-9; };
    for (int i = 0; i < 4; ++i) {
        const Point next = quarter(at, way);
        // A quarter turn is left, or less
        const bool ends =
            same(next) || (dot(at, last) > 0 && (same(at) ? !large : cross(at, last) * way > 0));
        const Point to = ends ? last : next, half2 = unit(at + to);
        arcPiece(at, half2, way, ellipse, ellipse(half2));
        arcPiece(half2, to, way, ellipse, ends ? p : ellipse(to));
        at = to;
        if (ends) break;
    }
}

void Outline::rect(double x, double y, double w, double h, double rx, double ry) {
    moveTo({x + rx, y});
    lineTo({x + w - rx, y});
    if (rx > 0) arcTo(rx, ry, 0, false, true, {x + w, y + ry});
    lineTo({x + w, y + h - ry});
    if (rx > 0) arcTo(rx, ry, 0, false, true, {x + w - rx, y + h});
    lineTo({x + rx, y + h});
    if (rx > 0) arcTo(rx, ry, 0, false, true, {x, y + h - ry});
    if (rx > 0) {
        lineTo({x, y + ry});
        arcTo(rx, ry, 0, false, true, {x + rx, y});
    }
    close();
}

void Outline::ellipse(double cx, double cy, double rx, double ry) {
    moveTo({cx + rx, cy});
    arcTo(rx, ry, 0, false, true, {cx, cy + ry});
    arcTo(rx, ry, 0, false, true, {cx - rx, cy});
    arcTo(rx, ry, 0, false, true, {cx, cy - ry});
    arcTo(rx, ry, 0, false, true, {cx + rx, cy});
    close();
}

// ---- path data ------------------------------------------------------------------------------

bool PathReader::step(size_t& parts) {
    for (size_t before = out_.points.size(), after; parts; before = after) {
        scan_.spaces();
        if (scan_.done()) {
            if (kind_ == Kind::Polygon && !first_) out_.close();
            return true;
        }
        const bool read = kind_ == Kind::Path ? command() : points();
        after = out_.points.size();
        parts -= std::min(parts, 1 + after - before);
        if (read) continue;
        damaged_ = true;
        if (kind_ == Kind::Polygon && !first_) out_.close();
        return true;
    }
    return false;
}

bool PathReader::points() {
    Point p;
    if (!first_) scan_.separator();
    if (!scan_.number(p.x)) return false;
    scan_.separator();
    if (!scan_.number(p.y)) return false;
    first_ ? out_.moveTo(p) : out_.lineTo(p);
    first_ = false;
    return true;
}

bool PathReader::command() {
    const char c = scan_.peek();
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
        command_ = c;
        scan_.skip();
        scan_.spaces();
    } else if (!command_ || (command_ | 32) == 'z') {
        return false;
    } else {
        // More numbers repeat the command, and after a move they are lines
        if (command_ == 'M') command_ = 'L';
        if (command_ == 'm') command_ = 'l';
        scan_.separator();
    }
    const char kind = static_cast<char>(command_ & ~32);
    if (first_ && kind != 'M') return false;
    const Point at = out_.at(), base = command_ & 32 ? at : Point{};
    const char last = last_;
    last_ = kind;

    double v[7] = {};
    size_t count = 0;
    switch (kind) {
    case 'Z':
        out_.close();
        return true;
    case 'H':
    case 'V':
        count = 1;
        break;
    case 'M':
    case 'L':
    case 'T':
        count = 2;
        break;
    case 'S':
    case 'Q':
        count = 4;
        break;
    case 'C':
        count = 6;
        break;
    case 'A':
        count = 7;
        break;
    default:
        return false;
    }
    for (size_t i = 0; i < count; ++i) {
        if (i) scan_.separator();
        if (kind == 'A' && (i == 3 || i == 4)) {
            bool on = false;
            if (!scan_.flag(on)) return false;
            v[i] = on;
        } else if (!scan_.number(v[i])) {
            return false;
        }
    }
    const Point a = base + Point{v[0], v[1]}, b = base + Point{v[2], v[3]};
    switch (kind) {
    case 'M':
        out_.moveTo(a);
        first_ = false;
        break;
    case 'L':
        out_.lineTo(a);
        break;
    case 'H':
        out_.lineTo({base.x + v[0], at.y});
        break;
    case 'V':
        out_.lineTo({at.x, base.y + v[0]});
        break;
    case 'C':
        control_ = b;
        out_.curveTo(a, b, base + Point{v[4], v[5]});
        break;
    case 'S': {
        const Point c1 = last == 'C' || last == 'S' ? at * 2 - control_ : at;
        control_ = a;
        out_.curveTo(c1, a, b);
        break;
    }
    case 'Q':
        control_ = a;
        out_.quadTo(a, b);
        break;
    case 'T':
        control_ = last == 'Q' || last == 'T' ? at * 2 - control_ : at;
        out_.quadTo(control_, a);
        break;
    default:
        out_.arcTo(v[0], v[1], v[2], v[3] != 0, v[4] != 0, base + Point{v[5], v[6]});
    }
    return true;
}

// ---- a stroke -------------------------------------------------------------------------------

Stroker::Stroker(const Outline& outline, const Pen& pen, const Matrix& before, const Matrix& after,
                 PieceTaker& out)
    : outline_(outline),
      pen_(pen),
      before_(before),
      after_(after),
      out_(out),
      half_(pen.width / 2) {
    // Two directions this near make a line that stays by the circle
    const double r = half_ * after.most();
    flat_ = r > kFlat ? 1 - kFlat / r : 0;
    flat_ = 2 * flat_ * flat_ - 1;
}

bool Stroker::step(size_t& parts) {
    for (; parts; parts -= std::min(parts, 1 + given_ / 4)) {
        given_ = 0;
        switch (phase_) {
        case Phase::Next:
            if (which_ == outline_.lines.size()) return true;
            line_.resize(0);
            closed_ = outline_.lines[which_].closed;
            copied_ = outline_.lines[which_].from;
            phase_ = Phase::Copy;
            break;
        case Phase::Copy: {
            const Line& l = outline_.lines[which_];
            if (copied_ < l.to) {
                Vertex v = outline_.points[copied_++];
                v.at = before_(v.at);
                // The same place again has no direction
                if (line_.empty() || length(v.at - line_.back().at) > 0) line_.push_back(v);
                break;
            }
            while (closed_ && line_.size() > 1 && !(length(line_[0].at - line_.back().at) > 0))
                line_.resize(line_.size() - 1);
            ++which_;
            at_ = 0;
            if (line_.empty()) { // too far away, all of it
                phase_ = Phase::Next;
            } else if (line_.size() == 1) {
                spot(line_[0].at);
                phase_ = Phase::Next;
            } else if (pen_.dashes.empty()) {
                phase_ = Phase::Lines;
            } else {
                startDash();
                phase_ = Phase::Dash;
            }
            break;
        }
        case Phase::Lines: {
            const size_t n = line_.size(), count = closed_ ? n : n - 1;
            segment(line_, n, closed_, at_);
            if (++at_ == count) phase_ = Phase::Next;
            break;
        }
        case Phase::Dash:
            if (dash()) phase_ = Phase::Next;
            break;
        }
    }
    return false;
}

void Stroker::startDash() {
    double whole = 0;
    for (const double d : pen_.dashes) whole += d;
    double into = std::fmod(pen_.offset, whole); // exact
    if (into < 0) into += whole;
    dashAt_ = 0;
    while (into >= pen_.dashes[dashAt_] && into > 0) {
        into -= pen_.dashes[dashAt_];
        dashAt_ = (dashAt_ + 1) % pen_.dashes.size();
    }
    dashLeft_ = pen_.dashes[dashAt_] - into;
    along_ = 0;
    dash_.resize(0);
    first_.resize(0);
    if (dashAt_ % 2 == 0) dash_.push_back({line_[0].at, false});
    held_ = closed_ && !dash_.empty();
}

// A place of a dash. One where the dash already is would be a line without a direction: a dash can
// begin or end at a corner, but for what the last bit of a number makes of it
void Stroker::addTo(Blocks<Vertex>& d, Vertex v) const {
    if (!d.empty()) {
        const Point step = v.at - d.back().at;
        const double near = 1e-12 * (std::abs(v.at.x) + std::abs(v.at.y)) + 1e-9 * half_;
        if (!(length(step) > near)) return;
    }
    d.push_back(v);
}

void Stroker::drawDash(const Blocks<Vertex>& d, Point way) {
    if (d.size() == 1) {
        // No length, but a direction: a square end stands along it
        if (pen_.cap == Cap::Square) {
            const Point u = unit(way) * half_, side = quarter(u, 1), c = d[0].at;
            piece_ = {c - u + side, c + u + side, c + u - side, c - u - side};
            give();
        } else {
            spot(d[0].at);
        }
    }
    for (size_t i = 0; i + 1 < d.size(); ++i) segment(d, d.size(), false, i);
}

// On to the line's next corner or the dash's end, whichever comes first; true at the line's end
bool Stroker::dash() {
    const size_t n = line_.size(), count = closed_ ? n : n - 1;
    const Vertex a = line_[at_], b = line_[(at_ + 1) % n];
    const Point way = b.at - a.at;
    const double whole = length(way), left = whole - along_;
    const bool on = dashAt_ % 2 == 0;
    const bool ends = at_ + 1 == count;
    if (dashLeft_ > left || (dashLeft_ == left && ends)) {
        dashLeft_ -= left;
        along_ = 0;
        if (on) addTo(dash_, b);
        if (++at_ < count) return false;
        if (on && held_) {
            // One dash all the way round
            for (size_t i = 0; i < n; ++i) segment(line_, n, true, i);
            return true;
        }
        // What a closed line begins with goes on from what it ends with
        for (size_t i = 0; i < first_.size(); ++i) addTo(dash_, first_[i]);
        // One that begins where the line ends isn't there, not even as a dot
        if (dash_.size() > 1 || !first_.empty()) drawDash(dash_, on ? way : firstWay_);
        return true;
    }
    along_ += dashLeft_;
    const Vertex here{a.at + way * (along_ / whole), false};
    if (on) {
        addTo(dash_, here);
        if (held_) {
            std::swap(first_, dash_);
            firstWay_ = way;
            held_ = false;
        } else {
            drawDash(dash_, way);
        }
        dash_.resize(0);
    }
    dashAt_ = (dashAt_ + 1) % pen_.dashes.size();
    dashLeft_ = pen_.dashes[dashAt_];
    if (!on) dash_.push_back(here);
    return false;
}

void Stroker::segment(const Blocks<Vertex>& line, size_t count, bool closed, size_t i) {
    const Point a = line[i].at, b = line[(i + 1) % count].at, u = unit(b - a);
    const Point side = quarter(u, 1) * half_;
    const bool first = !closed && i == 0, last = !closed && i + 2 == count;
    const Point back = first && pen_.cap == Cap::Square ? u * half_ : Point{};
    const Point on = last && pen_.cap == Cap::Square ? u * half_ : Point{};
    piece_ = {a - back + side, b + on + side, b + on - side, a - back - side};
    give();
    if (pen_.cap == Cap::Round) {
        if (first) {
            fan(a, quarter(u, 1), u * -1);
            fan(a, u * -1, quarter(u, -1));
        }
        if (last) {
            fan(b, quarter(u, -1), u);
            fan(b, u, quarter(u, 1));
        }
    }
    if (!first) corner(a, unit(a - line[(i + count - 1) % count].at), u, line[i].smooth);
}

// A line of no length: its ends are all there is of it
void Stroker::spot(Point c) {
    if (pen_.cap == Cap::Butt) return;
    if (pen_.cap == Cap::Square) {
        piece_ = {{c.x - half_, c.y - half_},
                  {c.x + half_, c.y - half_},
                  {c.x + half_, c.y + half_},
                  {c.x - half_, c.y + half_}};
        return give();
    }
    Point at{1, 0};
    piece_.clear();
    for (int i = 0; i < 4; ++i, at = quarter(at, 1)) between(at, quarter(at, 1));
    for (Point& p : piece_) p = c + p * half_;
    give();
}

void Stroker::corner(Point c, Point from, Point to, bool smooth) {
    const double turn = cross(from, to), ahead = dot(from, to);
    if (turn == 0 && ahead > 0) return;
    const double out = turn > 0 ? -1 : 1; // the side that opens
    const Point a = quarter(from, out), b = quarter(to, out);
    Join join = pen_.join;
    double most = pen_.miter * pen_.miter;
    if (smooth) join = ahead > 0.9 ? Join::Miter : Join::Round, most = 4;
    if (join == Join::Round) {
        if (ahead > 0) return fan(c, a, b);
        const Point middle = ahead > -0.999 ? unit(a + b) : from;
        fan(c, a, middle);
        fan(c, middle, b);
        return;
    }
    piece_ = {c, c + a * half_};
    if (join == Join::Miter && 2 <= most * (1 + ahead) && ahead > -1 + 1e-9)
        piece_.push_back(c + (a + b) * (half_ / (1 + ahead)));
    piece_.push_back(c + b * half_);
    give();
}

// A slice of the circle, a quarter turn at most
void Stroker::fan(Point c, Point from, Point to) {
    piece_.clear();
    between(from, to);
    piece_.push_back(to);
    for (Point& p : piece_) p = c + p * half_;
    piece_.push_back(c);
    give();
}

// The directions from one to the other, without the last
void Stroker::between(Point from, Point to, int halves) {
    if (dot(from, to) >= flat_ || halves == kMostHalves) {
        piece_.push_back(from);
        return;
    }
    const Point middle = unit(from + to);
    between(from, middle, halves + 1);
    between(middle, to, halves + 1);
}

void Stroker::give() {
    double area = 0;
    for (Point& p : piece_) p = after_(p);
    for (size_t i = 0; i < piece_.size(); ++i)
        area += cross(piece_[i] - piece_[0], piece_[(i + 1) % piece_.size()] - piece_[0]);
    if (area < 0) std::reverse(piece_.begin(), piece_.end());
    given_ += piece_.size();
    out_.piece(piece_.data(), piece_.size());
}

} // namespace bineye::image::svg

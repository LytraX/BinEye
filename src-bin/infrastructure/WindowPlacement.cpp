#include "WindowPlacement.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <json-c/json.h>

namespace WindowPlacement {

static double overlapArea(const Rect& a, const Rect& b) {
    const double w = std::min(a.right(), b.right()) - std::max(a.x, b.x);
    const double h = std::min(a.bottom(), b.bottom()) - std::max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
}

// The monitor whose work area overlaps `bounds` most; -1 when none does
static int mostOverlapping(const Rect& bounds, const std::vector<Monitor>& monitors) {
    int best = -1;
    double bestArea = 0;
    for (size_t i = 0; i < monitors.size(); ++i) {
        const double area = overlapArea(bounds, monitors[i].work);
        if (area > bestArea) {
            bestArea = area;
            best = static_cast<int>(i);
        }
    }
    return best;
}

// The title bar's grip (its top strip, the middle half of its width) has enough of itself inside
// one work area to be dragged back
static bool reachable(const Rect& bounds, const std::vector<Monitor>& monitors) {
    const Rect grip{bounds.x + bounds.width / 4, bounds.y, bounds.width / 2,
                    std::min(kTitleBarHeight, bounds.height)};
    for (const auto& monitor : monitors) {
        const double w =
            std::min(grip.right(), monitor.work.right()) - std::max(grip.x, monitor.work.x);
        const double h =
            std::min(grip.bottom(), monitor.work.bottom()) - std::max(grip.y, monitor.work.y);
        if (w >= kReachWidth && h >= kReachHeight) {
            return true;
        }
    }
    return false;
}

static Rect centred(double width, double height, const Rect& work) {
    return {work.x + (work.width - width) / 2, work.y + (work.height - height) / 2, width, height};
}

// At least the minimum, at most the work area (the work area wins over the minimum)
static double fitLength(double length, double minimum, double available) {
    return std::min(std::max(length, minimum), available);
}

// Inside the work area, but for the window's invisible border
static bool fitsWithBorder(const Rect& bounds, const Rect& work) {
    return bounds.x >= work.x - kBorder && bounds.y >= work.y - kBorder &&
           bounds.right() <= work.right() + kBorder && bounds.bottom() <= work.bottom() + kBorder;
}

// The primary's index, the first monitor when it isn't known, -1 without monitors
static int validPrimary(int primary, const std::vector<Monitor>& monitors) {
    if (primary >= 0 && primary < static_cast<int>(monitors.size())) {
        return primary;
    }
    return monitors.empty() ? -1 : 0;
}

Placement placeWindow(const std::optional<Saved>& saved, const std::vector<Monitor>& monitors,
                      int primary, Rect defaultSize, Rect minimum) {
    Placement result;
    primary = validPrimary(primary, monitors);
    if (primary < 0) {
        // Nothing to check against: the stored size, or the default, where the system puts it
        result.bounds = saved ? saved->bounds : defaultSize;
        result.maximized = saved && saved->maximized;
        result.restored = saved.has_value();
        return result;
    }

    if (!saved) {
        const Rect& work = monitors[primary].work;
        result.bounds = centred(fitLength(defaultSize.width, 0, work.width),
                                fitLength(defaultSize.height, 0, work.height), work);
        result.monitor = primary;
        return result;
    }

    // Without a place, the monitor it was on (matched by its work area's place), or the primary
    int target = -1;
    // The monitor the normal bounds lie on, when a maximized window is brought onto another one
    int from = -1;
    bool moved = false;
    if (saved->hasPosition) {
        target = mostOverlapping(saved->bounds, monitors);
        if (saved->maximized && saved->monitor) {
            const int maximizedOn = mostOverlapping(saved->monitor->work, monitors);
            if (maximizedOn >= 0 && maximizedOn != target) {
                from = target;
                target = maximizedOn;
                moved = true;
            }
        }
    } else if (saved->monitor) {
        target = mostOverlapping(saved->monitor->work, monitors);
    }
    if (target < 0) {
        target = primary;
    }
    const Rect& work = monitors[target].work;

    const double border =
        saved->hasPosition && !moved && fitsWithBorder(saved->bounds, work) ? 2 * kBorder : 0;
    const double width = fitLength(saved->bounds.width, minimum.width, work.width + border);
    const double height = fitLength(saved->bounds.height, minimum.height, work.height + border);
    result.maximized = saved->maximized;
    result.monitor = target;

    if (!saved->hasPosition) {
        result.bounds = centred(width, height, work);
        result.restored = true;
        return result;
    }

    Rect bounds{saved->bounds.x, saved->bounds.y, width, height};
    if (moved) {
        if (from < 0) {
            bounds = centred(width, height, work);
        } else {
            bounds.x += work.x - monitors[from].work.x;
            bounds.y += work.y - monitors[from].work.y;
        }
    }
    if (moved || width != saved->bounds.width || height != saved->bounds.height) {
        // The top-left inside the work area, then moved in so the whole window fits
        bounds.x = std::clamp(bounds.x, work.x, work.right());
        bounds.y = std::clamp(bounds.y, work.y, work.bottom());
        bounds.x = std::max(work.x, std::min(bounds.x, work.right() - width));
        bounds.y = std::max(work.y, std::min(bounds.y, work.bottom() - height));
    }
    // Reachable as it will be: a window shrunk to fit is judged at its new size
    if (!reachable(bounds, monitors)) {
        result.bounds = centred(width, height, work);
        return result;
    }
    result.bounds = bounds;
    result.restored = true;
    return result;
}

Placement placeBeside(const Rect& beside, const std::vector<Monitor>& monitors, int primary,
                      Rect size, Rect minimum) {
    Placement result;
    int on = mostOverlapping(beside, monitors);
    if (on < 0) {
        on = validPrimary(primary, monitors);
    }
    if (on < 0) {
        result.bounds = {beside.right(), beside.y, size.width, size.height};
        return result;
    }
    const Rect& work = monitors[on].work;
    const double width = fitLength(size.width, minimum.width, work.width);
    const double height = fitLength(size.height, minimum.height, work.height);
    // Before it only where the window is on this monitor at all, or it would end off its right edge
    const double x = beside.right() + width <= work.right() ? std::max(beside.right(), work.x)
                     : beside.x - width >= work.x && beside.x <= work.right()
                         ? beside.x - width
                         : work.right() - width;
    const double y = std::max(work.y, std::min(beside.y, work.bottom() - height));
    result.bounds = {x, y, width, height};
    result.monitor = on;
    return result;
}

Placement stepAside(Placement placement, const std::vector<Monitor>& monitors) {
    if (placement.monitor < 0) {
        return placement;
    }
    const Rect& work = monitors[placement.monitor].work;
    const auto step = [](double at, double end, double from, double to) {
        return end + kStepAside <= to ? at + kStepAside : std::max(from, at - kStepAside);
    };
    Rect& bounds = placement.bounds;
    bounds.x = step(bounds.x, bounds.right(), work.x, work.right());
    bounds.y = step(bounds.y, bounds.bottom(), work.y, work.bottom());
    return placement;
}

// ---- the record kept from the window's notifications

void Tracker::start(const Rect& normal, bool hasPosition) {
    normal_ = normal;
    hasPosition_ = hasPosition;
    record_.reset();
}

bool Tracker::observe(WindowState state, const Rect& frame, const std::optional<Monitor>& monitor) {
    if (state == WindowState::Minimized || state == WindowState::FullScreen) {
        return false;
    }
    const bool maximized = state == WindowState::Maximized;
    if (state == WindowState::Normal) {
        normal_ = frame;
    }
    Saved saved;
    saved.bounds = normal_;
    saved.hasPosition = hasPosition_;
    saved.maximized = maximized;
    saved.monitor = monitor;
    const auto sameRect = [](const Rect& a, const Rect& b) {
        return a.x == b.x && a.y == b.y && a.width == b.width && a.height == b.height;
    };
    const bool changed =
        !record_ || !sameRect(record_->bounds, saved.bounds) ||
        record_->maximized != saved.maximized || record_->monitor.has_value() != monitor.has_value() ||
        (monitor && (!sameRect(record_->monitor->work, monitor->work) ||
                     record_->monitor->scale != monitor->scale));
    record_ = saved;
    return changed;
}

// ---- the file

// Coordinates and sizes beyond this aren't a desktop's
constexpr double kLimit = 1e6;

static bool readNumber(json_object* object, const char* key, double& out) {
    json_object* value = nullptr;
    if (!json_object_object_get_ex(object, key, &value)) {
        return false;
    }
    const json_type type = json_object_get_type(value);
    if (type != json_type_double && type != json_type_int) {
        return false;
    }
    const double number = json_object_get_double(value);
    if (!std::isfinite(number) || std::fabs(number) > kLimit) {
        return false;
    }
    out = number;
    return true;
}

static bool readSize(json_object* object, Rect& rect) {
    return readNumber(object, "width", rect.width) && readNumber(object, "height", rect.height) &&
           rect.width > 0 && rect.height > 0;
}

static json_object* parseObject(std::string_view text) {
    if (text.empty()) {
        return nullptr;
    }
    json_tokener* tokener = json_tokener_new();
    json_object* root = json_tokener_parse_ex(tokener, text.data(), static_cast<int>(text.size()));
    const bool whole = json_tokener_get_error(tokener) == json_tokener_success &&
                       json_tokener_get_parse_end(tokener) == text.size();
    json_tokener_free(tokener);
    if (!root || !whole || !json_object_is_type(root, json_type_object)) {
        json_object_put(root);
        return nullptr;
    }
    return root;
}

std::optional<Saved> parseRecord(std::string_view fileText, const std::string& role) {
    json_object* root = parseObject(fileText);
    if (!root) {
        return std::nullopt;
    }
    std::optional<Saved> result;
    json_object* record = nullptr;
    if (json_object_object_get_ex(root, role.c_str(), &record) &&
        json_object_is_type(record, json_type_object)) {
        Saved saved;
        const bool ok = readSize(record, saved.bounds);
        const bool hasX = readNumber(record, "x", saved.bounds.x);
        const bool hasY = readNumber(record, "y", saved.bounds.y);
        saved.hasPosition = hasX && hasY;
        json_object* value = nullptr;
        if (json_object_object_get_ex(record, "maximized", &value)) {
            saved.maximized =
                json_object_is_type(value, json_type_boolean) && json_object_get_boolean(value);
        }
        if (json_object_object_get_ex(record, "open", &value) &&
            json_object_is_type(value, json_type_boolean)) {
            saved.open = json_object_get_boolean(value) != 0;
        }
        if (json_object_object_get_ex(record, "monitor", &value) &&
            json_object_is_type(value, json_type_object)) {
            Monitor monitor;
            if (readNumber(value, "x", monitor.work.x) && readNumber(value, "y", monitor.work.y) &&
                readSize(value, monitor.work) && readNumber(value, "scale", monitor.scale) &&
                monitor.scale > 0) {
                saved.monitor = monitor;
            }
        }
        if (ok) {
            result = saved;
        }
    }
    json_object_put(root);
    return result;
}

// Two decimals: a DIP of a scaled monitor is a fraction of a pixel, and the pixels come back whole
static json_object* number(double value) {
    const double rounded = std::round(value * 100) / 100;
    if (rounded == std::floor(rounded)) {
        return json_object_new_int64(static_cast<int64_t>(rounded));
    }
    // Written as the two decimals, not as the double's 17 digits
    char text[32];
    std::snprintf(text, sizeof text, "%.2f", rounded);
    return json_object_new_double_s(rounded, text);
}

std::string withRecord(std::string_view fileText, const std::string& role, const Saved& saved) {
    json_object* root = parseObject(fileText);
    if (!root) {
        root = json_object_new_object();
    }
    json_object* record = json_object_new_object();
    if (saved.hasPosition) {
        json_object_object_add(record, "x", number(saved.bounds.x));
        json_object_object_add(record, "y", number(saved.bounds.y));
    }
    json_object_object_add(record, "width", number(saved.bounds.width));
    json_object_object_add(record, "height", number(saved.bounds.height));
    json_object_object_add(record, "maximized", json_object_new_boolean(saved.maximized));
    if (saved.open) {
        json_object_object_add(record, "open", json_object_new_boolean(*saved.open));
    }
    if (saved.monitor) {
        json_object* monitor = json_object_new_object();
        json_object_object_add(monitor, "x", number(saved.monitor->work.x));
        json_object_object_add(monitor, "y", number(saved.monitor->work.y));
        json_object_object_add(monitor, "width", number(saved.monitor->work.width));
        json_object_object_add(monitor, "height", number(saved.monitor->work.height));
        json_object_object_add(monitor, "scale", number(saved.monitor->scale));
        json_object_object_add(record, "monitor", monitor);
    }
    json_object_object_add(root, role.c_str(), record);
    std::string text = json_object_to_json_string_ext(
        root, JSON_C_TO_STRING_PRETTY | JSON_C_TO_STRING_SPACED | JSON_C_TO_STRING_NOSLASHESCAPE);
    json_object_put(root);
    text += '\n';
    return text;
}

} // namespace WindowPlacement

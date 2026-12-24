// Where the window opens (WindowPlacement.h): placeWindow's rules against the monitors there are,
// and window.json's records; and the sidebars' own windows (SidebarRules.h). Built on request
// (`cmake --build <dir> --target window-placement-tests`), run with no arguments: prints each check,
// exits 0 when all pass.
#include "../SidebarRules.h"
#include "../WindowPlacement.h"

#include <cmath>
#include <cstdio>
#include <string>

using namespace WindowPlacement;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const char* what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
}

static bool near(double a, double b) {
    return std::fabs(a - b) < 0.01;
}

static bool same(const Rect& a, const Rect& b) {
    return near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height);
}

static Saved at(double x, double y, double width, double height, bool maximized = false) {
    Saved saved;
    saved.bounds = {x, y, width, height};
    saved.maximized = maximized;
    return saved;
}

// A monitor as Windows gives it in logical units: its top-left in pixels, its size in DIPs
static Monitor windowsMonitor(double x, double y, double pixelWidth, double pixelHeight,
                              double scale) {
    return {{x, y, pixelWidth / scale, pixelHeight / scale}, scale};
}

int main() {
    // This PC's layout: a 175% monitor left of the primary, two to its right
    const Monitor primary{{0, 0, 2560, 1032}, 1};
    const Monitor left = windowsMonitor(-3840, 0, 3840, 2076, 1.75);
    const Monitor right{{2560, 0, 1920, 1032}, 1};
    const std::vector<Monitor> desk{primary, left, right};

    {
        const auto p = placeWindow(at(300, 200, 1000, 700), desk, 0);
        check(p.restored && p.monitor == 0 && same(p.bounds, {300, 200, 1000, 700}),
              "the same monitor: the same place and size");
    }
    {
        // Docked by Windows: the invisible border, 7 px, is past the work area
        const Rect leftHalf{-7, 0, 1294, 1039};
        const auto p = placeWindow(at(-7, 0, 1294, 1039), desk, 0);
        check(p.restored && p.monitor == 0 && same(p.bounds, leftHalf),
              "docked to the left half: the same place and size");
        const auto q = placeWindow(at(1273, 0, 1294, 1039), desk, 0);
        check(q.restored && q.monitor == 0 && same(q.bounds, {1273, 0, 1294, 1039}),
              "docked to the right half, its border on the next monitor: the same");
        const auto r = placeWindow(at(-3845, 0, 1107, 1191), desk, 0);
        check(r.restored && r.monitor == 1 && same(r.bounds, {-3845, 0, 1107, 1191}),
              "docked on the scaled monitor: the same");
        const auto s = placeWindow(at(-7, 0, 1294, 1060), desk, 0);
        check(near(s.bounds.height, 1032), "taller than the border explains: shrunk to fit");
    }
    {
        const auto p = placeWindow(at(2700, 100, 900, 700), {primary}, 0);
        check(!p.restored && p.monitor == 0 &&
                  same(p.bounds, {(2560 - 900) / 2.0, (1032 - 700) / 2.0, 900, 700}),
              "its monitor removed: centred on the primary, its size kept");
    }
    {
        const Monitor lowered{{0, 0, 1280, 680}, 1};
        const auto p = placeWindow(at(100, 100, 1200, 900), {lowered}, 0);
        check(p.restored && p.monitor == 0, "resolution lowered: still reachable, kept there");
        check(near(p.bounds.width, 1200) && near(p.bounds.height, 680),
              "resolution lowered: shrunk to the work area's height, its width kept");
        check(near(p.bounds.x, 80) && near(p.bounds.y, 0),
              "resolution lowered: moved in so it fits (x 100 -> 80, y 100 -> 0)");
    }
    {
        // 100% -> 150% on the same 1920x1040-pixel monitor: its DIPs shrink to 1280x693.33
        const Monitor at100 = windowsMonitor(0, 0, 1920, 1040, 1);
        const Monitor at150 = windowsMonitor(0, 0, 1920, 1040, 1.5);
        const auto small = placeWindow(at(200, 100, 900, 600), {at150}, 0);
        check(small.restored && same(small.bounds, {200, 100, 900, 600}),
              "scale 100 -> 150: a size that still fits keeps its logical size and place");
        const auto large = placeWindow(at(200, 100, 1000, 700), {at150}, 0);
        check(large.restored && near(large.bounds.width, 1000) &&
                  near(large.bounds.height, 1040 / 1.5) && near(large.bounds.y, 0),
              "scale 100 -> 150: a size that no longer fits shrinks to the work area");
        const auto back = placeWindow(at(400, 200, 800, 500), {at100}, 0);
        check(back.restored && same(back.bounds, {400, 200, 800, 500}),
              "scale 150 -> 100: the same logical size and place");
    }
    {
        const auto p = placeWindow(at(-3000, 150, 1100, 800), desk, 0);
        check(p.restored && p.monitor == 1 && same(p.bounds, {-3000, 150, 1100, 800}),
              "a monitor to the left (negative x): restored there");
        const Monitor above{{0, -1080, 1920, 1040}, 1};
        const auto q = placeWindow(at(100, -900, 900, 700), {primary, above}, 0);
        check(q.restored && q.monitor == 1 && same(q.bounds, {100, -900, 900, 700}),
              "a monitor above (negative y): restored there");
    }
    {
        const auto p = placeWindow(at(2700, 100, 900, 700, true), desk, 0);
        check(p.restored && p.maximized && p.monitor == 2 && same(p.bounds, {2700, 100, 900, 700}),
              "saved maximized on the secondary: maximized there, its normal bounds kept");
        const auto q = placeWindow(at(2700, 100, 900, 700, true), {primary}, 0);
        check(q.maximized && q.monitor == 0,
              "saved maximized on a secondary that's gone: maximized on the primary");
    }
    {
        const auto off = placeWindow(at(300, -10, 900, 700), {primary}, 0);
        check(!off.restored && same(off.bounds, {830, 166, 900, 700}),
              "title bar 10 px above the top: 22 px reachable, centred");
        const auto edge = placeWindow(at(300, -8, 900, 700), {primary}, 0);
        check(edge.restored && same(edge.bounds, {300, -8, 900, 700}),
              "title bar 8 px above the top: 24 px reachable, kept");
        const auto low = placeWindow(at(300, 1020, 900, 700), {primary}, 0);
        check(!low.restored, "title bar 12 px above the bottom of the work area: centred");
        // The grip is the middle half of the title bar: x -725 .. -175 for this one
        const auto side = placeWindow(at(-1000, 100, 1100, 700), {primary}, 0);
        check(!side.restored, "most of the window left of the only monitor: centred");
        const auto sideOk = placeWindow(at(-600, 100, 1100, 700), {primary}, 0);
        check(sideOk.restored, "the grip's last 225 px on the monitor: kept");
    }
    {
        const auto p = placeWindow(at(-5000, 0, 7000, 8000), desk, 0);
        check(p.restored && p.monitor == 1 && same(p.bounds, left.work),
              "larger than every monitor: the work area of the one it overlaps most");
        const auto q = placeWindow(at(100, 50, 10000, 8000), {primary}, 0);
        check(q.restored && same(q.bounds, primary.work),
              "10000x8000 on one monitor: shrunk to the work area");
    }
    {
        const auto p = placeWindow(at(20000, 100, 900, 700), desk, 0);
        check(!p.restored && p.monitor == 0 &&
                  same(p.bounds, {(2560 - 900) / 2.0, (1032 - 700) / 2.0, 900, 700}),
              "x = 20000: centred on the primary");
    }
    {
        const auto p = placeWindow(std::nullopt, desk, 0, {0, 0, 816, 639});
        check(!p.restored && !p.maximized && p.monitor == 0 &&
                  same(p.bounds, {(2560 - 816) / 2.0, (1032 - 639) / 2.0, 816, 639}),
              "no stored window: the default size, centred on the primary");
        const auto q = placeWindow(std::nullopt, {right, primary}, 1);
        check(q.monitor == 1 && same(q.bounds, {880, 216, 800, 600}),
              "no stored window: centred on the primary when it isn't the first monitor");
    }
    {
        const auto p = placeWindow(at(100, 100, 300, 200), {primary}, 0);
        check(p.restored && same(p.bounds, {100, 100, 640, 480}),
              "smaller than the minimum: 640x480");
        const Monitor tiny{{0, 0, 600, 400}, 1};
        const auto q = placeWindow(at(0, 0, 800, 600), {tiny}, 0);
        check(same(q.bounds, {0, 0, 600, 400}), "a work area below the minimum wins");
    }
    {
        Saved wayland = at(0, 0, 1000, 700);
        wayland.hasPosition = false;
        wayland.monitor = right;
        const auto p = placeWindow(wayland, desk, 0);
        check(p.restored && p.monitor == 2 && same(p.bounds, {2560 + 460, 166, 1000, 700}),
              "no place (Wayland): its size, on the monitor it was on");
        wayland.monitor.reset();
        const auto q = placeWindow(wayland, desk, 0);
        check(q.monitor == 0 && near(q.bounds.width, 1000), "no place, no monitor: the primary");
    }
    {
        const auto p = placeWindow(at(10, 10, 900, 700), {}, -1);
        check(p.monitor == -1 && same(p.bounds, {10, 10, 900, 700}),
              "no monitors: the stored size, placed by the system");
    }

    // ---- maximized on another monitor than its normal bounds
    {
        Saved saved = at(300, 200, 1000, 700, true);
        saved.monitor = right;
        const auto p = placeWindow(saved, desk, 0);
        check(p.restored && p.maximized && p.monitor == 2 &&
                  same(p.bounds, {2560 + 300, 200, 1000, 700}),
              "maximized on another monitor: opens there, the normal bounds brought over");
    }
    {
        Saved saved = at(1500, 300, 1000, 700, true);
        saved.monitor = right;
        const auto p = placeWindow(saved, desk, 0);
        check(p.restored && p.monitor == 2 && same(p.bounds, {2560 + 920, 300, 1000, 700}),
              "brought over, then fitted inside that monitor's work area");
    }
    {
        Saved saved = at(300, 200, 1000, 700, true);
        saved.monitor = right;
        const auto p = placeWindow(saved, {primary, left}, 0);
        check(p.restored && p.monitor == 0 && same(p.bounds, {300, 200, 1000, 700}),
              "the monitor it was maximized on removed: its normal bounds, maximized there");
    }
    {
        Saved saved = at(300, 200, 1000, 700, false);
        saved.monitor = right;
        const auto p = placeWindow(saved, desk, 0);
        check(p.monitor == 0 && same(p.bounds, {300, 200, 1000, 700}),
              "not maximized: the normal bounds' own monitor, whatever the record's");
    }
    {
        Saved saved = at(5000, 5000, 1000, 700, true);
        saved.monitor = right;
        const auto p = placeWindow(saved, desk, 0);
        check(p.monitor == 2 && same(p.bounds, {2560 + 460, 166, 1000, 700}),
              "normal bounds on no monitor: centred on the one it was maximized on");
    }

    // ---- the record kept from the window's notifications
    {
        Tracker tracker;
        tracker.start({300, 200, 1000, 700}, true);
        check(!tracker.record(), "nothing recorded before the first notification");
        tracker.observe(WindowState::Normal, {2700, 150, 1000, 700}, right);
        // Maximized at once, before any save timer could read the moved window
        check(tracker.observe(WindowState::Maximized, {2560, 0, 1920, 1032}, right),
              "the maximize changes the record");
        const auto& r = tracker.record();
        check(r && same(r->bounds, {2700, 150, 1000, 700}) && r->maximized && r->monitor &&
                  same(r->monitor->work, right.work),
              "moved, then maximized at once: the moved bounds and the monitor moved to");
    }
    {
        Tracker tracker;
        tracker.start({300, 200, 1000, 700}, true);
        tracker.observe(WindowState::Maximized, {0, 0, 2560, 1032}, primary);
        tracker.observe(WindowState::Maximized, {2560, 0, 1920, 1032}, right);
        const auto& r = tracker.record();
        check(r && same(r->bounds, {300, 200, 1000, 700}) && r->maximized && r->monitor &&
                  same(r->monitor->work, right.work),
              "maximized, then moved to another monitor: the record names that monitor");
        const auto p = placeWindow(r, desk, 0);
        check(p.maximized && p.monitor == 2 && same(p.bounds, {2560 + 300, 200, 1000, 700}),
              "and reopens maximized there");
    }
    {
        Tracker tracker;
        tracker.start({300, 200, 1000, 700}, true);
        tracker.observe(WindowState::Normal, {350, 250, 1000, 700}, primary);
        check(!tracker.observe(WindowState::Minimized, {0, 0, 160, 28}, primary) &&
                  !tracker.observe(WindowState::FullScreen, {0, 0, 2560, 1080}, primary),
              "minimized or full screen: no change");
        check(same(tracker.record()->bounds, {350, 250, 1000, 700}) &&
                  !tracker.record()->maximized,
              "the record stays the normal window's");
        check(!tracker.observe(WindowState::Normal, {350, 250, 1000, 700}, primary),
              "the same frame again: no change");
        tracker.observe(WindowState::Maximized, {0, 0, 2560, 1032}, primary);
        tracker.observe(WindowState::Normal, {350, 250, 1000, 700}, primary);
        check(!tracker.record()->maximized && same(tracker.record()->bounds, {350, 250, 1000, 700}),
              "restored: the normal bounds again");
    }
    {
        Tracker tracker;
        tracker.start({300, 200, 1000, 700}, true);
        tracker.observe(WindowState::Normal, {350, 250, 1000, 700}, primary);
        tracker.observe(WindowState::Tiled, {0, 0, 1280, 1032}, primary);
        check(same(tracker.record()->bounds, {350, 250, 1000, 700}) &&
                  !tracker.record()->maximized,
              "tiled: the bounds it had before, not maximized");
    }
    {
        Tracker tracker;
        tracker.start({0, 0, 900, 700}, false);
        tracker.observe(WindowState::Normal, {0, 0, 950, 720}, right);
        check(!tracker.record()->hasPosition && same(tracker.record()->bounds, {0, 0, 950, 720}),
              "without a place (Wayland): the size, no place");
    }

    // ---- the file
    {
        check(!parseRecord("", "main"), "no file: nothing");
        check(!parseRecord("{not json", "main"), "an unreadable file: nothing");
        check(!parseRecord("[1,2]", "main"), "not an object: nothing");
        check(!parseRecord(R"({"main":{"x":1,"y":2,"width":800,"height":600}} x)", "main"),
              "trailing bytes: nothing");
        check(!parseRecord(R"({"other":{"x":1,"y":2,"width":800,"height":600}})", "main"),
              "another role only: nothing");
        check(!parseRecord(R"({"main":{"x":1,"y":2,"width":-800,"height":600}})", "main"),
              "a negative width: nothing");
        check(!parseRecord(R"({"main":{"x":1,"y":2,"width":"800","height":600}})", "main"),
              "a width as a string: nothing");
        check(!parseRecord(R"({"main":{"x":1,"y":2,"width":1e9,"height":600}})", "main"),
              "a width beyond any desktop: nothing");
        const auto noPlace = parseRecord(R"({"main":{"width":800,"height":600}})", "main");
        check(noPlace && !noPlace->hasPosition, "no x and y: a size without a place");
        const auto badMonitor = parseRecord(
            R"({"main":{"x":1,"y":2,"width":800,"height":600,"monitor":{"x":0}}})", "main");
        check(badMonitor && !badMonitor->monitor, "an incomplete monitor is left out");
    }
    {
        Saved saved = at(-3000.57, 150.25, 1100, 800.5, true);
        saved.monitor = left;
        const std::string text =
            withRecord(R"({"sidebar":{"width":300,"height":700}})", "main", saved);
        const auto back = parseRecord(text, "main");
        check(back && same(back->bounds, {-3000.57, 150.25, 1100, 800.5}) && back->maximized &&
                  back->hasPosition && back->monitor && same(back->monitor->work, left.work) &&
                  near(back->monitor->scale, 1.75),
              "a record written and read back");
        check(parseRecord(text, "sidebar").has_value(), "the other roles are kept");
        check(text.find("150.25") != std::string::npos && text.find("1100,") != std::string::npos,
              "numbers are written with two decimals at most");
        const std::string replaced = withRecord("{broken", "main", saved);
        check(parseRecord(replaced, "main").has_value(), "an unreadable file is written anew");
        Saved wayland = at(0, 0, 900, 700);
        wayland.hasPosition = false;
        const auto w = parseRecord(withRecord("", "main", wayland), "main");
        check(w && !w->hasPosition, "a record without a place is written without x and y");
    }

    // ---- the sidebar's window
    const Rect sidebarSize{0, 0, 536, 799};
    const Rect sidebarMinimum{0, 0, kSidebarMinWidth, kSidebarMinHeight};
    const auto beside = [&](const Rect& main, const std::vector<Monitor>& monitors) {
        return placeBeside(main, monitors, 0, sidebarSize, sidebarMinimum);
    };
    {
        const auto p = beside({300, 100, 1000, 800}, desk);
        check(p.monitor == 0 && !p.maximized && same(p.bounds, {1300, 100, 536, 799}),
              "no record: after the main window, their tops level");
    }
    {
        const auto p = beside({1400, 100, 1000, 800}, desk);
        check(same(p.bounds, {1400 - 536, 100, 536, 799}), "no room after it: before it");
    }
    {
        const auto p = beside({0, 0, 2560, 1032}, desk);
        check(same(p.bounds, {2560 - 536, 0, 536, 799}),
              "no room on either side (maximized): over it, at the right edge");
    }
    {
        const auto p = beside({300, 600, 1000, 800}, desk);
        check(same(p.bounds, {1300, 1032 - 799, 536, 799}),
              "a main window low on the screen: moved up so it fits");
    }
    {
        const auto p = beside({-3700, 50, 900, 700}, desk);
        check(p.monitor == 1 && same(p.bounds, {-2800, 50, 536, 799}),
              "the main window on the 175% monitor: beside it there, at its logical size");
    }
    {
        const Monitor small{{0, 40, 500, 600}, 1};
        const auto p = beside({0, 40, 500, 600}, {small});
        check(same(p.bounds, {0, 40, 500, 600}), "a monitor smaller than it: its work area");
    }
    {
        const auto p = beside({20000, 0, 900, 700}, desk);
        check(p.monitor == 0 && same(p.bounds, {2560 - 536, 0, 536, 799}),
              "the main window on no monitor: inside the primary");
        check(beside({10, 20, 900, 700}, {}).monitor == -1, "no monitors: no monitor is named");
    }
    {
        const auto aside = [&](const Rect& main, const std::vector<Monitor>& monitors) {
            return stepAside(beside(main, monitors), monitors).bounds;
        };
        check(same(aside({300, 100, 1000, 800}, desk), {1332, 132, 536, 799}),
              "aside from another tool's window: down and right");
        check(same(aside({0, 0, 2560, 1032}, desk), {2560 - 536 - 32, 32, 536, 799}),
              "aside at the right edge: down and left");
        check(same(aside({300, 600, 1000, 800}, desk), {1332, 1032 - 799 - 32, 536, 799}),
              "aside at the bottom: up and right");
        const Monitor small{{0, 40, 500, 600}, 1};
        check(same(aside({0, 40, 500, 600}, {small}), {0, 40, 500, 600}),
              "aside on a monitor smaller than it: its work area");
        check(same(aside({10, 20, 900, 700}, {}), {910, 20, 536, 799}),
              "aside without monitors: where it was");
    }
    {
        const auto p = placeWindow(at(100, 100, 400, 350), desk, 0, sidebarSize, sidebarMinimum);
        check(p.restored && same(p.bounds, {100, 100, 400, 350}),
              "its own minimum: a size below the main window's is kept");
        const auto q = placeWindow(at(100, 100, 100, 100), desk, 0, sidebarSize, sidebarMinimum);
        check(same(q.bounds, {100, 100, kSidebarMinWidth, kSidebarMinHeight}),
              "a size below its own minimum is raised to it");
        const auto r = placeWindow(at(20000, 100, 536, 799), desk, 0, sidebarSize, sidebarMinimum);
        check(!r.restored && r.monitor == 0 &&
                  same(r.bounds, {(2560 - 536) / 2.0, (1032 - 799) / 2.0, 536, 799}),
              "its place off every screen: centred on the primary, by the main window's rule");
    }
    {
        // As the app wrote it while it had one window
        const std::string before = R"({
  "main": {
    "x": -3000.57,
    "y": 150.25,
    "width": 1100,
    "height": 800.50,
    "maximized": false,
    "monitor": {
      "x": -3840,
      "y": 0,
      "width": 2194.29,
      "height": 1186.29,
      "scale": 1.75
    }
  }
}
)";
        const auto main = parseRecord(before, "main");
        check(main && same(main->bounds, {-3000.57, 150.25, 1100, 800.5}) && main->monitor &&
                  !main->maximized && !main->open,
              "a file from before the second window is read as it is");
        check(withRecord(before, "main", *main) == before,
              "and its record written again is the same text");
        check(!parseRecord(before, "sidebar"), "it has no record of the sidebar's window");

        Saved sidebar = at(1300, 100, 536, 799);
        sidebar.open = true;
        const std::string both = withRecord(before, "sidebar", sidebar);
        const auto mainAfter = parseRecord(both, "main");
        const auto sidebarAfter = parseRecord(both, "sidebar");
        check(mainAfter && same(mainAfter->bounds, main->bounds) && mainAfter->monitor &&
                  sidebarAfter && same(sidebarAfter->bounds, {1300, 100, 536, 799}) &&
                  sidebarAfter->open == true,
              "the sidebar's record is added, the main window's kept");
        const auto moved = withRecord(both, "main", at(10, 20, 900, 700));
        const auto kept = parseRecord(moved, "sidebar");
        check(kept && kept->open == true && same(kept->bounds, {1300, 100, 536, 799}) &&
                  same(parseRecord(moved, "main")->bounds, {10, 20, 900, 700}),
              "the main window's record written, the sidebar's kept, its open flag too");
        sidebar.open = false;
        const auto closed = parseRecord(withRecord(moved, "sidebar", sidebar), "sidebar");
        check(closed && closed->open == false && same(closed->bounds, {1300, 100, 536, 799}),
              "closed on its own: not open, its place kept");
        const auto odd =
            parseRecord(R"({"sidebar":{"x":1,"y":2,"width":500,"height":600,"open":1}})", "sidebar");
        check(odd && !odd->open, "an open flag that isn't true or false is none");
    }

    // ---- each tool's sidebar's window: a record of its own
    {
        Saved bitsmixer = at(1300, 100, 536, 799);
        bitsmixer.open = true;
        Saved words = at(40, 60, 700, 500);
        words.open = false;
        const std::string text =
            withRecord(withRecord("", "sidebar", bitsmixer), "words-sidebar", words);
        const auto a = parseRecord(text, "sidebar");
        const auto b = parseRecord(text, "words-sidebar");
        check(a && b && a->open == true && b->open == false &&
                  same(a->bounds, {1300, 100, 536, 799}) && same(b->bounds, {40, 60, 700, 500}),
              "both sidebars' records: each its own place and open flag");
        bitsmixer.open = false;
        const auto kept = parseRecord(withRecord(text, "sidebar", bitsmixer), "words-sidebar");
        check(kept && kept->open == false && same(kept->bounds, {40, 60, 700, 500}),
              "one's written again, the other's kept");
    }

    // ---- what may open a sidebar's window
    {
        using SidebarRules::Answer;
        using SidebarRules::Tool;
        // One tool's window open, or none
        const auto ask = [](const std::string& url, const std::string& appUrl,
                            std::optional<Tool> open) {
            return SidebarRules::answerTo(url, appUrl, [&](Tool tool) { return tool == open; });
        };
        const auto answerTo = [&](const std::string& url, const std::string& appUrl, bool isOpen) {
            return ask(url, appUrl, isOpen ? std::optional(Tool::BitsMixer) : std::nullopt).answer;
        };
        const std::string app = "http://localhost:5173/tools/bitsmixer";
        const std::string page = "http://localhost:5173/sidebar-window.html";
        check(answerTo(page, app, false) == Answer::Open, "the app's origin with its path: opened");
        check(answerTo(page + "#quiet", app, false) == Answer::OpenQuietly,
              "with the quiet fragment: without the focus");
        check(answerTo(page + "?a=/b", app, false) == Answer::Open, "a query doesn't count");
        const auto opens = [&](const char* fragment, Answer answer, Tool tool) {
            const auto request = ask(page + fragment, app, std::nullopt);
            return request.answer == answer && request.tool == tool;
        };
        check(opens("", Answer::Open, Tool::BitsMixer) &&
                  opens("#quiet", Answer::OpenQuietly, Tool::BitsMixer),
              "no tool in the fragment: BitsMixer's");
        check(opens("#words", Answer::Open, Tool::Words) &&
                  opens("#words&quiet", Answer::OpenQuietly, Tool::Words),
              "Words in the fragment: Words'");
        bool unknown = true;
        for (const char* fragment : {"#c", "#Words", "#words&", "#quiet&words", "#words&loud",
                                     "#words#quiet", "#bitsmixer", "#words%26quiet"}) {
            unknown = unknown && ask(page + fragment, app, std::nullopt).answer == Answer::Refuse;
        }
        check(unknown, "another tool or word in the fragment: refused");
        for (const Tool open : SidebarRules::TOOLS) {
            const bool words = open == Tool::Words;
            const std::string its = page + (words ? "#words" : "");
            const std::string others = page + (words ? "" : "#words");
            const std::string quiet = page + (words ? "#words&quiet" : "#quiet");
            check(ask(its, app, open).answer == Answer::Refuse &&
                      ask(quiet, app, open).answer == Answer::Refuse &&
                      ask(others, app, open).answer == Answer::Open,
                  words ? "Words' open: a second one refused, BitsMixer's opened"
                        : "BitsMixer's open: a second one refused, Words' opened");
        }
        check(SidebarRules::toolNamed("bitsmixer") == Tool::BitsMixer &&
                  SidebarRules::toolNamed("words") == Tool::Words &&
                  !SidebarRules::toolNamed("") && !SidebarRules::toolNamed("Words"),
              "the page's names of the tools");
        check(answerTo("HTTP://LocalHost:5173/sidebar-window.html", app, false) == Answer::Open,
              "the origin's case doesn't count");
        check(answerTo(page, app, true) == Answer::Refuse &&
                  answerTo(page + "#quiet", app, true) == Answer::Refuse,
              "one of a tool at a time: refused while it's open");
        check(answerTo("http://localhost:5174/sidebar-window.html", app, false) == Answer::Platform &&
                  answerTo("https://localhost:5173/sidebar-window.html", app, false) ==
                      Answer::Platform &&
                  answerTo("http://localhost:5173.example.com/sidebar-window.html", app, false) ==
                      Answer::Platform,
              "another port, scheme or host: the platform's");
        check(answerTo("http://localhost:5173/", app, false) == Answer::Platform &&
                  answerTo("http://localhost:5173", app, false) == Answer::Platform &&
                  answerTo(page + "/x", app, false) == Answer::Platform &&
                  answerTo("http://localhost:5173/Sidebar-Window.html", app, false) ==
                      Answer::Platform &&
                  answerTo("http://localhost:5173/?/sidebar-window.html", app, false) ==
                      Answer::Platform,
              "another path: the platform's");
        check(answerTo("https://example.com/", app, true) == Answer::Platform,
              "another address while one is open: still the platform's");
        check(answerTo("about:blank", app, false) == Answer::Platform &&
                  answerTo("", app, false) == Answer::Platform,
              "an address without an origin: the platform's");
    }

    // ---- whether it counts as open at the quit
    {
        using namespace std::chrono_literals;
        using SidebarRules::openAtQuit;
        using SidebarRules::TOGETHER;
        const SidebarRules::Time asked{100s};
        check(openAtQuit(true, std::nullopt, asked), "the main window closed alone: it was open");
        check(!openAtQuit(false, std::nullopt, asked), "none was open: none to open again");
        check(openAtQuit(false, asked, asked + 20ms), "asked with the main window, it first: open");
        check(openAtQuit(false, asked + 20ms, asked) && openAtQuit(true, asked + 20ms, asked),
              "the main window first: open, gone by then or not");
        check(openAtQuit(false, asked, asked + TOGETHER) && openAtQuit(false, asked + TOGETHER, asked),
              "at the limit, in either order: open");
        check(!openAtQuit(false, asked, asked + TOGETHER + 1ms) &&
                  !openAtQuit(false, asked + TOGETHER + 1ms, asked),
              "past the limit, in either order: closed on purpose");
        check(!openAtQuit(false, asked, asked + 5s), "closed alone, the app seconds later: closed");
        check(!openAtQuit(true, asked, asked + 900ms),
              "closed alone, its document still answering as the app quits: closed");
    }

    std::printf("%d checks, %d failed\n", checks, failures);
    return failures == 0 ? 0 : 1;
}

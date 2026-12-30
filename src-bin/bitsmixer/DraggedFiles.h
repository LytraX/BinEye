#pragma once
// The files of the drag over the app's windows, and of the one just dropped, for a system whose
// webview keeps them from the page (Linux). They come as the drag comes in, and the page asks for
// them after the drop: so they go when it leaves, and a new drag never finds those of the one
// before. A drag is known by its address, which the caller keeps from being used again. C++17.
#include <string>
#include <utility>
#include <vector>

namespace BitsMixerRoutes {

class DraggedFiles {
public:
    // The drag moves over a window. True for another drag than the last one
    bool over(const void* drag) {
        leaving_ = false;
        if (drag == drag_) return false;
        drag_ = drag;
        files_.clear();
        dropped_.clear();
        return true;
    }

    void bring(const void* drag, std::vector<std::string> files) {
        over(drag);
        files_ = std::move(files);
    }

    // GTK says that a drag leaves right before it says that it's dropped, and as it goes on to
    // another window: only `settle`, called once neither can follow, lets the files go. True when
    // it did
    void leave() { leaving_ = true; }
    bool settle() {
        if (!leaving_) return false;
        leaving_ = false;
        drag_ = nullptr;
        files_.clear();
        return true;
    }

    void drop(const void* drag) {
        over(drag);
        dropped_ = std::move(files_);
        files_.clear();
    }

    const std::vector<std::string>& files() const { return files_; }

    // Given once
    std::vector<std::string> takeDropped() { return std::exchange(dropped_, {}); }

private:
    const void* drag_ = nullptr;
    bool leaving_ = false;
    std::vector<std::string> files_, dropped_;
};

} // namespace BitsMixerRoutes

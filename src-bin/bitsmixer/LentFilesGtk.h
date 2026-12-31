#pragma once
// The files of a drag or of the clipboard as a sandbox may open them. Their list of addresses says
// where they are outside, and lends nothing. The program they come from also leaves the files with
// the portal and hands over a key: who comes with the key is lent them. WebKit asks for the list
// only, so BinEye asks for the key.
#include <gtk/gtk.h>

#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace BitsMixerRoutes {

// A drag's. The key is asked for as the drag comes in; the files only once it's dropped, so that
// nothing is lent for one that passes over the window
class LentDrag {
public:
    explicit LentDrag(GdkDragContext* drag);
    // To be called before WebKit hears of the drop: the program the files come from takes them back
    // from the portal as soon as the drop is finished. None where nothing was lent
    std::vector<std::string> files() const;

private:
    std::shared_ptr<std::string> key_ = std::make_shared<std::string>();
};

// Of the clipboard; none where nothing was lent
void lentClipboard(std::function<void(const std::vector<std::string>&)> done);

} // namespace BitsMixerRoutes

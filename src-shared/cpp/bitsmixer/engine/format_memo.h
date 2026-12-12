#pragma once

#include "core/rope.h"
#include "detect/detect.h"

#include <mutex>

namespace bineye::bitsmixer {

// The prefix and the completed value have separate facts because the end changes the evidence.
class FormatMemo {
public:
    explicit FormatMemo(bool complete = true) : complete_(complete) {}
    bool complete() const { return complete_; }

    std::shared_ptr<const detect::Result> get(const Rope& value) {
        std::call_once(once_, [&] {
            result_ = std::make_shared<const detect::Result>(detect::detect(value, complete_));
        });
        return result_;
    }

private:
    bool complete_;
    std::once_flag once_;
    std::shared_ptr<const detect::Result> result_;
};

} // namespace bineye::bitsmixer

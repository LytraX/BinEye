#pragma once
// The four switches of a picture's channels: an op's parameter with the control "channels" is one
// enum of the sixteen combinations, the same in every op.
#include <cstdint>

namespace bineye::bitsmixer::picture {

enum : uint32_t { kR = 1, kG = 2, kB = 4, kA = 8, kColours = kR | kG | kB, kAll = 15 };

template <typename Channels>
constexpr uint32_t switchesOf(Channels c) {
    switch (c) {
    case Channels::rgba:
        return kAll;
    case Channels::rgb:
        return kColours;
    case Channels::rga:
        return kR | kG | kA;
    case Channels::rba:
        return kR | kB | kA;
    case Channels::gba:
        return kG | kB | kA;
    case Channels::rg:
        return kR | kG;
    case Channels::rb:
        return kR | kB;
    case Channels::ra:
        return kR | kA;
    case Channels::gb:
        return kG | kB;
    case Channels::ga:
        return kG | kA;
    case Channels::ba:
        return kB | kA;
    case Channels::r:
        return kR;
    case Channels::g:
        return kG;
    case Channels::b:
        return kB;
    case Channels::a:
        return kA;
    case Channels::none:
        break;
    }
    return 0;
}

} // namespace bineye::bitsmixer::picture

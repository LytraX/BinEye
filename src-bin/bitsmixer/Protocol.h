#pragma once
// BitsMixer: the protocol between the host (BinEye) and its engine process (BinEye --engine),
// docs/en/architecture/bitsmixer/HOST.md. C++17: both sides include it.
//
// - The channel: two anonymous pipes on Windows (the engine's stdin and stdout), a Unix socket
//   pair on macOS and Linux (descriptors travel with SCM_RIGHTS).
// - Every message is a frame: a 24-byte header (little-endian), then `length` bytes of payload,
//   UTF-8 JSON for every kind.
// - Bulk never goes on the channel: a window's bytes are written by the engine into a shared
//   region the host gave it (a host-made shared memory region, or on WebView2 the page's own
//   SharedBuffer), at the offset the request names.
// - The host speaks first (Hello, with its protocol version); the engine refuses a host of another
//   version and exits (kExitProtocol).
#include <cstdint>

namespace bineye::bitsmixer::proto {

// The protocol's version: raised on any change to the frames or their payloads (HOST.md lists
// each version)
constexpr uint32_t kVersion = 2;

constexpr uint32_t kMagic = 0x31484D42; // "BMH1"
// The largest payload either side accepts; a larger one is read past and refused
constexpr uint32_t kMaxPayload = 16u << 20;

enum class Kind : uint16_t {
    Hello = 1,   // host -> engine: { protocol, budget, spillLimit, spillRoot, threads, test }
    Command = 2, // host -> engine: { cmd, ... } (HOST.md, "Commands")
    Reply = 3,   // engine -> host: the answer to the frame of the same id
    Event = 4,   // engine -> host: { event: "status", generation, nodes }
    File = 5,    // host -> engine: { file: id, stamp, size, writable? } + a handle / descriptor
    Region = 6,  // host -> engine: { region: id, size } + a handle / descriptor
    Test = 7,    // host -> engine, self-test only: { test: "crash" | "alloc", bytes }
    Bye = 8,     // host -> engine: exit now
};

#pragma pack(push, 1)
struct Header {
    uint32_t magic = kMagic;
    uint16_t kind = 0;
    uint16_t flags = 0; // bit 0: a handle travels with this frame (POSIX: SCM_RIGHTS)
    uint64_t id = 0;    // the command's id; its Reply carries the same
    uint32_t length = 0;
    uint32_t reserved = 0;
};
#pragma pack(pop)
static_assert(sizeof(Header) == 24, "the frame header is 24 bytes");

constexpr uint16_t kFlagHandle = 1;

// The engine's exit codes the host tells apart (HOST.md, "Death")
constexpr int kExitOk = 0;
constexpr int kExitProtocol = 2; // a host of another version, or no Hello
constexpr int kExitMemory = 3;   // an allocation failed: the OS limit (or the system) refused it
constexpr int kExitHostGone = 4; // the host died or closed the channel
// A fatal signal (POSIX): the engine's handler exits with this, so the OS writes no crash report
// and shows no dialog (macOS's "quit unexpectedly"); the host reports a crash
constexpr int kExitCrash = 5;
constexpr int kExitKilled = 9; // Windows: the host's TerminateProcess

// Regions the host gives the engine
constexpr uint32_t kRegionScheme = 1; // the host's shared memory, for the custom scheme (D)
constexpr uint32_t kRegionShared = 2; // WebView2's SharedBuffer, the page's own (E)

} // namespace bineye::bitsmixer::proto

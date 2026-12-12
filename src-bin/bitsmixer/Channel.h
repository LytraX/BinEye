#pragma once
// BitsMixer: reading and writing frames (Protocol.h) on the host <-> engine channel, per OS.
// Header-only, C++17: the host (BinEye) and the engine process both include it.
//
// - Windows: a pipe HANDLE each way. Handles are duplicated into the engine by the host
//   (DuplicateHandle), and their values travel in the JSON.
// - POSIX: one Unix stream socket. A frame with kFlagHandle carries one descriptor as SCM_RIGHTS
//   ancillary data on its header's bytes; the reader queues the descriptors it receives.
#include "Protocol.h"

#include <cstdint>
#include <cstring>
#include <deque>
#include <mutex>
#include <string>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <cerrno>
#include <sys/socket.h>
#include <sys/types.h>
#include <sys/uio.h>
#include <unistd.h>
#endif

namespace bineye::bitsmixer::proto {

#ifdef _WIN32
using NativeIo = HANDLE;
inline NativeIo invalidIo() {
    return INVALID_HANDLE_VALUE;
}
#else
using NativeIo = int;
inline NativeIo invalidIo() {
    return -1;
}
#endif

struct Frame {
    Header header;
    std::string payload;
    intptr_t handle = -1; // POSIX: the descriptor that came with it (kFlagHandle), else -1
};

// One direction of the channel (Windows), or the socket (POSIX). Not thread-safe by itself: the
// owners keep one reader thread and serialise writes with writeMutex.
class Channel {
public:
    Channel() = default;
    Channel(NativeIo in, NativeIo out) : in_(in), out_(out) {}
    Channel(const Channel&) = delete;
    Channel& operator=(const Channel&) = delete;
    // Takes the two ends (the same socket twice on POSIX)
    void reset(NativeIo in, NativeIo out) {
        in_ = in;
        out_ = out;
#ifndef _WIN32
        fds_.clear();
#endif
    }

    NativeIo in() const { return in_; }
    NativeIo out() const { return out_; }

    // Reads one frame; false when the channel is closed or broken. A payload over kMaxPayload is
    // read past (so the stream stays in step) and comes back empty with `tooLarge` set.
    bool read(Frame& f, bool& tooLarge) {
        tooLarge = false;
        f.handle = -1;
        if (!readHeader(f.header, f.handle)) return false;
        f.payload.clear();
        if (f.header.length > kMaxPayload) {
            tooLarge = true;
            uint64_t left = f.header.length;
            char sink[64 * 1024];
            while (left) {
                size_t n = left > sizeof sink ? sizeof sink : static_cast<size_t>(left);
                if (!readAll(sink, n)) return false;
                left -= n;
            }
            return true;
        }
        f.payload.resize(f.header.length);
        return f.header.length == 0 || readAll(&f.payload[0], f.header.length);
    }

    // Writes one frame (under writeMutex); `handle` (POSIX) goes as SCM_RIGHTS when >= 0
    bool write(Kind kind, uint64_t id, const std::string& payload, intptr_t handle = -1) {
        std::lock_guard<std::mutex> l(writeMutex);
        return writeRaw(kind, id, payload, handle);
    }
    // Without the lock, for a caller that holds writeMutex (or the self-test's raw frames)
    bool writeRaw(Kind kind, uint64_t id, const std::string& payload, intptr_t handle = -1,
                  uint32_t magic = kMagic, int64_t lengthOverride = -1) {
        Header h;
        h.magic = magic;
        h.kind = static_cast<uint16_t>(kind);
        h.id = id;
        h.length = lengthOverride >= 0 ? static_cast<uint32_t>(lengthOverride)
                                       : static_cast<uint32_t>(payload.size());
#ifndef _WIN32
        if (handle >= 0) h.flags |= kFlagHandle;
        if (!writeHeader(h, handle)) return false;
#else
        (void)handle;
        if (!writeAll(&h, sizeof h)) return false;
#endif
        return payload.empty() || writeAll(payload.data(), payload.size());
    }

    void close() {
#ifdef _WIN32
        if (in_ != INVALID_HANDLE_VALUE) CloseHandle(in_);
        if (out_ != INVALID_HANDLE_VALUE && out_ != in_) CloseHandle(out_);
        in_ = out_ = INVALID_HANDLE_VALUE;
#else
        if (in_ >= 0) ::close(in_);
        if (out_ >= 0 && out_ != in_) ::close(out_);
        in_ = out_ = -1;
#endif
    }

    std::mutex writeMutex;

private:
    bool readAll(void* p, size_t n) {
        auto* c = static_cast<char*>(p);
        while (n) {
#ifdef _WIN32
            DWORD got = 0;
            DWORD part = n > (1u << 30) ? (1u << 30) : static_cast<DWORD>(n);
            if (!ReadFile(in_, c, part, &got, nullptr) || got == 0) return false;
#else
            ssize_t got = recvSome(c, n);
            if (got <= 0) return false;
#endif
            c += got;
            n -= static_cast<size_t>(got);
        }
        return true;
    }

    bool writeAll(const void* p, size_t n) {
        auto* c = static_cast<const char*>(p);
        while (n) {
#ifdef _WIN32
            DWORD put = 0;
            DWORD part = n > (1u << 30) ? (1u << 30) : static_cast<DWORD>(n);
            if (!WriteFile(out_, c, part, &put, nullptr) || put == 0) return false;
#else
            ssize_t put = ::send(out_, c, n, sendFlags());
            if (put < 0 && errno == EINTR) continue;
            if (put <= 0) return false;
#endif
            c += put;
            n -= static_cast<size_t>(put);
        }
        return true;
    }

#ifdef _WIN32
    bool readHeader(Header& h, intptr_t&) { return readAll(&h, sizeof h); }
#else
    static int sendFlags() {
#ifdef MSG_NOSIGNAL
        return MSG_NOSIGNAL;
#else
        return 0; // macOS: SO_NOSIGPIPE on the socket, and SIGPIPE ignored
#endif
    }

    // recvmsg, keeping any descriptors that arrive in fds_
    ssize_t recvSome(char* p, size_t n) {
        for (;;) {
            struct iovec iov{p, n};
            alignas(struct cmsghdr) char control[CMSG_SPACE(sizeof(int) * 4)];
            struct msghdr msg{};
            msg.msg_iov = &iov;
            msg.msg_iovlen = 1;
            msg.msg_control = control;
            msg.msg_controllen = sizeof control;
            ssize_t got = ::recvmsg(in_, &msg, 0);
            if (got < 0 && errno == EINTR) continue;
            for (struct cmsghdr* c = CMSG_FIRSTHDR(&msg); c; c = CMSG_NXTHDR(&msg, c)) {
                if (c->cmsg_level == SOL_SOCKET && c->cmsg_type == SCM_RIGHTS) {
                    size_t count = (c->cmsg_len - CMSG_LEN(0)) / sizeof(int);
                    for (size_t k = 0; k < count; ++k) {
                        int fd;
                        std::memcpy(&fd, CMSG_DATA(c) + k * sizeof(int), sizeof fd);
                        fds_.push_back(fd);
                    }
                }
            }
            return got;
        }
    }

    bool readHeader(Header& h, intptr_t& handle) {
        if (!readAll(&h, sizeof h)) return false;
        if (h.flags & kFlagHandle) {
            if (fds_.empty()) return true; // the frame said so, but none came: handle stays -1
            handle = fds_.front();
            fds_.pop_front();
        }
        return true;
    }

    bool writeHeader(const Header& h, intptr_t handle) {
        if (handle < 0) return writeAll(&h, sizeof h);
        struct iovec iov{const_cast<Header*>(&h), sizeof h};
        alignas(struct cmsghdr) char control[CMSG_SPACE(sizeof(int))];
        std::memset(control, 0, sizeof control);
        struct msghdr msg{};
        msg.msg_iov = &iov;
        msg.msg_iovlen = 1;
        msg.msg_control = control;
        msg.msg_controllen = sizeof control;
        struct cmsghdr* c = CMSG_FIRSTHDR(&msg);
        c->cmsg_level = SOL_SOCKET;
        c->cmsg_type = SCM_RIGHTS;
        c->cmsg_len = CMSG_LEN(sizeof(int));
        int fd = static_cast<int>(handle);
        std::memcpy(CMSG_DATA(c), &fd, sizeof fd);
        for (;;) {
            ssize_t put = ::sendmsg(out_, &msg, sendFlags());
            if (put < 0 && errno == EINTR) continue;
            if (put <= 0) return false;
            if (static_cast<size_t>(put) < sizeof h) {
                // The descriptor went with the first byte; the rest of the header follows plainly
                return writeAll(reinterpret_cast<const char*>(&h) + put,
                                sizeof h - static_cast<size_t>(put));
            }
            return true;
        }
    }

    std::deque<int> fds_;
#endif

    NativeIo in_ = invalidIo();
    NativeIo out_ = invalidIo();
};

} // namespace bineye::bitsmixer::proto

// The login keychain, through the system's own `security`. An item that BinEye writes itself
// belongs to that exact build, and macOS would ask for the keychain's password at every update; one
// that `security` writes stays `security`'s. The command goes to its standard input, as other users
// can read a command line.
#include "SystemKey.h"

#include "../infrastructure/Base64.h"

#include <Security/Security.h>

#include <cerrno>
#include <csignal>
#include <fcntl.h>
#include <poll.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>

extern char** environ;

namespace bineye::secrets {

namespace {

// The service names the item in the keychain's list and in macOS's question
const std::string kItem = "-s \"BinEye secrets\" -a ";
// `security`'s exit code for an item that isn't there: errSecItemNotFound's last byte
constexpr int kNotFound = 44;

struct Pipe {
    int ends[2] = {-1, -1};
    Pipe() {
        if (::pipe(ends) != 0) ends[0] = ends[1] = -1;
        for (const int end : ends)
            if (end >= 0) ::fcntl(end, F_SETFD, FD_CLOEXEC);
    }
    ~Pipe() {
        close(0);
        close(1);
    }
    void close(int which) {
        if (ends[which] >= 0) ::close(ends[which]);
        ends[which] = -1;
    }
};

// Its exit code, -1 when it didn't run or was given up. What it writes goes into `out`
int security(std::string_view command, const Question& question, SecretBytes* out = nullptr) {
    Pipe in, from;
    if (in.ends[0] < 0 || from.ends[0] < 0) return -1;
    // Two pipes of this size never fill, but a program that ended would end this one with SIGPIPE
    ::fcntl(in.ends[1], F_SETNOSIGPIPE, 1);
    posix_spawn_file_actions_t files;
    posix_spawn_file_actions_init(&files);
    posix_spawn_file_actions_adddup2(&files, in.ends[0], 0);
    posix_spawn_file_actions_adddup2(&files, from.ends[1], 1);
    posix_spawn_file_actions_addopen(&files, 2, "/dev/null", O_WRONLY, 0);
    char name[] = "security", interactive[] = "-i";
    char* const arguments[] = {name, interactive, nullptr};
    pid_t child = 0;
    const int failed =
        ::posix_spawn(&child, "/usr/bin/security", &files, nullptr, arguments, environ);
    posix_spawn_file_actions_destroy(&files);
    if (failed) return -1;
    in.close(0);
    from.close(1);
    const bool isTold =
        ::write(in.ends[1], command.data(), command.size()) == static_cast<ssize_t>(command.size());
    in.close(1);

    SecretBytes buffer(4096);
    bool isStopped = !isTold;
    while (!isStopped) {
        pollfd ready{from.ends[0], POLLIN, 0};
        const int found = ::poll(&ready, 1, 100);
        if (question.isGivenUp) isStopped = true;
        if (found <= 0) continue;
        const ssize_t got = ::read(from.ends[0], buffer.data(), buffer.size());
        if (got == 0 || (got < 0 && errno != EINTR)) break;
        if (got > 0 && out) append(*out, {buffer.data(), static_cast<size_t>(got)});
    }
    if (isStopped) ::kill(child, SIGKILL);
    int status = 0;
    while (::waitpid(child, &status, 0) < 0 && errno == EINTR) {
    }
    return !isStopped && WIFEXITED(status) ? WEXITSTATUS(status) : -1;
}

// The keychain calls that only look are deprecated without another in their place
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
bool isKeychainLocked() {
    SecKeychainRef keychain = nullptr;
    if (SecKeychainCopyDefault(&keychain) != errSecSuccess) return true;
    SecKeychainStatus status = 0;
    const OSStatus asked = SecKeychainGetStatus(keychain, &status);
    CFRelease(keychain);
    return asked != errSecSuccess || !(status & kSecUnlockStateStatus);
}
#pragma clang diagnostic pop

class KeychainKey : public SystemKey {
public:
    const char* kind() const override { return "keychain"; }

    // Outside the user's session on the screen the keychain refuses even to be asked
    NoSystem unavailable() override {
        SecuritySessionId session = 0;
        SessionAttributeBits attributes = 0;
        const bool isKnown =
            SessionGetInfo(callerSecuritySession, &session, &attributes) == errSessionSuccess;
        return isKnown && (attributes & sessionHasGraphicAccess) ? NoSystem::none
                                                                 : NoSystem::overSsh;
    }

    SystemAnswer look(const std::string& id) override {
        if (unavailable() != NoSystem::none) return SystemAnswer::noSystem;
        if (isKeychainLocked()) return SystemAnswer::locked;
        // Without `-w` it gives the attributes alone, which every program may read
        const int code = security("find-generic-password " + kItem + id + "\n", {});
        if (code == 0) return SystemAnswer::ok;
        return code == kNotFound ? SystemAnswer::missing : SystemAnswer::locked;
    }

    SystemAnswer make(const std::string& id, SecretBytes& key, std::string&,
                      const Question& question) override {
        if (unavailable() != NoSystem::none) return SystemAnswer::noSystem;
        key = randomKey();
        SecretBytes command = secretBytes("add-generic-password " + kItem + id + " -w ");
        std::string coded = Base64::encode(view(key));
        append(command, coded);
        wipe(coded.data(), coded.size());
        append(command, "\n");
        return security(view(command), question) == 0 ? SystemAnswer::ok : SystemAnswer::locked;
    }

    SystemAnswer take(const std::string& id, const std::string&, SecretBytes& key,
                      const Question& question) override {
        if (unavailable() != NoSystem::none) return SystemAnswer::noSystem;
        SecretBytes said;
        const int code = security("find-generic-password " + kItem + id + " -w\n", question, &said);
        if (code == kNotFound) return SystemAnswer::missing;
        if (code != 0) return SystemAnswer::locked;
        while (!said.empty() && said.back() == '\n') said.pop_back();
        std::string bytes;
        const bool isRead = Base64::decode(view(said), bytes);
        key = secretBytes(bytes);
        wipe(bytes.data(), bytes.size());
        return isRead && key.size() == kKeyBytes ? SystemAnswer::ok : SystemAnswer::missing;
    }

    void remove(const std::string& id) override {
        security("delete-generic-password " + kItem + id + "\n", {});
    }
};

} // namespace

std::unique_ptr<SystemKey> systemKey() {
    return std::make_unique<KeychainKey>();
}

} // namespace bineye::secrets

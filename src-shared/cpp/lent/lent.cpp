#include "lent.h"

#include <cstdlib>
#include <filesystem>
#include <system_error>
#include <utility>

#ifdef __linux__
#include <sys/stat.h>
#include <sys/xattr.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;

namespace bineye::lent {

namespace {

// The portal may have hundreds of documents, each asked over its own file system, and a sheet asks
// for files that weren't lent again and again
constexpr std::chrono::seconds LOOK_AGAIN{2};

// No document's id: one is a hexadecimal number, or has more characters
constexpr const char* NOT_LENT = "/not-lent";

std::string parentOf(const std::string& path) {
    const size_t slash = path.rfind('/');
    if (slash == std::string::npos) return {};
    return slash == 0 ? "/" : path.substr(0, slash);
}

std::string nameOf(const std::string& path) {
    return path.substr(path.rfind('/') + 1);
}

std::string joined(const std::string& folder, const std::string& name) {
    return folder == "/" ? "/" + name : folder + "/" + name;
}

bool exists(const std::string& path) {
    std::error_code error;
    return fs::exists(fs::u8path(path), error);
}

std::vector<std::string> namesIn(const std::string& folder) {
    std::vector<std::string> names;
    std::error_code error;
    for (fs::directory_iterator each(fs::u8path(folder), error), end; !error && each != end;
         each.increment(error))
        names.push_back(each->path().filename().u8string());
    return names;
}

} // namespace

Portal::Portal(Facts facts) : facts_(std::move(facts)) {}

bool Portal::lends(const std::string& path) const {
    for (const std::string& mount : facts_.mounts) {
        if (path.size() > mount.size() + 1 && path.compare(0, mount.size(), mount) == 0 &&
            path[mount.size()] == '/')
            return true;
    }
    return false;
}

// Whether `path` still opens what is at `place`: a document can be taken back, and its file moved
bool Portal::holds(const std::string& path, const std::string& place) const {
    if (exists(path)) return facts_.placeOf(path) == place;
    return facts_.placeOf(parentOf(path)) == parentOf(place);
}

std::string Portal::placeOf(const std::string& path) {
    if (!lends(path)) return path;
    const std::string never = facts_.mounts.back() + NOT_LENT + "/";
    if (path.compare(0, never.size(), never) == 0) return path.substr(never.size() - 1);
    const std::lock_guard<std::mutex> lock(mutex_);
    std::optional<std::string> place = facts_.placeOf(path);
    if (!place) {
        // Not there yet: the folder it was lent with has the place of the folder it will be in
        std::string rest = nameOf(path);
        std::string folder = parentOf(path);
        std::optional<std::string> at;
        while (lends(folder) && !(at = facts_.placeOf(folder))) {
            rest = nameOf(folder) + "/" + rest;
            folder = parentOf(folder);
        }
        if (!at) return path;
        place = joined(*at, rest);
    }
    known_[*place].insert(path);
    return *place;
}

std::optional<Portal::Found> Portal::known(const std::string& place) {
    std::optional<Found> readable;
    // The place itself, then each folder around it that was lent whole
    std::string at = place;
    std::string rest;
    while (!at.empty()) {
        if (const auto entry = known_.find(at); entry != known_.end()) {
            auto& paths = entry->second;
            for (auto each = paths.begin(); each != paths.end();) {
                if (!holds(*each, at)) {
                    each = paths.erase(each);
                    continue;
                }
                const std::string path = *each + rest;
                ++each;
                // A file that isn't there is the folder's to make when its own folder is
                if (!rest.empty() && !exists(path) && !exists(parentOf(path))) continue;
                Found found{path, facts_.writable(exists(path) ? path : parentOf(path))};
                if (found.writable) return found;
                if (!readable) readable = std::move(found);
            }
            if (paths.empty()) known_.erase(entry);
        }
        if (at == "/") break;
        rest = "/" + nameOf(at) + rest;
        at = parentOf(at);
    }
    return readable;
}

void Portal::look() {
    for (const std::string& mount : facts_.mounts) {
        const std::vector<std::string> ids = namesIn(mount);
        for (const std::string& id : ids) {
            const std::string document = joined(mount, id);
            for (const std::string& name : namesIn(document)) {
                const std::string path = joined(document, name);
                if (const auto place = facts_.placeOf(path)) known_[*place].insert(path);
            }
        }
        // The other names are the same folder's
        if (!ids.empty()) break;
    }
}

std::string Portal::openable(const std::string& place) {
    if (place.empty() || place.front() != '/' || lends(place)) return place;
    const std::lock_guard<std::mutex> lock(mutex_);
    std::optional<Found> found = known(place);
    const auto now = std::chrono::steady_clock::now();
    if ((!found || !found->writable) && (!looked_ || now - *looked_ >= LOOK_AGAIN)) {
        looked_ = now;
        look();
        found = known(place);
    }
    if (found) return found->path;
    return facts_.own(place) ? facts_.mounts.back() + NOT_LENT + place : place;
}

namespace {

#ifdef __linux__
std::optional<std::string> placeByPortal(const std::string& path) {
    const char* const attribute = "user.document-portal.host-path";
    const ssize_t length = ::getxattr(path.c_str(), attribute, nullptr, 0);
    if (length <= 0) return std::nullopt;
    std::string place(static_cast<size_t>(length), '\0');
    const ssize_t got = ::getxattr(path.c_str(), attribute, place.data(), place.size());
    if (got <= 0) return std::nullopt;
    place.resize(static_cast<size_t>(got));
    if (place.back() == '\0') place.pop_back();
    if (place.empty() || place.front() != '/') return std::nullopt;
    return place;
}

// Flatpak makes the sandbox's root anew, the folders on the way to home with it, and mounts into it
// what the app may see. The app's own data is mounted at the place it has outside
bool isOwn(const std::string& path) {
    for (const char* folder : {"/app/", "/etc/", "/tmp/", "/usr/", "/var/tmp/"}) {
        if (path.compare(0, std::char_traits<char>::length(folder), folder) == 0) return true;
    }
    struct stat root{};
    struct stat nearest{};
    if (::stat("/", &root) != 0) return false;
    std::string at = path;
    while (::stat(at.c_str(), &nearest) != 0) {
        if (at.size() <= 1) return false;
        at = parentOf(at);
    }
    return nearest.st_dev == root.st_dev;
}

Facts factsHere() {
    Facts facts;
    if (const char* runtime = std::getenv("XDG_RUNTIME_DIR"); runtime && *runtime == '/')
        facts.mounts.push_back(std::string(runtime) + "/doc");
    const std::string usual = "/run/user/" + std::to_string(::getuid()) + "/doc";
    if (facts.mounts.empty() || facts.mounts.front() != usual) facts.mounts.push_back(usual);
    // Where the first one's links lead, as realpath() says it
    facts.mounts.push_back("/run/flatpak/doc");
    facts.placeOf = placeByPortal;
    facts.writable = [](const std::string& path) { return ::access(path.c_str(), W_OK) == 0; };
    facts.own = isOwn;
    return facts;
}

Portal& here() {
    static Portal portal(factsHere());
    return portal;
}
#endif

} // namespace

#ifdef __linux__

bool inSandbox() {
    static const bool in = ::access("/.flatpak-info", F_OK) == 0;
    return in;
}
bool lends(const std::string& path) {
    return inSandbox() && here().lends(path);
}
std::string placeOf(const std::string& path) {
    return inSandbox() ? here().placeOf(path) : path;
}
std::string openable(const std::string& place) {
    return inSandbox() ? here().openable(place) : place;
}

#else

bool inSandbox() {
    return false;
}
bool lends(const std::string&) {
    return false;
}
std::string placeOf(const std::string& path) {
    return path;
}
std::string openable(const std::string& place) {
    return place;
}

#endif

} // namespace bineye::lent

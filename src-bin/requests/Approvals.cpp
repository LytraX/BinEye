#include "Approvals.h"

#include "../../src-shared/cpp/bineye/secrets/json_text.h"
#include "../../src-shared/cpp/running/whole_file.h"
#include "../infrastructure/AtomicFile.h"
#include "../infrastructure/FileLock.h"

#include <algorithm>
#include <chrono>
#include <thread>

namespace bineye::requests {

namespace json = secrets::json;
using running::FileRead;

namespace {

constexpr uint64_t kVersion = 1;
constexpr int kLockMs = 10'000;

template <typename T>
bool isIn(const std::vector<T>& all, const T& one) {
    return std::find(all.begin(), all.end(), one) != all.end();
}

template <typename T>
void addNew(std::vector<T>& to, const std::vector<T>& more) {
    for (const T& one : more)
        if (!isIn(to, one)) to.push_back(one);
}

template <typename Read>
bool eachOf(std::string_view array, const Read& read) {
    const auto all = json::items(array);
    return all && std::all_of(all->begin(), all->end(), read);
}

bool readApproval(std::string_view text, Approval& out) {
    const auto object = json::members(text);
    if (!object) return false;
    const auto port = json::number(json::get(*object, "port"));
    out.target = {json::getText(*object, "scheme"), json::getText(*object, "host"),
                  port && *port < 65536 ? static_cast<int>(*port) : 0};
    return out.target.port > 0 && !out.target.host.empty() &&
           eachOf(json::get(*object, "secrets"),
                  [&](std::string_view one) {
                      const auto use = json::members(one);
                      if (!use) return false;
                      out.secrets.push_back(
                          {json::getText(*use, "secret"), json::getText(*use, "place")});
                      return true;
                  }) &&
           eachOf(json::get(*object, "files"),
                  [&](std::string_view one) {
                      const auto path = json::text(one);
                      if (path) out.files.emplace_back(secrets::view(*path));
                      return path.has_value();
                  }) &&
           eachOf(json::get(*object, "near"), [&](std::string_view one) {
               out.nearby.push_back(one == "\"computer\"" ? NetworkPlace::computer
                                                          : NetworkPlace::network);
               return true;
           });
}

void putApproval(std::string& to, const Approval& one) {
    to += "{\"scheme\": ";
    json::putText(to, one.target.scheme);
    to += ", \"host\": ";
    json::putText(to, one.target.host);
    to += ", \"port\": " + std::to_string(one.target.port) + ", \"secrets\": [";
    for (const auto& use : one.secrets) {
        to += &use == &one.secrets.front() ? "{\"secret\": " : ", {\"secret\": ";
        json::putText(to, use.secret);
        to += ", \"place\": ";
        json::putText(to, use.place);
        to += "}";
    }
    to += "], \"files\": [";
    for (const auto& path : one.files) {
        if (&path != &one.files.front()) to += ", ";
        json::putText(to, path);
    }
    to += "], \"near\": [";
    for (const auto& place : one.nearby) {
        if (&place != &one.nearby.front()) to += ", ";
        to += place == NetworkPlace::computer ? "\"computer\"" : "\"network\"";
    }
    to += "]}";
}

} // namespace

bool Approval::has(const SecretUse& use) const {
    return isIn(secrets, use);
}
bool Approval::hasFile(const std::string& path) const {
    return isIn(files, path);
}
bool Approval::has(NetworkPlace place) const {
    return isIn(nearby, place);
}

bool Approval::has(const Approval& other) const {
    const auto hasAll = [](const auto& its, const auto& all) {
        return std::all_of(all.begin(), all.end(), [&](const auto& one) { return isIn(its, one); });
    };
    return hasAll(secrets, other.secrets) && hasAll(files, other.files) &&
           hasAll(nearby, other.nearby);
}

void Approval::add(const Approval& other) {
    addNew(secrets, other.secrets);
    addNew(files, other.files);
    addNew(nearby, other.nearby);
}

std::optional<Approval> Allowed::at(const Target& target) const {
    for (const auto& one : servers)
        if (one.target == target) return one;
    return std::nullopt;
}

void Allowed::add(const Allowed& more) {
    fromValues = fromValues || more.fromValues;
    for (const Approval& one : more.servers) {
        const auto old = std::find_if(servers.begin(), servers.end(), [&](const Approval& its) {
            return its.target == one.target;
        });
        if (old == servers.end())
            servers.push_back(one);
        else
            old->add(one);
    }
}

bool Approvals::read(All& all) const {
    std::string text;
    FileRead read = running::readWhole(file_, text);
    // In the middle of another window's replacement it can be refused
    for (int attempt = 0; read == FileRead::Failed && attempt < 5; ++attempt) {
        std::this_thread::sleep_for(std::chrono::milliseconds(25));
        read = running::readWhole(file_, text);
    }
    if (read != FileRead::Ok) return read == FileRead::Missing;
    const auto file = json::members(text);
    if (!file || json::number(json::get(*file, "version")) != kVersion) return false;
    const auto documents = json::members(json::get(*file, "documents"));
    if (!documents) return false;
    for (const auto& [owner, text] : *documents) {
        auto& its = all[owner];
        const auto allowed = json::members(text);
        const bool isRead = allowed && eachOf(json::get(*allowed, "servers"), [&its](auto one) {
                                return readApproval(one, its.servers.emplace_back());
                            });
        if (!isRead) return false;
        its.fromValues = json::get(*allowed, "fromValues") == "true";
    }
    return true;
}

template <typename Change>
bool Approvals::change(const Change& make) {
    std::error_code error;
    std::filesystem::create_directories(file_.parent_path(), error);
    auto beside = file_;
    beside += ".lock";
    const FileLock lock(beside, kLockMs);
    All all;
    // One that can't be read, a newer BinEye's too, is left as it is: the user is asked each time
    if (!lock.held() || !read(all)) return false;
    make(all);
    std::string text = "{\n  \"version\": " + std::to_string(kVersion) + ",\n  \"documents\": {";
    bool isFirst = true;
    for (const auto& [owner, allowed] : all) {
        const auto& list = allowed.servers;
        if (list.empty() && !allowed.fromValues) continue;
        text += isFirst ? "\n    " : ",\n    ";
        isFirst = false;
        json::putText(text, owner);
        text += std::string(": {\"fromValues\": ") + (allowed.fromValues ? "true" : "false") +
                ", \"servers\": [";
        for (const auto& one : list) {
            text += &one == &list.front() ? "\n      " : ",\n      ";
            putApproval(text, one);
        }
        text += "\n    ]}";
    }
    text += "\n  }\n}\n";
    return AtomicFile::writePrivate(file_, text);
}

Allowed Approvals::of(const std::string& owner) const {
    All all;
    return read(all) ? all[owner] : Allowed{};
}

bool Approvals::add(const std::string& owner, const Allowed& more) {
    const Allowed old = of(owner);
    const auto isThere = [&old](const Approval& one) {
        const auto its = old.at(one.target);
        return its && its->has(one);
    };
    // The page says the same at each send and each save
    if ((old.fromValues || !more.fromValues) &&
        std::all_of(more.servers.begin(), more.servers.end(), isThere))
        return true;
    return change([&](All& all) { all[owner].add(more); });
}

bool Approvals::forget(const std::string& owner, const Target& target) {
    return change([&](All& all) {
        auto& its = all[owner].servers;
        its.erase(std::remove_if(its.begin(), its.end(),
                                 [&](const Approval& one) { return one.target == target; }),
                  its.end());
    });
}

bool Approvals::forgetFromValues(const std::string& owner) {
    return change([&](All& all) { all[owner].fromValues = false; });
}

bool Approvals::copy(const std::string& from, const std::string& to) {
    if (from == to) return true;
    const auto hasNone = [this](const std::string& owner) {
        const Allowed its = of(owner);
        return its.servers.empty() && !its.fromValues;
    };
    // What the replaced file was allowed isn't the new one's, so none is copied too
    if (hasNone(from) && hasNone(to)) return true;
    return change([&](All& all) { all[to] = all[from]; });
}

} // namespace bineye::requests

#include "WorkCopies.h"

#include "Links.h"
#include "../infrastructure/AtomicFile.h"

#include <json-c/json.h>

#include <cctype>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>

namespace bineye::bitsmixer::work {

namespace fs = std::filesystem;

const char* const kWorkExt = ".bitsmixer.bineye";
const char* const kNoteExt = ".json";

namespace {

fs::path u8(const std::string& s) {
    return fs::u8path(s);
}

std::string u8s(const fs::path& p) {
    auto s = p.u8string();
    return std::string(s.begin(), s.end());
}

fs::path workFile(const std::string& dir, const std::string& name) {
    return u8(dir) / u8(name + kWorkExt);
}

fs::path noteFile(const std::string& dir, const std::string& name) {
    return u8(dir) / u8(name + kNoteExt);
}

bool present(const fs::path& p) {
    std::error_code ec;
    return fs::exists(p, ec);
}

// FNV-1a, 64 bits: a short, stable name for a path (not a secret: the note names the path anyway)
std::string fnv64(const std::string& s) {
    uint64_t h = 1469598103934665603ULL;
    for (unsigned char c : s) {
        h ^= c;
        h *= 1099511628211ULL;
    }
    char buf[17];
    std::snprintf(buf, sizeof buf, "%016llx", static_cast<unsigned long long>(h));
    return buf;
}

std::string field(json_object* o, const char* k, bool* had = nullptr) {
    json_object* v = nullptr;
    if (!json_object_object_get_ex(o, k, &v) || json_object_get_type(v) != json_type_string)
        return {};
    if (had) *had = true;
    return json_object_get_string(v);
}

} // namespace

std::string ownerPath(const std::string& docFile) {
    if (docFile.empty()) return {};
    std::string real;
    return links::realPath(docFile, real) ? real : docFile;
}

std::string nameOf(const std::string& docId, const std::string& owner) {
    if (owner.empty()) return docId;
    return docId + "-" + fnv64(links::normcase(owner));
}

bool readNote(const std::string& file, Note& note) {
    std::ifstream f(u8(file), std::ios::binary);
    if (!f) return false;
    std::string text((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
    json_object* o = text.empty() ? nullptr : json_tokener_parse(text.c_str());
    if (!o || json_object_get_type(o) != json_type_object) {
        if (o) json_object_put(o);
        return false;
    }
    note = Note{};
    note.doc = field(o, "doc", &note.hasDoc);
    note.name = field(o, "name");
    note.path = field(o, "path");
    note.mark = field(o, "mark");
    json_object_put(o);
    return true;
}

bool writeNote(const std::string& file, const Note& note) {
    json_object* o = json_object_new_object();
    json_object_object_add(o, "doc", json_object_new_string(note.doc.c_str()));
    json_object_object_add(o, "name", json_object_new_string(note.name.c_str()));
    if (!note.path.empty())
        json_object_object_add(o, "path", json_object_new_string(note.path.c_str()));
    if (!note.mark.empty())
        json_object_object_add(o, "mark", json_object_new_string(note.mark.c_str()));
    const std::string text = json_object_to_json_string_ext(o, JSON_C_TO_STRING_PLAIN);
    json_object_put(o);
    return AtomicFile::write(u8(file), text);
}

std::string find(const std::string& dir, const std::string& docId, const std::string& docFile) {
    const std::string name = nameOf(docId, ownerPath(docFile));
    if (docFile.empty() || present(workFile(dir, name)) || present(noteFile(dir, name)))
        return name;
    // The file's real path isn't what it was when the working copy was made (the file is gone, or a
    // junction points elsewhere): the note of this id that names the same file
    const std::string want = links::normcase(docFile);
    const std::string prefix = docId + "-";
    std::error_code ec;
    for (fs::directory_iterator it(u8(dir), ec), end; !ec && it != end; it.increment(ec)) {
        const std::string f = u8s(it->path().filename());
        const std::string ext = kNoteExt;
        if (f.size() <= prefix.size() + ext.size() || f.compare(0, prefix.size(), prefix) != 0 ||
            f.compare(f.size() - ext.size(), ext.size(), ext) != 0)
            continue;
        Note n;
        if (!readNote(u8s(it->path()), n) || n.doc != docId || n.path.empty()) continue;
        if (links::normcase(n.path) == want) return f.substr(0, f.size() - ext.size());
    }
    return name;
}

std::vector<Adopted> adoptOld(const std::string& dir) {
    std::vector<Adopted> out;
    std::vector<fs::path> notes;
    std::error_code ec;
    // The notes' temp files a window killed mid-write left
    AtomicFile::sweep(u8(dir), "");
    for (fs::directory_iterator it(u8(dir), ec), end; !ec && it != end; it.increment(ec)) {
        const std::string f = u8s(it->path().filename());
        const std::string ext = kNoteExt;
        if (f.size() > ext.size() && f.compare(f.size() - ext.size(), ext.size(), ext) == 0)
            notes.push_back(it->path());
    }
    for (const auto& p : notes) {
        const std::string f = u8s(p.filename());
        const std::string old = f.substr(0, f.size() - std::string(kNoteExt).size());
        bool plain = !old.empty() && old.size() <= 64;
        for (unsigned char c : old)
            plain = plain && (std::isalnum(c) || c == '.' || c == '_' || c == '-');
        if (!plain) continue;
        Note n;
        // A note of the current scheme names its id; an old one names none, and is old-named
        // ("<doc id>.json") only. One with no file stays the id's: its name is already right
        if (!readNote(u8s(p), n) || n.hasDoc || n.path.empty()) continue;
        const std::string to = nameOf(old, ownerPath(n.path));
        if (to == old || present(noteFile(dir, to))) continue;
        const fs::path from = workFile(dir, old);
        bool work = present(from);
        if (work) {
            if (present(workFile(dir, to))) continue; // taken: the old one stays as it is
            fs::rename(from, workFile(dir, to), ec);
            if (ec) continue;
        }
        n.doc = old;
        if (!writeNote(u8s(noteFile(dir, to)), n)) continue;
        fs::remove(p, ec);
        out.push_back(Adopted{old, to, work});
    }
    return out;
}

bool move(const std::string& dir, const std::string& docId, const std::string& fromFile,
          const std::string& toFile, std::string& error) {
    const std::string from = find(dir, docId, fromFile);
    const std::string to = nameOf(docId, ownerPath(toFile));
    if (from == to) return true;
    const fs::path fw = workFile(dir, from), fn = noteFile(dir, from);
    const fs::path tw = workFile(dir, to), tn = noteFile(dir, to);
    const bool hasWork = present(fw), hasNote = present(fn);
    if (!hasWork && !hasNote) return true;
    if ((hasWork && present(tw)) || present(tn)) {
        error = "the file's working copy is there already";
        return false;
    }
    std::error_code ec;
    if (hasWork) {
        fs::rename(fw, tw, ec);
        if (ec) {
            error = ec.message();
            return false;
        }
    }
    if (hasNote) {
        Note n;
        if (readNote(u8s(fn), n)) {
            n.doc = docId;
            n.path = toFile;
            if (writeNote(u8s(tn), n)) fs::remove(fn, ec);
        }
    }
    return true;
}

} // namespace bineye::bitsmixer::work

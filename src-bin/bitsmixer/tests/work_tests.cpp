// The working copies' owner (WorkCopies.h): a working copy belongs to the document's id
// and its file's real path, never the id alone; the old names move to their note's file. Built on
// request (`cmake --build <dir> --target bm-work-tests`), run with no arguments: prints each check,
// exits 0 when all pass. Works in a folder of its own under the temp folder, removed at the end.
#include "../Links.h"
#include "../WorkCopies.h"

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>

namespace fs = std::filesystem;
namespace work = bineye::bitsmixer::work;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const char* what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
}

static std::string u8s(const fs::path& p) {
    auto s = p.u8string();
    return std::string(s.begin(), s.end());
}

static void put(const fs::path& p, const std::string& text) {
    std::ofstream f(p, std::ios::binary | std::ios::trunc);
    f << text;
}

static std::string get(const fs::path& p) {
    std::ifstream f(p, std::ios::binary);
    return std::string((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
}

static bool there(const fs::path& p) {
    std::error_code ec;
    return fs::exists(p, ec);
}

// A JSON string's text for a path (backslashes doubled)
static std::string jsonPath(const std::string& s) {
    std::string out;
    for (char c : s) {
        if (c == '\\' || c == '"') out.push_back('\\');
        out.push_back(c);
    }
    return out;
}

int main() {
    const std::string id = "doc-0123456789abcdef0123456789abcdef";
    const fs::path root = fs::temp_directory_path() / "bm-work-tests";
    std::error_code ec;
    fs::remove_all(root, ec);
    const fs::path docs = root / "docs", dir = root / "work";
    fs::create_directories(docs);
    fs::create_directories(dir);
    const std::string D = u8s(dir);
    const fs::path fa = docs / "A.bitsmixer.bineye", fb = docs / "B.bitsmixer.bineye",
                   fc = docs / "C.bitsmixer.bineye";
    put(fa, "A");
    put(fb, "A"); // B: a byte copy of A, the same id
    const std::string A = u8s(fa), B = u8s(fb), C = u8s(fc);
    auto wc = [&](const std::string& name) { return dir / (name + work::kWorkExt); };
    auto note = [&](const std::string& name) { return dir / (name + work::kNoteExt); };

    // ---- the name
    const std::string na = work::nameOf(id, work::ownerPath(A));
    const std::string nb = work::nameOf(id, work::ownerPath(B));
    check(work::nameOf(id, "") == id, "a document with no file: the id alone");
    check(na != id && na.size() == id.size() + 17 && na.compare(0, id.size() + 1, id + "-") == 0,
          "a document with a file: the id, '-' and 16 hex digits");
    check(na != nb, "one id, two files (A and its copy B): two names");
    check(work::nameOf("doc-1", work::ownerPath(A)) != na, "two ids, one file: two names");
    check(work::nameOf(id, work::ownerPath(A)) == na, "the same file: the same name each time");
#ifdef _WIN32
    {
        std::string upper = A;
        for (auto& ch : upper) ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
        check(work::nameOf(id, work::ownerPath(upper)) == na,
              "Windows: the path's case doesn't make another name");
    }
#endif
    check(work::ownerPath(C) == C, "a file that isn't there: its path as given");

    // ---- A's working copy, then B opened: B's is another
    put(wc(na), "A's unsaved work");
    work::Note n;
    n.doc = id;
    n.name = "A.bitsmixer.bineye";
    n.path = A;
    n.mark = "15:1:0123456789abcdef";
    check(work::writeNote(u8s(note(na)), n), "A's note written");
    check(work::find(D, id, A) == na, "A finds its own working copy");
    check(work::find(D, id, B) == nb, "B (the same id) finds its own name, not A's");
    {
        // B's workRemove: its own name only
        fs::remove(wc(work::find(D, id, B)), ec);
        fs::remove(note(work::find(D, id, B)), ec);
    }
    check(there(wc(na)) && get(wc(na)) == "A's unsaved work", "B's remove leaves A's working copy");
    check(there(note(na)), "and A's note");
    work::Note back;
    check(work::readNote(u8s(note(na)), back) && back.hasDoc && back.doc == id && back.path == A &&
              back.mark == n.mark,
          "the note names the id, the file and what it was");
    check(work::find(D, id, "") == id, "the id's own (no file) is another again");

    // ---- a note found by its path when the computed name has no file (the file gone, a junction
    // pointing elsewhere): the note of the same id naming the same file
    {
        const std::string odd = id + "-00000000000000aa";
        work::Note m;
        m.doc = id;
        m.path = C;
        work::writeNote(u8s(note(odd)), m);
        put(wc(odd), "C's work");
        check(work::find(D, id, C) == odd, "a moved file's working copy found by its note");
        check(work::find(D, "doc-other", C) == work::nameOf("doc-other", C),
              "another id's note isn't taken");
        fs::remove(wc(odd), ec);
        fs::remove(note(odd), ec);
    }

    // ---- move: Locate… and the edits opened without their file
    {
        std::string error;
        const std::string nc = work::nameOf(id, work::ownerPath(C));
        check(work::move(D, id, A, C, error), "A's working copy moved to C's name");
        check(!there(wc(na)) && there(wc(nc)) && get(wc(nc)) == "A's unsaved work",
              "its bytes under C's name");
        work::Note m;
        check(work::readNote(u8s(note(nc)), m) && m.path == C && m.doc == id, "its note names C");
        put(wc(na), "A again");
        check(!work::move(D, id, A, C, error) && there(wc(na)) && get(wc(nc)) == "A's unsaved work",
              "a move onto a taken name: refused, nothing moved");
        fs::remove(wc(na), ec);
        check(work::move(D, id, C, "", error) && there(wc(id)) && !there(wc(nc)),
              "to no file: the id's name");
        check(work::move(D, id, "", A, error) && there(wc(na)) && !there(wc(id)),
              "and back to A's");
        fs::remove(wc(na), ec);
        fs::remove(note(na), ec);
    }

    // ---- the old names (an older build's: "<doc id>.*" for every document)
    {
        const std::string id2 = "doc-11111111111111111111111111111111";
        const std::string id3 = "doc-22222222222222222222222222222222";
        const std::string id4 = "doc-33333333333333333333333333333333";
        const std::string id5 = "doc-44444444444444444444444444444444";
        // id: a working copy and a note naming A
        put(wc(id), "old A's work");
        put(note(id), "{\"name\":\"A.bitsmixer.bineye\",\"path\":\"" + jsonPath(A) + "\"}");
        // id2: a note with no file (a document never saved)
        put(wc(id2), "untitled work");
        put(note(id2), "{\"name\":\"Untitled.bitsmixer.bineye\"}");
        // id3: a working copy and no note
        put(wc(id3), "no note");
        // id4: a note only (a document with a file and no changes)
        put(note(id4), "{\"name\":\"B.bitsmixer.bineye\",\"path\":\"" + jsonPath(B) + "\"}");
        // id5: its new name taken already (a newer build ran first): the old one stays
        const std::string n5 = work::nameOf(id5, work::ownerPath(A));
        put(wc(id5), "old 5");
        put(note(id5), "{\"name\":\"A.bitsmixer.bineye\",\"path\":\"" + jsonPath(A) + "\"}");
        put(wc(n5), "new 5");
        put(note(n5), "{\"doc\":\"" + id5 + "\",\"name\":\"A\",\"path\":\"" + jsonPath(A) + "\"}");

        auto moved = work::adoptOld(D);
        const std::string n1 = work::nameOf(id, work::ownerPath(A));
        const std::string n4 = work::nameOf(id4, work::ownerPath(B));
        check(!there(wc(id)) && there(wc(n1)) && get(wc(n1)) == "old A's work",
              "old-named working copy: now its note's file's");
        work::Note m;
        check(!there(note(id)) && work::readNote(u8s(note(n1)), m) && m.doc == id && m.path == A,
              "its note moved, and names the id");
        check(work::find(D, id, A) == n1, "A finds it");
        check(work::find(D, id, B) != n1, "B (a copy of A) doesn't");
        check(there(wc(id2)) && there(note(id2)), "a note with no file: stays the id's");
        check(work::find(D, id2, "") == id2, "and is found as the id's");
        check(there(wc(id3)) && get(wc(id3)) == "no note",
              "a working copy with no note: left as is");
        check(!there(note(id4)) && there(note(n4)) && !there(wc(n4)), "a note alone: moved");
        check(
            there(wc(id5)) && get(wc(id5)) == "old 5" && get(wc(n5)) == "new 5" && there(note(id5)),
            "a taken name: nothing overwritten, the old one stays");
        check(moved.size() == 2, "two moved (the working copy with its note, a note alone)");
        check(work::adoptOld(D).empty(), "a second run moves nothing");
    }

    fs::remove_all(root, ec);
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures ? 1 : 0;
}

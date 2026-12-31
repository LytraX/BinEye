// The AppImage's entry in the applications menu (MenuEntry.h), on folders of its own. Built on
// request
// (`cmake --build <dir> --target menu-entry-tests`); prints each check and exits 0 when all pass
#include "../MenuEntry.h"

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <map>
#include <string>

namespace fs = std::filesystem;
using namespace MenuEntry;

static int failures = 0;

static void check(bool ok, const std::string& what) {
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what.c_str());
}

static void put(const fs::path& file, const std::string& bytes) {
    fs::create_directories(file.parent_path());
    std::ofstream(file, std::ios::binary) << bytes;
}

static std::string get(const fs::path& file) {
    std::ifstream in(file, std::ios::binary);
    return {std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
}

// Every file with its content, and every folder
static std::map<std::string, std::string> all(const fs::path& folder) {
    std::map<std::string, std::string> found;
    if (!fs::exists(folder)) return found;
    for (const auto& one : fs::recursive_directory_iterator(folder)) {
        const std::string name = one.path().lexically_relative(folder).generic_string();
        found[name] = one.is_directory() ? "(folder)" : get(one.path());
    }
    return found;
}

static const char* const ICON = "icons/hicolor/16x16/apps/bineye.png";
static const char* const WORDS_ICON = "icons/hicolor/16x16/apps/bineye-words.png";
static const char* const TYPES = "mime/packages/io.lytrax.bineye.xml";
static const char* const ENTRY = "applications/bineye.desktop";

struct Place {
    fs::path root;
    Facts facts;

    explicit Place(const std::string& name)
        : root(fs::temp_directory_path() / "bineye-menu-entry-tests" / name) {
        fs::remove_all(root);
        facts.kind = InstallKind::Kind::AppImage;
        facts.appImage = root / "BinEye-1.AppImage";
        facts.source = root / "mount" / "usr" / "share";
        facts.dataHome = root / "home" / "share";
        facts.dataDirs = {root / "system" / "share"};
        put(facts.appImage, "one");
        put(facts.source / ENTRY,
            "[Desktop Entry]\nType=Application\nName=BinEye\nExec=bineye %f\nIcon=bineye\n"
            "MimeType=application/x-bineye;\n");
        put(facts.source / ICON, "icon");
        put(facts.source / WORDS_ICON, "words icon");
        put(facts.source / TYPES, "types");
        // What the user has already
        put(facts.dataHome / "applications" / "other.desktop", "[Desktop Entry]\nExec=other\n");
        put(facts.dataHome / "mimeapps.list", "[Default Applications]\n");
    }

    State state() const { return look(facts).state; }

    std::map<std::string, std::string> home() const { return all(facts.dataHome); }

    std::string entry() const { return get(facts.dataHome / ENTRY); }

    // The next version, as another file
    Facts next() const {
        Facts other = facts;
        other.appImage = root / "BinEye-2.AppImage";
        put(other.appImage, "two");
        return other;
    }
};

static bool has(const std::string& text, const std::string& part) {
    return text.find(part) != std::string::npos;
}

static void quoting() {
    // Worked out by hand from the Desktop Entry specification: the quoted argument first, then the
    // value's own escapes. GNOME's and KDE's launchers start a program under each of these names
    const auto exec = [](const std::string& path) { return execValue(path, "%f"); };
    check(exec("/a/B.AppImage") == R"("/a/B.AppImage" %f)", "a plain path");
    check(exec("/a b/B") == R"("/a b/B" %f)", "a space");
    check(exec(R"(/a"b/B)") == R"("/a\\"b/B" %f)", "a quote");
    check(exec("/a$b/B") == R"("/a\\$b/B" %f)", "a $");
    check(exec("/a`b/B") == R"("/a\\`b/B" %f)", "a backtick");
    check(exec(R"(/a\b/B)") == R"("/a\\\\b/B" %f)", "a backslash");
    check(exec("/Λήψεις/B") == "\"/Λήψεις/B\" %f", "Greek letters");
    const std::string shell = R"(sh -c "exec \\"\\$0\\" \\"\\$@\\"" )";
    check(exec("/50%f/B") == shell + R"("/50%%f/B" %f)", "a %: through the shell");
    check(exec("/a=b/B") == shell + R"("/a=b/B" %f)", "a =: through the shell");
    for (const std::string path : {"/a/B", "/a b/B", R"(/a"b/B)", "/a$b/B", "/a`b/B", R"(/a\b/B)",
                                   "/Λήψεις/B", "/50%f/B", "/a=b/B", "/a\nb/B"}) {
        const auto words = execWords(exec(path));
        check(words.size() >= 2 && words[words.size() - 2] == path && words.back() == "%f",
              "read back: " + path);
        check(unescapeValue(escapeValue(path)) == path, "a value read back: " + path);
    }
    check(unescapeValue(escapeValue(" a")) == " a" && escapeValue(" a") == R"(\sa)",
          "a space at the start of a value");
}

static void addAndRemove() {
    Place at("add");
    const auto before = at.home();
    check(at.state() == State::Absent, "nothing there");
    check(add(at.facts, false) == Result::Done && at.state() == State::Added, "added");
    const std::string entry = at.entry();
    const std::string program = at.facts.appImage.generic_string();
    check(has(entry, "\nExec=\"" + program + "\" %f\n") && has(entry, "\nTryExec=" + program) &&
              has(entry, "\nX-BinEye-AppImage=true\n") && !has(entry, "Exec=bineye"),
          "the entry starts the AppImage, and is marked");
    check(has(entry, "\nIcon=bineye\n") && has(entry, "\nMimeType=application/x-bineye;\n"),
          "the rest is the AppImage's own");
    const auto after = at.home();
    check(after.at(ICON) == "icon" && after.at(WORDS_ICON) == "words icon" &&
              after.at(TYPES) == "types",
          "the icons and the file types");
    check(after.at("applications/other.desktop") == before.at("applications/other.desktop") &&
              after.at("mimeapps.list") == before.at("mimeapps.list"),
          "the user's other files stay, and which program opens what");
    check(add(at.facts, false) == Result::Done && at.home() == after, "again: the same");
    check(remove(at.facts) == Result::Done && at.home() == before,
          "removed: everything as before, the folders too");
    check(at.state() == State::Absent && remove(at.facts) == Result::Refused, "nothing to remove");
}

static void newFolders() {
    Place at("new-folders");
    fs::remove_all(at.facts.dataHome);
    check(at.state() == State::Absent && add(at.facts, false) == Result::Done,
          "a user without the folder");
    check(remove(at.facts) == Result::Done && at.home().empty(), "... and nothing left in it");
    add(at.facts, false);
    put(at.facts.dataHome / "applications" / "new.desktop", "x");
    remove(at.facts);
    check(at.home() == std::map<std::string, std::string>{{"applications", "(folder)"},
                                                          {"applications/new.desktop", "x"}},
          "a folder that got something else stays");
}

static void systemLists() {
    const auto refresh = [](const Place& at) {
        return [&at] {
            check(!fs::exists(at.facts.dataHome / TYPES) &&
                      !fs::exists(at.facts.dataHome / ENTRY) &&
                      fs::exists(at.facts.dataHome / "mime" / "packages"),
                  "the system's lists are made when the files are gone, and their folders there");
        };
    };
    const auto put2 = [](const Place& at) {
        put(at.facts.dataHome / "mime" / "globs2", "x");
        fs::create_directories(at.facts.dataHome / "mime" / "application");
        put(at.facts.dataHome / "applications" / "mimeinfo.cache", "x");
    };
    Place at("lists");
    fs::remove_all(at.facts.dataHome);
    add(at.facts, false);
    put2(at);
    check(remove(at.facts, refresh(at)) == Result::Done && fs::is_empty(at.facts.dataHome),
          "the lists go with the folders made for the entry");
    add(at.facts, false);
    put2(at);
    put(at.facts.dataHome / "mime" / "packages" / "other.xml", "x");
    remove(at.facts, refresh(at));
    check(at.home().count("mime/globs2") && !at.home().count("applications"),
          "... but not while somebody else's file is listed");
    Place there("lists-there");
    add(there.facts, false);
    put2(there);
    remove(there.facts, refresh(there));
    check(there.home().count("applications/mimeinfo.cache") && !there.home().count("mime"),
          "... nor from a folder that was there before");
}

static void documentIcons() {
    Place at("document-icons");
    put(at.facts.source / TYPES,
        "<mime-type>\n  <icon name=\"bineye\"/>\n"
        "  <generic-icon name=\"text-x-generic\"/>\n</mime-type>\n"
        "<icon name=\"bineye-words\"/>\n");
    add(at.facts, false);
    check(get(at.facts.dataHome / TYPES) ==
              "<mime-type>\n  <icon name=\"bineye\"/><generic-icon name=\"bineye\"/>\n"
              "</mime-type>\n<icon name=\"bineye-words\"/><generic-icon name=\"bineye-words\"/>\n",
          "a type's own icon is its generic one too");
    check(remove(at.facts) == Result::Done && !fs::exists(at.facts.dataHome / TYPES),
          "... and the file is still known as ours");
}

static void otherKinds() {
    Place at("kinds");
    const auto before = at.home();
    using InstallKind::Kind;
    for (const Kind kind : {Kind::Unknown, Kind::Snap, Kind::Flatpak, Kind::MacOS,
                            Kind::WindowsInstaller, Kind::WindowsPortable, Kind::MicrosoftStore}) {
        at.facts.kind = kind;
        const char* name = InstallKind::name(kind);
        check(at.state() == State::Unavailable && add(at.facts, true) == Result::Refused &&
                  remove(at.facts) == Result::Refused && at.home() == before,
              std::string("refused: ") + (name ? name : "a build of one's own"));
    }
    at.facts.kind = Kind::AppImage;
    add(at.facts, false);
    at.facts.kind = Kind::Snap;
    check(remove(at.facts) == Result::Refused, "the snap can't remove the AppImage's");
    at.facts.kind = Kind::AppImage;
    at.facts.appImage = "BinEye.AppImage";
    check(at.state() == State::Unavailable, "a path that isn't whole");
    Place bare("bare");
    fs::remove(bare.facts.source / ENTRY);
    check(bare.state() == State::Unavailable, "an AppImage without an entry of its own");
}

static void madeByHand() {
    Place at("hand");
    const std::string entry =
        "[Desktop Entry]\nName=BinEye\nExec=" + at.facts.appImage.generic_string() +
        " %f\nIcon=bineye\n";
    put(at.facts.dataHome / ENTRY, entry);
    put(at.facts.dataHome / TYPES, "typed by hand");
    const auto before = at.home();
    check(at.state() == State::Foreign, "an entry made by hand");
    check(add(at.facts, false) == Result::WouldReplace && at.home() == before,
          "... isn't replaced without a question");
    check(remove(at.facts) == Result::Refused && at.home() == before, "... nor removed");
    check(add(at.facts, true) == Result::Done && at.state() == State::Added &&
              at.home().at(TYPES) == "types",
          "... replaced after it, with its file types");

    Place types("types");
    put(types.facts.dataHome / TYPES, "typed by hand");
    check(types.state() == State::Absent && add(types.facts, false) == Result::WouldReplace &&
              types.home().at(TYPES) == "typed by hand" && !types.home().count(ENTRY),
          "file types made by hand: the question too, and nothing written before it");

    Place same("same");
    put(same.facts.dataHome / ICON, "icon");
    const auto had = same.home();
    check(add(same.facts, false) == Result::Done && remove(same.facts) == Result::Done &&
              same.home() == had,
          "the same icon from somebody else is no question, and stays theirs");
}

static void changedSince() {
    Place at("changed");
    add(at.facts, false);
    put(at.facts.dataHome / ICON, "somebody's");
    check(add(at.facts, false) == Result::Done && at.home().at(ICON) == "somebody's",
          "an icon changed since is left alone when the entry is written anew");
    check(remove(at.facts) == Result::Done && at.home().at(ICON) == "somebody's" &&
              !at.home().count(WORDS_ICON),
          "... and when it's removed");

    Place list("list");
    add(list.facts, false);
    put(list.root / "home" / "precious", "p");
    std::string entry = list.entry();
    const std::string key = "X-BinEye-Written=";
    // The mark of "p"
    entry.insert(entry.find(key) + key.size(), "../precious:af63cd4c8601b7df;/;../;");
    put(list.facts.dataHome / ENTRY, entry);
    check(remove(list.facts) == Result::Done && get(list.root / "home" / "precious") == "p",
          "a list that names a file outside the folder removes nothing there");
}

static void otherPrograms() {
    Place at("elsewhere");
    const std::string program = at.facts.appImage.generic_string();
    const fs::path theirs = at.facts.dataHome / "applications" / "appimagekit_1-BinEye.desktop";
    const auto isElsewhere = [&](const std::string& lines) {
        put(theirs, "[Desktop Entry]\n" + lines);
        return at.state() == State::Elsewhere;
    };
    check(isElsewhere("Exec=" + program + " %f\n"), "another program's entry");
    check(isElsewhere("Exec=env A=1 \"" + program + "\" %U\n"), "... that sets a variable first");
    const auto before = at.home();
    check(add(at.facts, true) == Result::Refused && at.home() == before, "... nothing is written");
    check(!isElsewhere("Exec=" + program + ".old %f\n"), "one that starts another file");
    check(!isElsewhere("Exec=" + program + "\nNoDisplay=true\n"), "one the menu doesn't show");
    check(!isElsewhere("Exec=" + program + "\nHidden=true\n"), "one that was deleted");
    check(!isElsewhere("Exec=x\n[Desktop Action a]\nExec=" + program + "\n"),
          "only another action of it");
    fs::remove(theirs);
    put(at.facts.dataDirs[0] / "applications" / "sub" / "a.desktop",
        "[Desktop Entry]\nExec=" + program + "\n");
    check(at.state() == State::Elsewhere, "the system's entry, in a folder of its own");
    fs::remove_all(at.root / "system");
    add(at.facts, false);
    put(theirs, "[Desktop Entry]\nExec=" + program + "\n");
    check(at.state() == State::Added, "ours and another program's: ours can be removed");
}

static void nextVersion() {
    Place at("next");
    add(at.facts, false);
    const Facts next = at.next();
    const Found there = look(next);
    check(there.state == State::OtherVersion && there.program == at.facts.appImage,
          "the next version, with the old file there: which one the entry starts");
    fs::remove(at.facts.appImage);
    check(look(next).state == State::Stale, "... with the old file gone");
    put(next.source / ICON, "new icon");
    fs::remove(next.source / WORDS_ICON);
    check(add(next, false) == Result::Done && look(next).state == State::Added &&
              has(at.entry(), "\nExec=\"" + next.appImage.generic_string() + "\" %f\n"),
          "written anew: it starts this one");
    check(at.home().at(ICON) == "new icon" && !at.home().count(WORDS_ICON),
          "... with this version's icons, and without one that it lacks");
    check(remove(next) == Result::Done && !at.home().count("icons") && !at.home().count("mime"),
          "... and what the first version wrote is removed too");
}

static void failedWrites() {
    // A folder where a file has to go fails its write, for every user
    for (const char* blocked : {ICON, TYPES, ENTRY}) {
        Place at("failed");
        fs::create_directories(at.facts.dataHome / blocked);
        const auto before = at.home();
        const Result result = add(at.facts, true);
        check(result == Result::Failed && at.home() == before,
              std::string("a write that fails takes back what was written: ") + blocked);
    }
    Place at("failed-anew");
    put(at.facts.dataHome / ENTRY, "[Desktop Entry]\nExec=mine\n");
    put(at.facts.dataHome / ICON, "mine");
    fs::create_directories(at.facts.dataHome / TYPES);
    const auto before = at.home();
    check(add(at.facts, true) == Result::Failed && at.home() == before,
          "... and puts back what was replaced");
}

int main() {
    quoting();
    addAndRemove();
    newFolders();
    systemLists();
    documentIcons();
    otherKinds();
    madeByHand();
    changedSince();
    otherPrograms();
    nextVersion();
    failedWrites();
    fs::remove_all(fs::temp_directory_path() / "bineye-menu-entry-tests");
    std::printf("\n%s\n", failures ? "FAILED" : "All pass");
    return failures ? 1 : 0;
}

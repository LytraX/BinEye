#include "MenuEntry.h"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <optional>
#include <regex>
#include <system_error>
#include <utility>

#include "AtomicFile.h"

namespace MenuEntry {

namespace fs = std::filesystem;

namespace {

// Under the user's data folder. On Wayland the entry has to be named as the window's app id, which
// GTK takes from the program's name
constexpr const char* ENTRY = "applications/bineye.desktop";

constexpr const char* OURS = "X-BinEye-AppImage";
// What we wrote beside the entry, each file with its content's mark, and the folders made for them
// with a slash at their end
constexpr const char* WRITTEN = "X-BinEye-Written";

std::string text(const fs::path& path) {
    const auto utf8 = path.generic_u8string();
    return {utf8.begin(), utf8.end()};
}

std::optional<std::string> read(const fs::path& file) {
    std::error_code error;
    if (!fs::is_regular_file(file, error)) return std::nullopt;
    std::ifstream in(file, std::ios::binary);
    if (!in) return std::nullopt;
    std::string bytes((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    if (in.bad()) return std::nullopt;
    return bytes;
}

// Something has this name, a broken link too
bool isTaken(const fs::path& path) {
    std::error_code error;
    return fs::symlink_status(path, error).type() != fs::file_type::not_found;
}

// FNV-1a: tells whether a file is still as we wrote it
std::string markOf(const std::string& bytes) {
    std::uint64_t hash = 0xcbf29ce484222325u;
    for (const char c : bytes) hash = (hash ^ static_cast<unsigned char>(c)) * 0x100000001b3u;
    char mark[17];
    std::snprintf(mark, sizeof mark, "%016llx", static_cast<unsigned long long>(hash));
    return mark;
}

using Values = std::vector<std::pair<std::string, std::string>>;

std::string trimmed(const std::string& s) {
    const auto first = s.find_first_not_of(" \t\r");
    if (first == std::string::npos) return {};
    return s.substr(first, s.find_last_not_of(" \t\r") - first + 1);
}

std::vector<std::string> linesOf(const std::string& content) {
    std::vector<std::string> lines;
    for (std::size_t at = 0; at < content.size();) {
        const auto end = std::min(content.find('\n', at), content.size());
        lines.push_back(content.substr(at, end - at));
        at = end + 1;
    }
    return lines;
}

constexpr const char* GROUP = "[Desktop Entry]";

// The keys of the entry itself, not of its actions
Values valuesOf(const std::string& entry) {
    Values values;
    bool inside = false;
    for (const std::string& line : linesOf(entry)) {
        const std::string one = trimmed(line);
        if (one.empty() || one[0] == '#') continue;
        if (one[0] == '[') {
            inside = one == GROUP;
            continue;
        }
        const auto equals = one.find('=');
        if (inside && equals != std::string::npos)
            values.emplace_back(trimmed(one.substr(0, equals)), trimmed(one.substr(equals + 1)));
    }
    return values;
}

std::string valueOf(const Values& values, const std::string& key) {
    for (const auto& [name, value] : values) {
        if (name == key) return value;
    }
    return {};
}

struct Written {
    std::string path;
    /// Empty for a folder
    std::string mark;
};

std::vector<Written> writtenIn(const Values& values) {
    std::vector<Written> written;
    const std::string list = valueOf(values, WRITTEN);
    for (std::size_t at = 0; at < list.size();) {
        const auto end = std::min(list.find(';', at), list.size());
        const std::string one = list.substr(at, end - at);
        at = end + 1;
        const auto colon = one.rfind(':');
        const std::string path = one.substr(0, colon);
        // The list is only text in a file that anyone may edit: never a path outside the folder
        const fs::path named = fs::u8path(path);
        const bool outside = named.has_root_path() ||
                             std::find(named.begin(), named.end(), fs::path("..")) != named.end();
        if (path.empty() || outside) continue;
        written.push_back({path, colon == std::string::npos ? "" : one.substr(colon + 1)});
    }
    return written;
}

const Written* find(const std::vector<Written>& written, const std::string& path) {
    for (const Written& one : written) {
        if (one.path == path) return &one;
    }
    return nullptr;
}

struct Entry {
    std::string content;
    Values values;
    bool isOurs = false;
};

std::optional<Entry> ownEntry(const Facts& facts) {
    auto content = read(facts.dataHome / ENTRY);
    if (!content) return std::nullopt;
    Values values = valuesOf(*content);
    const bool isOurs = valueOf(values, OURS) == "true";
    return Entry{std::move(*content), std::move(values), isOurs};
}

bool isSameFile(const fs::path& a, const fs::path& b) {
    if (a == b) return true;
    std::error_code error;
    return fs::equivalent(a, b, error) && !error;
}

// Whether an entry shows in the menu and starts this AppImage, through another program too
bool startsThis(const Values& values, const fs::path& appImage) {
    if (valueOf(values, "Hidden") == "true" || valueOf(values, "NoDisplay") == "true") return false;
    for (const std::string& word : execWords(valueOf(values, "Exec"))) {
        const fs::path path = fs::u8path(word);
        if (path.is_absolute() && isSameFile(path, appImage)) return true;
    }
    return false;
}

bool isElsewhere(const Facts& facts) {
    std::vector<fs::path> folders{facts.dataHome};
    folders.insert(folders.end(), facts.dataDirs.begin(), facts.dataDirs.end());
    for (const fs::path& folder : folders) {
        std::error_code error;
        fs::recursive_directory_iterator at(folder / "applications",
                                            fs::directory_options::skip_permission_denied, error);
        for (; !error && at != fs::recursive_directory_iterator(); at.increment(error)) {
            if (at->path().extension() != ".desktop") continue;
            if (isSameFile(at->path(), facts.dataHome / ENTRY)) continue;
            const auto content = read(at->path());
            if (content && startsThis(valuesOf(*content), facts.appImage)) return true;
        }
    }
    return false;
}

struct File {
    std::string path;
    std::string bytes;
};

// The icons and the file types, as the AppImage has them
// The file types with each one's icon as its generic one too. GTK tries every name of a type in the
// desktop's theme before it looks where ours are, and GLib adds `application-x-generic`, a blank
// page that each theme has. The snap ships the same file without its icons on the system, so only
// here
std::string withOwnIcons(const std::string& types) {
    static const std::regex generic("[ \t]*<generic-icon [^>]*/>\r?\n?");
    static const std::regex icon("<icon( name=\"[^\"]*\"/>)");
    return std::regex_replace(std::regex_replace(types, generic, ""), icon,
                              "<icon$1<generic-icon$1");
}

std::optional<std::vector<File>> filesOf(const fs::path& source) {
    std::vector<File> files;
    for (const char* folder : {"icons", "mime/packages"}) {
        std::error_code error;
        fs::recursive_directory_iterator at(source / folder, error);
        for (; !error && at != fs::recursive_directory_iterator(); at.increment(error)) {
            if (at->is_directory()) continue;
            auto bytes = read(at->path());
            if (!bytes) return std::nullopt;
            if (at->path().extension() == ".xml") *bytes = withOwnIcons(*bytes);
            files.push_back({text(at->path().lexically_relative(source)), std::move(*bytes)});
        }
        if (error) return std::nullopt;
    }
    std::sort(files.begin(), files.end(),
              [](const File& a, const File& b) { return a.path < b.path; });
    return files;
}

// The AppImage's own entry, with what starts it and what we wrote
std::string entryFor(const std::string& own, const fs::path& appImage,
                     const std::vector<Written>& written) {
    std::string content;
    for (const std::string& line : linesOf(own)) {
        const std::string key = trimmed(line.substr(0, line.find('=')));
        if (key == "TryExec") continue;
        if (key != "Exec") {
            content += line + "\n";
            continue;
        }
        const std::string command = trimmed(line.substr(line.find('=') + 1));
        const auto space = command.find(' ');
        const std::string program = text(appImage);
        content += "TryExec=" + escapeValue(program) + "\n";
        content += "Exec=" +
                   execValue(program, space == std::string::npos ? "" : command.substr(space + 1)) +
                   "\n";
        content += std::string(OURS) + "=true\n" + WRITTEN + "=";
        for (const Written& one : written)
            content += one.path + (one.mark.empty() ? "" : ":" + one.mark) + ";";
        content += "\n";
    }
    return content;
}

// Everything `add` did, taken back unless it's kept
class Undo {
public:
    explicit Undo(fs::path root) : root(std::move(root)) {}
    Undo(const Undo&) = delete;
    Undo& operator=(const Undo&) = delete;
    ~Undo() {
        if (kept) return;
        for (auto one = files.rbegin(); one != files.rend(); ++one) {
            std::error_code error;
            if (one->second) {
                AtomicFile::write(root / fs::u8path(one->first), *one->second);
            } else {
                fs::remove(root / fs::u8path(one->first), error);
            }
        }
        for (auto one = folders.rbegin(); one != folders.rend(); ++one) {
            std::error_code error;
            fs::remove(root / fs::u8path(*one), error);
        }
    }

    bool write(const std::string& path, const std::string& bytes) {
        const fs::path target = root / fs::u8path(path);
        if (!makeFolders(fs::u8path(path).parent_path())) return false;
        std::optional<std::string> before;
        if (isTaken(target)) {
            before = read(target);
            // A folder, or a file that couldn't be put back
            if (!before) return false;
        }
        if (!AtomicFile::write(target, bytes)) return false;
        files.emplace_back(path, std::move(before));
        return true;
    }

    bool remove(const std::string& path) {
        const fs::path target = root / fs::u8path(path);
        auto before = read(target);
        std::error_code error;
        if (!before || !fs::remove(target, error)) return false;
        files.emplace_back(path, std::move(before));
        return true;
    }

    void keep() { kept = true; }

    const std::vector<std::string>& madeFolders() const { return folders; }

private:
    bool makeFolders(const fs::path& relative) {
        std::error_code error;
        // Not one of ours to take away again
        fs::create_directories(root, error);
        if (error) return false;
        fs::path made;
        for (const fs::path& part : relative) {
            made /= part;
            if (fs::create_directory(root / made, error)) folders.push_back(text(made) + "/");
            if (error) return false;
        }
        return true;
    }

    fs::path root;
    // With what was there before, if anything was
    std::vector<std::pair<std::string, std::optional<std::string>>> files;
    std::vector<std::string> folders;
    bool kept = false;
};

// What update-desktop-database and update-mime-database make in a folder, beside its entries' own
constexpr const char* LISTS[] = {"applications/mimeinfo.cache",
                                 "mime/XMLnamespaces",
                                 "mime/aliases",
                                 "mime/generic-icons",
                                 "mime/globs",
                                 "mime/globs2",
                                 "mime/icons",
                                 "mime/magic",
                                 "mime/mime.cache",
                                 "mime/subclasses",
                                 "mime/treemagic",
                                 "mime/types",
                                 "mime/version"};

// The lists in the folders we made, unless they still list somebody's entries
void removeLists(const Facts& facts, const std::vector<Written>& written) {
    for (const char* folder : {"applications", "mime"}) {
        const std::string prefix = std::string(folder) + "/";
        if (!find(written, prefix)) continue;
        std::vector<fs::path> lists;
        for (const char* list : LISTS) {
            if (std::string(list).rfind(prefix, 0) == 0) lists.push_back(facts.dataHome / list);
        }
        std::error_code error;
        bool isListed = false;
        fs::recursive_directory_iterator at(facts.dataHome / folder, error);
        for (; !error && at != fs::recursive_directory_iterator(); at.increment(error)) {
            const bool isList = std::find(lists.begin(), lists.end(), at->path()) != lists.end();
            if (!at->is_directory() && !isList) isListed = true;
        }
        if (error || isListed) continue;
        for (const fs::path& list : lists) fs::remove(list, error);
        // update-mime-database leaves the folder of the types that are gone
        std::vector<fs::path> inner;
        for (const auto& one : fs::directory_iterator(facts.dataHome / folder, error)) {
            if (fs::is_directory(one.symlink_status()) && fs::is_empty(one.path(), error))
                inner.push_back(one.path());
        }
        for (const fs::path& empty : inner) fs::remove(empty, error);
    }
}

// GTK looks for new icons only when the theme's own folder has changed
void touchIcons(const Facts& facts) {
    std::error_code error;
    fs::last_write_time(facts.dataHome / "icons" / "hicolor", fs::file_time_type::clock::now(),
                        error);
}

} // namespace

std::string escapeValue(const std::string& text) {
    std::string value;
    for (std::size_t i = 0; i < text.size(); ++i) {
        switch (text[i]) {
        case '\\':
            value += "\\\\";
            break;
        case '\n':
            value += "\\n";
            break;
        case '\t':
            value += "\\t";
            break;
        case '\r':
            value += "\\r";
            break;
        case ' ':
            // One at the start would be left out
            value += i == 0 ? "\\s" : " ";
            break;
        default:
            value += text[i];
        }
    }
    return value;
}

std::string unescapeValue(const std::string& value) {
    std::string text;
    for (std::size_t i = 0; i < value.size(); ++i) {
        if (value[i] != '\\' || i + 1 == value.size()) {
            text += value[i];
            continue;
        }
        switch (value[++i]) {
        case 's':
            text += ' ';
            break;
        case 'n':
            text += '\n';
            break;
        case 't':
            text += '\t';
            break;
        case 'r':
            text += '\r';
            break;
        case '\\':
            text += '\\';
            break;
        default:
            text += '\\';
            text += value[i];
        }
    }
    return text;
}

std::string execValue(const std::string& program, const std::string& arguments) {
    std::string quoted = "\"";
    bool needsShell = false;
    for (const char c : program) {
        if (c == '"' || c == '`' || c == '$' || c == '\\') quoted += '\\';
        if (c == '%') quoted += '%';
        if (c == '%' || c == '=') needsShell = true;
        quoted += c;
    }
    quoted += '"';
    // GNOME and KDE look for the first word as a program before they turn %% into %, find none and
    // leave the entry out, and KDE takes one with a = for a variable: there the first word is the
    // shell, which gets the path as a word of its own
    if (needsShell) quoted = R"(sh -c "exec \"\$0\" \"\$@\"" )" + quoted;
    return escapeValue(quoted) + (arguments.empty() ? "" : " " + arguments);
}

std::vector<std::string> execWords(const std::string& value) {
    std::vector<std::string> words;
    std::string word;
    bool inWord = false, inQuotes = false;
    const std::string line = unescapeValue(value);
    for (std::size_t i = 0; i < line.size(); ++i) {
        const char c = line[i];
        if (c == '"') {
            inQuotes = !inQuotes;
            inWord = true;
        } else if (c == '\\' && i + 1 < line.size()) {
            word += line[++i];
            inWord = true;
        } else if (c == ' ' && !inQuotes) {
            if (inWord) words.push_back(word);
            word.clear();
            inWord = false;
        } else {
            if (c == '%' && i + 1 < line.size() && line[i + 1] == '%') ++i;
            word += c;
            inWord = true;
        }
    }
    if (inWord) words.push_back(word);
    return words;
}

Found look(const Facts& facts) {
    std::error_code error;
    if (facts.kind != InstallKind::Kind::AppImage || !facts.appImage.is_absolute() ||
        !facts.dataHome.is_absolute() || !fs::is_regular_file(facts.source / ENTRY, error))
        return {};
    const auto entry = ownEntry(facts);
    if (entry && entry->isOurs) {
        const fs::path program = fs::u8path(unescapeValue(valueOf(entry->values, "TryExec")));
        if (isSameFile(program, facts.appImage)) return {State::Added, {}};
        return {fs::exists(program, error) ? State::OtherVersion : State::Stale, program};
    }
    if (isElsewhere(facts)) return {State::Elsewhere, {}};
    return {entry || isTaken(facts.dataHome / ENTRY) ? State::Foreign : State::Absent, {}};
}

Result add(const Facts& facts, bool replace) {
    const State state = look(facts).state;
    if (state == State::Unavailable || state == State::Elsewhere) return Result::Refused;
    if (state == State::Foreign && !replace) return Result::WouldReplace;
    const auto own = read(facts.source / ENTRY);
    const auto files = filesOf(facts.source);
    if (!own || !files) return Result::Failed;

    const bool isAnew = state != State::Absent && state != State::Foreign;
    const auto entry = ownEntry(facts);
    const std::vector<Written> before = isAnew ? writtenIn(entry->values) : std::vector<Written>();
    const auto isOurs = [&](const std::string& path, const std::string& bytes) {
        const Written* one = find(before, path);
        return one && one->mark == markOf(bytes);
    };

    std::vector<const File*> toWrite;
    std::vector<Written> written;
    for (const File& file : *files) {
        const fs::path target = facts.dataHome / fs::u8path(file.path);
        if (isTaken(target)) {
            const auto there = read(target);
            const bool ours = there && isOurs(file.path, *there);
            // The same file from somebody else serves as well, and stays theirs
            if (!ours && there && *there == file.bytes) continue;
            if (!ours && !replace) {
                if (!isAnew) return Result::WouldReplace;
                continue;
            }
        }
        toWrite.push_back(&file);
        written.push_back({file.path, markOf(file.bytes)});
    }

    Undo undo(facts.dataHome);
    for (const File* file : toWrite) {
        if (!undo.write(file->path, file->bytes)) return Result::Failed;
    }
    for (const Written& one : before) {
        if (one.mark.empty()) {
            written.push_back(one);
        } else if (!find(written, one.path)) {
            // One that this version doesn't have
            const auto there = read(facts.dataHome / fs::u8path(one.path));
            if (there && isOurs(one.path, *there)) undo.remove(one.path);
        }
    }
    // The entry's own folder is made with it, after the list is written: it's looked at before
    std::error_code error;
    const fs::path folder = fs::path(ENTRY).parent_path();
    const bool makesFolder = !fs::exists(facts.dataHome / folder, error);
    for (const std::string& made : undo.madeFolders()) {
        if (!find(written, made)) written.push_back({made, ""});
    }
    if (makesFolder) written.push_back({text(folder) + "/", ""});
    if (!undo.write(ENTRY, entryFor(*own, facts.appImage, written))) return Result::Failed;
    undo.keep();
    touchIcons(facts);
    return Result::Done;
}

Result remove(const Facts& facts, const std::function<void()>& refresh) {
    if (look(facts).state == State::Unavailable) return Result::Refused;
    const auto entry = ownEntry(facts);
    if (!entry || !entry->isOurs) return Result::Refused;
    const std::vector<Written> written = writtenIn(entry->values);
    std::error_code error;
    // The entry last: it has the list, for another try
    for (const Written& one : written) {
        const fs::path target = facts.dataHome / fs::u8path(one.path);
        const auto there = one.mark.empty() ? std::nullopt : read(target);
        if (there && markOf(*there) == one.mark && !fs::remove(target, error))
            return Result::Failed;
    }
    if (!fs::remove(facts.dataHome / ENTRY, error)) return Result::Failed;
    if (refresh) refresh();
    removeLists(facts, written);
    // The inner folders first. One with something else in it stays
    std::vector<std::string> folders;
    for (const Written& one : written) {
        if (one.mark.empty()) folders.push_back(one.path);
    }
    std::sort(folders.begin(), folders.end(),
              [](const std::string& a, const std::string& b) { return a.size() > b.size(); });
    for (const std::string& one : folders) {
        const fs::path folder = facts.dataHome / fs::u8path(one);
        if (fs::is_directory(folder, error)) fs::remove(folder, error);
    }
    touchIcons(facts);
    return Result::Done;
}

} // namespace MenuEntry

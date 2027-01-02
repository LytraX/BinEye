#include "script_host.h"

#include "launch.h"
#include "paths.h"

#include "core/data_folder.h"
#include "core/platform.h"
#include "core/rope.h"
#include "entry.h"
#include "hash/digest.h"
#include "secrets/crypto.h"
#include "session/replies.h"
#include "settings.h"
#include "text/codec.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <utility>
#include <vector>

#ifdef _WIN32
#include <io.h>
#include <windows.h>
#else
#include <unistd.h>
#endif

using json = nlohmann::json;
namespace fs = std::filesystem;

namespace bineye::headless {

namespace {

// The script's own limit, so that going too deep is an error it can throw
constexpr size_t kScriptStack = kThreadStack - (2u << 20);
// The most one window carries, as the app's transports do
constexpr uint64_t kMaxWindow = 4u << 20;
// A length from which a window is all the rest of the value (PAST_END, engine-value.ts)
constexpr uint64_t kAllTheRest = (uint64_t{1} << 53) - 2;

// What one read of stdin takes
constexpr size_t kStdinBlock = 1u << 20;

FILE* fileOf(ScriptHost::Stream stream) {
    return stream == ScriptHost::Stream::Out ? stdout : stderr;
}

bool isTerminal(FILE* file) {
#ifdef _WIN32
    DWORD mode = 0;
    return GetConsoleMode(reinterpret_cast<HANDLE>(_get_osfhandle(_fileno(file))), &mode) != 0;
#else
    return isatty(fileno(file)) != 0;
#endif
}

#ifdef _WIN32
// A console shows bytes by its own code page, and any text as UTF-16
bool writeConsole(FILE* file, std::string_view text) {
    if (text.empty()) return true;
    // Bytes that aren't UTF-8 become U+FFFD: `raw` writes any
    const int size = static_cast<int>(text.size());
    std::wstring wide(text.size(), L'\0');
    wide.resize(
        static_cast<size_t>(MultiByteToWideChar(CP_UTF8, 0, text.data(), size, wide.data(), size)));
    std::fflush(file);
    HANDLE console = reinterpret_cast<HANDLE>(_get_osfhandle(_fileno(file)));
    for (size_t at = 0; at < wide.size();) {
        DWORD written = 0;
        DWORD count = static_cast<DWORD>(std::min<size_t>(wide.size() - at, 8192));
        // Both halves of a surrogate pair in one call
        if (at + count < wide.size() && IS_HIGH_SURROGATE(wide[at + count - 1])) --count;
        if (!WriteConsoleW(console, wide.data() + at, count, &written, nullptr) || !written) {
            return false;
        }
        at += written;
    }
    return true;
}

// Where a character that the text ends inside of starts; its size when it ends on a whole one
size_t wholeCharacters(std::string_view text) {
    for (size_t back = 1; back <= std::min<size_t>(3, text.size()); ++back) {
        const auto byte = static_cast<uint8_t>(text[text.size() - back]);
        if ((byte & 0xC0) == 0x80) continue;
        const size_t length = byte >= 0xF0 ? 4 : byte >= 0xE0 ? 3 : byte >= 0xC0 ? 2 : 1;
        return length > back ? text.size() - back : text.size();
    }
    return text.size();
}
#endif

// A script value, freed with its scope
class Value {
public:
    Value(JSContext* context, JSValue value) : context_(context), value_(value) {}
    ~Value() { JS_FreeValue(context_, value_); }
    Value(const Value&) = delete;
    Value& operator=(const Value&) = delete;
    JSValueConst get() const { return value_; }
    Value property(const char* name) const {
        return {context_, JS_GetPropertyStr(context_, value_, name)};
    }

private:
    JSContext* context_;
    JSValue value_;
};

// UTF-16 as UTF-8, half a surrogate pair as U+FFFD (the Encoding Standard's TextEncoder)
std::string utf8FromUtf16(const uint16_t* units, size_t count) {
    std::string out;
    out.reserve(count);
    for (size_t i = 0; i < count; ++i) {
        uint32_t cp = units[i];
        if (cp >= 0xD800 && cp <= 0xDFFF) {
            const bool pair =
                cp <= 0xDBFF && i + 1 < count && units[i + 1] >= 0xDC00 && units[i + 1] <= 0xDFFF;
            cp = pair ? 0x10000 + ((cp - 0xD800) << 10) + (units[++i] - 0xDC00) : 0xFFFD;
        }
        uint8_t bytes[4];
        const size_t n = text::utf8Of(cp, bytes);
        out.append(reinterpret_cast<const char*>(bytes), n);
    }
    return out;
}

// What a decoder finds, as the Encoding Standard's TextDecoder gives it: one U+FFFD an error
struct Utf16Sink {
    std::vector<uint16_t> units;
    bool damaged = false;

    void codePoint(uint32_t cp) {
        if (cp > 0xFFFF) {
            units.push_back(static_cast<uint16_t>(0xD800 + ((cp - 0x10000) >> 10)));
            cp = 0xDC00 + ((cp - 0x10000) & 0x3FF);
        }
        units.push_back(static_cast<uint16_t>(cp));
    }
    void invalid(const uint8_t*, size_t, uint64_t) {
        damaged = true;
        units.push_back(0xFFFD);
    }
};

std::string stringOf(JSContext* context, JSValueConst value) {
    size_t count = 0;
    const uint16_t* units = JS_ToCStringLenUTF16(context, &count, value);
    if (!units) return {};
    std::string out = utf8FromUtf16(units, count);
    JS_FreeCStringUTF16(context, units);
    return out;
}

uint64_t offsetOf(JSContext* context, JSValueConst value) {
    int64_t number = 0;
    if (JS_ToInt64(context, &number, value) < 0 || number < 0) {
        throw std::runtime_error("an offset or a length is a number from 0");
    }
    return static_cast<uint64_t>(number);
}

JSValue bytesValue(JSContext* context, const std::string& bytes) {
    return JS_NewArrayBufferCopy(context, reinterpret_cast<const uint8_t*>(bytes.data()),
                                 bytes.size());
}

JSValue textValue(JSContext* context, const std::string& text) {
    return JS_NewStringLen(context, text.data(), text.size());
}

// A host function: what it throws is thrown to the script
template <JSValue (*Body)(JSContext*, ScriptHost&, JSValueConst*)>
JSValue hostFunction(JSContext* context, JSValueConst, int, JSValueConst* arguments) {
    try {
        auto* host = static_cast<ScriptHost*>(JS_GetContextOpaque(context));
        return Body(context, *host, arguments);
    } catch (const std::exception& e) {
        return JS_ThrowInternalError(context, "%s", e.what());
    }
}

JSValue hostOpenFile(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const std::string reply = host.openFile(stringOf(context, a[0]), JS_ToBool(context, a[1]) > 0);
    return JS_ParseJSON(context, reply.c_str(), reply.size(), "<openFile>");
}

JSValue hostReleaseFile(JSContext* context, ScriptHost& host, JSValueConst* a) {
    host.releaseFile(stringOf(context, a[0]));
    return JS_UNDEFINED;
}

JSValue hostAbsolutePath(JSContext* context, ScriptHost&, JSValueConst* a) {
    const fs::path path = fs::absolute(pathOf(stringOf(context, a[0])));
    return textValue(context, utf8Path(path.lexically_normal()));
}

// The path with its links followed, or null when nothing is there
JSValue hostRealPath(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const fs::path path = pathOf(stringOf(context, a[0]));
    // Outside the allowed folders, whether anything is there isn't told: the path is given back
    // as if it were, and opening it is refused the same way either way
    if (host.guard().reading(path).refusal != FolderGuard::Refusal::None)
        return textValue(context, utf8Path(fs::absolute(path)));
    std::error_code error;
    const fs::path real = fs::canonical(hereOf(path), error);
    return error ? JS_NULL : textValue(context, lent::placeOf(utf8Path(real)));
}

// Whether names that differ only in case are one file in a folder, as its volume says. Outside the
// allowed folders, as the system mostly has it: what a folder there keeps isn't told
JSValue hostCaselessAt(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const fs::path folder = pathOf(stringOf(context, a[0]));
    if (host.guard().reading(folder).refusal != FolderGuard::Refusal::None) {
#ifdef _WIN32
        return JS_NewBool(context, true);
#else
        return JS_NewBool(context, false);
#endif
    }
    return JS_NewBool(context, caselessAt(folder));
}

// Whether a drive letter is a mapped network drive: the mount table's answer, no share is touched
JSValue hostRemoteDrive(JSContext* context, ScriptHost&, JSValueConst* a) {
#ifdef _WIN32
    const fs::path root = pathOf(stringOf(context, a[0]) + ":\\");
    return JS_NewBool(context, GetDriveTypeW(root.c_str()) == DRIVE_REMOTE);
#else
    (void)a;
    return JS_NewBool(context, false);
#endif
}

JSValue hostReadFile(JSContext* context, ScriptHost& host, JSValueConst* a) {
    std::string bytes;
    if (!host.readFile(stringOf(context, a[0]), offsetOf(context, a[1]), offsetOf(context, a[2]),
                       bytes)) {
        return JS_ThrowInternalError(context, "the file can't be read");
    }
    return bytesValue(context, bytes);
}

JSValue hostCommand(JSContext* context, ScriptHost& host, JSValueConst* a) {
    return textValue(context, host.command(stringOf(context, a[0])));
}

std::vector<std::string> stringsOf(JSContext* context, JSValueConst list) {
    std::vector<std::string> strings;
    if (!JS_IsArray(list)) return strings;
    const Value length(context, JS_GetPropertyStr(context, list, "length"));
    uint32_t n = 0;
    JS_ToUint32(context, &n, length.get());
    for (uint32_t i = 0; i < n; ++i) {
        const Value item(context, JS_GetPropertyUint32(context, list, i));
        strings.push_back(stringOf(context, item.get()));
    }
    return strings;
}

// (node, port, offset, length, shown, runCovered)
JSValue hostWindow(JSContext* context, ScriptHost& host, JSValueConst* a) {
    std::string bytes;
    const ScriptHost::Cover cover{stringsOf(context, a[4]), JS_ToBool(context, a[5]) > 0};
    const std::string reply =
        host.window(stringOf(context, a[0]), stringOf(context, a[1]), offsetOf(context, a[2]),
                    offsetOf(context, a[3]), cover, bytes);
    JSValue result = JS_NewObject(context);
    JS_SetPropertyStr(context, result, "reply", textValue(context, reply));
    JS_SetPropertyStr(context, result, "bytes", bytesValue(context, bytes));
    return result;
}

ScriptHost::Stream streamOf(JSContext* context, JSValueConst value) {
    return stringOf(context, value) == "stderr" ? ScriptHost::Stream::Error
                                                : ScriptHost::Stream::Out;
}

JSValue hostWrite(JSContext* context, ScriptHost& host, JSValueConst* a) {
    host.write(streamOf(context, a[0]), stringOf(context, a[1]));
    return JS_UNDEFINED;
}

JSValue hostIsTerminal(JSContext* context, ScriptHost&, JSValueConst* a) {
    return JS_NewBool(context, isTerminal(fileOf(streamOf(context, a[0]))));
}

JSValue hostWriteValue(JSContext* context, ScriptHost& host, JSValueConst* a) {
    return textValue(context, host.writeValue(stringOf(context, a[0]), stringOf(context, a[1]),
                                              {stringsOf(context, a[2])}));
}

JSValue hostCreateOutput(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const std::string reply = host.createOutput(stringOf(context, a[0]), JS_ToBool(context, a[1]));
    return JS_ParseJSON(context, reply.c_str(), reply.size(), "<createOutput>");
}

JSValue hostWriteOutput(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const std::string failure = host.writeOutput(stringOf(context, a[0]), stringOf(context, a[1]));
    return failure.empty() ? JS_NULL : textValue(context, failure);
}

JSValue hostWriteOutputBase64(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const std::string failure =
        host.writeOutputBase64(stringOf(context, a[0]), stringOf(context, a[1]));
    return failure.empty() ? JS_NULL : textValue(context, failure);
}

JSValue hostWriteOutputValue(JSContext* context, ScriptHost& host, JSValueConst* a) {
    return textValue(context,
                     host.writeOutputValue(stringOf(context, a[0]), stringOf(context, a[1]),
                                           stringOf(context, a[2]), {stringsOf(context, a[3])}));
}

JSValue hostFinishOutput(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const std::string reply = host.finishOutput(stringOf(context, a[0]));
    return JS_ParseJSON(context, reply.c_str(), reply.size(), "<finishOutput>");
}

JSValue hostDropOutput(JSContext* context, ScriptHost& host, JSValueConst* a) {
    host.dropOutput(stringOf(context, a[0]));
    return JS_UNDEFINED;
}

JSValue hostScratchFile(JSContext* context, ScriptHost& host, JSValueConst*) {
    const std::string reply = host.scratchFile();
    return JS_ParseJSON(context, reply.c_str(), reply.size(), "<scratchFile>");
}

JSValue hostWriteOutputFile(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const std::string failure =
        host.writeOutputFile(stringOf(context, a[0]), stringOf(context, a[1]));
    return failure.empty() ? JS_NULL : textValue(context, failure);
}

// An environment variable: { value }, { error: "notText" } for one that isn't Unicode, or null when
// it isn't set. A server for an agent has none to give
JSValue hostEnvironment(JSContext* context, ScriptHost& host, JSValueConst* a) {
    if (host.guard().active()) throw std::runtime_error("a server reads no environment variable");
    const std::string name = stringOf(context, a[0]);
    if (name.empty() || name.find_first_of(std::string_view("=\0", 2)) != std::string::npos)
        return JS_NULL;
    Utf16Sink text;
#ifdef _WIN32
    const std::wstring wide = pathOf(name).wstring();
    // With room for the closing zero, so 0 is one that isn't set and 1 an empty one
    std::wstring value(GetEnvironmentVariableW(wide.c_str(), nullptr, 0), L'\0');
    if (value.empty()) return JS_NULL;
    value.resize(
        GetEnvironmentVariableW(wide.c_str(), value.data(), static_cast<DWORD>(value.size())));
    for (size_t i = 0; i < value.size(); ++i) {
        const auto unit = static_cast<uint16_t>(value[i]);
        text.units.push_back(unit);
        if (unit < 0xD800 || unit > 0xDFFF) continue;
        if (unit < 0xDC00 && i + 1 < value.size() && IS_LOW_SURROGATE(value[i + 1]))
            text.units.push_back(static_cast<uint16_t>(value[++i]));
        else
            text.damaged = true;
    }
#else
    const char* value = std::getenv(name.c_str());
    if (!value) return JS_NULL;
    text::Decoder decoder(*text::findEncoding("utf-8"));
    decoder.push(reinterpret_cast<const uint8_t*>(value), std::strlen(value), text);
    decoder.end(text);
#endif
    JSValue found = JS_NewObject(context);
    if (text.damaged)
        JS_SetPropertyStr(context, found, "error", JS_NewString(context, "notText"));
    else
        JS_SetPropertyStr(context, found, "value",
                          JS_NewStringUTF16(context, text.units.data(), text.units.size()));
    return found;
}

// Whether the guard refuses a path: then nothing is told of it
bool outsideFolders(const ScriptHost& host, const fs::path& path) {
    return host.guard().reading(path).refusal != FolderGuard::Refusal::None;
}

// The secrets kept on this computer: a request and its answer as JSON (commands/device-secrets.ts)
JSValue hostDeviceSecrets(JSContext* context, ScriptHost& host, JSValueConst* a) {
    return textValue(context, host.deviceSecrets(stringOf(context, a[0])));
}

// What is at a path: "file", "folder", "other", or null for nothing
JSValue hostFileKind(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const fs::path path = pathOf(stringOf(context, a[0]));
    if (outsideFolders(host, path)) return JS_NULL;
    std::error_code error;
    const fs::file_status status = fs::status(hereOf(path), error);
    switch (status.type()) {
    case fs::file_type::not_found:
        return JS_NULL;
    case fs::file_type::regular:
        return JS_NewString(context, "file");
    case fs::file_type::directory:
        return JS_NewString(context, "folder");
    default:
        return error ? JS_NULL : JS_NewString(context, "other");
    }
}

// A folder's files and folders, by name, each through its link; `link` marks one reached through a
// link or junction, which `**` doesn't walk, so it never goes round a loop. Null when it can't be
// read
JSValue hostListFolder(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const fs::path folder = pathOf(stringOf(context, a[0]));
    if (outsideFolders(host, folder)) return JS_NULL;
    std::error_code error;
    fs::directory_iterator it(hereOf(folder), error);
    if (error) return JS_NULL;
    json entries = json::array();
    for (const fs::directory_iterator end; it != end; it.increment(error)) {
        if (error) return JS_NULL;
        std::error_code kindError;
        const fs::file_type own = it->symlink_status(kindError).type();
        const fs::file_type led = it->status(kindError).type();
        const char* kind = led == fs::file_type::directory ? "folder"
                           : led == fs::file_type::regular ? "file"
                                                           : "other";
        json entry = {{"name", utf8Path(it->path().filename())}, {"kind", kind}};
        if (own != led) entry["link"] = true;
        entries.push_back(std::move(entry));
    }
    const std::string text = entries.dump(-1, ' ', false, json::error_handler_t::replace);
    return JS_ParseJSON(context, text.c_str(), text.size(), "<listFolder>");
}

// One of the program's embedded files as text, or null
JSValue hostResource(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const std::optional<std::string_view> text = host.resource(stringOf(context, a[0]));
    return text ? JS_NewStringLen(context, text->data(), text->size()) : JS_NULL;
}

JSValue hostOpenStdin(JSContext* context, ScriptHost& host, JSValueConst*) {
    const std::string reply = host.openStdin();
    return JS_ParseJSON(context, reply.c_str(), reply.size(), "<openStdin>");
}

JSValue hostSetDeadline(JSContext* context, ScriptHost& host, JSValueConst* a) {
    if (JS_IsNull(a[0]) || JS_IsUndefined(a[0])) {
        host.setDeadline(std::nullopt);
        return JS_UNDEFINED;
    }
    double seconds = 0;
    if (JS_ToFloat64(context, &seconds, a[0]) < 0) return JS_EXCEPTION;
    host.setDeadline(seconds, JS_ToBool(context, a[1]) > 0);
    return JS_UNDEFINED;
}

JSValue hostNextMessage(JSContext* context, ScriptHost& host, JSValueConst*) {
    const std::optional<std::string> message = host.nextMessage();
    return message ? textValue(context, *message) : JS_NULL;
}

JSValue hostListen(JSContext*, ScriptHost& host, JSValueConst* a) {
    host.listen(a[0]);
    return JS_UNDEFINED;
}

// A file's size and when it was last written, to tell that it changed; null for nothing there
JSValue hostFileStamp(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const fs::path given = pathOf(stringOf(context, a[0]));
    if (outsideFolders(host, given)) return JS_NULL;
    const fs::path path = hereOf(given);
    std::error_code error;
    const auto size = fs::file_size(path, error);
    if (error) return JS_NULL;
    const auto written = fs::last_write_time(path, error);
    if (error) return JS_NULL;
    // libc++'s file clock counts in __int128, which to_string doesn't take
    const auto ticks = static_cast<long long>(written.time_since_epoch().count());
    return textValue(context, std::to_string(size) + ":" + std::to_string(ticks));
}

// The texts of the chain library's files, which the desktop app keeps in its data folder
JSValue hostLibraryChains(JSContext* context, ScriptHost&, JSValueConst*) {
    JSValue texts = JS_NewArray(context);
    std::error_code error;
    fs::directory_iterator it(dataFolder() / "bitsmixer" / "library" / "chains", error);
    uint32_t count = 0;
    for (const fs::directory_iterator end; !error && it != end; it.increment(error)) {
        if (it->path().extension() != ".json") continue;
        std::ifstream file(it->path(), std::ios::binary);
        if (!file) continue;
        const std::string text{std::istreambuf_iterator<char>(file),
                               std::istreambuf_iterator<char>()};
        JS_SetPropertyUint32(context, texts, count++, textValue(context, text));
    }
    return texts;
}

std::vector<fs::path> pathsOf(JSContext* context, JSValueConst list) {
    std::vector<fs::path> paths;
    for (const std::string& path : stringsOf(context, list)) paths.push_back(pathOf(path));
    return paths;
}

JSValue hostGuardFolders(JSContext* context, ScriptHost& host, JSValueConst* a) {
    host.guardFolders(pathsOf(context, a[0]), pathsOf(context, a[1]));
    return JS_UNDEFINED;
}

// Whether a file is open in a running BinEye. Nothing is told of one outside the allowed folders
JSValue hostOpenInApp(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const fs::path path = pathOf(stringOf(context, a[0]));
    return JS_NewBool(context, !outsideFolders(host, path) && running::openInBinEye(path));
}

// What Settings, Agents says now
JSValue hostAgentSettings(JSContext* context, ScriptHost&, JSValueConst*) {
    const running::AgentSettings found = running::agentSettings(dataFolder());
    const std::string text = json{{"on", found.on}, {"allowed", found.allowed}}.dump(
        -1, ' ', false, json::error_handler_t::replace);
    return JS_ParseJSON(context, text.c_str(), text.size(), "<agentSettings>");
}

JSValue hostLinkWindows(JSContext* context, ScriptHost& host, JSValueConst* a) {
    host.linkWindows(stringOf(context, a[0]));
    return JS_UNDEFINED;
}

JSValue hostWindows(JSContext* context, ScriptHost& host, JSValueConst* a) {
    double seconds = 0;
    if (JS_ToFloat64(context, &seconds, a[0]) < 0) return JS_EXCEPTION;
    std::vector<std::string> besides;
    if (!JS_IsUndefined(a[1]))
        for (const fs::path& one : pathsOf(context, a[1])) besides.push_back(utf8Path(one));
    const std::string text = json(host.windows(seconds, besides)).dump();
    return JS_ParseJSON(context, text.c_str(), text.size(), "<windows>");
}

const char* outcomeName(running::Answer::Outcome outcome) {
    switch (outcome) {
    case running::Answer::Outcome::Answered:
        return "answered";
    case running::Answer::Outcome::Late:
        return "late";
    case running::Answer::Outcome::Version:
        return "version";
    case running::Answer::Outcome::Closed:
        return "closed";
    case running::Answer::Outcome::Gone:
        break;
    }
    return "gone";
}

// (request, windows, seconds, front)
JSValue hostOpenShared(JSContext* context, ScriptHost& host, JSValueConst* a) {
    const std::string reply =
        host.openShared(stringOf(context, a[0]), JS_ToBool(context, a[1]) > 0);
    return JS_ParseJSON(context, reply.c_str(), reply.size(), "<openShared>");
}

JSValue hostAskWindows(JSContext* context, ScriptHost& host, JSValueConst* a) {
    std::vector<std::string> windows;
    for (const fs::path& one : pathsOf(context, a[1])) windows.push_back(utf8Path(one));
    double seconds = 0;
    if (JS_ToFloat64(context, &seconds, a[2]) < 0) return JS_EXCEPTION;
    json answers = json::array();
    for (const running::Answer& answer :
         host.askWindows(stringOf(context, a[0]), windows, seconds, JS_ToBool(context, a[3]) > 0)) {
        json one{{"window", answer.window}, {"outcome", outcomeName(answer.outcome)}};
        if (!answer.app.empty()) one["app"] = answer.app;
        if (answer.protocol) one["protocol"] = answer.protocol;
        if (answer.outcome == running::Answer::Outcome::Answered)
            one["result"] = json::parse(answer.result, nullptr, false);
        for (const auto& [id, path] : answer.files) one["files"][id] = host.shareFile(path);
        answers.push_back(std::move(one));
    }
    const std::string text = answers.dump(-1, ' ', false, json::error_handler_t::replace);
    return JS_ParseJSON(context, text.c_str(), text.size(), "<askWindows>");
}

JSValue hostNameAgent(JSContext* context, ScriptHost& host, JSValueConst* a) {
    host.links().setName(stringOf(context, a[0]));
    return JS_UNDEFINED;
}

JSValue hostShowAgent(JSContext*, ScriptHost& host, JSValueConst*) {
    host.links().connect();
    return JS_UNDEFINED;
}

JSValue hostAgentStopped(JSContext* context, ScriptHost& host, JSValueConst*) {
    return JS_NewBool(context, host.links().stopped());
}

JSValue hostStartApp(JSContext* context, ScriptHost&, JSValueConst* a) {
    return JS_NewBool(context, startApp(JS_ToBool(context, a[0]) > 0));
}

JSValue hostEncodeUtf8(JSContext* context, ScriptHost&, JSValueConst* a) {
    return bytesValue(context, stringOf(context, a[0]));
}

// (encoding, buffer, offset, length, fatal, keepBom)
JSValue hostDecodeText(JSContext* context, ScriptHost&, JSValueConst* a) {
    const text::Encoding* encoding = text::findEncoding(stringOf(context, a[0]));
    size_t size = 0;
    const uint8_t* buffer = JS_GetArrayBuffer(context, &size, a[1]);
    const uint64_t offset = offsetOf(context, a[2]);
    uint64_t length = offsetOf(context, a[3]);
    // An empty buffer may have no address
    if (!encoding || offset > size || length > size - offset || (!buffer && length)) {
        return JS_ThrowInternalError(context, "decodeText: a known encoding and bytes inside");
    }
    const uint8_t* bytes = length ? buffer + offset : nullptr;
    const bool fatal = JS_ToBool(context, a[4]) != 0;
    if (!JS_ToBool(context, a[5])) {
        uint8_t mark[4];
        const size_t n = text::encodeCodePoint(*encoding, 0xFEFF, mark);
        if (length >= n && std::memcmp(bytes, mark, n) == 0) {
            bytes += n;
            length -= n;
        }
    }
    Utf16Sink sink;
    sink.units.reserve(static_cast<size_t>(length));
    text::Decoder decoder(*encoding);
    decoder.push(bytes, static_cast<size_t>(length), sink);
    decoder.end(sink);
    if (fatal && sink.damaged) return JS_NULL;
    return JS_NewStringUTF16(context, sink.units.data(), sink.units.size());
}

// (buffer, offset, length): the lowercase SHA-256
JSValue hostSha256(JSContext* context, ScriptHost&, JSValueConst* a) {
    size_t size = 0;
    const uint8_t* buffer = JS_GetArrayBuffer(context, &size, a[0]);
    const uint64_t offset = offsetOf(context, a[1]);
    const uint64_t length = offsetOf(context, a[2]);
    // An empty buffer may have no address
    if (offset > size || length > size - offset || (!buffer && length)) {
        return JS_ThrowInternalError(context, "sha256: bytes inside the buffer");
    }
    hash::Digest digest("SHA2-256");
    if (length) digest.update(buffer + offset, static_cast<size_t>(length));
    std::string hex;
    for (const uint8_t byte : digest.final()) {
        hex += "0123456789abcdef"[byte >> 4];
        hex += "0123456789abcdef"[byte & 15];
    }
    return textValue(context, hex);
}

// (buffer, offset, length): random bytes written there
JSValue hostFillRandom(JSContext* context, ScriptHost&, JSValueConst* a) {
    size_t size = 0;
    uint8_t* buffer = JS_GetArrayBuffer(context, &size, a[0]);
    const uint64_t offset = offsetOf(context, a[1]);
    const uint64_t length = offsetOf(context, a[2]);
    if (!buffer || offset > size || length > size - offset) {
        return JS_ThrowInternalError(context, "fillRandom: bytes inside the buffer");
    }
    const std::string bytes = secrets::randomBytes(static_cast<size_t>(length));
    std::copy(bytes.begin(), bytes.end(), buffer + offset);
    return JS_UNDEFINED;
}

// What stdin has now, at least a byte, or 0 at its end. Not fread, which waits for the whole block:
// a client sends a message and waits for its answer
size_t readSome(char* buffer, size_t size) {
#ifdef _WIN32
    DWORD n = 0;
    const DWORD most = static_cast<DWORD>(std::min<size_t>(size, 1u << 30));
    if (!ReadFile(GetStdHandle(STD_INPUT_HANDLE), buffer, most, &n, nullptr)) return 0;
    return n;
#else
    for (;;) {
        const ssize_t n = ::read(STDIN_FILENO, buffer, size);
        if (n >= 0) return static_cast<size_t>(n);
        if (errno != EINTR) return 0;
    }
#endif
}

// Why a file that is there can't be opened, in the links' words (links/rules.ts, OpenFailure)
const char* openFailure(int error) {
#ifdef _WIN32
    if (error == ERROR_SHARING_VIOLATION || error == ERROR_LOCK_VIOLATION) return "locked";
    if (error == ERROR_VIRUS_INFECTED) return "virus";
#else
    if (error == ENOENT) return "missing";
#endif
    return "denied";
}

// The pending exception, with its stack
std::string takeException(JSContext* context) {
    const Value error(context, JS_GetException(context));
    std::string text = stringOf(context, error.get());
    const Value stack = error.property("stack");
    if (JS_IsString(stack.get())) text += "\n" + stringOf(context, stack.get());
    return text;
}

} // namespace

ScriptHost::ScriptHost() {
    runtime_ = JS_NewRuntime();
    context_ = runtime_ ? JS_NewContext(runtime_) : nullptr;
    if (!context_) throw std::bad_alloc();
    JS_SetMaxStackSize(runtime_, kScriptStack);
    JS_SetContextOpaque(context_, this);
    JS_SetInterruptHandler(runtime_, &ScriptHost::interrupt, this);

    const Value global(context_, JS_GetGlobalObject(context_));
    JSValue host = JS_NewObject(context_);
#ifdef _WIN32
    const char* platform = "windows";
#else
    const char* platform = "posix";
#endif
    JS_SetPropertyStr(context_, host, "platform", JS_NewString(context_, platform));
    const auto add = [&](const char* name, JSCFunction* function, int arguments) {
        JS_SetPropertyStr(context_, host, name,
                          JS_NewCFunction(context_, function, name, arguments));
    };
    add("openFile", hostFunction<hostOpenFile>, 2);
    add("openShared", hostFunction<hostOpenShared>, 2);
    add("releaseFile", hostFunction<hostReleaseFile>, 1);
    add("absolutePath", hostFunction<hostAbsolutePath>, 1);
    add("realPath", hostFunction<hostRealPath>, 1);
    add("caselessAt", hostFunction<hostCaselessAt>, 1);
    add("remoteDrive", hostFunction<hostRemoteDrive>, 1);
    add("readFile", hostFunction<hostReadFile>, 3);
    add("command", hostFunction<hostCommand>, 1);
    add("window", hostFunction<hostWindow>, 6);
    add("write", hostFunction<hostWrite>, 2);
    add("isTerminal", hostFunction<hostIsTerminal>, 1);
    add("writeValue", hostFunction<hostWriteValue>, 3);
    add("openStdin", hostFunction<hostOpenStdin>, 0);
    add("createOutput", hostFunction<hostCreateOutput>, 2);
    add("writeOutput", hostFunction<hostWriteOutput>, 2);
    add("writeOutputBase64", hostFunction<hostWriteOutputBase64>, 2);
    add("writeOutputValue", hostFunction<hostWriteOutputValue>, 4);
    add("finishOutput", hostFunction<hostFinishOutput>, 1);
    add("dropOutput", hostFunction<hostDropOutput>, 1);
    add("scratchFile", hostFunction<hostScratchFile>, 0);
    add("writeOutputFile", hostFunction<hostWriteOutputFile>, 2);
    add("environment", hostFunction<hostEnvironment>, 1);
    add("deviceSecrets", hostFunction<hostDeviceSecrets>, 1);
    add("fileKind", hostFunction<hostFileKind>, 1);
    add("listFolder", hostFunction<hostListFolder>, 1);
    add("resource", hostFunction<hostResource>, 1);
    add("setDeadline", hostFunction<hostSetDeadline>, 2);
    add("nextMessage", hostFunction<hostNextMessage>, 0);
    add("listen", hostFunction<hostListen>, 1);
    add("fileStamp", hostFunction<hostFileStamp>, 1);
    add("libraryChains", hostFunction<hostLibraryChains>, 0);
    add("guardFolders", hostFunction<hostGuardFolders>, 2);
    add("openInApp", hostFunction<hostOpenInApp>, 1);
    add("agentSettings", hostFunction<hostAgentSettings>, 0);
    add("linkWindows", hostFunction<hostLinkWindows>, 1);
    add("windows", hostFunction<hostWindows>, 2);
    add("askWindows", hostFunction<hostAskWindows>, 4);
    add("nameAgent", hostFunction<hostNameAgent>, 1);
    add("showAgent", hostFunction<hostShowAgent>, 0);
    add("agentStopped", hostFunction<hostAgentStopped>, 0);
    add("startApp", hostFunction<hostStartApp>, 1);
    add("encodeUtf8", hostFunction<hostEncodeUtf8>, 1);
    add("decodeText", hostFunction<hostDecodeText>, 6);
    add("sha256", hostFunction<hostSha256>, 3);
    add("fillRandom", hostFunction<hostFillRandom>, 3);
    JS_SetPropertyStr(context_, global.get(), "bineyeHost", host);
}

ScriptHost::~ScriptHost() {
    links_.reset();
    // Blocked in a read of stdin: the process's end ends it
    if (reader_.joinable()) reader_.detach();
    JS_FreeValue(context_, listener_);
    outputs_.clear();
    session_.reset();
    JS_FreeContext(context_);
    JS_FreeRuntime(runtime_);
}

void ScriptHost::load(std::string_view script) {
    // QuickJS reads up to a closing zero
    const std::string source(script);
    const Value result(
        context_, JS_Eval(context_, source.c_str(), source.size(), "cli.js", JS_EVAL_TYPE_GLOBAL));
    if (JS_IsException(result.get())) throw std::runtime_error(takeException(context_));
}

int ScriptHost::run(const std::string& entry, const std::vector<std::string>& arguments) {
    // The bundle's name is a `var` of the script (scripts/cli/build-script.mjs)
    const Value global(context_, JS_GetGlobalObject(context_));
    const Value bundle = global.property("bineyeCli");
    const Value function = bundle.property(entry.c_str());
    const Value list(context_, JS_NewArray(context_));
    for (uint32_t i = 0; i < arguments.size(); ++i) {
        JS_SetPropertyUint32(context_, list.get(), i, textValue(context_, arguments[i]));
    }
    JSValueConst given[] = {list.get()};
    JSValue current = JS_Call(context_, function.get(), bundle.get(), 1, given);
    for (;;) {
        const Value promise(context_, current);
        const bool thrown = JS_IsException(promise.get());
        JSContext* at = nullptr;
        int job = 1;
        while (!thrown && (job = JS_ExecutePendingJob(runtime_, &at)) > 0) {
        }
        if (!thrown && job == 0) return settle(promise.get());
        const std::string error = takeException(context_);
        if (!pastDeadline()) throw std::runtime_error(error);
        // The script was stopped while it computed: what it says of that is its own to choose
        scriptKnows_ = true;
        // What waited on the stopped computation fails with it, past every catch and finally
        while ((job = JS_ExecutePendingJob(runtime_, &at)) != 0) {
            if (job < 0) JS_FreeValue(context_, JS_GetException(context_));
        }
        const Value stopped = bundle.property("outOfTime");
        current = JS_Call(context_, stopped.get(), bundle.get(), 0, nullptr);
        if (JS_IsException(current)) throw std::runtime_error(takeException(context_));
        // A number ends the program; a promise is the script going on, as a server does
        if (!JS_IsPromise(current)) {
            int32_t exitCode = 1;
            JS_ToInt32(context_, &exitCode, current);
            JS_FreeValue(context_, current);
            return exitCode;
        }
    }
}

// What the bundle's promise gave, once nothing is left to run
int ScriptHost::settle(JSValueConst promise) {
    const Value settled(context_, JS_PromiseResult(context_, promise));
    switch (JS_PromiseState(context_, promise)) {
    case JS_PROMISE_FULFILLED:
        break;
    case JS_PROMISE_REJECTED: {
        std::string message = stringOf(context_, settled.get());
        const Value stack = settled.property("stack");
        if (JS_IsString(stack.get())) message += "\n" + stringOf(context_, stack.get());
        throw std::runtime_error(message);
    }
    default:
        throw std::runtime_error("the script waits for something that never comes");
    }
    int32_t code = 1;
    JS_ToInt32(context_, &code, settled.get());
    return code;
}

bitsmixer::Session& ScriptHost::session() {
    if (!session_) {
        session_ = std::make_unique<bitsmixer::Session>(bitsmixer::SessionConfig{});
        session_->setListener([this] {
            {
                std::lock_guard<std::mutex> lock(wakeMutex_);
                woken_ = true;
            }
            wakeSignal_.notify_one();
        });
    }
    return *session_;
}

// A file the engine reads until the program lets go of it: chunks of it the engine keeps, in the
// values it worked out, would keep the file open as long as they're kept
class ReleasableFile : public bineye::ChunkSource {
public:
    explicit ReleasableFile(std::shared_ptr<const FileSource> file)
        : file_(std::move(file)), size_(file_->size()) {}
    uint64_t size() const override { return size_; }
    bool readAt(uint64_t offset, uint8_t* dst, size_t n) const override {
        std::lock_guard<std::mutex> lock(mutex_);
        return file_ && file_->readAt(offset, dst, n);
    }
    bool stillReadable() const override {
        std::lock_guard<std::mutex> lock(mutex_);
        return file_ && file_->stillReadable();
    }
    bool open() const override {
        std::lock_guard<std::mutex> lock(mutex_);
        return file_ != nullptr;
    }
    void release() {
        std::lock_guard<std::mutex> lock(mutex_);
        file_.reset();
    }

private:
    mutable std::mutex mutex_;
    std::shared_ptr<const FileSource> file_;
    uint64_t size_;
};

// A refused path's reply: why, and nothing of where it leads
static std::string refusedReply(const FolderGuard::Verdict& verdict) {
    json reply{{"error", refusalName(verdict.refusal)}};
    if (!verdict.drive.empty()) reply["drive"] = verdict.drive;
    if (!verdict.allowed.empty()) reply["allowed"] = verdict.allowed;
    // Whether it's still there can't be told in a sandbox, which it was only taken from
    if (verdict.gone) reply[lent::inSandbox() ? "unseen" : "gone"] = true;
    if (verdict.unknown) reply["unknown"] = true;
    return reply.dump();
}

std::string ScriptHost::openFile(const std::string& path, bool releasable) {
    // Before anything is told of it, even whether it is there
    if (const auto verdict = guard_.reading(pathOf(path));
        verdict.refusal != FolderGuard::Refusal::None) {
        return refusedReply(verdict);
    }
    return openedFile(path, releasable, false);
}

std::string ScriptHost::shareFile(const std::string& path) {
    auto& name = shareNames_[path];
    if (name.empty()) {
        name = "shared-" + std::to_string(shareNames_.size());
        sharePaths_[name] = path;
    }
    return name;
}

std::string ScriptHost::openShared(const std::string& name, bool releasable) {
    const auto path = sharePaths_.find(name);
    if (path == sharePaths_.end()) return R"({"error":"missing"})";
    return openedFile(path->second, releasable, true);
}

std::string ScriptHost::openedFile(const std::string& path, bool releasable, bool shared) {
    std::error_code error;
    const fs::file_status status = fs::status(hereOf(pathOf(path)), error);
    if (status.type() == fs::file_type::not_found) return R"({"error":"missing"})";
    // Its folder may not be read, so what it is can't be told
    if (status.type() == fs::file_type::none || status.type() == fs::file_type::unknown) {
        return R"({"error":"denied"})";
    }
    // A pipe or a device could block the open
    if (status.type() != fs::file_type::regular) return R"({"error":"notRegular"})";
    const plat::File opened = plat::openFile(lent::openable(path), plat::OpenMode::Read);
    if (!opened.ok()) return json{{"error", openFailure(opened.error)}}.dump();
    // What was opened, which a link changed since the check above may have moved
    if (const auto verdict =
            shared ? FolderGuard::Verdict{} : guard_.opened(opened.handle, pathOf(path));
        verdict.refusal != FolderGuard::Refusal::None) {
        plat::File own = opened;
        plat::closeFile(own);
        return refusedReply(verdict);
    }
    return addFile(FileSource::adopt(opened), releasable);
}

std::string ScriptHost::addFile(const std::shared_ptr<const FileSource>& file, bool releasable) {
    // Never one a released file had: the engine may still name it in a value it keeps
    const std::string id = "file-" + std::to_string(nextFile_++);
    files_[id] = file;
    if (releasable) releasable_[id] = std::make_shared<ReleasableFile>(file);
    return json{{"file", id}, {"size", file->size()}}.dump();
}

void ScriptHost::releaseFile(const std::string& id) {
    const auto found = releasable_.find(id);
    if (found != releasable_.end()) {
        found->second->release();
        releasable_.erase(found);
    }
    files_.erase(id);
    writable_.erase(id);
    if (shared_.erase(id) && session_) session_->removeFile(id);
}

// All of stdin in a temporary file, gone with the program: the engine reads a file from any offset,
// and its size is known
std::string ScriptHost::openStdin() {
    const std::string name =
        "bineye-stdin-" +
        std::to_string(std::chrono::system_clock::now().time_since_epoch().count());
    plat::File spool = plat::openFile(utf8Path(pathOf(plat::tempDir()) / name),
                                      plat::OpenMode::CreateTempDeleteOnClose);
    if (!spool.ok()) return R"({"error":"noSpace"})";
    std::vector<uint8_t> block(kStdinBlock);
    for (size_t n = 0; (n = std::fread(block.data(), 1, block.size(), stdin)) > 0;) {
        if (!plat::writeAt(spool, spool.size, block.data(), n)) {
            plat::closeFile(spool);
            return R"({"error":"noSpace"})";
        }
        spool.size += n;
    }
    if (std::ferror(stdin)) {
        plat::closeFile(spool);
        return R"({"error":"denied"})";
    }
    return addFile(FileSource::adopt(spool));
}

void ScriptHost::write(Stream stream, std::string_view text) {
    if (stream == Stream::Out && outputFailed_) return;
    FILE* file = fileOf(stream);
    // Where both go to one place, a note comes after what it's about
    if (stream == Stream::Error) std::fflush(stdout);
#ifdef _WIN32
    bool written = true;
    if (!isTerminal(file)) {
        written = std::fwrite(text.data(), 1, text.size(), file) == text.size();
    } else if (stream == Stream::Error) {
        written = writeConsole(file, text);
    } else {
        // A value comes in windows, which may end inside a character
        const std::string joined = std::exchange(halfCharacter_, {}).append(text);
        const size_t whole = wholeCharacters(joined);
        halfCharacter_ = joined.substr(whole);
        written = writeConsole(file, std::string_view(joined).substr(0, whole));
    }
#else
    const bool written = std::fwrite(text.data(), 1, text.size(), file) == text.size();
#endif
    if (!written && stream == Stream::Out) outputFailed_ = true;
}

bool ScriptHost::flushOutput() {
#ifdef _WIN32
    if (!halfCharacter_.empty() && !writeConsole(stdout, std::exchange(halfCharacter_, {}))) {
        outputFailed_ = true;
    }
#endif
    if (std::fflush(stdout) != 0) outputFailed_ = true;
    return !outputFailed_;
}

std::string ScriptHost::eachWindow(const std::string& node, const std::string& port,
                                   const Cover& cover,
                                   const std::function<bool(std::string_view)>& sink) {
    for (uint64_t offset = 0;;) {
        std::string bytes;
        const std::string reply = window(node, port, offset, kMaxWindow, cover, bytes);
        const bool more = sink(bytes);
        offset += bytes.size();
        if (bytes.empty() || !more) return reply;
        const auto size = json::parse(reply).value("size", int64_t{-1});
        if (size >= 0 && offset >= static_cast<uint64_t>(size)) return reply;
    }
}

// The value's bytes to stdout; the reply of the last window, which says why when it isn't a value
std::string ScriptHost::writeValue(const std::string& node, const std::string& port,
                                   const Cover& cover) {
    return eachWindow(node, port, cover, [this](std::string_view bytes) {
        write(Stream::Out, bytes);
        return !outputFailed_;
    });
}

// A failure as the script reads it: its name, and for one of no name the system's code after it
static std::string failureText(const OutputFile& file, OutputFile::Failure failure) {
    if (failure == OutputFile::Failure::Failed)
        return std::string(failureName(failure)) + ":" + std::to_string(file.code());
    return failureName(failure);
}

// A file that is open in a running BinEye is never written over
static constexpr const char* kOpenInApp = R"({"error":"openInApp"})";

std::string ScriptHost::createOutput(const std::string& path, bool replace) {
    if (const auto verdict = guard_.writing(pathOf(path));
        verdict.refusal != FolderGuard::Refusal::None) {
        return refusedReply(verdict);
    }
    if (running::openInBinEye(pathOf(path))) return kOpenInApp;
    auto output = std::make_unique<Output>();
    output->path = pathOf(path);
    OutputFile& file = output->file;
    OutputFile::PlaceCheck allowed;
    if (guard_.active()) {
        allowed = [this](intptr_t handle, const std::string& at) {
            refused_ = guard_.writingAt(handle, pathOf(lent::placeOf(at)));
            return refused_.refusal == FolderGuard::Refusal::None;
        };
    }
    const OutputFile::Failure failure =
        file.open(lent::openable(path), replace, std::move(allowed));
    if (failure == OutputFile::Failure::Refused) return refusedReply(refused_);
    if (failure != OutputFile::Failure::None)
        return json{{"error", failureText(file, failure)}}.dump();
    const std::string id = "output-" + std::to_string(nextOutput_++);
    outputs_[id] = std::move(output);
    return json{{"output", id}}.dump();
}

OutputFile& ScriptHost::outputOf(const std::string& id) {
    const auto found = outputs_.find(id);
    if (found == outputs_.end()) throw std::runtime_error("no such output file: " + id);
    return found->second->file;
}

std::string ScriptHost::writeOutput(const std::string& id, std::string_view bytes) {
    OutputFile& file = outputOf(id);
    const OutputFile::Failure failure = file.write(bytes);
    return failure == OutputFile::Failure::None ? std::string() : failureText(file, failure);
}

std::string ScriptHost::writeOutputBase64(const std::string& id, std::string_view text) {
    static constexpr std::string_view kDigits =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    while (!text.empty() && text.back() == '=') text.remove_suffix(1);
    std::array<uint8_t, 256> values;
    values.fill(0xff);
    for (size_t i = 0; i < kDigits.size(); ++i)
        values[static_cast<uint8_t>(kDigits[i])] = static_cast<uint8_t>(i);
    std::string bytes;
    bytes.reserve(text.size() / 4 * 3 + 2);
    uint32_t held = 0;
    int bits = 0;
    for (const char c : text) {
        const uint8_t value = values[static_cast<uint8_t>(c)];
        if (value == 0xff) throw std::runtime_error("not base64");
        held = held << 6 | value;
        bits += 6;
        if (bits < 8) continue;
        bits -= 8;
        bytes += static_cast<char>(held >> bits & 0xff);
    }
    return writeOutput(id, bytes);
}

// The value's bytes into the file: the reply of its last window, with `failure` when the file
// couldn't take them
std::string ScriptHost::writeOutputValue(const std::string& id, const std::string& node,
                                         const std::string& port, const Cover& cover) {
    OutputFile& file = outputOf(id);
    OutputFile::Failure failure = OutputFile::Failure::None;
    const std::string reply = eachWindow(node, port, cover, [&](std::string_view bytes) {
        failure = file.write(bytes);
        return failure == OutputFile::Failure::None;
    });
    if (failure == OutputFile::Failure::None) return reply;
    json said = json::parse(reply);
    said["failure"] = failureText(file, failure);
    return said.dump(-1, ' ', false, json::error_handler_t::replace);
}

std::string ScriptHost::finishOutput(const std::string& id) {
    OutputFile& file = outputOf(id);
    // Opened in BinEye meanwhile, it would be changed behind the app's back
    if (running::openInBinEye(outputs_.at(id)->path)) {
        outputs_.erase(id);
        return kOpenInApp;
    }
    const OutputFile::Failure failure = file.finish();
    const uint64_t size = file.size();
    const std::string text = failureText(file, failure);
    outputs_.erase(id);
    if (failure == OutputFile::Failure::Refused) return refusedReply(refused_);
    if (failure != OutputFile::Failure::None) return json{{"error", text}}.dump();
    return json{{"size", size}}.dump();
}

void ScriptHost::dropOutput(const std::string& id) {
    outputs_.erase(id);
}

std::string ScriptHost::scratchFile() {
    const std::string name =
        "bineye-scratch-" +
        std::to_string(std::chrono::system_clock::now().time_since_epoch().count());
    plat::File file = plat::openFile(utf8Path(pathOf(plat::tempDir()) / name),
                                     plat::OpenMode::CreateTempDeleteOnClose);
    if (!file.ok()) return R"({"error":"noSpace"})";
    const std::string reply = addFile(FileSource::adopt(file));
    writable_.insert(json::parse(reply).at("file").get<std::string>());
    return reply;
}

// The scratch file's bytes as the engine left them: its length now, not the one it was opened at
std::string ScriptHost::writeOutputFile(const std::string& id, const std::string& file) {
    OutputFile& out = outputOf(id);
    const auto found = files_.find(file);
    if (found == files_.end() || !writable_.count(file))
        throw std::runtime_error("no such scratch file: " + file);
    const plat::File& from = found->second->file();
    const uint64_t size = plat::fileLength(from);
    std::vector<uint8_t> block(kStdinBlock);
    for (uint64_t at = 0; at < size;) {
        const auto n = static_cast<size_t>(std::min<uint64_t>(block.size(), size - at));
        if (!plat::readAt(from, at, block.data(), n)) return "failed:0";
        const OutputFile::Failure failure =
            out.write(std::string_view(reinterpret_cast<const char*>(block.data()), n));
        if (failure != OutputFile::Failure::None) return failureText(out, failure);
        at += n;
    }
    return {};
}

std::string ScriptHost::deviceSecrets(std::string_view request) const {
    if (guard_.active() || !deviceSecrets_)
        throw std::runtime_error("a server has no way to this computer's secrets");
    return deviceSecrets_(request);
}

void ScriptHost::guardFolders(std::vector<fs::path> read, std::vector<fs::path> write) {
    if (guard_.active()) throw std::runtime_error("the folders are guarded already");
    guard_.allow(std::move(read), std::move(write));
}

void ScriptHost::setDeadline(std::optional<double> seconds, bool waitsOnly) {
    // Longer than the clock can count is no deadline
    constexpr double kLongest = 1e9;
    if (!seconds) {
        deadline_.reset();
        scriptKnows_ = false;
        return;
    }
    if (*seconds >= kLongest) return;
    scriptKnows_ = waitsOnly;
    deadline_ =
        std::chrono::steady_clock::now() + std::chrono::duration_cast<std::chrono::nanoseconds>(
                                               std::chrono::duration<double>(*seconds));
}

void ScriptHost::startReading() {
    if (reader_.joinable()) return;
    reader_ = std::thread([this] {
        std::string line;
        std::vector<char> block(kStdinBlock);
        for (size_t n = 0; (n = readSome(block.data(), block.size())) > 0;) {
            std::vector<std::string> lines;
            for (size_t i = 0; i < n; ++i) {
                if (block[i] != '\n') {
                    line.push_back(block[i]);
                    continue;
                }
                if (!line.empty() && line.back() == '\r') line.pop_back();
                if (!line.empty()) lines.push_back(std::exchange(line, {}));
            }
            if (lines.empty()) continue;
            {
                std::lock_guard<std::mutex> lock(wakeMutex_);
                for (auto& one : lines) messages_.push_back(std::move(one));
            }
            wakeSignal_.notify_all();
        }
        {
            std::lock_guard<std::mutex> lock(wakeMutex_);
            if (!line.empty()) messages_.push_back(std::move(line));
            inputEnded_ = true;
        }
        wakeSignal_.notify_all();
    });
}

std::optional<std::string> ScriptHost::nextMessage() {
    flushOutput();
    startReading();
    std::unique_lock<std::mutex> lock(wakeMutex_);
    wakeSignal_.wait(lock, [this] { return !messages_.empty() || inputEnded_; });
    if (messages_.empty() || clientGone_) return std::nullopt;
    std::string message = std::move(messages_.front());
    messages_.pop_front();
    if (heard_ > 0) --heard_;
    return message;
}

void ScriptHost::listen(JSValueConst function) {
    JS_FreeValue(context_, listener_);
    listener_ = JS_DupValue(context_, function);
}

bool ScriptHost::heardStop() {
    std::deque<std::string> heard;
    {
        std::lock_guard<std::mutex> lock(wakeMutex_);
        const auto from = messages_.begin() + static_cast<std::ptrdiff_t>(heard_);
        heard.assign(std::make_move_iterator(from), std::make_move_iterator(messages_.end()));
        messages_.erase(from, messages_.end());
    }
    bool stop = false;
    std::deque<std::string> kept;
    for (std::string& message : heard) {
        JSValue text = textValue(context_, message);
        const Value said(context_, JS_Call(context_, listener_, JS_UNDEFINED, 1, &text));
        JS_FreeValue(context_, text);
        if (JS_IsException(said.get())) {
            JS_FreeValue(context_, JS_GetException(context_));
            kept.push_back(std::move(message));
            continue;
        }
        const std::string answer = stringOf(context_, said.get());
        if (answer == "stop") stop = true;
        if (answer == "later") kept.push_back(std::move(message));
    }
    // What it answered at once goes out now: the call under way may still take long
    flushOutput();
    // Before any that came meanwhile, which it has yet to hear
    std::lock_guard<std::mutex> lock(wakeMutex_);
    messages_.insert(messages_.begin() + static_cast<std::ptrdiff_t>(heard_),
                     std::make_move_iterator(kept.begin()), std::make_move_iterator(kept.end()));
    heard_ += kept.size();
    return stop;
}

void ScriptHost::linkWindows(const std::string& version) {
    links_ = std::make_unique<running::Links>(dataFolder(), version, [this] {
        userStopped_ = true;
        // Under the lock: between a wait's look and its sleep nothing may be missed
        {
            const std::lock_guard<std::mutex> lock(wakeMutex_);
        }
        wakeSignal_.notify_all();
    });
}

running::Links& ScriptHost::links() {
    if (!links_) throw std::runtime_error("no windows are linked");
    return *links_;
}

void ScriptHost::endWaits() {
    deadline_ = std::chrono::steady_clock::now();
    scriptKnows_ = true;
}

bool ScriptHost::givenUp() {
    if (pastDeadline()) {
        scriptKnows_ = true;
        return true;
    }
    bool heard = false;
    {
        const std::lock_guard<std::mutex> lock(wakeMutex_);
        heard = messages_.size() > heard_;
        if (inputEnded_ && !heard) clientGone_ = true;
    }
    if (!clientGone_ && !(heard && heardStop())) return false;
    endWaits();
    return true;
}

std::vector<std::string> ScriptHost::windows(double seconds,
                                             const std::vector<std::string>& besides) {
    const auto until = std::chrono::steady_clock::now() +
                       std::chrono::milliseconds(static_cast<int64_t>(seconds * 1000));
    for (;;) {
        std::vector<std::string> ids = links().windows();
        const bool another = std::any_of(ids.begin(), ids.end(), [&](const std::string& id) {
            return std::find(besides.begin(), besides.end(), id) == besides.end();
        });
        if (another || std::chrono::steady_clock::now() >= until || givenUp()) return ids;
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
}

std::vector<running::Answer> ScriptHost::askWindows(const std::string& request,
                                                    const std::vector<std::string>& windows,
                                                    double seconds, bool front) {
    return links().ask(
        windows, request, std::chrono::milliseconds(static_cast<int64_t>(seconds * 1000)),
        [this] { return givenUp(); }, front);
}

bool ScriptHost::pastDeadline() const {
    // Only a call has a deadline, and only a call is stopped
    if (deadline_ && userStopped_) return true;
    return deadline_ && std::chrono::steady_clock::now() >= *deadline_;
}

// QuickJS asks now and then whether a script that computes should go on
int ScriptHost::interrupt(JSRuntime*, void* host) {
    const auto* its = static_cast<const ScriptHost*>(host);
    // A call under way has a deadline; between calls the server answers what came before the end
    const bool gone = its->inputEnded_ && its->deadline_.has_value() &&
                      JS_IsFunction(its->context_, its->listener_);
    if (gone && !its->scriptKnows_) its->clientGone_ = true;
    return !its->scriptKnows_ && (its->pastDeadline() || gone);
}

bool ScriptHost::readFile(const std::string& id, uint64_t offset, uint64_t length,
                          std::string& bytes) {
    const auto found = files_.find(id);
    if (found == files_.end() || offset > found->second->size()) return false;
    const FileSource& file = *found->second;
    bytes.resize(static_cast<size_t>(std::min(length, file.size() - offset)));
    return file.readAt(offset, reinterpret_cast<uint8_t*>(bytes.data()), bytes.size());
}

std::string ScriptHost::command(const std::string& text) {
    json reply;
    try {
        bitsmixer::Session& engine = session();
        for (const auto& [id, file] : files_) {
            // Nothing the program opens changes hands: an id and a size name a file for one run
            if (!shared_.contains(id)) {
                const std::string stamp = id + ":" + std::to_string(file->size());
                const auto releasable = releasable_.find(id);
                if (releasable != releasable_.end()) {
                    engine.addFile(
                        id, std::shared_ptr<const bineye::ChunkSource>(releasable->second), stamp);
                } else {
                    engine.addFile(id, file, stamp, writable_.count(id) > 0);
                }
                shared_.insert(id);
            }
        }
        const json cmd = json::parse(text);
        // An agent has no password of a document, and gets none of the values it opens
        if (guard_.active() && cmd.value("cmd", "").starts_with("secrets"))
            throw std::runtime_error("a server opens no secrets");
        reply = engine.command(cmd);
        reply["ok"] = true;
    } catch (const std::exception&) {
        reply = bitsmixer::caughtErrorReply();
    }
    return reply.dump(-1, ' ', false, json::error_handler_t::replace);
}

std::string ScriptHost::window(const std::string& node, const std::string& port, uint64_t offset,
                               uint64_t length, const Cover& cover, std::string& bytes) {
    bitsmixer::Session& engine = session();
    bitsmixer::Request request;
    request.node = node;
    request.port = port;
    request.offset = offset;
    request.length = length >= kAllTheRest ? UINT64_MAX : std::min(length, kMaxWindow);
    if (!guard_.active()) request.shown = cover.shown;
    request.runCovered = cover.runCovered;
    const uint64_t id = nextRequest_++;
    json reply;
    try {
        engine.request(id, request, id);
        for (bool done = false; !done;) {
            {
                std::unique_lock<std::mutex> lock(wakeMutex_);
                // A message the listener has yet to hear wakes it too
                const bool listening = JS_IsFunction(context_, listener_);
                // So does stdin's end during a call: the client is gone, nothing waits for the
                // answer
                const bool inCall = listening && deadline_.has_value();
                const auto woken = [&] {
                    return woken_ || (listening && messages_.size() > heard_) ||
                           (inCall && (inputEnded_ || userStopped_));
                };
                bool stop = false;
                if (!deadline_) {
                    wakeSignal_.wait(lock, woken);
                } else if (!wakeSignal_.wait_until(lock, *deadline_, woken)) {
                    stop = true;
                }
                if (inCall && userStopped_) stop = true;
                if (!stop && !woken_) {
                    const bool gone = inCall && inputEnded_ && messages_.size() <= heard_;
                    if (gone) clientGone_ = true;
                    lock.unlock();
                    if (!gone && !heardStop()) continue;
                    // Stopped by the script: every wait of the call ends now, as at a deadline
                    deadline_ = std::chrono::steady_clock::now();
                    stop = true;
                    lock.lock();
                }
                if (stop) {
                    lock.unlock();
                    engine.cancel(id);
                    scriptKnows_ = true;
                    reply = json{{"ok", true}, {"outcome", "outOfTime"}};
                    break;
                }
                woken_ = false;
            }
            // Asked before the answers are taken: one that comes in between wakes us again
            const bool idle = engine.evaluator().idle();
            for (bitsmixer::Completion& c : engine.takeCompletions()) {
                if (c.rid != id) continue;
                done = true;
                reply = bitsmixer::completionReply(c, kMaxWindow);
                if (c.outcome != bitsmixer::Ticket::Outcome::Value) break;
                bytes.resize(reply["length"].get<size_t>());
                try {
                    c.window.read(0, bytes.size(), reinterpret_cast<uint8_t*>(bytes.data()));
                } catch (const std::exception&) {
                    bytes.clear();
                    reply = bitsmixer::failedWindowReply(reply);
                }
            }
            if (!done && idle) {
                // Nothing runs and nothing can: it waits for an input that only a page gives
                engine.cancel(id);
                done = true;
                reply = json{{"ok", true}, {"outcome", "waiting"}, {"state", "waiting"}};
            }
        }
    } catch (const std::exception&) {
        reply = bitsmixer::caughtErrorReply();
    }
    return reply.dump(-1, ' ', false, json::error_handler_t::replace);
}

} // namespace bineye::headless

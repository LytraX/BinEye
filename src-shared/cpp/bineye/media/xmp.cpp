// Parse media's XMP reader (task 145): the common names from an XMP packet (XMP part 1's RDF
// forms: a property as an attribute of rdf:Description or as its child element, its value a text
// or an rdf:Alt, rdf:Seq or rdf:Bag of rdf:li). The packet itself goes to the record whole, for
// Parse XML; nothing else of it is read here. Namespaces are matched by their URI, never by their
// prefix. Bounded: a packet of at most kMaxXmp bytes, elements nested at most 256 deep.
#include "media/internal.h"

#include <algorithm>

namespace bineye::media {
namespace {

const char* kRdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const char* kXml = "http://www.w3.org/XML/1998/namespace";

struct Common {
    const char* uri;
    const char* local;
    const char* name;
    bool number;
};

const Common kCommon[] = {
    {"http://ns.adobe.com/tiff/1.0/", "Make", "make", false},
    {"http://ns.adobe.com/tiff/1.0/", "Model", "model", false},
    {"http://ns.adobe.com/tiff/1.0/", "Software", "software", false},
    {"http://ns.adobe.com/tiff/1.0/", "DateTime", "dateTime", false},
    {"http://ns.adobe.com/tiff/1.0/", "Artist", "artist", false},
    {"http://ns.adobe.com/tiff/1.0/", "Copyright", "copyright", false},
    {"http://ns.adobe.com/tiff/1.0/", "ImageDescription", "description", false},
    {"http://ns.adobe.com/tiff/1.0/", "Orientation", "orientation", true},
    {"http://ns.adobe.com/xap/1.0/", "CreatorTool", "software", false},
    {"http://ns.adobe.com/xap/1.0/", "ModifyDate", "dateTime", false},
    {"http://ns.adobe.com/exif/1.0/", "DateTimeOriginal", "dateTimeOriginal", false},
    {"http://ns.adobe.com/exif/1.0/", "UserComment", "comment", false},
    {"http://purl.org/dc/elements/1.1/", "title", "title", false},
    {"http://purl.org/dc/elements/1.1/", "creator", "artist", false},
    {"http://purl.org/dc/elements/1.1/", "rights", "copyright", false},
    {"http://purl.org/dc/elements/1.1/", "description", "description", false},
};

const Common* common(const std::string& uri, const std::string& local) {
    for (auto& c : kCommon)
        if (uri == c.uri && local == c.local) return &c;
    return nullptr;
}

// XML's five entities and character references, in UTF-8
std::string unescapeXml(std::string_view s) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        if (s[i] != '&') {
            out += s[i];
            continue;
        }
        size_t semi = s.find(';', i);
        if (semi == std::string_view::npos || semi - i > 12) {
            out += s[i];
            continue;
        }
        std::string_view e = s.substr(i + 1, semi - i - 1);
        uint32_t cp = 0;
        bool ok = true;
        if (e == "amp")
            cp = '&';
        else if (e == "lt")
            cp = '<';
        else if (e == "gt")
            cp = '>';
        else if (e == "quot")
            cp = '"';
        else if (e == "apos")
            cp = '\'';
        else if (e.size() > 1 && e[0] == '#') {
            bool hx = e[1] == 'x';
            for (size_t k = hx ? 2 : 1; k < e.size() && ok; ++k) {
                char ch = e[k];
                int v = (ch >= '0' && ch <= '9')         ? ch - '0'
                        : hx && (ch >= 'a' && ch <= 'f') ? ch - 'a' + 10
                        : hx && (ch >= 'A' && ch <= 'F') ? ch - 'A' + 10
                                                         : -1;
                if (v < 0 || cp > 0x10FFFF)
                    ok = false;
                else
                    cp = cp * (hx ? 16 : 10) + static_cast<uint32_t>(v);
            }
            if (cp == 0 || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) ok = false;
        } else {
            ok = false;
        }
        if (!ok) {
            out += s[i];
            continue;
        }
        if (cp < 0x80) {
            out += static_cast<char>(cp);
        } else if (cp < 0x800) {
            out += static_cast<char>(0xC0 | (cp >> 6));
            out += static_cast<char>(0x80 | (cp & 0x3F));
        } else if (cp < 0x10000) {
            out += static_cast<char>(0xE0 | (cp >> 12));
            out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
            out += static_cast<char>(0x80 | (cp & 0x3F));
        } else {
            out += static_cast<char>(0xF0 | (cp >> 18));
            out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
            out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
            out += static_cast<char>(0x80 | (cp & 0x3F));
        }
        i = semi;
    }
    return out;
}

struct Attr {
    std::string prefix, local, value;
};

struct Element {
    std::string prefix, local, uri;
    std::vector<std::pair<std::string, std::string>> ns; // declared here: prefix → URI
    // A property of an rdf:Description: its text, its rdf:li items
    bool property = false;
    const Common* common = nullptr;
    std::string text;
    bool hasChildren = false;
    std::string container;                                  // "Alt", "Seq", "Bag"
    std::vector<std::pair<std::string, std::string>> items; // (xml:lang, text)
    bool isLi = false;
    std::string liLang, liText;
};

class Scanner {
public:
    Scanner(Ctx& c, const std::string& x, uint64_t offset) : c_(c), x_(x), offset_(offset) {}

    void run() {
        size_t i = 0;
        while (i < x_.size()) {
            if (x_[i] != '<') {
                size_t lt = x_.find('<', i);
                if (lt == std::string::npos) lt = x_.size();
                text(std::string_view(x_).substr(i, lt - i));
                i = lt;
                continue;
            }
            if (x_.compare(i, 4, "<!--") == 0) {
                size_t e = x_.find("-->", i + 4);
                i = e == std::string::npos ? x_.size() : e + 3;
            } else if (x_.compare(i, 9, "<![CDATA[") == 0) {
                size_t e = x_.find("]]>", i + 9);
                size_t end = e == std::string::npos ? x_.size() : e;
                rawText(std::string_view(x_).substr(i + 9, end - i - 9));
                i = e == std::string::npos ? x_.size() : e + 3;
            } else if (x_.compare(i, 2, "<?") == 0) {
                size_t e = x_.find("?>", i + 2);
                i = e == std::string::npos ? x_.size() : e + 2;
            } else if (x_.compare(i, 2, "<!") == 0) {
                size_t e = x_.find('>', i + 2);
                i = e == std::string::npos ? x_.size() : e + 1;
            } else if (x_.compare(i, 2, "</") == 0) {
                size_t e = x_.find('>', i + 2);
                i = e == std::string::npos ? x_.size() : e + 1;
                close();
            } else {
                i = start(i);
                if (i == std::string::npos) return;
            }
        }
    }

private:
    std::string resolve(const std::string& prefix) const {
        if (prefix == "xml") return kXml;
        for (size_t k = stack_.size(); k-- > 0;)
            for (auto& d : stack_[k].ns)
                if (d.first == prefix) return d.second;
        for (auto& d : pendingNs_)
            if (d.first == prefix) return d.second;
        return "";
    }

    static void split(const std::string& q, std::string& prefix, std::string& local) {
        size_t colon = q.find(':');
        if (colon == std::string::npos) {
            prefix.clear();
            local = q;
        } else {
            prefix = q.substr(0, colon);
            local = q.substr(colon + 1);
        }
    }

    // A start tag at i: its name, its attributes; returns past its '>' (npos: cut short)
    size_t start(size_t i) {
        size_t p = i + 1, n = x_.size();
        auto isName = [](char ch) {
            return !(ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '/' ||
                     ch == '>' || ch == '=');
        };
        size_t s = p;
        while (p < n && isName(x_[p])) ++p;
        std::string qname = x_.substr(s, p - s);
        std::vector<Attr> attrs;
        pendingNs_.clear();
        bool selfClose = false;
        while (p < n) {
            while (p < n && (x_[p] == ' ' || x_[p] == '\t' || x_[p] == '\r' || x_[p] == '\n')) ++p;
            if (p >= n) return std::string::npos;
            if (x_[p] == '>') {
                ++p;
                break;
            }
            if (x_[p] == '/') {
                selfClose = true;
                ++p;
                continue;
            }
            size_t a = p;
            while (p < n && isName(x_[p])) ++p;
            std::string an = x_.substr(a, p - a);
            while (p < n && (x_[p] == ' ' || x_[p] == '\t' || x_[p] == '\r' || x_[p] == '\n')) ++p;
            if (p >= n || x_[p] != '=') {
                if (p < n && x_[p] != '>' && x_[p] != '/') ++p;
                continue;
            }
            ++p;
            while (p < n && (x_[p] == ' ' || x_[p] == '\t' || x_[p] == '\r' || x_[p] == '\n')) ++p;
            if (p >= n || (x_[p] != '"' && x_[p] != '\'')) return std::string::npos;
            char q = x_[p++];
            size_t e = x_.find(q, p);
            if (e == std::string::npos) return std::string::npos;
            std::string v = unescapeXml(std::string_view(x_).substr(p, e - p));
            p = e + 1;
            if (an == "xmlns") {
                pendingNs_.push_back({"", v});
            } else if (an.rfind("xmlns:", 0) == 0) {
                pendingNs_.push_back({an.substr(6), v});
            } else {
                Attr at;
                split(an, at.prefix, at.local);
                at.value = std::move(v);
                attrs.push_back(std::move(at));
            }
        }
        if (stack_.size() >= 256) return std::string::npos;
        Element el;
        split(qname, el.prefix, el.local);
        el.ns = pendingNs_;
        el.uri = resolve(el.prefix);
        Element* parent = stack_.empty() ? nullptr : &stack_.back();
        if (parent) parent->hasChildren = true;
        bool description = el.uri == kRdf && el.local == "Description";
        if (parent && parent->uri == kRdf && parent->local == "Description" && !description) {
            el.property = true;
            el.common = common(el.uri, el.local);
        }
        if (parent && parent->property && el.uri == kRdf &&
            (el.local == "Alt" || el.local == "Seq" || el.local == "Bag"))
            parent->container = el.local;
        if (parent && !parent->property && el.uri == kRdf && el.local == "li" &&
            stack_.size() >= 2 && stack_[stack_.size() - 2].property) {
            el.isLi = true;
        }
        // Attributes: rdf:Description's are properties; rdf:li's xml:lang
        for (auto& a : attrs) {
            std::string uri = a.prefix.empty() ? "" : resolve(a.prefix);
            if (description && !uri.empty() && uri != kRdf) {
                if (const Common* cm = common(uri, a.local)) found(cm, a.value);
            }
            if (el.isLi && uri == kXml && a.local == "lang") el.liLang = a.value;
        }
        stack_.push_back(std::move(el));
        if (selfClose) close();
        return p;
    }

    void text(std::string_view raw) {
        if (stack_.empty()) return;
        Element& e = stack_.back();
        if (e.property || e.isLi) {
            std::string t = unescapeXml(raw);
            (e.isLi ? e.liText : e.text) += t;
        }
    }

    void rawText(std::string_view raw) {
        if (stack_.empty()) return;
        Element& e = stack_.back();
        if (e.property || e.isLi) (e.isLi ? e.liText : e.text) += std::string(raw);
    }

    void close() {
        if (stack_.empty()) return;
        Element e = std::move(stack_.back());
        stack_.pop_back();
        if (e.isLi && stack_.size() >= 2) {
            Element& prop = stack_[stack_.size() - 2];
            if (prop.property) prop.items.push_back({e.liLang, e.liText});
            return;
        }
        if (!e.property || !e.common) return;
        if (!e.container.empty()) {
            if (e.items.empty()) return;
            if (e.container == "Alt") {
                // x-default, else the first (XMP part 1: x-default comes first when there)
                auto it = std::find_if(e.items.begin(), e.items.end(),
                                       [](const auto& li) { return li.first == "x-default"; });
                found(e.common, it != e.items.end() ? it->second : e.items.front().second);
            } else {
                std::string all;
                for (size_t k = 0; k < e.items.size(); ++k)
                    all += (k ? "; " : "") + e.items[k].second;
                found(e.common, all);
            }
        } else if (!e.hasChildren) {
            found(e.common, e.text);
        }
    }

    void found(const Common* cm, const std::string& value) {
        if (value.empty() || !record::validUtf8(value)) return;
        if (cm->number) {
            if (value.size() > 9 || !std::all_of(value.begin(), value.end(),
                                                 [](char ch) { return ch >= '0' && ch <= '9'; }))
                return;
            c_.tagNumber("xmp", cm->name, std::stoll(value));
        } else {
            c_.tag("xmp", cm->name,
                   c_.capText(value, kMaxText, offset_, std::string("XMP's ") + cm->local));
        }
    }

    Ctx& c_;
    const std::string& x_;
    uint64_t offset_;
    std::vector<Element> stack_;
    std::vector<std::pair<std::string, std::string>> pendingNs_;
};

} // namespace

void readXmpTags(Ctx& c, const std::string& packet, uint64_t offset) {
    if (!record::validUtf8(packet)) return;
    Scanner s(c, packet, offset);
    s.run();
}

} // namespace bineye::media

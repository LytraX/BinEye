// Compose URI (ENGINE.md, "Web values"): a URI from a record of its parts (Parse URI's shape),
// each part percent-encoded as RFC 3986 requires for its place: what the place takes stays, a
// valid %XX stays (never encoded twice), any other byte becomes %XX. A Query input of pairs, when
// wired, replaces the record's query: name=value joined by "&", the pairs' text encoded in full.
//
// Refused: a scheme with a bad character, a port out of range, a user, password or port with no
// host, and paths that would read back as something else: one not starting with "/" after a host,
// one starting with "//" without a host, and a relative path whose first segment holds ":" (it
// would read as a scheme).
#include "bm_ops_gen.h"
#include "engine/op.h"

#include "../web.h"

#include <string>
#include <vector>

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::web_uri_compose;
using namespace web;

class ComposeUri : public WholeOp {
public:
    void run(OpContext& ctx) override {
        const auto p = spec::readParams(ctx.params);
        auto rec = recordInput(ctx, spec::inputs::in);
        if (!rec) throw InputError(spec::errors::notJson);
        record::Reader r(*rec);
        if (!r.valid() || record::markupFormat(r.format()))
            throw InputError(spec::errors::notUri, {{"kind", "markup"}});
        const record::Item root = r.root();
        if (root.kind != record::Kind::Object)
            throw InputError(spec::errors::notUri, {{"kind", kindWords(root.kind)}});

        std::optional<std::string> scheme, user, password, host, query, fragment, path, port;
        bool ipLiteral = false;
        for (uint32_t k = 0; k < root.count; ++k) {
            const record::Item m = r.child(root, k);
            if (m.flags & record::kDupShadowed) continue;
            const std::string key = r.key(m);
            if (key == "decoded" || key == "problems") continue;
            if (key == "ipv6" || key == "ipvFuture") {
                if (m.kind != record::Kind::True && m.kind != record::Kind::False)
                    throw InputError(
                        spec::errors::memberType,
                        {{"member", key}, {"kind", kindWords(m.kind)}, {"want", "a bool"}});
                ipLiteral = ipLiteral || m.kind == record::Kind::True;
                continue;
            }
            if (key == "port") {
                port = portOf(r, m);
                continue;
            }
            std::optional<std::string>* slot = key == "scheme"     ? &scheme
                                               : key == "user"     ? &user
                                               : key == "password" ? &password
                                               : key == "host"     ? &host
                                               : key == "path"     ? &path
                                               : key == "query"    ? &query
                                               : key == "fragment" ? &fragment
                                                                   : nullptr;
            if (!slot)
                throw InputError(spec::errors::unknownMember,
                                 {{"member", "\"" + shortText(key) + "\""}});
            if (m.kind == record::Kind::Null) continue;
            if (m.kind != record::Kind::String)
                throw InputError(
                    spec::errors::memberType,
                    {{"member", key}, {"kind", kindWords(m.kind)}, {"want", "a string"}});
            *slot = r.text(m);
        }

        const Value& qv = ctx.input(spec::inputs::query);
        if (qv.present()) query = pairsQuery(ctx, p.plus);

        std::string out;
        if (scheme) {
            if (scheme->empty()) throw InputError(spec::errors::emptyScheme);
            if (size_t k = badSchemeChar(*scheme); k != std::string::npos)
                throw InputError(spec::errors::badScheme,
                                 {{"scheme", shortText(*scheme)}, {"char", charWords(*scheme, k)}});
            out += *scheme + ":";
        }
        const std::string pathText = path ? encodePart(*path, Part::path) : std::string();
        if (host) {
            out += "//";
            if (user || password) {
                if (user) out += encodePart(*user, Part::user);
                if (password) out += ":" + encodePart(*password, Part::password);
                out += "@";
            }
            if (ipLiteral || host->find(':') != std::string::npos)
                out += "[" + ipLiteralText(*host) + "]";
            else
                out += encodePart(*host, Part::host);
            if (port) out += ":" + *port;
            if (!pathText.empty() && pathText.front() != '/')
                throw InputError(spec::errors::pathNotAbsolute, {{"path", shortText(pathText)}});
        } else {
            if (user || password || port) throw InputError(spec::errors::noHost);
            if (pathText.substr(0, 2) == "//")
                throw InputError(spec::errors::pathDoubleSlash, {{"path", shortText(pathText)}});
            if (!scheme) {
                const size_t slash = pathText.find('/');
                if (pathText.substr(0, slash).find(':') != std::string::npos)
                    throw InputError(spec::errors::colonFirstSegment,
                                     {{"path", shortText(pathText)}});
            }
        }
        out += pathText;
        if (query) out += "?" + (qv.present() ? *query : encodePart(*query, Part::query));
        if (fragment) out += "#" + encodePart(*fragment, Part::fragment);
        ctx.out(spec::outputs::out).write(reinterpret_cast<const uint8_t*>(out.data()), out.size());
    }

private:
    // An IP literal: an IPv6 zone's "%" as RFC 6874's "%25" unless it's written so already
    // (fe80::1%12, a Windows zone number, isn't an escape); a "%" in what isn't an address and a
    // zone is encoded as anywhere else
    static std::string ipLiteralText(const std::string& host) {
        // An IPv6 address holds no escape (only a zone does), and one written here would make
        // the text before it read as an address and a zone: what needs encoding is refused
        if (host.empty() || (host.front() != 'v' && host.front() != 'V')) {
            const size_t end = host.find('%');
            for (size_t k = 0; k < host.size() && k < end;) {
                size_t len = 1;
                codePointAt(host, k, len);
                if (len > 1 || !allowedIn(Part::ipLiteral, host[k]))
                    throw InputError(spec::errors::ipLiteralChar,
                                     {{"host", shortText(host)}, {"char", charWords(host, k)}});
                k += len;
            }
        }
        const Zone z = ipv6Zone(host);
        if (z.at == std::string_view::npos) return encodePart(host, Part::ipLiteral);
        return encodePart(host.substr(0, z.at), Part::ipLiteral) + "%25" +
               encodePart(host.substr(z.at + (z.written ? 3 : 1)), Part::ipLiteral);
    }

    // A port: a whole number 0 to 65535, or text of digits
    static std::string portOf(const record::Reader& r, const record::Item& m) {
        std::string t;
        if (m.kind == record::Kind::Number && (m.flags & record::kInteger))
            t = r.numberText(m);
        else if (m.kind == record::Kind::String)
            t = r.text(m);
        else
            throw InputError(spec::errors::memberType, {{"member", "port"},
                                                        {"kind", kindWords(m.kind)},
                                                        {"want", "a whole number 0 to 65535"}});
        bool digits = !t.empty() && t.size() <= 5;
        for (char c : t)
            if (!isDigit(c)) digits = false;
        if (!digits || std::stoul(t) > 65535)
            throw InputError(spec::errors::portRange, {{"port", "\"" + shortText(t) + "\""}});
        return std::to_string(std::stoul(t));
    }

    // The Query input's pairs as a query: name=value (a null value: the name alone) by "&"
    static std::string pairsQuery(OpContext& ctx, bool plus) {
        auto rec = recordInput(ctx, spec::inputs::query);
        if (!rec) throw InputError(spec::errors::queryNotJson);
        record::Reader r(*rec);
        if (!r.valid() || record::markupFormat(r.format()) || r.root().kind != record::Kind::Array)
            throw InputError(
                spec::errors::queryNotPairs,
                {{"kind", r.valid() && !record::markupFormat(r.format()) ? kindWords(r.root().kind)
                                                                         : "markup"}});
        const record::Item list = r.root();
        std::string out;
        for (uint32_t k = 0; k < list.count; ++k) {
            const record::Item it = r.child(list, k);
            std::optional<record::Item> n, v;
            if (it.kind == record::Kind::Object) {
                for (uint32_t m = 0; m < it.count; ++m) {
                    const record::Item c = r.child(it, m);
                    if (c.flags & record::kDupShadowed) continue;
                    const std::string key = r.key(c);
                    if (key == "name") n = c;
                    if (key == "value") v = c;
                }
            }
            if (!n || n->kind != record::Kind::String ||
                (v && v->kind != record::Kind::String && v->kind != record::Kind::Null))
                throw InputError(spec::errors::queryItem, {{"number", std::to_string(k + 1)}});
            if (k) out += "&";
            out += encodeQueryText(r.text(*n), plus, true);
            if (v && v->kind == record::Kind::String)
                out += "=" + encodeQueryText(r.text(*v), plus, false);
        }
        return out;
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(web_uri_compose, ComposeUri)

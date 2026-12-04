#include "text/charset_names.h"

namespace bineye::text {
namespace {

struct Name {
    const char* name; // lower case
    const char* id;   // the encoding's id in encodings.json
};

// By encoding, each name from the first of these that has it (made by
// scripts/bitsmixer/charset-names.py, which checks it):
// - WHATWG: the Encoding Standard's labels ("Names and labels"), with the encoding it gives each;
// - IANA: the Character Sets registry's names, preferred MIME names and aliases (its
//   character-sets-1.csv of 2026-10-13, in src-shared/iana), each to the encoding WHATWG gives
//   that charset, or this build's own where WHATWG has none (UTF-32 with its byte order, the DOS
//   code pages);
// - Microsoft: the code page names (cp65001, cp932, cp949, cp950, ms949...) of code pages this
//   build has;
// - this build's id for an encoding no list names (x-mac-greek).
constexpr Name kNames[] = {
    // utf-8
    // - WHATWG
    {"unicode-1-1-utf-8", "utf-8"},
    {"unicode11utf8", "utf-8"},
    {"unicode20utf8", "utf-8"},
    {"utf-8", "utf-8"},
    {"utf8", "utf-8"},
    {"x-unicode20utf8", "utf-8"},
    // - IANA
    {"csutf8", "utf-8"},
    // - Microsoft
    {"cp65001", "utf-8"},
    // ibm866
    // - WHATWG
    {"866", "ibm866"},
    {"cp866", "ibm866"},
    {"csibm866", "ibm866"},
    {"ibm866", "ibm866"},
    // iso-8859-2
    // - WHATWG
    {"csisolatin2", "iso-8859-2"},
    {"iso-8859-2", "iso-8859-2"},
    {"iso-ir-101", "iso-8859-2"},
    {"iso8859-2", "iso-8859-2"},
    {"iso88592", "iso-8859-2"},
    {"iso_8859-2", "iso-8859-2"},
    {"iso_8859-2:1987", "iso-8859-2"},
    {"l2", "iso-8859-2"},
    {"latin2", "iso-8859-2"},
    // iso-8859-3
    // - WHATWG
    {"csisolatin3", "iso-8859-3"},
    {"iso-8859-3", "iso-8859-3"},
    {"iso-ir-109", "iso-8859-3"},
    {"iso8859-3", "iso-8859-3"},
    {"iso88593", "iso-8859-3"},
    {"iso_8859-3", "iso-8859-3"},
    {"iso_8859-3:1988", "iso-8859-3"},
    {"l3", "iso-8859-3"},
    {"latin3", "iso-8859-3"},
    // iso-8859-4
    // - WHATWG
    {"csisolatin4", "iso-8859-4"},
    {"iso-8859-4", "iso-8859-4"},
    {"iso-ir-110", "iso-8859-4"},
    {"iso8859-4", "iso-8859-4"},
    {"iso88594", "iso-8859-4"},
    {"iso_8859-4", "iso-8859-4"},
    {"iso_8859-4:1988", "iso-8859-4"},
    {"l4", "iso-8859-4"},
    {"latin4", "iso-8859-4"},
    // iso-8859-5
    // - WHATWG
    {"csisolatincyrillic", "iso-8859-5"},
    {"cyrillic", "iso-8859-5"},
    {"iso-8859-5", "iso-8859-5"},
    {"iso-ir-144", "iso-8859-5"},
    {"iso8859-5", "iso-8859-5"},
    {"iso88595", "iso-8859-5"},
    {"iso_8859-5", "iso-8859-5"},
    {"iso_8859-5:1988", "iso-8859-5"},
    // iso-8859-6
    // - WHATWG
    {"arabic", "iso-8859-6"},
    {"asmo-708", "iso-8859-6"},
    {"csiso88596e", "iso-8859-6"},
    {"csiso88596i", "iso-8859-6"},
    {"csisolatinarabic", "iso-8859-6"},
    {"ecma-114", "iso-8859-6"},
    {"iso-8859-6", "iso-8859-6"},
    {"iso-8859-6-e", "iso-8859-6"},
    {"iso-8859-6-i", "iso-8859-6"},
    {"iso-ir-127", "iso-8859-6"},
    {"iso8859-6", "iso-8859-6"},
    {"iso88596", "iso-8859-6"},
    {"iso_8859-6", "iso-8859-6"},
    {"iso_8859-6:1987", "iso-8859-6"},
    // - IANA
    {"iso_8859-6-e", "iso-8859-6"},
    {"iso_8859-6-i", "iso-8859-6"},
    // iso-8859-7
    // - WHATWG
    {"csisolatingreek", "iso-8859-7"},
    {"ecma-118", "iso-8859-7"},
    {"elot_928", "iso-8859-7"},
    {"greek", "iso-8859-7"},
    {"greek8", "iso-8859-7"},
    {"iso-8859-7", "iso-8859-7"},
    {"iso-ir-126", "iso-8859-7"},
    {"iso8859-7", "iso-8859-7"},
    {"iso88597", "iso-8859-7"},
    {"iso_8859-7", "iso-8859-7"},
    {"iso_8859-7:1987", "iso-8859-7"},
    {"sun_eu_greek", "iso-8859-7"},
    // iso-8859-8
    // - WHATWG
    {"csiso88598e", "iso-8859-8"},
    {"csiso88598i", "iso-8859-8"},
    {"csisolatinhebrew", "iso-8859-8"},
    {"hebrew", "iso-8859-8"},
    {"iso-8859-8", "iso-8859-8"},
    {"iso-8859-8-e", "iso-8859-8"},
    {"iso-8859-8-i", "iso-8859-8"},
    {"iso-ir-138", "iso-8859-8"},
    {"iso8859-8", "iso-8859-8"},
    {"iso88598", "iso-8859-8"},
    {"iso_8859-8", "iso-8859-8"},
    {"iso_8859-8:1988", "iso-8859-8"},
    {"logical", "iso-8859-8"},
    {"visual", "iso-8859-8"},
    // - IANA
    {"iso_8859-8-e", "iso-8859-8"},
    {"iso_8859-8-i", "iso-8859-8"},
    // iso-8859-10
    // - WHATWG
    {"csisolatin6", "iso-8859-10"},
    {"iso-8859-10", "iso-8859-10"},
    {"iso-ir-157", "iso-8859-10"},
    {"iso8859-10", "iso-8859-10"},
    {"iso885910", "iso-8859-10"},
    {"l6", "iso-8859-10"},
    {"latin6", "iso-8859-10"},
    // - IANA
    {"iso_8859-10:1992", "iso-8859-10"},
    // iso-8859-13
    // - WHATWG
    {"iso-8859-13", "iso-8859-13"},
    {"iso8859-13", "iso-8859-13"},
    {"iso885913", "iso-8859-13"},
    // - IANA
    {"csiso885913", "iso-8859-13"},
    // iso-8859-14
    // - WHATWG
    {"iso-8859-14", "iso-8859-14"},
    {"iso8859-14", "iso-8859-14"},
    {"iso885914", "iso-8859-14"},
    // - IANA
    {"csiso885914", "iso-8859-14"},
    {"iso-celtic", "iso-8859-14"},
    {"iso-ir-199", "iso-8859-14"},
    {"iso_8859-14", "iso-8859-14"},
    {"iso_8859-14:1998", "iso-8859-14"},
    {"l8", "iso-8859-14"},
    {"latin8", "iso-8859-14"},
    // iso-8859-15
    // - WHATWG
    {"csisolatin9", "iso-8859-15"},
    {"iso-8859-15", "iso-8859-15"},
    {"iso8859-15", "iso-8859-15"},
    {"iso885915", "iso-8859-15"},
    {"iso_8859-15", "iso-8859-15"},
    {"l9", "iso-8859-15"},
    // - IANA
    {"csiso885915", "iso-8859-15"},
    {"latin-9", "iso-8859-15"},
    // iso-8859-16
    // - WHATWG
    {"iso-8859-16", "iso-8859-16"},
    // - IANA
    {"csiso885916", "iso-8859-16"},
    {"iso-ir-226", "iso-8859-16"},
    {"iso_8859-16", "iso-8859-16"},
    {"iso_8859-16:2001", "iso-8859-16"},
    {"l10", "iso-8859-16"},
    {"latin10", "iso-8859-16"},
    // koi8-r
    // - WHATWG
    {"cskoi8r", "koi8-r"},
    {"koi", "koi8-r"},
    {"koi8", "koi8-r"},
    {"koi8-r", "koi8-r"},
    {"koi8_r", "koi8-r"},
    // koi8-u
    // - WHATWG
    {"koi8-ru", "koi8-u"},
    {"koi8-u", "koi8-u"},
    // - IANA
    {"cskoi8u", "koi8-u"},
    // macintosh
    // - WHATWG
    {"csmacintosh", "macintosh"},
    {"mac", "macintosh"},
    {"macintosh", "macintosh"},
    {"x-mac-roman", "macintosh"},
    // windows-874
    // - WHATWG
    {"dos-874", "windows-874"},
    {"iso-8859-11", "windows-874"},
    {"iso8859-11", "windows-874"},
    {"iso885911", "windows-874"},
    {"tis-620", "windows-874"},
    {"windows-874", "windows-874"},
    // - IANA
    {"cstis620", "windows-874"},
    {"cswindows874", "windows-874"},
    // - Microsoft
    {"cp874", "windows-874"},
    // windows-1250
    // - WHATWG
    {"cp1250", "windows-1250"},
    {"windows-1250", "windows-1250"},
    {"x-cp1250", "windows-1250"},
    // - IANA
    {"cswindows1250", "windows-1250"},
    // windows-1251
    // - WHATWG
    {"cp1251", "windows-1251"},
    {"windows-1251", "windows-1251"},
    {"x-cp1251", "windows-1251"},
    // - IANA
    {"cswindows1251", "windows-1251"},
    // windows-1252
    // - WHATWG
    {"ansi_x3.4-1968", "windows-1252"},
    {"ascii", "windows-1252"},
    {"cp1252", "windows-1252"},
    {"cp819", "windows-1252"},
    {"csisolatin1", "windows-1252"},
    {"ibm819", "windows-1252"},
    {"iso-8859-1", "windows-1252"},
    {"iso-ir-100", "windows-1252"},
    {"iso8859-1", "windows-1252"},
    {"iso88591", "windows-1252"},
    {"iso_8859-1", "windows-1252"},
    {"iso_8859-1:1987", "windows-1252"},
    {"l1", "windows-1252"},
    {"latin1", "windows-1252"},
    {"us-ascii", "windows-1252"},
    {"windows-1252", "windows-1252"},
    {"x-cp1252", "windows-1252"},
    // - IANA
    {"ansi_x3.4-1986", "windows-1252"},
    {"cp367", "windows-1252"},
    {"csascii", "windows-1252"},
    {"cswindows1252", "windows-1252"},
    {"ibm367", "windows-1252"},
    {"iso-ir-6", "windows-1252"},
    {"iso646-us", "windows-1252"},
    {"iso_646.irv:1991", "windows-1252"},
    {"us", "windows-1252"},
    // windows-1253
    // - WHATWG
    {"cp1253", "windows-1253"},
    {"windows-1253", "windows-1253"},
    {"x-cp1253", "windows-1253"},
    // - IANA
    {"cswindows1253", "windows-1253"},
    // windows-1254
    // - WHATWG
    {"cp1254", "windows-1254"},
    {"csisolatin5", "windows-1254"},
    {"iso-8859-9", "windows-1254"},
    {"iso-ir-148", "windows-1254"},
    {"iso8859-9", "windows-1254"},
    {"iso88599", "windows-1254"},
    {"iso_8859-9", "windows-1254"},
    {"iso_8859-9:1989", "windows-1254"},
    {"l5", "windows-1254"},
    {"latin5", "windows-1254"},
    {"windows-1254", "windows-1254"},
    {"x-cp1254", "windows-1254"},
    // - IANA
    {"cswindows1254", "windows-1254"},
    // windows-1255
    // - WHATWG
    {"cp1255", "windows-1255"},
    {"windows-1255", "windows-1255"},
    {"x-cp1255", "windows-1255"},
    // - IANA
    {"cswindows1255", "windows-1255"},
    // windows-1256
    // - WHATWG
    {"cp1256", "windows-1256"},
    {"windows-1256", "windows-1256"},
    {"x-cp1256", "windows-1256"},
    // - IANA
    {"cswindows1256", "windows-1256"},
    // windows-1257
    // - WHATWG
    {"cp1257", "windows-1257"},
    {"windows-1257", "windows-1257"},
    {"x-cp1257", "windows-1257"},
    // - IANA
    {"cswindows1257", "windows-1257"},
    // windows-1258
    // - WHATWG
    {"cp1258", "windows-1258"},
    {"windows-1258", "windows-1258"},
    {"x-cp1258", "windows-1258"},
    // - IANA
    {"cswindows1258", "windows-1258"},
    // x-mac-cyrillic
    // - WHATWG
    {"x-mac-cyrillic", "x-mac-cyrillic"},
    {"x-mac-ukrainian", "x-mac-cyrillic"},
    // gbk
    // - WHATWG
    {"chinese", "gbk"},
    {"csgb2312", "gbk"},
    {"csiso58gb231280", "gbk"},
    {"gb2312", "gbk"},
    {"gb_2312", "gbk"},
    {"gb_2312-80", "gbk"},
    {"gbk", "gbk"},
    {"iso-ir-58", "gbk"},
    {"x-gbk", "gbk"},
    // - IANA
    {"cp936", "gbk"},
    {"csgbk", "gbk"},
    {"ms936", "gbk"},
    {"windows-936", "gbk"},
    // gb18030
    // - WHATWG
    {"gb18030", "gb18030"},
    // - IANA
    {"csgb18030", "gb18030"},
    // big5
    // - WHATWG
    {"big5", "big5"},
    {"big5-hkscs", "big5"},
    {"cn-big5", "big5"},
    {"csbig5", "big5"},
    {"x-x-big5", "big5"},
    // - IANA
    {"csbig5hkscs", "big5"},
    // - Microsoft
    {"cp950", "big5"},
    {"ms950", "big5"},
    // euc-jp
    // - WHATWG
    {"cseucpkdfmtjapanese", "euc-jp"},
    {"euc-jp", "euc-jp"},
    {"x-euc-jp", "euc-jp"},
    // - IANA
    {"extended_unix_code_packed_format_for_japanese", "euc-jp"},
    // iso-2022-jp
    // - WHATWG
    {"csiso2022jp", "iso-2022-jp"},
    {"iso-2022-jp", "iso-2022-jp"},
    // shift_jis
    // - WHATWG
    {"csshiftjis", "shift_jis"},
    {"ms932", "shift_jis"},
    {"ms_kanji", "shift_jis"},
    {"shift-jis", "shift_jis"},
    {"shift_jis", "shift_jis"},
    {"sjis", "shift_jis"},
    {"windows-31j", "shift_jis"},
    {"x-sjis", "shift_jis"},
    // - IANA
    {"cswindows31j", "shift_jis"},
    // - Microsoft
    {"cp932", "shift_jis"},
    // euc-kr
    // - WHATWG
    {"cseuckr", "euc-kr"},
    {"csksc56011987", "euc-kr"},
    {"euc-kr", "euc-kr"},
    {"iso-ir-149", "euc-kr"},
    {"korean", "euc-kr"},
    {"ks_c_5601-1987", "euc-kr"},
    {"ks_c_5601-1989", "euc-kr"},
    {"ksc5601", "euc-kr"},
    {"ksc_5601", "euc-kr"},
    {"windows-949", "euc-kr"},
    // - Microsoft
    {"cp949", "euc-kr"},
    {"ms949", "euc-kr"},
    // utf-16be
    // - WHATWG
    {"unicodefffe", "utf-16be"},
    {"utf-16be", "utf-16be"},
    // - IANA
    {"csutf16be", "utf-16be"},
    // utf-16le
    // - WHATWG
    {"csunicode", "utf-16le"},
    {"iso-10646-ucs-2", "utf-16le"},
    {"ucs-2", "utf-16le"},
    {"unicode", "utf-16le"},
    {"unicodefeff", "utf-16le"},
    {"utf-16", "utf-16le"},
    {"utf-16le", "utf-16le"},
    // - IANA
    {"csutf16", "utf-16le"},
    {"csutf16le", "utf-16le"},
    // utf-32le
    // - IANA
    {"csutf32le", "utf-32le"},
    {"utf-32le", "utf-32le"},
    // utf-32be
    // - IANA
    {"csutf32be", "utf-32be"},
    {"utf-32be", "utf-32be"},
    // ibm437
    // - IANA
    {"437", "ibm437"},
    {"cp437", "ibm437"},
    {"cspc8codepage437", "ibm437"},
    {"ibm437", "ibm437"},
    // ibm737
    // - Microsoft
    {"cp737", "ibm737"},
    {"ibm737", "ibm737"},
    // ibm850
    // - IANA
    {"850", "ibm850"},
    {"cp850", "ibm850"},
    {"cspc850multilingual", "ibm850"},
    {"ibm850", "ibm850"},
    // ibm852
    // - IANA
    {"852", "ibm852"},
    {"cp852", "ibm852"},
    {"cspcp852", "ibm852"},
    {"ibm852", "ibm852"},
    // ibm869
    // - IANA
    {"869", "ibm869"},
    {"cp-gr", "ibm869"},
    {"cp869", "ibm869"},
    {"csibm869", "ibm869"},
    {"ibm869", "ibm869"},
    // x-mac-greek
    // - this build's id
    {"x-mac-greek", "x-mac-greek"},
};

bool sameName(std::string_view a, const char* lower) {
    size_t i = 0;
    for (; i < a.size(); ++i) {
        char c = a[i];
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c + 32);
        if (lower[i] == '\0' || lower[i] != c) return false;
    }
    return lower[i] == '\0';
}

} // namespace

const Encoding* charsetOf(std::string_view name) {
    for (const Name& n : kNames) {
        if (sameName(name, n.name)) return findEncoding(n.id);
    }
    return nullptr;
}

size_t charsetNameCount() {
    return sizeof kNames / sizeof kNames[0];
}

std::string_view charsetNameAt(size_t i) {
    return kNames[i].name;
}

std::string_view charsetEncodingIdAt(size_t i) {
    return kNames[i].id;
}

} // namespace bineye::text

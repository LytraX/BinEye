// The approvals' key rule (Links.h; task 112 fix 1): links are approved per owner, the document's
// id and its file, never the id alone. Built on request (`cmake --build <dir> --target
// bm-links-tests`), run with no arguments: prints each check, exits 0 when all pass.
#include "../Links.h"

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>

namespace fs = std::filesystem;

static int failures = 0;
static int checks = 0;

static void check(bool ok, const char* what) {
    ++checks;
    if (!ok) ++failures;
    std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
}

int main() {
#ifdef _WIN32
    const std::string dir = "C:\\Cases\\X\\";
    const std::string link = "D:\\Data\\capture.pcap";
#else
    const std::string dir = "/cases/x/";
    const std::string link = "/data/capture.pcap";
#endif
    const std::string id = "doc-0123456789abcdef0123456789abcdef";
    const std::string a = bmlinks::ownerKey(id, dir + "a.bitsmixer.bineye");
    const std::string b = bmlinks::ownerKey(id, dir + "b.bitsmixer.bineye");
    const std::string c = bmlinks::ownerKey(id, dir + "c.bitsmixer.bineye");
    const std::string linkKey = bmlinks::normcase(link);

    check(a != b, "one id, two files: two owners");
    check(bmlinks::ownerKey("doc-1", dir + "a.bitsmixer.bineye") != a,
          "two ids, one file: two owners");
    check(bmlinks::isOwnerKey(a), "an owner key has the id and the file");
    check(!bmlinks::isOwnerKey(id), "the id alone isn't an owner (task 112's first entries)");
#ifdef _WIN32
    check(bmlinks::ownerKey(id, "C:\\CASES\\x\\A.bitsmixer.bineye") == a,
          "Windows: the file's case doesn't make another owner");
#endif

    const fs::path file = fs::temp_directory_path() / "bm-links-tests-approvals.json";
    std::error_code ec;
    fs::remove(file, ec);
    {
        bmlinks::Approvals ap;
        ap.setFile(file.u8string());
        ap.add(a, {linkKey});
        check(ap.has(a, linkKey), "approved in sheet A");
        check(!ap.has(b, linkKey), "a copy B of A (same id) doesn't have A's approval");
        ap.copy(a, c);
        check(ap.has(c, linkKey), "Save As A to C: C has A's approval");
        check(ap.has(a, linkKey), "and A keeps it");
        check(!ap.has(b, linkKey), "B still doesn't");
    }
    {
        bmlinks::Approvals ap;
        ap.setFile(file.u8string());
        check(ap.has(a, linkKey) && ap.has(c, linkKey) && !ap.has(b, linkKey),
              "the same after reading the file again");
    }
    {
        // An entry keyed by the id alone (task 112's first round) is ignored
        // (JSON-escaped; an owner entry beside it shows the file is read)
        auto esc = [](std::string s) {
            std::string o;
            for (char ch : s) o += ch == '\\' ? std::string("\\\\") : std::string(1, ch);
            return o;
        };
        std::ofstream out(file, std::ios::binary | std::ios::trunc);
        out << "{ \"" << id << "\": [ \"" << esc(linkKey) << "\" ], \"" << esc(c) << "\": [ \""
            << esc(linkKey) << "\" ] }";
    }
    {
        bmlinks::Approvals ap;
        ap.setFile(file.u8string());
        check(ap.has(c, linkKey), "the file is read (its owner entry approves)");
        check(!ap.has(id, linkKey) && !ap.has(a, linkKey), "an id-only entry approves nothing");
    }
    fs::remove(file, ec);
    std::printf("%d checks, %d failed\n", checks, failures);
    return failures == 0 ? 0 : 1;
}

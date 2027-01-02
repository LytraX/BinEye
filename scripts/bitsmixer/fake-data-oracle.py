#!/usr/bin/env python3
"""Write Fake data's vectors and examples, from the steps in ENGINE.md ("Fake data") in Python's own integers.

The lists themselves are data, read from fake/lists.inc; how they are drawn from is worked out here.

    python scripts/bitsmixer/fake-data-oracle.py [--check]
    python scripts/bitsmixer/fake-data-oracle.py --draws 100000
"""

import argparse
import collections
import csv
from datetime import date, timedelta
import hashlib
import importlib.util
import io
import ipaddress
import json
from pathlib import Path
import re
import sys
import unicodedata
import uuid

REPO = Path(__file__).resolve().parents[2]
LISTS = REPO / "src-shared/cpp/bineye/fake/lists.inc"
OP_DIR = REPO / "src-shared/ops/generate/fake-data"
SOURCE = ("scripts/bitsmixer/fake-data-oracle.py: the draw as ENGINE.md, \"Fake data\", says it, "
          "in Python's own integers, over the lists' data")
MASK = (1 << 64) - 1
GOLDEN = 0x9E3779B97F4A7C15


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), REPO / f"scripts/bitsmixer/{name}.py")
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


# The passwords' rules, from their own section of ENGINE.md
PASSWORDS = module("password-oracle")


# ---- the lists -----------------------------------------------------------------------------------

def read_lists():
    text = LISTS.read_text(encoding="utf-8")
    token = re.compile(r'"((?:[^"\\]|\\.)*)"')

    def unescape(s):
        out = re.sub(r"\\(n|\"|\\)", lambda m: {"n": "\n"}.get(m[1], m[1]), s)
        assert "\\" not in re.sub(r"\\(n|\"|\\)", "", s), s
        return out

    def string(body):
        return "".join(unescape(m[1]) for m in token.finditer(body)).split("\n")

    arrays = {m[1]: string(m[2]) for m in re.finditer(
        r'constexpr std::string_view (\w+) =\s*((?:"(?:[^"\\]|\\.)*"\s*)+)sv;', text)}
    assert "kLorem" in arrays, f"no lists read from {LISTS}"
    table = text[text.index("kCountries[] = {"):]
    countries = {}
    row = re.compile(r'\{"(\w\w)", "([^"]*)", \{\{([^}]*)\}, \{([^}]*)\}\},\s*([^}]*)\}')
    for m in row.finditer(table):
        def one(name):
            name = name.strip()
            return [] if name == '""' else arrays[name] if name in arrays else string(name)
        pairs = [[one(x) for x in m[k].split(",")] for k in (3, 4)]
        rest = [one(x) for x in re.findall(r'"(?:[^"\\]|\\.)*"|\w+', m[5])]
        assert len(rest) == 7, m[1]
        countries[m[1]] = dict(zip(
            ["cities", "cityEndings", "streets", "prefixes", "suffixes", "numbers", "formats"], rest),
            name=m[2], pairs=[p for p in pairs if p[0]])
    return arrays, countries


ARRAYS, COUNTRIES = read_lists()


# ---- the draw ------------------------------------------------------------------------------------

def mix(x):
    z = (x + GOLDEN) & MASK
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & MASK
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & MASK
    return z ^ (z >> 31)


class Stream:
    def __init__(self, seed, source, row):
        self.state = mix(mix(mix(seed) ^ source) ^ row)

    def next(self):
        n = mix(self.state)
        self.state = (self.state + GOLDEN) & MASK
        return n

    def choice(self, n):
        if n == 1:
            return 0
        bits = (n - 1).bit_length()
        while True:
            v = self.next()
            if bits > 64:
                v |= (self.next() & ((1 << (bits - 64)) - 1)) << 64
            else:
                v &= (1 << bits) - 1
            if v < n:
                return v

    def of(self, items):
        return items[self.choice(len(items))]


LETTERS = {"æ": "ae", "ð": "d", "đ": "d", "ø": "o", "þ": "th", "ß": "ss", "ı": "i", "ł": "l",
           "œ": "oe"}
HOSTS = ["example.com", "example.org", "example.net"]


def local(names):
    parts = []
    for name in names:
        bare = "".join(c for c in unicodedata.normalize("NFD", name)
                       if not unicodedata.category(c).startswith("M"))
        out = ""
        for c in unicodedata.normalize("NFC", bare):
            low = c.lower()
            if c.isascii():
                out += low if low.isalnum() else ""
            elif c != "’":
                if low not in LETTERS:
                    return None
                out += LETTERS[low]
        if not out:
            return None
        parts.append(out)
    return ".".join(parts)


class Number(str):
    """A number's own text"""


def scaled(value, places):
    text = str(value) if not isinstance(value, float) else repr(value)
    sign = -1 if text.startswith("-") else 1
    whole, _, part = text.lstrip("-").partition(".")
    return sign * int(whole + part.ljust(places, "0"))


class Table:
    def __init__(self, seed, country, fields):
        self.seed, self.c, self.fields = seed, COUNTRIES[country], fields

    def people(self, row):
        return Stream(self.seed, 0, row).of(self.c["pairs"])

    def names(self, field, row):
        s = Stream(self.seed, 2 * field["id"], row)
        first, last = self.people(row)
        return s, s.of(first), s.of(last)

    def email(self, field, row):
        s, first, last = self.names(field, row)
        whose = {}
        for f in sorted(self.fields, key=lambda f: f["id"]):
            if f["kind"] == "name":
                whose.setdefault(f.get("part", "full"), f)
        names = [first, last]
        if "full" in whose:
            names = list(self.names(whose["full"], row)[1:])
        elif whose:
            names = [self.names(whose[p], row)[k] for p, k in (("first", 1), ("last", 2)) if p in whose]
        host = s.of(HOSTS)
        number = s.choice(999999) + 1
        return f"{local(names) or f'user{number}'}@{host}"

    def value(self, f, row):
        empty = f.get("empty", 0)
        if empty and Stream(self.seed, 2 * f["id"] + 1, row).choice(100) < empty:
            return None
        s = Stream(self.seed, 2 * f["id"], row)
        c, kind = self.c, f["kind"]
        first, last = c["pairs"][0]
        if kind == "row":
            return Number(int(f.get("first", 1)) + int(f.get("step", 1)) * row)
        if kind == "name":
            _, a, b = self.names(f, row)
            part = f.get("part", "full")
            return {"first": a, "last": b,
                    "full": re.sub(r"\$(.)", lambda m: a if m[1] == "f" else b, c["name"])}[part]
        if kind == "email":
            return self.email(f, row)
        if kind == "company":
            form = s.choice(3)
            who = []
            while len(who) < (3 if form == 2 else 2):
                n = s.choice(len(last))
                if n not in who:
                    who.append(n)
            who = [last[n] for n in who]
            if form == 2:
                return f"{who[0]}, {who[1]} & {who[2]}"
            return (" & ", "-")[form].join(who) + " " + s.of(ARRAYS["kCompanyEndings"])
        if kind == "city":
            if c["cities"]:
                return s.of(c["cities"])
            name = s.of(last)
            return name + " " + s.of(c["cityEndings"])
        if kind == "address":
            def house():
                out, seen = "", False
                for ch in s.of(c["numbers"]):
                    if ch == "#":
                        ch, seen = str(s.choice(10) if seen else s.choice(9) + 1), True
                    out += ch
                return out
            parts = {"$f": lambda: s.of(first), "$l": lambda: s.of(last),
                     "$n": lambda: s.of(c["streets"]), "$p": lambda: s.of(c["prefixes"]),
                     "$s": lambda: s.of(c["suffixes"]), "#": house}
            return re.sub(r"\$.|#", lambda m: parts[m[0]](), s.of(c["formats"]))
        if kind == "country":
            return s.of(ARRAYS["kCountryNames"])
        if kind == "number":
            places = f.get("decimals", 0)
            low, high = scaled(f.get("from", 0), places), scaled(f.get("to", 100), places)
            n = low + s.choice(high - low + 1)
            digits = str(abs(n)).rjust(places + 1, "0")
            cut = len(digits) - places
            return Number(("-" if n < 0 else "") + digits[:cut] + ("." + digits[cut:] if places else ""))
        if kind == "bool":
            return s.choice(100) < f.get("percent", 50)
        if kind == "date":
            low = date.fromisoformat(f.get("from", "2020-01-01"))
            high = date.fromisoformat(f.get("to", "2029-12-31"))
            out = (low + timedelta(days=s.choice((high - low).days + 1))).isoformat()
            if f.get("time"):
                t = s.choice(86400)
                out += f"T{t // 3600:02}:{t // 60 % 60:02}:{t % 60:02}Z"
            return out
        if kind == "words":
            return " ".join(s.of(ARRAYS["kLorem"]) for _ in range(f.get("count", 5)))
        if kind == "oneOf":
            return s.of(f["items"])
        if kind == "pattern":
            out, chars = "", iter(f.get("pattern", "AAA-####"))
            for ch in chars:
                if ch == "\\":
                    out += next(chars)
                elif ch == "#":
                    out += str(s.choice(10))
                elif ch in "Aa":
                    out += chr(ord(ch) + s.choice(26))
                else:
                    out += ch
            return out
        if kind == "uuid":
            raw = s.next().to_bytes(8, "big") + s.next().to_bytes(8, "big")
            return str(uuid.UUID(bytes=raw, version=4))
        if kind == "ip":
            if f.get("version", 4) == 4:
                net = s.of(["192.0.2.", "198.51.100.", "203.0.113."])
                return net + str(s.choice(256))
            return "2001:db8:" + ":".join(f"{s.choice(65535) + 1:x}" for _ in range(6))
        if kind == "password":
            options = {k: v for k, v in f.items() if k not in ("id", "name", "kind", "empty")}
            return PASSWORDS.Generator({"length": 16, **options}).make(s.choice)
        raise ValueError(kind)

    def row(self, n):
        return [[f["name"], self.value(f, n)] for f in self.fields]


def as_tree(rows):
    def leaf(v):
        return {"number": str(v)} if isinstance(v, Number) else v
    return [{"object": [[k, leaf(v)] for k, v in row]} for row in rows]


# ---- the vectors ---------------------------------------------------------------------------------

def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def text_of(fields, **more):
    return dump({"fakeVersion": 1, "fields": fields, **more})


def case(name, fields, rows=10, seed=0, country="us", large=False):
    table = Table(seed, country, fields)
    tree = as_tree(table.row(n) for n in range(rows))
    out = ({"treeSha256": hashlib.sha256(dump(tree).encode()).hexdigest()} if large else {"tree": tree})
    return {"name": name, "params": {"rows": rows, "country": country, "seed": hex_seed(seed),
                                     "fields": text_of(fields)}, "in": {}, "out": {"out": out}}


def hex_seed(seed):
    return seed if seed < 1 << 53 else f"0x{seed:X}"


def refusal(name, fields, key, **values):
    text = fields if isinstance(fields, str) else text_of(fields)
    return {"name": name, "params": {"fields": text}, "in": {},
            "error": {"key": f"generate.fake.data.errors.{key}", "values": values}}


# One field of each kind, with its settings as they are when left out, and with others
def every_kind():
    kinds = ["row", "name", "email", "company", "city", "address", "country", "number", "bool", "date",
             "words", "pattern", "uuid", "ip"]
    plain = [{"id": n, "name": k, "kind": k} for n, k in enumerate(kinds, 1)]
    return plain + [
        {"id": 20, "name": "from 5 down", "kind": "row", "first": 5, "step": -3},
        {"id": 21, "name": "first", "kind": "name", "part": "first"},
        {"id": 22, "name": "last", "kind": "name", "part": "last"},
        {"id": 23, "name": "price", "kind": "number", "from": -1.5, "to": 99.99, "decimals": 2},
        {"id": 24, "name": "mostly", "kind": "bool", "percent": 90, "empty": 25},
        {"id": 25, "name": "at", "kind": "date", "from": "1969-12-30", "to": "1970-01-02", "time": True},
        {"id": 26, "name": "word", "kind": "words", "count": 1},
        {"id": 27, "name": "plan", "kind": "oneOf", "items": ["free", "pro", "é \"quoted\"", ""]},
        {"id": 28, "name": "code", "kind": "pattern", "pattern": "\\A\\#A#a-\\\\é"},
        {"id": 29, "name": "six", "kind": "ip", "version": 6},
        {"id": 30, "name": "with others", "kind": "email", "empty": 50},
    ]


SEEDS = [0, 1, 2, 7, 42, 1000, 123456789, 1 << 32, (1 << 63) + 1, MASK]


def drawn():
    kinds = every_kind()
    cases = [case(f"every kind, {c}, seed {seed}", kinds, 3 if seed != 42 else 20, seed, c, seed != 42)
             for c in ("us", "ru", "jp") for seed in SEEDS]
    cases += [case(f"names, emails and places, {c}", [f for f in kinds if f["kind"] in
                   ("name", "email", "company", "city", "address")], 200, 9, c, True) for c in COUNTRIES]
    one = {"id": 1, "name": "n", "kind": "number"}
    wide = {"from": "-99999999999999999999", "to": "99999999999999999999"}
    cases += [
        case("one row", kinds[:4], 1),
        case("no fields: every row is an empty object", [], 3),
        case("64 fields", [{"id": 4294967295 - n, "name": f"f{n}", "kind": "number"} for n in range(64)], 5),
        case("100,000 rows", kinds[:6], 100000, 5, "gb", True),
        case("a list of one line takes no number", [{"id": 1, "name": "x", "kind": "oneOf", "items": ["a"]}], 3),
        case("decimals: 0", [one | {"from": 0, "to": 1}], 20),
        case("decimals: 18", [one | {"from": "-0.000000000000000002", "to": "0.000000000000000002",
                                     "decimals": 18}], 20),
        case("the largest range, over 64 bits", [one | wide], 20, 3),
        case("the largest range with 18 decimals", [one | wide | {"decimals": 18}], 20, 3),
        case("a range of one number", [one | {"from": 7, "to": 7}], 3),
        case("29 February, alone", [{"id": 1, "name": "d", "kind": "date", "from": "2024-02-29",
                                     "to": "2024-02-29"}], 3),
        case("29 February, in a range", [{"id": 1, "name": "d", "kind": "date", "from": "2024-02-28",
                                          "to": "2024-03-01"}], 20),
        case("the first and the last day there is", [{"id": 1, "name": "d", "kind": "date",
                                                      "from": "0001-01-01", "to": "9999-12-31"}], 20),
        case("a row's number past 64 bits", [{"id": 1, "name": "n", "kind": "row", "first":
             "18446744073709551615", "step": "99999999999999999999"}], 5),
        case("a row's number from under zero", [{"id": 1, "name": "n", "kind": "row", "first": -2,
                                                 "step": 1}], 5),
        case("Empty: 100 leaves nothing", [{"id": 1, "name": "n", "kind": "uuid", "empty": 100}], 20),
        case("an email from the full name, wherever the field is",
             [{"id": 1, "name": "e", "kind": "email"}, {"id": 9, "name": "b", "kind": "name"},
              {"id": 4, "name": "a", "kind": "name", "empty": 50}], 10, 0, "fr"),
        case("an email from a first name alone",
             [{"id": 1, "name": "e", "kind": "email"}, {"id": 2, "name": "a", "kind": "name", "part": "first"}],
             10, 0, "pl"),
        case("an email from a first and a last name in two fields",
             [{"id": 3, "name": "l", "kind": "name", "part": "last"}, {"id": 1, "name": "e", "kind": "email"},
              {"id": 2, "name": "f", "kind": "name", "part": "first"}], 10, 0, "is"),
    ]
    return cases


def passwords():
    def one(**settings):
        return [{"id": 3, "name": "password", "kind": "password", **settings}]
    only = {"upper": False, "digits": False, "symbols": False}
    return [
        case("a password, as it is at first", one(), 20, 42),
        case("a password of words", one(of="words"), 10, 42),
        case("a password of words, all of its settings",
             one(of="words", words=3, wordSeparator=" ", capitals=True, addDigit=True, empty=20), 20, 7),
        case("a password, all of its settings",
             one(length=24, symbolSet="own", ownSymbols="!?#", noLookAlikes=False, leaveOut="aeiou", letterFirst=True,
                 groups=True, groupSize=5, groupSeparator=" "), 20, 7),
        case("a password without one of each, in small letters", one(**only, oneOfEach=False, length=1), 20, 1),
        case("a password of 4, which are drawn again and again", one(length=4), 200, 1),
        case("a password of each set", [{"id": n, "name": s, "kind": "password", "symbolSet": s} for n, s in
                                        enumerate(("everywhere", "url", "shell", "file", "all"), 1)], 10, MASK),
        case("the longest password", one(length=256), 3, 1),
        case("the most words", one(of="words", words=64), 3, 1),
        case("10,000 rows of passwords", one(), 10000, 5, "us", True),
    ]


def refused_passwords():
    who = {"fieldRef": "3", "fieldName": "p"}

    def one(**settings):
        return [{"id": 3, "name": "p", "kind": "password", **settings}]

    def rule(name, key, settings, **values):
        try:
            PASSWORDS.Generator({"length": 16, **settings})
        except PASSWORDS.Refused as problem:
            said = problem.values.get("kind", "") + "Empty" if problem.key == "kindEmpty" else problem.key
            assert said == key, name
        else:
            raise AssertionError(name)
        return refusal(f"password: {name}", one(**settings), key, **who, **values)

    def out_of_range(key, value, most):
        return refusal(f"password: {key} {dump(value)}", one(**{key: value}), "settingRange", **who,
                       setting=key, least="1", most=str(most))

    def bad(name, settings, reason):
        return refusal(f"password: {name}", one(**settings), "fieldsInvalid", reason=reason)
    none = {"lower": False, "upper": False, "digits": False, "symbols": False}
    return [
        out_of_range("length", 0, 256), out_of_range("length", 257, 256), out_of_range("length", "16", 256),
        out_of_range("words", 65, 64), out_of_range("groupSize", 0, 64),
        rule("no kind of character", "noCharacters", none),
        rule("no lowercase letter left", "lowerEmpty", {"leaveOut": "abcdefghijkmnpqrstuvwxyz"}),
        rule("no uppercase letter left", "upperEmpty", {"leaveOut": "ABCDEFGHJKLMNPQRSTUVWXYZ"}),
        rule("no digit left", "digitsEmpty", {"leaveOut": "23456789"}),
        rule("no symbol left", "symbolsEmpty", {"leaveOut": "-._~"}),
        rule("no symbols of one's own", "ownEmpty", {"symbolSet": "own"}),
        rule("a symbol that isn't one", "ownInvalid", {"symbolSet": "own", "ownSymbols": "!é"}, character="é"),
        rule("a letter first, without letters", "noLetters", {"lower": False, "upper": False, "letterFirst": True}),
        rule("a separator that is too long", "separatorInvalid", {"groups": True, "groupSeparator": "-" * 17},
             most="16"),
        rule("letters between the words", "separatorLetters", {"of": "words", "wordSeparator": "a"}),
        rule("nothing between the words", "separatorNeeded", {"of": "words", "wordSeparator": ""}),
        rule("too short for one of each", "tooShort", {"length": 3}, length="3", least="4"),
        bad("made of something else", {"of": "letters"}, "of is characters or words"),
        bad("a set that there isn't", {"symbolSet": "email"},
            "symbolSet is one of everywhere, url, shell, file, all, own"),
        bad("a switch that is a number", {"lower": 1}, "lower is true or false"),
        bad("a text that is a number", {"leaveOut": 1}, "leaveOut is a text"),
        bad("a setting of another kind", {"count": 1}, "a field of the kind password has no setting count"),
    ]


def refused():
    a = {"id": 1, "name": "a", "kind": "uuid"}

    def one(kind, **settings):
        return [{"id": 3, "name": "a", "kind": kind, **settings}]
    who = {"fieldRef": "3", "fieldName": "a"}

    def setting(kind, key, value, least, most):
        return refusal(f"{kind}: {key} {dump(value)}", one(kind, **{key: value}), "settingRange", **who,
                       setting=key, least=str(least), most=str(most))

    def number(value, key="from", kind="number"):
        text = value if isinstance(value, str) else dump(value)
        return refusal(f"{kind}: {key} {dump(value)}", one(kind, **{key: value}), "numberInvalid", **who,
                       setting=key, text=text)

    def day(value):
        return refusal(f"date: {value}", one("date", **{"from": value}), "dateInvalid", **who,
                       setting="from", text=value)

    def bad(name, fields, reason):
        return refusal(name, fields, "fieldsInvalid", reason=reason)
    return [
        refusal("a newer version", '{"fakeVersion":2,"fields":[],"new":1}', "fieldsVersion", version="2"),
        refusal("an older version", '{"fakeVersion":0,"fields":[]}', "fieldsVersion", version="0"),
        bad("no version", '{"fields":[]}', "no fakeVersion"),
        bad("no list", '{"fakeVersion":1}', "no list of fields"),
        bad("not an object", "[]", "not an object"),
        bad("an unknown member", text_of([], more=1), "an unknown setting, more"),
        refusal("65 fields", [a | {"id": n, "name": str(n)} for n in range(1, 66)], "tooManyFields", limit="64"),
        refusal("one name twice: the second says so", [a, a | {"id": 2}], "nameTwice", fieldRef="2", fieldName="a"),
        bad("one id twice", [a, a | {"name": "b"}], "two fields have the id 1"),
        refusal("no name", [a | {"name": ""}], "nameEmpty", fieldRef="1"),
        bad("no id", [{"name": "a", "kind": "uuid"}], "a field has no id"),
        bad("an unknown kind", one("phone"), "field 3 has an unknown kind, phone"),
        bad("a setting of another kind", one("uuid", count=3), "a field of the kind uuid has no setting count"),
        setting("uuid", "empty", 101, 0, 100),
        setting("uuid", "empty", -1, 0, 100),
        setting("uuid", "empty", "5", 0, 100),
        setting("number", "decimals", 19, 0, 18),
        setting("bool", "percent", 0.5, 0, 100),
        setting("words", "count", 0, 1, 100),
        number("abc"), number(""), number("1e3"), number("1."), number("+1"), number("100000000000000000000"),
        number(1234567890123456), number("x", "step", "row"),
        refusal("number: more places than decimals", one("number", **{"from": "0.5"}), "tooPrecise", **who,
                setting="from", text="0.5", places="0"),
        refusal("number: from over to", one("number", **{"from": 3, "to": 2}), "rangeReversed", **who,
                **{"from": "3", "to": "2"}),
        refusal("date: from over to", one("date", **{"from": "2030-01-01"}), "rangeReversed", **who,
                **{"from": "2030-01-01", "to": "2029-12-31"}),
        day("2023-02-29"), day("2023-13-01"), day("0000-01-01"), day("2023-1-1"), day(""),
        refusal("one of: no items", one("oneOf", items=[]), "listEmpty", **who),
        refusal("one of: items left out", one("oneOf"), "listEmpty", **who),
        refusal("one of: 10,001 items", one("oneOf", items=["a"] * 10001), "tooManyItems", **who, limit="10000"),
        refusal("pattern: 1,001 bytes", one("pattern", pattern="#" * 1001), "patternLong", **who, limit="1000"),
        refusal("pattern: ends in one backslash", one("pattern", pattern="#\\\\\\"), "patternEnd", **who),
    ]


def write(path, value, check):
    text = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    if check:
        if json.loads(path.read_text(encoding="utf-8")) != json.loads(text):
            sys.exit(f"{path} differs")
        return
    path.parent.mkdir(exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")


# ---- the examples ---------------------------------------------------------------------------------

OP = "generate.fake.data"


def csv_text(rows):
    out = io.StringIO()
    lines = csv.writer(out, lineterminator="\r\n")
    lines.writerow([k for k, _ in rows[0]])
    lines.writerows([["" if v is None else v for _, v in row] for row in rows])
    return out.getvalue()


def json_text(rows):
    def one(v):
        return v if isinstance(v, Number) else json.dumps(v, ensure_ascii=False)
    items = ["  {\n" + ",\n".join(f"    {json.dumps(k)}: {one(v)}" for k, v in row) + "\n  }" for row in rows]
    return "[\n" + ",\n".join(items) + "\n]"


def example(name, tables, formatter, write_text):
    """Each table through one formatter: [the step's name, rows, seed, country, fields]"""
    nodes, wires, steps = {}, [], []
    for n, (step, rows, seed, country, fields) in enumerate(tables, 1):
        nodes[f"table{n}"] = {"type": "op", "op": OP, "opVersion": 1, "params": {
            "rows": rows, "country": country, "seed": seed, "fields": text_of(fields)}}
        nodes[f"text{n}"] = {"type": "op", "op": formatter, "opVersion": 1}
        wires.append({"from": f"table{n}.out", "to": f"text{n}.in"})
        table = Table(seed, country, fields)
        text = write_text([table.row(r) for r in range(rows)])
        steps.append({"name": step, "request": {"node": f"text{n}"},
                      "expect": {"outcome": "value", "out": {"text": text}}})
    return {"id": name, "source": SOURCE, "graph": {"nodes": nodes, "wires": wires}, "steps": steps}


def examples():
    people = [{"id": 1, "name": "id", "kind": "row"}, {"id": 2, "name": "customer", "kind": "name"},
              {"id": 3, "name": "email", "kind": "email", "empty": 20},
              {"id": 4, "name": "price", "kind": "number", "from": 1, "to": 99.99, "decimals": 2},
              {"id": 5, "name": "plan", "kind": "oneOf", "items": ["free", "pro"]}]
    kinds = [f for f in every_kind() if f["id"] < 20]
    kinds.append({"id": 15, "name": "one of", "kind": "oneOf", "items": ["small", "medium", "large"]})
    kinds.append({"id": 16, "name": "password", "kind": "password"})
    short = [{"id": 1, "name": "name", "kind": "name"}, {"id": 2, "name": "city", "kind": "city"}]
    return [
        example("table-as-csv", [["A row a customer", 5, 5, "us", people]], "format.csv.format", csv_text),
        example("every-kind", [["One row", 1, 1, "fr", kinds]], "format.json.format", json_text),
        example("same-seed", [["Seed 42", 3, 42, "us", short], ["Seed 42 again, with more rows", 5, 42, "us", short],
                              ["Seed 43", 3, 43, "us", short]], "format.csv.format", csv_text),
    ]


# ---- what the draws are like ---------------------------------------------------------------------

def fair(name, counts, choices, draws):
    """Each choice about as often as the others: chi-square within 5 standard deviations"""
    assert len(counts) <= choices, name
    want = draws / choices
    chi = sum((n - want) ** 2 for n in counts.values()) / want + (choices - len(counts)) * want
    off = (chi - (choices - 1)) / (2 * (choices - 1)) ** 0.5
    print(f"{name}: {len(counts)} of {choices} came, {off:+.2f} standard deviations")
    if abs(off) > 5:
        sys.exit(f"{name} isn't even")


def draws(n):
    def column(kind, country="us", seed=11, **settings):
        t = Table(seed, country, [{"id": 3, "name": "v", "kind": kind, **settings}])
        return [t.value(t.fields[0], r) for r in range(n)]
    count = collections.Counter
    for code in ("us", "ru", "jp"):
        c = COUNTRIES[code]
        for k, part in enumerate(("first", "last")):
            for which, pair in enumerate(c["pairs"]):
                t = Table(11, code, [{"id": 3, "name": "v", "kind": "name", "part": part}])
                got = [t.value(t.fields[0], r) for r in range(n)
                       if Stream(11, 0, r).choice(len(c["pairs"])) == which]
                fair(f"{code} {part} names {which + 1}", count(got), len(pair[k]), len(got))
        fair(f"{code} cities", count(column("city", code)), len(c["cities"]), n)
    fair("countries", count(column("country")), len(ARRAYS["kCountryNames"]), n)
    words = count(w for text in column("words") for w in text.split(" "))
    fair("words", words, len(ARRAYS["kLorem"]), n * 5)
    fair("numbers 0 to 100", count(column("number")), 101, n)
    fair("numbers -0.02 to 0.04", count(column("number", **{"from": "-0.02", "to": "0.04", "decimals": 2})), 7, n)
    fair("dates", count(column("date")), 3653, n)
    fair("one of 3", count(column("oneOf", items=["a", "b", "c"])), 3, n)
    fair("pattern #A", count(column("pattern", pattern="#A")), 260, n)
    fair("IPv4", count(column("ip")), 768, n)
    # With one of each, the kinds that are rare elsewhere come first more often (password-oracle.py, check_draws)
    first = count(p[0] for p in column("password", oneOfEach=False))
    fair("the first character of a password", first, 24 + 24 + 8, n)
    assert all(len(p) == 16 and len(set(p) & set("-._~")) for p in column("password"))
    fair("true 50", count(column("bool")), 2, n)
    assert set(column("bool", percent=0)) == {False} and set(column("bool", percent=100)) == {True}
    assert None not in column("uuid", empty=0) and set(column("uuid", empty=100)) == {None}
    share = column("uuid", empty=20).count(None) / n
    print(f"Empty 20: {share:.4f}")
    assert abs(share - 0.2) < 0.01
    assert len(set(column("uuid"))) == n

    nets = [ipaddress.ip_network(x) for x in ("192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "2001:db8::/32")]
    users = 0
    for code in COUNTRIES:
        t = Table(5, code, [{"id": 1, "name": "n", "kind": "name"}, {"id": 2, "name": "e", "kind": "email"},
                            {"id": 3, "name": "4", "kind": "ip"}, {"id": 4, "name": "6", "kind": "ip", "version": 6}])
        for r in range(n // 50):
            _, mail, four, six = (v for _, v in t.row(r))
            assert re.fullmatch(r"[a-z0-9]+(\.[a-z0-9]+)?@example\.(com|org|net)", mail), mail
            users += mail.startswith("user")
            for text in (four, six):
                ip = ipaddress.ip_address(text)
                assert str(ip) == text and any(ip in net for net in nets), text
    print(f"emails and addresses: {len(COUNTRIES)} countries, {n // 50} rows each, all kept for examples")


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--check", action="store_true")
    args.add_argument("--draws", type=int)
    a = args.parse_args()
    if a.draws:
        return draws(a.draws)
    for name, cases in (("made", drawn()), ("refused", refused()), ("passwords", passwords()),
                        ("refused-passwords", refused_passwords())):
        write(OP_DIR / f"vectors/{name}.json", {"source": SOURCE, "made": True, "cases": cases}, a.check)
    write(OP_DIR / "examples.json", {"$schema": "../../examples.schema.json", "examples": examples()}, a.check)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Web values: the expected outputs of Parse cookies, Compose cookie, Parse URI and Compose URI,
worked out outside the engine (the standard library only).

    python -I -B scripts/bitsmixer/web-oracle.py [--write] [--check]

This script reads cookies and URIs by its own code, written from the RFCs and ENGINE.md's "Web
values", and checks that reading against Python's modules where they follow the RFCs:

- **Cookies.** RFC 6265 5.2's reading of Set-Cookie and 5.4's of a Cookie header, 5.1.1's date
  algorithm, and 4.1's server syntax for the problems, all by hand: http.cookies.SimpleCookie is
  stricter than 5.2 and different from it (it refuses a header with a bad character instead of
  reading the rest, takes "Expires=" as written, joins nothing and drops a nameless cookie), and
  http.cookiejar's dates aren't 5.1.1's. So SimpleCookie checks only the cases that follow 4.1:
  their names, values and attributes must agree with this reading. Each date of the server's form
  (IMF-fixdate) is checked with email.utils.parsedate_to_datetime.
- **URIs.** RFC 3986 appendix B and 3.2 by hand. urllib.parse.urlsplit checks every URI this
  script reads: the same scheme, path and fragment, the same host (urllib lowercases it) and port;
  urllib can't tell an absent query or fragment from an empty one, nor an empty authority from
  none, so those come from the text alone. parse_qsl(keep_blank_values) checks the pairs (it
  gives "" where a part has no "=", this reading null), unquote the decoded parts, and
  ipaddress.IPv6Address each IPv6 host.
- **Composing.** By hand (quote can't keep a valid %XX unencoded); every composed URI is read
  back by urlsplit and must give the parts it was made of, and every composed cookie is read back
  by this script's own parser to the same record.

Without --write the vectors, examples and the graph scenario must hold what this script makes (as
JSON values: check-format lays them out); --write writes them.
"""
import email.utils
import http.cookies
import ipaddress
import json
import os
import re
import sys
import urllib.parse

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OPS = os.path.join(REPO, "src-shared", "ops")
MADE = "python -I -B scripts/bitsmixer/web-oracle.py --write"
SOURCE = ("scripts/bitsmixer/web-oracle.py: cookies read by RFC 6265 5.2 and 5.4 and URIs by RFC 3986, "
          "by the script's own code, checked with http.cookies, email.utils, urllib.parse and ipaddress")


class Refused(Exception):
    def __init__(self, key, **values):
        super().__init__(key)
        self.key = key
        self.values = {k: str(v) for k, v in values.items()}


def num(n):
    return {"number": str(n)}


def obj(*members):
    return {"object": [list(m) for m in members]}


# ---- text ---------------------------------------------------------------------------------------

def lower_ascii(s):
    return "".join(chr(ord(c) + 32) if "A" <= c <= "Z" else c for c in s)


def same_no_case(a, b):
    return lower_ascii(a) == lower_ascii(b)


def trim(s):
    return s.strip(" \t")


def code(cp):
    return "U+%04X" % cp


def char_words(c):
    cp = ord(c)
    if cp == 0x20:
        return "a space (U+0020)"
    if cp == 0x22:
        return "a double quote (U+0022)"
    if cp < 0x20 or 0x7F <= cp < 0xA0:
        return "a control character (%s)" % code(cp)
    return '"%s" (%s)' % (c, code(cp))


def short(s):
    return s if len(s) <= 40 else s[:40] + "…"


def quoted(s):
    return '"' + short(s) + '"'


def fix_utf8(b):
    """Bytes as text, each sequence that isn't UTF-8 as U+FFFD (the Encoding Standard's decoder,
    which Python's "replace" follows); and whether any was"""
    t = b.decode("utf-8", "replace")
    return t, t.encode("utf-8") != b


def is_digit(c):
    return "0" <= c <= "9"


def is_alpha(c):
    return "a" <= c <= "z" or "A" <= c <= "Z"


def hexv(c):
    return int(c, 16) if c in "0123456789abcdefABCDEF" else -1


def escape_at(s, i):
    return i + 2 < len(s) and s[i] == "%" and hexv(s[i + 1]) >= 0 and hexv(s[i + 2]) >= 0


def pct_decode(s, plus):
    """Bytes of the UTF-8 text with its escapes decoded; a lone "%" stays"""
    out = bytearray()
    b = s.encode("utf-8")
    i = 0
    while i < len(b):
        if b[i] == 0x25 and i + 2 < len(b) and chr(b[i + 1]) in "0123456789abcdefABCDEF" \
                and chr(b[i + 2]) in "0123456789abcdefABCDEF":
            out.append(int(b[i + 1:i + 3], 16))
            i += 3
            continue
        out.append(0x20 if plus and b[i] == 0x2B else b[i])
        i += 1
    return bytes(out)


def pairs_tree(pairs):
    return [obj(("name", n), ("value", v)) for n, v in pairs]


# ---- cookies (RFC 6265) -------------------------------------------------------------------------

TCHAR = set("!#$%&'*+-.^_`|~0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")
ATTRS = ["Expires", "Max-Age", "Domain", "Path", "Secure", "HttpOnly", "SameSite", "Partitioned"]
MEMBERS = ["expires", "maxAge", "domain", "path", "secure", "httpOnly", "sameSite", "partitioned"]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def cookie_octet(c):
    o = ord(c)
    return o == 0x21 or 0x23 <= o <= 0x2B or 0x2D <= o <= 0x3A or 0x3C <= o <= 0x5B or 0x5D <= o <= 0x7E


def bad_token(s):
    for i, c in enumerate(s):
        if c not in TCHAR:
            return i
    return None


def check_value(v):
    """(bad index, opens a quote, closes a quote) against 4.1.1's cookie-value"""
    lo, hi = 0, len(v)
    opens = v.startswith('"')
    closes = len(v) >= 2 and v.endswith('"')
    open_q = close_q = False
    if opens and closes:
        lo, hi = 1, len(v) - 1
    elif opens:
        open_q, lo = True, 1
    elif v.endswith('"'):
        close_q, hi = True, len(v) - 1
    for i in range(lo, hi):
        if not cookie_octet(v[i]):
            return i, open_q, close_q
    return None, open_q, close_q


def days_in(year, month):
    if month == 2:
        return 29 if (year % 4 == 0 and year % 100 != 0) or year % 400 == 0 else 28
    return 30 if month in (4, 6, 9, 11) else 31


def cookie_date(s):
    """RFC 6265 5.1.1: (year, month, day, hour, minute, second), or a reason in words"""
    def delim(c):
        o = ord(c)
        return o == 9 or 0x20 <= o <= 0x2F or 0x3B <= o <= 0x40 or 0x5B <= o <= 0x60 or 0x7B <= o <= 0x7E
    tokens = []
    cur = ""
    for c in s:
        if delim(c):
            if cur:
                tokens.append(cur)
            cur = ""
        else:
            cur += c
    if cur:
        tokens.append(cur)
    time = day = month = year = None
    for t in tokens:
        if time is None:
            m = re.match(r"(\d{1,2}):(\d{1,2}):(\d{1,2})(?!\d)", t, re.ASCII)
            if m:
                time = tuple(int(x) for x in m.groups())
                continue
        if day is None:
            m = re.match(r"(\d{1,2})(?!\d)", t, re.ASCII)
            if m:
                day = int(m.group(1))
                continue
        if month is None and len(t) >= 3:
            hit = [i for i, n in enumerate(MONTHS) if same_no_case(t[:3], n)]
            if hit:
                month = hit[0] + 1
                continue
        if year is None:
            m = re.match(r"(\d{2,4})(?!\d)", t, re.ASCII)
            if m:
                year = int(m.group(1))
                continue
    if year is not None and 70 <= year <= 99:
        year += 1900
    if year is not None and 0 <= year <= 69:
        year += 2000
    if time is None:
        return "it has no time of day as hh:mm:ss"
    if day is None:
        return "it has no day of the month"
    if month is None:
        return "it has no month"
    if year is None:
        return "it has no year"
    if day < 1 or day > 31:
        return "its day of the month is %d, outside 1 to 31" % day
    if year < 1601:
        return "its year is %d, before 1601" % year
    if time[0] > 23:
        return "its hour is %d, past 23" % time[0]
    if time[1] > 59:
        return "its minute is %d, past 59" % time[1]
    if time[2] > 59:
        return "its second is %d, past 59" % time[2]
    if day > days_in(year, month):
        return "%s %d has no day %d" % (MONTHS[month - 1], year, day)
    return (year, month, day) + time


def weekday(y, m, d):
    import datetime
    return datetime.date(y, m, d).weekday()


def imf(dt):
    y, m, d, hh, mm, ss = dt
    return "%s, %02d %s %04d %02d:%02d:%02d GMT" % (WEEKDAYS[weekday(y, m, d)], d, MONTHS[m - 1], y, hh, mm, ss)


def iso(dt):
    return "%04d-%02d-%02dT%02d:%02d:%02dZ" % dt


def check_imf(dt):
    text = imf(dt)
    got = email.utils.parsedate_to_datetime(text)
    assert (got.year, got.month, got.day, got.hour, got.minute, got.second) == dt, text
    assert email.utils.format_datetime(got, usegmt=True) == text, text
    return text


def line_of(raw):
    t = trim(raw)
    for name, h in (("set-cookie", "set"), ("cookie", "cookie")):
        if len(t) > len(name) and same_no_case(t[:len(name)], name):
            rest = trim(t[len(name):])
            if rest.startswith(":"):
                return h, trim(rest[1:])
    return None, t


def one_space(part):
    return len(part) >= 2 and part[0] == " " and part[1] not in " \t"


def pair_of(part):
    t = trim(part)
    probs = []
    if "=" not in t:
        probs.append("it's empty: a cookie with no name and no value, which browsers ignore (RFC 6265bis 5.6)"
                     if not t else
                     'it has no "=": browsers read it as a cookie with no name and this value (RFC 6265bis 5.6)')
        return "", t, probs
    raw_name, raw_value = part.lstrip(" \t").split("=", 1)
    name, value = trim(raw_name), trim(raw_value)
    if not name:
        probs.append("its name and value are empty: browsers ignore it" if not value else "its name is empty")
    k = bad_token(name)
    if k is not None:
        probs.append("its name holds %s, which a token can't hold" % char_words(name[k]))
    if raw_name != trim(raw_name) or (raw_value and raw_value[0] in " \t") or (raw_value and raw_value[-1] in " \t"):
        probs.append("white space around its name or value, which a server doesn't write")
    bad, oq, cq = check_value(value)
    if oq:
        probs.append("its value opens a double quote it doesn't close")
    if cq:
        probs.append("its value closes a double quote it doesn't open")
    if bad is not None:
        probs.append("its value holds %s, which a cookie value can't hold" % char_words(value[bad]))
    return name, value, probs


def attr_of(name):
    for k, a in enumerate(ATTRS):
        if same_no_case(name, a):
            return k
    return None


def parse_cookies(text, form="auto"):
    """(Cookies, Pairs) as trees"""
    if text.startswith("\ufeff"):
        text = text[1:]
    lines = []
    for raw in re.split(r"\r\n|\r|\n", text):
        h, t = line_of(raw)
        if t:
            lines.append((h, t))
    if not lines:
        raise Refused("empty")
    if form == "auto":
        heads = [h for h, _ in lines if h]
        if heads:
            is_set = heads[0] == "set"
        else:
            is_set = any(attr_of(trim(trim(p).split("=", 1)[0])) is not None
                         for _, t in lines for p in t.split(";")[1:])
    else:
        is_set = form == "setCookie"
    cookies, pairs = [], []
    if is_set:
        for h, t in lines:
            rec, name, value = set_cookie(h, t)
            cookies.append(rec)
            pairs.append((name, value))
    else:
        first = True
        made = []
        for h, t in lines:
            ps = t.split(";")
            pending = []
            for k, part in enumerate(ps):
                tt = trim(part)
                if first:
                    if "=" not in tt:
                        raise Refused("noPair", part=short(tt))
                    first = False
                if not tt:
                    note = ("a \";\" ends its line, which a Cookie header doesn't write" if k + 1 == len(ps)
                            else "an empty part (two \";\" together) follows it")
                    if k > 0 and made:
                        made[-1][2].append(note)
                    else:
                        pending.append(note)
                    continue
                name, value, probs = pair_of(part)
                if k > 0 and not one_space(part):
                    probs.append("the \";\" before it isn't followed by one space")
                if h == "set":
                    probs.append("its line starts with \"Set-Cookie:\", read as a Cookie header")
                probs += pending
                pending = []
                made.append((name, value, probs))
        for name, value, probs in made:
            cookies.append(obj(("name", name), ("value", value), ("form", "Cookie"), ("problems", probs)))
            pairs.append((name, value))
    return cookies, pairs_tree(pairs)


def set_cookie(h, t):
    ps = t.split(";")
    name, value, probs = pair_of(ps[0])
    if h == "cookie":
        probs.append("its line starts with \"Cookie:\", read as Set-Cookie")
    avs = []
    for k in range(1, len(ps)):
        tt = trim(ps[k])
        if not tt:
            probs.append("a \";\" ends it, which a server doesn't write" if k + 1 == len(ps)
                         else "an empty attribute (two \";\" together)")
            continue
        if not one_space(ps[k]):
            probs.append("the \";\" before %s isn't followed by one space" % quoted(trim(tt.split("=", 1)[0])))
        has_eq = "=" in tt
        an = trim(tt.split("=", 1)[0])
        av = trim(tt.split("=", 1)[1]) if has_eq else ""
        if len(ps[k].lstrip(" \t")) != len(an) + (1 + len(av) if has_eq else 0):
            probs.append("white space around the name or value of %s, which a server doesn't write" % quoted(an))
        a = attr_of(an)
        avs.append({"name": an, "value": av, "eq": has_eq, "attr": a, "other": a is None})
    for a in avs:
        if a["attr"] is None:
            continue
        kind, v = ATTRS[a["attr"]], a["value"]
        if kind == "Expires":
            dt = cookie_date(v)
            if isinstance(dt, str):
                a["other"] = True
                probs.append("Expires %s isn't a date (%s): browsers ignore it, so it's in other" % (quoted(v), dt))
            else:
                a["date"] = dt
                want = check_imf(dt)
                if v != want:
                    if len(v) == len(want) and v[3:] == want[3:]:
                        probs.append("Expires %s names the wrong weekday: the date is a %s" % (quoted(v), want[:3]))
                    else:
                        probs.append("Expires %s isn't in the form servers write (%s)" % (quoted(v), want))
        elif kind == "Max-Age":
            neg = v.startswith("-")
            ds = v[1:] if neg else v
            if not ds or not all(is_digit(c) for c in ds):
                a["other"] = True
                probs.append("Max-Age %s isn't a number: browsers ignore it, so it's in other" % quoted(v))
                continue
            digits = ds.lstrip("0") or "0"
            if len(digits) != len(ds):
                probs.append("Max-Age %s has leading zeros" % quoted(v))
            elif neg and digits == "0":
                probs.append('Max-Age "-0" is 0, which a server writes without the sign')
            a["maxAge"] = ("-" if neg and digits != "0" else "") + digits
        elif kind == "Domain":
            if not v:
                a["other"] = True
                probs.append("an empty Domain: browsers ignore it, so it's in other")
            elif v.startswith("."):
                probs.append("Domain %s starts with a dot, which RFC 6265 drops" % quoted(v))
        elif kind == "Path":
            if not v.startswith("/"):
                probs.append("Path %s doesn't start with \"/\": browsers use the request's own directory instead" % quoted(v))
        elif kind in ("Secure", "HttpOnly", "Partitioned"):
            if a["eq"]:
                probs.append("%s takes no value: %s is ignored" % (kind, quoted(v)))
        elif kind == "SameSite":
            if not any(same_no_case(v, x) for x in ("Strict", "Lax", "None")):
                probs.append("SameSite %s isn't Strict, Lax or None: browsers use their default" % quoted(v))
    for k, a in enumerate(avs):
        if a["attr"] is None or a["other"]:
            continue
        if any(b["attr"] == a["attr"] and not b["other"] for b in avs[k + 1:]):
            a["other"] = True
            probs.append("%s is given more than once: the last counts, the others are in other" % ATTRS[a["attr"]])
    members = [("name", name), ("value", value)]
    other_done = False
    for a in avs:
        if a["other"]:
            if not other_done:
                other_done = True
                members.append(("other", [obj(("name", b["name"]), ("value", b["value"] if b["eq"] else None),
                                              ("at", num(k))) for k, b in enumerate(avs) if b["other"]]))
            continue
        kind, m = ATTRS[a["attr"]], MEMBERS[a["attr"]]
        if kind == "Expires":
            members.append((m, obj(("text", a["value"]), ("date", iso(a["date"])))))
        elif kind == "Max-Age":
            members.append((m, num(a["maxAge"])))
        elif kind == "Domain":
            members.append((m, a["value"][1:] if a["value"].startswith(".") else a["value"]))
        elif kind in ("Path", "SameSite"):
            members.append((m, a["value"]))
        else:
            members.append((m, True))
    members.append(("form", "Set-Cookie"))
    spelled = [(MEMBERS[a["attr"]], a["name"]) for a in avs if not a["other"] and a["name"] != ATTRS[a["attr"]]]
    if spelled:
        members.append(("spelling", obj(*spelled)))
    members.append(("problems", probs))
    return obj(*members), name, value


def simple_cookie_check(text, cookies):
    """A Set-Cookie line that follows 4.1, read by http.cookies: its name, value and attributes"""
    c = http.cookies.SimpleCookie()
    c.load(line_of(text)[1])
    assert len(c) == 1, text
    (name, morsel), = c.items()
    rec = dict(cookies[0]["object"])
    assert rec["name"] == name and rec["value"] == morsel.coded_value, text
    for m, key in (("path", "path"), ("domain", "domain"), ("sameSite", "samesite")):
        if m in rec:
            assert morsel[key].lstrip(".") == rec[m], (text, m)
    if "maxAge" in rec:
        assert morsel["max-age"] == rec["maxAge"]["number"], text
    if "expires" in rec:
        assert morsel["expires"] == dict(rec["expires"]["object"])["text"], text
    for m, key in (("secure", "secure"), ("httpOnly", "httponly")):
        assert bool(morsel[key]) == (m in rec), (text, m)


# ---- composing cookies --------------------------------------------------------------------------

def compose_cookie(value, form="auto"):
    """The text Compose cookie writes for a JSON value"""
    if not isinstance(value, (dict, list)):
        raise Refused("notCookie", kind=kind_words(value))
    def form_of(it):
        f = it.get("form") if isinstance(it, dict) else None
        return {"Set-Cookie": True, "Cookie": False}.get(f) if isinstance(f, str) else None
    if form == "auto":
        if isinstance(value, dict):
            is_set = form_of(value) is not False
        else:
            is_set = any(isinstance(it, dict) and (form_of(it) is True or any(
                k not in ("name", "value", "problems", "form") for k in it)) for it in value)
    else:
        is_set = form == "setCookie"
    if not is_set:
        if isinstance(value, dict):
            if form_of(value) is not False:
                raise Refused("headerNeedsPairs")
            value = [value]
        out = []
        for k, it in enumerate(value):
            if not isinstance(it, dict):
                raise Refused("itemNotRecord", number=k + 1, kind=kind_words(it))
            if "name" not in it:
                raise Refused("noName")
            name = string_of(it["name"], "name")
            check_name(name)
            if it.get("value") is None:
                raise Refused("noValue", name=quoted(name))
            v = string_of(it["value"], "value")
            check_cookie_value(v, quoted(name))
            out.append(name + "=" + v)
        return "; ".join(out)
    if isinstance(value, dict):
        return one_set_cookie(value, 0)
    return "\n".join(one_set_cookie(it, k + 1) for k, it in enumerate(value))


def kind_words(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "a bool"
    if isinstance(v, (int, float)):
        return "a number"
    if isinstance(v, str):
        return "a string"
    if isinstance(v, list):
        return "a list"
    return "a record"


def string_of(v, member):
    if not isinstance(v, str):
        raise Refused("memberType", member=member, kind=kind_words(v), want="a string")
    return v


def check_name(name):
    if not name:
        raise Refused("nameEmpty")
    k = bad_token(name)
    if k is not None:
        raise Refused("nameChar", name=quoted(name), char=char_words(name[k]))


def check_cookie_value(v, q):
    bad, oq, cq = check_value(v)
    if oq or cq:
        raise Refused("valueQuote", name=q)
    if bad is not None:
        raise Refused("valueChar", name=q, char=char_words(v[bad]))


def check_av(v, attribute, q):
    for c in v:
        if ord(c) < 0x20 or ord(c) >= 0x7F or c == ";":
            raise Refused("attrChar", attribute=attribute, name=q, char=char_words(c))
    if v and (v[0] in " \t" or v[-1] in " \t"):
        raise Refused("attrSpace", attribute=attribute, name=q)


def wire_date(text):
    """The date ops' wire form, as far as these vectors use it: extended or basic, Z or an offset,
    a fraction; (utc tuple, has offset, has fraction)"""
    m = re.fullmatch(r"([+-]?\d{4,})-?(\d\d)-?(\d\d)T(\d\d):?(\d\d):?(\d\d)(\.\d+)?(Z|[+-]\d\d:?\d\d)?", text)
    if not m:
        return None
    import datetime
    y, mo, d, hh, mi, ss = (int(x) for x in m.groups()[:6])
    frac, off = m.group(7), m.group(8)
    if not off:
        return (y, mo, d, hh, mi, ss), False, bool(frac)
    mins = 0 if off == "Z" else (1 if off[0] == "+" else -1) * (int(off[1:3]) * 60 + int(off[-2:]))
    base = datetime.datetime(y, mo, d, hh, mi, ss) - datetime.timedelta(minutes=mins)
    return (base.year, base.month, base.day, base.hour, base.minute, base.second), True, bool(frac and int(frac[1:]))


def one_set_cookie(c, item):
    if not isinstance(c, dict):
        raise Refused("itemNotRecord", number=item, kind=kind_words(c))
    if "name" not in c:
        raise Refused("noName")
    name = string_of(c["name"], "name")
    check_name(name)
    q = quoted(name)
    if "value" not in c:
        raise Refused("noValue", name=q)
    value = string_of(c["value"], "value")
    check_cookie_value(value, q)
    names = dict(zip(MEMBERS, ATTRS))
    for key, m in c.items():
        if key == "spelling":
            if not isinstance(m, dict):
                raise Refused("memberType", member="spelling", kind=kind_words(m),
                              want="a record of attribute names as written")
            for sk, sv in m.items():
                sv = string_of(sv, "spelling's " + sk)
                if sk not in names or not same_no_case(sv, dict(zip(MEMBERS, ATTRS))[sk]):
                    raise Refused("spelling", member=quoted(sk), spelling=quoted(sv))
                names[sk] = sv
        elif key == "form":
            if m not in ("Set-Cookie", "Cookie"):
                raise Refused("memberType", member="form", kind=quoted(m) if isinstance(m, str) else kind_words(m),
                              want=chr(34) + "Set-Cookie" + chr(34) + " or " + chr(34) + "Cookie" + chr(34))
    avs, placed = [], []
    for key, m in c.items():
        if key in ("name", "value", "problems", "spelling", "form"):
            continue
        if key == "expires":
            if isinstance(m, dict):
                if "date" not in m:
                    raise Refused("expiresNoDate", name=q)
                text = string_of(m["date"], "expires.date")
            else:
                text = string_of(m, "expires")
            w = wire_date(text)
            if w is None:
                raise Refused("expiresDate", name=q, value=quoted(text))
            dt, has_off, frac = w
            if not has_off:
                raise Refused("expiresOffset", name=q)
            if frac:
                raise Refused("expiresFraction", name=q)
            if not 1601 <= dt[0] <= 9999:
                raise Refused("expiresYear", name=q, value=quoted(text))
            avs.append(names["expires"] + "=" + imf(dt))
        elif key == "maxAge":
            if isinstance(m, bool) or not isinstance(m, (int, float)):
                raise Refused("memberType", member="maxAge", kind=kind_words(m), want="a number")
            if not isinstance(m, int):
                raise Refused("maxAge", name=q, value=json.dumps(m))
            avs.append(names["maxAge"] + "=" + str(m))
        elif key in ("domain", "path"):
            v = string_of(m, key)
            check_av(v, key.capitalize(), q)
            avs.append("%s=%s" % (names[key], v))
        elif key in ("secure", "httpOnly", "partitioned"):
            if not isinstance(m, bool):
                raise Refused("memberType", member=key, kind=kind_words(m), want="a bool")
            if m:
                avs.append(names[key])
        elif key == "sameSite":
            v = string_of(m, key)
            if not any(same_no_case(v, x) for x in ("Strict", "Lax", "None")):
                raise Refused("sameSite", name=q, value=quoted(v))
            avs.append(names["sameSite"] + "=" + v)
        elif key == "other":
            if not isinstance(m, list):
                raise Refused("memberType", member="other", kind=kind_words(m), want="a list of { name, value } records")
            for it in m:
                if not isinstance(it, dict):
                    raise Refused("memberType", member="other", kind="a list holding " + kind_words(it),
                                  want="a list of { name, value } records")
                if "name" not in it:
                    raise Refused("otherNoName", name=q)
                an = string_of(it["name"], "other's name")
                if not an:
                    raise Refused("otherNoName", name=q)
                if "=" in an:
                    raise Refused("attrChar", attribute="The name of other attribute " + quoted(an), name=q,
                                  char=char_words("="))
                check_av(an, "The name of other attribute " + quoted(an), q)
                text = an
                if it.get("value") is not None:
                    v = string_of(it["value"], "other's value")
                    check_av(v, "Other attribute " + quoted(an), q)
                    text += "=" + v
                if "at" not in it:
                    avs.append(text)
                    continue
                a = it["at"]
                if isinstance(a, bool) or not isinstance(a, int) or a < 0:
                    raise Refused("memberType", member="other's at", kind=kind_words(a),
                                  want="a whole number 0 or more")
                placed.append((a, text))
        else:
            raise Refused("unknownMember", member=quoted(key))
    for a, text in sorted(placed, key=lambda x: x[0]):
        avs.insert(min(a, len(avs)), text)
    return name + "=" + value + "".join("; " + a for a in avs)


# ---- URIs (RFC 3986) ----------------------------------------------------------------------------

UNRESERVED = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
SUBDELIMS = set("!$&'()*+,;=")
ALLOWED = {
    "user": UNRESERVED | SUBDELIMS,
    "password": UNRESERVED | SUBDELIMS | {":"},
    "host": UNRESERVED | SUBDELIMS,
    "ip": UNRESERVED | SUBDELIMS | {":"},
    "path": UNRESERVED | SUBDELIMS | set(":@/"),
    "query": UNRESERVED | SUBDELIMS | set(":@/?"),
    "fragment": UNRESERVED | SUBDELIMS | set(":@/?"),
}
WORDS = {"user": "the user", "password": "the password", "host": "the host", "ip": "the host",
         "path": "the path", "query": "the query", "fragment": "the fragment"}


def bad_scheme(s):
    for i, c in enumerate(s):
        if is_alpha(c) or (i > 0 and (is_digit(c) or c in "+-.")):
            continue
        return i
    return None


def byte_at(text, i):
    return len(text[:i].encode("utf-8"))


def parse_uri(raw, plus=True):
    """(URI tree, Query tree); `raw` the input's bytes"""
    all_text, not_utf8 = fix_utf8(raw)
    probs = []
    if not_utf8:
        probs.append("the text isn't all UTF-8: U+FFFD stands for the bytes that aren't")
    lo, hi = 0, len(all_text)
    if all_text.startswith("\ufeff"):
        lo = 1
        probs.append("a byte order mark before the URI is left out")
    bom = lo
    while lo < hi and ord(all_text[lo]) <= 0x20:
        lo += 1
    while hi > lo and ord(all_text[hi - 1]) <= 0x20:
        hi -= 1
    if lo != bom or hi != len(all_text):
        probs.append("white space around the URI is left out")
    t = all_text[lo:hi]
    base = byte_at(all_text, lo)
    at = lambda i: base + byte_at(t, i)
    u = {}
    i = 0
    m = re.match(r"[^:/?#]*", t)
    if m.end() < len(t) and t[m.end()] == ":":
        s = t[:m.end()]
        if not s:
            raise Refused("emptyScheme")
        k = bad_scheme(s)
        if k is not None:
            raise Refused("badScheme", scheme=short(s), char=char_words(s[k]))
        u["scheme"] = lower_ascii(s)
        i = m.end() + 1
    if t[i:i + 2] == "//":
        i += 2
        m = re.compile(r"[^/?#]*").match(t, i)
        authority(t[i:m.end()], i, u, probs, at)
        i = m.end()
    m = re.compile(r"[^?#]*").match(t, i)
    u["path"] = t[i:m.end()]
    u["pathAt"] = i
    i = m.end()
    if i < len(t) and t[i] == "?":
        j = t.find("#", i + 1)
        j = len(t) if j < 0 else j
        u["query"], u["queryAt"] = t[i + 1:j], i + 1
        i = j
    if i < len(t) and t[i] == "#":
        u["fragment"], u["fragmentAt"] = t[i + 1:], i + 1
    ip = u.get("ipv6") or u.get("ipvFuture")
    for part, key in (("user", "user"), ("password", "password"), ("ip" if ip else "host", "host"),
                      ("path", "path"), ("query", "query"), ("fragment", "fragment")):
        if key not in u:
            continue
        s, s_at = u[key], u[key + "At"]
        first, count = None, 0
        for k, c in enumerate(s):
            if c == "%":
                if not escape_at(s, k):
                    probs.append('%s has a "%%" at byte %d without two hex digits after it'
                                 % (WORDS[part], at(s_at) + byte_at(s, k)))
            elif ord(c) >= 0x80 or c not in ALLOWED[part]:
                if first is None:
                    first = k
                count += 1
        if count:
            w = "%s holds %s" % (WORDS[part], char_words(s[first]))
            if count > 1:
                w += " and %d more" % (count - 1)
            probs.append(w + ", which RFC 3986 doesn't allow there unencoded")
    pairs = []
    query_bad = False
    if "query" in u:
        for part in u["query"].split("&"):
            if not part:
                continue
            n, eq, v = part.partition("=")
            dn, bn = fix_utf8(pct_decode(n, plus))
            dv, bv = fix_utf8(pct_decode(v, plus)) if eq else (None, False)
            query_bad = query_bad or bn or bv
            pairs.append((dn, dv))
        # parse_qsl agrees where every escape is valid UTF-8
        if "%" not in u["query"] or all(escape_at(u["query"], k) for k, c in enumerate(u["query"]) if c == "%"):
            want = urllib.parse.parse_qsl(u["query"], keep_blank_values=True, errors="replace")
            if not plus:
                want = [(urllib.parse.unquote(n, errors="replace"), urllib.parse.unquote(v, errors="replace"))
                        for n, _, v in (p.partition("=") for p in u["query"].split("&") if p)]
            assert want == [(n, v if v is not None else "") for n, v in pairs], (raw, want, pairs)
    if query_bad:
        probs.append("the query's pairs decoded aren't all UTF-8: U+FFFD stands for the bytes that aren't "
                     "(the query member keeps them)")
    members = []
    for key in ("scheme", "user", "password", "host"):
        if key in u:
            members.append((key, u[key]))
    if u.get("ipv6"):
        members.append(("ipv6", True))
    if u.get("ipvFuture"):
        members.append(("ipvFuture", True))
    if "port" in u:
        members.append(("port", num(u["port"])))
    for key in ("path", "query", "fragment"):
        if key in u:
            members.append((key, u[key]))
    dec = []
    for key, words in (("user", "the user"), ("password", "the password"), ("host", "the host"),
                       ("path", "the path"), ("fragment", "the fragment")):
        if key in u:
            d, bad = fix_utf8(pct_decode(u[key], False))
            s = u[key]
            z = ipv6_zone(s) if key == "host" and u.get("ipv6") else None
            if z is not None:
                # An IPv6 zone: "%25" or a lone "%" before it, as Compose URI writes it
                k, written = z
                d, bad = fix_utf8(s[:k].encode() + b"%" + pct_decode(s[k + (3 if written else 1):], False))
                if written and "%" not in s[k + 3:] and "%" not in s[:k]:
                    assert d == urllib.parse.unquote(s, errors="replace"), (raw, key)
            elif "%" not in s or all(escape_at(s, k) for k, c in enumerate(s) if c == "%"):
                assert d == urllib.parse.unquote(u[key], errors="replace"), (raw, key)
            dec.append((key, d))
            if bad:
                probs.append("%s decoded isn't UTF-8: U+FFFD stands for the bytes that aren't" % words)
    members.append(("decoded", obj(*dec)))
    members.append(("problems", probs))
    urlsplit_check(t, u)
    return obj(*members), pairs_tree(pairs)


def authority(a, a_at, u, probs, at):
    hp, hp_at = a, a_at
    if "@" in a:
        k = a.rfind("@")
        ui = a[:k]
        if "@" in ui:
            probs.append('the user information holds "@", which RFC 3986 doesn\'t allow there: the last "@" ends it')
        user, colon, pw = ui.partition(":")
        u["user"], u["userAt"] = user, a_at
        if colon:
            u["password"], u["passwordAt"] = pw, a_at + len(user) + 1
        hp, hp_at = a[k + 1:], a_at + k + 1
    port_text, has_port = "", False
    if hp.startswith("["):
        close = hp.find("]")
        if close < 0:
            raise Refused("unclosedBracket", offset=at(hp_at))
        inside, after = hp[1:close], hp[close + 1:]
        if after and not after.startswith(":"):
            raise Refused("afterBracket", text=short(after), offset=at(hp_at + close + 1))
        if after:
            has_port, port_text = True, after[1:]
        u["host"], u["hostAt"] = inside, hp_at + 1
        if inside[:1] in ("v", "V"):
            u["ipvFuture"] = True
            if not re.fullmatch(r"[vV][0-9A-Fa-f]+\.[A-Za-z0-9\-._~!$&'()*+,;=:]+", inside):
                probs.append("the host %s isn't an IPvFuture literal (v, hex digits, a dot, then the address)"
                             % quoted(inside))
        else:
            u["ipv6"] = True
            addr = inside
            if "%" in inside:
                pct = inside.find("%")
                addr = inside[:pct]
                if inside[pct:pct + 3] != "%25" or pct + 3 == len(inside):
                    probs.append('the host\'s zone isn\'t written as RFC 6874 writes it: "%25" and then the zone')
            try:
                ipaddress.IPv6Address(addr)
                ok = True
            except ValueError:
                ok = False
            if not ok:
                probs.append("the host %s isn't an IPv6 address" % quoted(addr))
    else:
        host, colon, rest = hp.partition(":")
        u["host"], u["hostAt"] = host, hp_at
        if colon:
            has_port, port_text = True, rest
    if has_port:
        if not port_text:
            probs.append('the port is empty (a ":" with no digits): it\'s left out')
            return
        for k, c in enumerate(port_text):
            if not is_digit(c):
                v6 = not u.get("ipv6") and ":" in port_text
                raise Refused("portIpv6" if v6 else "portDigits", port=short(port_text), char=char_words(c))
        d = port_text.lstrip("0") or "0"
        if len(d) > 5 or int(d) > 65535:
            raise Refused("portRange", port=short(port_text))
        u["port"] = int(d)
        if len(d) != len(port_text):
            probs.append("the port %s has leading zeros" % quoted(port_text))


def urlsplit_check(t, u):
    """urllib's reading of the same text: the parts it can tell"""
    if any(ord(c) < 0x21 for c in t) or "\\" in t:
        return
    try:
        s = urllib.parse.urlsplit(t)
        port = s.port
    except ValueError:
        return
    assert s.scheme == u.get("scheme", ""), (t, s)
    assert s.path == u["path"], (t, s)
    assert s.query == u.get("query", ""), (t, s)
    assert s.fragment == u.get("fragment", ""), (t, s)
    if "host" in u and u["host"]:
        assert s.hostname == u["host"].lower(), (t, s)
        assert s.username == u.get("user") and s.password == u.get("password"), (t, s)
    if "port" in u:
        assert port == u["port"], (t, s)


# ---- composing URIs -----------------------------------------------------------------------------

def encode_part(s, part):
    out = ""
    b = s.encode("utf-8")
    i = 0
    while i < len(b):
        c = chr(b[i])
        if c == "%" and i + 2 < len(b) and chr(b[i + 1]) in "0123456789abcdefABCDEF" \
                and chr(b[i + 2]) in "0123456789abcdefABCDEF":
            out += b[i:i + 3].decode()
            i += 3
            continue
        if b[i] < 0x80 and c != "%" and c in ALLOWED[part]:
            out += c
        else:
            out += "%%%02X" % b[i]
        i += 1
    return out


def encode_query_text(s, plus, name):
    out = ""
    for byte in s.encode("utf-8"):
        c = chr(byte)
        if c == " " and plus:
            out += "+"
        elif byte < 0x80 and c not in "%&" and not (name and c == "=") and not (plus and c == "+") \
                and c in ALLOWED["query"]:
            out += c
        else:
            out += "%%%02X" % byte
    return out


def ipv6_zone(h):
    """(the zone's "%", whether "%25" is written there) when the text before it is an IPv6 address;
    none when nothing is after the "%" or the "%25": an empty zone isn't one"""
    k = h.find("%")
    if k < 0 or h[k:] in ("%", "%25"):
        return None
    try:
        ipaddress.IPv6Address(h[:k])
    except ValueError:
        return None
    return k, h[k:k + 3] == "%25"


def ip_literal(h):
    """An IP literal's text: an IPv6 zone's "%" as "%25" unless written so already; what needs
    encoding in an IPv6 address (before any "%") refused"""
    if h[:1] not in ("v", "V"):
        for c in h.split("%")[0]:
            if ord(c) >= 0x80 or c not in ALLOWED["ip"]:
                raise Refused("ipLiteralChar", host=short(h), char=char_words(c))
    z = ipv6_zone(h)
    if z is None:
        return encode_part(h, "ip")
    k, written = z
    return encode_part(h[:k], "ip") + "%25" + encode_part(h[k + (3 if written else 1):], "ip")


def compose_uri(rec, pairs=None, plus=True):
    if not isinstance(rec, dict):
        raise Refused("notUri", kind=kind_words(rec))
    parts = {}
    ip = False
    for key, m in rec.items():
        if key in ("decoded", "problems"):
            continue
        if key in ("ipv6", "ipvFuture"):
            if not isinstance(m, bool):
                raise Refused("memberType", member=key, kind=kind_words(m), want="a bool")
            ip = ip or m
            continue
        if key == "port":
            if isinstance(m, bool) or not (isinstance(m, int) or isinstance(m, str)):
                raise Refused("memberType", member="port", kind=kind_words(m), want="a whole number 0 to 65535")
            t = str(m)
            if not (t and len(t) <= 5 and all(is_digit(c) for c in t)) or int(t) > 65535:
                raise Refused("portRange", port=quoted(t))
            parts["port"] = str(int(t))
            continue
        if key not in ("scheme", "user", "password", "host", "path", "query", "fragment"):
            raise Refused("unknownMember", member=quoted(key))
        if m is None:
            continue
        if not isinstance(m, str):
            raise Refused("memberType", member=key, kind=kind_words(m), want="a string")
        parts[key] = m
    if pairs is not None:
        if not isinstance(pairs, list):
            raise Refused("queryNotPairs", kind=kind_words(pairs))
        q = []
        for k, it in enumerate(pairs):
            if not isinstance(it, dict) or not isinstance(it.get("name"), str) or \
                    ("value" in it and it["value"] is not None and not isinstance(it["value"], str)):
                raise Refused("queryItem", number=k + 1)
            w = encode_query_text(it["name"], plus, True)
            if it.get("value") is not None:
                w += "=" + encode_query_text(it["value"], plus, False)
            q.append(w)
        parts["query"] = "&".join(q)
    out = ""
    if "scheme" in parts:
        s = parts["scheme"]
        if not s:
            raise Refused("emptyScheme")
        k = bad_scheme(s)
        if k is not None:
            raise Refused("badScheme", scheme=short(s), char=char_words(s[k]))
        out += s + ":"
    path = encode_part(parts.get("path", ""), "path")
    if "host" in parts:
        out += "//"
        if "user" in parts or "password" in parts:
            if "user" in parts:
                out += encode_part(parts["user"], "user")
            if "password" in parts:
                out += ":" + encode_part(parts["password"], "password")
            out += "@"
        h = parts["host"]
        out += "[" + ip_literal(h) + "]" if ip or ":" in h else encode_part(h, "host")
        if "port" in parts:
            out += ":" + parts["port"]
        if path and not path.startswith("/"):
            raise Refused("pathNotAbsolute", path=short(path))
    else:
        if "user" in parts or "password" in parts or "port" in parts:
            raise Refused("noHost")
        if path.startswith("//"):
            raise Refused("pathDoubleSlash", path=short(path))
        if "scheme" not in parts and ":" in path.split("/")[0]:
            raise Refused("colonFirstSegment", path=short(path))
    out += path
    if "query" in parts:
        out += "?" + (parts["query"] if pairs is not None else encode_part(parts["query"], "query"))
    if "fragment" in parts:
        out += "#" + encode_part(parts["fragment"], "fragment")
    # urllib reads it back to the same parts, decoded
    try:
        s = urllib.parse.urlsplit(out)
    except ValueError:
        return out
    assert s.scheme == lower_ascii(parts.get("scheme", "")), out
    assert urllib.parse.unquote(s.path) == urllib.parse.unquote(path), out
    if "fragment" in parts:
        assert urllib.parse.unquote(s.fragment) == urllib.parse.unquote(encode_part(parts["fragment"], "fragment")), out
    return out


# ---- the cases ----------------------------------------------------------------------------------

def tree_of(cookies):
    return cookies


def case(name, params, ins, outs=None, err=None):
    c = {"name": name, "params": params, "in": ins}
    if err is not None:
        c["error"] = err
    else:
        c["out"] = outs
    return c


def err_of(op, r, values=True):
    e = {"key": "%s.errors.%s" % (op, r.key)}
    if values and r.values:
        e["values"] = r.values
    return e


LOGIN = ("Set-Cookie: __Host-session=8f3a9c1e2b7d4f60a1c9e3b5d7f20864; Path=/; Secure; HttpOnly; SameSite=Lax\n"
         "Set-Cookie: csrftoken=QmFzZTY0VG9rZW5Gb3JUZXN0czEyMzQ1Njc4; Expires=Thu, 09 Dec 2027 10:15:00 GMT; "
         "Max-Age=31449600; Path=/; SameSite=Lax\n"
         "Set-Cookie: remember_me=1; Expires=Wed, 09 Jun 2027 10:15:00 GMT; Path=/; Secure; HttpOnly\n"
         "Set-Cookie: tracking=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Domain=.example.test; Path=/\n"
         "Set-Cookie: theme=dark; Path=/; SameSite=Strict; Partitioned; Secure\n"
         "Set-Cookie: lang=en-US; Path=/; Domain=example.test; Priority=High\n")
BROWSER = "; ".join(["_ga=GA1.1.1234567890.1765000000", "_gid=GA1.1.987654321.1765100000", "sid=8f3a9c1e2b7d4f60",
                     "csrftoken=QmFzZTY0VG9rZW4", "lang=en-US", "theme=dark", "tz=Europe%2FAthens", "consent=yes",
                     "ab_test=variant_b", "cart=3", "last_seen=1765187200", "remember_me=1", "prefs=%7B%22a%22%3A1%7D",
                     "region=eu-west", "beta=", "visits=42", "utm_source=newsletter", "utm_medium=email",
                     "session_start=1765187000", "_ga=GA1.1.dup"])


def cookie_parse_cases():
    op = "web.cookie.parse"
    cases = []

    def add(name, text, form="auto", check_simple=False):
        params = {} if form == "auto" else {"form": form}
        try:
            cookies, pairs = parse_cookies(text, form)
        except Refused as r:
            cases.append(case(name, params, {"in": {"text": text}}, err=err_of(op, r)))
            return None
        if check_simple:
            simple_cookie_check(text, cookies)
        cases.append(case(name, params, {"in": {"text": text}},
                          {"cookies": {"tree": cookies}, "pairs": {"tree": pairs}}))
        return cookies

    # RFC 6265 section 3.1's examples
    add("RFC 6265 3.1: a session cookie", "Set-Cookie: SID=31d4d96e407aad42", "setCookie", True)
    add("RFC 6265 3.1: Path and Domain", "Set-Cookie: SID=31d4d96e407aad42; Path=/; Domain=example.com", check_simple=True)
    add("RFC 6265 3.1: Secure and HttpOnly", "Set-Cookie: SID=31d4d96e407aad42; Path=/; Secure; HttpOnly", check_simple=True)
    add("RFC 6265 3.1: two cookies, two lines",
        "Set-Cookie: SID=31d4d96e407aad42; Path=/; Secure; HttpOnly\n"
        "Set-Cookie: lang=en-US; Path=/; Domain=example.com")
    add("RFC 6265 3.1: the Cookie header that follows", "Cookie: SID=31d4d96e407aad42; lang=en-US")
    add("RFC 6265 3.1: Expires", "Set-Cookie: lang=en-US; Expires=Wed, 09 Jun 2021 10:18:14 GMT", check_simple=True)
    add("RFC 6265 3.1: removed by a past date", "Set-Cookie: lang=; Expires=Sun, 06 Nov 1994 08:49:37 GMT", check_simple=True)
    add("RFC 6265 5.4's Cookie header", "SID=31d4d96e407aad42; lang=en-US")
    # The lenient dates (5.1.1)
    for label, d in [("RFC 850's two-digit year", "Wednesday, 09-Jun-21 10:18:14 GMT"),
                     ("asctime's", "Wed Jun  9 10:18:14 2021"),
                     ("no weekday, lower-case month", "9 jun 2021 10:18:14"),
                     ("year 69 is 2069", "Sun, 09 Jun 69 10:18:14 GMT"),
                     ("year 70 is 1970", "Tue, 09 Jun 70 10:18:14 GMT"),
                     ("one-digit time fields", "Wed, 09 Jun 2021 1:2:3 GMT"),
                     ("without GMT", "Wed, 09 Jun 2021 10:18:14"),
                     ("the wrong weekday", "Thu, 09 Jun 2021 10:18:14 GMT"),
                     ("a leap day", "Sat, 29 Feb 2020 23:59:59 GMT"),
                     ("missing seconds", "Wed, 09 Jun 2021 10:18 GMT"),
                     ("a bad day: June 31", "Thu, 31 Jun 2021 10:18:14 GMT"),
                     ("a day past 31", "Wed, 32 Jun 2021 10:18:14 GMT"),
                     ("not a leap year", "Mon, 29 Feb 2021 10:18:14 GMT"),
                     ("the hour 24", "Wed, 09 Jun 2021 24:00:00 GMT"),
                     ("the year 1600", "Wed, 09 Jun 1600 10:18:14 GMT"),
                     ("no month", "Wed, 09 2021 10:18:14 GMT"),
                     ("no year", "Wed, 09 Jun 10:18:14 GMT"),
                     ("no day", "Jun 2021 10:18:14"),
                     ("a three-digit year", "Wed, 09 Jun 202 10:18:14 GMT")]:
        add("Expires, " + label, "Set-Cookie: id=a3fWa; Expires=" + d)
    # Names, values, separators
    add("duplicate names kept, in order", "a=1; b=2; a=3")
    add("empty values", "a=; b=")
    add("a value in double quotes", 'Set-Cookie: q="abc"; Path=/', check_simple=True)
    add("a quoted value with a space", 'q="a b"; r=1')
    add("an opening quote alone", 'q="abc; r=1')
    add("a closing quote alone", 'q=abc"; r=1')
    add("= inside a value", "token=a=b=c; x=1")
    add("a cookie without a value: nameless", "a=1; flag; b=2")
    add("Set-Cookie of a nameless cookie", "Set-Cookie: abc; Path=/")
    add("Set-Cookie with an empty name and value", "Set-Cookie: =; Path=/")
    add("an empty name", "=abc; b=1")
    add("a name that isn't a token", "user name=x; a@b=1")
    add("white space around =", "a = 1; b= 2")
    add("no space after ;", "a=1;b=2")
    add("two spaces after ;", "a=1;  b=2")
    add("a ; at the end", "a=1; b=2;")
    add("two ; together", "a=1;; b=2")
    add("a value with a comma and a backslash", "list=a,b; path=c\\d")
    add("Unicode in a value", "name=Αθήνα; x=1")
    add("a tab inside a value", "a=b\tc; x=1")
    # Set-Cookie attributes
    add("Max-Age", "Set-Cookie: s=1; Max-Age=3600", check_simple=True)
    add("Max-Age 0", "Set-Cookie: s=1; Max-Age=0")
    add("Max-Age negative", "Set-Cookie: s=1; Max-Age=-1")
    add("Max-Age with leading zeros", "Set-Cookie: s=1; Max-Age=007")
    add("Max-Age -0", "Set-Cookie: s=1; Max-Age=-0")
    add("Max-Age past 2^64", "Set-Cookie: s=1; Max-Age=99999999999999999999999")
    add("Max-Age that isn't a number: in other", "Set-Cookie: s=1; Max-Age=abc; Path=/")
    add("Max-Age empty: in other", "Set-Cookie: s=1; Max-Age=")
    add("Max-Age +5: in other", "Set-Cookie: s=1; Max-Age=+5")
    add("Domain with a leading dot", "Set-Cookie: s=1; Domain=.example.com")
    add("Domain empty: in other", "Set-Cookie: s=1; Domain=; Path=/")
    add("Path not starting with /", "Set-Cookie: s=1; Path=docs")
    add("Path empty", "Set-Cookie: s=1; Path=")
    add("Secure with a value", "Set-Cookie: s=1; Secure=yes")
    add("SameSite values as written", "Set-Cookie: s=1; SameSite=lax\nSet-Cookie: t=2; SameSite=Strict\n"
        "Set-Cookie: u=3; SameSite=None; Secure")
    add("SameSite unknown", "Set-Cookie: s=1; SameSite=Bogus")
    add("Partitioned", "Set-Cookie: __Host-p=1; Path=/; Secure; Partitioned")
    add("unknown attributes in other, in order", "Set-Cookie: s=1; Priority=High; Path=/; Comment; Version=1")
    add("attribute names in any case", "Set-Cookie: s=1; path=/; DOMAIN=example.com; secure; HTTPONLY; max-age=60")
    for spelled in SPELLINGS:
        add("attribute names spelled " + spelled[0], spelled[1])
    add("PHP's lowercase path", "Set-Cookie: PHPSESSID=abc; path=/; HttpOnly")
    add("unknown attributes keep their places", "Set-Cookie: a=1; Comment=x; Path=/; Version=1")
    add("white space around an attribute's =", "Set-Cookie: a=1; Path = /; Comment= x")
    add("white space before a ;", "Set-Cookie: a=1 ; Path=/ ; Secure ; Comment ; HttpOnly")
    add("white space before a ; in a Cookie header", "a=1 ; b=2")
    add("an empty first part: a cookie browsers ignore", "Set-Cookie: ; Path=/")
    add("Path twice: the last counts", "Set-Cookie: s=1; Path=/a; Path=/b")
    add("Expires twice, the last not a date", "Set-Cookie: s=1; Expires=Wed, 09 Jun 2021 10:18:14 GMT; Expires=never")
    add("Expires twice, both dates", "Set-Cookie: s=1; Expires=Wed, 09 Jun 2021 10:18:14 GMT; Expires=Thu, 10 Jun 2021 10:18:14 GMT")
    add("an empty attribute and a ; at the end", "Set-Cookie: s=1;; Path=/;")
    add("no space after ; before an attribute", "Set-Cookie: s=1;Path=/;Secure")
    # Forms
    add("Auto: an attribute in lower case makes it Set-Cookie", "s=1; path=/")
    add("Auto: an unknown name after ; is a Cookie header", "s=1; foo=bar")
    add("Cookie header chosen for Set-Cookie text", "s=1; Path=/; Secure", "cookie")
    add("Set-Cookie chosen for a Cookie header", "a=1; b=2", "setCookie")
    add("Auto: the first header name decides", "Cookie: a=1\nSet-Cookie: b=2; Path=/")
    add("a Cookie: line read as Set-Cookie", "Set-Cookie: a=1; Path=/\nCookie: b=2")
    add("header names in any case, CR LF lines", "set-cookie: a=1; Path=/\r\nSET-COOKIE :b=2; Path=/\r\n")
    add("HTTP/2's several Cookie lines", "cookie: a=1; b=2\ncookie: c=3")
    add("a byte order mark and blank lines", "\ufeff\n\nSet-Cookie: a=1; Path=/\n\n")
    # Captures
    add("a browser's Cookie header with 20 pairs", "Cookie: " + BROWSER)
    add("a login response's Set-Cookie headers", LOGIN)
    # Refusals
    add("empty", "")
    add("only white space", "  \n\t\n")
    add("only a header name", "Cookie:")
    add("a Cookie header whose first part has no =", "hello world")
    add("a Cookie header starting with ;", "; a=1")
    return cases


COMPOSE_TRIPS = [
    "SID=31d4d96e407aad42",
    "SID=31d4d96e407aad42; Path=/; Domain=example.com",
    "SID=31d4d96e407aad42; Path=/; Secure; HttpOnly",
    "lang=en-US; Expires=Wed, 09 Jun 2021 10:18:14 GMT",
    "lang=; Expires=Sun, 06 Nov 1994 08:49:37 GMT",
    'q="abc"; Max-Age=3600; SameSite=Lax',
    "s=1; Max-Age=0; Path=/",
    "s=1; HttpOnly; Path=/docs; Secure; Partitioned; SameSite=None",
    "s=1; Priority=High; Comment; Path=/",
    "PHPSESSID=abc; path=/; HttpOnly",
    "a=1; Comment=x; Path=/; Version=1",
]

# Every attribute in lower case, in capitals and mixed: the names come back as written
SPELLINGS = [
    ("in lower case", "Set-Cookie: s=1; expires=Wed, 09 Jun 2027 10:18:14 GMT; max-age=60; domain=example.com; "
                      "path=/; secure; httponly; samesite=Lax; partitioned"),
    ("in capitals", "Set-Cookie: s=1; EXPIRES=Wed, 09 Jun 2027 10:18:14 GMT; MAX-AGE=60; DOMAIN=example.com; "
                    "PATH=/; SECURE; HTTPONLY; SAMESITE=Lax; PARTITIONED"),
    ("mixed", "Set-Cookie: s=1; ExPiReS=Wed, 09 Jun 2027 10:18:14 GMT; mAx-AgE=60; Domain=example.com; "
              "pAtH=/; sEcUrE; httpOnly; SameSITE=Lax; Partitioned"),
]
COMPOSE_TRIPS += [s[1][len("Set-Cookie: "):] for s in SPELLINGS]


def cookie_compose_cases():
    op = "web.cookie.compose"
    cases = []

    def add(name, value, form="auto", text=None):
        params = {} if form == "auto" else {"form": form}
        src = text if text is not None else json.dumps(value, ensure_ascii=False)
        try:
            out = compose_text(src, form)
        except Refused as r:
            cases.append(case(name, params, {"in": {"text": src}}, err=err_of(op, r)))
            return None
        cases.append(case(name, params, {"in": {"text": src}}, {"out": {"text": out}}))
        return out

    # Round trips: Parse cookies' record of text that follows 4.1 composes to the same text
    for text in COMPOSE_TRIPS:
        cookies, _ = parse_cookies(text, "setCookie")
        rec = to_json(cookies[0])
        assert not rec["problems"], (text, rec["problems"])
        out = add("round trip: " + text, rec)
        assert out == text, (out, text)
    lines = LOGIN.replace("Set-Cookie: ", "").rstrip("\n")
    cookies, pairs = parse_cookies(LOGIN)
    recs = [to_json(c) for c in cookies]
    out = add("the login response's Cookies list, a line each (Auto: they carry attributes)", recs)
    assert out == lines.replace("Domain=.example.test", "Domain=example.test"), out
    cookies, pairs = parse_cookies("Cookie: " + BROWSER)
    out = add("the browser's 20 pairs as a Cookie header", [to_json(p) for p in pairs])
    assert out == BROWSER, out
    add("the Cookie header's Cookies list (no attributes): a Cookie header", [to_json(c) for c in cookies][:3])
    add("pairs as Set-Cookie lines", [{"name": "a", "value": "1"}, {"name": "b", "value": "2"}], "setCookie")
    text = "a=1; Version=1; path=/a; Comment; Path=/b; Domain=example.com"
    cookies, _ = parse_cookies(text, "setCookie")
    out = add("a repeated Path and unknown attributes come back in their places", to_json(cookies[0]))
    assert out == text, out
    cookies, _ = parse_cookies("Set-Cookie: a=1\nSet-Cookie: b=2")
    out = add("Set-Cookie headers without attributes come back as Set-Cookie (their form)",
              [to_json(c) for c in cookies])
    assert out == "a=1\nb=2", out
    cookies, _ = parse_cookies("Cookie: a=1")
    out = add("a Cookie header's one record alone: a Cookie header (its form)", to_json(cookies[0]))
    assert out == "a=1", out
    add("a record without form, Cookie header chosen", {"name": "a", "value": "1"}, "cookie")
    add("form that isn't Set-Cookie or Cookie", {"name": "a", "value": "1", "form": "set-cookie"})
    add("spelling of a member in another case", {"name": "s", "value": "1", "path": "/", "secure": True,
                                                 "spelling": {"path": "PATH", "secure": "secure"}})
    add("spelling for a member that isn't there is unused", {"name": "s", "value": "1", "spelling": {"path": "path"}})
    add("spelling that isn't the attribute's name", {"name": "s", "value": "1", "path": "/",
                                                     "spelling": {"path": "Paths"}})
    add("spelling of an unknown member", {"name": "s", "value": "1", "spelling": {"comment": "Comment"}})
    add("spelling not a record", {"name": "s", "value": "1", "spelling": "path"})
    add("other placed by at", {"name": "s", "value": "1", "path": "/", "secure": True,
                               "other": [{"name": "A", "value": "1", "at": 0}, {"name": "B", "value": None, "at": 2}]})
    add("other's at past the end: at the end", {"name": "s", "value": "1", "path": "/",
                                                "other": [{"name": "A", "value": "1", "at": 99}]})
    add("other's at and none together", {"name": "s", "value": "1",
                                         "other": [{"name": "A", "value": "1"}, {"name": "B", "value": "2", "at": 0}],
                                         "path": "/"})
    add("other's at negative", {"name": "s", "value": "1", "other": [{"name": "A", "value": "1", "at": -1}]})
    add("other's at a fraction", {"name": "s", "value": "1", "other": [{"name": "A", "value": "1", "at": 1.5}]})
    add("other's at a string", {"name": "s", "value": "1", "other": [{"name": "A", "value": "1", "at": "1"}]})
    add("Expires from a date with an offset, written in UTC",
        {"name": "s", "value": "1", "expires": "2021-06-09T12:18:14+02:00"})
    add("Expires from the basic form", {"name": "s", "value": "1", "expires": "20210609T101814Z"})
    add("Expires from Parse cookies' record", {"name": "s", "value": "1",
                                               "expires": {"text": "Wednesday, 09-Jun-21 10:18:14 GMT",
                                                           "date": "2021-06-09T10:18:14Z"}})
    add("Max-Age negative", {"name": "s", "value": "1", "maxAge": -1})
    add("Max-Age -0 is 0", None, text='{"name": "s", "value": "1", "maxAge": -0}')
    add("Max-Age past 2^64", None, text='{"name": "s", "value": "1", "maxAge": 123456789012345678901234567890}')
    add("false flags aren't written", {"name": "s", "value": "1", "secure": False, "httpOnly": True})
    add("SameSite=None without Secure is written as asked", {"name": "s", "value": "1", "sameSite": "None"})
    add("problems aren't read", {"name": "s", "value": "1", "problems": ["anything"]})
    add("other with a null value: the name alone", {"name": "s", "value": "1", "other": [{"name": "Flag", "value": None}]})
    # Refusals
    add("a value with a space", {"name": "sid", "value": "a b"})
    add("a value with a comma", {"name": "sid", "value": "a,b"})
    add("a value with Unicode", {"name": "city", "value": "Αθήνα"})
    add("a value with an opening quote alone", {"name": "q", "value": '"abc'})
    add("a quoted value with a space inside", {"name": "q", "value": '"a b"'})
    add("a name with @", {"name": "a@b", "value": "1"})
    add("a name with a space", {"name": "my name", "value": "1"})
    add("an empty name", {"name": "", "value": "1"})
    add("no name", {"value": "1"})
    add("no value", {"name": "a"})
    add("a name that's a number", {"name": 5, "value": "1"})
    add("Domain with ;", {"name": "s", "value": "1", "domain": "a;b"})
    add("Path with a control character", {"name": "s", "value": "1", "path": "/a\u0001"})
    add("Path with Unicode", {"name": "s", "value": "1", "path": "/café"})
    add("Path with a space at its end", {"name": "s", "value": "1", "path": "/a "})
    add("Max-Age with a fraction", {"name": "s", "value": "1", "maxAge": 1.5})
    add("Max-Age as a string", {"name": "s", "value": "1", "maxAge": "10"})
    add("Expires without an offset", {"name": "s", "value": "1", "expires": "2021-06-09T10:18:14"})
    add("Expires with a fraction", {"name": "s", "value": "1", "expires": "2021-06-09T10:18:14.5Z"})
    add("Expires in 1500", {"name": "s", "value": "1", "expires": "1500-06-09T10:18:14Z"})
    add("Expires that isn't a date", {"name": "s", "value": "1", "expires": "next week"})
    add("Expires record without date", {"name": "s", "value": "1", "expires": {"text": "never"}})
    add("SameSite Bogus", {"name": "s", "value": "1", "sameSite": "Bogus"})
    add("Secure as a string", {"name": "s", "value": "1", "secure": "yes"})
    add("an unknown member", {"name": "s", "value": "1", "comment": "x"})
    add("other with = in a name", {"name": "s", "value": "1", "other": [{"name": "a=b", "value": "1"}]})
    add("other with no name", {"name": "s", "value": "1", "other": [{"value": "1"}]})
    add("other with ; in a value", {"name": "s", "value": "1", "other": [{"name": "X", "value": "a;b"}]})
    add("other not a list", {"name": "s", "value": "1", "other": {"name": "X"}})
    add("a Cookie header from one record", {"name": "s", "value": "1"}, "cookie")
    add("a pair with a null value", [{"name": "a", "value": None}])
    add("an item that isn't a record", [{"name": "a", "value": "1"}, 7])
    add("a Set-Cookie list with an item that isn't a record", [{"name": "a", "value": "1", "path": "/"}, "x"])
    add("not JSON", None, text="{name: a}")
    add("a number", None, text="42")
    return cases


def compose_text(src, form):
    try:
        v = json.loads(src, object_pairs_hook=dict)
    except ValueError:
        raise Refused("notJson")
    return compose_cookie(v, form)


def to_json(tree):
    """A tree value as the JSON value it stands for"""
    if isinstance(tree, dict) and "object" in tree:
        return {k: to_json(v) for k, v in tree["object"]}
    if isinstance(tree, dict) and "number" in tree:
        return int(tree["number"])
    if isinstance(tree, list):
        return [to_json(v) for v in tree]
    return tree


# RFC 3986 section 5.4's references (5.4.1 and 5.4.2), read as they are, not resolved
RFC_REFS = ["g:h", "g", "./g", "g/", "/g", "//g", "?y", "g?y", "#s", "g#s", "g?y#s", ";x", "g;x", "g;x?y#s", "",
            ".", "./", "..", "../", "../g", "../..", "../../", "../../g", "../../../g", "../../../../g", "/./g",
            "/../g", "g.", ".g", "g..", "..g", "./../g", "./g/.", "g/./h", "g/../h", "g;x=1/./y", "g;x=1/../y",
            "g?y/./x", "g?y/../x", "g#s/./x", "g#s/../x", "http:g"]
RFC_URIS = ["http://a/b/c/d;p?q", "ftp://ftp.is.co.za/rfc/rfc1808.txt", "http://www.ietf.org/rfc/rfc2396.txt",
            "ldap://[2001:db8::7]/c=GB?objectClass?one", "mailto:John.Doe@example.com",
            "news:comp.infosystems.www.servers.unix", "tel:+1-816-555-1212", "telnet://192.0.2.16:80/",
            "urn:oasis:names:specification:docbook:dtd:xml:4.1.2", "foo://example.com:8042/over/there?name=ferret#nose"]


def uri_parse_cases():
    op = "web.uri.parse"
    cases = []

    def add(name, text, plus=True, raw=None):
        b = raw if raw is not None else text.encode("utf-8")
        params = {} if plus else {"plus": False}
        ins = {"in": {"text": text}} if raw is None else {"in": {"hex": raw.hex()}}
        try:
            u, q = parse_uri(b, plus)
        except Refused as r:
            cases.append(case(name, params, ins, err=err_of(op, r)))
            return None
        cases.append(case(name, params, ins, {"uri": {"tree": u}, "query": {"tree": q}}))
        return u

    for t in RFC_URIS:
        add("RFC 3986: " + t, t)
    for t in RFC_REFS:
        add("RFC 3986 5.4: " + (t or "(empty)"), t)
    add("user and password", "https://alice:s3cret@example.com:8443/a/b?x=1#top")
    add("an empty authority", "file:///C:/Windows/win.ini")
    add("an empty query", "http://h/?")
    add("no query", "http://h/")
    add("an empty fragment", "http://h/#")
    add("no path", "http://h")
    add("the scheme lowercased, the host kept", "HTTP://Example.COM/A")
    add("IPv6", "http://[2001:db8::1]:8080/x")
    add("IPv6 with a zone", "http://[fe80::1%25eth0]:8080/")
    add("IPv6 with a zone not written %25", "http://[fe80::1%eth0]/")
    for z in ZONES:
        add("IPv6 zone " + z, "http://[fe80::1" + z + "]/")
    for z in EMPTY_ZONES:
        add("an empty IPv6 zone " + z, "http://[fe80::1" + z + "]:80")
    add("a byte order mark before the URI", None, raw=b"\xef\xbb\xbfhttp://example.com/")
    add("a byte order mark and white space", None, raw=b"\xef\xbb\xbf  http://example.com/ ")
    add("a query value that isn't UTF-8 (Latin-1)", "http://h/?q=caf%E9")
    add("a query name that isn't UTF-8", "http://h/?caf%E9=1&b=2")
    add("IPv6 with IPv4 at its end", "http://[::ffff:192.0.2.1]/")
    add("not an IPv6 address", "http://[1:2:3]/")
    add("IPvFuture", "http://[v1.fe80::a+en1]/")
    add("a port of 0", "http://h:0/")
    add("a port of 65535", "http://h:65535/")
    add("a port with leading zeros", "http://h:080/")
    add("an empty port", "http://h:/")
    add("@ in the user information", "http://a@b@c.example/")
    add("a user without a password", "ftp://anonymous@ftp.example/")
    add("an empty password", "ftp://user:@ftp.example/")
    add("Unicode in a query (UTF-8 escapes)", "https://example.com/search?q=caf%C3%A9&cur=%E2%82%AC")
    add("Unicode written as it is", "https://example.com/καφές?q=ναι")
    add("+ as a space", "http://h/?q=a+b&r=c%2Bd")
    add("+ kept", "http://h/?q=a+b&r=c%2Bd", plus=False)
    add("pairs: no =, empty, repeated, = in a value", "http://h/?a&b=&=c&&d=1=2&a=3")
    add("a space in the path", "http://h/a b/c")
    add("a % without hex digits", "http://h/100%/x?p=%zz#f%2")
    add("a backslash is a character", "http://h\\a\\b")
    add("white space around it", "  http://h/x \n")
    add("a data URI", "data:text/plain;charset=utf-8,Hello%2C%20World")
    add("mailto with a query", "mailto:a@example.com?subject=Hi%20there&body=x")
    add("a relative reference with a host", "//cdn.example.com/lib.js?v=3")
    add("a query alone", "?q=1&r=2")
    add("a path and query", "/a?b")
    add("decoded parts", "http://us%20er:p%40ss@h/a%2Fb/c%20d#frag%20ment")
    add("a decoded path that isn't UTF-8", "http://h/%FF%FE")
    add("a query that decodes to non-UTF-8", "http://h/?a=%FF")
    add("bytes that aren't UTF-8", None, raw=b"http://h/\xff?x=1")
    add("[ in a path", "http://h/a[1]")
    # Refusals
    add("a scheme starting with a digit", "1http://x")
    add("a scheme with a space", "my scheme:x")
    add("an empty scheme", ":foo")
    add("a port that isn't digits", "http://h:abc/")
    add("a port past 65535", "http://h:65536/")
    add("a long port", "http://h:000000080/")
    add("IPv6 without brackets", "http://fe80::1/")
    add("an unclosed [", "http://[::1/x")
    add("text after ]", "http://[::1]x/")
    return cases


ZONES = ["%12", "%ab", "%eth0", "%25eth0"]
# No zone after the "%": both are the host whose text ends in one "%"
EMPTY_ZONES = ["%", "%25"]


def uri_compose_cases():
    op = "web.uri.compose"
    cases = []

    def add(name, rec, pairs=None, plus=True, text=None, qtext=None):
        params = {} if plus else {"plus": False}
        src = text if text is not None else json.dumps(rec, ensure_ascii=False)
        ins = {"in": {"text": src}}
        if pairs is not None or qtext is not None:
            ins["query"] = {"text": qtext if qtext is not None else json.dumps(pairs, ensure_ascii=False)}
        try:
            if text is not None:
                try:
                    rec = json.loads(text)
                except ValueError:
                    raise Refused("notJson")
            if qtext is not None:
                try:
                    pairs = json.loads(qtext)
                except ValueError:
                    raise Refused("queryNotJson")
            out = compose_uri(rec, pairs, plus)
        except Refused as r:
            cases.append(case(name, params, ins, err=err_of(op, r)))
            return None
        cases.append(case(name, params, ins, {"out": {"text": out}}))
        return out

    # Round trips: Parse URI's record of normalised text composes to the same text
    for t in RFC_URIS + ["https://alice:s3cret@example.com:8443/a/b?x=1#top", "file:///C:/Windows/win.ini",
                         "http://h/?", "http://h/#", "http://[fe80::1%25eth0]:8080/", "http://[v1.fe80::a+en1]/",
                         "//cdn.example.com/lib.js?v=3", "?q=1&r=2", "/a?b", "g;x?y#s", "./g:h", "",
                         "https://example.com/search?q=caf%C3%A9&cur=%E2%82%AC", "http://h:0/", "http://h:65535/"]:
        u, _ = parse_uri(t.encode())
        rec = to_json(u)
        assert not rec["problems"], (t, rec["problems"])
        out = add("round trip: " + (t or "(empty)"), rec)
        assert out == t, (out, t)
    # The query replaced by pairs
    base = "https://example.com/search?q=caf%C3%A9&page=2&lang=en#results"
    u, q = parse_uri(base.encode())
    pairs = to_json(q)
    out = add("Query's pairs back: the same query", to_json(u), pairs)
    assert out == base, out
    changed = [dict(p) for p in pairs]
    changed[1]["value"] = "3"
    add("a changed pair", to_json(u), changed)
    add("pairs with &, =, +, % and a space", {"scheme": "http", "host": "h", "path": "/"},
        [{"name": "a&b", "value": "c=d"}, {"name": "e=f", "value": "1+1 = 2"}, {"name": "pct", "value": "100%"}])
    add("pairs with + kept and a space as %20", {"scheme": "http", "host": "h", "path": "/"},
        [{"name": "q", "value": "a b+c"}], plus=False)
    add("a pair with a null value: the name alone", {"scheme": "http", "host": "h"},
        [{"name": "flag", "value": None}, {"name": "x"}, {"name": "e", "value": ""}])
    add("no pairs: an empty query", {"scheme": "http", "host": "h", "path": "/"}, [])
    add("Unicode pairs", {"path": "/s"}, [{"name": "q", "value": "καφές"}])
    # Encoding each part for its place
    add("a space in the path", {"scheme": "http", "host": "h", "path": "/a b/c"})
    add("an escape kept, a lone % encoded", {"scheme": "http", "host": "h", "path": "/a%2Fb/100%/%zz"})
    add("Unicode in the path", {"scheme": "http", "host": "h", "path": "/café"})
    add("@ and : encoded in the user", {"scheme": "ftp", "user": "a:b@c", "password": "p@ss:w", "host": "h"})
    add("a password without a user", {"scheme": "ftp", "password": "x", "host": "h"})
    add("? and / kept in the query and fragment, # encoded",
        {"scheme": "http", "host": "h", "path": "/", "query": "a=/b?c d#e", "fragment": "f/g?h#i"})
    add("an IPv6 host in brackets", {"scheme": "http", "host": "::1", "port": 8080, "path": "/"})
    add("an IPv6 address with a space: refused", {"scheme": "http", "host": "fe80::1 x", "ipv6": True})
    add("an IPv6 address with Unicode: refused", {"scheme": "http", "host": "fe79::é4%eth0", "ipv6": True})
    add("an IPv6 zone with Unicode: encoded", {"scheme": "http", "host": "fe80::1%25é", "ipv6": True, "path": "/"})
    add("an IPvFuture host with a space: encoded", {"scheme": "http", "host": "v1.a b", "ipvFuture": True})
    add("an IPv6 zone written %25", {"scheme": "http", "host": "fe80::1%eth0", "path": "/"})
    for z in ZONES:
        out = add("an IPv6 zone " + z, {"scheme": "http", "host": "fe80::1" + z, "ipv6": True, "path": "/"})
        assert out == "http://[fe80::1%25" + z.lstrip("%").removeprefix("25") + "]/", out
        u, _ = parse_uri(("http://[fe80::1" + z + "]/").encode())
        out = add("Parse URI's record back: zone " + z, to_json(u))
        assert out == "http://[fe80::1%25" + z.lstrip("%").removeprefix("25") + "]/", out
    for z in EMPTY_ZONES:
        out = add("an empty IPv6 zone " + z, {"scheme": "http", "host": "fe80::1" + z, "ipv6": True, "port": 80, "path": ""})
        assert out == "http://[fe80::1%25]:80", out
        u, _ = parse_uri(("http://[fe80::1" + z + "]:80").encode())
        out = add("Parse URI's record back: the empty zone " + z, to_json(u))
        again, _ = parse_uri(out.encode())
        assert to_json(again)["decoded"]["host"] == to_json(u)["decoded"]["host"] == "fe80::1%", out
    u, q = parse_uri(b"http://h/?q=caf%E9")
    out = add("a query that wasn't UTF-8: the record's query keeps its bytes", to_json(u))
    assert out == "http://h/?q=caf%E9", out
    out = add("a query that wasn't UTF-8: Query's pairs write U+FFFD", to_json(u), to_json(q))
    assert out == "http://h/?q=caf%EF%BF%BD", out
    add("a host with a space", {"scheme": "http", "host": "my host", "path": "/"})
    add("a port as a string", {"scheme": "http", "host": "h", "port": "080"})
    add("null parts are absent", {"scheme": "http", "host": "h", "query": None, "fragment": None})
    add("a relative path with : after ./", {"path": "./a:b"})
    add("a scheme and a path with :", {"scheme": "urn", "path": "isbn:0451450523"})
    add("decoded and problems aren't read", {"scheme": "http", "host": "h", "path": "/",
                                             "decoded": {"path": "/x"}, "problems": ["x"]})
    # Refusals
    add("a scheme starting with a digit", {"scheme": "1http", "host": "h"})
    add("a scheme with a space", {"scheme": "ht tp", "host": "h"})
    add("an empty scheme", {"scheme": "", "path": "x"})
    add("a port past 65535", {"scheme": "http", "host": "h", "port": 65536})
    add("a negative port", {"scheme": "http", "host": "h", "port": -1})
    add("a port with a fraction", {"scheme": "http", "host": "h", "port": 80.5})
    add("a port that isn't digits", {"scheme": "http", "host": "h", "port": "8o"})
    add("a port without a host", {"scheme": "http", "port": 80, "path": "/"})
    add("a user without a host", {"user": "a", "path": "/"})
    add("a relative path after a host", {"scheme": "http", "host": "h", "path": "a/b"})
    add("// without a host", {"scheme": "http", "path": "//a/b"})
    add("a relative path with : in its first segment", {"path": "a:b/c"})
    add("an unknown member", {"scheme": "http", "host": "h", "pathname": "/"})
    add("a part that isn't a string", {"scheme": "http", "host": 5})
    add("ipv6 as a string", {"scheme": "http", "host": "::1", "ipv6": "yes"})
    add("not a record", None, text="[1, 2]")
    add("not JSON", None, text="http://h/")
    add("Query isn't pairs", {"path": "/"}, qtext='{"a": "1"}')
    add("Query's item without a name", {"path": "/"}, [{"value": "1"}])
    add("Query's value a number", {"path": "/"}, [{"name": "a", "value": 1}])
    add("Query isn't JSON", {"path": "/"}, qtext="a=1")
    return cases


# ---- examples and the scenario ------------------------------------------------------------------

def op_version(op_id):
    for root, _dirs, files in os.walk(OPS):
        if "op.json" in files:
            with open(os.path.join(root, "op.json"), encoding="utf-8") as f:
                spec = json.load(f)
            if spec.get("id") == op_id:
                return spec["version"]
    raise KeyError(op_id)


def node(op_id, params=None):
    n = {"type": "op", "op": op_id, "opVersion": op_version(op_id)}
    if params:
        n["params"] = params
    return n


def text_input(text):
    return {"type": "input", "value": {"text": text, "valueType": "text"}}


def step(name, node_id, out, port=None):
    req = {"node": node_id}
    if port:
        req["port"] = port
    return {"name": name, "request": req, "expect": {"outcome": "value", "out": out}}


def example(ex_id, nodes, wires, steps):
    return {"id": ex_id, "source": "scripts/bitsmixer/web-oracle.py",
            "graph": {"nodes": nodes, "wires": [{"from": a, "to": b} for a, b in wires]}, "steps": steps}


PATH = "record.path.text"
SHORT_LOGIN = ("Set-Cookie: sid=8f3a9c1e; Path=/; Secure; HttpOnly; SameSite=Lax\n"
               "Set-Cookie: csrftoken=QmFzZTY0; Expires=Thu, 09 Dec 2027 10:15:00 GMT; Path=/\n")
SEARCH = "https://example.com/search?q=caf%C3%A9&page=2&lang=en#results"


def value_at(tree, *path):
    v = tree
    for p in path:
        v = dict(v["object"])[p] if isinstance(p, str) else v[p]
    return v


def examples():
    cookies, _ = parse_cookies(SHORT_LOGIN)
    hdr = "Cookie: sid=8f3a9c1e; lang=en-US; theme=dark"
    _, hpairs = parse_cookies(hdr)
    u, q = parse_uri(SEARCH.encode())
    rec = {"name": "sid", "value": "8f3a9c1e", "expires": "2027-12-09T10:15:00Z", "path": "/", "secure": True,
           "httpOnly": True, "sameSite": "Lax"}
    return {
        "web/cookie-parse": {"$schema": "../../examples.schema.json", "examples": [
            example("set-cookie", {"text": text_input(SHORT_LOGIN), "parse": node("web.cookie.parse"),
                                   "expires": node(PATH, {"path": "$[1].expires.date"})},
                    [("text.out", "parse.in"), ("parse.cookies", "expires.in")],
                    [step("The second cookie's expiry as a date", "expires",
                          {"text": value_at(cookies[1], "expires", "date")})]),
            example("cookie-header", {"text": text_input(hdr), "parse": node("web.cookie.parse"),
                                      "theme": node(PATH, {"path": "$[2].value"})},
                    [("text.out", "parse.in"), ("parse.pairs", "theme.in")],
                    [step("The third pair's value", "theme", {"text": value_at(hpairs[2], "value")})]),
        ]},
        "web/cookie-compose": {"$schema": "../../examples.schema.json", "examples": [
            example("set-cookie", {"json": text_input(json.dumps(rec)), "compose": node("web.cookie.compose")},
                    [("json.out", "compose.in")],
                    [step("The Set-Cookie header's value", "compose", {"text": compose_cookie(rec)})]),
            example("refused", {"json": text_input('{"name": "sid", "value": "a b"}'),
                                "compose": node("web.cookie.compose")},
                    [("json.out", "compose.in")],
                    [{"name": "A space in the value is refused", "request": {"node": "compose"},
                      "expect": {"outcome": "error", "error": "web.cookie.compose.errors.valueChar",
                                 "errorValues": {"name": '"sid"', "char": "a space (U+0020)"}}}]),
        ]},
        "web/uri-parse": {"$schema": "../../examples.schema.json", "examples": [
            example("parts", {"text": text_input("https://alice@example.com:8443/docs/a%20b.html"),
                              "parse": node("web.uri.parse"), "host": node(PATH, {"path": "$.host"}),
                              "path": node(PATH, {"path": "$.decoded.path"})},
                    [("text.out", "parse.in"), ("parse.uri", "host.in"), ("parse.uri", "path.in")],
                    [step("The host", "host", {"text": "example.com"}),
                     step("The path, decoded", "path", {"text": "/docs/a b.html"})]),
            example("query", {"text": text_input(SEARCH), "parse": node("web.uri.parse"),
                              "q": node(PATH, {"path": "$[0].value"})},
                    [("text.out", "parse.in"), ("parse.query", "q.in")],
                    [step("The first pair's value, decoded", "q", {"text": value_at(q[0], "value")})]),
        ]},
        "web/uri-compose": {"$schema": "../../examples.schema.json", "examples": [
            example("parts", {"json": text_input(json.dumps({"scheme": "https", "host": "example.com",
                                                             "path": "/a b/café", "query": "q=x y"})),
                              "compose": node("web.uri.compose")},
                    [("json.out", "compose.in")],
                    [step("The URI, each part encoded for its place", "compose",
                          {"text": compose_uri({"scheme": "https", "host": "example.com", "path": "/a b/café",
                                                "query": "q=x y"})})]),
            example("query", {"text": text_input(SEARCH), "parse": node("web.uri.parse"),
                              "pairs": text_input('[{"name": "q", "value": "thé"}, {"name": "page", "value": "3"}]'),
                              "compose": node("web.uri.compose")},
                    [("text.out", "parse.in"), ("parse.uri", "compose.in"), ("pairs.out", "compose.query")],
                    [step("The URI with the new query", "compose",
                          {"text": compose_uri(to_json(u), [{"name": "q", "value": "thé"},
                                                            {"name": "page", "value": "3"}])})]),
        ]},
    }


def scenario():
    cookies, _ = parse_cookies(LOGIN)
    second = to_json(cookies[1])
    u, q = parse_uri(SEARCH.encode())
    pairs = to_json(q)
    changed = [dict(p) for p in pairs]
    changed[1]["value"] = "3"
    nodes = {
        "login": text_input(LOGIN),
        "parse": node("web.cookie.parse"),
        "second": node("record.path.record", {"path": "$[1]"}),
        "expires": node(PATH, {"path": "$.expires.date"}),
        "expiresText": node(PATH, {"path": "$.expires.text"}),
        "compose": node("web.cookie.compose"),
        "url": text_input(SEARCH),
        "parseUri": node("web.uri.parse"),
        "page": node(PATH, {"path": "$[1].value"}),
        "same": node("web.uri.compose"),
        "newPairs": text_input(json.dumps(changed)),
        "changed": node("web.uri.compose"),
        "host": node(PATH, {"path": "$.host"}),
    }
    wires = [("login.out", "parse.in"), ("parse.cookies", "second.in"), ("second.out", "expires.in"),
             ("second.out", "expiresText.in"), ("parse.cookies", "compose.in"),
             ("url.out", "parseUri.in"), ("parseUri.query", "page.in"), ("parseUri.uri", "same.in"),
             ("parseUri.query", "same.query"), ("parseUri.uri", "changed.in"), ("newPairs.out", "changed.query"),
             ("parseUri.uri", "host.in")]
    login_lines = LOGIN.replace("Set-Cookie: ", "").rstrip("\n").replace("Domain=.example.test", "Domain=example.test")
    return {
        "source": SOURCE,
        "graph": {"nodes": nodes, "wires": [{"from": a, "to": b} for a, b in wires]},
        "steps": [
            step("A login response's Set-Cookie list: the second cookie's expiry, as a date", "expires",
                 {"text": second["expires"]["date"]}),
            step("and as written", "expiresText", {"text": second["expires"]["text"]}),
            step("The Cookies list composed again: a line each, the leading dot of a Domain dropped", "compose",
                 {"text": login_lines}),
            step("A URL's query: the second pair's value", "page", {"text": pairs[1]["value"]}),
            step("Parse URI into Compose URI with its own Query: the same URL", "same", {"text": SEARCH}),
            step("with a changed pair", "changed", {"text": compose_uri(to_json(u), changed)}),
            step("the host", "host", {"text": "example.com"}),
        ],
    }


# ---- writing and checking -----------------------------------------------------------------------

def dumps(value):
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def files():
    out = {}

    def vectors(folder, cases):
        out[os.path.join(OPS, folder, "vectors", "made.json")] = dumps({"source": SOURCE, "made": MADE, "cases": cases})
    vectors("web/cookie-parse", cookie_parse_cases())
    vectors("web/cookie-compose", cookie_compose_cases())
    vectors("web/uri-parse", uri_parse_cases())
    vectors("web/uri-compose", uri_compose_cases())
    for folder, ex in examples().items():
        out[os.path.join(OPS, folder, "examples.json")] = dumps(ex)
    out[os.path.join(OPS, "graphs", "web.json")] = dumps(scenario())
    return out


def main():
    args = sys.argv[1:]
    out = files()

    def count(t):
        v = json.loads(t)
        return len(v.get("cases", v.get("examples", v.get("steps", []))))
    counts = {os.path.relpath(p, OPS).replace(os.sep, "/"): count(t) for p, t in out.items()}
    if "--write" in args:
        for p, t in out.items():
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "w", encoding="utf-8", newline="\n") as f:
                f.write(t)
        for k, v in counts.items():
            print(f"{k}: {v}")
        return 0
    bad = 0
    for p, t in out.items():
        try:
            with open(p, encoding="utf-8") as f:
                same = json.load(f) == json.loads(t)
        except FileNotFoundError:
            same = False
        if not same:
            bad += 1
            print(f"{os.path.relpath(p, REPO)} isn't what --write writes")
    print(f"web-oracle: {sum(v for k, v in counts.items() if k.endswith('made.json'))} cases in "
          f"{sum(1 for k in counts if k.endswith('made.json'))} ops, "
          f"{sum(v for k, v in counts.items() if k.endswith('examples.json'))} examples, "
          f"{counts.get('graphs/web.json', 0)} scenario steps; {bad} different")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

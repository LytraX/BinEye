#!/usr/bin/env python3
"""Independent date vectors, examples and graph scenarios. Standard library only."""
import argparse
import datetime as dt
import email.utils
import hashlib
import json
import locale
from pathlib import Path
import plistlib
import random
import re
import struct
import zipfile

ROOT = Path(__file__).resolve().parents[2]
OPS = ROOT / "src-shared/ops"
DATE = OPS / "date"
IERS = ROOT / "src-shared/cpp/bineye/date/iers"
S = 10**9
D = 86400 * S
UTC = dt.timezone.utc
BASE = dt.datetime(1970, 1, 1, tzinfo=UTC)
ZIP = OPS / "compress/archive-list/vectors/stored-files-a-folder-an-empty-file-a-utf-8-name-40895642.zip"
PLIST = OPS / "parse/plist-parse/vectors/a-preferences-file-binary-plistlib-s-writer-a-da-bbf53323.plist"
IDS = {
    "number-to": "date.epoch.from-number", "to-number": "date.epoch.to-number",
    "parse": "date.text.parse", "format": "date.text.format", "shift": "date.calendar.shift",
    "difference": "date.calendar.difference", "now": "date.clock.now", "parts": "date.calendar.parts",
}
VERSIONS = {row["id"]: row["version"] for row in
            (json.loads(p.read_bytes()) for p in OPS.glob("*/*/op.json"))}
SMTP = "Fri, 21 Nov 1997 09:55:06 -0600"
SAMPLE = "2026-12-04T21:29:07.123456789+02:00"


def year_start(year):
    prior = year - 1
    return 365 * prior + prior // 4 - prior // 100 + prior // 400


def month_lengths(year):
    leap = year_start(year + 1) - year_start(year) == 366
    return (31, 28 + leap, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)


def days(year, month, day):
    return year_start(year) - year_start(1970) + sum(month_lengths(year)[:month-1]) + day - 1


def civil(days_since_epoch):
    absolute = days_since_epoch + year_start(1970)
    # Search for the enclosing January boundary over any number of 400-year cycles.
    low, high = sorted((absolute // 365, absolute // 366))
    high += 3
    while low + 1 < high:
        middle = (low + high) // 2
        if year_start(middle) <= absolute:
            low = middle
        else:
            high = middle
    rest = absolute - year_start(low)
    for month, length in enumerate(month_lengths(low), 1):
        if rest < length:
            return low, month, rest + 1
        rest -= length
    raise AssertionError((absolute, low))


def iso(nanos, offset=0):
    day, fraction = divmod(nanos + (offset or 0) * S, D)
    y, m, d = civil(day)
    hour, fraction = divmod(fraction, 3600 * S)
    minute, fraction = divmod(fraction, 60 * S)
    second, fraction = divmod(fraction, S)
    year = f"{abs(y):04d}"
    year = "-" + year if y < 0 else "+" + year if y >= 10000 else year
    result = f"{year}-{m:02d}-{d:02d}T{hour:02d}:{minute:02d}:{second:02d}"
    if fraction:
        result += f".{fraction:09d}".rstrip("0")
    if offset == 0:
        result += "Z"
    elif offset is not None:
        hh, mm = divmod(abs(offset) // 60, 60)
        result += f"{'-' if offset < 0 else '+'}{hh:02d}:{mm:02d}"
    return result


def nanos(value):
    delta = value - BASE
    return (delta.days * 86400 + delta.seconds) * S + delta.microseconds * 1000


def parse_email(text):
    date = email.utils.parsedate_to_datetime(text)
    if date.tzinfo is None:
        return iso(nanos(date.replace(tzinfo=UTC)), None)
    return iso(nanos(date), int(date.utcoffset().total_seconds()))


def check_arithmetic():
    gen = random.Random(58273)
    for _ in range(6000):
        date = dt.date.fromordinal(gen.randrange(1, dt.date.max.toordinal() + 1))
        civil_day = (date - BASE.date()).days
        assert civil(civil_day) == (date.year, date.month, date.day)
        assert days(date.year, date.month, date.day) == civil_day
        micros = gen.randrange(86400 * 10**6)
        instant = dt.datetime.combine(date, dt.time(tzinfo=UTC)) + dt.timedelta(microseconds=micros)
        assert dt.datetime.fromisoformat(iso(civil_day * D + micros * 1000)) == instant
    for _ in range(6000):
        year = gen.randint(-300_000_000_000, 300_000_000_000)
        month = gen.randint(1, 12)
        day = gen.randint(1, month_lengths(year)[month-1])
        assert civil(days(year, month, day)) == (year, month, day)


def gps_rows():
    body = (IERS / "leap-seconds.list").read_bytes()
    readme = (IERS / "README.md").read_text(encoding="utf-8")
    expected = re.search(r"^`([0-9a-f]{64})`\.$", readme, re.M)
    assert expected and hashlib.sha256(body).hexdigest() == expected[1]
    parts = re.findall(rb"^(?:#[\$@]\s+)?(\d{10})(?:[ \t]+(\d{2}))?", body, re.M)
    digest = hashlib.sha1(b"".join(a+b for a, b in parts)).hexdigest()
    assert digest == re.search(rb"#h\s+([a-f0-9 ]+)", body)[1].replace(b" ", b"").decode()
    rows = [(int(a)-2208988800, int(b)-19) for a, b in parts if b and int(b) > 19]
    inc = (IERS / "gps.inc").read_text(encoding="utf-8")
    assert rows == [(int(a), int(b)) for a, b in re.findall(r"\{(\d+), (\d+)\}", inc)]
    return rows


def text(s):
    return {"text": s}


def binary(data):
    return {"hex": data.hex()}


def number(n, width=None):
    if isinstance(n, float):
        return binary(bytes([1, 1, 64, 0]) + struct.pack("<d", n))
    needed = n.bit_length() if n >= 0 else (~n).bit_length() + 1
    width = width or next(w for w in (8, 16, 32, 64, 128, 256, 512, 1024) if w >= needed)
    return binary(bytes([0, int(n < 0)]) + struct.pack("<H", width) +
                  n.to_bytes(width//8, "little", signed=n < 0))


def vector(cases, folder, name, input_=None, output=None, params=None, fail=None, detail=None):
    ins = {"in": text(input_)} if isinstance(input_, str) else (input_ or {})
    out = text(output) if isinstance(output, str) else output
    item = {"name": name, "in": ins}
    if params:
        item["params"] = params
    if fail:
        item["error"] = {"key": IDS[folder] + ".errors." + fail}
        if detail is not None:
            item["error"]["values"] = {"detail": detail}
    else:
        item["out"] = {"out": out}
    cases[folder].append(item)


def epoch_vectors(add):
    def pair(name, epoch, value, instant, out_offset=0):
        opt = {"epoch": epoch}
        out_opt = dict(opt)
        if out_offset:
            out_opt["outputOffset"] = iso(0, out_offset)[-6:]
        add("number-to", name, {"in": number(value)}, iso(instant, out_offset), out_opt)
        add("to-number", name, iso(instant, out_offset), number(value), opt)

    for value in (0, -1, 2**31, -2**63, 2**63-1):
        pair(f"UNIX seconds {value}", "unixSeconds", value, value * S)
    for value in (2**63, -2**87, -1):
        pair(f"UNIX nanoseconds {value}", "unixNanoseconds", value, value)
    pair("Millisecond with rollover at fixed offset", "unixMilliseconds", -1, -1000000, 7200)
    pair("Microsecond at fixed offset", "unixMicroseconds", 987654321, 987654321000, -12600)
    for name, stamp in [("NTFS last write of the local README", 134403398250480890),
                        ("Windows registry key last write", 134373636000149764),
                        ("FILETIME epoch", 0), ("FILETIME after the epoch by one tick", 1)]:
        pair(name, "filetime", stamp, stamp * 100 + days(1601, 1, 1) * D)

    apple = plistlib.loads(PLIST.read_bytes())
    plist_dates = [v for v in apple.values() if isinstance(v, dt.datetime)]
    assert plist_dates
    for value in plist_dates:
        instant = nanos(value.replace(tzinfo=UTC))
        pair("Cocoa date from the binary Preferences P-list", "cocoa",
             (instant - days(2001, 1, 1) * D) / S, instant)
    pair("Cocoa shortest round-trip decimal", "cocoa", -1.23456789,
         days(2001, 1, 1) * D - 1234567890)

    hfs = dt.datetime(2007, 11, 26, 15, 40, 30, tzinfo=UTC)
    value = int((hfs - dt.datetime(1904, 1, 1, tzinfo=UTC)).total_seconds())
    pair("HFS+ published Sleuth Kit Last Written in EST, expressed as UTC", "hfs", value, nanos(hfs))
    pair("HFS+ unsigned 32-bit boundary", "hfs", 2**32-1, (2**32-1) * S + days(1904, 1, 1)*D)

    epoch = days(1980, 1, 6) * 86400
    pair("GPS epoch", "gps", 0, epoch*S)
    for utc, offset in gps_rows():
        key = iso(utc * S)[:10]
        pair(f"GPS immediately before the leap effective {key}", "gps", utc - epoch + offset - 2, (utc-1)*S)
        pair(f"GPS immediately after the leap effective {key}", "gps", utc - epoch + offset, utc*S)
        add("number-to", f"GPS leap second before {key}", {"in": number(utc - epoch + offset - 1)},
            params={"epoch": "gps"}, fail="leapSecond")
    future = days(2035, 1, 1) * 86400
    pair("Hold the last GPS offset after expiry", "gps", future - epoch + 18, future*S)
    for i, (header, date) in enumerate(zip_dates(), 1):
        packed = struct.unpack_from("<I", header, 10)[0]
        add("number-to", f"DOS date from ZIP local header {i}", {"in": number(packed, 32)}, date.isoformat(), {"epoch": "dos"})
        add("to-number", f"DOS date from ZIP local header {i}", date.isoformat(), number(packed), {"epoch": "dos"})
    header, date = zip_dates()[0]
    packed = struct.unpack_from("<I", header, 10)[0]
    add("number-to", "DOS offset assigned then converted", {"in": number(packed)},
        (date - dt.timedelta(hours=2)).isoformat() + "Z", {"epoch": "dos", "offsetIfNone": "+02:00"})
    for field, stamp in [("month", 0), ("month", 13 << 21),
                         ("day", 1 << 21), ("second", (1 << 21) | (1 << 16) | 30),
                         ("minute", (1 << 21) | (1 << 16) | (60 << 5)),
                         ("hour", (1 << 21) | (1 << 16) | (24 << 11))]:
        add("number-to", f"Invalid DOS {field} in {stamp:08x}", {"in": number(stamp)},
            params={"epoch": "dos"}, fail="field", detail="DOS " + field)
    add("number-to", "Outside packed DOS width", {"in": number(2**32)}, params={"epoch": "dos"}, fail="dosRange")
    add("number-to", "Exact integer from a 1024-bit input", {"in": number(-17, 1024)}, iso(-17*S))
    add("number-to", "1024-bit timestamp outside date range", {"in": number(2**1023)}, fail="range")
    add("number-to", "Shortest float decimal in UNIX milliseconds", {"in": number(1.002003)},
        iso(1002003), {"epoch": "unixMilliseconds"})
    add("number-to", "Fraction below nanoseconds", {"in": number(1.0000000001)}, fail="precision")
    add("number-to", "Infinite timestamp", {"in": number(float("inf"))}, fail="finite")
    for date, unit, hint in [(".001", "unixSeconds", "milliseconds: choose UNIX ms"),
                             (".000001", "unixSeconds", "microseconds: choose UNIX µs"),
                             (".000000001", "filetime", "nanoseconds: choose UNIX ns")]:
        add("to-number", hint, "1970-01-01T00:00:00" + date + "Z",
            params={"epoch": unit}, fail="fine", detail=hint)
    add("to-number", "A UNIX timestamp needs an offset", "1970-01-01T00:00:00", fail="offsetNeeded")
    for value, error in [("1980-01-01T00:00:00Z", "dosZone"), ("1979-01-01T00:00:00", "dosYear"),
                         ("2108-01-01T00:00:00", "dosYear"), ("1980-01-01T00:00:01", "dosStep"),
                         ("1980-01-01T00:00:00.000000001", "dosStep")]:
        add("to-number", "DOS refusal: " + value, value, params={"epoch": "dos"}, fail=error)


def zip_dates():
    data = ZIP.read_bytes()
    with zipfile.ZipFile(ZIP) as archive:
        return [(data[i.header_offset:i.header_offset+30], dt.datetime(*i.date_time))
                for i in archive.infolist()]


def pattern_vectors(add):
    for raw, expected in [
        ("2026-12-04T21:29:07.123456789+02:00\r\n", SAMPLE),
        ("20261204T212907Z", "2026-12-04T21:29:07Z"),
        ("2026-338", "2026-12-04T00:00:00"),
        ("2026338T212907,123Z", "2026-12-04T21:29:07.123Z"),
        ("2026-W49-5", "2026-12-04T00:00:00"),
        ("2026W495T212907-0330", "2026-12-04T21:29:07-03:30"),
        ("2019-W01-1", "2018-12-31T00:00:00"),
        ("0000-02-29", "0000-02-29T00:00:00"),
        ("-0001-01-01T00:00:00Z", "-0001-01-01T00:00:00Z"),
        ("+10000-01-01", "+10000-01-01T00:00:00"),
        ("7 August 2008", "2008-08-07T00:00:00"),
        ("Aug 7, 2008", "2008-08-07T00:00:00"),
        ("2008-08-07 18:11:31", "2008-08-07T18:11:31"),
        ("@1700000000", iso(1700000000*S)),
        ("[10/Oct/2000:13:55:36 -0700]", "2000-10-10T13:55:36-07:00"),
        ("10/Oct/2000:13:55:36 -0700", "2000-10-10T13:55:36-07:00"),
        ("2026-12-04T21.5Z", "2026-12-04T21:30:00Z"),
    ]:
        add("parse", "Auto " + raw.rstrip(), raw, expected)

    for name, raw in [
        ("RFC 5322 example Date", SMTP),
        ("RFC 5322 second example Date", "Tue, 1 Jul 2003 10:52:37 +0200"),
        ("Email without a weekday", "21 Nov 1997 09:55:06 -0600"),
        ("Email without a weekday in GMT", "1 Jan 2020 00:00:00 GMT"),
        ("Email without a weekday and with an obsolete year", "21 Nov 97 09:55:06 GMT"),
        ("Email without a space after the comma", "Fri,21 Nov 1997 09:55:06 -0600"),
        ("Obsolete fixed US zone, lowercase", "Fri, 21 nov 1997 09:55:06 cst"),
        ("Email unknown source offset", "Fri, 21 Nov 1997 09:55:06 -0000"),
        ("Obsolete military zone treated as unknown", "Fri, 21 Nov 1997 09:55:06 A"),
        ("HTTP IMF-fixdate", "Sun, 06 Nov 1994 08:49:37 GMT"),
        ("HTTP RFC 850", "Sunday, 06-Nov-94 08:49:37 GMT"),
        ("HTTP asctime", "Sun Nov  6 08:49:37 1994"),
        ("HTTP Last-Modified", "Sat, 29 Oct 1994 19:43:31 GMT"),
    ]:
        expected = parse_email(raw)
        if name == "HTTP asctime":
            expected += "Z"
        add("parse", name, raw, expected)

    for raw, fail, detail in [
        ("01/02/2008", "ambiguous", None), ("1.2.08", "ambiguous", None),
        ("2016-12-31T23:59:60Z", "leapSecond", None),
        ("2026-12-04T21:29:07 CET", "zone", "CET"),
        ("next monday", "relative", None), ("+1 week", "relative", None),
        ("2026-12-04T21:29:07.1234567890Z", "precision", None),
        ("2026-13-04", "field", "month"), ("2021-W53-1", "field", "ISO week"),
        ("2026-366", "field", "day of the year"), ("+300000000001-01-01", "range", None),
    ]:
        add("parse", "Refuse " + raw, raw, fail=fail, detail=detail)
    for raw, pattern, expected in [
        ("01/02/2008", "dd/MM/yyyy", "2008-02-01T00:00:00Z"),
        ("01/02/2008", "MM/dd/yyyy", "2008-01-02T00:00:00Z"),
        ("2026-12-04 21:29:07.123450 +0200", "%F %T.%f %z", "2026-12-04T21:29:07.12345+02:00"),
        ("2026-12-04 at 9:29:07 PM +0200", "yyyy-MM-dd 'at' h:mm:ss a XX", "2026-12-04T21:29:07+02:00"),
        ("4-12-26", "d-M-yy", "2026-12-04T00:00:00Z"),
    ]:
        add("parse", pattern, raw, expected, {"pattern": pattern, "offsetIfNone": "UTC"})
    add("parse", "Exact custom spaces", "4  December 2026", params={"pattern": "d MMMM yyyy"}, fail="patternMatch")
    add("parse", "Weekday conflicts with civil date", "Monday 4 December 2026",
        params={"pattern": "EEEE d MMMM yyyy"}, fail="conflict")
    for pattern in ("yyyy ww e", "%Y %V %u"):
        add("parse", f"Week crosses the calendar year in {pattern}", "2019 01 1",
            params={"pattern": pattern}, fail="conflict")
        add("parse", f"Week stays in the calendar year in {pattern}", "2019 01 2",
            "2019-01-01T00:00:00", {"pattern": pattern})
    for directive, offset, expected in [
        ("%z", "+0230", "+02:30"), ("%z", "+02:30", "+02:30"), ("%z", "Z", "Z"),
        ("%:z", "-03:30", "-03:30"),
    ]:
        add("parse", f"{directive} reads {offset}", "2026-12-04 21:29:07 " + offset,
            "2026-12-04T21:29:07" + expected, {"pattern": "%F %T " + directive})
    add("parse", "Colon directive requires a colon", "2026-12-04 21:29:07 +0230",
        params={"pattern": "%F %T %:z"}, fail="patternMatch")
    add("parse", "Case-insensitive UTC abbreviation in email", "Fri, 21 Nov 1997 09:55:06 z",
        "1997-11-21T09:55:06Z", {"pattern": "RFC 5322"})
    add("parse", "Email obsolete comments in time fields", "Fri, 21 Nov 1997 09(comment): 55 : 06 -0600",
        parse_email(SMTP), {"pattern": "RFC 5322"})
    add("parse", "HTTP preset includes the obsolete format", "Sunday, 06-Nov-94 08:49:37 GMT",
        "1994-11-06T08:49:37Z", {"pattern": "HTTP date"})
    add("parse", "Web log preset accepts surrounding brackets", "[10/Oct/2000:13:55:36 -0700]",
        "2000-10-10T13:55:36-07:00", {"pattern": "Web server log"})
    add("parse", "UNIX date preset with no zone", "Fri Dec  4 21:29:07 2026",
        "2026-12-04T21:29:07", {"pattern": "UNIX date"})
    for fmt, expected in [
        ("ISO 8601", SAMPLE), ("RFC 3339", SAMPLE), ("RFC 5322", "Fri, 04 Dec 2026 21:29:07 +0200"),
        ("HTTP date", "Fri, 04 Dec 2026 19:29:07 GMT"), ("Web server log", "04/Dec/2026:21:29:07 +0200"),
        ("UNIX date", "Fri Dec  4 21:29:07 +02:00 2026"), ("yyyy-MM-dd", "2026-12-04"),
        ("dd/MM/yyyy", "04/12/2026"), ("MM/dd/yyyy", "12/04/2026"),
        ("EEEE d MMMM yyyy", "Friday 4 December 2026"), ("ISO week date", "2026-W49-5"),
        ("%F %T.%N %z %%", "2026-12-04 21:29:07.123456789 +0200 %"),
        ("%F %T %:z", "2026-12-04 21:29:07 +02:00"),
        ("YYYY-MM-DD", "2026-12-338"),
        ("h hh a X XX XXX x xx xxx Z z", "9 09 PM +02 +0200 +02:00 +02 +0200 +02:00 +0200 +02:00"),
        ("'it''s' E '' yy u", "it's Fri ' 26 2026"),
    ]:
        add("format", fmt, SAMPLE, expected, {"pattern": fmt})
    add("format", "Unsupported Unicode token", SAMPLE, params={"pattern": "uuu DDD ee"}, fail="patternToken",
        detail="ee")
    add("format", "Unsupported POSIX directive", SAMPLE, params={"pattern": "%Q"}, fail="patternToken", detail="%Q")
    add("format", "Unclosed quote", SAMPLE, params={"pattern": "uuuu 'broken"}, fail="patternQuote")
    add("format", "Offset conversion", SAMPLE, "2026-12-04T15:59:07.123456789-03:30", {"outputOffset": "-03:30"})
    add("format", "Civil time stays civil", "20261204T212907", "2026-12-04T21:29:07", {"outputOffset": "UTC"})
    add("format", "Use Parse for a date without clock", "2026-12-04", fail="wire")


def part_tree(local, fraction, epoch, offset_text):
    fields = {
        "year": local.year, "month": local.month, "day": local.day, "hour": local.hour,
        "minute": local.minute, "second": local.second, "nanosecond": int(fraction.ljust(9, "0")),
        "fraction": fraction, "offset": offset_text,
        "offsetSeconds": int(local.utcoffset().total_seconds()) if epoch is not None else None,
        "weekday": local.isoweekday(), "weekdayName": local.strftime("%A"),
        "isoWeek": local.isocalendar().week, "isoWeekYear": local.isocalendar().year,
        "dayOfYear": local.timetuple().tm_yday, "leapYear": sum(month_lengths(local.year)) == 366,
        "unixSeconds": {"number": epoch} if epoch is not None else None,
    }
    return {"tree": {"object": [[k, {"number": str(v)} if type(v) is int else v] for k, v in fields.items()]}}


def calendar_vectors(add):
    for name, raw, duration, expected in [
        ("Clamp leap February", "2024-01-31T23:00:00Z", "P1M", "2024-02-29T23:00:00Z"),
        ("Clamp ordinary February", "2023-01-31T23:00:00", "P1M", "2023-02-28T23:00:00"),
        ("Cross year zero", "0000-01-31T23:00:00+02:00", "-P1M", "-0001-12-31T23:00:00+02:00"),
        ("Subtract one nanosecond", "1970-01-01T00:00:00Z", "-PT0.000000001S", iso(-1)),
        ("Calendar and clock duration", "2023-12-31T23:00:00Z", "P1Y2M3DT4H5M6.5S", "2025-03-04T03:05:06.5Z"),
        ("Week on a fixed offset", "2024-03-31T00:00:00+01:00", "P1W", "2024-04-07T00:00:00+01:00"),
    ]:
        add("shift", name, raw, expected, {"duration": duration})
    add("shift", "Duration fields must be ordered", SAMPLE, params={"duration": "P1D1Y"}, fail="duration")
    add("shift", "Year cap on shift", "+300000000000-12-31T00:00:00Z", params={"duration": "P1D"}, fail="range")
    for name, a, b, form, expected in [
        ("Same instant in two offsets", SAMPLE, "2026-12-04T19:29:07.123456789Z", "seconds", "0"),
        ("Fractional negative delta", "1970-01-01T00:00:00", "1969-12-31T23:59:59.999999999", "seconds", "-0.000000001"),
        ("Exact signed ISO duration", "2026-12-04T19:29:07Z", "2026-12-01T15:24:00.5Z", "duration", "-P3DT4H5M6.5S"),
        ("Calendar clamp with remainder", "2024-01-31T11:00:00Z", "2024-03-01T11:00:00Z", "calendar", "P1M1D"),
        ("Calendar backwards with remainder", "2024-03-31T11:00:00", "2024-01-30T11:00:00", "calendar", "-P2M1D"),
        ("Calendar after offset alignment", "2024-01-31T23:00:00-02:00", "2024-03-01T01:00:00Z", "calendar", "P1M"),
        ("Seconds across signed 64-bit bounds", iso(-2**63*S), iso((2**63-1)*S), "seconds", str(2**64-1)),
    ]:
        add("difference", name, {"a": text(a), "b": text(b)}, expected, {"form": form})
    add("difference", "Civil and instant are incompatible",
        {"a": text("2026-12-04T21:29:07"), "b": text(SAMPLE)}, fail="mixed")
    add("now", "No stored time", fail="emptyNow")
    add("now", "Stored millisecond UTC value", output="2026-12-04T21:29:07.12Z",
        params={"time": "2026-12-04T21:29:07.120Z"})
    add("now", "Stored time must be UTC", params={"time": SAMPLE}, fail="nowUtc")
    date = dt.datetime.fromisoformat(SAMPLE)
    stamp = str(nanos(date)//S)
    add("parts", "Keep trailing zeros as input fraction text", SAMPLE.replace(".123456789", ".1200"),
        part_tree(date, "1200", stamp + ".12", "+02:00"))
    add("parts", "Civil date has null UNIX seconds", "2018-12-31T12:00:00",
        part_tree(dt.datetime(2018, 12, 31, 12), "", None, None))
    add("parts", "Nanosecond UNIX seconds remain exact", SAMPLE,
        part_tree(date, "123456789", stamp + ".123456789", "+02:00"))


def op(id_, **params):
    return {"type": "op", "op": id_, "opVersion": VERSIONS[id_], **({"params": params} if params else {})}


def source(value, type_=None):
    return {"type": "input", "value": {**value, **({"valueType": type_} if type_ else {})}}


def graph(nodes, wires):
    return {"nodes": nodes, "wires": [{"from": a, "to": b} for a, b in wires]}


def step(name, node, value):
    return {"name": name, "request": {"node": node}, "expect": {"outcome": "value", "out": value}}


def simple(folder, raw, input_type, params=None, extra=None):
    nodes = {"dateOp": op(IDS[folder], **(params or {}))}
    wires = []
    if raw is not None:
        nodes["input"] = source(raw, input_type)
        wires.append(("input.out", "dateOp.in"))
    if extra:
        nodes["reader"] = extra
        wires.append(("dateOp.out", "reader.in"))
    return graph(nodes, wires)


def make():
    cases = {f: [] for f in IDS}
    def add(*args, **kwargs):
        vector(cases, *args, **kwargs)
    epoch_vectors(add)
    pattern_vectors(add)
    calendar_vectors(add)

    ex = {
        "number-to": ("unix-nanoseconds", "A UNIX timestamp past the signed 64-bit nanosecond boundary",
                      simple("number-to", number(2**63), "number", {"epoch": "unixNanoseconds"}),
                      [step("Exact ISO date", "dateOp", text(iso(2**63)))]),
        "to-number": ("negative-millisecond", "One millisecond before the UNIX epoch",
                      simple("to-number", text(iso(-1000000)), "text", {"epoch": "unixMilliseconds"},
                             op("bridge.number.to-text")),
                      [step("Show the signed timestamp", "reader", text("-1"))]),
        "parse": ("mail-date", "An email Date header value with its fixed offset",
                  simple("parse", text(SMTP), "text"), [step("Read the email date", "dateOp", text(parse_email(SMTP)))]),
        "format": ("english-date", "Write the weekday and month in English",
                   simple("format", text(SAMPLE), "text", {"pattern": "EEEE d MMMM yyyy"}),
                   [step("Write the date in English", "dateOp", text("Friday 4 December 2026"))]),
        "shift": ("clamp-february", "Move one month from January 31 to the last day of February",
                  simple("shift", text("2024-01-31T23:00:00Z"), "text", {"duration": "P1M"}),
                  [step("Clamp the date", "dateOp", text("2024-02-29T23:00:00Z"))]),
        "now": ("stored-time", "A timestamp already captured by Set to now",
                simple("now", None, None, {"time": "2026-12-04T21:29:07.120Z"}),
                [step("Read the stored time", "dateOp", text("2026-12-04T21:29:07.12Z"))]),
        "parts": ("week-year", "Read the ISO week-year from a date near the new year",
                  simple("parts", text("2018-12-31T00:00:00Z"), "text",
                         extra=op("record.path.number", path="$.isoWeekYear")),
                  [step("Read the week-year", "reader", number(2019))]),
    }
    graph_days = graph({"a": source(text("2024-01-31T11:00:00Z"), "text"),
                        "b": source(text("2024-03-01T11:00:00Z"), "text"),
                        "delta": op(IDS["difference"], form="calendar"), "shift": op(IDS["shift"])},
                       [("a.out", "delta.a"), ("b.out", "delta.b"),
                        ("a.out", "shift.in"), ("delta.out", "shift.duration")])
    ex["difference"] = ("feed-shift", "The largest whole months, followed by days, can feed Shift date",
                        graph_days, [step("The calendar duration", "delta", text("P1M1D")),
                                     step("Apply the duration", "shift", text("2024-03-01T11:00:00Z"))])
    files = {}
    for folder, vectors in cases.items():
        files[DATE/folder/"vectors/dates.json"] = {
            "source": "Civil arithmetic and standard-library cross-checks in scripts/bitsmixer/date-oracle.py",
            "made": "python -I -B scripts/bitsmixer/date-oracle.py --write", "cases": vectors,
        }
        id_, caption, g, checks = ex[folder]
        files[DATE/folder/"examples.json"] = {
            "$schema": "../../examples.schema.json",
            "examples": [{"id": id_, "source": "scripts/bitsmixer/date-oracle.py", "graph": g, "steps": checks}],
        }
        path = DATE/folder/"texts.en.json"
        words = json.loads(path.read_bytes())
        words["examples"] = {id_: caption}
        files[path] = words

    header, local = zip_dates()[0]
    zip_graph = graph({"header": source(binary(header)), "read": op("bridge.number.read", offset=10, type="int32"),
                       "date": op(IDS["number-to"], epoch="dos"),
                       "format": op(IDS["format"], pattern="EEEE d MMMM yyyy")},
                      [("header.out", "read.in"), ("read.out", "date.in"), ("date.out", "format.in")])
    files[OPS/"graphs/date-zip.json"] = {
        "source": "First local header from the stored-files ZIP fixture in compress/archive-list/vectors",
        "graph": zip_graph, "steps": [step("The ZIP date has no offset", "date", text(local.isoformat())),
                                    step("Format the ZIP calendar day", "format", text(local.strftime("%A %d %B %Y").replace(" 0", " ")))],
    }
    mail_graph = graph({"email": source(text(SMTP), "text"), "parse": op(IDS["parse"]),
                        "parts": op(IDS["parts"]), "query": op("record.path.query", expression="$.weekdayName"),
                        "json": op("format.json.format", style="minified"),
                        "weekday": op("record.path.number", path="$.weekday")},
                       [("email.out", "parse.in"), ("parse.out", "parts.in"), ("parts.out", "query.in"),
                        ("query.out", "json.in"), ("parts.out", "weekday.in")])
    mail = email.utils.parsedate_to_datetime(SMTP)
    files[OPS/"graphs/date-mail.json"] = {
        "source": "RFC 5322 Appendix A.1.1 Date header, with email.utils as the reference",
        "graph": mail_graph,
        "steps": [step("The offset stays attached to the email date", "parse", text(parse_email(SMTP))),
                  step("Read the ISO weekday as a number", "weekday", number(mail.isoweekday())),
                  step("Query the record for the weekday name", "json", text('["Friday"]'))],
    }
    return files, {f: len(items) for f, items in cases.items()}


def main():
    locale.setlocale(locale.LC_TIME, "C")
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    args = parser.parse_args()
    check_arithmetic()
    files, counts = make()
    different = []
    for path, want in files.items():
        if args.write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(want, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        elif not path.exists() or json.loads(path.read_bytes()) != want:
            different.append(str(path.relative_to(ROOT)))
    assert not different, different
    print(f"{sum(counts.values())} vectors {counts}; 8 examples, 2 graph scenarios")
    print("12,000 civil arithmetic checks; IERS SHA-1, SHA-256 and GPS transition rows verified")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Parse CSV's and Format CSV's expected outputs, outside the engine.

    python -I scripts/bitsmixer/csv-oracle.py [--write] [--check]

**Parse CSV** (src-shared/ops/parse/csv-parse/vectors/made.json). An accepted case's record is
written here from its own reading of the bytes, by record.h's layout (format 6, ENGINE.md
"Records" and "Parse CSV"): each field's byte range and quoting, each row's, the root's. The
values are Python's: `csv.reader` (strict=True, the delimiter chosen) must read the same rows,
each field's text the same, a blank line ([]) being one empty field. What Python's csv module
doesn't know is this script's: the lines before the header's skipped (by CR, LF and CRLF), the
header's names (none empty, none twice), every row as long as the header (or the first row), a
quote inside an unquoted field refused, UTF-8 (Python's decoder names the first bad byte), and
Detect. An error case's line, column (in characters) and byte offset are worked out from the
offset it names; where csv.reader has the error too (an unclosed quote, a character after a
closing quote) it must refuse the case as well.

**Detect** is this script's own implementation of the rule (ENGINE.md, "Parse CSV"): each of the
comma, semicolon, tab and pipe read as the delimiter over the sample (the first 64 KiB from the
header's line, or 100 records past it); one scores when it appears in every record and the
records with its most common count are a majority; the most such records win, then the most
fields; a tie or nothing scoring is refused; nothing at all is one column. Each Detect case is
cross-checked with `csv.Sniffer` (delimiters limited to the four): its `note` says whether the
Sniffer agrees, and what it says where it doesn't.

**Format CSV** (src-shared/ops/format/csv-format/vectors/made.json). The input records are
written by json-oracle.py (Python's json module) or by this script's Parse CSV. The expected text
is `csv.writer`'s (QUOTE_MINIMAL, the line ending asked), a field at a time: a field this op
quotes and QUOTE_MINIMAL doesn't (a space at either end; a CR with LF line endings) is written by
a QUOTE_ALL writer; a row of one empty field is the writer's own `""`; nothing after the last
row. Every case whose rows are records of text must read back through Parse CSV (this script's)
to the same records: the round trip.

Without --write the vectors files must equal what this script makes; --write writes them.
--check also runs the round-trip graph scenario's expectations (graphs/csv.json).
"""
import csv
import hashlib
import importlib.util
import io
import json
import os
import struct
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HERE = os.path.join(REPO, "scripts", "bitsmixer")
PARSE_VECTORS = os.path.join(REPO, "src-shared", "ops", "parse", "csv-parse", "vectors", "made.json")
FORMAT_VECTORS = os.path.join(REPO, "src-shared", "ops", "format", "csv-format", "vectors", "made.json")
GRAPHS = os.path.join(REPO, "src-shared", "ops", "graphs", "csv.json")
PERR = "parse.csv.parse.errors."
FERR = "format.csv.format.errors."

DELIMS = {"comma": ",", "semicolon": ";", "tab": "\t", "pipe": "|"}
IDS = {v: k for k, v in DELIMS.items()}
NAMES = {",": "Comma", ";": "Semicolon", "\t": "Tab", "|": "Pipe"}
ORDER = [",", ";", "\t", "|"]
SAMPLE_BYTES = 64 * 1024
SAMPLE_RECORDS = 100
CR, LF, Q = 13, 10, 34

csv.field_size_limit(2**31 - 1)


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class Refused(Exception):
    def __init__(self, name, values=None):
        super().__init__(name)
        self.name = name
        self.values = values or {}


# ---- a case's input -------------------------------------------------------------------------------


def input_bytes(v):
    if "text" in v:
        return v["text"].encode("utf-8")
    if "hex" in v:
        return bytes.fromhex(v["hex"])
    if "concat" in v:
        return b"".join(input_bytes(p) for p in v["concat"])
    g = v["generate"]
    assert g["pattern"] == "repeat"
    unit = g["text"].encode("latin-1")
    return (unit * (g["size"] // len(unit) + 1))[: g["size"]]


def place(data, offset, start):
    """The line (CR, LF and CRLF one line break each), the column in characters and the offset"""
    line, line_start, i = 1, start, start
    while i < offset:
        c = data[i]
        if c == CR or c == LF:
            if c == CR and i + 1 < len(data) and data[i + 1] == LF and i + 1 < offset:
                i += 1
            line += 1
            line_start = i + 1
        i += 1
    # A column counts the bytes that start a character, as the engine does
    column = sum(1 for b in data[line_start:offset] if (b & 0xC0) != 0x80) + 1
    return {"line": str(line), "column": str(column), "offset": str(offset)}


# ---- Detect -----------------------------------------------------------------------------------------


def counts_of(s, at_end, limit, d):
    out, count, field_start, quoted, in_record, i, n = [], 0, True, False, False, 0, len(s)
    d = ord(d)
    while i < n:
        c = s[i]
        if quoted:
            if c == Q:
                if i + 1 < n and s[i + 1] == Q:
                    i += 2
                    continue
                quoted = False
            i += 1
            continue
        if c == CR or c == LF:
            out.append(count)
            count, field_start, in_record = 0, True, False
            if c == CR and i + 1 < n and s[i + 1] == LF:
                i += 1
            i += 1
            if len(out) == limit:
                return out
            continue
        in_record = True
        if c == d:
            count += 1
            field_start = True
        else:
            if c == Q and field_start:
                quoted = True
            field_start = False
        i += 1
    if in_record and (at_end or not out):
        out.append(count)
    return out


def detect(sample, at_end, header):
    # Blank lines at the input's end are no rows, so no records either
    if at_end:
        sample = sample.rstrip(b"\r\n")
    limit = SAMPLE_RECORDS + (1 if header else 0)
    cands = []
    first_none = True
    for d in ORDER:
        counts = counts_of(sample, at_end, limit, d)
        c = {"d": d, "records": len(counts), "alike": 0, "count": 0, "appears": False, "scores": False}
        if counts and counts[0]:
            first_none = False
        if counts:
            often = {}
            for x in counts:
                often[x] = often.get(x, 0) + 1
            best = max(often.items(), key=lambda kv: (kv[1], kv[0]))
            c["alike"], c["count"] = best[1], best[0]
            c["appears"] = any(counts)
            c["scores"] = all(counts) and 2 * c["alike"] > len(counts)
        cands.append(c)
    scorers = [c for c in cands if c["scores"]]
    key = lambda c: (c["alike"], c["count"])
    if scorers:
        top = max(key(c) for c in scorers)
        tied = [c for c in scorers if key(c) == top]
        if len(tied) > 1:
            return {"kind": "tie", "words": words(tied)}
        return {"kind": "ok", "d": tied[0]["d"]}
    shown = [c for c in cands if c["appears"]]
    if shown:
        return {"kind": "none", "words": words(shown), "first_none": first_none}
    return {"kind": "one"}


def words(cands):
    parts = [
        f"{NAMES[c['d']]} ({c['count'] + 1} field{'' if c['count'] == 0 else 's'} in {c['alike']} of "
        f"{c['records']} row{'' if c['records'] == 1 else 's'})" for c in cands
    ]
    return parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]


def sniffer_note(sample, ours):
    """csv.Sniffer on the same sample, its delimiters limited to the four"""
    try:
        text = sample.decode("utf-8", errors="replace")
        got = csv.Sniffer().sniff(text, delimiters=",;\t|").delimiter
        theirs = IDS.get(got, repr(got))
    except csv.Error as e:
        theirs = None
        why = str(e)
    if ours == "tie" or ours == "none":
        said = "refuses"
    else:
        said = ours
    if theirs is None:
        return f"csv.Sniffer: no delimiter ({why}); Detect: {said}"
    if theirs == ours:
        return f"csv.Sniffer agrees: {theirs}"
    return f"csv.Sniffer differs: {theirs}; Detect: {said}"


# ---- reading --------------------------------------------------------------------------------------


def unquote(raw, quoted):
    t = raw.decode("utf-8")
    if not quoted:
        return t
    t = t[1:-1] if len(t) >= 2 and t.endswith('"') else t[1:]
    return t.replace('""', '"')


def name_words(raw, quoted):
    cut = raw[:160]
    s = unquote(cut, quoted) if len(cut) == len(raw) else cut.decode("utf-8", errors="ignore").lstrip('"')
    return s[:40] + "…" if len(s) > 40 or len(cut) < len(raw) else s


def read(data, delimiter="detect", header=True, header_line=1, lists=False):
    """The rows read from `data`: (bom, chosen, header fields or None, rows, first row start),
    each row (start, end, line, fields), each field (offset, length, quoted, escapes); or Refused.
    `delimiter` "none" reads one column; `lists` (with a header) leaves the names unchecked
    """
    size = len(data)
    for head, enc in ((b"\xff\xfe\x00\x00", "UTF-32 LE"), (b"\x00\x00\xfe\xff", "UTF-32 BE"),
                      (b"\xff\xfe", "UTF-16 LE"), (b"\xfe\xff", "UTF-16 BE")):
        if data.startswith(head):
            raise Refused("notUtf8Bom", {"encoding": enc})
    bom = 3 if data[:3] == b"\xef\xbb\xbf" else 0
    try:
        data.decode("utf-8")
        bad = -1
    except UnicodeDecodeError as e:
        bad = e.start
    hl = header_line if header else 0

    def fail(name, at, **more):
        v = place(data, at, bom)
        v.update(more)
        raise Refused(name, v)

    pos = bom
    # Excel's "sep=" line: exactly "sep=" and one character, then a line break or the end. It
    # declares the delimiter and is never data; the header's line counts from the next line
    declared, line_offset = None, 0
    first_end = next((i for i in range(bom, size) if data[i] in (CR, LF)), size)
    if data[bom:bom + 4] == b"sep=":
        try:
            ch = data[bom + 4:first_end].decode("utf-8")
        except UnicodeDecodeError:
            ch = ""
        if len(ch) == 1:
            if ch not in ORDER:
                raise Refused("sepUnknown", {"found": "a space" if ch == " " else f"`{ch}`"})
            word = ["a comma", "a semicolon", "a tab", "a pipe"][ORDER.index(ch)]
            if delimiter == "none":
                raise Refused("sepConflict", {"declared": word, "set": "None (one column)", "pick": NAMES[ch]})
            if delimiter != "detect" and DELIMS[delimiter] != ch:
                raise Refused("sepConflict", {"declared": word, "set": NAMES[DELIMS[delimiter]],
                                              "pick": NAMES[ch]})
            declared, line_offset = ch, 1
            pos = first_end
            if pos < size:
                pos += 2 if data[pos:pos + 2] == b"\r\n" else 1
    # The lines before the header's, as they are
    need = hl - 1 if hl > 1 else 0
    skipped = 0
    while skipped < need and pos < size:
        if pos == bad:
            fail("badUtf8", pos)
        c = data[pos]
        if c == CR or c == LF:
            if c == CR and pos + 1 < size and data[pos + 1] == LF:
                pos += 1
            skipped += 1
        pos += 1
    if declared:
        d = declared
    elif delimiter == "none":
        d = None
    elif delimiter == "detect":
        if pos < size:
            n = min(SAMPLE_BYTES, size - pos)
            det = detect(data[pos:pos + n], pos + n == size, bool(hl))
            if det["kind"] in ("tie", "none"):
                name = ("detectTie" if det["kind"] == "tie"
                        else "detectOneColumn" if det["first_none"] else "detectNone")
                raise Refused(name, {"candidates": det["words"]})
            d = det.get("d")
        else:
            d = None
    else:
        d = DELIMS[delimiter]
    dc = ord(d) if d else -1
    st, row_open, fields, rows, hdr, first_count = "start", False, [], [], None, None
    row_start = row_line = fstart = 0
    esc = False
    # The line at the data's start: a sep= line and the lines skipped
    line = 1 + line_offset + skipped
    # Blank lines past the header not yet known to be rows: (offset, line)
    blanks = []
    skip_lf = False
    first_row = None
    first_line = None
    hdr_line = None

    def end_row(end):
        nonlocal row_open, fields, hdr, first_count, first_line, hdr_line
        row_open = False
        if hl and hdr is None:
            seen = {}
            # As lists, the names key nothing: an empty one or one twice is listed as it is
            for i, (o, ln, q, e) in enumerate([] if lists else fields):
                name = unquote(data[o:o + ln], q)
                if not name:
                    raise Refused("emptyName", {"line": str(row_line), "column": str(i + 1)})
                if name in seen:
                    raise Refused("duplicateName", {"line": str(row_line), "name": name_words(data[o:o + ln], q),
                                                    "first": str(seen[name] + 1), "second": str(i + 1)})
                seen[name] = i
            hdr = fields
            hdr_line = row_line
            rows.append(("header", row_start, end, row_line, fields))
            fields = []
            return
        if not hl and first_count is None:
            first_count, first_line = len(fields), row_line
        expected = len(hdr) if hl else first_count
        if len(fields) != expected:
            if hl:
                raise Refused("fieldCountHeader", {"line": str(row_line), "count": str(len(fields)),
                                                   "expected": str(expected), "headerLine": str(hdr_line)})
            raise Refused("fieldCountFirst", {"line": str(row_line), "count": str(len(fields)),
                                              "expected": str(expected), "firstLine": str(first_line)})
        rows.append(("row", row_start, end, row_line, fields))
        fields = []

    while pos < size:
        c = data[pos]
        if skip_lf:
            skip_lf = False
            if c == LF:
                pos += 1
                continue
        if pos == bad:
            fail("badUtf8", pos)
        brk = c == CR or c == LF
        if st == "start" and brk and not row_open and (not hl or hdr is not None):
            # A blank line: a row only if more data follows
            blanks.append((pos, line))
        elif st == "start":
            if not row_open:
                # More data after blank lines: each was a row of one empty field
                for at, ln in blanks:
                    row_start, row_line = at, ln
                    if first_row is None:
                        first_row = at
                    fields.append((at, 0, False, False))
                    end_row(at)
                blanks = []
                row_open, row_start, row_line = True, pos, line
                if first_row is None:
                    first_row = pos
            fstart = pos
            if c == Q:
                st, esc = "quoted", False
            elif c == dc:
                fields.append((pos, 0, False, False))
            elif brk:
                fields.append((pos, 0, False, False))
                end_row(pos)
            else:
                st = "unquoted"
        elif st == "unquoted":
            if c == dc:
                fields.append((fstart, pos - fstart, False, False))
                st = "start"
            elif brk:
                fields.append((fstart, pos - fstart, False, False))
                end_row(pos)
                st = "start"
            elif c == Q:
                fail("quoteInField", pos)
        elif st == "quoted":
            if c == Q:
                st = "after"
        else:  # after a quote in a quoted field
            if c == Q:
                esc, st = True, "quoted"
            elif c == dc or brk:
                fields.append((fstart, pos - fstart, True, esc))
                if brk:
                    end_row(pos)
                st = "start"
            else:
                expected = (["a comma", "a semicolon", "a tab", "a pipe"][ORDER.index(d)] + " or a line break"
                            if d else "a line break")
                f = chr(c) if 0x21 <= c <= 0x7E else None
                found = ("a backtick" if c == 0x60 else f"`{f}`") if f else ("a space" if c == 0x20 else f"0x{c:02X}")
                fail("afterQuote", pos, expected=expected, found=found)
        if brk:
            line += 1
            if c == CR:
                skip_lf = True
        pos += 1
    if st == "quoted":
        fail("unclosedQuote", fstart)
    if st == "after":
        fields.append((fstart, pos - fstart, True, esc))
        end_row(pos)
    elif st == "unquoted":
        fields.append((fstart, pos - fstart, False, False))
        end_row(pos)
    elif st == "start" and row_open:
        fields.append((pos, 0, False, False))
        end_row(pos)
    if hl and hdr is None:
        body = data[bom:]
        breaks = body.count(b"\r\n")
        breaks += body.replace(b"\r\n", b"").count(b"\r") + body.replace(b"\r\n", b"").count(b"\n")
        last = max(body.rfind(b"\r"), body.rfind(b"\n"))
        lines = breaks + (1 if len(body) > last + 1 else 0)
        raise Refused("headerPast", {"line": str(hl + line_offset), "count": str(lines)})
    chosen = IDS.get(d, "none") + (" sep" if declared else "")
    return {"bom": bom, "chosen": chosen, "d": d, "rows": rows, "first": first_row, "data_start": pos,
            "lists": lists}


def python_rows(data, start, d):
    """csv.reader's rows from `start` (strict): a blank line one empty field, but blank lines at
    the end no rows (csv.reader gives each as [])"""
    text = data[start:].decode("utf-8")
    delim = d
    if not delim:
        delim = next(ch for ch in "\x1f\x1e\x1d\x01" if ch not in text)
    rows = list(csv.reader(io.StringIO(text, newline=""), delimiter=delim, strict=True))
    while rows and not rows[-1]:
        rows.pop()
    return [r if r else [""] for r in rows]


# ---- the record ------------------------------------------------------------------------------------

STRING, ARRAY, OBJECT = 4, 5, 6
KEY_ESCAPES, VALUE_ESCAPES = 2, 4
DOUBLE, KEY_SHIFT = 2, 3


def item(kind, offset, length, flags=0, style=0, count=0, first=0, key_delta=0, key_length=0):
    b = bytes([kind, flags]) + offset.to_bytes(6, "little") + length.to_bytes(6, "little")
    return b + struct.pack("<HIIII", style, count, first, key_delta, key_length)


def record(data, r):
    header = r["rows"][0][4] if r["rows"] and r["rows"][0][0] == "header" and not r["lists"] else None
    body = [x for x in r["rows"] if x[0] == "row"]
    fields, rows = [], []
    for _, start, end, _, fs in body:
        first = len(fields)
        for i, (o, ln, q, e) in enumerate(fs):
            style, flags, kd, kl = DOUBLE if q else 0, VALUE_ESCAPES if e else 0, 0, 0
            if header is not None:
                ho, hln, hq, he = header[i]
                kd, kl = o - ho, hln
                style |= (DOUBLE if hq else 0) << KEY_SHIFT
                if he:
                    flags |= KEY_ESCAPES
            fields.append(item(STRING, o, ln, flags, style, 0, 0, kd, kl))
        rows.append(item(OBJECT if header is not None else ARRAY, start, end - start, 0, 0, len(fs),
                         first if fs else 0))
    if r["rows"]:
        root_at = r["rows"][0][1]
        root = item(ARRAY, root_at, r["rows"][-1][2] - root_at, 0, 0, len(rows), len(fields) if rows else 0)
    else:
        root = item(ARRAY, len(data), 0)
    items = fields + rows + [root]
    t = b"BMR1" + struct.pack("<HHQQQII", 2, 6, len(items), len(items) - 1, len(data), 2 if rows else 1, 0)
    return data + b"".join(items) + t + bytes(64 - len(t))


def names_of(data, r):
    """The header's names as text (None without a header)"""
    if not (r["rows"] and r["rows"][0][0] == "header"):
        return None
    return [unquote(data[o:o + ln], q) for o, ln, q, _ in r["rows"][0][4]]


def values_of(data, r):
    """The rows' texts: records by the header's names, or lists"""
    header = r["rows"][0][4] if r["rows"] and r["rows"][0][0] == "header" and not r["lists"] else None
    names = [unquote(data[o:o + ln], q) for o, ln, q, _ in header] if header is not None else None
    out = []
    for kind, _, _, _, fs in r["rows"]:
        if kind == "header":
            continue
        texts = [unquote(data[o:o + ln], q) for o, ln, q, _ in fs]
        out.append(dict(zip(names, texts)) if names is not None else texts)
    return out


def parse_case(name, value, params=None, note=None, big=False):
    params = params or {}
    data = input_bytes(value)
    case = {"name": name}
    if params:
        case["params"] = params
    case["in"] = {"in": value}
    delimiter = params.get("delimiter", "detect")
    header = params.get("header", True)
    hl = params.get("headerLine", 1)
    lists = header and params.get("rows", "records") == "lists"
    try:
        r = read(data, delimiter, header, hl, lists)
    except Refused as e:
        case["error"] = {"key": PERR + e.name, "values": e.values}
        # csv.reader refuses what it knows too
        if e.name in ("unclosedQuote", "afterQuote"):
            try:
                skip = read_start(data, delimiter, header, hl)
                if skip is not None:
                    python_rows(data, skip[0], skip[1])
                    raise AssertionError(f"{name}: csv.reader accepts it")
            except csv.Error:
                pass
        if note:
            case["note"] = note
        return case
    # The texts: csv.reader's, row for row
    texts = []
    for kind, _, _, _, fs in r["rows"]:
        texts.append([unquote(data[o:o + ln], q) for o, ln, q, _ in fs])
    if r["first"] is not None:
        theirs = python_rows(data, r["first"], r["d"])
        assert theirs == texts, f"{name}: csv.reader reads {theirs[:3]}, this script {texts[:3]}"
    rec = record(data, r)
    if big:
        case["out"] = {"out": {"sha256": hashlib.sha256(rec).hexdigest()}, "chosen": {"text": r["chosen"]}}
    else:
        case["out"] = {"out": {"hex": rec.hex()}, "chosen": {"text": r["chosen"]}}
    # The header's names as a list of text, with a header (the output is hidden without one)
    if header:
        names = names_of(data, r) or []
        case["out"]["names"] = {"list": {"type": "text", "items": [{"text": t} for t in names]}}
    if note:
        case["note"] = note
    return case


def read_start(data, delimiter, header, hl):
    """Where the data starts and the delimiter, for csv.reader on a refused case (None: Detect
    refused or no data)"""
    bom = 3 if data[:3] == b"\xef\xbb\xbf" else 0
    pos, skipped, need = bom, 0, (hl - 1 if header and hl > 1 else 0)
    while skipped < need and pos < len(data):
        c = data[pos]
        if c in (CR, LF):
            if c == CR and pos + 1 < len(data) and data[pos + 1] == LF:
                pos += 1
            skipped += 1
        pos += 1
    if delimiter != "detect":
        return pos, DELIMS.get(delimiter)
    n = min(SAMPLE_BYTES, len(data) - pos)
    det = detect(data[pos:pos + n], pos + n == len(data), header)
    return (pos, det.get("d")) if det["kind"] in ("ok", "one") else None


def detect_note(value, params):
    data = input_bytes(value)
    hl = params.get("headerLine", 1) if params.get("header", True) else 0
    start = read_start(data, "comma", bool(hl), hl or 1)[0]
    n = min(SAMPLE_BYTES, len(data) - start)
    det = detect(data[start:start + n], start + n == len(data), bool(hl))
    ours = IDS.get(det.get("d"), det["kind"]) if det["kind"] == "ok" else ("none" if det["kind"] == "one"
                                                                            else det["kind"])
    if det["kind"] == "none":
        ours = "none"
    elif det["kind"] == "one":
        ours = "one column"
    return sniffer_note(data[start:start + n], ours if det["kind"] != "none" else "none")


def parse_cases():
    C = []

    def add(name, text=None, params=None, value=None, detect_case=False, big=False):
        v = value if value is not None else {"text": text}
        p = params or {}
        note = detect_note(v, p) if detect_case else None
        C.append(parse_case(name, v, p, note, big))

    # Each delimiter, set
    add("comma, a header", "name,age\r\nAda,36\r\nAlan,41\r\n", {"delimiter": "comma"})
    add("semicolon, a header", "name;city\nAda;London\nGrace;New York\n", {"delimiter": "semicolon"})
    add("tab, a header", "id\tnote\n1\tfirst, of all\n2\tsecond\n", {"delimiter": "tab"})
    add("pipe, a header", "a|b|c\n1|2|3", {"delimiter": "pipe"})
    add("every value is text, as written", "zip,n,flag,pad\n01234,1e5,true, x \n", {"delimiter": "comma"})
    # Quoting
    add("quoted fields: the delimiter, line breaks, a doubled quote, a quote at a field's end",
        'k,v\r\n"a,b","line one\r\nline two"\r\n"say ""hi""","end"""\r\n"lf\nonly",""\r\n',
        {"delimiter": "comma"})
    add("empty fields: between delimiters, quoted, at the end", 'a,b,c\n,,\n"",x,\nq,,""\n',
        {"delimiter": "comma"})
    add("a quoted name with a doubled quote, and a quoted name", '"say ""a""","b"\n1,2\n',
        {"delimiter": "comma"})
    add("a quoted field with a CR alone inside, and CR line ends", 'a,b\r"x\ry",2\r3,4', {"delimiter": "comma"})
    add("a field of non-ASCII characters", "名前,ville\nこんにちは,Zürich\n", {"delimiter": "comma"})
    # The refusals, each at its place
    add("an unclosed quote, refused where it opens", 'a,b\n1,"two\nthree\n4,5\n', {"delimiter": "comma"})
    add("a quote inside an unquoted field", 'a,b\n1,tw"o\n', {"delimiter": "comma"})
    add("a character after the closing quote", 'a,b\n"one"x,2\n', {"delimiter": "comma"})
    add("a space after the closing quote", 'a,b\n"one" ,2\n', {"delimiter": "comma"})
    add("a character after the closing quote, one column", '"a"\n"b"c\n', {"delimiter": "detect"})
    add("a row with more fields than the header", "a,b\n1,2\n3,4,5\n", {"delimiter": "comma"})
    add("a row with fewer fields than the header", "a,b,c\n1,2,3\n4,5\n", {"delimiter": "comma"})
    add("no header: a row with fewer fields than the first", "1,2,3\n4,5,6\n7,8\n",
        {"delimiter": "comma", "header": False})
    add("a name twice", "id,name,id\n1,2,3\n", {"delimiter": "comma"})
    add("a name twice, once quoted", 'a,"a"\n1,2\n', {"delimiter": "comma"})
    add("an empty name", "a,,c\n1,2,3\n", {"delimiter": "comma"})
    add("an empty quoted name", 'a,""\n1,2\n', {"delimiter": "comma"})
    add("a long name twice, its words cut", "x" * 60 + "," + "x" * 60 + "\n1,2\n", {"delimiter": "comma"})
    add("the header's line past the file's end", "title\nsub\n", {"delimiter": "comma", "headerLine": 3})
    add("the header's line past the end: line 2 after the last line break", "title\n",
        {"delimiter": "comma", "headerLine": 2})
    add("an empty file with a header", "", {"delimiter": "comma"})
    add("bytes that aren't UTF-8 in a field", None, {"delimiter": "comma"},
        value={"hex": "612c620a312cff0a"})
    add("a character cut short at the end, in a quoted field", None, {"delimiter": "comma"},
        value={"hex": "612c620a312c22e282"})
    add("bytes that aren't UTF-8 in the lines before the header", None,
        {"delimiter": "comma", "headerLine": 2}, value={"hex": "c0af0a612c620a"})
    add("a surrogate's bytes in a field", None, {"delimiter": "comma"}, value={"hex": "610aeda0800a"})
    add("a UTF-16 LE byte order mark", None, {"delimiter": "comma"}, value={"hex": "fffe61002c00"})
    add("a UTF-32 BE byte order mark", None, {}, value={"hex": "0000feff00000061"})
    # The header's line
    add("the header on line 3: a title and a comment skipped as they are",
        'Sales report, 2026\r# exported "as is", quotes and all\r\nregion;total\nNorth;10\nSouth;20\n',
        {"delimiter": "semicolon", "headerLine": 3})
    add("the header on line 3 with Detect: the sample starts at the header",
        "Report: a, b, c\nmade today\nx;y\n1;2\n3;4\n", {"headerLine": 3}, detect_case=True)
    add("no header: a list of lists", "1,2\n3,4\n", {"delimiter": "comma", "header": False})
    add("no header, an empty file: an empty list", "", {"delimiter": "comma", "header": False})
    add("no header, Detect on an empty file: one column, nothing", "", {"header": False})
    add("a header and no rows", "a,b\n", {"delimiter": "comma"})
    add("a header without a line break and no rows", "a,b", {"delimiter": "comma"})
    # The BOM
    add("a byte order mark, dropped", "﻿name,age\nAda,36\n", {"delimiter": "comma"})
    add("a byte order mark, then Detect", "﻿a;b\n1;2\n", {}, detect_case=True)
    add("a byte order mark, then an unclosed quote: the column after it",
        "﻿\"a\n", {"delimiter": "comma", "header": False})
    # Line breaks
    add("mixed line breaks: CRLF, LF and CR", "a,b\r\n1,2\n3,4\r5,6\r\n7,8", {"delimiter": "comma"})
    add("a trailing line break isn't a row", "a\n1\n", {"delimiter": "comma"})
    add("a blank line inside: a row of one empty field (one column)", "a\n1\n\n2\n", {"delimiter": "comma"})
    add("a blank line inside, two columns: refused", "a,b\n1,2\n\n3,4\n", {"delimiter": "comma"})
    # Blank lines at the end are no rows, however many; one before more data still is a row
    add("a blank line at the end: no row", "a,b\n1,2\n\n", {"delimiter": "comma"})
    add("two blank lines at the end: no rows", "a,b\n1,2\n\n\n", {"delimiter": "comma"})
    add("CRLF blank lines at the end: no rows", "a,b\r\n1,2\r\n\r\n\r\n", {"delimiter": "comma"})
    add("CR blank lines at the end: no rows", "a,b\r1,2\r\r", {"delimiter": "comma"})
    add("blank lines at the end, one column: no rows", "a\n1\n\n\n", {"delimiter": "comma"})
    add("blank lines at the end with Detect: the sample ends at the last row",
        "a;b\n1;2\n\n\n", {}, detect_case=True)
    add("a blank line in the middle, then blank lines at the end: refused at the middle one",
        "a,b\n1,2\n\n3,4\n\n\n", {"delimiter": "comma"})
    add("a blank line in the middle of one column, blank lines at the end: one empty row",
        "a\n1\n\n2\n\n", {"delimiter": "comma"})
    add("blank lines at the end, no header: no rows", "1,2\n3,4\n\n\n", {"delimiter": "comma", "header": False})
    add("only a line break, no header: no rows", "\n", {"delimiter": "comma", "header": False})
    add("blank lines, then data, no header: the blank lines are rows", "\n\n1\n",
        {"delimiter": "comma", "header": False})
    add("a header, then only blank lines: no rows", "a,b\n\n\n", {"delimiter": "comma"})
    add("blank lines after a quoted field at the end: no rows", 'a,b\n1,"x\ny"\n\n',
        {"delimiter": "comma"})
    # Excel's sep= line: declared, never data; the header's line counts after it
    add("sep=; with Detect: the semicolon declared", "sep=;\r\nname;price\r\ntea;1,50\r\n", {})
    add("sep=, with the comma set", "sep=,\nname,age\nAda,36\n", {"delimiter": "comma"})
    add("sep=| with a title after it: header line 2 is the file's line 3",
        "sep=|\nStock\nitem|n\ntea|12\n", {"headerLine": 2})
    add("sep=\\t (a tab) with Detect", "sep=\t\na\tb\n1\t2\n", {})
    add("sep=; after a byte order mark", "﻿sep=;\na;b\n1;2\n", {})
    add("sep=; then a row with too many fields: the file's own line", "sep=;\na;b\n1;2;3\n", {})
    add("sep=; and nothing else", "sep=;", {"header": False})
    add("sep=; with a header past the end: the file's line numbers", "sep=;\n", {})
    add("sep=; with no header", "sep=;\n1;2\n3;4\n", {"header": False})
    add("sep=; with the comma set: refused", "sep=;\na;b\n", {"delimiter": "comma"})
    add("sep=; with None set: refused", "sep=;\na;b\n", {"delimiter": "none"})
    add("sep=: (another character): refused", "sep=:\na:b\n", {})
    add("sep= and a space: refused", "sep= \na b\n", {})
    add("sep=€ (a character of three bytes): refused", "sep=€\na€b\n", {})
    add("sep=;; isn't a declaration: a line of data", "sep=;;\na;b\n", {"delimiter": "semicolon", "header": False})
    add("Sep=; (a capital) isn't a declaration", "Sep=;\na;b\n", {"delimiter": "semicolon", "header": False})
    add("sep= on line 2 isn't a declaration", "a;b\nsep=;\n", {"delimiter": "semicolon", "header": False})
    # None: one column whose values may hold any delimiter
    add("None: one column with decimal commas", "price\n1,5\n2,75\n", {"delimiter": "none"})
    add("None: quotes still read, a line break inside one", 'note\n"a, b"\n"two\nlines"\n',
        {"delimiter": "none"})
    add("None: no header", "1;2\n3,4\n", {"delimiter": "none", "header": False})
    add("None: a character after a closing quote", 'a\n"x",y\n', {"delimiter": "none"})
    add("Detect: one column with decimal commas, refused, pointing at None", "price\n1,5\n2,75\n", {},
        detect_case=True)
    add("Detect: the header has a delimiter, the rows mostly not: refused as before", "a,b\nx\ny,z\nw\n", {},
        detect_case=True)
    # Rows as Lists: the data rows as lists, the names on Header
    add("Rows as Lists: lists without the header row", "name,age\nAda,36\nAlan,41\n",
        {"delimiter": "comma", "rows": "lists"})
    add("Rows as Lists: a name twice and an empty name, listed as they are", "id,,id\n1,2,3\n",
        {"delimiter": "comma", "rows": "lists"})
    add("Rows as Lists: a row with another count, refused", "a,b\n1,2\n3\n",
        {"delimiter": "comma", "rows": "lists"})
    add("Rows as Lists on header line 2", "Report\na;b\n1;2\n", {"headerLine": 2, "rows": "lists"})
    add("Rows as Lists with no header: as without", "1,2\n3,4\n",
        {"delimiter": "comma", "header": False, "rows": "lists"})
    add("Rows as Lists: a header and no rows", "a,b\n", {"delimiter": "comma", "rows": "lists"})
    add("the header's names, quoted with a doubled quote", '"say ""a""",b\n1,2\n', {"delimiter": "comma"})
    add("a CR line break at the end isn't a row", "a,b\r1,2\r", {"delimiter": "comma"})
    # Detect
    add("Detect: comma", "name,age,city\nAda,36,London\nAlan,41,Wilmslow\n", {}, detect_case=True)
    add("Detect: semicolon, commas inside quoted fields don't count",
        'price;note\n"1,50";"a, b"\n"2,75";"c, d, e"\n', {}, detect_case=True)
    add("Detect: semicolon, commas in the fields as written",
        "Name;Betrag\nMüller, Hans;1,50\nSchmidt, Eva;2,75\n", {}, detect_case=True)
    add("Detect: tab", "a\tb\tc\n1\t2\t3\n", {}, detect_case=True)
    add("Detect: pipe", "a|b\n1|2\n3|4\n", {}, detect_case=True)
    add("Detect: one column (no candidate appears)", "name\nAda\nAlan\n", {}, detect_case=True)
    add("Detect: one column, no header", "x\ny\n", {"header": False}, detect_case=True)
    add("Detect: a tie, refused", "a,b;c\n1,2;3\n4,5;6\n", {}, detect_case=True)
    add("Detect: none splits the rows alike, refused", "a,b\nc;d\ne|f\n", {}, detect_case=True)
    add("Detect: most rows alike win, a minority with another count", "a,b\n1,2\n3,4\n5,6,7\n",
        {"header": False}, detect_case=True)
    add("Detect: the most fields win when as many rows are alike", "a,b,c;d\n1,2,3;4\n",
        {"header": False}, detect_case=True)
    add("Detect: absent from one row, so it can't score; the other one does",
        "a;b,c\n1;2,3\n4;5\n", {"header": False}, detect_case=True)
    # The sample's bounds: 101 records with the header, then the 64 KiB
    rows = "x;y,z\n" * 101 + "1;2\n" * 20
    add("Detect: the header and 100 records sampled (both alike there: a tie)", rows, {}, detect_case=True)
    add("the same file with the semicolon set", rows, {"delimiter": "semicolon"})
    rows = "x;y,z\n" * 100 + "1;2\n" * 20
    add("Detect: no header, 100 records sampled (a tie)", rows, {"header": False}, detect_case=True)
    rows = "x;y,z\n" * 101 + "1;2\n" * 20
    add("Detect: no header, the 101st record sampled out of 101 is not: past the bound (a tie still)",
        rows, {"header": False}, detect_case=True)
    rows = "x;y,z\n" * 99 + "1;2\n" * 2
    add("Detect: no header, records past the 99th inside the sample: semicolon",
        rows, {"header": False}, detect_case=True)
    long_row = '"' + "q" * 1000 + '"|b;c\n'
    value = {"concat": [{"generate": {"pattern": "repeat", "text": long_row, "size": len(long_row) * 70}},
                        {"text": "1;2\n" * 5}]}
    add("Detect: the first 64 KiB sampled, the record it cuts left out (a tie)", None, {}, value=value,
        detect_case=True)
    value = {"concat": [{"generate": {"pattern": "repeat", "text": "a,", "size": 80000}},
                        {"text": "b\n"}]}
    add("Detect: no record ends in the first 64 KiB: the cut one is the sample", None, {"header": False},
        value=value, detect_case=True, big=True)
    add("Detect: quoted fields with line breaks hold semicolons", 'a,b\n"x;\ny",1\n"p;q",2\n', {},
        detect_case=True)
    # Large: the runner's pieces and chunks cut fields, quotes and line breaks
    row = '42,"a ""quoted"" value, with a comma",' + '"' + "line\r\nbreak " * 200 + '",plain\r\n'
    value = {"concat": [{"text": "id,text,long,last\r\n"},
                        {"generate": {"pattern": "repeat", "text": row, "size": len(row) * 600}}]}
    add("1.6 MB: quoted fields of a few KiB with line breaks, CRLF rows", None, {}, value=value, big=True)
    row = "1,22,333,4444,a,bb\n"
    value = {"concat": [{"text": "c1,c2,c3,c4,c5,c6\n"},
                        {"generate": {"pattern": "repeat", "text": row, "size": len(row) * 70000}}]}
    add("1.3 MB of short fields, LF rows", None, {"delimiter": "comma"}, value=value, big=True)
    return C


def parse_vectors():
    return {
        "source": "Made (task 188) from RFC 4180 (quoting, line breaks, the header) and Parse CSV's own rules "
        "(the header's line, the names, the row lengths, UTF-8, Detect). The records are written by "
        "scripts/bitsmixer/csv-oracle.py from its own reading of the bytes by record.h's layout, each "
        "field's text read by Python's csv.reader (strict) too; Detect by the oracle's own implementation "
        "of the rule, each case's note comparing csv.Sniffer; errors: the line, column and byte offset "
        "worked out from the offset each names",
        "made": True,
        "cases": parse_cases(),
    }


# ---- Format CSV -------------------------------------------------------------------------------------


class Num:
    def __init__(self, text):
        self.text = text


def pairs_last(pairs):
    """A JSON object's members as Format CSV reads them: a name twice is its last member"""
    out = []
    for i, (k, v) in enumerate(pairs):
        if any(k2 == k for k2, _ in pairs[i + 1:]):
            continue
        out.append((k, v))
    return out


def loads(text):
    return json.loads(text, object_pairs_hook=lambda p: ("obj", p), parse_int=Num, parse_float=Num)


def compact(v):
    if isinstance(v, tuple):
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + compact(x) for k, x in v[1]) + "}"
    if isinstance(v, list):
        return "[" + ",".join(compact(x) for x in v) + "]"
    if isinstance(v, Num):
        return v.text
    if v is True:
        return "true"
    if v is False:
        return "false"
    if v is None:
        return "null"
    return json.dumps(v, ensure_ascii=False)


def cell(v):
    if v is None:
        return ""
    if isinstance(v, (tuple, list)):
        return compact(v)
    if isinstance(v, Num):
        return v.text
    if v is True:
        return "true"
    if v is False:
        return "false"
    return v


def needs_quotes(t, d):
    return any(ch in t for ch in (d, '"', "\r", "\n")) or (t and (t[0] == " " or t[-1] == " "))


def write_field(t, d, lt, first=False):
    """One field by csv.writer: QUOTE_MINIMAL, or QUOTE_ALL where this op quotes and it wouldn't.
    `first`: the text's first field, quoted when it starts with U+FEFF (a reader would take its
    bytes for a byte order mark)"""
    if t == "":
        return ""
    f = io.StringIO()
    bom = first and t.startswith("﻿")
    mode = csv.QUOTE_ALL if needs_quotes(t, d) or bom else csv.QUOTE_MINIMAL
    csv.writer(f, delimiter=d, lineterminator=lt, quoting=mode).writerow([t])
    out = f.getvalue()[: -len(lt)]
    if mode == csv.QUOTE_MINIMAL:
        assert out == t, f"QUOTE_MINIMAL quoted {t!r}, which this op doesn't"
    return out


def write_line(cells, d, lt, first=False):
    if len(cells) == 1 and cells[0] == "":
        f = io.StringIO()
        csv.writer(f, delimiter=d, lineterminator=lt).writerow([""])
        return f.getvalue()[: -len(lt)]  # the writer's own ""
    return d.join(write_field(c, d, lt, first and i == 0) for i, c in enumerate(cells))


def format_text(tree, d=",", header=True, crlf=True, end=True):
    """Format CSV's text for a tree (loads' form), or Refused. Each line as csv.writer ends it, with
    its line terminator; `end` off: the last one stripped"""
    lt = "\r\n" if crlf else "\n"

    def kind(v):
        return ("a record" if isinstance(v, tuple) else "a list" if isinstance(v, list) else "null" if v is None
                else "true" if v is True else "false" if v is False else "a number" if isinstance(v, Num)
                else "a string")
    if not isinstance(tree, list):
        raise Refused("notTable", {"kind": kind(tree)})
    if not tree:
        return ""
    lines = []
    if isinstance(tree[0], tuple):
        columns = []
        for k, row in enumerate(tree):
            if not isinstance(row, tuple):
                raise Refused("rowNotRecord", {"path": f"$[{k}]", "kind": kind(row)})
            for name, _ in pairs_last(row[1]):
                if name not in columns:
                    columns.append(name)
        if header:
            lines.append(write_line(columns, d, lt, True))
        for row in tree:
            members = dict(pairs_last(row[1]))
            lines.append(write_line([cell(members[c]) if c in members else "" for c in columns], d, lt,
                                    not lines))
    elif isinstance(tree[0], list):
        for k, row in enumerate(tree):
            if not isinstance(row, list):
                raise Refused("rowNotList", {"path": f"$[{k}]", "kind": kind(row)})
            lines.append(write_line([cell(v) for v in row], d, lt, not lines))
    else:
        raise Refused("firstRow", {"kind": kind(tree[0])})
    text = "".join(line + lt for line in lines)
    return text if end else text[: -len(lt)]


def round_trip(tree, text, d, header, crlf):
    """A list of records of text, written with a header: Parse CSV (this script's) reads it back"""
    if not header or not tree or not all(isinstance(r, tuple) for r in tree):
        return False
    if not all(isinstance(v, str) for r in tree for _, v in r[1]):
        return False
    names = []
    for r in tree:
        for k, _ in pairs_last(r[1]):
            if k not in names:
                names.append(k)
    if not names or any(n == "" for n in names):
        return False
    data = text.encode("utf-8")
    back = values_of(data, read(data, IDS[d], True, 1))
    want = [{n: dict(pairs_last(r[1])).get(n, "") for n in names} for r in tree]
    assert back == want, f"the round trip reads {back[:2]}, not {want[:2]}"
    return True


JSON_ORACLE = None


def json_record(text):
    global JSON_ORACLE
    if JSON_ORACLE is None:
        JSON_ORACLE = load("json_oracle", "json-oracle.py")
    return JSON_ORACLE.record(text.encode("utf-8"))[0]


def format_cases():
    C = []
    trips = [0]

    def add(name, json_text=None, params=None, csv_text=None):
        p = params or {}
        d = DELIMS[p.get("delimiter", "comma")]
        header = p.get("header", True)
        crlf = p.get("lineEnding", "crlf") == "crlf"
        end = p.get("endLine", True)
        if json_text is not None:
            rec, tree = json_record(json_text), loads(json_text)
        else:
            data = csv_text.encode("utf-8")
            r = read(data, "detect", True, 1)
            rec = record(data, r)
            tree = [("obj", list(x.items())) for x in values_of(data, r)]
        case = {"name": name}
        if p:
            case["params"] = p
        case["in"] = {"in": {"hex": rec.hex()}}
        try:
            text = format_text(tree, d, header, crlf, end)
            case["out"] = {"out": {"text": text}}
            if round_trip(tree, text, d, header, crlf):
                trips[0] += 1
        except Refused as e:
            case["error"] = {"key": FERR + e.name, "values": e.values}
        C.append(case)

    add("a list of records, a header row, CRLF", '[{"name":"Ada","age":36},{"name":"Alan","age":41}]')
    add("LF line endings", '[{"name":"Ada","age":36},{"name":"Alan","age":41}]', {"lineEnding": "lf"})
    add("End with a line break off: nothing after the last row", '[{"name":"Ada","age":36},{"name":"Alan","age":41}]',
        {"endLine": False})
    add("End with a line break off, LF", '[{"name":"Ada","age":36},{"name":"Alan","age":41}]',
        {"lineEnding": "lf", "endLine": False})
    add("End with a line break off, a last row of one empty field: \"\"", '[["a"],[""]]', {"endLine": False})
    add("End with a line break off, a list of lists", '[["a","b"],["1","2"]]', {"endLine": False})
    add("End with a line break off, an empty list: no text", "[]", {"endLine": False})
    add("End with a line break off, no header row", '[{"name":"Ada"}]', {"header": False, "endLine": False})
    add("no header row", '[{"name":"Ada","age":36},{"name":"Alan","age":41}]', {"header": False})
    add("the columns: the first record's names, then each new name at the end, empty where missing",
        '[{"a":"1","b":"2"},{"b":"3","c":"4"},{"d":"5","a":"6"}]')
    add("a name twice in a record: its last value, at its last place", '[{"a":"1","b":"2","a":"3"}]')
    add("nested values as compact JSON",
        '[{"id":1,"tags":["x","y"],"meta":{"k":[1,2],"q":"say \\"hi\\""},"empty":[],"none":{}}]')
    add("null, true, false and numbers as written", '[{"n":null,"t":true,"f":false,"x":1.50,"y":-0,"z":1e400}]')
    add("quoting only where needed: the delimiter, a quote, CR, LF, a space at either end",
        '[{"plain":"abc","comma":"a,b","quote":"5\\" disk","cr":"a\\rb","lf":"a\\nb","lead":" x",'
        '"trail":"x ","inner":"a b","semi":"a;b"}]')
    add("the first name starting with U+FEFF is quoted (it would read as a byte order mark)",
        '[{"\\ufeffa":"\\ufeffb"}]')
    add("no header: the first field starting with U+FEFF is quoted, a later one isn't",
        '[{"a":"\\ufeffb","c":"\\ufeffd"},{"a":"\\ufeffe","c":"f"}]', {"header": False})
    add("a list of lists: the first field starting with U+FEFF is quoted",
        '[["\\ufeffx","\\ufeffy"],["\\ufeffz"]]')
    add("a semicolon: commas need no quotes, semicolons do", '[{"a":"1,5","b":"x;y"}]', {"delimiter": "semicolon"})
    add("a tab", '[{"a":"1","b":"two words"},{"a":"3","b":"x\\ty"}]', {"delimiter": "tab"})
    add("a pipe", '[{"a":"x|y","b":"2"}]', {"delimiter": "pipe"})
    add("a CR with LF line endings is quoted too", '[{"a":"x\\ry"}]', {"lineEnding": "lf"})
    add("names that need quotes", '[{"a,b":"1","say \\"x\\"":"2"," lead":"3"}]')
    add("a list of lists: row by row, as long as each is", '[["a","b","c"],["1"],[],["x",2,null,true]]')
    add("a list of lists ignores the header row", '[["a","b"],["1","2"]]', {"header": False})
    add("a row of one empty field is written \"\"", '[[""],["a"],[null]]')
    add("one column, an empty value: \"\"", '[{"a":"x"},{"a":""},{"b":"y"}]')
    add("empty records: an empty header line and empty rows", "[{},{}]")
    add("an empty list: no text", "[]")
    add("an empty field among others stays empty", '[["a","","c"],["",""]]')
    add("non-ASCII text", '[{"名前":"こんにちは","ville":"Zürich"}]')
    add("the root a record: refused", '{"a":1}')
    add("the root a string: refused", '"text"')
    add("the first item a number: refused", "[1,2]")
    add("a list among records: refused", '[{"a":"1"},["x"]]')
    add("a record among lists: refused", '[["x"],{"a":"1"}]')
    add("a string among records: refused", '[{"a":"1"},{"a":"2"},"x"]')
    add("Parse CSV's tree back to CSV", csv_text='name,note\r\nAda,"a, b"\r\nAlan,"say ""hi"""\r\n')
    add("Parse CSV's tree with a line break in a field, LF", None, {"lineEnding": "lf"},
        csv_text='k;v\n1;"two\nlines"\n')
    add("Parse CSV's tree, semicolons", None, {"delimiter": "semicolon"}, csv_text="a;b\n1,5;2\n")
    return C, trips[0]


def format_vectors():
    cases, trips = format_cases()
    return {
        "source": "Made (task 188): the input records written by json-oracle.py (Python's json module) or by "
        "scripts/bitsmixer/csv-oracle.py's Parse CSV; the expected text by Python's csv.writer "
        "(QUOTE_MINIMAL, the line ending asked; a field it wouldn't quote but Format CSV does, a space at "
        "either end or a CR with LF line endings, by a QUOTE_ALL writer), each line ended by its terminator, the last one stripped when End with a "
        "line break is off. "
        f"{trips} cases of records of text read back through the oracle's Parse CSV to the same records",
        "made": True,
        "cases": cases,
    }


# ---- the graph scenario ------------------------------------------------------------------------------


def check_graphs():
    """graphs/csv.json: each step's expected text, from this script"""
    if not os.path.exists(GRAPHS):
        print("csv-oracle: no", os.path.relpath(GRAPHS, REPO))
        return False
    doc = json.load(open(GRAPHS, encoding="utf-8"))
    nodes = doc["graph"]["nodes"]
    ok = True
    for st in doc["steps"]:
        want = st.get("expect", {}).get("out", {}).get("text")
        if want is None or "oracle" not in st:
            continue
        o = st["oracle"]
        src = nodes[o["input"]]["value"]["text"]
        written = (DELIMS[o.get("delimiter", "comma")], True, o.get("crlf", True), o.get("endLine", True))
        if o["kind"] == "json-csv":
            got = format_text(loads(src), *written)
        elif o["kind"] == "json-csv-json":
            text = format_text(loads(src), *written)
            data = text.encode("utf-8")
            back = values_of(data, read(data, "detect", True, 1))
            got = json.dumps(back, ensure_ascii=False, separators=(",", ":"))
        elif o["kind"] == "csv-json":
            data = src.encode("utf-8")
            got = json.dumps(values_of(data, read(data, o.get("delimiter", "detect"), True, o.get("headerLine", 1))),
                             ensure_ascii=False, separators=(",", ":"))
        else:
            continue
        if got != want:
            print("DIFFERENT:", st["name"], repr(got[:120]), "!=", repr(want[:120]))
            ok = False
    return ok


def main():
    args = sys.argv[1:]
    files = [(PARSE_VECTORS, parse_vectors()), (FORMAT_VECTORS, format_vectors())]
    bad = False
    for path, doc in files:
        want = json.dumps(doc, indent=2, ensure_ascii=False) + "\n"
        if "--write" in args:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(want)
            print("wrote", os.path.relpath(path, REPO), len(doc["cases"]), "cases")
            continue
        have = open(path, encoding="utf-8").read() if os.path.exists(path) else ""
        if have != want:
            print("DIFFERENT:", os.path.relpath(path, REPO), "isn't what csv-oracle.py makes (--write)")
            bad = True
        else:
            print("csv-oracle:", os.path.relpath(path, REPO), len(doc["cases"]), "cases, 0 different")
    if "--check" in args or "--graphs" in args:
        if check_graphs():
            print("csv-oracle: graphs/csv.json's texts are the oracle's")
        else:
            bad = True
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()

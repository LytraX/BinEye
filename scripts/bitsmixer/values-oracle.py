#!/usr/bin/env python3
"""Query's Values and the list pin's made cases, from Python's standard library only.

    python -I scripts/bitsmixer/values-oracle.py            # checks the files below
    python -I scripts/bitsmixer/values-oracle.py --write    # writes them

A record's matches as a list of one item type (ENGINE.md, "Lists from records"; engine/record_values.h):
- text: a string's text, a number or bool as JSON writes it, a markup node's string-value;
- number: a number as JSON writes it, or a text, read by the number reader (number-oracle.py's
  own read(), the reference for Text to number too);
- bool: true or false (a markup node's text "true" or "false");
- bytes: the match's own bytes in the source, its quotes and escapes kept.

What it writes, and where each expected value comes from:
- record/path-list/vectors/made.json and record/path-query/vectors/values.json: JSON records from
  json-oracle.py's record(), the values from json-oracle.py's scan() (Python's json scanner, with
  each value's span) and Python's json for the decoded strings;
- graphs/values.json: YAML, TOML, XML and HTML parsed in the graph, each type of Values on their
  matches: TOML's values from tomllib, XML's from xml.etree.ElementTree's itertext(), HTML's from
  html.parser's data events, YAML's written here by hand (Python has no YAML reader). Also the
  case of a YAML file's Comments, then Query $[*] as text, a prices.xml with a
  decimal comma and a price that's text (Skip), and Values' Stop failing Values alone.
"""
import sys
sys.dont_write_bytecode = True  # it imports json-oracle.py and number-oracle.py: no __pycache__
import html.parser
import importlib.util
import json
import os
import sys
import tomllib
import xml.etree.ElementTree as ET

REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_")[:-3],
                                                  os.path.join(REPO, "scripts", "bitsmixer", name))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


jo = load("json-oracle.py")
no = load("number-oracle.py")
op_version = load("lib/op_version.py").op_version
SOURCE = ("Made for task 131; records from json-oracle.py, each value from Python's json scanner "
          "and the number reader of number-oracle.py (scripts/bitsmixer/values-oracle.py)")

DOC = ('{"books": [{"title": "Dune", "price": 19.99, "year": 1965, "ebook": true, '
       '"tags": ["sf", "classic"]}, {"title": "Emma", "price": "7,50", "year": 1815, '
       '"ebook": false, "tags": []}, {"title": "Ulysses", "price": null, "year": 1922, '
       '"ebook": true, "tags": ["modern"]}], "ids": [1, -2, 300, 18446744073709551616, 0], '
       '"flags": [true, false, true], "names": ["a", "b\\u00e9", "c\\"d"], '
       '"mixed": [1, "two", 3.5, true, null, {"x": 1}, [2]], "floats": [1e3, -0.5, 2.0]}')
ROOT = jo.scan(DOC)

KIND = {"null": "null", "true": "a bool", "false": "a bool", "number": "a number",
        "string": "a string", "array": "an array", "object": "an object"}
WANT = {"text": "text", "number": "a number", "bool": "a bool", "bytes": "bytes"}


def val(b):
    try:
        s = b.decode("utf-8")
        if all(c.isprintable() for c in s):
            return {"text": s}
    except UnicodeDecodeError:
        pass
    return {"hex": b.hex()}


def member(node, name):
    return node.children[node.names.index(name)]


def convert(node, kind, mark="dot", group="none", as_="automatic"):
    """(bytes, None), or (None, (why, values)) when it doesn't fit"""
    raw = DOC[node.start:node.end].encode("utf-8")
    if kind == "bytes":
        return raw, None
    if kind == "text":
        if node.kind == "string":
            return node.text.encode("utf-8"), None
        if node.kind == "number":
            return node.text.encode(), None
        if node.kind in ("true", "false"):
            return node.kind.encode(), None
    elif kind == "number":
        if node.kind == "number":
            v, why = no.read(node.text, "dot", "none", as_)
        elif node.kind == "string":
            v, why = no.read(node.text, mark, group, as_)
        else:
            v, why = None, None
        if v is not None:
            return v, None
        if why:
            return None, (why, None)
    elif kind == "bool":
        if node.kind in ("true", "false"):
            return bytes([node.kind == "true"]), None
    return None, ("itemKind", {"found": KIND[node.kind], "want": WANT[kind]})


def values_of(nodes, kind, skip=False, **reader):
    items, skipped, first = [], 0, 0
    for k, n in enumerate(nodes):
        v, why = convert(n, kind, **reader)
        if v is None:
            if not skip:
                return None, (k + 1, why)
            skipped += 1
            first = first or k + 1
            continue
        items.append(v)
    return (items, skipped), None


def params_of(kind, skip, reader):
    p = {"itemType": kind}
    for k in ("mark", "group"):
        if k in reader:
            p[k] = reader[k]
    if "as_" in reader:
        p["as"] = reader["as_"]
    if skip:
        p["misfit"] = "skip"
    return p


def pin_cases(record):
    cases = []
    arrays = {"$.ids": member(ROOT, "ids"), "$.flags": member(ROOT, "flags"),
              "$.names": member(ROOT, "names"), "$.mixed": member(ROOT, "mixed"),
              "$.books": member(ROOT, "books"), "$.floats": member(ROOT, "floats"),
              "$.books[1].tags": member(member(ROOT, "books").children[1], "tags"),
              "$.books[0].tags": member(member(ROOT, "books").children[0], "tags")}
    plan = [("$.ids", "number", False, {}), ("$.ids", "text", False, {}),
            ("$.ids", "number", False, {"as_": "floating"}), ("$.ids", "bytes", False, {}),
            ("$.flags", "bool", False, {}), ("$.flags", "text", False, {}),
            ("$.flags", "number", False, {}), ("$.names", "text", False, {}),
            ("$.names", "bytes", False, {}), ("$.mixed", "text", True, {}),
            ("$.mixed", "text", False, {}), ("$.mixed", "number", True, {}),
            ("$.books", "text", False, {}), ("$.books", "bytes", False, {}),
            ("$.floats", "number", False, {}), ("$.floats", "number", False, {"as_": "integer"}),
            ("$.floats", "text", False, {}), ("$.books[1].tags", "text", False, {}),
            ("$.books[0].tags", "bool", True, {})]
    for path, kind, skip, reader in plan:
        name = f"{path} as {kind}{', Skip' if skip else ''}{', ' + reader['as_'] if reader else ''}"
        params = {"path": path, **params_of(kind, skip, reader)}
        res, err = values_of(arrays[path].children, kind, skip, **reader)
        case = {"name": name, "params": params, "in": {"in": {"hex": record.hex()}}}
        if err:
            k, (why, values) = err
            e = {"key": f"record.path.list.errors.{why}"}
            if values is not None:
                e["values"] = {**values, "item": str(k), "items": str(len(arrays[path].children))}
            case["error"] = e if "values" in e else e["key"]
        else:
            items, skipped = res
            case["out"] = {"out": {"list": {"type": kind, "items": [val(i) for i in items]}}}
        cases.append(case)
    cases.append({"name": "a path to a string isn't a list", "params": {"path": "$.books[0].title"},
                  "in": {"in": {"hex": record.hex()}}, "error": "record.path.list.errors.wrongKind"})
    return cases


def query_cases(record):
    books = member(ROOT, "books").children
    cases = []
    plan = [("$.books[*].price", "number", True, {}),
            ("$.books[*].price", "number", True, {"mark": "comma"}),
            ("$.books[*].year", "number", False, {}), ("$.books[*].ebook", "bool", False, {}),
            ("$..title", "text", False, {}), ("$.books[*].title", "bytes", False, {}),
            ("$.books[*].year", "text", False, {}), ("$.nothing[*]", "number", False, {})]
    for expr, kind, skip, reader in plan:
        field = expr.split(".")[-1].replace("[*]", "")
        if expr == "$..title":
            nodes = [member(b, "title") for b in books]
        elif expr == "$.nothing[*]":
            nodes = []
        else:
            nodes = [member(b, field) for b in books]
        res, err = values_of(nodes, kind, skip, **reader)
        assert not err, expr
        items, skipped = res
        name = f"{expr} as {kind}{', Skip' if skip else ''}{', comma' if reader else ''}"
        cases.append({"name": name, "params": {"expression": expr, **params_of(kind, skip, reader)},
                      "in": {"in": {"hex": record.hex()}},
                      "out": {"count": {"hex": no.int_value(len(nodes)).hex()},
                              "values": {"list": {"type": kind, "items": [val(i) for i in items]}}}})
    return cases


# ---- the graph scenario: YAML, TOML, XML, HTML parsed in the graph --------------------------------

YAML = """# The project's settings
name: demo   # its name
ports: [8080, 8443]
ratio: 0.75
debug: false
tags:
  - web     # first
  - "api"
"""
YAML_VALUES = {  # by hand: YAML 1.2's core schema
    ("$.ports[*]", "number"): [no.int_value(8080), no.int_value(8443)],
    ("$.ports[*]", "text"): [b"8080", b"8443"],
    ("$.tags[*]", "text"): [b"web", b"api"],
    ("$.tags[*]", "bytes"): [b"web", b'"api"'],
    ("$.debug", "bool"): [b"\x00"],
    ("$.ratio", "number"): [no.float_value(0.75)],
}
YAML_COMMENTS = [b" The project's settings", b" its name", b" first"]  # less the #, as Comments gives them

TOML = """title = "TOML"
[[fruit]]
name = "apple"
weight = 1_000
fresh = true
[[fruit]]
name = "banana"
weight = 0x2A
fresh = false
"""

PRICES = """<?xml version="1.0"?>
<catalog>
  <book id="b1"><title>Dune</title><price>19,99</price></book>
  <book id="b2"><title>Emma</title><price>7,50</price></book>
  <book id="b3"><title>Ulysses</title><price>out of print</price></book>
  <book id="b4"><title>Ada</title><price>1.234,00</price></book>
</catalog>
"""

HTML = """<!doctype html><table><tr><td>3</td><td>true</td></tr><tr><td>4.5</td><td>x</td></tr></table>"""


class Cells(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.cells, self.inside = [], False

    def handle_starttag(self, tag, attrs):
        if tag == "td":
            self.cells.append("")
            self.inside = True

    def handle_endtag(self, tag):
        if tag == "td":
            self.inside = False

    def handle_data(self, data):
        if self.inside:
            self.cells[-1] += data


def node(op, **params):
    n = {"type": "op", "op": op, "opVersion": op_version(op)}
    if params:
        n["params"] = params
    return n


def lst(kind, items, skipped=None):
    d = {"type": kind, "items": [val(i) for i in items]}
    if skipped is not None:
        d["skipped"] = skipped
    return d


def graph():
    nodes = {
        "yaml": {"type": "input", "value": {"text": YAML, "valueType": "text"}},
        "toml": {"type": "input", "value": {"text": TOML, "valueType": "text"}},
        "prices": {"type": "input", "value": {"text": PRICES, "valueType": "text"}},
        "html": {"type": "input", "value": {"text": HTML, "valueType": "text"}},
        "py": node("parse.yaml.parse"), "pt": node("parse.toml.parse"),
        "px": node("parse.xml.parse"), "ph": node("parse.html.parse"),
    }
    wires = [{"from": "yaml.out", "to": "py.in"}, {"from": "toml.out", "to": "pt.in"},
             {"from": "prices.out", "to": "px.in"}, {"from": "html.out", "to": "ph.in"}]
    steps = []

    def query(id_, src, expr, kind, expect_list=None, skip=False, outcome="value", **reader):
        params = {"expression": expr, **params_of(kind, skip, reader)}
        nodes[id_] = node("record.path.query", **params)
        wires.append({"from": src, "to": f"{id_}.in"})
        e = {"outcome": outcome}
        if expect_list is not None:
            e["list"] = expect_list
        steps.append({"name": f"{id_}: {expr} as {kind}{', Skip' if skip else ''}",
                      "request": {"node": id_, "port": "values"}, "expect": e})

    k = 0
    for (expr, kind), items in YAML_VALUES.items():
        k += 1
        query(f"y{k}", "py.out", expr, kind, lst(kind, items))
    query("ycomments", "py.comments", "$[*]", "text", lst("text", YAML_COMMENTS))
    t = tomllib.loads(TOML)
    query("t1", "pt.out", "$.fruit[*].weight", "number",
          lst("number", [no.int_value(f["weight"]) for f in t["fruit"]]))
    query("t2", "pt.out", "$.fruit[*].name", "text",
          lst("text", [f["name"].encode() for f in t["fruit"]]))
    query("t3", "pt.out", "$.fruit[*].fresh", "bool",
          lst("bool", [bytes([f["fresh"]]) for f in t["fruit"]]))
    root = ET.fromstring(PRICES.split("?>", 1)[1])
    prices = ["".join(p.itertext()) for p in root.iter("price")]
    nums = [no.read(p, "comma", "dot")[0] for p in prices]
    query("x1", "px.out", "//book/price", "number",
          lst("number", [n for n in nums if n], skipped=sum(1 for n in nums if not n)), skip=True,
          mark="comma", group="dot")
    query("x2", "px.out", "//book/title", "text",
          lst("text", ["".join(b.itertext()).encode() for b in root.iter("title")]))
    query("x3", "px.out", "//book/@id", "bytes",
          lst("bytes", [('"' + b.get("id") + '"').encode() for b in root.iter("book")]))
    query("x4", "px.out", "//book/price", "number", None, outcome="error", mark="comma",
          group="dot")
    steps[-1]["expect"]["error"] = "record.path.query.errors.notNumber"
    steps[-1]["expect"]["errorValues"] = {"text": "out of print", "found": "o", "position": "1",
                                          "item": "3", "items": "4"}
    steps.append({"name": "x4: its matches stay when Values fails", "request": {"node": "x4"},
                  "expect": {"outcome": "value"}})
    steps.append({"name": "x4: and its count", "request": {"node": "x4", "port": "count"},
                  "expect": {"outcome": "value", "out": {"hex": no.int_value(4).hex()}}})
    c = Cells()
    c.feed(HTML)
    query("h1", "ph.out", "td", "text", lst("text", [x.encode() for x in c.cells]))
    nums = [no.read(x)[0] for x in c.cells]
    query("h2", "ph.out", "td", "number", lst("number", [n for n in nums if n], skipped=2),
          skip=True)
    query("h3", "ph.out", "td", "bool", lst("bool", [b"\x01"], skipped=3), skip=True)
    return {"source": ("made (task 131): Query's Values on YAML, TOML, XML and HTML parsed in the "
                       "graph, each item type; TOML's expected values from tomllib, XML's from "
                       "ElementTree's itertext(), HTML's from html.parser, YAML's by hand; the "
                       "numbers by number-oracle.py's reader (scripts/bitsmixer/values-oracle.py)"),
            "graph": {"nodes": nodes, "wires": wires}, "steps": steps}


def files():
    record = jo.record(DOC.encode("utf-8"))[0]
    return {
        "src-shared/ops/record/path-list/vectors/made.json":
            {"source": SOURCE, "made": True, "cases": pin_cases(record)},
        "src-shared/ops/record/path-query/vectors/values.json":
            {"source": SOURCE, "made": True, "cases": query_cases(record)},
        "src-shared/ops/graphs/values.json": graph(),
    }


def main():
    write = "--write" in sys.argv[1:]
    problems = 0
    for rel, doc in files().items():
        path = os.path.join(REPO, rel)
        if write:
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
            print(f"wrote {rel}")
            continue
        with open(path, encoding="utf-8") as f:
            if json.load(f) != doc:
                print(f"{rel} isn't what values-oracle.py writes (--write)")
                problems += 1
    print(f"values-oracle: {problems} problems")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

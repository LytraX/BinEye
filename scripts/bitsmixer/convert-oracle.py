#!/usr/bin/env python3
"""The conversions' made cases, from Python's standard library only.

    python -I scripts/bitsmixer/convert-oracle.py                    # checks the files below
    python -I scripts/bitsmixer/convert-oracle.py --write            # writes them
    python -I scripts/bitsmixer/convert-oracle.py --report r.jsonl   # checks the runner's lines

Format YAML, Format TOML and XML to JSON (ENGINE.md, "Conversions"). Every expected text below is
written by hand, from YAML 1.2.2, TOML 1.0 and each XML convention's own description; this script
then checks what it can outside the engine:

- **TOML:** every expected TOML text is read by Python's tomllib, which must give the case's value
  (its JSON or TOML source read by json or tomllib; a YAML or JSON5 source's value written here);
- **YAML:** Python has no YAML reader, so each Format YAML case reads its text back in the engine's
  own Parse YAML, then Format JSON: the graph's second step, whose JSON this script checks
  against the case's value;
- **XML to JSON:** an own converter from expat's events (names as written, no namespace
  processing) for xmltodict-style and JsonML: the expected JSON must equal its output, as a value
  and, pretty with two spaces or minified, as Python's json.dumps lays it out (Format JSON's
  layout). BadgerFish's texts are checked as JSON only.

What it writes:
- src-shared/ops/graphs/convert.json: every case as a graph (its text, its parser, the op; a YAML
  text read back), with the expected text or the refusal and its values (the path);
- each op's vectors/made.json: the cases whose source is JSON (records from json-oracle.py) or XML
  (records from xml-oracle.py), so the runner's chunk, determinism and size checks see them.

--report checks the runner's `convert-suite` lines: each TOML text written over the suites, read
by tomllib, must give the value of the case's JSON (Format JSON's of its source).
"""
import importlib.util
import json
import math
import os
import sys
import tomllib
import xml.parsers.expat as expat

REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
GRAPH = "src-shared/ops/graphs/convert.json"
VECTORS = {
    "format.yaml.format": "src-shared/ops/format/yaml-format/vectors/made.json",
    "format.toml.format": "src-shared/ops/format/toml-format/vectors/made.json",
    "record.xml.to-json": "src-shared/ops/record/xml-to-json/vectors/made.json",
}
PARSERS = {
    "json": ("parse.json.parse", 2, {}),
    "json5": ("parse.json.parse", 2, {"dialect": "json5"}),
    "yaml": ("parse.yaml.parse", 2, {}),
    "yaml-all": ("parse.yaml.parse", 2, {"document": "all"}),
    "toml": ("parse.toml.parse", 2, {}),
    "xml": ("parse.xml.parse", 2, {}),
    "html": ("parse.html.parse", 1, {}),
}
VERSIONS = {"format.yaml.format": 1, "format.toml.format": 1, "record.xml.to-json": 1,
            "record.path.query": 5, "format.json.format": 5}


def load(name):
    sys.dont_write_bytecode = True  # no __pycache__ beside the scripts
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"),
                                                  os.path.join(REPO, "scripts", "bitsmixer", name))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# ---- the cases ------------------------------------------------------------------------------------
# Each: a name; its source (a parser's key above, and the text); the op and its parameters; the
# expected text (`out`) or the refusal (`error`, its `values`). `back`: a Format YAML case's text
# read back by Parse YAML (Document: All when `all`), then Format JSON minified. `value`: what a
# YAML or JSON5 source holds, as JSON, for tomllib's check. `query`: a Query between the parser
# and the op.

Y = "format.yaml.format"
T = "format.toml.format"
X = "record.xml.to-json"

LONG_KEY = "k" * 1100
POM = (
    '<project xmlns="http://maven.apache.org/POM/4.0.0" version="4">'
                                '<name>demo</name><deps><dependency id="1"><g>junit</g></dependency>'
                                '</deps><tags><tag>a</tag><tag>b</tag></tags><empty/></project>'
)
MIXED = (
    '<?xml version="1.0"?>\n<!-- top -->\n<p class="x">Hello <b>big</b>'
                                 ' world<!-- c --><![CDATA[<raw>]]> &amp; more\n  <i>it</i>\n</p>\n'
)
ATOM = (
    '<feed xmlns="http://www.w3.org/2005/Atom" '
                                'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title>'
                                '<entry><dc:creator>A</dc:creator></entry></feed>'
)
GUESS = (
    '<v n="-1.5e3" b="true" s="01" t=" 2"><x>42</x><y>false</y>'
                                 '<z>1.</z><w>null</w></v>'
)

CASES = [
    # ---- Format YAML
    dict(name="YAML: strings plain or quoted (1.2's core schema, 1.1's readers, indicators)",
         src=("json", '{"plain":"hello world","t":"true","n":"null","num":"1.0","hex":"0x1F",'
                      '"tilde":"~","yes":"yes","oct":"012","date":"2001-12-14","colon":"a: b",'
                      '"hash":"a #b","dash":"-x","q":"?x","at":"@x","bt":"`x","quote":"\'x",'
                      '"dq":"\\"x","lead":" x","trail":"x ","empty":"","url":"http://x.org/a#b",'
                      '"merge":"<<","greek":"Καλημέρα","ctrl":"a\\u0001b","tab":"a\\tb"}'),
         op=Y,
         out='plain: hello world\n'
             't: "true"\n'
             '"n": "null"\n'
             'num: "1.0"\n'
             'hex: "0x1F"\n'
             'tilde: "~"\n'
             '"yes": "yes"\n'
             'oct: "012"\n'
             'date: "2001-12-14"\n'
             'colon: "a: b"\n'
             'hash: "a #b"\n'
             'dash: "-x"\n'
             'q: "?x"\n'
             'at: "@x"\n'
             'bt: "`x"\n'
             'quote: "\'x"\n'
             'dq: "\\"x"\n'
             'lead: " x"\n'
             'trail: "x "\n'
             'empty: ""\n'
             'url: http://x.org/a#b\n'
             'merge: "<<"\n'
             'greek: Καλημέρα\n'
             'ctrl: "a\\u0001b"\n'
             'tab: "a\\tb"\n',
         back=None),
    dict(name="YAML: numbers keep their digits; true, false, null; empty collections",
         src=("json", '{"int":42,"neg":-0,"dec":1.50,"exp":1E+2,'
                      '"big":123456789012345678901234567890,"t":true,"f":false,"nul":null,'
                      '"emptyMap":{},"emptyList":[]}'),
         op=Y,
         out="int: 42\nneg: -0\ndec: 1.50\nexp: 1E+2\nbig: 123456789012345678901234567890\n"
             "t: true\nf: false\nnul: null\nemptyMap: {}\nemptyList: []\n",
         back='{"int":42,"neg":0,"dec":1.50,"exp":1E+2,"big":123456789012345678901234567890,'
              '"t":true,"f":false,"nul":null,"emptyMap":{},"emptyList":[]}'),
    dict(name="YAML: nesting, a step of 2: a collection in a list on its dash's line",
         src=("json", '{"a":{"b":[1,{"c":2,"d":[3,4]},[5,6]]},"e":[[]]}'),
         op=Y,
         out="a:\n  b:\n    - 1\n    - c: 2\n      d:\n        - 3\n        - 4\n    - - 5\n"
             "      - 6\ne:\n  - []\n"),
    dict(name="YAML: nesting, a step of 4: a dash and 3 spaces",
         src=("json", '{"a":{"b":[1,{"c":2,"d":[3,4]},[5,6]]},"e":[[]]}'),
         op=Y, params={"indent": "four"},
         out="a:\n    b:\n        -   1\n        -   c: 2\n            d:\n                -   3\n"
             "                -   4\n        -   -   5\n            -   6\ne:\n    -   []\n"),
    dict(name="YAML: strings of several lines: literal blocks, their chomping and indicator",
         src=("json", '{"strip":"a\\nb","clip":"a\\nb\\n","keep":"a\\n\\n","lead":"  x\\ny",'
                      '"cr":"a\\r\\nb","only":"\\n\\n","list":["one\\ntwo"]}'),
         op=Y,
         out="strip: |-\n  a\n  b\nclip: |\n  a\n  b\nkeep: |+\n  a\n\nlead: |2-\n    x\n  y\n"
             'cr: "a\\r\\nb"\nonly: "\\n\\n"\nlist:\n  - |-\n    one\n    two\n'),
    dict(name="YAML: a scalar root, a list root, a block root",
         src=("json", '"hello"'), op=Y, out="hello\n"),
    dict(name="YAML: a list at the root",
         src=("json", '[1,"two",{"x":null}]'), op=Y, out="- 1\n- two\n- x: null\n"),
    dict(name="YAML: a string of several lines at the root",
         src=("json", '"a\\nb"'), op=Y, out="|-\n  a\n  b\n"),
    dict(name="YAML: at the root a block needing an indicator is double-quoted",
         src=("json", '" x\\ny"'), op=Y, out='" x\\ny"\n'),
    dict(name="YAML: a name past 1024 characters is an explicit key",
         src=("json", '{"' + LONG_KEY + '":1,"b":[2]}'), op=Y,
         out="? " + LONG_KEY + "\n: 1\nb:\n  - 2\n"),
    dict(name="YAML: a name twice is refused with its path",
         src=("json", '{"a":{"x":1,"x":2}}'), op=Y,
         error="dupName", values={"path": "$['a']['x']"}),
    dict(name="YAML: a lone surrogate is refused with its path",
         src=("json", '{"s":["ok","\\ud800"]}'), op=Y,
         error="loneSurrogate", values={"path": "$['s'][1]", "text": '"\\ud800"'}),
    dict(name="YAML: XML is refused (XML to JSON first)",
         src=("xml", "<a>1</a>"), op=Y, error="markupTree", values={}),
    dict(name="YAML: HTML is refused (XML to JSON first)",
         src=("html", "<p>1"), op=Y, error="markupTree", values={}),
    dict(name="YAML: several documents, --- between them (Document: All)",
         src=("yaml-all", "a: 1\n---\n- x\n--- text\n"), op=Y,
         out="a: 1\n---\n- x\n---\ntext\n", back='[{"a":1},["x"],"text"]', value=None),
    dict(name="YAML: a Query's matches are one list, not documents",
         src=("yaml-all", "- 1\n---\n- 2\n"), query="$[*][0]", op=Y,
         out="- 1\n- 2\n", back='[[1,2]]'),
    dict(name="YAML: comments, tags and anchors aren't written; an alias is its anchor's value",
         src=("yaml", "# top\nbase: &b {x: 1} # the base\nuse: *b\ntagged: !foo bar\n"), op=Y,
         out="base:\n  x: 1\nuse:\n  x: 1\ntagged: bar\n",
         back='{"base":{"x":1},"use":{"x":1},"tagged":"bar"}'),
    dict(name="YAML: a complex key is refused with its path and its text",
         src=("yaml", "? [a, b]\n: 1\n"), op=Y,
         error="complexKey", values={"path": "$['']", "text": "[a, b]"}),
    dict(name="YAML: TOML's dates are strings (quoted: 1.1's readers take them for dates)",
         src=("toml", "d = 1979-05-27T07:32:00Z\nt = 07:32:00\n"), op=Y,
         out='d: "1979-05-27T07:32:00Z"\nt: "07:32:00"\n',
         back='{"d":"1979-05-27T07:32:00Z","t":"07:32:00"}',
         value={"d": "1979-05-27T07:32:00Z", "t": "07:32:00"}),
    dict(name="YAML: JSON5's numbers: 0x1F is 31, Infinity and NaN YAML's",
         src=("json5", "{hex: 0x1F, half: .5, inf: Infinity, ninf: -Infinity, nan: NaN, s: 'single'}"),
         op=Y, out="hex: 31\nhalf: 0.5\ninf: .inf\nninf: -.inf\nnan: .nan\ns: single\n"),

    # ---- Format TOML
    dict(name="TOML: a table's values, then its sub-tables, then its arrays of tables",
         src=("json", '{"title":"x","owner":{"name":"Tom","dob":"1979-05-27"},"ports":[8000,8001],'
                      '"empty":{},"servers":[{"name":"a","ip":"10.0.0.1"},{"name":"b","tags":[]}],'
                      '"flags":{"deep":{"x":true}},"after":1.5}'),
         op=T,
         out='title = "x"\nports = [8000, 8001]\nafter = 1.5\n\n[owner]\nname = "Tom"\n'
             'dob = "1979-05-27"\n\n[empty]\n\n[flags.deep]\nx = true\n\n[[servers]]\nname = "a"\n'
             'ip = "10.0.0.1"\n\n[[servers]]\nname = "b"\ntags = []\n'),
    dict(name="TOML: a mixed array, inline tables, a long array an item a line, quoted keys",
         src=("json", '{"mixed":[1,"a",{"x":1,"y":[2,3]},[true]],"long":["aaaaaaaaaa","bbbbbbbbbb",'
                      '"cccccccccc","dddddddddd","eeeeeeeeee","ffffffffff"],"a.b":1,"sp ace":2,'
                      '"é":3,"":4,"q\\"":5}'),
         op=T,
         out='mixed = [1, "a", { x = 1, y = [2, 3] }, [true]]\nlong = [\n  "aaaaaaaaaa",\n'
             '  "bbbbbbbbbb",\n  "cccccccccc",\n  "dddddddddd",\n  "eeeeeeeeee",\n'
             '  "ffffffffff",\n]\n"a.b" = 1\n"sp ace" = 2\n"é" = 3\n"" = 4\n"q\\"" = 5\n'),
    dict(name="TOML: strings basic or multi-line, numbers as written",
         src=("json", '{"multi":"line1\\nline2","esc":"tab\\there \\"q\\" \\\\ \\u0001",'
                      '"num":1.50,"exp":1E+2,"neg0":-0,"int":9223372036854775807,'
                      '"min":-9223372036854775808}'),
         op=T,
         out='multi = """\nline1\nline2"""\nesc = "tab\\there \\"q\\" \\\\ \\u0001"\nnum = 1.50\n'
             'exp = 1E+2\nneg0 = -0\nint = 9223372036854775807\nmin = -9223372036854775808\n'),
    dict(name="TOML: null is refused with its path",
         src=("json", '{"a":{"b":[1,null]}}'), op=T,
         error="nullValue", values={"path": "$['a']['b'][1]"}),
    dict(name="TOML: an integer past 64 bits is refused with its path",
         src=("json", '{"t":{"big":9223372036854775808}}'), op=T,
         error="intRange", values={"path": "$['t']['big']", "text": "9223372036854775808"}),
    dict(name="TOML: a root that isn't a map is refused",
         src=("json", "[1,2]"), op=T, error="rootNotTable", values={"text": "a list"}),
    dict(name="TOML: a name twice is refused with its path",
         src=("json", '{"a":1,"a":2}'), op=T, error="dupName", values={"path": "$['a']"}),
    dict(name="TOML: XML is refused (XML to JSON first)",
         src=("xml", "<a>1</a>"), op=T, error="markupTree", values={}),
    dict(name="TOML: its dates and times keep their type and text",
         src=("toml", "odt = 1979-05-27T07:32:00Z\nld = 1979-05-27\nlt = 07:32:00.5\n"
                      "ldt = 1979-05-27 07:32:00\n"),
         op=T,
         out="odt = 1979-05-27T07:32:00Z\nld = 1979-05-27\nlt = 07:32:00.5\n"
             "ldt = 1979-05-27 07:32:00\n"),
    dict(name="TOML: comments are dropped, 0x1F is 31, a literal string basic",
         src=("toml", "# top\nn = 0x1F # c\n[t]\ns = 'lit\\x'\n"), op=T,
         out='n = 31\n\n[t]\ns = "lit\\\\x"\n'),
    dict(name="TOML: a docker-compose-like YAML file: tables gathered under their names",
         src=("yaml", 'version: "3.8"\nservices:\n  web:\n    image: nginx:1.25\n    ports:\n'
                      '      - "80:80"\n    environment:\n      DEBUG: "false"\n      WORKERS: 4\n'
                      '  db:\n    image: postgres\nvolumes:\n  data: {}\n'),
         op=T,
         out='version = "3.8"\n\n[services.web]\nimage = "nginx:1.25"\nports = ["80:80"]\n\n'
             '[services.web.environment]\nDEBUG = "false"\nWORKERS = 4\n\n[services.db]\n'
             'image = "postgres"\n\n[volumes.data]\n',
         value={"version": "3.8", "services": {"web": {"image": "nginx:1.25", "ports": ["80:80"],
                "environment": {"DEBUG": "false", "WORKERS": 4}}, "db": {"image": "postgres"}},
                "volumes": {"data": {}}}),
    dict(name="TOML: YAML's null is refused with its path",
         src=("yaml", "a:\n  b:\n"), op=T, error="nullValue", values={"path": "$['a']['b']"}),
    dict(name="TOML: YAML's .inf and .nan are TOML's inf and nan",
         src=("yaml", "a: .inf\nb: -.inf\nc: .nan\n"), op=T, out="a = inf\nb = -inf\nc = nan\n",
         value={"a": math.inf, "b": -math.inf, "c": math.nan}),
    dict(name="TOML: JSON5's Infinity, NaN and hex",
         src=("json5", "{a: Infinity, b: -Infinity, c: NaN, d: -NaN, h: 0x1F}"), op=T,
         out="a = inf\nb = -inf\nc = nan\nd = -nan\nh = 31\n",
         value={"a": math.inf, "b": -math.inf, "c": math.nan, "d": math.nan, "h": 31}),
    dict(name="TOML: several YAML documents are a list: refused",
         src=("yaml-all", "a: 1\n---\nb: 2\n"), op=T, error="rootNotTable",
         values={"text": "a list"}),

    # ---- XML to JSON
    dict(name="xmltodict-style: attributes, a child once, a repeated child, an empty element",
         src=("xml", POM),
         op=X,
         out='{\n  "project": {\n    "@xmlns": "http://maven.apache.org/POM/4.0.0",\n'
             '    "@version": "4",\n    "name": "demo",\n    "deps": {\n      "dependency": {\n'
             '        "@id": "1",\n        "g": "junit"\n      }\n    },\n    "tags": {\n'
             '      "tag": [\n        "a",\n        "b"\n      ]\n    },\n    "empty": null\n'
             '  }\n}'),
    dict(name="xmltodict-style: Always arrays for dependency, minified",
         src=("xml", POM), op=X, params={"alwaysArrays": " dependency , nothing", "style": "minified"},
         out='{"project":{"@xmlns":"http://maven.apache.org/POM/4.0.0","@version":"4",'
             '"name":"demo","deps":{"dependency":[{"@id":"1","g":"junit"}]},'
             '"tags":{"tag":["a","b"]},"empty":null}}'),
    dict(name="BadgerFish: $ for text, @ for attributes, the namespace under @xmlns",
         src=("xml", POM), op=X, params={"convention": "badgerfish", "style": "minified"},
         out='{"project":{"@xmlns":{"$":"http://maven.apache.org/POM/4.0.0"},"@version":"4",'
             '"name":{"$":"demo"},"deps":{"dependency":{"@id":"1","g":{"$":"junit"}}},'
             '"tags":{"tag":[{"$":"a"},{"$":"b"}]},"empty":{}}}'),
    dict(name="JsonML: [tag, {attributes}, ...children]",
         src=("xml", POM), op=X, params={"convention": "jsonml", "style": "minified"},
         out='["project",{"xmlns":"http://maven.apache.org/POM/4.0.0","version":"4"},'
             '["name","demo"],["deps",["dependency",{"id":"1"},["g","junit"]]],'
             '["tags",["tag","a"],["tag","b"]],["empty"]]'),
    dict(name="xmltodict-style: mixed content, CDATA, a reference; white space dropped",
         src=("xml", MIXED),
         op=X, params={"style": "minified"},
         out='{"p":{"@class":"x","b":"big","i":"it","#text":"Hello  world<raw> & more\\n  "}}'),
    dict(name="xmltodict-style: Trim text", src=("xml", MIXED), op=X,
         params={"style": "minified", "trim": True},
         out='{"p":{"@class":"x","b":"big","i":"it","#text":"Hello  world<raw> & more"}}'),
    dict(name="JsonML: mixed content in order", src=("xml", MIXED), op=X,
         params={"convention": "jsonml", "style": "minified"},
         out='["p",{"class":"x"},"Hello ",["b","big"]," world<raw> & more\\n  ",["i","it"]]'),
    dict(name="JsonML: Trim text", src=("xml", MIXED), op=X,
         params={"convention": "jsonml", "style": "minified", "trim": True},
         out='["p",{"class":"x"},"Hello",["b","big"],"world<raw> & more",["i","it"]]'),
    dict(name="BadgerFish: mixed content's texts joined in $", src=("xml", MIXED), op=X,
         params={"convention": "badgerfish", "style": "minified"},
         out='{"p":{"@class":"x","$":"Hello  world<raw> & more\\n  ","b":{"$":"big"},'
             '"i":{"$":"it"}}}'),
    dict(name="xmltodict-style: namespaces as written, prefixes kept",
         src=("xml", ATOM),
         op=X, params={"style": "minified"},
         out='{"feed":{"@xmlns":"http://www.w3.org/2005/Atom",'
             '"@xmlns:dc":"http://purl.org/dc/elements/1.1/","dc:title":"T",'
             '"entry":{"dc:creator":"A"}}}'),
    dict(name="BadgerFish: the declared namespaces in @xmlns, only where declared",
         src=("xml", ATOM), op=X, params={"convention": "badgerfish", "style": "minified"},
         out='{"feed":{"@xmlns":{"$":"http://www.w3.org/2005/Atom",'
             '"dc":"http://purl.org/dc/elements/1.1/"},"dc:title":{"$":"T"},'
             '"entry":{"dc:creator":{"$":"A"}}}}'),
    dict(name="xmltodict-style: guessing off, every text a string",
         src=("xml", GUESS),
         op=X, params={"style": "minified"},
         out='{"v":{"@n":"-1.5e3","@b":"true","@s":"01","@t":" 2","x":"42","y":"false",'
             '"z":"1.","w":"null"}}'),
    dict(name="xmltodict-style: guessing on: JSON's numbers and bools only",
         src=("xml", GUESS), op=X, params={"style": "minified", "guess": True},
         out='{"v":{"@n":-1.5e3,"@b":true,"@s":"01","@t":" 2","x":42,"y":false,"z":"1.",'
             '"w":"null"}}'),
    dict(name="xmltodict-style: guessing on, trimmed",
         src=("xml", GUESS), op=X, params={"style": "minified", "guess": True, "trim": True},
         out='{"v":{"@n":-1.5e3,"@b":true,"@s":"01","@t":2,"x":42,"y":false,"z":"1.",'
             '"w":"null"}}'),
    dict(name="JsonML: guessing on: attributes' values only",
         src=("xml", GUESS), op=X, params={"convention": "jsonml", "style": "minified",
                                           "guess": True},
         out='["v",{"n":-1.5e3,"b":true,"s":"01","t":" 2"},["x","42"],["y","false"],["z","1."],'
             '["w","null"]]'),
    dict(name="xmltodict-style: an element with an attribute and text; four spaces",
         src=("xml", '<a x="1">t</a>'), op=X, params={"indent": "four"},
         out='{\n    "a": {\n        "@x": "1",\n        "#text": "t"\n    }\n}'),
    dict(name="XML to JSON: JSON is refused (Format JSON)",
         src=("json", '{"a":1}'), op=X, error="notMarkup", values={"format": "JSON"}),
    dict(name="XML to JSON: YAML is refused (Format JSON)",
         src=("yaml", "a: 1\n"), op=X, error="notMarkup", values={"format": "YAML"}),
    dict(name="JsonML: an HTML table",
         src=("html", '<!DOCTYPE html><html><head><title>Prices</title></head><body><table>'
                      '<tbody><tr><th>Item</th><th>Price</th></tr><tr><td>Tea</td><td>2.50</td>'
                      '</tr></tbody></table></body></html>'),
         op=X, params={"convention": "jsonml", "style": "minified"},
         out='["html",["head",["title","Prices"]],["body",["table",["tbody",["tr",["th","Item"],'
             '["th","Price"]],["tr",["td","Tea"],["td","2.50"]]]]]]'),
    dict(name="xmltodict-style: HTML's implied elements are elements",
         src=("html", "<p class=a>One<p>Two & three"), op=X, params={"style": "minified"},
         out='{"html":{"head":null,"body":{"p":[{"@class":"a","#text":"One"},"Two & three"]}}}',
         oracle=False),
    dict(name="xmltodict-style: an XPath's elements, each as the root would be",
         src=("xml", POM), query="//tag", op=X, params={"style": "minified"},
         out='[{"tag":"a"},{"tag":"b"}]', oracle=False),
    dict(name="xmltodict-style: an XPath's attributes",
         src=("xml", POM), query="//dependency/@id", op=X, params={"style": "minified"},
         out='[{"@id":"1"}]', oracle=False),
    dict(name="JsonML: an XPath's texts and elements",
         src=("xml", POM), query="//tag/text() | //name", op=X,
         params={"convention": "jsonml", "style": "minified"},
         out='[["name","demo"],"a","b"]', oracle=False),
    dict(name="XML to JSON: an XPath number", src=("xml", POM), query="count(//tag)", op=X,
         out="2", oracle=False),
]


# ---- the own converters (expat) ---------------------------------------------------------------

XML_SPACE = " \t\r\n"


def tree(text):
    """The document's root element from expat's events: (name, [(attr, value)], children), a
    child an element or ("text", s) / ("cdata", s), runs split at every piece of markup"""
    p = expat.ParserCreate()
    p.ordered_attributes = True
    root = []
    stack = []
    state = {"cdata": False, "run": None}

    def end_run():
        state["run"] = None

    def start(name, attrs):
        end_run()
        el = (name, list(zip(attrs[0::2], attrs[1::2])), [])
        if stack:
            stack[-1][2].append(el)
        else:
            root.append(el)
        stack.append(el)

    def end(name):
        end_run()
        stack.pop()

    def chars(data):
        if not stack:
            return
        kind = "cdata" if state["cdata"] else "text"
        if state["run"] is None:
            state["run"] = [kind, ""]
            stack[-1][2].append(state["run"])
        state["run"][1] += data

    def cdata_start():
        end_run()
        state["cdata"] = True
        if stack:
            state["run"] = ["cdata", ""]
            stack[-1][2].append(state["run"])

    def cdata_end():
        state["cdata"] = False
        end_run()

    p.StartElementHandler = start
    p.EndElementHandler = end
    p.CharacterDataHandler = chars
    p.StartCdataSectionHandler = cdata_start
    p.EndCdataSectionHandler = cdata_end
    p.CommentHandler = lambda d: end_run()
    p.ProcessingInstructionHandler = lambda t, d: end_run()
    p.Parse(text, True)
    return root[0]


def kept(child):
    """A text run that isn't dropped: a CDATA section, or a text with more than white space"""
    kind, s = child
    return kind == "cdata" or s.strip(XML_SPACE) != ""


class Num(str):
    """A guessed number, its digits as written (json.dumps would write -1.5e3 as -1500.0)"""


def guessed(s, guess):
    if guess and s in ("true", "false"):
        return s == "true"
    if guess and is_json_number(s):
        return Num(s)
    return s


def as_values(v):
    """The converter's value with its numbers read, to compare with json.loads's"""
    if isinstance(v, Num):
        return json.loads(v)
    if isinstance(v, dict):
        return {k: as_values(x) for k, x in v.items()}
    if isinstance(v, list):
        return [as_values(x) for x in v]
    return v


def written(v, indent, depth=0):
    """json.dumps's layout (Format JSON's), a guessed number as its digits"""
    if isinstance(v, Num):
        return str(v)
    if not isinstance(v, (dict, list)) or not v:
        return json.dumps(v, ensure_ascii=False)
    inner = "" if indent is None else "\n" + " " * (indent * (depth + 1))
    outer = "" if indent is None else "\n" + " " * (indent * depth)
    sep = ": " if indent is not None else ":"
    if isinstance(v, dict):
        items = [json.dumps(k, ensure_ascii=False) + sep + written(x, indent, depth + 1)
                 for k, x in v.items()]
        return "{" + inner + ("," + inner).join(items) + outer + "}"
    items = [written(x, indent, depth + 1) for x in v]
    return "[" + inner + ("," + inner).join(items) + outer + "]"


def is_json_number(s):
    import re
    return re.fullmatch(r"-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?", s) is not None


def trim(s, on):
    return s.strip(XML_SPACE) if on else s


def dict_style(el, p):
    name, attrs, kids = el
    elements = [k for k in kids if isinstance(k, tuple)]
    text = trim("".join(k[1] for k in kids if isinstance(k, list) and kept(k)), p["trim"])
    if not attrs and not elements:
        return guessed(text, p["guess"]) if text else None
    out = {}
    for a, v in attrs:
        out["@" + a] = guessed(trim(v, p["trim"]), p["guess"])
    groups = {}
    for e in elements:
        groups.setdefault(e[0], []).append(e)
    for n, es in groups.items():
        vals = [dict_style(e, p) for e in es]
        out[n] = vals if len(vals) > 1 or n in p["always"] else vals[0]
    if text:
        out["#text"] = guessed(text, p["guess"])
    return out


def jsonml(el, p):
    name, attrs, kids = el
    out = [name]
    if attrs:
        out.append({a: guessed(trim(v, p["trim"]), p["guess"]) for a, v in attrs})
    run = ""
    for k in kids:
        if isinstance(k, tuple):
            if trim(run, p["trim"]):
                out.append(trim(run, p["trim"]))
            run = ""
            out.append(jsonml(k, p))
        elif kept(k):
            run += k[1]
    if trim(run, p["trim"]):
        out.append(trim(run, p["trim"]))
    return out


def own_conversion(case):
    params = case.get("params", {})
    p = {"trim": params.get("trim", False), "guess": params.get("guess", False),
         "always": [n.strip() for n in params.get("alwaysArrays", "").split(",") if n.strip()]}
    el = tree(case["src"][1])
    conv = params.get("convention", "xmltodict")
    if conv == "jsonml":
        return jsonml(el, p)
    if conv == "xmltodict":
        v = dict_style(el, p)
        return {el[0]: [v] if el[0] in p["always"] else v}
    return None


def layout(value, params):
    if params.get("style") == "minified":
        return written(value, None)
    indent = {"two": 2, "four": 4}.get(params.get("indent", "two"))
    if indent is None:
        return None
    return written(value, indent)


# ---- the checks -------------------------------------------------------------------------------

def source_value(case):
    """What the case's source holds, for tomllib's check (None: not known here)"""
    fmt, text = case["src"]
    if "value" in case:
        return case["value"]
    if fmt == "json":
        return json.loads(text)
    if fmt == "toml":
        return tomllib.loads(text)
    return None


def same(a, b):
    """Values equal, nan equal to nan, dates and times by their text (TOML's types aren't JSON's)"""
    if isinstance(a, float) and isinstance(b, float) and math.isnan(a) and math.isnan(b):
        return True
    if isinstance(a, dict) and isinstance(b, dict):
        return list(a) == list(b) and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    if hasattr(a, "isoformat") and isinstance(b, str):
        a, b = b, a
    if isinstance(a, str) and hasattr(b, "isoformat"):
        # A date or time as Format JSON writes it (TOML's text: a space or a lower t, a z, a
        # fraction of any length), read as tomllib's type to compare
        t = a
        if len(t) > 10 and t[10] in " t":
            t = t[:10] + "T" + t[11:]
        t = t.replace("z", "Z")
        try:
            return type(b).fromisoformat(t) == b
        except ValueError:
            return False
    if hasattr(a, "isoformat") or hasattr(b, "isoformat"):
        return str(a) == str(b)
    return a == b and type(a) is type(b) or (isinstance(a, (int, float)) and
                                             isinstance(b, (int, float)) and a == b and
                                             not isinstance(a, bool) and not isinstance(b, bool))


def toml_grouped(v):
    """TOML's order: a table's values, then its tables, then its arrays of tables"""
    if isinstance(v, list):
        return [toml_grouped(x) for x in v]
    if not isinstance(v, dict):
        return v

    def group(x):
        if isinstance(x, dict):
            return 1
        if isinstance(x, list) and x and all(isinstance(e, dict) for e in x):
            return 2
        return 0
    return {k: toml_grouped(v[k]) for g in range(3) for k in v if group(v[k]) == g}


def check_cases():
    problems = 0
    for c in CASES:
        if "out" not in c:
            continue
        if c["op"] == T:
            want = source_value(c)
            if want is None:
                print(f"no value to check TOML against: {c['name']}")
                problems += 1
                continue
            try:
                got = tomllib.loads(c["out"])
            except tomllib.TOMLDecodeError as e:
                print(f"tomllib refuses {c['name']}: {e}")
                problems += 1
                continue
            if not same(toml_grouped(want), got):
                print(f"tomllib reads {c['name']} as {got!r}, not {want!r}")
                problems += 1
        elif c["op"] == Y and c.get("back") is not None:
            want = source_value(c) if c.get("value", 0) is not None else None
            if want is not None and not same(json.loads(c["back"]), want):
                print(f"the read-back JSON of {c['name']} isn't its source's value")
                problems += 1
        elif c["op"] == X:
            got = json.loads(c["out"])
            if c["src"][0] in ("xml", "html") and c.get("oracle", True):
                own = own_conversion(c)
                if own is not None:
                    if as_values(own) != got:
                        print(f"{c['name']}: the own converter gives {json.dumps(own)}")
                        problems += 1
                    text = layout(own, c.get("params", {}))
                    if text is not None and text != c["out"]:
                        print(f"{c['name']}: json.dumps lays it out as {text!r}")
                        problems += 1
    return problems


# ---- what's written ---------------------------------------------------------------------------

def graph():
    nodes, wires, steps = {}, [], []
    for i, c in enumerate(CASES):
        fmt, text = c["src"]
        op_id, version, params = PARSERS[fmt]
        nodes[f"in{i}"] = {"type": "input", "value": {"text": text}}
        parser = {"type": "op", "op": op_id, "opVersion": version}
        if params:
            parser["params"] = params
        nodes[f"p{i}"] = parser
        wires.append({"from": f"in{i}.out", "to": f"p{i}.in"})
        last = f"p{i}"
        if "query" in c:
            nodes[f"q{i}"] = {"type": "op", "op": "record.path.query",
                              "opVersion": VERSIONS["record.path.query"],
                              "params": {"expression": c["query"]}}
            wires.append({"from": f"p{i}.out", "to": f"q{i}.in"})
            last = f"q{i}"
        op = {"type": "op", "op": c["op"], "opVersion": VERSIONS[c["op"]]}
        if c.get("params"):
            op["params"] = c["params"]
        nodes[f"o{i}"] = op
        wires.append({"from": f"{last}.out", "to": f"o{i}.in"})
        if "out" in c:
            steps.append({"name": c["name"], "request": {"node": f"o{i}"},
                          "expect": {"outcome": "value", "out": {"text": c["out"]}}})
        else:
            steps.append({"name": c["name"], "request": {"node": f"o{i}"},
                          "expect": {"outcome": "error", "error": f"{c['op']}.errors.{c['error']}",
                                     "errorValues": c["values"], "errorNode": f"o{i}"}})
        if c["op"] == Y and "out" in c and c.get("back") is not None:
            all_docs = fmt == "yaml-all"
            nodes[f"b{i}"] = {"type": "op", "op": "parse.yaml.parse", "opVersion": 2}
            if all_docs:
                nodes[f"b{i}"]["params"] = {"document": "all"}
            nodes[f"j{i}"] = {"type": "op", "op": "format.json.format",
                              "opVersion": VERSIONS["format.json.format"],
                              "params": {"style": "minified"}}
            wires.append({"from": f"o{i}.out", "to": f"b{i}.in"})
            wires.append({"from": f"b{i}.out", "to": f"j{i}.in"})
            steps.append({"name": c["name"] + ": read back by Parse YAML",
                          "request": {"node": f"j{i}"},
                          "expect": {"outcome": "value", "out": {"text": c["back"]}}})
    return {
        "source": "made (task 130): Format YAML, Format TOML and XML to JSON on texts through their "
                  "parsers (JSON, JSON5, YAML, TOML, XML, HTML, and a Query's matches). Every "
                  "expected text by hand from YAML 1.2.2, TOML 1.0 and each convention's "
                  "description; scripts/bitsmixer/convert-oracle.py checks the TOML texts with "
                  "tomllib, the xmltodict-style and JsonML texts with its own converter from "
                  "expat's events, and each YAML text is read back here by Parse YAML",
        "graph": {"nodes": nodes, "wires": wires},
        "steps": steps,
    }


def vectors(jo, xo):
    out = {}
    for c in CASES:
        fmt, text = c["src"]
        if fmt not in ("json", "xml") or "query" in c:
            continue
        rec = jo.record(text.encode("utf-8"))[0] if fmt == "json" else xo.build(text)[0]
        v = {"name": c["name"], "in": {"in": {"hex": rec.hex()}}}
        if c.get("params"):
            v = {"name": c["name"], "params": c["params"], "in": v["in"]}
        if "out" in c:
            v["out"] = {"out": {"text": c["out"]}}
        else:
            v["error"] = {"key": f"{c['op']}.errors.{c['error']}", "values": c["values"]} \
                if c["values"] else f"{c['op']}.errors.{c['error']}"
        out.setdefault(c["op"], []).append(v)
    docs = {}
    for op, cases in out.items():
        docs[op] = {
            "source": "Made (task 130): JSON records from json-oracle.py (Python's json module) and "
                      "XML records from xml-oracle.py (expat's events), each case's expected text "
                      "by hand (convert-oracle.py's cases, which it checks: TOML with tomllib, "
                      "xmltodict-style and JsonML with its own converter)",
            "made": True,
            "cases": cases,
        }
    return docs


def dumped(doc):
    return json.dumps(doc, indent=2, ensure_ascii=False) + "\n"


def check_report(path):
    problems = checked = 0
    with open(path, encoding="utf-8") as f:
        for line in f:
            d = json.loads(line)
            if d.get("op") != "convert-suite" or d.get("to") != "toml" or "text" not in d:
                continue
            checked += 1
            try:
                got = tomllib.loads(d["text"])
            except tomllib.TOMLDecodeError as e:
                print(f"{d['file']}: tomllib refuses the text: {e}")
                problems += 1
                continue
            if d["json"] is None:
                continue  # a number JSON can't hold: the runner compares the refusals
            want = json.loads(d["json"])
            if not same(toml_grouped(want), got):
                print(f"{d['file']}: tomllib reads {plain(got)!r}, Format JSON gave {want!r}")
                problems += 1
    print(f"convert-oracle --report: {checked} TOML texts read by tomllib, {problems} different")
    return problems


def plain(v):
    """tomllib's value as Format JSON writes it: dates and times as their text"""
    if isinstance(v, dict):
        return {k: plain(x) for k, x in v.items()}
    if isinstance(v, list):
        return [plain(x) for x in v]
    if hasattr(v, "isoformat"):
        return v.isoformat()
    return v


def main():
    args = sys.argv[1:]
    if "--report" in args:
        return 1 if check_report(args[args.index("--report") + 1]) else 0
    write = "--write" in args
    problems = check_cases()
    jo, xo = load("json-oracle.py"), load("xml-oracle.py")
    files = {GRAPH: dumped(graph())}
    for op, doc in vectors(jo, xo).items():
        files[VECTORS[op]] = dumped(doc)
    for rel, text in files.items():
        path = os.path.join(REPO, rel)
        if write:
            with open(path, "w", encoding="utf-8", newline="") as f:
                f.write(text)
            print(f"wrote {rel}")
        else:
            with open(path, encoding="utf-8", newline="") as f:
                if f.read() != text:
                    print(f"{rel} isn't what convert-oracle.py writes (--write)")
                    problems += 1
    print(f"convert-oracle: {len(CASES)} cases, {problems} problems")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

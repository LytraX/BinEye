#!/usr/bin/env python3
"""Generate and check Format XML cases against an independent ElementTree writer.

See xmltodict's README, the BadgerFish convention and jsonml.org/xml/ for the mappings.
The report checker uses C14N 2.0 with comments. For generated pretty XML, it removes
only indentation that the data model identifies as layout. For a parsed document it removes,
on both sides, the white-space-only texts of element content: an element whose children are
elements, comments and processing instructions with only white space between them, outside an
element with mixed content or xml:space="preserve".
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
OP = "format.xml.format"
GRAPH = ROOT / "src-shared/ops/graphs/xml-format.json"
VECTORS = ROOT / "src-shared/ops/format/xml-format/vectors/made.json"
DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>'
MARKUP = ('<?xml version="1.0" standalone="yes"?>', '<!-- leading -->',
          '<!DOCTYPE p [<!ELEMENT p ANY><!ATTLIST p state CDATA "fresh">]>',
          '<?before now?>', '<p b = "2" a=\'1\'> left <b/> right<![CDATA[<raw>&]]></p>',
          '<?after done?>', '<!-- trailing -->')
XML = "\r\n ".join(MARKUP) + "\r\n"
# Element content, then what Pretty and Minified write as parsed
LAYOUT = "<r>\n<a  x='1'>  <b/>\t<!--c--> </a><c>t</c>\r\n<?p d?></r>"
KEPT = ("<r>\n <p>a <b>\n  <i/>\n </b></p>\n <q><![CDATA[x]]>\n  <i/>\n </q>\n"
        " <s xml:space=\"preserve\">\n  <i/>\n </s>\n <e>  </e>\n <z></z>\n</r>")
DEFAULTED = ("<!DOCTYPE r [<!ATTLIST s xml:space (default|preserve) 'preserve'>]>\n"
             "<r> <s> <i/> </s> <t> <i/> </t> </r>")
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"
BLANK = " \t\r\n"
PARSERS = {"json": ("parse.json.parse", {}), "json5": ("parse.json.parse", {"dialect": "json5"}),
           "yaml": ("parse.yaml.parse", {}), "toml": ("parse.toml.parse", {}),
           "xml": ("parse.xml.parse", {}), "html": ("parse.html.parse", {})}


def scalar(value):
    if isinstance(value, str):
        return value
    return "" if value is None else json.dumps(value, allow_nan=False)


def dictionary_element(tag, value, badger):
    node = ET.Element(tag)
    if not isinstance(value, dict):
        node.text = None if value is None else scalar(value)
        return node
    text_key = "$" if badger else "#text"
    for key, child in value.items():
        if key == text_key:
            if child is None:
                continue
            if badger:
                node.text = scalar(child)
            else:
                # The text follows named children in this convention.
                node.tail = scalar(child)
        elif key == "@xmlns" and badger:
            for prefix, uri in child.items():
                node.set("xmlns" if prefix == "$" else "xmlns:" + prefix, scalar(uri))
        elif key.startswith("@"):
            node.set(key[1:], scalar(child))
        else:
            for item in child if isinstance(child, list) else [child]:
                node.append(dictionary_element(key, item, badger))
    if node.tail is not None:
        if len(node):
            node[-1].tail = (node[-1].tail or "") + node.tail
        else:
            node.text = node.tail
        node.tail = None
    return node


def jsonml_element(value):
    tag, *items = value
    node = ET.Element(tag)
    if items and isinstance(items[0], dict):
        node.attrib.update({key: scalar(v) for key, v in items.pop(0).items()})
    for child in items:
        if isinstance(child, list):
            node.append(jsonml_element(child))
        elif len(node):
            node[-1].tail = (node[-1].tail or "") + child
        else:
            node.text = (node.text or "") + child
    return node


def element(value, convention, root):
    if convention == "jsonml":
        return jsonml_element(value)
    badger = convention == "badgerfish"
    pairs = list(value.items()) if isinstance(value, dict) else [("item", value)]
    if isinstance(value, dict) and len(pairs) == 1:
        name, child = pairs[0]
        if not isinstance(child, list):
            return dictionary_element(name, child, badger)
        if len(child) == 1:
            return dictionary_element(name, child[0], badger)
    node = ET.Element(root)
    for name, child in pairs:
        for item in child if isinstance(child, list) else [child]:
            node.append(dictionary_element(name, item, badger))
    return node


def escape(text, attribute=False):
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace("\r", "&#13;")
    if attribute:
        return text.replace('"', "&quot;").replace("\n", "&#10;").replace("\t", "&#9;")
    return text.replace(">", "&gt;")


def serialize(node, indent="", depth=0):
    attrs = "".join(f' {name}="{escape(value, True)}"' for name, value in node.attrib.items())
    start = f"<{node.tag}{attrs}"
    if not len(node) and node.text is None:
        return start + "/>"
    result = [start + ">", escape(node.text or "")]
    block = indent and len(node) and node.text is None and all(c.tail is None for c in node)
    for child in node:
        if block:
            result.append("\n" + indent * (depth + 1))
        result.extend((serialize(child, indent if block else "", depth + 1), escape(child.tail or "")))
    if block:
        result.append("\n" + indent * depth)
    result.append(f"</{node.tag}>")
    return "".join(result)


def expected(value, params):
    indent = ""
    if params.get("style", "pretty") == "pretty":
        indent = {"two": "  ", "four": "    ", "tab": "\t"}[params.get("indent", "two")]
    node = element(value, params.get("convention", "xmltodict"), params.get("rootName", "root"))
    text = serialize(node, indent)
    if params.get("declaration", True):
        text = DECLARATION + ("\n" if indent else "") + text
    return text


def cases():
    cases = []
    def data(name, value, convention="xmltodict", **extra):
        reference = expected(value, dict(convention=convention, style="minified", **extra))
        for style, indent in (("minified", None), ("pretty", "two"), ("pretty", "four"), ("pretty", "tab")):
            params = dict(convention=convention, style=style, **extra)
            if indent:
                params["indent"] = indent
            xml = expected(value, params)
            assert canonical_generated(xml, reference) == canonical_generated(reference, reference)
            cases.append((f"{name} ({indent or style})", "json", json.dumps(value, ensure_ascii=False),
                          params, {"text": xml}, None))

    data("Attributes, numbers, booleans, empties and repeats",
         {"catalog": {"@id": 7, "entry": [False, 1.25, None, {}], "empty": [], "άλλο": "😀"}})
    data("Named wrapper with more than one member", {"a": 1, "b": False}, rootName="wrapper")
    data("Root array with mixed scalar and object values", [1, False, None, {"a": "x"}],
         declaration=False)
    data("Empty object", {})
    data("Empty root array", [])
    data("Single root with an empty repeat", {"entry": []})
    data("Single root with a one-item repeat", {"entry": [1]})
    data("Single root with several repeats", {"entry": [1, 2]}, rootName="entries")
    data("XML escaping and text after children",
         {"r": {"@x": 'a"\t\n\r<>&', "c": {"inside": {}}, "#text": " left\r &<]]> right "}})
    data("BadgerFish namespaces and text before children",
         {"r": {"@xmlns": {"$": "urn:default", "p": "urn:prefix"}, "@p:attr": True,
                "p:child": [{"$": "a"}, {"$": 2}], "$": "before"}}, "badgerfish")
    data("BadgerFish array wrapper", [{"a": {"$": "text"}}, {}], "badgerfish")
    data("JsonML mixed content and namespace", ["r", {"xmlns:p": "urn:p", "id": 42},
         " left ", ["p:child", ["z"]], " right\n"], "jsonml")
    data("JsonML element-only content", ["root", ["middle", ["leaf"]], ["empty"]], "jsonml")

    def refuse(name, value, error, path=None, text=None, fmt="json", **params):
        values = {}
        if path is not None:
            values["path"] = path
        if text is not None:
            values["text"] = text
        cases.append((name, fmt, value, params, None, (error, values)))

    refuse("A first digit", '{"1x":0}', "xmlName", "$['1x']", "1x")
    refuse("A space in an element name", '{"r":{"first last":0}}', "xmlName", "$['r']['first last']", "first last")
    refuse("An empty attribute name", '{"r":{"@":0}}', "xmlName", "$['r']['@']", "")
    refuse("An empty element name", '{"":0}', "xmlName", "$['']", "")
    refuse("An invalid wrapper name", "[]", "xmlName", "$", "a b", rootName="a b")
    refuse("A nested array", '{"r":{"i":[[1]]}}', "xmlArray", "$['r']['i'][0]")
    refuse("A root array containing an array", "[[]]", "xmlArray", "$[0]")
    refuse("An object attribute", '{"r":{"@n":{}}}', "xmlAttribute", "$['r']['@n']")
    refuse("An array in a namespace binding", '{"r":{"@xmlns":{"p":[]}}}', "xmlAttribute",
           "$['r']['@xmlns']['p']", convention="badgerfish")
    refuse("Duplicate attribute", '{"r":{"@a":1,"@a":2}}', "xmlDuplicateAttribute", "$['r']['@a']", "a")
    refuse("An array in text", '{"r":{"#text":[]}}', "xmlText", "$['r']['#text']")
    refuse("BadgerFish scalar element", '{"r":{"x":1}}', "xmlBadgerFish", "$['r']['x']", convention="badgerfish")
    refuse("JsonML boolean child", '["r",["a",true]]', "xmlJsonML", "$[1][1]", convention="jsonml")
    refuse("JsonML object child", '["r",["a"],{}]', "xmlJsonML", "$[2]", convention="jsonml")
    refuse("JsonML empty tag array", "[]", "xmlJsonML", "$", convention="jsonml")
    refuse("JsonML number tag", '[7]', "xmlJsonML", "$[0]", convention="jsonml")
    refuse("JsonML invalid tag name", '["a b"]', "xmlName", "$[0]", "a b", convention="jsonml")
    refuse("JsonML nested attribute", '["r",{"a":[]}]', "xmlAttribute", "$[1]['a']", convention="jsonml")
    refuse("A control in text", r'{"r":{"x":"\u0001"}}', "xmlChar", "$['r']['x']", "U+0001")
    refuse("A surrogate in text", r'{"r":"\uD800"}', "xmlChar", "$['r']", "unpaired surrogate")
    refuse("A surrogate in a name", r'{"r":{"\uDC00":1}}', "xmlChar", "$['r']['�']", "unpaired surrogate")
    refuse("A noncharacter in an attribute", r'{"r":{"@x":"\ufffe"}}', "xmlChar", "$['r']['@x']", "U+FFFE")
    refuse("A noncharacter in a JsonML child", r'["r","\uffff"]', "xmlChar", "$[1]", "U+FFFF", convention="jsonml")
    refuse("A scalar root", "42", "xmlRoot", "$")
    refuse("As written needs XML", "{}", "xmlStyle", style="asWritten")
    refuse("Malformed record", "", "notRecord", fmt="record")
    refuse("HTML is refused", "<p>text</p>", "htmlTree", fmt="html")
    refuse("YAML nonfinite number", "r: {x: .inf}", "nonFinite", "$['r']['x']", ".inf", fmt="yaml")
    refuse("JSON5 nonfinite number", "{r:{x:Infinity}}", "nonFinite", "$['r']['x']", "Infinity", fmt="json5")
    refuse("YAML complex member name", "r:\n  ? [a, b]\n  : x\n", "complexKey", "$['r']['']", "[a, b]", fmt="yaml")
    cases.extend([
        ("YAML alias reads its anchor", "yaml", "r: {a: &x [one, two], b: *x}", {"style": "minified", "declaration": False},
         {"text": "<r><a>one</a><a>two</a><b>one</b><b>two</b></r>"}, None),
        ("TOML values", "toml", '[r]\nx = 0x1f\ny = true\nz = 2000-01-01\n', {"style": "minified"},
         {"text": DECLARATION + "<r><x>31</x><y>true</y><z>2000-01-01</z></r>"}, None),
        ("Parsed XML as written", "xml", XML, {"style": "asWritten", "convention": "jsonml"}, {"text": XML}, None),
        ("Parsed XML minified", "xml", XML, {"style": "minified"}, {"text": "".join(MARKUP)}, None),
        ("Parsed XML pretty", "xml", XML, {}, {"text": "\n".join(MARKUP)}, None),
        ("Parsed XML with declaration removed", "xml", XML, {"style": "asWritten", "declaration": False},
         {"text": XML[len(MARKUP[0]):]}, None),
        ("Parsed XML with declaration added", "xml", "<r/>", {"style": "minified"},
         {"text": DECLARATION + "<r/>"}, None),
        ("Declaration toggle removes only the declaration", "xml", '<?xml version="1.0"?>\n<p/>',
         {"style": "minified", "declaration": False}, {"text": "<p/>"}, None),
        ("Parsed XML element content pretty", "xml", LAYOUT, {},
         {"text": DECLARATION + "\n<r>\n  <a  x='1'>\n    <b/>\n    <!--c-->\n  </a>\n"
                  "  <c>t</c>\n  <?p d?>\n</r>"}, None),
        ("Parsed XML element content with tabs", "xml", LAYOUT, {"indent": "tab"},
         {"text": DECLARATION + "\n<r>\n\t<a  x='1'>\n\t\t<b/>\n\t\t<!--c-->\n\t</a>\n"
                  "\t<c>t</c>\n\t<?p d?>\n</r>"}, None),
        ("Parsed XML element content minified", "xml", LAYOUT, {"style": "minified"},
         {"text": DECLARATION + "<r><a  x='1'><b/><!--c--></a><c>t</c><?p d?></r>"}, None),
        ("Parsed XML element content as written", "xml", LAYOUT, {"style": "asWritten"},
         {"text": LAYOUT}, None),
        ("Parsed XML keeps mixed content, CDATA, xml:space and white space alone", "xml", KEPT,
         {"declaration": False},
         {"text": "<r>\n  <p>a <b>\n  <i/>\n </b></p>\n  <q><![CDATA[x]]>\n  <i/>\n </q>\n"
                  "  <s xml:space=\"preserve\">\n  <i/>\n </s>\n  <e>  </e>\n  <z></z>\n</r>"}, None),
        ("Parsed XML minified keeps them too", "xml", KEPT, {"style": "minified", "declaration": False},
         {"text": "<r><p>a <b>\n  <i/>\n </b></p><q><![CDATA[x]]>\n  <i/>\n </q>"
                  "<s xml:space=\"preserve\">\n  <i/>\n </s><e>  </e><z></z></r>"}, None),
        ("Parsed XML xml:space from the DTD's default", "xml", DEFAULTED, {"style": "minified"},
         {"text": DECLARATION + DEFAULTED.split("\n")[0] + "<r><s> <i/> </s><t><i/></t></r>"}, None),
        ("UTF-16 XML keeps its text and updates its declaration", "xml",
         {"hex": ('<?xml version="1.0" encoding="UTF-16"?><p>😀</p>').encode("utf-16").hex()},
         {"style": "asWritten"}, {"text": DECLARATION + "<p>😀</p>"}, None),
    ])
    for name, mode, prefix, part, suffix, out_prefix, out_part, out_suffix in (
        ("Large generated escaped JSON text", "json", '{"r":"', r'x\uD83D\uDE00&', '"}',
         "<r>", "x😀&amp;", "</r>"),
        ("Large generated parsed XML CDATA", "xml", "<r><![CDATA[", "x<&", "]]></r>",
         "<r><![CDATA[", "x<&", "]]></r>"),
    ):
        count = 420_001
        source = {"concat": [{"text": prefix}, {"generate": {
            "pattern": "repeat", "size": len(part) * count, "text": part
        }}, {"text": suffix}]}
        digest = hashlib.sha256((out_prefix + out_part * count + out_suffix).encode()).hexdigest()
        cases.append((name, mode, source, {"style": "minified", "declaration": False},
                      {"sha256": digest}, None))
    return cases


def load(name):
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(name, Path(__file__).parent / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fixtures():
    json_record = load("json-oracle").record
    op_version = load("lib/op_version").op_version
    xml_record = load("xml-oracle").build
    nodes, wires, steps, vectors = {}, [], [], []
    for i, (name, fmt, source, params, out, error) in enumerate(cases()):
        start, parser, writer = f"in{i}", f"p{i}", f"f{i}"
        if isinstance(source, dict) and "concat" in source:
            prefix, repeat, suffix = source["concat"]
            prefix, suffix = prefix["text"].encode(), suffix["text"].encode()
            pattern = repeat["generate"]["text"].encode()
            repeated = pattern * (repeat["generate"]["size"] // len(pattern))
            raw = prefix + repeated + suffix
            rec = json_record(raw)[0] if fmt == "json" else xml_record(raw.decode())[0]
            assert rec.startswith(raw)
            value = {"concat": [{"hex": prefix.hex()}, repeat,
                                {"hex": rec[len(prefix) + len(repeated):].hex()}]}
            vectors.append({"name": name, "params": params, "in": {"in": value},
                            "out": {"out": out}})
            continue
        nodes[start] = {"type": "input", "value": {"text": source} if isinstance(source, str) else source}
        prev = start
        if fmt != "record":
            op, defaults = PARSERS[fmt]
            nodes[parser] = {"type": "op", "op": op, "opVersion": op_version(op)}
            if defaults:
                nodes[parser]["params"] = defaults
            wires.append({"from": start + ".out", "to": parser + ".in"})
            prev = parser
        else:
            nodes[start]["valueType"] = "record"
        nodes[writer] = {"type": "op", "op": OP, "opVersion": op_version(OP), "params": params}
        wires.append({"from": prev + ".out", "to": writer + ".in"})
        if out is not None:
            expect = {"outcome": "value", "out": out}
        else:
            code, values = error
            expect = {"outcome": "error", "error": OP + ".errors." + code,
                      "errorValues": values, "errorNode": writer}
        if fmt != "record":
            steps.append({"name": name, "request": {"node": writer}, "expect": expect})
        else:
            del nodes[start], nodes[writer]
            wires.pop()
        if fmt in ("json", "xml", "record") and isinstance(source, str):
            rec = json_record(source.encode())[0] if fmt == "json" else (
                xml_record(source)[0] if fmt == "xml" else b"")
            vector = {"name": name, "params": params, "in": {"in": {"hex": rec.hex()}}}
            if out is not None:
                vector["out"] = {"out": out}
            else:
                vector["error"] = {"key": expect["error"], "values": values} if values else expect["error"]
            vectors.append(vector)
    description = "Format XML cases from the independent ElementTree writer in xml-format-oracle.py."
    return {
        GRAPH: {"source": description, "graph": {"nodes": nodes, "wires": wires}, "steps": steps},
        VECTORS: {"source": description, "made": True, "cases": vectors},
    }


def canonical(text):
    return ET.canonicalize(text, with_comments=True)


def layout_marks(text):
    """In document order, whether each element's white-space-only texts are layout."""
    parser = ET.XMLParser(target=ET.TreeBuilder(insert_comments=True, insert_pis=True))
    marks = []

    def visit(node, frozen):
        children = list(node)
        layout = (not frozen and node.get(XML_SPACE) != "preserve" and bool(children)
                  and not (node.text or "").strip(BLANK)
                  and all(not (child.tail or "").strip(BLANK) for child in children))
        marks.append(layout)
        for child in children:
            if isinstance(child.tag, str):
                visit(child, frozen or not layout)

    visit(ET.fromstring(text, parser), False)
    return marks


class LayoutC14N(ET.C14NWriterTarget):
    """C14N 2.0 without the texts of the elements layout_marks marks: all are white space."""

    def __init__(self, write, marks, **options):
        super().__init__(write, **options)
        self._marks = iter(marks)
        self._layout = []

    def start(self, tag, attrs):
        self._layout.append(next(self._marks))
        return super().start(tag, attrs)

    def end(self, tag):
        self._layout.pop()
        return super().end(tag)

    def data(self, data):
        if not (self._layout and self._layout[-1]):
            super().data(data)


def canonical_layout(text):
    out = []
    parser = ET.XMLParser(target=LayoutC14N(out.append, layout_marks(text), with_comments=True))
    parser.feed(text)
    parser.close()
    return "".join(out)


def canonical_generated(text, reference):
    """Match the oracle's element-only content model when dropping inserted indentation."""
    source = ET.fromstring(text)
    target = ET.fromstring(reference)
    for actual, expected_node in zip(source.iter(), target.iter(), strict=True):
        if len(expected_node) and expected_node.text is None and all(c.tail is None for c in expected_node):
            if actual.text and not actual.text.strip():
                actual.text = None
            for child in actual:
                if child.tail and not child.tail.strip():
                    child.tail = None
    return canonical(ET.tostring(source, encoding="unicode"))


def check_report(path):
    totals = {"minified bytes": 0, "C14N 2.0": 0, "layout C14N 2.0": 0, "as written bytes": 0,
              "data round trips": 0, "convention exemptions": 0}
    with path.open(encoding="utf-8") as file:
        for line in file:
            item = json.loads(line)
            if item.get("op") != "convert-suite" or not item.get("to", "").startswith("xml-format/"):
                continue
            name, actual, reference = item["file"], item["text"], item["reference"]
            if item.get("exemption"):
                totals["convention exemptions"] += 1
                print(f"{name}: {item['exemption']}")
                continue
            if item.get("jsonRoundTrip"):
                totals["data round trips"] += 1
            if item.get("asWritten"):
                assert actual == reference, name
                totals["as written bytes"] += 1
            elif item.get("minified") and "json" in item:
                params = item["params"]
                oracle = expected(json.loads(item["json"], parse_int=str, parse_float=str), params)
                assert actual == oracle, name
                totals["minified bytes"] += 1
            if "json" in item:
                oracle = expected(json.loads(item["json"], parse_int=str, parse_float=str), item["params"])
                assert canonical_generated(actual, oracle) == canonical_generated(oracle, oracle), name
            elif item.get("layout"):
                assert canonical_layout(actual) == canonical_layout(reference), name
                totals["layout C14N 2.0"] += 1
            else:
                assert canonical(actual) == canonical(reference), name
            totals["C14N 2.0"] += 1
    assert totals["C14N 2.0"], "No XML formatter cases in the report"
    print(", ".join(f"{n} {label}" for label, n in totals.items()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    for path, value in fixtures().items():
        text = json.dumps(value, indent=2, ensure_ascii=False) + "\n"
        if args.write:
            path.write_text(text, encoding="utf-8", newline="\n")
        else:
            assert json.loads(path.read_text(encoding="utf-8")) == value, path
        print(f"{len(value.get('cases', value.get('steps', [])))} cases in {path.name}")
    if args.report:
        check_report(args.report)


if __name__ == "__main__":
    main()

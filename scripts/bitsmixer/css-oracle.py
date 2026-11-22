#!/usr/bin/env python3
"""CSS selectors' expected matches for the engine's CSS vectors (task 129), in Python's standard
library only. Python has no CSS selector engine, so this is one of its own, written from
Selectors Level 4 (W3C) and the HTML Standard's matching rules, apart from the engine's
(record/css_select.cpp):

  - another tree: html.parser's events over documents written whole and well-formed (every
    element opened and closed, html, head, body and tbody written), so the tree a browser builds
    is the one the events give; SVG's and MathML's names get their case back from the oracle's own
    copy of the standard's tables;
  - another way: a recursive-descent parser of its own, and matching straight from the
    definitions (each combinator walked from its meaning, :has() over every element of the
    document, :nth-child counted over the parent's children each time), no model, no steps.

What it shares with the engine is the spec's words: which pseudo-classes are refused, and the
error's name for each refused selector (cssExpected, cssPseudoElement, ...).

    python -I scripts/bitsmixer/css-oracle.py            # checks src-shared/html/css-vectors.json
    python -I scripts/bitsmixer/css-oracle.py --write    # writes it from the cases below
    python -I scripts/bitsmixer/css-oracle.py --report <report.jsonl>
        # compares the runner's `css` lines with this matcher's results

A match is written as its element's place in the document's elements in tree order, 0-based; the
vectors also list the elements' names, which the runner compares with the record's, so both trees
are the same.
"""
import argparse
import html.parser
import json
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
VECTORS = os.path.join(REPO, "src-shared", "html", "css-vectors.json")
WPT_INVALID = os.path.join(REPO, "src-shared", "html", "wpt-selectors", "invalid-selectors.json")

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source",
        "track", "wbr", "param", "keygen"}

SVG_NAMES = """altGlyph altGlyphDef altGlyphItem animateColor animateMotion animateTransform clipPath
feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting
feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR
feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting
feSpotLight feTile feTurbulence foreignObject glyphRef linearGradient radialGradient
textPath""".split()
SVG_ATTRS = """attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits
diffuseConstant edgeMode filterUnits glyphRef gradientTransform gradientUnits kernelMatrix
kernelUnitLength keyPoints keySplines keyTimes lengthAdjust limitingConeAngle markerHeight
markerUnits markerWidth maskContentUnits maskUnits numOctaves pathLength patternContentUnits
patternTransform patternUnits pointsAtX pointsAtY pointsAtZ preserveAlpha preserveAspectRatio
primitiveUnits refX refY repeatCount repeatDur requiredExtensions requiredFeatures
specularConstant specularExponent spreadMethod startOffset stdDeviation stitchTiles surfaceScale
systemLanguage tableValues targetX targetY textLength viewBox viewTarget xChannelSelector
yChannelSelector zoomAndPan""".split()
SVG_NAME = {n.lower(): n for n in SVG_NAMES}
SVG_ATTR = {n.lower(): n for n in SVG_ATTRS}

# The HTML Standard's attributes whose values match ignoring ASCII case on HTML elements
CI_VALUES = set("""accept accept-charset align alink axis bgcolor charset checked clear codetype
color compact declare defer dir direction disabled enctype face frame hreflang http-equiv lang
language link media method multiple nohref noresize noshade nowrap readonly rel rev rules scope
scrolling selected shape target text type valign valuetype vlink""".split())

STATE = set("""active any-link autofill blank buffering checked closed current default defined dir
disabled enabled focus focus-visible focus-within fullscreen future has-slotted host host-context
hover in-range indeterminate invalid link local-link modal muted open optional out-of-range past
paused picture-in-picture placeholder-shown playing popover-open read-only read-write required
seeking stalled state target target-within user-invalid user-valid valid visited volume-locked
xr-overlay""".split())
LEGACY_ELEMENTS = {"before", "after", "first-line", "first-letter"}
WS = " \t\n\r\f"


# ---- the tree ---------------------------------------------------------------------------------

class El:
    def __init__(self, name, ns, attrs, parent):
        self.name, self.ns, self.attrs, self.parent = name, ns, attrs, parent
        self.children = []  # El or str

    def elements(self):
        return [c for c in self.children if isinstance(c, El)]


class Builder(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = None
        self.stack = []

    def _open(self, tag, attrs, close):
        parent = self.stack[-1] if self.stack else None
        ns = "html"
        if tag == "svg":
            ns = "svg"
        elif tag == "math":
            ns = "math"
        elif parent is not None and parent.ns != "html" and not (
                parent.ns == "svg" and parent.name == "foreignObject"):
            ns = parent.ns
        name = SVG_NAME.get(tag, tag) if ns == "svg" else tag
        fixed = []
        for k, v in attrs:
            if ns == "svg":
                k = SVG_ATTR.get(k, k)
            elif ns == "math" and k == "definitionurl":
                k = "definitionURL"
            fixed.append((k, "" if v is None else v))
        e = El(name, ns, fixed, parent)
        if parent is None:
            self.root = e
        else:
            parent.children.append(e)
        if not close and not (ns == "html" and tag in VOID):
            self.stack.append(e)

    def handle_starttag(self, tag, attrs):
        self._open(tag, attrs, False)

    def handle_startendtag(self, tag, attrs):
        self._open(tag, attrs, True)

    def handle_endtag(self, tag):
        for k in range(len(self.stack) - 1, -1, -1):
            if self.stack[k].name.lower() == tag:
                del self.stack[k:]
                return
        raise ValueError("unbalanced </%s>" % tag)

    def handle_data(self, data):
        if self.stack:
            self.stack[-1].children.append(data)

    def handle_comment(self, data):
        pass  # a comment isn't content for :empty


def build(text):
    b = Builder()
    b.feed(text)
    b.close()
    return b.root


def preorder(root):
    out = []

    def walk(e):
        out.append(e)
        for c in e.elements():
            walk(c)

    walk(root)
    return out


# ---- the parser -------------------------------------------------------------------------------

class Bad(Exception):
    def __init__(self, name):
        super().__init__(name)
        self.name = name


class P:
    def __init__(self, text):
        self.s, self.i = text, 0

    def peek(self, k=0):
        return self.s[self.i + k] if self.i + k < len(self.s) else ""

    def ws(self):
        while True:
            while self.peek() and self.peek() in WS:
                self.i += 1
            if self.s.startswith("/*", self.i):
                e = self.s.find("*/", self.i + 2)
                if e < 0:
                    raise Bad("cssUnclosedComment")
                self.i = e + 2
                continue
            return

    def ident_start(self, k=0):
        c = self.peek(k)
        if not c:
            return False
        if c.isalpha() or c == "_" or ord(c) >= 0x80 or c == "\\":
            return True
        if c == "-":
            d = self.peek(k + 1)
            return bool(d) and (d.isalpha() or d in "_-\\" or ord(d) >= 0x80)
        return False

    def escape(self):
        self.i += 1
        c = self.peek()
        if not c:
            return "�"
        m = re.match(r"[0-9a-fA-F]{1,6}", self.s[self.i:])
        if m:
            self.i += len(m.group(0))
            if self.peek() and self.peek() in WS:
                self.i += 2 if self.s.startswith("\r\n", self.i) else 1
            v = int(m.group(0), 16)
            return "�" if v == 0 or 0xD800 <= v <= 0xDFFF or v > 0x10FFFF else chr(v)
        if c in "\n\r\f":
            raise Bad("cssBadEscape")
        self.i += 1
        return c

    def ident(self):
        if not self.ident_start():
            raise Bad("cssExpected")
        out = ""
        while self.peek():
            c = self.peek()
            if c == "\\":
                out += self.escape()
            elif c.isalnum() or c in "_-" or ord(c) >= 0x80:
                out += c
                self.i += 1
            else:
                break
        return out

    def string(self):
        q = self.peek()
        self.i += 1
        out = ""
        while True:
            c = self.peek()
            if not c or c == "\n":
                raise Bad("cssUnclosedString")
            if c == q:
                self.i += 1
                return out
            if c == "\\":
                if self.peek(1) in ("\n", "\f"):
                    self.i += 2
                    continue
                out += self.escape()
                continue
            out += c
            self.i += 1

    def selector_list(self, relative=False):
        out = []
        while True:
            self.ws()
            out.append(self.complex(relative))
            self.ws()
            if self.peek() == ",":
                self.i += 1
                self.ws()
                if not self.peek() or self.peek() == ")":
                    raise Bad("cssExpected")
                continue
            return out

    def complex(self, relative):
        parts = []  # (combinator, compound), combinator to the left
        if relative:
            comb = self.combinator() or " "
            parts.append((None, "scope"))
        else:
            if self.peek() and self.peek() in ">+~":
                raise Bad("cssExpected")
            comb = None
        parts.append((comb, self.compound()))
        while True:
            save = self.i
            had_ws = bool(self.peek()) and (self.peek() in WS or self.s.startswith("/*", self.i))
            self.ws()
            if not self.peek() or self.peek() in ",)":
                self.i = save
                return parts
            comb = self.combinator()
            if comb is None:
                if not had_ws:
                    self.i = save
                    return parts
                comb = " "
            self.ws()
            parts.append((comb, self.compound()))

    def combinator(self):
        c = self.peek()
        if c in (">", "+", "~") and c:
            self.i += 1
            self.ws()
            return c
        return None

    def compound(self):
        simples = []
        c = self.peek()
        if c and (self.ident_start() or c in "*|"):
            if c == "*":
                self.i += 1
                simples.append(("any",))
            elif c != "|":
                simples.append(("type", self.ident()))
            if self.peek() == "|" and self.peek(1) != "=":
                raise Bad("cssNamespace")
        while True:
            c = self.peek()
            if c == "#":
                self.i += 1
                if not self.ident_start():
                    raise Bad("cssExpected")
                simples.append(("id", self.ident()))
            elif c == ".":
                self.i += 1
                simples.append(("class", self.ident()))
            elif c == "[":
                simples.append(self.attribute())
            elif c == ":":
                simples.append(self.pseudo())
            else:
                break
        if not simples:
            raise Bad("cssExpected")
        return simples

    def attribute(self):
        self.i += 1
        self.ws()
        if self.peek() == "|" or (self.peek() == "*" and self.peek(1) == "|"):
            raise Bad("cssNamespace")
        name = self.ident()
        if self.peek() == "|" and self.peek(1) != "=":
            raise Bad("cssNamespace")
        self.ws()
        if self.peek() == "]":
            self.i += 1
            return ("attr", name, None, None, None)
        two = self.s[self.i:self.i + 2]
        if self.peek() == "=":
            op = "="
            self.i += 1
        elif two in ("~=", "|=", "^=", "$=", "*="):
            op = two
            self.i += 2
        else:
            raise Bad("cssExpected")
        self.ws()
        if self.peek() in ("'", '"') and self.peek():
            value = self.string()
        elif self.ident_start():
            value = self.ident()
        else:
            raise Bad("cssExpected")
        self.ws()
        flag = None
        if self.peek() and self.peek() in "iIsS" and not (
                self.peek(1).isalnum() or self.peek(1) in "_-"):
            flag = self.peek().lower()
            self.i += 1
            self.ws()
        if self.peek() != "]":
            raise Bad("cssExpected")
        self.i += 1
        return ("attr", name, op, value, flag)

    def nth(self):
        self.ws()
        m = re.match(r"(odd|even)(?![\w-])", self.s[self.i:], re.I)
        if m:
            self.i += len(m.group(0))
            return (2, 1) if m.group(1).lower() == "odd" else (2, 0)
        m = re.match(r"([+-]?)(\d*)[nN]", self.s[self.i:])
        if m:
            self.i += len(m.group(0))
            a = int(m.group(2)) if m.group(2) else 1
            a = -a if m.group(1) == "-" else a
            self.ws()
            b = 0
            if self.peek() and self.peek() in "+-":
                sign = -1 if self.peek() == "-" else 1
                self.i += 1
                self.ws()
                d = re.match(r"\d+", self.s[self.i:])
                if not d:
                    raise Bad("cssBadNth")
                self.i += len(d.group(0))
                b = sign * int(d.group(0))
            return (a, b)
        m = re.match(r"([+-]?)(\d+)", self.s[self.i:])
        if not m:
            raise Bad("cssBadNth")
        self.i += len(m.group(0))
        return (0, -int(m.group(2)) if m.group(1) == "-" else int(m.group(2)))

    def pseudo(self):
        self.i += 1
        if self.peek() == ":":
            raise Bad("cssPseudoElement")
        name = self.ident().lower()
        if name in LEGACY_ELEMENTS:
            raise Bad("cssPseudoElement")
        if self.peek() != "(":
            if name in ("root", "empty", "first-child", "last-child", "only-child",
                        "first-of-type", "last-of-type", "only-of-type", "scope"):
                return ("pseudo", name)
        else:
            fns = ("nth-child", "nth-last-child", "nth-of-type", "nth-last-of-type", "not", "is",
                   "where", "has", "lang", "matches")
            if name in fns:
                self.i += 1
                if name.startswith("nth-"):
                    a, b = self.nth()
                    self.ws()
                    of = None
                    if name in ("nth-child", "nth-last-child") and \
                            self.s[self.i:self.i + 2].lower() == "of" and \
                            (self.i + 2 >= len(self.s) or self.s[self.i + 2] in WS):
                        self.i += 2
                        self.ws()
                        of = self.selector_list()
                    arg = (a, b, of)
                elif name == "lang":
                    self.ws()
                    arg = self.string() if self.peek() in ("'", '"') and self.peek() else self.ident()
                elif name == "has":
                    arg = self.selector_list(True)
                else:
                    arg = self.selector_list()
                self.ws()
                if self.peek() != ")":
                    raise Bad("cssExpected")
                self.i += 1
                return ("fn", "is" if name == "matches" else name, arg)
        if name in STATE:
            raise Bad("cssStatePseudo")
        raise Bad("cssUnknownPseudo")


def parse(text):
    p = P(text)
    lst = p.selector_list()
    p.ws()
    if p.i < len(p.s):
        raise Bad("cssExpected")
    return lst


# ---- matching ---------------------------------------------------------------------------------

class Doc:
    def __init__(self, root, quirks):
        self.root, self.quirks = root, quirks
        self.order = preorder(root)

    def siblings(self, e):
        return e.parent.elements() if e.parent else [e]


def attr(e, name):
    for k, v in e.attrs:
        if (k.lower() == name.lower()) if e.ns == "html" else k == name:
            if ":" in k and e.ns != "html" and k.split(":")[0] in ("xlink", "xml", "xmlns"):
                continue  # a namespaced attribute: not one in no namespace
            return v
    return None


def lower(s):
    return "".join(chr(ord(c) + 32) if "A" <= c <= "Z" else c for c in s)


def match_simple(d, s, e, scope):
    k = s[0]
    if k == "any":
        return True
    if k == "type":
        return lower(s[1]) == e.name if e.ns == "html" else s[1] == e.name
    if k == "id":
        v = attr(e, "id")
        return v is not None and (lower(v) == lower(s[1]) if d.quirks else v == s[1])
    if k == "class":
        v = attr(e, "class")
        if v is None:
            return False
        classes = [c for c in re.split("[ \t\n\r\f]+", v) if c]
        return any((lower(c) == lower(s[1])) if d.quirks else c == s[1] for c in classes)
    if k == "attr":
        _, name, op, value, flag = s
        v = attr(e, name)
        if v is None:
            return False
        if op is None:
            return True
        ci = flag == "i" or (flag != "s" and e.ns == "html" and lower(name) in CI_VALUES)
        if ci:
            v, value = lower(v), lower(value)
        if op == "=":
            return v == value
        if op == "~=":
            return value != "" and not any(c in WS for c in value) and \
                value in [w for w in re.split("[ \t\n\r\f]+", v) if w]
        if op == "|=":
            return v == value or v.startswith(value + "-")
        if op == "^=":
            return value != "" and v.startswith(value)
        if op == "$=":
            return value != "" and v.endswith(value)
        if op == "*=":
            return value != "" and value in v
    if k == "pseudo":
        n = s[1]
        sib = d.siblings(e)
        i = sib.index(e)
        if n in ("root", "scope"):
            return e.parent is None
        if n == "empty":
            return not any(isinstance(c, El) or c != "" for c in e.children)
        if n == "first-child":
            return i == 0
        if n == "last-child":
            return i == len(sib) - 1
        if n == "only-child":
            return len(sib) == 1
        same = [x for x in sib if x.ns == e.ns and x.name == e.name]
        j = same.index(e)
        if n == "first-of-type":
            return j == 0
        if n == "last-of-type":
            return j == len(same) - 1
        if n == "only-of-type":
            return len(same) == 1
    if k == "fn":
        n, arg = s[1], s[2]
        if n in ("not",):
            return not any(match_complex(d, c, e, scope) for c in arg)
        if n in ("is", "where"):
            return any(match_complex(d, c, e, scope) for c in arg)
        if n == "has":
            return any(match_complex(d, c, x, e) for x in d.order for c in arg)
        if n == "lang":
            a = e
            while a is not None:
                v = None
                for kk, vv in a.attrs:
                    if (a.ns == "html" and kk.lower() == "lang") or kk == "xml:lang":
                        v = vv
                if v is not None:
                    want, have = lower(arg), lower(v)
                    return want == "*" or have == want or have.startswith(want + "-")
                a = a.parent
            return False
        a, b, of = arg
        sib = d.siblings(e)
        if n in ("nth-child", "nth-last-child"):
            if of is not None and not any(match_complex(d, c, e, scope) for c in of):
                return False
            pool = [x for x in sib if of is None or any(match_complex(d, c, x, scope) for c in of)]
        else:
            pool = [x for x in sib if x.ns == e.ns and x.name == e.name]
        if n.startswith("nth-last"):
            pool = pool[::-1]
        index = pool.index(e) + 1
        if a == 0:
            return index == b
        return (index - b) % a == 0 and (index - b) // a >= 0
    return False


def match_compound(d, cp, e, scope):
    if cp == "scope":
        return e is scope
    return all(match_simple(d, s, e, scope) for s in cp)


def match_complex(d, parts, e, scope, k=None):
    if k is None:
        k = len(parts) - 1
    comb, cp = parts[k]
    if not match_compound(d, cp, e, scope):
        return False
    if k == 0:
        return True
    if comb == ">":
        return e.parent is not None and match_complex(d, parts, e.parent, scope, k - 1)
    if comb == " ":
        a = e.parent
        while a is not None:
            if match_complex(d, parts, a, scope, k - 1):
                return True
            a = a.parent
        return False
    sib = d.siblings(e)
    i = sib.index(e)
    if comb == "+":
        return i > 0 and match_complex(d, parts, sib[i - 1], scope, k - 1)
    if comb == "~":
        return any(match_complex(d, parts, x, scope, k - 1) for x in sib[:i])
    return False


def run(d, text):
    lst = parse(text)
    return [i for i, e in enumerate(d.order) if any(match_complex(d, c, e, None) for c in lst)]


# ---- the documents and the cases ----------------------------------------------------------------

DOCS = {
    "shop": (False, "<!DOCTYPE html><html lang=\"en\"><head><title>Shop</title>"
             "<meta charset=\"utf-8\"></head><body>"
             "<nav id=\"top\" class=\"menu main\"><ul>"
             "<li class=\"item first\"><a href=\"https://example.com/\">Home</a></li>"
             "<li class=\"item\"><a href=\"/about\" rel=\"Help\">About</a></li>"
             "<li class=\"item last\"><a href=\"http://example.org/x.pdf\" hreflang=\"en-US\" "
             "data-x=\"a b  c\">PDF</a></li></ul></nav>"
             "<main><article id=\"a1\" data-kind=\"news\"><h2>One</h2>"
             "<p>First <img src=\"1.png\" alt=\"\"> para</p><p class=\"note\">Second</p></article>"
             "<article id=\"a2\" lang=\"fr-CA\"><h2>Two</h2><p>No image</p><p></p>"
             "<p><!-- c --></p><p> </p></article>"
             "<section><div class=\"Box\">Upper</div><div class=\"box\">lower</div>"
             "<input type=\"TEXT\" name=\"q\"><input type=\"hidden\" name=\"t\" disabled>"
             "<span title=\"en-GB\"></span><span title=\"en\"></span></section>"
             "<table id=\"prices\"><tbody>"
             "<tr><td>A</td><td class=\"price\">1</td></tr>"
             "<tr><td>B</td><td class=\"price\">2</td></tr>"
             "<tr><td>C</td><td class=\"price\">3</td></tr>"
             "<tr><td>D</td><td class=\"price\">4</td></tr>"
             "<tr><td>E</td><td class=\"price\">5</td></tr></tbody></table></main>"
             "<footer><p>End</p></footer></body></html>"),
    "quirks": (True, "<html><head></head><body><div id=\"Main\" class=\"Foo bar\">"
               "<span class=\"FOO\">x</span><span class=\"baz\">y</span></div>"
               "<p id=\"q\">z</p></body></html>"),
    "foreign": (False, "<!DOCTYPE html><html><head></head><body>"
                "<svg viewBox=\"0 0 10 10\"><foreignObject width=\"5\"><p>in</p></foreignObject>"
                "<linearGradient id=\"g\"></linearGradient><path d=\"M0\"/>"
                "<path d=\"M1\" class=\"Thin\"/></svg>"
                "<math><mi definitionURL=\"x\">x</mi></math><div DATA-X=\"1\"></div>"
                "<p>after</p></body></html>"),
}

SELECTORS = {
    "shop": [
        "*", "a", "A", "li", "ul > li", "nav a", "nav > a", "li + li", "li ~ li", "h2 + p",
        "h2 ~ p", "#top", "#TOP", ".item", ".ITEM", ".item.first", "li.item:not(.first)",
        "[href]", "[HREF]", "a[href^=\"https:\"]", "a[href$=\".pdf\"]", "a[href*=\"example\"]",
        "a[href=\"/about\"]", "[class~=\"main\"]", "[class~=\"menu main\"]", "[class~=\"\"]",
        "[hreflang|=\"en\"]", "[hreflang|=en]", "[title|=en]", "[rel=help]", "[rel=help s]",
        "[rel=Help s]", "[data-kind=NEWS]", "[data-kind=NEWS i]", "[data-kind=news s]",
        "input[type=text]", "input[type=\"TEXT\" s]", "input[type=hidden]", "[disabled]",
        "[data-x~=b]", "[data-x~=c]", "[href^=\"\"]", "[href$=\"\"]", "[href*=\"\"]",
        "div.Box", "div.box", ".Box, .box", "td, li, td", ":root", "html:root", "body:root",
        ":scope", ":scope > body", "p:empty", "article :empty", "td:first-child",
        "td:last-child", "li:only-child", "h2:only-child", "img:only-child",
        "p:first-of-type", "p:last-of-type", "p:only-of-type", "article p:nth-of-type(2)",
        "p:nth-last-of-type(1)", "tr:nth-child(2n)", "tr:nth-child(odd)", "tr:nth-child(even)",
        "tr:nth-child(2n+1)", "tr:nth-child(-n+2)", "tr:nth-child(3)", "tr:nth-child( 2n + 1 )",
        "tr:nth-last-child(2)", "tr:nth-last-child(-n+3)", "tr:nth-child(n)", "tr:nth-child(0n+4)",
        "tr:nth-child(-2n+5)", "tr:nth-child(2n-1)", "tr:nth-child(+3n)",
        "table tr:nth-child(odd) td:last-child", "tr:nth-child(2n) > td.price",
        "table > tbody > tr:nth-child(2n)", "p:nth-child(2 of :not(:empty))",
        "p:nth-child(1 of .note)", "p:nth-last-child(1 of :not(:empty))",
        "article:has(img)", "article:has(> p.note)", "article:has(h2 + p > img)",
        "h2:has(+ p)", "h2:has(~ p:empty)", "li:has(a[href$=pdf])", ":has(> nav)",
        "section:has(input, span)", "p:not(:has(img))", "main :has(> td.price)",
        ":is(h2, footer) p", ":is(nav, footer) :is(a, p)", ":where(article) > h2",
        ":not(p, td, li, a)", "p:not(.note):not(:empty)", ":is(:not(p))",
        "article:lang(fr)", "p:lang(fr)", ":lang(en)", ":lang(\"fr-CA\")", "li:lang(en-US)",
        "a:matches(nav a)", "td.price:nth-child(2):last-child",
        "*:not(*)", "td:nth-child(2n+1 of .price)", "body > * > * > * > *",
        "p /* a comment */ img", "\\61", "a[href=\"https\\:\"]", ".\\31 23",
    ],
    "quirks": [".foo", ".Foo", ".FOO", "#main", "#Main", ".BAZ", "[id=main]", "[class~=foo]",
               "span.foo", ":root", "div > span:nth-child(2)"],
    "foreign": ["svg", "SVG", "foreignObject", "foreignobject", "linearGradient", "lineargradient",
                "path", "PATH", "[viewBox]", "[viewbox]", "[VIEWBOX]", "svg[viewBox]",
                "path.Thin", "path.thin", "path:last-of-type", "path:nth-of-type(1)",
                "foreignObject p", "svg p", "math mi", "mi[definitionURL]", "mi[definitionurl]",
                "[data-x]", "[DATA-X]", "div[data-x=\"1\"]", "svg > *", "body > :not(svg)",
                "svg :empty", "svg:has(> path.Thin)", "p:only-of-type"],
}

REFUSED = [":hover", "a:visited", "input:checked", ":focus", "a:any-link", ":target",
           "p::before", "p:before", "p::first-line", "::selection", "svg|path", "*|*", "[svg|x]",
           ":nth-child(foo)", ":nth-child(2n+)", ":nth-of-type()", "div:unknown", ":made-up()",
           "[", ".", "#", "div,", "a >", "> a", "a > > b", "'unclosed", "[title=\"x]", ":not(",
           ":is(a", "a)", "[a=b c]", "[a~]", "#1x", "/* open", "div:not()", ":has()",
           "a:hover:not(b)", "p:nth-child(2 of)", ":lang()", "a, , b"]


def wpt_invalid():
    """The invalid selectors of web-platform-tests' dom/nodes/selectors.js (data: no code run)"""
    try:
        with open(WPT_INVALID, encoding="utf-8") as f:
            return json.load(f)["cases"]
    except FileNotFoundError:
        return []


def make():
    docs, cases = [], []
    for name, (quirks, text) in DOCS.items():
        d = Doc(build(text), quirks)
        docs.append({"name": name, "quirks": quirks, "html": text,
                     "elements": [("" if e.ns == "html" else e.ns + " ") + e.name for e in d.order]})
        for sel in SELECTORS[name]:
            try:
                cases.append({"doc": name, "selector": sel, "matches": run(d, sel)})
            except Bad as b:
                cases.append({"doc": name, "selector": sel, "error": b.name})
    d = Doc(build(DOCS["shop"][1]), False)
    for sel in REFUSED:
        try:
            run(d, sel)
            raise SystemExit("not refused: " + sel)
        except Bad as b:
            cases.append({"doc": "shop", "selector": sel, "error": b.name})
    for c in wpt_invalid():
        try:
            run(d, c["selector"])
            raise SystemExit("WPT's invalid selector not refused: " + c["selector"])
        except Bad as b:
            cases.append({"doc": "shop", "selector": c["selector"], "error": b.name,
                          "source": "wpt: " + c["name"]})
    return {"source": "made (task 129): CSS selectors over three documents; the expected matches "
                      "from scripts/bitsmixer/css-oracle.py, a matcher of its own in Python's "
                      "standard library (html.parser's tree); the refused ones with their error's "
                      "name, and web-platform-tests' invalid selectors (src-shared/html/"
                      "wpt-selectors)",
            "documents": docs, "cases": cases}


def extract_wpt(path):
    """web-platform-tests' dom/nodes/selectors.js: its invalidSelectors list, read as data with a
    regular expression (none of its code runs)"""
    with open(path, encoding="utf-8") as f:
        text = f.read()
    start = text.index("var invalidSelectors = [")
    block = text[start:text.index("];", start)]
    cases = []
    item = re.compile(r'\{name:\s*"((?:[^"\\]|\\.)*)",\s*selector:\s*"((?:[^"\\]|\\.)*)"\}')
    for m in item.finditer(block):
        name, sel = json.loads('"' + m.group(1) + '"'), json.loads('"' + m.group(2) + '"')
        if sel:
            cases.append({"name": name, "selector": sel})
    out = {"source": "web-platform-tests, dom/nodes/selectors.js at "
                     "42e27408034f57afe4c726476d1a0bd96b873129 (2026-11-21): its invalidSelectors "
                     "list, read as data by css-oracle.py --wpt (a regular expression over the "
                     "file; none of its code runs). The empty string is left out: an empty Query "
                     "is the root here",
           "cases": cases}
    with open(WPT_INVALID, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wpt invalid selectors: %d" % len(cases))


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--write", action="store_true")
    a.add_argument("--report")
    a.add_argument("--wpt", help="web-platform-tests' dom/nodes/selectors.js, to extract from")
    args = a.parse_args()
    if args.wpt:
        extract_wpt(args.wpt)
        return 0
    want = make()
    if args.write:
        with open(VECTORS, "w", encoding="utf-8", newline="\n") as f:
            json.dump(want, f, indent=1, ensure_ascii=False)
            f.write("\n")
        print("css vectors: %d cases over %d documents" % (len(want["cases"]), len(want["documents"])))
        return 0
    if args.report:
        lines = [json.loads(l) for l in open(args.report, encoding="utf-8") if '"op":"css"' in l or
                 '"op": "css"' in l]
        expected = {(c["doc"], c["selector"]): c for c in want["cases"]}
        bad = 0
        for l in lines:
            c = expected.get((l["doc"], l["selector"]))
            if c is None:
                continue
            got = l.get("matches", l.get("error"))
            exp = c.get("matches", c.get("error"))
            if got != exp:
                bad += 1
                print("different:", l["doc"], l["selector"], got, exp)
        print("css report: %d lines, %d different" % (len(lines), bad))
        return 1 if bad else 0
    with open(VECTORS, encoding="utf-8") as f:
        have = json.load(f)
    if have != want:
        print("css-vectors.json differs from what the oracle writes (--write)")
        return 1
    print("css vectors: %d cases, as the oracle writes them" % len(want["cases"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())

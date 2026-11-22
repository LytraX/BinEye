#!/usr/bin/env python3
"""XPath 1.0's expected results for the engine's XPath vectors (task 125), in Python's standard
library only. Python has no XPath 1.0 (ElementTree's is a small subset), so this is an evaluator of
its own, written from the W3C Recommendation (16 November 1999) over xml.dom.minidom's tree
(expat's parse), apart from the engine's (record/xpath.cpp):

  - another tree: minidom's DOM, not the record's items; text nodes merged here, CDATA included;
  - another way: a plain recursive evaluation of the spec's rules, every axis walked from its
    definition, no steps, no `//` shortcut, no memo;
  - another number formatting (Python's repr, placed as decimal by hand) and parsing.

What it shares with the engine are the spec's words and three conventions the spec leaves to the
implementation, written down in ENGINE.md: namespace nodes in prefix order; a prefix in the
expression is the namespace its first declaration in the document gives; an unprefixed element
name is in the root element's default namespace (XPath 2.0's rule).

    python -I scripts/bitsmixer/xpath-oracle.py            # checks src-shared/xml/xpath-vectors.json
    python -I scripts/bitsmixer/xpath-oracle.py --write    # writes it from the cases below
    python -I scripts/bitsmixer/xpath-oracle.py --report <report.jsonl>
        # compares the runner's `xpath` lines with this evaluator's results

A node is written as an index path: /2/1/@id (a child's place among its parent's XPath children,
1-based; @ an attribute's QName; #ns:prefix a namespace node), with its kind and string-value.
"""
import argparse
import json
import math
import os
import sys
import xml.dom
import xml.dom.minidom as minidom

XML_NS = "http://www.w3.org/XML/1998/namespace"
XMLNS_NS = "http://www.w3.org/2000/xmlns/"
VECTORS = "src-shared/xml/xpath-vectors.json"


class XPathError(Exception):
    def __init__(self, name):
        super().__init__(name)
        self.name = name


# ---- the tree, as XPath's data model (5) --------------------------------------------------------

class N:
    """A node: kind root, element, attribute, text, comment, pi, namespace"""

    def __init__(self, kind, dom=None, parent=None):
        self.kind = kind
        self.dom = dom
        self.parent = parent
        self.children = []
        self.attrs = []
        self.ns = []
        self.texts = []  # a text node's DOM nodes
        self.order = 0
        self.name = ""  # QName; a PI's target; a namespace node's prefix
        self.local = ""
        self.uri = ""
        self.value = ""  # an attribute's, a comment's, a PI's, a namespace's
        self.is_id = False


class Doc:
    def __init__(self, text, ids=()):
        self.dom = minidom.parseString(text.encode("utf-8"))
        self.root = N("root", self.dom)
        self.prefixes = {}
        self.default_ns = ""
        self.ids = set(ids)  # (element, attribute) the DTD declares as ID
        self.all = []
        self._build(self.root, self.dom)
        self._number()

    def _build(self, n, d):
        pending = None
        for c in d.childNodes:
            t = c.nodeType
            if t in (c.TEXT_NODE, c.CDATA_SECTION_NODE):
                if pending is None:
                    pending = N("text", c, n)
                    n.children.append(pending)
                pending.texts.append(c)
                continue
            pending = None
            if t == c.ELEMENT_NODE:
                e = N("element", c, n)
                e.name = c.tagName
                e.local = c.localName or c.tagName
                e.uri = c.namespaceURI or ""
                if not self.prefixes and n.kind == "root":
                    pass
                for a in c.attributes.values():
                    if a.name == "xmlns" or a.name.startswith("xmlns:"):
                        p = a.name[6:] if a.name != "xmlns" else ""
                        if p and p not in self.prefixes:
                            self.prefixes[p] = a.value
                        continue
                    an = N("attribute", a, e)
                    an.name = a.name
                    an.local = a.localName or a.name
                    an.uri = a.namespaceURI or ""
                    an.value = a.value
                    an.is_id = (e.name, a.name) in self.ids
                    e.attrs.append(an)
                if n.kind == "root":
                    self.default_ns = c.getAttribute("xmlns") if c.hasAttribute("xmlns") else ""
                n.children.append(e)
                self._build(e, c)
                e.ns = self._namespaces(e)
            elif t == c.COMMENT_NODE:
                x = N("comment", c, n)
                x.value = c.data
                n.children.append(x)
            elif t == c.PROCESSING_INSTRUCTION_NODE:
                x = N("pi", c, n)
                x.name = x.local = c.target
                x.value = c.data
                n.children.append(x)
            # the doctype isn't a node

    def _namespaces(self, e):
        m = {}
        x = e
        while x is not None and x.kind == "element":
            for a in x.dom.attributes.values():
                if a.name == "xmlns" or a.name.startswith("xmlns:"):
                    p = a.name[6:] if a.name != "xmlns" else ""
                    m.setdefault(p, a.value)
            x = x.parent
        m.setdefault("xml", XML_NS)
        out = []
        for p in sorted(m):
            if m[p] == "":
                continue
            ns = N("namespace", None, e)
            ns.name = ns.local = p
            ns.value = m[p]
            out.append(ns)
        return out

    def _number(self):
        k = 0

        def walk(n):
            nonlocal k
            n.order = k
            k += 1
            self.all.append(n)
            for x in n.ns:
                x.order = k
                k += 1
                self.all.append(x)
            for a in n.attrs:
                a.order = k
                k += 1
                self.all.append(a)
            for c in n.children:
                walk(c)

        walk(self.root)


def string_value(n):
    if n.kind in ("root", "element"):
        out = []

        def walk(x):
            for c in x.children:
                if c.kind == "text":
                    out.append(string_value(c))
                elif c.kind == "element":
                    walk(c)

        walk(n)
        return "".join(out)
    if n.kind == "text":
        return "".join(t.data for t in n.texts)
    return n.value


def index_path(n):
    if n.kind == "root":
        return "/"
    parts = []
    while n.kind != "root":
        p = n.parent
        if n.kind == "attribute":
            parts.append("@" + n.name)
        elif n.kind == "namespace":
            parts.append("#ns:" + n.name)
        else:
            parts.append(str(p.children.index(n) + 1))
        n = p
    return "/" + "/".join(reversed(parts))


# ---- numbers and strings (4.2, 4.4) ---------------------------------------------------------------

def num_to_str(d):
    if math.isnan(d):
        return "NaN"
    if math.isinf(d):
        return "Infinity" if d > 0 else "-Infinity"
    if d == 0:
        return "0"
    if d == int(d) and abs(d) < 1e21:
        return str(int(d))
    r = repr(d)  # the shortest digits that read back
    neg = r.startswith("-")
    r = r.lstrip("-")
    if "e" in r:
        m, e = r.split("e")
        e = int(e)
        intp, _, frac = m.partition(".")
        digits = intp + frac
        point = len(intp) + e
        if point <= 0:
            s = "0." + "0" * (-point) + digits
        elif point >= len(digits):
            s = digits + "0" * (point - len(digits))
        else:
            s = digits[:point] + "." + digits[point:]
    else:
        s = r
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return ("-" if neg else "") + s


def str_to_num(s):
    t = s.strip(" \t\r\n")
    body = t[1:] if t.startswith("-") else t
    if not body or body.count(".") > 1 or not all(c.isdigit() or c == "." for c in body) or \
            not any(c.isdigit() for c in body) or not body.isascii():
        return float("nan")
    v = float(body)
    return -v if t.startswith("-") else v


# ---- the lexer and the parser (3) ---------------------------------------------------------------

AXES = ["ancestor", "ancestor-or-self", "attribute", "child", "descendant", "descendant-or-self",
        "following", "following-sibling", "namespace", "parent", "preceding", "preceding-sibling",
        "self"]
NODE_TYPES = ["comment", "text", "processing-instruction", "node"]
FUNCS = {"last": (0, 0), "position": (0, 0), "count": (1, 1), "id": (1, 1), "local-name": (0, 1),
         "namespace-uri": (0, 1), "name": (0, 1), "string": (0, 1), "concat": (2, None),
         "starts-with": (2, 2), "contains": (2, 2), "substring-before": (2, 2),
         "substring-after": (2, 2), "substring": (2, 3), "string-length": (0, 1),
         "normalize-space": (0, 1), "translate": (3, 3), "boolean": (1, 1), "not": (1, 1),
         "true": (0, 0), "false": (0, 0), "lang": (1, 1), "number": (0, 1), "sum": (1, 1),
         "floor": (1, 1), "ceiling": (1, 1), "round": (1, 1)}


def is_nc_start(c):
    o = ord(c)
    return c == "_" or c.isascii() and c.isalpha() or (
        0xC0 <= o <= 0xD6 or 0xD8 <= o <= 0xF6 or 0xF8 <= o <= 0x2FF or 0x370 <= o <= 0x37D or
        0x37F <= o <= 0x1FFF or 0x200C <= o <= 0x200D or 0x2070 <= o <= 0x218F or
        0x2C00 <= o <= 0x2FEF or 0x3001 <= o <= 0xD7FF or 0xF900 <= o <= 0xFDCF or
        0xFDF0 <= o <= 0xFFFD or 0x10000 <= o <= 0xEFFFF)


def is_nc_char(c):
    o = ord(c)
    return is_nc_start(c) or c in "-." or c.isascii() and c.isdigit() or o == 0xB7 or \
        0x300 <= o <= 0x36F or 0x203F <= o <= 0x2040


def tokenize(s):
    toks = []
    i = 0
    while True:
        while i < len(s) and s[i] in " \t\r\n":
            i += 1
        if i >= len(s):
            toks.append(("end", None))
            return toks
        prev = toks[-1] if toks else None
        op_place = prev is not None and not (prev[0] == "op" or prev[0] == "axis" or
                                             (prev[0] == "p" and prev[1] in ("@", "::", "(", "[", ",")))
        c = s[i]
        if c in "()[],@":
            toks.append(("p", c))
            i += 1
        elif c == "." and i + 1 < len(s) and s[i + 1] == ".":
            toks.append(("p", ".."))
            i += 2
        elif c.isdigit() or c == "." and i + 1 < len(s) and s[i + 1].isdigit():
            j = i
            while j < len(s) and s[j].isdigit():
                j += 1
            if j < len(s) and s[j] == ".":
                j += 1
                while j < len(s) and s[j].isdigit():
                    j += 1
            toks.append(("num", float(s[i:j] if s[i] != "." else "0" + s[i:j])))
            i = j
        elif c == ".":
            toks.append(("p", "."))
            i += 1
        elif c in "\"'":
            j = s.find(c, i + 1)
            if j < 0:
                raise XPathError("xpathUnclosedString")
            toks.append(("lit", s[i + 1:j]))
            i = j + 1
        elif c == "/":
            if s.startswith("//", i):
                toks.append(("op", "//"))
                i += 2
            else:
                toks.append(("op", "/"))
                i += 1
        elif c in "|+-=":
            toks.append(("op", c))
            i += 1
        elif c == "!":
            if not s.startswith("!=", i):
                raise XPathError("xpathExpected")
            toks.append(("op", "!="))
            i += 2
        elif c in "<>":
            if s.startswith("=", i + 1):
                toks.append(("op", c + "="))
                i += 2
            else:
                toks.append(("op", c))
                i += 1
        elif c == ":":
            if not s.startswith("::", i):
                raise XPathError("xpathExpected")
            toks.append(("p", "::"))
            i += 2
        elif c == "$":
            raise XPathError("xpathVariable")
        elif c == "*":
            toks.append(("op", "*") if op_place else ("name", ("", "*")))
            i += 1
        elif is_nc_start(c):
            j = i
            while j < len(s) and is_nc_char(s[j]):
                j += 1
            name = s[i:j]
            if op_place:
                if name in ("and", "or", "mod", "div"):
                    toks.append(("op", name))
                    i = j
                    continue
                raise XPathError("xpathExpected")
            prefix = ""
            if s.startswith(":*", j):
                prefix, name = name, "*"
                j += 2
            elif j < len(s) and s[j] == ":" and not s.startswith("::", j):
                k = j + 1
                if k >= len(s) or not is_nc_start(s[k]):
                    raise XPathError("xpathExpected")
                while k < len(s) and is_nc_char(s[k]):
                    k += 1
                prefix, name = name, s[j + 1:k]
                j = k
            a = j
            while a < len(s) and s[a] in " \t\r\n":
                a += 1
            if a < len(s) and s[a] == "(" and name != "*":
                toks.append(("ntype" if not prefix and name in NODE_TYPES else "func", (prefix, name)))
            elif s.startswith("::", a) and not prefix and name != "*":
                toks.append(("axis", name))
            else:
                toks.append(("name", (prefix, name)))
            i = j
        else:
            raise XPathError("xpathBadChar")


class Parser:
    def __init__(self, s):
        self.t = tokenize(s)
        self.i = 0
        self.depth = 0
        if len(self.t) == 1:
            raise XPathError("xpathEmpty")

    def cur(self):
        return self.t[self.i]

    def take(self):
        t = self.t[self.i]
        self.i += 1
        return t

    def is_op(self, *ops):
        return self.cur()[0] == "op" and self.cur()[1] in ops

    def is_p(self, p):
        return self.cur() == ("p", p)

    def need(self, p):
        if not self.is_p(p):
            raise XPathError("xpathExpected")
        self.i += 1

    def nest(self):
        self.depth += 1
        if self.depth > 64:
            raise XPathError("xpathTooDeep")

    def parse(self):
        e = self.or_()
        if self.cur()[0] != "end":
            raise XPathError("xpathExpected")
        return e

    def binary(self, nxt, ops):
        a = nxt()
        while self.is_op(*ops):
            op = self.take()[1]
            a = ("bin", op, a, nxt())
        return a

    def or_(self):
        self.nest()
        e = self.binary(self.and_, ("or",))
        self.depth -= 1
        return e

    def and_(self):
        return self.binary(self.eq, ("and",))

    def eq(self):
        return self.binary(self.rel, ("=", "!="))

    def rel(self):
        return self.binary(self.add, ("<", "<=", ">", ">="))

    def add(self):
        return self.binary(self.mul, ("+", "-"))

    def mul(self):
        return self.binary(self.unary, ("*", "div", "mod"))

    def unary(self):
        if self.is_op("-"):
            self.take()
            self.nest()
            e = ("neg", self.unary())
            self.depth -= 1
            return e
        return self.binary(self.path, ("|",))

    def starts_step(self):
        k, v = self.cur()
        return k in ("name", "ntype", "axis") or (k == "p" and v in ("@", ".", ".."))

    def path(self):
        k, v = self.cur()
        if k in ("num", "lit", "func") or self.is_p("("):
            f = self.filter_()
            if self.is_op("/", "//"):
                return ("path", f, False, self.rel_path(True))
            return f
        if self.is_op("/"):
            self.take()
            return ("path", None, True, self.rel_path(False) if self.starts_step() else [])
        if self.is_op("//"):
            return ("path", None, True, self.rel_path(True))
        if not self.starts_step():
            raise XPathError("xpathExpected")
        return ("path", None, False, self.rel_path(False))

    def rel_path(self, sep):
        steps = []
        if not sep:
            steps.append(self.step())
        while sep or self.is_op("/", "//"):
            sep = False
            if self.is_op("//"):
                steps.append(("descendant-or-self", ("type", "node", None), []))
            elif not self.is_op("/"):
                break
            self.take()
            if not self.starts_step():
                raise XPathError("xpathExpected")
            steps.append(self.step())
        return steps

    def step(self):
        if self.is_p("."):
            self.take()
            return ("self", ("type", "node", None), [])
        if self.is_p(".."):
            self.take()
            return ("parent", ("type", "node", None), [])
        axis = "child"
        if self.is_p("@"):
            self.take()
            axis = "attribute"
        elif self.cur()[0] == "axis":
            axis = self.take()[1]
            if axis not in AXES:
                raise XPathError("xpathUnknownAxis")
            self.need("::")
        k, v = self.cur()
        if k == "name":
            self.take()
            test = ("name", v[0], v[1])
        elif k == "ntype":
            self.take()
            self.need("(")
            lit = None
            if v[1] == "processing-instruction" and self.cur()[0] == "lit":
                lit = self.take()[1]
            self.need(")")
            test = ("type", v[1], lit)
        else:
            raise XPathError("xpathExpected")
        preds = []
        while self.is_p("["):
            preds.append(self.pred())
        return (axis, test, preds)

    def pred(self):
        self.nest()
        self.take()
        e = self.or_()
        self.need("]")
        self.depth -= 1
        return e

    def filter_(self):
        p = self.primary()
        preds = []
        while self.is_p("["):
            preds.append(self.pred())
        return ("filter", p, preds) if preds else p

    def primary(self):
        k, v = self.cur()
        if k == "num":
            self.take()
            return ("num", v)
        if k == "lit":
            self.take()
            return ("lit", v)
        if self.is_p("("):
            self.nest()
            self.take()
            e = self.or_()
            self.need(")")
            self.depth -= 1
            return e
        self.take()
        prefix, name = v
        if prefix or name not in FUNCS:
            raise XPathError("xpathUnknownFunction")
        self.nest()
        self.need("(")
        args = []
        if not self.is_p(")"):
            args.append(self.or_())
            while self.is_p(","):
                self.take()
                args.append(self.or_())
        self.need(")")
        self.depth -= 1
        lo, hi = FUNCS[name]
        if len(args) < lo or (hi is not None and len(args) > hi):
            raise XPathError("xpathFunctionArgs")
        return ("call", name, args)


# ---- the evaluation (2, 3, 4) -------------------------------------------------------------------

class Ev:
    def __init__(self, doc):
        self.d = doc

    def axis(self, axis, n):
        d = self.d

        def desc(x):
            for c in x.children:
                yield c
                yield from desc(c)

        if axis == "self":
            return [n]
        if axis == "child":
            return list(n.children)
        if axis == "attribute":
            return list(n.attrs)
        if axis == "namespace":
            return list(n.ns)
        if axis == "parent":
            return [n.parent] if n.parent else []
        if axis in ("ancestor", "ancestor-or-self"):
            out = [n] if axis == "ancestor-or-self" else []
            p = n.parent
            while p:
                out.append(p)
                p = p.parent
            return out
        if axis in ("descendant", "descendant-or-self"):
            return ([n] if axis == "descendant-or-self" else []) + list(desc(n))
        if axis in ("following-sibling", "preceding-sibling"):
            if n.kind in ("attribute", "namespace") or not n.parent:
                return []
            sib = n.parent.children
            i = sib.index(n)
            return sib[i + 1:] if axis == "following-sibling" else list(reversed(sib[:i]))
        if axis == "following":
            # After it in document order, not its descendants, no attribute or namespace
            under = set(id(x) for x in desc(n)) if n.kind not in ("attribute", "namespace") else set()
            return [x for x in d.all if x.order > n.order and id(x) not in under and
                    x.kind not in ("attribute", "namespace")]
        if axis == "preceding":
            anc = set()
            p = n.parent
            while p:
                anc.add(id(p))
                p = p.parent
            out = [x for x in d.all if x.order < n.order and id(x) not in anc and
                   x.kind not in ("attribute", "namespace")]
            return list(reversed(out))
        raise AssertionError(axis)

    def resolve(self, prefix):
        if prefix == "xml":
            return XML_NS
        if prefix not in self.d.prefixes:
            raise XPathError("xpathUnboundPrefix")
        return self.d.prefixes[prefix]

    def test(self, axis, t, n):
        principal = "attribute" if axis == "attribute" else "namespace" if axis == "namespace" else "element"
        if t[0] == "type":
            if t[1] == "node":
                return True
            if t[1] == "text":
                return n.kind == "text"
            if t[1] == "comment":
                return n.kind == "comment"
            return n.kind == "pi" and (t[2] is None or n.name == t[2])
        _, prefix, local = t
        if n.kind != principal:
            return False
        if local == "*" and not prefix:
            return True
        if principal == "namespace":
            return not prefix and n.name == local
        uri = self.resolve(prefix) if prefix else (self.d.default_ns if principal == "element" else "")
        if local == "*":
            return n.uri == uri
        return n.local == local and n.uri == uri

    def step(self, nodes, st):
        axis, t, preds = st
        out = []
        for n in nodes:
            got = [x for x in self.axis(axis, n) if self.test(axis, t, x)]
            for p in preds:
                got = [x for i, x in enumerate(got) if self.pred(p, x, i + 1, len(got))]
            out.extend(got)
        return self.sort(out)

    def sort(self, nodes):
        seen = {}
        for n in nodes:
            seen[id(n)] = n
        return sorted(seen.values(), key=lambda x: x.order)

    def pred(self, p, n, pos, size):
        v = self.ev(p, (n, pos, size))
        if isinstance(v, float):
            return v == pos
        return self.boolean(v)

    def ev(self, e, c):
        k = e[0]
        if k == "num":
            return float(e[1])
        if k == "lit":
            return e[1]
        if k == "neg":
            return -self.number(self.ev(e[1], c))
        if k == "bin":
            op = e[1]
            if op == "or":
                return self.boolean(self.ev(e[2], c)) or self.boolean(self.ev(e[3], c))
            if op == "and":
                return self.boolean(self.ev(e[2], c)) and self.boolean(self.ev(e[3], c))
            a, b = self.ev(e[2], c), self.ev(e[3], c)
            if op == "|":
                if not isinstance(a, list) or not isinstance(b, list):
                    raise XPathError("xpathNotNodeSet")
                return self.sort(a + b)
            if op in ("=", "!=", "<", "<=", ">", ">="):
                return self.compare(op, a, b)
            x, y = self.number(a), self.number(b)
            if op == "+":
                return x + y
            if op == "-":
                return x - y
            if op == "*":
                return x * y
            if op == "div":
                if y == 0:
                    if x == 0 or math.isnan(x):
                        return float("nan")
                    return math.copysign(float("inf"), x) * math.copysign(1, y)
                return x / y
            if op == "mod":
                if y == 0 or math.isinf(x) or math.isnan(x) or math.isnan(y):
                    return float("nan")
                if math.isinf(y):
                    return x
                return math.fmod(x, y)
        if k == "filter":
            v = self.ev(e[1], c)
            if not isinstance(v, list):
                raise XPathError("xpathNotNodeSet")
            for p in e[2]:
                v = [x for i, x in enumerate(v) if self.pred(p, x, i + 1, len(v))]
            return v
        if k == "path":
            _, head, absolute, steps = e
            if head is not None:
                nodes = self.ev(head, c)
                if not isinstance(nodes, list):
                    raise XPathError("xpathNotNodeSet")
            elif absolute:
                nodes = [self.d.root]
            else:
                nodes = [c[0]]
            for st in steps:
                nodes = self.step(nodes, st)
            return nodes
        if k == "call":
            return self.call(e[1], e[2], c)
        raise AssertionError(k)

    # 3.4
    def compare(self, op, a, b):
        eq = op in ("=", "!=")

        def cmp(x, y):
            return {"=": x == y, "!=": x != y, "<": x < y, "<=": x <= y, ">": x > y, ">=": x >= y}[op]

        flipped = {"<": ">", "<=": ">=", ">": "<", ">=": "<="}
        if isinstance(a, list) and isinstance(b, list):
            for x in a:
                for y in b:
                    sx, sy = string_value(x), string_value(y)
                    if cmp(sx, sy) if eq else cmp(str_to_num(sx), str_to_num(sy)):
                        return True
            return False
        if isinstance(a, list) or isinstance(b, list):
            if not isinstance(a, list):
                a, b = b, a
                op = flipped.get(op, op)
            if isinstance(b, bool):
                return self.compare(op, self.boolean(a), b)
            for x in a:
                s = string_value(x)
                if isinstance(b, float) or not eq:
                    if self.compare(op, str_to_num(s), self.number(b)):
                        return True
                elif cmp(s, b):
                    return True
            return False
        if eq:
            if isinstance(a, bool) or isinstance(b, bool):
                return cmp(self.boolean(a), self.boolean(b))
            if isinstance(a, float) or isinstance(b, float):
                return cmp(self.number(a), self.number(b))
            return cmp(self.string(a), self.string(b))
        return cmp(self.number(a), self.number(b))

    def string(self, v):
        if isinstance(v, list):
            return string_value(v[0]) if v else ""
        if isinstance(v, bool):
            return "true" if v else "false"
        if isinstance(v, float):
            return num_to_str(v)
        return v

    def number(self, v):
        if isinstance(v, bool):
            return 1.0 if v else 0.0
        if isinstance(v, float):
            return v
        return str_to_num(self.string(v))

    def boolean(self, v):
        if isinstance(v, list):
            return bool(v)
        if isinstance(v, bool):
            return v
        if isinstance(v, float):
            return v != 0 and not math.isnan(v)
        return v != ""

    def nodes_arg(self, a, c):
        v = self.ev(a, c)
        if not isinstance(v, list):
            raise XPathError("xpathNotNodeSet")
        return v

    def call(self, f, args, c):
        n, pos, size = c
        if f == "last":
            return float(size)
        if f == "position":
            return float(pos)
        if f == "count":
            return float(len(self.nodes_arg(args[0], c)))
        if f == "id":
            v = self.ev(args[0], c)
            toks = []
            for s in ([string_value(x) for x in v] if isinstance(v, list) else [self.string(v)]):
                toks += s.split()
            out = [a.parent for a in self.d.all if a.kind == "attribute" and a.is_id and a.value in toks]
            return self.sort(out)
        if f in ("local-name", "namespace-uri", "name"):
            if args:
                v = self.nodes_arg(args[0], c)
                if not v:
                    return ""
                x = v[0]
            else:
                x = n
            if f == "local-name":
                return x.local if x.kind in ("element", "attribute", "pi", "namespace") else ""
            if f == "namespace-uri":
                return x.uri if x.kind in ("element", "attribute") else ""
            return x.name if x.kind in ("element", "attribute", "pi", "namespace") else ""
        if f == "string":
            return string_value(n) if not args else self.string(self.ev(args[0], c))
        if f == "concat":
            return "".join(self.string(self.ev(a, c)) for a in args)
        s = [self.string(self.ev(a, c)) for a in args] if f in (
            "starts-with", "contains", "substring-before", "substring-after", "translate") else None
        if f == "starts-with":
            return s[0].startswith(s[1])
        if f == "contains":
            return s[1] in s[0]
        if f == "substring-before":
            i = s[0].find(s[1])
            return s[0][:i] if i >= 0 else ""
        if f == "substring-after":
            i = s[0].find(s[1])
            return s[0][i + len(s[1]):] if i >= 0 else ""
        if f == "substring":
            st = self.string(self.ev(args[0], c))
            a = xround(self.number(self.ev(args[1], c)))
            ln = xround(self.number(self.ev(args[2], c))) if len(args) > 2 else float("inf")
            return "".join(ch for i, ch in enumerate(st) if (i + 1) >= a and (i + 1) < a + ln)
        if f == "string-length":
            return float(len(string_value(n) if not args else self.string(self.ev(args[0], c))))
        if f == "normalize-space":
            st = string_value(n) if not args else self.string(self.ev(args[0], c))
            return " ".join(x for x in st.replace("\t", " ").replace("\n", " ").replace("\r", " ").split(" ") if x)
        if f == "translate":
            out = []
            for ch in s[0]:
                i = s[1].find(ch)
                if i < 0:
                    out.append(ch)
                elif i < len(s[2]):
                    out.append(s[2][i])
            return "".join(out)
        if f == "boolean":
            return self.boolean(self.ev(args[0], c))
        if f == "not":
            return not self.boolean(self.ev(args[0], c))
        if f == "true":
            return True
        if f == "false":
            return False
        if f == "lang":
            want = self.string(self.ev(args[0], c)).lower()
            x = n if n.kind == "element" else n.parent
            while x is not None and x.kind == "element":
                a = [y for y in x.attrs if y.name == "xml:lang"]
                if a:
                    l = a[0].value.lower()
                    return l == want or l.startswith(want + "-")
                x = x.parent
            return False
        if f == "number":
            return str_to_num(string_value(n)) if not args else self.number(self.ev(args[0], c))
        if f == "sum":
            return float(sum(str_to_num(string_value(x)) for x in self.nodes_arg(args[0], c)))
        if f == "floor":
            v = self.number(self.ev(args[0], c))
            return v if math.isnan(v) or math.isinf(v) else float(math.floor(v))
        if f == "ceiling":
            v = self.number(self.ev(args[0], c))
            return v if math.isnan(v) or math.isinf(v) else float(math.ceil(v))
        if f == "round":
            return xround(self.number(self.ev(args[0], c)))
        raise AssertionError(f)


def xround(v):
    if math.isnan(v) or math.isinf(v) or v == 0:
        return v
    if -0.5 <= v < 0:
        return -0.0
    return float(math.floor(v + 0.5))


def evaluate(doc, expr):
    e = Parser(expr).parse()
    ev = Ev(doc)
    v = ev.ev(e, (doc.root, 1, 1))
    if isinstance(v, list):
        return {"type": "node-set",
                "nodes": [[index_path(x), x.kind, string_value(x)] for x in v]}
    if isinstance(v, bool):
        return {"type": "boolean", "value": "true" if v else "false"}
    if isinstance(v, float):
        return {"type": "number", "value": num_to_str(v)}
    return {"type": "string", "value": v}


# ---- the cases ----------------------------------------------------------------------------------

CATALOG = """<?xml version="1.0"?>
<!-- the catalog -->
<catalog version="2" xml:lang="en">
  <book id="1" lang="en-GB">
    <title>Dune</title>
    <author>Herbert</author>
    <price>9.99</price>
    <year>1965</year>
  </book>
  <book id="42">
    <title>Solaris</title>
    <author>Lem</author>
    <price>35</price>
    <year>1961</year>
    <note><![CDATA[a <rare> one]]> &amp; signed</note>
  </book>
  <?shelf top row?>
  <book id="7" xml:lang="fr">
    <title>L'Étranger</title>
    <author>Camus</author>
    <price>31.5</price>
    <year>1942</year>
  </book>
  <magazine id="m1"><title>Byte</title><price>4</price></magazine>
</catalog>
"""

POM = """<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>org.example</groupId>
  <artifactId>demo</artifactId>
  <version>1.4.2</version>
  <dependencies>
    <dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>test</scope></dependency>
    <dependency><groupId>org.slf4j</groupId><artifactId>slf4j-api</artifactId><version>2.0.9</version></dependency>
    <dependency><groupId>org.mockito</groupId><artifactId>mockito-core</artifactId><scope>test</scope></dependency>
  </dependencies>
</project>
"""

NS = """<r xmlns:a="urn:a" xmlns:b="urn:b"><a:x b:y="1" y="2"/><b:x/><x xmlns="urn:a"/><c xmlns:a="urn:other"><a:x/></c></r>"""

SVG = """<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">
  <g id="g1"><path d="M0 0L5 5"/><path d="M1 1"/></g>
  <use xlink:href="#g1"/>
  <path d="M2 2"/>
</svg>"""

MIXED = """<p>one <b>two</b> three<!--c--><![CDATA[four]]>five<i/>  <?pi data?></p>"""

IDS = """<!DOCTYPE d [<!ATTLIST e key ID #IMPLIED>]><d><e key="k1">a</e><e key="k2">b</e><e key="k3">c</e></d>"""

DOCS = {"catalog": (CATALOG, ()), "pom": (POM, ()), "ns": (NS, ()), "svg": (SVG, ()),
        "mixed": (MIXED, ()), "ids": (IDS, (("e", "key"),))}

EXPRS = {
    "catalog": [
        "/catalog/book", "/catalog/book[2]/title", "/catalog/book[2]/@id", "/catalog/book[@id='42']",
        "//book[price>30]/title", "count(//book)", "/*/@version", "//title", "//book/title/text()",
        "//book[last()]/title", "//book[position()=1]", "//book[1]/following-sibling::*",
        "//book[3]/preceding-sibling::book", "//year/ancestor::*", "//year/ancestor-or-self::*[1]",
        "/catalog/descendant::price", "/catalog/descendant-or-self::*[2]", "//title/parent::*",
        "//title/..", "//author/following::title", "//author/preceding::title", "//year/self::year",
        "/catalog/book[1]/attribute::*", "/catalog/namespace::*", "//@*", "//@lang",
        "//comment()", "//processing-instruction()", "//processing-instruction('shelf')",
        "//processing-instruction('none')", "/catalog/node()", "/catalog/text()",
        "//note", "//note/text()", "string(//note)", "//book[note]", "//book[not(note)]/@id",
        "//*[@id and price < 10]", "//book[price > 10 or year < 1950]/title",
        "//book[price = 35]", "//book[price != 35]/@id", "//book[price >= 31.5]", "//book[price <= 9.99]",
        "//price[. > 9.99]", "sum(//price)", "sum(//book/price) div count(//book)", "//book[year mod 2 = 1]/@id",
        "-//price[1]", "2 + 3 * 4", "10 div 4", "7 mod -3", "-7 mod 3", "1 div 0", "-1 div 0", "0 div 0",
        "number('abc')", "number(' 12.50 ')", "number('-.5')", "number('+1')", "number('1e3')",
        "string(1 div 3)", "string(1000000)", "string(0.000001)", "string(-0)", "string(123456789012345678901234)",
        "string(1.5)", "string(true())", "boolean(0)", "boolean('')", "boolean('false')",
        "boolean(//nothing)", "boolean(//book)", "number(true())", "true() = 1", "false() = ''",
        "//book = 'Dune'", "//title = 'Dune'", "//title != 'Dune'", "//price > //year", "//price < //year",
        "//year = 1965", "//book/@id = 42", "//book/@id = true()", "//nothing = false()",
        "//nothing != 'x'", "'2' = 2", "'abc' = 'abc'", "1 = 1.0",
        "concat('a', 'b', 'c')", "starts-with('hello', 'he')", "contains(//book[2]/title, 'ola')",
        "substring-before('1999/04/01', '/')", "substring-after('1999/04/01', '/')",
        "substring('12345', 2, 3)", "substring('12345', 2)", "substring('12345', 1.5, 2.6)",
        "substring('12345', 0, 3)", "substring('12345', 0 div 0, 3)", "substring('12345', 1, 0 div 0)",
        "substring('12345', -42, 1 div 0)", "substring('12345', -1 div 0, 1 div 0)",
        "string-length('Étranger')", "string-length(//book[3]/title)", "normalize-space('  a  b\n c ')",
        "translate('bar', 'abc', 'ABC')", "translate('--aaa--', 'abc-', 'ABC')",
        "floor(2.5)", "floor(-2.5)", "ceiling(2.1)", "ceiling(-2.1)", "round(2.5)", "round(-2.5)",
        "round(-0.4)", "round(0 div 0)", "local-name(/*)", "name(//book[1]/@lang)",
        "namespace-uri(/*)", "local-name()", "name(//processing-instruction())",
        "local-name(//comment())", "lang('en')", "//book[lang('en')]/@id", "//book[lang('fr')]/@id",
        "//title[lang('EN')]", "count(//book | //magazine)", "(//book | //magazine)/title",
        "(//title)[2]", "(//book)[last()]/@id", "//book[2]/*[2]", "//book/*[1][self::title]",
        "//*[count(*) = 2]", "//magazine/descendant::text()", "//book[@id > 5][2]/@id",
        "/", "/..", "count(/descendant::node())", "count(//node())", "count(//text())",
        "//book[title='Dune']/following::book[1]/@id", "//book[1]/following::*[position() < 3]",
        "//book[3]/preceding::*[1]", "//book[3]/preceding::*[last()]", "count(//book[1]/following::node())",
        "count(//magazine/preceding::node())", "id('x')", "string(/catalog/@version * 2)",
        "//book[position() mod 2 = 1]/title", "//book[position() > 1 and position() < 3]",
    ],
    "pom": [
        "/project/version", "/project/version/text()", "//dependency[scope='test']/artifactId",
        "count(//dependency)", "//dependency[not(version)]/artifactId", "/*/@xsi:schemaLocation",
        "namespace-uri(/project)", "local-name(/*)", "name(/*)", "//*[local-name()='scope']",
        "//version[../artifactId='junit']", "string(/project/groupId)", "/project/xsi:version",
        "count(/project/namespace::*)", "/project/namespace::xsi", "/project/@*",
    ],
    "ns": [
        "//a:x", "//b:x", "//x", "//*[local-name()='x']", "//a:x/@b:y", "//a:x/@y", "//@*",
        "//a:*", "//b:*", "count(//*)", "/r/c/a:x", "namespace-uri(/r/c/*)", "name(/r/c/*)",
        "/r/namespace::*", "count(/r/c/namespace::*)", "/r/c/namespace::a", "name(/r/a:x/@b:y)",
        "//*[namespace-uri()='urn:a']", "//nope:x",
    ],
    "svg": [
        "count(//*[local-name()='path'])", "//path", "//path/@d", "/svg/g/path[2]",
        "//use/@xlink:href", "count(//path)", "//g[path]/@id", "/svg/@viewBox",
    ],
    "mixed": [
        "/p/text()", "count(/p/text())", "/p/text()[2]", "string(/p)", "/p/node()", "/p/b/following-sibling::node()",
        "/p/comment()/following-sibling::text()", "string-length(/p/text()[3])", "//text()[normalize-space()='']",
        "/p/processing-instruction('pi')", "string(/p/processing-instruction())", "/p/i/preceding-sibling::node()[1]",
    ],
    "ids": ["id('k2')", "id('k3 k1')/text()", "id(//e[1])", "count(id('none'))", "id('k1 k2 k3')[2]"],
}

ERRORS = [
    ("", "xpathEmpty"), ("/catalog/", "xpathExpected"), ("//book[", "xpathExpected"),
    ("'abc", "xpathUnclosedString"), ("foo()", "xpathUnknownFunction"), ("count()", "xpathFunctionArgs"),
    ("concat('a')", "xpathFunctionArgs"), ("sibling::x", "xpathUnknownAxis"), ("$x", "xpathVariable"),
    ("/a/#", "xpathBadChar"), ("1 +", "xpathExpected"), ("a b", "xpathExpected"), ("(1", "xpathExpected"),
    ("1 ! 2", "xpathExpected"), ("/a/count(b)", "xpathExpected"),
]
RUNTIME_ERRORS = [
    ("catalog", "count(1)", "xpathNotNodeSet"), ("catalog", "1 | //book", "xpathNotNodeSet"),
    ("catalog", "'a'/b", "xpathNotNodeSet"), ("catalog", "//nope:x", "xpathUnboundPrefix"),
    ("catalog", "sum('1')", "xpathNotNodeSet"), ("catalog", "(1)[1]", "xpathNotNodeSet"),
]


def build():
    docs = {k: Doc(v[0], v[1]) for k, v in DOCS.items()}
    cases = []
    for dk, exprs in EXPRS.items():
        for e in exprs:
            try:
                r = evaluate(docs[dk], e)
            except XPathError as x:
                r = {"error": x.name}
            cases.append({"doc": dk, "expr": e, "expected": r})
    for e, name in ERRORS:
        try:
            evaluate(docs["catalog"], e)
            raise SystemExit("the oracle accepts an error case: " + e)
        except XPathError as x:
            if x.name != name:
                raise SystemExit(f"the oracle refuses {e!r} with {x.name}, expected {name}")
        cases.append({"doc": "catalog", "expr": e, "expected": {"error": name}})
    for dk, e, name in RUNTIME_ERRORS:
        try:
            evaluate(docs[dk], e)
            raise SystemExit("the oracle accepts an error case: " + e)
        except XPathError as x:
            if x.name != name:
                raise SystemExit(f"the oracle refuses {e!r} with {x.name}, expected {name}")
        cases.append({"doc": dk, "expr": e, "expected": {"error": name}})
    return {"source": "made (task 125): expected results from scripts/bitsmixer/xpath-oracle.py, an "
                      "XPath 1.0 evaluator of its own over xml.dom.minidom (see its header)",
            "docs": {k: v[0] for k, v in DOCS.items()}, "cases": cases}


def graphs():
    """graphs/xml-record.json's expected texts, from this evaluator on the same file: each pin's
    and query's expression, as it reads from the whole document"""
    g = json.load(open("src-shared/ops/graphs/xml-record.json", encoding="utf-8"))
    nodes = g["graph"]["nodes"]
    doc = Doc(nodes["pom"]["value"]["text"])
    ev = Ev(doc)
    want = {s["request"]["node"]: s["expect"] for s in g["steps"] if "port" not in s["request"]}

    def text(expr):
        return ev.string(ev.ev(Parser(expr).parse(), (doc.root, 1, 1)))

    checks = [
        ("version", text(nodes["version"]["params"]["path"])),
        ("threads", "8" if text("number(/project/properties/threads)") == "8" else "?"),
        ("fast", text("//fast")),
        # The sub-record's root is the dependencies element: the same count from the document
        ("depCount", text("count(/project/dependencies/dependency[scope])")),
        ("testNames", text("(//dependency[scope='test']/artifactId)[1]")),
        ("countText", text(nodes["count"]["params"]["expression"])),
    ]
    expect = {"version": "1.4.2", "threads": "8", "fast": "true", "depCount": want["depCount"]["out"]["text"],
              "testNames": want["testNames"]["out"]["text"], "countText": want["countText"]["out"]["text"]}
    bad = 0
    for node, got in checks:
        if got != expect[node]:
            bad += 1
            print("differs:", node, got, "| scenario", expect[node])
    n = len(Ev(doc).ev(Parser("//dependency[scope='test']/artifactId").parse(), (doc.root, 1, 1)))
    if n != 2:
        bad += 1
        print("the test dependencies: oracle", n)
    print(f"xml-record.json: {len(checks) + 1} texts checked, {bad} different")
    return 1 if bad else 0


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--write", action="store_true")
    a.add_argument("--report")
    a.add_argument("--graphs", action="store_true")
    args = a.parse_args()
    if args.graphs:
        return graphs()
    data = build()
    text = json.dumps(data, indent=1, ensure_ascii=False) + "\n"
    if args.write:
        with open(VECTORS, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        print(f"{VECTORS}: {len(data['cases'])} cases")
        return 0
    if args.report:
        want = {(c["doc"], c["expr"]): c["expected"] for c in data["cases"]}
        n = bad = 0
        for line in open(args.report, encoding="utf-8"):
            j = json.loads(line)
            if j.get("op") != "xpath":
                continue
            n += 1
            got = json.loads(j["result"])
            exp = want.get((j["doc"], j["expr"]))
            if exp is None or ("error" in exp) != ("error" in got) or \
                    ("error" in exp and exp["error"] != got["error"]) or ("error" not in exp and exp != got):
                bad += 1
                print("differs:", j["doc"], j["expr"], json.dumps(got)[:200], "| oracle", json.dumps(exp)[:200])
        print(f"xpath lines: {n}, {bad} different")
        return 1 if bad or n != len(want) else 0
    now = open(VECTORS, encoding="utf-8").read() if os.path.exists(VECTORS) else ""
    if now != text and (not now or json.loads(now) != json.loads(text)):
        print(f"{VECTORS} isn't what the oracle writes (run --write)")
        return 1
    print(f"{VECTORS}: {len(data['cases'])} cases, as the oracle writes them")
    return 0


if __name__ == "__main__":
    sys.exit(main())

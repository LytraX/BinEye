#!/usr/bin/env python3
"""The W3C XML Conformance Test Suite's cases for Parse XML (task 125): which run, which are skipped
and why. Python's standard library only; the suite is data (no code of it runs).

    python -I scripts/bitsmixer/xml-suite.py --select <xmlconf dir> --out src-shared/xml/xmlconf
        Reads the suite's catalogs, picks the cases (below), and copies them (their input, their
        canonical output) and cases.json into --out.
    python -I scripts/bitsmixer/xml-suite.py --report <report.jsonl>
        Checks the runner's `xml-suite` lines in Python: each valid case's canonical form made
        again from expat's events equals the suite's output; each not-well-formed case is refused
        by the engine (and by expat, where expat and the spec agree: the differences are listed).

The cases: XML 1.0 (fifth edition) and Namespaces 1.0, non-validating, TYPE valid and not-wf.
Skipped, each with its reason:
  - XML 1.1, Namespaces 1.1 (out of scope);
  - an EDITION list without 5 (a rule the fifth edition changed);
  - ENTITIES other than none (needs an external entity or the external DTD, never read);
  - a valid case that references an entity its DTD declares (BitsMixer expands no DTD entity);
  - a valid case that isn't namespace-well-formed (NAMESPACE="no": Parse XML is namespace-aware);
  - a valid case in another encoding than UTF-8 or UTF-16 (Decode text first);
  - a valid case whose canonical output is the second form (it writes the DTD's notations);
  - a not-well-formed case of UTF-8 bytes that declare another encoding: Parse XML reads UTF-8
    bytes as UTF-8 whatever the declaration says, since text from Decode text keeps its old
    declaration and the engine can't tell a text wire from the same bytes (xml_index.h).
"""
import argparse
import json
import os
import re
import shutil
import sys
import xml.parsers.expat as expat

CATALOGS = [
    ("xmltest/", "xmltest/xmltest.xml"),
    ("japanese/", "japanese/japanese.xml"),
    ("sun/", "sun/sun-valid.xml"),
    ("sun/", "sun/sun-not-wf.xml"),
    ("oasis/", "oasis/oasis.xml"),
    ("ibm/", "ibm/ibm_oasis_not-wf.xml"),
    ("ibm/", "ibm/ibm_oasis_valid.xml"),
    ("ibm/xml-1.1/", "ibm/xml-1.1/ibm_not-wf.xml"),
    ("ibm/xml-1.1/", "ibm/xml-1.1/ibm_valid.xml"),
    ("eduni/errata-2e/", "eduni/errata-2e/errata2e.xml"),
    ("eduni/xml-1.1/", "eduni/xml-1.1/xml11.xml"),
    ("eduni/namespaces/1.0/", "eduni/namespaces/1.0/rmt-ns10.xml"),
    ("eduni/namespaces/1.1/", "eduni/namespaces/1.1/rmt-ns11.xml"),
    ("eduni/errata-3e/", "eduni/errata-3e/errata3e.xml"),
    ("eduni/namespaces/errata-1e/", "eduni/namespaces/errata-1e/errata1e.xml"),
    ("eduni/errata-4e/", "eduni/errata-4e/errata4e.xml"),
    ("eduni/misc/", "eduni/misc/ht-bh.xml"),
]

ATTR = re.compile(r"""([A-Za-z_:][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')""")


def tests(root):
    for base, cat in CATALOGS:
        text = open(os.path.join(root, cat), encoding="utf-8", errors="replace").read()
        text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
        for m in re.finditer(r"<TEST\s([^>]*)>", text):
            a = {k: (v1 if v1 is not None and v1 != "" else v2) for k, v1, v2 in ATTR.findall(m.group(1))}
            a["base"] = base
            yield a


def utf8_text(data):
    """The document's text if it's UTF-8 or UTF-16 with a BOM (what Parse XML reads), else None"""
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        try:
            return data.decode("utf-16")
        except UnicodeDecodeError:
            return None
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None


def declares_other(data):
    """UTF-8 bytes with no BOM whose XML declaration names another encoding"""
    if data[:3] == b"\xef\xbb\xbf" or data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return False
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    m = re.match(r"""<\?xml\s[^?]*encoding\s*=\s*["']([^"']*)["']""", text)
    if not m or m.group(1).lower() in ("utf-8", "utf8"):
        return False
    # A name that isn't one ([81] EncName) is an error of its own
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9._-]*", m.group(1)):
        return False
    # Only when the encoding is the document's one problem: expat reads it once the name is UTF-8
    fixed = (text[: m.start(1)] + "UTF-8" + text[m.end(1):]).encode("utf-8")
    try:
        p = expat.ParserCreate()
        p.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
        p.Parse(fixed, True)
        return True
    except expat.ExpatError:
        return False


def uses_dtd_entity(data):
    """Whether the document references a general entity its DTD declares (expat's events)"""
    declared = set()
    p = expat.ParserCreate()
    p.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)

    def decl(name, is_pe, value, base, system, public, notation):
        if not is_pe:
            declared.add(name)

    p.EntityDeclHandler = decl
    try:
        p.Parse(data, True)
    except expat.ExpatError:
        pass
    declared -= {"lt", "gt", "amp", "apos", "quot"}
    if not declared:
        return False
    text = utf8_text(data) or data.decode("latin-1")
    # After the doctype, and in ATTLIST defaults
    end = text.find("]>")
    rest = text[end:] if end >= 0 else text
    atts = " ".join(re.findall(r"<!ATTLIST[^>]*>", text))
    for n in declared:
        ref = "&" + n + ";"
        if ref in rest or ref in atts:
            return True
    return False


def select(root, out):
    cases = []
    counts = {}
    for t in tests(root):
        kind = t.get("TYPE")
        if kind not in ("valid", "not-wf"):
            continue
        rec = t.get("RECOMMENDATION", "XML1.0")
        uri = t["base"] + t["URI"]
        c = {"id": t["ID"], "type": kind, "uri": uri}
        if t.get("OUTPUT"):
            c["output"] = t["base"] + t["OUTPUT"]
        skip = None
        if t.get("VERSION") == "1.1" or rec in ("XML1.1", "NS1.1"):
            skip = "XML 1.1 (out of scope)"
        elif t.get("EDITION") and "5" not in t["EDITION"].split():
            skip = "an earlier edition's rule (EDITION " + t["EDITION"] + ")"
        elif t.get("ENTITIES", "none") != "none":
            skip = "external entities (ENTITIES " + t["ENTITIES"] + "): never read"
        elif kind == "not-wf" and declares_other(open(os.path.join(root, uri), "rb").read()):
            skip = ("UTF-8 bytes that declare another encoding: read as UTF-8 by design (text from "
                    "Decode text keeps its old declaration)")
        elif kind == "valid":
            data = open(os.path.join(root, uri), "rb").read()
            if utf8_text(data) is None:
                skip = "another encoding: Decode text first"
            elif t.get("NAMESPACE") == "no":
                skip = "not namespace-well-formed (NAMESPACE no): Parse XML is namespace-aware"
            elif uses_dtd_entity(data):
                skip = "DTD entity expansion: BitsMixer expands no DTD entity"
            elif c.get("output"):
                o = open(os.path.join(root, c["output"]), "rb").read()
                if o.startswith(b"<!DOCTYPE"):
                    skip = "the second canonical form (the DTD's notations)"
        if skip:
            c["skip"] = skip
        counts[skip or "run " + kind] = counts.get(skip or "run " + kind, 0) + 1
        cases.append(c)
    # The files of the cases that run, with their outputs
    if os.path.isdir(out):
        for d in os.listdir(out):
            if d not in ("LICENSE.md", "SOURCE.md"):
                p = os.path.join(out, d)
                shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
    os.makedirs(out, exist_ok=True)
    size = 0
    for c in cases:
        if "skip" in c:
            continue
        for k in ("uri", "output"):
            if k in c:
                src = os.path.join(root, c[k])
                dst = os.path.join(out, c[k])
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copyfile(src, dst)
                size += os.path.getsize(dst)
    with open(os.path.join(out, "cases.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump({"source": "W3C XML Conformance Test Suite 20130923 (xmlts20130923.tar.gz)",
                   "cases": cases}, f, indent=1, ensure_ascii=False)
        f.write("\n")
    for k in sorted(counts):
        print(f"{counts[k]:5}  {k}")
    print(f"files: {size} bytes")


# ---- the canonical form, from expat's events ----------------------------------------------------

def canonical_text(s):
    return (s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
            .replace("\t", "&#9;").replace("\n", "&#10;").replace("\r", "&#13;"))


def expat_canonical(data):
    """James Clark's canonical form (the suite's out/ files): no declaration, no doctype, no
    comment; attributes sorted; every character escaped as the suite does"""
    out = []
    p = expat.ParserCreate()
    p.ordered_attributes = True
    p.specified_attributes = False
    p.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)

    def start(name, attrs):
        pairs = sorted(zip(attrs[0::2], attrs[1::2]))
        out.append("<" + name + "".join(f' {k}="{canonical_text(v)}"' for k, v in pairs) + ">")

    p.StartElementHandler = start
    p.EndElementHandler = lambda name: out.append("</" + name + ">")
    p.CharacterDataHandler = lambda d: out.append(canonical_text(d))
    p.ProcessingInstructionHandler = lambda t, d: out.append(f"<?{t} {d}?>")
    p.Parse(data, True)
    return "".join(out)


def report(path, suite):
    cases = {c["uri"]: c for c in json.load(open(os.path.join(suite, "cases.json"), encoding="utf-8"))["cases"]}
    lines = [json.loads(l) for l in open(path, encoding="utf-8") if '"xml-suite"' in l]
    bad = 0
    expat_diff = []
    n = {"valid": 0, "not-wf": 0}
    for l in lines:
        c = cases[l["file"]]
        n[c["type"]] += 1
        data = open(os.path.join(suite, c["uri"]), "rb").read()
        if c["type"] == "valid":
            want = open(os.path.join(suite, c["output"]), "rb").read().decode("utf-8") if "output" in c else None
            if l["result"].startswith("error"):
                print("refused, valid:", c["id"], l["result"][:160])
                bad += 1
                continue
            if want is not None and l["result"] != want:
                print("differs from the suite's output:", c["id"])
                bad += 1
            try:
                mine = expat_canonical(data)
                if want is not None and mine != want:
                    expat_diff.append((c["id"], "expat's canonical form differs from the suite's"))
            except expat.ExpatError as e:
                expat_diff.append((c["id"], "expat refuses a valid case: " + str(e)))
        else:
            if not l["result"].startswith("error"):
                print("accepted, not well-formed:", c["id"])
                bad += 1
            # Refused by expat as it is, or with its namespace processing on (Namespaces 1.0)
            try:
                expat_canonical(data)
                q = expat.ParserCreate(namespace_separator=" ")
                q.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)
                q.Parse(data, True)
                expat_diff.append((c["id"], "expat accepts a not-well-formed case"))
            except expat.ExpatError:
                pass
    print(f"xml-suite lines: {len(lines)} ({n['valid']} valid, {n['not-wf']} not well-formed); "
          f"{bad} wrong")
    print(f"expat and the suite differ on {len(expat_diff)} cases (the spec wins):")
    groups = {}
    for i, why in expat_diff:
        groups.setdefault(why.split(":")[0], []).append(i)
    for why, ids in groups.items():
        print(f"  {why}: {len(ids)}: {', '.join(ids)}")
    return 1 if bad else 0


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--select")
    a.add_argument("--out", default="src-shared/xml/xmlconf")
    a.add_argument("--report")
    a.add_argument("--suite", default="src-shared/xml/xmlconf")
    args = a.parse_args()
    if args.select:
        select(args.select, args.out)
        return 0
    if args.report:
        return report(args.report, args.suite)
    a.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Reproduce the UUID vectors and scenarios with Python 3.11's standard library."""

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import uuid


ROOT = Path(__file__).resolve().parents[2] / "src-shared" / "ops"
SOURCE = "scripts/bitsmixer/uuid-oracle.py"
MAKE = "generate.uuid.make"
READ = "analyse.uuid.read"
NOW = "date.clock.now"
PIN = "record.path.text"
HEX = "encode.hex.encode"
DECODE = "text.encoding.decode"
ENCODE = "text.encoding.encode"
SEED = bytes(range(16)).hex()
CLOCK = "2022-02-22T14:22:22-05:00"
UTC = "2022-02-22T19:22:22Z"
REGISTRY = uuid.UUID("{FDD39AD0-238F-46AF-ADB4-6C85480369C7}")
NAME = "www.example.com"
GREGORIAN = datetime(1582, 10, 15, tzinfo=timezone.utc)
UNIX = datetime(1970, 1, 1, tzinfo=timezone.utc)
LOW62 = (1 << 62) - 1

# RFC 9562 Appendix A.1–A.6 and Appendix B.1–B.2. The Nil and Max definitions are in §5.9–5.10.
RFC = [
    ("A.1", "c232ab00-9414-11ec-b3c8-9f6bdeced846"),
    ("A.2", "5df41881-3aed-3515-88a7-2f4a814cf09e"),
    ("A.3", "919108f7-52d1-4320-9bac-f847db4148a8"),
    ("A.4", "2ed6657d-e927-568b-95e1-2665a8aea6a2"),
    ("A.5", "1ec9414c-232a-6b00-b3c8-9f6bdeced846"),
    ("A.6", "017f22e2-79b0-7cc3-98c4-dc0c0c07398f"),
    ("B.1", "2489e9ad-2ee2-8e00-8ec9-32d5f69181c0"),
    ("B.2", "5c146b14-3c52-8afd-938a-375d0df1fbf6"),
    ("5.9", "00000000-0000-0000-0000-000000000000"),
    ("5.10", "ffffffff-ffff-ffff-ffff-ffffffffffff"),
]

# The engine's Hash BLAKE3 fixture uses the same unkeyed XOF as UUID generation.
XOF = ROOT / "hash/blake3/vectors/uuid-seed.json"


def stream():
    published_path = XOF.with_name("test-vectors.json")
    upstream = next(
        case for case in json.loads(published_path.read_bytes())["cases"]
        if case["name"] == "hash, 8 bytes, 131 out"
    )
    assert upstream["in"]["in"]["hex"] == SEED[:16]
    assert upstream["out"]["out"]["hex"].startswith("2351207d04fc16ade43ccab08600939c7c")
    fixture, = json.loads(XOF.read_bytes())["cases"]
    assert fixture["in"]["in"]["hex"] == SEED
    raw = bytes.fromhex(fixture["out"]["out"]["hex"])
    assert len(raw) == fixture["params"]["length"] == 128
    return raw


def v1(ticks, seq, node):
    return uuid.UUID(fields=(ticks & 0xFFFFFFFF, (ticks >> 32) & 0xFFFF, ticks >> 48,
                             seq >> 8, seq & 0xFF, node), version=1)


def v6(ticks, seq, node):
    return uuid.UUID(int=((ticks >> 12) << 80) | (6 << 76) | ((ticks & 0xFFF) << 64)
                     | (2 << 62) | (seq << 48) | node)


def v7(ms, random):
    return uuid.UUID(int=(ms << 80) | (7 << 76) | ((random >> 62) << 64)
                     | (2 << 62) | (random & LOW62))


def payload(u, time=False):
    high = 0 if time else (u.int >> 80) << 12
    return ((high | ((u.int >> 64) & 0xFFF)) << 62) | (u.int & LOW62)


def at(value, epoch, units):
    seconds, fraction = divmod(value, units)
    stamp = (epoch + timedelta(seconds=seconds)).isoformat()[:-6]
    suffix = f".{fraction:0{len(str(units)) - 1}d}".rstrip("0") if fraction else ""
    return stamp + suffix + "Z"


def analyse(raw, microsoft=False):
    parsed = uuid.UUID(raw.strip().lower())
    u = uuid.UUID(bytes_le=parsed.bytes) if microsoft else parsed
    kind = {uuid.RESERVED_NCS: "NCS", uuid.RFC_4122: "RFC 9562",
            uuid.RESERVED_MICROSOFT: "Microsoft", uuid.RESERVED_FUTURE: "reserved"}[u.variant]
    version = "Nil" if u.int == 0 else "Max" if u.int == (1 << 128) - 1 else u.version
    fields = {"canonical": str(u), "variant": kind, "bytes": u.hex, "version": version}
    if version in (1, 6):
        ticks = u.time if version == 1 else (u.int >> 80) << 12 | ((u.int >> 64) & 0xFFF)
        node = u.node.to_bytes(6, "big")
        fields.update(time=at(ticks, GREGORIAN, 10_000_000), clockSequence=u.clock_seq,
                      node=node.hex(":"), randomNode=bool(node[0] & 1))
    elif version in (3, 5):
        fields.update(hash="MD5" if version == 3 else "SHA-1",
                      name="The name cannot be recovered from the UUID")
    elif version == 4:
        fields["randomBits"] = f"{payload(u):031x}"
    elif version == 7:
        fields.update(time=at(u.int >> 80, UNIX, 1_000), randomBits=f"{payload(u, True):019x}")
    elif version == 8:
        fields["customBits"] = f"{payload(u):031x}"
    return fields


def tree(fields):
    return {"tree": {"object": [[k, {"number": str(v)} if type(v) is int else v]
                                for k, v in fields.items()]}}


def text(value):
    return {"text": value}


def accepted(name, out, params=None, inputs=None):
    return dict(name=name, params=params or {}, **{"in": inputs or {}}, out={"out": out})


def refused(name, op, key, *, params=None, raw=None, values=None):
    error = {"key": f"{op}.errors.{key}"}
    if values:
        error["values"] = values
    return dict(name=name, params=params or {}, **{"in": {"in": text(raw)} if raw is not None else {}},
                error=error)


def verify_rfc():
    for (section, canonical), expected in zip(RFC, [
        v1(0x1EC9414C232AB00, 0x33C8, 0x9F6BDECED846),
        uuid.uuid3(uuid.NAMESPACE_DNS, NAME),
        uuid.UUID(hex="919108f752d133205bacf847db4148a8", version=4),
        uuid.uuid5(uuid.NAMESPACE_DNS, NAME),
        v6(0x1EC9414C232AB00, 0x33C8, 0x9F6BDECED846),
        v7(0x017F22E279B0, (0xCC3 << 62) | 0x18C4DC0C0C07398F),
        uuid.UUID(int=(0x2489E9AD2EE2 << 80) | (8 << 76) | (0xE00 << 64)
                      | (2 << 62) | 0x0EC932D5F69181C0),
        uuid.UUID(int=(0x5C146B143C52 << 80) | (8 << 76) | (0xAFD << 64)
                      | (2 << 62) | 0x138A375D0DF1FBF6),
        uuid.UUID(int=0), uuid.UUID(int=(1 << 128) - 1),
    ]):
        assert str(expected) == canonical, section


def generation(xof):
    seq = int.from_bytes(xof[:2], "big") & 0x3FFF
    node = int.from_bytes(xof[2:8], "big") | (1 << 40)
    ticks = uuid.UUID(RFC[0][1]).time
    window = 0x017F22E279B0
    random = payload(uuid.UUID(bytes=xof[:16]), True)
    cases = []

    def add(title, value, **params):
        cases.append(accepted(title, text(str(value)), params))

    def fail(name, key, **params):
        cases.append(refused(name, MAKE, key, params=params))

    for version, constructor in ((1, v1), (6, v6)):
        add(f"Version {version} steps in 100 ns ticks at the RFC instant",
            "\n".join(str(constructor(ticks + i, seq, node)) for i in range(3)),
            version=f"v{version}", seed=SEED, time=CLOCK, count=3)
        last_tick = (1 << 60) - 1
        last_time = at(last_tick, GREGORIAN, 10_000_000)
        add(f"Version {version} at its last tick", constructor(last_tick, seq, node),
            version=f"v{version}", seed=SEED, time=last_time)
        fail(f"Version {version} count exceeds the timestamp field", "timeRange",
             version=f"v{version}", seed=SEED, time=last_time, count=2)
    for version, section, constructor in (("v3", "A.2", uuid.uuid3), ("v5", "A.4", uuid.uuid5)):
        add(f"RFC 9562 {section} DNS name", constructor(uuid.NAMESPACE_DNS, NAME),
            version=version, name={"text": NAME})
        for label, ns in [("URL", uuid.NAMESPACE_URL), ("OID", uuid.NAMESPACE_OID),
                          ("X.500", uuid.NAMESPACE_X500), (str(REGISTRY), REGISTRY)]:
            add(f"{version} namespace {label}", constructor(ns, "café"), version=version,
                namespaceId=label, name={"text": "café"})
    raw_name = bytes.fromhex("ff002e")
    add("A name can contain arbitrary bytes",
        uuid.UUID(bytes=hashlib.sha1(REGISTRY.bytes + raw_name).digest()[:16], version=5),
        version="v5", namespaceId=str(REGISTRY), name={"hex": raw_name.hex()})
    first4 = uuid.UUID(bytes=xof[:16], version=4)
    for form, spelling in (("canonical", str(first4)), ("uppercase", str(first4).upper()),
                           ("braced", "{" + str(first4) + "}"), ("urn", first4.urn), ("hex", first4.hex)):
        add(f"Version 4 in {form} form", spelling, form=form, seed=SEED.upper())
    # Eight UUIDs traverse two XOF output blocks. Python 3.11 only sets version bits for 1–5.
    for version in (4, 8):
        blocks = [uuid.UUID(bytes=xof[i:i + 16], version=4) for i in range(0, len(xof), 16)]
        if version == 8:
            blocks = [uuid.UUID(int=u.int ^ (12 << 76)) for u in blocks]
        add(f"Version {version} traverses two XOF blocks", "\n".join(map(str, blocks)),
            version=f"v{version}", count=len(blocks), seed=SEED)
    batch = [str(v7(window, random + i)) for i in range(1000)]
    assert all(a < b for a, b in zip(batch, batch[1:]))
    assert {uuid.UUID(item).int >> 80 for item in batch} == {window}
    digest = hashlib.sha256("\n".join(batch).encode()).hexdigest()
    cases.append(accepted("One thousand strictly increasing UUIDs in one millisecond",
                          {"sha256": digest}, dict(version="v7", seed=SEED, time=CLOCK, count=1000)))
    add("First UUID in the RFC millisecond", v7(window, random), version="v7", seed=SEED, time=CLOCK)
    add("Nil has all bits clear", RFC[-2][1], version="nil")
    add("Max has all bits set", RFC[-1][1], version="max")
    length_limit = "\n".join(["urn:uuid:" + RFC[-1][1]] * 100_000)
    cases.append(accepted("One hundred thousand URNs fit the output budget",
                          {"sha256": hashlib.sha256(length_limit.encode()).hexdigest()},
                          dict(version="max", count=100_000, form="urn")))

    fail("The default seed is empty", "emptySeed")
    fail("A short seed is refused", "seedLength", seed="00")
    fail("A seed is hexadecimal", "seedCharacter", seed="g" + SEED[1:])
    fail("A time-based UUID needs a time", "emptyTime", version="v7", seed=SEED)
    fail("A civil time lacks the required offset", "timeOffset", version="v1", time=UTC[:-1], seed=SEED)
    fail("Gregorian timestamps require 100 ns alignment", "timePrecision",
         version="v6", time="2022-02-22T19:22:22.000000001Z", seed=SEED)
    fail("UNIX timestamps require millisecond alignment", "v7Precision",
         version="v7", time="2022-02-22T19:22:22.0001Z", seed=SEED)
    fail("Subnanosecond input exceeds the UUID field resolution", "v7Precision",
         version="v7", time="2022-02-22T19:22:22.0000000001Z", seed=SEED)
    fail("A date before the Gregorian epoch is refused", "timeRange",
         version="v1", time="1582-10-14T23:59:59.9999999Z", seed=SEED)
    fail("A date before the UNIX epoch is refused", "timeRange",
         version="v7", time="1969-12-31T23:59:59.999Z", seed=SEED)
    fail("A date after the unsigned millisecond field is refused", "timeRange",
         version="v7", time="+011000-01-01T00:00:00Z", seed=SEED)
    fail("Malformed date text is refused", "wire", version="v7", time="yesterday", seed=SEED)
    fail("A date outside the civil calendar range is refused", "range",
         version="v7", time="+300000000001-01-01T00:00:00Z", seed=SEED)
    cases.append(refused("An out-of-range calendar field is named", MAKE, "field",
                         params={"version": "v7", "seed": SEED, "time": "2022-13-01T00:00:00Z"},
                         values={"detail": "month"}))
    fail("A leap second is refused", "leapSecond", version="v7",
         time="2016-12-31T23:59:60Z", seed=SEED)
    fail("An unknown namespace is refused", "namespaceInvalid", version="v3", namespaceId="IP")
    for count in (0, 100_001):
        cases.append(refused(f"Count {count} is out of range", "engine", "paramRange",
                             params={"count": count}, values={"name": "count", "min": "1", "max": "100000"}))
    return cases


def analysis():
    cases = []
    for section, raw in RFC:
        cases.append(accepted(f"RFC 9562 {section}", tree(analyse(raw)), inputs={"in": text(raw.upper())}))
    u = uuid.UUID(RFC[5][1])
    for name, raw in [("Braced", "{" + str(u) + "}"), ("URN", u.urn.upper()),
                      ("Compact", u.hex.upper()), ("Final CRLF", str(u) + "\r\n")]:
        cases.append(accepted(name, tree(analyse(raw)), inputs={"in": text(raw)}))
    little = REGISTRY.bytes_le.hex()
    cases.append(accepted("Windows registry FolderDescriptions Personal GUID", tree(analyse(little, True)),
                          {"byteOrder": "microsoft"}, {"in": text(little)}))
    for name, raw in [("NCS", "00000000-0000-1000-0000-000000000001"),
                      ("Microsoft", "00000000-0000-4000-c000-000000000001"),
                      ("Reserved", "00000000-0000-8000-e000-000000000001"),
                      ("DCE Security version", "00000000-0000-2000-8000-000000000001"),
                      ("100 ns in Gregorian time", "00000001-0000-1000-8000-000000000001")]:
        cases.append(accepted(name, tree(analyse(raw)), inputs={"in": text(raw)}))
    for name, raw, key in [
        ("Short UUID", "0123", "length"), ("Non-hex character", u.hex[:-1] + "g", "character"),
        ("Misplaced dash", "-0" + str(u)[2:], "character"), ("Missing closing brace", "{" + str(u), "brace"),
        ("Missing opening brace", str(u) + "}", "brace"), ("Two line breaks", str(u) + "\n\n", "length"),
    ]:
        cases.append(refused(name, READ, key, raw=raw))
    return cases


def op(id_, **params):
    version = {PIN: 7, DECODE: 3, ENCODE: 2}.get(id_, 1)
    return dict(type="op", op=id_, opVersion=version, **({"params": params} if params else {}))


def input_(**value):
    return dict(type="input", value=value)


def graph(nodes, *wires):
    return dict(nodes=nodes, wires=[{"from": src, "to": dst} for src, dst in wires])


def step(name, node, value):
    return dict(name=name, request={"node": node}, expect={"outcome": "value", "out": text(value)})


def example(id_, graph_, steps):
    return dict(id=id_, source=SOURCE, graph=graph_, steps=steps)


def scenarios(xof):
    time_uuid = str(v7(0x017F22E279B0, payload(uuid.UUID(bytes=xof[:16]), True)))
    timed = graph({
        "now": op(NOW, time=UTC), "make": op(MAKE, version="v7", seed=SEED),
        "analyse": op(READ), "time": op(PIN, path="$.time"),
    }, ("now.out", "make.time"), ("make.out", "analyse.in"), ("analyse.out", "time.in"))
    timed_steps = [step("Now supplies the stored instant", "now", UTC),
                   step("Generate uses the wired instant", "make", time_uuid),
                   step("Read the same instant from the record", "time", UTC)]
    guid = graph({
        "bytes": input_(hex=REGISTRY.bytes_le.hex()), "hex": op(HEX), "text": op(DECODE),
        "analyse": op(READ, byteOrder="microsoft"), "canonical": op(PIN, path="$.canonical"),
    }, ("bytes.out", "hex.in"), ("hex.out", "text.in"), ("text.out", "analyse.in"),
        ("analyse.out", "canonical.in"))
    guid_steps = [step("Show the registry byte order as hex", "text", REGISTRY.bytes_le.hex()),
                  step("Recover the canonical GUID", "canonical", str(REGISTRY))]
    named = graph({"name": input_(text=NAME, valueType="text"), "encode": op(ENCODE),
                   "make": op(MAKE, version="v5")}, ("name.out", "encode.in"), ("encode.out", "make.name"))
    seeded = graph({"make": op(MAKE, seed=SEED, count=2)})
    rfc = graph({"uuid": input_(text=RFC[5][1], valueType="text"), "analyse": op(READ),
                 "time": op(PIN, path="$.time"), "bits": op(PIN, path="$.randomBits")},
                ("uuid.out", "analyse.in"), ("analyse.out", "time.in"), ("analyse.out", "bits.in"))
    return {
        "graphs/uuid-now.json": dict(source=SOURCE, graph=timed, steps=timed_steps),
        "graphs/uuid-registry.json": dict(source=SOURCE, graph=guid, steps=guid_steps),
        "generate/uuid/examples.json": {"$schema": "../../examples.schema.json", "examples": [
            example("dns-name", named, [step("Hash the DNS name", "make", RFC[3][1])]),
            example("seeded", seeded, [step("Read two UUIDs from the XOF", "make", "\n".join(
                str(uuid.UUID(bytes=xof[i:i + 16], version=4)) for i in (0, 16)))]),
        ]},
        "analyse/uuid/examples.json": {"$schema": "../../examples.schema.json", "examples": [
            example("version-seven", rfc, [step("Read the instant in UTC", "time", UTC),
                step("Read the 74 random bits", "bits", analyse(RFC[5][1])["randomBits"])]),
            example("guid-byte-order", guid, guid_steps),
        ]},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    args = parser.parse_args()
    verify_rfc()
    xof = stream()
    generate, read = generation(xof), analysis()
    docs = scenarios(xof)
    for kind, cases in (("generate", generate), ("analyse", read)):
        docs[f"{kind}/uuid/vectors/uuid.json"] = {
            "source": f"RFC 9562 and the standard-library reference in {SOURCE}",
            "made": f"python -I -B {SOURCE} --write",
            "cases": cases,
        }
    for name, want in docs.items():
        path = ROOT / name
        if args.write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(want, ensure_ascii=False, indent=2) + "\n",
                            encoding="utf-8", newline="\n")
        else:
            assert json.loads(path.read_bytes()) == want, name
    print(f"{len(generate)} Generate and {len(read)} Analyse vectors, 4 examples, 2 graph scenarios")
    print("RFC 9562 field layouts, published BLAKE3 XOF prefix, and 1,000 monotonic UUIDs checked")


if __name__ == "__main__":
    main()

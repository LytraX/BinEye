#!/usr/bin/env python3
"""Write the passwords' vectors, and the node's and its examples, from the steps in ENGINE.md ("Passwords").

Nothing is read from either implementation. The characters and sets are written here again, and compared with
src-shared/password/rules.json; the words are data.

    python -I -B scripts/bitsmixer/password-oracle.py [--check]
    python -I -B scripts/bitsmixer/password-oracle.py --draws <file> [--options <json>] [--biased]
"""

import argparse
import collections
import importlib.util
import itertools
import json
import math
from pathlib import Path
import random
import struct
import sys

REPO = Path(__file__).resolve().parents[2]
SHARED = REPO / "src-shared/password"
SOURCE = ("scripts/bitsmixer/password-oracle.py: the draw as ENGINE.md, \"Passwords\", says it, in Python's own "
          "integers")
LOWER = "abcdefghijklmnopqrstuvwxyz"
SETS = {"everywhere": "-._~", "url": "-._~", "shell": "+-.:@]_~", "file": "!#$%&'()+,-.;=@[]^_`{}~",
        "all": "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"}
DEFAULTS = {"of": "characters", "length": 20, "lower": True, "upper": True, "digits": True, "symbols": True,
            "symbolSet": "everywhere", "ownSymbols": "", "oneOfEach": True, "noLookAlikes": True, "leaveOut": "",
            "letterFirst": False, "groups": False, "groupSize": 4, "groupSeparator": "-", "words": 7,
            "wordSeparator": "-", "capitals": False, "addDigit": False}
RULES = json.loads((SHARED / "rules.json").read_text(encoding="utf-8"))
assert RULES["defaults"] == DEFAULTS and RULES["symbols"] == SETS
assert RULES["characters"] == {"lower": LOWER, "upper": LOWER.upper(), "digits": "0123456789"}
assert RULES["lookAlikes"] == "0Oo1lI|" and RULES["safe"] == ["everywhere", "url", "shell", "file"]
WORDS = (SHARED / "words.txt").read_text(encoding="ascii").split("\n")[:-1]
assert len(set(WORDS)) == len(WORDS) == 2048 and WORDS == sorted(WORDS)


class Refused(Exception):
    def __init__(self, key, **values):
        self.key, self.values = key, values


# ---- the rules -------------------------------------------------------------------------------------

def separator_checked(text):
    if len(text) > 16 or any(not " " <= c <= "~" for c in text):
        raise Refused("separatorInvalid", most="16")


def kinds_of(o):
    kinds = {}
    left_out = set(o["leaveOut"]) | (set("0Oo1lI|") if o["noLookAlikes"] else set())
    sources = {"lower": LOWER, "upper": LOWER.upper(), "digits": "0123456789", "symbols": None}
    for kind, source in sources.items():
        if not o[kind]:
            continue
        if kind == "symbols":
            source = SETS.get(o["symbolSet"])
            if source is None:
                source = "".join(dict.fromkeys(o["ownSymbols"]))
                if not source:
                    raise Refused("ownEmpty")
                strange = [c for c in source if c not in SETS["all"]]
                if strange:
                    raise Refused("ownInvalid", character=strange[0])
        kinds[kind] = [c for c in source if c not in left_out]
        if not kinds[kind]:
            raise Refused("kindEmpty", kind=kind)
    if not kinds:
        raise Refused("noCharacters")
    return kinds


def place_kinds(o, kinds, place, length):
    """The kinds that a place takes, in their order"""
    if place == 0 and o["letterFirst"]:
        return [k for k in kinds if k in ("lower", "upper")]
    is_end = place in (0, length - 1)
    if is_end and "symbols" in kinds and len(kinds) > 1 and o["symbolSet"] in RULES["safe"]:
        return [k for k in kinds if k != "symbols"]
    return list(kinds)


def how_many(o, kinds, length):
    """Counted from the first place on by which kinds are in it, not as a sum with signs"""
    counts = collections.Counter({frozenset(): 1})
    for place in range(length):
        after = collections.Counter()
        for has, n in counts.items():
            for kind in place_kinds(o, kinds, place, length):
                after[has | {kind}] += n * len(kinds[kind])
        counts = after
    return counts[frozenset(kinds)] if o["oneOfEach"] else sum(counts.values())


class Generator:
    def __init__(self, options):
        o = self.o = {**DEFAULTS, **options}
        if o["of"] == "words":
            separator_checked(o["wordSeparator"])
            if any(c.isalpha() for c in o["wordSeparator"]):
                raise Refused("separatorLetters")
            if not o["wordSeparator"] and not o["capitals"]:
                raise Refused("separatorNeeded")
            self.count = 2048 ** o["words"] * (10 if o["addDigit"] else 1)
            return
        self.kinds = kinds_of(o)
        if o["letterFirst"] and not {"lower", "upper"} & set(self.kinds):
            raise Refused("noLetters")
        if o["groups"]:
            separator_checked(o["groupSeparator"])
        length = o["length"]
        self.count = how_many(o, self.kinds, length)
        if not self.count:
            least = next(n for n in itertools.count(length) if how_many(o, self.kinds, n))
            raise Refused("tooShort", length=str(length), least=str(least))
        self.places = [[(c, k) for k in place_kinds(o, self.kinds, p, length) for c in self.kinds[k]]
                       for p in range(length)]

    def strength(self):
        return self.count.bit_length() - 1

    def make(self, choice):
        o = self.o
        if o["of"] == "words":
            words = [WORDS[choice(2048)] for _ in range(o["words"])]
            if o["capitals"]:
                words = [w.capitalize() for w in words]
            return o["wordSeparator"].join(words) + (str(choice(10)) if o["addDigit"] else "")
        while True:
            drawn = [taken[choice(len(taken))] for taken in self.places]
            if not o["oneOfEach"] or {kind for _, kind in drawn} == set(self.kinds):
                break
        text = "".join(c for c, _ in drawn)
        if o["groups"]:
            size = o["groupSize"]
            text = o["groupSeparator"].join(text[i:i + size] for i in range(0, len(text), size))
        return text


# ---- the bytes -------------------------------------------------------------------------------------

def blake3_of_uuid_oracle():
    """Its BLAKE3 of one block, which that script holds against the published vectors"""
    spec = importlib.util.spec_from_file_location("uuid_oracle", REPO / "scripts/bitsmixer/uuid-oracle.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.stream()
    return module


B3 = blake3_of_uuid_oracle()
CONTEXT = b"BinEye 2027-01-02 Generate password"
DERIVED = struct.unpack("<8I", B3.blake3_xof(CONTEXT, 32, flags=B3.DERIVE_CONTEXT))


def choice_of(data):
    """choice(n) from bytes in order"""
    at = iter(data)

    def choice(n):
        if n == 1:
            return 0
        bits = (n - 1).bit_length()
        while True:
            value = next(at)
            if bits > 8:
                value = value * 256 + next(at)
            value %= 1 << bits
            if value < n:
                return value
    return choice


def of_seed(generator, seed, number):
    material = bytes.fromhex(seed) + struct.pack("<Q", number)
    data = B3.blake3_xof(material, 1 << 14, DERIVED, B3.DERIVE_MATERIAL)
    return generator.make(choice_of(data))


# ---- the shared vectors ------------------------------------------------------------------------------

def scripted(gives):
    """A source that gives these, and what it was asked"""
    asked, left = [], list(gives)

    def choice(n):
        value = left.pop(0)
        assert 0 <= value < n
        asked.append([n, value])
        return value
    return choice, asked


def as_text(choices):
    """Each as what it's between and what it gives"""
    return " ".join(f"{n}:{value}" for n, value in choices)


def by_hand(name, options, asks, password, strength):
    """Each of `asks`, [n, what it gives], and the rest are worked out on paper: this script has to agree"""
    generator = Generator(options)
    choice, asked = scripted([value for _, value in asks])
    assert generator.make(choice) == password, (name, password)
    assert asked == asks, (name, asked)
    assert generator.strength() == strength, (name, generator.strength())
    return {"name": name, "byHand": True, "options": options, "choices": as_text(asks), "strength": strength,
            "password": password}


def drawn(name, options, seed):
    generator = Generator(options)
    source, asked = random.Random(seed), []

    def choice(n):
        value = source.randrange(n)
        asked.append([n, value])
        return value
    password = generator.make(choice)
    return {"name": name, "options": options, "choices": as_text(asked), "strength": generator.strength(),
            "password": password}


def refused(name, options):
    try:
        Generator(options)
    except Refused as problem:
        return {"name": name, "options": options, "error": {"key": problem.key, **problem.values}}
    raise AssertionError(f"not refused: {name}")


def hand_cases():
    only = {"upper": False, "digits": False, "symbols": False}
    return [
        # a to z without o and l: a 0, k 10, m 11, z 23. 24^3 = 13,824, over 2^13
        by_hand("Lowercase without look-alikes: o and l are skipped", {**only, "length": 3},
                [[24, 0], [24, 11], [24, 23]], "amz", 13),
        # 26^2 = 676, over 2^9
        by_hand("With look-alikes", {**only, "length": 2, "noLookAlikes": False}, [[26, 11], [26, 14]], "lo", 9),
        # 10 digits without 0 and 1; 7 8 9 left out too: 2 to 6, 5^4 = 625, over 2^9
        by_hand("Digits with some left out", {"lower": False, "upper": False, "symbols": False, "length": 4,
                                              "leaveOut": "789x"}, [[5, 0], [5, 4], [5, 2], [5, 2]], "2644", 9),
        # The ends take lower and digits, 24 + 8 = 32; the middle 4 symbols too, 36. The first draw has no
        # symbol, so all three places are drawn again. With each of three: the middle a symbol (4), the ends a
        # letter and a digit either way (2 x 24 x 8): 1,536, over 2^10
        by_hand("One of each: all of it again, and no symbol at the ends",
                {"upper": False, "length": 3}, [[32, 0], [36, 24], [32, 1], [32, 24], [36, 35], [32, 2]], "2~c", 10),
        # Three places, one each of a to z, A to Z and two own symbols: 3! x 24 x 24 x 2 = 6,912, over 2^12
        by_hand("One's own symbols can be first, and one typed twice counts once",
                {"digits": False, "length": 3, "symbolSet": "own", "ownSymbols": "!?!"},
                [[50, 49], [50, 0], [50, 24]], "?aA", 12),
        # 24 letters first, then 24 + 8 = 32 and 32: 24,576, over 2^14
        by_hand("A letter first", {"upper": False, "symbols": False, "letterFirst": True, "oneOfEach": False,
                                   "length": 3}, [[24, 2], [32, 31], [32, 24]], "c92", 14),
        # 5 characters in groups of 2: a separator after the 2nd and the 4th. 8^5 = 2^15
        by_hand("Groups", {"lower": False, "upper": False, "symbols": False, "length": 5, "groups": True,
                           "groupSize": 2, "groupSeparator": " - "},
                [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4]], "23 - 45 - 6", 15),
        by_hand("A last group that is full has no separator after it",
                {"lower": False, "upper": False, "symbols": False, "length": 4, "groups": True, "groupSize": 2},
                [[8, 0], [8, 1], [8, 2], [8, 3]], "23-45", 12),
        # Only symbols: they are at the ends, as there is nothing else
        by_hand("Only safe symbols", {"lower": False, "upper": False, "digits": False, "length": 2},
                [[4, 0], [4, 3]], "-~", 4),
        # The first and the last word of the list
        by_hand("Words", {"of": "words", "words": 2}, [[2048, 0], [2048, 2047]], "abandon-zoo", 22),
        # 2^22 x 10 = 2^25.3
        by_hand("Words with capitals, a digit and no separator",
                {"of": "words", "words": 2, "wordSeparator": "", "capitals": True, "addDigit": True},
                [[2048, 1], [2048, 2046], [10, 0]], "AbilityZone0", 25),
        by_hand("One word", {"of": "words", "words": 1, "wordSeparator": " "}, [[2048, 3]], "about", 11),
    ]


def made_cases():
    cases = [drawn("As it is at first", {}, 1), drawn("Words as they are at first", {"of": "words"}, 2)]
    for n, name in enumerate([*SETS, "own"]):
        own = {"ownSymbols": "#!?"} if name == "own" else {}
        cases.append(drawn(f"The symbols {name}", {"symbolSet": name, "length": 24, **own}, 10 + n))
    cases += [
        drawn("The longest", {"length": 256, "symbolSet": "all", "noLookAlikes": False}, 20),
        drawn("The longest, in groups", {"length": 256, "groups": True, "groupSize": 64,
                                         "groupSeparator": "0123456789abcdef"}, 21),
        drawn("The most words", {"of": "words", "words": 64, "addDigit": True, "wordSeparator": " 7 "}, 22),
        drawn("Groups of one", {"length": 6, "groups": True, "groupSize": 1, "groupSeparator": "."}, 23),
        drawn("Groups longer than it", {"length": 6, "groups": True, "groupSize": 7}, 24),
        drawn("The shortest with each: a letter first, symbols between", {"length": 4, "letterFirst": True}, 25),
        drawn("One character", {"length": 1, "oneOfEach": False}, 26),
        drawn("One character of symbols that aren't safe", {"length": 1, "oneOfEach": False, "symbolSet": "all"}, 27),
        drawn("A look-alike among the symbols", {"symbolSet": "own", "ownSymbols": "|!", "length": 12}, 28),
        drawn("What is left out twice, or isn't there", {"leaveOut": "aaéAB-😀 ", "length": 30}, 29),
        drawn("A pin", {"lower": False, "upper": False, "symbols": False, "noLookAlikes": False, "length": 6}, 30),
    ]
    some = random.Random(376)
    for n in range(120):
        options = {"length": some.choice([1, 2, 3, 4, 5, 8, 13, 20, 40, 97])}
        for key in ("lower", "upper", "digits", "symbols", "oneOfEach", "noLookAlikes", "letterFirst", "groups"):
            if some.random() < 0.35:
                options[key] = not DEFAULTS[key]
        options["symbolSet"] = some.choice([*SETS, "own"])
        if options["symbolSet"] == "own":
            options["ownSymbols"] = "".join(some.choices(SETS["all"], k=some.randrange(6)))
        if some.random() < 0.4:
            options["leaveOut"] = "".join(some.choices(LOWER + "0123456789-_.~", k=some.randrange(25)))
        options["groupSize"] = some.randrange(1, 7)
        try:
            cases.append(drawn(f"Mixed {n + 1}", options, 1000 + n))
        except Refused:
            cases.append(refused(f"Mixed {n + 1}", options))
    return cases


def refused_cases():
    off = {"lower": False, "upper": False, "digits": False, "symbols": False}
    words = {"of": "words"}
    return [
        refused("No kind of character", off),
        refused("Three characters with one of each of four", {"length": 3}),
        refused("Two characters with a safe symbol: it can't be at an end", {**off, "lower": True, "symbols": True,
                                                                             "length": 2}),
        refused("One character of two kinds", {"symbols": False, "length": 1}),
        refused("Every digit is left out", {"leaveOut": "23456789"}),
        refused("The only symbol is a look-alike", {"symbolSet": "own", "ownSymbols": "|"}),
        refused("Every letter is left out, without one of each", {"oneOfEach": False, "leaveOut": LOWER}),
        refused("No symbols of one's own", {"symbolSet": "own"}),
        refused("A letter among one's own", {"symbolSet": "own", "ownSymbols": "!a"}),
        refused("A symbol past ASCII among one's own", {"symbolSet": "own", "ownSymbols": "!€?"}),
        refused("A space among one's own", {"symbolSet": "own", "ownSymbols": " "}),
        refused("A letter first without letters", {"lower": False, "upper": False, "letterFirst": True}),
        refused("A separator of 17 characters", {"groups": True, "groupSeparator": "-" * 17}),
        refused("A separator with a line break", {"groups": True, "groupSeparator": "\n"}),
        refused("A separator past ASCII", {**words, "wordSeparator": "·"}),
        refused("A letter in the separator of words", {**words, "wordSeparator": "-x-"}),
        refused("Words without a separator and without capitals", {**words, "wordSeparator": ""}),
    ]


def checked_by_counting_all():
    """The strength against a count of every password that there is, for options that give few"""
    few = {"leaveOut": "cdefghijkmnpqrstuvwxyzCDEFGHJKLMNPQRSTUVWXYZ456789"}
    for length, each, first, name in itertools.product(range(1, 7), (True, False), (True, False), ("url", "all")):
        options = {**few, "length": length, "oneOfEach": each, "letterFirst": first, "symbolSet": name}
        if name == "all":
            options["leaveOut"] += SETS["all"].replace("!", "").replace("-", "")
        try:
            generator = Generator(options)
        except Refused:
            assert each and length < 4, options
            continue
        every = {"".join(c for c, _ in text) for text in itertools.product(*generator.places)
                 if not each or len({kind for _, kind in text}) == 4}
        assert len(every) == generator.count, options


# ---- the node's ----------------------------------------------------------------------------------------

OP = "generate.password.make"
OP_FOLDER = REPO / "src-shared/ops/generate/password"
SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
OTHER = "d41d8cd98f00b204e9800998ecf8427ee3b0c44298fc1c149afbf4c8996fb924"


def number_hex(n):
    """A number value: its kind and flags (0), its width in bits, then its bytes, low first"""
    width = next(w for w in (8, 16) if n < 1 << w)
    return (bytes([0, 0, width, 0]) + n.to_bytes(width // 8, "little")).hex()


def node_case(name, params, count=None):
    options = {k: v for k, v in params.items() if k in DEFAULTS}
    generator = Generator(options)
    strength = {"hex": number_hex(min(generator.strength(), 256))}
    made = [of_seed(generator, params["seed"], n) for n in range(count or 1)]
    out = {"list": {"list": {"type": "text", "items": [{"text": m} for m in made]}}} if count \
        else {"out": {"text": made[0]}}
    chosen = {"give": "list", "count": count} if count else {}
    return {"name": name, "params": {**params, **chosen}, "in": {}, "out": {**out, "strength": strength}}


def node_refused(name, params, key, **values):
    error = {"key": f"{OP}.errors.{key}"}
    return {"name": name, "params": params, "in": {}, "error": {**error, **({"values": values} if values else {})}}


def node_vectors():
    seeded = {"seed": SEED}
    digits = {"lower": False, "upper": False, "symbols": False}
    return [
        node_case("As it is at first", seeded),
        node_case("Another seed, written in capitals", {"seed": OTHER.upper()}),
        node_case("A list starts with the one", seeded, 3),
        node_case("A longer list starts with the shorter", seeded, 5),
        node_case("Words", {**seeded, "of": "words"}),
        node_case("A list of words, with capitals and a digit",
                  {**seeded, "of": "words", "words": 3, "capitals": True, "addDigit": True, "wordSeparator": "."}, 4),
        node_case("The longest, past one block of the stream, and no stronger than its seed",
                  {**seeded, "length": 256, "symbolSet": "all", "noLookAlikes": False}),
        node_case("In groups, a letter first", {**seeded, "groups": True, "groupSize": 5, "letterFirst": True}),
        node_case("A pin", {**seeded, **digits, "noLookAlikes": False, "length": 6}, 2),
        node_case("One's own symbols, some left out",
                  {**seeded, "symbolSet": "own", "ownSymbols": "!?#", "leaveOut": "#aeiou", "length": 12}),
        node_refused("There is no seed at first", {}, "emptySeed"),
        node_refused("A seed of 32 digits", {"seed": SEED[:32]}, "seedLength"),
        node_refused("A seed with a letter past f", {"seed": "g" + SEED[1:]}, "seedCharacter"),
        node_refused("No kind of character", {**seeded, **digits, "digits": False}, "noCharacters"),
        node_refused("Every lowercase letter is left out", {**seeded, "leaveOut": LOWER}, "lowerEmpty"),
        node_refused("Every uppercase letter is left out", {**seeded, "leaveOut": LOWER.upper()}, "upperEmpty"),
        node_refused("Every digit is left out", {**seeded, "leaveOut": "23456789"}, "digitsEmpty"),
        node_refused("Every symbol is left out", {**seeded, "leaveOut": "-._~"}, "symbolsEmpty"),
        node_refused("No symbols of one's own", {**seeded, "symbolSet": "own"}, "ownEmpty"),
        node_refused("A letter among one's own", {**seeded, "symbolSet": "own", "ownSymbols": "!é"}, "ownInvalid",
                     character="é"),
        node_refused("A letter first without letters", {**seeded, "lower": False, "upper": False,
                                                        "letterFirst": True}, "noLetters"),
        node_refused("A separator of 17 characters", {**seeded, "groups": True, "groupSeparator": "-" * 17},
                     "separatorInvalid", most="16"),
        node_refused("A letter between the words", {**seeded, "of": "words", "wordSeparator": "x"},
                     "separatorLetters"),
        node_refused("Nothing between the words", {**seeded, "of": "words", "wordSeparator": ""}, "separatorNeeded"),
        node_refused("Three characters for four kinds", {**seeded, "length": 3}, "tooShort", length="3", least="4"),
    ]


def node_example(name, title, params, count=None):
    case = node_case(name, {"seed": SEED, **params}, count)
    port = "list" if count else "out"
    given = case["out"]["list"] if count else {"out": case["out"]["out"]}
    return {"id": name, "source": "scripts/bitsmixer/password-oracle.py",
            "graph": {"nodes": {"make": {"type": "op", "op": OP, "opVersion": 1, "params": case["params"]}},
                      "wires": []},
            "steps": [{"name": title, "request": {"node": "make", "port": port},
                       "expect": {"outcome": "value", **given}}]}


# ---- what real ones are like -------------------------------------------------------------------------

def check_draws(path, options, biased):
    """Every character at every place, as often as it should be: lines that the program itself made"""
    generator = Generator(options)
    lines = Path(path).read_text(encoding="ascii").splitlines()
    if biased:  # a control: a missing kind is put in after the first place, where it should be drawn again
        source = random.Random(1)
        lines = []
        for _ in range(100000):
            text = [source.choice(place) for place in generator.places]
            for at, kind in enumerate(generator.kinds, 1):
                if kind not in {k for _, k in text}:
                    text[at] = (source.choice(generator.kinds[kind]), kind)
            lines.append("".join(c for c, _ in text))
    total, worst = len(lines), 0
    assert total >= 50000 and len(set(lines)) == total, (total, len(set(lines)))
    length, kinds = generator.o["length"], generator.kinds
    for place in range(length):
        seen = collections.Counter(line[place] for line in lines)
        # Those with a character at this place: the other places have to have the other kinds
        chance = {}
        for kind in kinds:
            if kind not in place_kinds(generator.o, kinds, place, length):
                continue
            counts = collections.Counter({frozenset({kind}): 1})
            for other in range(length):
                if other == place:
                    continue
                after = collections.Counter()
                for has, n in counts.items():
                    for k in place_kinds(generator.o, kinds, other, length):
                        after[has | {k}] += n * len(kinds[k])
                counts = after
            n = counts[frozenset(kinds)] if generator.o["oneOfEach"] else sum(counts.values())
            for c in kinds[kind]:
                chance[c] = n / generator.count
        assert abs(sum(chance.values()) - 1) < 1e-9 and set(seen) <= set(chance), place
        chi = sum((seen[c] - total * p) ** 2 / (total * p) for c, p in chance.items())
        free = len(chance) - 1
        sigma = (chi - free) / math.sqrt(2 * free)
        worst = max(worst, sigma)
    print(f"{total} passwords of {length}: the worst place is {worst:.2f} standard deviations over what's expected")
    return worst < 6


# ---- the files --------------------------------------------------------------------------------------

def write(path, value, check):
    text = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    if check:
        same = path.exists() and path.read_text(encoding="utf-8") == text
        print(f"{path.relative_to(REPO)}: {'up to date' if same else 'OUT OF DATE'}")
        return same
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline="\n")
    print(f"wrote {path.relative_to(REPO)}")
    return True


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--check", action="store_true")
    args.add_argument("--draws")
    args.add_argument("--options", default="{}")
    args.add_argument("--biased", action="store_true")
    args = args.parse_args()
    if args.draws:
        sys.exit(0 if check_draws(args.draws, json.loads(args.options), args.biased) else 1)
    checked_by_counting_all()
    cases = [*hand_cases(), *made_cases(), *refused_cases()]
    ok = write(SHARED / "vectors.json", {"source": SOURCE, "cases": cases}, args.check)
    source = ("scripts/bitsmixer/password-oracle.py: the draw as ENGINE.md, \"Passwords\", says it, over its own "
              "BLAKE3, which uuid-oracle.py holds against the published vectors")
    ok &= write(OP_FOLDER / "vectors/made.json",
                {"source": source, "made": "python -I -B scripts/bitsmixer/password-oracle.py",
                 "cases": node_vectors()}, args.check)
    examples = [node_example("one", "Make a password of 20 characters", {}),
                node_example("list", "Make three passwords of words", {"of": "words", "words": 5}, 3)]
    ok &= write(OP_FOLDER / "examples.json", {"$schema": "../../examples.schema.json", "examples": examples},
                args.check)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()

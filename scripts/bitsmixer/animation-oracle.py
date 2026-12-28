#!/usr/bin/env python3
"""Encode animation's oracle: lists of pictures and what their animations have to hold, that writes
src-shared/ops/image/encode-animation/vectors/ and its examples.

  python -B scripts/bitsmixer/animation-oracle.py --check     the files as written, compared
  python -B scripts/bitsmixer/animation-oracle.py --write     writes them
  python -B scripts/bitsmixer/animation-oracle.py --outputs <dir>
      reads the animations the runner kept (BM_COMPRESS_OUT=<dir>): every frame's pixels, how long each
      is shown and how often the animation plays, as Pillow reads them, and as this file's own readers
      do where Pillow gives fewer bits or colours. Each frame's area has to be the smallest there is
  python -B scripts/bitsmixer/animation-oracle.py --outputs <dir> --write
      then writes each file's SHA-256 into its vector. A new one has only zeros there until then, and fails

Nothing is taken from the engine but the files it is asked about. The image value is image-oracle.py's.
"""

import argparse
import functools
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import random
import struct
import sys
import zlib
from fractions import Fraction

from PIL import Image as Pillow

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("png_oracle", HERE / "png-oracle.py")
base = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(base)
values = base.values
Image = values.Image

SOURCE = "scripts/bitsmixer/animation-oracle.py"
OP = "image.animation.encode"
FOLDER = "image/encode-animation/vectors"


class Case:
    def __init__(self, name, pictures, delay=100, plays=0, wide=False, **more):
        self.name, self.pictures, self.delay, self.plays = name, pictures, delay, plays
        self.wide = wide  # a channel has 16 bits
        self.more = more

    def delays(self):
        return self.delay if isinstance(self.delay, list) else [self.delay] * len(self.pictures)


# ---- the pictures ---------------------------------------------------------------------------------

def rgba(width, height, pixels):
    return Image(values.RGBA8, width, height, b"".join(bytes(p) for p in pixels))


def moving(count, width=11, height=8, seed=1, clear=0.0):
    """A dot that moves over a ground of a few colours; `clear` of the ground doesn't show, and has colours"""
    rng = random.Random(seed)
    ground = [tuple(rng.randrange(4) * 85 for _ in range(3)) + (0 if rng.random() < clear else 255,)
              for _ in range(width * height)]
    out = []
    for k in range(count):
        px = list(ground)
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1)):
            px[(k + 1 + dy) % height * width + (2 * k + dx) % width] = (250, 210, 85, 255)
        out.append(rgba(width, height, px))
    return out


def noise(fmt, count, width=9, height=5, **more):
    return [values.picture(fmt, width, height, seed=k + 1, **more) for k in range(count)]


def with_pixels(image, changed):
    """The picture with some of its RGBA pixels set"""
    px = [p for row in image.rows()[0] for p in row]
    for (x, y), p in changed.items():
        px[y * image.width + x] = p
    return rgba(image.width, image.height, px)


def common():
    red, blue, none = (200, 20, 20, 255), (20, 20, 200, 255), (0, 0, 0, 0)
    still = rgba(4, 3, [red] * 12)
    stops = with_pixels(still, {(1, 1): none, (2, 1): none})
    yield Case("one picture", [moving(1)[0]], 250)
    yield Case("two equal pictures", [still, still], 40)
    yield Case("a dot that moves", moving(6), [40, 50, 70, 1000, 20, 30])
    yield Case("pixels that stop showing", [still, stops, still, stops], 60)
    yield Case("pixels that stop showing where others change",
               [still, with_pixels(still, {(3, 0): blue}), with_pixels(stops, {(3, 0): red}), stops], 60)
    yield Case("nothing shows in the first picture", [rgba(4, 3, [none] * 12), still, rgba(4, 3, [none] * 12)], 60)
    yield Case("nothing ever shows", [rgba(4, 3, [none] * 12)] * 3, 60)
    yield Case("1 × 1", [rgba(1, 1, [red]), rgba(1, 1, [blue]), rgba(1, 1, [none]), rgba(1, 1, [red])], 60)
    yield Case("the last column and the last row", [still, with_pixels(still, {(3, 2): blue}), still], 60)
    yield Case("rows from the bottom up, and pixels in another order",
               [Image(values.BGR8, 5, 3, values.random_bytes(48, 5), 16, flags=values.BOTTOM_UP),
                Image(values.RGB565, 5, 3, values.random_bytes(30, 6))], 60)
    yield Case("a GIF's delay of 0", moving(3), [0, 0, 20])
    for plays in (1, 3, 65535):
        yield Case(f"plays {plays}", moving(3), 50, plays)


def lamp():
    """The example's three pictures: a traffic light, each of its lamps lit in its turn"""
    dark, lit = [(90, 20, 20), (80, 70, 20), (20, 70, 30)], [(250, 60, 50), (255, 210, 60), (60, 220, 90)]
    out = []
    for on in range(3):
        rows = [[(30, 30, 40)] * 8 for _ in range(20)]
        for k in range(3):
            for y in range(4):
                for x in range(1 if y in (0, 3) else 0, 3 if y in (0, 3) else 4):
                    rows[2 + 6 * k + y][2 + x] = (lit if k == on else dark)[k]
        out.append(Image(values.RGB8, 8, 20, bytes(c for row in rows for px in row for c in px)))
    return out


LAMP = "a traffic light"


def grey_and_palettes():
    few = [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255), (250, 251, 252, 255)]
    yield Case("grey", noise(values.GREY8, 3))
    yield Case("1 bit", noise(values.GREY1, 3))
    yield Case("1 bit and grey", [*noise(values.GREY1, 2), *noise(values.GREY8, 1)])
    yield Case("one palette", noise(values.INDEX8, 3, palette=few))
    yield Case("palettes that differ", [*noise(values.INDEX8, 2, palette=few),
                                        *noise(values.INDEX8, 1, palette=few[::-1] + [(9, 8, 7, 255)])])
    yield Case("a palette and grey", [*noise(values.INDEX8, 1, palette=few), *noise(values.GREY8, 1)])


def deep_and_hidden():
    """What has more than 8 bits, or colours where nothing shows, or pixels that half show"""
    yield Case("16 bits grey", noise(values.GREY16, 2) + noise(values.GREY16BE, 1), wide=True)
    yield Case("grey, one of them with 16 bits", noise(values.GREY8, 1) + noise(values.GREY16, 1), wide=True)
    yield Case("RGBA, one of them with 16 bits", noise(values.RGBA8, 1) + noise(values.RGBA16, 2), wide=True)
    yield Case("16 bits without alpha", noise(values.RGBA16, 2, flags=values.OPAQUE), wide=True)
    yield Case("16 bits grey beside colours", noise(values.GREY16, 1) + noise(values.RGB8, 1), wide=True)


def hidden():
    yield Case("colours under pixels that don't show", moving(4, seed=3, clear=.4), 60)
    yield Case("only the colour under a pixel changes",
               [rgba(2, 2, [(9, 9, 9, 0)] * 4), rgba(2, 2, [(9, 9, 9, 0)] * 3 + [(8, 9, 9, 0)])], 60)
    yield Case("pixels that half show", noise(values.RGBA8, 3))
    yield Case("a palette with alpha", noise(values.INDEX8, 3, palette=values.COLOURS))


def apng_cases():
    yield Case(LAMP, lamp(), 500)
    yield from common()
    yield from grey_and_palettes()
    yield from hidden()
    yield from deep_and_hidden()
    yield Case("delays that are no whole number", moving(6), [16.67, 33.333, 1000 / 30, 1000 / 60, 0.5, 1e-9])
    yield Case("the longest delay", moving(2), [65535000, 65534999.9])


# ---- the files, read ------------------------------------------------------------------------------

def fail(name, what):
    sys.exit(f"DIFFERENT {name}: {what}")


def smallest(before, now, even=False):
    """The smallest area that holds every pixel that changed, one pixel when none did"""
    places = [(x, y) for y, (a, b) in enumerate(zip(before, now)) for x in range(len(a)) if a[x] != b[x]]
    if not places:
        return 0, 0, 1, 1
    left, top = (min(p[i] for p in places) & (~1 if even else ~0) for i in (0, 1))
    return left, top, max(p[0] for p in places) + 1 - left, max(p[1] for p in places) + 1 - top


@functools.lru_cache(None)
def nearest_fraction(ms):
    """The fraction of a second of two 16-bit numbers that is nearest to it: every one tried"""
    above, below = (Fraction(ms) / 1000).as_integer_ratio()
    best, off = (0, 1), above
    for d in range(1, 65536):
        for n in (above * d // below, above * d // below + 1):
            now = abs(n * below - above * d)
            if n < 65536 and now * best[1] < off * d:
                best, off = (n, d), now
    return Fraction(*best)


def png_kind(case):
    formats = {p.fmt for p in case.pictures}
    if formats == {values.GREY1}:
        return 1, 0
    if formats <= {values.GREY1, values.GREY8, values.GREY16, values.GREY16BE}:
        return 16 if case.wide else 8, 0
    if formats == {values.INDEX8} and len({tuple(p.palette) for p in case.pictures}) == 1:
        return 8, 3
    alpha = any(p.fmt in (values.RGBA8, values.RGBA16, values.BGRA8) and not p.flags & values.OPAQUE
                or any(c[3] != 255 for c in p.palette) for p in case.pictures)
    return 16 if case.wide else 8, 6 if alpha else 2


def canvases(case):
    """Each picture's pixels, with 16 bits a channel when one of them has them"""
    out = []
    for p in case.pictures:
        rows, most = p.rows()
        scale = (65535 if case.wide else 255) // most
        out.append([[tuple(c * scale for c in px) for px in row] for row in rows])
    return out


def read_apng(case, blob):
    """By ISO/IEC 15948's third edition: each frame as a PNG of its own, put in its place"""
    at, head, before, frames, number, order = 8, None, b"", [], 0, []
    while at < len(blob):
        n, kind = struct.unpack(">I4s", blob[at:at + 8])
        data = blob[at + 8:at + 8 + n]
        if struct.unpack(">I", blob[at + 8 + n:at + 12 + n])[0] != zlib.crc32(kind + data):
            fail(case.name, "a checksum")
        at += 12 + n
        order.append(kind)
        if kind == b"IHDR":
            head = data
        elif kind in (b"PLTE", b"tRNS"):
            before += blob[at - 12 - n:at]
        elif kind == b"acTL":
            if struct.unpack(">II", data) != (len(case.pictures), case.plays):
                fail(case.name, "the number of frames or of plays")
        elif kind in (b"fcTL", b"fdAT"):
            if struct.unpack(">I", data[:4])[0] != number:
                fail(case.name, "a chunk's number")
            number += 1
            if kind == b"fcTL":
                frames.append([struct.unpack(">IIIIHHBB", data[4:]), b""])
            else:
                frames[-1][1] += data[4:]
        elif kind == b"IDAT":
            frames[-1][1] += data
    if order[1] != b"acTL" or order[-1] != b"IEND" or b"IDAT" not in order or len(frames) != len(case.pictures):
        fail(case.name, order)

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    if (head[8], head[9]) != png_kind(case):
        fail(case.name, f"depth and colour type {head[8]}, {head[9]}, not {png_kind(case)}")
    wants, canvas = canvases(case), None
    for k, ((w, h, x, y, above, below, dispose, blend), data) in enumerate(frames):
        area = (0, 0, *struct.unpack(">II", head[:8])) if canvas is None else smallest(canvas, wants[k])
        if (x, y, w, h) != area or dispose or blend:
            fail(case.name, f"frame {k + 1} at {(x, y, w, h)}, not {area}")
        if Fraction(above, below) != nearest_fraction(case.delays()[k]):
            fail(case.name, f"frame {k + 1} is shown for {above} / {below}")
        *_, depth, colour, rows, palette = values.read_png(
            blob[:8] + chunk(b"IHDR", struct.pack(">II", w, h) + head[8:]) + before + chunk(b"IDAT", data)
            + chunk(b"IEND", b""))
        full, most = 2 ** depth - 1, 65535 if case.wide else 255
        canvas = [list(row) for row in canvas or [[None] * w] * h]
        for j, row in enumerate(rows):
            for i, px in enumerate(row):
                px = palette[px[0]] if colour == 3 else (px * 3 if len(px) == 1 else px[:3]) + (
                    (px[3],) if len(px) == 4 else (full,))
                canvas[y + j][x + i] = tuple(v if colour == 3 else v * most // full for v in px)
        if canvas != wants[k]:
            fail(case.name, f"frame {k + 1}'s pixels")


def read_pillow(case, blob, kind, plays, delays, pixels):
    """`pixels` of a picture: what Pillow has to give for it"""
    image = Pillow.open(io.BytesIO(blob))
    if image.format != kind or getattr(image, "n_frames", 1) != len(case.pictures):
        fail(case.name, f"Pillow finds {image.format}, {getattr(image, 'n_frames', 1)} frames")
    if image.info.get("loop") != plays:
        fail(case.name, f"Pillow says it plays {image.info.get('loop')}, not {plays}")
    for k, picture in enumerate(case.pictures):
        image.seek(k)
        image.load()
        if abs(image.info["duration"] - delays[k]) > 1e-6:
            fail(case.name, f"Pillow shows frame {k + 1} for {image.info['duration']}, not {delays[k]}")
        if case.wide:
            continue  # Pillow reads 16 bits as 8, by its own rule
        got = list(image.convert("RGBA").getdata())
        if got != pixels(picture):
            fail(case.name, f"Pillow's pixels of frame {k + 1}")


def all_pixels(picture):
    return [tuple(px) for row in picture.rgba8() for px in row]


def check_apng(case, blob):
    read_apng(case, blob)
    delays = [float(nearest_fraction(ms) * 1000) for ms in case.delays()]
    read_pillow(case, blob, "PNG", case.plays, delays, all_pixels)


# ---- the vectors ----------------------------------------------------------------------------------

def number_in(v):
    return base.number(v)


def inputs(case):
    out = {"in": {"list": {"type": "image", "items": [{"hex": p.value.hex()} for p in case.pictures]}}}
    if isinstance(case.delay, list):
        out["delay"] = {"list": {"type": "number", "items": [number_in(v) for v in case.delay]}}
    return out


def text(v):
    return repr(v) if isinstance(v, float) else str(v)


def vector(case, kind, sha):
    params = {"format": kind, **case.more}
    if not isinstance(case.delay, list):
        params["delay"] = text(case.delay)
    if case.plays:
        params["plays"] = case.plays
    return {"name": case.name, "params": params, "in": inputs(case), "keep": True,
            "out": {"out": {"sha256": sha}, "facts": {"text": facts(case, kind)}}}


def facts(case, kind):
    first = case.pictures[0]
    said = {"frames": len(case.pictures), "width": first.width, "height": first.height,
            "ms": int(sum(Fraction(v) for v in case.delays()) + Fraction(1, 2))}
    if kind != "apng" and rounded(case, kind):
        said["rounded"] = True
    return json.dumps(said, separators=(",", ":"))


def rounded(case, kind):
    return any(Fraction(v) % (10 if kind == "gif" else 1) for v in case.delays())


def refused(name, given, key, params=None, delay=None, **more):
    case = Case(name, given, delay if isinstance(delay, list) else 100)
    out = {"name": name, "params": params or {}, "in": inputs(case),
           "error": {"key": f"{OP}.errors.{key}", "values": {k: str(v) for k, v in more.items()}}}
    if delay is not None and not isinstance(delay, list):
        out["params"]["delay"] = delay
    return out


def refusals():
    two, other = moving(2), rgba(3, 4, [(1, 2, 3, 255)] * 12)
    yield refused("no pictures", [], "noPictures")
    yield refused("a picture of another size", [*two, other], "sizes", width=11, height=8, picture=3,
                  otherWidth=3, otherHeight=4)
    yield refused("a delay that's no number", two, "delayNotNumber", delay="fast", text="fast")
    yield refused("a delay below 0", two, "delayBelow", delay="-1", value="-1")
    yield refused("a delay below 0 in a list", two, "delayBelowOf", delay=[10, -0.5], value="-0.5", picture=2)
    yield refused("a delay that's not a number in a list", two, "delayBelowOf", delay=[float("nan"), 1],
                  value="nan", picture=1)
    yield refused("a delay too long for an APNG", two, "delayLong", delay="65535001", value="65535001",
                  format="APNG", max=65535000)
    yield refused("a delay too long in a list", two, "delayLongOf", delay=[1, 65535000.5],
                  value="65535000.5", picture=2, format="APNG", max=65535000)
    yield refused("another number of delays", two, "delayCount", delay=[1, 2, 3], pictures=2, delays=3)
    wrong = refused("delays that are texts", two, "delayType", type="text")
    wrong["in"]["delay"] = {"list": {"type": "text", "items": [{"text": "1"}, {"text": "2"}]}}
    yield wrong


def example(name, nodes, wires, blob):
    return {"id": name, "source": SOURCE, "graph": {"nodes": nodes, "wires": [{"from": a, "to": b} for a, b in wires]},
            "steps": [{"name": "The file", "request": {"node": "last", "port": "out"},
                       "expect": {"outcome": "value", "out": {"hex": blob}}}]}


def examples(files):
    """`files`: the animations that were read, as hex"""
    return {"$schema": "../../examples.schema.json", "examples": [
        example("files", {
            "files": {"type": "input", "value": {"list": {"type": "bytes", "items": [
                {"hex": values.write_png(p).hex()} for p in lamp()]}}},
            "pictures": values.op_node("image.file.decode"),
            "last": values.op_node(OP, delay="500")},
            [("files.out", "pictures.in"), ("pictures.image", "last.in")], files[LAMP])]}


EXAMPLES = "image/encode-animation/examples.json"
# The case that each example is
CASES = {"files": LAMP}
KINDS = {"apng": (apng_cases, check_apng)}


def written(kind):
    """Each file's SHA-256 as its vector has it"""
    path = values.OPS / FOLDER / f"{kind}.json"
    cases = json.loads(path.read_text(encoding="utf-8"))["cases"] if path.exists() else []
    return {c["name"]: c["out"]["out"]["sha256"] for c in cases}


def shown():
    """The examples' files as they are written, by the case each one is"""
    path = values.OPS / EXAMPLES
    known = json.loads(path.read_text(encoding="utf-8"))["examples"] if path.exists() else []
    return {CASES[e["id"]]: e["steps"][0]["expect"]["out"]["hex"] for e in known}


def check_outputs(outdir, kind, files):
    make, check = KINDS[kind]
    found = {}
    for case in make():
        path = Path(outdir) / ("%016x.bin" % values.fnv(f"{OP} / {FOLDER}/{kind}.json / {case.name}"))
        if not path.exists():
            sys.exit(f"MISSING {kind}, {case.name}")
        blob = path.read_bytes()
        check(case, blob)
        found[case.name] = hashlib.sha256(blob).hexdigest()
        if case.name in files:
            files[case.name] = blob.hex()
    print(f"{kind}: {len(found)} animations read, every frame, delay and number of plays")
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--outputs")
    args = parser.parse_args()
    if not (args.check or args.write or args.outputs):
        parser.error("one of --check, --write and --outputs")
    docs, files = {}, {name: "" for name in CASES.values()} | shown()
    for kind, (make, _) in KINDS.items():
        hashes = written(kind)
        if args.outputs:
            found = check_outputs(args.outputs, kind, files)
            assert args.write or found == hashes, "a file's SHA-256 isn't its vector's"
            hashes = found
        docs[f"{FOLDER}/{kind}.json"] = {
            "source": f"made: pictures, and what Pillow and the readers in {SOURCE} find in their animation; each "
                      "file's SHA-256 is written by its --outputs --write, once they found every pixel, every delay "
                      "and how often it plays",
            "made": f"python -B {SOURCE} --write",
            "cases": [vector(c, kind, hashes.get(c.name, "0" * 64)) for c in make()]}
    docs[f"{FOLDER}/refusals.json"] = {"source": f"made: what can't be an animation, and why ({SOURCE})",
                                       "made": f"python -B {SOURCE} --write", "cases": list(refusals())}
    docs[EXAMPLES] = examples(files)
    base.check_or_write(docs, args.write)


if __name__ == "__main__":
    main()

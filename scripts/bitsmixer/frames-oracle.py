#!/usr/bin/env python3
"""Decode image's oracle for All frames and Delays: animations that Pillow writes, and every frame as
Pillow reads it, that write src-shared/ops/image/decode/vectors/frames.json and
src-shared/ops/graphs/image-all-frames.json.

  python -B scripts/bitsmixer/frames-oracle.py --check     the files as written, compared
  python -B scripts/bitsmixer/frames-oracle.py --write     writes them

As drawn is Pillow's own canvas. As stored is each frame alone in a file of its own, read by Pillow.
A frame's pixels show or don't: how two that half show go together is png-oracle.py's and
webp-oracle.py's. Nothing is taken from the engine. The image value is image-oracle.py's.
"""

import argparse
import importlib.util
import io
from pathlib import Path
import random
import struct
import zlib

from PIL import Image

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("png_oracle", HERE / "png-oracle.py")
base = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(base)
values = base.values

SOURCE = "scripts/bitsmixer/frames-oracle.py"
DECODE = "image.file.decode"
WIDTH, HEIGHT = 11, 8


def scenes(seed, count, clear):
    """A dot of each colour that moves over a picture, some of it not showing"""
    rng, out = random.Random(seed), []
    ground = [tuple(rng.randrange(4) * 85 for _ in range(3)) + (255,) for _ in range(WIDTH * HEIGHT)]
    for k in range(count):
        px = list(ground)
        for _ in range(9):
            at = rng.randrange(WIDTH * HEIGHT)
            px[at] = (0, 0, 0, 0) if clear and rng.random() < .4 else (85 * (k % 4), 170, 85 * (at % 4), 255)
        if k % 3 == 2:
            ground = px
        image = Image.new("RGBA", (WIDTH, HEIGHT))
        image.putdata(px)
        out.append(image)
    return out


def written(kind, frames, **how):
    blob = io.BytesIO()
    frames[0].save(blob, kind, save_all=True, append_images=frames[1:], **how)
    return blob.getvalue()


def picture(image):
    """A picture whose pixels show or don't, and are nothing when they don't"""
    rgba = image.convert("RGBA").tobytes()
    px = [rgba[i:i + 4] if rgba[i + 3] else bytes(4) for i in range(0, len(rgba), 4)]
    assert {p[3] for p in px} <= {0, 255}
    return values.Image(values.RGBA8, *image.size, b"".join(px))


def drawn(blob):
    image, out, delays = Image.open(io.BytesIO(blob)), [], []
    for k in range(image.n_frames):
        image.seek(k)
        image.load()
        out.append(picture(image))
        ms = image.info["duration"]
        delays.append(int(ms) if ms == int(ms) else float(ms))
    return out, delays


def rgba(blob):
    image = Image.open(io.BytesIO(blob))
    assert image.mode in ("RGBA", "RGB"), image.mode
    return values.Image(values.RGBA8, *image.size, image.convert("RGBA").tobytes())


def png_chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))


def stored_png(blob):
    at, head, frames = 8, None, []
    while at < len(blob):
        n, name = struct.unpack(">I4s", blob[at:at + 8])
        data = blob[at + 8:at + 8 + n]
        at += 12 + n
        if name == b"IHDR":
            head = data
        elif name == b"fcTL":
            frames.append((data[4:12], b""))
        elif name in (b"IDAT", b"fdAT"):
            size, before = frames[-1]
            frames[-1] = size, before + data[4 * (name == b"fdAT"):]
    return [rgba(blob[:8] + png_chunk(b"IHDR", size + head[8:]) + png_chunk(b"IDAT", data) + png_chunk(b"IEND", b""))
            for size, data in frames]


def stored_webp(blob):
    at, out = 12, []
    while at < len(blob):
        name, n = struct.unpack("<4sI", blob[at:at + 8])
        if name == b"ANMF":
            inside = blob[at + 24:at + 8 + n]
            if inside[:4] == b"ALPH":
                size = blob[at + 14:at + 20]
                inside = b"VP8X" + struct.pack("<II", 10, 16) + size + inside
            out.append(rgba(b"RIFF" + struct.pack("<I", 4 + len(inside)) + b"WEBP" + inside))
        at += 8 + n + n % 2
    return out


def stored_gif(blob):
    flags = blob[10]
    shared = blob[13:13 + 3 * (2 << (flags & 7))] if flags & 0x80 else b""
    at, out, clear = 13 + len(shared), [], None
    while blob[at] != 0x3B:
        start = at
        if blob[at] == 0x21:
            if blob[at + 1] == 0xF9:
                clear = blob[at + 6] if blob[at + 3] & 1 else None
            at += 2
        else:
            w, h, says = struct.unpack("<HHB", blob[at + 5:at + 10])
            at += 10
            own = blob[at:at + 3 * (2 << (says & 7))] if says & 0x80 else b""
            at += len(own) + 1
        while blob[at]:
            at += 1 + blob[at]
        at += 1
        if blob[start] == 0x21:
            continue
        colours = own or shared
        bits = len(colours).bit_length() - 3
        # A palette of another number than the greys, and no pixel that Pillow makes something else of
        alone = (b"GIF89a" + struct.pack("<HHBBB", w, h, 0x80 | bits, 0, 0) + colours + b","
                 + struct.pack("<HHHHB", 0, 0, w, h, says & 0x40) + blob[start + 10 + len(own):at] + b";")
        image = Image.open(io.BytesIO(alone))
        assert image.mode == "P" and image.size == (w, h), image.mode
        palette = [tuple(colours[i:i + 3]) + (0 if i == 3 * (clear if clear is not None else -1) else 255,)
                   for i in range(0, len(colours), 3)]
        out.append(values.Image(values.INDEX8, w, h, image.tobytes(), palette=palette))
        clear = None
    return out


STORED = {"GIF": stored_gif, "PNG": stored_png, "WEBP": stored_webp}


def animations():
    # Pillow reads the second frame after one that goes back to what was before it wrong, as ffmpeg and
    # gif-oracle.py show: here such a frame is the last but one
    for name, kind, clear, how in (
            ("a GIF", "GIF", False, {"duration": [40, 0, 70, 1000, 20, 30]}),
            ("a GIF whose frames are taken away", "GIF", True, {"duration": 50, "disposal": [2, 1, 2, 1, 3, 0]}),
            ("a PNG", "PNG", False, {"duration": [40, 0, 70, 1000, 20, 33.4]}),
            ("a PNG whose frames are taken away", "PNG", True, {"duration": 60, "disposal": [0, 1, 2, 1, 2, 0],
                                                                "blend": [0, 1, 1, 0, 1, 1]}),
            ("a WebP", "WEBP", False, {"duration": [40, 1, 70, 1000, 20, 30], "lossless": True}),
            ("a WebP with pixels that don't show", "WEBP", True, {"duration": 25, "lossless": True}),
    ):
        yield name, kind, written(kind, scenes(len(name), 6, clear), **how)


def many_large():
    """A GIF of 60 frames of a pixel on a canvas of 100 megapixels: 24 GB as pixels"""
    frame = b",\0\0\0\0\1\0\1\0\0\2\2D\1\0"
    return (b"GIF89a" + struct.pack("<HHBBB", 10000, 10000, 0x80, 0, 0) + bytes((0, 0, 0, 255, 255, 255))
            + (b"!\xf9\4\0\5\0\0\0" + frame) * 60 + b";")


def cases():
    out = []
    for name, kind, blob in animations():
        pictures, delays = drawn(blob)
        parts = STORED[kind](blob)
        assert len(parts) == len(pictures) > 4 and any(p.width < WIDTH or p.height < HEIGHT for p in parts), name
        for take, frames in (("drawn", pictures), ("stored", parts)):
            out.append({"name": f"{name}, all frames as {take}", "params": {"take": take}, **base.file_in(blob),
                        "out": {"all": {"list": {"type": "image", "items": [values.out_of(p.value) for p in frames]}}}})
        out.append({"name": f"{name}, how long each frame is shown", "params": {}, **base.file_in(blob),
                    "out": {"frames": base.number(len(delays)),
                            "delays": {"list": {"type": "number", "items": [base.number(ms) for ms in delays]}}}})
    still = written("PNG", scenes(3, 1, False))
    out.append({"name": "a still picture, all frames", "params": {}, **base.file_in(still),
                "out": {"all": {"list": {"type": "image", "items": [values.out_of(rgba(still).value)]}}}})
    out.append({"name": "a still picture, how long each frame is shown", "params": {}, **base.file_in(still),
                "out": {"delays": {"error": base.err("noDelay")}}})
    out.append({"name": "more than there is room for, all frames", "params": {}, **base.file_in(many_large()),
                "out": {"all": {"error": {"key": base.err("allTooLarge")["key"]}}}})
    return out


def scenario():
    """All frames beside a frame of its own: a run each, made when asked and kept while only Frame changes"""
    name, kind, blob = next(animations())
    pictures, delays = drawn(blob)
    parts = STORED[kind](blob)

    def items(type, given):
        return {"list": {"type": type, "items": [values.out_of(v) if isinstance(v, bytes) else v for v in given]}}

    def asks(name, node, port, runs, **expect):
        return {"name": name, "request": {"node": node, "port": port},
                "expect": {"outcome": "value", **expect, "runs": {"decode": runs}, "totalRuns": runs}}

    def every(frames):
        return items("image", [p.value for p in frames])

    def turns(param, value):
        return {"name": f"to {param} {value}", "edit": {"setParam": {"node": "decode", "param": param, "value": value}}}

    def wire(a, b):
        return {"from": a, "to": b}

    return {
        "source": f"made: {name}, as Pillow reads it, one frame and all of them asked for in turn, and a list of "
                  f"files ({SOURCE})",
        "graph": {
            "nodes": {
                "file": {"type": "input", "value": {"hex": blob.hex(), "valueType": "bytes"}},
                "files": {"type": "input", "value": {"list": {"type": "bytes", "items": [{"hex": blob.hex()}] * 2}}},
                "decode": values.op_node(DECODE),
                "each": values.op_node(DECODE, frame=2),
                "at": values.op_node("list.shape.item-at", index=2),
                "count": values.op_node("list.shape.count"),
            },
            "wires": [wire("file.out", "decode.in"), wire("files.out", "each.in"), wire("decode.all", "at.in")],
        },
        "steps": [
            asks("one frame makes no other", "decode", "image", 1, out=values.out_of(pictures[0].value)),
            asks("how long each is shown comes with it", "decode", "delays", 0,
                 **items("number", [base.number(ms) for ms in delays])),
            asks("all frames are a run of their own", "decode", "all", 1, **every(pictures)),
            turns("frame", 4),
            asks("another frame leaves them as they are", "decode", "all", 0, **every(pictures)),
            asks("and is made", "decode", "image", 1, out=values.out_of(pictures[3].value)),
            turns("frame", 99),
            asks("as does a frame there isn't", "decode", "all", 0, **every(pictures)),
            {"name": "which is refused", "request": {"node": "decode", "port": "image"},
             "expect": {"outcome": "error", "error": base.err("noFrame")["key"]}},
            turns("take", "stored"),
            asks("another way to take them makes them again", "decode", "all", 1, **every(parts)),
            {"name": "one of them", "request": {"node": "at", "port": "out"},
             "expect": {"outcome": "value", "out": values.out_of(parts[2].value)}},
            {"name": "a frame of each file", "request": {"node": "each", "port": "image"},
             "expect": {"outcome": "value", **every([pictures[1]] * 2), "lift": {"items": 2}}},
            {"name": "but not all of each", "request": {"node": "each", "port": "all"},
             "expect": {"outcome": "error", "error": "engine.errors.listOfLists"}},
            {"name": "nor does a wire bring them", "edit": {"connect": wire("each.all", "count.in")},
             "expect": {"refused": "engine.errors.listOfLists"}},
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    if not (args.check or args.write):
        parser.error("one of --check and --write")
    base.check_or_write({"image/decode/vectors/frames.json": {
        "source": "made: animations that Pillow writes, and each frame as Pillow reads it, on its canvas and alone "
                  "in a file of its own (" + SOURCE + ")",
        "made": f"python -B {SOURCE} --write", "cases": cases()},
        "graphs/image-all-frames.json": scenario()}, args.write)


if __name__ == "__main__":
    main()

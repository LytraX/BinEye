#!/usr/bin/env python3
"""The oracle of the pixel formats Pixels to bytes writes and of the BMPs Encode image writes: a model
of each from the rules in the ops' texts and Microsoft's documentation of bitmap headers.

  python -I -B scripts/bitsmixer/formats-oracle.py --check     the vectors as written, compared
  python -I -B scripts/bitsmixer/formats-oracle.py --write     writes them
  python -B scripts/bitsmixer/formats-oracle.py --others       numpy's rounding of every value, and
      Pillow's reading of every BMP
  python -B scripts/bitsmixer/formats-oracle.py --windows      every BMP opened by Windows' own decoder
      (WIC, through Windows PowerShell)

Nothing is taken from the engine. Pictures and their values are image-oracle.py's.
"""

import argparse
from fractions import Fraction
import importlib.util
import json
from pathlib import Path
import struct
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


b = load("bmp-oracle")
v = b.values
SOURCE = "scripts/bitsmixer/formats-oracle.py"
GREYS = ("grey8", "grey16le", "grey16be", "grey1")
SOURCES = [*v.FORMATS.items(), ("rgba16", v.RGBA16), ("index8", v.INDEX8)]


class Refused(Exception):
    def __init__(self, key, **values):
        super().__init__(key)
        self.key, self.values = key, {k: str(n) for k, n in values.items()}


# ---- Pixels to bytes --------------------------------------------------------------------------------

def narrow(value, most, bits):
    """The nearest number of so many bits, halves up"""
    return int(Fraction(value * (2 ** bits - 1), most) + Fraction(1, 2))


def pixel(fmt, px, most):
    """A pixel's bytes in a format of whole bytes"""
    r, g, bl, a = px
    if fmt in ("rgb565", "rgb555"):
        middle = 6 if fmt == "rgb565" else 5
        word = narrow(r, most, 5) << middle + 5 | narrow(g, most, middle) << 5 | narrow(bl, most, 5)
        return word.to_bytes(2, "little")
    if fmt in ("grey16le", "grey16be"):
        return narrow(r, most, 16).to_bytes(2, "little" if fmt == "grey16le" else "big")
    if fmt == "grey8":
        return bytes([narrow(r, most, 8)])
    by = {"r": r, "g": g, "b": bl, "a": a}
    return bytes(narrow(by[c], most, 8) for c in fmt)


def to_bytes(image, format="asIs", stride="auto", rowBytes=1024, bottomUp=False):
    if format == "asIs":
        return image.pixels
    rows, most = image.rows()
    packed = v.packed(v.FORMATS[format], image.width)
    step = {"auto": packed, "four": -(-packed // 4) * 4, "fixed": rowBytes}[stride]
    if step < packed:
        raise Refused("shortRow", needed=packed, rowBytes=step)
    out = []
    for y, row in enumerate(rows):
        for x, (r, g, bl, _) in enumerate(row):
            if format in GREYS and not r == g == bl or format == "grey1" and r not in (0, most):
                raise Refused("notBlackWhite" if format == "grey1" else "notGrey", x=x, y=y)
        if format == "grey1":
            bits = "".join("1" if px[0] else "0" for px in row).ljust(packed * 8, "0")
            line = int(bits, 2).to_bytes(packed, "big")
        else:
            line = b"".join(pixel(format, px, most) for px in row)
        out.append(line.ljust(step, b"\0"))
    return b"".join(reversed(out) if bottomUp else out)


# 200 × 31 / 255 is 24.3, 100 × 63 / 255 is 24.7 and 50 × 31 / 255 is 6.1: 11000 011001 00110 is C326.
# In 5 bits 100 is 12.2: 0 11000 01100 00110 is 6186
SMALL = v.Image(v.RGBA8, 2, 1, bytes.fromhex("C86432FF FFFFFF00"))
TWO = v.Image(v.RGB8, 1, 2, bytes.fromhex("010203 0A0B0C"))
HAND = [
    ("200, 100, 50 in 5, 6 and 5 bits", SMALL, {"format": "rgb565"}, "26C3 FFFF"),
    ("200, 100, 50 in 5 bits each", SMALL, {"format": "rgb555"}, "8661 FF7F"),
    ("blue first, its alpha kept", SMALL, {"format": "bgra"}, "3264C8FF FFFFFF00"),
    ("alpha left out, its colour kept", SMALL, {"format": "rgb"}, "C86432 FFFFFF"),
    ("no alpha is 255", TWO, {"format": "rgba"}, "010203FF 0A0B0CFF"),
    ("rows padded with zeros to 4 bytes", TWO, {"format": "bgr", "stride": "four"}, "03020100 0C0B0A00"),
    ("the bottom row first", TWO, {"format": "rgb", "bottomUp": True}, "0A0B0C 010203"),
    ("rows of 5 bytes", TWO, {"format": "rgb", "stride": "fixed", "rowBytes": 5}, "0102030000 0A0B0C0000"),
    # 0x80 × 257 is 0x8080
    ("8 bits in 16, low byte first", v.Image(v.GREY8, 3, 1, bytes.fromhex("0080FF")), {"format": "grey16le"},
     "0000 8080 FFFF"),
    ("8 bits in 16, a value that isn't its own mirror", v.Image(v.GREY16, 1, 1, bytes.fromhex("3412")),
     {"format": "grey16be"}, "1234"),
    # 0x0080 is 0.498 of 255 and 0x0081 is 0.502
    ("16 bits in 8, either side of a half", v.Image(v.GREY16, 2, 1, bytes.fromhex("80008100")),
     {"format": "grey8"}, "00 01"),
    ("nine pixels of 1 bit", v.Image(v.GREY8, 9, 1, bytes.fromhex("FF00FF0000000000FF")), {"format": "grey1"},
     "A0 80"),
    ("a palette's colours", v.Image(v.INDEX8, 2, 1, b"\1\0", palette=((9, 8, 7, 6), (1, 2, 3, 255))),
     {"format": "bgra"}, "030201FF 07080906"),
    ("the fourth byte that isn't alpha", v.Image(v.BGRA8, 1, 1, bytes.fromhex("03020100"), flags=v.OPAQUE),
     {"format": "rgba"}, "010203FF"),
]


def fitting(fmt, width, height, only, seed, **more):
    """A picture whose every pixel is grey, or black or white"""
    pick = v.random_bytes(width * height, seed)
    greys = [255 * (n & 1) if only == "bw" else n for n in pick]
    if fmt == v.INDEX8:
        few = [(0, 0, 0, 255), (255, 255, 255, 9)] if only == "bw" else [(n, n, n, n) for n in (0, 7, 99, 255)]
        return v.Image(fmt, width, height, bytes(n % len(few) for n in pick), palette=few, **more)
    if fmt == v.GREY1:
        return v.picture(fmt, width, height, seed=seed, **more)
    if fmt in (v.RGB565, v.RGB555):
        low = 6 if fmt == v.RGB565 else 5
        words = [n for n in range(1 << 10 + low)
                 if len({v.nearest(n >> 5 + low, 31), v.nearest(n >> 5 & 2 ** low - 1, 2 ** low - 1),
                         v.nearest(n & 31, 31)}) == 1 and (only != "bw" or n in (0, (1 << 10 + low) - 1))]
        data = b"".join(struct.pack("<H", words[n % len(words)]) for n in pick)
    elif fmt in (v.GREY16, v.GREY16BE):
        data = b"".join(struct.pack("<H", n * 257 if only == "bw" else n * 251 + 5) for n in greys)
    elif fmt == v.RGBA16:
        data = b"".join(struct.pack("<4H", *[n * 257 if only == "bw" else n * 251 + 5] * 3, 77) for n in greys)
    else:
        step = v.BITS[fmt] // 8
        data = b"".join(bytes([n] * min(step, 3) + [n ^ 1] * (step - 3)) for n in greys)
    return v.Image(fmt, width, height, data, **more)


def halves():
    """The 16-bit values on either side of every half between two numbers of 5, 6 and 8 bits"""
    out = sorted({n + k for most in (31, 63, 255) for step in range(most)
                  for n in ((2 * step + 1) * 65535 // (2 * most),) for k in (0, 1)})
    return v.Image(v.GREY16, len(out), 1, struct.pack(f"<{len(out)}H", *out))


SIZES = [(1, 1), (5, 1), (1, 4), (7, 3), (6, 2), (8, 2), (9, 3)]


def bytes_cases():
    def case(name, image, **params):
        out = {"name": name, "params": params, **v.image_in(image)}
        try:
            return {**out, "out": {"out": v.out_of(to_bytes(image, **params))}}
        except Refused as e:
            return {**out, "error": {"key": f"image.raw.to-bytes.errors.{e.key}", "values": e.values}}
    out = []
    for name, image, params, want in HAND:
        assert to_bytes(image, **params) == bytes.fromhex(want), name
        out.append(case(f"by hand: {name}", image, **params))
    n = 0
    for source, fmt in SOURCES:
        for target, to in v.FORMATS.items():
            w, h = SIZES[n % len(SIZES)]
            packed = v.packed(to, w)
            params = [{}, {"stride": "four", "bottomUp": True}, {"stride": "fixed", "rowBytes": packed},
                      {"stride": "fixed", "rowBytes": packed + 5, "bottomUp": True}, {"bottomUp": True}][n % 5]
            only = "bw" if target == "grey1" else "grey" if target in GREYS else None
            flags = v.BOTTOM_UP if n % 3 == 1 else 0
            more = {"palette": v.COLOURS} if fmt == v.INDEX8 and not only else {}
            image = fitting(fmt, w, h, only, n + 1, flags=flags) if only else \
                v.picture(fmt, w, h, seed=n + 1, flags=flags, **more)
            out.append(case(f"{source} to {target}, {w} × {h}", image, format=target, **params))
            n += 1
            if only and fmt != v.GREY1:
                more = {"palette": v.COLOURS} if fmt == v.INDEX8 else {}
                image = v.picture(fmt, 5, 3, seed=n, **more)
                out.append(case(f"{source} to {target}, noise", image, format=target, bottomUp=n % 2 == 0))
    for w in range(1, 5):
        out.append(case(f"bgr in fours, {w} pixels a row", v.picture(v.RGBA8, w, 2, seed=w), format="bgr", stride="four"))
    every = v.Image(v.GREY8, 256, 1, bytes(range(256)))
    for target in ("rgb565", "rgb555", "grey16le", "bgra"):
        out.append(case(f"every value of 8 bits to {target}", every, format=target))
    for target in ("rgb565", "rgb555", "grey8"):
        out.append(case(f"16 bits, either side of every half, to {target}", halves(), format=target))
    # Wrong in the first row's last pixel and in the last row: the first from the top is named
    two = bytes(9) + b"\1\2\3" + bytes(12) + b"\4\5\6" + bytes(9)
    for bottom in (False, True):
        words = ", bottom row first" if bottom else ""
        for target in ("grey8", "grey1"):
            out.append(case(f"the first pixel that isn't one of {target}'s{words}", v.Image(v.RGB8, 4, 3, two),
                            format=target, bottomUp=bottom))
    out.append(case("grey, but not black or white", v.Image(v.GREY8, 3, 1, b"\0\xff\xfe"), format="grey1"))
    out.append(case("16 bits a hair under white", v.Image(v.GREY16, 2, 1, b"\xff\xff\xfe\xff"), format="grey1"))
    out.append(case("16 bits that only 8 make grey", v.Image(v.RGBA16, 1, 1, struct.pack("<4H", 256, 257, 257, 0)),
                    format="grey8"))
    out.append(case("a row size under a row's pixels", v.picture(v.RGBA8, 3, 2), format="rgb", stride="fixed",
                    rowBytes=8))
    out.append(case("rows as they lie have no row size", v.picture(v.RGBA8, 3, 2), stride="fixed", rowBytes=1))
    out.append(case("rows of 200,000 bytes, bottom row first", v.picture(v.RGBA8, 3, 3), format="rgb", stride="fixed",
                    rowBytes=200_000, bottomUp=True))
    big = v.spilled()
    out.append({**case(f"{v.SPILLED} to rgb565", big, format="rgb565", stride="four", bottomUp=True), "budget": v.BUDGET})
    wrong = v.index_error()
    out.append({**wrong, "params": {"format": "rgb"}})
    return out + [{**r, "params": {"format": "grey1"}} for r in v.refusals()]


# ---- BMP ---------------------------------------------------------------------------------------------

def bmp(image, colours="stop"):
    """The smallest kind that holds the picture: the header, the masks or the palette, and the rows"""
    rows, most = image.rows()
    if most == 65535 and colours == "stop":
        raise Refused("deep")
    masks, palette, size = (), (), 40
    alpha = image.fmt in (v.RGBA8, v.BGRA8, v.RGBA16) and not image.flags & v.OPAQUE
    # Of the pixels, with the 8 bits the file has
    alpha = alpha and any(x != 255 for x in to_bytes(image, "rgba")[3::4])
    if image.fmt == v.INDEX8:
        alpha = any(c[3] != 255 for c in image.palette)
    if image.fmt == v.GREY1:
        bits, palette, target = 1, [(0, 0, 0), (255, 255, 255)], "grey1"
    elif image.fmt in (v.GREY8, v.GREY16, v.GREY16BE):
        bits, palette, target = 8, [(n, n, n) for n in range(256)], "grey8"
    elif image.fmt == v.INDEX8 and not alpha:
        bits, palette, target = 8, [c[:3] for c in image.palette], None
    elif image.fmt == v.RGB565:
        bits, masks, target = 16, b.RGB565, "rgb565"
    elif image.fmt == v.RGB555:
        bits, masks, target = 16, b.RGB555, "rgb555"
    elif alpha:
        bits, masks, target, size = 32, (*b.RGB888, 0xFF000000), "bgra", 108
    else:
        bits, target = 24, "bgr"
    if target:
        pixels = to_bytes(image, target, "four", bottomUp=True)
    else:
        stored = [image.pixels[(image.height - 1 - y if image.flags & v.BOTTOM_UP else y) * image.row_bytes:]
                  [:image.width] for y in range(image.height)]
        pixels = b"".join(line.ljust(-(-image.width // 4) * 4, b"\0") for line in reversed(stored))
    table = b"".join(bytes((c[2], c[1], c[0], 0)) for c in palette)
    head = struct.pack("<IiiHHIIiiII", size, image.width, image.height, 1, bits, 3 if masks else 0, len(pixels), 0, 0,
                       len(palette), 0) + b"".join(struct.pack("<I", m) for m in masks)
    if size == 108:
        head += b" niW" + bytes(48)  # LCS_WINDOWS_COLOR_SPACE is 'Win ' as a number
    first = 14 + len(head) + len(table)
    return b"BM" + struct.pack("<IHHI", first + len(pixels), 0, 0, first) + head + table + pixels


# 2 × 2 pixels of BGR, the blue one top left: the file by hand
BMP_BY_HAND = ("424D 46000000 0000 0000 36000000 28000000 02000000 02000000 0100 1800 00000000 10000000 00000000"
               " 00000000 00000000 00000000 808080 FFFFFF 0000 FF0000 0000FF 0000")


def written():
    """The pictures written as BMPs"""
    out = [(name, image) for name, image in v.pictures()]
    out += [(f"grey 8, {w} pixels a row", v.picture(v.GREY8, w, 2, seed=w)) for w in range(1, 5)]
    out += [(f"1 bit, {w} pixels a row", v.picture(v.GREY1, w, 2, seed=w)) for w in (8, 31, 32, 33)]
    out += [("a palette without clear colours", v.picture(v.INDEX8, 5, 4, 7, 3, palette=[c[:3] + (255,) for c in v.COLOURS],
                                                          flags=v.BOTTOM_UP)),
            ("a clear colour that no pixel has", v.Image(v.INDEX8, 2, 1, b"\0\0", palette=[(1, 2, 3, 255), (4, 5, 6, 254)])),
            ("RGBA whose every pixel is opaque", v.Image(v.RGBA8, 2, 1, bytes.fromhex("010203FF040506FF"))),
            ("only the last pixel isn't opaque", v.Image(v.RGBA8, 2, 2, bytes.fromhex("010203FF040506FF070809FF0A0B0CFE"))),
            ("BGRA, only the first pixel isn't opaque", v.Image(v.BGRA8, 2, 1, bytes.fromhex("01020300040506FF"))),
            ("16 bits, an alpha whose nearest is 255", v.Image(v.RGBA16, 1, 1, bytes.fromhex("010002000300 80FF"))),
            ("16 bits, an alpha whose nearest is 254", v.Image(v.RGBA16, 1, 1, bytes.fromhex("010002000300 7EFF")))]
    return out


def bmp_cases():
    def case(name, image, **params):
        out = {"name": name, "params": {"format": "bmp", **params}, **v.image_in(image)}
        try:
            return {**out, "out": {"out": v.out_of(bmp(image, **params))}}
        except Refused as e:
            return {**out, "error": {"key": f"image.file.encode.errors.{e.key}"}}
    hand = v.Image(v.BGR8, 2, 2, bytes.fromhex("FF00000000FF808080FFFFFF"))
    assert bmp(hand) == bytes.fromhex(BMP_BY_HAND)
    assert bmp(v.Image(v.RGB565, 3, 2, bytes.fromhex(v.COLOURS565))) == bytes.fromhex(v.COLOURS565_BMP)
    out = [case("by hand: 2 × 2 pixels of 24 bits", hand)]
    for name, image in written():
        deep = image.rows()[1] == 65535
        out.append(case(name, image, **({"colours": "reduce"} if deep else {})))
    for name, fmt in (("grey16le", v.GREY16), ("grey16be", v.GREY16BE), ("rgba16", v.RGBA16)):
        out.append(case(f"{name}: 16 bits a channel", v.picture(fmt, 2, 2)))
    out.append(case("16 bits, either side of every half", halves(), colours="reduce"))
    out.append({**case(v.SPILLED, v.spilled()), "budget": v.BUDGET})
    return out + [{**r, "params": {"format": "bmp"}} for r in (v.index_error(), *v.refusals())]


def read_cases():
    """What Decode image makes of each of them"""
    out = []
    for name, image in written():
        blob = bmp(image, "reduce")
        rows = image.rgba8()
        if image.fmt == v.INDEX8 and all(c[3] == 255 for c in image.palette):
            step = lambda y: image.height - 1 - y if image.flags & v.BOTTOM_UP else y
            lines = [list(image.pixels[step(y) * image.row_bytes:][:image.width]) for y in range(image.height)]
            back = b.image_of(lines, [c[:3] for c in image.palette])
        elif image.fmt == v.GREY1:
            back = b.image_of([[px[0] // 255 for px in r] for r in rows], [(0, 0, 0), (255, 255, 255)])
        elif image.fmt in (v.GREY8, v.GREY16, v.GREY16BE):
            back = b.image_of([[px[0] for px in r] for r in rows], [(n, n, n) for n in range(256)])
        else:
            back = b.image_of(rows)
        assert back.rgba8() == rows, name
        out.append(b.case(f"as Encode image writes it: {name}", blob, back))
    return out


# ---- the other readers -------------------------------------------------------------------------------

def files_and_pixels():
    b.CASES.clear()
    read_cases()
    return [(name.split(": ", 1)[1], blob, image) for name, (blob, image) in b.CASES.items()]


def check_others():
    import io
    import numpy
    from PIL import Image as Pillow
    for most, kind in ((255, "8"), (65535, "16")):
        every = numpy.arange(most + 1, dtype=numpy.uint64)
        for bits in (5, 6, 8, 16):
            to = 2 ** bits - 1
            ours = [narrow(n, most, bits) for n in range(most + 1)]
            assert (numpy.floor(every * to / most + 0.5) == ours).all(), (kind, bits)
    print("numpy: every value of 8 and 16 bits to 5, 6, 8 and 16 the same")
    same = 0
    for name, blob, image in files_and_pixels():
        got = numpy.asarray(Pillow.open(io.BytesIO(blob)).convert("RGBA")).astype(int)
        want = numpy.array(image.rgba8())
        if (got == want).all():
            same += 1
        else:
            print(f"  Pillow, {name}: up to {abs(got - want).max()} apart")
    print(f"Pillow: {same} BMPs read the same")


WIC = r"""
param($Folder)
Add-Type -AssemblyName PresentationCore, WindowsBase
Get-ChildItem $Folder -Filter *.bmp | ForEach-Object {
  $s = [IO.File]::OpenRead($_.FullName)
  $f = [Windows.Media.Imaging.BitmapDecoder]::Create($s, 'PreservePixelFormat', 'OnLoad').Frames[0]
  $c = New-Object Windows.Media.Imaging.FormatConvertedBitmap $f, ([Windows.Media.PixelFormats]::Bgra32), $null, 0
  $px = New-Object byte[] ($c.PixelWidth * $c.PixelHeight * 4)
  $c.CopyPixels($px, $c.PixelWidth * 4, 0)
  [IO.File]::WriteAllBytes($_.FullName + '.px', $px)
  "$($_.BaseName) $($f.Format) $($c.PixelWidth) $($c.PixelHeight)"
  $s.Close()
}
"""


def check_windows():
    items = files_and_pixels()
    with tempfile.TemporaryDirectory() as folder:
        folder = Path(folder)
        for i, (_, blob, _) in enumerate(items):
            (folder / f"{i:03}.bmp").write_bytes(blob)
        (folder / "wic.ps1").write_text(WIC, encoding="utf-8")
        done = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(folder / "wic.ps1"),
                               str(folder)], capture_output=True, text=True)
        assert done.returncode == 0 and not done.stderr, done.stderr
        kinds = [line.split() for line in done.stdout.splitlines() if line]
        assert len(kinds) == len(items), "a BMP that Windows didn't open"
        same, seen = 0, {}
        for (name, _, image), (_, kind, w, h) in zip(items, kinds):
            assert (int(w), int(h)) == (image.width, image.height), name
            i = items.index(next(item for item in items if item[0] == name))
            px = (folder / f"{i:03}.bmp.px").read_bytes()
            got = [(px[k + 2], px[k + 1], px[k], px[k + 3]) for k in range(0, len(px), 4)]
            want = [px for row in image.rgba8() for px in row]
            apart = max(abs(x - y) for a, c in zip(got, want) for x, y in zip(a, c))
            seen.setdefault(kind, []).append(apart)
            same += not apart
    for kind, apart in seen.items():
        print(f"  {kind}: {len(apart)} opened, up to {max(apart)} apart")
    print(f"Windows: {len(items)} BMPs opened, {same} the same in every pixel")


# ---- the files ---------------------------------------------------------------------------------------

def files():
    def doc(cases, what):
        names = [c["name"] for c in cases]
        assert len(set(names)) == len(names), sorted(n for n in names if names.count(n) > 1)
        return {"source": f"{what}, by {SOURCE}, from the rules in the op's texts; the first by hand",
                "made": f"python -I -B {SOURCE} --write", "cases": cases}
    return {"image/to-bytes/vectors/formats.json": doc(bytes_cases(), "a picture's pixels in each format"),
            "image/encode/vectors/bmp.json": doc(bmp_cases(), "BMPs by Microsoft's documentation of bitmap headers"),
            "image/decode/vectors/bmp-written.json": doc(read_cases(), "the BMPs of Encode image's vectors, read")}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for name in ("check", "write", "others", "windows"):
        parser.add_argument(f"--{name}", action="store_true")
    args = parser.parse_args()
    if not any(vars(args).values()):
        parser.error("one of --check, --write, --others and --windows")
    if args.others:
        check_others()
    if args.windows:
        check_windows()
    if args.check or args.write:
        for name, want in files().items():
            path = v.OPS / name
            text = json.dumps(want, ensure_ascii=False, indent=2) + "\n"
            if args.write:
                path.write_text(text, encoding="utf-8", newline="\n")
            else:
                assert path.read_text(encoding="utf-8") == text, name
            print(f"{name}: {len(want['cases'])}, {len(text) >> 10} KB")


if __name__ == "__main__":
    main()

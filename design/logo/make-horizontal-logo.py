#!/usr/bin/env python3
"""Generate the BinEye horizontal logo and the watermark paths of the calculator export.

Outputs (all written by this script, do not edit by hand):
  - design/logo/SVG/bineye-logo-horizontal.svg         name in the brand green gradient, general use
  - design/logo/SVG/bineye-logo-horizontal-dark.svg    white name, for dark backgrounds
  - design/logo/SVG/bineye-logo-horizontal-light.svg   ink name, for light backgrounds
  - src-app/features/tools/words/features/calculator/export/watermark-logo.ts
        the watermark's vector paths and geometry, embedded in the app at build time

The mark is the three paths of design/logo/SVG/bineye-text-logo.svg (path6-path8, the square with
the bracket) with their gradients, unchanged. The name "BinEye" (Exo 2 Italic 800) and the line
bineye.lytrax.io (Exo 2 Italic 500) are converted to outlines here, so no font is needed to show
the logo.

Font: Exo 2, SIL Open Font License 1.1, (c) The Exo 2 Authors, from Google Fonts
(https://github.com/google/fonts, ofl/exo2). The font files are NOT part of this repository's
commit; they live in design/fonts/Exo_2/static/ (with its OFL.txt). Run from the repository root:

    python design/logo/make-horizontal-logo.py

Needs Python with fontTools (pip install fonttools). Output is deterministic.
"""

import json
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
FONTS = ROOT / "design" / "fonts" / "Exo_2" / "static"
OUT_SVG = ROOT / "design" / "logo" / "SVG"
OUT_TS = ROOT / "src-app" / "features" / "tools" / "words" / "features" / "calculator" / "export" / "watermark-logo.ts"

# --- the mark (from design/logo/SVG/bineye-text-logo.svg, unchanged) ---

# its square spans y 9..312; the group moves its top edge to y 0 (the gradients, userSpaceOnUse,
# follow the group and move with it)
MARK_SHIFT = "0 -9"
MARK_X = 303.0
MARK_H = 303.0

MARK_PATHS = [
    (
        "mg1",
        "M0,9h181.8c66.9,0,121.2,54.3,121.2,121.2v181.8H121.2C54.3,312,0,257.7,0,190.8V9Z",
    ),
    (
        "mg2",
        "M229.9,95.6c-2.2-2.8-4.9-4.9-8.3-6.6-3.3-1.6-7-2.4-10.9-2.4h-37.6l-7,34.5h23.4"
        "l-22.9,113.9h44.6l23.8-119c.8-3.8.8-7.5-.2-11-1-3.5-2.6-6.7-4.8-9.5h0Z",
    ),
    (
        "mg3",
        "M114.7,194.6l13.8-69.4c.3-1.1.9-2.1,1.8-2.9.9-.8,1.9-1.2,3.1-1.2h18.3l7-34.5h-46.7c-5.9,0-11.2,1.8-15.7,5.5s-7.4,8.5-8.5,14.4l-19.9,98.8c-.7,3.8-.6,7.5.4,11.2,1,3.6,2.6,6.8,4.8,9.5,2.2,2.8,4.9,4.9,8.3,6.6s7,2.4,10.9,2.4h59.8l6.9-34.5h-39.4c-1.5,0-2.8-.6-3.8-1.9-1-1.1-1.3-2.5-1.1-4h0Z",
    ),
]

# the mark's gradients, as in the source file (mg3 repeats mg2's stops instead of an xlink:href)
MARK_GRADIENT_TRANSFORM = "translate(0 324) scale(1 -1)"
MARK_STOPS_DARK = [(0, "#5b5945"), (0.5, "#242021"), (0.8, "#231f20"), (1, "#383536")]
MARK_STOPS_GLOW = [(0, "#fcff00"), (0.2, "#fff900"), (0.5, "#cbff00"), (0.8, "#c0ff00"), (1, "#76ff20")]

# the brand gradient of the name in the default file (the wordmark gradient of the source file,
# spread over the name's own box)
BRAND_STOPS = [(0, "#24e900"), (0.1, "#1ee903"), (0.3, "#0de90c"), (0.4, "#00e915"), (1, "#00ff42")]

# --- the text (the user's design of 2026-11-01, candidate "Exo 2 Italic") ---

NAME_TEXT = "BinEye"
LINE_TEXT = "bineye.lytrax.io"
NAME_FONT = FONTS / "Exo2-ExtraBoldItalic.ttf"  # Exo 2 Italic, weight 800
LINE_FONT = FONTS / "Exo2-MediumItalic.ttf"  # Exo 2 Italic, weight 500

CAP_RATIO = 0.45  # the name's cap height as a share of the mark's height
LINE_RATIO = 3  # the name's font size divided by the line's
MARK_TEXT_GAP = 40.0  # the mark's right edge to the text's left edge
BASELINE_GAP = 84.0  # the name's baseline to the line's baseline (clears the y's tail of the line)
MARGIN = 4.0  # the viewBox's margin around the artwork

# name white on dark, name ink on light (the export watermark uses these two)
VARIANTS = {
    "dark": {"name": "#ffffff", "line": "#b9c4b5"},
    "light": {"name": "#1b1f1a", "line": "#4d574a"},
}
DEFAULT_LINE = "#b9c4b5"


def r(n):
    """Round to 2 decimals, trim the trailing zeros"""
    s = f"{round(n + 0, 2):.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def round_path(d):
    """Every number of path data rounded to 2 decimals"""
    import re

    return re.sub(r"-?\d+(?:\.\d+)?", lambda m: r(float(m.group())), d)


def text_path(font_path, text, size, x, y):
    """The text as one path: each glyph scaled to `size` px, pen-placed from (x, y) baseline"""
    font = TTFont(font_path)
    upm = font["head"].unitsPerEm
    glyphs = font.getGlyphSet()
    metrics = font["hmtx"]
    cmap = font.getBestCmap()
    pen = SVGPathPen(glyphs)
    pen_x = x
    for ch in text:
        name = cmap[ord(ch)]
        tpen = TransformPen(pen, (size / upm, 0, 0, -size / upm, pen_x, y))
        glyphs[name].draw(tpen)
        pen_x += metrics[name][0] * size / upm
    return round_path(pen.getCommands()), pen_x - x, font["OS/2"].sCapHeight


def ts_str(s):
    """A TypeScript single-quoted string literal, as prettier writes them"""
    if "'" not in s:
        return "'" + s.replace("\\", "\\\\") + "'"
    return json.dumps(s)


def gradient_stops(stops):
    return "".join(f'<stop offset="{r(o)}" stop-color="{c}"/>' for o, c in stops)


def main():
    # the name at its cap height of CAP_RATIO of the mark; the line a LINE_RATIO part of its size
    name_size = MARK_H * CAP_RATIO * 1000 / 690  # 690: Exo 2's cap height per 1000 upm
    line_size = name_size / LINE_RATIO
    cap_name = name_size * 690 / 1000
    desc_line = line_size * 206 / 1000  # Exo 2's descender depth per 1000 upm (the y of the line)

    # the block of the two lines is centred on the mark; both start at the same left edge
    text_x = MARK_X + MARK_TEXT_GAP
    name_y = (MARK_H + cap_name - BASELINE_GAP - desc_line) / 2
    line_y = name_y + BASELINE_GAP

    name_d, name_w, _ = text_path(NAME_FONT, NAME_TEXT, name_size, text_x, name_y)
    line_d, line_w, _ = text_path(LINE_FONT, LINE_TEXT, line_size, text_x, line_y)

    width = text_x + max(name_w, line_w)
    vb = f"{r(-MARGIN)} {r(-MARGIN)} {r(width + 2 * MARGIN)} {r(MARK_H + 2 * MARGIN)}"

    defs_common = (
        f'<radialGradient id="{{p}}1" cx="151.5" cy="163.5" fx="151.5" fy="163.5" r="151.5"'
        f' gradientTransform="{MARK_GRADIENT_TRANSFORM}" gradientUnits="userSpaceOnUse">'
        f"{gradient_stops(MARK_STOPS_GLOW)}</radialGradient>"
        f'<linearGradient id="{{p}}2" x1="166" y1="163.2" x2="235.4" y2="163.2"'
        f' gradientTransform="{MARK_GRADIENT_TRANSFORM}" gradientUnits="userSpaceOnUse">'
        f"{gradient_stops(MARK_STOPS_DARK)}</linearGradient>"
        f'<linearGradient id="{{p}}3" x1="113.3" y1="89" x2="113.3" y2="237.5"'
        f' gradientTransform="{MARK_GRADIENT_TRANSFORM}" gradientUnits="userSpaceOnUse">'
        f"{gradient_stops(MARK_STOPS_DARK)}</linearGradient>"
    )
    mark = "".join(f'<path fill="url(#{gid})" d="{d}"/>' for gid, d in MARK_PATHS)

    header = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<!-- BinEye horizontal logo. The mark: the three paths of bineye-text-logo.svg with their\n"
        '     gradients, unchanged. "BinEye" in Exo 2 Italic 800 and bineye.lytrax.io in Exo 2\n'
        "     Italic 500, converted to outlines (Exo 2, SIL OFL 1.1, Google Fonts, ofl/exo2).\n"
        "     Generated by design/logo/make-horizontal-logo.py -->\n"
    )

    def svg(name_fill, line_fill, extra_defs=""):
        return (
            header
            + f'<svg xmlns="http://www.w3.org/2000/svg" width="{r(width + 2 * MARGIN)}"'
            + f' height="{r(MARK_H + 2 * MARGIN)}" viewBox="{vb}">\n'
            + f"  <defs>{defs_common.format(p='mg')}{extra_defs}</defs>\n"
            + f'  <g transform="translate({MARK_SHIFT})">{mark}</g>\n'
            + f'  <path fill="{name_fill}" d="{name_d}"/>\n'
            + f'  <path fill="{line_fill}" d="{line_d}"/>\n'
            + "</svg>\n"
        )

    brand = (
        f'<linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="{r(text_x)}"'
        f' y1="{r(name_y - cap_name / 2)}" x2="{r(text_x + name_w)}" y2="{r(name_y - cap_name / 2)}">'
        f"{gradient_stops(BRAND_STOPS)}</linearGradient>"
    )
    OUT_SVG.mkdir(parents=True, exist_ok=True)
    (OUT_SVG / "bineye-logo-horizontal.svg").write_text(
        svg("url(#bg)", DEFAULT_LINE, brand), encoding="utf-8", newline="\n"
    )
    (OUT_SVG / "bineye-logo-horizontal-dark.svg").write_text(
        svg(VARIANTS["dark"]["name"], VARIANTS["dark"]["line"]), encoding="utf-8", newline="\n"
    )
    (OUT_SVG / "bineye-logo-horizontal-light.svg").write_text(
        svg(VARIANTS["light"]["name"], VARIANTS["light"]["line"]), encoding="utf-8", newline="\n"
    )

    # the module the app embeds at build time: the same artwork, with ids of its own (bwg...) so it
    # cannot collide with the ids a rendered scene gives its defs (g1..., c1-1...)
    ts = f"""/**
 * The BinEye horizontal logo as vector paths, for the watermark of the calculator exports: the
 * mark of bineye-text-logo.svg and the Outlined Exo 2 Italic name and line (SIL OFL 1.1, Google
 * Fonts, ofl/exo2), in the logo's own unit space (the mark square is 303 units high).
 *
 * GENERATED by design/logo/make-horizontal-logo.py (its header names the font files), together
 * with the SVG files of design/logo/SVG/ - regenerate all four with
 * `python design/logo/make-horizontal-logo.py`, do not edit by hand.
 */
export const WATERMARK_LOGO = {{
  /** The logo's box in units, without the SVG's margin */
  width: {r(width)},
  height: {r(MARK_H)},
  /** The mark moved up to the 9 units the source leaves above it (its gradients follow) */
  markTranslate: '{MARK_SHIFT}',
  /** The mark's gradients, with ids no export draws (bwg...) */
  defs: {ts_str(defs_common.format(p='bwg'))},
  /** The mark's three paths */
  mark: {ts_str(mark.replace('#mg', '#bwg'))},
  /** "BinEye", filled with the variant's name colour */
  name: {ts_str(name_d)},
  /** "bineye.lytrax.io", filled with the variant's line colour */
  line: {ts_str(line_d)},
  /** The export watermark's two colour variants: `dark` on dark backgrounds, `light` on light */
  variants: {{
    dark: {{ name: '{VARIANTS['dark']['name']}', line: '{VARIANTS['dark']['line']}' }},
    light: {{ name: '{VARIANTS['light']['name']}', line: '{VARIANTS['light']['line']}' }},
  }},
}} as const;
"""
    OUT_TS.write_text(ts, encoding="utf-8", newline="\n")

    print(f"width {r(width)} x {r(MARK_H)} units, name at {r(name_size)} px, line at {r(line_size)} px")
    for out in OUT_SVG.glob("bineye-logo-horizontal*.svg"):
        print(out.relative_to(ROOT), out.stat().st_size, "bytes")
    print(OUT_TS.relative_to(ROOT), OUT_TS.stat().st_size, "bytes")


if __name__ == "__main__":
    main()

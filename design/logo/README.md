# BinEye logo

The three files of `SVG/bineye-logo-horizontal*.svg` are the horizontal logo: the mark (the square
with the bracket, from `SVG/bineye-text-logo.svg` - its paths and gradients unchanged) and, to its
right, "BinEye" in Exo 2 Italic 800 with `bineye.lytrax.io` below it in Exo 2 Italic 500, all text
converted to outlines, so no font is needed to show it.

| File | For |
| --- | --- |
| `SVG/bineye-logo-horizontal.svg` | general use: the name in the brand green gradient |
| `SVG/bineye-logo-horizontal-dark.svg` | dark backgrounds: the name white, the line `#b9c4b5` |
| `SVG/bineye-logo-horizontal-light.svg` | light backgrounds: the name ink `#1b1f1a`, the line `#4d574a` |

`make-horizontal-logo.py` generates all three - and the paths the app embeds as the watermark of
the calculator exports (`src-app/.../calculator/export/watermark-logo.ts`) - from the Exo 2 font
files of `design/fonts/Exo_2/static/`. Run it from the repository root with Python + fontTools:

```
python design/logo/make-horizontal-logo.py
```

Exo 2 is licensed under the SIL Open Font License 1.1 ((c) The Exo 2 Authors), from Google Fonts
(<https://github.com/google/fonts>, `ofl/exo2`); its `OFL.txt` sits next to the font files, which
are not committed. Only these files of `design/logo/` are in git; the rest of `design/` is not.

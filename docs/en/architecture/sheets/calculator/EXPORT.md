Status: Approved (2026-10-28). The open questions were answered as recommended. Built: task 25
(scene, walker, renderer), task 26 (CSS features, canvas drawers, skip markers), task 27 (Export
menu, web saving), task 28 (e2e scripts, fixtures, golden SVGs) and task 29 (desktop binary write,
file I/O fixes, pick-first saving). Task 30 (VS Code) was built as task 41 (E2).

# Sheet Export

How a node sheet becomes an SVG or PNG file: Words' calculator sheet and BitsMixer's sheet, by one
pipeline. Where node content comes from, what each kind exports, the Export menu, what signs the
file, file output per host, and how export is tested. The document began as the calculator's spec,
so its decisions and its examples are the calculator's; what is BitsMixer's own is in
[BitsMixer's sheet](#bitsmixers-sheet). It replaces the per-kind export (`exportContent`, removed in
task 25). Read
[Rendering and Performance](RENDERING_AND_PERFORMANCE.md) and the
[node canvas library](../../node-canvas/README.md) first: export relies on its coordinate spaces and
measurement. The whole pipeline and the Export menu are the library's
(`src-app/features/node-canvas/export/` and `ui/export-menu.tsx`,
[Export](../../node-canvas/README.md#export)), for any tool on a node canvas. A tool gives the sheet
shown (its engine, its nodes, its name, how to clear the pointer's marks: `ExportedSheet`), keeps the
PNG scale in its settings, and draws its kinds' bodies.

**A file shows everything on the sheet**: keys and passwords too, wherever the sheet shows them.
Nothing is left out or covered for being secret.

## Summary of decisions

1. **Content comes from the mounted DOM, measured, drawn as native SVG** (approach b below, built as
   one shared walker). Frames, content, dots and lines are all read from what the sheet shows, so
   the export matches the screen by construction. There are no estimated layouts anymore.
2. **Kinds write no export code.** `exportContent` leaves the registry. A kind only marks elements
   to skip (action controls) and, if it adds a new canvas component, registers that canvas's vector
   drawer once.
3. **One SVG pipeline; PNG is the SVG rasterised.** No `foreignObject` anywhere.
4. **Inter is embedded** in the SVG (`@font-face`, latin woff2), so the PNG and browsers render the
   app's font; editors fall back through the font stack.
5. **One Export menu** in the toolbar: SVG, PNG, PNG scale.
6. **Every host saves through a save dialog**: the browser's File System Access picker, a new
   binary-write binding on the desktop, a message to the extension in VS Code.
7. **No external tools at run time.** Export runs entirely in the app (DOM measurement, SVG
   written in TypeScript, PNG through the webview's canvas). Inkscape appears in this spec only as
   a target viewer the SVG must open in, and as an optional developer check in the e2e script.

## Content approach

### What was compared

The prototype (task 24) loaded a sheet
with every kind, empty states and red ports (`all-kinds.words.bineye`) into Chrome Beta 157 over
CDP, and exported it three ways:

- **a. Estimated layouts per kind (today).** Frames, dots and lines come from the engine; each kind
  redraws its body from estimated positions (`exportContent.render`).
- **b. Measured rects.** Content is drawn as native SVG elements (`rect`, `text`, `path`) at rects
  measured from the mounted node's DOM, the way the engine measures anchors. The prototype is one
  generic walker: boxes, text runs, input values, inline icons, canvases.
- **c. DOM capture.** Each node's DOM, cloned with inlined computed styles, inside an SVG
  `foreignObject`.

Each PNG (scale 1) was compared per node with a screenshot of the node at 100% zoom. The metric is
the share of pixels whose largest channel difference is above 48, so anti-aliasing is tolerated.
The full table is in the evidence (`out/chrome-compare.md`).

| | a. Estimated (today) | b. Measured (prototype) | c. DOM capture |
| --- | --- | --- | --- |
| Mean of 28 nodes | **14.0 %** | **4.6 %** | **3.4 %** |
| Worst node | 31.4 % (unknown kind) | 19.6 % (Color32 mapper: gradients not handled yet) | 6.3 % |
| Kinds with empty or wrong bodies | 9 of 13 | none (gaps are CSS features, see below) | none |
| Opens in Inkscape 1.4 | yes | **yes, complete** | **no: only the lines; every `foreignObject` is dropped** |
| SVG size (28 nodes) | 159 KB | 187 KB with canvases as PNG images; 112 KB without them (31 KB font included); vector canvases add about what today's export spends on them | **24 MB** (inlined computed styles) |
| PNG through `blob:` URL | yes | yes | **no: canvas tainted, `SecurityError`** (Chrome 157, Edge 156) |
| Zoom at export time | no effect | no effect (same 459 primitives at 46 %, 100 %, 250 %, numbers within 0.01 px) | canvases are bitmaps at the screen zoom: blurry at PNG 2× unless swapped |
| Cost per new kind | a renderer + size estimates + anchor estimates (each audit gap was one) | none, unless it adds a canvas component or a CSS feature the walker lacks | none |

The b prototype's remaining gaps are CSS features the walker didn't handle yet, each solved once
for all kinds:
- `linear-gradient` backgrounds (the color sliders);
- the alpha checkerboard;
- the 45° rotation of diamond ports;
- borders per side and the node shadow;
- the hidden value of range inputs and of the Joy `Select`, which leaked as text.

All of them are handled since tasks 25 (hidden values) and 26 (the rest).

### Findings that decide it

- **`foreignObject` is not portable.** Inkscape 1.4 renders nothing of it (verified:
  `out/inkscape-chrome-c-dom-font.png`). Illustrator and most non-browser SVG tools don't support
  it either (not tested here; Illustrator isn't installed). An SVG export people can't open in an
  editor fails the purpose of SVG.
- **`foreignObject` taints the canvas when loaded from a `blob:` URL**, in Chrome 157 and in Edge 156
  (WebView2's engine). A `data:` URL works in both (`out/chrome-engine-test.json`,
  `out/edge-engine-test.json`). Today's `svgBlobToPng` uses a `blob:` URL.
- **Web fonts don't reach SVG drawn through `<img>`** (the PNG path) unless embedded. A 16 px Inter
  string: 289 px in the page, 270 px in an `<img>` SVG without the font (another font), 286 px of
  ink with Inter embedded (`out/chrome-font-test.json`). The same holds for b and c.
- **Every node of the shown sheet is mounted and measured.** The sheet renders all nodes (no
  culling; the 28-node fixture at fit-to-content had all 28 measured, off-screen ones included), and
  the engine measures layout size, so zoom cancels out. One `CalculatorSheet` is mounted and it
  shows the active calculator sheet; export runs from that sheet's toolbar. A sheet that isn't
  shown can't be exported, so "unmounted nodes" only means "right after a load, before the first
  measurement" (see [Preparing](#1-prepare)).

### Recommendation: b, as one shared walker

b matches the screen as closely as c once its CSS rules are complete, and it produces SVG that
editors open, at a fraction of the size. Approach a can't match the screen except by re-implementing
each kind's layout, which is why every audit export finding (E1–E7) exists, and every new kind adds
to it.

**No mix.** c for PNG plus b for SVG would give two pipelines that disagree, and c's PNG advantage
disappears as the walker's CSS rules are completed. a remains only as history: there is no case left
for estimates (unmeasured nodes don't occur, see above).

**Per kind or shared?** The task framed b as "renderers stay per kind behind `exportContent`". The
prototype shows a shared walker gets every kind right without per-kind code, and the per-kind
remainder is tiny: canvases (five shared components, each with a draw function that already takes a
2D context) and controls to skip. So the renderer is shared, and per-kind input is declarative
(markers in the component), not an export renderer.

### Risks of b and their mitigations

| Risk | Mitigation |
| --- | --- |
| A CSS feature the walker doesn't translate (new gradient, filter, pseudo-element) | The walker warns once per element in development when it meets an unsupported style (`background-image` other than the supported ones, `::before`/`::after` content, `filter`, a transform other than rotate). The e2e comparison (≤ 6 % per node) catches a gap on the fixture. |
| Transient state leaks into the file: hover highlight, focus caret, a hovered Integer Words value, an open select list | Before capture: blur the active element, clear `hoveredPointId` and connection state, wait two frames. The walker walks only inside node roots (portals such as open lists are outside). Kinds mark hover-only elements `data-export="skip"`. |
| Text shifts when the viewer lacks the font | Text is anchored as its block aligns it (`text-anchor="middle"` at the run's centre for centred text), so a fallback font grows or shrinks around the same point instead of drifting right. |
| A canvas without a registered drawer | It is exported as an `<image>` of its bitmap (correct but not vector, blurry above 1×), with a development warning. One the browser doesn't give back shows as an empty frame. |
| Wrapped text | The walker splits a text node into line boxes (`Range.getClientRects`, one `<text>` per line). |
| Export runs before the first measurement after a load | The export waits until the engine has a layout for every node (two frames, then a short timeout); after that it fails with "Nodes are not measured yet". |

## Architecture

```
ExportMenu in the tool's view bar                                     ui/export-menu.tsx
  └─ the tool's save function → saveSheetExport(sheet, format, scale) → { status, scale }
       0. pick        the host's save dialog first; a cancel stops here       save-export.ts
       1. prepare     blur, clear hover/connection state, await transitions and layouts
       2. measure     DOM ─► ExportScene (plain data, world coordinates)   measure-scene.ts
       3. render      ExportScene ─► SVG string (pure, deterministic)     render-svg.ts
       4. rasterise   SVG ─► PNG (data: URL ─► <img> ─► canvas)            rasterize.ts (PNG only)
          sign        the metadata: with the SVG, or the PNG's text chunks  metadata.ts
       5. write       to the picked file, per host                          save-export.ts
```

Files (all in the node canvas library's `src-app/features/node-canvas/export/`, except the two
tools' own):

| File | Role |
| --- | --- |
| `scene.ts` | `ExportScene` types: background, bounds, lines, and per node a list of primitives |
| `measure-scene.ts` | The walker: reads the sheet's DOM (node roots, the edges layer and what sits on the wires) into a scene: boxes, icons, canvases, what cuts. It also blurs the sheet, waits for its transitions and finds the loaded `@font-face` rules (`findFontFaces`) |
| `walk-context.ts` | What the walker carries down the DOM: the boxes that cut, the decorations, the ellipsis; `emit` leaves out what is cut away whole |
| `walk-text.ts` | Text nodes line by line, the part a scrolled box shows, ellipsis, decorations, inputs and text areas |
| `walk-pseudo.ts`, `walk-image.ts`, `walk-checkbox.ts` | `::before`, `::after` and list markers; `object-fit` and a picture's data URL; the browser's own checkbox |
| `render-svg.ts` | Scene → SVG string. Pure: no DOM, no globals; unit-tested with golden files |
| `canvas-export.ts` | `registerCanvasExport(canvas, draw, { box?, textRuns? })`: the vector drawer of a canvas element (a `WeakMap`), read by the walker with `canvasExport(canvas)`. `box`: a drawing split into tiles (several canvases side by side) registers the whole drawing on its first canvas with the element it covers; the other tiles are `data-export="skip"`. `textRuns`: what is drawn character by character becomes one text per run |
| `fonts.ts` | The `@font-face` rules of the faces `findFontFaces` returns, as data URLs: the loaded `@fontsource` files, fetched again (from the cache) and base64-encoded once per URL |
| `rasterize.ts` | Replaces `svgBlobToPng`: `data:` URL, scale, size limits (`fitPngScale`); `reducedPngScale` decides the reduced-scale message |
| `metadata.ts` | What signs a file ([Metadata](#metadata)): `svgMetadata`, and `signPng` on the bytes of a PNG |
| `png-scales.ts` | The PNG scales and the default, for both tools' settings |
| `save-export.ts` | `saveExportFile(build, fileName, filter, files?)`: the save dialog per host (`files`: a tool's own way to files, BitsMixer's in VS Code), then `build()` (steps 1–4), then the write; `'saved'` or `'cancelled'`; throws when the file can't be built or saved |
| `export-sheet.ts` | `exportSheet(sheet, format, scale)`: `measureSheet` (prepare and measure: all that is read from the page, the fonts' rules and the pictures too), then `drawSheet` (render, rasterise, sign). An agent's picture calls the two itself, so the user's sheet is back before the drawing. A node not measured yet, the walker's `NotMeasuredError`, becomes "Nodes are not measured yet". `ExportedSheet.part`: `nodeIds` are some of the sheet's, and only the wires between them are drawn. A `PngFit` in the scale's place gives the largest PNG within a longest side and a size in bytes: one over its bytes is drawn again smaller, six times at the most. `saveSheetExport` names the file after the sheet, passes the format's file filter and the steps as `build`; returns `{ status, scale }` (`scale`: the PNG scale used, `null` when cancelled or SVG) |
| `shown-canvas.ts` | `ShownCanvas`: a tool's canvas while it's drawn, for what exports its sheet from outside of React |
| `shown-sheet.ts` (Words: `words/features/calculator/export/`; BitsMixer: `bitsmixer/features/sheets/bitsmixer-sheet/`) | `shownCanvas`, the tool's own, and `shownSheet(engine)`: the sheet shown as an `ExportedSheet` with its name, for the Export menu and for agents |
| `export-sheet.ts` (Words: `words/features/calculator/export/`) | `saveCalculatorSheetExport`: the active calculator sheet as an `ExportedSheet` |
| `export-sheet.ts` (BitsMixer: `bitsmixer/features/sheets/bitsmixer-sheet/`) | `saveShownSheet`: the tab's sheet, or an open chain's own canvas, under its name; VS Code's files by its editor's protocol |

### 1. Prepare

- Blur `document.activeElement` if it is inside the sheet; clear the pointer's marks
  (`ExportedSheet.clearPointer`: the hovered port, a wire being drawn).
- Wait two animation frames, then for the sheet's running finite animations
  (`container.getAnimations({ subtree: true })`, bounded: 500 ms). A hovered dot shrinks back with a
  CSS transition: two frames after clearing the hover it is still half-way. Endless animations are
  not waited for.
- A minimized or wholly covered window and a locked screen draw no frames, so the nodes' sizes are measured at once
  (`engine.measureAll`) and no animation is waited for. A page that says it's visible may only be
  late with its frame, so it has 500 ms for each; a hidden one has 100 ms.
- Then wait until `engine.getNodeLayout(id)` exists for every node of the sheet (bounded: 500 ms,
  then fail with the "not measured" error). The engine's container comes from
  `engine.getContainer()` (a read-only accessor added in task 25).
- No zoom or pan change: the walker divides by each node's on-screen scale, as `measureNode` does.

### 2. Measure (the walker)

For each node root (`[data-node-canvas-node]`), with `scale = rootRect.width / root.offsetWidth` and
the node's world position from `engine.getNodeRect`:

| DOM | Scene primitive |
| --- | --- |
| element with a background colour and/or border | `box`: rect snapped to whole px (see below), per-corner radius, fill, border. A uniform border is one stroke; borders that differ per side are `sides` (widths and paints; the node outline, chip dividers, slider tracks). An `rgba()` colour becomes colour + opacity (Inkscape draws `rgba()` fills black) |
| `box-shadow` (outer; the node container's) | `shadow` before the element's `box`: its rect, radii, offset, blur and spread; one shared SVG filter per blur. An inset shadow that only spreads (no offset, no blur) on a box without a border is a ring, and is drawn as the box's border (a Reroute's); any other inset shadow gets a development warning |
| `background-image: linear-gradient(...)` | `box` with a gradient `image`: the gradient line in world coordinates over the padding box (`linearGradientImage`: side, corner and angle directions; `%` and `px` stops; stops without a position spread as CSS does) |
| the alpha checkerboard (`data-export="checkerboard"` on the element that draws it) | `box` with a checkerboard `image` (tile size and the two colours read from the computed `repeating-conic-gradient`), drawn with one shared pattern |
| `transform: rotate(...)` (the one-bit ports' diamonds) | `rotate` on the `box` (degrees about its centre); the rect is the element's unrotated layout box, scaled by the transform's uniform scale (borders and radii too). A translation alone is in the measured rect already |
| text node | `text` per line box: runs from `Range.getClientRects`, baseline = line top + font ascent, family/size/weight/style/colour/letter-spacing from computed style, `text-transform` applied, anchored by the block's `text-align` |
| `input` (not `range`, not hidden or zero-size) | `text` with the input's value, placed by its padding and `text-align` |
| inline `<svg>` (icons, the gate icons) | copied, scaled into its rect, `currentColor` resolved; the root's own stroke width, caps and joins, which an icon library sets there, go on a `<g>` around its children |
| `<canvas>` | its registered drawer run on an `SvgContext2D` in the canvas's CSS px (`offsetWidth` × `offsetHeight`; those of its `box` when it registered one), a `canvas` primitive placed at its rect (the box's); its clip-path ids are prefixed `c<n>-` (the n-th drawn canvas of the export). Without a drawer (or when the drawer throws), an `<image>` of the bitmap, and a development warning gives the count. When the browser doesn't give that either (a picture on it taints the canvas), a thin dashed frame in its place, so one picture never stops an export. Its own background is a `box` before it |
| an element whose `overflow` isn't `visible` | `clip`: its padding box, with the corners its borders leave, around what it holds. Only when something in it really reaches past it (by more than 0.5 px, or into a round corner); what is wholly outside isn't written at all, so a scrolled list or a long text costs what it shows. Cuts nest. A positioned element whose containing block is outside the box isn't cut by it, as in CSS |
| `text-overflow: ellipsis` | the line up to the last character that fits whole, then `…` as a text of its own in the block's font and colour; what follows on the line isn't there |
| `text-decoration` | `stroke`s under, over or through the text, for the elements inside too, and without it when the text is transparent (an error's mark, on a copy of a field's text under the field); wavy, dotted, dashed and double as Chromium draws them |
| `textarea` | its text as it wraps and is scrolled, cut at its edges. The DOM doesn't say where its lines break, so a hidden stand-in of the same width and type lays the text out for a moment, outside the sheet |
| the placeholder of an empty input or text area | `text` in the placeholder's colour and opacity |
| `<img>` | `image` where `object-fit` and `object-position` put it, cut at its content box, its own pixels (not the screen's) as a data URL: the file never links to anything. The pixels are written again, turned as they're shown, a JPEG as a JPEG (quality 0.95) and all else as PNG: a picture's own file can say where and with what it was taken. Of an SVG only the part its boxes show is written, at four times the size it's drawn at, up to 4096 px a side, always smooth (one that may have no size of its own from its natural 300 × 150, as a canvas would draw it as large as the canvas is); `image-rendering: pixelated` is kept for the others. One that can't be read shows as an empty frame |
| `::before`, `::after`, `::marker` | a box and its text. The DOM gives no rects for them: a positioned one's come from its used offsets, another's from what is beside it. Bullets as Chromium draws them, numbers counted from the list's `start` |
| `background-image: radial-gradient(...)`, several images, an unrepeated one of its own size | the circle in world coordinates; one `box` per image, the topmost last; a `box` over the part it covers |
| a dashed or dotted border | `stroke`s with the pattern Chromium uses |
| collapsed table borders | each cell draws its borders to the line it shares |
| `input` of type `checkbox` | the browser's own look on a dark page (it has no styles to read): the box, and the mark when checked |
| a wire's chip (`[data-node-canvas-edge-label]`) | walked as a node is, into `labels`: over the wires and under the nodes |
| `data-export="skip"` | skipped with its subtree: a Reroute's knobs and the ring of directions. A twin socket has it while it has no wire, so a hovered node's faint twins are never exported and the wired ones are |
| `display: none`, `opacity: 0` | skipped with the subtree |
| `visibility: hidden` | the element draws nothing itself; its children are walked (a child may be visible) |
| `clip: rect(...)` with no area (the "visually hidden" pattern: the Joy `Select`'s value input) | skipped with the subtree |
| `input` of type `range`, `radio`, `hidden`, buttons, `color`, `file` | only its box; the value is not text |
| element `opacity` < 1 | multiplied down the subtree and carried to every primitive as `opacity` (per primitive, not a group: overlapping children of a translucent element blend slightly differently than on screen) |

**Development warnings** (development builds only, once per element, `console.warn` with the element)
name what the walker meets and can't write: an unreadable `background-image` or colour; a generated
box it can't place, or whose content is a picture or a counter; `filter`, `mix-blend-mode`,
`mask-image`, `clip-path` (but one that hides everything), `text-shadow`, vertical writing; a
`transform` other than translation, rotation and uniform scale; an inset `box-shadow` that isn't a
ring; a right-to-left ellipsis; a `<select>`; an input of another type; a light page's checkbox; a
picture of another origin. The count of canvases exported as bitmaps is one warning per export. Both
tools' sheets of every kind export without one. **Native scrollbars aren't drawn** (the DOM says
nothing of them): an Input's text area and a Report's panes show none; the views' own scrollbars are
elements like any other.

**Pixel snapping.** The screen paints backgrounds and borders on whole device pixels; at 100 % zoom
that is whole world px. The walker snaps every unrotated `box` rect the same way (`snapRect`): edges
are rounded after the layout's 1/64 px quantisation, so a header measured as 24.49995 px is 24.5.
Exact half pixels are common (node headers are 24.5 px tall) and round **down**: on screen their
direction depends on where the sheet sits on the device pixel grid, and in the app's layout (the
sheet's top at 128.59 px in a 1700 px window) they round down. Rounding them up instead puts the
header/body boundary and the bottom border one row off on most nodes (task 26: mean 3.4 % instead of
2.1 %, worst node 6.3 % instead of 4.7 %). Text, icons and canvases are not snapped.

Lines come from the edges layer (`[data-node-canvas-edges] path`; CSS module class names aren't
stable in a build): the engine's own `d` (world coordinates) and the computed `stroke`, so red
lines are red and widths match the screen (1 px today; the old export drew 2 px). The connection
preview path is marked `data-export="skip"` and is not exported.

Text details: a text node's line boxes come from its characters' rects grouped by line (one
`Range.getClientRects` call tells whether it wraps; only wrapped nodes are split per character);
whitespace at a line's ends is left out, and runs of whitespace collapse unless `white-space` keeps
them. The baseline is the line box's top plus the font's ascent, with the font's content area
(`measureText().fontBoundingBox*`) centred in the box. Inputs are centred vertically in their
content box.

Zoom: the file is the same, byte for byte, at any zoom and pan. The browser lays out in 1/64 px, so
every measured offset is put back on that grid (`layoutUnit`): without it the rounding the zoom
leaves decides how a number like 61.375 is written, and whether a box that just fits is cut.

Bounds: the union of node rects and wire chips (on whole px, so the picture stays on the nodes' own)
plus 60 px; dots that stick out are inside it.

### 3. Render

`renderSvg(scene, { fonts, signature })` writes, in order: the metadata, `<defs>` (fonts, then the
shadow filters, gradients, checkerboard patterns and clip paths in order of first use), background
rect, lines, what sits on them, then each node as a
`<g data-node="<id>">` with its primitives in DOM order (DOM order is paint order inside a node;
nodes keep the sheet's z-order). Numbers are rounded to 2 decimals (path data included); ids are
`g1`, `g2`, … per export in order of first use; attribute order is fixed. Colours are written as
`#rrggbb` plus `fill-opacity`/`stroke-opacity` below 1. Corner radii are scaled down as CSS does
when they overlap; a box with different corners is a `path`, one with equal corners a `rect`. A
uniform border is a stroke inset by half its width. Inline icons are nested `<svg>` elements with
the icon's children copied and `currentColor` replaced.

Task 26's primitives:
- **Background image:** the background colour, then the same shape filled with the gradient
  (`linearGradient`, `gradientUnits="userSpaceOnUse"`, one per box) or the checkerboard pattern
  (shared by every box of the same tile size and colours, drawn in a `translate` group so the tiles
  start at the box's corner, as the CSS background does), then the border.
- **Borders per side:** of one colour, the ring between the outer shape and the inner one, inset by
  each side's width with the inner corners rounded as CSS does (outer radius minus the adjacent
  widths, elliptical), `fill-rule="evenodd"`; of several colours, one mitred quadrilateral per side,
  corners not rounded.
- **Shadow:** the shape moved by the offset and grown by the spread (radii too), filled with the
  shadow colour and blurred by a shared `feGaussianBlur` filter (standard deviation = blur / 2,
  region −50 %/200 %). Like CSS, it is drawn before the box; unlike CSS it is not cut out under the
  box (the node containers it is on are opaque).
- **Rotation and opacity:** a box of one element gets `transform="rotate(a cx cy)"` and `opacity` on
  it; a box of several (fill, image, border) gets them on a `<g>` around them. Other primitives get
  `opacity` on their element.
- **Clip:** a `<g clip-path>` around what the box holds, one `clipPath` each (a rect, with `rx` when
  the corners are equal; else a path).
- **Canvas:** a nested `<svg>` at the canvas's rect with `viewBox="0 0 <css width> <css height>"` and
  the drawer's markup.

`SvgContext2D` (`utils/graphics/svg-context-2d.ts`) got what the five drawers need: numbers rounded
to 2 decimals (4 for transform matrices); colours as `#rrggbb` plus `fill-opacity`/`stroke-opacity`
(the drawers use `rgb()`/`rgba()` and CSS variables' hex values); text placed on its alphabetic
baseline, measured with the canvas's own `textBaseline` (`TextMetrics.alphabeticBaseline`), instead
of `dominant-baseline`, which Inkscape and fallback fonts handle differently; an `idPrefix` for its
clip-path ids; and its content in an `isolation: isolate` group when it used `lighter` (the colour
circle's `mix-blend-mode: screen` blends its three discs with each other, not with the checkerboard
under the canvas). The colour circle's alpha (`destination-out`, an opacity group) and circular
mask (`destination-in`, a clip path) were already handled. For BitsMixer's views it has `clip()`,
`strokeRect` and `drawImage` (a picture at its own pixels; of an SVG the part that shows, at four
times the size it's drawn at and smooth), and **text runs** (`textRuns`): a view
that draws character by character gives one `<text>` per line and colour, with whole spaces where
whole characters are missing, so a line can be selected, searched and copied. A character off the
font's own step (a wide one in a monospaced line) keeps an `x` of its own. Text waits until something
is painted over it, so a highlight under the next characters doesn't split a run. Letters that change
with their neighbours each have a `<text>` of their own: those written right to left, accents and
vowel signs (Thai, Devanagari), joiners, emoji's selectors and skin tones. In one, a viewer reorders
and joins them, where the canvas drew them one by one. Filled rects of one look, drawn one after the
other, left to right in lines going down and not over each other (the entropy chart's bars, marked
cells, a text's block characters), are written as one shape, so no seams show between them when a
viewer draws them off whole pixels. A drawer helps by drawing all of one colour before the next.

### 4. Rasterise (PNG)

- The SVG is loaded from a `data:` URL (safe even if a future scene contained `foreignObject`), drawn
  on a canvas at `scale`, encoded with `canvas.toBlob('image/png')`. The canvas has the sheet's
  colour first: whole px rarely have the SVG's exact proportions, which it keeps, so a strip under a
  px wide at two sides would be see-through.
- Size limits: at most 16384 px per side and 100 MP in total. When the chosen scale exceeds them,
  the largest scale that fits, rounded down to 2 decimals, is used (`fitPngScale`) and the message
  says so: an info snack, `pngScaleReduced` (the toolbar shows no message for a normal export).
  Task 25: a 9522 px wide sheet at 4× is exported at 1.72× (16378 × 2886 px). Today's 4096 px clamp made
  "2×" of the 2415 px wide fixture 1.7×, without telling the user.
- **WebKit** (seen in the macOS desktop app) reads and paints some of it differently. It gives a
  part of a line that ends in a `…` a box up to the `…` only, so the walker cuts where those boxes
  end. Its pictures of an SVG have heavier text than the page, a translucent header title darker
  (WebKit makes the bold of a font that has none by drawing the letters several times) and its own
  choice for `monospace`. The SVG itself has the right weight, colour and family.

### Metadata

Both formats say what made them and nothing else: the app, its version, the tool and the app's
address, from `exportSignature(tool)` (`utils/export-signature.ts`, the watermark's and BitsMixer's
Report's too). No sheet, file or user name, no path, no time and no value of the sheet. Two exports
of the same sheet by the same build are the same bytes.

- **SVG:** a `<metadata>` first in the root, RDF with Dublin Core (`dc:creator`, `dc:source`,
  `dc:format`), which Inkscape shows in its Document Properties. No `<title>`: a browser would show
  it as a tooltip over the whole picture.
- **PNG:** two `tEXt` chunks after `IHDR`, `Software` and `URL`. The image's own chunks stay as the
  browser wrote them, so the pixels are untouched.

### Kinds' part

- `NodeKindDefinition.exportContent` and `NodeExportContent` are removed, with every kind's
  `exportContent` and the `export.ts` files of `number`, `operation` and `monitor-number`.
  `NODE_KINDS.md` drops the Export section and the step in "Adding a kind" becomes: "mark action
  controls `data-export="skip"`; a new canvas component registers its drawer".
- Canvas components register their drawer with `registerCanvasExport` in the effect that draws
  them. These already draw through a context, so the drawer is the same call, with the same data
  and colours but **no hover state** (a hovered bit or word isn't exported):
  - `CompactBits` (`drawCompactBits`);
  - `BitsMapper` (`drawBitsMapper`, Bits Mapper and Bits Monitor);
  - `Bits` (`drawBits`);
  - the Integer Words section (`drawWordsSection`);
  - `ColorCircle` (`drawColorCircle`).
- `SvgContext2D` gets whatever these drawers use that it lacks (see [Render](#3-render)).
- Markers in place (task 26):
  - `data-export="skip"`: the node header's more (⋮) and delete (×) buttons, the operations' −/+
    spinner (`DynamicConnectionSpinner`), Bit Range's "Add range" and each row's ×, the Integer
    Words Composer's select chevrons (the Joy `indicator` slot; the value stays as text), the
    compact number colour view's copy button, the Integer Words selector's hovered-word value
    (hover state). The option rows themselves (Wrap, the flags, Amount, the target width) and the
    LED's colour row export whole, as on screen, controls included (task 78, revised by the user
    the same day): their texts, the stepper's `−` / `+`, the chevrons, the selected value, and each check box checked or unchecked as Joy draws
    it.
  - `data-export="skip"` in BitsMixer: [below](#bitsmixers-sheet).
  - `data-export="checkerboard"`: `ColorCircle`'s container, the colour view's alpha swatch, the
    alpha slider's track, and the compact number's alpha channel bar.

## BitsMixer's sheet

The sheet shown: the active tab's, or, with a chain open, the chain's own canvas under the chain's
name. Every node, as it is: sized, folded and scrolled where it is, with its errors, badges, sizes
and wire chips. An export doesn't wait for the engine: a value still being computed is exported as
the sheet shows it.

- **Canvas views** register the drawing they make on the screen, without the pointer's marks: Hex
  (and the Input's hex editor), Text, both Diff views, Entropy, Image. Text leaves its selection out:
  that is the pointer's mark too. All but Entropy and Image join their characters into runs. Image's
  picture is in the file at its own pixels, so a photo makes the file as large as the photo.
- **What is cut:** an SVG can also hold the parts of a value that are cut on the sheet; a PNG has
  only what you see.
- **Not in the file** (`data-export="skip"`): the header's buttons and menu, the tools that show on
  hover, the resize corners, the ring around a running node; a selection's outline goes with the
  focus. The status icon, the badges and the line of a bypassed node are information and stay.
- **The views' own bars are in the file as on the screen**, their buttons too: leaving those out
  would leave holes in the rows they share with what the view says.
- **Saving**: the web and the desktop as below. In VS Code the editor of BitsMixer has its own
  protocol ([VS Code](../../bitsmixer/VSCODE.md)): `pickSave` with the format's `filter`, then
  `writeFile` while the page serves the bytes (`vscodeFiles`).
- **An export isn't an edit**: no undo step, and the document isn't marked unsaved.

## Per kind

Export shows what the node shows; the table is what that is, from each node spec, and what changes
compared with today's export. "As on screen" in every row means: text, values, colours, empty states,
red dots and lines, labels and the title come from the DOM.

| Kind | Content | Empty state | Red ports and lines | Sign chip | Labels and title |
| --- | --- | --- | --- | --- | --- |
| `number` | value, chip, compact bits ([Node Kinds](NODE_KINDS.md)) | none (always a value) | none of its own | stored width and sign (`displayBits`, signMap): −16 exports `8 BIT \| SIGNED` | "Mapper" (case as on screen) with its square; title "Number" |
| `number` (Number Link) | the linked sheet's value, chip, compact bits | a link to a missing sheet shows what the screen shows (B9) | — | the linked sheet's width/sign | title `"<sheet name>"`, with a link icon, the number sheets' teal accent |
| `operation` | value, chip, compact bits, for every operation ([Operation Nodes](nodes/OPERATION.md)); DIV's `REMAINDER` row under the quotient | unconnected: `?` | invalid inputs red (DIV/MOD by zero, `MSB` of zero, `BIT` past the width) | the result's own sign, as on screen: `SUB` of 84 and 200 exports `-116`, `8 BIT \| SIGNED`. A float result ([Float Operation Nodes](nodes/FLOAT_OPERATION.md#6-the-node-body)) exports its text as on screen, with the muted `≈` when shown, and its format chip (`FLOAT 32`, `FLOAT 64`, `BF16`), with no sign chip and, as on screen, no compact bits; the hover isn't exported. The SVG holds that text as pieces (`0.3333333`, `4`, `≈`), because on screen the last digit and the `≈` share a span that keeps them on one line; they draw as one string. `FTOI`'s integer keeps its chip (`16 BIT \| UNSIGNED`) | title the mnemonic (`AND`, `ADD`, `ROL`, `POPCNT`, `EQ`, `SEXT`, `SIGNED`…), the shifts keep `<<`/`>>`/`>>>`; port labels as on screen, words where the spec has them (`VALUE`/`SHIFT`, `VALUE`/`ROTATE`, `VALUE`/`BIT`, `VALUE`/`MINUS`, `DIVIDEND`/`DIVISOR`), letters elsewhere (A, B, C…); flag dots (carry, borrow, overflow) export as ports at their rows' height, with their edges, beside their rows' `Carry (CY)` / `Borrow (BW)` / `Overflow (OV)` text; the option rows are settings that decide the value and export as read-only state (task 78): `Wrap at input width` and each flag with its check box checked or unchecked, `Amount 0 .. 7` with its outlined `−` / amount / `+` stepper, `To 16 bits` with its chevron, all as on screen; the float rows too: `Format Auto · binary32`, `Rounding Nearest, ties to even`, `To binary64` (and `FTOI`'s `To 16 bits`) with their chevrons, `Unsigned result` with its check box, and the flag rows `Invalid (NV)` … `Inexact (NX)` with their check boxes and, on a ticked flag, its dot; float titles are mnemonics (`FADD`, `FDIV`, `FTOI`, `FCVT`…) and their word port labels `VALUE`/`MINUS`, `DIVIDEND`/`DIVISOR` and `ADDEND`; the −/+ input spinner is an action control and skipped (Q1) |
| `mapper.bits` | the bit grid, 16 per row, numbered, set bits highlighted ([Mapper](nodes/MAPPER.md)) | as on screen | — | — | "Bits Mapper" |
| `mapper.color32` | colour circle, swatches without/with alpha, R/G/B/A values with channel bars, four sliders (gradient tracks; the range inputs' thumbs are not exported, see [Measure](#2-measure-the-walker)) | as on screen | — | — | port labels C32, R, G, B, A; "Color32 Mapper" |
| `selector.integer-words` | section titles (`64-bit` …), word blocks numbered from 1, every selected word highlighted, connected or not ([Selector](nodes/SELECTOR.md#1-integer-words-selector)) | "No input connected" | a word the input can't hold: red dot and lines, its dot below the blocks | — | bit-range labels (`0–31`); dots at their measured blocks |
| `selector.color-rgba` | four rows: value and channel bar | as on screen | an input that isn't 32-bit is red | — | R, G, B, A |
| `selector.bit-range` | column titles Start/Length, one row per range ([Selector](nodes/SELECTOR.md#3-bit-range-selector)) | "No input connected" under the rows | a range past the input's width: red dot and lines | — | `8–15` / `8`; "Add range" and row × skipped (Q1) |
| `composer.integer-words` | the two settings as text (`2 words × 32 bits`), `= 64 bits` ([Composer](nodes/COMPOSER.md)) | "No input connected" | inputs too wide: red | — | input labels `0–31`…; select chevrons skipped (Q1) |
| `composer.color-rgba` | the four channel rows of the composed colour | rows at 0 and "No input connected" | — | — | R, G, B, A on the left |
| `converter.endianness` | IN and OUT hex rows ([Converter](nodes/CONVERTER.md)) | "No input value" | — | — | IN/OUT; "Endianness Converter" |
| `monitor.number` | value with chip, compact bits, one row per format with its base label ([Monitor](nodes/MONITOR.md#number-monitor-monitornumber)) | "No input value" | input red when its source is | the stored `signed` (the chip's sign label) | `BASE 16`… |
| `monitor.color` | colour circle, swatches, R/G/B/A values | "No input value", "No color data" | as on screen | — | — |
| `monitor.bits` | the Bits Mapper's grid, read-only, wrapped at 16 per row | "No input value" | as on screen | — | — |
| `monitor.led` | the lens, lit or unlit, its glow, and the chip (`1 BIT \| 1`) ([Monitor](nodes/MONITOR.md#led-monitor-monitorled)) | an unlit lens and `?` | input red when its source is | — | "LED Monitor"; the colour row is a setting and exports as read-only state (`Color ● Green` with its chevron, as on screen, task 78) |
| `switch` | the track, the knob and `Off` / `On`, the current one in bold ([The Switch node](nodes/OPERATION.md#10-the-switch-node)) | none (always a value) | — | — | "Switch" |
| `reroute` | the dot with its ring and its two sockets ([Reroute](nodes/REROUTE.md)) | the same | both sockets and their wires red when its source is | — | — |
| unknown kind | the frame as on screen: header with the stored kind name (`monitor.graph`, `operation.mul-wide` for an operation no build defines, see [Document v2, D7](../../formats/DOCUMENT_V2.md#unknown-node-kinds-d7)), "Unknown node type" | — | its edges aren't drawn on screen, so not exported | — | — |

### Audit findings and Phase C notes

| Finding | Closed by |
| --- | --- |
| E1 Number Monitor is a bit grid only | DOM content: value, chip, compact bits, format rows |
| E2 Color32 mapper not drawn; channel order wrong; swatch and RGBA rows missing; black circle for "No color data" | DOM content. The Color32 mapper's value was fixed in task 08 (G6); the circle is drawn by `drawColorCircle` with the screen's channel order (as vector paths, task 26); the swatches and channel bars with the checkerboard and the sliders with their gradients (task 26); "No color data" is the screen's text. **Closed** (task 26: Color32 mapper 0.9 %, Color monitor 1.0 % against the screen) |
| E3 Color RGBA selector empty | DOM content |
| E4 Integer Words titles missing, unconnected selections not highlighted, labels overlap, content compressed | DOM content and measured dots. The highlight was fixed in task 14; the rest by construction; the word blocks are vector paths (task 26) |
| E5 Number sign chip from the value | The chip's text is the screen's (stored width and sign) |
| E6 Invalid lines and dots not red | Lines take the edges layer's computed stroke; dots are DOM |
| E7 Empty states and English titles | Empty states and titles are the screen's, translated by i18n |
| E8 −/+ spinner missing; "MAPPER" upper-cased | "Mapper" as on screen. The spinner is an action control: **skipped by design** (Q1, decided b; `data-export="skip"`, task 26) |
| Task 17: Bits Monitor exports one row | DOM content: the wrapped grid |
| Task 17: Number Monitor exports a bit strip | as E1 |
| Task 18: estimated Integer Words dots 52–130 px off | No estimates: dots are the measured ones |
| Task 19: past-width ranges not red | as E6 |
| Tasks 21–23: empty bodies of the composers and the converter | DOM content |
| Unknown-kind frames | Exported as shown: the header's type name and "Unknown node type" (today: "Node" in the default colour), outline and shadow included (task 26) |
| E-G6 (measured rects) | This spec |
| E-G7 (Bits Monitor, Bit Range, composers, converter) | By construction; nothing per kind |
| 4.1 operations (tasks 72-75): mnemonic titles, word port labels, the result's sign, DIV's remainder, flag ports, option rows | DOM content: drawn as on screen. Checked by export in task 77 (every family on one sheet). The option rows were skipped until task 78; they now export as read-only state (next row) |
| 4.1 Switch and LED monitor (task 76) | DOM content: the Switch as on screen; the LED's lens, glow and chip, and its colour row since task 78 (as on screen). Checked by export in tasks 76, 77 and 78 |
| Task 77: the option rows export as an empty band, and the flag dots without a label | **Decided by the user, 2026-11-04**: the option rows (Wrap, the flags, Amount, the target width) and the LED's colour row export as read-only state, because they decide the value and an export without them doesn't say how its numbers were computed. First built with the stepper's `−` / `+` and the Select chevrons skipped; the gaps they left looked awkward, so **the user revised it the same day**: the rows export whole, controls included, as on screen. The stepper also gained one outline around the whole group (canvas and export) |
| 4.2 float operations (tasks 94-95): mnemonic titles, word port labels, the float value text with its muted `≈` and format chip, the Format, To, Unsigned result and Rounding rows, the IEEE flag rows and their ports | DOM content: drawn as on screen. Checked by export in task 95 (`FDIV` with `DZ` and `NX` ticked, `FTOI` to 16 bits with "Unsigned result", `FCVT` to binary64, on one sheet, against the two cells of the `operation` row above). The compares and `ITOF` weren't in that export; they use the same rows and value display |

## Shared rules

- **Titles and text** are the screen's: translated by i18n where the node translates them, upper-
  or lower-cased where CSS does. Export builds no text of its own except the error messages.
- **Colours** are the computed styles of the shown sheet. The calculator uses only the dark values
  of its theme tokens (`tools.words.sheets.calculator.*`; the light values are `#fff`
  placeholders), so exports are dark. When a light calculator theme exists, export follows what the
  screen shows with no change. An "export in light colours" option needs the sheet rendered in the
  other theme and is not part of this spec (Q7). `resolveExportColors` and `ExportColors` are
  removed.
- **Fonts.**
  - The SVG embeds the web fonts its text uses: Inter, the latin woff2 of each loaded weight (today
    400 only: 23.7 KB, about 31.5 KB as base64), as `@font-face` data URLs in `<defs><style>`. The
    latin face is the one whose `unicode-range` starts with `U+0-FF`. The file is fetched at export
    time, not bundled into the script. Other subsets are added
    when text needs them (Greek or Cyrillic sheet names).
  - Font stacks are written as computed (`Inter, -apple-system, …, sans-serif`;
    `monospace`). System fonts aren't embedded: the PNG is made on the same machine, so it matches
    the screen.
  - In other viewers: browsers use the embedded Inter. Inkscape (and other editors) ignore
    `@font-face` and use an installed Inter or the next family in the stack. Text stays anchored to
    its alignment point, so a fallback changes widths, not positions.
  - Text is not converted to paths (it would need glyph outlines and a font parser dependency, and
    the text would no longer be editable or searchable).
  - Headers use weight 600, but only Inter 400 is loaded, so the screen shows synthetic bold;
    Chromium does the same in the PNG. Loading Inter 600 is a screen change (follow-up, Q8).
- **PNG scale**: 1×, 2×, 3×, 4×; default 2×; the last choice is remembered by each tool (Words'
  `sheets.calculator.exportPngScale`, BitsMixer's `sheet.exportPngScale`, optional: absent or not one
  of the four, it reads as 2). Limits as
  in [Rasterise](#4-rasterise-png).
- **Background and margins**: the sheet's background colour (the shown container's), 60 px margin
  around the nodes, in world px (× scale in the PNG). No transparent option (Q6).
- **What is exported**: all nodes and lines of the shown sheet. The calculator has no node
  selection today; when it gets one, the menu gains "Selection only". The minimap, toolbar, the
  connection preview and open menus are never exported.
- **File name**: the sheet's display name (an open chain's) with each run of `\ / : * ? " < > |`
  replaced by one `_`, plus `.svg` or `.png`.
- **Errors**: one snack, `failed` with the message; a cancelled save dialog is silent.

## UI

The menu is the library's (`ui/export-menu.tsx`) and looks the same in both tools. BitsMixer's bar can
be as narrow as 240 px, with both sidebars open: there the button shows an icon in place of its word,
then the zoom goes, then the gaps narrow (`bitsmixer-sheet.module.scss`), so Export is always in
reach. Words' bar doesn't get that narrow.

The toolbar is one row at any width now, since the nodes are added from the
[operations sidebar](../../node-canvas/README.md#the-operations-sidebar): the view controls that
don't fit go in a "⋯" menu, and Export and the zoom stay in the row. The widths below are of the
toolbar that also had the nodes' buttons.

The two Export buttons become one menu button, so the toolbar fits one row again at about
1584 px.

```
… [Reset Zoom][Center & Fit][Drag Lock]  [Export ▾]  (46%)
                                          ┌─────────────────────────┐
                                          │ Export as SVG…          │
                                          │ Export as PNG…          │
                                          │ ─────────────────────── │
                                          │ PNG scale               │
                                          │  ( ) 1×  (•) 2×  ( ) 3× │
                                          │  ( ) 4×                 │
                                          └─────────────────────────┘
```

- Joy `Dropdown` + `MenuButton` (size `sm`, outlined, as the other toolbar groups), disabled when
  the sheet has no nodes. Choosing the scale doesn't close the menu; choosing an export does.
- While an export runs, the menu button shows a small progress indicator and is disabled.
- Width: at a 1700 px window the toolbar content is about 1600 px, the two buttons about 206 px with
  their gap. One "Export ▾" button is about 90 px, which leaves about 1484 px, under the about
  1508 px available at a 1584 px window. The margin is small: the UI task checks it in the browser
  at 1584 px, and if it still wraps, the zoom chip moves into the view-controls group.
- Built (task 27):
  - the scale is a Joy `RadioGroup` of four radios on one row, under a "PNG scale" label, in a
    `ListItem` (not a `MenuItem`, which would close the menu);
  - progress is the `MenuButton`'s `loading` (a spinner in place of the chevron). `disabled` is
    passed as `!hasNodes || exporting`: an explicit `disabled` overrides the one `loading` implies;
  - width, measured in Chrome Beta 157 with the all-kinds fixture: at a 1584 px window (1568 px
    viewport) the toolbar is one row, its content ending at 1531 px; the Export button is 89 px. The
    zoom chip stays where it is;
  - messages: a cancelled save shows nothing; `pngScaleReduced` only after a saved PNG.

i18n keys (`ui.sheetExport.*`, English):

| Key | Text |
| --- | --- |
| `export` | Export |
| `asSvg` | Export as SVG… |
| `asPng` | Export as PNG… |
| `pngScale` | PNG scale |
| `pngScaleOption` | {{scale}}× |
| `pngScaleReduced` | Exported at {{scale}}× to stay within the image size limit |
| `notMeasured` | Nodes are not measured yet; try again |
| `pngFileType` | PNG Image |
| `svgFileType` | SVG Image |
| `failed` | Export failed: {{message}} |

## File output per host

One function, `saveExportFile(build: () => Promise<Blob>, fileName, filter)` (`save-export.ts`),
chooses by host.

**Pick first** (built in task 29): the user chooses the file before the export is built. The save
dialog opens right after the click, so the browser's picker always has the click's user activation
(about 5 s in Chromium), and a cancel builds nothing. The order is:

1. the host's save dialog (`FileSystemAdapter.pickSaveFile` → the chosen file or `'cancelled'`);
2. `build()`: prepare, measure, render, rasterise;
3. the write (`FileSystemAdapter.writeSaveFile`).

A failed build after a successful pick is thrown and shown with `failed`. What is left on
disk: nothing on the desktop and in VS Code (their dialogs create no file); on the web see below. The toolbar's
spinner runs from the click, through the dialog, to the write.

### Web

- Before task 27: `fileSystem.saveFile` (File System Access picker, or an anchor download in
  browsers without it) for SVG; `downloadBlob` for PNG.
- Built (task 27): both formats go through the picker. `FileSystemAdapter.saveFile` accepts
  `string | Blob` (`FileSystemWritableFileStream.write` takes either); the legacy path downloads the
  Blob. A cancelled picker (`AbortError`) is `'cancelled'`. On the desktop `saveFile` still takes
  text only and throws for a Blob.
- The picker needs user activation (transient, about 5 s in Chromium after the click). Until
  task 29 it was shown after the export was made (measured in task 27: activation was still active
  for every export, the slowest about 1.9 s from the click). Since task 29 it is shown first.
- Built (task 29): `FileSystemAdapter.saveFile` is split for exports into `pickSaveFile` (the
  picker; `AbortError` → `'cancelled'`, other errors thrown) and `writeSaveFile` (the Blob to the
  handle). `saveFile` itself, used for documents, is unchanged and shares their helpers.
  - Browsers without the picker have nothing to pick: `pickSaveFile` returns the suggested name,
    then the export is built and downloaded, as before.
  - A failed build after the pick: Chromium's picker has already created the file when the name is
    new, empty. `discardPickedFile` removes it (`FileSystemHandle.remove()`, Chromium only) when it
    is still empty and was modified since the picker opened (2 s margin). An existing file the
    user chose to overwrite is kept as it was: nothing was written to it. Without `remove()` (other
    browsers) the empty file stays.

### Desktop (C++ host, WebView2 / WKWebView / WebKitGTK)

- Exists: `showSaveDialog(suggestedName, filterName, filterExtensions, defaultExt)` and
  `writeFile(path, text)` (`src-bin/infrastructure/FileSystemBindings.cpp`, typed in
  `src-app/global.d.ts`). SVG export works through them today. PNG uses `downloadBlob`, which
  depends on the webview's download handling: WebView2's default download UI, not checked in the
  desktop app (the debug build didn't start its WebView2 under CDP in this task).
- Missing: a binary write. New binding:

  ```ts
  // src-app/global.d.ts
  writeBinaryFile?: (
    path: string,
    base64: string
  ) => Promise<{ success: boolean; error?: 'invalid-arguments' | 'file-write-failed' }>;
  ```

  ```cpp
  // FileSystemBindings.h
  std::string writeBinaryFile(const std::string& path, const std::string& base64);
  ```

  Arguments `[path, base64]` as JSON (like `writeFile`). It decodes standard base64 (padding
  required, no line breaks; invalid input → `invalid-arguments`) and writes with
  `std::ofstream(std::filesystem::u8path(path), std::ios::binary | std::ios::trunc)`. Response:
  `createJsonResponse(true)` or `file-write-failed`. A 4× PNG of a large sheet is a few MB of
  base64 through the binding's JSON, which the bindings already handle for documents.
- JS: `saveExportFile` on the desktop calls `showSaveDialog` with the format's filter, then
  builds the export, then `writeFile` (SVG text) or `writeBinaryFile` (PNG, `FileReader.readAsDataURL`
  split at the comma: `blobToBase64` and the pure `base64FromDataUrl` in `utils/filesystem.ts`). A
  cancelled dialog (`success: false`, `user-cancelled`) is silent and builds nothing. Before task 27 export
  ignored the result of `saveFile` on the desktop, so a failed write was never reported.
- Built (task 27): the SVG branch (`showSaveDialog`, `writeFile`); its result is now checked: a
  cancelled dialog is `'cancelled'`, any other failure is thrown and shown with `failed`. A
  PNG is still `downloadBlob` (`saveOnDesktop` in `save-export.ts` marks the seam for task 29).
- Noticed while reading (not part of export): `writeFile` opens the file in text mode, so on
  Windows `\n` is written as `\r\n`, and it passes the UTF-8 path to `std::ofstream` as a narrow
  string, so non-ASCII paths fail on Windows. Both are fixed in task 29, with the new binding (they
  affect document saving too).
- Built (task 29):
  - `writeBinaryFile` as above. The decoder is hand-written (`decodeBase64`): standard alphabet,
    length a multiple of 4, `=` only at the end of the last group; anything else, including line
    breaks, spaces and the URL-safe alphabet, is `invalid-arguments` and writes nothing. Missing or
    non-string arguments are `invalid-arguments` too; a folder that doesn't exist is
    `file-write-failed`.
  - **`readFile`, `writeFile` and `writeBinaryFile` fixed**: all three build the path with
    `std::filesystem::u8path` (UTF-16 on Windows; the UTF-8 bytes as they are on macOS and Linux,
    where `std::filesystem` is already used by `Server.cpp` and `bineye.cpp`) and open the file in
    binary mode. A saved document now has LF line endings and is byte-identical to the web save of
    the same document (both are the UTF-8 of `serializeDocument`'s string). `readFile` returns the
    bytes as they are: a document saved with CRLF by an older build reads back with its CRs, which
    the JSON parser treats as whitespace. A write checks the stream after closing it.
  - `FileSystemAdapter.saveFile` takes a Blob on the desktop too (through `writeBinaryFile`).
  - PNG export no longer uses `downloadBlob` on the desktop.
  - Checked in the Windows desktop app (debug and release builds, WebView2 over CDP, the native
    Save dialog driven through UI Automation): PNG files byte-identical to the exported Blob; a
    document and both formats under a Greek folder and file name; the release build fetches Inter
    from its embedded assets and embeds it in the SVG. macOS and Linux were checked by reading the
    code only.
- Order: the C++ binding is a task of its own, recommended **before the merge** (Q2), so PNG export
  in the desktop app doesn't rely on unverified download handling.

### VS Code

Built in task 41 (E2; planned as task 30). The custom editor's webview can't write files; the
extension does, through two [requests](../../HOST.md#requests) of the typed protocol
(`src-shared/typescript/tools/words/vscode/protocol.ts`), the same two steps as on the other hosts:

1. `FileSystemAdapter.pickSaveFile` posts `pickSaveFile { requestId, suggestedName, filter }`
   (the filter's extensions without the dot). The extension shows `window.showSaveDialog`:
   - default: the document's folder plus `suggestedName`; for an untitled document, the first
     workspace folder plus the name; without a workspace, VS Code's default folder;
   - file type: the filter only (`SVG Image` `*.svg` or `PNG Image` `*.png`).

   It answers `picked` with a **token** and the chosen file's name, or `cancelled` (the app's
   `'cancelled'`: silent, nothing built). The app never sees the path; the handle it keeps is
   `{ name, token }`.
2. `build()`.
3. `FileSystemAdapter.writeSaveFile` posts `writeSaveFile { requestId, token, bytes }`: the Blob's
   bytes as a `Uint8Array` (webview messages carry typed arrays without base64), SVG and PNG
   alike. The extension writes them with `workspace.fs.writeFile` to the token's file and answers
   `success`, or `file-write-failed` / `invalid-arguments`, which `saveExportFile` throws and the
   toolbar shows with `failed`.

Rules:
- **The extension writes only what the user picked.** A token is single use and belongs to the
  editor it was given to; an unknown, used or other editor's token writes nothing
  (`invalid-arguments`). Unused tokens are dropped when their editor closes. `discardPickedFile`
  has nothing to do: VS Code's dialog creates no file.
- The dialog step has no timeout; the write step fails after 60 s without an answer. A protocol
  mismatch rejects pending requests.
- `saveFile` (documents) still throws in VS Code: the extension saves the text document.
- The extension uses only `window` and `workspace.fs`, no Node `fs` or `path`.

Checked in VS Code Insiders 1.145 (Extension Development Host, task 41): SVG, PNG 1× and 4× saved
byte-identical to the exported Blob (the largest, the all-kinds sheet at 4×: 9660 × 6712 px,
4,059,833 bytes); cancel; a saved and an untitled document's default folder; a Greek folder and
file name; overwriting; a failed write (a read-only file) shows `failed`; the simple and the
native Windows dialog.

## Testing

Two levels: the pure renderer with golden files in jest, and the whole pipeline in the browser
against the screen.

### Golden SVGs (jest)

- Input: **scene fixtures**, `ExportScene` JSON captured once from the fixture sheets in the browser
  by `scripts/e2e/export-scenes.mjs` and committed (`features/calculator/export/__fixtures__/`
  `<name>.scene.json`: `all-kinds`, `bits-1024`). The script commits zoom 100 % and runs the
  export's prepare step before measuring.
  Output: committed golden SVGs (`__fixtures__/<name>.svg`), compared as exact strings by
  `export-goldens.test.ts` (built in task 28; about 30 ms for both). A failure lists the differing
  lines. The goldens are written only with `UPDATE_EXPORT_GOLDENS=1`, never by a normal run; how to
  run it is in [`scripts/e2e/README.md`](../../../../../scripts/e2e/README.md). CRLF in a checked-out
  golden is read as LF.
- Stable by construction:
  - numbers rounded to 2 decimals;
  - ids numbered per export (`g1`, …);
  - fixed attribute order;
  - fonts replaced by a placeholder (`fonts: '/* fonts */'`); with it swapped back for the
    `@font-face` rules, a golden equals the browser's SVG export of that sheet byte for byte
    (checked in task 28);
  - no dates or random ids;
  - DOM order kept.

  Task 28 checked it: two captures give identical scenes, and the goldens regenerated in a fresh
  clone (another time zone and locale) are byte-identical. The test also checks that every id is
  an export id (`g<n>`, or `c<n>-<n>` from a canvas drawer) and that there is no `foreignObject`.
- A scene fixture changes only when the screen changes. The capture script regenerates them, and
  the diff of the scene JSON shows what moved (review it like a snapshot).
- Unit tests next to the pipeline (the library's `features/node-canvas/export/`): text anchoring, `rgba` → opacity, gradient and checkerboard defs, line
  splitting input (scene-level), rasterise limits (scale reduction maths). Task 25 added
  `render-svg.test.ts` (a hand-made scene with every primitive against a golden string, anchoring,
  opacity, rounding, corner radii) and `scene.test.ts` (`toPaint`, anchoring, bounds,
  `fitPngScale`, the `@font-face` rule). Task 26 added a second golden SVG (gradient, shared
  checkerboard pattern and shadow filter, borders per side of one and of several colours,
  rotation, opacity, a canvas), id order, grouping, and in `scene.test.ts` `linearGradientImage`,
  `parseBoxShadows`, `checkerboardImage` and `snapRect`; `utils/graphics/css-color.test.ts` tests
  the colour parsing that `toPaint` and `SvgContext2D` share. `SvgContext2D` is checked in the
  browser (jsdom has no `DOMMatrix`).

- What the walker makes of each kind of element is in `measure-scene.test.ts`, on a page laid out by
  hand (`layout-test-utils.ts`: jsdom has no layout, so each element says where it is and its text is
  a grid of characters); `utils/graphics/svg-context-2d.test.ts` has the runs, the cuts and the
  pictures, with a matrix of its own; `metadata.test.ts` reads both formats' metadata back; BitsMixer's
  `surface/view-export.test.tsx` checks that each canvas view exports the calls it draws with.

### PNG against the screen (browser, CDP)

- `scripts/e2e/export-vs-screen.mjs` (D12, built in task 28; how to run it is in
  [`scripts/e2e/README.md`](../../../../../scripts/e2e/README.md)): loads each fixture, exports PNG at
  1×, captures each node at 100 % zoom and compares; the method is the prototype's `03-compare.mjs`.
  A node larger than the free part of the sheet (the minimap covers its bottom-right corner) is
  captured in tiles, and its score is over all its tiles. It exits 1 when a check fails. It also
  checks that Export is disabled on the empty fixture sheet. Zoom 100 % is
  **committed** before the captures: canvases render at the sheet's settled (stored) zoom, so
  captured right after a `commit: false` zoom change from the fit zoom they are blurry bitmaps scaled
  up (task 26: the Bits Mapper scored 9.1 % against its blurry screen canvas, 2.9 % against the
  sharp one).
- Results (task 26, Chrome Beta 157; the same in task 28 with the committed script): every node
  0.2–4.7 %, mean 2.1 %; `bits-1024`: the Number Link 4.1 % (2 tiles), the Bits Monitor 0.0 %
  (4 tiles); the SVG rendered by
  Inkscape 1.4 at 96 dpi: 0.4–9.0 %, mean 4.1 % (Inkscape ignores `@font-face` and draws the text in
  fallback fonts: the widths differ, the vector content matches).
- **Tolerances**: a node passes when at most **6 %** of its pixels differ by more than 48 in some
  channel; the run passes when every node passes and the mean is at most **4 %**. Baselines from the
  prototype: DOM capture 2–6.3 % per node (3.4 % mean), which is the floor anti-aliasing and
  sub-pixel text give; the walker prototype 1.2–6 % on nodes without unsupported CSS.
- Also checked by the script:
  - zoom invariance: scenes at 46 %, 100 % and 250 % equal within 0.05 px;
  - no `foreignObject` in the SVG;
  - the SVG renders in Inkscape when `inkscape` is on PATH or given with `--inkscape <path>`
    (`--export-type=png`, then the per-node check again, reported only). Without Inkscape this check is skipped and the script says so. This is a
    developer check only: neither the app, the build nor `npm run check` needs Inkscape.

### Fixtures

The documents are in `src-shared/typescript/format/__fixtures__/export/` (rows in that folder's
README), normalised by the codec and part of the v2 round-trip test:

- `calculator-all-kinds.words.bineye` (the task 24 evidence's `all-kinds.packed.words.bineye`,
  unchanged: it still has every kind), sheet `calcAll`:
  every kind; a negative signed Number; a Number Link; every empty state; a red Bit Range output; a
  red Integer Words word; an 8-bit input on a Color monitor; an unknown kind.
- `calculator-bits-1024.words.bineye`, sheet `calc1024`: the `resolution-1024` edge case's number
  sheet, and a Number Link to it feeding a 1024-bit Bits Monitor (2116 px tall): PNG size limits,
  wrapped grids, nodes captured in tiles.
- `calculator-empty.words.bineye`, sheet `calcEmpty`: an empty calculator sheet, Export disabled.

## Implementation outline

| # | Task | Scope and files | Tests and checks | Size | When |
| --- | --- | --- | --- | --- | --- |
| 25 | **Scene, walker, renderer** (built) | `scene.ts`, `measure-scene.ts`, `render-svg.ts`, `fonts.ts`, `rasterize.ts`, `export-sheet.ts`. Prepare step; boxes, text runs and line splitting, inputs, icons, lines, bounds; embedded Inter; `data:`-URL rasterising with limits. Delete `export-node-frame.ts`, `export-content.ts`, `exportContent` and the kinds' `export.ts`; update `types.ts`, `registry.ts`, `NODE_KINDS.md` | Renderer unit tests with golden files; tsc/eslint/jest/build. Browser: all-kinds export compared per node; nodes with only boxes and text (Number, operations, converters, Number Monitor) ≤ 6 % | L | before merge |
| 26 | **CSS features, canvases, skip markers** (built) | gradients, checkerboard, rotation, per-side borders, shadow, `opacity`, `rgba`; `registerCanvasExport` in the five canvas components; `SvgContext2D` additions; `data-export="skip"` per Q1; development warnings for unsupported styles | Unit tests for the new primitives; browser: every node ≤ 6 %, mean ≤ 4 %; Inkscape render of the fixture | M | before merge |
| 27 | **Export menu and web saving** (built) | `calculator-sheet-toolbar.tsx` (menu, scale, progress), words settings `exportPngScale`, i18n keys, `save-export.ts`, `FileSystemAdapter.saveFile` with Blob | Browser: one toolbar row at 1584 px; SVG and PNG through the picker; cancel is silent; the scale is remembered after a reload | M | before merge |
| 28 | **e2e and goldens** (built) | `scripts/e2e/export-scenes.mjs`, `scripts/e2e/export-vs-screen.mjs`, the fixtures above, committed scene fixtures and golden SVGs | The scripts pass on the fixtures; the README says how to run them | M | before merge |
| 29 | **Desktop binary write, file I/O, pick-first** (built) | `FileSystemBindings.{h,cpp}` `writeBinaryFile`, `global.d.ts`, `save-export.ts` (pick first on the web and the desktop), `FileSystemAdapter.pickSaveFile`/`writeSaveFile`; desktop save result checked | Also fixes `readFile`/`writeFile`: binary mode (no `\n` → `\r\n` on Windows) and UTF-8 paths (`std::filesystem::u8path`), which affect document saving too. Build the desktop app; export SVG and PNG from it; a non-ASCII file name for the PNG and for a saved document; a saved document keeps LF line endings | S–M | before merge (Q2) |
| 30 | **VS Code saving** (built as task 41, E2) | `tools/words/vscode/protocol.ts` (`pickSaveFile`/`writeSaveFile` requests), `src-app/features/tools/words/vscode/requests.ts`, `FileSystemAdapter` VS Code branches, `src-vscode/src/editors/save-file.ts` and `save-file-host.ts`; `save-export.ts` VS Code branch removed | Extension Development Host: SVG and PNG saved from the custom editor; cancel; default folders; non-ASCII names; overwrite; a failed write | M | after merge, Phase E (Q3) |

25 → 26 → 27 → 28 → 29, then the merge; 30 with the extension work. 27 and 29 don't depend on 26
and can swap with it if useful.

## Open questions

1. **Action controls in the export** (the operations' −/+ spinner, "Add range", the range rows' ×,
   select chevrons, header buttons when shown). a) Export them as on screen. b) Skip controls that
   only act; keep everything that shows state, select values included as text. **Recommended: b**: an
   export is a picture of the computation, not of the editor. E8's spinner closes as "skipped by
   design". **Decided: b** (built in task 26, see [Kinds' part](#kinds-part)).
   A setting is state, not an action, even when it is edited with a control (user, 2026-11-04,
   task 78): the operations' option rows (the amount and its range, the target width, Wrap, the
   flags) and the LED monitor's colour row export as read-only state, as the Integer Words
   composer's settings do (`2 words × 32 bits`). Each check box is drawn checked or unchecked, since
   that is the setting. The rows export whole, as on screen, controls included (the stepper's
   `−` / `+`, the chevrons): skipping them left gaps that looked awkward (user, same day). A flag dot is a port and sits beside its row's `Carry (CY)` text, at the row's height.
2. **Desktop PNG before the merge?** a) Task 29 before the merge. b) After, keeping `downloadBlob`
   in the desktop app meanwhile (unverified there). **Recommended: a** (small, and release goal 2
   covers every host).
3. **VS Code saving before the merge?** a) After, with Phase E; meanwhile export in VS Code says
   "not supported yet". b) Before the merge. **Recommended: a**: the extension's identity is
   decided in Phase A2 and may change which webviews exist.
4. **Font embedding.** a) The whole latin woff2 of each loaded Inter weight (~31 KB today). b) A
   per-export subset of the glyphs used (smaller, needs a subsetting dependency). c) No embedding
   (PNG text 7 % narrower than the screen). **Recommended: a.**
5. **PNG scales.** a) 1×, 2×, 3×, 4×, default 2×, remembered. b) Only 1× and 2×. **Recommended: a.**
6. **Transparent background option for PNG/SVG?** a) No, the sheet's background always.
   b) A "Transparent background" check in the menu. **Recommended: a** for 2.0 (node shadows and
   dark text-on-transparent look wrong on light backgrounds).
7. **Light colours.** a) Export what the screen shows (dark today); revisit when the calculator gets
   a light theme. b) An option that renders the sheet in light colours for export. **Recommended:
   a.**
8. **Inter 600.** Headers are weight 600 with only Inter 400 loaded (synthetic bold on screen and
   in exports). a) Leave it. b) Load `@fontsource/inter/600.css` (a small screen change; the export
   then embeds both weights, ~62 KB). **Recommended: b**, as a follow-up outside export.
9. **Registry field.** a) Remove `exportContent` entirely; kinds use markers in their components.
   b) Keep an optional `exportContent` with hooks (title override, skip list). **Recommended: a**:
   nothing uses the hooks once content comes from the DOM.

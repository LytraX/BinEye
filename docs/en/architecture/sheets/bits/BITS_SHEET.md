# Bits ("Number") Sheet

What the bits sheet does, as of `feature/bits-sheet` after R5b (the move onto the document
store, task 34). Before R5b it was R5b's checklist; R5b kept every item, except where a decision
changed it (marked **(R5b)**). Items marked **(bug B*n*)** look unintended; the bug list with
steps and causes is in the bits audit report (task 32). Where the persisted format is involved,
the formats are authoritative: [Document v2](../../formats/DOCUMENT_V2.md#number-sheet) and
[Session v2](../../formats/SESSION_V2.md).

## Files

Paths under `src-app/features/tools/words/` unless they start with `src-`.

| File | Role |
| --- | --- |
| `features/sheets/bits-sheet/bits-sheet.tsx`, `use-bits-sheet-handler.ts` | The sheet: toolbar, the groups in a vertical scroller, the vertical minimap, ScrLock sync, saved scroll positions |
| `features/sheets/bits-sheet/keyed-debounce.ts` | One debounce per key: the per-row (and vertical) writers of the saved positions |
| `features/sheets/bits-sheet/bits-sheet-toolbar.tsx` | Resolution, ScrLock, Formats, Rows |
| `features/num-group/num-group.tsx` | One group: its horizontal minimap, the single-block portal, the row's scroller |
| `features/num-group/row-blocks.tsx`, `use-row-window.ts`, `row-window.ts` | The row's blocks: which of them are rendered (the row window) and the spacers for the others. See [What is rendered](#what-is-rendered) |
| `features/bitnum/` | An integer block: `bitnum.tsx`, `use-bitnum-handler.ts`, `header.tsx`, `number-input.tsx`, `bits.tsx` (the canvas bit grid), `bit-grid-tiles.ts` (its cell edges and tiles), `grid-size-observer.ts` (the grids' shared `ResizeObserver`), `bit-grid-colors.ts` (the grids' theme colours), `block-widths.ts` (minimum widths), `num-container.tsx`, `float-view.ts` (a block's float lines, label strip and hover texts; the class tag and the exact-value hover are `src-app/ui/controls/compact-number/shared/float-text.ts`, shared with the compact number view) |
| `src-shared/typescript/utils/float/` | The float core: the formats (`formats.ts`), decode and classify (`decode.ts`), the shortest and exact texts (`text.ts`), parsing rounded to nearest, ties to even (`parse.ts`), `nextUp`/`nextDown` and the step (`neighbours.ts`); `printToFloat` and `validateFloatNumber` for the callers |
| `src-app/ui/controls/hint-tooltip/` | The hover texts of the float lines, the step items and the label strip: a Joy `Tooltip` mounted only while it shows, on an anchor laid over the hovered element; its text is made then. Elements without a hover text have nothing of it |
| `features/bitnum/bits-sheet-items.ts` | What the sheet offers: an integer's operations, the formats and the rows, with their names. The block toolbar is made from it, and the documentation's page of the bits sheet |
| `features/colornum/` | A Color32 block: `colornum.tsx`, `color-input.tsx`, `color-info.tsx`, `header.tsx` |
| `ui/blocks-minimap/` | The minimaps (vertical for groups, horizontal for blocks); `geometry.ts`: boxes, thumb, ratio ↔ px |
| `ui/num-toolbar/` | A block's operation buttons and its "more" menu |
| `ui/num-converter-picker/` | The Formats picker (the bits toolbar's and the Number monitor's) |
| `stores/bits-store.ts` | View UI state that isn't persisted: the number sheet the view shows, whether rows and groups scroll |
| `stores/number-sheet-hooks.ts` | The per-block selectors: word, colour, sign, row signs, rows, converters, focus |
| `src-shared/typescript/tools/words/edit/number-sheet.ts` | Pure functions on a number sheet (document v2 data): words, bits, operations, colours, signs, resolution, rows, converters |
| `stores/document-store.ts` | The number sheet actions, one per user edit |
| `stores/sheet-actions.ts` | `setNumberResolution` (the document change, and the focus it removes) |
| `stores/view-state-store.ts` | Focus, scroll and flags per number sheet (the session's `view.sheets`) |
| `src-shared/typescript/tools/words/words.ts` | Bigint word, shift and colour helpers (any width, 1024 bits included) |
| `features/surface/surface.tsx` | Mounts the bits view and the calculator view once and shows the active one |

## Model

A number sheet is one unsigned integer `int` of `intResolution` bits (8, 16, 32, 64, 128, 256, 512
or 1024). Everything on the sheet is a view of that one value:

- a **word** is `(bits, index)`: bits `index × bits` to `index × bits + bits − 1` of the value,
  `index` 0-based from the least significant end, for every power of two `bits` from 8 to the
  resolution;
- a **colour** is word `(32, index)` read as RGBA: R is bits 0–7 of the word, G 8–15, B 16–23,
  A 24–31.

Editing any word or colour writes those bits of the one value, so every other view of the same
bits changes with it.

Per word the sheet also keeps a **sign** (`signMap["<index>:<bits>"]`, signed or unsigned, default
unsigned); per sheet the **row visibility** (`numberDefinitions`) and the **formats**
(`converters`).

The view holds no copy of any of this: each block reads its own word, colour, sign and focus from
the document and view-state stores, and each edit is one document-store action (see
[State Management](../../STATE_MANAGEMENT.md#number-sheets)).

## Layout

The sheet is a grid: the toolbar across the top, the groups in a vertical scroller below it, and
the vertical minimap on the right of the scroller. The scrollers' native scrollbars are hidden;
the minimaps are the scrollbars.

The bits view is mounted once when the document has sheets and stays mounted: switching to a
calculator sheet hides it with `visibility: hidden` (it keeps its layout and DOM). Switching
between number sheets shows the other sheet in the same view.

## Toolbar

| Control | Does |
| --- | --- |
| **Resolution** (select) | 8 … 1024. See [Resolution changes](#resolution-changes) |
| **ScrLock** (toggle) | Only shown while the rows scroll horizontally. Sets the `scroll-lock-horizontal` flag. See [Scroll](#scroll) |
| **Formats** (chips; click opens the picker) | The formats shown under each block's main input. Picker: `A2` … `A64` (an integer in that base) and the float formats `FLOAT`, `BF16` and `E5M2` (see [Float lines](#float-lines)); a click toggles one; the list is kept sorted (the float formats first, in that order, then other names, then the `A` entries by base). **Reset** removes the setting (the defaults `A2`, `A8`, `A16` apply); **Clear** sets none (the chip area shows "None"). Saved as `converters`. The calculator's pickers (Number node, Number monitor) offer `FLOAT` alone |
| **Rows** (multi-select chips) | Row visibility: one entry per integer size below the resolution (`Int <bits>`) and `Color 32`. Removing a chip hides that row, adding it shows it. The resolution's own row is not listed and is always shown. Saved as `numberDefinitions` |

The names follow D13 **(task 37, Q4)**: the formats are stored as `converters` and the rows as
`numberDefinitions`; the stored names didn't change. The labels are translated
(`tools.words.converters.many`, `tools.words.numberRows`); the Number monitor's formats picker has
the same title.

## Groups

One group (row) per integer size from the resolution down to 8, largest first, then the Color32
group. A row whose definition is not visible is not rendered at all.

| Row | Blocks | Shown |
| --- | --- | --- |
| `integer`, `bits` = resolution | 1 | always |
| `integer`, each smaller `bits` down to 8 | resolution / bits | when visible (default: visible) |
| `color32` | resolution / 32 | when visible and resolution ≥ 32 (none at 8 and 16) |

A 64-bit sheet has 15 integer blocks and 2 colour blocks; a 1024-bit sheet 255 and 32 (**287
blocks**).

Each group is: its horizontal minimap, a portal box (for single-block rows, below), and the row of
blocks. Blocks run **least significant first**: block `index` 0 (bits 0 to `bits − 1`) is the
leftmost and its header says `1`. Inside a block the bit grid runs the other way, most
significant bit on the left.

Every block has a minimum width of `bits / 8 × 140` px (a colour byte 140 px; a colour block its
four bytes, 560 px, plus its 1 px right border, set explicitly **(task 36)**: its automatic minimum
depended on its own width), so **every row of a sheet has the same minimum width, resolution / 8 ×
140 px** (1,120 px at 64 bits, 17,920 px at 1024; the colour row 1 px more per border, 17,951 px).
Rows grow to fill wider windows. A row that scrolls has every block at its minimum width, so a
block's position in it is known without measuring (the minimaps and the row window use this). Either all rows scroll horizontally or none does; the
sheet keeps one "rows scroll" flag (`hasHorizontalScroll`) for all of them.

**Single-block rows** (the resolution's own word, and any row with one block) render the block's
header, main input, toolbar and format inputs into the portal box above the row, so they stay in
view while the bit grid scrolls. Only the bit grid stays in the scrolling row. **(task 37, B4)**
The portal box is the group's state (a callback ref), so they render there from the block's
first commit: the block's first render leaves them out until the box is attached, and the box's
update renders them in it before the frame is painted. They never render in the row first, so
there is no layout jump at the first edit, and no remount (typed text and DOM focus are kept).

## Integer block

From top to bottom:

1. **Header**: the 1-based block number (`index + 1`), the sign label `"<bits> S"` or
   `"<bits> U"`, and `"LO:<2×bits>"` for even indexes or `"HI:<2×bits>"` for odd ones (which half
   of the next larger word it is). The resolution's own word (its row has one block) is no half
   of a larger word: its header shows only the number and the sign label **(task 37, B17)**.
2. **Main input**: the word in decimal, two's complement when the word is signed, centred.
   **(task 37, B5)** The input is about as wide as its text (`--chars` characters of 1ch, the
   font's digit width, plus half a character each side); its band (the background across the
   block) is its container's, so it looks as before. In a row that scrolls, the main input of a
   block wider than the row's visible part keeps in view:
   - it is `position: sticky`, with insets that centre it in the row's visible part. The row's
     own `ResizeObserver` (`use-row-window.ts`, the one the row window uses) writes the visible
     width on the scroller (`--row-width`), and marks the scroller `data-wide-blocks` while the
     row's blocks are wider than that. The scroller's callback ref writes the estimated width
     (the last row's, or the window's) when it is attached, so the first frame has it. Nothing is read from the layout. (Size containers and container queries
     would do the same in CSS alone, but they cost 42 more layout passes and ~4 ms when a
     1024-bit sheet is shown);
   - when the block's start or end is in view, the input stays inside the block, against that
     edge, so a text that fits the visible part of its block is whole there;
   - scrolling needs no script: the browser keeps it in place.

   A text longer than the visible width (a 512-bit value at 1,490 px of row, or the 1024-bit
   value in its portal box) fills the input and starts at its left edge, as an input shows a text
   that overflows it; the rest is reached by moving the caret in the input (or by selecting and
   copying). Words that fit their block (all blocks of rows that don't scroll, and blocks narrower
   than the visible part) are centred in the block, as before.
3. **Block toolbar**: when the block is focused, the operation buttons (8-bit blocks show the
   first five, the rest are in the menu), then a "more" (⋮) button that is always shown and opens
   all seven operations (the menu is rendered only while it is open):

   | Operation | Does to the word |
   | --- | --- |
   | none | 0 |
   | all | all ones |
   | random | uniform random bits |
   | bitwise-not | inverts every bit |
   | shift-left | `<< 1` (top bit dropped) |
   | shift-right | `>> 1`: a signed word fills with its top bit (arithmetic), an unsigned word with 0 (logical) **(R5b, Q3)** |
   | shift-right-unsigned | `>>> 1`, filling with 0 |

   The buttons come from `BITS_SHEET_OPERATIONS` (`bits-sheet-items.ts`); each says its name in its
   hover and to a screen reader (`tools.words.bitsSheet.operations`).

   A word with a float line (see [Float lines](#float-lines)) has two more items at the end,
   **one float down** (↓) and **one float up** (↑), in the format of its first float line: IEEE
   754's `nextDown`/`nextUp` on the bit pattern. Zeros step to the smallest subnormal, the largest
   finite value up to +∞ (−∞ up to the lowest finite value), and a NaN stays. E4M3 has no
   infinity: at ±448 the outward step does nothing. Their hover gives the step (one ULP, a power
   of two, in the same format's shortest text): "Next binary32 up: +7.450581e-9". On 8-bit
   blocks they are in the "more" menu, as the operations after the fifth.

4. **Converter inputs**, one per converter, when the block shows bases (all integer blocks):
   - `A<base>`: the word in that base (2–64), unsigned, uppercase for bases ≤ 36; bases 37–64 use
     `0-9A-Za-z+/` and are case sensitive. Label `"<base>:"`.
   - `FLOAT`, `BF16`, `E5M2`: the word as a float; see [Float lines](#float-lines).
   - Other converter names, and `A` bases outside 2–64 (`A0`, `A1`, `A65`), are not shown, like
     unknown names; they stay in `converters` and are saved. The Number Monitor does the same.
   - Entries naming the same format (`A16` and `a16`, `F` and `FLOAT`; only a hand-edited file
     has them) show one input, at the first entry's place **(task 37)**; the stored list keeps
     them all.
5. **Bit grid** (canvas): one cell per bit, most significant on the left, each labelled with its
   1-based bit number (`bitIndex + 1`); labels of 100 and more are drawn rotated. Words of 128
   bits and more get taller cells. Set bits are filled with the block's set-bit colour
   (`--bitnum-selected-bit-color`, set on every block by `num-container.module.scss`, `#f9e65c`
   for every block). The grid is drawn at alpha 1 when the
   block is focused, 0.7 otherwise. A word with a float line gets a label strip above the cells
   that marks sign, exponent and mantissa in the format of its first float line (see
   [Float lines](#float-lines)). **Clicking a cell toggles that bit**, focused block or not.
   - The grid renders at the device's resolution at every size. A canvas's backing store is at
     most 4,096 device px wide, so a wider grid is split at cell edges into several canvases side
     by side (tiles), each drawing only its own cells: at DPR 1 the 256-bit grid has 2, the
     512-bit 3 and the 1024-bit 5; at DPR 2 grids from 128 bits up are tiled. Clicks are taken on
     the tiles' box, so they work across tile borders. The export gets one vector drawing of the
     whole grid, registered on the first tile (the others are `data-export="skip"`).
   - The grid canvases are CPU-backed (`willReadFrequently`), so they aren't composited layers
     of their own: with accelerated canvases a 1024-bit sheet had ~97 layers and every changed
     frame paid ~60 ms of layerization. Other canvases of the app (the calculator's) are
     accelerated.
   - **Canvas setup (task 36).** Drawing a grid reads nothing from the layout, so mounting a
     sheet forces no layout per grid (it forced one per canvas: 261 on show, 524 on open):
     - Size: one `ResizeObserver` for every grid of the app (`grid-size-observer.ts`), registered
       in a layout effect. Its first callback, after the layout and before the paint of the
       frame the grid mounts in, gives the grid's width and draws it; later callbacks redraw on a
       resize. Value, focus and scale changes redraw (in a layout effect) with the last width.
       There is no window `resize` listener.
     - Colours: the border, text and cell background colours come from the CSS
       (`--control-border-color`, `--color`, `--bitnum-bit-bg-color`), read with
       `getComputedStyle` once per bits view, at the first grid drawn (`BitGridColorsContext`,
       provided by the sheet). The app has one theme; a theme switch would provide a new reader.
       The block's set-bit colour is a prop (`SET_BIT_COLOR` in `num-container.tsx`, which also
       sets it as `--bitnum-selected-bit-color` on the block).
     - Tiles: a grid mounts with the canvases its block's minimum width needs at the current
       scale (`estimatedTileCount`), so a tiled grid renders once on mount. A grid wider than its
       minimum (a window wider than the row's minimum) that needs more tiles adds them then.

### Float lines

A float format in `converters` adds a line to each word it applies to; a word it doesn't apply to
has none, as for unknown names:

| Name | Label | Words | Format |
| --- | --- | --- | --- |
| `FLOAT` (also `F`) | `F:` | 8 bits | OCP E4M3 ("FN": no infinity, only `S.1111.111` is NaN, ±448 the largest) |
| | | 16, 32, 64, 128, 256 bits | IEEE 754 binary16 … binary256 |
| `BF16` | `BF16:` | 16 bits | bfloat16 |
| `E5M2` | `E5M2:` | 8 bits | OCP E5M2 (IEEE-like: ±∞, NaNs; no quiet bit) |

- **The text** is the exact decimal when it is short: when it has no more significant digits
  than the format's count (E4M3 4, E5M2 3, binary16 5, bfloat16 4, binary32 9, binary64 17,
  binary128 36, binary256 73), or when it is a whole number under 1e21. Otherwise it is the
  shortest decimal that reads back to the same bits (rounded to nearest, ties to even). Either is
  in JavaScript's form (positional from 1e-7 to 1e21, else `1.5e+38`), with `.0` on whole numbers
  as 4.1.1 printed them: `0.1`, `1.0`, `-0.0`, `Infinity`, `-Infinity`, `NaN`. So E4M3's 448,
  E5M2's 57344 and binary16's 65504 read `448.0`, `57344.0` and `65504.0`, not the rounder
  shortest texts `450.0`, `60000.0` and `65500.0`; binary32's 2^30 reads `1073741824.0`. The
  Number monitor's float rows and the label strip's mantissa follow the same rule.
- **`≈`**: when that text isn't the exact value, a muted `≈` follows the label (`F:≈0.1`). The
  line's hover gives the exact decimal, complete up to 800 significant digits (every binary64
  is); a longer one (binary128 and binary256 far from 1) is cut, with its digit count.
- **The class**, at the end of the line in the label's style, where the value doesn't say it:
  `subnormal`, `qNaN`, `sNaN`. Normal numbers, ±0 and ±∞ show nothing (the value reads `-0.0`,
  `Infinity`), nor does the NaN of E4M3 and E5M2 (one kind only). In a block too narrow for it, it
  is cut with an ellipsis; the value keeps the width of its text.
- While the line is edited, neither `≈` nor the class shows.
- A block with a `BF16:` or `E5M2:` line gives all its lines' labels that width, so the values
  stay in one column.
- **The label strip** follows the first float line of the word. Each field shows its value where
  it fits the field's width, else its name as before (`S`, `Exponent (8)`, `Mantissa (23)`;
  without the widths on 8-bit words): `S +`/`S −`; `Exponent −4` or `Exp −4` (the unbiased
  exponent; a subnormal's is the smallest normal exponent); `Mantissa 1.6` (the significand,
  1.f or 0.f, in the same format's text: `Mantissa 1.75` in E4M3).
- **A strip value has at most 8 significant digits**, the size of binary32's
  `Mantissa 1.6033936`. A longer one (most of binary64's, and binary128's and binary256's) is the
  exact significand rounded to 8 digits (ties to even) after a muted `≈`: `Mantissa ≈1.5707963`.
  The float line above gives the whole value. Exponents are integers of at most 6 digits, never
  rounded. A value that still doesn't fit its field shows the field's name.
- Zeros, infinities and NaNs keep the names of the exponent and mantissa. A hover on a field gives
  its bits: the sign; the exponent field, biased and unbiased (`01111011 = 123 − 127 = −4`); the
  mantissa field and the significand in binary and as an exact decimal, whole even where the
  strip rounds it (a NaN: quiet or signaling and its payload).

### Editing a value

- Inputs are editable only in the focused block. In other blocks they are read-only and swallow
  keys other than arrows, Tab, Home and End.
- Typing marks the input as edited (styled); nothing is written yet.
- **Enter** validates and writes: integer inputs accept the base's digits (with an optional `0b`,
  `0o` or `0x` prefix in bases 2, 8 and 16), a leading `-` only in decimal, and the range of the
  word (signed range when the word is signed; converters are always unsigned). An invalid entry
  shows a warning snackbar and stays in the input. A float line accepts a decimal (`0.1`,
  `-12.5e-3`, `.5`), a hex float (`0x1.8p3`), `inf`/`infinity` and `nan` with an optional sign,
  and `-0`, in any case. It writes the nearest float (ties to even, exact at every width); when
  that isn't the number typed, an info snackbar gives the value stored ("Stored as the nearest
  binary32: 0.100000001490116119384765625", cut after 60 digits). A number beyond the largest
  finite value after rounding is refused (warning), as is `inf` in E4M3; a number too small
  rounds to ±0. Float lines are editable at every width (128 and 256 bits too).
- **Escape** and leaving the input (blur) restore the shown value: the float text in the float
  input, the digits of its base in the others.
- There is no clipboard feature of its own: copy and paste are the native ones of the text
  inputs (read-only inputs can be selected and copied).

## Color32 block

A colour block spans four byte columns, R, G, B, A, each 140 px wide with:

- a header: block number, the part letter, and a swatch of that channel (the A swatch shows the
  colour with its alpha on a checkerboard);
- a decimal byte input (0–255), editable in the focused block. Enter writes the byte into the
  colour (an invalid value shows a warning snackbar and stays in the input); Escape and blur
  restore it.

Under the four columns: a colour circle, a colour view, the colour in 14 CSS formats (`HEX`,
`HEXA`, `RGB`, `RGBA`, `HSL`, `HSLA`, `LAB`, `LABA`, `LCH`, `LCHA`, `OKLAB`, `OKLABA`, `OKLCH`,
`OKLCHA`), and four sliders (R, G, B on black-to-channel tracks, A on a checkerboard) with MIN and
MAX buttons.

- A format input is always editable (focused block or not); on focus it selects its text. Enter
  parses any CSS colour: a colour with alpha written in an alpha format sets R, G, B and A; any
  other sets R, G and B and keeps A. Invalid input shows a warning snackbar. Escape and blur
  restore the shown text.
- A slider writes its channel on every change while dragging; MIN and MAX set 0 and 255.

## Focus

- One block of the sheet is focused, or none: `focusedBlock = (type, bits, index)`. A new sheet
  has none focused.
- A mousedown on a block focuses it, except on elements marked `data-prevent-focus` (the toolbar
  buttons). A mousedown on an integer block's header also selects its main input's text and
  focuses the input. A mousedown on a colour byte column focuses the colour block and selects
  that byte's input.
- The focused block shows a black background, a highlighted header, its operation buttons, its
  bit grid at full alpha, editable inputs, and a highlight on its box in its row's minimap and on
  its row in the vertical minimap.
- Focus is saved in the session (`view.sheets[id].focusedBlock`) and restored when the sheet is
  shown again.
- **Focusing an input focuses its block (R5b, Q9):** an input reached by Tab, or focused any
  other way, focuses the block it is in, so it becomes editable. This applies to the main,
  converter, colour byte and colour format inputs, also in the single-block portal. Toolbar
  buttons don't focus a block. There is no arrow-key navigation between blocks and no other
  keyboard shortcut on the bits sheet.
- The focused block stays rendered when its row is scrolled away from it, so it keeps its DOM
  focus and the text being typed (see [What is rendered](#what-is-rendered)).
- Focusing does not scroll: there is no focus-into-view of its own. Tab (or a click on a partly
  hidden input) scrolls the input into view, as the browser does; that counts as a user scroll
  (it is saved, ScrLock syncs it, and it ends a pending restore; see [Scroll](#scroll)).
- A resolution change that removes the focused block clears the focus: nothing is focused
  **(R5b, B11)**.

## Signs

- Each integer word has a sign flag, default unsigned. It changes how the main input shows the
  word (two's complement when signed) and the range Enter accepts; the converter inputs, the bit
  grid and the float input don't change. The minimap boxes of integer rows show `S`/`U`.
- **Toggle**: a mousedown on the `"<bits> S|U"` header label of the **focused** block. On an
  unfocused block the same mousedown only focuses the block.
- The signs of words are independent: signing word `(64, 0)` doesn't sign `(32, 1)`.
- Colour words have no sign.
- A resolution change drops the sign entries of words that no longer exist, as the row
  definitions are normalized; growing the resolution again doesn't bring them back **(R5b, Q2)**.
  Entries that aren't a word key (`"<index>:<bits>"`) are dropped then too; loading and saving
  keep `signMap` as it is.

## Scroll

- **Vertical**: the groups scroll in the sheet's scroller (wheel, trackpad, keyboard, or the
  vertical minimap). **Horizontal**: each row scrolls on its own (shift-wheel, trackpad, keyboard
  and Tab focus, or its minimap's track and thumb).
- **User scrolls.** A scroll counts as the user's when it follows a user input on that scroller
  within 500 ms: wheel, touch, pointerdown, focus moving into it, a key while the last pointerdown
  was in it or focus is in it, a click on its minimap track or a drag of its thumb. Scrolls the
  view makes itself (a restore, a ScrLock sync) and scrolls nobody asked for (the browser
  clamping after the content shrank, scroll anchoring) aren't user scrolls: nothing is synced or
  saved for them.
- **ScrLock** (`scroll-lock-horizontal`): while on, every user scroll of a row (any of the inputs
  above) sets every other shown row to the same `scrollLeft` in **px** (the rule the thumb drag
  used before; all rows have the same minimum width, so the same px is the same bit column).
  The rows moved by the sync don't sync back. Each moved row's own position is saved too.
- **Saved positions**: 300 ms after a row (or the sheet) last scrolled, its position is written to
  the session: `scroll.blocks["<type>:<bits>"]` and `scroll.vertical`, as a ratio 0–1 of the
  scroll range (the unit Session v2 specifies). **(task 35)**:
  - Only user scrolls (and the ScrLock syncs they cause) write. Mounting, showing a sheet,
    resizing and resolution changes write nothing, so a saved position of a row that fits now
    stays saved. `null` isn't written.
  - Each row has its own 300 ms debounce, and the vertical position another, so rows scrolled
    within 300 ms of each other are all saved.
  - The writes keep the sheet that was scrolled. Pending writes are flushed when a sheet is
    shown (also the same one again, coming back from a calculator sheet) and when the view
    unmounts, so they never land on another sheet and the restore reads them, and before the
    session is written when the page is hidden or closed (`onBeforeSessionFlush`), so a reload
    within 300 ms of a scroll keeps it.
- **Restore**: each time a sheet is shown, each scroller (the vertical one and every row) is set
  to its saved ratio of its current range (no saved position: the start). The restore stays
  pending until the user scrolls that scroller: whenever the content's size changes before that
  (the rows mounting, the single-block portal move, a converter or resolution change, a window
  resize) it is applied again, so it ends at the content's final size. A row that fits keeps its
  restore pending and takes the saved position when it becomes scrollable. A user scroll (also
  a focus-into-view) ends it, so the restore never fights the user.

## Minimaps

Both are [`BlocksMinimap`](../../../../../src-app/features/tools/words/ui/blocks-minimap/), and act
as the scrollbar of their scroller:

- **Vertical** (right edge, 32 px wide): one box per shown group, labelled with its type and bits
  (rotated). The focused block's group is highlighted.
- **Horizontal** (above each row, 23 px high): one box per block. Box labels depend on the box
  width: block number; `"<bits> S|U"` (integers, over 46 px); the type for colour rows (over
  60 px); `"HI|LO:<2×bits>"` (over 80 px; not in a row of one block, the resolution's own word);
  nothing under 20 px. The focused block is highlighted.
- A minimap collapses to zero size when its content fits.
- The thumb shows the visible part (at least 20 px); dragging it scrolls, a click on the track
  jumps there.
- **Geometry (task 35).** A row's boxes come from its block count: the blocks of a row all have
  `flex: 1` and the same minimum width, so box `i` of `n` is at `i / n` and `1 / n` long, at any
  width. The vertical minimap measures its groups' offsets, but only when a group is added or
  removed (a `childList` observer on the scroller, not its subtree) or a group's size changes
  (a `ResizeObserver` on each group). The scroller and the track are observed for size too.
  The boxes stay the same array while unchanged, and each box is memoized on primitive props,
  so a focus or sign change re-renders only the boxes whose mark changed.
- **On scroll** only the thumb moves: its size and offset are set on the element (style), with no
  React render and no read of the children. Edits, focus and sign changes inside the sheet don't
  make the minimaps measure anything.

## What is rendered

**(task 36)** A row renders only the blocks in or near its visible part; a spacer of the right
width stands for each run of the others, so the row's width, its scroll range and its minimap are
exactly as with every block rendered. At 1024 bits (1,490 px of row in view) 37–51 of the 287
blocks are rendered, depending on the scroll positions: 1 of 1 in the 1024-bit row, 2 of 2 at 512,
2–4 of 4 at 256, 2–4 of 8 at 128, 3–5 of 16 at 64, 4–6 of 32 at 32, 7–9 of 64 at 16, 12–14 of 128
at 8, and 4–6 of the 32 colour blocks.

- **The window**: the blocks under the row's visible width plus one more on each side
  (`ROW_OVERSCAN`), and the focused block wherever it is. A row that fits (no horizontal scroll)
  renders all its blocks: its blocks grow to share the width, so their positions aren't the
  minimum widths. Single-block rows always render their block.
- **Positions**: block `i` of a row that scrolls starts at `i ×` its minimum width (a colour
  block's 561 px; the last one has no border, 560 px). The row reads only its scroller's
  `scrollLeft` (on `scroll`) and width (its own `ResizeObserver`); nothing is measured per block.
- **When it moves**: on the row's `scroll` event and when the scroller's width changes. A change
  of window renders synchronously (`flushSync`): scroll events and resize callbacks come before
  the frame is painted, so blocks coming into view are drawn in the same frame, at any scroll
  speed (thumb drags and track clicks jump straight there). A move inside the same window renders
  nothing. Only the row's block list renders (`RowBlocks`); the blocks that stay don't.
- **Mount**: before the scroller has a size, the first window is estimated from the row's saved
  position and the last width a row scroller had (or the window's width), so a restored row mounts
  its blocks at the restored position, not at the start.
- **Showing a sheet (task 37)**: when a sheet is shown (`restoreKey` changes), the window is
  estimated again from the row's saved position and its width, in the same render. So switching
  sheets renders the blocks of the restored position once, not the previous position's blocks
  first (at 1024 bits, with the rows of one sheet at their ends and the other's at their starts:
  63 → 33 block renders per switch).
- **Restore and ScrLock**: the rows are scrolled over their spacers (the scroll range is the full
  one), and the blocks there mount with the row's scroll event. A ScrLock sync moves each row's
  window directly (`NumGroupRef.syncTo`), not one frame later at its scroll event.
- **Focus**: the focused block stays rendered when its row scrolls away from it, so DOM focus,
  the text being typed and the block's state are kept. Moving the focus to a block that isn't
  rendered takes a scroll there first: the bits sheet has no focus-into-view of its own and no
  keyboard navigation between blocks, and a minimap click scrolls (it doesn't focus).
- **Tab**: the blocks just outside the visible part are rendered, so Tab from the last visible
  block moves into the next one; the browser scrolls it into view, the window moves with the
  scroll, and the block after it mounts. So Tab walks through every block of a row in order, and
  leaves the row only after its last block, as with every block rendered. Shift+Tab works the same
  way to the left.
- **Minimaps**: the boxes come from the block count (see [Minimaps](#minimaps)), and the focus and
  sign marks from the stores, so blocks that aren't rendered show their marks.
- **Edits made elsewhere** (a Number Link edit in a calculator sheet, opening a document) reach
  the rendered blocks through their selectors; a block that mounts later reads the current value.
- **Unmounting**: a block that leaves the window unmounts (its canvases and listeners go), except
  the focused one.
- **What a block renders (task 37, P6)**: a block and its boxes are plain elements with static
  classes (SCSS modules) and CSS variables, not MUI `Box`es with `sx` objects: `NumContainer`,
  the group's boxes, the colour block's boxes. An unfocused block's toolbar has no button group
  (an empty box takes its place), and the "more" menu is rendered only while it is open. At 1024
  bits, mounting an integer block renders 18 components (31 before), a colour block 40 (76), and
  a focus change 86 (118).

## Resolution changes

Choosing a resolution:

- masks the value to the new resolution: growing keeps the value (new high bits 0), shrinking
  drops the high bits;
- rebuilds the rows: sizes from the new resolution down to 8 and Color32; existing rows keep
  their visibility, new rows are visible; the new resolution's row is always shown;
- drops the signs of words that no longer exist (Q2), and clears the focus when its block no
  longer exists (B11);
- keeps the other signs, the converters, flags and saved scroll positions;
- is one document change (the session and VS Code see one edit).

## Number sheets and the view

- Switching to another number sheet shows its value, signs, rows, formats, focus, scroll and
  flags; the saved scroll positions are applied each time a sheet is shown.
- A change to the shown sheet made elsewhere (a Number Link edit in a calculator, opening a
  document) shows at once, through the same selectors; removing it resets the view.
- While hidden behind a calculator sheet the view stays mounted and costs little **(R5b, Q10)**:
  a Number Link edit re-renders only the blocks whose word changed (for one bit, 8 integer
  blocks and 1 colour block), and edits to other sheets re-render nothing. The minimaps don't
  react to it (task 35).

## Empty and edge states

| State | Behaviour |
| --- | --- |
| No sheets | "No sheets. Add one:" with the two sheet types: the last sheet was closed, and the document is still open |
| No converters (Clear) | Blocks show only the main input; the chip area shows "None" |
| Unknown converter names, `A` bases outside 2–64 | Kept and saved; not shown |
| `FLOAT` and words over 256 bits | No float line; no float labels on the grid; no step items |
| `FLOAT` and words of 128 and 256 bits | Shown and editable |
| `BF16` on words other than 16 bits, `E5M2` on words other than 8 bits | No line (like an unknown name); the other float lines show |
| `FLOAT` and `BF16` (or `E5M2`) on the same word | Both lines, in the stored order; the label strip and the step items follow the first |
| `BF16`, `E5M2` in a document opened in 4.1.1 | Kept and saved, not shown (unknown names); the chip area lists them |
| No float format | The block, its toolbar and its grid as without this feature |
| E4M3 at ±448 | The outward step item does nothing (no infinity) |
| All smaller rows hidden | Only the resolution's own row (and nothing else) |
| 8-bit sheet | One block, no colour row; the 8-bit block toolbar shows 5 operations |
| 1024-bit sheet | 287 blocks, of which 37–51 are rendered (see [What is rendered](#what-is-rendered)), rows 17,920 px wide; bit grid labels rotated; the 256-, 512- and 1024-bit grids tiled; the 128-, 256- and 512-bit main inputs keep to the visible part of their rows; the 512- and 1024-bit decimal values are longer than the visible width and show their start |

## What is saved

| Data | Where | Field |
| --- | --- | --- |
| Value | document | `int` (hex) |
| Resolution | document | `intResolution` |
| Signs | document | `signMap` (`"<index>:<bits>"` → boolean; `false` entries may be present; entries of words removed by a resolution change are dropped) |
| Rows (visibility) | document | `numberDefinitions` (normalized to the resolution) |
| Formats | document | `converters` (absent = defaults `A2`, `A8`, `A16`; `[]` = none) |
| Focused block | session | `view.sheets[id].focusedBlock` (`{type, bits, index}` or `null`) |
| Scroll positions | session | `view.sheets[id].scroll.vertical`, `.scroll.blocks["<type>:<bits>"]` (ratio 0–1; written only after a user scroll) |
| Flags | session | `view.sheets[id].flags` (`["scroll-lock-horizontal"]` or `[]`) |
| Whether rows/sheet scroll, minimap sizes, input text being edited, picker open | nothing | recomputed |

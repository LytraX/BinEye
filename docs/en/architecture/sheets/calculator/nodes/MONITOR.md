# Monitor Nodes

Monitors are the calculator graph's read-only sinks: each shows the value at its one input and sends
nothing. There are four: the Number, Color, Bits and LED monitors. They are kinds `monitor.number`,
`monitor.color`, `monitor.bits` and `monitor.led` ([Node Kinds](../NODE_KINDS.md)), stored as
`type: "monitor"` with `monitorType` `number`, `color`, `bits` or `led`
([Document v2](../../../formats/DOCUMENT_V2.md)).

## Common to all monitors

- **Input:** one receiver, `input`, on the left edge (`monitorPorts`). Any Number-typed value can be
  connected; the monitor shows the value that arrives.
- **Outputs:** none.
- **Look:** BitsMixer's monitors': a dark slate header with a light title, and the kind's own icon
  before it (`MONITOR_ICONS`, `nodes/monitor/monitor-icon.ts`): `#` for Number, a palette for Color,
  binary digits for Bits, a bulb for LED. The sidebar's row has the same icon in place of the colour
  bar.
- **Created from:** the operations sidebar's Monitors group (a click, or the entry dragged onto the canvas).
- **Stored fields:** `converters` (format ids) and `signed`. A new monitor of any kind gets the
  defaults (`A2`, `A8`, `A16`, signed), as they were always created. Only the Number monitor uses
  them; the Color, Bits and LED monitors keep whatever they carry and save it back unchanged.
- **Component:** `MonitorNode` (`features/calculator/nodes/monitor/`) for all four, through each
  kind's `view.component`. It reads the value from the props the sheet passes.
- **More menu** (`MonitorNodeMoreMenu`): "Copy All Values", the formats picker (titled
  "Formats", as on the bits sheet toolbar; Number monitor only), "Rename…", "Copy ID", "Documentation", "Remove". The
  Endianness Converter uses the same menu (without formats or a name,
  [Converter](CONVERTER.md#endianness-converter-converterendianness)), and so does the
  [Switch](OPERATION.md#10-the-switch-node).

### Empty state

A monitor without a value shows an empty state instead of a value (the LED shows an unlit lens and
`?` instead, see [LED Monitor](#led-monitor-monitorled)): a short italic line in the
tertiary text colour, the look of the Integer Words Selector's empty state. The decision is
`monitorEmptyState(kind, value)` (`tools/words/node-types/monitor-number/model.ts`):

| State | When | Text (i18n key) |
| --- | --- | --- |
| `noValue` | no value: unconnected, or the input sends none (a source in a loop, or of an unknown kind) | "No input value" (`tools.words.nodes.monitorEmpty.noValue`) |
| `noColorData` | Color monitor only: the value is narrower than 32 bits | "No color data" (`tools.words.nodes.monitorEmpty.noColorData`) |

### In the monitor sidebar

A calculator sheet has the shared monitor sidebar at its right
([node canvas](../../../node-canvas/README.md#the-monitor-sidebar)): a monitor selected on the sheet
shows there in a tab, at the size of the panel. Each kind's body is one component, `MonitorBody`
(`nodes/monitor/monitor-body.tsx`), drawn in the node and in the tab. With `room`, the panel's width, it is
laid out for that width; the node has none and keeps its own size. The text is as large as in the node
at 100 %, whatever the sheet's zoom. The view scrolls down, never sideways.

| Kind | In the tab |
| --- | --- |
| Number | The same rows, as wide as the panel. A long value wraps there |
| Bits | The grid with 8, 16 or 32 bits a row, the most whose numbers stay readable at the width |
| Color | The circle and the two colours, with the four values under them, in rows of two in a narrow panel, or beside them in a wide one |
| LED | The light, its chip and its colour |

A monitor with nothing wired to it says *Connect an input.* there. One that is wired and has no value
shows its node's empty state.

**The bar** over the view (`monitor-sidebar/monitor-view.tsx`) has the look of BitsMixer's monitor bars
(`_monitor-bar.scss`): the value's width at the left, and at the right *Formats*, the more menu's picker
(Number only), and Copy, which copies what *Copy All Values* does. The sign, the formats and the LED's
colour changed there are the node's, each one undo step.

**Its state:** the width and open are settings (`sheets.calculator.sidebar`), and the pinned tabs are kept
on the device by sheet, never in the document
([Other persisted data](../../../formats/OTHER_PERSISTED_DATA.md#pinned-monitors-tool-words-pins)). A
document opened starts from its pins; until it's closed a sheet keeps its tabs. The keys pressed in the
sidebar are its own: Delete on a tab closes the tab, and none reaches the sheet's nodes.

**In a window of its own:** as BitsMixer's, by the same rules
([The sidebar's window](../../../node-canvas/README.md#the-sidebars-window)), and apart from it: both can be
open at once. Its button is before the sidebar's in the toolbar, and its item is in the more menu of
every monitor and in a tab's menu. Its title is "‹document name› · Words sidebar". It shows the
calculator shown last in the page, also while the page shows a number sheet, another tool or the
settings, and says so when there is none, as after a start on a number sheet. *Reveal* brings that
calculator back. Its tabs are `windowTabs` (`monitor-sidebar/monitor-tabs.ts`), with their pins in the
sheet's own entry, and its place in a browser is `sheets.calculator.sidebar.windowPlace`. It can be split
into [panes](../../../node-canvas/README.md#panes); which pane a pinned tab is in is in that entry too.

**What draws again:** the sidebar takes no props and reads its tabs' titles and wires, a view its
monitor's settings and its value. So a node dragged, a pan and another node's value draw nothing there.

### Copy All Values

The more menu item copies what the monitor shows as plain text, one line per row. The text comes
from the kind's `copyText(node, value)` (the registry field, see
[Node Kinds](../NODE_KINDS.md#copy-text-copytext)); the sheet computes it for the open menu's node
from the live node and its value. With no value (`copyText` returns `null`, the monitor shows its
empty state) the item is disabled. A clipboard error is logged to the console and otherwise
ignored, as the Number node's "Copy Value" does.

---

## Number Monitor (`monitor.number`)

- **Display:** a column of compact number views of the input value, at the input's width:
  1. the decimal value, with its width and sign labels (`32 BIT`, `SIGNED`). A click on the sign
     label toggles the stored `signed`;
  2. one row per stored format (`converters`, default `A2`, `A8`, `A16`), in the stored order, with
     its base label (`BASE 16`, or `FLOAT 32` for `F`). Format ids that don't parse are skipped.

  The rows and their text are pure helpers shared by the view and the copy text:
  `numberMonitorRows` and `numberMonitorRowText` (`tools/words/node-types/monitor-number/number-monitor-rows.ts`),
  on top of the compact number view's own `compactNumberState`, `compactNumberText` and
  `compactNumberLabels`.
- **Empty state:** `noValue`. The sign label is hidden with the rows (there is nothing to toggle).
- **More menu:** Copy All Values, the formats picker (with Reset and Clear), Rename…, Copy ID, Documentation, Remove.
- **Copy text:** `<label>: <value>` per row, the labels joined with spaces and upper-cased, as the
  view shows them:

  ```text
  32 BIT SIGNED: 305419896
  BASE 2: 10010001101000101011001111000
  BASE 8: 2215053170
  BASE 16: 12345678
  ```

## Color Monitor (`monitor.color`)

- **Display:** the input's first 32-bit color (bits 0–31; R is the low byte, then G, B, A): a color
  circle, the color without and with alpha, and the R, G, B, A values as 8-bit unsigned decimals.
- **Empty state:** `noValue`, or `noColorData` for an input under 32 bits.
- **More menu:** Copy All Values, Rename…, Copy ID, Documentation, Remove.
- **Copy text:** the color as `#rrggbbaa`, then the four values as the node shows them:

  ```text
  #78563412
  R: 120
  G: 86
  B: 52
  A: 18
  ```

## Bits Monitor (`monitor.bits`)

- **Display:** a read-only grid of the input's bits, at the input's width. It is the Bits Mapper's
  grid (`BitsMapper` with `readOnly`): the same order (most significant first), numbering (1 is the
  least significant bit), 16 bits per row, dot sizes and colours. The node has the Bits Mapper's
  body (minimum width 360, 16 px margins), so at the same width it has the same size:

  | Width | Node size (px, unzoomed) |
  | --- | --- |
  | 8 | 360 × 158 |
  | 16, 32 | 383 × 158 |
  | 64 | 383 × 164 |
  | 128 | 511 × 324 |
  | 256 | 511 × 580 |
  | 512 | 511 × 1092 |
  | 1024 (the widest) | 511 × 2116 |

  When the input's width changes the grid and the node follow. In the monitor sidebar the grid is fitted
  to the panel (`fit`).
- **Read-only:** the grid has no pointer handlers: a click or drag changes nothing, there is no
  hover highlight, and the cursor stays the default one. The canvas has `role="img"` and the label
  `Bits (<n> bits)`.
- **Empty state:** `noValue` (no grid).
- **More menu:** Copy All Values, Rename…, Copy ID, Documentation, Remove (no formats or sign).
- **Copy text:** the width and the bits, most significant first, in groups of 8:

  ```text
  32 bits: 00010010 00110100 01010110 01111000
  ```

- **Export:** the SVG export still draws the Number monitor's single-row bit strip
  (`bitsGridExportContent`), not the grid; Phase C reworks export.

## LED Monitor (`monitor.led`)

A light for a Boolean state: a single-bit flag, a comparison's result, a
[Switch](OPERATION.md#10-the-switch-node), or any value. New in 4.1 (decided with the user,
2026-11-04); a 2.0 build keeps it as an unknown subtype (an opaque frame named `monitor.led`, its
wires kept).

- **Input:** the common one, a value of any width (1 to 1024 bits).
- **Display:** a round lens, and under it a chip in the compact number views' style (`8 BIT`, as
  a Number monitor's value shows it) with what arrived: the width and the decimal value, read by
  the value's own sign (`1 BIT | 1`, `8 BIT | 42`, `8 BIT | -1`). The widget is `LedMonitor`
  (`ui/monitors/led-monitor/`); the rules are pure helpers in its model
  (`tools/words/node-types/monitor-led/model.ts`): `isLedLit`, `ledChip`, `ledColorOf`.
  - **Lit** when the value is non-zero at its width: the lens takes the light's colour and glows
    (an outer shadow).
  - **Unlit** when it is zero: a dark lens, the same in every colour.
  - **No value** (unconnected, or the input sends none): an unlit lens and `?` in the chip, so "no
    value" never reads as "off". The LED has no empty-state text; `monitorEmptyState` still says
    `noValue` for it.
- **Colour:** per node, `green` (the default), `red`, `amber` or `blue`, stored as `ledColor`
  ([Document v2](../../../formats/DOCUMENT_V2.md#nodes)); a new LED stores none and is green, and
  picking green drops the field. A colour this build does not know shows as green and
  is kept until another is picked. The colours are theme tokens
  (`tools.words.sheets.calculator.nodes.led.<colour>`, with `led.off` for the dark lens and
  `led.rim` for its edge).
- **Colour picker:** a row under the light in the operations' option-column style: the word
  "Color", then the Joy `Select` the Integer Words Composer uses, borderless, a swatch beside each
  name. It is an action control, marked `data-export="skip"`. The store action is
  `setLedMonitorColor` (`updateLedMonitorColor` in the calculator store).
- **More menu:** Copy All Values, Rename…, Copy ID, Documentation, Remove.
- **Copy text:** the chip's value, `null` (the item disabled) without a value:

  ```text
  Value: 1
  ```

- **Export:** drawn as on screen: the lens and the highlight are fills, borders and opacity, and the
  glow is an outer `box-shadow`, all of which the export walker draws ([Export](../EXPORT.md)).

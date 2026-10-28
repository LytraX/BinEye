# Monitor Nodes

Monitors are the calculator graph's read-only sinks: each shows the value at its one input and sends
nothing. There are three: the Number, Color and Bits monitors. They are kinds `monitor.number`,
`monitor.color` and `monitor.bits` ([Node Kinds](../NODE_KINDS.md)), stored as `type: "monitor"`
with `monitorType` `number`, `color` or `bits` ([Document v2](../../../formats/DOCUMENT_V2.md)).

## Common to all monitors

- **Input:** one receiver, `input`, on the left edge (`monitorPorts`). Any Number-typed value can be
  connected; the monitor shows the value that arrives.
- **Outputs:** none.
- **Created from:** the toolbar's Monitor menu (a click, or the button dropped on the canvas).
- **Stored fields:** `converters` (format ids) and `signed`. A new monitor of any kind gets the
  defaults (`A2`, `A8`, `A16`, signed), as the menu always created them. Only the Number monitor uses
  them; the Color and Bits monitors keep whatever they carry and save it back unchanged.
- **Component:** `MonitorNode` (`features/calculator/nodes/monitor/`) for all three, through each
  kind's `view.component`. It reads the value from the props the sheet passes.
- **More menu** (`MonitorNodeMoreMenu`): "Copy All Values", the formats picker (titled
  "Formats", as on the bits sheet toolbar; Number monitor only), "Remove". The Endianness Converter uses the same menu (Copy All Values and Remove,
  [Converter](CONVERTER.md#endianness-converter-converterendianness)).

### Empty state

A monitor without a value shows an empty state instead of a value: a short italic line in the
tertiary text colour, the look of the Integer Words Selector's empty state. The decision is
`monitorEmptyState(kind, value)` (`node-types/monitor-number/model.ts`):

| State | When | Text (i18n key) |
| --- | --- | --- |
| `noValue` | no value: unconnected, or the input sends none (a source in a loop, or of an unknown kind) | "No input value" (`tools.words.nodes.monitorEmpty.noValue`) |
| `noColorData` | Color monitor only: the value is narrower than 32 bits | "No color data" (`tools.words.nodes.monitorEmpty.noColorData`) |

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
  `numberMonitorRows` and `numberMonitorRowText` (`ui/monitors/number-monitor/number-monitor-rows.ts`),
  on top of the compact number view's own `compactNumberState`, `compactNumberText` and
  `compactNumberLabels`.
- **Empty state:** `noValue`. The sign label is hidden with the rows (there is nothing to toggle).
- **More menu:** Copy All Values, the formats picker (with Reset and Clear), Remove.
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
- **More menu:** Copy All Values, Remove.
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

  When the input's width changes the grid and the node follow.
- **Read-only:** the grid has no pointer handlers: a click or drag changes nothing, there is no
  hover highlight, and the cursor stays the default one. The canvas has `role="img"` and the label
  `Bits (<n> bits)`.
- **Empty state:** `noValue` (no grid).
- **More menu:** Copy All Values, Remove (no formats or sign).
- **Copy text:** the width and the bits, most significant first, in groups of 8:

  ```text
  32 bits: 00010010 00110100 01010110 01111000
  ```

- **Export:** the SVG export still draws the Number monitor's single-row bit strip
  (`bitsGridExportContent`), not the grid; Phase C reworks export.

---

## Proposed

### Boolean Indicator (LED) Monitor

A simple, compact node for visualizing a boolean state (true/false, on/off).

- **Input:** a single integer of any bit-width.
- **Display:** a small visual indicator, styled like an LED light.
- **Behavior:**
  - **On (e.g., green light):** the input value is non-zero.
  - **Off (e.g., grey or red light):** the input value is zero.
- **Use case:** monitoring single-bit flags, the result of a comparison, or any binary state within
  the graph.

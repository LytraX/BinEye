# Converter Nodes

Status: Approved (2026-10-28), built (task 23)

A converter takes one value and sends one value of the same kind of data, transformed: the bytes
reversed, for now. Converters are one in, one out; nodes that join several values into one are
[Composers](COMPOSER.md), the selectors' counterparts.

| Kind | Stored as | 2.0 |
| --- | --- | --- |
| `converter.endianness` | `type: "converter"`, `converterType: "endianness"` | in |

The other converters once planned here are in [Not in 2.0](#not-in-20).

## Common to all converters

- **Input:** one receiver, `input`, on the left edge at mid-height. Required: without it the
  converter has no value.
- **Output:** one transmitter, `output`, on the right edge at mid-height.
- **Values:** the output is computed from the value at `input`; no input value, no output value.
  Results are **unsigned**, like the operations' results. The value a converter shows (the node's
  `value`, which its body, copy text and export read) is its input; the body derives the output
  from it.
- **Color:** the `converter` token's, as BitsMixer's Bytes nodes ([Colours](../NODE_KINDS.md#colours)).
- **Created from:** the operations sidebar's Converters group (after Composers).
- **Component:** `ConverterNode` (`features/calculator/nodes/converter/`).

---

## Endianness Converter (`converter.endianness`)

Reverses the byte order of an integer: little endian to big endian and back (the same operation
both ways). For data from a system with the other byte order: network protocols, file formats.

- **Data:** none (no fields besides `converterType`).
- **Input:** `input`, any width.
- **Output:** `output`, the input's width.
- **Value:** byte `i` of the input (from the least significant end) becomes byte `n − 1 − i`, with
  `n = bits / 8`:

  ```text
  output = Σ ((input >> 8i) & 0xFF) << 8(n − 1 − i),   i = 0 … n − 1
  bits   = input bits
  ```

  `0x12345678` (32 bits) gives `0x78563412`; `0x1234` (16 bits) gives `0x3412`. Converting twice
  gives the input back.
- **Widths:** every width a value can have (8 to 1024 bits) is a whole number of bytes, so every
  input converts and the converter has no invalid state. An 8-bit input is sent unchanged. (A width
  that isn't a whole number of bytes can't occur; the model returns no value for one rather than
  guess.)
- **UI:** the input and the output in hexadecimal, bytes separated by spaces, most significant
  first, upper case (as the Number monitor's `BASE 16` row), so the swap is visible. 8 bytes per
  line: a 1024-bit value takes 16 lines each.

  ```text
  ┌─ Endianness Converter ───── ⋯ ✕ ┐
  ● IN   12 34 56 78                 │
  │ OUT  78 56 34 12                 ●
  └──────────────────────────────────┘
  ```

  The labels are `endianness.input` / `endianness.output` ("In", "Out"), upper-cased like the
  monitors' labels; the bytes are monospace, left-aligned after the labels. The node is 240 px wide
  (the title with the more and remove buttons); 8 bytes fit on a line at that width, so the width
  doesn't change with the value. `minSize` is 240 × 84, the measured size of a new node (empty
  state); a 64-bit value makes it 92 px tall, a 1024-bit one 632.

  **Empty state:** without an input value, the monitors' "No input value" (`monitorEmpty.noValue`)
  instead of the rows.
- **More menu:** Copy All Values, Copy ID, Documentation, Remove (the node shows values, as a monitor does). It is the
  monitors' `MonitorNodeMoreMenu`, reused: it shows Copy All Values for any kind with `copyText`
  (disabled without a value) and the formats picker only on a Number monitor.
- **Copy text:** the width (`endianness.bits`), then the two rows, each on one line whatever the
  wrapping:

  ```text
  32 bits
  In: 12 34 56 78
  Out: 78 56 34 12
  ```

  `null` (the item disabled) without an input value.
- **Export:** until Phase C, the frame, title and dots with an empty body. Phase C draws the two
  rows. An unmeasured node is estimated at 240 px wide, with a body of two rows of 18 px lines
  plus 30 (60 without a value).
- **Code:** `tools/words/node-types/converter-endianness/model.ts` (`swapBytes`, `endiannessRows`,
  `endiannessCopyText`), `node-types/converter-endianness/definition.ts`, the component in `nodes/converter/` (`converter-node.tsx`,
  `.module.scss`). The more menu is `nodes/monitor/monitor-node-more-menu.tsx`.

---

## Not in 2.0

### Reinterpret Cast

Showing a value's bits as another type, typically IEEE-754. **Later**, not before the calculator
has float operations:

- The Number monitor's `F` format already shows the same bits as a float at the value's width
  (E4M3 at 8 bits, half, single, double, quadruple and octuple precision): that is the view a cast
  would give.
- Values in the graph are integers (`{ value: bigint; bits }`) and every operation is an integer
  operation. A cast node could only relabel its input (send the same bits) or carry a new value
  type that every node, monitor, validity rule and export would have to understand.
- The other direction, typing a float to get its bits, is an entry mode of the Number node (the
  compact number input it uses has a float mode), not a converter.

### Resize (proposal, not a decision)

Zero-extend or truncate a value to a chosen width (`bits`, 8 to 1024): it would feed a 64-bit value
to the Color RGBA selector, which takes exactly 32 bits, or a 32-bit value to an 8-bit composer
channel. Small (one select, no invalid state). **Later**: the Bit Range selector already truncates
(a 0–31 range of a 64-bit value is a 32-bit value), the Integer Words Composer zero-extends, and the
operations accept mixed widths.

### Other ideas

- Endianness by 16- or 32-bit units (swap the words, not the bytes), or within each word.
- A Bit Range Composer: user-defined fields of any length (the Bit Range selector's counterpart).
- Word counts that aren't a power of two (3 bytes into a 32-bit value, top byte 0).

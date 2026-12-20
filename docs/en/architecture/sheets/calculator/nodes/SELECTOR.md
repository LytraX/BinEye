# Selector Nodes

Selector nodes are designed to deconstruct a single data input into multiple outputs, representing its constituent parts. They act as a way to "unpack" data, allowing other nodes to work with specific portions of a larger value.

## General Behavior
- **Inputs:** One primary input.
- **Outputs:** Multiple outputs, dynamically determined by the selector's type and the input data.
- **Data Flow:** When the input value changes, all output values are recalculated and updated.
- **Connection Management:** If the input changes in a way that invalidates an existing output (e.g., switching a 64-bit input to 32-bit removes the high 32-bit word), the output stays, with its connections: its dot and lines are red and it carries no value. Widening the input again restores it. Outputs and their connections are only removed by the user.
- **Tooltips:** output dots with a long name show it as their tooltip (a port's `description`).

---

## Selector Sub-Types

### 1. Integer Words Selector
Breaks an integer into words: halves, quarters, ... down to bytes. Built (kind `selector.integer-words`).

- **Input:** one integer, 8 to 1024 bits.
- **Words UI:** one section per word size: the whole value, then halves down to 8-bit words (4-bit
  words for an 8-bit input). Each section draws its words as blocks numbered from 1, the least
  significant on the left, up to 16 per row. Clicking a block selects or deselects that word;
  hovering one shows its value above the sections. Every section the input has is always shown
  (there are no toggles to hide a size).
- **Outputs:** one per selected word (`selections` in the document, port `output-<bits>-<index>`,
  `index` from the least significant end), largest words first, then from the least significant.
  A word carries `bits` bits of the input (4-bit words carry 8-bit values).
- **Labels:** each output is labelled with its bit range, low–high: for a 64-bit input `0–63`;
  `0–31` and `32–63`; `0–15` to `48–63`; `0–7` to `56–63`. The node's right padding grows to fit
  the longest label.
- **Tooltips:** each output dot's tooltip is the word's full name (the port's `description`,
  `integerWordsPortDescription` in `selector-integer-words/ports.ts`), `n` being the word's number
  from the least significant end, counted from 1 as the word blocks on screen are numbered (the
  port id's `index` plus 1):
  - the two halves of the input: `Lo (bits 0–31)` (index 0) and `Hi (bits 32–63)` (index 1);
  - any other 8-bit word: `Byte n`, for example `Byte 8 (bits 56–63)`;
  - any other word: `Word n`, for example `Word 3 (bits 32–47)`; the whole value is `Word 1`, and
    a 4-bit word of an 8-bit input is `Hi`/`Lo`.

  Hi/Lo depend on the input's width, so the node builds its ports with it
  (`integerWordsPorts(node, inputBits)`). Without an input, and in the model's `ports(node)`, there
  are no halves: a 32-bit word at index 1 is `Word 2`, not `Hi`.
- **Dot positions:** each output dot is anchored to a marker the words UI places at the right edge,
  at the height of its word's block ([Anchored ports](../../../node-canvas/README.md#anchored-ports)).
  Dots of words in the same block row spread around the row's centre, 16 px apart, and their
  section gets the extra room they need (`tools/words/node-types/selector-integer-words/word-layout.ts`).
- **Words not shown:** a selected word whose block isn't drawn, because the input is narrower than
  the word (a 32-bit word of a 16-bit input) or there is no input, has its dot below the blocks (or
  below "No input connected"): one 16 px row each, in output order. A word the input is too narrow
  for is invalid: its dot and edges are red. Without an input nothing is invalid; the outputs carry
  no value.
- **Width changes:** selections are never removed automatically; when the input gets wider again,
  the words come back to their blocks with their edges.
- **Export:** the SVG export uses the measured dot positions of a node on screen. An unmeasured
  node's dots are still estimated, spaced evenly over the estimated body (Phase C measures them):
  for the 64-bit example above that puts them 50 to 130 px higher than on screen.

### 2. Color RGBA Selector
This selector is specialized for handling 32-bit color values.

- **Input:** A 32-bit integer, which is interpreted as an RGBA color.
- **Outputs:** Four distinct 8-bit integer outputs:
  - `R (Red)`
  - `G (Green)`
  - `B (Blue)`
  - `A (Alpha)`
- **Use Case:** Perfect for isolating and manipulating individual color channels from a packed 32-bit value.

### 3. Bit Range Selector
Extracts user-defined bit ranges of an integer, one output each: bitfields of packed data, custom
binary formats. Built (kind `selector.bit-range`, in the sidebar's Selectors group after Color RGBA).

- **Input:** one integer, 8 to 1024 bits.
- **Ranges:** `ranges: {id, start, length}[]` in the document
  ([Document v2](../../../formats/DOCUMENT_V2.md#nodes)). `start` is the lowest bit, counted from 0
  at the least significant end; `length` is the number of bits. A new node starts with one range,
  bits 0–7. A stored node without `ranges` (documents could hold the declared kind before) has no
  ranges, and is written back without the field until one is added.
- **Limits:** `start` ≥ 0, `length` ≥ 1, `start + length` ≤ 1024 (the widest Number). An edit is
  clamped to them, start first: an edited start keeps its value and the length shrinks to end at
  bit 1023 (`clampBitRange`).
- **UI:** one row per range, in output order: a start field, a length field (the compact number
  input, decimal) and a remove button, under the column titles; an "Add range" button under the
  rows. A new range starts right after the last range's end, with the same length, clamped (bits
  0–7 when there is none). Without an input the rows stay editable and "No input connected" shows
  under them. Rows can't be reordered or named.
- **Keys and wheel** (task 123 fix 3, a trial): while a start or length is being typed, Up/Down
  step it by one and Shift+Up/Down by 8, and the mouse wheel steps it by one (Shift: 8). Each step
  is clamped to the limits above (start 0 to 1023, length 1 to 1024 minus the start) and taken at
  once, as Enter would take it; the typing goes on. The wheel is the field's only while it has the
  focus: over a field at rest it zooms or pans the canvas as anywhere else. Nothing is drawn for
  it: the fields look and sit as before (spin buttons over the field's edge were tried and left
  out). It's the compact number input's `spin` prop, off for every other use of that input.
- **Outputs:** one per range, in row order. The port id is the range's `id` (a `nanoid()` made
  when the range is added), so editing a range keeps its edges; removing it removes its edges.
- **Values:** a range's value is `(input >> start) & mask(length)`, unsigned, as wide as the
  smallest resolution that holds `length` bits (a 1- to 8-bit range is 8 bits wide, 9 to 16 bits
  16, ..., like the 4-bit words of Integer Words).
- **Out of range:** a range that ends past the input's width (`start + length > input bits`) has
  no value; its dot and edges are red and its monitors show their empty state. It stays connected,
  and widening the input restores it. Without an input nothing is invalid; the outputs carry no
  value.
- **Labels:** the bit range, low–high: `8–15`, or `8` for one bit. The node's right padding grows to
  fit the longest label.
- **Tooltips:** `Bits 8–15 (8 bits)`, or `Bit 8` for one bit.
- **Dot positions:** each output dot is anchored to a marker at the right edge of its row, at the
  row's vertical centre ([Anchored ports](../../../node-canvas/README.md#anchored-ports)).
- **Code:** `tools/words/node-types/selector-bit-range/` (`model.ts`, `ranges.ts`: limits, the next range,
  labels, values), the rows in `src-app/ui/controls/bit-range-selector/` (a shared control), the edits in
  `tools/words/edit/calculator-sheet.ts` (`addBitRange`, `setBitRange`, `removeBitRange`).
- **Export:** the frame (280 px wide), the title and the labelled output dots; the body is empty
  (Phase C draws the rows). An unmeasured node's height is estimated from its number of rows and
  its dots are spaced evenly over it.

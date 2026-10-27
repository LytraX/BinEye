# Selector Nodes

Selector nodes are designed to deconstruct a single data input into multiple outputs, representing its constituent parts. They act as a way to "unpack" data, allowing other nodes to work with specific portions of a larger value.

## General Behavior
- **Inputs:** One primary input.
- **Outputs:** Multiple outputs, dynamically determined by the selector's type and the input data.
- **Data Flow:** When the input value changes, all output values are recalculated and updated.
- **Connection Management:** If the input data changes in a way that invalidates an existing output (e.g., switching a 64-bit input to 32-bit removes the high 32-bit word), any connection to that invalid output will be automatically severed. The user should be notified of such disconnections.

---

## Proposed Selector Sub-Types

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
  `0–31` and `32–63`; `0–15` to `48–63`; `0–7` to `56–63`. Ports have no tooltip, so the full
  names (`Hi (bits 32-63)`, `Word 2 (bits 32-47)`, `Byte 7`) are not shown. The node's right
  padding grows to fit the longest label.
- **Dot positions:** each output dot is anchored to a marker the words UI places at the right edge,
  at the height of its word's block ([Anchored ports](../RENDERING_AND_PERFORMANCE.md#anchored-ports)).
  Dots of words in the same block row spread around the row's centre, 16 px apart, and their
  section gets the extra room they need (`ui/selectors/integer-words-selector/word-layout.ts`).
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

### 3. Bit Range Selector (Advanced)
This provides maximum flexibility, allowing the user to define custom bit ranges to extract from an integer.

- **Input:** A single integer of any supported bit-width.
- **Outputs:** A dynamic list of outputs, each corresponding to a user-defined bit range.
- **Configuration:** The node's UI must allow a user to:
  - Add a new output.
  - For each output, configure its `start bit` and `length` (or `end bit`).
  - Remove outputs.
- **Display:** Each output port should be clearly labeled with its corresponding bit range, for example, `bits[8-15]`.
- **Use Case:** Indispensable for reverse-engineering custom binary formats, packed data structures, or bitfields.

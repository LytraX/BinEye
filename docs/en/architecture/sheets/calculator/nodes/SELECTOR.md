# Selector Nodes

Selector nodes are designed to deconstruct a single data input into multiple outputs, representing its constituent parts. They act as a way to "unpack" data, allowing other nodes to work with specific portions of a larger value.

## General Behavior
- **Inputs:** One primary input.
- **Outputs:** Multiple outputs, dynamically determined by the selector's type and the input data.
- **Data Flow:** When the input value changes, all output values are recalculated and updated.
- **Connection Management:** If the input data changes in a way that invalidates an existing output (e.g., switching a 64-bit input to 32-bit removes the high 32-bit word), any connection to that invalid output will be automatically severed. The user should be notified of such disconnections.

---

## Proposed Selector Sub-Types

### 1. Integer Word Selector
This is the most common selector type, used to break down large integers into smaller word, dword, or qword components.

- **Input:** A single integer of any supported bit-width (e.g., 8-bit to 1024-bit).
- **Outputs:** Provides groups of outputs for different word sizes. The available outputs depend on the input's bit-width.
  - **Example (64-bit input):**
    - **32-bit words:** `Hi (bits 32-63)`, `Lo (bits 0-31)`
    - **16-bit words:** `Word 3 (bits 48-63)`, `Word 2 (bits 32-47)`, `Word 1 (bits 16-31)`, `Word 0 (bits 0-15)`
    - **8-bit bytes:** `Byte 7` through `Byte 0`
- **Configuration:** The node's UI should include toggles (e.g., checkboxes) to show or hide output groups for different bit sizes (e.g., "Show 32-bit", "Show 16-bit"). This helps manage UI clutter, especially with very large numbers.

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

# Monitor Nodes

Monitor nodes are terminal "sinks" in the calculator graph. Their purpose is to display values from connected nodes in a human-readable, read-only format. They do not have any outputs themselves and serve as final inspection points.

## General Behavior
- **Inputs:** One primary input.
- **Outputs:** None.
- **Functionality:** Provides a clear, formatted, and read-only display of the input value. The display format is determined by the monitor node's specific type.

---

## Proposed Monitor Sub-Types

### 1. Number Monitor
A versatile node for displaying any integer value. It's designed to give a comprehensive view of a number in various common bases simultaneously.

- **Input:** A single integer of any supported bit-width.
- **Display:** The node's interface will show a table or list containing the input value represented in multiple bases:
  - **Hexadecimal**
  - **Decimal (Signed/Unsigned)**
  - **Binary**
  - **Octal**
- **Behavior:** The node automatically detects the bit-width of the input and formats the display accordingly (e.g., showing the correct number of hex characters).

### 2. Color32 Monitor
A specialized node for visualizing a 32-bit color value.

- **Input:** A 32-bit integer.
- **Display:**
  - A prominent **color swatch** showing the actual color.
  - Text readouts of the individual **RGBA** component values (e.g., `R: 255, G: 100, B: 50, A: 255`).
- **Use Case:** Provides immediate visual feedback when constructing or deconstructing color values. It's effectively a read-only version of a Color32 mapper.

### 3. Boolean Indicator (LED) Monitor
A simple, compact node for visualizing a boolean state (true/false, on/off).

- **Input:** A single integer of any bit-width.
- **Display:** A small visual indicator, styled like an LED light.
- **Behavior:**
  - **On (e.g., green light):** The input value is non-zero.
  - **Off (e.g., grey or red light):** The input value is zero.
- **Use Case:** Ideal for monitoring single-bit flags, the result of a comparison, or any binary state within the graph.

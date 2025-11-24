# Converter Nodes

Converter nodes are responsible for transforming data. They take one or more inputs and produce a single output representing a conversion or composition of that data. They are the counterpart to Selector nodes and are crucial for building up complex data from simpler parts.

## General Behavior
- **Inputs:** One or more inputs, depending on the converter's function.
- **Outputs:** One primary output.
- **Functionality:** To perform a specific, well-defined transformation on the input data.

---

## Proposed Converter Sub-Types

### 1. Integer Composer (Word Joiner)
This node does the opposite of the `Integer Word Selector`. It assembles multiple smaller integers into a single, larger integer.

- **Inputs:** A configurable number of integer inputs of the same bit-width (e.g., two 32-bit words, four 16-bit words).
- **Output:** A single larger integer, with a bit-width equal to the sum of the input bit-widths.
- **Configuration:** The node should allow the user to select the composition mode, for instance:
  - "2 x 16-bit -> 32-bit"
  - "2 x 32-bit -> 64-bit"
  - "4 x 16-bit -> 64-bit"
- **Use Case:** Essential for constructing larger numerical values from their component parts, a common task in binary manipulation.

### 2. Color Composer (RGBA to Color32)
This node does the opposite of the `Color RGBA Selector`. It creates a 32-bit color value from individual RGBA components.

- **Inputs:** Four 8-bit integer inputs, clearly labeled `R`, `G`, `B`, and `A`.
- **Output:** A single 32-bit integer representing the packed RGBA color.
- **Use Case:** Creating a color from dynamically calculated channel values.

### 3. Endianness Converter
A specialized node for swapping the byte order of an integer, converting between Little Endian and Big Endian representations.

- **Input:** A single integer (typically 16-bit, 32-bit, or 64-bit).
- **Output:** An integer of the same size as the input, but with its bytes reversed.
- **Display:** To make the operation clear, the node's UI should display both the input and output values in hexadecimal, visually demonstrating the byte swap.
- **Use Case:** A fundamental tool for working with data from systems with different native byte orders (e.g., network protocols, file formats).

### 4. Reinterpret Cast Converter
A powerful (and potentially unsafe) node that changes the "type" interpretation of data without altering the underlying bits.

- **Input:** A value of a specific type (e.g., a 64-bit integer).
- **Output:** A value of a different type but with the identical bit representation (e.g., a 64-bit float/double).
- **Configuration:** The node's UI must have a dropdown or selector to choose the target data type for the conversion (e.g., "Integer", "Float", "IEEE-754 Double").
- **Use Case:** Advanced analysis where you need to see how a set of bits would be interpreted as a different data type, such as viewing a floating-point number's raw integer representation.

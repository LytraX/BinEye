The Mapper node establishes special connections with editable nodes to provide mapped views and editing capabilities based on different data layouts. Unlike regular connections that transfer values, mapper connections create bidirectional relationships where the mapper reflects the source value according to its type-specific layout and allows edits through that layout.

## Overview

Mapper nodes enable users to visualize and edit the same underlying data through different representations. There is a `subType:mapper` for node connection definitions that distinguishes these connections from regular data flow connections.

**Connection Direction:**
- Editable nodes (e.g., Number nodes) have **transmitter mapper** connection points
- Mapper nodes have **receiver mapper** connection points

## Mapper Types

### Bits Mapper
Maps numeric values to their binary bit representation, allowing bit-level inspection and manipulation.

**Functionality:**
- Displays individual bits of the connected numeric value
- Provides visual representation of the binary structure
- Allows toggling individual bits to modify the underlying value
- Useful for bitwise operations and low-level data inspection

**Use Cases:**
- Debugging binary data structures
- Understanding flag combinations
- Bit manipulation operations
- Learning binary number representation

### Color32 Mapper
Maps 32-bit numeric values to RGBA color components, treating the data as color information.

**Functionality:**
- Interprets the numeric value as a 32-bit color (RGBA format)
- Displays color components (Red, Green, Blue, Alpha channels)
- Allows editing individual color channels
- Changes to color components update the underlying numeric value
- Provides visual color preview

**Use Cases:**
- Working with color values in hexadecimal format
- Converting between numeric and color representations
- Debugging graphics-related calculations
- Color manipulation in binary formats

## Connection Behavior

When a mapper connection is established:
1. The mapper node subscribes to value changes from the editable node
2. The mapper transforms and displays the value according to its type
3. User edits in the mapper propagate back to update the source value
4. The bidirectional sync keeps both representations consistent

## Visual Specifications

- **Mapper connection points** are filled squares (■), where a number's are circles and a single bit's diamonds ([Port shapes](../NODE_KINDS.md#port-shapes))
- **Connection color:** Use `nodeCanvas.connections.mapper` color
- **Node color:** the `mapper` token's ([Colours](../NODE_KINDS.md#colours))

## Technical Notes

- Multiple mappers can connect to the same editable node simultaneously
- Each mapper type interprets the underlying data differently but operates on the same value
- Changes from any connected mapper or the source node propagate to all connected nodes
- Mapper connections are directional: editable node → mapper node
- A wire drawn between a Number's round `output` and a mapper's input connects by the Number's Mapper port (`connection-drop.ts`); the document has the same edge as one drawn from that port. No other node's output connects to a mapper
- Any number of [Reroutes](REROUTE.md) can be between the Number and the mapper: the mapper edits the Number at the other end, and its red inputs and locked channels are judged by that Number (`sourceEdges`)

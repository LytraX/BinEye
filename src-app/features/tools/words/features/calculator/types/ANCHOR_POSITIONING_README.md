# Anchor-Based Positioning for Connection Dots

This feature allows you to anchor connection dots to internal elements within a node, instead of only using relative positioning based on node edges.

## Overview

Previously, all connection dots were positioned relative to the node's edges using x/y coordinates (0-1 scale). Now you can anchor dots to specific internal elements like input fields, making the dots follow those elements precisely.

## How It Works

### 1. Define Anchor Positioning in Connection Point

```typescript
import { ConnectionPointDefinition } from '../helpers/connection-helpers';

const connectionDef: ConnectionPointDefinition = {
  id: 'input-a',
  type: 'receiver',
  x: 0,        // fallback position
  y: 0.5,      // fallback position

  // Anchor positioning
  positionMode: 'anchor',              // 'relative' | 'anchor'
  anchorId: 'my-input-element',        // ID to match with anchor ref
  anchorAlign: 'left',                 // 'left' | 'right' | 'center'
  anchorVerticalAlign: 'center',       // 'top' | 'bottom' | 'center'
  anchorOffset: { x: -10, y: 0 },     // Optional pixel offset
};
```

### 2. Create Anchor Refs in Your Node Component

```typescript
import { useRef, useMemo } from 'react';

// Create refs for elements you want to anchor to
const inputRef = useRef<HTMLInputElement>(null);

// Build the anchor refs map
const anchorRefs = useMemo(() => {
  const map = new Map<string, React.RefObject<HTMLElement>>();
  map.set('my-input-element', inputRef);  // ID must match anchorId
  return map;
}, []);
```

### 3. Pass Anchor Refs to BaseNode

```typescript
<BaseNode
  // ... other props
  anchorRefs={anchorRefs}
  connectionDefinitions={connectionDefinitions}
/>
```

### 4. Attach Ref to Your Element

```typescript
<input
  ref={inputRef}
  type="text"
  placeholder="Value"
/>
```

## Positioning Modes

### Relative Mode (default)
- Uses x/y coordinates (0-1 scale)
- Positions relative to node edges
- Existing behavior, fully backward compatible

```typescript
{
  id: 'output',
  type: 'transmitter',
  x: 1,      // right edge
  y: 0.5,    // vertical center
  positionMode: 'relative'  // or omit (default)
}
```

### Anchor Mode
- Positions relative to an internal element
- Automatically tracks element position changes
- Falls back to relative positioning if anchor unavailable

```typescript
{
  id: 'input-a',
  type: 'receiver',
  x: 0,                           // fallback
  y: 0.5,                         // fallback
  positionMode: 'anchor',
  anchorId: 'my-anchor',
  anchorAlign: 'left',
  anchorVerticalAlign: 'center',
  anchorOffset: { x: -10, y: 0 }
}
```

## Alignment Options

### Horizontal Alignment (`anchorAlign`)
- `'left'`: Align dot center to left edge of anchor element
- `'right'`: Align dot center to right edge of anchor element
- `'center'`: Align dot center to horizontal center of anchor element
- `undefined` or `null`: Use fallback x position (relative positioning)

### Vertical Alignment (`anchorVerticalAlign`)
- `'top'`: Align dot center to top edge of anchor element
- `'bottom'`: Align dot center to bottom edge of anchor element
- `'center'`: Align dot center to vertical center of anchor element
- `undefined` or `null`: Use fallback y position (relative positioning)

### Hybrid Positioning
You can mix anchor and relative positioning per axis:
```typescript
{
  positionMode: 'anchor',
  anchorAlign: 'left',              // Use anchor for X position
  anchorVerticalAlign: null,        // Use relative for Y position (fallback y: 0.5)
  x: 0,                             // Used when anchorAlign is null
  y: 0.5,                           // Used when anchorVerticalAlign is null
}
```

### Offset (`anchorOffset`)
Optional pixel offset from the calculated position:
```typescript
anchorOffset: { x: -10, y: 5 }  // Move 10px left, 5px down
```

**Note:** The dot is always centered on the calculated position. The position represents the dot's center point, not its top-left corner.

## Complete Example

See `ANCHOR_POSITIONING_EXAMPLE.tsx` for a full working example.

## Backward Compatibility

- ✅ Existing nodes without `positionMode` continue to work (defaults to 'relative')
- ✅ Existing relative positioning is unchanged
- ✅ No breaking changes to existing code
- ✅ Anchor positioning is opt-in per connection point

## Use Cases

- Anchor receiver dots to input fields
- Anchor transmitter dots to output displays
- Keep dots aligned with dynamic content
- Position dots on specific UI elements that may resize

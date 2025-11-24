# Calculator Sheet - Rendering Architecture & Performance

## ⚠️ CRITICAL: Read This Before Making Changes

This document explains the calculator sheet's rendering architecture, connection line positioning system, and **critical pitfalls** that cause flickering and performance issues.

**If you're an AI agent working on this codebase**: The architecture here is delicate and optimized. Follow the guidelines below to avoid introducing regressions.

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Connection Point Positioning System](#connection-point-positioning-system)
3. [Render Flow & Timing](#render-flow--timing)
4. [Critical Pitfalls & Anti-Patterns](#critical-pitfalls--anti-patterns)
5. [Performance Optimization Guidelines](#performance-optimization-guidelines)
6. [Testing Checklist](#testing-checklist)

---

## Architecture Overview

### Key Components

```
calculator-sheet.tsx (Main Sheet)
├── NodeDimensionsProvider (Context for measurements)
│   ├── connectionPoints: Map<string, {x, y}>  (World coordinates)
│   ├── dimensions: Map<string, {width, height}>
│   └── setConnectionPointPosition()  (Batched updates)
│
├── Node Components (Input, Operator, Mapper, Selector)
│   └── BaseNode
│       └── ConnectionDot (Multiple per node)
│           ├── useLayoutEffect → measures DOM position
│           └── Anchor-based positioning (for ColorRGBA)
│
└── Connection Lines Rendering
    └── staticConnectionPointMap (useMemo)
        ├── Cached positions (storedPoints)
        ├── Fresh measurements (connectionPoints)
        └── Calculated fallback
```

### Data Flow

```
1. Node renders with ConnectionDots
2. ConnectionDot measures its position via:
   - DOM measurement (useLayoutEffect) OR
   - Anchor calculation (for fixed UI elements)
3. Calls setConnectionPointPosition(nodeId, pointId, {x, y})
4. Context batches updates (microtask queue)
5. connectionPoints Map updates
6. staticConnectionPointMap recalculates
7. Connection lines render using absolute positions
```

---

## Connection Point Positioning System

### Two Positioning Modes

#### 1. DOM-Based Positioning (Default)
Used for most connection points where position is calculated from node x/y and relative offsets.

**How it works:**
```typescript
// connection-dot.tsx (useLayoutEffect)
const rect = dotRef.current.getBoundingClientRect();
const worldX = (centerX - containerRect.left - pan.x) / zoom;
const worldY = (centerY - containerRect.top - pan.y) / zoom;
setConnectionPointPosition(nodeId, id, { x: worldX, y: worldY });
```

**Timing:** Runs in `useLayoutEffect` → **before browser paint** → no flicker

#### 2. Anchor-Based Positioning
Used for connection points anchored to specific UI elements (e.g., ColorRGBA selector channels).

**How it works:**
```typescript
// connection-dot.tsx (useEffect with ResizeObserver)
const anchorRect = anchorRef.current.getBoundingClientRect();
const left = (anchorRect.left + anchorRect.width / 2 - containerRect.left) / zoom;
const top = (anchorRect.top + anchorRect.height / 2 - containerRect.top) / zoom;

// Only set once on initialization
if (!anchorInitializedRef.current) {
  setConnectionPointPosition(nodeId, id, { x: left, y: top });
}
```

**Why only once?** The `useLayoutEffect` handles continuous updates for anchored dots too, so we only need the anchor effect for initial positioning.

---

## Render Flow & Timing

### Critical Timing Chain (Drag & Drop Example)

```
User drops node
├─ 0ms: Node position updates (x, y changed)
├─ 0ms: React re-renders node components
├─ 0ms: ConnectionDot components re-render
│
├─ Microtask: setConnectionPointPosition batched updates flush
│   └─ connectionPoints Map updates
│
├─ Before Paint: useLayoutEffect runs
│   └─ Measures new dot positions
│   └─ Calls setConnectionPointPosition again
│
├─ Microtask: Second batch flush
│   └─ connectionPoints Map updates with measured positions
│
├─ React Effect: staticConnectionPointMap recalculates
│   └─ Priority: cached > measured > calculated
│
└─ Browser Paint: Lines render at correct positions ✅
```

### Why Microtask Batching?

**Microtask (Promise.resolve().then())** vs **RAF (requestAnimationFrame)**:

| Timing | Microtask | RAF |
|--------|-----------|-----|
| Execution | **Same frame**, before paint | **Next frame** (~16ms later) |
| Batching | ✅ Batches multiple updates | ✅ Batches multiple updates |
| Flicker | ✅ No flicker (updates before paint) | ❌ **Causes flicker** (one frame delay) |
| Use Case | Connection points | Animations |

**Code:**
```typescript
// ✅ CORRECT - Microtask batching
if (batchTimeoutRef.current === null) {
  batchTimeoutRef.current = Promise.resolve().then(() => {
    batchTimeoutRef.current = null;
    flushPendingUpdates();
  });
}

// ❌ WRONG - RAF batching (causes flicker!)
if (batchTimeoutRef.current === null) {
  batchTimeoutRef.current = requestAnimationFrame(() => {
    batchTimeoutRef.current = null;
    flushPendingUpdates();
  });
}
```

---

## Critical Pitfalls & Anti-Patterns

### ⚠️ Pitfall #1: RAF Batching for Connection Points

**Problem:**
```typescript
// ❌ DON'T DO THIS
batchTimeoutRef.current = requestAnimationFrame(() => {
  flushPendingUpdates();
});
```

**Why it breaks:**
- RAF executes on **next frame** (~16ms delay)
- During drag/drop, lines render with **old positions** for one frame
- **Visual flicker** as lines jump from old → new position

**Solution:**
```typescript
// ✅ DO THIS
batchTimeoutRef.current = Promise.resolve().then(() => {
  flushPendingUpdates();
});
```

---

### ⚠️ Pitfall #2: Deferred Cache Updates

**Problem:**
```typescript
// ❌ DON'T DO THIS
requestIdleCallback(() => {
  updateConnectionPoints(cache);
});
```

**Why it breaks:**
1. Cache update is **delayed** unpredictably (could be 50ms+)
2. When cache updates, `storedConnectionPoints` changes
3. `staticConnectionPointMap` depends on `storedConnectionPoints`
4. Map recalculates → connection lines re-render → **flicker!**

**Solution:**
```typescript
// ✅ DO THIS - Synchronous cache updates
if (isDifferent) {
  updateConnectionPoints(cache);
}
```

**Dependency chain that causes re-render:**
```
updateConnectionPoints(cache)
└─> storedConnectionPoints changes
    └─> staticConnectionPointMap dependency triggers
        └─> useMemo recalculates
            └─> Connection lines re-render
```

---

### ⚠️ Pitfall #3: Complex Reference Memoization

**Problem:**
```typescript
// ❌ DON'T DO THIS
const prevRef = useRef(map);
const memoized = useMemo(() => {
  // Deep equality checks
  if (hasChanged) return newMap;
  return prevRef.current; // Preserve reference
}, [rawMap]);
```

**Why it's dangerous:**
- Adds complexity and potential bugs
- Reference preservation can cause stale data
- React's built-in memoization is usually sufficient
- **If you think you need this, you probably have a design issue**

**Solution:**
```typescript
// ✅ DO THIS - Trust React's memoization
const { bitResolutionMap } = useNodeValues(nodes, version, sheets);
```

---

### ⚠️ Pitfall #4: Removing DOM Measurements

**Problem:**
```typescript
// ❌ DON'T DO THIS
useLayoutEffect(() => {
  // Skip measurements for anchor-positioned dots
  if (positionMode === 'anchor') return;

  updatePosition(); // Only for non-anchored
}, [...]);
```

**Why it breaks:**
- Anchor positions are **node-relative**, not **world coordinates**
- During drag, node moves but anchor effect only runs once
- Connection lines stay at old world position → **wrong positioning**

**Solution:**
```typescript
// ✅ DO THIS - Always measure, even for anchored dots
useLayoutEffect(() => {
  // Anchor effect sets initial position
  // This effect handles continuous updates during drag/zoom/pan
  updatePosition();
}, [...]);
```

**Coordinate spaces:**
```
Anchor calculation:  (relative to node container)
   x: 50px from container left
   y: 100px from container top

World coordinates:   (absolute on canvas)
   x: nodeX + 50px - panX
   y: nodeY + 100px - panY
```

---

### ⚠️ Pitfall #5: Changing Priority in staticConnectionPointMap

**Problem:**
```typescript
// ❌ DON'T DO THIS - Prioritize fresh measurements
const measured = getConnectionPointPosition(node.id, def.id);
const stored = !measured ? storedPoints[pointKey] : undefined;

if (measured) {
  // Use fresh
} else if (stored) {
  // Use cache
}
```

**Why it breaks:**
The priority logic is carefully balanced:

```typescript
// ✅ CURRENT (CORRECT) PRIORITY
1. Cached (storedPoints)     ← Fast tab switching, no re-measurement
2. Measured (connectionPoints) ← Fresh data when no cache
3. Calculated (fallback)       ← First render
```

If you prioritize fresh measurements:
- Every position update triggers map recalculation
- Cache becomes useless
- Tab switching causes re-measurement delay
- **Performance degradation**

**Current logic (DO NOT CHANGE):**
```typescript
const stored = storedPoints[pointKey];
const measured = !stored && measurementsReady
  ? getConnectionPointPosition(node.id, def.id)
  : undefined;

if (stored) {
  // Cached - fast, prevents tab switch flicker
  absoluteX = stored.x;
  absoluteY = stored.y;
} else if (measured) {
  // Fresh - when no cache exists
  absoluteX = measured.x;
  absoluteY = measured.y;
} else {
  // Calculated - first render fallback
  const calculated = calculateAbsolutePosition(...);
  absoluteX = calculated.x;
  absoluteY = calculated.y;
}
```

---

## Performance Optimization Guidelines

### ✅ Safe Optimizations

1. **Memoize expensive calculations**
   ```typescript
   const expensiveValue = useMemo(() => {
     return heavyComputation(data);
   }, [data]);
   ```

2. **Use React.memo for components**
   ```typescript
   export const ConnectionLine = React.memo(ConnectionLineComponent);
   ```

3. **Debounce user input**
   ```typescript
   const debouncedSearch = useMemo(
     () => debounce(handleSearch, 300),
     [handleSearch]
   );
   ```

4. **Virtualize long lists** (if rendering many nodes)

### ❌ Unsafe Optimizations (DON'T DO)

1. **RAF batching for position updates** → Causes flicker
2. **Deferred cache updates (requestIdleCallback)** → Causes flicker
3. **Complex reference memoization** → Hard to debug, often wrong
4. **Skipping measurements for specific position modes** → Wrong coordinates
5. **Changing staticConnectionPointMap priority** → Performance issues

### Questions to Ask Before Optimizing

1. **Is there a measured performance problem?**
   - Use React DevTools Profiler
   - Measure actual frame times
   - Don't optimize based on assumptions

2. **Will this affect render timing?**
   - Connection point updates must happen **before paint**
   - Cache updates trigger re-renders via dependencies
   - Be aware of `useMemo` dependency chains

3. **Does this change coordinate spaces?**
   - Node-relative vs world coordinates
   - Zoom/pan transformations
   - Anchor positioning vs DOM positioning

4. **Can this cause visual artifacts?**
   - Test drag & drop thoroughly
   - Check connection line positioning
   - Verify no flickering on node drop

---

## Testing Checklist

Before committing changes that affect rendering:

### 1. Visual Tests

- [ ] **Drag a node with connections**
  - Lines should follow smoothly
  - No flickering on drag
  - No flickering on drop

- [ ] **Create a ColorRGBA selector node**
  - Connect input to selector
  - Connect selector outputs to other nodes
  - Drag the selector → lines should stay attached correctly

- [ ] **Zoom in/out**
  - Connection lines maintain correct positions
  - No visual glitches

- [ ] **Pan the canvas**
  - Lines stay connected to correct dots

- [ ] **Switch between calculator sheets (tabs)**
  - Lines appear instantly (cached positions)
  - No re-measurement delay

### 2. Performance Tests

- [ ] **Open browser DevTools Performance tab**
  - Record while dragging node
  - Check for smooth 60 FPS
  - No dropped frames on drop

- [ ] **React DevTools Profiler**
  - Measure component render times
  - Check for unnecessary re-renders
  - Verify memoization is working

### 3. Edge Cases

- [ ] **Create 20+ nodes with many connections**
  - Still smooth drag & drop
  - No performance degradation

- [ ] **Rapidly drag multiple nodes**
  - No visual glitches
  - Lines update correctly

- [ ] **Delete a node with connections**
  - Lines disappear cleanly
  - No console errors

---

## Code Examples

### ✅ Correct: Microtask Batching

```typescript
// node-dimensions-context.tsx
const setConnectionPointPosition = useCallback(
  (nodeId: string, pointId: string, position: ConnectionPointPosition | null) => {
    const key = `${nodeId}::${pointId}`;
    pendingUpdatesRef.current.set(key, position);

    // Batch updates using microtask (Promise) instead of RAF
    // This executes BEFORE next paint (same frame), not next frame
    if (batchTimeoutRef.current === null) {
      batchTimeoutRef.current = Promise.resolve().then(() => {
        batchTimeoutRef.current = null;
        flushPendingUpdates();
      });
    }
  },
  [flushPendingUpdates]
);
```

### ✅ Correct: Synchronous Cache Updates

```typescript
// calculator-sheet.tsx
useEffect(() => {
  if (!measurementsReady) return;

  const cache = buildCache();

  if (isDifferent(cache, storedConnectionPoints)) {
    // Synchronous update - no delay
    updateConnectionPoints(cache);
  }
}, [measurementsReady, nodes, getConnectionPointPosition,
    updateConnectionPoints, storedConnectionPoints]);
```

### ✅ Correct: Position Priority

```typescript
// calculator-sheet.tsx
const stored = storedPoints[pointKey];
const measured = !stored && measurementsReady
  ? getConnectionPointPosition(node.id, def.id)
  : undefined;

if (stored) {
  // Cached position - fast, prevents tab switch flicker
  absoluteX = stored.x;
  absoluteY = stored.y;
} else if (measured) {
  // Fresh measurement - when no cache
  absoluteX = measured.x;
  absoluteY = measured.y;
} else {
  // Calculated fallback - first render
  const calculated = calculateAbsolutePosition(nodeX, nodeY, dims, def.x, def.y);
  absoluteX = calculated.x;
  absoluteY = calculated.y;
}
```

---

## Debugging Flickering Issues

If you see flickering during drag/drop:

### 1. Check Update Timing

Add logging to understand the update sequence:

```typescript
// node-dimensions-context.tsx
const flushPendingUpdates = useCallback(() => {
  console.log('[Flush] Updating', pendingUpdatesRef.current.size, 'points');
  // ... flush logic
}, []);
```

### 2. Verify Microtask Batching

```typescript
// Should use Promise, not RAF
if (batchTimeoutRef.current === null) {
  console.log('[Batch] Scheduling flush via microtask');
  batchTimeoutRef.current = Promise.resolve().then(() => {
    console.log('[Batch] Executing flush');
    flushPendingUpdates();
  });
}
```

### 3. Check Cache Update Timing

```typescript
// calculator-sheet.tsx
if (isDifferent) {
  console.log('[Cache] Updating connection points cache');
  console.trace(); // See call stack
  updateConnectionPoints(cache);
}
```

### 4. Monitor Dependency Chain

```typescript
// calculator-sheet.tsx
const staticConnectionPointMap = useMemo(() => {
  console.log('[Map] Recalculating', {
    nodeCount: nodes.length,
    storedPointsCount: Object.keys(storedPoints).length,
    measurementsReady,
  });
  // ... calculate map
}, [nodes, storedPoints, dimensions, dragState, getConnectionPointPosition]);
```

**Look for:**
- Unexpected recalculations during drag
- Cache updates triggering map recalculation
- Multiple flushes per frame

---

## Summary: Golden Rules

1. **Always use microtask batching** (Promise) for connection point updates, never RAF
2. **Never defer cache updates** (no requestIdleCallback/setTimeout)
3. **Don't skip DOM measurements** for any position mode
4. **Preserve the position priority** (cached > measured > calculated)
5. **Test drag & drop thoroughly** before committing
6. **Measure before optimizing** - use DevTools Profiler
7. **When in doubt, keep it simple** - complex optimizations often introduce bugs

---

## Questions?

If you're unsure whether a change is safe:

1. Read this document again
2. Test with the checklist above
3. Profile with React DevTools
4. Ask a human reviewer

**Remember:** Performance optimization is about making things faster **without breaking them**. A slow feature is better than a broken one.

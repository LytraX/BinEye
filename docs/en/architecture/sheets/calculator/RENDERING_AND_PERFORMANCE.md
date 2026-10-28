# Calculator Sheet: Rendering and Performance

How the calculator sheet positions nodes, connection dots and lines, and handles drag, pan and zoom. Read this before changing anything under `features/calculator/` or `features/sheets/calculator-sheet/`. How connections are stored and values computed is in [Graph and Values](GRAPH.md).

## The core rule

**World coordinates are the only real data. A connection dot's world position is its node's position plus the dot's offset inside the node.**

- A node's position (`node.x`, `node.y`) is its **top-left corner** in world coordinates. Every consumer (rendering, minimap, fit-to-content, placement, export) must use this convention.
- A dot's offset is measured only when the node's layout changes. Dragging, panning and zooming never measure anything.
- Positions are written directly to the DOM by the engine, so dragging, panning and zooming never re-render React.

## Files

| File                                                    | Role                                                                                                        |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `features/calculator/engine/calculator-engine.ts`       | `CalculatorEngine`: viewport, node geometry, line paths. Plain TypeScript, no React. `getContainer()` gives export the shown sheet's DOM ([Export](EXPORT.md)) |
| `features/calculator/engine/engine-context.tsx`         | `CalculatorEngineProvider` (one engine per mounted sheet), `useCalculatorEngine()`, `useNodeLayout(nodeId)` |
| `features/calculator/nodes/base/node-shell.tsx`         | Root element of every node; registers it with the engine                                                    |
| `features/calculator/nodes/base/base-node.tsx`          | Node body; registers the body, port definitions and anchor elements; renders dots from the measured layout  |
| `features/calculator/ui/connection-dot.tsx`             | Display-only dot                                                                                            |
| `features/calculator/ui/connection-edge.tsx`            | One `<path>` per connection; the engine writes its `d`                                                      |
| `features/calculator/helpers/connection-helpers.ts`     | A node's ports (`getNodeConnectionDefinitions`, from its kind), validation, curve path                      |
| `features/calculator/node-types/`                       | One folder per node kind: ports, values, component, toolbar entries (see [Node Kinds](NODE_KINDS.md))       |
| `features/calculator/graph/edges.ts`                    | The edge list: operations, indexes, `portKey` (see [Graph and Values](GRAPH.md))                            |
| `features/calculator/hooks/sheet-values.ts`             | Document store selectors: the shown sheet, its values and invalid ports per node, Number Link sheets        |
| `features/sheets/calculator-sheet/calculator-sheet.tsx` | Layers, pointer interactions, store ↔ engine viewport sync                                                 |
| `ui/canvas/canvas-scale.ts`                             | `useCanvasScale()` / `prepareCanvas()` for sharp canvases                                                   |

## Coordinate spaces

| Space      | Meaning                                                 | Convert with                              |
| ---------- | ------------------------------------------------------- | ----------------------------------------- |
| Screen     | `clientX/clientY`                                       | `engine.screenToWorld(clientX, clientY)`  |
| World      | Unscaled canvas coordinates; node positions, line paths | `screen = container + pan + world × zoom` |
| Node-local | CSS px from the node root's top-left; port offsets      | `world = node position + local`           |

Use `engine.screenToWorld` for any pointer → world conversion. Don't use `zoom`/`pan` from the store for live math: they are the _persisted_ values and lag behind gestures by ~200 ms.

## Layers

```
container (.container, overflow hidden, pointer handlers, wheel listener)
└── world (.world, transform-origin 0 0)           ← engine: translate(pan) scale(zoom)
    ├── svg (.edges, 1px, overflow visible)        ← line paths in world coordinates
    └── node roots (position absolute, left/top 0) ← engine: translate(x, y)
minimap (outside the world layer)
```

Lines and nodes share one transform, so they can't drift apart.

## Who writes what

| Thing                                               | Owner                                       | Never                                       |
| --------------------------------------------------- | ------------------------------------------- | ------------------------------------------- |
| World layer `transform`                             | `engine.setViewport`                        | React style                                 |
| Node root `transform`                               | `engine.setNodePosition` (via `NodeShell`)  | React `left/top/transform` on the node root |
| Line `d` attribute                                  | engine (`attachEdge`, node move/re-measure) | React props                                 |
| Connection preview `d`                              | pointer handlers in the sheet               | React state per mouse move                  |
| Which nodes/lines exist, colours, validity, z-order | React (store)                               | engine                                      |
| Persisted `zoom`/`pan`, node `x/y`                  | document store (the sheet's data)           | written every frame                         |
| Node size                                           | the node's content (CSS)                    | a position write: a node keeps its top-left corner and grows or shrinks to the right and down (a Number node whose value gets wider, for example) |

## Measurement

`engine.measureNode(id)` runs when a node mounts, when its port definitions or anchors change (`BaseNode` re-attaches), and from a `ResizeObserver` on the node root, body and anchor elements.

- Size comes from `offsetWidth/offsetHeight` (layout px, unaffected by transforms).
- Body and anchor positions come from `getBoundingClientRect()` relative to the node root, divided by `rootRect.width / root.offsetWidth`. That ratio is the node's current on-screen scale, so zoom (and anything else) cancels out without the engine needing to know it.
- Hidden nodes (inactive sheet tab, `offsetWidth === 0`) keep their last layout; the observer re-measures when they become visible.
- If the layout didn't change (0.01 px tolerance), nothing is notified.

After a change the engine rewrites that node's lines and notifies `useNodeLayout` subscribers (the node's dots) and layout subscribers (minimap).

## Connection points

Each node kind declares its ports in its model's `ports(node)` (`node-types/<kind>/model.ts`, see [Node Kinds](NODE_KINDS.md)); `getNodeConnectionDefinitions(node)` returns them.

### Relative ports (default)

`x`/`y` are fractions (0–1) of the node **body** (below the header). Negative values count from the opposite edge (`-0.25` = 75%).

```ts
{ id: 'output', type: 'transmitter', x: 1, y: 0.5, dataType: 'number' }
```

### Anchored ports

Pin a dot to an element inside the node, e.g. a row of the ColorRGBA selector or the Number node's "Mapper" label.

```ts
{
  id: 'output-g',
  type: 'transmitter',
  x: 1,                          // used for the axis that isn't anchored
  y: 0.4,                        // fallback until the anchor exists
  positionMode: 'anchor',
  anchorId: 'output-g',          // key in the node's anchorRefs map
  anchorAlign: null,             // 'left' | 'center' | 'right' | null (null = use x)
  anchorVerticalAlign: 'center', // 'top' | 'center' | 'bottom' | null (null = use y)
  anchorOffset: { x: 0, y: 0 },  // optional px offset
}
```

In the node component, create a ref per anchor, put them in a memoized map and pass it to `BaseNode`:

```tsx
const gRef = useRef<HTMLDivElement>(null);
const anchorRefs = useMemo(() => new Map([['output-g', gRef]]), []);

<BaseNode anchorRefs={anchorRefs} connectionDefinitions={connectionDefinitions} ... >
  <div ref={gRef}>...</div>
</BaseNode>
```

Keep `connectionDefinitions` and `anchorRefs` memoized: a new array/map identity re-attaches the body and re-measures.

When the anchor is drawn on a canvas (the Integer Words selector's word blocks), the component places an invisible marker element where the dot goes and anchors to it. The Integer Words selector's markers sit at the right edge, at the height of each selected word's block, or below the blocks for a word the input can't hold ([Selector](nodes/SELECTOR.md#1-integer-words-selector)). If an anchor element doesn't exist when the node is measured, the dot falls back to the relative `x`/`y`.

## Interactions

All pointer interactions run as one _pointer session_ (`startPointerSession` in the sheet): window `mousemove`/`mouseup` listeners that also end on a move without the primary button, on `dragstart` and on window `blur`. A missed `mouseup` (for example a native drag taking over) can't leave a session stuck.

- **Node drag** (header mousedown): `engine.setNodePosition` on every move; one store update (`updateNodePosition`, persisted) on drop.
- **Pan** (space + drag, or dragging empty canvas with Drag Lock): `engine.setViewport`.
- **Wheel zoom**: native non-passive listener (so it can `preventDefault`), factor proportional to `deltaY` (~10% per mouse wheel notch, smooth on trackpads), `engine.zoomAt` keeps the point under the cursor fixed and stops at 100% when crossing it.
- **Connections**: mousedown on a dot sets `connectionState`; the preview path is written directly; hit-testing uses `engine.getWorldPorts()` within `DOT_HOVER_RADIUS`. Dragging from a connected receiver picks up its existing line. The hovered port is stored as its `portKey` (`hoveredPointId`); it is active when it already has an edge.

Mousedown that starts a pan or node drag calls `preventDefault()` (and blurs the focused element, since focus no longer moves). Without it, a fast drag can start a native text-selection drag that swallows the `mouseup`.

## Placing new nodes

A node dropped from the toolbar goes where it is dropped. A node created by clicking a toolbar button (or a menu entry) goes to a free spot found by `findFreePosition` (`features/sheets/calculator-sheet/placement.ts`, pure, with its test), in world coordinates:

- existing nodes count with their measured size (`engine.getNodeRect`), or their kind's `minSize` before they are measured; the new node with its kind's `minSize` (its measured default size, [Node Kinds](NODE_KINDS.md#view-view));
- the preferred spot is the visible area's top-left corner, 30 px inside; nodes keep 20 px apart;
- when it is taken, the spots of a 40 px grid around it are tried in square rings (one step away, then two, ...); within a ring the nearest first, then the higher, then the one further left. Only spots where the whole node stays in the visible area (less the 30 px) count;
- when nothing in view is free, the node goes below the lowest node.

## Viewport persistence

The engine owns the live viewport. Once a gesture settles (200 ms), it calls `onViewportCommit`, which writes `zoom`/`pan` to the sheet in the document store (`setViewport`).

The sheet subscribes to the document store and to the calculator store's `sheetId`, and adopts external changes (sheet switch, restored state, a load) with `setViewport(..., { commit: false })`. On a sheet switch, a commit that was still pending is written to the sheet it belongs to (`takePendingViewportCommit`), not the new one.

## Canvases

Canvases are bitmaps: when the world layer is scaled up, the browser stretches them and they blur, unlike DOM text and SVG. Canvas components use `useCanvasScale()` (device pixel ratio × `CanvasRenderScaleContext`) and `prepareCanvas()` to render at the displayed resolution. The calculator provides the persisted (settled) zoom as the render scale, so canvases redraw once per zoom gesture, not per frame. Backing stores are capped at 4096 px per side (`MAX_BACKING_SIZE`); the bits sheet's bit grids are tiled into several canvases when wider. `prepareCanvas(..., { willReadFrequently: true })` makes a canvas CPU-backed (not a composited layer of its own); only the bits sheet's grids use it so far, the calculator's canvases are accelerated. How the bits sheet sizes and draws its grids, and which of its blocks it renders, is in [Bits Sheet](../bits/BITS_SHEET.md#integer-block) (its own notes, not this sheet's).

## Store

The sheet (`nodes`, `edges`, `zoom`, `pan`) is document data in the document store ([State Management](../../STATE_MANAGEMENT.md)). `calculator-store` holds only UI state: `sheetId` (the sheet the view shows), `connectionState`, `hoveredPointId`, `spacePressed`, z-order and menus; its node and edge actions forward to the document store for `sheetId`. Subscribe with selectors (`useCalculatorStore(state => state.x)`); a bare `useCalculatorStore()` re-renders on every store change.

**Per-node rendering.** A node re-renders only when its own data or a value it shows changes:

- the sheet passes each node its node object (unchanged nodes keep their identity in the document store), its own value and its own invalid ports from `selectSheetValues` (`hooks/sheet-values.ts`), which keeps a value or a set of invalid ports identical while it is equal;
- a Number Link reads its sheet with `useNumberReference(refId)`, so it re-renders when that sheet changes;
- node components don't subscribe to the whole node list; handlers that need other nodes read them when the event happens (`getCalculatorNodes()`), and a mapper subscribes to the edges only.

Editing one Number node in a 22-node sheet re-renders that node and the nodes whose shown value changed (task 16 measured 4 of 22; before, all 22).

Nodes have no connections: each connection is one edge in `edges`, changed only through the graph module ([Graph and Values](GRAPH.md)). `edges` is immutable, so lines, values and validity are memoized on `nodes` and `edges` identity; there is no version counter. Each line is keyed by its receiver's `portKey`.

## Rules

1. Don't set `left`/`top`/`transform` on a node root from React; the engine owns it.
2. Don't measure the DOM during drag, pan or zoom. If something needs a position, ask the engine.
3. Don't use the store's `zoom`/`pan` for pointer math; use `engine.screenToWorld` / `engine.getViewport()`.
4. Don't store or persist derived geometry (dot positions, sizes). Only node positions and the viewport are document data.
5. Treat `node.x/y` as the top-left corner everywhere.
6. Size canvases with `prepareCanvas` and a scale from `useCanvasScale`.
7. Start pointer interactions with `startPointerSession` and `preventDefault` the mousedown that starts them.

## Verifying changes

Check with lines connected on both ends of a node:

- drag nodes, including the ColorRGBA selector and a Number node with a mapper connection (anchored dots);
- wheel-zoom in and out, then drag while zoomed;
- pan with space and with Drag Lock;
- switch between calculator sheets and back; reload the app;
- connect, reconnect by dragging off a receiver, and drop on empty canvas to disconnect;
- change a node's size (type a long number, change a selector's input width) and check its lines follow.

For an exact check, compare each line's endpoints (its `d`, mapped through the world transform) with the screen centres of the dots (`[data-point-id]` elements); they should match within a fraction of a pixel.

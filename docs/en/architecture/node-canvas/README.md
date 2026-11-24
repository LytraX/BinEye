# Node Canvas

The node canvas library: one node system shared by BinEye's node tools. Words' calculator sheet
and BitsMixer's sheet (task 111, [BitsMixer UI](../bitsmixer/UI.md)) use it. It holds the canvas (zoom, pan, minimap), ports, wires and
dragging, the node chrome, the edge list, the kind registry's types, placement and SVG/PNG export.
**Each tool keeps its own evaluator, value types, validity, kinds and stores.**

Read this before changing anything under `src-app/features/node-canvas/` or
`src-app/ui/controls/`, and before building a tool on them. Words' side is in
[Calculator Sheet: Rendering and Performance](../sheets/calculator/RENDERING_AND_PERFORMANCE.md),
[Graph and Values](../sheets/calculator/GRAPH.md), [Node Kinds](../sheets/calculator/NODE_KINDS.md)
and [Export](../sheets/calculator/EXPORT.md).

**The library never imports from Words.** An ESLint rule (`no-restricted-imports` in
`eslint.config.mjs`) fails on any import of `features/tools/words/` (by `@/words/...`,
`@features/tools/words/...` or a relative path) in `features/node-canvas/` and `ui/controls/`.
What a tool needs to tell the library goes in through props, callbacks and type parameters.

## Contents

| Folder (`src-app/features/node-canvas/`) | What |
| --- | --- |
| `engine/` | `NodeCanvasEngine` (viewport, node geometry, line paths; plain TypeScript, no React), `NodeCanvasEngineProvider`, `useNodeCanvasEngine()`, `useNodeLayout(nodeId)` |
| `canvas/` | `NodeCanvas`: the layers and the interactions (pointer sessions, node drag, pan, wheel zoom, connection dragging, Space); `ConnectionState` |
| `geometry/` | Port definitions (`ConnectionPointDefinition`, `PortType`, `PortDescription`), anchored positions (`anchor-positioning.ts`), the curve path (`getCurvedPath`), `getDistance` |
| `graph/` | The edge list and its indexes (`edges.ts`, [below](#the-graph)) |
| `nodes/` | The node chrome: `NodeShell`, `NodeHeader`, `BaseNode`, the frame's styles (`nodes.module.scss`), `NodeProps`, `CanvasNode`, and `UnknownNode` (the frame of a kind the tool doesn't know) |
| `ui/` | `ConnectionDot`, `ConnectionEdge`, `DynamicConnectionSpinner` (an input count's − / +) |
| `minimap/` | `NodeCanvasMinimap` and `useNodeCanvasMinimap` |
| `placement/` | `findFreePosition` ([below](#placing-new-nodes)) |
| `kinds/` | The kind registry's types, generic over the tool's kinds (`types.ts`), and the palette's builder (`palette.ts`) ([below](#kinds)) |
| `export/` | The export pipeline: the scene, the DOM walker, SVG rendering, rasterising, fonts, canvas bitmaps, the watermark and saving per host ([Export](../sheets/calculator/EXPORT.md#architecture)) |

The crafted controls a node body uses are in `src-app/ui/controls/` ([below](#controls)).
`ui/canvas/canvas-scale.ts`, `ui/menu/` and `ui/edit-popper/` were shared before the library.

**What stays in each tool:** its evaluator and value types, validity (which ports may connect,
which are invalid), its kinds and their bodies, its document store, and the state of its canvas
(which sheet is shown, the dragged connection, the hovered port, Space, z-order, menus).

## The core rule

**World coordinates are the only real data. A connection dot's world position is its node's
position plus the dot's offset inside the node.**

- A node's position (`node.x`, `node.y`) is its **top-left corner** in world coordinates. Every
  consumer (rendering, minimap, fit-to-content, placement, export) must use this convention.
- A dot's offset is measured only when the node's layout changes. Dragging, panning and zooming
  never measure anything.
- Positions are written directly to the DOM by the engine, so dragging, panning and zooming never
  re-render React.

### Coordinate spaces

| Space | Meaning | Convert with |
| --- | --- | --- |
| Screen | `clientX/clientY` | `engine.screenToWorld(clientX, clientY)` |
| World | Unscaled canvas coordinates; node positions, line paths | `screen = container + pan + world × zoom` |
| Node-local | CSS px from the node root's top-left; port offsets | `world = node position + local` |

Use `engine.screenToWorld` for any pointer → world conversion. Don't use a zoom or pan a tool
persisted for live math: it lags behind gestures by ~200 ms (the engine commits it once a gesture
settles).

### Layers

```
container (.container, overflow hidden, pointer handlers, wheel listener)   ← NodeCanvas
└── world (.world, transform-origin 0 0)           ← engine: translate(pan) scale(zoom)
    ├── svg (.edges, 1px, overflow visible)        ← line paths in world coordinates
    └── node roots (position absolute, left/top 0) ← engine: translate(x, y)
overlays (the minimap: NodeCanvas's children, outside the world layer)
```

Lines and nodes share one transform, so they can't drift apart. The export walker and the e2e
scripts find the layers by their attributes: `data-node-canvas-container`, `data-node-canvas-edges`
and `data-node-canvas-node` (the node's id). They were `data-calculator-*` before task 111.

### Who writes what

| Thing | Owner | Never |
| --- | --- | --- |
| World layer `transform` | `engine.setViewport` | React style |
| Node root `transform` | `engine.setNodePosition` (via `NodeShell`) | React `left/top/transform` on the node root |
| Line `d` attribute | engine (`attachEdge`, node move/re-measure) | React props |
| Connection preview `d` | `NodeCanvas`'s pointer handlers | React state per mouse move |
| Which nodes/lines exist, colours, validity, z-order | React (the tool's store) | engine |
| Persisted zoom/pan, node `x/y` | the tool's document store | written every frame |
| Node size | the node's content (CSS) | a position write: a node keeps its top-left corner and grows or shrinks to the right and down |

### Measurement

`engine.measureNode(id)` runs when a node mounts, when its port definitions or anchors change
(`BaseNode` re-attaches), and from a `ResizeObserver` on the node root, body and anchor elements.

- Size comes from `offsetWidth/offsetHeight` (layout px, unaffected by transforms).
- Body and anchor positions come from `getBoundingClientRect()` relative to the node root, divided
  by `rootRect.width / root.offsetWidth`. That ratio is the node's current on-screen scale, so zoom
  (and anything else) cancels out without the engine needing to know it.
- Hidden nodes (inactive sheet tab, `offsetWidth === 0`) keep their last layout; the observer
  re-measures when they become visible.
- If the layout didn't change (0.01 px tolerance), nothing is notified.

After a change the engine rewrites that node's lines and notifies `useNodeLayout` subscribers (the
node's dots) and layout subscribers (the minimap).

### Connection points

A node passes its ports to `BaseNode` as `connectionDefinitions` (a tool's kinds declare them,
Words' in their model's `ports(node)`, [Node Kinds](../sheets/calculator/NODE_KINDS.md)).

#### Relative ports (default)

`x`/`y` are fractions (0–1) of the node **body** (below the header). Negative values count from
the opposite edge (`-0.25` = 75%).

```ts
{ id: 'output', type: 'transmitter', x: 1, y: 0.5, dataType: 'number' }
```

#### Anchored ports

Pin a dot to an element inside the node, e.g. a row of Words' ColorRGBA selector or the Number
node's "Mapper" label.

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

In the node component, create a ref per anchor, put them in a memoized map and pass it to
`BaseNode`:

```tsx
const gRef = useRef<HTMLDivElement>(null);
const anchorRefs = useMemo(() => new Map([['output-g', gRef]]), []);

<BaseNode anchorRefs={anchorRefs} connectionDefinitions={connectionDefinitions} ... >
  <div ref={gRef}>...</div>
</BaseNode>
```

Keep `connectionDefinitions` and `anchorRefs` memoized: a new array/map identity re-attaches the
body and re-measures.

When the anchor is drawn on a canvas (Words' Integer Words selector's word blocks), the component
places an invisible marker element where the dot goes and anchors to it
([Selector](../sheets/calculator/nodes/SELECTOR.md#1-integer-words-selector)). If an anchor element
doesn't exist when the node is measured, the dot falls back to the relative `x`/`y`.

A port's `subType: 'mapper'` draws its dot as a diamond. `glyph` gives the dot another shape,
for a tool whose ports say their value's type by it (`'square'`, `'hollowSquare'`,
`'framedSquare'`, `'diamond'`; a circle when absent: BitsMixer's `bytes` is a square, `text` a
hollow one, `record` a framed one). Whether a port is wired is `BaseNode`'s `wiredPorts` (the ids
of the node's ports with a wire; task 138): a free port is drawn faded, its colour mixed with
`portGround` (the node's ground) to `FREE_STRENGTH`, opaque, never with opacity; absent, every port
is at full strength (Words). `portHover` gives a port's tooltip in words when the pointer reaches
it, in place of `description` (BitsMixer's, UI.md "Ports"). `PortShape` draws a port's shape
anywhere (the picker's signatures, the legend); `ConnectionDot` places one on a node.
`stacked: true` marks a list (BitsMixer's
`list<T>`): the glyph stays as it is, at the anchor's centre, and a thin outline of the same shape
is drawn around it, centred on the same point, in the glyph's colour, with 1 px of the node's
background between them (`LIST_OUTLINE`, `listOutlineShadow` in `connection-dot.tsx`). It's two
`box-shadow` spreads with no offset, so it follows the glyph's shape (a circle's radius, a
square's corners, a diamond's rotation), lands on whole pixels at 100 % and 200 %, and takes no
room: the hit area and where wires attach don't change. Words sets none of these. `dataType` and
`bitResolution` are for the tool's validity; `label` and `description` (an i18n key and its
values) are the dot's label and tooltip.

### Interactions

All pointer interactions run as one _pointer session_ (`startPointerSession` in `NodeCanvas`):
window `mousemove`/`mouseup` listeners that also end on a move without the primary button, on
`dragstart` and on window `blur`. A missed `mouseup` (for example a native drag taking over) can't
leave a session stuck.

- **Node drag** (header mousedown): `engine.setNodePosition` on every move; `onNodeMove` once, on
  drop.
- **Pan** (Space + drag, or dragging empty canvas with Drag Lock): `engine.setViewport`.
- **Wheel zoom**: native non-passive listener (so it can `preventDefault`), factor proportional to
  `deltaY` (~10% per mouse wheel notch, smooth on trackpads), `engine.zoomAt` keeps the point
  under the cursor fixed and stops at 100% when crossing it.
- **The wheel rule** (`canvas/wheel-rule.ts`, task 125 fix 1): what's under the pointer scrolls when
  it can, else the canvas zooms. One rule in the canvas, not a handler per element:
  - **The walk:** from the event's target up to the container, the first element that can scroll in
    the wheel's direction (`overflow` auto, scroll or overlay on that axis, not already at that end)
    gets the wheel: no `preventDefault`, no zoom, the browser scrolls it (an Input node's textarea,
    any scrolling list in a node). `deltaY` on the y axis, `deltaX` (a horizontal wheel,
    Shift+wheel) on the x axis.
  - **Ctrl+wheel always zooms**, a trackpad's pinch too (it arrives with `ctrlKey`), even over a
    scroller.
  - **The end of a scroll isn't a zoom:** while a wheel gesture that scrolled goes on (events less
    than 300 ms apart, `GESTURE_GAP_MS`), a wheel with nothing left to scroll is swallowed (no zoom,
    and the page doesn't scroll); after a 300 ms pause, a new gesture zooms. 300 ms: a mouse wheel's
    notches while it's turned come under 100 ms apart, and a trackpad's flick keeps sending events,
    so one turn stays one gesture; a deliberate new turn comes after a pause.
  - **An element can opt out** with `data-canvas-wheel="zoom"`: the walk stops there and the canvas
    zooms. Nothing uses it yet.
  - **Elements with their own wheel handler** keep it and stop the event before the canvas: the
    virtual views (BitsMixer's Hex, Text and Tree views, the Input's hex editor), `compact-spin`,
    `number-field`. The popovers (the encoding picker, Query's completion and examples, the pins'
    menu) are outside the canvas's container, so the canvas never sees their wheel.
  - The same for every canvas: Words' calculator nodes, where nothing scrolls, zoom as before.
- **Connections**: mousedown on a dot starts a connection (`onConnectionStateChange`); the preview
  path is written directly; hit-testing uses `engine.getWorldPorts()` within `DOT_HOVER_RADIUS`
  (15 px). Dragging from a connected receiver picks up its existing line. The hovered receiver is
  reported by its `portKey` (`onHoveredPortChange`). On release, `onConnectionDrop` says where it
  ended, unless it ended back on the receiver it was picked up from.

Mousedown that starts a pan or node drag calls `preventDefault()` (and blurs the focused element,
since focus no longer moves). Without it, a fast drag can start a native text-selection drag that
swallows the `mouseup`.

### Canvases

Canvases are bitmaps: when the world layer is scaled up, the browser stretches them and they blur,
unlike DOM text and SVG. Canvas components use `useCanvasScale()` (device pixel ratio ×
`CanvasRenderScaleContext`) and `prepareCanvas()` (`ui/canvas/canvas-scale.ts`) to render at the
displayed resolution. `NodeCanvas` provides its `renderScale` prop, the settled (persisted) zoom,
as the render scale, so canvases redraw once per zoom gesture, not per frame. Backing stores are
capped at 4096 px per side (`MAX_BACKING_SIZE`). A canvas that should be drawn as vectors in an
export registers its drawer (`registerCanvasExport`, `export/canvas-export.ts`,
[Export](../sheets/calculator/EXPORT.md#kinds-part)).

### Rules

1. Don't set `left`/`top`/`transform` on a node root from React; the engine owns it.
2. Don't measure the DOM during drag, pan or zoom. If something needs a position, ask the engine.
3. Don't use a persisted zoom/pan for pointer math; use `engine.screenToWorld` /
   `engine.getViewport()`.
4. Don't store or persist derived geometry (dot positions, sizes). Only node positions and the
   viewport are document data.
5. Treat `node.x/y` as the top-left corner everywhere.
6. Size canvases with `prepareCanvas` and a scale from `useCanvasScale`.
7. Start pointer interactions with `startPointerSession` and `preventDefault` the mousedown that
   starts them.
8. Import nothing from a tool: the library takes what it needs through props, callbacks and type
   parameters.

## A tool's API

### Mounting a canvas

A tool's sheet mounts one engine per sheet and the canvas inside it:

```tsx
<NodeCanvasEngineProvider>
  <MySheet />    {/* useNodeCanvasEngine() inside: viewport persistence, reset, export */}
</NodeCanvasEngineProvider>

// in MySheet
<NodeCanvas
  nodes={nodes}               // in drawing order
  edges={edges}
  renderNode={(node, handlers) => <MyNode key={node.id} node={node} {...handlers} ... />}
  edgeColor={edge => (invalid.has(portKey(edge.to)) ? red : normal)}
  background={sheetBackground}
  renderScale={persistedZoom}
  spacePressed={spacePressed} dragLock={dragLock} connectionState={connectionState}
  containerRef={containerRef} onContainerElement={setDropZoneRef}
  onSpacePressedChange={...} onConnectionStateChange={...} onHoveredPortChange={...}
  onNodeDragStart={...} onNodeMove={...} onConnectionDrop={...}
>
  <MyMinimap containerRef={containerRef} />
</NodeCanvas>
```

| Prop | Meaning |
| --- | --- |
| `nodes`, `edges` | The shown sheet's nodes (`CanvasNode`: `id`, `x`, `y`, plus the tool's data) and edges |
| `renderNode(node, handlers)` | The node's component. `handlers` (`onDragStart` for the header, `onConnectionMouseDown` for `BaseNode`) are stable, so a memoized node re-renders only when its own props change |
| `edgeColor(edge)` | A line's colour (Words: red when its receiver is invalid) |
| `edgeLabel(edge)` | Optional: something at a line's middle, or `null` (BitsMixer's `UTF-8` chip). Above the lines, below the nodes; the engine places it (`attachEdgeLabel`) whenever it writes the line, at the curve's middle (`getCurveMidpoint`), and it centres itself there |
| `background` | The canvas's background colour |
| `renderScale` | The scale the nodes' canvases render at: the settled zoom |
| `spacePressed`, `dragLock` | Space is held (dragging anywhere pans); dragging the empty canvas pans |
| `connectionState` | The connection being dragged; the line it was picked up from is hidden meanwhile |
| `containerRef`, `onContainerElement` | The container element for the tool (its minimap, its drop zone) |
| `children` | Overlays inside the container, outside the world layer |

| Callback | Called when |
| --- | --- |
| `onSpacePressedChange(pressed)` | Space goes down (on every key repeat) or up, outside text fields |
| `onConnectionStateChange(state)` | A connection drag starts (`state`) or ends (`null`) |
| `onHoveredPortChange(portKey)` | The receiver a dragged connection hovers changes (`null`: none) |
| `onNodeDragStart(nodeId)` | A node drag starts (bring the node to the front) |
| `onNodeMove(nodeId, x, y)` | A dragged node is dropped at a new top-left corner |
| `onConnectionDrop({ from, to, pickedUp })` | A dragged connection is released: `to` is the receiver under it (`null` on empty canvas), `pickedUp` the receiver it was dragged off (`null` for a new one). The tool connects when its validity allows, and drops a picked-up line it didn't reconnect |

The canvas reads the latest props when an event happens, so the tool's callbacks needn't be
stable; Words' are module-level functions over its stores. Deleting a node, its More menu and a
click that brings it to the front are the node's own props (`NodeProps`), which the tool passes in
`renderNode`.

**The viewport is the tool's to persist.** The engine holds the live viewport and calls
`engine.onViewportCommit(viewport)` once a gesture settles (200 ms); the tool writes it to its
document. It adopts stored changes (a sheet switch, a load) with
`engine.setViewport(viewport, { commit: false })`, takes a commit still pending for the sheet it
leaves (`takePendingViewportCommit`) and flushes one on unmount (`flushViewportCommit`). Words' way
is in [Rendering and Performance](../sheets/calculator/RENDERING_AND_PERFORMANCE.md#viewport-persistence).

The engine also gives `resetViewport()`, `fitToContent()`, `getContentBounds()`, `getNodeRect(id)`,
`getContainer()` (the export's walker reads the shown sheet's DOM from it), and the subscriptions
`subscribeViewport`, `subscribeLayout` and `subscribeNode`.

### Node components

A node component renders the chrome around its body:

```tsx
<NodeShell node={node} zIndex={zIndex} onClick={onClick} style={colourVariables}>
  <NodeHeader nodeId={node.id} backgroundColor=... textColor=... spacePressed={spacePressed}
    onDragStart={onDragStart} onMorePress={onMoreMenu} onDeletePress={onDelete}
    moreMenuOpen={menuNodeId === node.id}>
    {title}
  </NodeHeader>
  <BaseNode {...baseProps} nodeId={node.id} connectionDefinitions={ports} anchorRefs={anchors}>
    <div className={nodesStyles.container}>...the body...</div>
  </BaseNode>
</NodeShell>
```

- `NodeShell` is the root: it registers the node with the engine, which owns its `transform`.
- `NodeHeader` is the drag handle, with the More (left) and delete (right) buttons shown on hover.
  `moreMenuOpen` keeps the More button shown and pressed while the node's menu is open; Words'
  `NodeHeader` (`calculator/nodes/base/node-header.tsx`) reads it from its store, so only the
  headers re-render when a menu opens.
- `BaseNode` registers the body, its ports and anchors, and draws the dots from the measured
  layout (`ConnectionDot`).
- `nodes.module.scss` `.container` is the node's frame: background, border, radius and shadow from
  the variables the node sets: `--node-background-color`, `--node-accent-color` (the border, and
  Words' header) and `--node-text-color` (the header's text). Each tool sets its own values.
- **The library's colours** are the theme's `nodeCanvas` section (`src-shared/config/theme/colors.json`):
  `nodeCanvas.connections.*` (the dots: transmitter, receiver, mapper, invalid, active, hover,
  label), and `nodeCanvas.nodes.*` and `nodeCanvas.lines.normal` (the unknown node's frame). A tool
  keeps its own colours in its section (Words: `tools.words.sheets.calculator.*`). The library's
  and the controls' texts are `controls.*` (`src-app/i18n/languages/en/controls.ts`); its console
  messages start "Node canvas export:".
- `NodeProps<N>` is what a sheet passes a node component: the node, the canvas's handlers and
  state (hovered and active port, invalid ports, Space), and the header's actions.
- `UnknownNode` is the frame of a node whose kind the tool doesn't know: its `kindName` in the
  header, `text` in the body, no ports, movable and deletable.

### The graph

`graph/edges.ts` is plain TypeScript (no React, no store). Edges are document data
(`{ from: PortRef, to: PortRef }`, a transmitter port to a receiver port); a receiver has at most
one edge, so the receiver `PortRef` identifies its edge. Every operation returns a new array, or
the same array when nothing changes, and never mutates:

| Function | Does |
| --- | --- |
| `connect(edges, from, to)` | adds the edge, replacing the receiver's existing edge |
| `disconnectReceiver(edges, to)` | removes the edge of a receiver |
| `disconnectTransmitter(edges, from)` | removes every edge from a transmitter port |
| `removeNode(edges, nodeId)` | removes every edge of a node, on both ends |
| `removePorts(edges, nodeId, keepPort)` | removes the edges of the node's ports that `keepPort` rejects |
| `wouldCreateLoop(edges, from, to)` | whether the connection would close a loop (including a node feeding itself) |
| `getNodeLoops(edges)` | the loops of a graph |
| `topologicalOrder(nodeIds, edges)` | an evaluation order; edges inside a loop are ignored |

Indexes: `indexEdges(edges)` gives `byReceiver` (by `portKey(to)`), `byNode` (every edge of a
node) and `downstream`. They are built once per edge list (cached by identity); `edgesByReceiver`,
`edgesByNode`, `edgeTo`, `sourceOf` and `nodeEdges` read them. `graph/edges.test.ts` covers each
operation.

`portKey({ node, port })` is the one string key of a port, for maps, sets, the hovered port,
invalid ports and React keys. Keys are never parsed back: code that needs the node or the port
keeps the `PortRef`. How Words keeps its invariants through these functions is in
[Graph and Values](../sheets/calculator/GRAPH.md#graph-module).

### Kinds

`kinds/types.ts` is the shape of a kind, generic over what one tool's kinds are made of. A tool
fills in `NodeKindTypes` once:

| Member | Words (`WordsNodeKinds`, `calculator/node-types/types.ts`) |
| --- | --- |
| `node` | `CalculatorNode` |
| `value` | `ComputedValue`: a word (`value`, `bits`, `signed`, a float format tag), or `null` |
| `computeContext` | the number sheets Number Links read |
| `validityContext` | nodes, edges, port values, bit resolutions, referenced sheets |
| `colorToken` | `NodeColorToken`, a theme token per kind family |
| `paletteGroup` | `PaletteGroup`, the toolbar's groups |
| `paletteItem` | `{ numberSheet?: boolean }`: a Number Link entry asks for a sheet first |

and uses `NodeKindModel<T, K, N, O>` (create, ports, compute, value, detail, invalid ports),
`NodeKindDefinition<T, K, N, O>` (the model plus `view`, `palette` and `copyText`),
`KindNodeProps<T>` (a kind component's props), `NodeKindView<T, N>`, `PaletteItem<T, O>` and
`MoreMenuProps`. Function members are methods, so a definition typed with its own node fits the
registry's generic one. The registry itself (which kinds exist, `kindOf`, `definitionOf`) and the
evaluator are the tool's.

`kinds/palette.ts` builds a toolbar from the definitions: `paletteEntriesOf(definition, extra)`
gives a kind's entries (with the tool's own fields from `extra`), and `paletteBars(entries,
groups)` the buttons per bar, from the tool's `PaletteGroupSpec`s (a group with a `menu` is one
button opening a menu of its entries, and none while it has no entry).

### Placing new nodes

`findFreePosition(size, existing, visibleArea)` (`placement/placement.ts`, pure, with its test)
finds a spot for a node created by a click (one dropped from a toolbar goes where it is dropped),
in world coordinates:

- existing nodes count with their measured size (`engine.getNodeRect`), or their estimated size
  before they are measured; the new node with its estimated size (Words: the kind's `minSize`);
- the preferred spot is the visible area's top-left corner, 30 px inside; nodes keep 20 px apart;
- when it is taken, the spots of a 40 px grid around it are tried in square rings (one step away,
  then two, ...); within a ring the nearest first, then the higher, then the one further left. Only
  spots where the whole node stays in the visible area (less the 30 px) count;
- when nothing in view is free, the node goes below the lowest node.

The tool feeds it the visible area from the engine (Words: `getOptimalNodePosition`,
`sheets/calculator-sheet/utils.ts`).

`findFreeNear(size, existing, preferred, { within })` (task 120 fix 1) finds the free spot nearest
a given one, in the same rings in every direction: for a node put beside others (BitsMixer's Parse
JSON inserted before a Tree view). Spots inside `within` (the visible area) come first; when none
is free, any spot.

### The minimap

`NodeCanvasMinimap` (200 × 150 px, the canvas's bottom-right corner) draws every node and the
visible area; a click centres the view there, dragging the area pans. It takes
`nodes: MinimapNodes<N>` (keep it stable: module level or memoized): `getNodes()`,
`subscribeNodes(listener)` (call it when the shown nodes change), `nodeSize(node)` (before it is
measured) and `nodeColor(node)` (`#rrggbb`). It redraws once per frame at most, on node, viewport,
layout and container size changes.

### Export

`export/` turns the shown sheet's DOM into an `ExportScene` (`measureScene(engine, nodeIds)`, the
only part that reads the DOM), the scene into SVG (`renderSvg`, pure), and the SVG into PNG
(`rasterizeSvg`); `saveExportFile` saves per host. A node not measured yet makes the walker throw
`NotMeasuredError`, which the tool turns into its own message. The tool prepares its sheet (clears
its hover and dragged connection), picks the node ids and names the file: Words'
`calculator/export/export-sheet.ts`. The pipeline, the kinds' part and the tests are in
[Export](../sheets/calculator/EXPORT.md).

## Controls

`src-app/ui/controls/` holds the crafted controls node bodies share (BitsMixer's parameter
controls start from them, `bitsmixer-nodes.md` 4.2). They are used as they are; the same ESLint
rule keeps them free of Words' code.

| Folder | Control |
| --- | --- |
| `amount-stepper/` | `AmountStepper`: − and + around an amount, disabled while an input decides it |
| `borderless-select/` | the `.select` style that blends a Joy `Select` into a node body |
| `compact-number/` | `CompactNumberInput` / `CompactNumberView`: bases, width and sign chips, the bit strip, float lines (`shared/float-text.ts`, which Words' bits sheet shares). The input's `spin` prop (task 123 fix 3, off by default; the Bit Range Selector's fields): Up/Down while typed, Shift by `bigStep`, and the wheel while it has the focus, clamped and taken at once; nothing drawn |
| `bits-mapper/` | `BitsMapper`: a grid of bits to pick or show |
| `bit-range-selector/` | `BitRangeSelector`: ranges of bits as offset and length |
| `color-controls/` | `ColorCircle`, `ColorSlider`, `ColorView` |
| `hint-tooltip/` | `HoverHint` and `HintOverlay`: a hint shown on hover |
| `segmented/` | `Segmented` (task 111): 2 to 4 short options in one outline, in the amount stepper's look; a radio group (the arrow keys move the choice; `stepOption` is tested) |
| `edge-field/` | `EdgeField` (task 118 fix 1): a value typed as text, edited in place in the edge (`edge-frame/`), as the number input is: a click turns the same frame to its editor (Enter confirms, Escape cancels, a press outside confirms), the check runs as it's typed, a refused text stays red as a draft and isn't sent, the chips sit on the edge |
| `bytes-field/` | `BytesField` (task 111): a value of bytes as hex in 4-byte groups (or text, with `\xNN` for bytes that aren't text), HEX and TEXT chips and a length chip, red when a length constraint fails; edited in place (`EdgeField`, task 118 fix 1). Its logic (`bytes-value.ts`: parsing, the text form, lengths) is tested |
| `text-field/` | `TextField` (task 118): a text value (a separator, a custom alphabet), edited in place (`EdgeField`), on one line or in several (its LINES chip); a one-line field refuses a line break; its length chip counts against a needed length |
| `splitter/` | `Splitter` (task 128): the handle on a pane's edge that resizes it, between `min` and `max`, for a pane beside another (`orientation: 'vertical'`, the default) or above one (`'horizontal'`), on the pane's end edge (the default) or start edge. It holds no size: its owner gives `value` and gets every new size, clamped and whole (`clampSize`). A strip 7 px wide laid over the pane's border (the pane is `position: relative`), so it moves nothing; a quiet line on hover (after 150 ms), in the focus colour while dragging or focused by the keyboard. A drag moves the edge by the pointer's travel in CSS pixels; from its first move a cover over the page keeps the cursor and takes the pointer, so nothing under it pans, hovers or selects. A double-click goes back to `defaultValue`. Focusable, `role="separator"` with `aria-valuenow`/`min`/`max`; Left and Right (Up and Down for a horizontal one) step by `step` (16), Home and End go to the limits (`sizeForKey`). When its owner shows the pane smaller than `value` (capped by the room there is), a drag or a key starts from the size shown. Used by BitsMixer's picker; the pointer doesn't focus it. Tested (`splitter.test.tsx`) |
| `number-field/` | `NumberField` (task 123 fix 2): a whole number between `min` and `max`, edited in place (`EdgeField`: its `keyStep`, `trailing` and `handleRef`), with spin buttons inside the frame's right edge (held, they repeat; disabled at their bound; out of the tab order). Up/Down step, Shift or PageUp/PageDown by ten steps, Home/End go to the bounds; the wheel steps only while the field has the focus. A typed number out of range is red with the range and isn't sent; a step is clamped. Its owner can give its own reading, showing and step (`parse`, `format`, `stepTo`), an empty value (`optional`, with a `placeholder`) and a hover (`hint`; task 123 fix 3). Used by BitsMixer's Repeat popover (*Max*, and *Size limit*: hex and units, doubled and halved) |

The controls' texts are under `controls.*` (`src-app/i18n/languages/en/controls.ts`).

## Verifying changes

The library has no screen of its own: check it through Words' calculator sheet
([Rendering and Performance](../sheets/calculator/RENDERING_AND_PERFORMANCE.md#verifying-changes)).
For an exact check, compare each line's endpoints (its `d`, mapped through the world transform)
with the screen centres of the dots (`[data-point-id]` elements); they should match within a
fraction of a pixel.

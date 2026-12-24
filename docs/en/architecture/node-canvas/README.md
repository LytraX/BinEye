# Node Canvas

The node canvas library: one node system shared by BinEye's node tools. Words' calculator sheet
and BitsMixer's sheet ([BitsMixer UI](../bitsmixer/UI.md)) use it. It holds the canvas (zoom, pan,
minimap), ports, wires and dragging, the node chrome, the edge list, the kind registry's types,
placement and SVG/PNG export. **Each tool keeps its own evaluator, value types, validity, kinds and
stores.**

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

| Folder (`src-app/features/node-canvas/`) | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine/`                                | `NodeCanvasEngine` (viewport, node geometry, line paths; plain TypeScript, no React), `NodeCanvasEngineProvider`, `useNodeCanvasEngine()`, `useNodeLayout(nodeId)`, `placeNodeWithPortAt` ([below](#junctions-and-drop-to-add))                                                                                                                                                                                                                                                                                                                                                                                                        |
| `canvas/`                                | `NodeCanvas`: the layers and the interactions (pointer sessions, node drag, pan, wheel zoom, connection dragging, drop-to-add release — its rule in `drop-to-add.ts`, wire gestures, Space); the centre kept while the canvas's width changes (`keep-centre.ts`); where a dropped wire's node goes (`drop-place.ts`) and what counts as empty canvas (`empty-canvas.ts`); `ConnectionState`, `DropOnEmpty`, `dropToAddRelease`                                                                                                                                                                                                         |
| `geometry/`                              | Where a row's ports go (`row-anchors.ts`, `row-port-layout.ts`) and a row's drag (`use-row-drag.ts`). Port definitions (`ConnectionPointDefinition`, `PortType`, `PortDescription`), twin socket ids (`twinPortId`, [below](#twin-sockets)) and `getDistance` are `domain/ports.ts`, anchored positions `domain/anchor-positioning.ts`, the curve's path (`getCurvedPath`, along the ports' outward directions) `domain/wire-curve.ts` and the twins' places along the top edge `domain/twin-places.ts`, all in `src-shared/typescript/`: a kind's model declares its ports with them, and an agent's edits work out where a wire runs |
| `graph/`                                 | Which of a node's ports have a wire (`wired-ports.ts`). The edge list and its indexes (`edges.ts`, [below](#the-graph)) and a junction's edits of it (`junction-edges.ts`, [below](#junctions-and-drop-to-add)) are in `src-shared/typescript/domain/`, with `placement.ts`                                                                                                                                                                                                                                                                                                                                                            |
| `nodes/`                                 | The node chrome: `NodeShell`, `NodeHeader`, `BaseNode`, the frame's styles (`nodes.module.scss`), `NodeProps`, `CanvasNode`, `UnknownNode` (the frame of a kind the tool doesn't know), the mark before a header's title (`header-mark.tsx`), the words of a port's hover (`port-hover.ts`), and the junction dot (`junction-node.tsx`, `junction-menu.tsx`, [below](#junctions-and-drop-to-add)), whose ports are `domain/junction-ports.ts` in `src-shared/typescript/`                                                                                                                                                              |
| `ui/`                                    | `ConnectionDot`, `ConnectionEdge`, `DynamicConnectionSpinner` (an input count's − / +); a sheet's toolbar: its row (`ViewBar`), its view controls (`ViewControls`, with `CanvasDragToggle` in them), the Export menu (`ExportMenu`) with its settings row (`png-scale-setting.tsx`) and an icon button (`ToolbarIcon`); the ports' legend (`port-legend.tsx`, [below](#the-ports-legend))                                                                                                                                                                                                                                              |
| `picker/`                                | The operations sidebar (`ops-sidebar*.tsx`, [below](#the-operations-sidebar)), a row's ports (`port-marks.tsx`), the drop-to-add popover's frame (`drop-add-popover.tsx`) and the shared search (`search.ts`) ([below](#junctions-and-drop-to-add))                                                                                                                                                                                                                                                                                                                                                                                    |
| `monitor-sidebar/`                       | The monitor sidebar ([below](#the-monitor-sidebar)): its panel, its tabs and their store, the measured box of a view, _Reveal_, the toolbar's toggle, its settings, and its own window ([below](#the-sidebars-window))                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `frames/`                                | The titled frames around nodes ([below](#frames)): their layer, their drags, their menu, and what a tool's store does for them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `minimap/`                               | `NodeCanvasMinimap` and `useNodeCanvasMinimap`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `kinds/`                                 | The kind registry's types, generic over the tool's kinds (`types.ts`, over the models' in `src-shared/typescript/domain/node-models.ts`), and the builder of the sidebar's entries (`palette.ts`) ([below](#kinds))                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `export/`                                | The export pipeline: the scene, the DOM walker, SVG rendering, rasterising, fonts, canvas drawers, the watermark, the metadata and saving per host ([Export](../sheets/calculator/EXPORT.md#architecture))                                                                                                                                                                                                                                                                                                                                                                                                                             |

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

| Space      | Meaning                                                 | Convert with                              |
| ---------- | ------------------------------------------------------- | ----------------------------------------- |
| Screen     | `clientX/clientY`                                       | `engine.screenToWorld(clientX, clientY)`  |
| World      | Unscaled canvas coordinates; node positions, line paths | `screen = container + pan + world × zoom` |
| Node-local | CSS px from the node root's top-left; port offsets      | `world = node position + local`           |

Use `engine.screenToWorld` for any pointer → world conversion. Don't use a zoom or pan a tool
persisted for live math: it lags behind gestures by ~200 ms (the engine commits it once a gesture
settles).

### Layers

```
container (.container, overflow hidden, pointer handlers, wheel listener)   ← NodeCanvas
└── world (.world, transform-origin 0 0)           ← engine: translate(pan) scale(zoom)
    ├── frames (FrameLayer)                        ← engine: translate(x, y), width and height
    ├── svg (.edges, 1px, overflow visible)        ← line paths in world coordinates
    └── node roots (position absolute, left/top 0) ← engine: translate(x, y)
overlays (the minimap: NodeCanvas's children, outside the world layer)
```

Lines, nodes and frames share one transform, so they can't drift apart. The export walker and the e2e
scripts find the layers by their attributes: `data-node-canvas-container`, `data-node-canvas-edges`,
`data-node-canvas-node` (the node's id) and `data-node-canvas-frame` (the frame's).

### Who writes what

| Thing                                               | Owner                                                                    | Never                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| World layer `transform`                             | `engine.setViewport`                                                     | React style                                                                                   |
| Node root `transform`                               | `engine.setNodePosition` (via `NodeShell`), `setNodePositions` in a drag | React `left/top/transform` on the node root                                                   |
| A frame's place and size                            | `engine.setFramePlaces`, `attachFrame`                                   | React style                                                                                   |
| Line `d` attribute                                  | engine (`attachEdge`, node move/re-measure)                              | React props                                                                                   |
| Connection preview `d`                              | `NodeCanvas`'s pointer handlers                                          | React state per mouse move                                                                    |
| Which nodes/lines exist, colours, validity, z-order | React (the tool's store)                                                 | engine                                                                                        |
| Persisted zoom/pan, node `x/y`                      | the tool's document store                                                | written every frame                                                                           |
| Node size                                           | the node's content (CSS)                                                 | a position write: a node keeps its top-left corner and grows or shrinks to the right and down |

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

`glyph` is the dot's shape, for a tool whose ports say their value's type by it (`'circle'`,
`'square'`, `'hollowSquare'`, `'framedSquare'`, `'diamond'`; a circle when absent). Both tools set
it: BitsMixer's `bytes` is a square, `text` a hollow one, `record` a framed one; Words' numbers are
circles, its one-bit ports diamonds and its mapper links squares
([Port shapes](../sheets/calculator/NODE_KINDS.md#port-shapes)). `subType: 'mapper'` only gives the
dot the mapper's colour, not a shape.

Whether a port is wired is `BaseNode`'s `wiredPorts` (the ids of the node's ports with a wire): a
free port is drawn faded, its colour mixed with `portGround` (the node's ground) to
`FREE_STRENGTH`, opaque, never with opacity; absent, every port is at full strength. Both tools
give it, from `wiredPortsKey(edges, nodeId, socket)` (`graph/wired-ports.ts`): a string a node
component selects from its store, so a wire's change re-renders only the two nodes it ends at, and
`wiredPortsOf(key)` reads it back.

`portHover` gives a port's tooltip in words when the pointer reaches it, in place of `description`.
The sentences are shared (`nodes/port-hover.ts`, texts in `ui.ports`): `portSide` ("a number in"),
`portSentence` ("B: a number in.") and `portWires` ("Wired from Add."); what a port carries, and a
node's name, are the tool's. Why a port is invalid is the tool's too: Words' hovers start with it
([Validity](../sheets/calculator/GRAPH.md#validity)).

`PortShape` draws a port's shape anywhere (the sidebar's rows, the legend); `ConnectionDot` places
one on a node.
`stacked: true` marks a list (BitsMixer's
`list<T>`): the glyph stays as it is, at the anchor's centre, and a thin outline of the same shape
is drawn around it, centred on the same point, in the glyph's colour, with 1 px of the node's
background between them (`LIST_OUTLINE`, `listOutlineShadow` in `connection-dot.tsx`). It's two
`box-shadow` spreads with no offset, so it follows the glyph's shape (a circle's radius, a
square's corners, a diamond's rotation), lands on whole pixels at 100 % and 200 %, and takes no
room: the hit area and where wires attach don't change. Words has no lists. `dataType` and
`bitResolution` are for the tool's validity; `label` and `description` (an i18n key and its
values) are the dot's label and tooltip.

### Interactions

All pointer interactions run as one _pointer session_ (`startPointerSession` in `NodeCanvas`):
window `mousemove`/`mouseup` listeners that also end on a move without the primary button, on
`dragstart` and on window `blur`. A missed `mouseup` (for example a native drag taking over) can't
leave a session stuck.

- **Node drag** (header mousedown, `canvas/use-node-drag.ts`): the node pressed, or all the selected
  when it is one of them. `engine.setNodePositions` on every move; `onNodesMove` once, on drop.
  Several start to move 4 px from the press, one alone at once
  ([Selection](#selection)).
- **A drag on the empty canvas** pans with _Move_ and draws a selection box with _Select_, the two
  buttons of the toolbar (`ui/canvas-drag-toggle.tsx`, the setting `dragLock`: true is _Move_). With
  Shift it draws a box in both, with Space it pans in both.
- **Selection box** (`canvas/use-selection-box.ts`): selects the nodes it touches, by the engine's
  rectangles. With Shift they join those selected before it; without, they alone are selected. The
  frame's place and size are written to the DOM, and a cover over the page keeps the cursor, so no node
  reacts to the pointer meanwhile.
- **A frame's title bar and edges** ([Frames](#frames), `frames/use-frame-gestures.ts`): the bar moves it
  with what is in it, an edge or a corner resizes it.
- **Pan**: `engine.setViewport`.
- **The cursor** says what a drag would do: a hand where it pans, a crosshair where it draws a box.
  The canvas has it from two attributes, `data-node-canvas-drag` and `data-shift-held`; the second is
  written at the key (`canvas/use-shift-mark.ts`), so Shift draws no node again. Nodes, wires and what
  floats over the canvas keep their own.
- **Wheel zoom**: native non-passive listener (so it can `preventDefault`), factor proportional to
  `deltaY` (~10% per mouse wheel notch, smooth on trackpads), `engine.zoomAt` keeps the point
  under the cursor fixed and stops at 100% when crossing it.
- **The wheel rule** (`canvas/wheel-rule.ts`): what's under the pointer scrolls when
  it can, else the canvas zooms. One rule in the canvas, not a handler per element:
  - **The walk:** from the event's target up to the container, the first element that can scroll in
    the wheel's direction (`overflow` auto, scroll or overlay on that axis, not already at that end)
    gets the wheel: no `preventDefault`, no zoom, the browser scrolls it (an Input node's textarea,
    any scrolling list in a node). `deltaY` on the y axis, `deltaX` (a horizontal wheel,
    Shift+wheel) on the x axis.
  - **Ctrl+wheel always zooms**, a trackpad's pinch too (it arrives with `ctrlKey`), and on a Mac
    Cmd+wheel (`canvas.zoom` in `shortcuts.ts`), even over a scroller.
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
  (15 px). Dragging from a connected receiver picks up its existing line. An _empty_ receiver drags
  too: the wire is drawn backwards from it, and its drop can pick what feeds it. The
  hovered receiver is reported by its `portKey` (`onHoveredPortChange`). On release,
  `onConnectionDrop` says where it ended, unless it ended back on the receiver it was picked up
  from — or unless `onDropOnEmpty` is given and the release was on empty canvas
  after a real move clear of every node (see [Junctions and
  drop-to-add](#junctions-and-drop-to-add)).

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
7. Don't give a node's content `box-sizing: inherit`, or any other `inherit` of a property that isn't
   inherited by itself, on `*`: the browser then works out the style of the whole content each time
   the node moves. `nodes.module.scss` takes the baseline's away.
8. Start pointer interactions with `startPointerSession` and `preventDefault` the mousedown that
   starts them.
9. Import nothing from a tool: the library takes what it needs through props, callbacks and type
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
  containerRef={containerRef}
  onSpacePressedChange={...} onConnectionStateChange={...} onHoveredPortChange={...}
  selection={selection} sheetKey={sheetId}
  onNodesToFront={...} onNodesMove={...} onConnectionDrop={...}
>
  <MyMinimap containerRef={containerRef} />
</NodeCanvas>
```

| Prop                         | Meaning                                                                                                                                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nodes`, `edges`             | The shown sheet's nodes (`CanvasNode`: `id`, `x`, `y`, plus the tool's data) and edges                                                                                                                                                                        |
| `renderNode(node, handlers)` | The node's component. `handlers` (`onDragStart` for the header, `onConnectionMouseDown` for `BaseNode`) are stable, so a memoized node re-renders only when its own props change                                                                              |
| `edgeColor(edge)`            | A line's colour (Words: red when its receiver is invalid)                                                                                                                                                                                                     |
| `edgeLabel(edge)`            | Optional: something at a line's middle, or `null` (BitsMixer's `UTF-8` chip). Above the lines, below the nodes; the engine places it (`attachEdgeLabel`) whenever it writes the line, at the curve's middle (`getCurveMidpoint`), and it centres itself there |
| `background`                 | The canvas's background colour                                                                                                                                                                                                                                |
| `renderScale`                | The scale the nodes' canvases render at: the settled zoom                                                                                                                                                                                                     |
| `spacePressed`, `dragLock`   | Space is held (dragging anywhere pans); dragging the empty canvas pans, or draws a selection box when it's false                                                                                                                                              |
| `connectionState`            | The connection being dragged; the line it was picked up from is hidden meanwhile                                                                                                                                                                              |
| `selection`                  | The tool's selection (`CanvasSelection`: `selected`, `set`, and `settled`, once at a box's end)                                                                                                                                                               |
| `frames`                     | The tool's frames (`CanvasFrames`, [Frames](#frames)), a stable object. Absent: a canvas without frames                                                                                                                                                       |
| `sheetKey`                   | Another value when another sheet is shown: node ids can repeat from sheet to sheet                                                                                                                                                                            |
| `containerRef`               | The container element for the tool (its minimap)                                                                                                                                                                                                              |
| `children`                   | Overlays inside the container, outside the world layer                                                                                                                                                                                                        |

| Callback                                   | Called when                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `onSpacePressedChange(pressed)`            | Space goes down (on every key repeat) or up, outside text fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `onConnectionStateChange(state)`           | A connection drag starts (`state`) or ends (`null`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `onHoveredPortChange(portKey)`             | The receiver a dragged connection hovers changes (`null`: none)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `onNodesToFront(ids)`                      | A drag of these nodes starts, or one of several selected is clicked: they come to the front, in the order they had                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `onNodesMove(moves)`                       | The dragged nodes are dropped: `{ id, x, y }` of each one's new top-left corner. One change of the document                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `onNodeDragRefused()`                      | Given while the sheet is read-only: called when a drag starts, and nothing moves                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `onConnectionDrop({ from, to, pickedUp })` | A dragged connection is released: `to` is the receiver under it (`null` on empty canvas), `pickedUp` the receiver it was dragged off (`null` for a new one). The tool connects when its validity allows, and drops a picked-up line it didn't reconnect                                                                                                                                                                                                                                                                              |
| `onDropOnEmpty({ port, world, client })`   | A **new** connection drag released on empty canvas, clear of every port and node, after a real move. `port` is the port it started from (an output, or an empty input drawn backwards), `world`/`client` the release point. When it's given, the tool owns that release (`onConnectionDrop` isn't called): it opens its [drop-to-add](#junctions-and-drop-to-add) popover. A release that **picked up** a standing wire is not this gesture (`canvas/drop-to-add.ts`): it goes to `onConnectionDrop` with `to: null` and disconnects |
| `onEdgeMake(edge, world, client)`          | A wire's line was double-clicked, or Alt-clicked: the tool makes its junction there. Absent: the gesture does nothing                                                                                                                                                                                                                                                                                                                                                                                                                |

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

The engine also gives `resetViewport()`, `fitToContent()`, `getContentBounds()` (the nodes and the
frames, or some of the nodes), `getNodeRect(id)`, `getNodeRects()`, `getFrameRects()`,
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
- `HeaderMark` (`header-mark.tsx`) is the box of what stands before a title, centred on the title's
  text whatever is in it, and `HeaderIcon` a small icon in one: both tools' monitors, Words' Number
  Link, BitsMixer's chain marks. It keeps its size; a narrow node cuts the title after it.
- **The library's colours** are the theme's `nodeCanvas` section (`src-shared/config/theme/colors.json`):
  `nodeCanvas.connections.*` (the dots: transmitter, receiver, mapper, invalid, active, hover,
  label), and `nodeCanvas.nodes.*` and `nodeCanvas.lines.normal` (the unknown node's frame). A tool
  keeps its own colours in its section. Words' nodes have BitsMixer's category colours where the
  two mean the same, by the theme's path, so there's one value to change
  ([Colours](../sheets/calculator/NODE_KINDS.md#colours)). The library's
  and the controls' texts are `controls.*` (`src-app/i18n/languages/en/controls.ts`); its console
  messages start "Node canvas export:".
- `NodeProps<N>` is what a sheet passes a node component: the node, the canvas's handlers and
  state (hovered and active port, invalid ports, Space), and the header's actions.
- `UnknownNode` is the frame of a node whose kind the tool doesn't know: its `kindName` in the
  header, `text` in the body, no ports, movable and deletable. Its menu is the tool's: `onMore` from the
  More button, `onHeaderContextMenu` from a right-click where the tool's other nodes have one.

### The graph

`src-shared/typescript/domain/edges.ts` is plain TypeScript (no React, no store). Edges are document data
(`{ from: PortRef, to: PortRef }`, a transmitter port to a receiver port); a receiver has at most
one edge, so the receiver `PortRef` identifies its edge. Only a node that a later build wrote can
have several into one port, from its document: `edgeKeyOf(edges, edge)` is an edge's own key, the
port's for the first one. Every operation returns a new array, or
the same array when nothing changes, and never mutates:

| Function                               | Does                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `connect(edges, from, to)`             | adds the edge, replacing the receiver's existing edge                           |
| `disconnectReceiver(edges, to, from?)` | removes the edge of a receiver; with `from`, only the one that comes from there |
| `disconnectTransmitter(edges, from)`   | removes every edge from a transmitter port                                      |
| `removeNode(edges, nodeId)`            | removes every edge of a node, on both ends                                      |
| `removePorts(edges, nodeId, keepPort)` | removes the edges of the node's ports that `keepPort` rejects                   |
| `wouldCreateLoop(edges, from, to)`     | whether the connection would close a loop (including a node feeding itself)     |
| `getNodeLoops(edges)`                  | the loops of a graph                                                            |
| `topologicalOrder(nodeIds, edges)`     | an evaluation order; edges inside a loop are ignored                            |

Indexes: `indexEdges(edges)` gives `byReceiver` (by `portKey(to)`), `byNode` (every edge of a
node) and `downstream`. They are built once per edge list (cached by identity); `edgesByReceiver`,
`edgesByNode`, `edgeTo`, `sourceOf` and `nodeEdges` read them. `domain/edges.test.ts` covers each
operation.

`portKey({ node, port })` is the one string key of a port, for maps, sets, the hovered port,
invalid ports and React keys. Keys are never parsed back: code that needs the node or the port
keeps the `PortRef`. How Words keeps its invariants through these functions is in
[Graph and Values](../sheets/calculator/GRAPH.md#graph-module).

### Kinds

The shape of a kind is generic over what one tool's kinds are made of. Its model (creation, ports,
values, validity) is `domain/node-models.ts` in `src-shared/typescript/`, as a tool's rules run without
a page; `kinds/types.ts` adds the view. A tool fills in `NodeModelTypes` once, the first four below, and
`NodeViewTypes` over it:

| Member            | Words (`WordsNodeModels`, `tools/words/node-types/model-types.ts`; `WordsNodeKinds`, `calculator/node-types/types.ts`) |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `node`            | `CalculatorNode`                                                                                                       |
| `value`           | `ComputedValue`: a word (`value`, `bits`, `signed`, a float format tag), or `null`                                     |
| `computeContext`  | the number sheets Number Links read                                                                                    |
| `validityContext` | nodes, edges, port values, bit resolutions, referenced sheets                                                          |
| `colorToken`      | `NodeColorToken` (`tools/words/node-types/node-colors.ts`), what the node does, with its colour in the theme           |
| `paletteGroup`    | `PaletteGroup`, the operations sidebar's groups                                                                        |
| `paletteItem`     | `numberSheet` (a Number Link entry asks for a sheet first) and `mark` (an icon in place of the row's colour bar)       |

and uses `NodeKindModel<T, K, N, O>` (create, ports, compute, value, detail, invalid ports),
`NodeKindDefinition<T, K, N, O>` (the model plus `view` and `copyText`),
`KindNodeProps<T>` (a kind component's props), `NodeKindView<T, N>`, `PaletteItem<T, O>` and
`MoreMenuProps`. Function members are methods, so a definition typed with its own node fits the
registry's generic one. The registry itself (which kinds exist, `kindOf`, `definitionOf`) and the
evaluator are the tool's.

`kinds/palette.ts` lists what can be created: `paletteEntriesOf({ model, items, colorToken, minSize },
extra)` gives a kind's entries, with the tool's own fields from `extra`. Every item has a
`descriptionKey`, the words of its row's hover. It needs no components, so a tool's list can be read
outside the app (Words' documentation is made from it). The tool puts them in its groups and
hands them to [the operations sidebar](#the-operations-sidebar). An entry's `key` is its kind, with
the item's `variant` after a dot (`operation.add`); the user's pins are kept by it, so it never
changes.

### The operations sidebar

The panel at a sheet's left that lists what can be added to it: groups of entries with a search box
on top (`picker/ops-sidebar.tsx`). BitsMixer ([The picker](../bitsmixer/UI.md#the-picker)) and
Words' calculator ([Palette](../sheets/calculator/NODE_KINDS.md#palette)) both use it. It
takes data and callbacks and reads no tool's store.

**What it does**, the same for every tool:

- a click on a row (or Enter, or Space on a focused one) adds the entry; a drag shows a ghost and
  adds it where it's let go over the canvas, and nowhere else;
- the search: every word must be in an entry's title, id or aliases, else in its description; Enter
  adds the first match (`sidebar-search.ts`, tested);
- the groups fold by their titles, and the search ignores the folding; a group without entries
  isn't shown;
- any entry is pinned by its row's pin or by **P**; the pinned ones are a group at the top while the
  search is empty;
- the right edge is a splitter, 200 to 420 px wide, 232 by default; closed, it takes no width;
- Up and Down move through the titles and the rows.

**What a tool gives it** (`OpsSidebarProps`):

| Prop                    | What                                                                                                                                                                                                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entries`               | Every entry, in its group's order: `key`, `title`, `aliases`, `searchId` (a name it's found by as it is, or empty), `description` (also the row's hover), `group`, `color`, and optionally `note` (a line under the title) and `dividerBefore` (a thin line before it in its group) |
| `groups`                | The groups in their order: `key`, `name`, and a `hint` for the title's hover                                                                                                                                                                                                        |
| `settings`, `onSetting` | The width, open, the folded groups and the pins (`OpsSidebarSettings`): the tool keeps them in its own settings, with `defaultOpsSidebarSettings` and `readOpsSidebarSettings`                                                                                                      |
| `searchAsk`             | A count of the toolbar's asks for the search: each new one focuses the search box                                                                                                                                                                                                   |
| `onAdd(entry, row)`     | An entry clicked or chosen by the keys; `row` anchors what the tool opens beside it                                                                                                                                                                                                 |
| `onDrop(entry, at)`     | An entry let go on the canvas, at `at.world` on the sheet and `at.client` in the window                                                                                                                                                                                             |
| `arrange`               | Optional: the tool's say on the groups shown (BitsMixer splits its chains in two parts)                                                                                                                                                                                             |
| `slots`                 | Optional: the tool's own parts of a row or a group: `mark`, `title`, `trail`, `end`, `rowProps`, `before`, `groupTools`, `groupEmpty` (`ops-sidebar-parts.tsx` says what each is)                                                                                                   |

**A row's ports** are `PortMarks` (`picker/port-marks.tsx`) in its `trail`: the inputs, an arrow, the
outputs, each a `PortMarkSpec` (`side`, `glyph`, `stacked`, `hover`) drawn by the canvas's own
`PortShape` at full strength. The gap between them is `--port-marks-gap`. Both tools use it. An icon in
place of the colour bar (`mark`) takes the bar's room with `rowIconClass()`, so the titles stay
aligned.

`entries` and `groups` are kept between renders (`useMemo`). The tool mounts the sidebar beside the
canvas, inside the engine's provider, through a component that takes no props of the sheet, so a
node drag, a pan or a zoom renders no row.

**The toolbar's part** is `OpsSidebarToggles` (the panel's toggle and Search), which a tool passes
as the view controls' `start`. The sheet's toolbar is a `ViewBar` with `ViewControls`: one
row at any width, what doesn't fit in its "⋯" menu.

Tests: `ops-sidebar.test.tsx` (a made-up tool, every slot), `sidebar-search.test.ts`,
`ops-sidebar-settings.test.ts`.

### The monitor sidebar

The panel at a sheet's right that shows one of its monitors at reading size, in tabs
(`monitor-sidebar/`). BitsMixer ([The monitor sidebar](../bitsmixer/UI.md#the-monitor-sidebar)) and
the Words calculator ([In the monitor sidebar](../sheets/calculator/nodes/MONITOR.md#in-the-monitor-sidebar))
use it. It takes data and callbacks and reads no tool's store.

**What it does**, the same for every tool:

- **The panel.** `ui/side-panel/` (`SidePanel`): nothing when closed (no width; the
  toolbar's last button, `MonitorSidebarToggle`, opens it), the panel when open, the operations
  sidebar's look mirrored, with a splitter on its left edge (drag, Left and Right by 16 px, Home and End, a
  double-click back to 480 px). It starts closed. Its
  preferred width (280 to 1,200 px, 480 by default) and whether it's open are this device's,
  in the tool's settings (`MonitorSidebarSettings`). It is never drawn wider than the row leaves after the operations
  sidebar and 240 px of canvas; the preferred width comes back when the room does. A keyboard open (the
  toolbar's toggle) moves focus into the panel (the active tab, `SidePanel`'s `focusAsk`).
- **The bars in the panel** keep their actions at any width (`bar-fit.ts`):
  the information before them (the size, a count, the offset under the pointer) shrinks, cut with
  "…" and with its hover text, down to 56 px, then hides whole, the last first (each bar puts its
  most useful first); the actions and a list's stepper never shrink. No view in the panel scrolls
  sideways: each fits the panel's width.
- **The canvas beside it.** A change of the canvas's width (the panel opened, closed or
  resized, the window resized) keeps the zoom and the world point at the canvas's centre. Center
  & Fit and the minimap use the canvas that's left. (`canvas/keep-centre.ts`).
- **Tabs.** `ui/tab-strip/` (`TabStrip`), the tabs of the sheet shown, kept by
  `sidebar-store.ts` over the pure `tab-model.ts`:
  - the active tab has rounded top corners and shares its background with the monitor bar.
    Inactive tabs use quieter text and a soft hover fill;
  - selecting exactly one monitor activates its tab, or replaces the one **temporary** tab (its
    title in italics, always the last) with it. No selection, several, or a node that isn't a
    monitor leaves the tabs as they are. With the panel closed a selection still chooses the tab, but doesn't open the panel;
  - **the lock on the view shown** (`data-monitor-sidebar-lock`, the strip's last control, there while the
    place has a tab: `LuLockOpen`, and `LuLock` on a filled button when locked). A locked place ignores
    selections and keeps its tab. The lock is the place's, not a tab's, and each sheet has its own:
    - it holds the tab shown, whichever that is. A tab asked for by name (a click on it, its keys,
      an item of the tool's) is shown, and the lock holds that one from then on;
      closing the tab shown moves the lock to its neighbour;
    - the temporary tab is pinned when the lock takes it, as nothing would replace it any more;
    - unlocking changes nothing by itself: the next selection does. With no tab left there's no lock;
  - **pinning** (a double-click on the temporary tab, the tab's pin, the tab's menu)
    keeps the tab; pinned tabs stay in pin order. **Unpin** makes a pinned tab the temporary one;
  - **closing** (its × when not pinned, a middle click, Delete, its menu) activates the tab to its
    right, else the one to its left; with none the panel says "Select a monitor to show it here.";
  - a deleted monitor's tab closes (an undo brings the monitor back, not its tab). A monitor
    whose input is unwired keeps its tab, which says "Connect an input.";
  - the tab's menu: Pin or Unpin, Close tab, **Reveal monitor on canvas** (pans only as far as
    needed to bring the monitor in with a margin, selects it and focuses its header). Switching
    tabs never moves the canvas. The tool's own items come after these;
  - each tab shows the monitor's header icon and title, then the status the tool gives it;
  - tabs of one title have a quiet description after it: the title of the node
    the monitor's input comes from, and when that is the same too, the output's name after it
    (`tab-descriptions.ts`). It's in the tab's name and its hover text;
  - a tab's title is cut with "…" when there's no room; its hover text (after the hover delay, and
    on its keyboard focus) is its title, description and note, at most 300 characters, shown only
    while one of them is cut and never over the tab's pin, close button or status icon (they have
    their own);
  - the strip scrolls sideways when the tabs don't fit: the wheel scrolls it too, and the active
    tab is brought into view. Its scrollbar is a thin overlay (`FlexyScrollbar`, horizontal, 4 px)
    over the tabs' bottom edge, taking no height, shown while the pointer is over the strip and for
    a moment after it scrolls. It follows the tabs as they come, go or change width (a new tab
    overflows the strip at once). Its track lets the pointer through to the tabs, and its thumb
    can be dragged while shown (`FlexyScrollbar`'s `overlay`).
    The bar's parent is marked by an attribute (`data-flexy-scroll-container`: the track's place,
    and its hover shows the bar), not a class, which the parent's own render would rewrite;
  - a tab not pinned has a pin and a close button, shown on hover and on the active tab; a pinned
    tab has a pin in place of its close button, always shown, that unpins it (it closes from its
    menu, a middle click or Delete);
  - keys: Left and Right, Home and End move focus; Enter or Space activates; Delete closes;
    Shift+F10 or the menu key opens the tab's menu; Tab moves into the body. The menus are the
    shared menu's (`ui/menu/`): opened from the keys, the first enabled item has the focus (the
    menu itself when none is); Up and Down (wrapping), Home and End move over the enabled items;
    Enter or Space activates; Right opens a submenu and Left closes it; Escape closes the menu
    (only it, never the page's own Escape) and Tab closes it from an item, the focus back on what
    opened it. Opened by the pointer, the focus stays where it was and Escape still closes; Down or
    Up then moves the focus to its first or last enabled item, and the keys go on from there. Items
    have the menu roles (`menuitem`, `menuitemcheckbox` with `aria-checked`, `aria-haspopup` on a
    submenu's item).
  - a menu's own content (a surface: the tree builder's row menu, the node status, the port
    legend, a wire's converter chip, Repeat, the chain's properties): a control that focuses
    itself keeps the focus (the menu takes it only when none is in it); Tab and Shift+Tab move
    through its controls as in the page and close the menu from the last (Shift+Tab: the first);
    from the menu itself, or a panel of it holding the focus, Tab enters its first control. The
    tree builder's row menu moves through its buttons with Up and Down too;
  - a row of choices in a menu with items (`role="menuitemradio"`, a frame's colours): one stop of Up and
    Down, at the chosen one; Left and Right move in it, wrapping, and Enter or Space picks. Disabled, it is
    passed over;
  - submenus: one open at each level. Opened by the pointer, one closes when the pointer leaves its
    item; opened by the keys, it stays until Left, Escape or a press elsewhere in the menu. One
    item looks chosen at a time, the latest input's: under the keys the focused one, under the
    pointer the one it is over (the focus, when it's in the menu, follows the pointer to it, so
    the arrows go on from there). A menu opened by the keys starts in the keys' mode, so an item
    under a resting pointer doesn't look chosen too. Tab counts only the stops the browser's Tab
    reaches (a negative tabindex, as a segmented control's unselected options, isn't one);
  - a submenu stays inside the window (`ui/menu/submenu-place.ts`): it opens to the item's left
    when it would pass the right edge, moves up when it would pass the bottom, and scrolls inside
    itself when taller than the window; the page never scrolls for it. It is placed when it opens
    and again while it's open when the window resizes or its own size changes. The root menus are
    Poppers, flipped and kept in the window already.
- **What's kept.** The pinned tabs of each sheet are this device's: restored when the sheet is shown
  again after a restart, the first active, no temporary tab. A lock is kept with the pin of the tab it
  holds: that tab is active then, and locked. What the reader asks for while the pins are read stays; a
  selection made meanwhile gives way to a kept lock. Unpinning another tab leaves the locked one shown.
  A locked tab that was unpinned isn't kept, nor is its lock. The active and temporary tabs are the
  session's, as are the pins of a document without a place to keep them (`scope()` is null), until it
  has one.

**What a tool gives it** (`MonitorSidebarParts`, `MonitorSidebarPanel`):

| Prop                                              | What                                                                                                                                                                                                                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tabs`                                            | Its `SidebarTabs`, made over a `PinsBackend`: the document's identity on the host (`scope`), and a sheet's pins read and written there. A pin is stored as an entry (`domain/pin-entry.ts`: the id, the tab's own mode, the lock)                                   |
| `tabOf(id)`, `sourceOf(id)`                       | A tab's title, icon and status; the node and output its input comes from, for tabs of one title                                                                                                                                                                     |
| `view(id, keys)`                                  | The active tab's view, in a `MonitorViewBox`: measured, its bar fitted, "Connect an input." while nothing is wired. The bar is the element around `data-monitor-tools`. `keys.view` is what the view keeps its reading position under, `keys.tab` a mode of its own |
| `colors`, `empty`                                 | The body's and the open tab's colours; the words shown with no tab                                                                                                                                                                                                  |
| `onReveal(id)`                                    | _Reveal monitor on canvas_: `createReveal(select).onCanvas(engine, id)` (`reveal.ts`)                                                                                                                                                                               |
| `menuItems(id, close)`                            | Optional: the tool's own items at the end of a tab's menu                                                                                                                                                                                                           |
| `onOpenTabs(isOpen)`                              | Optional: the tabs open changed, so what the tool kept for a closed one can go                                                                                                                                                                                      |
| `settings`, `onWidthChange`, `beside`, `focusAsk` | The width and open, which the tool keeps with `readMonitorSidebarSettings`; the operations sidebar's width; a count of the toggle's asks for the focus                                                                                                              |

The tool says what a selection is: it calls `tabs.follow(id)` when the reader selects exactly one
monitor, `tabs.show(sheet, live)` when a sheet is shown and `tabs.setLive(live)` when its monitors
change. `createSelectionEvent` (`canvas/selection.ts`) gives a tool's store that event: a click or a box
let go, and never a selection that an undo or a load made. The bar over a view takes its look from
`_monitor-bar.scss`, so the tools' bars are alike.

**The keys pressed in it** are the sidebar's. The canvas's are heard on the window, so a tool whose sheet
would take them passes `useSidebarKeys(dataName)` as `before` of `useSelectionKeys`: it holds while the
focus is in the panel, and when a press in the panel left it nowhere.

A tool can have several places over one sheet, each a `SidebarTabs` of its own;
`MonitorSidebarColumn` is the sidebar without the panel, for its window (below). What draws in it uses
the window its element is in (`ui/owner-window/`), never the global one: a lint rule checks this folder.

Tests: `monitor-sidebar.test.tsx` (a made-up tool), `tab-descriptions.test.ts`, BitsMixer's model test
of the tabs, both tools' of the lock (`view-lock-model-test-utils.ts`), and the Words calculator's
sidebar on its own page.

#### The sidebar's window

On the web, in the installed PWA and in the desktop app a tool's sidebar can also be in a window of
its own, for a second screen. VS Code doesn't have it (`hasSidebarWindow`). **Each tool has its own**,
and both can be open at once: each has its place, tabs, pins and lock, and nothing done with one
reaches the other. Its title names the tool, "‹document name› · BitsMixer sidebar" or "‹document
name› · Words sidebar", so the two aren't taken for each other. The window holds the strip and the
active tab's view at its full size. The panel stays as it is, open or closed.

- **Opening.** An icon button in the sheet's toolbar, before the sidebar's toggle
  (`SidebarWindowControls`), there whether the panel is open or closed: **Open the monitor sidebar in a
  window**, or **Show the sidebar’s window** while it's open, which brings it to the front and never
  closes it. A monitor's menu and its tab's have **Open in a window**, or **Show in the window**, which
  shows that monitor there (`useSidebarWindowItem`). A browser opens a window only in a click's own
  handler, so it's opened there, before anything else; one the browser blocks is said in a notice. A
  window with no tab of its own yet starts on the panel's active monitor.
- **Its page** is `src-app/public/sidebar-window.html`, for every tool, a static page with no script of
  the app: the main page draws into it ([Drawn in another window](../bitsmixer/UI.md#drawn-in-another-window)).
  It says it's ready at each load, and the sidebar is drawn then. So F5 in the window draws it again,
  its tabs as they were. With no main page to answer, it closes itself, or goes to the app when it
  can't. A window whose page hasn't come in 10 seconds is closed. It's precached with the app, so the
  window opens offline.
- **Which tool's** is in the address's fragment, for the desktop host, which allows one window a tool:
  none is BitsMixer's, `#words` is Words'. The browser tells them apart by the window's name (`name`):
  with one name the second `window.open` would take the first one's window.
- **Its own tabs.** The window's tabs are a second `SidebarTabs` over the same sheet: its pins, its
  temporary tab and its active tab are its own. The monitors are the same nodes, so an edit in one
  place shows in the other. Its pins are kept on this device beside the panel's, and come back when it
  opens again. Both follow the sheet and the document shown.
- **What follows the canvas.** A selection goes to each place that isn't locked (`followingTabs`): the
  panel, and the window while it's open. So a monitor locked in one stays there while the other shows
  each monitor selected. The window isn't brought to the front for it.
- **Keys.** Undo and redo in the window are the sheet's, as in the page: a field keeps its own undo,
  and typing in one is one step. They're the window's own (`installWindow`,
  `src-app/features/history/history-controls.ts`), there while it's open, so they work whatever the page
  shows; the page's are there only while it shows the tool. On the desktop Ctrl+S saves from it too,
  while the page shows its tool (`use-save-key.ts`); elsewhere the key does nothing, so no browser saves
  the window's page. The app's other shortcuts aren't the window's.
- **What the tool's effects do.** While the page shows the settings or another tool, a tool is hidden
  and its effects are off (React's `Activity`). What the window needs from one belongs to the window
  (`needs`) or to the app, never to the tool's view.
- **_Reveal monitor on canvas_** goes to the tool first when the page shows something else, and pans
  once the canvas is drawn at its size (`reveal.fromWindow`).
- **Closing.** By its own close button, or with the main page (closed or reloaded). It stays open, and
  live, while the page shows the settings or another tool: it's drawn above the routes
  (`AppWindows`, `ui/window-portal/app-windows.tsx`).
- **Its place** is this device's, in the tool's settings (`MonitorSidebarSettings.windowPlace`), kept
  when the reader moves or resizes it: the whole window, its frame included, on the screens' pixels. A
  page's own zoom changes its content's size and never these. The first time it opens beside the main
  window, 536 by 833 px (a content of 520 by 760 at 100 %), and 32 px aside from that place while
  another tool's window is open (`stepAside`). A saved place is checked by the desktop's
  rules (`ui/window-portal/window-place.ts`): it fits its screen, and one whose title bar can't be
  reached is centred.
  - A page knows only its own screen. For a place on another one the browser asks for the Window
    Management permission, in the click that opens the window; allowed, the window moves there. Refused,
    unsupported or failed, it opens beside the main window, the saved place is kept, and the browser
    isn't asked again while the page is open. Nothing is asked for any other place.
  - The page places the window in about a tenth of a second, and for at most one: it asks again for
    a size or a place the browser got wrong, and stops once the window stands there. Nothing until
    then is kept as the reader's move; any change after it is the reader's.
  - On a screen scaled by a fraction (175 %) a size comes out a pixel or two off the one asked for.
    What the reader didn't change is kept as it was asked for, so the window never drifts.
- **In the desktop app** the host makes the window ([The sidebar's window](../HOST.md#the-sidebars-window)),
  a native one. Its place is the host's: the page doesn't place it, look where it is or ask for a
  permission, and `windowPlace` isn't used. _Show the sidebar's window_ also restores it when it's
  minimized (`raiseSidebarWindow`). A window open at the quit, or when the page loads again, opens
  again once its own tool is shown, with its pinned tabs and without taking the focus (`prepare`). On
  macOS the Edit menu's Undo and Redo follow the window in front (`keepHistoryMenu`,
  `src-app/features/history/history-menu.ts`): the field's own in a field, else those of the window's
  tool.

**What a tool gives it:**

| Where                                           | What                                                                                                                                                                                                             |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createSidebarWindow`                           | The tool, a state of its own (`createSidebarWindowState`), the browser's name of the window, the panel's tabs and the window's, where its place is kept, and optionally what happens when it closes (`onClosed`) |
| `useSidebarWindowHost`                          | Called in the sheet: the name of its content among the app's windows, and what draws it with the sheet's canvas                                                                                                  |
| `SidebarWindowView`                             | The title, and `needs`: what has to run while the window is open, whatever the page shows (the tabs in step, undo)                                                                                               |
| `SidebarWindowControls`, `useSidebarWindowItem` | The toolbar's button around the sidebar's toggle, and the item of the menus                                                                                                                                      |
| `isWindowOf(state)`                             | The file toolbar's question whether a window is the tool's, for Ctrl+S                                                                                                                                           |

The open window itself is never a React prop: a development build reads through the props that
changed, and throws at a window that is closed.

Tests: `sidebar-window.test.tsx` and `sidebar-window-desktop.test.tsx` (two made-up tools at once),
`ui/window-portal/window-place.test.ts` and `window-screens.test.ts`; each tool's own, with VS Code
without it: BitsMixer's `sidebar/sidebar-window*.test.tsx`, Words' `monitor-sidebar/sidebar-window*.test.tsx`.

### The ports' legend

`PortLegend` (`ui/port-legend.tsx`) is the small `?` at the end of a sheet's toolbar and the panel it
opens: what the shapes mean, a free port against a wired one, the sides' colours, and an invalid
port. The frame, the last three parts and their texts (`ui.ports.legend`) are shared; a tool gives
the rows of its own shapes (`LegendRow`, `LegendShape`, `LegendStrip`, `LegendNote`,
`LegendState`) and the two grounds they're drawn on, so only what a tool has is listed: BitsMixer's
types, lists and converter chip, Words' number, one bit and mapper link. The panel ends with a link
to the tool's documentation, not in VS Code.

### Placing new nodes

`findFreePosition(size, existing, visibleArea)` (`src-shared/typescript/domain/placement.ts`, pure, with its test)
finds a spot for a node created by a click (one dragged from the sidebar goes where it is dropped),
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

`findFreeNear(size, existing, preferred, { within })` finds the free spot nearest
a given one, in the same rings in every direction: for a node put beside others (BitsMixer's Parse
JSON inserted before a Tree view). Spots inside `within` (the visible area) come first; when none
is free, any spot.

### The minimap

`NodeCanvasMinimap` (200 × 150 px, the canvas's bottom-right corner) draws every frame and node and the
visible area; a click centres the view there, dragging the area pans. It takes
`nodes: MinimapNodes<N>` (keep it stable: module level or memoized): `getNodes()`,
`subscribeNodes(listener)` (call it when the shown nodes change), `nodeSize(node)` (before it is
measured), `nodeColor(node)` (`#rrggbb`) and, for a tool with frames, `frames`. It redraws once per frame at most, on node, frame list, viewport,
layout and container size changes; a selection alone isn't one.

### Export

`export/` turns the shown sheet's DOM into an `ExportScene` (`measureScene(engine, nodeIds)`, the
only part that reads the DOM), the scene into SVG (`renderSvg`, pure), and the SVG into PNG
(`rasterizeSvg`); both are signed in their metadata, and `saveExportFile` saves per host.
`saveSheetExport(sheet, format, scale, files?)` does it all for an `ExportedSheet`: the tool, its
engine, the ids of its nodes, the sheet's name, and `clearPointer`, which clears the hover and the
dragged connection. `ExportMenu` (`ui/`) is the menu in the view bar: it shows the export at work and
says in the snackbar what failed or came out smaller; the tool keeps the PNG scale.

`exportSheet` makes the same without a file. With `part`, `nodeIds` are some of the sheet's nodes, and
only the wires between them are drawn. A `PngFit` in the scale's place gives the largest PNG within a side
and a number of bytes. `ShownCanvas` is a tool's canvas for what exports from outside of React, an
agent's server ([MCP.md](../MCP.md#a-picture-of-a-sheet)). A part has the frames whose nodes are all in it. In a window that draws no frames the nodes
are measured at once (`measureAll`).

What a node's component does for it:

- **Nothing**, for HTML and CSS the walker reads: boxes that scroll, ellipses, text areas, pictures.
  A development warning names what it can't read.
- **A canvas** registers the drawing it makes, without the pointer's marks, in the effect that draws
  it: `registerCanvasExport(canvas, draw, { box?, textRuns? })`. One that draws character by
  character sets `textRuns`, so its lines are texts one can select.
- **A control that says nothing** (a menu button, a resize corner, what shows on hover) has
  `data-export="skip"`.

The pipeline, the kinds' part, what is each tool's own and the tests are in
[Export](../sheets/calculator/EXPORT.md).

## Junctions and drop-to-add

A **junction** is a dot a wire passes through — one input, any number of wires out — and
**drop-to-add** is what a wire let go on empty canvas can become. Both are the canvas's, so every
tool's junctions look and behave the same; what a junction _means_ (its name, its rules, its
document, its engine) stays the tool's. Both tools call the junction **Reroute**
([BitsMixer's](../bitsmixer/UI.md#reroutes-and-drop-to-add),
[Words'](../sheets/calculator/nodes/REROUTE.md)); nothing here imports them.

**Geometry.** `junctionPortDefs` projects each socket's angle onto the 32 px disc. The measured
`BaseNode` body fills the disc, so the port dots, hit-test positions and wires share the same
ring points. `ConnectionPointDefinition.angle` specifies clockwise degrees from the right.
Ports without an angle face left or right according to their relative x. The engine carries
the outward angles to the wire's single cubic and points the handles along those directions.
The handle length is `min(abs(dx) × 0.5, 100)`.

**Interaction.** `JunctionDot` draws the normal sockets, a direction knob for each, and the
drag guide. Hover or selection reveals the knobs. Each drag tracks its pointer across the window so the socket and wire can follow
the snapped angle even as the handle moves. Knobs snap at 45°, or 15°
with Shift, which then adds the node to no selection. Each stops 45° from the other socket. The tool receives the angle on release.
The body still moves the node. A right-click offers _Turn a quarter_, _Reset directions_,
_Copy ID_, _Documentation_ (the tool gives its page's address) and _Delete_. The tool supplies the turn, reset and delete actions and can specify the shortcut
and delete label.

**Connection direction.** Output drags and picked-up wires seek receivers. An empty-input drag
seeks transmitters. A completed connection always reaches the tool with the transmitter as
`from` and the receiver as `to`. A tool can apply its usual validation in both directions.

**In the edge list** (`src-shared/typescript/domain/junction-edges.ts`). `splitEdgeAt(edges, edge, id)` runs a wire through a
junction and `junctionCornerAt(point)` is where that junction goes, its middle on the point.
`dissolveNodeEdges(edges, id)` removes a junction's edges by carrying the wire that entered through to
everything that left — deleting a dot never deletes a wire. A dot with nothing entering has nothing to
carry on, and its outgoing wires leave with it. Both keep the [twin sockets](#twin-sockets) a
wire has at its far ends. `sourceThroughJunctions` finds the port a wire really starts at, through any
number of junctions, and `edgesThroughJunctions` is the whole list with the junctions taken out.

**The gesture** (`canvas/node-canvas.tsx`): releasing a connection drag with no receiver hovered,
after moving more than 10 px from its start, over the canvas (`overCanvas`: not the sidebar, the
toolbar or the minimap) and not over any node (a node's element, or its header grown by the ports'
14 px reach), calls `onDropOnEmpty` instead of `onConnectionDrop` — the tool
owns the release. Which release that is, one pure rule says (`canvas/drop-to-add.ts`'s
`dropToAddRelease`): only a **new** wire — an output's, or an empty input's drawn
backwards — asks the tool; a release that had **picked up** a standing wire never opens a popover,
it goes to `onConnectionDrop` as before the popover existed (`to: null`, the tool ends the wire).
Double-clicking or Alt-clicking a wire's line calls `onEdgeMake` with the edge and the point in
world and screen coordinates; `ConnectionEdge` catches both on an invisible wide hit path beside
the drawn line, so a gesture on a thin wire needs no aim.

**Placing the chosen node** (`engine.placeNodeWithPortAt(nodeId, portId, at)`): moves the node so
one port sits exactly on a world point — the drop-to-add popover lands the _landing port_ (the one
the new wire will connect to) on the drop point. Until the node is measured the place is kept
(`alignPending`) and applied at its first measurement; a position set by hand cancels it. What a body
draws must have its size by then: a bitmap drawn in a later effect is measured at the browser's own
300 × 150, and the port ends up off the point.

`canvas/drop-place.ts` is the rest of it, for every tool: `landingSocket` (a wire drawn more down than
right lands on a top twin, one drawn backwards more up than left on a bottom one, else the side),
`heldCorner` (where the node is put until it's measured), `socketsOfDrop` (the dragged end keeps its
socket), and `placeLanding`, which puts the socket on the point and then calls the tool with the exact
place, for its own copy. So a tool's document changes twice: the node with its wire, then its place.
The socket stays on the point near the sheet's top edge too: when the node's header would be above it,
the tool pans the sheet down until it shows (`engine.revealHeader`).

**Quick add** is the same popover without a wire: the tool opens it from a right-click on empty canvas
(`onEmptyCanvas(target)`, `canvas/empty-canvas.ts`: the ground, not a node, a wire, a port, or what
floats over the canvas), with every entry.

**The popover frame** (`picker/drop-add-popover.tsx`): `DropAddPopover` opens at the screen point
given (flipping near a window edge, always inside it), a focused search the moment it opens, arrow
keys through the list, Enter to choose (with something typed the best match is picked, the pinned
entry only when it is that, and nothing when nothing is found), Escape or a click outside to cancel leaving nothing. Its
entries are `DropEntry`s the tool built: `key`, `title`, an `icon` (the tool's glyph), a `detail`
line (the landing port: `ui.dropAdd.into`, `ui.dropAdd.from`), `pinned` (offered above the rest, wherever the
search stands — both tools pin Reroute first) and `disabled` (with the reason as its detail). Each
row lays those out in one line: the title, the quiet detail right after it, and
the `icon` at the row's right in a fixed glyph column all rows share, so the column lines down the
list and the titles start at one edge. The `carrying` line under the search says what the drag
carries, in the tool's words (`ui.dropAdd.carrying`, `ui.dropAdd.wanted`). An empty list shows a quiet "Nothing fits here". The frame knows no
tool, no types and no ordering of its own.

**The search** is the popover's own, or the tool's where its entries have one (`search`: Words passes
the sidebar's, which finds `<<` and `+`). The popover's (`picker/search.ts`): `PickerEntry` (title,
aliases), `searchEntries`/`rank` (every word of the query must be present; a title that starts with
the query leads, then the earliest find), and `hasAll`/`wordsOf` under a tool's own filtering. The
popover searches with it. The operations sidebar's search
(`src-shared/typescript/utils/sidebar-search.ts`) is richer: it reads the descriptions too, and
orders the groups.

**What the tool supplies** — the whole interface between a canvas and its junctions:

| The tool's                                                             | BitsMixer's                                                                              | Words' calculator's                                                                                                            |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Entry look: wrap `JunctionDot` with its node ground                    | `features/nodes/reroute-node.tsx`                                                        | `nodes/reroute/reroute-node.tsx`                                                                                               |
| Menu actions and words: turn, reset, delete (`deleteLabel`)            | `rotateReroutes`, `setRerouteDirections`, _Delete reroute_                               | `turnReroutes`, `setRerouteDirections`, _Delete reroute_                                                                       |
| Its kind, its store rules, its angles in its state                     | `kind: 'reroute'` with `angleIn`/`angleOut`; `splitEdge` makes one in a wire             | the `reroute` kind (`tools/words/node-types/reroute/`); `splitEdge`                                                            |
| Delete dissolves (`dissolveNodeEdges`)                                 | `deleteNode` on a reroute                                                                | `removeNode` on a Reroute                                                                                                      |
| Its document shape, and what an older reader does                      | DOCUMENT.md, "The Reroute"                                                               | [Document v2](../formats/DOCUMENT_V2.md#unknown-node-kinds-d7)                                                                 |
| What passes through it                                                 | never an engine node: `engineEndOf` walks wires back through reroutes (UI.md)            | `sourceEdges`, the wires without them ([Reroute](../sheets/calculator/nodes/REROUTE.md#through-reroutes-to-the-source))        |
| Drop-to-add candidates, ordering, landing port, and what a choice does | `drop-add.tsx` + `applyDropAdd` (a failed wire restores the old one or removes the node) | `drop-add.tsx` + `addAt` in `use-drop-add.tsx` ([The popover](../sheets/calculator/NODE_KINDS.md#the-popover-on-empty-canvas)) |
| A wire of nothing: quick add                                           | `handleContextMenu`, `everyCandidate`                                                    | the same hook                                                                                                                  |

Jest: `domain/junction-edges.test.ts` (the dissolve, the split, a wire's real start, the twin sockets kept),
`geometry/ports.test.ts` (port normals, the curve's handles, the curve of two side ports as it
always was), `nodes/junction-node.test.tsx` (the dot's size, its ground press starting the move, the
menu opening on the right-click only, selection reaching the shell), `canvas/drop-to-add.test.ts`
(the release rule — new wires ask the tool, picked-up wires disconnect),
`src-app/ui/menu/menu-item.test.tsx` (the SVG tick column and its reservation, the SVG submenu
arrow), and BitsMixer's own `stores/reroute.test.ts`, `engine/graph-glue-reroute.test.ts`,
`features/document/manifest-reroute.test.ts`, `features/sheets/bitsmixer-sheet/drop-add.test.tsx`,
`apply-drop-add.test.ts`, and Words' `node-types/reroute/reroute.test.ts` and
`sheets/calculator-sheet/drop-add.test.tsx`.

## Twin sockets

A tool can give every port a **twin socket**: a second dot for the same port, an input's on the
node's top edge and an output's on its bottom edge, so a wire can leave or enter vertically while
the node keeps its layout. Both tools turn them on: BitsMixer
([UI.md](../bitsmixer/UI.md#twin-sockets)) and Words' calculator, on every kind it knows
([Graph](../sheets/calculator/GRAPH.md#sockets)).

- **Turning them on.** Pass `twinSockets: { wired, titleRef?, inset? }` to `BaseNode`. `wired` holds
  the ids of ports whose twin has a wire. `titleRef` points to the header title's text box. `inset`
  is the room of the header's buttons at each end: the sockets beside the title stay clear of it
  where they fit, so a button isn't under one (Words gives it). A node
  without `twinSockets`, such as a junction, has only its side sockets.
- **Layout.** The engine measures a twin as a port of its own under `twinPortId(port)`
  (`domain/ports.ts`; `socketOfPortId` reads one back). Both edges follow the side dots'
  top-to-bottom order. The top edge spreads inputs over the space to the left and right of the
  title, in that order, with a 4 px gap between the title and the nearest socket box. A lone
  input goes left. Outputs are evenly spaced across the bottom edge at the root's drawn,
  fractional height. Nodes without a measured title or without enough space use the same even
  spacing across the top. The twins face 270° (input) or 90° (output) and are marked `twin`.
- **The edge.** An edge says which socket each end uses with `fromTwin` / `toTwin`
  (`domain/edges.ts` `EdgeSockets`; absent, the side socket). The ports, the receiver's one edge and
  every graph rule are the port's, whichever socket. `connect(edges, from, to, sockets)` puts a wire
  on the sockets given; the same wire again with other sockets moves it, its other fields kept.
- **Showing them.** A twin is hidden unless its wire is there (`wired`), its node is hovered
  (faintly), or a dragged wire is near its node: the canvas sets `data-node-canvas-twins-near` to
  the side the drag could land on (`engine.nodeNear`, 48 px), on the node's root.
- **The hover link.** Pointing at either socket lights the other socket and its row. Mark a row
  with `data-node-canvas-port-row`. The canvas sets `data-node-canvas-port-linked` on the nearest
  marked row containing the anchor in the node body. It falls back to the anchor itself.
- **Dragging.** The hit test finds twins like any port. The tool hears the port (`portKey`) with
  `twin` (`onHoveredPortChange(key, twin)`), so its rules and refused marks are the same on both
  sockets. `ConnectionDrop` carries the `sockets` the wire was drawn from and dropped on. The tool puts
  a picked-up wire that nothing took back as the edge it was, never as a new one; `DropOnEmpty.port.twin` says the
  drag started at a twin. A picked-up wire dropped on its input's other socket is a drop on that
  input like any other; a release that never moved clear of the press keeps the wire as it is.
- **The curve rule.** `getCurvedPath` takes `twin` on an end: that end's handle runs along its
  axis, `min(|dy| × 0.5, 100)`. Every other end keeps `min(|dx| × 0.5, 100)`, so side ports and
  junction sockets draw as they do without twins.

Jest: `geometry/twin-curve.test.ts`, `domain/edge-sockets.test.ts`.

## Selection

Which nodes are selected is the tool's to keep (`selected` in its store, ids only, never saved and
never an edit). What a press and a key do to it is here, for every tool:

| Where                                                    | What                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `canvas/selection.ts`                                    | `selectOnPress(event, store)` for the sheet's `onPointerDownCapture` (a header's drag stops the mouse's event, and a control can cancel the pointer's); `takeFocus(target)`, before it; `selectionWith` and `selectionLeft`, what the store keeps after a click and after nodes went; `selectionAfterStep`, what an undo and a redo select |
| `canvas/node-surface.ts`                                 | `isSurface(element, canvas)`: the canvas's or a node's own, not a control                                                                                                                                                                                                                                                                  |
| `canvas/selection-keys.ts`                               | `useSelectionKeys({ canvas, selection })`: Delete, Escape, F2 and Alt+R. `before` and `after` are for the tool's own keys, `covered` for what is open over its sheet                                                                                                                                                                       |
| `nodes/selected-outline.ts`                              | `selectedOutline(color)`: the outline of a selected node. An outline, not a border: it changes no size                                                                                                                                                                                                                                     |
| `canvas/use-node-drag.ts`, `canvas/use-selection-box.ts` | The drag of the selected nodes, and the box                                                                                                                                                                                                                                                                                                |
| `nodes/selection-actions.tsx`                            | `SelectionAction`, one thing to do with the selected nodes: its words, its keys, and why it can't. The tool makes the list (`features/nodes/selection-actions.ts` in BitsMixer, `nodes/base/selection-actions.ts` in Words); `nodeSelectionItems` makes the menus' block of it                                                             |
| `ui/selection-bar.tsx`                                   | `SelectionBar`: the same list as a bar, while two or more are selected                                                                                                                                                                                                                                                                     |

**What a press on a header or a Reroute's dot does:**

| The press                                          | Released without a drag              | Dragged               |
| -------------------------------------------------- | ------------------------------------ | --------------------- |
| Plain, on a node that isn't selected               | It alone is selected, at the press   | It alone moves        |
| Plain, on one of several selected                  | It alone is selected, at the release | All the selected move |
| Shift or Ctrl (Cmd), on a node that isn't selected | It joins, at the press               | All the selected move |
| Shift or Ctrl (Cmd), on a selected node            | It leaves, at the release            | All the selected move |

- **Delete acts only when the keys are the sheet's.** The rules are in BitsMixer's
  [Keys](../bitsmixer/UI.md#a-chains-definition-opened). A control that takes Delete or Backspace
  itself keeps it by preventing the event's default, or by not being on the canvas.
- **A control in a node is told by `CONTROL`** (`canvas/node-surface.ts`): a native control, a role, a
  tab stop, or the mark `data-node-control` on an element that takes a press and has none of them.
  After a press on one, Delete leaves the nodes. `node-surface.test.ts` reads every component and
  fails for an element with a press handler that `CONTROL` doesn't find; a handler that only stops the
  event is none. In a header, a button is the node's own.
- **A press on the canvas lets go of a focus held beside it** (a sheet tab, a side panel): the canvas
  cancels the browser's own focus move, and the next Delete would close the tab.
- **Escape** during a drag puts the nodes back, selected as they were; during a box it brings back the
  selection from before the press. Nothing else that Escape closes hears it. A drag that loses the
  window's focus is dropped where it is. A node taken away meanwhile (an undo, an agent's edit) stays
  away, and the others move.
- **Every node of a selection of several has the same block in its menu**, and the bar shows those of
  its actions that have a `bar`. The ⋮ button selects its node alone, so the block for several is
  reached by a right-click. An action that can't be done is greyed with its reason.
- **_Select connected nodes_** follows the wires both ways, however far (`connectedNodes`,
  `src-shared/typescript/domain/edges.ts`).
- **The bar keeps the sheet's keys**: a press on it moves neither the focus nor the selection. It
  sits at the bottom centre, left of the minimap when there is no room beside it, with icons alone on
  a narrow canvas. It isn't there during a gesture (`engine.setBusy`), but keeps its place, so a notice
  above it stays where it is.
- The export draws no outline, box or bar: neither tool's picture shows what is selected.

## Frames

A frame is a titled, coloured rectangle behind the nodes that says what they are for. It is no node: it
has no ports, does nothing to a value, and is in a list of its own in the document
([DOCUMENT.md](../bitsmixer/DOCUMENT.md#the-manifest), [Document v2](../formats/DOCUMENT_V2.md#frames)). Both
tools have them from the same code:

| Where                                         | What                                                                                                                                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain/frames.ts` (`src-shared/typescript/`) | What a frame does on a sheet, pure: what is in it, the place it takes around nodes, _Fit_, a resize, the next id and colour, the changes of the list. The canvas, an agent's edits and `arrange_sheet` use it |
| `format/common/frames.ts` (the same)          | Reading and writing them, and the limits                                                                                                                                                                      |
| `frames/frame-layer.tsx`                      | The layer, the first in the world: under the wires and the nodes. Larger frames come first, so a smaller one lies over the one it is in                                                                       |
| `frames/use-frame-gestures.ts`                | Moving and resizing. The engine writes every move, the tool hears of it once, at the release                                                                                                                  |
| `frames/frame-store.ts`                       | `FrameActions`, what the tool's store does: each is one change of the sheet and one step of undo                                                                                                              |
| `frames/canvas-frames.ts`                     | `CanvasFrames`, what the tool gives the canvas, its minimap and the menus; _Frame_ (`frameAction`), the title's editor, and a selected frame as the sheet's keys take it                                      |
| `frames/frame-menu.tsx`                       | The menu                                                                                                                                                                                                      |

- **What is in a frame is never stored.** It is told from the places when it's needed: a node whose centre
  is in the frame, and a frame wholly in it. So a node dragged into one is in it, with nothing to keep
  right.
- **Only the title's bar and the edges take the pointer.** The rest has `pointer-events: none`: a press
  inside a frame is one on the empty canvas (a pan, a box, quick add, a dropped wire).
- **A drag of the bar** takes what is in the frame along, as it was at the drag's start. With Alt the frame
  goes alone; the key is read at every move, so it can be pressed or let go of on the way. Escape puts
  everything back, and so does the release of a frame that an undo took away meanwhile.
- **An edge or a corner** resizes the frame and never moves a node. The other edges stay, and the least is
  120 × 80.
- **A frame is selected alone**, never with nodes: selecting a node lets go of it, and the other way
  round. Delete takes the frame and leaves what is in it; F2 or a double click on the bar renames it.
- **Its title** is typed in the nodes' name editor, but a press elsewhere takes the text, as Enter does, where a
  node's name is dropped (`takesOnLeave`). Escape leaves the title as it was. One over 200 characters is refused.
- **Zoomed out**, the title's bar stays at least 14 px high on the screen and its text 11 px. It grows
  upward, out of the frame, so it covers no node. The bar and the edges can be taken hold of at every zoom.
- **The place it takes** has 24 px around the nodes, and the title's bar above them (28 px). When a frame is
  made or fitted and would cover the title's bar or an edge of a frame that holds all its nodes, that one
  grows to go around it with the same room, and so on outwards, in the same change (`grownFrames`). A drag or a
  resize by hand makes no other frame larger.
- **In its menu** the colours are one stop of Up and Down, and Left and Right move among them
  ([keys](#the-monitor-sidebar)).
- **On a sheet that can't be changed** (a built-in chain's) a drag, a double click and F2 are refused as a
  node's are, and the menu's items are greyed with the reason. _Select its nodes_ works.
- **Colours** are names in the document (`c1` to `c8`), and `nodeCanvas.colours` in
  `src-shared/config/theme/colors.json` here. A name this build doesn't know is drawn as the first one.
- **A frame counts as content** for _Center & Fit_, the minimap and the export. A node placed by the tool
  (`domain/placement.ts`) doesn't avoid one.
- Tests: `domain/frames.test.ts`; `frames/frames-test-utils.ts`, the same proof on both tools' sheets; and a
  seeded model (`frames/frames-model-test-utils.ts`) that compares each tool's store, its undo, its saved
  documents and what a drag does with a plain list. `FRAMES_MODEL_FIRST` and `FRAMES_MODEL_SEEDS` run
  others of its seeds.

## Controls

`src-app/ui/controls/` holds the crafted controls node bodies share (BitsMixer's parameter
controls start from them, `bitsmixer-nodes.md` 4.2). They are used as they are; the same ESLint
rule keeps them free of Words' code.

| Folder                | Control                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `amount-stepper/`     | `AmountStepper`: − and + around an amount, disabled while an input decides it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `colour-swatches/`    | `ColourSwatches`: a row of colours to pick one from, the current one marked (a frame's menu, a chain's card)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `borderless-select/`  | the `.select` style that blends a Joy `Select` into a node body                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `compact-number/`     | `CompactNumberInput` / `CompactNumberView`: bases, width and sign chips, the bit strip, float lines (`shared/float-text.ts`, which Words' bits sheet shares). The input's `spin` prop (off by default; the Bit Range Selector's fields): Up/Down while typed, Shift by `bigStep`, and the wheel while it has the focus, clamped and taken at once; nothing drawn                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `bits-mapper/`        | `BitsMapper`: a grid of bits to pick or show                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `bit-range-selector/` | `BitRangeSelector`: ranges of bits as offset and length                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `color-controls/`     | `ColorCircle`, `ColorSlider`, `ColorView`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `hint-tooltip/`       | `HoverHint` and `HintOverlay`: a hint shown on hover                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `segmented/`          | `Segmented`: 2 to 4 short options in one outline, in the amount stepper's look; a radio group (the arrow keys move the choice; `stepOption` is tested)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `edge-field/`         | `EdgeField`: a value typed as text, edited in place in the edge (`edge-frame/`), as the number input is: a click turns the same frame to its editor (Enter confirms, Escape cancels, a press outside confirms), the check runs as it's typed, a refused text stays red as a draft and isn't sent, the chips sit on the edge                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `bytes-field/`        | `BytesField`: a value of bytes as hex in 4-byte groups (or text, with `\xNN` for bytes that aren't text), HEX and TEXT chips and a length chip, red when a length constraint fails; edited in place (`EdgeField`). Its logic (`bytes-value.ts`: parsing, the text form, lengths) is tested                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `text-field/`         | `TextField`: a text value (a separator, a custom alphabet), edited in place (`EdgeField`), on one line or in several (its LINES chip); a one-line field refuses a line break; its length chip counts against a needed length                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `splitter/`           | `Splitter`: the handle on a pane's edge that resizes it, between `min` and `max`, for a pane beside another (`orientation: 'vertical'`, the default) or above one (`'horizontal'`), on the pane's end edge (the default) or start edge. It holds no size: its owner gives `value` and gets every new size, clamped and whole (`clampSize`). A strip 7 px wide laid over the pane's border (the pane is `position: relative`), so it moves nothing; a quiet line on hover (after 150 ms), in the focus colour while dragging or focused by the keyboard. A drag moves the edge by the pointer's travel in CSS pixels; from its first move a cover over the page keeps the cursor and takes the pointer, so nothing under it pans, hovers or selects. A double-click goes back to `defaultValue`. Focusable, `role="separator"` with `aria-valuenow`/`min`/`max`; Left and Right (Up and Down for a horizontal one) step by `step` (16), Home and End go to the limits (`sizeForKey`). When its owner shows the pane smaller than `value` (capped by the room there is), a drag or a key starts from the size shown. Used by BitsMixer's picker; the pointer doesn't focus it. Tested (`splitter.test.tsx`) |
| `number-field/`       | `NumberField`: a whole number between `min` and `max`, edited in place (`EdgeField`: its `keyStep`, `trailing` and `handleRef`), with spin buttons inside the frame's right edge (held, they repeat; disabled at their bound; out of the tab order). Up/Down step, Shift or PageUp/PageDown by ten steps, Home/End go to the bounds; the wheel steps only while the field has the focus. A typed number out of range is red with the range and isn't sent; a step is clamped. Its owner can give its own reading, showing and step (`parse`, `format`, `stepTo`), an empty value (`optional`, with a `placeholder`) and a hover (`hint`). Used by BitsMixer's Repeat popover (_Max_, and _Size limit_: hex and units, doubled and halved)                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

The controls' texts are under `controls.*` (`src-app/i18n/languages/en/controls.ts`).

## Verifying changes

The library has no screen of its own: check it through Words' calculator sheet
([Rendering and Performance](../sheets/calculator/RENDERING_AND_PERFORMANCE.md#verifying-changes)).
For an exact check, compare each line's endpoints (its `d`, mapped through the world transform)
with the screen centres of the dots (`[data-point-id]` elements); they should match within a
fraction of a pixel.

# Calculator Sheet: Rendering and Performance

How Words' calculator sheet uses the [node canvas library](../../node-canvas/README.md) and what it adds: its files, the canvas's callbacks, viewport persistence, its store and per-node rendering. Read the library's README first: **the core rule** (world coordinates are the only real data; dragging, panning and zooming never measure and never re-render React), the coordinate spaces, layers, measurement, [connection points](../../node-canvas/README.md#connection-points) ([anchored ports](../../node-canvas/README.md#anchored-ports)), interactions and canvases are there. Read both before changing anything under `features/tools/words/features/calculator/` or `features/tools/words/features/sheets/calculator-sheet/`. How connections are stored and values computed is in [Graph and Values](GRAPH.md).

## Files

Words' side (paths under `src-app/features/tools/words/`):

| File | Role |
| --- | --- |
| `features/sheets/calculator-sheet/calculator-sheet.tsx` | Mounts the engine (`NodeCanvasEngineProvider`) and `NodeCanvas`; renders the nodes; implements the canvas's callbacks; store ↔ engine viewport sync |
| `features/sheets/calculator-sheet/calculator-minimap.tsx` | `CalculatorMinimap`: the library's minimap over the shown sheet's nodes, in their kinds' colours |
| `features/sheets/calculator-sheet/utils.ts` | `getOptimalNodePosition`: the visible area and node sizes for `findFreePosition` |
| `features/calculator/nodes/base/node-header.tsx` | `NodeHeader`: the library's header, told by the calculator store whether the node's More menu is open |
| `features/calculator/nodes/unknown/unknown-node.tsx` | `UnknownNode`: the library's frame with the kind's name (`kindName`) |
| `features/calculator/node-types/` | One folder per node kind: component, colour, sidebar entries (see [Node Kinds](NODE_KINDS.md)) |
| `src-shared/typescript/tools/words/node-types/` | The same kinds' models: ports, values, validity |
| `src-shared/typescript/tools/words/edit/connection-helpers.ts` | A node's ports (`getNodeConnectionDefinitions`, from its kind), validity |
| `features/calculator/hooks/sheet-values.ts` | Document store selectors: the shown sheet, its values and invalid ports per node, Number Link sheets |

The engine, `NodeCanvas`, `NodeShell`, `BaseNode`, the dots and lines, the edge list and placement are the library's (`src-app/features/node-canvas/`, [its contents](../../node-canvas/README.md#contents)).

## The canvas's callbacks

The sheet passes `NodeCanvas` the shown sheet's nodes and edges, its interaction state from the calculator store (`spacePressed`, `connectionState`), `dragLock` from the Words settings, the settled zoom as `renderScale`, and these callbacks (module-level functions over the stores):

| Callback | Words does |
| --- | --- |
| `onSpacePressedChange` | `setSpacePressed` (once per press, not per key repeat) |
| `onConnectionStateChange`, `onHoveredPortChange` | `setConnectionState`, `setHoveredPointId` |
| `onNodesToFront` | `bringAllToFront` |
| `onNodesMove` | `moveNodes` (persisted, one undo step) |
| `onConnectionDrop` | connects when `isConnectionValid` allows (transmitter to receiver, matching data types, not a duplicate, no loop), first disconnecting a line picked up off a receiver; a picked-up line not reconnected is disconnected |
| `edgeColor` | red when the line's receiver is invalid |

`renderNode` gives each node its kind's component with its value, invalid ports, z-index and the canvas's handlers. The minimap is the canvas container's child.

**The operations sidebar** ([Palette](NODE_KINDS.md#palette)) is the canvas's sibling and takes no props (`CalculatorSidebar`, memoized): dragging a node, panning and zooming render none of its rows, and resizing it renders neither the canvas nor the toolbar.

## Placing new nodes

A node dragged from the sidebar goes where it is dropped. One added by a click, Enter or Space goes to a free spot found by the library's `findFreePosition` ([Placing new nodes](../../node-canvas/README.md#placing-new-nodes)): `getOptimalNodePosition` feeds it the visible area, the existing nodes with their measured size (`engine.getNodeRect`) or their kind's `minSize` before they are measured, and the new node with its kind's `minSize` (its measured default size, [Node Kinds](NODE_KINDS.md#view-view)).

## Viewport persistence

The engine owns the live viewport. Once a gesture settles (200 ms), it calls `onViewportCommit`, which writes `zoom`/`pan` to the sheet in the document store (`setViewport`).

The sheet subscribes to the document store and to the calculator store's `sheetId`, and adopts external changes (sheet switch, restored state, a load) with `setViewport(..., { commit: false })`. On a sheet switch, a commit that was still pending is written to the sheet it belongs to (`takePendingViewportCommit`), not the new one.

The calculator provides the persisted (settled) zoom as the canvases' render scale ([Canvases](../../node-canvas/README.md#canvases)). How the bits sheet sizes and draws its grids, and which of its blocks it renders, is in [Bits Sheet](../bits/BITS_SHEET.md#integer-block) (its own notes, not this sheet's); only its grids use `prepareCanvas(..., { willReadFrequently: true })` so far, the calculator's canvases are accelerated.

## Store

The sheet (`nodes`, `edges`, `zoom`, `pan`) is document data in the document store ([State Management](../../STATE_MANAGEMENT.md)). `calculator-store` holds only UI state: `sheetId` (the sheet the view shows), `connectionState`, `hoveredPointId`, `spacePressed`, `selected`, z-order and menus; its node and edge actions forward to the document store for `sheetId`. Subscribe with selectors (`useCalculatorStore(state => state.x)`); a bare `useCalculatorStore()` re-renders on every store change. Who owns which part of the canvas's DOM is in the library's [Who writes what](../../node-canvas/README.md#who-writes-what).

**Per-node rendering.** A node re-renders only when its own data or a value it shows changes:

- the sheet passes each node its node object (unchanged nodes keep their identity in the document store), its own value and its own invalid ports from `selectSheetValues` (`hooks/sheet-values.ts`), which keeps a value or a set of invalid ports identical while it is equal;
- a Number Link reads its sheet with `useNumberReference(refId)`, so it re-renders when that sheet changes;
- node components don't subscribe to the whole node list; handlers that need other nodes read them when the event happens (`getCalculatorNodes()`), and a mapper subscribes to the edges only;
- the canvas's handlers (`onDragStart`, `onConnectionMouseDown`) are stable, and the More menu's open node reaches only the headers (Words' `NodeHeader`).

Editing one Number node in a 22-node sheet re-renders that node and the nodes whose shown value
changed (measured: 4 of 22).

Nodes have no connections: each connection is one edge in `edges`, changed only through the graph module ([Graph and Values](GRAPH.md)). `edges` is immutable, so lines, values and validity are memoized on `nodes` and `edges` identity; there is no version counter. Each line is keyed by its receiver's `portKey`.

## Verifying changes

Check with lines connected on both ends of a node:

- drag nodes, including the ColorRGBA selector and a Number node with a mapper connection (anchored dots);
- wheel-zoom in and out, then drag while zoomed;
- pan with Space and with *Move*, and draw a box with *Select*;
- switch between calculator sheets and back; reload the app;
- connect, reconnect by dragging off a receiver, and drop on empty canvas to disconnect;
- change a node's size (type a long number, change a selector's input width) and check its lines follow.

For an exact check, compare each line's endpoints (its `d`, mapped through the world transform) with the screen centres of the dots (`[data-point-id]` elements); they should match within a fraction of a pixel.

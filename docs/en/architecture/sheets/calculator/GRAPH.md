# Calculator Sheet: Graph and Values

How the calculator keeps its connections, keeps them consistent, and computes values. Read this
before changing connection actions, validity or values. Rendering and interactions are in
[Rendering and Performance](RENDERING_AND_PERFORMANCE.md); what each node kind contributes (ports,
values, validity) is in [Node Kinds](NODE_KINDS.md).

The graph's rules, edits and values are in the shared code: a path that starts with `tools/words/` is
under `src-shared/typescript/`, any other under `src-app/features/tools/words/`.

## Model

The document store holds each calculator sheet as `nodes` plus one `edges` list: the
[document v2](../../formats/DOCUMENT_V2.md#calculator-sheet) data itself (see
[State Management](../../STATE_MANAGEMENT.md)):

```ts
interface PortRef { node: string; port: string }
// transmitter port -> receiver port; a flag is `true` when that end is on the port's twin socket
interface Edge { from: PortRef; to: PortRef; fromTwin?: boolean; toTwin?: boolean }
```

- Nodes don't carry connections. Each connection is stored once, as an edge.
- **Edges have no id.** A receiver port has at most one edge, so the receiver `PortRef`
  identifies the edge (it is also the edge's React and engine key). Only an unknown node keeps
  several into one port, as its document had them; it has no ports here, so they aren't drawn.
- The edge list is immutable: every change makes a new array, so consumers memoize on its
  identity.
- A Number's value is plain data on the node (`int: bigint`, `intResolution`, `signMap` record); a
  Number Link has only `refId`. `BitInt`/`SignMap` are only used inside computations.
- Integer Words selections are node data (`selections: {bits, index}[]`, in selection order). Each
  selection is an output port `output-<bits>-<index>`. The port ids are built and parsed only in
  `tools/words/node-types/selector-integer-words/ports.ts`.
- Bit Range ranges are node data too (`ranges: {id, start, length}[]`). Each range is an output
  port whose id is the range's `id`, so editing a range keeps its edges.
- New nodes get `nanoid()` ids. Ids from documents are kept as they are.

## Graph module

The edge list's operations, indexes and `portKey` are the node canvas library's
(`src-shared/typescript/domain/edges.ts`, [The graph](../../node-canvas/README.md#the-graph)):
plain TypeScript; every operation returns a new array, or the same array when nothing changes,
and never mutates (`connect`, `disconnectReceiver`, `disconnectTransmitter`, `removeNode`,
`removePorts`, `wouldCreateLoop`, `getNodeLoops`, `topologicalOrder`, and the indexes behind
`edgesByReceiver`, `edgeTo`, `sourceOf`, `nodeEdges`).

`removePorts` is how a node's ports go away with their edges: a lower input count, a deselected
word, a removed range. `getNodeLoops` finds the loops only older documents can have.

The invariants hold because the calculator's pure sheet functions
(`tools/words/edit/calculator-sheet.ts`: `connect`, `disconnectReceiver`, `disconnectPort`,
`removeNode`, `splitEdge`, `setInputCount`, `toggleSelection`, `removeBitRange`), which the document store's actions wrap, only
call these functions; none does its own edge bookkeeping. The calculator store's actions
(`connectNodes`, `disconnectPoint`, ...) forward to them for the shown sheet.
`src-shared/typescript/domain/edges.test.ts` and `tools/words/edit/calculator-sheet.test.ts` cover each
operation and invariant.

### Sockets

Every port of a known kind has a second socket, its
[twin](../../node-canvas/README.md#twin-sockets): an input's on the node's top edge, an
output's on its bottom edge. A wire keeps which one it's on at each end (`fromTwin`, `toTwin`), and
that's all a socket is: the port is one, so an input still has one wire whichever socket it's on, and
values, validity, loops and hovers never read the flags.

- `connect(sheet, from, to, sockets)` puts a wire on the sockets given. The same wire again with
  other sockets moves it: that's how a wire picked up at an input and dropped on that input's other
  socket is moved (`handleConnectionDrop`, `calculator-sheet.tsx`). A wire dropped on a wired input
  replaces its wire, on either socket.
- Every other action keeps the sockets of the edges it keeps. `stores/document/edge-sockets.test.ts`
  runs each action of the store against a sheet wired on twins; a new one is added there.
- An older document's wires have no flags and are on the side sockets.

### Keys

`portKey({ node, port })` is the one string key of a port, for maps, sets, hover
(`hoveredPointId`), invalid ports and React keys. Keys are never parsed back: code that needs the
node or the port keeps the `PortRef`.

### Reroutes

A [Reroute](nodes/REROUTE.md) is a node in the edge list like any other, so `edgeTo` and `nodeEdges`
stop at it. **Code that wants what really feeds an input asks `sourceEdges(nodes, edges)`**
(`tools/words/node-types/reroute/wires.ts`), the edge list with the Reroutes taken out; the list of who does is in
[Through Reroutes to the source](nodes/REROUTE.md#through-reroutes-to-the-source). Deleting a Reroute
joins its wires, where deleting another node deletes them.

### Selection

The selected nodes are `selected` in `calculator-store`: view state, neither saved nor a change of the
document. The clicks, the keys and the outline are the node canvas's
([Selection](../../node-canvas/README.md#selection)), the same as in BitsMixer:

- `removeNodes(ids)`, `turnReroutes(ids)` and `moveNodes(moves)` are one change of the document, however
  many nodes: one undo step. `removeNodes` does for each node what `removeNode` does, so a Reroute's wire is carried
  through.
- The selection's own actions, in every node's menu and in the bar, are _Select connected nodes_ and
  _Delete the selected nodes_ (`nodes/base/selection-actions.ts`). A right-click on a header opens the
  node's menu at the pointer; its ⋮ button opens the same one.
- A node that is gone leaves the selection. Another sheet shown empties it. An undo or a redo selects
  the nodes it brings back, moves or changes, never those whose wires alone it changes; nothing when it
  only takes nodes away or changes wires. It still pans to all of them.
- `NodeFrame` (`nodes/base/node-frame.tsx`) draws the outline and alone reads whether its node is
  selected, so a change of the selection redraws the frames of the nodes that join or leave it and
  no node's body. A click also brings the node to the front, and that redraws the node and those that
  were over it, whose place in the order changes.

## Values

`computeNodeValues(nodes, edges, references)` (`tools/words/node-values.ts`; `references` are the
number sheets the Number Links read, document v2 data) visits the nodes once,
in topological order, and returns the values **per port**: `ports: Map<nodeId, Map<portId,
Value>>`. For each node it collects the values at its receivers and asks the node's kind for the
values it sends (`compute`, see [Node Kinds](NODE_KINDS.md)). Unknown kinds send nothing.

- A connected receiver holds the value that arrives (`null` when none does). An unconnected
  receiver is absent, and so is one wired from a Reroute that has nothing on its input.
- A transmitter holds the value it sends: a Number its value (`output`, `mapper-a`), an Operation
  its result, a Color RGBA selector one byte per channel, an Integer Words selector one word per
  selection.
- Nodes in a loop carry no value on any port.

`getNodeValue(node, ports)` gives the value a node shows (its kind's `value`): what it sends
(Number, Operation), what it receives (Bits mapper, selectors, monitors), or the color a Color32
mapper composes from its inputs. The sheet, the nodes, export and validity all read these values.

In the app they come from `selectSheetValues(state, sheetId)` (`hooks/sheet-values.ts`), memoized
on the sheet's nodes and edges and on the referenced sheets; a node's value keeps its identity while
it is equal, so only the nodes whose value changes re-render
([Rendering and Performance](RENDERING_AND_PERFORMANCE.md#store)).

## Validity

`getInvalidPorts(nodes, edges, { portValues, nodeBitResolutions, references })` returns the keys of
the ports whose connection can't carry a meaningful value (red dots and lines; a line is red when
its receiver is invalid): a node's own rules (its kind's `invalidPorts`, given `sourceEdges`: Color32 mapper
sources; Integer Words selections that don't exist for the input width; Bit Range ranges that end past
the input's width; a Color RGBA input that
isn't 32-bit; a Number Link without its sheet), then every receiver of a loop edge or of an
invalid transmitter. `isConnectionValid(from, to, nodes, edges)` decides whether a new connection is
allowed (transmitter to receiver, a number or a mapper's link at both ends, not a duplicate, no loop). A
Reroute takes either, unless its wires already carry the other ([What it gives](nodes/REROUTE.md#what-it-gives)).

A red port's hover starts with why, in a few words (`invalidPortReason`, asked when the pointer reaches
the port). The first that fits is the answer:

1. **Its source is red** ("Comes from an invalid port"), through any number of Reroutes: that port is the one
   to repair, and it says what's wrong with it.
2. **The kind's own rule**, in the words of its `invalidReason`: "Takes 32 bits, not 16", "Division by zero".
3. **A loop:** "Its wire is part of a loop".

While a wire is dragged, the port under the pointer is drawn refused (red, on its side and its twin
socket) when the drop wouldn't connect it. `droppedWire` (`connection-drop.ts`) is the one answer, for
the drop and for the look (`hoveredPortOf`): it asks `isConnectionValid` after choosing the port the
wire leaves by, so a Number's round port over a mapper isn't refused. The port is drawn by that answer
alone: one whose present wire is red isn't red for a wire that would replace it.

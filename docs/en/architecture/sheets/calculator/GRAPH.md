# Calculator Sheet: Graph and Values

How the calculator keeps its connections, keeps them consistent, and computes values. Read this
before changing connection actions, validity or values. Rendering and interactions are in
[Rendering and Performance](RENDERING_AND_PERFORMANCE.md); what each node kind contributes (ports,
values, validity) is in [Node Kinds](NODE_KINDS.md).

## Model

The calculator store holds the active sheet as `nodes` plus one `edges` list, the same shape that
[document v2](../../formats/DOCUMENT_V2.md#calculator-sheet) stores:

```ts
interface PortRef { node: string; port: string }
interface Edge { from: PortRef; to: PortRef } // transmitter port -> receiver port
```

- Nodes don't carry connections. Each connection is stored once, as an edge.
- **Edges have no id.** A receiver port has at most one edge, so the receiver `PortRef`
  identifies the edge (it is also the edge's React and engine key).
- The edge list is immutable: every change makes a new array, so consumers memoize on its
  identity.
- Integer Words selections are node data (`selections: {bits, index}[]`, in selection order). Each
  selection is an output port `output-<bits>-<index>`. The port ids are built and parsed only in
  `node-types/selector-integer-words/ports.ts`.
- New nodes get `nanoid()` ids. Ids from documents are kept as they are.

## Graph module

`features/calculator/graph/edges.ts` is plain TypeScript (no React, no store). Every operation
returns a new array, or the same array when nothing changes, and never mutates:

| Function | Does |
| --- | --- |
| `connect(edges, from, to)` | adds the edge, replacing the receiver's existing edge |
| `disconnectReceiver(edges, to)` | removes the edge of a receiver |
| `disconnectTransmitter(edges, from)` | removes every edge from a transmitter port |
| `removeNode(edges, nodeId)` | removes every edge of a node, on both ends |
| `removePorts(edges, nodeId, keepPort)` | removes the edges of the node's ports that `keepPort` rejects (a lower input count, a deselected word) |
| `wouldCreateLoop(edges, from, to)` | whether the connection would close a loop (including a node feeding itself) |
| `getNodeLoops(edges)` | the loops of a graph (only older documents can have one) |
| `topologicalOrder(nodeIds, edges)` | an evaluation order; edges inside a loop are ignored |

Indexes: `indexEdges(edges)` gives `byReceiver` (by `portKey(to)`), `byNode` (every edge of a node)
and `downstream`. They are built once per edge list (cached by identity); `edgesByReceiver`,
`edgesByNode`, `edgeTo`, `sourceOf` and `nodeEdges` read them.

The invariants hold because the store's connection actions (`connectNodes`, `disconnectPoint`,
`disconnectTransmitterConnection`, `removeNode`, `updateNodeInputCount`,
`toggleIntegerWordsSelection`) only call these functions; none does its own edge bookkeeping.
`graph/edges.test.ts` covers each operation and invariant.

### Keys

`portKey({ node, port })` is the one string key of a port, for maps, sets, hover
(`hoveredPointId`), invalid ports and React keys. Keys are never parsed back: code that needs the
node or the port keeps the `PortRef`.

## Values

`computeNodeValues(nodes, edges, references)` (`hooks/use-node-values.ts`) visits the nodes once,
in topological order, and returns the values **per port**: `ports: Map<nodeId, Map<portId,
Value>>`. For each node it collects the values at its receivers and asks the node's kind for the
values it sends (`compute`, see [Node Kinds](NODE_KINDS.md)). Unknown kinds send nothing.

- A connected receiver holds the value that arrives (`null` when none does). An unconnected
  receiver is absent.
- A transmitter holds the value it sends: a Number its value (`output`, `mapper-a`), an Operation
  its result, a Color RGBA selector one byte per channel, an Integer Words selector one word per
  selection.
- Nodes in a loop carry no value on any port.

`getNodeValue(node, ports)` gives the value a node shows (its kind's `value`): what it sends
(Number, Operation), what it receives (Bits mapper, selectors, monitors), or the color a Color32
mapper composes from its inputs. The sheet, the nodes, export and validity all read these values.

## Validity

`getInvalidPorts(nodes, edges, { portValues, nodeBitResolutions, references })` returns the keys of
the ports whose connection can't carry a meaningful value (red dots and lines; a line is red when
its receiver is invalid): a node's own rules (its kind's `invalidPorts`: Color32 mapper
sources; Integer Words selections that don't exist for the input width; a Color RGBA input that
isn't 32-bit; a Number Link without its sheet), then every receiver of a loop edge or of an
invalid transmitter. `isConnectionValid(from, to, nodes, edges)` decides whether a new connection is
allowed (transmitter to receiver, matching data types, not a duplicate, no loop).

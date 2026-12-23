# Reroute

A dot in a wire: it bends the wire, and splits it to any number of nodes. It's BitsMixer's Reroute in
the calculator. The dot, its knobs and its menu are the node canvas library's
([Junctions and drop-to-add](../../../node-canvas/README.md#junctions-and-drop-to-add));
this page is what it means in Words.

| | |
| --- | --- |
| Kind | `reroute` (`tools/words/node-types/reroute/`), drawn by `nodes/reroute/reroute-node.tsx` |
| Stored as | `{ id, type: "reroute", x, y, angleIn, angleOut }` ([Document v2](../../../formats/DOCUMENT_V2.md#calculator-sheet)) |
| Ports | `in` on the side `angleIn` faces, `out` on the side `angleOut` faces; circles whatever they carry, no twin sockets |

## Making and deleting one

- A double-click or an Alt-click on a wire puts one in it there (`splitEdge`): its middle is on the
  point, and the two new wires keep the sockets the wire had at its far ends (`fromTwin`, `toTwin`).
- The sidebar has it as the only entry of the **Wiring** group, after Numbers.
- Its menu: *Turn a quarter*, *Reset directions*, *Delete reroute*. Alt+R turns
  every selected one, and Delete deletes them ([Selection](../GRAPH.md#selection)).
- **Deleting it carries the wire through** (`dissolveNodeEdges`): what it fed is wired to its source,
  on the sockets the wires had. With nothing on its input, its wires go with it.

Each of these is one change of the document.

## What it gives

**Its input, unchanged:** the value with its width, sign and float format, and the red of an invalid
source. With nothing on its input it gives nothing, and what it feeds is as with a free input (a shift
takes its amount from the node again, a composer shows "No input connected"). A source that has no
value yet is still a source.

**What it carries** is a number (or one bit) or a mapper's link (`rerouteCarries`, `wires.ts`):

1. its source decides, through other Reroutes;
2. with none, what it feeds decides, and what any other Reroute on the same wire feeds;
3. with neither it's undecided, and takes either.

`isConnectionValid` refuses a wire that would mix the two. A wire into a Reroute replaces the one it
has, so there only what the Reroute feeds counts.

## Through Reroutes to the source

Everything that goes from an input to what feeds it asks `sourceEdges(nodes, edges)`: the sheet's
wires with the Reroutes taken out, each input wired from the port that really sends its value, and no
wire for an input whose Reroute has none. Without a Reroute on the sheet it's the sheet's own list. It
returns the same array until a wire or the set of Reroutes changes, so moving a node draws nothing
more.

| Who asks | For |
| --- | --- |
| `computeNodeValues` | the values on every port |
| `getInvalidPorts` | the rules of the kinds that judge a source: the Color32 Mapper's widths, and C32 together with channels |
| the Bits and Color32 Mappers' handlers | the Number an edit changes |
| `getColor32MapperEditableChannels` | which channels are locked |
| the composers | whether an input is connected |

Two things look at the wires as they are drawn: the **hover**, which names the node at the wire's
other end ("Wired from Reroute."), and the **red** of a wire, which goes from socket to socket so
every part of a broken wire is red.

A Number's round port dropped on a Reroute that feeds a mapper connects by its Mapper port,
as on a mapper (`connection-drop.ts`).

Tests: `node-types/reroute/reroute.test.ts`, `stores/document/edge-sockets.test.ts`,
`connection-drop.test.ts`, and `src-shared/typescript/domain/junction-edges.test.ts`.

# Document v2 (`*.words.bineye`)

The document format written by BinEye 2.0. It reads every older document (v1: 1.5.4, the VS Code
extension's template and the unreleased calculator variant, see [Document v1](DOCUMENT_V1.md)),
upgrades it in memory and writes v2 on the next save, silently (decision D4).

A number-only v2 document still opens in 1.5.4 (D3): number sheets keep the 1.5.4 fields and
encodings and only add `type`.

Fixtures: `src-shared/typescript/format/__fixtures__/v2/` (the expected v2 form of every legacy
fixture that loads), `__fixtures__/edge-cases/v2-unknown-node-type.words.bineye`,
`__fixtures__/edge-cases/v2-unknown-node-subtype.words.bineye`,
`__fixtures__/edge-cases/v2-unknown-operation.words.bineye`,
`__fixtures__/edge-cases/v2-bit-range.words.bineye`,
`__fixtures__/edge-cases/v2-composer-converter.words.bineye` and
`__fixtures__/edge-cases/v2-names.words.bineye`.

## Text form

`JSON.stringify(document, null, 2)`: 2-space indent, no trailing newline, keys in the order shown
below. In VS Code the webview sends the same text (`documentChanged`) and the extension writes it
into the text document as it is.

Readers must not depend on key order.

## Example

```jsonc
{
  "tool": "words",
  "version": 2,
  "sheets": [
    {
      "id": "sheetA0000000000000001",
      "displayName": "Number A",
      "type": "number",
      "int": "0x1122334455667788",
      "intResolution": 64,
      "signMap": { "0:64": true, "1:8": true },
      "numberDefinitions": [
        { "type": "integer", "bits": 64, "visible": true },
        { "type": "integer", "bits": 32, "visible": true },
        { "type": "integer", "bits": 16, "visible": false },
        { "type": "integer", "bits": 8, "visible": true },
        { "type": "color32", "bits": 32, "visible": true }
      ],
      "converters": ["A2", "A16"]
    },
    {
      "id": "sheetC0000000000000002",
      "displayName": "Calculator A",
      "type": "calculator",
      "zoom": 1,
      "pan": { "x": 0, "y": 0 },
      "nodes": [
        { "id": "n8", "type": "number", "x": 0, "y": 0, "refId": null,
          "int": "0xf0", "intResolution": 8, "signMap": { "0:8": true } },
        { "id": "link", "type": "number", "x": 0, "y": 120, "refId": "sheetA0000000000000001" },
        { "id": "and", "type": "operation", "x": 300, "y": 0, "operation": "bitwise-and", "inputCount": 2 },
        { "id": "words", "type": "selector", "x": 600, "y": 0, "selectorType": "integer-words",
          "selections": [{ "bits": 32, "index": 1 }, { "bits": 8, "index": 0 }] },
        { "id": "mon", "type": "monitor", "x": 900, "y": 0, "monitorType": "number",
          "converters": ["A16"], "signed": false }
      ],
      "edges": [
        { "from": { "node": "n8", "port": "output" }, "to": { "node": "and", "port": "input-a" } },
        { "from": { "node": "link", "port": "output" }, "to": { "node": "and", "port": "input-b" } },
        { "from": { "node": "link", "port": "output" }, "to": { "node": "words", "port": "input" } },
        { "from": { "node": "words", "port": "output-32-1" }, "to": { "node": "mon", "port": "input" } }
      ]
    }
  ]
}
```

## Document

| Field | Type | Notes |
| --- | --- | --- |
| `tool` | `"words"` | anything else: `invalidStructure` |
| `version` | `2` | see [Versions](#versions) |
| `sheets` | array of number and calculator sheets | may be empty; a sheet with an unknown `type` fails the document (unknown *node* kinds don't, see [D7](#unknown-node-kinds-d7)) |

Fields a reader doesn't know are kept, here and on every sheet, known node and edge: see
[Unknown fields](#unknown-fields).

### Versions

| `version` | Reader |
| --- | --- |
| `1` | read with the frozen v1 schema, then [upgraded](#upgrading-v1) to v2 |
| `2` | read as v2 |
| an integer above 2 | refused: `newerVersion` ("made with a newer version of BinEye") |
| anything else (missing, not an integer, ≤ 0) | refused: `invalidStructure`, as before |

A v2 document must say `type` on every sheet: a document that says `version: 2` but has v1-shaped
sheets (no `type`) is refused with `notToolDocument`.

## Number sheet

The 1.5.4 fields and encodings, plus `type`.

| Field | Type | Written | Read |
| --- | --- | --- | --- |
| `id` | string | | required |
| `displayName` | string | | required |
| `type` | `"number"` | always | required |
| `int` | string | `"0x"` + lowercase hex of the value masked to `intResolution`, no padding (`"0x0"` for zero) | see [Integers](#integers) |
| `intResolution` | `8 \| 16 \| 32 \| 64 \| 128 \| 256 \| 512 \| 1024` | | required |
| `signMap` | `Record<"<blockIndex>:<wordBits>", boolean>` | always (`{}` when empty) | optional, missing → `{}` |
| `numberDefinitions` | array of `{type: "integer" \| "float" \| "color32", bits, visible}` | normalized (below) | required, then normalized |
| `converters` | string array | when set, as stored | optional, kept as written (unknown names and bases outside 2–64 too; neither is shown) |

`signMap` keys and `converters` entries mean the same as in v1 (see
[Document v1](DOCUMENT_V1.md#document-fields)). The persisted name stays `converters`; code and UI
may call them "formats" (D13).

**`numberDefinitions` normalization** (on read and on write, the same as
`NumberDefinitions.createDefinitions`): one `integer` row per size from `intResolution` down to 8,
then `color32`/32. Each row takes `visible` from a matching existing row, and is visible when there
is none. Other rows (for example `float`, or sizes above the resolution) are dropped.

## Calculator sheet

| Field | Type | Notes |
| --- | --- | --- |
| `id`, `displayName` | string | |
| `type` | `"calculator"` | |
| `zoom` | number | |
| `pan` | `{x: number, y: number}` | |
| `nodes` | array of nodes | |
| `edges` | array of edges | each connection stored once |
| `frames` | array of frames | optional; written only when the sheet has one ([Frames](#frames)) |

### Nodes

Every node has `id` (string), `type`, `x`, `y` (numbers: the top-left corner in world coordinates).
There is no `connections` field: connections are [`edges`](#edges).

**`name`** (string, optional, new in 4.3) is the name someone gave the node, on a node of any type,
as in BitsMixer's documents. Edges go by id. The app gives one to a Number, a Switch and the
monitors; it keeps the others' without showing them. It asks a typed name to be trimmed, NFC, 1 to 64
characters, without control characters or line breaks, and not another node's of the sheet. A document
that breaks that opens and is written as it is. A `name` that isn't a string is dropped. It is
written after the node's own fields, and only when someone gave it, so a document without names is
written as before. The version stays 2: **4.2.0 opens a document with names, with the same values,
and drops them when it saves** (a node it keeps opaque keeps its name).

| `type` | Own fields | Notes |
| --- | --- | --- |
| `number` | `refId: string \| null`; with `refId: null` also `int`, `intResolution`, `signMap`; on both `converters?: string[]` | A **Number** has `refId: null` and its value, with the same names and encodings as a number sheet (D8). A **Number Link** has `refId` (a number sheet id) and no value fields; value fields on a link are [left out](#known-fields-that-are-left-out). A Number without `int`/`intResolution` is refused (`notToolDocument`). `converters` (new in 4.1) are the node's formats, a Number's or a Number Link's: the rows it shows under its decimal value, in their order, with the names a monitor stores (`A16`, `FLOAT`, ...). Absent means none (a new node has none), `[]` is the list cleared. A Link's `converters` are its own, not the linked sheet's `converters` (two Links to one sheet may show different formats), and linking or unlinking keeps them. No format text is stored: every row is printed from the value (a Link's: its sheet's) and read back into it. Entries are kept as written; one the app can't show (an unknown name) is skipped by the rows, not dropped. A `converters` that is not a list of strings refuses the document, as on a monitor |
| `operation` | `operation`, `inputCount?`, `amount?`, `targetBits?`, `flags?`, `wrap?`, `format?`, `targetFormat?`, `rounding?`, `unsigned?` | `operation` names the calculation, one of the ids in [known subtypes](#unknown-node-kinds-d7); it is treated as the node's subtype. AND, OR, XOR, NAND, NOR, XNOR and `mux` carry `inputCount` (2–6): an input gate's number of inputs, a multiplexer's number of data inputs. `amount` is a shift, rotate or bit-test amount; a node without it takes the amount from its `input-b` port, and a reader never supplies a default. `targetBits` is the width a width-changing operation writes to, one of the stored widths (8 to 1024, as `intResolution`); a node without it has no value, and a reader never supplies a default. A `targetBits` that is not a stored width (`12`, `1`, `"16"`) refuses the document, as an invalid `intResolution` or `amount` does. `flags` is any of `carry`, `borrow`, `overflow`: the extra result ports the node exposes. The app writes them in that order, each once; a reader accepts any order, and keeps an entry it does not know without applying it: the node raises the flags it knows, and an edit of them writes the others after them. A flag an operation cannot raise is ignored. Absent means no flag ports. `wrap` marks an arithmetic node that wraps its result to the widest operand's width; absent or false means the node grows to the smallest width that holds the exact result, written only when true, and a reader drops it on operations other than `add`, `sub`, `mul`, `div`, `negate`, `absolute`. The float operations (`float-add` … `float-convert`, see [Float Operation Nodes](../sheets/calculator/nodes/FLOAT_OPERATION.md)) add four fields. `format` is the float format the node reads its operands in (and `int-to-float` writes in): `e4m3`, `e5m2`, `binary16`, `bfloat16`, `binary32`, `binary64`, `binary128` or `binary256`; absent means Auto, the format of the value at `input-a` (for `int-to-float`, the format of its integer's width). `targetFormat` is the format `float-convert` writes, from the same list; a node without it has no value, and a reader never supplies a default. `rounding` is `nearest-even` (the meaning when absent; never written), `toward-zero`, `up` or `down`, on the rounding operations (`float-add`, `float-sub`, `float-mul`, `float-div`, `float-sqrt`, `float-fma`, `int-to-float`, `float-convert`). `unsigned: true` makes `float-to-int`'s integer unsigned; absent or false means signed, and it is written only when true. `targetBits` also sets `float-to-int`'s width, with the same rules. A reader drops each field on operations it does not apply to. A `format`, `targetFormat` or `rounding` that is a string this reader does not know makes the node opaque (D7), as an unknown operation does; one that is not a string refuses the document. `flags` may also hold `invalid`, `divide-by-zero`, `underflow` and `inexact`, in that order after `carry`, `borrow`, `overflow` |
| `mapper` | `mapType`: `bits` \| `color32` | |
| `selector` | `selectorType`: `integer-words` \| `color-rgba` \| `bit-range`; `selections` on Integer Words; `ranges?` on Bit Range | see below |
| `composer` | `composerType`: `integer-words` \| `color-rgba`; `wordBits?`, `wordCount?` on Integer Words | see below |
| `converter` | `converterType`: `endianness` | no fields of its own |
| `monitor` | `monitorType`: `number` \| `color` \| `bits` \| `led`; `converters?: string[]`, `signed?: boolean`; `ledColor?: string` (`led` only) | `converters` and `signed` are kept on every monitor type when present (the UI writes them on all). `ledColor` is an LED's light: `green`, `red`, `amber` or `blue`; absent means green, and the app writes it only for another colour. A colour the reader does not know (a later build's) is shown as green and kept until another one is picked; a `ledColor` that is not a string refuses the document. A reader drops it on other monitor types |
| `switch` | `on: boolean` | A **Switch**: a Boolean input with no width of its own. `on` is required and never defaulted; a node without it is refused (`notToolDocument`), as a Number without `int` is. Its value is one bit, unsigned: 1 when `on`, 0 when not. No other field in this format holds a 1-bit width |
| `reroute` | `angleIn?: number`, `angleOut?: number` | A **Reroute** ([Reroute](../sheets/calculator/nodes/REROUTE.md)): a dot a wire passes through, with the ports `in` and `out`. The angles are where its two sockets face, in degrees clockwise from the right. BitsMixer's documents have the same two fields, read by the same rules (`format/common/junction.ts`): an absent `angleIn` is 180 and an absent `angleOut` 0, an angle is brought into 0–359.99, and when the two are less than 45° apart the input keeps its direction and the output is put 45° beside it. Both are always written |

**Integer Words selections.** `selections: {bits: number, index: number}[]` lists the selected words
(`index` is 0-based from the least significant end, as in `signMap`), connected or not, in the order
they were selected. It is always written on Integer Words selectors (`[]` when none) and never on
the other selector types (dropped when read). The port ids stay `output-<bits>-<index>`.

**Bit Range ranges.** `ranges: {id: string, start: number, length: number}[]` lists a Bit Range
selector's ranges in output order ([Selector](../sheets/calculator/nodes/SELECTOR.md#3-bit-range-selector)).
`start` is the range's lowest bit, counted from 0 at the least significant end; `length` is its
number of bits. `id` is the range's output port id (a `nanoid()` made when the range is added),
so edges name it: `{ "from": { "node": "range", "port": "<id>" }, ... }`.

- Read: integers with `start` ≥ 0, `length` ≥ 1 and `start + length` ≤ 1024; ids unique within
  the node and not `input` (the selector's input port). Anything else is an invalid field and fails
  the document. A range that ends past its input's width is valid data (the calculator marks it
  invalid).
- Optional: a Bit Range selector stored without `ranges` (the type was in the schema before it was
  built) is held without it, has no ranges, and is written back without it until a range is added.
  `ranges: []` is kept as written.
- Written on Bit Range selectors when present, keys in the order `id`, `start`, `length`; never on
  the other selector types (dropped when read).

```jsonc
{ "id": "range", "type": "selector", "x": 300, "y": 0, "selectorType": "bit-range",
  "ranges": [{ "id": "lowByte", "start": 0, "length": 8 }, { "id": "bit31", "start": 31, "length": 1 }] }
```

**Integer Words composer words.** `wordBits` (8, 16, 32, 64, 128, 256 or 512) and `wordCount` (2,
4 or 8) set an Integer Words composer's inputs: `wordCount` words of `wordBits` bits
([Composer](../sheets/calculator/nodes/COMPOSER.md#integer-words-composer-composerinteger-words)).

- Read: a value outside these lists, or `wordBits × wordCount` over 1024, is an invalid field and
  fails the document. Either field may be absent: `wordBits` reads as 32, `wordCount` as 2 (the
  product is checked with these defaults).
- Written on Integer Words composers when present (the app writes both on a new node), `wordBits`
  first; never on the Color RGBA composer (checked as above, then dropped when read).

```jsonc
{ "id": "join", "type": "composer", "x": 300, "y": 0, "composerType": "integer-words",
  "wordBits": 32, "wordCount": 2 }
```

### Unknown node kinds (D7)

A node of a kind the reader doesn't know is kept as an opaque object. That is a node whose `type`
it doesn't know, a node of a known type whose subtype it doesn't know (for example
`"monitorType": "graph"`, or an `"operation"` like `"mul-wide"` that no build has defined yet), or
a node of a known kind [made by a newer BinEye](#a-nodes-kindversion):

- only `id`, `type`, `x` and `y` are required (a node without them fails the document);
- every other field is kept, and the node is written back unchanged, fields in their order (an
  unknown selector keeps its `selections`, for example);
- edges that touch it are kept, also several into one port;
- a node of a *known* kind with invalid fields is not taken as opaque: it fails the document.

#### A node's `kindVersion`

`kindVersion` (number, optional, read since 4.3) says which version of its kind a node is, as in
BitsMixer's documents and by the same rule (`format/common/kind-version.ts`): absent is 1, and any
other value is a newer BinEye's. Such a node is opaque, whatever its other fields say, so a later
build can change what a known kind means without an older one computing it the old way. This build
never writes one; a `"kindVersion": 1` that a file has is kept as an unknown field.

Known types and their subtypes:

| `type` | Subtype field | Known subtypes |
| --- | --- | --- |
| `number` | – | |
| `operation` | `operation` | `bitwise-not`, `bitwise-and`, `bitwise-or`, `bitwise-xor`, `shift-left`, `shift-right`, `shift-right-unsigned`, `add`, `sub`, `mul`, `div`, `mod`, `negate`, `absolute`, `min`, `max`, `rotate-left`, `rotate-right`, `popcount`, `leading-zeros`, `trailing-zeros`, `highest-bit`, `parity`, `bit-test`, `equals`, `not-equals`, `less-than`, `less-or-equal`, `sign-extend`, `zero-extend`, `truncate`, `resize`, `as-signed`, `as-unsigned`, `bitwise-nand`, `bitwise-nor`, `bitwise-xnor`, `half-adder`, `full-adder`, `mux`, `float-add`, `float-sub`, `float-mul`, `float-div`, `float-sqrt`, `float-fma`, `float-negate`, `float-absolute`, `float-min`, `float-max`, `float-equals`, `float-less-than`, `float-less-or-equal`, `float-unordered`, `int-to-float`, `float-to-int`, `float-convert` |
| `mapper` | `mapType` | `bits`, `color32` |
| `selector` | `selectorType` | `integer-words`, `color-rgba`, `bit-range` |
| `composer` | `composerType` | `integer-words`, `color-rgba` |
| `converter` | `converterType` | `endianness` |
| `monitor` | `monitorType` | `number`, `color`, `bits`, `led` |
| `switch` | – | |
| `reroute` | – | |

`switch` is new in 4.1: a build that does not know the type keeps the node opaque (D7). So is the
`led` monitor subtype.

The gates `bitwise-nand`, `bitwise-nor`, `bitwise-xnor` and the composites `half-adder`,
`full-adder`, `mux` are new in 4.1: a build that does not know them keeps the node opaque (D7).
Their ports `carry-in`, `carry-out` and `select` are ordinary port ids; edges naming them are kept
by every build.

The float operations are new in 4.2.0 (together with the bits sheet floats): a build that does not
know them keeps the node opaque (D7). A known float operation whose `format`, `targetFormat` or
`rounding` is a string the reader does not know is kept opaque the same way, because dropping it
would change the number the node computes. Their flag ports `invalid`, `divide-by-zero`,
`underflow` and `inexact`, and FMA's `input-c`, are ordinary port ids; edges naming them are kept
by every build.

`reroute` is new in 4.3.0. An older build keeps the dot as a node it doesn't know, with its place, its
angles and its wires, and writes it back unchanged. It doesn't look through it: what the dot feeds
shows no value there, and a mapper behind it nothing to edit. Both are back when a build that knows
it opens the file.

An unknown subtype is a **string** that isn't in the list. A missing subtype field, or one that
isn't a string, is an invalid field and fails the document, except on `composer` and `converter`
nodes: a node of either type without its subtype field is kept opaque. Both types were declared
before they had a stored form, and files from that time (hand-written, such as this repository's
edge-case fixtures) hold them without a subtype. In code, `missingIsOpaque` on the type's
`NODE_SUBTYPES` entry.

The operation of an `operation` node is treated as its subtype for this rule only: a later build
may add operations, and a 2.0 reader must not refuse the whole document for one. In the app it stays
data: there is one `operation` kind (`kindOf` gives `operation` for every known operation). In code,
`inKindName: false` on the `operation` entry. (Before this rule an unknown operation failed the
document; no released build wrote one.)

The calculator shows such a node as a plain frame named after its kind (`converter`,
`monitor.graph`, `operation.mul-wide`; the bare type when the subtype field is missing). It can be
moved and deleted; it has no ports, so its edges are kept but not
drawn. In code, `hasUnknownKind(node)` (`format/words/schema.ts`) decides, for the reader and for the
app (`kindOf` returns `null` for such a node).

Version 1 documents are read with the frozen v1 schema, which knows only these subtypes: a v1
document with an unknown subtype still fails.

### Edges

`edges: {from: {node, port}, to: {node, port}, fromTwin?, toTwin?}[]`. `from` is the transmitter
(output) port, `to` the receiver (input) port. The ports of each node kind are listed in
[Document v1](DOCUMENT_V1.md#connections); they didn't change. A Bit Range selector, new in v2,
has `input` and one output per range, named by the range's `id`.

Composers and converters, also new in v2: an Integer Words composer has `input-0` to
`input-<wordCount − 1>` (word 0 is the least significant) and `output`; a Color RGBA composer
`input-r`, `input-g`, `input-b`, `input-a` and `output`; an Endianness converter `input` and
`output`.

Operations, new in 4.1: a half adder has `input-a`, `input-b`, `output` (the sum) and `carry-out`;
a full adder adds `carry-in`; a multiplexer has `input-a` to `input-<f>` (its `inputCount` data
inputs), `select` and `output`.

- A receiver port of a known node has at most one edge.
- `fromTwin` and `toTwin` (new in 4.3) say that an end of the wire is on the port's second socket,
  on the bottom edge of the node it leaves or the top edge of the one it enters. They are written
  only when `true`, so a document without such a wire is written as before; any other value reads as
  absent. They are the wire's look only: a port is the same on both sockets. The document's version
  stays 2. 4.2.0 drops them (it opens such a document with the wires on the side
  sockets, the same values, and a save there writes everything else as it was).
- The order of the edges is the order in which they are written; it has no other meaning.

Reading normalizes: an edge whose `from` or `to` node doesn't exist is dropped, and when a receiver
port of a known node has more than one edge, the first one is kept. An
[unknown node](#unknown-node-kinds-d7) keeps them all: how many its ports take is for the build that
knows it. Port ids are not checked against the node kind
(unknown nodes have unknown ports).

### Frames

`frames: {id, title?, colour, x, y, width, height}[]` (new in 4.4): the titled frames around nodes. They
only mark places on the sheet, and no value depends on one. BitsMixer's documents have the same list, with
the same rules: [its description](../bitsmixer/DOCUMENT.md#the-manifest) says what each field holds, what is
left out when it is read, and the limits. Nothing in it refuses the document.

The version stays 2. 4.3 keeps the list as an unknown field of the sheet and shows nothing; 4.2.0 and older
drop it at their first save.

## Integers

`int` on number sheets and on Number nodes. Written as `"0x"` + lowercase hex, masked to the
resolution.

Read, the same as the pre-2.0 reader accepted:

- hex (`0x…`), binary (`0b…`) and octal (`0o…`) strings, case-insensitive;
- decimal strings, optionally negative;
- safe JSON integers (|n| ≤ 2^53 − 1).

The value is then masked to the resolution. A negative value is read as two's complement
(`"-1"` at 32 bits is `0xffffffff`), and a value wider than the resolution keeps its low bits.

Anything else (`"hello"`, `"0x-1"`, `1.5`, `2 ** 53`) refuses the document with `invalidValue`,
naming the sheet (and the node for a node value). The sheet is not dropped: a save would then delete
user data.

## Unknown fields

A field the reader doesn't know is a later build's: it is kept, and written back as it was read. Since
4.3 that holds for

- the document itself,
- a sheet of either type,
- a node of a known kind (an [unknown kind](#unknown-node-kinds-d7) is kept whole),
- an edge.

They are written after the fields this build knows, in the order the file had them. A document
without any is written as before, byte for byte. Nothing in the app shows them.

In memory they are one object, `extra`, on the thing they belong to, absent when there are none
(`extensible` in `format/words/schema.ts`; BitsMixer's documents use the same `extraOf`,
`format/common/extra-fields.ts`). The app doesn't read it, and carries it through the edits:

- They stay with their thing when it is moved, renamed or edited, a Number linked or unlinked, sheets
  reordered, and through undo, redo, the session and the text VS Code sends. What is deleted takes
  its own with it, and an undo brings both back. A new thing has none.
- **A reroute put in a wire** makes two of it: the last part, the one that reaches the wire's
  receiver, keeps the fields. With the reroute taken out, the wire that left it keeps its own, and
  the one that entered it goes with the reroute's. That is what BitsMixer does.
- A wire drawn again after it was deleted is a new one.
- A change of unknown fields alone is not an edit: it makes no step of undo.

Two values inside known fields are kept the same way: an operation's `flags` entry and an LED's
`ledColor` that the reader doesn't know.

### Not kept

A field the reader doesn't know is dropped inside a `numberDefinitions` row (the rows are made again
from the resolution), an entry of `selections` or of `ranges`, `pan`, and an edge's `from` or `to`.
A later build that has something to add there needs a field on the sheet, the node or the edge.
Version 1 documents are read by their frozen schema, which drops what it doesn't know.

### Known fields that are left out

A field this build knows, in a place where it means nothing, isn't an unknown one. It is left out
when read or written, as before:

| Field | Left out on |
| --- | --- |
| `int`, `intResolution`, `signMap` | a Number Link (a Number with a `refId`) |
| `name` | any node, when it isn't a string |
| `wrap` | an operation other than `add`, `sub`, `mul`, `div`, `negate`, `absolute`; anywhere when `false` |
| `format` | an operation that reads or writes no float format |
| `targetFormat` | an operation other than `float-convert` |
| `rounding` | an operation that doesn't round; anywhere when `nearest-even` |
| `unsigned` | an operation other than `float-to-int`; anywhere when `false` |
| `selections` | a selector other than Integer Words |
| `ranges` | a selector other than Bit Range |
| `wordBits`, `wordCount` | the Color RGBA composer |
| `ledColor` | a monitor other than the LED |
| `fromTwin`, `toTwin` | an edge, when it isn't `true` |

Every other field a kind has is checked and kept as the tables above say. Both lists are held by
`format/words/unknown-fields.test.ts`.

### What older builds do

**4.2.0 and older drop every field they don't know** when they save: a node's `name`, an edge's
`fromTwin` and `toTwin`, and whatever a later build adds. Such a node keeps working without it there
(`amount`, `targetBits`, `flags`, `wrap` and a Number's `converters` went the same way in their
time). They also don't know `kindVersion`: 4.2.0 reads a newer node of a known kind as its own, and
drops the field. A build that doesn't know an `operation` treats the node as unknown and keeps it
whole, so a new operation is never read as an old one.

## Errors

`parseDocument` returns a typed error; the loader (`tryLoadDocumentData`) turns it into a message
(i18n keys under `messages.document.load.`):

| Code | Key | When |
| --- | --- | --- |
| `invalidJson` | `invalidJson` | the text isn't JSON |
| `invalidStructure` | `invalidStructure` | `tool` isn't `"words"`, or `version` isn't an integer > 0 |
| `newerVersion` | `newerVersion` | `version` is above 2 |
| `invalidValue` | `invalidSheetValue` / `invalidNodeValue` | an `int` can't be read; the message names the sheet (and the node) |
| `notToolDocument` | `notToolDocument` | the sheets don't match the format of their version |

## Upgrading v1

`upgradeV1ToV2` is pure and structural: it passes v1 integers on as written, and the v2 reader then
converts, masks and normalizes them (so a v1 value that can't be read is refused with the same
`invalidValue` error, naming the sheet and node).

| v1 | v2 |
| --- | --- |
| `version: 1` | `version: 2` |
| number sheet without `type` (1.5.4, template) | `type: "number"` |
| `int` as a JSON number, decimal or negative string | masked hex (by the v2 reader) |
| missing `signMap` | `{}` |
| `numberDefinitions` with rows missing or extra | normalized |
| Number node `data: {int: {value, resolution}, signMap?}` | `int`, `intResolution`, `signMap` on the node |
| Number node with `refId` (a link) | `refId` only; `data` is dropped |
| Number node with `refId: null` and no `data` (never written by the UI) | `int: "0x0"`, `intResolution: 64`, `signMap: {}` |
| node `connections` | `edges`: one per receiver port that holds a `"<nodeId>:<portId>"` string, in node order, then port order. Transmitter arrays repeat the same connections and are not read (the pre-2.0 app drew edges from receivers too) |
| Integer Words `output-<bits>-<index>` keys | `selections`, in key order |
| monitor `converters`/`signed` | kept on every monitor type |
| node of an unknown type | kept opaque, without `connections` |
| node of a known type with an unknown subtype | fails, as before (the v1 schema is frozen) |

## Compatibility with 1.5.4 (D3)

1.5.4 checks `version` only as an integer > 0, ignores `type`, and reads `id`, `displayName`, `int`
and `intResolution`. A number-only v2 document therefore opens in 1.5.4, as a v1 document from 2.0
would: signs, hidden rows and formats reset to their defaults there (1.5.4 never read them). Since v2
always writes masked hex, every `int` passes 1.5.4's `BigInt()` call.

A document with a calculator sheet doesn't open in 1.5.4 (a calculator sheet has no `int`).

The golden test `src-app/features/tools/words/stores/words-document.test.ts` checks every number-only document 2.0
writes against a frozen copy of 1.5.4's schema.

## Code

| What | Where |
| --- | --- |
| Codec: `parseDocument`, `serializeDocument`, `toDocumentJson`, `detectDocumentVersion`, `upgradeV1ToV2` | `src-shared/typescript/format/words/` (plain TypeScript and zod/mini, no app imports) |
| v2 schema and domain types (the schema's output: plain data, `bigint` integers) | `src-shared/typescript/format/words/schema.ts` |
| Integers: `readInt`, `maskInt`, `intToHex`; `IntSchema` (every document format's) | `src-shared/typescript/format/common/` (`int-value.ts`, `int-schema.ts`) |
| Unknown fields and `kindVersion` (BitsMixer's documents too) | `src-shared/typescript/format/common/` (`extra-fields.ts`, `kind-version.ts`) |
| v1 reading schema (frozen) | `src-shared/typescript/format/__frozen__/document-v1.ts` |
| Error messages | `src-shared/typescript/tools/words/document-loader.ts` (`tryLoadDocumentData`) |
| The document in the app | `src-app/features/tools/words/stores/document-store.ts` (see [State Management](../STATE_MANAGEMENT.md)) |

## Loading into the stores

`openDocument(document: DocumentV2, file?, { keepViewState? })`
(`src-app/features/tools/words/stores/sheet-actions.ts`). The document store holds the document as
the codec returns it: there is no conversion, and saving writes
`useDocumentStore.getState().getDocument()` back through the codec. Unknown nodes are kept as their
v2 objects, the document's, sheets', nodes' and edges' `extra` stay on them, number values stay `bigint`, `edges`, Integer Words `selections` and Bit Range `ranges`
stay as they are.

- The active sheet stays when the document has it, otherwise the first sheet is active.
- Number sheets start with the default view state (nothing focused, no scroll, no flags). With
  `keepViewState` (the document VS Code sends), sheets still in the document keep theirs.
- The file is the one opened (`Untitled.words.bineye` when there is none); the document is unsaved
  when the file has no path.
- The active sheet's view store (bits or calculator) loads it. The other one follows the document:
  it reloads its sheet when the document still has it, and is reset otherwise.

A Number monitor stored without `converters`/`signed` is held without them too, and shown with
the defaults (formats `A2`, `A8`, `A16`, signed). Before R5a, the store bridge filled the defaults
in on load, so a save wrote them; it now writes the monitor as it was read.

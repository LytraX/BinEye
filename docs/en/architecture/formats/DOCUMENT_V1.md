# Document v1 (`*.words.bineye`)

The document file. Three variants exist in the wild or in builds:

1. [**As published in 1.5.4**](#1-as-published-in-154): number sheets only, no `type`.
2. [**The VS Code extension's "new document" template**](#2-vs-code-extension-template): a 1.5.4
   document with `int` as a JSON number and no 64-bit definition row.
3. [**The unreleased `feature/calculator` variant**](#3-unreleased-featurecalculator-variant): v1 plus
   a sheet `type` and calculator sheets. **Never released.** 2.0 reads it if it's cheap (decision D10),
   but doesn't have to.

All three say `"version": 1`.

> **2.0** reads all three with a frozen v1 reading schema (`src-shared/typescript/format/__frozen__/document-v1.ts`)
> and upgrades them to [document v2](DOCUMENT_V2.md#upgrading-v1) in memory; it never writes v1.
> Behaviour of the pre-2.0 reader and writer that 2.0 no longer has is marked **Changed in 2.0**
> below.

Fixtures: `src-shared/typescript/format/__fixtures__/{1.5.4,extension-template,feature-calculator,edge-cases}/`.

## Text form

Written by `WordsDocument.toFileData()`: `JSON.stringify(data, null, 2)`. 2-space indent, no trailing
newline, keys in the order shown below. In VS Code the extension writes the same JSON into the text
document (`JSON.stringify(message.data, null, 2)` on `updateDocument`).

Readers must not depend on key order: the current reader rebuilds objects in schema order, so a
re-saved document has the same content with keys in a different order.

## 1. As published in 1.5.4

Written by 1.5.4 (example: `__fixtures__/1.5.4/document.words.bineye`):

```jsonc
{
  "tool": "words",
  "version": 1,
  "sheets": [
    {
      "id": "sheetA0000000000000001",
      "displayName": "Number A",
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
    }
  ]
}
```

### Document fields

| Field | Type | Required | Written | 1.5.4 on read |
| --- | --- | --- | --- | --- |
| `tool` | `"words"` | yes | always `"words"` | validated. Anything else: "invalid structure" error |
| `version` | integer > 0 | yes | always `1` | validated, then ignored (2, 99, … are read as 1) |
| `sheets` | array of number sheets | yes | may be empty | used |

### Number sheet fields

| Field | Type | Required | Written | 1.5.4 on read |
| --- | --- | --- | --- | --- |
| `id` | string | yes | `nanoid()` (21 chars) for app-created sheets | used |
| `displayName` | string | yes | | used |
| `int` | string, or a JSON integer | yes | `"0x"` + lowercase hex, no padding (`"0x0"` for zero) | used: `BigInt(int)` |
| `intResolution` | `8 \| 16 \| 32 \| 64 \| 128 \| 256 \| 512 \| 1024` | yes | the UI offers 32–1024 | used |
| `signMap` | `Record<string, boolean>` | no | always (`{}` when empty) | validated, then dropped |
| `numberDefinitions` | array of `{type, bits, visible}` | yes | see below | validated, then dropped |
| `converters` | string array | no | omitted when unset | validated, then dropped |

1.5.4 rebuilds each sheet as `new BitsSheet(id, displayName, BigInt(int), intResolution)`. Signs,
hidden rows and formats therefore reset to their defaults when a document is opened in 1.5.4.

Details:

- **`int` on read.** The schema accepts any string and any *safe* JSON integer (|n| ≤ 2^53 − 1; a
  larger JSON number fails the whole document). 1.5.4 then calls `BigInt(int)`, so a string that
  `BigInt()` can't parse (`"hello"`, `"0x-1"`) passes the schema and then throws inside
  `loadWordsDocument`; Open shows its generic "can't open" message. `BigInt()` accepts decimal
  (optionally negative), `0x`, `0b` and `0o` strings.
- **`signMap` keys** are `"<blockIndex>:<wordBits>"` → signed. `blockIndex` is 0-based from the least
  significant end: `"1:8"` is bits 8–15, `"0:64"` is the whole 64-bit word. `false` entries may be
  present.
- **`numberDefinitions`** rows are `{type: "integer" | "float" | "color32", bits: number, visible:
  boolean}` (`bits` is any number in the schema). Written by the app: one `integer` row per size from
  `intResolution` down to 8, then `color32`/32. `visible: false` hides a row.
- **`converters`** are the "Formats" shown per row. Each entry is a prefix plus an optional number,
  case-insensitive: `A<base>`/`ASCII<base>` (integer in base `<base>`, 10 when omitted) or `F`/`FLOAT`
  (float). Other entries, and `A`/`ASCII` bases outside 2–64 (`A0`, `A1`, `A65`), are ignored
  when displayed (`expandConverterOption`). Reading doesn't check the base: such an entry is kept
  as written and saved back, like an unknown name. When unset, the UI shows `A2`, `A8`, `A16`.
- **Unknown keys.** 1.5.4 validates with zod objects, which accept unknown keys, and then reads only
  the fields above: unknown keys are ignored.
- **Failure is per document.** If any sheet fails the schema (for example a missing
  `numberDefinitions`), the whole document is rejected.

### Reading in the pre-2.0 code

The pre-2.0 code (`feature/calculator` before R2) reads the 1.5.4 document fully. Differences from
1.5.4, and what 2.0 does:

| Field | Pre-2.0 reader | 2.0 |
| --- | --- | --- |
| `type` | optional; defaults to `"number"` | same (the upgrade adds it) |
| `int` | must be a decimal string (optionally negative), a `0x`/`0b`/`0o` string, or a safe JSON integer; converted to `bigint` in the schema. Anything else fails **the whole document** ("not a tool document" error) | **Changed in 2.0:** the same values are accepted and masked to `intResolution` (negative as two's complement); anything else refuses the document with an error that names the sheet (`invalidSheetValue`) |
| `signMap` | kept (missing → empty) | same |
| `numberDefinitions` | kept, then rebuilt by `NumberDefinitions.createDefinitions(intResolution, rows)` in the store: one `integer` row per size from `intResolution` down to 8 plus `color32`/32, taking `visible` from a matching existing row. Rows that don't fit (e.g. `float`, or sizes above the resolution) are dropped; missing rows are added as visible | same rows; **changed in 2.0:** normalized by the reader already |
| `converters` | kept as written, unknown names included | same |
| unknown keys | stripped (the parsed result is used) | same |
| `version` | still any integer > 0 (2 and 99 are read as v1) | **Changed in 2.0:** 1 is upgraded, 2 is read as v2, above 2 is refused (`newerVersion`) |

Other pre-2.0 behaviour pinned by the task 11 golden tests, all **changed in 2.0**:

- `int` is not normalized to `intResolution`. `"-1"` stays `-1n` in the sheet and is saved back as
  `"0x-1"`, which the reader then rejects. `"0x1ffffffff"` at 32 bits stays as is in the sheet (the bits
  store masks it to `0xffffffff` for display) and is saved unmasked. *2.0 masks on read and on write.*
- The writer always writes `version: 1`. *2.0 writes v2.*
- Loading a document with no sheets leaves the bits/calculator stores on the previous document's sheet.
  *2.0 resets a domain store whose sheet isn't in the loaded document.*
- An `int` JSON number above 2^53 − 1 fails the whole document with `notToolDocument`. *2.0 refuses it
  with `invalidSheetValue`.*

Errors returned by `tryLoadDocumentData` (i18n keys under `messages.document.load.`):

| Key | When |
| --- | --- |
| `invalidJson` | the text isn't JSON |
| `invalidStructure` | `version` isn't an integer > 0, or `tool` isn't `"words"` |
| `notToolDocument` | the sheets fail the Words schema |

2.0 adds `newerVersion`, `invalidSheetValue` and `invalidNodeValue`; see
[Document v2](DOCUMENT_V2.md#errors).

### Loading into the stores (pre-2.0 code)

`loadWordsDocument(data, file?)`:

- builds a `BitsSheet` or `CalculatorSheet` per sheet; view state (focus, scroll, flags) starts from the
  defaults;
- keeps the current `activeSheetKey` if the document has a sheet with that id, else uses the first
  sheet (or `null`);
- sets `documentFile` to `file`, or `{name: "Untitled.words.bineye"}`; `isUnsaved` is `true` unless the
  file has a `path`;
- points the bits store at the active sheet if it's a number sheet (else at the reloaded version of the
  sheet it already showed); the same for the calculator store with calculator sheets.

## 2. VS Code extension template

Written by the extension's `bineye.words.newDocument` command (`emptySession` in
`src-vscode/src/extension.ts`; fixture `__fixtures__/extension-template/document.words.bineye`):

```json
{
  "version": 1,
  "tool": "words",
  "sheets": [
    {
      "id": "<nanoid>",
      "displayName": "Number A",
      "int": 0,
      "intResolution": 64,
      "signMap": {},
      "numberDefinitions": [
        { "type": "integer", "bits": 32, "visible": true },
        { "type": "integer", "bits": 16, "visible": true },
        { "type": "integer", "bits": 8, "visible": true },
        { "type": "color32", "bits": 32, "visible": true }
      ]
    }
  ]
}
```

It differs from what the app writes: `version` comes before `tool`, `int` is the JSON number `0`, the
64-bit row is missing and there is no `converters`. Both 1.5.4 and the current code read it; the
current code adds the 64-bit row on load and saves `int` as `"0x0"`. The extension is published
separately, so documents in this shape keep appearing.

## 3. Unreleased `feature/calculator` variant

**Not released.** Written by `feature/calculator` builds only (fixture
`__fixtures__/feature-calculator/document.words.bineye`). Still `"version": 1`. 2.0 reads it if cheap
(D10). 1.5.4 rejects any document that contains a calculator sheet (a calculator sheet has no `int`), but
reads a number-only document from this variant (it ignores `type`).

Changes from 1.5.4:

- Every sheet has `type`: `"number"` or `"calculator"`. Number sheets are as in 1.5.4 plus
  `"type": "number"` (written right after `displayName`). Re-saving a 1.5.4 document only adds this
  field.
- Calculator sheets:

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id`, `displayName` | string | yes | |
| `type` | `"calculator"` | yes | |
| `zoom` | number | yes | 1 for a new sheet |
| `pan` | `{x: number, y: number}` | yes | |
| `nodes` | array of nodes | yes | one unknown node `type` fails the whole document. **Changed in 2.0:** kept as an opaque node (D7), see [Document v2](DOCUMENT_V2.md#unknown-node-kinds-d7) |

### Nodes

Common fields: `id` (string), `type`, `x`, `y` (numbers: the node's top-left corner in world
coordinates), `connections` (see below).

| `type` | Own fields | Notes |
| --- | --- | --- |
| `number` | `refId?: string \| null`, `data?: {int: {value, resolution}, signMap?} \| null` | A Number has `refId: null` and `data`; a Number Link has `refId` (a number sheet id) and no `data`. `data.int.value` is written as a **decimal** string (read like a sheet's `int`); `resolution` as for `intResolution`; `signMap` as a sheet's |
| `operation` | `operation`, `inputCount?: number` | `operation`: `bitwise-not`, `bitwise-and`, `bitwise-or`, `bitwise-xor`, `shift-left`, `shift-right`, `shift-right-unsigned`. AND/OR/XOR are written with `inputCount` (2–6) |
| `mapper` | `mapType`: `bits` \| `color32` | |
| `selector` | `selectorType`: `integer-words` \| `color-rgba` \| `bit-range` | Integer Words selections live in `connections` (below) |
| `monitor` | `monitorType`: `number` \| `color` \| `bits`; `converters: string[]` and `signed: boolean` for `number` | The UI writes `converters` and `signed` on **every** monitor; the pre-2.0 reader keeps them only on `number` monitors. **Changed in 2.0:** kept on every monitor type |

The pre-2.0 reader revives number node data as `BitInt`/`SignMap`. 2.0 upgrades it to the v2
number encoding (hex `int`, `intResolution`, `signMap` on the node, D8).

### Connections

`connections` is a record from a port id to:

- on a **receiver** (input) port: `"<nodeId>:<portId>"` of its source, or `null`;
- on a **transmitter** (output) port: an array of `"<nodeId>:<portId>"` targets, or `null`.

| Node | Receiver ports | Transmitter ports |
| --- | --- | --- |
| number | – | `output`; `mapper-a` (mapper link) |
| operation | `input-a`, `input-b` (NOT: `input-a` only; AND/OR/XOR: `input-a` … one per `inputCount`) | `output` |
| mapper `bits` | `input-mapper` (from a `mapper-a`) | – |
| mapper `color32` | `input-color32`, or `input-r`/`input-g`/`input-b`/`input-a` (from `mapper-a`) | – |
| selector | `input` | `color-rgba`: `output-r`/`-g`/`-b`/`-a`; `integer-words`: `output-<wordBits>-<index>` |
| monitor | `input` | – |

**Integer Words selections** are the `output-<wordBits>-<index>` keys themselves: a selected word has a
key (value `null` until it is connected), an unselected word has none. `index` is the 0-based word index
from the least significant end, as in `signMap`.

Ports are created lazily: a node's `connections` only holds keys that were ever set, and a mapper is
created with `{}`.

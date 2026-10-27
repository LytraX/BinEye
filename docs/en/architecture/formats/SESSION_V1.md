# Session v1 (legacy `bits-sheets-storage`)

The working state the app restores on start: open sheets with their view state, the active sheet, the
document file name and the unsaved flag. It is written by zustand's `persist` middleware for
`useSheetsStore` (name `bits-sheets-storage`, `version: 1`) through `createStorageSuperJson`
(`src-app/utils/store/zustand.tsx`).

Fixtures: `src-shared/typescript/format/__fixtures__/1.5.4/` and `feature-calculator/`
(`localStorage.bits-sheets-storage.txt`, `vscode-state.json`).

## Where it is stored

| Host | Storage |
| --- | --- |
| Browser, PWA, desktop | `localStorage["bits-sheets-storage"]` (the string) |
| VS Code webview | `vscodeApi.getState()["bits-sheets-storage"]` (the same string). The helper reads the state object, sets the key and passes the object back to `setState`. localStorage is not used for the session |

Whether VS Code is used is decided once, when `src-app/utils/system.ts` loads
(`typeof acquireVsCodeApi !== 'undefined'`).

## Encoding

The value is `superjson.stringify({state, version: 1})`. Sheets serialize themselves with their own
`superjson.stringify` (registered as superjson custom types), so the value nests JSON strings up to four
levels deep.

### Level 1: the stored string

```jsonc
{
  "json": {
    "state": {
      "sheets": [["<sheetId>", "<level-2 string>"], …], // Map → entries
      "activeSheetKey": "<sheetId>",                    // or null
      "documentFile": { "name": "Example.words.bineye", "path": "C:\\…" }, // path optional; may be absent
      "isUnsaved": true                                 // may be absent
    },
    "version": 1
  },
  "meta": {
    "values": {
      "state.sheets": ["map", { "0.1": [["custom", "bitssheet"]], "1.1": [["custom", "calculatorsheet"]] }]
      // plus e.g. "state.documentFile": ["undefined"] when absent
    }
  }
}
```

### Level 2: a number sheet (`BitsSheet.toJSON()`, custom type `bitssheet`)

```jsonc
{
  "json": {
    "id": "…",
    "displayName": "Number A",
    "type": "number",                          // feature/calculator only; 1.5.4 doesn't write it
    "int": "1234605616436508552",              // decimal (superjson bigint)
    "intResolution": 64,
    "focusedBlock": ["integer", 32, 1],        // [blockType | null, bits | null, blockIndex | null]
    "signMap": [["0:64", true], ["1:8", true]],// Map entries; keys as in the document
    "scrollMap": "<level-3 string>",
    "numberDefinitions": [ … as in the document … ],
    "converters": ["A2", "A16"],               // null with meta "undefined" when unset
    "flagOptions": ["scroll-lock-horizontal"]  // the only flag that exists
  },
  "meta": { "values": { "int": ["bigint"], "signMap": ["map"], "scrollMap": [["custom", "scrollmap"]] } }
}
```

### Level 3: scroll map (`ScrollMap.toJSON()`, custom type `scrollmap`)

```jsonc
{ "json": { "blocks": [["integer:8", 40]], "vertical": 120 },  // "<blockType>:<bits>" → px or null
  "meta": { "values": { "blocks": ["map"] } } }
```

### Level 2: a calculator sheet (`CalculatorSheet.toJSON()`, custom type `calculatorsheet`; feature/calculator only)

```jsonc
{
  "json": { "id": "…", "displayName": "Calculator A", "type": "calculator",
            "zoom": 1.25, "pan": { "x": -40, "y": 12 }, "nodes": [ … ] },
  "meta": { "values": {
    "nodes.0.data.int": [["custom", "bitint"]],
    "nodes.0.data.signMap": [["custom", "signmap"]]
  } }
}
```

Nodes are stored as in the [document](DOCUMENT_V1.md#nodes), except that a number node's `data.int`
is a `BitInt.toJSON()` string (`"{\"value\":\"240\",\"resolution\":8}"`, custom type `bitint`; `value`
is decimal) and `data.signMap` a `SignMap.toJSON()` string (superjson of a `Map`, custom type `signmap`).
Nodes are not schema-checked: every field the app put on a node is kept, including `converters` and
`signed` on color and bits monitors, which the document reader drops.

### Custom type names

| Name | Class | Registered in |
| --- | --- | --- |
| `bitssheet` | `BitsSheet` | 1.5.4 and feature/calculator |
| `scrollmap` | `ScrollMap` | 1.5.4 and feature/calculator |
| `bitint` | `BitInt` | 1.5.4 (unused in its sessions) and feature/calculator |
| `calculatorsheet` | `CalculatorSheet` | feature/calculator only |
| `signmap` | `SignMap` | feature/calculator only |

These names are part of the format. Renaming a registration makes every stored session unreadable.

## Writing

- zustand `persist` writes the whole partialized state (`sheets`, `activeSheetKey`, `documentFile`,
  `isUnsaved`) on every `set()` of the sheets store.
- `updateBitsSheet` / `updateCalculatorSheet` / `updateSheet` mutate the sheet object in place and then
  write explicitly through `persistState()` (unless called with `store: false`).
- Each write serializes all sheets, synchronously.
- Re-saving a 1.5.4 session with the current code only adds `"type": "number"` to each number sheet's
  level-2 JSON.

`isUnsaved` is set to `true` by edits outside VS Code. In VS Code, edits never set it (the text document
tracks unsaved changes), and every document load sets `documentFile` to `Untitled.words.bineye` with
`isUnsaved: true`.

VS Code also gets the document: each edit that changes document data posts
`{type: "updateDocument", data: getWordsDocument().toData()}` to the extension, debounced by 300 ms.
After a load from the extension, these messages are suppressed for 500 ms.

## Reading

- The store rehydrates **synchronously when the sheets store module loads**. Rehydration doesn't write
  the value back; the stored value stays as it was until the next write.
- Sheets come back as `BitsSheet` / `CalculatorSheet` instances with their view state (`focusedBlock`,
  `scrollMap`, `flagOptions`). A level-2 sheet without `type` (1.5.4) is a number sheet.
- `BitsSheet.fromJSON` requires `id`, `displayName`, a bigint `int`, a numeric `intResolution` and a
  3-element `focusedBlock`; `numberDefinitions` are rebuilt as for documents. `CalculatorSheet.fromJSON`
  requires `id`, `displayName`, `zoom`, `pan.x`, `pan.y` and a `nodes` array.
- The domain stores (bits, calculator) are not set by rehydration; the sheet views set them when they
  mount.
- **In the VS Code custom editor** the extension sends the document after the webview reports `ready`.
  `loadWordsDocument` then replaces the rehydrated sheets with the document's, so the session's view state
  is lost there; only the active sheet id survives (when the document still has it).
- A stored `version` other than 1 is not migrated: zustand logs an error and keeps the defaults.

**Unreadable values.** If the string can't be parsed (not JSON, an unknown custom type name, a sheet that
`fromJSON` rejects), the store silently starts empty and the **next write replaces the stored value**.
1.5.4 behaves the same way, so a session written by feature/calculator that contains a calculator sheet
(custom type `calculatorsheet`) makes 1.5.4 start empty and overwrite it.

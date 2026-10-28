# Format fixtures

Inputs for the format golden tests. The formats are described in
[`docs/en/architecture/formats/`](../../../../docs/en/architecture/formats/README.md).

Don't edit the generated fixtures by hand. If a generated fixture has to change, regenerate it and
explain why in the commit.

| Folder | Content | Where it comes from |
| --- | --- | --- |
| `1.5.4/` | `document.words.bineye`, `localStorage.bits-sheets-storage.txt` (the exact stored string), `vscode-state.json` (the object passed to `vscodeApi.setState`) | Written by the published 1.5.4 code (master `cf760fa`) running in Jest: two number sheets with signs, a hidden row, formats, focus, scroll and the horizontal scroll lock. Copied byte for byte from the architecture audit (task 09) |
| `extension-template/` | `document.words.bineye` | The document the VS Code extension's "new document" command writes: the `emptySession` literal in `src-vscode/src/extension.ts`, read with the TypeScript compiler (`extractExtensionTemplate` in `../test-utils.ts`) with `nanoid()` replaced by `templateSheet00000001`. A test checks that it still matches the source |
| `feature-calculator/` | `document.words.bineye`, `localStorage.bits-sheets-storage.txt`, `vscode-state.json` | Written by this branch's code through the store actions: one number sheet with view state, and a calculator sheet with every persisted node kind and a connection on every kind of port. Unreleased format |
| `edge-cases/` | One document per case | Written by hand from the spec |
| `session-v2/` | The expected session v2 of each legacy session fixture: `1.5.4/localStorage.session.json`, `1.5.4/vscode-state.session.json` (from the `bits-sheets-storage` property of `1.5.4/vscode-state.json`), `feature-calculator/localStorage.session.json`. Indented here for reading; the app stores the same JSON without indentation | Generated once by the 2.0 legacy reader (`parseLegacySession` → `toSessionJson`, generator in the task 13 evidence) and checked by hand against `SESSION_V2.md`: the documents equal `v2/1.5.4/` and `v2/feature-calculator/`, the view state is the legacy one |
| `export/` | The calculator export's fixture sheets, see below. Also v2 round-trip inputs | Written by hand (the all-kinds sheet packed by measured size in the export spec's prototype, task 24), then normalised by the 2.0 codec (`parseDocument` → `serializeDocument`). Their scenes, captured by `scripts/e2e/export-scenes.mjs`, are the inputs of the export's golden SVG tests (`src-app/features/tools/words/features/calculator/export/__fixtures__/`) |
| `v2/` | The expected document v2 of every fixture above that loads, in the same folder layout (`v2/1.5.4/document.words.bineye`, …) | Generated once by the 2.0 codec (`parseDocument` → `serializeDocument`, generator in the task 12 evidence) and checked by hand against `DOCUMENT_V2.md`. A test checks that every legacy fixture that loads has one |

## Edge cases

| File | Case |
| --- | --- |
| `empty-sheets` | `sheets: []` |
| `int-number` | `int` as a JSON number |
| `int-decimal-string` | `int` as a decimal string |
| `int-zero-hex` | `int: "0x0"` |
| `int-negative` | `int: "-1"` (read as two's complement: `0xffffffff` at 32 bits; before 2.0 it was saved back as `"0x-1"`, which the reader rejected) |
| `int-wider-than-resolution` | `int: "0x1ffffffff"` at 32 bits |
| `int-garbage` | `int: "hello"` (refused, naming the sheet) |
| `missing-signmap-converters` | no `signMap`, no `converters` |
| `number-definitions-missing-rows` | rows missing, a row that isn't in the template, and an empty list |
| `resolution-1024` | `intResolution: 1024` with a 1024-bit value |
| `converters-unknown` | `converters: ["F", "A64", "bogus"]` |
| `unknown-node-type` | a calculator node with `type: "converter"` (v1; kept opaque by 2.0) |
| `v2-unknown-node-type` | a v2 document with an unknown `composer` node with extra fields, and edges into and out of it |
| `v2-unknown-node-subtype` | a v2 document with a monitor and a selector of unknown subtypes (`graph`, `nibbles`) with extra fields, and edges into and out of them |
| `v2-unknown-operation` | a v2 document with an `operation` node of an unknown operation (`"add"`) with an extra field, edges into both inputs and out of it |
| `v2-bit-range` | a v2 document with Bit Range selectors: one with ranges (one of them past its 32-bit input) and edges from them, one stored without `ranges`, one with `ranges: []` |
| `v2-composer-converter` | a v2 document with an Integer Words composer (2 × 32, edges into both inputs and out), one stored without `wordBits`/`wordCount`, a Color RGBA composer with R and A connected, and an Endianness converter between a Number and a monitor |
| `version-2` | `version: 2` with v1-shaped sheets (no `type`): not a v2 document |
| `version-99` | a version newer than 2.0 reads: refused |
| `tool-other` | `tool: "colors"` |
| `invalid-json` | truncated JSON |

## Export

Fixture sheets of the calculator export
([`EXPORT.md`](../../../../docs/en/architecture/sheets/calculator/EXPORT.md#fixtures)). If one
changes, recapture the scenes and regenerate the golden SVGs (`scripts/e2e/README.md`).

| File | Sheet | Content |
| --- | --- | --- |
| `calculator-all-kinds` | `calcAll` | 28 nodes: every kind; a negative signed Number (−16); a Number Link to the number sheet `numberA`; every empty state; a red Bit Range output (a range past the width); a red Integer Words word (too wide for a 16-bit input); an 8-bit input on a Color monitor; an unknown kind (a `composer` without `composerType`) |
| `calculator-bits-1024` | `calc1024` | The `resolution-1024` edge case's number sheet (1024 bits, signed), and a Number Link to it feeding a 1024-bit Bits Monitor (2116 px tall): wrapped grids, nodes taller than the screen |
| `calculator-empty` | `calcEmpty` | A calculator sheet without nodes: Export is disabled |

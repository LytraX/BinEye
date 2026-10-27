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

## Edge cases

| File | Case |
| --- | --- |
| `empty-sheets` | `sheets: []` |
| `int-number` | `int` as a JSON number |
| `int-decimal-string` | `int` as a decimal string |
| `int-zero-hex` | `int: "0x0"` |
| `int-negative` | `int: "-1"` (accepted; saved back as `"0x-1"`, which the reader rejects) |
| `int-wider-than-resolution` | `int: "0x1ffffffff"` at 32 bits |
| `int-garbage` | `int: "hello"` |
| `missing-signmap-converters` | no `signMap`, no `converters` |
| `number-definitions-missing-rows` | rows missing, a row that isn't in the template, and an empty list |
| `resolution-1024` | `intResolution: 1024` with a 1024-bit value |
| `converters-unknown` | `converters: ["F", "A64", "bogus"]` |
| `unknown-node-type` | a calculator node with `type: "converter"` |
| `version-2`, `version-99` | `version` above 1 |
| `tool-other` | `tool: "colors"` |
| `invalid-json` | truncated JSON |

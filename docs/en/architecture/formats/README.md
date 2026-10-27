# Persisted Formats

Everything BinEye reads and writes outside memory: the published **1.5.4**, the unreleased
`feature/calculator` builds, and 2.0. Read this before changing how documents, sessions or settings
are read or written.

2.0 writes **document v2** and reads every older document through one versioned codec (refactor work
package R2). The session format is still the legacy one; its 2.0 replacement is task 13 (R2b).

| Page | Covers |
| --- | --- |
| [Document v2](DOCUMENT_V2.md) | `*.words.bineye` files as 2.0 writes them; how v1 is upgraded; errors |
| [Document v1](DOCUMENT_V1.md) | `*.words.bineye` files: 1.5.4, the VS Code extension's template, and the unreleased calculator variant (read and upgraded by 2.0) |
| [Session v1 (legacy)](SESSION_V1.md) | `bits-sheets-storage`: localStorage and the VS Code webview state |
| [Other persisted data](OTHER_PERSISTED_DATA.md) | The extension's untitled backups, `tool-words-settings`, the theme keys |

## Overview

| Data | Where | Key / name | Format | Hosts |
| --- | --- | --- | --- | --- |
| Document | A file (browser File System Access, desktop `readFile`/`writeFile`, VS Code text document) | `*.words.bineye` (Open also accepts `*.bineye`) | JSON, 2-space indent; 2.0 writes v2, reads v1 and v2 | all |
| Session | `localStorage` | `bits-sheets-storage` | superjson in superjson | browser, PWA, desktop |
| Session | `vscodeApi.getState()` object | property `bits-sheets-storage` | same string | VS Code |
| Untitled backups | Extension `workspaceState` | `bineye.untitledBackups` | `Record<uri, document text>` | VS Code extension |
| Words settings (branch only) | `localStorage` | `tool-words-settings` | JSON | all, VS Code included |
| Theme | `localStorage` | `joy-mode`, `joy-color-scheme-light`, `joy-color-scheme-dark` | MUI Joy's own | all |

The desktop app's origin changes per launch (random port), so its localStorage session is effectively
not kept between launches.

## Code

| What | Where |
| --- | --- |
| Document codec (all versions in, v2 out) | `src-shared/typescript/format/document/` (`parseDocument`, `serializeDocument`, `toDocumentJson`, `upgradeV1ToV2`; v2 schema and domain types in `v2.ts`) |
| Document v1 reading schema (frozen) | `src-shared/typescript/format/__frozen__/document-v1.ts` |
| Document loading (all entry points) | `src-shared/typescript/domain/fs/document-loader.ts` (`tryLoadDocumentData`: `parseDocument` plus the error messages), then `useSheetsStore.loadWordsDocument(DocumentV2)` |
| Document writing | `useSheetsStore.getWordsDocument()` → `WordsDocument` (`src-app/domain/fs/words-document.ts`) → `toFileData()` (`serializeDocument`) or `toData()` (`toDocumentJson`, for VS Code) |
| Store bridge (temporary, removed in R3/R5) | `src-app/domain/fs/document-adapter.ts`: v2 data ↔ `BitsSheet`/`CalculatorSheet`, `edges` ↔ `connections`, `selections` ↔ `output-*` keys, `BitInt`/`SignMap` ↔ plain values |
| Session storage | `src-app/utils/store/zustand.tsx` (`createStorageSuperJson`, superjson registrations); `persist` options in `src-app/features/tools/words/stores/sheets-store.ts` |
| Session classes | `src-app/data-access/bitssheet.ts`, `calculatorsheet.ts`, `scrollmap.ts`; `src-shared/typescript/data-access/bitint.ts`, `signmap.ts` |
| 1.5.4 code | `git show master:<path>` (master `cf760fa` is 1.5.4) |

Document entry points, all through `tryLoadDocumentData` (and so the codec):

| Entry point | Code | Input | File passed to `loadWordsDocument` |
| --- | --- | --- | --- |
| Open (toolbar) | `use-main-toolbar-handler.ts` | file text | `{name, path}` (`path` only on desktop) |
| Desktop start arguments | `use-index-controller-handler.ts` | file text | `{name, path}` |
| VS Code custom editor | `use-index-controller-handler.ts` (`vscode-session-data` event) | parsed JSON, or the text when it isn't JSON (`rawContent`) | none: `Untitled.words.bineye`, unsaved |

Document writing: Save / Save As write `toFileData()`; in VS Code every document change sends
`toData()` (`updateDocument`, debounced 300 ms) and the extension writes it into the text document.
The extension's own "new document" template stays v1; the app upgrades it when it opens.

## Golden tests

The formats are pinned by tests over committed fixtures (`src-shared/typescript/format/__fixtures__/`,
see its README). Any change to what BinEye reads or writes fails one of them:

| Test | Pins |
| --- | --- |
| `src-shared/typescript/format/document-codec.test.ts` | The codec: every legacy fixture upgrades to its expected v2 fixture (`__fixtures__/v2/`); v2 parse → serialize → parse; unknown node types; version and value errors; edge normalization; detection |
| `src-shared/typescript/format/document-reading.test.ts` | What `tryLoadDocumentData` returns for every fixture (all entry points) |
| `src-app/features/tools/words/stores/sheets-store.document.test.ts` | Loading into the stores (through the adapter), saving v2, load → save → load, and load → save giving the v2 fixture |
| `src-app/features/tools/words/stores/sheets-store.session.test.ts` | Rehydrating sessions (localStorage and VS Code), saving and rehydrating again |
| `src-app/domain/fs/words-document.test.ts` | Number-only documents 2.0 writes still open in 1.5.4 (frozen copy of its schema in `src-shared/typescript/format/__frozen__/v1-1.5.4.ts`) |

Behaviour that is known to be wrong is pinned as it is and marked `// R2 changes this:` in the tests.
The document ones are fixed in 2.0; the session ones remain for task 13.

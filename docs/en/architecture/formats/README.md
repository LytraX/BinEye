# Persisted Formats

Everything BinEye reads and writes outside memory, as of the published **1.5.4** and the unreleased
`feature/calculator` branch. Read this before changing how documents, sessions or settings are read
or written.

A new versioned document and session format is planned for 2.0 (refactor work package R2); it is not
described here.

| Page | Covers |
| --- | --- |
| [Document v1](DOCUMENT_V1.md) | `*.words.bineye` files: 1.5.4, the VS Code extension's template, and the unreleased calculator variant |
| [Session v1 (legacy)](SESSION_V1.md) | `bits-sheets-storage`: localStorage and the VS Code webview state |
| [Other persisted data](OTHER_PERSISTED_DATA.md) | The extension's untitled backups, `tool-words-settings`, the theme keys |

## Overview

| Data | Where | Key / name | Format | Hosts |
| --- | --- | --- | --- | --- |
| Document | A file (browser File System Access, desktop `readFile`/`writeFile`, VS Code text document) | `*.words.bineye` (Open also accepts `*.bineye`) | JSON, 2-space indent | all |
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
| Document schema (current) | `src-shared/typescript/tools/words/domain/sheet.ts` (`WordsDocumentDataSchema`, `parseWordsDocumentData`) and `domain/fs/document.ts` |
| Document loading (all entry points) | `src-shared/typescript/domain/fs/document-loader.ts` (`tryLoadDocumentData`), then `useSheetsStore.loadWordsDocument` |
| Document writing | `useSheetsStore.getWordsDocument()` → `WordsDocument` (`src-app/domain/fs/words-document.ts`) → `toFileData()` |
| Session storage | `src-app/utils/store/zustand.tsx` (`createStorageSuperJson`, superjson registrations); `persist` options in `src-app/features/tools/words/stores/sheets-store.ts` |
| Session classes | `src-app/data-access/bitssheet.ts`, `calculatorsheet.ts`, `scrollmap.ts`; `src-shared/typescript/data-access/bitint.ts`, `signmap.ts` |
| 1.5.4 code | `git show master:<path>` (master `cf760fa` is 1.5.4) |

Document entry points, all through `tryLoadDocumentData`:

| Entry point | Code | Input | File passed to `loadWordsDocument` |
| --- | --- | --- | --- |
| Open (toolbar) | `use-main-toolbar-handler.ts` | file text | `{name, path}` (`path` only on desktop) |
| Desktop start arguments | `use-index-controller-handler.ts` | file text | `{name, path}` |
| VS Code custom editor | `use-index-controller-handler.ts` (`vscode-session-data` event) | parsed JSON, or the text when it isn't JSON (`rawContent`) | none: `Untitled.words.bineye`, unsaved |

## Golden tests

The formats are pinned by tests over committed fixtures (`src-shared/typescript/format/__fixtures__/`,
see its README). Any change to what BinEye reads or writes fails one of them:

| Test | Pins |
| --- | --- |
| `src-shared/typescript/format/document-reading.test.ts` | What `tryLoadDocumentData` returns for every fixture |
| `src-app/features/tools/words/stores/sheets-store.document.test.ts` | Loading into the stores, saving, and load → save → load |
| `src-app/features/tools/words/stores/sheets-store.session.test.ts` | Rehydrating sessions (localStorage and VS Code), saving and rehydrating again |
| `src-app/domain/fs/words-document.test.ts` | Number-only documents saved today still open in 1.5.4 (frozen copy of its schema in `src-shared/typescript/format/__frozen__/v1-1.5.4.ts`) |

Behaviour that is known to be wrong is pinned as it is and marked `// R2 changes this:` in the tests.

# Persisted Formats

Everything BinEye reads and writes outside memory: the published **1.5.4**, the unreleased
`feature/calculator` builds, and 2.0. Read this before changing how documents, sessions or settings
are read or written.

2.0 writes **document v2** and reads every older document through one versioned codec (refactor work
package R2a). It stores the working session as **session v2** under a new key, `bineye.session`, and
reads the legacy session once, without ever writing it (R2b).

| Page | Covers |
| --- | --- |
| [Document v2](DOCUMENT_V2.md) | `*.words.bineye` files as 2.0 writes them; how v1 is upgraded; errors |
| [Document v1](DOCUMENT_V1.md) | `*.words.bineye` files: 1.5.4, the VS Code extension's template, and the unreleased calculator variant (read and upgraded by 2.0) |
| [Session v2](SESSION_V2.md) | `bineye.session` as 2.0 writes it; how the legacy session is migrated; unreadable values |
| [VS Code view state](VSCODE_VIEW.md) | `bineye.vscode.view`: what a BinEye editor in VS Code keeps in its webview state (view state only; the legacy view part read once) |
| [Copied nodes](CLIPBOARD.md) | What BitsMixer puts on the clipboard for copied nodes, and how it's read |
| [Session v1 (legacy)](SESSION_V1.md) | `bits-sheets-storage`: localStorage and the VS Code webview state (read once by 2.0, never written) |
| [Secrets on this device](DEVICE_SECRETS.md) | `secrets.json`: the secrets the desktop app keeps for all documents, encrypted |
| [Secrets in a document](DOCUMENT_SECRETS.md) | `secrets` in BitsMixer's manifest: the values a document keeps, encrypted with a password |
| [Other persisted data](OTHER_PERSISTED_DATA.md) | The extension's untitled backups, `tool-words-settings` (and its unreadable handling), the theme keys |

## Overview

| Data | Where | Key / name | Format | Hosts |
| --- | --- | --- | --- | --- |
| Document | A file (browser File System Access, desktop `readFile`/`writeFile`, VS Code text document) | `*.words.bineye` (Open also accepts `*.bineye`) | JSON, 2-space indent; 2.0 writes v2, reads v1 and v2 | all |
| Session | `localStorage` | `bineye.session` | session v2: plain JSON wrapping document v2 | browser, PWA |
| Session | the desktop's storage file (`%APPDATA%\BinEye\storage.json`), one JSON object of strings ([Hosts](../HOST.md#the-storage-file)) | key `bineye.session` | same string | desktop |
| Copied nodes | the clipboard: `text/html` | attribute `data-bineye-nodes` | JSON with a version, a BitsMixer manifest and its entries ([Copied nodes](CLIPBOARD.md)) | all |
| VS Code view state | `vscodeApi.getState()` object (per editor) | property `bineye.vscode.view` (unreadable: `bineye.vscode.view.unreadable.<ISO timestamp>`) | plain JSON, view state only ([VS Code view state](VSCODE_VIEW.md)); no session in VS Code | VS Code |
| Legacy session (read once, never written) | `localStorage` / `getState()` object | `bits-sheets-storage` | superjson in superjson | the same hosts |
| Unreadable session | same storage as the session | `bineye.session.unreadable.<ISO timestamp>` | the raw value that couldn't be read | all |
| Unreadable storage file | next to it | `storage.unreadable.<UTC time>.json` | the whole file that couldn't be read | desktop |
| Secrets on this device | next to the desktop's storage file | `secrets.json` (put aside: `secrets.old.<ms>.json`) | JSON, its values encrypted ([Secrets on this device](DEVICE_SECRETS.md)) | desktop |
| Secrets on this device, in VS Code | VS Code's `SecretStorage` | `secret.<id>`, `secrets`, `kept` | JSON ([BitsMixer in VS Code](../bitsmixer/VSCODE.md#secrets)) | VS Code extension |
| What a document may use of them, and its `.env` file | the extension's global storage | `bitsmixer/secret-choices.json` | JSON (the same page) | VS Code extension |
| Secrets in a document | BitsMixer's `manifest.json` ([DOCUMENT.md](../bitsmixer/DOCUMENT.md#the-manifest)) | `secrets` | an object, its values encrypted ([Secrets in a document](DOCUMENT_SECRETS.md)) | all |
| Untitled backups (1.x; read once and cleared by 2.0) | Extension `workspaceState` | `bineye.untitledBackups` | `Record<uri, document text>` | VS Code extension |
| Words settings (branch only) | `localStorage`; the storage file on the desktop | `tool-words-settings` (unreadable: `tool-words-settings.unreadable.<ISO timestamp>`) | JSON | all, VS Code included |
| Appearance | `localStorage`; the desktop's storage file | `joy-mode` | a plain string | all but VS Code |

The desktop app's origin changes per launch (random port), so its localStorage is effectively not kept
between launches: the desktop keeps the session and the settings in its storage file instead (2.0; the
1.5.4 desktop app kept nothing, and there is nothing to migrate).

## Code

| What | Where |
| --- | --- |
| Document codec (all versions in, v2 out) | `src-shared/typescript/format/words/` (`parseDocument`, `serializeDocument`, `toDocumentJson`, `upgradeV1ToV2`; v2 schema and domain types in `schema.ts`) |
| Integers in every document format (`readInt`, `maskInt`, `intToHex`, `IntSchema`, `SafeIntSchema`) | `src-shared/typescript/format/common/` ([STRUCTURE.md](../STRUCTURE.md)) |
| Document v1 reading schema (frozen) | `src-shared/typescript/format/__frozen__/document-v1.ts` |
| Document loading (all entry points) | `src-shared/typescript/tools/words/document-loader.ts` (`tryLoadDocumentData`: `parseDocument` plus the error messages), then `openDocument(DocumentV2)` (`src-app/features/tools/words/stores/sheet-actions.ts`) into the document store |
| Document writing | `useDocumentStore.getState().getDocument()` → `serializeDocument` (Save, and VS Code's `documentChanged`, `src-app/features/tools/words/vscode/channel.ts`) |
| New document | `createEmptyDocument()` (`src-shared/typescript/format/words/new-document.ts`): the VS Code extension's new documents; the app's New makes the same document |
| VS Code view state | codec in `src-shared/typescript/format/vscode-view/`; storage in `src-app/features/tools/words/stores/vscode-view-storage.ts` |
| Session codec (v2 in and out) | `src-shared/typescript/format/session/` (`parseSession`, `serializeSession`, `toSessionJson`, `detectSessionVersion`) |
| Legacy session reader (frozen) | `src-shared/typescript/format/session/legacy/` (own `SuperJSON` instance; plain data, then session v2 through the document v1 → v2 upgrade) |
| Session storage | `src-app/features/tools/words/stores/session-storage.ts` (reading steps, migration, unreadable copies, the snack); host storage in `src-app/utils/store/host-storage.ts`; written by the subscriber in `src-app/features/tools/words/stores/persistence.ts` |
| Words settings reading and writing | `src-app/features/tools/words/stores/words-settings.ts` |
| 1.5.4 code | `git show master:<path>` (master `cf760fa` is 1.5.4) |

Document entry points, all through `tryLoadDocumentData` (and so the codec):

| Entry point | Code | Input | File passed to `openDocument` |
| --- | --- | --- | --- |
| Open (toolbar) | `use-main-toolbar-handler.ts` | file text | `{name, path, handle}` (`path` only on desktop, `handle` only in Chrome and Edge and never in the session) |
| Desktop start arguments | `use-index-controller-handler.ts` | file text | `{name, path}` |
| VS Code custom editor | `src-app/services/vscode/host.ts` (`loadDocument` message, [Hosts](../HOST.md#vs-code)) | the text document's text (an empty text is a new document) | `{name}` from the extension's `fileName`, not unsaved; the restored view state of sheets still in the document is kept |

Document writing: Save / Save As write `serializeDocument`; in VS Code every document change sends
the same text (`documentChanged`, debounced 300 ms) and the extension writes it into the text
document. The extension's "new document" command writes `createEmptyDocument()` (v2); the 1.x
extension wrote a v1 template, which 2.0 reads and upgrades.

## Golden tests

The formats are pinned by tests over committed fixtures (`src-shared/typescript/format/__fixtures__/`,
see its README). Any change to what BinEye reads or writes fails one of them:

| Test | Pins |
| --- | --- |
| `src-shared/typescript/format/words/document-codec.test.ts` | The codec: every legacy fixture upgrades to its expected v2 fixture (`__fixtures__/v2/`); v2 parse → serialize → parse; unknown node types and subtypes; version and value errors; edge normalization; detection |
| `src-shared/typescript/format/words/unknown-fields.test.ts` | A later build's fields on every object and node kind, written back; the known fields left out; a newer `kindVersion` of each kind |
| `src-app/features/tools/words/stores/unknown-fields.test.ts`, `unknown-fields.model.test.ts` | The same fields through each edit of the app, and through seeded random orders of them (`WORDS_NEWER_SEQUENCES` runs more) |
| `src-shared/typescript/format/words/document-reading.test.ts` | What `tryLoadDocumentData` returns for every fixture (all entry points) |
| `src-app/features/tools/words/stores/sheets-store.document.test.ts` | Loading into the stores (the document store, the view state, the bits and calculator stores), saving v2, load → save → load, and load → save giving the v2 fixture |
| `src-shared/typescript/format/session/session-codec.test.ts` | The session codec: every legacy session fixture converts to its session v2 fixture (`__fixtures__/session-v2/`); v2 parse → serialize → parse; detection; view rules; read errors |
| `src-app/features/tools/words/stores/sheets-store.session.test.ts` | The store and storage: legacy migration (written right away, legacy byte-identical), both keys present, unreadable values (new and legacy), newer versions, saving and rehydrating again; in VS Code the view state only (the 1.5.4 view part read once, the `loadDocument` keeping it) |
| `src-shared/typescript/format/vscode-view/vscode-view.test.ts` | The VS Code view state codec; the view part of the 1.5.4 webview state against the view of its session v2 fixture |
| `src-shared/typescript/format/words/new-document.test.ts` | `createEmptyDocument()`: one number sheet, read back through the codec unchanged |
| `src-app/features/tools/words/stores/words-settings.test.ts` | `tool-words-settings`: readable and unreadable values, the shallow merge, the 100 ms write |
| `src-app/features/tools/words/stores/persistence.test.ts` | When the session is written (debounce, flushes), the unsaved flag, the VS Code sync and its load guard |
| `src-app/services/vscode/host.test.ts` | The app's VS Code listener: `ready`, `loadDocument` (replaces the document, keeps view state, sends nothing back), revisions, unreadable text, protocol mismatch |
| `src-app/features/tools/words/stores/words-document.test.ts` | Number-only documents 2.0 writes still open in 1.5.4 (frozen copy of its schema in `src-shared/typescript/format/__frozen__/v1-1.5.4.ts`) |

Behaviour that was known to be wrong was pinned as it was and marked `// R2 changes this:` in the
tests. All of them (documents and sessions) are fixed in 2.0, and the tests assert the corrected
behaviour.

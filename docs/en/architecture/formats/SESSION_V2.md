# Session v2 (`bineye.session`)

The working state BinEye 2.0 restores on start: the open document, the per-sheet view state, the
active sheet, the document file and the unsaved flag. It replaces the legacy
[session v1](SESSION_V1.md) (`bits-sheets-storage`), which 2.0 reads once and never writes (D5).

The document inside is exactly [document v2](DOCUMENT_V2.md), so a session and a document file
saved from the same state hold the same document data.

Fixtures: `src-shared/typescript/format/__fixtures__/session-v2/` (the expected session v2 of each
legacy session fixture).

## Where it is stored

| Host | Storage |
| --- | --- |
| Browser, PWA | `localStorage["bineye.session"]` (the string) |
| Desktop | the storage file, `%APPDATA%\BinEye\storage.json` on Windows: key `bineye.session` of its JSON object (the same string). See [Hosts](../HOST.md#the-storage-file). localStorage is not used: its origin changes on every launch |
| VS Code webview | not stored: the document is the text document, and the webview state keeps the view state only ([VS Code view state](VSCODE_VIEW.md), `bineye.vscode.view`). The 2.0 development builds stored `bineye.session` there; its view part is read once |

The legacy key `bits-sheets-storage` stays where it is, in the same storage (see
[Reading](#reading)).

## Value

Plain JSON (`JSON.stringify`, no indentation, no superjson):

```jsonc
{
  "format": "bineye.session",
  "version": 2,
  "document": { /* document v2, exactly what toDocumentJson() writes */ },
  "view": {
    "activeSheetId": "sheetA0000000000000001",               // or null
    "file": { "name": "Example.words.bineye", "path": "C:\\…" }, // path optional; or null
    "isUnsaved": true,
    "isNew": true,                                           // only when true
    "sheets": {
      "sheetA0000000000000001": {
        "focusedBlock": { "type": "integer", "bits": 32, "index": 1 }, // or null
        "scroll": { "blocks": { "integer:8": 0.25 }, "vertical": 0.5 }, // values may be null
        "flags": ["scroll-lock-horizontal"]
      }
    }
  }
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `format` | `"bineye.session"` | anything else: unreadable |
| `version` | `2` | above 2: unreadable ("newer version"); any other value: unreadable |
| `document` | document v2 JSON | read with the document codec (`parseDocument`). A document the codec refuses makes the session unreadable; a newer document version counts as a newer session |
| `view.activeSheetId` | string or `null` | |
| `view.file` | `{name: string, path?: string, mark?: string}` or `null` | the document file shown in the toolbar; `path` only where the host has file paths (desktop); `mark`, what the file was when BinEye read or last wrote it ([BitsMixer's documents](../bitsmixer/DOCUMENT.md), "A Save when another program has changed the file"). Earlier versions ignore it |
| `view.isUnsaved` | boolean | |
| `view.isNew` | `true`, or absent | the document has no file yet: New made it, or it came from an example. With no unsaved changes it isn't a document to come back to ([State Management](../STATE_MANAGEMENT.md#a-document-nobody-touched)). Earlier versions ignore it |
| `view.sheets` | `Record<sheetId, SheetView>` | number sheets only: calculator zoom and pan are part of the document |

`SheetView`:

| Field | Type | Notes |
| --- | --- | --- |
| `focusedBlock` | `{type: "integer" \| "float" \| "color32", bits: integer, index: integer}` or `null` | the focused word (`index` 0-based, as in `signMap`); `null` when nothing is focused |
| `scroll.blocks` | `Record<"<blockType>:<bits>", number \| null>` | horizontal scroll of each block row, as a ratio from 0 (start) to 1 (end) of its scroll range |
| `scroll.vertical` | number or `null` | vertical scroll of the sheet, as a ratio from 0 to 1 of its scroll range |
| `flags` | string array | the only flag is `scroll-lock-horizontal`; the app ignores others |

Unknown fields of the session and its `view` are ignored when read and not written back. The
`document`'s are kept, as in a file ([Document v2](DOCUMENT_V2.md#unknown-fields)).

## Writing

- The document store's document and the view-state store's state (`sessionFromStores` in
  `session-storage.ts`; see [State Management](../STATE_MANAGEMENT.md)).
- **When:** a subscriber writes the session 250 ms after the document or the view state last
  changed (one write per burst of edits), and at once when the page is hidden or closed
  (`pagehide`, `visibilitychange` to hidden). Each write serializes the whole session. (Before
  R5a: synchronously, on every change of the sheets store.)
- Every number sheet gets a `view.sheets` entry (the defaults when it has none). No file is
  `file: null`.

## Reading

On start, when the stores load (`stores/persistence.ts`, synchronously, before its subscribers
start):

1. **`bineye.session` exists:** it is read.
   - Readable: the document store and the view-state store are restored from it.
   - Not readable (not JSON, another `format`, a `version` other than 2, a `view` that doesn't match
     the format, or a document the codec refuses): see [Unreadable values](#unreadable-values).
     A `version` above 2 (or a document `version` above 2) is unreadable too, with its own message.
   - The legacy key is not read, whatever happens.
2. **Only `bits-sheets-storage` exists:** it is read through the frozen legacy reader and converted
   to session v2, and the result is **written to `bineye.session` right away**. The legacy value is
   never written, changed or removed: it stays as a backup, and keeps 1.5.4 (or an old PWA build)
   working on its own data.
3. **Neither exists:** the store starts empty and nothing is written.

Reading doesn't write `bineye.session` back (except for the one-time migration in step 2).

**View state rules** (applied by the codec on read):

- `view.sheets` entries for sheets that aren't number sheets of the document are dropped.
- Number sheets without an entry get the defaults: nothing focused, no scroll, no flags.
- An `activeSheetId` that isn't in the document becomes the first sheet's id, or `null` when the
  document has no sheets.

The bits and calculator stores are not set by reading; the surface shows the active sheet when
it mounts (`showActiveSheet`), as before.

### Converting the legacy session

The legacy reader (`src-shared/typescript/format/session/legacy/`, frozen) has its own `SuperJSON`
instance with the five legacy custom type names (`bitssheet`, `scrollmap`, `bitint`,
`calculatorsheet`, `signmap`). They deserialize into plain data, with the checks the pre-2.0
`fromJSON` methods made. Then:

| Legacy | Session v2 |
| --- | --- |
| zustand `version: 1` | required; anything else is unreadable |
| each sheet in `state.sheets` (in order) | a sheet of a **v1 document**, which the document codec upgrades to v2 (D10): number sheets as in a 1.5.4 document (`int` as decimal, `signMap` as a record), calculator sheets with their nodes as in the calculator v1 variant (`data.int` as `{value, resolution}`) |
| number sheet `focusedBlock` `[type, bits, index]` | `focusedBlock` `{type, bits, index}`, or `null` when a part is `null` |
| number sheet `scrollMap` | `scroll` (`blocks` from the Map, `vertical`) |
| number sheet `flagOptions` | `flags` |
| `activeSheetKey` | `activeSheetId` |
| `documentFile` (may be absent) | `file` (or `null`) |
| `isUnsaved` (may be absent) | `isUnsaved` (`false` when absent) |

Calculator nodes therefore go through the same v1 → v2 upgrade as a document: `connections` become
`edges`, Integer Words `output-*` keys become `selections`, number values become hex. Session nodes
used to keep every field the app put on them; after the upgrade they keep what document v2 keeps.

## Unreadable values

Nothing BinEye stored is overwritten because BinEye couldn't read it.

- **`bineye.session` unreadable:** the raw value is copied unchanged to
  `bineye.session.unreadable.<ISO timestamp>` (for example
  `bineye.session.unreadable.2026-10-27T12:46:51.495Z`), in the same storage (localStorage, the
  desktop's storage file). The store starts empty and a snack says that the previous session couldn't be
  restored and was kept (or that it was saved by a newer version). Then the app continues normally:
  the next write writes `bineye.session`.
  - If the app restarts before anything is written, the same value is still under
    `bineye.session`. It isn't copied again when an `…unreadable.*` key already holds exactly that
    value; the snack is shown again.
- **Legacy value unreadable** (not superjson, an unknown custom type name, a sheet the old
  `fromJSON` rejected, a document part the v1 schema refuses): no copy, since the legacy key is never
  written. The store starts empty and the same snack is shown. Nothing is written until the first
  change; the legacy value stays as it is.
- **A session that crashes the app.** A render error shows a plain error page (the app's top-level
  error boundary) with **Reload** and **Start with an empty session**. The second copies the
  stored `bineye.session` unchanged to `bineye.session.crashed.<ISO timestamp>`, stores an empty
  session (no sheets) under `bineye.session`, stops writing the session and reloads. An empty
  session is stored rather than none, so the legacy key isn't migrated again. In VS Code the page
  offers Reload only: the file is the source there, and there is no session. Unsaved work that was open while
  another tool stopped comes back at a later start, and BitsMixer's document is put aside
  ([State management](../STATE_MANAGEMENT.md), "Start with an empty session").
- **Desktop: a storage file that can't be read at all** (not a JSON object of strings): the host
  keeps the whole file aside as `storage.unreadable.<UTC time>.json`, and the app starts empty with
  the same snack ([Hosts](../HOST.md#the-storage-file)).
- There is no "export raw data" action yet (R6). The unreadable and crashed keys are never removed
  by the app.

The snack is shown when the app mounts (the store reads the session before the snackbar exists).
Messages: `messages.session.restore.unreadable` and `messages.session.restore.newerVersion`.

## VS Code

There is no session in VS Code. The webview state holds the view state only
([VS Code view state](VSCODE_VIEW.md)): on the first start of an editor, the view part of a legacy
`bits-sheets-storage` (or of a `bineye.session` from a 2.0 development build) is read once. The
document comes from the text document, after the webview reports `ready` and after every change of
the text document that the webview didn't make ([Hosts](../HOST.md#vs-code)). Loading it:

- replaces the sheets with the document's, but **keeps the restored view state** (focus, scroll,
  flags) of number sheets whose id is still in the document; new sheets get the defaults;
- keeps the active sheet when the document still has it, otherwise the first sheet;
- sets the file name to the `fileName` the extension sends (`Example.words.bineye`, or
  `Untitled-1` for a new document); `isUnsaved` stays `false` (the text document
  tracks unsaved changes in VS Code).

## Code

| What | Where |
| --- | --- |
| Codec: `parseSession`, `serializeSession`, `toSessionJson`, `detectSessionVersion`, view rules | `src-shared/typescript/format/session/` (plain TypeScript and zod/mini, no app imports) |
| Legacy reader (frozen): `readLegacySession` (plain data), `legacySessionToV2`, `parseLegacySession` | `src-shared/typescript/format/session/legacy/` |
| Storage: the reading steps, migration, unreadable copies, the notice; session ↔ stores (`sessionFromStores`, `restoreSession`) | `src-app/features/tools/words/stores/session-storage.ts` |
| When it is written (the subscriber, the flushes) | `src-app/features/tools/words/stores/persistence.ts` |
| Host storage (localStorage, the desktop's storage file or VS Code state), `keepUnreadable` | `src-app/utils/store/host-storage.ts`; the desktop's file in `desktop-storage.ts` and `src-bin/infrastructure/HostStorage.cpp` |
| VS Code document load; the view state | `src-app/services/vscode/host.ts`; `src-app/features/tools/words/stores/vscode-view-storage.ts` |

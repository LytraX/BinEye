# VS Code view state (`bineye.vscode.view`)

What a BinEye editor in VS Code keeps in its webview state: the active sheet and the number sheets'
focus, scroll and flags. VS Code only. The document is never stored here: it always comes from the
text document ([Hosts](../HOST.md#vs-code)). Introduced in 2.0 (task 40); it replaces the copy of
the session that 1.x (`bits-sheets-storage`) and the 2.0 development builds (`bineye.session`) kept
in the webview state.

Tests: `src-shared/typescript/format/vscode-view/vscode-view.test.ts`. The view read from the 1.5.4 fixture
`1.5.4/vscode-state.json` must equal the view of its session v2 fixture
(`session-v2/1.5.4/vscode-state.session.json`), so this format has no fixture of its own.

## Where it is stored

`vscodeApi.getState()["bineye.vscode.view"]`: a property of the webview state object, holding the
string. The state object is read, the property set and the object passed back to `setState`.

VS Code keeps the webview state per editor (tab): it survives hiding the tab and reloading the
window, and is dropped when the tab is closed. Two editors of one file (a split) have their own.

## Value

Plain JSON (`JSON.stringify`, no indentation):

```jsonc
{
  "format": "bineye.vscode.view",
  "version": 1,
  "view": {
    "activeSheetId": "sheetA0000000000000001", // or null
    "sheets": {
      "sheetA0000000000000001": {
        "focusedBlock": { "type": "integer", "bits": 32, "index": 1 }, // or null
        "scroll": { "blocks": { "integer:8": 40 }, "vertical": 120 },   // values may be null
        "flags": ["scroll-lock-horizontal"]
      }
    }
  }
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `format` | `"bineye.vscode.view"` | anything else: unreadable |
| `version` | `1` | above 1: unreadable ("newer version"); any other value: unreadable |
| `view.activeSheetId` | string or `null` | |
| `view.sheets` | `Record<sheetId, SheetView>` | number sheets of the document only; `SheetView` is exactly session v2's ([Session v2](SESSION_V2.md#value)) |

## Reading

When the app starts in a webview (before the document arrives):

1. `bineye.vscode.view` is read when it exists. A value that can't be read is copied unchanged to
   `bineye.vscode.view.unreadable.<ISO timestamp>` (as for the session, `keepUnreadable`), and the
   editor starts with the defaults. No notice: only view state is lost.
2. Only when it doesn't exist, the view part of an older state is read **once**:
   - `bineye.session` (2.0 development builds): read with the session v2 reader; its `view`'s
     `activeSheetId` and `sheets` are kept. The property is then removed (it held a copy of the
     document, and was never released).
   - otherwise `bits-sheets-storage` (1.x): read with the frozen legacy reader
     ([Session v1](SESSION_V1.md)); the active sheet and each number sheet's focus, scroll and flags
     are kept. The property is never written, changed or removed (D5).

   The result is written to `bineye.vscode.view` right away, so the older value isn't read again.
   An older value that can't be read is left as it is; the editor starts with the defaults.
3. The view state goes into the view-state store. When the document arrives (`loadDocument`), the
   active sheet stays if the document has it, and number sheets still in the document keep their
   view state; other entries are dropped.

## Writing

250 ms after the view state or the document last changed, and when the page is hidden or closed
(the session subscriber in `persistence.ts`, which writes this value instead of the session in VS
Code). `view.sheets` holds the entries of the document's number sheets.

## Code

| What | Where |
| --- | --- |
| Codec: `parseVscodeView`, `serializeVscodeView`, `vscodeViewFromSession` | `src-shared/typescript/format/vscode-view/` |
| Reading (with the one-time migration), writing, restoring | `src-app/features/tools/words/stores/vscode-view-storage.ts` |
| Tests | `src-shared/typescript/format/vscode-view/vscode-view.test.ts`, `src-app/features/tools/words/stores/sheets-store.session.test.ts` (VS Code) |

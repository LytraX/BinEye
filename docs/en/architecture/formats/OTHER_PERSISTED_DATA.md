# Other Persisted Data

## VS Code extension: `bineye.untitledBackups`

Stored by the extension (not the app) in `context.workspaceState` under `bineye.untitledBackups`
(`src-vscode/src/editors/words-editor-provider.ts`).

- Value: `Record<string, string>`: the untitled document's URI (`uri.toString()`) → the document text.
  The text is a [document](DOCUMENT_V1.md) as it was in the editor (the extension template, or what the
  webview wrote).
- Written for untitled `*.words.bineye` documents: when the editor opens one that has content, and on
  every change.
- The entry is removed when the document is saved.
- Read when the extension starts. When the editor opens an **empty** untitled document that has a
  backup, the backup is written into the document and sent to the webview.

## Words settings: `tool-words-settings` (feature/calculator only)

`src-app/features/tools/words/stores/words-settings.ts`: a small zustand store (before R5a,
valtio with `valtio-persist`; the stored data and the timing are the same).

```json
{ "sheets": { "calculator": { "dragLock": true, "exportPngScale": 2 } } }
```

- `exportPngScale` (optional, export task 27): the Export menu's PNG scale, 1–4. Written only once
  a scale is chosen. When it is absent (values stored before it, and the defaults) or not one of 1,
  2, 3, 4, it reads as 2 (`exportPngScale()` in the store).

- Stored in `localStorage` in the browser, the PWA and VS Code (in VS Code, unlike the session, not in
  the webview state). On the desktop it is a key of the storage file, like the session
  ([Hosts](../HOST.md#the-storage-file)).
- Written 100 ms after a change, or right away when the storage is flushed (the page is hidden, the
  desktop window is closing); nothing is written until the first change.
- Read once, when the module loads (synchronously). The stored object is merged over the defaults
  with a **shallow** spread: a stored `sheets` replaces the whole default `sheets`, so a setting added to
  the defaults later is missing for users who already have a stored value.
- Serialization is plain JSON (`JSON.stringify` of the settings data).

**Unreadable values.** A stored value that isn't JSON, isn't a JSON object, or has a `sheets` (or
`sheets.calculator`) that isn't an object is unreadable:

- the raw value is copied unchanged to `tool-words-settings.unreadable.<ISO timestamp>` in the
  same storage (not copied again when such a key already holds exactly that value, for example after
  a restart without a change);
- the defaults are used, and the app starts normally. No snack is shown;
- `tool-words-settings` itself is left as it is until the first settings change writes it.

Before 2.0, an unreadable value made valtio-persist's `persist()` reject, so the module's
top-level `await` threw and the app didn't start.

## Theme

MUI Joy's `CssVarsProvider` (`src-app/app.tsx`, `defaultMode="dark"`) keeps its own keys in
`localStorage`: `joy-mode`, `joy-color-scheme-light` and `joy-color-scheme-dark`. Each is written with
its default on start when it is absent. They are not app data: there is no mode switch in the UI, and nothing needs to
migrate them. They stay in `localStorage` on the desktop too (not in its storage file), so there they
are written again on every launch.

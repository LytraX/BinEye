# Other Persisted Data

## VS Code extension: `bineye.untitledBackups` (1.x, read once)

Stored by the 1.x extension (not the app) in `context.workspaceState` under
`bineye.untitledBackups`. 2.0 never writes it: VS Code's hot exit keeps untitled documents.

- Value: `Record<string, string>`: the untitled document's URI (`uri.toString()`, e.g.
  `untitled:Untitled-1.words.bineye`) → the document text, a [document](DOCUMENT_V1.md) as it was in
  the editor (the 1.x template, or what the webview wrote).
- 1.x wrote an entry for untitled `*.words.bineye` documents when the editor opened one with
  content and on every change, and removed it when the document was saved, so entries of documents
  closed without saving stayed.
- **2.0** (`src-vscode/src/editors/legacy-backups.ts`): at activation the key is read once into
  memory and cleared from the workspace state. A value that isn't an object of strings, and empty
  texts, hold nothing. When an editor opens an **empty** untitled document that has an entry, the
  text is written into the document (it shows as unsaved, and the codec upgrades it on the first
  edit or save); an entry is dropped when its document opens in any other state, and the rest are
  gone with the session ([Hosts](../HOST.md#state)).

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

## BitsMixer settings: `tool-bitsmixer-settings` (task 114 fix 1)

`src-app/features/tools/bitsmixer/stores/bm-settings.ts`: a small zustand store, kept and written as
Words' settings are (above: the same storage per host, 100 ms after a change, nothing until the
first change, read once when the module loads).

```json
{ "sheet": { "dragLock": true } }
```

- `sheet.dragLock`: the sheet's Drag Lock (dragging the empty ground pans it), `true` by default.
- Read per setting, not by a spread: a stored `sheet` without a setting, or with one of the wrong
  type, reads that setting's default.
- **Unreadable values:** not JSON, not an object, or a `sheet` that isn't an object: the raw value
  is copied to `tool-bitsmixer-settings.unreadable.<ISO timestamp>` (`keepUnreadable`, as Words'),
  and the defaults are used.

## Theme

MUI Joy's `CssVarsProvider` (`src-app/app.tsx`, `defaultMode="dark"`) keeps its own keys in
`localStorage`: `joy-mode`, `joy-color-scheme-light` and `joy-color-scheme-dark`. Each is written with
its default on start when it is absent. They are not app data: there is no mode switch in the UI, and nothing needs to
migrate them. They stay in `localStorage` on the desktop too (not in its storage file), so there they
are written again on every launch.

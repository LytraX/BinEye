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
{
  "embedAddedMaxBytes": 16777216,
  "sheet": { "dragLock": true, "insertConverters": true },
  "picker": { "width": 232, "open": true, "folded": [] }
}
```

- `embedAddedMaxBytes` stores the **Embed added files up to** threshold in bytes. Its default is
  16 MiB (also used for older settings without the field). Numeric values are rounded and clamped
  to 0 through 256 MiB. At 0, newly picked File nodes always link. An Input's *Load file…* and
  *Update from the file* use the greater of this setting and 16 MiB. Existing source modes stay
  as saved.
- `sheet.dragLock`: the sheet's Drag Lock (dragging the empty ground pans it), `true` by default.
- `sheet.insertConverters` (task 136): *Converters*, beside Drag Lock: a wire from bytes into a
  port that takes text gets a Decode text chip; off, it's refused with its hint. `true` by default;
  a value stored before it has its default.
- `picker` (task 128): the ops panel beside the sheet ([BitsMixer UI](../bitsmixer/UI.md#the-picker)),
  a preference, never in the document:
  - `width`: its width in CSS pixels, 200 to 420, `232` by default. A number outside the limits is
    clamped (and rounded); anything else reads `232`;
  - `open`: `true` (the default) open, `false` closed to its rail;
  - `folded`: the keys of the groups folded (`inputs`, `monitors`, or a category such as `encode`),
    `[]` by default. Anything but an array reads `[]`; the strings in it are kept, once each, and
    other items are dropped. A key not listed is open, so a category added later starts open, and a
    key no longer a group does nothing.
- Read per setting, not by a spread: a stored `sheet` or `picker` without a setting, or with one of
  the wrong type, reads that setting's default; a value stored before task 128 (no `picker`) reads
  the picker's defaults. The settings are written together.
- **Unreadable values:** not JSON, not an object, or a `sheet` or a `picker` that isn't an object:
  the raw value is copied to `tool-bitsmixer-settings.unreadable.<ISO timestamp>`
  (`keepUnreadable`, as Words'), and the defaults are used.
- **Per host:** as Words' settings (above): `localStorage` in the browser and the PWA, and in VS
  Code the webview's `localStorage` (one value for the profile's BitsMixer editors, kept after an
  editor is closed and the window reloaded; not in the document or the webview state); on the
  desktop a key of the storage file.

## Theme

MUI Joy's `CssVarsProvider` (`src-app/app.tsx`, `defaultMode="dark"`) keeps its own keys in
`localStorage`: `joy-mode`, `joy-color-scheme-light` and `joy-color-scheme-dark`. Each is written with
its default on start when it is absent. They are not app data: there is no mode switch in the UI, and nothing needs to
migrate them. They stay in `localStorage` on the desktop too (not in its storage file), so there they
are written again on every launch.

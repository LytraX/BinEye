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

`src-app/features/tools/words/stores/words-settings.ts`, through `valtio-persist` with its defaults
(localStorage, JSON serialization, shallow merge, 100 ms debounce).

```json
{ "sheets": { "calculator": { "dragLock": true } } }
```

- Stored in `localStorage` in every host, VS Code included (unlike the session).
- Written 100 ms after a change; nothing is written until the first change.
- Read once, when the module loads (a top-level `await`). The stored object is merged over the defaults
  with a **shallow** spread: a stored `sheets` replaces the whole default `sheets`, so a setting added to
  the defaults later is missing for users who already have a stored value.
- Serialization is plain JSON (`createSettingsSerializer` in
  `src-app/features/tools/words/stores/words-settings-serializer.ts`, passed to `persist()`; it writes
  what valtio-persist's default JSON serializer writes for this plain data).

**Unreadable values.** A stored value that isn't JSON, isn't a JSON object, or has a `sheets` (or
`sheets.calculator`) that isn't an object is unreadable:

- the raw value is copied unchanged to `tool-words-settings.unreadable.<ISO timestamp>` in
  localStorage (not copied again when such a key already holds exactly that value, for example after
  a restart without a change);
- the defaults are used, and the app starts normally. No snack is shown;
- `tool-words-settings` itself is left as it is until the first settings change writes it.

Before 2.0, an unreadable value made `persist()` reject, so the module's top-level `await` threw and
the app didn't start.

## Theme

MUI Joy's `CssVarsProvider` (`src-app/app.tsx`, `defaultMode="dark"`) keeps its own keys in
`localStorage`: `joy-mode`, `joy-color-scheme-light` and `joy-color-scheme-dark`. Each is written with
its default on start when it is absent. They are not app data: there is no mode switch in the UI, and nothing needs to
migrate them.

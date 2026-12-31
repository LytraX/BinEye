# Settings

The user's preferences, and the app state kept beside them (a panel's width, the last tool), on
every host: one layer (`src-app/utils/store/settings/`), one screen (`/settings`), and in VS Code
VS Code's own Settings. Where each stored key lives, value by value:
[OTHER_PERSISTED_DATA.md](formats/OTHER_PERSISTED_DATA.md).

## Show tooltips

In General, below Updates. The `tooltip-settings` store keeps `showTooltips` (on when absent).
A change reaches open tabs and windows through the settings host. A desktop window without the focus
shows hints too and isn't told of another window's change, so it reads the settings again as a hint
opens. Only an open hint observes the switch: the sheet, its ports and the Tree's rows don't.
See [Tooltip kinds](STRUCTURE.md#tooltip-kinds).

## Appearance

*System*, *Light* or *Dark*, in General above Show tooltips (`src-app/utils/store/appearance.ts`). It's
kept as a plain string under `joy-mode`, the key that Joy, the UI library, reads at its start.

- **Nothing stored** is a first start: *System*, written at once. A BinEye before this setting had only
  the dark look and stays dark: on the web Joy had written `dark` itself, and on the desktop a storage
  file with other values and without this key means the same.
- **A change** shows at once, everywhere, without a reload: the page's `data-joy-color-scheme` changes,
  the style sheets follow by themselves and what is drawn on a canvas is drawn again
  ([Colours](COLOURS.md)). `AppColours` (`src-app/ui/app-colours.tsx`) passes the choice to Joy.
- **Before the app runs** the same choice is read by index.html's inline script, for the first frame
  ([Loading](LOADING.md#light-and-dark)), and by the desktop's host, for the window before there is a page
  ([Host](HOST.md#light-and-dark)). A change to what is stored goes into all three.
- **VS Code** has no such setting. BinEye is light or dark as VS Code's theme is, from the classes that
  VS Code keeps on the page's body (`vscode-light`, `vscode-high-contrast-light`).

## Applications menu

In General, below Recent documents, and only in the AppImage. Nothing is stored: the host says what the
menu has ([The applications menu](HOST.md#the-applications-menu)).

## The layer

A tool's settings are one **key** (`tool-words-settings`, `tool-bitsmixer-settings`; the app's own
are `app-settings`; Words' pinned monitors have a key of their own, `tool-words-pins`, and so have the
panes that each tool's are in, `tool-words-panes` and `tool-bitsmixer-panes`), described by
a `SettingsDefinition` (`schema.ts`): the key, the version of its shape, a function giving the
defaults, a `fix` for the limits, and in VS Code the leaves that are VS Code settings.
`createSettingsStore(definition, host, actions)` (`settings-store.ts`) gives a zustand store of
the value with the tool's actions; the tool's code reads and changes the store as any other.

- **Read once**, synchronously, when the store is made (the module loads): the stored value is
  merged over the defaults **deeply**, leaf by leaf. A leaf that is missing, or of another type
  than its default, reads the default, so a setting added later gets its default inside an older
  stored object. Keys the defaults don't have are left out of the value (and kept in storage,
  below).
- **Limits:** `fix` clamps numbers to their limits (rounded where they are whole) and sets a
  value that isn't one of a choice's values (the PNG scale) back to its default.
- **Unreadable:** a stored value that isn't JSON, isn't an object, or has something else than an
  object where the defaults have one (`sheets`, `picker`) is unreadable. The raw text is copied,
  unchanged, to `<key>.unreadable.<ISO timestamp>` in the same storage (not again when such a key
  already holds exactly that text), the defaults are used, the app starts normally, and no snack
  shows. The key itself is left as it is until the next change writes it.
- **Written** 100 ms after a change, or at once when the storage is flushed (the page hidden, the
  desktop window closing). Only the leaves that changed are written, over the value stored now, so
  two windows that change different settings keep both changes, also when they write at the same
  moment ([Keeping in step](#keeping-in-step)).
- **A change made elsewhere** (another tab, another window, VS Code's Settings) is read again and
  applied to the store without being written back. `store.refresh()` takes it in at once, for a change that is
  made from the value: on the desktop another window's isn't told of.

### The schema and its version

The stored object carries `version` (1 for every key) before its settings:

```json
{ "version": 1, "sheets": { "calculator": { "dragLock": true, "exportPngScale": 2 } } }
```

- A value without `version` (4.2.x and before) or with any version is read the same way: over the
  defaults. `version` is never a setting.
- A write keeps the higher of the stored version and the app's, and the leaves the stored object
  has that this app doesn't know (a later version's): an older app running beside a newer one
  doesn't erase the newer one's settings.
- **The rule:** adding a setting, or a choice, keeps the version (the deep merge gives older
  values the default). A change an older app would read wrongly (a leaf that changes its meaning or
  its type) takes a **new key** instead, read from the old one once.

### Entries by id

A key can hold objects whose keys are ids, such as one entry for each sheet: `entries` in its
definition gives their paths, and the defaults have an empty object there. Their entries are read as
they are stored, as no default says which there are. The key's `fix` leaves out the ones it can't
use, and says how many are kept. An entry is one leaf: it is written whole, and one that is removed
goes out of the stored object. So two windows that change different entries keep both. In every other
object, a key the defaults don't have is left out of the value, as above.

### Hosts

`settingsHost` (`index.ts`) is chosen by where the app runs:

| Host | Where a key is kept | A change made elsewhere |
|---|---|---|
| Web, PWA | `localStorage` | the `storage` event (other tabs) |
| Desktop | the [storage file](HOST.md#the-storage-file) | read again when the window gets the focus or shows, at the start of each settings write, and before each write of the file, each time only if another window wrote the file since (its change stamp); every key another window changed is taken in; a file gone or kept aside takes nothing away |
| VS Code | VS Code's configuration (the settings) and the extension's `globalState` (the rest) | `bineye.settings.changed` from the extension |

The installed app (the PWA, `display-mode: standalone`) asks for persistent storage
(`navigator.storage.persist()`, `utils/store/persistent-storage.ts`) at start when its storage isn't
persistent yet, once ever: `bineye.persistentStorageAsked` in `localStorage` records that it asked,
whatever the answer. A browser tab never asks at start, so no browser shows a prompt to a page
opened for a moment. General's About says whether the storage is kept.

A plain string (the last tool) goes through the host's `readText`/`writeText`, without the schema.

## VS Code

The settings are VS Code settings (`contributes.configuration` in `src-vscode/package.json`,
category **Words** and **BitsMixer** under the extension):

| Setting | Type | Default | The app's value |
|---|---|---|---|
| `bineye.showTooltips` | boolean | `true` | Show help on hover and keyboard focus |
| `bineye.words.calculator.dragLock` | boolean | `true` | A drag on the calculator's empty canvas pans it; off, it selects nodes |
| `bineye.words.calculator.exportPngScale` | integer 1–4 | `2` | Words' PNG export scale |
| `bineye.bitsmixer.sheet.dragLock` | boolean | `true` | The same on a BitsMixer sheet |
| `bineye.bitsmixer.sheet.converters` | boolean | `true` | Converters (`sheet.insertConverters`) |
| `bineye.bitsmixer.sheet.exportPngScale` | integer 1–4 | `2` | BitsMixer's PNG export scale |
| `bineye.bitsmixer.embedAddedFilesUpTo` | number 0–256, MiB | `16` | *Embed added files up to* (stored in bytes) |

- **Scope `application`:** the settings are the user's, one value for every window and workspace.
  A workspace's `settings.json` can't change them, so the value the app writes (to the user's
  settings) is always the one in effect. VS Code shows them as "Applies to all profiles".
- **The rest of a key** (the picker's and the sidebar's state, Words' pinned monitors, the last tool) is app state, kept in
  the extension's `globalState` under `bineye.appState`, by key. It isn't a setting: VS Code's
  Settings never show it.
- **Load:** the extension puts the current values in the webview's HTML (a `<meta
  name="bineye-settings">` with the settings, the state, the keys migrated and the settings the user
  has set), so the stores read them synchronously as on the other hosts. The page then posts
  `bineye.settings.ready` and gets the values again, for a change made while it loaded.
- **A change in the app** posts `bineye.settings.update`; the extension writes each setting with
  `update(name, value, ConfigurationTarget.Global)`, only when it differs from the current value
  (counting the writes still in flight, and checked again right before the write), and the state in
  `globalState`.
- **A change of the configuration** (the Settings editor, `settings.json`, or one of those writes)
  fires `onDidChangeConfiguration` in every window's extension host; the extension sends the values
  to every open webview, which applies them without posting back: no loop. State changes go to every
  webview too, the sender included.
- **A hand edit** that isn't valid (a string where a number goes, a size off the limits) reads as
  the default in the app; nothing is written back.
- **Migration** (once per key): before this, the settings were in each webview's `localStorage`.
  The first time a key is read in a webview, if the extension hasn't moved that key yet, the page
  posts the values it finds there (`bineye.settings.migrate`); the extension writes those that
  differ from the defaults and that the user hasn't set (`inspect().globalValue` is undefined), puts
  the state in `globalState` if none is there, and records the key in `globalState`
  (`bineye.settings.migrated`). It logs the move in the **BinEye Settings** output channel. An
  unreadable old value moves nothing. The old `localStorage` value is left as it was.
- **BinEye: Settings** (`bineye.settings`) opens VS Code's Settings on `@ext:<publisher>.<name>`;
  if that fails, on a search for `bineye`; it never fails itself. The channel logs which.
- **`/settings`** isn't reachable in VS Code (there's no sidebar, and the route sends `/`).

APIs (all stable, before the extension's `engines.vscode` of `^1.90`):
`workspace.getConfiguration`, `WorkspaceConfiguration.get`/`inspect`/`update`,
`ConfigurationTarget.Global`, `workspace.onDidChangeConfiguration` with `affectsConfiguration`
(all 1.x from the start), `ExtensionContext.globalState` (1.x), `ExtensionContext.extension` (1.55),
`window.createOutputChannel(name, { log: true })` (1.74), and the command
`workbench.action.openSettings` with a query (1.x). In the manifest: `markdownDescription`,
`enumDescriptions`, `enumItemLabels`, `order` and `scope` (a VS Code that doesn't know one of them
ignores it).

## Keeping in step

| Host | Two at once | How |
|---|---|---|
| Web, PWA | tabs | the `storage` event: each other tab re-reads the key and applies it. A change that another tab's write took back is written again |
| Desktop | windows (each its own process, one storage file) | the window re-reads the file (`window.bineye.readStorage()`) when it gets the focus or shows; a setting changed in another window shows when the user comes back to this one. A write is refused when the file changed since it was read; the changes are then made again on what the other window wrote |
| VS Code | webviews, in every window | `onDidChangeConfiguration` in each window's extension host; state by `bineye.settings.changed`. A change that another window's write took back is written again |

**Two that write at the same moment.** A key is stored as one text, so a write made from a copy that is
a little old would put another's change back as it was:

- **Desktop:** the layer writes through `DesktopStorage.update`, which gives the change the value to
  make it in, and gives it another window's when that one was written meanwhile. The change works from
  that value alone and does nothing else, as it can run more than once.
- **Web:** tabs in processes of their own each have a copy of `localStorage` that is a few
  milliseconds behind. A lock doesn't help, since the copy can be behind after the lock is given. For
  half a second after its own change, a tab looks at what the others write, and a leaf that is back at
  its old value is written again, once (`web-host.ts`).
- **VS Code:** the webviews of one window write through one `SettingsSync`, one after the other. Two
  VS Code windows each have a copy of the extension's `globalState`, one value with every key's state,
  and each write `settings.json` as a whole. The extension looks at its change 0.3 and 1 second later
  and writes it again when it is back at an old value, three times at most.
- **What is left:** two that set the same leaf keep the last one written. And VS Code itself can
  refuse a write of `settings.json` when another of its windows writes the file at that moment. The app
  then shows the value in effect, and VS Code takes no more settings from that window until its
  `settings.json` is saved or reverted there.

The model test (`settings.model.test.ts`) runs seeded random sequences of changes, reloads,
storage events, configuration edits and migrations over two pages, on the web host and on VS
Code's (with fakes of VS Code's configuration, `globalState` and the messages, and the extension's
own `SettingsSync`), and checks each page against a plain model. Two desktop windows, and two tabs,
also write at the same moment in it; two VS Code windows do in `settings-sync.test.ts`.

## The screen

`/settings/<section>` (`/settings` is General), `features/settings/`, on the components in
`src-app/ui/settings-page/`:

- **Layout:** on Joy's components. On the left, on the darker body colour: the gear and *Settings* (`title-lg`, dimmed), a divider, then the
  section list (Joy's vertical `Tabs`) held against the page, with the groups *App* and *Tools*.
  The chosen section's tab has the page’s colour (`app.settings.page`), rounded corners on
  its left only and a bold label, so it opens into the page. The page scrolls on its own, its top
  and right padding growing with the window. A plain × with **ESC** under it, fixed near the top
  right, further in on a wide window. Choosing a section swaps the page in place: the screen stays
  mounted (no fade), the list keeps its scroll and focus.
- **Type:** Joy's own scale: section titles `h4` (20 px), group titles `title-md` (16 px), a row's
  label `FormLabel` and hint `FormHelperText` (14 px), the tabs 14 px.
- **Close** (the ×, or Escape when no menu is open) goes back to the page the screen was opened
  from, a tool as it was (the tools stay mounted), or to `/` when the screen was opened directly.
  Switching sections replaces the history entry, so Close is always one step.
- **Rows:** `SettingRow`, a Joy `FormControl` with the label and hint on the left and the control
  on the right, rows divided by `OptionDivider`. Every on/off setting is a `SettingSwitch` (Joy's
  large switch, green with a check when on); a choice of a few values is Joy's
  `ToggleButtonGroup` (`md`, the chosen one filled), a longer one `MenuSelect` (the app's own
  menu). A change applies at once and shows in the open tool.
- **General** has the app's own settings: *Updates* ([UPDATES.md](UPDATES.md)), with the choice,
  *Check now* and what the last check said. A copy that doesn't check has one line instead, saying
  who updates BinEye. On the desktop, *Keep a list of recent documents* ([the
  list](START_SCREEN.md#recent-documents)). Then *About*.
- **Agents** (the desktop app only: the web and VS Code have no server for agents):
  - *Let agents use BinEye*, off at first, with what an agent may then do under it; *Set up an agent* (Claude Code's command, and the JSON other
    clients take, each with a copy button, which also turns the switch on); and the *Allowed agents*, the names the user answered
    *Always allow* for, each with a × ([MCP.md, In the app](MCP.md#in-the-app)). A build
    without the engine has none of these (`features/settings/agents-use.tsx`).
  - The folders an AI agent may use, each to be read, or read and written, with *Add folder* (the
    system's folder dialog, the host's `showFolderDialog`) and a × to remove one. Both servers read
    them at each path they're asked for (src-shared/cpp/headless/folders.cpp).
  - All are keys of the storage file ([Other persisted data](formats/OTHER_PERSISTED_DATA.md)).
- **Secrets** (the desktop app only: `register-secrets.ts` adds the section when the window has `bmDeviceSecrets`;
  `features/settings/secrets-section.tsx`):
  - The names of the secrets kept on this device and when each was changed, with *Add…*, *Change the value…* and *Delete…*.
    No value ever comes to this page: the host's `list` has none.
  - *How they are protected*, *This computer* or *Master password* (`SettingOptions`, a choice whose options each have a
    line of words). *This computer* is off when the system can't keep a key, and says why. With a password there are
    *Change the password…* and *Lock now*. Another password, and *This computer* in its place, need the current one, also
    while the window is unlocked: the host refuses them without it.
  - Secrets that can't be opened stay in the list by name. Above it are the reason, *Try again* and *Start an empty
    list…*, which keeps the old file. The file of a newer version has only *Try again*.
  - The page's side of the store is `features/secrets/`: `device-store.ts` has the list and tells the open document of a
    change, `device-dialogs.ts` has the questions. The Secret nodes use both. The list is read again when the window
    gets the focus, for another window's change. A wait for the system's own question can be given up.
- **Opening it:** the gear at the bottom of the sidebar (web, PWA, desktop) opens General, and is
  selected while the settings show; code opens a section with `useOpenSettings()(sectionId)`.

### How a tool adds a section

A tool registers its section from its own folder, in `features/tools/<tool>/settings/register.ts`
(picked up by `features/tools/settings-sections.ts`, a Vite glob, so the screen has no list of
tools):

```ts
registerSettingsSection({
  id: 'bitsmixer', // its URL: /settings/bitsmixer
  titleKey: 'tools.bitsmixer.settings.title',
  icon: BitsMixerIcon,
  group: 'tools',
  order: 2,
  load: () => import('./bm-settings-section').then(m => m.BmSettingsSection),
});
```

`register.ts` stays small (no import of the tool's code): the page loads when the section first
shows, so a tool with a chunk of its own (BitsMixer) doesn't come into the main bundle with its
section. Its settings themselves are a key of the layer, with a `vscode` map when they are VS Code
settings too (and the matching entries in `src-shared/typescript/settings/vscode-settings.ts` and
the extension's manifest).

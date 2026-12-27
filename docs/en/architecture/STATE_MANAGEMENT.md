# State Management

How the Words tool holds the open document and its view state, how views read them, how edits
flow, and what persists them. Read this before adding a store, an action, or anything that writes
to storage or VS Code. The stored formats are in [Formats](formats/README.md); the calculator's
graph and values in [Graph and Values](sheets/calculator/GRAPH.md); what the bits sheet does in
[Bits Sheet](sheets/bits/BITS_SHEET.md).

## The rule

**The document has one source of truth: the document store.** Its state is the v2 document data
exactly as the codec returns it. Views read it by sheet id; every edit goes through its actions.
Nothing else holds a copy of a sheet, so two views can't disagree.

Side effects (the session, the history, VS Code, the unsaved flag) are subscribers. Actions never call storage
or `postMessage`.

## Stores

All in `src-app/features/tools/words/stores/`, zustand 4 (the document and view-state stores with
the immer middleware).

| Store                                         | Holds                                                                                                                                                                                         | Persisted                                                                       |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `document-store.ts` (`useDocumentStore`)      | `{ sheets: Record<SheetId, SheetV2>, sheetOrder: SheetId[] }`: document v2 data, plain (`bigint` integers, no classes), frozen by immer                                                       | in the session's `document`, and in document files                              |
| `view-state-store.ts` (`useViewStateStore`)   | `activeSheetId`, `file` (`{ name, path? }`), `isUnsaved`, `isNew` (no file yet), and per number sheet `sheets[id]`: `focusedBlock`, `scroll`, `flags` (session v2's `SheetViewV2`)            | the session's `view`                                                            |
| `calculator-store.ts` (`useCalculatorStore`)  | calculator UI: `sheetId` (the calculator sheet the view shows), connection drag, hovered port, Space, the selected nodes, z-order, menus                                                      | no                                                                              |
| `bits-store.ts` (`useBitsStore`)              | number sheet view UI: `sheetId` (the number sheet the bits view shows), `shown` (bumped each time a sheet is shown), whether the rows and groups scroll (see [Number sheets](#number-sheets)) | no                                                                              |
| `words-settings.ts` (`useWordsSettingsStore`) | settings (`sheets.calculator.dragLock`, `sheets.calculator.exportPngScale`) and the calculator's operations sidebar (`sheets.calculator.picker`)                                              | `tool-words-settings` ([Other Persisted Data](formats/OTHER_PERSISTED_DATA.md)) |

Calculator sheets keep the v2 shape: a `nodes` array and an `edges` array. There is no
normalization (node counts are small); `nodesById(sheet)` (`tools/words/edit/calculator-sheet.ts`)
is a lookup memoized on the node array.

## Actions and pure functions

Document store actions are thin wrappers: read the sheet, call a pure function, and `set` only when
it returns a new object. So an action that changes nothing keeps every object identity, and
subscribers see no change.

The pure functions take and return plain data and sit next to their tests in
`src-shared/typescript/tools/words/edit/`:

| Module                | Functions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sheets.ts`           | `fromDocument`/`toDocument`, `createNumberSheet`, `createCalculatorSheet`, `nextSheetName`, `addSheet`, `removeSheet`, `renameSheet`, `moveSheet`                                                                                                                                                                                                                                                                                                                                                                                  |
| `number-sheet.ts`     | `setNumberValue` (masked), `setNumberResolution` (masks the value, rebuilds the definition rows, drops the signs of words that no longer exist), `setNumberSigns`, `setNumberDefinitions`, `setNumberDefinitionVisible`, `setNumberFormats` (`converters`; `undefined` removes them), `mergeLowBits`; words and colours: `wordOf`, `setWord`, `toggleBit`, `applyWordOperation` (none, all, random, not, `<<`, `>>` with sign fill only for a signed word, `>>>`), `colorOf`, `setColorPart`, `setColor`, `toggleSign`, `isSigned` |
| `calculator-sheet.ts` | `addNode`, `moveNode`, `removeNode`, `connect`, `disconnectReceiver`, `disconnectPort`, `setInputCount`, `toggleSelection`, `addBitRange`, `setBitRange`, `removeBitRange`, `setNumberNodeValue`, `linkNumberNode`, `unlinkNumberNode`, `setMonitorFormats`, `setMonitorSigned`, `setViewport`, `nodesById`                                                                                                                                                                                                                        |

Edge bookkeeping stays in the graph module, the node canvas library's
(`src-shared/typescript/domain/edges.ts`, [The graph](node-canvas/README.md#the-graph)); the
calculator functions only call it. Bigint helpers that aren't about a sheet (word and colour
extraction, shifts, masks that work at 1024 bits) are in `src-shared/typescript/tools/words/words.ts`;
`BitInt` (`bitint.ts`) is used only by the calculator.

Actions that change both the document and the view state are in `stores/sheet-actions.ts`:
`openDocument` (Open, start arguments, VS Code), `newDocument`, `closeDocument`, `addSheet`,
`removeSheet`, `renameSheet`, `moveSheet`, `setActiveSheet`, `showActiveSheet`, `setNumberResolution` (the
document change, then the focus is cleared when its block no longer exists) and `markSaved`
(Save).

## Reading

Views read with selectors, so they re-render only when what they read changes:

| Hook / selector                                                                                                                          | Where                                       | Gives                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useSheet(id)`, `useSheetList()`, `useNumberSheetList()`                                                                                 | `stores/sheet-hooks.ts`                     | a sheet; the tabs (id, type, name); the number sheets a Number Link can read. The list selectors return the previous array while the items are equal |
| `useActiveSheetId()`, `useDocumentFile()`, `useIsUnsaved()`                                                                              | `stores/sheet-hooks.ts`                     | view state                                                                                                                                           |
| `useCalculatorSheet(id)`, `useSheetEdges(id)`, `useNumberReference(refId)`                                                               | `features/calculator/hooks/sheet-values.ts` | the calculator sheet; its edges; the number sheet a Number Link reads (`null` when it is missing)                                                    |
| `selectSheetValues(state, sheetId)` / `useSheetValues`                                                                                   | same                                        | values, invalid ports and referenced sheets of a calculator sheet (see below)                                                                        |
| `useWord`, `useColorWord`, `useSign`, `useRowSigns`, `useRows`, `useConverters`, `useIsFocused`, `useFocusedIndex`, `useFocusedRowIndex` | `stores/number-sheet-hooks.ts`              | one word, colour or sign of a number sheet; a row's signs; its rows and converters; its focus (see [Number sheets](#number-sheets))                  |

Handlers that need the current state at the time of an event read `getState()` (for example
`getCalculatorNodes()`), instead of subscribing a component to it.

### Calculator values

`selectSheetValues` runs `computeNodeValues` and `getInvalidPorts` once per change of the sheet's
nodes, its edges, or the number sheets its links read, and shares structure with its previous
result: a node's value, and the set of its own invalid ports, keep their identity while they are
equal. The calculator sheet passes each node only its own value and invalid ports, and node
components are `React.memo`. So editing one node re-renders that node and the nodes whose shown
value changes, not the others. Node components must not subscribe to the whole node list.

## Number sheets

The bits view reads the number sheet from the document store and its view state (focus, scroll,
flags) from the view-state store, by sheet id. There is no copy of the sheet anywhere else.

- **Which sheet.** The bits store's `sheetId` is the number sheet the view shows. `setSheet(id)`
  sets it (from `setActiveSheet`, or `showActiveSheet` on start and after a load) and bumps
  `shown`; a removed sheet resets it to none. The view stays on that sheet while a calculator
  sheet is active.
- **Reading.** Each block subscribes to its own word (`useWord(sheetId, bits, index)`, a `bigint`,
  equal by value), colour (`useColorWord`, a 32-bit number), sign (`useSign`) and focus
  (`useIsFocused`). A row reads its signs (`useRowSigns`, compared shallowly) and its focused
  index (`useFocusedIndex`); the vertical minimap reads `useFocusedRowIndex`. The sheet reads
  `useRows` (the rows from `intResolution` and `numberDefinitions`, the same object while those
  don't change). So an edit re-renders the blocks whose word changed, a focus change the two
  blocks concerned, a sign toggle one block and its row, and nothing in the view re-renders for
  edits of other sheets, also while it is hidden behind a calculator sheet.
- **Callbacks.** Handlers that take a row's type and bits are bound inside the row (`NumGroup`),
  so the sheet passes every row the same functions and doesn't re-render rows.
- **Writing.** Each user edit is one document-store action that calls a pure function
  (`setNumberWord`, `toggleNumberBit`, `applyNumberWordOperation`, `setNumberColorPart`,
  `setNumberColor`, `toggleNumberSign`, `setNumberDefinitionVisible`, `setNumberFormats`; the
  resolution through `setNumberResolution` in `sheet-actions.ts`), so the session and VS Code see
  one change. Focus, flags and scroll positions are written to the view-state store directly.
- **Scroll positions** are read once each time a sheet is shown (`shown`) and given to the
  scrollers as their start; later positions are written, not read back.
- **Not persisted** (bits store): whether the rows and the groups scroll, which the minimaps
  measure.

The calculator store follows its sheet the same way: it resets when the sheet is gone, and keeps
its z-order in step with the nodes.

The active sheet's store gets the sheet when the sheet becomes active (`setActiveSheet`, or
`showActiveSheet` on start and after a load).

## Subscribers (`stores/persistence.ts`)

| Subscriber             | On                                           | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session                | a document or view-state change              | writes `bineye.session` (session v2) 250 ms after the last change; `pagehide` and `visibilitychange` to hidden write a pending session at once (`flushSession`), and flush the host storage. On the desktop the storage file is written asynchronously; `flushSession` resolves when it is, and the host waits for it before closing the window ([Hosts](HOST.md#closing)). In VS Code it writes the view state only (`bineye.vscode.view`, [VS Code view state](formats/VSCODE_VIEW.md)) |
| History (`history.ts`) | a document change (not a view change)        | opens a step, closed when what made it is done ([Undo and redo](#undo-and-redo))                                                                                                                                                                                                                                                                                                                                                                                                          |
| VS Code sync           | a step that closed with a change, in VS Code | sends `documentChanged` (the serialized document and the revision of the last `loadDocument`); nothing before the first `loadDocument` ([Hosts](HOST.md#vs-code))                                                                                                                                                                                                                                                                                                                         |
| Unsaved flag           | a document change, outside VS Code           | sets `isUnsaved`; a step that closes, an undo and a redo set it to whether the document differs from what was saved                                                                                                                                                                                                                                                                                                                                                                       |

**Looking around isn't an edit**. A calculator sheet's pan and zoom live in the
document, but a change of only those (`isViewOnlyChange`: every other field of every sheet the
same object) is kept and written by the next save, or sent with the next real change in VS Code;
it neither sets `isUnsaved` (no `*`, no question before a discard) nor sends `documentChanged` by
itself. Save is offered for it: `view-changes-store.ts`'s `viewChanged`, cleared by a save or a
load, not part of the session. The session is written as before. The file format doesn't change.

### A document nobody touched

A document is **new** (`isNew`) until it has a file: New made it, Words started with it, or it came
from an example. While it's new and has no changes it's **untouched** (`isUntouched`), and no work is
lost with it: nothing asks before it's replaced, and a launch doesn't come back to it. A change makes
it an ordinary unsaved document, and undoing the change makes it untouched again. A save or an open
ends `isNew`. BitsMixer's documents follow the same rule, in their session record
([The working copy](bitsmixer/DOCUMENT.md#the-working-copy)).

**Words always has a document.** Each time the tool is shown, `ensureDocument` makes a new one with a
number sheet when there is none. It never replaces one, and a document whose sheets were all closed
is still one. So a reload, Back and Forward and the sidebar's buttons keep the document that was
there. Close goes to the [start screen](START_SCREEN.md#close). VS Code's documents come from the editor,
and none is made there.

The session (in VS Code, the view state) is restored when `persistence.ts` loads, before the
subscribers start, so restoring writes nothing (except the one-time legacy migrations,
[Session v2](formats/SESSION_V2.md), [VS Code view state](formats/VSCODE_VIEW.md)).

**A window started for an agent's document** (`--fresh`, [HOST.md](HOST.md#agents)) restores neither tool's
session (`isFreshStart`). It keeps its own under `<key>.agent.<window id>`, so a reload brings back what
this window had. `src-app/utils/store/session-place.ts` does this for both tools:

- **The shared place**, which the next start reads, gets this window's session too, but only while no
  other BinEye runs and nobody else's unsaved work stands there. What this window wrote there follows it
  even beside others, so work that it saved or discarded doesn't come back.
- **At its close** the window asks (_Save_, _Don't save_, _Cancel_) when a document in it is unsaved and
  the shared place can't have it, or another BinEye runs (`leave-window.ts`,
  [HOST.md](HOST.md#closing)). Then only unsaved work that
  couldn't be asked about stays under its own key.
- **What couldn't be asked** (the computer shut down, the process was ended, the page hung) stays under the
  window's own key. The next start by the user takes it in as its own session, unsaved, when that window
  is gone and the user's session holds no unsaved changes (`takeLeft`). Otherwise it waits for a later start.

**Unsaved work that another document takes the place of.** The shared place holds one session of a tool,
and unsaved work may have nothing else that leads to it. What was put in its place without a question
leaves it under `<key>.left.<id>` (`leave`), and `takeLeft` brings it back by the same rule:

- **BitsMixer, on the desktop:** the record of an untitled document with unsaved work, when another record is
  written over it (`leaveOtherRecord`): a file handed over, or another window's document. It goes when that
  document is saved, discarded or shown again. A document with a file needs none, as its changes come back
  with its file.
- **Words** keeps the whole document in its session, so a file handed over asks first (`openFileFromPath`), at
  a start too. It doesn't ask beside another BinEye window, which may have that document open: what is
  unsaved is left first. So is another window's unsaved work whenever a window writes its own session over it
  (`makeRoom`), and what a window left of its own work goes as that work goes on. A
  window that closes with unsaved work puts it in the shared place again when another window's session took
  that, or leaves it when that one is unsaved as well (`keepUnsavedSession`). It does so only for what was
  changed or opened in it: what it only restored may be saved or discarded elsewhere by now, so looking
  around in it isn't written either. Nor does it when the shared place holds a saved session of the same
  file: another window went on with this one's work and saved it. Had this one changed the work after
  that, the other would have left it. An agent's window has a place of its own, so it leaves nothing, but
  what was left of its own work goes there too as that work goes on.

**Start with an empty session** (the page that a render error shows, `start-empty.ts`). Neither tool's document
opens at the next start, so one that stops the window doesn't stop it again:

- **Words** keeps its session under a key of its own ([Session v2](formats/SESSION_V2.md)). When another tool was
  shown, Words didn't stop the page, and unsaved work is left as well (`leave`), on the desktop and the web: the
  start after the empty one shows it. When Words was shown, the copy is all that is kept, and the page says so.
- **BitsMixer** (`putDocumentAside`, `session-record.ts`) lets the open document write its last changes, for two
  seconds at most, and then uses only the stored record, as nothing else may answer. Unsaved work puts the
  record under `bineye.bitsmixer.session.aside.<time>`, on the desktop and the web. No start opens it: the
  toolbar says that it is kept, at each start and over each new sheet, with _Open it now_ (`openWaiting`). The one
  that waits longest comes first, and one that stops the window again goes to the end. _Discard_ asks, then
  removes the working copy, never the file (`discardWaiting`). The work is no longer kept once
  its document is open, also from its file. A document without unsaved work isn't opened, and nothing is kept
  of it.
- The page that stopped writes neither session any more (`clear`). Another window's record stays, and what was
  left for a later start (`leave`) waits for the one after the empty one.

**The last tool** (`src-app/features/index-controller/`). A launch at `/` on the
desktop or the installed web app, without a file, reopens the tool the user last had open
(`reopenRouteOnLaunch` in `start-route.ts`, once per launch; later visits to `/` show the index):

- **What's kept:** `bineye.lastTool`, `words` or `bitsmixer`, app state kept by the settings layer
  as a plain string ([SETTINGS.md](SETTINGS.md): the desktop's storage file, `localStorage` on the
  web). `AppRoutes` writes it as a tool's route shows (`use-remember-last-tool.ts`). Settings,
  Help and the index aren't tools, so closing the app on one of them reopens the tool before it.
  VS Code never writes it.
- **The decision:** the last tool when it has a document, else the other one when it has one,
  else the index. With no last tool kept yet (the first launch after the update), Words comes
  first.
- **A document to reopen:** for Words, the restored session's sheets or file, unless nobody
  touched them (`restoredDocumentIsOpen`). For BitsMixer, its session record (`bineye.bitsmixer.session`,
  `bitsmixer/features/document/session-record.ts`) naming a file (the desktop's `path`) or a
  working copy (`work`), unless the document is new and has no changes (`isNew`, `dirty`). A record from before this rule has no `work` and counts as having one. Once
  its route opens, BitsMixer restores the working copy itself ([BitsMixer: The working
  copy](bitsmixer/DOCUMENT.md#the-working-copy)), with the reopen notice when the file is gone.
- **Unchanged:** a launch that brings a file opens it in its own tool, VS Code opens one document
  per editor, and the plain web stays on the index.

**VS Code.** The document is the text document. `src-app/services/vscode/host.ts` (started by
`main.tsx`) applies every `loadDocument` with `openDocument(…, { keepViewState: true, unsaved:
false })`, a load, so it is not sent back and it drops what a gesture has made so far: the
text changed underneath it, and the newer text wins ([Hosts](HOST.md#keeping-editors-in-step-extension)).

**Loads.** `runAsLoad(load)` marks a load (`openDocument`, `closeDocument`): its document changes
are not edits, so they don't set the unsaved flag, make no step and aren't sent to VS Code. The
history starts empty, and a step still open is dropped. The first document change after a load is sent like any other: views never
write the document on their own (a change of a node's size, for example, isn't a document edit, see
[Node Canvas: Who writes what](node-canvas/README.md#who-writes-what)), so
there is no settle time after a load. A view that wrote the document in reaction to a load would
send it back to VS Code and mark it changed there.

## Undo and redo

Words and BitsMixer share one history, `src-app/features/history/`. It knows no store and no node:

| File                                            | Has                                                                                                                                                      |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `history.ts` (`createHistory(tool)`)            | the two lists and their limit, when a step opens and closes, a field's typing, the saved mark and whether the document differs from it, the step numbers |
| `history-gestures.ts` (`followGestures`)        | one gesture, one step, for a tool whose controls write as they move                                                                                      |
| `history-controls.ts` (`createHistoryControls`) | the keys, the typing that makes steps, the guards; in the page and in a tool's other window                                                              |
| `history-menu.ts` (`keepHistoryMenu`)           | the macOS Edit menu (`__bmHistoryMenu`): the tool in front has it                                                                                        |
| `history-buttons.tsx` (`historyButton`)         | the toolbars' two buttons and their hovers                                                                                                               |

A tool gives `createHistory` how its document is taken (`capture`), compared (`same`), named
(`describe`) and put back (`restore`). BitsMixer's adapter is `bitsmixer/stores/history.ts`, which
keeps what is its own: the sources, the chains, the limit in bytes and VS Code's list of steps
([BitsMixer's](bitsmixer/UI.md#undo-and-redo)). The rest of this section is Words' (`stores/history.ts`).

**A step** is the document before and after: two references, as the states are immutable and share
what didn't change. The last 200 are kept. It's made by watching the document store, so no action has
to say anything, and a new one has its steps at once. `describeChange`
(`stores/document/change.ts`) reads the name from the difference: what was added, closed, renamed,
moved, connected, and on which sheet or node; a difference it doesn't know is _Edit_. A calculator's
pan and zoom aren't content (`sameDocument`), and a change back to what it was is no step.

**When a step closes.** A change closes its step two microtasks later, so the writes of one action are
one step. Over a gesture the step is held open (`hold`):

- a press, until it's let go and its click has run: a node, a Reroute's knob, a slider, a held button,
  with the pauses in them. A field that writes as the press takes its focus has made a step of its
  own before;
- a held key, until it's let go, and a run of wheel ticks, until it rests for 500 ms;
- the typing in a field, until it commits (Enter, leaving it, or half a second without a key);
- a node added where a wire was let go, until it's measured and has its exact place. One measured
  later amends its step (`finishHistoryPlacement`).

A command (Ctrl, Cmd or Alt with a key) and another sheet chosen end what is open. BitsMixer's store hears
of a press as it ends, so there only an arrow held in a stepper is a gesture (`heldKeys`).

**Undoing** (`restore`) puts the document back and shows the sheet that was shown when the step was
made. It leaves the rest as it is:

- the pan and zoom are the ones on the screen (`seenAsNow`). `CalculatorSheet` pans to the step's nodes
  only when none of them is visible (`onHistoryRestore`, `revealNodes`);
- a sheet that stays on the screen keeps its scroll, its nodes' stacking order and its focused word,
  when the resolution still has it;
- a closed sheet comes back in its place with its nodes and its links, and is seen as when it was closed
  (`closed-views.ts`);
- a menu, a wire in the hand and the list on the canvas close when their node is gone.

Nothing is undone while a press is down or under a dialog.

**The unsaved mark** follows the document: undone or edited back to what was saved, it's clean; redone,
it isn't. `markSaved` gets the document as it was written (`historySnapshot`), so an edit made while
the file was written stays unsaved. The fields a later build wrote (`extra`) count here, though a
change of them alone is no step: a wire deleted, drawn again and saved has lost them in the file, and
undoing to the wire that had them is unsaved. A document that was never saved, and one that a reload brought back
unsaved, has no saved state to return to and is never clean. Saving keeps the steps; opening, closing
and starting a document clear them, and they aren't stored.

**Keys.** Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y; Cmd+Z and Cmd+Shift+Z on macOS; only in the tool the page
shows. A field with a text being typed keeps its own undo. The number sheet's fields stay on the sheet
and keep the focus after a value is entered, also while bits are pressed, and BitsMixer's steppers keep
it while the arrows step, so with nothing typed in them the keys are the document's (`documentUndo`,
`ui/controls/document-undo.ts`), also in a menu or a popover. A text equal to the value isn't typed: after an
undo the field shows the value again, and leaving it writes nothing.

**VS Code** has the text document's undo, so Words keeps no list there (the limit is 0) and shows no
buttons. The steps still open and close, as that is when the document is sent: one gesture is one entry
of VS Code's undo.

Tests: `stores/history.test.ts` (each action of the document store done, undone and redone; the list
comes from the store), `stores/history-model.test.ts` (seeded runs against a plain model;
`WORDS_HISTORY_SEEDS` runs more), `features/history-controls.test.tsx` (gestures, keys, buttons),
`features/history/history-menu.test.ts` (the Edit menu with two tools).

## Adding state

- **Document data** (anything a document file stores): a field of the v2 types
  (`src-shared/typescript/format/words/`), a pure function with its test in `stores/document/`,
  and a document store action. The format change follows [Formats](formats/README.md).
- **Persisted view state:** the session format's `view` (`SessionViewV2`), the view-state store,
  and `sessionFromStores` in `session-storage.ts`.
- **UI state that isn't persisted:** the store of the view that needs it (the calculator store for
  the calculator, the bits store for the bits sheet).

Don't keep a copy of document data in another store, and don't write storage from an action.

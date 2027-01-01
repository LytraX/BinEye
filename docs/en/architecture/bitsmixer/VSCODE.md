# BitsMixer in VS Code

How the VS Code extension opens `*.bitsmixer.bineye` sheets: a binary custom editor whose webview
runs the app's BitsMixer page with its engine in a worker, as the web does
([WEB.md](WEB.md)), and an extension host that owns the file. The engine's single thread shapes how
it saves (below, "Saving"). The document's format and its rules are [DOCUMENT.md](DOCUMENT.md);
Words' editor is unchanged ([HOST.md](../HOST.md#vs-code)).

## The layout

```
src-vscode/src/bitsmixer/
  bm-editor-provider.ts   the editor: open, the page's requests, Save, Save As, Revert, backups
  channel.ts              one webview's messages: requests, asks, events, pulls of a file
  files.ts                Node fs: files opened for the page, the atomic write, backup writes
  backups.ts              backup records and side files, the sweep
  links-host.ts           links: approvals in global storage, the rules' io, Restricted Mode
  secrets-host.ts         the documents' secrets: the page's requests, the list and its command
  device-secrets.ts       those kept on this device, in VS Code's SecretStorage
  secret-choices.ts       what each document may use of them, and its .env file
  secrets-file.ts         reads a .env file
  locked-file.ts          a file of global storage that several windows change
  library-host.ts         the chain library in global storage: the folder, the lock file
  new-sheet.ts            New BitsMixer Sheet
  bm-log.ts               the "BinEye BitsMixer" output channel
src-shared/typescript/tools/bitsmixer/
  vscode/protocol.ts      the messages, their version (BM_VSCODE_PROTOCOL) and checks
  links/rules.ts          section 7's rules in TypeScript (Links.cpp ported), with their tests
  library/store.ts        the chain library's rules and operations (every host's)
src-app/features/tools/bitsmixer/features/document/
  vscode-host.ts          the page's side: requests, asks, served files, copies into OPFS
  vscode-pick.ts          a file from the extension's dialog, a link's copy
  document.ts             the document, with its VS Code host (startVscode and the vs* methods)
```

## The editor

- **A binary `CustomEditorProvider`** (`bineye.bitsmixer.editor`, `priority: default`) for
  `*.bitsmixer.bineye`: the explorer, Quick Open and `vscode.open` open a sheet in it. One editor
  per document: the page holds the document, and VS Code can open a second one all the same (Split
  Editor into Next Group), so the provider closes it, shows the first and says so. The webview keeps
  its context when hidden.
- **The page is the app's** (`/tools/bitsmixer`), never a fork: the extension's HTML names the
  tool in `<meta name="bineye-tool" content="bitsmixer">`, the app reads it at its start
  (`vscodeTool` in `src-app/utils/system.ts`), sends none of Words' messages and routes to
  BitsMixer. Its document code is the web's (`web-storage.ts`, the engine worker) with a VS Code
  host under it (`document.host === 'vscode'`).
- **Its own CSP** (`app-html.ts`, only for this editor): Words' plus the tool's chunk from the
  resource origin, `blob:` for the worker and its glue, `worker-src blob:`, `img-src blob:` beside
  Words' `data:` (which the Image view's SVGs use, UI.md "The Image view") and `'wasm-unsafe-eval'` (WEB.md, "VS Code").
- **The `.vsix` carries the engine**: the worker, its glue and the `.wasm` (from
  `BINEYE_BM_WASM`, as the web build). The page fetches the worker and the glue and makes `blob:`
  URLs of them; the `.wasm` goes in the worker's `hello`. The `.vsix` went from 964,737 bytes (vsce
  counted 29 files) to 1,745,761 bytes (33): the `.wasm` (1,683,674 bytes; 640 KB gzipped), the
  glue (14,050), the worker (11,947) and BitsMixer's icon (121,799).
- **VS Code owns the file:** the tab, its dirty dot, Save, Save As, Revert, backups and hot exit.
  Progress and document messages appear as needed.
- **Document history:** Edit › Undo and Edit › Redo act on the document history.
  Ctrl+Z undoes and Ctrl+Y or Ctrl+Shift+Z redoes. On macOS use Cmd+Z and Cmd+Shift+Z. A focused
  text field continues to handle its own typing history; the Input's hex editor has none of its
  own, so its undo keys are the sheet's. The same holds for an Input edited in the sidebar, which is there
  without *Edit in window*. A field keeps its keys from VS Code but Ctrl+S (Cmd+S), which commits what is typed
  in it first (`services/vscode/save-key.ts`). VS Code's list of steps and the page's history are the
  same list (see "Document history" below).

## The messages (protocol 6)

`src-shared/typescript/tools/bitsmixer/vscode/protocol.ts`, beside Words' `tools/words/vscode/protocol.ts`,
which doesn't change. Every message is a `{ type, ... }` object:

| Kind                       | Shape                                                                             |                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| request (page → extension) | `{ type: 'bm', id, op, ... }`, answered by `{ type: 'bmReply', id, ok, ... }`     | `ready` (with `BM_VSCODE_PROTOCOL`), `open` (the document or the backup), `read`, `close`, `opened` (what the page shows: a new sheet, the file or a backup), `edit` (step ID, label, and whether the document differs from its file), `unsaved`, `pick` and `pickSave` (each with `document`, the dialog filter's name in the page's words, for a chain import or export; `pick` with `many` answers `files`, those of them that opened; `pickSave` also with `filter`, the name and the extensions of another file type, for a sheet's SVG or PNG), `writeFile`, `resolve`, `allow`, `linkCreated`, `stat`, `reveal`, `library`, `deviceSecrets`, `secretsFile`, `secretsRead`, `secretsForget`, `secretsChoose` (below, "Secrets") |
| ask (extension → page)     | `{ type: 'bmAsk', id, op, ... }`, answered by `{ type: 'bmAnswer', id, ok, ... }` | `save`, `saved`, `backup`, `revert`, `history` (step ID and direction; answered with whether the page did it, what it did, and whether the document differs from its file), `pull` (a piece of a file the page serves), `release`                                                                                                                                                                                          |
| event (extension → page)   | `{ type: 'bmEvent', event, ... }`                                                 | `trust`, `focus`, `sweep`, `library`, `secrets`                                                                                                                                                                                                                                                                                                                                                                            |

- **Hostile input:** each side checks every field before it acts. A malformed request or ask that
  has an id is answered with `bad-request` or `bad-ask`, so nothing waits forever for it. Tokens
  and served file names are 1..128 letters, digits, `.`, `-`, `_`; offsets are integers up to 2^53;
  a piece is at most 4 MiB (`BM_PIECE`), 4 in flight each way.
- **The page names no file the extension then reads,** but its editor's own document and backup
  (`open`), and a link the rules let through (`resolve`). Every other file comes from a dialog the
  extension showed (`pick`, `pickSave`); the page gets a token, and for a pick the path, to link it.
  Link requests carry the document's id, never its path: the extension uses its editor's own file.
- **Bytes** travel as `Uint8Array`s, as webview messages carry typed arrays.

## Opening

1. The page says `ready`; the extension answers with the sheet's name, its path (none for an
   untitled sheet), the workspace's trust, the platform, the file's size and time, and the backup
   VS Code restores, if any. For an untitled sheet that is an example of the documentation it also has
   `start`, the sheet's manifest as JSON ([HOST.md](../HOST.md#the-documentations-panel)).
2. **The document's file is copied into the page's private file system** (WEB.md): the extension
   reads it with Node `fs` (`open`, then `read` 4 MiB at a time, 4 in flight) and the page writes
   each piece into a file of its editor's folder (`base-<n>`). The engine opens the copy read-only
   as the document's **base**: its embedded inputs are read from it in place.
3. An empty file and an untitled sheet are a new sheet. One with a `start` is that sheet, counts as
   changed and has nothing to undo.
4. The page says `opened`, and of what: a new sheet, the file or the backup.

**What can't be opened is never replaced.** A file that is damaged, gone, held by another program or of
a newer version is said over the covered sheet, with _Retry_
(`reopen-notice.tsx`, the desktop's notice of a document that doesn't reopen); the page reports no edit
of the empty sheet behind it and answers neither `save` nor `backup`. The extension relies on none
of that: it takes no edit and writes nothing, Save As and backups included, for a document whose page
hasn't said `opened`. It forgets it at each `ready` and each Revert, and it refuses `opened` as a new sheet
when the file isn't empty. A backup that can't be shown is kept, with _Open without them_ to give it
up; asked for a backup meanwhile, the extension answers with that one.

**A comparison from Source Control** opens the committed version beside the file, by a `git:` address. The
extension reads files on this computer only, so that side says that it can't show an older version
(`notOnDisk`), without _Retry_, and nothing is written for it. The other side is the file, as usual.

**Edits** go to the **working copy** (`work-<generation>`, a container of the page's own in the same
folder), appended 300 ms after the last change as on the other hosts: the manifest and only the
entries embedded since the last save. Each step sends `edit`, and the provider fires a
`CustomDocumentEditEvent` with that step's label and callbacks; the callbacks ask the page to undo
or redo the given step.

## Document history

VS Code's custom editor model keeps the edits an extension reports, the index it is at and a save
point. Reading the workbench's source (the custom editor model, Insiders `0d15d4d602`):

- a reported edit drops the edits after the index and becomes the index; undo and redo move the
  index before the extension's callback runs;
- a save sets the save point to the index when the save resolves; a revert sets the index to the
  save point and drops the edits after it;
- the document shows modified when a content change was signalled, else, once an edit was reported,
  when the index differs from the save point, else when it came from a backup.

So the document shows clean whenever the index equals the save point, whatever it holds. The page
and the extension keep the two lists the same, and the extension (`edit-model.ts`) mirrors VS Code's
bookkeeping to find the cases where they could differ:

- **A step is reported when it opens.** A field's typing is a step from its first change (or its
  first key, for the fields that keep a draft apart), so VS Code's top is always the page's top;
  its label is the one it opened with, on both sides; the page's undo of it first ends the typing. Typing that ends
  with no change leaves no step on the page, and a request for it is answered as done.
- **A step made while a save runs** is reported at once like any other, so the two lists stay the
  same. VS Code's save point is its place in its list when the save resolves, so it names that
  step, which the file lacks: the page gives, with its answer to the Save request, the step it
  stood on, the next one a redo would make and the last one made, and the extension keeps the
  document modified when VS Code's place is not between them. (An undo during a save is applied at
  once, in the order the user made it with the edits beside it.)
- **Revert keeps the steps up to the save point** and drops the rest, as VS Code does, so later
  undo and redo find their steps, whether they are in the undo list or, after undos below the save
  point, in the redo list. The save point is the step the page stood on when it took the saved
  content. Their embedded bytes stay in the history's archive. When VS Code's save point names a
  step made while the save ran, the page cannot stand there (the file lacks it): the lists differ
  from then on, and the document stays modified.
- **A revert holds the requests.** VS Code sets its place in its list to the save point when the
  revert ends, so the extension asks the page for nothing it undoes or redoes meanwhile, and a
  request the page already had, asked before the revert, is answered as done without being
  applied. The page holds the requests for the whole load.
- **A request that arrives while the page is busy** (loading, reading a document again) waits
  and runs when the page is free, in the order it came; VS Code has moved its index already, so
  turning it away would leave the lists apart. A busy page is work that ends by itself, so a
  request waits as long as it takes. Only a request the page can never honour is refused.
- **Two saves that overlap:** VS Code cancels the save running when another starts and ignores the
  first one's result (`saveCustomEditor` keeps the latest promise and sets the save point only if
  it is still the latest). A Save As (`saveCustomEditorAs`) neither replaces nor cancels it, and
  sets the save point whatever else is running. The extension counts saves when VS Code asks and
  moves its mirror's save point for the latest plain save and for every Save As.
- **A restored backup is a step** over the file's content (its undo leaves the file's content,
  clean). When the file changed since the backup, the page says so (`unsaved`) and the document
  stays modified.
- **A request the page can't honour** (a step past its 200 steps or its bytes bound) is logged, tells the user in words, and keeps the document
  modified until a save or a revert. VS Code has no way to take steps out of its list, so those from before *Make this a
  secret…* are still in it, and the page says that they can't be undone. A new edit that lands on the save point's index does the same.
  These two cases are the only content changes the extension sends; VS Code's API names one kind of
  event for an editor, and these are the only way to keep a document modified that no edit
  describes.

**A change on disk** to an open sheet's own file isn't picked up (VS Code doesn't reload a custom
editor's document): _Revert_ reads it again. Watchers wait (DOCUMENT.md).

## Saving

The design's "the extension host appends and commits with Node `fs`" can't work here: the
container's code is the engine's, which runs in the webview's worker, and its reads are
synchronous, so the extension can't serve it windows of the user's file. So in VS Code **the page
compacts and the extension writes**; there's no appended save:

1. VS Code calls `saveCustomDocument` (or `saveCustomDocumentAs` with the target its dialog gave).
   When the file's contents are others than those the changes were made over, Save asks before it replaces
   the file: another program changed it while the sheet was open or since the backup was made, or it was empty
   when it was opened. Another time with the same contents asks nothing
   ([DOCUMENT.md](DOCUMENT.md), "A Save when another program has changed the file").
2. The extension asks `save`; the page writes what it has (the working copy), then **compacts** the
   base and the working copy into a new file of its folder (`save-<n>`): every live entry, the
   manifest, no dead space. The page's queue waits for `saved`, so no change lands in a working copy
   the save is about to drop.
3. The extension **pulls** that file (`pull`, 4 MiB pieces, 4 in flight) into a temp file in the
   target's folder (`.<name>.<random>.tmp`), checks its size, flushes it (`fsync`) and renames it
   over the target (a sharing violation is tried again a few times). It compares the file once more right before. A failure leaves the target as
   it was.
4. The extension says `saved` with the file's size and time; the page keeps the saved file as its
   new base, and the working copy goes. After **Save As** the document's link approvals follow it to
   the new file (`approvalsCopy` on the desktop; an Open never copies them), and VS Code reopens the
   sheet on the new file.

Measured (VS Code Insiders 1.147, this PC's NVMe, an installed `.vsix`; the extension's
log):

| Sheet                                                  | Bytes      | Compact  | Copy     | Flush   | Rename | All           |
| ------------------------------------------------------ | ---------- | -------- | -------- | ------- | ------ | ------------- |
| 300 KB embedded, a 2 GiB link, an Input node (Save As) | 409,838    | 85.6 ms  | 23.6 ms  | 1.7 ms  | 1.2 ms | 112.6 ms      |
| 16 MiB embedded (Save As)                              | 16,778,638 | 109.2 ms | 101.1 ms | 6.6 ms  | 1.2 ms | 218.6 ms      |
| 64 MiB embedded (Save As)                              | 67,110,824 | 183.8 ms | 322.0 ms | 23.5 ms | 1.3 ms | 531.1 ms      |
| the same, an edit, then Save                           | 67,111,067 |          |          |         |        | 477 ms (wall) |

The copy runs at about 200 MB/s (the webview's pieces to the extension), so a sheet with large
embedded data takes about 5 s per GB to save.

**Revert** reads the file again: the working copy and the base go, and the file is copied in anew.

## Backups and hot exit

VS Code asks for a backup about a second after each edit (`backupCustomDocument`), **into a new
file each time** (`<workspace storage>/lytrax.bineye/<number>`), and gives it back as `backupId` after
a window reload and after a quit with unsaved changes (hot exit). VS Code names that location with
`file:` or, inside its user data folder, `vscode-userdata:`; both are files on this machine when the
extension host runs locally, and a remote host refuses the backup. So a backup is two files:

- **The record:** VS Code's file, a few bytes of JSON (`backups.ts`): `{ kind:
"bitsmixer-backup", version: 1, side, size, gen, open: { uri, pid } }`. `side` is a file name in
  the record's own folder, never a path; `open` is there until the document is closed (below).
- **The side file** (`bitsmixer-<24 hex>.work`, beside the records): a mirror of the page's
  working copy, which holds the manifest and only what was embedded since the last save; the saved
  file's entries stay in the saved file, named by the manifest. A working copy is only ever
  appended to (DOCUMENT.md, "The container"), so a later backup of the same one appends its new
  bytes: **an embedded entry is written once,** not at every backup. A save starts a new working
  copy, so a new side file. So does *Make this a secret…* (`vsWorkAnew`): its next backup has another `gen` and
  takes the place of the one that has the Input's value.

The page writes the base it was made against into the working copy's manifest (`vscodeBase`: the
file's size, time and mark; never in the user's file). **A restore** copies the side file in as the
working copy (the same generation, so the next backup appends), and the document's file as the
base only when its contents are still those. Otherwise its entries are refused, and the sheet
names the embedded inputs that are lost ("The file changed since this backup was made, so its
embedded inputs couldn't come back: small.b64"); their nodes say why.

**After a crash** VS Code can open the file without its backup: it writes down which backup it holds
once a minute and as it closes, so a program killed a few seconds after a change leaves a backup that
VS Code doesn't name, or names an older one. So the extension looks itself when a file opens
(`findRecord`): the newest record of that file whose program (`pid`) no longer runs, or VS Code's when
that is the newer one. A backup must not come back once its changes were saved or thrown away:

- Save, Save As, Revert and an undo back to the file remove the sheet's backups.
- When its editor closes, or the extension host ends on its own, the records lose their `open`
  (`closeRecord`): VS Code asked about the changes, or names the backup itself at the next start.
- A backup made over another version of the file is shown as changes no step undoes, the sheet says
  that the file has changed since, and Save asks before it replaces the file.

Untitled sheets aren't looked for: a new one gets the same name again.

**Cleanup:** a side file goes with the last backup that names it. The extension removes a sheet's
records and side files itself after Save, Save As and Revert (VS Code didn't delete an untitled
sheet's backup after its Save As), the record a restore came from once the next backup is written,
and, at the first backup in a folder each session, side files no record names (a crash's).

Measured: on a sheet with 16 MiB embedded and saved, an edit's backup was 1,588 bytes,
the next 1,763 bytes appended; a 400 KB file embedded without saving was appended once (407,622
bytes), and the edit after it appended 2,599 bytes; the first backup after a restore wrote 0 bytes.
Most backups took 23–42 ms (120 ms for an untitled sheet's first with 16 MiB embedded). A window reload and a quit with hot exit each brought the edits back.

## Private files (OPFS)

The working copy, the base, the saves on their way out and the links' copies live in the page's
private file system. **Every BitsMixer editor has the same origin,** in every workspace and window,
across reloads and restarts (`vscode-webview://0q6cfvmv8l7vq159007su81ngk3s400ld7qtujdosk8fd9gpi7p0`
in one profile; VS Code keeps a webview's origin per extension and view type). VS Code keeps
it under `<user data>/WebStorage/<bucket>/FileSystem/` (`<user data>` is `%APPDATA%\Code - Insiders`
for the user's Insiders), one file per OPFS file.

- **Each editor has a folder of its own,** `bitsmixer/vscode/<16 hex>/`, and holds a lock named
  after it (`bm-vscode-<key>`) for its page's life; the browser drops it when the page goes, closed
  or crashed.
- **A page can't remove its own files as its editor closes** (VS Code removes the webview; nothing
  runs after). So when a BitsMixer editor closes, the extension tells the other BitsMixer pages
  (`sweep`), and each removes, 3 s later, every folder no lock holds. Each editor's start does the
  same, for what a crash or the last closed editor left.
- **What it costs:** a link's copy is its size, for as long as the editor is open, and until the
  next BitsMixer editor opens after the last one closes. Measured: 2,164,742,792 bytes on
  disk with a 2 GiB link open beside a 16 MiB sheet; 16,849,077 bytes 3 s after that editor closed;
  the same after the last editor closed; 70,439 bytes once a new sheet opened. The engine's spill
  folders (`bm-spill-*`) are swept by each worker's start (WEB.md).

## Save to file

The extension keeps `save-destinations.json` in global storage beside link approvals. Owner
resolution uses the editor's URI or its document's real file path and the document id. The
extension checks workspace trust before choosing, adopting, pruning or writing a destination. Its save
dialog supplies the path and its atomic writer pulls the bytes from the editor's scratch file.
For a list, the extension opens a folder-only dialog and binds the folder under
`folder:<node id>`. The page sends each entry's name separately. The extension validates the name
and writes through the same staging path and conflict checks. Folder operations require workspace
trust.

Writes refuse an open document and an original file while any sheet reads a snapshot of it.
Removing the last reader releases that refusal. Save As copies bindings. On open, only the
displayed manifest is used to prune bindings, including the backup restored by hot exit.
A map that reads successfully but fails validation is renamed with a
timestamp and a `.corrupt` suffix, and the node reports that the device's file choices could not
be read. Read failures are retried briefly and leave the map in place. A successful read or write
clears the recovery notice.

The same map holds the monitor sidebar's pins (DOCUMENT.md, "The per-device map"),
under the same owner: the page's requests `saveNodePins` (`{ doc, sheet }`, answered `{ pins }`)
and `saveNodeSetPins` (`{ doc, sheet, pins }`), and `saveNodePrune`'s optional `pins` (each
sheet's monitor ids). Pins are reading state, not a write: they aren't gated by workspace trust.
An Untitled sheet's pins stay in the page (their owner would be the untitled URI, never opened
again). VS Code opens a Save As's file in an editor of its own, a new page, so the page's answer
to `save` with `saveAs` carries `pins`, each sheet's pins of the session (checked by `savePins`:
sheet and monitor ids, at most `MAX_PINS`), and the extension writes them under the saved file's
owner (`setSheetPins`, after the copy of the old owner's entries) before it answers `saved`. The
extension never reads or writes pins for an untitled document, whatever the page sends:
`saveNodePins` answers none, `saveNodeSetPins` is refused (`unsupported`) and a prune's `pins`
are ignored. After a Save As the old page stores no more pins (`pinsHandedOff`): its editor's
owner is no longer the document's. No extension command changed.

## Secrets

The page's code for secrets is the desktop's, with the extension as its second host ([HOST.md](HOST.md#secrets-on-this-device)).
Nothing of it is answered in Restricted Mode (`restricted`).

**Secrets on this device.** `deviceSecrets` carries a `DeviceSecretsRequest` in `call`, and its reply in `reply`. The values are
in VS Code's `SecretStorage` and nowhere else: VS Code encrypts them with the system's key. There is no master password: a
`system` that isn't available says `isOnlyWay`, so the page doesn't offer one.

- **Each secret is an entry of its own** (`secret.<id>`: its name, value and time). The store has no transaction, so one
  entry for all would lose a secret when two windows keep one each at the same moment.
- **One more entry has the ids** (`secrets`), as VS Code 1.90, the lowest version the extension runs in, can't list an
  extension's entries. Two windows can overwrite each other's id there. Each window puts back the ids of the entries it knows:
  those it has seen, those that a document may use, and all of them where `SecretStorage.keys` is there.
- **`onDidChange`** comes in every window, also the one that wrote. The pages get `secrets` 100 ms after the last and read again.
- **A system without a keyring.** VS Code then keeps the secrets in memory, each window its own, and tells the extension nothing;
  it shows a notice of its own. The extension finds out at the next start: a note in `globalState` says that a secret was kept once,
  and the entry `kept`, which goes with no secret, isn't there. From then on `system.available` is false, and the
  page offers the document alone. In the first session it says _Kept on this device_ for a value that the next one won't have.
  Once there is a keyring, that start still says it can't, and writes the entry again, so the next one can.
- **A list of no values:** *BinEye: Secrets on This Device* (`bineye.secrets`) shows the names and when each was changed, and
  deletes one after a question. It's off in Restricted Mode.

**What a document may use** is in `<globalStorage>/bitsmixer/secret-choices.json`: for each owner, as in `save-destinations.json`, the
ids it was allowed and the path of its `.env` file, and no name or value. It's a file of its own, as an extension before this
one that is still running in another window would put a map it doesn't understand aside. Save As copies an owner's entry, and an
open drops what the document has no use for.

**The `.env` file** is chosen in VS Code's open dialog, which starts in the document's folder. The page doesn't see another path
than the chosen one, and names none. `secretsRead` answers as the desktop's does. The dialogs of macOS and Linux may hide names with a dot
until the user asks for them, and VS Code has no option for that.

**In a remote window** the extension runs where the document is, so the `.env` file is that computer's, while `SecretStorage` is the
one of the VS Code in front of the user. This is read in VS Code's source and isn't tried.

**What is logged:** the name of a request that failed, never a value, a name or the reason.

## Exporting a sheet

A sheet's SVG or PNG ([Export](../sheets/calculator/EXPORT.md#bitsmixers-sheet)) goes as the editor's
other saves do: `pickSave` with the suggested name and `filter: { name, extensions }` (extensions
without the dot, letters and digits), before anything is built, so a cancel costs nothing; then the
page serves the file it made and `writeFile` pulls it, piece by piece, into the token's file. The
`filter` is an optional field, so the protocol's version is unchanged.

## The chain library

**Export and import** use the editor's existing file requests, each with `document:
true` (the dialogs' filter is the BitsMixer document's; the field is optional, so the protocol's
version is unchanged): an export is `pickSave`, the document written by the engine into the
editor's folder, then `writeFile` from that token, as _Save the data as a file_ is; an import is
`pick`, the file copied into the editor's folder (`copyOpened`) and read by the engine's `docOpen`.
Neither opens an editor: an exported file opened later is a document.

The library of chains (bitsmixer-chains.md 2.6) is in the extension's global storage,
`<globalStorage>/bitsmixer/library/` beside `approvals.json`: `chains/<chain id>.json`, one file
per chain, and `removed/<chain id>.<time>.json`. The extension host reads and writes it with
Node's `fs` (`library-host.ts`), by the rules every host shares (`tools/bitsmixer/library/store.ts`;
HOST.md, "The chain library").

- **The page asks** with `{ op: 'library', call }`, `call` one of the store's operations, checked
  by the extension (`parseLibraryOp`); the reply is `{ reply }`, that operation's own reply.
- **A write** is `files.ts`'s `writeAtomically`, as a Save's: a temp file beside the file, written
  in full, `fsync`ed, renamed over it (`renameOver`, retried while Windows refuses it for a moment).
  A move to or from _Removed_ is a `renameOver` too. A file is read as strict UTF-8
  (`libraryTextOf`): bytes that aren't UTF-8 read as the empty text, which no check accepts.
- **The lock** (`fileLock`): every VS Code window has its own extension host, so the lock is a
  file, `<library>/.lock`, made by an exclusive create (`open(path, 'wx')`: `O_EXCL` on POSIX,
  `CREATE_NEW` on Windows, one caller makes it) and holding its holder's process id and a random
  token. A waiter tries every 50 ms and gives up after 30 s (`busy`); every try waits and checks
  that deadline, whatever failed (Windows refuses a lock file being deleted, "delete pending",
  with `EPERM`, `EACCES` or `EBUSY`, for a moment).
  - **A heartbeat**: the holder touches the file every 2 s while it holds it, so a live lock never
    gets 10 s old, however long its write, and no taker removes it.
  - **A dead holder's lock** (older than 10 s) is removed by a taker, which then makes its own like
    anyone else. A removal goes by name, so every removal of `.lock`, a takeover's and a release's,
    happens inside a second exclusive file, `.lock.takeover`, one at a time: while a taker is inside
    it, nobody else removes `.lock`, so no new one can be made, and the file it looked at is the file
    it removes. Inside, the taker looks again and removes `.lock` only when it's the same file
    (inode and mtime, `stat` with `bigint`) and still stale.
  - **A taker that dies inside the takeover file** leaves it behind; one older than 5 s (its steps
    take milliseconds) is removed by the next taker.
  - **No renames**: two renames of one file to two names can both succeed on Windows, and a rename
    moves whatever has the name at that moment.
  - **The release** removes `.lock` inside the takeover file, and only while it holds the holder's
    token. Only an exclusive create makes a `.lock`, and its maker holds it, so a release never
    leaves a lock file that nobody holds.
  - **The fence**: a holder that stalls past 10 s anyway (a suspended machine) can lose the lock.
    The store asks whether it still holds it as the last step before a file changes (in
    `writeAtomically`'s `beforeRename`, just before a move), and a lost lock writes nothing: the
    page gets `busy`.
- **The news**: after a change the extension tells every BitsMixer editor of its window at once
  (`library` event); another window reads the library again when it's focused (`focus`).
- **A test build's pause**: an extension built with `BM_LIBRARY_TEST_HOOKS=1` (esbuild's `define`;
  never a shipped build) gives a write of a text holding "(test pause)" a pause between its temp
  file and its rename (`writeAtomically`'s `beforeRename`), for `BINEYE_BM_LIBRARY_WRITE_DELAY_MS`,
  so a window can be killed while it holds the lock. A shipped write has no seam.
- **The probe** (`window.__bmLibrary`, the proofs' handle) is in a build made with
  `vite build --mode vscode-library-probe` only (`tools/bitsmixer/library/probe-mode.ts`): a
  production build has none of it, whatever the environment or a `.env` file says.

Proven (Insiders, a scratch VSIX and profile): two editors of one window, a write in one
seen in the other at once; another window told when it was focused; a stale write answered
`changed`; two writes of one chain at once, one `changed`; two chains at once, both; remove and
restore; a third window's extension host killed while it held the lock: the old file intact, its
temp file left, another window's write waited 9.4 s and went on once the lock file was 10.08 s
old, and the next open removed the temp file. A chain removed and added again elsewhere: the stale
write answered `changed`. A window paused 15 s while it held the lock kept it (the lock file was
never older than 1.18 s), and another window's write went on only after it (15.1 s); a holder's
extension host killed while it held the lock: taken over 9.87 s later. Three windows (three
extension hosts) opened the library at once over a dead lock (a minute old) and each wrote a chain,
three rounds: the dead lock was taken over at once, the three writes went one at a time (never more
than one temp file; each began after the one before it ended), and no lock or takeover file was
left. The takeover's interleavings are replayed step by step in `library-host.test.ts` through an
injected `LockFs`.

## Links (bitsmixer-sources.md 6, 7)

- **The rules run in the extension host,** in TypeScript: `src-shared/typescript/tools/bitsmixer/links/
rules.ts` is `Links.cpp`'s classify and `EngineHost.cpp`'s resolve ported, with tests
  (`rules.test.ts`) that mirror `bm-links-tests` case for case, plus the path rules and the
  resolve order. A change to one set of rules is a change to both.
  - refused (`unsupported-here`): device names, `\\.\`, `\\?\GLOBALROOT`, streams, `/proc`, `/sys`,
    `/dev`, and anything that isn't a regular file;
  - network paths (UNC, and drives the mount table calls network: `[IO.DriveInfo]`'s `DriveType`,
    asked of PowerShell at most once a minute) always ask, and are allowed for the session only;
  - the real path counts (`fs.realpath.native`): a link whose real path differs asks again;
  - nothing is read, not even stat'ed, before approval.
- **Approvals** are in the extension's global storage (`<globalStorage>/bitsmixer/approvals.json`),
  keyed as on the desktop: the document's id and the real path of its file (an
  untitled sheet's: its URI). An Open never copies them; Save As does. A link the user makes from
  the extension's dialog is approved as it's made, its real path too.
- **A link's bytes are copied into the editor's folder** when it resolves (its File node's strip
  reads it at once) and the engine reads the copy, a snapshot by construction. A link whose size
  differs is `changed` before anything is copied; one of the same size but another time is copied,
  then compared by its quick fingerprint. _Reload_ and _Locate…_ copy again and drop the old copy.
- **Change detection:** a `stat` through the extension on focus and visibility and before the
  editor displays a finished run. Strips finishing together share the check of ready links.
  Focus checks also retry missing links. A size or modification time change on a ready link marks
  the File node `changed` and offers _Reload_. Touching the original counts even if its bytes
  are identical. `auto-reload` and watchers wait.
- **VS Code's own guard:** the extension host refuses a UNC host its setting
  `security.allowedUNCHosts` doesn't list, before any network access; such a link is `blocked` with
  that reason once the user allows it.
- **Show in folder** (the `reveal` request): VS Code's `revealFileInOS` on a path
  the extension knows (`LinksHost.known`): a file its open dialog gave or a save went to this
  session, an allowed network link, or a link this document's approvals hold; or on the file a node
  of the document writes to. *Open folder* on Save to file opens the folder the node writes to
  (`openExternal`), and no other. Any other path is
  refused (`not-approved`), whatever the page names (`links-host.test.ts`). Proven in Insiders: a
  file loaded into an Input node, then _Show in folder_ by a real click: Explorer opened on its
  folder with the file selected. A refused path asks in the popover, and _Allow_
  (`allow`) approves it for the document before the `reveal` is asked again.
- **An embedded source's file read again** (DOCUMENT.md, "Embedded data read again"):
  _Update from the file_ and _Link to this file_ resolve the `origin` through `resolve`, as a link,
  and the file it lets through is copied in for the engine. A file picked in the extension's
  dialog to embed is approved for the document as it's picked (`linkCreated`). Proven in Insiders
  (a packaged `.vsix`): a File node embedded `pom.xml` through the dialog; the file changed,
  _Update from the file_ embedded a new entry (`sources/src-1/2.bin`, 50 B); _Show in folder_
  opened Explorer without a question; with the origin pointed at a file never picked there, _Show
  in folder_ asked, _Allow_ opened Explorer, and _Update from the file_ then read it without
  asking (`sources/src-1/3.bin`).
- **States reached in VS Code**: `changed` (and _Reload_), `missing` (and _Locate…_
  through the extension's dialog), `awaiting-approval` (a foreign sheet, a copied sheet, Restricted
  Mode), `unsupported-here` (`C:\CON`), `blocked` (a file another process held exclusively; the
  network host VS Code refused).

### Trust

The extension declares `untrustedWorkspaces: { supported: "limited" }`.

- In **Restricted Mode** a sheet opens and its embedded inputs work. **Every link is
  `awaiting-approval`,** whatever the approvals say, and nothing is touched: the extension answers
  `resolve` from the path's text alone. The source's popover says why ("This window is in
  Restricted Mode: … is read once you trust this folder") and shows _Allow_ disabled; the sheet's
  line says "Restricted Mode: N linked files are read once you trust this folder". The extension
  refuses `allow` and `stat` there too.
- **A Secret gets no value** from this device or from a `.env` file, and its menu offers neither. One line on the node says
  so. What is typed works, and so does what the document keeps with its password.
- **Trusting the workspace lifts it at once,** without reopening: the extension sends `trust`, and
  the page resolves the links and reads the secrets again.

Proven: a sheet's approved link and a foreign sheet's links waited in an untrusted
folder; a link to a nonexistent path stayed `awaiting-approval` (a stat would have made it
`missing`), a file held exclusively by another process stayed `awaiting-approval` (an open would
have made it `blocked`), the DNS cache gained no entry for the network host, and the private file
system held no copy of the 64 MiB link. After _Trust_, the approved link was `ready`, and the
foreign sheet's links asked as any foreign sheet's do.

**Remote workspaces** (SSH, WSL, containers): the extension host and its paths are the remote's,
so a link saved there names remote paths. Nothing is built for them, and it isn't checked.

## New sheets

"New BitsMixer Sheet" (`bineye.bitsmixer.newSheet`; File > New File… shows "BinEye BitsMixer
Sheet"; the Documents view's menu and welcome; the editor title of a BitsMixer editor) opens an
**`untitled:` URI with `vscode.openWith`**: a binary custom editor gets an untitled document of its
own, which VS Code's text untitled documents can't be. The URI is
`untitled:<first workspace folder>/Untitled-<n>.bitsmixer.bineye`, `n` the first no open tab has.
Its first Save is a Save As: VS Code shows its save dialog with the name, in VS Code's default
folder, and calls `saveCustomDocumentAs`. Hot exit keeps an untitled sheet as any other (its backup
holds everything, embedded data included).

## The Documents view and the icon

- **The view** (`src-vscode/src/view/`) lists every `*.bineye` of the workspace, as before; a
  BitsMixer sheet's row has BitsMixer's icon and opens in BitsMixer's editor, anything else in
  Words' (`editorFor` in `documents.ts`, by the name, tested). _Open Document…_ chooses the same way.
- **The file icon** is a `languages` contribution (`bineye-bitsmixer-sheet`, `.bitsmixer.bineye`,
  `assets/bitsmixericon.png`), as Words' is: VS Code shows a language's icon for its files in the
  explorer and the tab when the icon theme has none. For a binary file it is the only way short of
  an icon theme; a sheet opened as text would show that language's name.

## The log

BitsMixer's work with files goes to the output channel **"BinEye BitsMixer"** (a log channel, so
also the extension host's log files): each open (and its backup), each save with its size and times,
each backup with the bytes it wrote, the asks the page answered, and every refused request.

# The start screen and the examples

`/` shows the start screen (`src-app/features/welcome/`): a new document of each kind, **Open a
file…**, the [documentation](DOCS.md), the [recent documents](#recent-documents), the examples, and below them what BinEye is, its downloads (`docs/en/app/links-all.md`, or
`links-ms-pkg.md` in the Store's package) and its support. VS Code never shows it: each editor opens
on its document.

## What a button does

`use-start-actions.ts` has all of it. Each button works in the same order:

1. **The question.** The tool the document goes to is asked whether its open document has unsaved
   changes, and then the user is, in that tool's own words: Words' `askForUnsavedFile`, BitsMixer's
   `useDiscardQuestion`. Cancel leaves everything as it was. The other tool's document isn't asked
   about and isn't touched.
2. **The document.** Words' goes into its stores (`newDocument(type)`, `openExampleDocument`).
   BitsMixer's is a request (`open-request.ts`): the tool's code may not be loaded yet.
3. **The tool's route.**

An example's document is read before the question, so changes made while it's on its way are asked
about too. Only what was pressed last opens, and nothing once the screen was left.

The launch's error (a file from the command line that couldn't be opened) is shown over the page until
it's closed.

**Open a file…** (`features/tools/open-document.ts`, Words' toolbar's Open too) reads which tool the
file is for from its first bytes, so its question comes after the file is picked.

**BitsMixer, before its document shows.** A running BitsMixer takes requests while it's hidden, and
the start screen waits for it before it goes there. One that isn't loaded opens its last session
first (not an example nobody changed: that has nothing to keep), and stays invisible until the new document or the example is in its place
(`newDocumentWaits`), with the start's loader in its place when that takes more than a moment. Either way the document that was open never shows in between. Whether it has
changes is known without its code: the running tool says so (`provideUnsavedDocument`), else its
session's record.

A document nobody changed is no work: see [State
management](STATE_MANAGEMENT.md#a-document-nobody-touched).

## Recent documents

The desktop app keeps a list of the last 20 documents, each file once, the newest first
(`src-app/features/recent/`; [its stored
form](formats/OTHER_PERSISTED_DATA.md#recent-documents-bineyerecent)). The web app and VS Code have
none.

**What puts one there** (`noteRecent`): a document opened from a file, whatever opened it, and one
saved into a file. All of them pass through four places: Words' `openDocument` and `markSaved`, and
BitsMixer's `openPath` and its saves. Not an example, an untitled document, a session brought back
at the start, or a file an agent reads or edits without the app. A window started for an agent adds
to the same list.

**One file** is known by where its path leads: the host follows its links and gives the file
system's own spelling (`lookForFile`, with `running::resolved`, which also tells an agent's server
whether a file is open), so on Windows neither case nor separators make another one. A document whose look
hasn't ended after 3 seconds, or when the window closes, is kept by its path alone.

**Where it shows.** Both places have the same rows (`recent-row.tsx`): the file's name, its folder
cut in the middle, the tool's icon, and when. The full path is the row's hover.

- Here, between the buttons and the examples: the first 5, and *Show all*. No section with an empty
  list.
- In the file row of both tools (`use-recent-menu.tsx`): a menu beside *Open*, with *Clear the list*
  at its end. No arrow with an empty list.

**Opening one** (`use-open-recent.ts`) is what Open does with that file: the tool's question first,
then `openFileFromPath`, with its errors. Before that the file is looked for, for 4 seconds at most
(`lookToOpen`). One that wasn't found by then isn't read, as the host reads on the window's own thread: the
snack says that the file couldn't be opened. The app can be used meanwhile.

**A file that is gone** is marked *Missing*, and pressing it offers to remove it from the list. The
rows show at once and nothing waits for the look: the host makes each on a thread of its own, since
a folder on a network that sleeps can take many seconds. Only a file the system says isn't there is
missing; one behind a computer that doesn't answer isn't marked.

*Clear the list* asks first (`ask-to-empty.ts`), as nothing brings the list back. Settings, General has the
switch: off asks too where the list has something, then empties it, and nothing is kept.

## Close

The × beside a document's name, in Words and BitsMixer, leaves the document for this screen
(`features/tools/use-close-document.ts`):

1. It waits for a save under way, so nothing the save is writing is asked about or lost.
2. The tool asks its own question when the document has unsaved changes. Cancel, Escape and a click
   outside leave everything as it was. When BitsMixer's engine didn't start, the last document wasn't
   read, and the session's record says whether it has changes.
3. The route changes to `/`, and only once the tool is hidden does its document go, so the tool never
   shows without one and the start screen never waits for it.

Words' document is closed (`closeDocument`), and the tool makes a new one the next time it's shown.
BitsMixer always has one, so a new one takes its place (`documents.newDocument()`). Neither is
something to come back to: Back, Forward and the side bar show a new document, and the next launch
shows this screen. If BitsMixer can't leave the document, it stays open with the reason in its
message, said over this screen too. VS Code has no Close of BinEye's: the editor's tab is it.

## The examples

An example is an ordinary document of its tool. It opens as a new one: untitled, with no changes
until the user makes one, and Save asks for a place. The sheet is shown whole whatever the window's
size (`SheetFit` in `node-canvas/canvas/sheet-fit.ts`): the canvas is fitted until the nodes have
their results, or until the user does anything. In BitsMixer each of its other sheets is shown whole
the same way, the first time its tab is shown. After that a sheet keeps the view the user left it
with. Fitting changes a view, never the document, and a document that isn't an example opens with its
stored views.

`src-app/features/examples/library/<id>/` is one example:

| File | Holds |
| --- | --- |
| `example.json` | `kind` (`number`, `calculator` or `bitsmixer`: the filter and the colour), `order` among its kind's, `featured` (first, on a card twice as wide), and `picture`: the part of the sheet its card shows, `x`, `y` and `width` in the sheet's own units |
| `texts.en.json` | `title`, and the `line` under it |
| `document.json` | the document, as its tool's format has it |
| `expected.json` | the values the example must give on every sheet, by node (`node.output` in BitsMixer): [Values](#values) |
| `picture.png`, `picture-light.png` | the card's picture in the dark and in the light mode |

`examples-library.ts` finds the folders with a glob. The texts and the pictures' addresses come with the start
screen; each document is a file of its own, read when the example is opened. The installed web app
keeps all of them with the rest of the app, so they open offline. VS Code's build leaves the library
out (`vite.config.ts`).

### Adding one

1. Make the document in the app and save it. A Words file is JSON: it's `document.json` as it is. A
   BitsMixer file is a ZIP: take its `manifest.json`. An example has no embedded or linked files. A
   request's reply is the exception: its source is `inline`, `form` `text`, its `value` the body and the
   head as the entry has them, with the file's `reply` ([DOCUMENT.md](bitsmixer/DOCUMENT.md#a-reply)).
   It opens as a reply that has just come, and nothing is sent.
2. Write `example.json` and `texts.en.json` beside it, in a folder of its own.
3. Work the values out **outside the app** (a script, another program, a published check value) and
   write them in `expected.json`.
4. With the dev server up, make the picture and look at it:
   `node scripts/examples/make-pictures.mjs --only <id>`. `--whole <folder>` writes whole sheets, to
   choose the part from.
5. `npx jest src-app/features/examples`, and for BitsMixer `node scripts/examples/check-values.mjs`.

A BitsMixer example may have several sheets:

- Each is understood without the others, so it repeats the nodes it needs and has Inputs of its own:
  a source two sheets share changes on both.
- A node's id is used once in the whole example, so that `expected.json` needs no sheet's name. In
  any other document an id is only its sheet's own.
- The card's picture is of the first sheet, the one it opens on.

No code changes: the card, the filter and the tests follow the folder.

### Pictures

`scripts/examples/make-pictures.mjs` opens each example by its card and exports its sheet with the
app's own export ([Export](sheets/calculator/EXPORT.md)), in the dark and in the light mode, at the scale that makes `picture.width` the
picture's width. It cuts the part out, so the watermark's band is left out, and writes a PNG with a
palette of 600 × 360 (1230 × 360 for a featured one): twice the size a card shows. Choose a part whose
values can be read at that size. Make the pictures again when the look of the sheets changes.

### Values

A BitsMixer value is written as `hex`, `text` or `bool`, or as `size` and `sha256` when it's long. A
Check's `passed` is `true` when all its rows pass. An error that a sheet is there to show is expected
by its name, on the node it starts at:

```json
"changed-decrypt.out": { "error": "cipher.aes.decrypt.errors.badTag" }
```

The nodes after that one show the same error and need no line. Any other error fails the check, and so
does an expected one that doesn't come.

`examples.test.ts` fails for a folder without one of its files, for a wire the app calls invalid, for
an op this build doesn't have at the version named, for a BitsMixer sheet with no value expected or a
node id used twice, and for a calculator's value that isn't `expected.json`'s. BitsMixer's values need
the engine, which Jest doesn't have: `scripts/examples/check-values.mjs` goes through each example's
tabs and compares them in the browser. Run it when an example, or an op one uses, changes.

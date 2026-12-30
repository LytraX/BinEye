# BinEye

BinEye is for looking into data and working on it. In **BitsMixer** you wire a file, a text or some
bytes through operations and see the result of every step. In **Words** you take a number apart bit by
bit, and compute with numbers on calculator sheets.

This extension opens BitsMixer documents (`*.bitsmixer.bineye`) and Words documents (`*.words.bineye`)
in VS Code, in the same editors as the BinEye app.

![A BitsMixer sheet in VS Code](images/bitsmixer-sheet.png)

## What the editors do

- **BitsMixer sheets.** Wire bytes through more than 250 operations: decode, decrypt, hash, parse,
  compare. Look at any step as hex, text, a tree or a picture, check that a result is what you expect,
  and put the results in a Report. Steps you use often become one node of your own, a chain.
- **Number sheets.** One integer of 8 to 1024 bits. Click a bit to flip it, type a value in any
  block, and see the value split into rows of 8, 16, 32 and 64-bit words, signed or unsigned.
- **Formats.** Show every word in any base from 2 to 64 and as a float: `FLOAT` (IEEE 754, E4M3
  for 8 bits), with `BF16` (bfloat16) for 16-bit words and `E5M2` for 8-bit words next to it. A
  typed float rounds to the nearest one, and `inf`, `nan` and `-0` can be typed. Color rows show
  32-bit words as RGBA colors, with hex, rgb, hsl and lab values.
- **Calculator sheets.** Connect numbers, operations (logic gates from AND to XNOR, arithmetic,
  bits, compare, width and sign, and float arithmetic, compares and conversions), half adders, full
  adders, multiplexers, switches, selectors, composers, converters and monitors (LED included) in a
  graph; the results update as you edit.
  A Number shows its value in the formats you pick (hexadecimal, binary, float...), each in a row
  you can type in, and its sign is a toggle.
- **Export.** Save a calculator sheet or a BitsMixer sheet as an SVG or PNG file, through VS Code's
  save dialog. The file shows everything on the sheet, keys and passwords included.
- **Sheets.** A document holds several sheets, each in its own tab: number and calculator sheets in a
  Words document, BitsMixer sheets in a BitsMixer one.

![A number sheet in VS Code](images/number-sheet.png)

![A calculator sheet in VS Code](images/calculator-sheet.png)

## The BinEye view

The BinEye icon in the Activity Bar opens the **Documents** view: every `*.bineye` document of the
workspace in one list, each labeled with its folder. **New** and **Refresh** sit in the view's
title, with a book for the documentation; in an open document, the editor title has a New button too.
When the workspace has no documents yet, the view offers New, Open and the documentation instead.

![The BinEye view with the document list and an open document](images/documents-view.png)

## Documentation

**BinEye: Open Documentation** opens BinEye's documentation in a tab: guides with pictures, every node
and operation with its inputs, settings and errors, every shortcut, and a search over all of it. It
works offline. *Documentation* in a node's menu opens that node's page, and an example opens as a new
document in its editor. Go back and forward with the arrows in the tab's title, Alt+Left and Alt+Right
(Cmd+[ and Cmd+] on a Mac), or the mouse.

## Create and open documents

- **New:** run **BinEye: New Words Document** or **BinEye: New BitsMixer Sheet** from the Command
  Palette, or choose **BinEye Words Document** or **BinEye BitsMixer Sheet** in **File > New File…**.
  **New** in the BinEye view makes a Words document, and in an open document's title another of its
  kind. The new document is untitled until you save it.
- **Open:** open any `*.words.bineye` or `*.bitsmixer.bineye` file, for example by double-clicking it
  in the Explorer or in the BinEye view, or run **BinEye: Open Document…** to pick any file. It opens
  in BinEye.
- **As text:** a Words document is JSON. Use **Reopen Editor With… > Text Editor** to see or edit the
  text. A BitsMixer document isn't text.
- Documents made with BinEye 1.x open as well; they are saved in the current format.

## Editing

- **Save, Save As, Revert** and **hot exit** work as for any other file.
- **Undo and redo** (Ctrl+Z, Ctrl+Y) go one edit at a time.
- **A Words document in two editors**, split or with a text editor beside BinEye, stays the same in
  both, and a change on disk (for example from git) shows too.
- **A BitsMixer document has one editor.** Splitting it shows the one that is open. After a change on
  disk, run **File: Revert File** to read it again.

## Settings

Run **BinEye: Settings** from the Command Palette to see BinEye's settings in VS Code's Settings
editor (under **Extensions › BinEye**). A change there shows at once in every open BinEye editor,
and a toggle changed in an editor's toolbar shows there too.

| Setting | Default | What it does |
| --- | --- | --- |
| `bineye.showTooltips` | on | Shows the tooltips that explain. Errors and cut-off text are always shown. |
| `bineye.words.calculator.dragLock` | on | A drag moves the sheet, on calculator sheets. Off, a drag on the empty sheet selects nodes, and Space with a drag moves it. |
| `bineye.words.calculator.exportPngScale` | 2 | PNG export scale of a calculator sheet, 1× to 4×. |
| `bineye.bitsmixer.sheet.dragLock` | on | The same on BitsMixer sheets. |
| `bineye.bitsmixer.sheet.converters` | on | A wire from bytes into a port that takes text gets a Decode text chip. Off, the wire is refused. |
| `bineye.bitsmixer.sheet.exportPngScale` | 2 | PNG export scale of a BitsMixer sheet, 1× to 4×. |
| `bineye.bitsmixer.embedAddedFilesUpTo` | 16 MiB | A file added to a BitsMixer sheet is embedded up to this size (Always link, 1, 4, 16, 64 or 256 MiB), and linked above it. |

The settings are your own, the same in every window and workspace. Values you set in an earlier
version of the extension are moved into these settings the first time an editor opens.

## Requirements and limits

- Desktop VS Code 1.90 or newer. VS Code for the Web (vscode.dev) is not supported yet.
- The editors and the documentation are dark only. They don't follow VS Code's light themes yet.

## License

BinEye is free software under the GNU AGPL, version 3: the extension's `LICENSE.md` holds the full text.
What you make with it is yours. More about BinEye: [lytrax.io](https://lytrax.io).

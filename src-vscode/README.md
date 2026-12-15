# BinEye

BinEye shows and edits integers bit by bit. This extension opens BinEye Words documents
(`*.words.bineye`) in VS Code, in the same editor as the BinEye app.

![A number sheet in VS Code](images/number-sheet.png)

## What the editor does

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
- **Sheets.** A document holds several number and calculator sheets, each in its own tab.

![A calculator sheet in VS Code](images/calculator-sheet.png)

## The BinEye view

The BinEye icon in the Activity Bar opens the **Documents** view: every `*.bineye` document of the
workspace in one list, each labeled with its folder. **New** and **Refresh** sit in the view's
title; in an open document, the editor title has a New button too. When the workspace has no
documents yet, the view offers New, Open and Help instead.

![The BinEye view with the document list and an open document](images/documents-view.png)

## Create and open documents

- **New:** run **BinEye: New Words Document** from the Command Palette, press **New** in the BinEye
  view or in an open document's title, or choose **File > New File… > BinEye Words Document**. The
  new document is untitled until you save it.
- **Open:** open any `*.words.bineye` file, for example by double-clicking it in the Explorer or in
  the BinEye view, or run **BinEye: Open Document…** to pick any file. It opens in BinEye.
- **As text:** the file is JSON. Use **Reopen Editor With… > Text Editor** to see or edit the text.
- Documents made with BinEye 1.x open as well; they are saved in the current format.

## Editing

- **Save, Save As, Revert** and **hot exit** work as for any other file.
- **Undo and redo** (Ctrl+Z, Ctrl+Y) work on the document's text: one step for each burst of edits.
  The view follows.
- **Split editors**, a text editor beside BinEye, and changes on disk (for example from git) all
  show in the BinEye view.

## Settings

Run **BinEye: Settings** from the Command Palette to see BinEye's settings in VS Code's Settings
editor (under **Extensions › BinEye**). A change there shows at once in every open BinEye editor,
and a toggle changed in an editor's toolbar shows there too.

| Setting | Default | What it does |
| --- | --- | --- |
| `bineye.words.calculator.dragLock` | on | Drag Lock on calculator sheets: dragging the sheet's empty ground pans it. Off, the sheet pans only with Space held. |
| `bineye.words.calculator.exportPngScale` | 2 | PNG export scale of a calculator sheet, 1× to 4×. |
| `bineye.bitsmixer.sheet.dragLock` | on | Drag Lock on BitsMixer sheets. |
| `bineye.bitsmixer.sheet.converters` | on | A wire from bytes into a port that takes text gets a Decode text chip. Off, the wire is refused. |
| `bineye.bitsmixer.sheet.exportPngScale` | 2 | PNG export scale of a BitsMixer sheet, 1× to 4×. |
| `bineye.bitsmixer.embedAddedFilesUpTo` | 16 MiB | A file added to a BitsMixer sheet is embedded up to this size (Always link, 1, 4, 16, 64 or 256 MiB), and linked above it. |

The settings are your own, the same in every window and workspace. Values you set in an earlier
version of the extension are moved into these settings the first time an editor opens.

## Requirements and limits

- Desktop VS Code 1.90 or newer. VS Code for the Web (vscode.dev) is not supported yet.
- The editor is dark only. It doesn't follow VS Code's light themes yet.

## License

BinEye is free software under the GNU AGPL, version 3: the extension's `LICENSE.md` holds the full text.
What you make with it is yours. More about BinEye: [lytrax.io](https://lytrax.io).

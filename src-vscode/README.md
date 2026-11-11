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
- **Export.** Save a calculator sheet as an SVG or PNG file, through VS Code's save dialog.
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

## Requirements and limits

- Desktop VS Code 1.90 or newer. VS Code for the Web (vscode.dev) is not supported yet.
- The editor is dark only. It doesn't follow VS Code's light themes yet.

## License

The terms are in the extension's `LICENSE.md`. More about BinEye: [lytrax.io](https://lytrax.io).

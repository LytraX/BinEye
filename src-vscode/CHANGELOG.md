# Changelog

## 2.0.0

The extension and the BinEye app now share their version.

- **New document format (v2).** Documents from 1.x are read and upgraded; saving writes v2.
- **Calculator sheets** next to number sheets, in any document.
- **Export** of a calculator sheet as SVG or PNG, through VS Code's save dialog.
- **The view follows the document:** undo and redo, Revert, split editors, a text editor beside
  BinEye, and changes on disk (for example from git) all show in the BinEye view. Before, the view
  ignored them, and its next edit could write over them.
- **BinEye: New Words Document** in the Command Palette and in File > New File…. A new document is
  untitled like any other (`Untitled-1`, `Untitled-2`, …), and Save asks where to save it, proposing
  `Untitled-N.words.bineye`. In 1.x, Save wrote it into the workspace folder without asking.
- **The BinEye view** in the Activity Bar: the workspace's `*.bineye` documents in one list, New and
  Refresh in its title, an editor-title New button, BinEye: Open Document… for files outside the
  workspace, and New / Open / Help buttons when a workspace has no documents yet. It replaces the
  1.x BinEye side bar; the "BinEye: Open App" command is gone — the view opens documents in the
  BinEye editor instead.
- Untitled documents are kept by VS Code's hot exit; the extension no longer keeps its own copy.
  A copy left by 1.x is restored once into an empty untitled document, then removed.
- A Content Security Policy for the editor, and a smaller package.

## 1.0.0 – 1.0.4

The BinEye Words editor for `*.words.bineye` files, with number sheets, the BinEye side bar and
the "Open App" command.

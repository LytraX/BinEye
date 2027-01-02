# Changelog

## Unreleased

- **BinEye is light or dark as VS Code's theme is**, and follows a change at once.
- BitsMixer: **Secret** holds a password, a key or a token, and the document doesn't save it unless you ask. Its value can
  come from your project's `.env` file, VS Code can keep it on your device for the documents that you let use it, or the
  document keeps it with a password. *Generate* makes a strong password for the document, and for a Secret's value.
  **BinEye: Secrets on This Device** lists what is kept. In Restricted Mode it
  takes nothing from this device or from a `.env` file.
- BitsMixer: **Generate password** makes one password or a list of them, of characters or of words, from a seed. *Fake data*
  has a field *Password*.
- BitsMixer: **HTTP request** shows the reply that BinEye's desktop app saved in the document, and gives it to the nodes
  that are wired to it. VS Code doesn't send requests.
- **Fixes:** Save asks first when another program has changed a BitsMixer file while it was open, and no longer asks
  when the file has only another time.

## 4.4.0

This release brings support for images to BitsMixer. You can open a JPEG, PNG, GIF, BMP, WebP or SVG, look at
its pixels and their bytes, change it, compare it with another one and save it again. Animations work too.

- **Read QR** finds the QR codes in a picture, turned or seen from an angle too, and reads them.
- **Operations on pictures:** Decode image, Encode image, Encode animation, Make image, Pixels to bytes,
  Channels, Split and Join channels, Bit plane, Lowest bits, Set palette, Crop, Turn, Convolve, Premultiply
  alpha, Raster operation, Compare images, Histogram and Draw SVG.
- **Fake data** makes a table of made-up data that looks real, up to 100,000 rows.
- **More operations:** Checksum, Luhn, CMAC, BCD, LEB128, Parse TLV and Running total. A Diff gives its
  patch as an output, and *Generate* fills keys, IVs, nonces and salts with random bytes.
- **Several nodes at once**, on calculator sheets too: Shift and a drag draw a box around them, and they move
  together. Put a titled frame around them, or press Delete.
- **Copy and paste:** nodes with their wires, in a BitsMixer sheet or another document. A picture, a text or
  files from outside become nodes too. To drop a file on the sheet, hold Shift.
- **Move and Select** in a sheet's toolbar replace Drag Lock and say what a drag on the empty sheet does. The
  settings `dragLock` keep their names and your values.
- **The calculator has the monitor sidebar** that BitsMixer has: the monitor you select shows there at a
  large size, in a tab that you can pin or lock.
- *Edit in sidebar*, in the menu of an Input and of a List, gives a long text more room.
- *Save to file* writes a list of images or of bytes as files into a folder.
- The setting `bineye.showTooltips` turns off the tooltips that explain. Errors and cut-off text still show.
- **Fixes:** Ctrl+S saves what you are typing in a BitsMixer field too, and an export that fails leaves the
  old picture. Many wrong or missing results are repaired, and a node that stops the engine no longer stops
  the rest of the sheet. The whole list is in
  [BinEye's changelog](https://github.com/LytraX/BinEye/blob/master/CHANGELOG.md).

## 4.3.0

The big news is **BitsMixer**, a second editor beside Words: `*.bitsmixer.bineye` documents open in
VS Code. Put a file, a text or some bytes on a sheet, wire them through operations, and see the result
of every step as you work.

- **Over 200 operations:** decode and encode, hash, encrypt and sign, compress, search, compare, and
  read formats, from JSON and certificates to photos and programs.
- **Views** show any step as hex, text, a tree or a picture.
- **Checks** say whether a result is what you expect, and a **Report** puts your results on a page you
  can save.
- **Chains** turn the steps you use often into one node of your own.

Run **BinEye: New BitsMixer Sheet** to start one.

- **The documentation in VS Code:** *BinEye: Open Documentation* opens the guides, every node and operation of
  Words and BitsMixer, the shortcuts and a search over all of it, in a tab of its own and offline. A node's menu
  has *Documentation*, which opens its page, and the `?` in a sheet's toolbar links it too. An example opens as a
  new document in its editor.
- **The calculator's ports say what they carry** by their shape: a circle is a number, a diamond one
  bit (a Switch, a compare, a flag), a square a mapper's link. A wired port is bright and a free one
  faded, and its hover says in words what it takes or gives and what it's wired to. The toolbar's
  `?` opens the legend, and the sidebar's rows show their ports too.
- **The calculator's sidebar says what each node and operation does** when you point at it, and what to
  watch for in widths, signs and overflow. The buttons under a number have their names on hover too.
- **Name your nodes:** double-click the title of a Number, a Switch or a monitor of the calculator,
  or pick Rename… in its menu. Two nodes of a sheet can't have the same name, nor two sheets of a
  document. Earlier versions open such a document and drop the names when they save it. Every node's
  menu also has Copy ID, its address in the document.
- **Documents from later versions** of BinEye keep what this one doesn't know when you edit and save them.
- **Wires can run up and down:** every port of the calculator has a second socket on its node's top
  or bottom edge, shown when you hover the node or drag a wire near it. Earlier versions open such a
  document with the wires on the sides.
- **Reroute:** double-click or Alt-click a wire of the calculator to put a dot in it, which bends the
  wire or splits it to several nodes. It's in the sidebar's Wiring group too, passes on whatever it's
  given (a mapper's link as well), and deleting it joins the wire again. Earlier versions keep the dot
  and its wires, but show no value behind it.
- **Add nodes on the canvas:** let a wire of the calculator go on empty canvas and pick the node it
  goes to from the ones that take it, or right-click on empty canvas to pick from all of them.
- **A port that can't take a wire says so** while you drag one over it in the calculator: it turns red.
- **Every red port of the calculator says why** when you point at it: a value of the wrong width, a range
  past the input's end, a missing number sheet, or the invalid port it's wired from.
- **One undo for one gesture** in a Words document: a drag, a slider or a node added by a wire is one entry of
  VS Code's undo, also with a pause in it, where a pause made two and two quick edits made one. An undo no
  longer moves the calculator's view or the order of its nodes, and two editors of one document each keep
  their own view. Ctrl+Shift+Z redoes too, beside Ctrl+Y.
- **The calculator's nodes have BitsMixer's colours** where they do the same thing, and the monitors
  its dark headers, each with its own icon. A Number Link has a link's icon and the number sheets'
  colour.
- **The calculator's nodes are in a sidebar** beside the sheet, in place of the toolbar's buttons and
  menus, with a search on top that finds an operation by its name, its mnemonic or its operator
  (`popcnt`, `<<`, `+`). Click an entry to add it, or drag it to where you want it. Groups fold, the
  entries you use most can be pinned at the top, and the panel resizes and closes; all of it is
  remembered in every editor.
- **Settings in VS Code's Settings editor:** BinEye's settings are VS Code settings now
  (`bineye.words.*` and `bineye.bitsmixer.*`), and **BinEye: Settings** opens them. A change there
  shows at once in every open BinEye editor, and a toolbar toggle changed in an editor shows there
  and in the other editors. Values set in an earlier version are moved over the first time an
  editor opens.
- **Export a BitsMixer sheet** as SVG or PNG, from the Export menu over the sheet: all of it, each view
  scrolled as it is, with a PNG scale of its own (`bineye.bitsmixer.sheet.exportPngScale`). The file shows
  everything on the sheet, keys and passwords included. Exported files, Words' too, say in their metadata
  which BinEye made them, and nothing about you or the sheet.
- **Fixes:** a wire drawn from a Number's round port to a mapper connects, by the Number's Mapper port;
  the Bits Mapper picks the bit under the pointer on an 8-bit number too; the labels on a number
  sheet's scroll strips no longer break in two lines; edit boxes and separators no longer cover parts of
  a node's outline.

## 4.2.0

- **Float operations in the calculator:** a new Float menu with seventeen operations. The arithmetic
  `FADD`, `FSUB`, `FMUL`, `FDIV`, `FSQRT`, `FMA` (multiply-add, rounded once), `FNEG`, `FABS`,
  `FMIN` and `FMAX`; the compares `FEQ`, `FLT`, `FLE` and `FUNORD`, each giving 1 or 0; and the
  conversions `ITOF`, `FTOI` and `FCVT`. Each node computes in one of eight formats, from E4M3 to
  binary256, follows its input's format on Auto, and turns an input of another width or format
  red. A rounding row picks the mode, and the IEEE flags (invalid, divide by zero, overflow,
  underflow, inexact) can be ticked to become outputs.
- **bfloat16 and E5M2 in the bits sheet** (`BF16` and `E5M2`, next to `FLOAT`). A float shows its
  exact value or the shortest text that reads back to it, with a muted `≈` when the text isn't
  exact and the exact value on hover; subnormals and NaNs are named, and the bit grid's labels
  show the sign, exponent and mantissa. Two toolbar items step a float to the next one down or up.
- Typing a float rounds it to the nearest one (0.1 is accepted), and a snackbar gives the value
  stored. `inf`, `nan` and `-0` can be typed, and 128 and 256-bit words are editable.
- -0 shows as `-0.0`, E4M3 shows 256 to 448 as numbers (not Infinity or NaN), and floats show
  their exact or shortest text instead of 20 fraction digits.
- On Linux and macOS, the bits sheet's Formats chips are centred in their box and never cut to
  `A…` or `BF…`; when they don't fit, a `+N` chip counts the rest. The Formats box can be reached
  with Tab and opened with Enter or Space.
- The bits sheet's toolbar controls (Resolution, Formats and Rows) are calmer: no shadow, and a
  background a shade darker than the toolbar's.

## 4.1.1

- On Linux and macOS, a calculator Number's long rows no longer break before their last digit:
  the binary row of a 16-bit or 32-bit Number and a long float row now fit on one line.
- The extension's description names the Number node's formats and its sign toggle, and says that
  documents from BinEye 1.x are saved in the current format.

## 4.1.0

The version after 2.0.0 is 4.1.0: BinEye's version numbers now continue its whole history (BinEye 1
in 1999 and BinEye 2 in 2007 came first, so this rewrite's 1.x and 2.0 count as 3 and 4). The
document format is unchanged.

- **New calculator operations:** arithmetic (with optional carry, borrow and overflow outputs),
  bit counting and rotates, compares, and width and sign changes.
- **NAND, NOR and XNOR gates**, and ready-made half adders, full adders and multiplexers.
- **The Number node takes other formats** (hexadecimal, octal, binary, float...), each in a row you
  can type in, and its sign is a toggle; a Number linked to a number sheet too.
- **The Switch** (an input you flip between 0 and 1) and **the LED monitor**.
- Gate and shift symbols on the nodes, and the operations grouped in five menus: Logic, Math, Bits,
  Compare and Width.
- A right shift (`>>`) keeps the sign of a signed value along a chain of operations; in 2.0 a second
  shift filled with zeros.
- Exports draw the nodes' option rows as they look on screen.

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

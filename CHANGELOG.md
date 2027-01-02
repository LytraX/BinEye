# Changelog

Changes to BinEye that users see: the web app, the desktop builds (Windows, macOS, Linux) and the
Microsoft Store app. The VS Code extension has its own changelog:
[src-vscode/CHANGELOG.md](src-vscode/CHANGELOG.md).

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/): one `## X.Y.Z – date`
heading per release, newest first, with `### Added`, `### Changed`, `### Changes for scripts`,
`### Fixed` and `### Removed` sections (only the ones a release needs). Release candidates
(`X.Y.Z-rc.N`) get no heading of their own; their changes are listed under the release they lead to.

The major version changes with a significant step for BinEye, such as a rewrite. A minor version may
change what scripts rely on, which is listed under *Changes for scripts*. A patch version only fixes.

## Unreleased

### Added

- **BinEye has a light look.** Choose *System*, *Light* or *Dark* in Settings, General, under *Appearance*. A
  BinEye that you already use stays dark until you choose, and a new one follows your system. The pictures and
  SVGs you export look as your screen does. In VS Code, BinEye is light or dark as VS Code's theme is.
- Linux: BinEye works inside a Flatpak's sandbox, without access to your folders. It sees the files you pick,
  double-click, drop or paste, and shows them by their real names and places. When a sheet's linked files are
  missing there, *Pick folder…* brings them all back at once. *Send* on an HTTP request needs the network.
- BitsMixer: **Argon2** makes a key or a password hash with Argon2id, Argon2i or Argon2d, and gives the text that
  password stores keep. **Argon2 verify** checks a password against such a text.
- BitsMixer: **Open key** opens an encrypted private key with its password, in PKCS #8 or the older PEM form. The
  plain key can go on to Public key, JWT sign or any other node that takes a key.
- BitsMixer: **Open PKCS #12** opens a .p12 or .pfx file with its password and gives its private keys and
  certificates as PEM, with a list of what is in the file. It also reads the older files that Windows and Java
  wrote.
- BitsMixer: **Secret** holds a password, a key or a token that you type, and the document doesn't save it
  unless you ask. What is made with it is covered on the sheet, in Reports and in pictures until you press *Show* in a
  view. A document can take its secrets from your project's `.env` file. The desktop app and VS Code can keep a secret on
  your device, encrypted, for the documents that you let use it. The desktop app lists them in a new section of Settings,
  *Secrets*, where you choose whether your computer opens them or a master password. VS Code lists them with the command
  *BinEye: Secrets on This Device*. *Keep in this document…* saves a secret in the document itself, encrypted with a
  password you choose, so it goes with the file to another computer, the browser and VS Code.
  *Make this a secret…* on an Input takes a key out of a document that has it.
  `bineye-cli run` takes them from such a file, from environment variables, from those you keep on your computer, or from
  the document with its password. Where BinEye asks for a new password, and for a Secret's value, *Generate* makes a strong
  one. The new example *Webhook signature* checks a message with one, and the guide *Secrets*
  says how it works.
- BitsMixer: **HTTP request** sends a request from the sheet when you press *Send*, and gives the reply's body, status,
  headers and cookies to what is wired to it. Names in double braces take values by a wire or from the document's
  variables, a Secret signs in, and the cookies of a login go on to the next request. One press can send several: a
  request that uses another one's reply can follow it, with the values that it just brought. BinEye asks before it sends
  what came with a document. The document keeps the last reply, so it's there in VS Code, in the browser, for `bineye-cli` and
  without a network, but never cookies or a reply with one of your secrets in it. The desktop app sends. The new example
  *HTTP request* has a reply to look at, and the guide *Requests* says how it works.
- BitsMixer: **Variables** holds values with a name, such as a server's address, for the whole document. An HTTP request and a
  Template use one when its name is in their text, as in `{{root}}`, without a wire. They can have another value in each
  environment, such as a test server and the real one, and choosing one changes all sheets at once. A value can be a secret, so
  each server has its own token. A document's variables are in the list at the left, as its chains are, and the sidebar
  edits all of them. The guide *Requests* says how it works.
- BitsMixer: **Generate password** makes one password or a list of up to 100,000, of characters or of words. You choose the
  length, which characters are in it, and symbols that are safe in a URL, on a command line or in a file's name. It says how
  strong they are, and the same seed gives the same ones, so for a password to keep use *Generate…* on a Secret. *Fake data*
  has a field *Password* with the same options.
- The desktop app: a click on the document's name, beside the toolbar's buttons, shows where its file is, with
  *Copy path* and *Show in folder*.

### Changed

- BitsMixer: *Save the data as a file…* on an input shows how far a large save is, with a **Cancel**, and the sheet
  goes on working meanwhile. *Link to a file instead* does the same while it writes its file.
- BitsMixer: a histogram's CSV has each value in hex too (`0x07`), as the view shows it.
- A new node that you choose for a wire let go on the empty sheet takes it on its left side. It takes it on its top
  edge only when you let go far below.
- BitsMixer: *JWT decode*, *JWT sign* and *JWT verify* are magenta. HTTP request has the red they had.

### Changes for scripts

- `bineye-cli run` and the agent tools say what a value left out: a list's skipped items, an animation's damaged
  frames and the rows of a picture that was cut short. The value and the exit code are as before.
- `bineye-cli describe` and the agents' `describe_document` list a document's variables with their environments and say which one is
  used. Their values come only when you ask for values.
- An output that no list can hold, of an operation that runs once for each item, has the reason *no value for a list*
  instead of *no input*. `run` still ends with 1 for it, and the agent tools no longer call it an error after an edit.

### Fixed

- Linux: `bineye` started by its name alone, from a folder in your `PATH`, stopped with an error.
- The desktop app: a save in a folder where files can be made but not deleted finishes for a new file too, and says
  so when a temporary file is left beside it.
- BitsMixer: opening a document that is damaged says what is wrong with it, not only that it didn't work.
- The desktop app: what you removed from a BitsMixer document stayed in its file, unseen, until you used *Save as…*.
  Now a Save writes the file anew once too much has gathered in it, or when you make an Input's value a secret.
- Agents: the layout they make leaves enough room under a node with a wired output that is otherwise hidden, such as
  Decode image's.
- BitsMixer: a text that isn't hex, typed in a node's bytes field and clicked again, was lost when you then chose *TEXT*.
- BitsMixer: in a large text, a Text view's scrollbar jumped back to the start for a moment when you dragged it far, and
  a line was sometimes broken in two where none ends.
- BitsMixer: An Input no longer shrinks to one line and grows again when you switch to its sheet.
- BitsMixer: Compare images shows the whole of *Where* on its node, as in *67 × 84 at 244, 112*. It was cut before.
- BitsMixer: a sheet with about a thousand nodes in one row, each wired to the next, could stop with an error, and
  so could a chain with as many.
- VS Code: a BitsMixer file that can't be read, because it's damaged, made with a newer version, in use or
  gone, showed as an empty sheet without a word, and a change and Save replaced it. The editor now says why
  it can't be opened, and never writes over it.
- VS Code: changes to a BitsMixer sheet that VS Code hadn't saved are there again after VS Code was killed or
  crashed, also when that was a few seconds after the change. If the file has changed since, Save asks first.
- VS Code: when you compare a BitsMixer file with an older version in Source Control, the older side showed an
  empty sheet. It now says that it can't show that version.
- BitsMixer: an exported picture of a Report could miss the line under a table's last row.
- Windows: what you typed into BinEye's fields, keys and passwords too, was also kept in the form history of the web
  view that BinEye is shown in, on your computer. It isn't any more, and what was there is cleared at the first start.
- Save asks first when another program, such as git or a sync, has changed the document's file: *Replace*, *Save as…*
  or *Cancel*. It often replaced the other version without a word, in Words and in BitsMixer, and on macOS and Linux
  the BitsMixer file could be damaged by it.
- Windows: BinEye ended in the middle of a save, as by a power cut, could leave no file with the document's name. The
  new file now takes the old one's place in one step.
- The desktop app: of two windows started right after one another, each with a BitsMixer document, one could come up
  empty.

## 4.4.0 – 2026-12-30

This release brings support for images to BitsMixer. You can open a JPEG, PNG, GIF, BMP, WebP or SVG, look at
its pixels and their bytes, change it, compare it with another one and save it again. Animations work too, and
if there is a QR code in the image, BitsMixer can read it.

Working on a sheet is easier as well. You can select several nodes and move them together, put a frame with a
title around them, and in BitsMixer copy them to another sheet or document. You can also paste or drop images, text
and files on a BitsMixer sheet. Words' calculator now has the monitor sidebar, and when you need data to try
something with, Fake data makes a table of it.

A lot of the work went into repairs: documents that could lose changes, results that were wrong or never came,
and many things that didn't look or work right on Linux and the Mac.

### Added

- BitsMixer: **Decode image** gives the pixels of a JPEG, a PNG, a GIF, a BMP or a WebP as the file has
  them: greys, a PNG's 16 bits, a palette and the colours under transparent pixels. It reads progressive
  JPEGs, BMPs of 1 to 32 bits a pixel, with bit masks, run-length encoded or with OS/2's headers, and lossy
  and lossless WebPs. Such a file wired into a node that takes a picture is decoded by itself.
- BitsMixer: an Image view's bar has **R**, **G**, **B** and **A** for a picture's channels: click one
  to switch it off, double-click it to see it alone. Alpha off shows what a transparent area still has
  in it. The new operation **Channels** does the same to the picture itself, and *Show pixels* in the
  view of a JPEG, a PNG, a GIF, a BMP or a WebP file puts Decode image before it.
- BitsMixer: an Image view of such a picture says the pixel under the pointer: its place, its values as they
  are stored and its offset. Click a pixel, and its bytes are marked in the Hex views of the picture and of the
  bytes that Make image takes; click a byte there, and the view shows its pixel. The arrow keys go from pixel
  to pixel.
- BitsMixer: an Image view of such a picture zooms to 64×, with a grid between the pixels from 8×. BinEye 4.3
  shows a view that was saved above 16× in Fit.
- BitsMixer: Decode image picks any frame of an animated PNG, GIF or WebP, as it's drawn or as it's stored, and
  gives how many there are, how long each is shown and the palette. *All frames* gives them as a list of
  pictures: an Image view goes through them with the arrows in its bar, an operation in between works on each, and
  Compare images with two parts of the list says which frames changed. A list of files gives a list of pictures too.
- BitsMixer: **Encode animation** makes an animated PNG, GIF or WebP of a list of pictures, with one delay for all or a
  list of them. Turn a GIF and save it again with the delays it had, change it to another format, or make one out of
  several picture files.
- BitsMixer: Decode image names a file's colour profile and its rotation, gives a photo's orientation as a
  number, and says how many other pictures and how many bytes after the picture the file has. It says where a
  damaged file is damaged, and can keep the whole rows that are sure to be right.
- BitsMixer: **Read QR** finds the QR codes in a picture, Micro QR and rMQR codes too, and gives their bytes, their
  text, and their version, error correction and place in the picture. It reads codes that are turned,
  mirrored, light on dark or seen from an angle, says how far the search is, and says which encoding
  the text is in and why. On the frames of an animation it reads the code of each, and can skip those without one.
- BitsMixer: seven operations work inside a picture. **Bit plane** shows one bit of one channel in black and
  white, for an Image view or Read QR, and **Lowest bits** gives the lowest bits of the channels as bytes.
  **Split channels** and **Join channels** take a picture apart into grey ones and put it together again,
  **Set palette** gives it other colours, **Crop** takes a part of it, and **Turn** turns and mirrors it. A wire from
  Decode image's *Orientation* to Turn sets any photo upright.
- BitsMixer: **Raster operation** puts one picture onto another as BitBlt does, with a mask or a pattern and any of
  the 256 codes. **Compare images** says how many pixels of two pictures differ, by how much and where, and shows it as a
  picture. **Histogram** counts how many pixels have each value.
- BitsMixer: **Convolve** sharpens or blurs a picture, finds its edges, or uses a kernel of your own of up to
  15 × 15 numbers, and its page has the arithmetic for each value. **Premultiply alpha** multiplies a picture's colours
  by their alpha, as Windows' AlphaBlend and layered windows take them, or divides them again.
- BitsMixer: **Draw SVG** makes a picture of pixels out of an SVG, at any size, on white, on black or on nothing.
  It draws shapes, paths, gradients, clip paths and style sheets, gives the same pixels on every computer, and
  says what it leaves out, such as texts. Decode image draws an SVG too, so one can be wired into Read QR.
- BitsMixer: **Make image** shows raw pixels as a picture, such as a screen's memory or a bitmap out of a
  firmware: choose the format of a pixel and the width, and see it in an Image view. It takes RGB, BGR
  and grey in ten formats, rows with padding, and pictures stored from the bottom row up.
- BitsMixer: **Encode image** writes such a picture as a PNG or a BMP file, and an Image view copies and
  saves it as a PNG.
- BitsMixer: **Pixels to bytes** gives a picture's pixels back as bytes, to hash or compare them, as they lie or in
  any of Make image's ten formats, with padded rows and the bottom row first if you like. A wire from a
  picture to a node that takes bytes does it by itself.
- BitsMixer: the Entropy view draws a histogram: wire Histogram or the Counts of Byte frequency into it.
- The command line and agents say the size and the format of such a picture, and write it into a file as a
  PNG. Agents can look at it too.
- BitsMixer: *Save to file* writes a list of images or of bytes as files into a folder you choose, such
  as every frame of an animation.
- BitsMixer: **Fake data** makes a table of made-up data that looks real: names, emails that go with them,
  companies, cities and addresses of 54 countries, dates, numbers and more, up to 100,000 rows. You choose the
  fields on the node, and Format CSV or Format JSON writes them as a file. The same seed gives the same rows.
- BitsMixer: *Generate* fills a key, an IV, a nonce or a salt with random bytes, on AES, DES, Blowfish
  and ChaCha20-Poly1305 encrypt, ChaCha20, RC4, HMAC, BLAKE2b, BLAKE2s, BLAKE3, PBKDF2, HKDF and
  scrypt. A field that already holds up to 64 bytes, of a length it takes, gets as many new ones.
- BitsMixer: **Checksum** gives the small checksums of protocols and firmware: the sum of all bytes, with
  its one's or two's complement, their XOR, the Internet checksum (RFC 1071) and Fletcher's three.
- BitsMixer: **Luhn** says whether the check digit at the end of a card number or an IMEI is right, and
  gives the one to add to a number without it.
- BitsMixer: **CMAC** gives the MAC of a message made with AES or Triple DES (NIST SP 800-38B, RFC 4493).
- BitsMixer: **BCD encode** and **BCD decode** write decimal digits in half bytes and read them back:
  packed in either digit order, signed as in COMP-3, or unpacked, with the F that fills phone and card
  numbers.
- BitsMixer: **LEB128 encode** and **LEB128 decode** write and read the varints of Protobuf, WebAssembly
  and DWARF: one number or a list of them, unsigned, signed, ZigZag, or as Protobuf's int32 and int64.
- BitsMixer: **Parse TLV** reads elements of a tag, a length and a value into a tree whose rows mark their
  bytes in Hex: tags and lengths of 1, 2 or 4 bytes, or the nested ones of EMV cards.
- BitsMixer: Reduce gives the *Standard deviation* and the *Variance* of a list, of all of it or of a
  sample, and *Distinct*, how many different numbers it has.
- BitsMixer: **Running total** gives the total after each item of a list: a sum, a product, the
  smallest or largest so far, an average, or an AND, OR or XOR.
- BitsMixer: Slice list has a *Step*: `2` takes every second item, `3` every third. With it on *All frames* of an
  animation and on its *Delays*, half of the frames are left.
- BitsMixer: an Arithmetic that adds or multiplies, with a list in *A* and nothing in *B*, offers
  Reduce: press *each* beside its title, then *Use Reduce*, for the total of the whole list.
- BitsMixer: a Diff gives its patch as an output, **patch**: wire it to a Text view, a Save to
  file or any node that takes a text.
- BitsMixer: a DES key's length shows in red when it isn't the one its *Variant* takes, and a BLAKE3
  key's when it isn't 32 bytes.
- BitsMixer: Ctrl+V on the sheet, or **Paste** in the toolbar or in the list of a right-click, makes a node of
  what you copied: a picture from a browser or a screenshot becomes a File, a text an Input, and copied files
  a File each. Text that can only be hex, such as `89 50 4E 47`, comes as those bytes. In an open chain a text
  goes into the chain.
- BitsMixer: nodes can be copied, cut and pasted, in the same sheet, another sheet or document, and another
  window, with the wires between them, their frames, the chains they use and the data they hold. Ctrl+C,
  Ctrl+X and Ctrl+V, the toolbar and the menus of nodes and frames do it, and Ctrl+D (Cmd on a Mac) makes a
  copy of the nodes, a little to the right and down, and of a frame beside it. Pasted in the same sheet, a
  node gets its value from the same node as before, and after a cut the wires out of it come back too.
- BitsMixer: files can be dropped on the sheet and on an Input in the desktop app too, and in VS Code while
  you hold Shift. In VS Code up to the size that a document keeps.
- Selected nodes move together: drag any of them by its header, in a calculator sheet and in BitsMixer.
- Shift and a drag on the empty sheet draw a box, and the nodes it touches are selected.
- *Move* and *Select* in the toolbar of a calculator sheet and of BitsMixer choose what a drag on the
  empty sheet does without Shift: *Move* moves the sheet, *Select* draws a box and selects the nodes it
  touches. The pointer shows which one it is.
- *Select connected nodes*, in every node's menu, selects all that the node is wired to.
- A bar at the bottom of the sheet has what can be done with the selected nodes, while two or more are:
  in BitsMixer, collapse them into a chain, save them to the library as one, bypass and delete them; in
  Words, select what they are wired to and delete them. The menu of each of them has the same.
- BitsMixer: *Save selection as a chain in the library…* keeps the selected nodes as a chain, and the
  sheet stays as it is.
- Escape during a drag of nodes puts them back where they were, and a wire's drag is given up with it.
- Titled frames around nodes, in a calculator sheet and in BitsMixer: select nodes and press *Frame*, and
  give it a title. A frame moves with everything in it, or alone with Alt, and has eight colours. It is
  in the exported pictures too, and agents can make frames. BinEye 4.3 opens such a document without showing the
  frames, and keeps them when it saves.
- Words: nodes of a calculator sheet can be selected, as in BitsMixer: click one, and Shift+click or
  Ctrl+click (Cmd on a Mac) to select more. F2 renames the selected node, Alt+R turns the selected
  Reroutes a quarter, and Escape clears the selection.
- Words: a right-click on a node's header opens its menu.
- Delete deletes the selected nodes, in a calculator sheet and in BitsMixer, and Undo brings them back
  in one step. On a Mac Backspace does too.
- Words: a calculator sheet has the monitor sidebar that BitsMixer has. The button at the right end of the
  toolbar opens it: the monitor you select shows there at a large size, in a tab that you can pin or
  lock. A Number's formats, its sign and the LED's colour can be changed there too.
- Words: the calculator's monitor sidebar opens in a window of its own, for a second screen, with the
  button before the sidebar's or from a monitor's menu. It keeps showing the calculator while you work
  on a number sheet. BitsMixer's window can be open at the same time. BinEye in VS Code has the sidebar
  without the window.
- BitsMixer: a Number can show a value of a Words document: *Link to Words…* in its menu lists the values of the
  document open in Words, or of a file. The Number follows what you change in Words, before you save it too, and
  keeps the last value when the document isn't there. *Open in Words* goes to where the value is changed,
  and *Break link* makes it an ordinary Number again. In BinEye for Windows,
  macOS and Linux; elsewhere, and in BinEye 4.3, such a Number shows the last value.
- The monitor sidebar's own window shows up to four monitors at once, in BitsMixer and in Words:
  *Split right* or *Split down* in a tab's menu gives the tab a pane of its own, with its own lock. Drag the
  line between two panes to resize them. The panes are there again the next time.
- In the monitor sidebar's own window, drag a tab to another pane, or to an edge of one to give it a pane
  there. The place it would take is shown while you drag, and Escape leaves all as it was.
- Tabs can be put in another order: drag them, or press Ctrl+Shift+Left or Right on the focused one. The
  order of the sheets is saved in the document, in Words and in BitsMixer, and Undo takes it back. The tabs of the
  monitor sidebar have theirs on this device.
- BitsMixer: *Edit in sidebar* and *Edit in window*, in the menu of an Input and of a List, open it in a tab of
  the monitor sidebar or of its window, with room for a long text. The node shows what you type there.
  BinEye in VS Code has *Edit in sidebar*.
- BitsMixer: *Pick files…*, at the end of the list of linked files that need attention, finds several
  moved files at once: choose them together, and each goes to the input with its name, or to the
  one that had it, if it was renamed. A file that several inputs were linked to goes to all of them.
- Ctrl and the wheel zoom the sheet over every node: Hex, Text, Tree, Diff, a large Image and an Input's bytes
  too, where they scrolled the node's content. Without Ctrl those scroll as before.
- On a Mac, Cmd and the wheel zoom a sheet, as Ctrl and the wheel do.
- Settings → General: turn off *Show tooltips* to hide explanations. Errors, cut-off text and values
  still show.
- Agents can remove a chain from a document, when nothing in it uses the chain.
- Linux: Settings → General adds the AppImage to the applications menu. BinEye then has its icon in the
  dock and the title bar, and a double click opens its documents. *Remove* takes it out again.
- macOS: *Settings…* (Cmd+,) in the app's menu, and *Close* (Cmd+W) in *Window*, which closes the open
  document as its × does, or the monitor sidebar's own window when that is in front.

### Changed

- BitsMixer: a check dragged by its grip moves with the pointer, and the other checks make room for it.
- BitsMixer: the name of *Save to file*'s file opens the popover a source's file has, with *Copy path* and
  *Show in folder*.
- Tooltips that explain a control wait half a second. Errors and values still appear after a tenth
  of a second.
- BitsMixer: shorter hovers on ports, output rows, settings and the ops list.
- BitsMixer: dropping files on the sheet is one step of the undo, and a file that can't be read is said and
  leaves no empty node.
- *Move* and *Select* replace *Drag Lock* in the toolbar. Your choice is kept: on is *Move*, off is
  *Select*. In the settings it is *Drag moves the sheet*.
- Ctrl+A, or Cmd+A on a Mac, selects all the nodes of a sheet. It selected the text of the whole window.
- BitsMixer: a chain made from nodes that work on a list takes a single value too, when each of the
  nodes takes the list an item at a time. Chains you already have stay as they are.
- BitsMixer: more operations take a list. Those with several outputs refused it when one of them couldn't be in
  a list, such as Find bytes with its offsets. Now they give the others for each item, as Find bytes its *Count*, and the
  row of the one left out says so. The others are Find all, Strings, Entropy, Detect format, Detect encoding, XOR and ROT
  brute force, Line ends, PEM decode, List archive, Parse media, Read format, Public key, JWT Decode and JWT Verify.
- BitsMixer: a Diff that stopped at its limit of changed lines has no patch to copy or save, as it
  would hold only part of the changes.
- BitsMixer: saving a view's data as a file is much faster, most of all in the desktop app: 300 MB
  that took half a minute now takes less than a second.
- BitsMixer: an Input keeps the height you drag it to, however short its value is. A double click on
  its corner, or on a List's, lets it follow its value again.
- BitsMixer: an undo or a redo selects only the nodes that it brings back, moves or changes, no longer
  the ones wired to them.
- BitsMixer: the title of the sidebar's own window says *BitsMixer sidebar*, to tell it from the one of
  Words.
- BitsMixer: a *Save As* that takes longer than a second shows how far it is and has a *Cancel*. In the web app
  so does *Save*.
- A name you type for a node, a sheet, a chain, one of its inputs or outputs, or a slot of a Template is
  kept when you click elsewhere, as with Enter. Escape still leaves the old one.
- BitsMixer: a document whose chains hold large values, such as a Report with a picture, is described, edited and
  run several times faster on the command line and for agents, and `save_chain` on one too.
- Linux: an AppImage that can't start because WebKitGTK isn't installed says so in a window, with the
  command that installs it on Debian, Ubuntu, Fedora, Arch and openSUSE. A double click did nothing.

### Changes for scripts

- `bineye-cli` with nothing after it shows its help on the standard output and ends with 0, not with 2
  on the error output, and `-h` is the same as `--help`. A script whose whole command comes from an
  empty variable no longer fails: write the command itself in the script, as in `bineye-cli run "$FILE"`.
- `bineye-cli run` and the agent tools give no value, and `run` ends with 1, where a wire into a
  parameter brings nothing: a file that is missing or may not be read, or a node this version doesn't
  know. The operation ran with the value typed on the parameter, and `run` ended with 0.
  The same goes for what reads an operation with nothing in an input it needs: it got an empty value.
- The agent tools make a new Words document only as `.words.bineye`: `create_document`, and
  `save_document` with a `path`, took a plain `.bineye` too. A Words document that ends in `.bineye` is
  read, changed and saved as before.
- One wire whose types don't fit, as in a document made elsewhere, no longer fails every result of its
  sheet: `bineye-cli run --out` ends with 0 for a result that the wire doesn't reach. It ended with 1.

### Fixed

- Linux: above 100 % zoom, the text on a sheet's nodes is sharp. All of it was blurred.
- Linux: a sheet no longer goes blank for a moment while a node is dragged.
- Linux: the nodes of a sheet no longer flicker when the mouse goes over one of them.
- Linux: a node that works takes little of the processor for its turning ring and its bar. Without a
  graphics card they took several cores, which the work itself could have used.
- Linux: the examples on the start screen can be read. Their texts lay on their pictures.
- Linux: the AppImage's windows have BinEye's icon, on desktops that take it from the window. GNOME
  takes it from the applications menu.
- macOS: BinEye's documents have an icon in Finder. Theirs was a blank page.
- macOS: the *Window* menu no longer offers window tabs, which BinEye doesn't have.
- A right-click in the desktop app no longer brings the system's menu with *Reload*, which emptied the
  undo history. In a text field and on selected text the menu is still there, with *Copy* and *Paste*.
- The pointer stays the same during a drag of a node, a frame, a wire or a node out of the list. It
  changed with everything it passed over.
- Escape gives up a node that is dragged out of the list.
- A node added by a wire's drag lies on whole pixels. It could lie between two, and looked blurred.
- BitsMixer: a Diff with only one side wired leaves its outputs empty. They said *There's no node* with an
  inner name.
- BitsMixer: a linked file found with *Locate…* under another name shows its new name on the node.
- BitsMixer: in the desktop app, a name typed without an ending for a saved file gets the ending that was
  suggested. The file was saved without one.
- BitsMixer: a view no longer blinks when new values come fast, such as while you type or press *Generate*
  several times. The Tree view went blank until the last value was there, a list's rows turned to "…"
  at each value, and the Text view's count of lines came and went.
- BitsMixer: a picture dragged in an Image view stays under the pointer when the sheet is zoomed. It went
  too far on a sheet above 100 %, and not far enough below.
- A file dropped where nothing takes it does nothing. It was opened in BinEye's place, or in another window.
- BitsMixer: an Input with more than 1 MiB shows the new file when another one is loaded into it, and
  after an undo. It could go on showing rows of the file before, and a digit typed there saved half a
  byte of that file.
- BitsMixer: Inputs or Lists under each other no longer change their heights without end. This kept the
  computer busy, and with Inputs it could end the window with "Something went wrong", again after each
  *Reload*.
- BitsMixer: in the web app, opening the document that is open already works again when it has a value over
  4 KiB. It said that the document was open in another tab, and nothing could be saved from then on.
- BitsMixer: when a document can't be opened, the one that is open stays, and can still be saved.
- Words: a *Save* that can't be finished, as on a full disk, leaves the file as it was in the desktop app. It
  was emptied before the new contents were written. The same goes for a sheet exported as a picture, in
  both tools, and a failed export says why in plain words. In the web app such a save or export no longer
  leaves an empty file under a new name, and in VS Code a failed export leaves the old picture. When the
  browser had already emptied the document's own file, BinEye says so, and *Save* writes it again.
- BitsMixer: in the desktop app, *Save* writes the document again when its file was deleted or moved, and
  asks first when another program has put its own file there. Such a save went into the old file, where
  nobody would find it.
- BitsMixer: a value of a document that something damaged in its file, as on a failing disk, says so on
  its node. It was shown and calculated with without a word. It still is, but it can't go into a chain, and
  a copy of the node says that the value is damaged. `bineye-cli` and the agent tools warn of it beside the
  result, in the new field `warnings`.
- BitsMixer: a picture added to a Report while *Save* writes the file stays in the Report, in the desktop app
  and in VS Code. It was lost when the save was done.
- BitsMixer: closing the window during a long *Save As* waits until the file is written, and what you typed
  meanwhile is there at the next start. The save was lost, and so was the text.
- BitsMixer: on macOS and Linux, a *Save As* over an existing file and a view's data saved over one keep the
  file's owner, tags and permissions, and its other names. Finder tags were gone after it.
- BitsMixer: a *Save As* over another document that can't be finished, as on a full disk, no longer
  leaves an empty or unfinished file. The desktop app leaves the other document as it was; in the
  browser, which empties it as it is chosen, it is removed and BinEye says so.
- BitsMixer: opening a chain inside a chain no longer changes the document. It added an undo step *Edit*
  and a copy of what was typed inside the outer chain, which a save kept in the file even after every
  node was deleted. The next save removes such a copy.
- BitsMixer: in the web app, *Reload* on a linked file reads the right file after another pick was
  undone, redone or discarded. It gave the other file's contents under the old name.
- BitsMixer: a linked file whose time changed and whose contents didn't, as after a copy or a sync,
  keeps its value. It was marked as changed when the window got the focus. A file over 192 KiB still
  is when its time changes while the document is open.
- BitsMixer: when the last document can't be read at the start, BinEye says so, keeps it, and *Retry*
  opens it again. What was typed in the empty sheet then could take its place.
- BitsMixer: after a *Save As* over a file that had unsaved changes of its own, those old changes are
  gone. They were shown again at the next start as if they were the saved sheet, and the next *Save*
  wrote them over it.
- BitsMixer: when the unsaved changes kept for a file can't be read, BinEye says so and asks before it
  opens the file without them. It opened without a word, and in the web app they were lost. Changes made
  with a newer version of BinEye are kept for it.
- BitsMixer: an untitled sheet with unsaved work comes back at a later start when you opened a file from
  the desktop meanwhile, with a double-click for example, or at once with *Open it now*. Nothing showed it
  again.
- Words: opening a file from the desktop asks first when the last document has unsaved changes, as *Open*
  does. They were lost without a word when BinEye wasn't running. Unsaved work also comes back when a
  second BinEye window opened a file after it.
- BitsMixer: the desktop app removes the copies of deleted data that it keeps for undo. Some stayed in
  its folder for good after BinEye was closed.
- BitsMixer: exporting a chain over an existing file leaves that file as it was when the export can't be
  finished, as on a full disk. In the browser, which empties it as it is chosen, it is removed and
  BinEye says so.
- BitsMixer: tabs pinned in the sidebar don't come back after they were closed and the document was
  saved with *Save As* over an older copy that had them.
- BitsMixer: Parse media gave the delay that a GIF has for a plain text to the frame after the text.
- BitsMixer: an operation no longer uses the value typed on a parameter while a wire comes into it and
  brings nothing, as from a missing file. It gave a wrong result without a word, an XOR with the typed
  key for one. The node now says "no input" with the parameter's name. The same goes for a chain, where
  only the outputs that need the parameter or the input wait, and for what is inside a chain.
- BitsMixer: a Check and a Report say that a wire brings no value where a newer version of BinEye put a
  conversion on it that this one doesn't know. They used the value as it was before the conversion.
- BitsMixer: a chain that runs for each item of a list or repeats no longer reads an output with nothing
  in it, of a chain inside it, as empty bytes. Its other outputs still give their value.
- BitsMixer: a Repeat of many passes no longer uses up the memory in the web app and in VS Code, and
  neither do many Repeats, or typing above one. After about 64,000 passes in all it failed with
  "Exceeds the limit", or the sheet stopped giving values, and then so did every new node until the
  page was loaded again. The desktop app and `bineye-cli` need much less memory for it.
- BitsMixer: a list that brings nothing, as from a missing file, no longer stops the whole sheet. Every
  view of it showed an error where an operation after the list takes only a list, such as Join.
- BitsMixer: an operation after one that joins two values, such as an XOR after a Concat, no longer cuts
  its result to the length of the first of them. It did when nothing had asked for the joined value yet.
- BitsMixer: an edit undone at once no longer leaves a view, a count or a note waiting for its value for
  good, such as an Entropy view at "Measuring…".
- BitsMixer: an edit on a sheet of about 200 nodes, such as an undo, no longer leaves some of them
  without their new result.
- BitsMixer: on a sheet of hundreds of nodes, deleting one that the others depend on no longer stops BinEye for
  seconds, and new results come sooner.
- BitsMixer: a node that gets no value shows the current reason. When the node before it began
  to fail for another one, it kept showing the first.
- BitsMixer: in the desktop app, saving over a file keeps the old one until the new one is complete.
  A save that is cancelled, or that fails, no longer leaves you without both. In a folder that
  allows no new files, such a save can still leave part of the data in the file.
- BitsMixer: a Diff's Copy or Save stops and says so when one of its sides changes meanwhile. A large
  patch could start with one comparison and end with another.
- BitsMixer: a monitor's Save no longer waits without an end when the engine had to start again since
  the last edit.
- BitsMixer: the patch that a Diff copies or saves is right when only one of the two files ends with a
  line break, and when one begins with a BOM: applied to A, it gives B.
- BitsMixer: *Generate* on Random's *Seed* is on the field's own edge, beside its base, as it is on
  the other fields that have it. The node is a little narrower.
- BitsMixer: an option folded under *More options* no longer leaves its port on the node with nothing
  beside it (AES encrypt's *Tag length*, ChaCha20's *Counter*, RC4's *Drop*, Split's *Most items*). An
  option with a wire keeps its row while the others are folded.
- BitsMixer: a List with more than 4 KiB of lines keeps showing them. Its field could turn empty, and typing in it
  then replaced all the lines.
- BitsMixer in VS Code: Ctrl+S saves from every field, with what you typed there. It did nothing in an
  Input's text, a parameter, a query or a name.
- BitsMixer: a character that an Input's encoding can't hold is named under the field, and your text stays
  until you change it or pick another encoding. The character was dropped without a word.
- BitsMixer: Ctrl+Z in an Input's text or a List undoes the sheet's last step when nothing was typed there. In
  the Input it did nothing, and in the List it could undo what was typed in another field.
- BitsMixer: Ctrl+Z in a number with − and + beside it, such as Caesar's *Shift*, undoes the sheet's last
  step when nothing was typed there. It did nothing.
- Words: Enter in a colour after Ctrl+Z no longer enters again what was undone.
- BitsMixer: after Ctrl+Z over *Clear* or a loaded file, the caret is in the Input's field again.
- BitsMixer: an Input or a List that an agent changes while the caret is in it shows its new value.
- BitsMixer: a List whose lines couldn't be read says so and has *Try again*.
- BitsMixer: an output that fails while the node's others don't says why on the node, as JWT Decode's
  *Payload* does when it isn't JSON. It showed "working…" for good. The views, the Checks and Save to
  file go by the output they are wired to, no longer by the node's first one.
- BitsMixer: opening another document while the monitor sidebar shows a view no longer stops the page with
  "Something went wrong".
- *Start with an empty session*, on that page, also starts BitsMixer without its document. A sheet that stopped
  BinEye opened again at each start. Its unsaved work is kept, and the toolbar has *Open it now* and *Discard*. Unsaved
  work in Words is back at the start after that one, unless Words was the tool that stopped.
- An exported picture on Linux keeps the wrapped lines of an Input under each other; they were drawn over each other.
- *Save As* onto the document's own file saves it, instead of saying that another BinEye window has it open.
- *Save As* always gives a document its whole ending, `.bitsmixer.bineye` or `.words.bineye`: a name typed over the one in the
  dialog could be left with `.bineye` alone, or on macOS with none. Another ending typed on purpose is kept, and so is
  the name of a `.bineye` file that you pick in the dialog. The question before a file is replaced is about the file that will
  be written.
- Saving into a read-only file or folder, into a file that another program holds open, or onto a full disk, says so.
- On Linux with X11, BinEye's windows could open a little further left and higher at each start.
- On Linux with Wayland, the monitor sidebar's window that opens again when BinEye starts stays behind the main one, without its focus, also when you clicked meanwhile.
- An exported picture on macOS has the values, the encodings and the numbers of Words in the sheet's font, and cuts a long value where the sheet does.
- BitsMixer: an input behind a Reroute says what the label on its wire makes of the value, such as the text of a
  record's JSON, as it does without the Reroute.
- BitsMixer: the list that opens when a wire is dropped on the sheet draws a record's port with its own mark. It
  looked like a text's.
- BitsMixer: an Image view and an Entropy view name the node that failed, not the one wired to them.
- BitsMixer: a Query whose expression comes from a node that failed no longer shows that node's error as if
  the expression were wrong.
- Settings that two windows or two tabs change at the same moment are both kept. One of them could be lost.
- The list that opens where a wire is let go no longer cuts a long name while there's room beside it.
- BitsMixer on the web: a linked file stays readable for as long as the page is open. In Chrome and Edge
  its input could say that the file isn't where the sheet says, although it was there.
- BitsMixer: in the desktop app, a view scrolled to a part that is still being worked out can no longer end
  BinEye's engine when the sheet changes at that moment.
- BitsMixer: a repeating node or chain with one value in its main input and a list in another, such as an XOR
  with a list of keys, repeats each item on its own. From the second pass on it worked on the raw bytes of
  the whole list.
- BitsMixer: a chain that repeats or runs for each item of a list, with an input that none of its outputs
  uses, no longer keeps that input's old error after you mend it.
- BitsMixer: an operation with nothing in an input it needs, such as an XOR without a wire, gives no value. A
  Template took it for an empty text, and `bineye-cli run` ended with 0. A Template's slot now says that its
  input gives no value.
- BitsMixer: a bypassed chain with nothing in its main input passes on that input's default. The views said
  "no input", while a Template already used it.
- BitsMixer: a bypassed chain passes a list on also when another of its outputs is a record. What came
  after it said that nothing came in. A bypassed chain with something wrong in another of its inputs
  passes its value on too.
- BitsMixer: a single value wired into an input that takes only a list, as in a document made elsewhere, or behind a
  bypassed node, no longer stops the whole sheet. Only the node it goes into, and what reads it, show the
  error.
- BitsMixer: a chain that repeats or runs for each item of a list, and gets nothing in one of its lists, gives the
  outputs that don't need that list. All of them failed. `bineye-cli run` and the agent tools give a chain's
  other outputs too when one of its inputs comes from an operation with nothing wired into it.
- BitsMixer: such a chain also gives the outputs that don't read an input whose value can't come, such as one from
  an operation this version doesn't know, or one wired to a value of another type.
- BitsMixer: an error shows on the node that has it when two nodes do the same with the same value. The second one said
  "no value" with the other's name, also after that one was deleted, instead of the reason.
- BitsMixer: what comes after *Tag* of ChaCha20-Poly1305 encrypt gets all 16 bytes of it when the text is shorter. A Not
  or a Base64 of it could give only as many bytes as the text has.
- BitsMixer: *Reduce* by *Median* takes long lists in the browser: from 1.5 million numbers on it said "A read or write
  failed". Where there really isn't enough memory, the node now says that.
- BitsMixer: *each · 3* keeps its number when nodes before it become a chain, or change without changing the values. It
  said *each* until the page was loaded again.
- BitsMixer: an operation that gets the same value in two inputs, such as an XOR or an HMAC with its own data as the
  key, always gives its result. When nothing else on the sheet read that value, it could stay "running"
  for ever, also with two inputs that only happened to be equal.
- BitsMixer: what comes after a bypassed chain works when the chain passes on its input's default and has a list in
  another input. It said that nothing came in.
- The command line and the agent tools say the right size of a value longer than 64 KiB, and that what they show
  of it is cut. For some operations, such as Hex encode and Base64 encode, they said 65536 bytes, and
  `--out` as text stopped there without a word.
- BitsMixer: a wire whose types don't fit, as in a document made elsewhere, is explained with the names on the sheet: "Data
  gives bytes, and Join · Items takes a list". It named the nodes and ports by their internal ids. A list
  that goes where it would make a list of lists says so, where it said that nothing came in.
- BitsMixer: an operation this version doesn't know, inside a chain, is named by its id in the error.
- BitsMixer: the hint on a wire that carries one value to *Join* and the like names the input, also when an agent
  makes the wire. The name was left out.
- BitsMixer: a chain that runs per item and doesn't use one of its lists gives its own results. It could show those
  of another node of the same chain with the same lists on other inputs.
- BitsMixer: two different chains that repeat and whose first pass is the same each give their own result. The
  second one could show the first one's.
- BitsMixer: two equal operations, one on a text and one on the same bytes, each give their own result. A *Matches
  regex* or a *Split* on the bytes could show what the one on the text gives, or the other way round.
- BitsMixer: two equal nodes that repeat, one of them deleted or changed while they run: the other one gives its
  own result. It could give the changed one's, or BinEye's engine ended.
- BitsMixer: a node no longer stays "running" for ever after a wire or a node next to it is taken out while the
  sheet is being worked out.
- The scrollbars of BitsMixer's Hex, Text, Tree and Diff views keep the normal arrow, without the hand. The hand on
  Words' minimap closes while you drag it.
- BitsMixer: a Report in the monitor sidebar is where you left it when you come back to its tab. It started at
  the top.
- BitsMixer: in the desktop app, a node could stay without its value when a node after it was changed or
  deleted at the moment it began to run.
- BitsMixer: a value changed, undone and redone in quick succession, or a node deleted and put back, shows the right
  result. On a busy computer a node could keep its old value, an error about a node that is there, or "working…"
  until the next change.
- BitsMixer: when a node was cancelled, a Report after it goes on once a value it shows is changed, and so do the nodes
  after the Report. They stayed cancelled until *Run*.
- BitsMixer: a Check of a cancelled node says that it's cancelled, and so do a Tree view, its pins and a Report's
  slot. They said "Checking", "Reading…" and "Waiting…". A Check's *failures* could stay "…" after the node had its
  value, and a Report in an open chain "Waiting…" when the chain was cancelled outside.
- BitsMixer: a cancelled node that works again for a node after it shows that it works, with *Cancel*. It said
  "Cancelled", with *Run*, until its value was there. A node that works again after *Run* no longer says
  "≥ 0 B, empty", and a cancelled Diff no "…" for its mode.
- BitsMixer: a Text view on *Auto* counts the lines again when a new value is in another encoding. It kept the
  number of lines, and the numbers beside them, of the encoding before.
- BitsMixer: a selection in a Text view goes when the text is read in another encoding. It stayed on the same
  bytes, so other letters were marked, and *Copy* could give broken ones.
- BitsMixer: a Template that runs for each item of a list says that a slot has nothing when the operation wired into
  it failed. It filled the slot with nothing and gave a text. When what failed is the list itself, it gives that
  reason, where it said "not a list this BitsMixer reads".
- BitsMixer: a chain that runs for each item of a list shows that list in its result row, as an
  operation does: "list · 3 items (bytes)" and the first one. It showed the bytes the list is kept as,
  or a single *true* or number. A list wired into a field that takes bytes, such as a *Key*, shows there
  as a list too.
- BitsMixer: a bypassed node has no *each* beside its title, as it doesn't run. A node whose list is
  gone no longer says how many items the list had, and a node that repeats and failed in its first pass
  no longer says *×0*.
- BitsMixer: a Query after a parser that fails no longer shows the parser's error in red as its own.
- BitsMixer: a Hex or Text view some nodes after the one that failed says which one that is, as the
  other views do.
- Text selected in the help or in Settings, as Ctrl+A selects all of it, is no longer selected in the
  tool you go back to.
- Space presses a control on a node that Tab or an arrow key brought the focus to, as Enter does: it
  opens the list of an Input's encodings, for one. After a click it still moves the sheet, and it
  never presses a node's ×.
- BitsMixer: after a quick undo, a parser's row could show the size of its tree in bytes, without its
  format and its number of items, until the next change.
- A drag that starts on a view's bar, on a node's edge or in the empty room of a node no longer selects
  the texts of the whole sheet, and a click on the sheet clears a selected text also when a drag moves the
  sheet. A drag over a value, such as a size in a bar, selects that value alone, from the left and from the
  right.
- A press on a scrollbar beside its thumb scrolls there, and goes on scrolling while you hold the button
  and move: in the panels, the list for adding an operation, the Hex, Text and Diff views, an Input's Hex
  editor and the minimap of a Words sheet. It took a second press before.
- The hover text of a button that moves away as you click it, such as *Open the operations panel*,
  no longer stays on the screen on a Mac.
- On a Mac the hand is closed while you drag the sheet or its minimap.
- After a drag of the minimap's rectangle with the middle or the right button, the next click on the
  minimap counts.
- On a Mac the small buttons of an Input's and a view's bar show which one has the keyboard's focus.
- The whole width of the operations panel's scrollbar can be dragged. The panel's resize edge covered
  half of it.
- On a Mac with Safari older than 17.5, as macOS before 14.5 can have, the sheets' tabs and *Welcome* show their
  accent colours, and the preview of a Report the colours of its code. They were missing there.
- BitsMixer: a node with several outputs no longer shows an old error beside its new result.
- BitsMixer: an arrow key held down in a node's number, such as *Shift* of *Caesar*, is one step for
  *Undo*. It was one step for each number it passed.
- BitsMixer: a file dropped on the sheet in the first moment after BinEye starts, and a node added from
  the list or with *Quick add*, is added to the document that opens.
- BitsMixer: in the web app and in VS Code, a node that needs much memory no longer says that there isn't
  enough while most of it is free.
- BitsMixer: a Report with an embedded picture of more than 64 KiB is given on the command line and to agents.
  The run ended with an error.
- BitsMixer: scrypt says with units how much memory it needs and how much it may use, such as *1 GiB*.
- BitsMixer: in BinEye for Windows, a linked file on a mapped network drive is read after *Allow*. It asked for
  it again each time.
- BitsMixer: *Collapse into a chain*, *Collapse all into a chain* and both ways to save nodes as a chain take
  an Input with more than 4 KiB in it after the document was saved or opened. They said that a loaded file
  can't go in a chain. The limit stays 64 KiB, and a text stays a text. An agent's `save_chain` takes them too,
  from a file and from an open document.
- BitsMixer: a Chinese, Japanese or Korean text inside a chain keeps its value when the document is opened
  again, in BinEye, on the command line and for agents. The chain said that it had no input, or gave
  the hash of nothing. Documents and library chains made before are right too.
- BitsMixer: a document with more than 4 KiB of text in a Chinese, Japanese or Korean encoding in an Input opens
  again. BinEye showed *Something went wrong* at each start.
- Words: a sheet that an agent renamed while you were in BitsMixer has its new name in its tab when you go back. It kept
  the old one until the next change.
- BitsMixer: a node that stops the engine each time no longer keeps the computer busy with starting it
  again, or the other nodes without a result. BinEye finds the node, which says *The engine stops at this
  node* and waits for a change or *Try again*. The rest of the sheet works on, also beside a long
  calculation, and the document can be saved meanwhile.
- BitsMixer: while a node works on, the ones that wait for their new results show the old ones dimmed for a
  moment, then say *working…*. They kept the results of the inputs before, as if they were right.
- BitsMixer: when the engine stopped just as BinEye kept a sheet's first change, the sheet had no more
  results until it was opened again. It goes on now.
- BitsMixer: in the desktop app, BinEye could say *This page and BinEye don’t understand each other* after the
  engine stopped, though nothing was wrong. It saves the document with the next engine now.
- BitsMixer: in the web app and in VS Code, a node no longer stays at *working…* for good after the browser
  ended the engine.
- Linux: the dialogs that open and save files no longer reach past the bottom of a small screen.

## 4.3.0 – 2026-12-22

The big news is **BitsMixer**, a second tool beside Words. Put a file, a text or some bytes on a
sheet, wire them through operations, and see the result of every step as you work.

- **Over 200 operations:** decode and encode, hash, encrypt and sign, compress, search, compare, and
  read formats, from JSON and certificates to photos and programs.
- **Views** show any step as hex, text, a tree or a picture.
- **Checks** say whether a result is what you expect, and a **Report** puts your results on a page you
  can save.
- **Chains** turn the steps you use often into one node of your own.

[Your first BitsMixer sheet](https://bineye.lytrax.io/help/en/guides/bitsmixer/first-sheet) takes a
few minutes.

AI agents can work with BinEye too, on the sheets you have open. And `bineye-cli` runs your documents
from a terminal, in scripts and in builds.

### Added

- `bineye-cli`, BinEye's command-line program, for Windows, macOS and Linux: it runs your BitsMixer and
  Words documents in a terminal, in scripts, on servers and in CI, and gives AI agents BinEye's tools
  on a machine without the app. One file, with nothing else to install. Download it with the other
  downloads; the install notes say how to put it on your `PATH`.
- Guides for running documents from a terminal, using Checks in a build, and setting up an agent.
  The documentation also lists every command and agent tool.
- AI agents can work with BinEye: turn on *Let agents use BinEye* in Settings > Agents, copy the setup
  for Claude Code or another agent that takes MCP servers, and choose the folders it may use. The agent
  then finds operations, reads the guides, runs your documents, and makes, edits and arranges them, in
  BitsMixer and in Words. Once you allow
  it, it also works in BinEye's windows, with you: it reads a document as you have it, unsaved changes
  included, and each of its changes shows at once and is one step you can undo. It can make a new
  document, open and close one, find the one you used last, and show you a sheet or a node. It can look
  at a sheet as a picture, or save that as an SVG or PNG file. It saves over a file of yours only after
  you say so. A window that BinEye opened for an agent asks before it closes when work in it would be
  lost. Every window shows a connected agent, with *Stop*. In the desktop app.
- The desktop app remembers the last 20 documents you opened or saved. The start screen lists them, and
  so does the arrow beside *Open* in both tools, with each one's folder and when you last used it. One
  that is gone is marked as missing. *Clear the list* empties it, and Settings > General turns it off.
- The Windows installer says when BinEye is in use, also by an agent, and waits until you close it,
  instead of replacing a part of it.
- Documentation inside BinEye, from the book in the side bar or the start screen: every BitsMixer
  operation with its inputs, parameters and errors, every node and operation of Words' calculator
  with its inputs, outputs and settings, and the bits sheet's operations and formats. The examples
  are drawn and open in their tool. BitsMixer's other nodes (the inputs, the views, Check, Diff, Tree
  and the rest) have their pages too. Two pages list every shortcut, with your system's keys, and
  every setting with its values and its default. There are first guides for both tools and the install
  notes, and a search over all of it, which finds a shortcut by what it does or by its keys. It works
  offline too.
- Words and BitsMixer: a node's menu has Documentation, which opens the node's page and leaves your
  sheet as it is. The `?` in a sheet's toolbar and Settings > About link the documentation too.
- Words: the calculator sidebar's hover says what each node and operation does, and what to watch
  for in widths, signs and overflow. The buttons under a number in the bits sheet have their names
  on hover too.
- A new start screen: start with numbers, a calculator sheet or BitsMixer, open a file of either, or
  open one of seven examples from its picture. The examples work offline too.
  Each opens as a new document of your own: change it as you like, and Save asks where to keep it.
  - Post-quantum cryptography, on six sheets: a message only its receiver can open (ML-KEM-768 and
    AES-256-GCM), the same message changed on its way and refused, a signature (ML-DSA-65), a
    public key signed by its owner, a key made from an ML-KEM and an X25519 secret together, and a
    hash-based signature (SLH-DSA) beside ML-DSA's.
  - AES encrypt, Base64 to JSON and CRC-32 of a text, for BitsMixer.
  - Full adder, IPv4 mask and Fixed-point number, for the calculator.
- Words: the calculator's ports say what they carry by their shape: a circle is a number, a diamond
  one bit (a Switch, a compare, a flag), a square a mapper's link. A wired port is bright and a free
  one faded, and its hover says in words what it takes or gives and what it's wired to. A `?` in the
  toolbar opens the legend. Every port also has a second socket on the node's top or bottom edge, so
  a wire can run straight down: hover a node or drag a wire near it to see them. Earlier versions
  open such a document with the wires on the sides.
- Words and BitsMixer: name your nodes. Double-click a node's title, or pick Rename… in its menu, to
  call an input "Key" or a view "Decrypted": in Words a Number, a Switch and the monitors, in
  BitsMixer the inputs, the views and Save to file. The name stands wherever the title did, the
  sidebar, a Check, a Diff and a Report included, with the kind's icon beside it, and a view's is
  the name its data is saved under. Two nodes of a sheet can't have the same name, nor two sheets of
  a document. A File node still shows its file's name until you give it another. Earlier versions of
  Words open such a document and drop the names when they save it.
- Words: a document made with a later version of BinEye keeps what this one doesn't know when you edit
  and save it, as BitsMixer's documents do.
- Words and BitsMixer: every node's menu has Copy ID, which copies its address in the document
  (`sheet-1/n3`).
- Words and BitsMixer: Ctrl+S (Cmd+S on a Mac) saves the document, with what you are still typing.
- Words: undo and redo, with Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y (Cmd on a Mac) and two buttons after Save
  that say what they would undo or redo. A whole drag is one step, every edit can be undone, and a sheet
  closed by mistake comes back with its nodes and the links to it. Undoing goes to the sheet where it
  happened, and undone back to what was saved, the document no longer counts as changed.
- Words: the operations sidebar's rows show their inputs and outputs, with hovers.
- Words: the calculator has BitsMixer's Reroute, a dot that bends a wire or splits it to several nodes.
  Double-click or Alt-click a wire to put one in it, or take it from the sidebar's new Wiring group. It
  passes on whatever it's given, a mapper's link too, and deleting it joins the wire again. Earlier
  versions keep the dot and its wires, but show no value behind it.
- Words: let a wire go on empty canvas and pick the node it goes to, as in BitsMixer. The list has the
  nodes that take the wire, or, for a wire drawn backwards from a free input, the ones that can feed
  it. A right-click on empty canvas opens the same list with every node.
- Words: while you drag a wire in the calculator, a port that can't take it turns red when the pointer
  reaches it, where it used to light up as any other and the wire then vanished.
- Words: every red port of the calculator says why when you point at it: a value of the wrong width, a
  range past the input's end, a Number Link whose sheet is gone, a loop. Only the operations did. A port
  that is red because of the one it's wired from says so, where a divisor from a broken link said
  "Division by zero".
- BitsMixer: Index of Coincidence and Chi Square measure how text-like a byte string is, and
  Distance gives the Hamming (bits or bytes) or Levenshtein (characters or bytes) distance between
  two inputs. XOR brute force and ROT brute force find a repeating XOR key or a ROT13/ROT47 shift
  by the same text-likeness score, listing the candidates in a table.
- BitsMixer: export a sheet as SVG or PNG, from the new Export menu over the sheet. The whole sheet is
  in the file wherever you are on it, each view scrolled as it is, with its text still text in the
  SVG; with a chain open, the chain's own canvas. The PNG can be 1 to 4 times the sheet's size. The
  file shows everything on the sheet, keys and passwords included.
- Words and BitsMixer: an exported SVG or PNG says in its metadata which BinEye made it: the version,
  the tool and the app's address, and nothing about you or the sheet.
- BitsMixer can convert raw bytes and byte groups to and from numbers in bases 2 through 36.
- BitsMixer can encode and decode Ascii85, ZeroMQ Z85 and Base85 with the RFC 1924 alphabet.
- BitsMixer can add or subtract a repeating key over 8-, 16-, 32- or 64-bit byte groups.
- BitsMixer can take or drop repeated byte ranges, including de-interleaving stereo channels.
- BitsMixer: a node with two or more outputs names each one before its value.
- BitsMixer: JSON Web Tokens in a new Tokens category. JWT Decode reads a token's header and
  claims (not verified). JWT Verify checks the signature with a secret, a PEM, a JWK or a JWK Set
  (HS*, RS*, PS*, ES256/384/512, ES256K, EdDSA) and the exp, nbf, iss, aud, sub and required
  claims against a time a Now node can give, and says why a token fails. JWT Sign makes the same
  token for the same inputs.
- BitsMixer: keys and certificates. Parse X.509 reads certificates, CRLs and CSRs (PEM, DER or a
  bundle, OpenSSL's TRUSTED CERTIFICATE with its trust settings) into their fields: names,
  validity, the public key, the extensions decoded, fingerprints and whether a certificate is
  self-signed; nothing else is verified. A certificate and its key in one PEM read as the
  certificate, and input of another kind is named in words. Public key gives the public
  key of a certificate, a CSR or a private key as PEM and DER. Parse ASN.1 shows any BER or DER as
  a tree whose rows mark their bytes, and PEM encode/decode and OID encode/decode convert between
  the forms. PEM decode also gives every block and label of a file as lists, and PEM encode takes
  one block or a list of blocks, its label typed or wired (one label, or a list paired with the
  blocks), and writes LF or CR LF line ends, so a file of PEM blocks goes back byte for byte.
  Encrypted private keys are refused: passphrases aren't taken yet.
- BitsMixer: cookies and URIs in a new Web values category. Parse cookies reads Cookie and
  Set-Cookie headers as browsers do, the attributes and expiry dates included, and lists where a
  header breaks the rules; Compose cookie writes one back strictly. Parse URI splits a URI into its
  parts and its query into pairs, and Compose URI writes one, encoding each part for its place.
  Nothing is fetched.
- BitsMixer: Line ends writes every line end of a text as LF, CRLF or CR and counts the ones it
  had, so a text an op writes with LF can be checked against a file made on Windows. The Input
  node shows a text's line ends (LF, CRLF, CR or Mixed) on its edge, chooses what Enter types, and
  converts them all in one step that undo takes back.
- BitsMixer: the Check monitor's words show a CR as ␍, so texts that differ only in their line
  ends (CR LF against LF) no longer read the same.
- BitsMixer: Report combines GitHub-flavored Markdown with live slots wired to sheet outputs.
  Its code blocks are coloured by their language, in the preview and the saved HTML.
- BitsMixer: Report slots can show live Hex, Text, Tree, Entropy and Image views. Report blocks
  scroll at a configurable height, and exports include searchable rows and embedded PNGs.
  Edit on the canvas or in the sidebar, preview typed values, and embed images by request or
  from a file. Copy the source, save resolved HTML or Markdown, or wire the HTML into another
  node. Saved files end with a small *Made with BinEye BitsMixer* line.
- BitsMixer: Report detects text in byte slots, supports display options per occurrence, and
  supplies its HTML to downstream nodes without an open preview. Report images stay with their
  chain definition, and renaming a Report or Template slot keeps its wire.
- BitsMixer: a Diff monitor compares two values, A and B. In Lines it shows the lines removed and
  added in one column, both line numbers in the gutter, the changed characters marked, and the
  unchanged lines folded with 3 lines of context (a click unfolds them). In Bytes it shows each
  differing row of A over B's, with the differing bytes marked, and says when one value is longer.
  It compares lines when both values read as text (a file in its detected encoding, UTF-16
  included) and bytes otherwise, unless its chip picks one, and a ⋯ menu can ignore white space and
  case, or compare line endings, which are ignored by default (when A's and B's differ, each side
  shows its own, CRLF or LF; compared, every row draws its ending). Previous and next go from change
  to change; Copy and Save give the unified diff (or the differing ranges). Its outputs, same and
  changes (the number of changed blocks), can feed a Check or a chain. Very different texts stop at
  10,000 changed lines and say so; values too large to compare as lines in the memory there is (many
  lines, or a few very long ones) are refused, with how much they would need, and the outputs show
  the refusal as a failed node's strip does.
- BitsMixer: Tree rows on the canvas and in the sidebar have a Row actions menu with a paged full
  value reader and Copy key and value. Clipped integer constants on Chain inputs have a selectable
  full-number disclosure with Copy. Their editor scrolls horizontally.
- BitsMixer: every Tree monitor can copy what it shows, including the original text of a parsed
  document, a built record as JSON, or a list's items.
  The Hex monitor can copy its bytes as space-separated hex pairs, with drag to select a range.
- BitsMixer: a monitor sidebar beside the canvas shows a monitor at reading size while its node
  stays where it is. It opens from the rail on the right and resizes from its edge. Selecting a
  monitor shows it in a temporary tab (in italics) that the next one replaces; pin a tab (a
  double-click, the pin button or its menu) to keep it. Pinned tabs come back when the document
  opens again on this device, each sheet its own, and a Save As copy keeps them; a pinned Report
  tab keeps its Edit, Split or Preview mode with it. A tab's menu can
  reveal the monitor on the canvas. Show in sidebar, on an output's port and on its result strip,
  opens the value in a Text, Tree or Hex view (or another view from Show in sidebar as…), reusing a
  monitor already on that output or adding one beside it. Both places share the monitor's settings
  and a Tree's folds, and read a large value once.
- BitsMixer: in the desktop app, on the web and in the installed web app, the monitor sidebar opens in a
  window of its own, for a second screen, with its own tabs and pins: from the button beside the
  sidebar's on the canvas toolbar, or from a monitor's title bar menu or a tab's menu to show that
  monitor there. The window follows the sheet, and comes back where it was. The desktop app opens it
  again at the next start when it was open at the quit.
- BitsMixer: the lock at the end of the monitor sidebar's tabs keeps the view shown while you select
  other monitors. The sidebar and its window both show the monitor you select and have a lock each:
  lock a monitor in one, and the other goes on with your selections. Locks come back when the
  document opens again on this device.
- BitsMixer: Generate QR encodes data as a QR code, a PNG or SVG image and the same code drawn in
  text, in Generate: error correction L to H, the version and mask automatic or fixed, UTF-8 ECI,
  the quiet zone and module size. Data too long for the level or version is refused with how much
  fits. The text output's row says "Text art · 37 × 19" rather than a bar of blocks, and every
  op's output row says its output's name on hover.
- BitsMixer: the Image view shows PNG, JPEG, GIF, WebP, BMP, ICO and SVG images wired into it, to
  fit, at 1:1 or zoomed with square pixels, over a checkerboard where they're transparent. Other
  bytes show their first bytes in hex. An SVG sized in mm, cm, in, pt or pc shows at the size the
  browser draws it, and a large SVG sized by its viewBox alone (a map, a drawing) is drawn rather
  than refused. Copy image puts the picture on the clipboard, with the markup too for SVG.
- BitsMixer: every monitor has a Save button in its bar and Save the data as a file… in its menu,
  which save the value it shows as a file named after the view, or the node upstream, with an
  extension from its type. A long save shows its progress with a Cancel, and a save that doesn't
  finish removes its partial file. A value that changes while it's being saved fails the save rather
  than mixing two values in one file, and the desktop app refuses to save over a file the sheet is
  reading.
- BitsMixer: Save to file remembers a destination on this device. Press Write to replace the
  file with the node's current input. Browsers without writable handles download each write.
- BitsMixer: Generate UUID supports versions 1, 3, 4, 5, 6, 7 and 8, Nil and Max. Analyse UUID
  shows the decoded fields in a Tree. Generate UUID offers raw bytes in RFC or Microsoft order,
  and Analyse UUID reads both orders. Generate stores
  the seed and time used by UUIDs, and fills the randomness fields of Random bytes and the
  ML-KEM and ML-DSA operations.
- BitsMixer: Date operations for UNIX, FILETIME, Cocoa, HFS+, GPS and DOS timestamps. Parse and
  format dates with presets or a custom pattern and its live legend, shift dates by calendar and
  clock units, compare two dates, inspect Date parts in a Tree, or store the current UTC time with Now.
  Offset fields offer presets and still accept typed fixed offsets.
- BitsMixer: Number inputs and chain constants adapt their integer width and signedness to the
  value typed, up to 1024 bits. Integer arithmetic is exact until a width is chosen.
- BitsMixer: Parse P-list reads Apple property lists, binary or XML, as a Tree, in Parse: dates
  and data show as such, integers keep all their digits, and a damaged file is refused where it is.
  A P-list inside a signed profile (`.mobileprovision`) is pointed at, with the range to Slice.
- BitsMixer: Filter bytes (remove white space, null bytes, controls, non-ASCII or bytes you list,
  or keep only them), in Bytes; Remove ANSI (terminal colours and escape sequences out of captured
  output) and Change IP format (IPv4 addresses as dotted, decimal, hex or octal), in Text; and MIME
  header decode (`=?UTF-8?B?…?=` encoded words in mail headers), in Encode. A line that isn't an
  address, or a bad encoded word, is refused where it is, and the Hex and Text views mark that
  byte.
- BitsMixer: Normalise Unicode (NFC, NFD, NFKC or NFKD, Unicode 18) and Remove Diacritics (café
  to cafe, with letters such as ø, ł and ß kept as they are), in Text.
- BitsMixer: To Charcode and From Charcode (code points as numbers in base 10, 16, 2 or 8), Escape
  string and Unescape string (a string literal's escapes in JSON, JavaScript, C or Python), and
  Escape Unicode and Unescape Unicode (`\u00E9`, `U+00E9`, `%u00E9` or `&#xE9;`), in Encode. Each
  reads its style's escapes exactly: one that's cut short or that the style doesn't have is
  refused where it is, and the Hex and Text views mark that byte.
- BitsMixer: Parse CSV reads a CSV file as a Tree: a list of records named by its header line (any
  line, so a title above it is skipped), or a list of lists without one; *Rows as* Lists gives
  the data rows as lists and the header's names on their own output. Detect finds the delimiter
  (comma, semicolon, tab or pipe, or Excel's `sep=` line) and the node shows which; a file it
  can't decide is refused with words, never read as commas by default. None reads one column.
  Blank lines at the end of a file aren't rows.
- BitsMixer: Format CSV writes a Tree of records or lists as CSV, with a header row, quotes only
  where a field needs them, and a list or a record in a cell as compact JSON. Its last row ends
  with a line break, as spreadsheets write (*End with a line break*, on by default).
- BitsMixer: Template fills a text's slots with the values wired into them, one input per slot.
  The slots are written `${name}`, shell's `$name`, `{name}`, Mustache's `{{name}}` or `%name%`,
  as its Syntax says; the text is a full-width editor that grows with the node, slots highlighted
  and a malformed one marked where it is. Each slot can escape its value for JSON, XML text, an
  XML attribute or a URL; numbers, true/false, bytes and records go in as text, and a list fills
  the template once per item. *Rename slot…* renames every use of a slot and keeps its wire, and
  so does editing the text around it or switching to a syntax that still has the slot. A syntax
  that can't read the text is greyed in the menu, saying why. A slot can be named like any port,
  `out` included.
- BitsMixer: Format XML writes a Tree using xmltodict-style, BadgerFish or JsonML. It can also
  re-indent or minify a parsed XML document, keeping its declaration, doctype, comments, CDATA
  and mixed content as written.
- BitsMixer: chains, your own ops made from a sheet. Select some nodes and collapse them into a
  chain: it becomes one node with the inputs, outputs and parameters you choose, and opens back
  into its sheet to edit, with a breadcrumb back out. Edits change every use in the document, or
  keep one as a copy. Chains go into a library shared by your documents, with marks that say when
  a document's copy is older or changed, an update that shows what it changes, and export and
  import of chains as files. Wire a list into a chain and it runs on each item; repeat a chain
  until it fails, until nothing changes or a set number of times, and step through its items or
  passes inside; bypass it to pass its main input on.
- BitsMixer: *Save as a chain in the library…* copies a sheet into the library. *Duplicate chain*
  opens an editable copy from the instance, picker, library or breadcrumb.
- BitsMixer: undo and redo work across a document’s sheets and chain definitions. Use the toolbar
  buttons, Ctrl+Z and Ctrl+Shift+Z or Ctrl+Y, or Cmd+Z and Cmd+Shift+Z on macOS. The macOS desktop
  and VS Code also support document undo and redo in their Edit menus.
- BitsMixer: Detect format identifies binaries from their signatures and exposes matches as a
  record. Bytes outputs show the matches in a badge with signature offsets and shortcuts to the
  op that reads them: Parse media, List archive, or the gzip, zlib, bzip2, XZ, LZMA and Zstandard
  decompressors, set for that format. It knows 16-bit Windows and OS/2 (NE), linear (LE, LX) and
  plain DOS executables. Opening one of the sheet's popovers closes any other.

- BitsMixer: the Reroute, a dot a wire passes through. Double-click a wire, or Alt-click it, and a
  dot appears where you clicked. The picker lists it under Wiring. Drag either socket's knob around
  the ring to steer its wire. The menu turns both sockets a quarter (Alt+R on selected reroutes)
  or resets them to left and right. You can connect by dragging an empty input to an output.
  Deleting the dot never cuts the wire: it dissolves, and the wire carries on through. A reroute
  carries whatever feeds it and takes part in the types' rules; the old BinEye that doesn't know it
  still opens such a document, keeping the dot and its wires untouched.
- BitsMixer: let go of a wire on empty canvas and a search opens there, listing what could go. From
  an output it offers the nodes whose input takes what the wire carries (the Reroute leads the
  list); from an input with nothing on it, drawn backwards from the port, it offers what could feed
  it. Typing filters, Enter chooses, and the node lands with the very port the wire needs under
  your pointer, wired at once. Escape leaves nothing.
- BitsMixer: twin sockets let a stack of nodes wire straight down. A twin input is on the node's
  top edge and a twin output is on its bottom edge. Each wire uses the socket you drew it from and dropped it on; drag an input's wire onto its
  other socket to move it there. The twins show when you hover a node, when a wire you drag comes
  near, and wherever a wire uses one; otherwise a node looks as before. An older BinEye opens such a
  document with those wires on the side sockets and keeps them on save.
- BitsMixer: Set at path, Delete at path and Merge change a tree. Set puts any value (a text, a
  number with every digit, a bool, bytes as Base64, Hex or text, another tree, a list) at every
  place a JSONPath finds, and with *Create missing* adds the member where an object lacks it. Delete
  removes what the path finds, and Merge merges one tree into another, deeply. They take JSON,
  YAML and TOML trees and give JSON ones, ready for Format JSON, YAML or TOML.
- BitsMixer: the Tree node builds a record from typed and wired rows. Wire a key or value at its
  left-edge socket or drop a wire on the cell. Add text around a wired cell, such as
  `user-${value}`.
  Add, move or fold nested objects and arrays, keep every digit of a typed number, and lay out
  literal rows from a pasted JSON sample.
- BitsMixer: SLH-DSA key generation, sign and verify, in Post-quantum: the hash-based signatures of
  FIPS 205 (SPHINCS+ is their earlier name), all twelve parameter sets, with a context and
  deterministic or hedged. An s set's signature is smaller and takes seconds to make in a browser; an
  f set's is larger and takes a fraction of a second. Verify says in words why a signature is refused.
- BitsMixer: X25519 key generation and key agreement (RFC 7748), in Keys and certificates: the shared
  secret of your private key and the other side's public key.
- BitsMixer: Read PQ key shows an ML-KEM key or ciphertext, or an ML-DSA key or signature, as a
  Tree of its parts with FIPS 203's and FIPS 204's names (t̂ and ρ, c̃, z and h…), the parameter
  set found from the size. Each row gives its offset and length, a click marks its bytes in a Hex
  view, and a pin wires any part out. A size that fits another kind says which one ("the size of
  an ML-KEM-768 decapsulation key").
- BitsMixer: Read format shows a PNG, ZIP, gzip or tar file as a Tree of its fields, read by their
  specifications: chunks, headers, the central directory and each entry, pax records (a pax size
  applied to the member after it) and GNU tar's large and negative numbers. Each row
  gives its offset and length and marks its bytes in a Hex view; numbers show in decimal and hex,
  enums and flags with their names (`0x8 (deflate)`). Format is the detected one, or one you pick;
  a damaged or cut file is read as far as it goes, with what was wrong listed with its bytes. A
  format badge's _Open as format view_ adds Read format and a Tree view in one step. Executables
  read too: a Windows PE (headers, sections, imports, exports, resources, exceptions, relocations,
  the certificate table, and whether an ARM64 image is ARM64EC or ARM64X), a Linux ELF (program
  and section headers by name, symbols, dynamic tags, relocations, notes) and a macOS Mach-O (thin
  or fat, load commands, symbols, function starts, the code signature's directory).
- Settings: a gear at the bottom of the sidebar opens the app's settings, one section per tool
  beside General. Words has Drag Lock and the PNG export scale; BitsMixer has both, Converters and
  *Embed added files up to* (Always link, 1, 4, 16, 64 or 256 MiB). A change shows at once in
  the open tool, and in the app's other tabs or windows. General tells the app's version, its
  license and privacy policy, and on the web whether the browser keeps the settings for good.
- BinEye can tell you when a newer version is out: in the Windows installer and portable versions,
  the macOS app and the AppImage. It asks you once, at the start, whether it may check; nothing is
  requested before you answer, and you can change it in Settings, under General. With a yes it asks
  bineye.lytrax.io for the newest version, and says only which version you have. A newer one shows as
  a small icon over the settings' gear, with the download, what's new, and Skip this version.
  Nothing is downloaded or installed by itself. Check now, in Settings, works either way. The
  versions from the Microsoft Store and the Snap Store are updated by their stores and never ask.
- What's new in every version, in Settings under General, beside the license.
- BinEye is open source, under the GNU AGPL, version 3: the source code is at
  https://github.com/LytraX/BinEye, and bugs and ideas go to its issues. What you make with BinEye
  stays yours. Settings, under General, links the source code and the notices of the software
  BinEye includes; the license and the notices also come with every download. The Windows installer
  shows the notice.

### Changed

- BinEye's downloads are on GitHub now, with each version's release. The download links on the site stay
  the same and lead there.
- The privacy policy is rewritten: it lists every request BinEye makes, on every platform, what each
  one says and how to turn it off, and how long our server keeps its log.
- Words opens with a new document and a number sheet, where it asked you to create or open one. Close
  goes to the start screen.
- Words and BitsMixer have a new file row. The document's name is beside the buttons, with a dot
  before it while it has unsaved changes and an × after it that closes it. Save As is in the menu of
  Save's arrow, and in Words New's arrow starts a document with a number or a calculator sheet. In a
  narrow window New, Open and Save become icons and the row stays one line.
- Words and BitsMixer: right-click the document's name to show its file in its folder, or to copy the
  file's name or full path. In the browser only the name can be copied.
- BitsMixer can close its document: the × asks about unsaved changes, then goes to the start screen,
  and the next start doesn't reopen it.
- A new document you haven't changed counts as nothing to save: BinEye doesn't ask before it replaces
  one, and the next start shows the start screen instead of it.
- Words: the calculator's nodes have BitsMixer's colours where they do the same thing, and the
  monitors its dark headers, each with its own icon. A Number Link has a link's icon and the number
  sheets' colour.
- Words: the calculator's nodes are in a sidebar beside the sheet, in place of the toolbar's buttons
  and menus, with a search on top that finds an operation by its name, its mnemonic or its operator
  (`popcnt`, `<<`, `+`). Click an entry to add it, or drag it to where you want it. Groups fold, the
  entries you use most can be pinned at the top, and the panel resizes and closes; BinEye remembers
  all of it. The toolbar now fits one row in a narrow window.
- Words and BitsMixer use rounded sheet tabs with coloured type marks, full-title hints, keyboard
  navigation and a thin overlay scrollbar. BitsMixer's monitor sidebar uses the same tab style.
- Words asks for confirmation before closing a sheet with content or incoming Number Links.

- BitsMixer: the picker groups parsers under Parse, record builders and editors under Records,
  and text formatters under Format. A Tree in a chain detects bytes per value until you pick a rule.
- BitsMixer: a text in an operation's field that takes more than one line is read from the left and
  breaks between words, not in the middle of them. One line stays at the right.
- BitsMixer: one-line fields (names, numbers, paths) no longer show the Lines chip and the length.
- BitsMixer: an error quotes at most 256 characters of a name, a path or a value, then says how
  long it is ("…(52,428,800 characters)"), so a huge name is refused at once.
- BitsMixer: ops and chains run faster per item when a list contains slices of a file.
- The desktop app starts much faster on Windows: about 1 to 1.5 s to a document, where it took 3.5
  to 6 s. It no longer compresses its own page again at each start. BitsMixer documents open sooner
  on every desktop and in the browser too: BitsMixer's code loads while the window draws.
- On Windows the app's window appears as soon as BinEye starts, in its own colours, and the app
  loads inside it; it used to appear about 0.7 s later, with nothing on screen until then. And if
  Microsoft Edge WebView2 can't start, BinEye says so instead of closing without a word.
- A start that takes a while shows what it's doing, in the window's centre: "Loading BinEye",
  "Starting the engine", "Opening <document>", with a bar only where there's something to measure
  (in the browser, BitsMixer's download). A quick start shows nothing. If BitsMixer's engine can't
  start, it says so, with Retry.
- The web app's first visit starts without waiting for BitsMixer's engine (5 MB): it downloads in
  the background once the app is ready, so every tool works offline once BinEye has been opened
  online. A visit that goes offline before that download finished says "BitsMixer needs to be
  opened once while online before it works offline" when BitsMixer is opened, with Retry.
- Switching between Words and BitsMixer is quicker, and each tool comes back as you left it: the
  sheet's zoom, scroll and selected nodes, and its monitors brought up to date. A tool you've
  opened stays ready while another one shows; a tool you never open isn't loaded.
- The desktop app and the installed web app reopen the tool you last had open, Words or
  BitsMixer, with its document; they always reopened Words before. If that tool has nothing to
  reopen, the other one opens when it has a document. Settings and Help don't count: closing the
  app on them reopens the tool you had before.
- The desktop app's open dialog starts in the folder of the last file you opened, and its save
  dialog in the folder of the last file you saved, each remembered across runs (Windows, macOS and
  Linux). In Chrome and Edge the file pickers remember their own folders, one for opening and one
  for saving.
- The desktop app opens where and as large as you left it, maximized if it was, on Windows, macOS
  and Linux. It used to open at 800 × 600 wherever the system put it. If the monitor it was on is
  gone, or the screen got smaller, the window comes back where you can reach it: centred, and no
  larger than the screen. On Linux with Wayland the size and the maximized state come back, and
  the system chooses the place.
- BitsMixer puts a new node where it fits as it will be drawn: next to a tall node, a long Input or
  one you widened, it no longer lands partly over it, so some land elsewhere than before.
- BitsMixer's Text view finds the encoding by itself: a new view is on Auto, and its bar says
  what it found ("Auto: windows-1253", "Auto: shift_jis"), from the value's first 64 KiB, with the
  same detector as Detect encoding. Binary data says "Auto: UTF-8, nothing detected". Choosing an
  encoding sets it as before, and Text views in saved documents keep theirs.
- BitsMixer's number fields that hold a number of bytes (sizes, offsets, lengths, Most output) take
  sizes: type `1 GiB`, `1.5 MiB`, `20 kB` or `-2 KiB`, and the field shows the number with its unit
  beside it ("1 GiB"). A size that isn't a whole number of bytes, or a unit it doesn't know, is
  refused in words.
- Number fields read the usual prefixes, in Words and BitsMixer: type `0x1F`, `0b1010` or `0o17`
  in a field of any base, upper or lower case, with a minus where the field takes negatives, and
  `_` between digits (`0xFFFF_FFFF`). The field turns to the prefix's base, so what you typed stays
  as you typed it. Digits the prefix doesn't have (`0x1G`), a prefix with no digits, or a size after
  a prefix (`0x10 MiB`) are refused in words.
- BitsMixer's Random takes a seed up to 2^64 − 1 and Counter a start up to 2^64 − 1 and a step from
  −2^63 to 2^63 − 1, where both stopped at 2^53 − 1. A document keeps such a number exactly, as
  Words' documents do.
- BitsMixer's Strings on a large input gives the first runs it finds (1,048,576 by default) and
  says that the input has more, where it used to fail with "More than 1048576 runs".
- BitsMixer's Detect encoding, and Decode text on Detect, say a binary input isn't text, where they
  named a single-byte encoding for it.
- BitsMixer has the older hashes and ciphers that old files, CTFs and reverse engineering still
  meet: MD4 (NTLM's), RIPEMD-160 (Bitcoin's), Whirlpool, DES and Triple DES, and Blowfish, in ECB,
  CBC, CFB and OFB, on the desktop and in the browser. HMAC and PBKDF2 offer MD4, RIPEMD-160 and
  Whirlpool too. A weak DES key works, as the standard says, and the node's status notes it.
- BitsMixer has the fast non-cryptographic hashes: xxHash (XXH32, XXH64, XXH3-64 and XXH3-128, in
  the form xxhsum prints, with a seed up to 2^64 − 1, typed in decimal or with 0x), MurmurHash3 (x86_32,
  x86_128, x64_128, with a 32-bit seed) and FNV (FNV-1 and FNV-1a, 32 and 64 bits). A large file is
  hashed as it's read, never held whole.
- BitsMixer's List archive and Extract file read 7z and RAR (RAR5, and RAR 1.5 to 4.x) too, besides
  ZIP and tar, on the desktop and in the browser: every 7z method and filter 7-Zip writes, solid
  blocks (an entry in one is read by decoding its block from its start), and a 7z whose header is
  encrypted, listed with its password. List archive also gives the archive's own facts: its
  comment, whether it's solid, locked or has a recovery record. A 7z's encrypted entries are
  extracted with their password (7-Zip's usual LZMA and LZMA2, with or without a filter); a wrong
  password is said in words, and no byte of the entry is given. Encrypted RAR entries, and a set
  of volumes, are refused in words.
- In List archive, a name that can't be read (bytes that aren't the UTF-8 the format says, or a
  RAR name in a code page the archive doesn't state) no longer hides the archive: the entry is
  listed with its name's bytes in hex and the reason, every other entry as usual, and Extract file
  reaches it by its place in the list (its new Index option).
- BitsMixer has Parse media: a photo's or an image's metadata as a tree, on the desktop and in the
  browser. JPEG, PNG and APNG, GIF, WebP, TIFF (BigTIFF, DNG, CR2...), BMP, HEIC and AVIF: the
  size, depth and colours as the file states them, the camera's tags, every EXIF entry with its
  words, GPS in decimal degrees, XMP, IPTC, the ICC profile's name, the comments, the embedded
  thumbnail, and the file's segments, chunks or boxes. A row marks its bytes in a Hex view. Only the
  file's structure is read, so a 1 GiB image costs a few hundred bytes of reading; a damaged file
  still gives what it holds, with warnings.
- Parse media reads audio too: MP3 (ID3v2, ID3v1, APEv2, Xing, VBRI and LAME's tag), FLAC, Ogg
  Vorbis and Opus (and FLAC in Ogg), WAV (and RF64, BWF's bext), AIFF and AIFF-C, and M4A. A song's
  duration as the file states it (or counted from its frames, never estimated), its streams' codec,
  rate, channels and depth, every tag with its bytes, the common names (title, artist, album...)
  from each block that states them, its chapters, and its cover art on the Pictures output, decoded
  when the file stores it encoded. A 1 GiB WAV or M4A costs a few hundred bytes of reading.
- Parse media reads video too: MP4, MOV and 3GP (fragmented MP4 included), Matroska and WebM, AVI
  (and OpenDML's large files) and FLV. A video's duration as the file states it, its streams'
  codec, size, rotation and frame rate (only where the file states one), a phone video's place
  (GPS) and date, every tag with its bytes, chapters, and a Matroska file's attached pictures on
  the Pictures output. A 1 GiB video costs a few hundred bytes of reading: the media data is
  skipped by its sizes, never read. A compressed AIFF-C no longer gets a duration, since its
  frame count can't be read exactly, and an M4A or MP4 also says how long its edit lists play.
- Parse media reads Windows Media files too: WMV, WMA and other ASF files. Their duration (as
  Windows gives it), their streams' codec, rate, channels, size and frame rate, their title,
  artist, album, year, genre and track, every WM/ attribute with its type, markers as chapters,
  the codecs a file names, whether it's DRM-protected, and its cover art on the Pictures output.
  A 1 GiB WMV costs about a kilobyte and a half of reading.
- Parse media reads a JPEG's Multi-Picture Format (MPF) index, as phones write it: the other
  pictures stored after the first one (a large preview, a second view, a depth or gain map) show
  as nodes in the tree, each with its own markers, Exif and XMP, and come out on the Pictures
  output. The first picture's scan data now ends at its own EOI, and bytes after the last picture
  give a warning. The scans are never read, so a 30 MB photo still costs a few hundred bytes.
- Parse media reads old files' tags in a local code page: More options, Text encoding (Windows-1253
  for Greek, Windows-1251 for Cyrillic, Shift_JIS...). It applies to ID3v1, ID3v2's Latin-1 text,
  WAV's and AVI's INFO, AIFF's text chunks and QuickTime's older text. By default that text is read
  as the specifications say. Unicode text is never changed by it.
- Fix mojibake applies the pair you choose: with Wrong encoding chosen, the text is read back
  whenever it reads back without an error, even when it looked clean (Greek tags read as
  ISO-8859-1), and What was fixed says "read as ISO-8859-1, now Windows-1253". When it can't, it
  says which character stopped it.
- A Tree view's pin of an object Parse media wrote (its tags, its streams) as raw bytes says it
  isn't in the file, where it gave {}. As text, it says to pin it as a tree.
- BitsMixer's views resize live: while you drag a Tree, Hex, Text, Entropy or Check view's corner
  (or an Input's), its rows, columns, chart and scrollbar follow the drag, instead of keeping the
  old size until you let go. The wires follow too, and the resize is still one change to undo.
  A Hex view too narrow for 16 bytes a row shows 8, as the Input does, so its bytes and their text
  are never cut; it can be made narrower than before, and keeps its place when its rows change.
- A Tree view on a tree an op built about a file (Parse media, List archive, Strings, Find all,
  Find bytes, Detect encoding's candidates) names that op instead of "JSON", gives the tree's own
  size (the one the op's output shows) and what it was built from, such as "from 2.5 MiB of JPEG".
  A value the op wrote itself, such as a warning, says it isn't in the file, and selecting it no
  longer marks unrelated bytes in a Hex view of the file.

### Fixed

- A node's outline is whole at every zoom. Edit boxes and separators covered parts of it at some
  positions.
- Two BinEye windows that save their settings or open documents at the same moment no longer lose the
  change of one of them. In the desktop app.
- BitsMixer: *Collapse into a chain* of a Split, or of another node that gives what it is given, no
  longer breaks the sheet when a text goes in. The chain's output was made for bytes, and the sheet
  said that the types don't match. The wires' colours and hovers say text there too, and a converter
  you chose on such a wire no longer applies where the value is already text (a text into Split,
  then into a text input).
- BitsMixer: Repeat *until it fails* shows the error when a file it reads can't be read any more. It
  took that as the end and gave the pass before as its result.
- BitsMixer: saving a document keeps the bytes of a source made by a later version of BinEye. They were
  left out of the file.
- BitsMixer: a node no longer shows another sheet's failed checks. After you switched sheets, a
  node with the same id as a failing Check on the sheet before could show that Check's rows in its
  status icon.
- Words: the calculator's zoom shows each step while you zoom, not only once you stop.
- Words: Maximum gives the larger number when one input is signed and the other isn't. An unsigned 255
  beside a signed 8-bit number came out as -1; it is 255 now, at 16 bits.
- Undo and redo work on a keyboard of another alphabet, such as Greek or Cyrillic. So do Ctrl+A and
  Ctrl+C in BitsMixer's views and P to pin an operation.
- Words: a wire drawn from a Number's round port to a mapper connects, by the Number's Mapper port. It
  was refused before, though the mapper's port lit up.
- Words: the Bits Mapper picks the bit under the pointer on an 8-bit number too.
- Words in Chrome and Edge: Save writes to the file you opened or saved before, where it asked for the
  place each time.
- Words: the list of *Rows* on a number sheet closes with Esc and with a press outside it.
- The links at the top of the side bar have names: a screen reader reads them, and they show when
  you point at them.
- Words: the labels on a number sheet's scroll strips no longer break in two lines.
- BitsMixer: an Image view on a list, such as Parse media's Pictures, shows one picture at a time
  with a ‹ 1 / 2 › stepper, as the Hex view does. It showed the file's main picture instead (with
  its size and its turn), whatever the list held. Copy and Save act on the picture shown.
- BitsMixer: on a list, the Hex view's Save writes the item shown, the Entropy view steps through
  the items and measures the one shown, and Save to file says it writes one value, not a list.
  They wrote or measured the whole list value: the items with the list's index and trailer.
- BitsMixer: a click in a Hex view selects the smallest row that holds the byte in a Tree view of
  what Parse media read from the same file (an EXIF entry rather than the IFD around it, a JPEG's
  marker, an MPF picture's segment, a box past a fragmented MP4's first 4,096), where it selected
  the whole tree.
- BitsMixer: a node that refuses its input shows its refused status, never a spinner that keeps
  turning after the refusal.
- BitsMixer: typing into an Input's Text mode, a Template or a Report no longer turns every CR LF
  of a loaded file into LF: the line ends the edit doesn't touch keep their bytes, and the field's
  own undo and redo, and a cut pasted back, give them back as they were.
- BitsMixer: Report HTML settles when chain Checks read it and resumes after Cancel and Run.
  Repeat and run-per-item instances show a Report error when the page needs a wired value for
  each item. Report preserves multiline HTML blocks, decimals and quote line breaks. Resolved
  Markdown keeps inline slot values as text.


- BitsMixer: the Tree monitor's selection footer stays fully visible above Pins in the sidebar
  for records and lists.
- BitsMixer: the Check monitor's = menu no longer offers a row's own value (`a = a`, or
  `a first = a item 0`), but does offer the same input's other properties (`a length = a size`),
  and compares text with bytes (by the text's UTF-8 bytes, the row saying "as UTF-8") and a Tree
  with another Tree by value; before, a Tree's menu was empty, and with no other Tree wired it now
  says to wire one. *Another input* starts on another input when one is wired, never on the row's
  own value. A row saved as `a = a` says why it isn't checked. Where two texts differ inside a
  character, the row's words start on that whole character.
- BitsMixer: a JSONPath in Query or a pin finds a JSON5 member whose name has no quotes or single
  quotes (`{a: 1}`); before, it found nothing.
- On Windows, when another program has one of your BitsMixer documents open (a backup tool, an
  antivirus scan, an editor), BinEye says "This document is open in another BinEye window or
  another program", where it named only another BinEye window.
- Reloading the page in the desktop app (Ctrl+R, or Reload in the right-click menu) brings back the
  BitsMixer document you had open, with its unsaved changes. With a large document it often said
  "The last document is open in another BinEye window" and started a new sheet instead.
- BitsMixer on the desktop no longer deletes a document's unsaved changes when you open a copy of
  it (a copy made in Explorer or Finder, or a file sent and sent back). Opening a file from the
  command line or with a double-click keeps the unsaved changes of the document you had open, and
  opening that document's file again shows them.
- BitsMixer in the browser keeps each file's unsaved changes apart too: opening a copy of a
  document, or the same document dropped without its file, no longer replaces the original's
  unsaved changes, and the toolbar says when another file of the document keeps some. Opening a
  document another tab has open says so in words.
- A second BinEye window that starts while another one has the last document open starts a new
  sheet and says so, where it showed an empty sheet with no words. Two windows never write the
  same document at once on Linux and macOS either: the second says "This document is open in
  another BinEye window", as it does on Windows.
- BitsMixer never saves a sheet whose Input, File or List node has lost its value: the save stops
  and says which node and sheet, and the file stays as it was. An Input, File or List without a
  value says why on the node itself, and one whose value isn't in the document can be typed into
  (or given a file) at once. A file loaded into a node never takes the place of another node's
  value.
- The desktop app shows the tool again when its page is reloaded on a tool's address (Words, for
  one): it answered "Not Found" before.

## 4.2.0 – 2026-11-12

### Added

- The bits sheet reads 16-bit words as bfloat16 (`BF16`) and 8-bit words as E5M2 (`E5M2`), next
  to `FLOAT`. A float shows its exact value when that is short or a whole number, and otherwise
  the shortest text that reads back to it; a muted `≈` marks a text that isn't exact, and its
  hover gives the exact value. Subnormals and quiet or signaling NaNs are named at the end of the
  line, and the bit grid's labels show the sign, the exponent and the mantissa, with their bits on
  hover.
- Two toolbar items step a float to the next one down or up; their hover gives the step.
- The calculator does float arithmetic. A new Float menu holds seventeen operations: `FADD`,
  `FSUB`, `FMUL`, `FDIV`, `FSQRT`, `FMA` (multiply-add, rounded once), `FNEG`, `FABS`, `FMIN` and
  `FMAX`; the compares `FEQ`, `FLT`, `FLE` and `FUNORD` (unordered), each giving 1 or 0; and the
  conversions `ITOF` (integer to float), `FTOI` (float to integer, truncated toward zero and
  clamped to its width, signed or with an unsigned result) and `FCVT` (one float format to
  another). Each node computes in one of eight formats, from E4M3 and E5M2 through binary16,
  bfloat16, binary32 and binary64 to binary128 and binary256; on Auto it follows its first input
  (`ITOF` its integer's width), and an input of another width or format turns its dot red. A
  rounding row picks nearest (ties to even), toward zero, up or down. The IEEE flags (invalid,
  divide by zero, overflow, underflow, inexact) can be ticked to become outputs. The result shows
  as the bits sheet shows floats, with a muted `≈` when the text isn't exact and the exact value on
  hover, under a chip naming the format; a Number monitor reads a bfloat16 or E5M2 result in its
  own format.

### Fixed

- Typing a float rounds it to the nearest one (0.1 is accepted), and a snackbar gives the value
  stored. `inf`, `nan` and `-0` can be typed, and 128 and 256-bit words are editable.
- -0 shows as `-0.0`, E4M3 shows 256 to 448 as numbers (not Infinity or NaN), and floats show
  their exact or shortest text instead of 20 fraction digits, in the bits sheet and the Number
  monitor.
- On Linux and macOS, the bits sheet's Formats chips are centred in their box and never cut to
  `A…` or `BF…`. When they don't fit, the box shows the ones that fit and a `+N` chip. The Formats
  box can now be reached with Tab and opened with Enter or Space; Escape closes it.

### Changed

- The bits sheet's toolbar controls (Resolution, Formats and Rows) are calmer: no shadow, and a
  background a shade darker than the toolbar's instead of near-black.

## 4.1.1 – 2026-11-07

### Fixed

- On Linux and macOS, a calculator Number's long rows no longer break before their last digit:
  the binary row of a 16-bit or 32-bit Number and a long float row now fit on one line, in the app
  and in SVG and PNG exports. The text is sized for the monospace font your system actually uses.
- In the desktop app and the installed web app, the sidebar's home button shows the welcome screen
  again while a document is open, instead of going straight back to the document. In a desktop app
  started with a file, going home no longer opens that file again, which replaced the open
  document and its unsaved changes without asking.

### Changed

- The welcome screen lists the Snap Store first under Linux; it installs BinEye and keeps it up
  to date.
- The welcome screen's "Blog post" link now always opens the latest BinEye post.

## 4.1.0 – 2026-11-06

**Why 4.1 after 2.0.** BinEye's version numbers now continue its whole history: BinEye 1 (Visual
Basic, 1999) and BinEye 2 (C++, 2007) came before this rewrite, whose 1.x and 2.0.0 releases count
as versions 3 and 4. So the release after 2.0.0 is 4.1.0. Nothing is skipped or missing, and the
document format is unchanged: 4.1 opens and saves the same files as 2.0.

### Added

- Calculator sheets get many new operations:
  - arithmetic: add, subtract, multiply, divide (with its remainder), modulo, negate, absolute
    value, minimum and maximum, with optional carry, borrow and overflow outputs;
  - bits: rotate left and right, count the set bits, leading and trailing zeros, the highest set
    bit, parity, and read a single bit;
  - compare: equal, not equal, less than, less than or equal;
  - width and sign: sign-extend, zero-extend, truncate, resize, and mark a value signed or
    unsigned.
- The NAND, NOR and XNOR gates, and three ready-made circuits: the half adder, the full adder
  (each with its carry) and the multiplexer.
- The Number node takes its value in other formats, as a number in a number sheet does: pick
  formats (hexadecimal, octal, binary, the other bases, float) from its menu, and each one gets a
  row you can type in. Its SIGNED / UNSIGNED label is now a toggle, so `0x80` typed in hex reads
  -128 or 128 at a click. A Number linked to a number sheet gets the same rows and toggle, and
  they change the sheet.
- The Switch, an input you flip between 0 and 1, and the LED monitor, which lights up when its value
  isn't zero (green, red, amber or blue).
- The operation nodes and the add menus show gate and shift symbols, and the operations are
  grouped in five menus: Logic, Math, Bits, Compare and Width.
- Linux: BinEye in the Snap Store (`snap install bineye`), beside the AppImage.
- Windows on ARM: native arm64 installer, portable exe and Store package. On an ARM
  Windows PC BinEye now runs native instead of emulated; the Store picks the package
  for your PC, and the install guide tells which download fits which machine.

### Changed

- A right shift (`>>`) now keeps the sign of a signed value all the way along a chain of
  operations. In 2.0 only the first operation after a signed Number knew the sign, so a second
  shift filled with zeros: two `>>` by 1 on -128 gave 96, and now give -32 (an 8-bit example).
- An exported calculator sheet now draws the option rows of its nodes (amounts, widths, LED colors)
  as they look on screen.
- The developer console (F12, right-click Inspect) is open only in development builds of BinEye;
  the released app no longer opens it.
- Desktop and the installed web app: starting BinEye without a file now opens straight into the
  document you had open - it really does reopen where you left it.

### Fixed

- Desktop: clicking a link whose kind BinEye cannot open (an ftp:// address, a system-settings
  link, anything but a web or mail address) no longer closes the app. The link simply doesn't open
  and a short message is shown.
- Linux: clicking a link that contains shell characters ($, backticks, semicolons) no longer runs
  hidden commands in the background; the address is handed to the browser exactly as written.
- Windows: BinEye opens from a folder whose name uses letters your PC's language settings can't
  spell - a Chinese-named install folder on a Greek PC, for example - and a document with such a
  name opens from the command line too.
- Windows: a link with letters outside your PC's language settings (an accent, a non-Latin name)
  opens the right address instead of a garbled one.
- Desktop: if BinEye can't start its small built-in web server, it now says so and closes, instead
  of opening an empty window that only shows an error.
- Windows: moving the window between monitors with different scaling resizes the page to the
  right scale at once - it could stay stuck at the old scale (tiny text on the sharper screen, or
  a page spilling out of the window), and dragging along the edge between the monitors made the
  window flicker between the two sizes.
- The web app opens the current version on the first visit for people who used it in 2025 - a
  leftover 2025 service worker no longer keeps them on the old app until they close every tab.
- A session from an early 1.x version opens with its sheet tabs and toolbar again - it could get
  stuck on one sheet, with no way to add another.
- macOS and Linux: a change made just before closing the window is no longer lost - the window
  waits for it to be written before closing, as it already did on Windows.
- Windows: the uninstaller now removes the Start Menu folder and the debug log too. Your session
  and settings (`%APPDATA%\BinEye`) stay, like after any uninstall; the install guide says how
  to remove them.
- Windows: the uninstaller now removes BinEye's `Software\Lytrax` registry entry too - the key
  survives only if other Lytrax software uses it.
- The Store app's icons (Start menu, taskbar, app list, Settings) are now the right pixel size
  at every display scaling - the package carried icons that were scaled to the wrong sizes.
- An error at start-up (a bad command-line argument, a file that is gone) is shown again even
  when its message runs over several lines - such an error could get lost and BinEye opened
  as if nothing happened.

## 2.0.0 – 2026-10-31

### Added

- **Calculator sheet**: a new sheet that computes values from other values. Connect nodes on the
  canvas: Number, Integer Words Selector, Color RGBA Selector, Color32 Mapper, Monitors, Integer
  Words Composer, Color RGBA Composer, Endianness Converter and the Bit Range Selector, with the
  operations AND, OR, XOR, NOT and the shifts (`<<`, `>>`, `>>>`). Nodes are dragged from the
  toolbar; a minimap keeps big graphs navigable.
- **Export**: a calculator sheet exports as SVG or PNG, saved through the system's save dialog
  (desktop) or the browser (web).
- **The web app installs as an app** (PWA): from Chrome/Edge, Safari's Add to Dock, or the iPhone
  home screen. Once loaded it **works offline**, and a new version announces itself with a Reload
  button.
- **Desktop: BinEye reopens where you left it** - the document and sheets you had open, and your
  settings, come back on the next start.
- Desktop: copy and paste of values use the system clipboard.
- macOS: a menu bar (BinEye, Edit, Window), so Cmd+C, Cmd+V, Cmd+X and Cmd+A work in text fields
  and Cmd+Q quits.
- VS Code: the BinEye view in the Activity Bar is back, now listing the workspace's documents, with
  New and Open buttons.

### Changed

- New document and session formats: files from 1.x open as before and are upgraded when saved.
- The Bits sheet renders only the blocks in view: big files open and scroll smoothly.
- Windows: the installer now carries the Visual C++ runtime and the portable exe links it
  statically - both run on a clean Windows 10 or 11 machine without installing anything else.
- macOS: **native Apple Silicon builds** (the 1.5.x ones never launched); the minimum is now
  macOS 12 Monterey with Safari 16.4 or newer.
- Linux: the AppImage runs on Ubuntu 22.04 / Debian 12 and newer (it needed 24.04-class systems
  before); GTK 3 and WebKitGTK 4.1 come from the system.

### Fixed

- Opening a document could lose number sheet settings and break calculator sheets.
- Calculator: losing data when a document was reopened, selector inputs losing typed text,
  Color32 edits, new nodes landing on top of existing ones, and a stuck pan after a fast drag.
- Bits: converter bases, all-ones at 1024 bits, scroll positions not restored, and inaccurate
  minimaps.
- Sheet canvases went blurry when zoomed.
- macOS: documents open from Finder (double-click, Open With, a drop on the Dock icon). If BinEye
  is running with unsaved changes, it asks first.
- macOS: quitting BinEye no longer ends in a crash report.

## 1.5.4 and earlier

Release notes for 1.x were published on the BinEye site and blog, not here.

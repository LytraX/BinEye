# BitsMixer's document (`*.bitsmixer.bineye`)

A BitsMixer sheet is a document: saved, opened, and never lost, with its inputs linked to files or
embedded in it. This page is the format and how each host saves it: the container, the manifest
and its versioning, the sources and their states, saving per host, the working copy, and security.

The engine is [ENGINE.md](ENGINE.md), the desktop host [HOST.md](HOST.md), the web worker
[WEB.md](WEB.md), VS Code's editor [VSCODE.md](VSCODE.md), the UI [UI.md](UI.md). Not
here yet: Words links, the `url` and `clipboard` kinds, *Freeze output*, `auto-reload` and file
watchers, the commit slots (decision 1b), undo.

## The layout

```
src-shared/cpp/bitsmixer/engine/container.*   the container: reader, appended saves, recovery, compaction
src-shared/cpp/bineye/core/mask.h, crc32.*     the mask's keystream, CRC-32 (BinEye's shared code)
src-shared/cpp/bitsmixer/session/session_docs.cpp   the session's document commands, embedded inputs
src-shared/cpp/bitsmixer/tests/container_tests.cpp  the container suite; fuzz_container.cpp its fuzz target
src-shared/typescript/format/bitsmixer/     the manifest's schema, reading, writing, a new document
src-shared/typescript/format/common/detect.ts   the type detection (which tool a file is for)
src-bin/bitsmixer/EngineHost.*, Links.*     the desktop's document files, working copies, links, approvals
src-app/features/tools/bitsmixer/features/document/  the document: the working copy, Open, Save, links, the toolbar
src-app/features/tools/bitsmixer/open-request.ts   the app's Open, for BitsMixer
```

## The container

A ZIP file of **stored** entries (method 0: random access is offset arithmetic), **saved by
appending**. Every entry but `mimetype` is ZIP64, whatever its size.

| Entry | Content |
| --- | --- |
| `mimetype` | first, stored, no extra field: `application/x-bineye-bitsmixer`, at byte 38, so the first bytes name the type (as EPUB and ODF do) |
| `manifest.json` | the document (below); the directory at the file's end names the latest copy |
| `sources/<source id>/<n>.bin` | an embedded source's bytes, masked; written once (a re-embed is a new `<n>`) |
| anything else | kept: a save lists it again, a compaction copies it as it is (its method, CRC and bytes) |

**A save** writes, after the last commit:

1. the new entries (their local header with a placeholder CRC, the bytes, then the CRC into the
   header), and the new manifest;
2. a flush;
3. a new central directory naming every live entry (the kept ones at their old offsets), the ZIP64
   end record, its locator and the end record;
4. a flush. The save counts once its end record is complete.

The old manifest and directory stay behind as dead space. An outside tool reads the file as a ZIP:
it finds the last end record at the end.

**Recovery.** A save killed half way leaves bytes past the last complete end record. Opening scans
backwards from the end for the end-record signature, and takes the first candidate whose records
hold together: the locator just before it, the ZIP64 record where it points, the directory ending
where they begin, every entry inside the file and not overlapping, `mimetype` first, a
`manifest.json`. A writable open cuts the torn tail off. At most 16 candidates are checked in full.
Measured: a save killed 2.5 s into embedding 2 GiB (the working copy at 556,800,812
bytes) came back at its last commit, 6,887 bytes, at the next start.

**Compaction** writes the live entries, less the embedded ones no source refers to, into another,
empty file: on every Save As, and when the web saves into the user's file. It goes in steps of 16 MiB
(`docCompactMore`), so the engine answers in between, and a save that runs for over a second says in
the toolbar how far it is, with *Cancel* (`save-watch.ts`). Cancelled, it ends as one that fails, below.
On the web that is both halves: the copy, then its way into the chosen file. VS Code's saves go without a
*Cancel*.

**The desktop's Save** appends only what's new, in one step without a *Cancel*. It writes the file anew
instead (`saveOver`), as a Save As does:

- when something was taken out that has to be gone (`leaveNothingOld`, which *Make this a secret…* calls,
  and so does a secret or a password that the document no longer has);
- when what nothing uses would pass 25 % of the file or 256 MiB after an append. Up to 64 KiB it never does:
  in a small document each old manifest is more than 25 %, and an ordinary Save would take three times as long
  (44 ms for 13 ms, most of it the disk's flushes).

The whole document goes into a file beside its own, which then takes its place in one step of the system, with
what belongs to it (HOST.md, "The document's own file, replaced"). Ended at any moment, the old file or the new
one is there, whole, and the working copy fits both. Where the file can't be replaced, the Save appends as
always and doesn't fail for it: another program has the file open, the folder allows no new file, the drive is a
network one or can't replace a file that is open, the file has another name (a hard link), it was lent to a
sandbox, or the disk has no room for both. When something had to be gone, the toolbar then says that it's still
in the file and that *Save as…* makes a file without it.

**What has to be gone** (`leaveNothingOld`) is no longer in the sheet, its sources or its history when that is
called. It then leaves the working copy, which is written anew in the same way, and the container that keeps
what the undo steps need. The working copy's manifest says so until the next Save (`saveAnew`; never in the
user's file), so a BinEye that ended before it goes on with it: whichever of the two files a start reads, the
removed value doesn't come back from the other. On the web, whose working copy stays after a Save, the Save writes that
one anew too (`webWorkAnew`): into a file beside it, and from there back into its own. VS Code's files are written whole.

**A source that no node uses** isn't written into the file by a save. It stays in the page, where undo
can bring back a node that uses it, and in the working copy. On the desktop, whose sheet reads its
entries in the file, a save first copies such a source's entry into the container that keeps what the
undo steps need. A source that a node of a newer version
names anywhere, or whose kind this version doesn't know, counts as used.

**A Save when another program has changed the file.** BinEye remembers what the file was when it read or last
wrote it, its **mark**: the size, the time and a hash. A Save of either tool compares it with the file just
before it writes:

- the same size and time, or another time with the same contents: the save goes on;
- other contents, whether written into the file or brought by a new one in its place: *Replace*, *Save as…* or
  *Cancel* (`features/tools/ask-about-changed.ts`), and nothing is written before the answer. *Cancel* leaves
  the document as it was, still unsaved. An agent's save is refused instead;
- no file: the whole document is written there, as a Save As does, and nothing is asked;
- it can't be told, as when the drive or the share is gone: the save fails with the words of a file that
  can't be written.

| | The mark | Who compares, and when | Kept for a restart |
| --- | --- | --- | --- |
| the desktop | FNV-1a 64 by the host (`FileMark.h`): all of a Words document; of a BitsMixer one the first, the middle and the last 64 KiB, as a document can be gigabytes | the page before it asks, and the host again right before the file takes its place or is appended to (`was`) | the note beside the working copy |
| the web | SHA-256 by the page (`file-mark.ts`), over the same parts | the page, before it opens the file for writing and again before it closes it | IndexedDB, `<slot>\n$mark` |
| VS Code | the same, by the extension | the extension, when VS Code asks for the save and again before the rename. The question is VS Code's own ([VSCODE.md](VSCODE.md), "Saving") | `vscodeBase` in the working copy |

- The contents are read only where the time or the size says that there is something to compare. A change that
  keeps the size and is outside the three parts of a BitsMixer document isn't seen.
- While a save runs no mark is kept: a BinEye that ended in the middle would take its own file for another
  program's. Without one nothing is asked, which is also so for what a BinEye from before marks kept. Only VS
  Code asks about such a backup when the file has another time.
- One Save at a time: pressed again meanwhile, it waits for the one before, and asks nothing twice.
- macOS and Linux let another program write into the file that is open here, over the entries the sheet reads.
  After *Replace* the document is written anew from what BinEye has; an embedded value whose bytes are gone is
  left out, and the message says which. If the file can't be replaced, the save fails: what was written there
  isn't a document to append to. Windows refuses such a program while the document is open.
- No file is watched, and nothing is read again or merged.

**A Save As that fails** leaves no empty file. The desktop: it goes into a file beside the chosen
one, which it replaces when whole, as a node's *Save* does (HOST.md), so a file that was there keeps
what it held. The web: a browser empties the file that is chosen, so the copy is made first (for
1.5 s at most, as a picker opens only a few seconds after the press), and a file that is empty after
a failure is removed, which the message says. The document's own file, chosen again, stays instead,
and the document counts as changed, so that Save writes it again.

**Bounded against a hostile file** (7.3). Each refusal is a code (the engine's `ContainerError`; the
hosts answer `{ ok: false, error: { code: "document", reason: <code> } }`):

| Code | When |
| --- | --- |
| `notContainer` | no ZIP local header at 0, or too short |
| `notBitsMixer` | the first entry isn't `mimetype` with BitsMixer's type, or the directory doesn't start with it |
| `noDirectory` | no end record anywhere |
| `badDirectory` | an end record whose directory doesn't end where its records start; a multi-disk archive; a comment past the end |
| `badZip64` | the locator or the ZIP64 record outside the file or inconsistent; an entry's ZIP64 field missing or short |
| `directoryTooLarge` | a directory over 64 MiB |
| `tooManyEntries` | over 100,000 entries |
| `badName` | an empty name or part, an absolute name, `.` or `..`, a backslash, a colon, a control byte, not UTF-8, over 1,024 bytes |
| `duplicateName` | two entries of one name; also a save or a compaction given one twice, before it writes anything |
| `badEntry` | no local header at an entry's offset, or one naming another entry |
| `entryOutside` | an entry's header or bytes past the directory (ZIP64 sizes are checked against the file) |
| `entriesOverlap` | two entries' bytes overlapping |
| `manifestMissing`, `manifestUnreadable`, `manifestTooLarge`, `manifestDamaged`, `manifestTooDeep` | no manifest; a compressed one; over 16 MiB; failing its CRC; nested past 64 (counted before any parsing) |
| `entryMissing`, `entryUnreadable` | an input names an entry that isn't there, or isn't stored |
| `readOnly`, `ioError` | a save into a read-only container; a read or write that failed |
| `diskFull` | a write that failed because the disk is full |

Entries are byte ranges, never extracted by name: there is no zip-slip.

**The tests of a Save that writes the file anew.** `save-anew.test.ts` and `make-secret.test.ts` end the
window before each call to the host or the engine, and let each call fail. `bm-save-target-tests` ends the program
60 times while it replaces a file that it has open, and holds the file open in another one.

**Tests.** The engine's container suite (`--container`, in the default run): the mask and the CRC;
a round trip; appended saves (a manifest edit writes under 1 KB, the entries stay where they
were); a torn save at eight points (1, 4, 30 and 1,000 bytes in, half way, before and inside the
end record, one byte short), each back to its last commit and saved again; junk with end-record
signatures after the end; compaction (no dead space, every entry as stored, a dropped source
gone, an unknown one kept); an unknown compressed entry kept by a save and a compaction; 23 hostile
files, each refused with its code; and the session's commands. 66 checks, the same natively and in
WebAssembly (`compare-reports.mjs`: 0 differences, the bytes written included). The reader's fuzz
target is `bm-fuzz-container` (`fuzz.mjs --op container`).

**Outside tools**: 7-Zip, Windows `tar` and Python's `zipfile` list, test and extract a saved file
and an appended one (Python's `testzip`: every CRC fine). An embedded entry comes out masked;
unmasked with the keystream below, written from this page's definition alone, it is the original. A
torn file: Python refuses it ("File is not a zip file"), 7-Zip warns ("Tail Size = 70000") and lists
the last commit, `tar` lists the first save's entries (it reads the local headers from the start),
until BinEye opens it once.

### Masking

Embedded entries are masked by default, so an antivirus doesn't take a sheet for the sample it
holds (8.1: Defender removed a ZIP entry and kept the file's time). **This is masking, not
encryption:** the seed sits in the manifest next to the entry.

The keystream, `splitmix64-xor-v1`: a 128-bit seed `(s0, s1)`, written as 32 hex digits (`s0` then
`s1`, each big-endian). The 8 bytes at offset `8 × i` of the entry are XORed with, little-endian,

```
mix(s0 + (i + 1) × 0x9E3779B97F4A7C15) XOR s1
mix(z) = z ← (z XOR z >> 30) × 0xBF58476D1CE4E5B9; z ← (z XOR z >> 27) × 0x94D049BB133111EB; z XOR z >> 31
```

(64-bit wrapping arithmetic). A byte's key depends only on its offset: any window unmasks alone.
The entry's CRC is of the stored (masked) bytes, as outside tools check it; the manifest's
`content` hash is of the original bytes. The manifest's `masking.embedded: false` stores new
entries as they are (each source's own `masking` says which it is).

**Spill is masked too**: the store draws a key per launch and XORs every spill write;
the key never leaves the engine (ENGINE.md, "The core").

## The manifest

`manifest.json`, JSON with a 2-space indent (readable and diffable: `unzip -p sheet manifest.json`).
Schema and codec: `src-shared/typescript/format/bitsmixer/` (`schema.ts`, `parse.ts`,
`serialize.ts`, `new-document.ts`; zod/mini, no app imports).

**Its integers** (an op's `opVersion` and a converter's, a size, a patch's `at` and `delete`, a
Check's `index` and `n`) are read by the documents' common reader (`format/common/int-schema.ts`'s
`SafeIntSchema`, on `readInt`): a safe JSON integer, or a decimal, 0x, 0b or 0o string, as a number
to ±(2^53 − 1). They are written as JSON numbers, as always, so no stored form changed. `version` is
read before the schema, as Words reads its own; an Entropy view's `blockSize` is any number, which
the app rounds and clamps. An op's `params` are the op's (below).

```jsonc
{
  "tool": "bitsmixer",
  "version": 1,
  "id": "doc-7f2c…",                    // "doc-" and 32 random hex digits: keys the working copy, web handles, approvals
  "sheets": [{
    "id": "sheet-1", "displayName": "Sheet 1", "zoom": 1, "pan": { "x": 0, "y": 0 },
    "hideSpeedNotes": false,
    "nodes": [
      { "id": "n1", "type": "source", "x": 40, "y": 80, "source": "src-1" },          // a File node
      { "id": "n2", "type": "op", "x": 420, "y": 60, "op": "encode.base64.decode", "opVersion": 1,
        "params": { "alphabet": "standard" }, "forms": {}, "advanced": false },
      { "id": "n3", "type": "input", "x": 420, "y": 330, "source": "src-2",           // an Input node
        "width": 600, "height": 240 },                                                 // (optional)
      { "id": "n4", "type": "monitor", "monitorType": "hex", "x": 800, "y": 60, "width": 560, "height": 320 }
    ],
    "edges": [{ "from": { "node": "n1", "port": "out" }, "to": { "node": "n2", "port": "in" } }]
  }],
  "sources": [
    { "id": "src-1", "kind": "file", "kindVersion": 1, "mode": "linked", "name": "capture.pcap",
      "path": { "relative": "data/capture.pcap", "absolute": "D:\\cases\\x\\data\\capture.pcap", "platform": "windows" },
      "fingerprint": { "size": 2147483648, "mtime": "2026-11-16T17:02:11.000Z", "quick": "blake3:…", "content": null },
      "follow": "snapshot" },
    { "id": "src-2", "kind": "data", "kindVersion": 1, "mode": "inline", "form": "hex", "value": "603deb10…" },
    { "id": "src-4", "kind": "data", "kindVersion": 2, "mode": "inline", "form": "text",
      "encoding": "utf-16le", "value": "Καλημέρα" },                                     // text in UTF-16 LE
    { "id": "src-3", "kind": "file", "kindVersion": 1, "mode": "embedded", "name": "key.bin", "size": 32,
      "entry": "sources/src-3/1.bin", "masking": { "seed": "…32 hex…" }, "content": "blake3:…",
      "origin": { "name": "key.bin", "path": { … }, "fingerprint": { … } } }
  ],
  "masking": { "algorithm": "splitmix64-xor-v1", "embedded": true }
}
```

- **The sheets**: `sheets` holds every sheet of the document, in the tabs' order; each
  has its own `id` (`sheet-<n>`), `displayName`, viewport (`zoom`, `pan`), nodes and edges. Node
  ids are a sheet's own: two sheets may both have an `n1`. No edge goes from one sheet to another.
  The app reads and writes every sheet; a sheet closed is gone from the next write. Each sheet's
  unknown fields are kept from the sheet of the same id. A document with one sheet needs no
  migration.
- **Names** (`name` on a node, optional): the name someone gave the node, beside its id, as in
  `{ "id": "n3", "type": "input", "name": "Key", … }`. Wires and everything else in a document go by
  id; a name is for people and scripts. The app gives one to the inputs (`source`, `input`,
  `numberInput`, `listInput`) and the monitors, _Save to file_ included; a reader takes it on a node
  of any kind, and the app keeps it there without showing it on an op, a chain's instance or a
  reroute.
  - Written only when someone gave it: never one the app made up, such as a File node's file name.
  - The app's rules: trimmed, NFC, 1 to 64 characters, no control characters or line breaks, and one
    of its kind on a sheet. A document that breaks them (two nodes of one name, a line break) opens
    and saves as it is; the rules are asked of a name someone types. A `name` that isn't a text is
    an unknown field: kept, not shown.
  - It's never in a chain's hash, so a name makes no new version of a chain. A Chain input's or
    output's `name` is the port's (below), checked against the ports of its side.
  - `displayName` is a sheet's name; no two sheets get the same one in the app, and a document that
    has two opens and saves as it is.
  - An earlier build keeps `name` as a field it doesn't know. UI.md, "Names", has the app's side.
- **A Secret** is `{ "id": "n5", "type": "secret", "x": 40, "y": 60, "name": "API_KEY", "form": "text" }`,
  without a source: no value of it is ever in the undo steps or the session, nor in the document and its working
  copy, but for the encrypted ones in `secrets` (below) that the user asked for.
  - `form` is `text` (the value is a text), `hex` or `base64` (bytes).
  - `name` is required, and stricter than another node's: letters, digits and `_`, no digit first, 1
    to 64 characters. All Secrets of one name, on every sheet, are one secret; two on one sheet are
    no mistake.
  - A chain's definition has none (`format/bitsmixer/chains.ts` refuses it), as a chain goes from
    document to document.
  - A build before it keeps the node as one it doesn't know (UI.md, "Opaque nodes"), with its wires,
    and saves it unchanged.
- **An HTTP request** is its fields as they are typed, and the source with the reply it got ("A reply", below):

  ```jsonc
  { "id": "n6", "type": "request.http", "kindVersion": 1, "x": 40, "y": 200, "name": "Items",
    "source": "reply-8564516d69015b64",
    "request": {
      "method": "POST", "address": "https://api.example.com/items?page={{page}}",
      "parked": [ { "at": 1, "text": "sort=name" } ],
      "signIn": { "kind": "bearer", "token": "{{TOKEN}}", "user": "", "password": "", "header": "X-API-Key", "key": "" },
      "headers": [ { "name": "Accept", "value": "*/*", "off": true } ],
      "body": { "kind": "text", "text": "{}", "textAs": "json", "form": [] },
      "options": { "follow": false, "limit": 60, "largest": 16, "save": true } } }
  ```

  - `{{name}}` in a text is a port, `slot:name`, as a Template's. A secret goes in by a wire to one, so it isn't here. Without a wire
    it takes the document's variable of that name, which can be a secret ("Variables", below).
  - The parameters are the address's own. `parked` are those switched off, each with its place among all of them. A
    header or a field switched off stays where it is, with `off`.
  - What is typed for one kind of sign-in or body stays while another is chosen. The kinds are `none`, `bearer`, `basic`
    and `key`; `none`, `text`, `form` and `bytes` (what is wired into Body). `textAs` is `json`, `xml`, `html` or `text`.
  - `limit` is in seconds, `largest` in MiB, and `save` whether the document keeps the reply. `after` (optional, only `true`)
    says that it's sent after the requests it's made from, by the same press of *Send* (UI.md, "The HTTP request node"). It
    stays when no request is in front any more, and it's no part of `requestKey`.
  - What it may send to without a question isn't in the document: that is the device's ([HOST.md](HOST.md#requests)).
  - It's never in a chain's definition. A build before it keeps the node as one it doesn't know, with its wires and its
    source.
- **`secrets`** (optional): the values of Secrets that the user keeps in the document, encrypted with a password
  ([Secrets in a document](../formats/DOCUMENT_SECRETS.md)). Only its names and settings can be read. It's written back as it
  came, also when it's damaged or newer.
- **`variables`** (optional): the document's variables, and **a Variables node**, `variables`, that shows a group of them
  ("Variables", below).
- **`activeSheet`** (optional): the id of the sheet shown when the document opens.

  ```jsonc
  { "tool": "bitsmixer", "version": 1, "id": "doc-7f2c…",
    "sheets": [{ "id": "sheet-1", "displayName": "AES", … }, { "id": "sheet-2", "displayName": "Greek", … }],
    "activeSheet": "sheet-2", "sources": [ … ] }
  ```

  - **Written** when the sheet shown isn't the first, or the file had the field: a document
    showing its first sheet has no such field. Showing another tab, like a pan or a zoom,
    is a view change. It is kept in the working copy for unsaved documents or in the session for
    saved ones. Save stays available with the current unsaved indicator (UI.md, "Looking around
    isn't an edit").
  - **Read:** a string naming one of the sheets; anything else (absent, another type, an id no
    sheet has) shows the first sheet. It isn't checked by the schema, so a wrong value never fails
    a document.
  - **An older reader** keeps it as an unknown field, writes it back as it was, and
    shows the first sheet; it keeps the sheets after the first too (below, "Versioning").
- **Sources are the document's**, and a sheet's nodes name them by id: one source may be read by
  nodes of several sheets, and it's stored once. Two embedded sources may name the same `entry` (a
  copied node's does, until one of them is edited), so a save writes each entry once: a file with an
  entry's name twice doesn't open. **Closing a sheet** drops only the sources no
  other sheet's node reads; a source another sheet uses stays, with its entry. A source no node of
  any sheet reads goes from the next write, as a source whose last node is removed does.
- **Node kinds:** `op` (any op), `source` (a File node; no `source` yet when no file is chosen),
  `input` (an Input node; `width` and `height`: the node's width and its field's greatest
  height in CSS px, absent for the defaults; the field's exact height for a node in `exactHeights`,
  below), `monitor` with `monitorType: "hex"`, and `monitor` with `monitorType: "text"`, the text
  monitor:

  ```jsonc
  { "id": "n7", "type": "monitor", "monitorType": "text", "x": 600, "y": 300,
    "width": 560, "height": 320, "encoding": "windows-1253" }
  ```

  `width` and `height` are its size in CSS px, as the hex monitor's; `encoding` is how it shows a
  `bytes` value (an id of the encodings' table, written only when it isn't UTF-8; absent, UTF-8), or
  `"auto"` (the engine's Detect encoding names it, UI.md "The Text view's Auto"). A new view
  is on `"auto"`; a view saved with an encoding, or with none (UTF-8), keeps it, so no document reads
  differently. A `text` value shows as UTF-8 whatever it says.
  - **An older build** (873023e5, tried in Chrome Beta) reads `"auto"` as an encoding it doesn't
    have: the view shows the bytes as UTF-8 and its picker says `UTF-8`, and the node keeps
    `"auto"`, so a save writes it back. It never fails the open. No `kindVersion`: the field's shape
    is the same, a string, and an older build's fallback for an unknown id is the one wanted. It's
    the monitor's view, never the value's. A build that doesn't know `monitorType: "text"` keeps the
    node as an opaque frame and writes it back unchanged (below). The monitor's line index (UI.md)
    is the engine's, never saved.
- **`width`, `height`** (optional, on an `op` node): a resizable op node's size in CSS px, absent
  for its default; only the Template node has one (its width, and its text editor's height). A
  build that doesn't know them keeps them as unknown members and writes them back.
- **A Template's wires** end at the port `slot:<name>`, the slot's name after the prefix, so a
  slot may be named as any port of the op.
- **`bypass`** (optional, on an `op` node): `true` when the node is bypassed
  (`bitsmixer-nodes.md` 2.10): it doesn't run, its main input passes to its main output, and its
  parameters are kept as they are for when it's turned on.

  ```jsonc
  { "id": "n5", "type": "op", "x": 420, "y": 60, "op": "bits.logic.xor", "opVersion": 1,
    "params": { "key": { "hex": "" } }, "bypass": true }
  ```

  - **Written** only when on; off is the field's absence, so a document without bypass has
    no such field.
  - **Read:** only `true` bypasses. Anything else (`false`, another type) reads as off and isn't
    written back. The schema doesn't check it, so a wrong value never fails a document.
  - **An op that can't be bypassed** (no pair: Parse JSON, bytes in, record out), bypassed by a
    hand edit or a later spec: the document opens, the node marked by the engine's error with
    *Turn on* (UI.md, "Bypass"); it isn't refused.
  - **An older reader** keeps it as an unknown field and writes it back; it runs the
    node as if it weren't bypassed.
- **`repeat`** (optional, on an `op` node): the node repeats (`bitsmixer-nodes.md` 2.7,
  ENGINE.md "Repeat"): its op runs again on its own output.

  ```jsonc
  { "id": "n2", "type": "op", "x": 20, "y": 250, "op": "encode.base64.decode", "opVersion": 1,
    "params": { "strict": true },
    "repeat": { "until": "fails", "max": 64, "text": false, "pass": "last" } }
  ```

  - `until`: `fails` (until a pass gives an error; the last good pass is the output), `same` (until
    a pass's output equals its input) or `count` (exactly `max` passes);
  - `max`: the pass limit, a whole number from 1 to 1,000,000;
  - `text`: also stop before a pass whose output isn't readable text;
  - `pass`: the pass the node gives, `"last"` or a number from 1 (a number past the last gives the
    last). Choosing a pass is a change of the document: it's the recipe's output.
  - `maxSize` (optional): the size limit, in bytes, a whole number from 1 to 2^50;
    absent, the engine's default (the larger of 64 MiB and 4 times the input). The engine reads it.
  - `sizeForm` (optional, only with `maxSize`): how the Repeat popover shows the size
    limit, as it was typed: `"dec"`, `"hex"`, or a unit (`"B"`, `"KiB"`, `"MiB"`, `"GiB"`,
    `"TiB"`, `"PiB"`); absent, its largest unit. It's the page's alone: the engine never gets it,
    so changing it runs nothing. It isn't in `forms`: that map's schema takes only its forms
    (`"hex"`, `"text"`, `"bin"` and `"oct"`), so a unit there would make an
    older build refuse the document.
  - **Written** with every field when on; off is the field's absence, so a document without repeat
    has no such field.
  - **Read:** an object turns repeat on, each field checked and its default taken where it's wrong
    (`until` fails, `max` 64, `text` false, `pass` last); anything that isn't an object reads as off. Its
    fields this build doesn't know are kept.
    The schema doesn't check it, so a wrong value never fails a document.
  - **An op that can't repeat** (no pair, or not pure), repeated by a hand edit or a later spec: the
    document opens, the node marked by the engine's `repeatNoPair` with *Turn off* (UI.md,
    "Repeat").
  - **Bypass wins:** a node with both is bypassed; its repeat is kept for when it's turned on.
  - **An older reader** keeps it as an unknown field and writes it back; it runs the
    node once.
- **The Number input**, `numberInput`: one number as the user typed it, kept as text,
  and an integer's width and reading. The value isn't saved: the page makes it from these.

  ```jsonc
  { "id": "n7", "type": "numberInput", "x": 20, "y": 40, "text": "200", "bits": 8, "signed": false }
  ```

  - `text`: an integer, or a float as JavaScript writes it shortest, a whole one with `.0` (`0.1`,
    `2.0`, `1e+300`), so it reads back to the same float. The node writes an integer in decimal by
    its reading (`-1`, `255`); a reader takes every integer form a number constant takes (decimal,
    `0x`, `0b`, `0o`, a sign, `+`: `0x1F`, `-0o7`) as an integer, its sign apart from its digits.
    Only a text that isn't such an integer is a float;
  - `bits`: 8, 16, 32, 64, 128, 256, 512 or 1024 (an integer's width; a float's is 64 whatever it
    says); `signed`: the integer's reading; `widthChosen`: true when the width was set by hand.
    An absent flag means the width adapts to the number typed;
  - **an older reader** doesn't know `numberInput`: an opaque frame, kept and written
    back as it is (below, "Versioning"), its wires kept.
- **A Number linked to Words**, `link` on a `numberInput`: the node shows a value of a Words document, and
  its own fields hold the last value read, so the document works without the other one.

  ```jsonc
  { "id": "n3", "type": "numberInput", "x": 20, "y": 40,
    "text": "32", "bits": 8, "signed": false, "widthChosen": true,
    "link": { "kind": "words", "name": "keys.words.bineye",
              "path": { "relative": "keys.words.bineye", "absolute": "D:\\cases\\keys.words.bineye", "platform": "windows" },
              "sheet": "s1", "node": "x7Kq", "port": "output", "label": "Key length", "value": "32" } }
  ```

  - `name`, `path`: the Words document, found by a linked file's rules ("The linked reference") and read only
    after the same *Allow* ("Security"). It isn't one of the `sources`: it has no fingerprint, as
    a new value is taken at once;
  - `sheet`, `node`, `port`: the ids of the value's place, which stay when it's renamed. Without `node` it's a
    number sheet's own number, without `port` the value a monitor shows;
  - `label`: the value's name when the document was saved, for a reader that can't open the other one;
  - `value`: the `text` as the link gave it. **Where `text` differs, the number was typed** by a program that
    doesn't know links: the typed number stands, and the link is dropped;
  - while Words has that document open in the same window, the values are the ones there, saved or not. Nothing
    is written into the Words document from here;
  - the value is a whole number of 8 to 1024 bits, and `bits` and `signed` are its own;
  - **a writer** puts the value of now into `text`, `bits`, `signed` and `value` on every save, and leaves
    the last ones there while the link gives none. An arriving value alone is no change of the document;
  - **a reader that can't follow links** (the web app, VS Code, the command line, agents) uses the
    node's own fields and keeps `link` as it is;
  - a `link` of another `kind`, one that isn't whole, or one on a `text` that is no whole number a Number can
    hold, is an unknown field: kept until another link is made there, and the node is an ordinary Number. So is any in a chain's definition: a chain reads no document;
  - **an older reader** (4.3) keeps it as an unknown field and shows an ordinary Number.
- **The List input**, `listInput`: items typed or pasted, one a line, in a `data`
  source's text (as an Input's bytes: in the manifest up to 4 KiB, an entry above, masked), and how
  they're read.

  ```jsonc
  { "id": "n8", "type": "listInput", "x": 20, "y": 200, "source": "src-9", "itemType": "number",
    "mark": "comma", "group": "dot" }
  ```

  - `itemType`: `text`, `number`, `bool` or `bytes` (hex);
  - `mark`, `group`, `as`: the number reader's parameters, written only when they aren't the
    defaults (`dot`, `none`, `automatic`);
  - `width`, `height`: as an Input's;
  - an older reader keeps it as an opaque frame, as above; its source is kept with the document's.
- **Change case's new choices**: `to` takes `upperFirst` and `lowerFirst`, and the op's
  version stays 1 (the old choices give the same outputs). An older build reading a document
  with one: the node is kept, and the engine refuses the value as an unknown parameter value, the
  node's error, until it's set to one that build knows.
- **The Tree monitor**, `monitor` with `monitorType: "tree"`, its size and its pins in
  their order:

  ```jsonc
  { "id": "n4", "type": "monitor", "monitorType": "tree", "kindVersion": 1, "x": 700, "y": 10,
    "width": 460, "height": 360,
    "pins": [
      { "id": "p1", "name": "name", "path": "$.users[?@.id==42].name", "type": "text" },
      { "id": "p2", "name": "count", "path": "$.count", "type": "number" },
      { "id": "p3", "name": "profile", "path": "$.users[?@.id==41].profile", "type": "record",
        "first": true }
    ] }
  ```

  - **A pin** is its `id` (its port's id: a wire from it is `{ "node": "n4", "port": "p1" }`), its
    `name`, its `path` (an RFC 9535 JSONPath, the last one the engine's parser accepted), its
    `type` (`text`, `number`, `bool`, `record` or `bytes`; `list<text>`, `list<number>`,
    `list<bool>` or `list<bytes>`, an array's items as a list) and `first` (several matches give the
    first; absent, they give no value). The port's id is never the path, so editing a path keeps
    its wires (UI.md, "Pins"). `pins` is left out when there are none. A pin's fields this
    build doesn't know are kept.
  - **`kindVersion` 1, or 2 when a pin has a list type**, so a build before lists keeps
    that monitor as the opaque frame below instead of misreading its pins; 1 otherwise, so every
    other document reads as before.
  - **Another `kindVersion`.** A Tree monitor of another `kindVersion` is a newer BinEye's: this build
    keeps it as an opaque frame, saying so in words, and writes it back unchanged. A build that
    doesn't know `monitorType: "tree"` at all shows the same opaque frame ("This version of BinEye
    doesn't know this node (monitor.tree): it's kept as it is"), its wires kept with it.
  - **Not saved:** what's open in the tree, its selection, its scroll, and which row a pin was
    made on (the tree's mark).
- **The Check monitor**, `monitor` with `monitorType: "check"`: its size, its inputs'
  letters and its rows, in their order:

  ```jsonc
  { "id": "n6", "type": "monitor", "monitorType": "check", "kindVersion": 1, "checkVersion": 1,
    "x": 700, "y": 20, "width": 560, "height": 380,
    "inputs": ["a", "b"],
    "rows": [
      { "id": "r1", "name": "PNG signature", "what": { "input": "a", "prop": "value" },
        "test": "starts", "against": { "kind": "typed", "text": "89 50 4E 47", "form": "hex" } },
      { "id": "r2", "what": { "input": "b", "prop": "path", "path": "$.items[*].price",
        "itemType": "number" }, "test": "gt", "against": { "kind": "typed", "text": "0" },
        "quant": "all" },
      { "id": "r3", "disabled": true, "what": { "input": "b", "prop": "value" }, "test": "within",
        "against": { "kind": "input", "operand": { "input": "a", "prop": "path", "path": "$.total",
        "itemType": "number" } }, "tolerance": "0.005" }
    ] }
  ```

  - **`inputs`:** the letters the node keeps, in the order they came: every letter that's wired or
    that a row uses (a wire removed keeps its letter while a row uses it). An input port is the
    letter (`{ "node": "n6", "port": "a" }`); the empty port at the end isn't saved. Left out when
    empty; a reader adds the letters the rows use.
  - **A row:** `id` (`r1`, `r2`, … never reused in the node), `name` (optional: a label on its
    own line above the row's chips), `disabled` (optional: kept, not counted), `what` (an operand:
    `input` a letter, `prop` one of `value`, `size`, `length`, `count`, `first`, `last`, `item`
    (with `index`), `items` (each item), `path` (with `path`, the expression, `''` the record's
    root, and `itemType`: `text`, `number`, `bool` or `bytes`, as Query's Values), `matches` (the
    match count, with `path`)), `test` (`eq`, `ne`, `lt`, `le`, `gt`, `ge`, `within`, `contains`,
    `starts`, `ends`, `matches`, `isNumber`, `empty`, `exists`, `missing`, `ofType`, `utf8`),
    `against` (a typed value `{ "kind": "typed", "text", "form"?, "bool"? }`, `form` `hex` or `text`
    for bytes; or another operand `{ "kind": "input", "operand" }`), `quant` (`all` when absent,
    `any`, `none`, `exactly` with `n`) and the test's options: `ignoreCase`, `multiLine`, `dotAll`,
    `reader` (`{ "mark", "group", "as" }`, Text to number's, for a typed number and *is number*) and
    `tolerance` (a text the number reader reads). `rows` is left out when there are none.
  - **Results are never saved:** they're recomputed (the rows' hidden ops, ENGINE.md, "The Check
    monitor's ops").
  - **`checkVersion` 1 is the rows' shape.** A later one (a test, a property or an option this
    build doesn't know) keeps the whole node as an opaque frame, written back unchanged, as another
    `kindVersion` does; a build that doesn't know `monitorType: "check"` at all keeps it the same
    way, its wires with it.
- **The Entropy view**, `monitor` with `monitorType: "entropy"`: its size, its Block size
  and its mode, each left out at its default (4,096 bytes; `entropy`):

  ```jsonc
  { "id": "n8", "type": "monitor", "monitorType": "entropy", "kindVersion": 1,
    "x": 380, "y": 20, "width": 560, "height": 260, "blockSize": 65536, "mode": "frequency" }
  ```

  - **`blockSize`** is in bytes, 16 to 16,777,216; another value reads as 4,096. **`mode`** is
    `entropy` or `frequency`.
  - **Its numbers are never saved:** they're its hidden ops' (UI.md, "The Entropy view").
  - **`kindVersion` 1, or 2 while a list of numbers is wired in** (a histogram's counts), through a Reroute too: a build
    whose view takes bytes alone would run nothing on the whole sheet for such a wire. It keeps the view as an opaque
    frame with its wire instead, and the rest of the sheet runs. The Block size and the mode stay as they are, and
    the document reads as before once bytes are wired in.
  - **Another `kindVersion`** is a newer BinEye's: an opaque frame, written back unchanged; a build
    that doesn't know `monitorType: "entropy"` keeps it the same way, its wires with it.
- **The Diff monitor**, `monitor` with `monitorType: "diff"`: its size, its mode when
  it was picked, and each option that's on (the rest left out):

  ```jsonc
  { "id": "n11", "type": "monitor", "monitorType": "diff", "kindVersion": 1,
    "x": 380, "y": 20, "width": 840, "height": 380, "mode": "lines", "compareLineEndings": true }
  ```

  - **`mode`** is `lines` or `bytes`; absent (or another value), the monitor chooses it (Lines when
    both values read as text). **`ignoreWhitespace`**, **`ignoreCase`**, **`compareLineEndings`**:
    `true` when on; line endings are ignored unless `compareLineEndings` is.
    Its wires go to its ports `a` and `b`, and from `same`, `changes` and `patch`.
  - **`kindVersion` 1, or 2 while a wire takes its `patch`**: a build without that port would run
    nothing on the whole sheet for a wire from it. It keeps the Diff as an opaque frame with its wires
    instead, and the rest of the sheet runs. Without such a wire, the document reads as before.
  - **The diff is never saved:** it's its hidden ops' (UI.md, "The Diff monitor").
  - **Another `kindVersion`** is a newer BinEye's: an opaque frame, written back unchanged; an older
    build doesn't know `monitorType: "diff"`, and keeps it the same way, its wires with it. A
    document without a Diff opens and saves as before.
- **The Image view**, `monitor` with `monitorType: "image"`: its size, its zoom, left out at
  Fit, and the channels it draws of an image, left out while all are on:

  ```jsonc
  { "id": "n10", "type": "monitor", "monitorType": "image", "kindVersion": 1,
    "x": 380, "y": 20, "width": 360, "height": 360, "zoom": 3, "channels": "rgb" }
  ```

  - **`zoom`** is a whole number, 1 to 64 (screen pixels per image pixel); another value reads as
    Fit. BinEye 4.3 reads one above 16 as Fit. **The picture is never saved:** it's decoded again from the value wired in.
  - **`channels`** has the letters of the channels that are on, in the order `rgba`, or is `none`; another
    value reads as all of them. An older build draws all, and writes the key back.
  - **Another `kindVersion`** is a newer BinEye's: an opaque frame, written back unchanged; an older
    build doesn't know `monitorType: "image"`, and keeps it the same way, its wires with it.
- **The Reroute**, `reroute`, stores its position and its two outward socket angles.

  ```jsonc
  { "id": "n9", "type": "reroute", "x": 300, "y": 240, "angleIn": 270, "angleOut": 45 }
  ```

  - `angleIn` and `angleOut` are clockwise degrees from the right. Each field is written only
    when it differs from its default of 180° (input left) or 0° (output right).
  - If the two directions overlap, the input keeps its own and the output moves to the nearest
    45° separation, clockwise on a tie.
  - BinEye versions that predate the reroute kind show an opaque frame. Saving preserves its
    fields and wires. The document format remains version 1.
- **An op's `params` and `forms`:** `params` holds every parameter's value, an integer as Words'
  documents hold one (the documents' common `int-value.ts`, DOCUMENT_V2.md "Integers"): a JSON
  number up to ±(2^53 − 1), and past it `"0x"` and lowercase hex of its 64 bits (`intToHex`; a
  negative as its two's complement, `"0x8000000000000000"` −2^63). Read with `readInt` (a JSON
  number, decimal, 0x, 0b, 0o strings), so a document with JSON numbers only, or with a decimal
  string (`"18446744073709551615"`), reads unchanged; no migration. `forms` holds how a parameter is
  shown, by its id:
  - a `bytes` parameter: `"hex"` or `"text"` (hex when absent);
  - a `number` parameter's base: `"hex"` for base 16, `"bin"` for 2 and `"oct"`
    for 8 (a prefix typed sets them), absent for decimal.

  It's how the parameter is shown, never its value: a number parameter's value is the same in
  any base. `"bin"` and `"oct"` are new in the schema's `forms`: a build before it
  refuses a document that has one, as any value its schema doesn't know. No release was such a build.
- **Source kinds:** `file` (`linked` or `embedded`) and `data` (an Input node's bytes: `inline`
  up to 4 KiB, else `embedded`; a file loaded into it is copied, never linked: its `name`, and its
  `origin`; also [a reply](#a-reply)).
- **`origin`** (optional on an embedded `file`, and on `data`): where the
  bytes were loaded from. An embedded file keeps the link it was embedded from (`name`, `path`,
  `fingerprint`, `follow`: *Link again*). A file copied in (an Input's *Load file…*, a File node's
  file within the automatic embedding setting) keeps `{ "name", "path"?, "size", "loadedAt" }`.
  The `path` is `{ "absolute",
  "platform" }` when the host gave one (the desktop's dialog, VS Code's), and absent on the web,
  which never gives the page a path. Edits keep it (the value still came from that file), *Clear*
  drops it. A sheet without it is as valid as before; a reader that doesn't know it keeps it
  (unknown fields are kept). The source's popover shows it (UI.md, "The file node").

  A file copied in also keeps the `fingerprint` it was read with, `{ "size",
  "mtime", "quick" }` (2.2's, `mtime` null where the host gave none), which *Update from the file*
  compares ("Embedded data read again", below). No version change: the field is optional, and an
  origin without it reads as one whose file can't be told unchanged.

  ```jsonc
  { "id": "src-5", "kind": "data", "kindVersion": 1, "mode": "inline", "form": "hex", "value": "603deb10…",
    "name": "key.bin",
    "origin": { "name": "key.bin", "path": { "absolute": "D:\\cases\\key.bin", "platform": "windows" },
                "size": 32, "loadedAt": "2026-11-19T20:00:00.000Z" } }
  ```
- **An Input node's value** (`data`). Its editor's mode (Hex or Text) and its text's
  encoding are the source's:
  - `inline`: `form` says how `value` is written: `"hex"` (hex digits) or `"text"` (the text).
    `encoding` is the text's encoding, an id of the encodings' table (48 of them,
    `src-shared/encodings/encodings.json`, such as `utf-8`, `utf-16le`, `utf-32be`, `iso-8859-1`,
    `windows-1253`, `x-mac-greek`, `ibm737`, `koi8-u`, `shift_jis`, `gb18030`, `euc-kr`); absent,
    UTF-8. The ids are stored, so they are never renamed. In Text mode the bytes are written as the
    text when they are exactly a text in the encoding (it gives the same bytes back), else as hex
    with `"view": "text"` (the editor still in Text). In Hex mode they're hex, with `encoding` kept
    when it isn't UTF-8.
  - **`kindVersion` 2:** an inline text in another encoding than UTF-8. A version 1 reader takes a
    text as UTF-8 and would get other bytes; it shows a version 2 source as needing a newer
    BinEye instead. Everything else is written as version 1, so a sheet whose Input nodes are hex
    or UTF-8 text opens in a build that knows only version 1.
  - `embedded`: `form` is the editor's mode and `encoding` its encoding; the bytes are in the
    entry, so these never change them.
  - **`enter`** (on both): the line end Enter types in the editor's Text mode, `"lf"`,
    `"crlf"` or `"cr"`, written only when the user chose one that isn't the text's own (UI.md,
    "Line ends in Text mode"). Absent, Enter types the text's own kind (LF when it has none). It
    never changes the bytes, so it needs no new `kindVersion`: an older BinEye ignores it, and an
    unknown value reads as absent.
  - **`patch`** (on `embedded` only): a large value's edits since its entry was written,
    as a patch over the entry ("The patch", below). Such a source is **`kindVersion` 2**: a reader
    without patches shows it as needing a newer BinEye rather than read the entry without its edits;
    a patch on version 1 fails the document (`invalidValue`). `size` is the patched value's. Without
    a patch the source is written as version 1. A saved file never has one (the fold, below); a
    working copy may.

    ```jsonc
    { "id": "src-6", "kind": "data", "kindVersion": 2, "mode": "embedded", "form": "hex",
      "size": 10485761, "entry": "sources/src-6/1.bin", "masking": { "seed": "…" },
      "patch": [ { "at": 10, "delete": 2, "hex": "" },
                 { "at": 5218501, "delete": 1, "hex": "a5" },
                 { "at": 10485664, "delete": 0, "hex": "c0ffee" } ] }
    ```
  - An encoding this build doesn't have (a newer BinEye's code page) leaves the source
    `unsupported-here` with the detail `encoding`, written back as it was. Its status says so in
    words, with the id: "This text is in shift_jis, an encoding this BinEye doesn't have: a newer
    BinEye reads it". An embedded value in such an encoding still reads (its bytes are the entry);
    its editor's chip shows the id as itself. An op's `encoding` parameter with such an id is
    refused by the engine (`engine.errors.paramValue`).
  - A text in an encoding whose tables come later (the Chinese, Japanese and Korean ones) has no
    bytes until they're here. Who reads a document loads them first for its chains' texts too
    (`loadChainTexts`). A text of a chain that still can't be read is in the engine's graph as an op
    that no engine has, so what reads it fails and says why: never an empty value.
  - **An op's `encoding` parameter** holds a table id or one of its spec's own `values`:
    Decode text's `"detect"` (the encoding from the bytes; an older document's ids mean what they
    meant), Fix mojibake's `"auto"` (its *Wrong
    encoding*'s list). An older BinEye refuses `"detect"` as an id it doesn't have.
- **Ids** (the document's, sheets', nodes', sources') are 1..64 letters, digits, `.`, `_`, `-`.
- **Edges** are normalized as Words reads them: an edge to a missing node is dropped, a receiver
  keeps its first edge. A node of an unknown kind or a newer `kindVersion` keeps every edge into its
  ports: how many they take is for the build that knows it. Those of a newer chain instance are drawn,
  each a line of its own, and one can be taken off or split without the others.
- **The wire's converter** (UI.md, "The converter on a wire"): a wire with a converter is
  written in the sheet's **`convertedEdges`**, not in `edges`, with its op, the op's version and
  every parameter:

  ```jsonc
  "edges": [{ "from": { "node": "n3", "port": "out" }, "to": { "node": "n4", "port": "in" } }],
  "convertedEdges": [
    { "from": { "node": "n1", "port": "out" }, "to": { "node": "n2", "port": "in" },
      "converter": { "op": "text.encoding.decode", "opVersion": 1,
                     "params": { "encoding": "windows-1252", "invalid": "error", "bom": "use" } } }
  ]
  ```

  - **Which wires:** every Decode text converter (bytes into a text port), its defaults included,
    and an Encode text converter that isn't the pass-through (another encoding, or a BOM). Text
    into a bytes port at UTF-8 without a BOM is a plain edge in `edges`, and nothing is written for
    it; a plain edge reads as that chip. One saved with a higher `opVersion`, or with a parameter
    this build doesn't know, is written all the same.
  - **Why apart:** an older BinEye keeps an unknown field and writes it back (the rule below), and
    reads `edges` as plain wires. In `edges`, a converted wire would be misread: text written in
    UTF-8 where it was Windows-1252, or bytes into a text port, which its engine refuses. Apart, it
    reads the document and shows the port unwired, the field kept. Wired again there, the receiver
    keeps its first edge: the plain `edges` come first, then `convertedEdges`, under one rule.
  - **Read back,** the parameters that equal the converter's defaults are dropped (the app keeps
    only what differs). A converter of an op this build doesn't know, or with a field it doesn't
    know, is kept as it was read and written back unchanged; its wire isn't given to the engine, so
    what it feeds waits as for an unplugged input, never a guess (a parameter too: the value typed
    on it isn't used while a wire comes into it). So is any converter of a wire with
    an end whose type this build can't tell (`projection/ports.ts`, `unknownEnd`): an opaque node's
    port, an unknown op's, a port this build's op doesn't have, or an output that gives on what one
    of them gives, through a reroute, First or a bypassed pair. A wire there without a converter
    stays without one. Its converter is this build's again once the wire's value comes from a node it
    knows. The other way too: when an edit puts such a node at a wire's start (a chain expanded, a
    bypass), the converter it has is kept whole from then on. A converter saved at a higher
    `opVersion` than this build's runs the op this build has, as an op node does, and keeps the higher
    one ("Versioning", below), on the wire and on the node that _Turn into a node_ or Expand makes of
    it; a parameter it doesn't know goes the same way.
  - **When the types stop differing** (the wire's start now gives text into a text port), the
    converter is gone from the sheet, and the wire is written in `edges`.
  - Jest: `stores/converters.test.ts` (saved apart with its parameters, the UTF-8 text wire plain,
    read back, a newer converter kept, an older document, a receiver wired again).
- **Twin sockets** (UI.md, "Twin sockets"): the wires that use a port's twin socket are
  named in the sheet's **`twinSockets`**, one entry per wire, by its two ports, with the ends that
  use a twin:

  ```jsonc
  "edges": [{ "from": { "node": "n1", "port": "out" }, "to": { "node": "n2", "port": "in" } }],
  "twinSockets": [
    { "from": { "node": "n1", "port": "out" }, "to": { "node": "n2", "port": "in" },
      "fromTwin": true, "toTwin": true }
  ]
  ```

  - **Which wires:** only those with a twin end; a sheet without one has no field. The wire itself
    stays in `edges` (or `convertedEdges`) as before.
  - **Why apart:** an older BinEye reads `edges` and `convertedEdges` into its own wires by their
    ports only and writes them back that way (f98a7e77 `edit/manifest-glue.ts`, `sheetFromDoc` and
    `edgesToDoc`), so a field on an edge would be lost at its first save. An unknown field of the
    sheet it keeps and writes back (`sheetToDoc` spreads the sheet read). (This build keeps a wire's
    own unknown fields too, while the wire stays; a list on the sheet is still where a new one goes:
    the writer's rules, below.) There it draws every wire
    on the side sockets and loses nothing.
  - **Read back,** an entry for a wire the sheet doesn't have is dropped: a wire deleted, or wired
    again from another source, by a BinEye that kept the field without knowing it. A wire that goes
    takes its entry with it at the next save.
  - **The round trip** (checked with a build that has no twin sockets): it opens a document with
    twin wires and shows every wire on its side sockets; its save writes `twinSockets` back
    unchanged and `version` stays 1; this build opens that save with every twin as it was. A twin
    wire the older build rewired from another source comes back on its side sockets, and the next
    save drops the stale entry.
  - Jest: `stores/twin-sockets.test.ts`.

- **`exactHeights`** (optional): the ids of the sheet's Input nodes whose `height` is their field's
  exact height, whatever the value. For any other Input `height` is the greatest the field grows to,
  as it always was.

  ```jsonc
  "nodes": [{ "id": "n3", "type": "input", "x": 40, "y": 60, "source": "src-2", "width": 600, "height": 400 }],
  "exactHeights": ["n3"]
  ```

  - **Written** only when a node has one: a drag of the corner's height, or an agent's `height`.
  - **Why apart:** a node's field counts in a chain's hash, `width` and `height` excepted (the writer's
    rules, below). An older BinEye would find another hash for a chain with such a field on an Input,
    and take the chain for one changed outside BinEye. A chain's sheet has the list too, outside its hash.
  - **An older BinEye** keeps the list as an unknown field, writes it back, and takes `height` as the
    field's limit.
  - **Read back,** an id of no Input of the sheet, or of one without a `height`, is dropped.
  - A List's `height` is always exact and needs no entry.
  - Jest: `stores/exact-heights.test.ts`.

- **`frames`** (optional): the titled frames around nodes. They only mark places: no value depends on one.

  ```jsonc
  "frames": [{ "id": "f1", "title": "Decode", "colour": "c1", "x": -24, "y": -52, "width": 480, "height": 260 }]
  ```

  - **`id`** is one of the sheet's frames, apart from the nodes' ids. **`title`** is one line of at most 200
    characters, and is left out when it's empty. **`colour`** is a name, `c1` to `c8`; the colours are the
    theme's. `x` and `y` are the top left corner.
  - **Written** only when the sheet has one, in the order they were made. Which nodes are in a frame isn't
    written: it follows from the places.
  - **An older BinEye** keeps the list as an unknown field and draws nothing. It isn't a kind of node, as an
    older BinEye would draw it as a frame of a kind it doesn't know, over the nodes.
  - **In a chain's sheet** too, outside its hash.
  - **Read back,** nothing in the list stops the document from opening. What isn't a frame is dropped: no
    id, one that another frame has, a place that isn't a number, no width or height. A longer title is cut,
    a frame under 120 × 80 is made that large, and of more than 500 frames the first 500 are kept. A colour
    this build doesn't know is drawn as the first one and kept, and so are a frame's unknown fields.
  - Jest: `format/common/frames.test.ts`, `stores/frames.test.ts`, `stores/frames.model.test.ts`.

### Chains

An optional `chains` array holds a document's embedded definitions, including built-in chains.
An instance on a sheet or inside a definition names its chain id and exact version hash.
Wires use stable port ids such as `i1` and `o1` on the instance.

```jsonc
{ "id": "n5", "type": "chain", "x": 360, "y": 80,
  "chain": "encode.pem.strip-decode", "hash": "sha256:<64 lowercase hex digits>",
  "params": { "p1": "url" }, "forms": {} }
```

- A user chain id is `ch-` and 32 lowercase hex digits. A built-in id has the same
  `category.family.name` shape as an op id and its card supplies a category. A built-in chain's
  entry is its folder's `definition.json` with the id, hash and history of its `chain.json` and
  the card from `chain.json` and its English texts, its colour `null` (its category's): ENGINE.md,
  "How to add a built-in chain".
- A definition has `id`, `defVersion` (1), `hash`, `history`, `card`, `inputs`, `outputs`,
  `params`, `pair`, `sheet`, `sources` and `view`, and optionally `lastPorts` and `keptHere`. Its sheet holds `nodes`, `edges` and optional
  `convertedEdges`, `twinSockets`, `exactHeights` and `frames`. The viewport is `view: { zoom, pan: { x, y } }`.
- `inputs` and `outputs` map each `port` to its `node`. A `chainInput` or `chainOutput` has
  `port`, `name`, `order` and `valueType` alongside its node id and position. An input may
  have an inline `default` and `test`, for example `{ "form": "text", "value": "PEM" }`.
  Byte values can use paired hex digits, bools use a JSON boolean, and list values use
  one item per line. An optional `numberReading: { bits, signed }` carries a Number input's
  integer width (8, 16, 32, 64, 128, 256, 512 or 1024) and signedness. Without it, number
  text uses the engine's default reading. An optional `listReading: { mark, group, as }`
  on a numeric list gives it the List input's reader options, with `dot`, `none` and
  `automatic` as defaults for missing options. Each line is validated with that reading.
  These fields are part of the stored constant and enter the definition hash when present.
  Existing constants without them keep their hashes. Records take wires.
  `pair` is `null` or `{ from, to }` naming an input and an output of the same type.
- Promoted parameters have `id` (`p1`, `p2`, … never reused in the chain), `name`, an optional
  `order` (their place among the instance's rows; a new one one more than the highest) and
  `targets: [{ node, param }]`, each target an op's parameter that takes a value the same way as the
  first: the same spec type, control and port, the same choices in the same order, the same range,
  alphabet and constraint. The instance's `params` and `forms` use those ids; its value wins over
  the inner one. The default is the first target's inner value; a target joined later takes that
  value as its own inner value. No wire inside goes into a target's port: the edit step refuses
  it, as the engine does. A parameter taken off the chain takes
  the instances' values for it with it (and the wires on its port). An instance can also carry
  `bypass`, `repeat` and `limits`.
- Each definition has its own inline `data` sources: an Input's value that the document has in an entry goes in
  as inline data of the same `form` and `encoding`. A sheet or another definition can use the
  same source id independently. On write, the format keeps what the sheets reference through
  nested instances, what unreadable entries reference, and **each chain's latest versions even
  when nothing uses them** (a *New chain* is saved): among one id's readable versions, a version
  whose hash is in no other version's `history` of that id. Two that diverged are both kept. Older
  versions nothing uses are dropped, at the write and from what the page holds (one rule,
  `keptChainEntries`, for both). **A chain leaves the document only by *Delete chain*** (the
  picker's entry menu, UI.md): every version of its id goes from what the page holds, through the
  chains store's one path that drops versions (`keepOnly`), so the next write leaves them out;
  it's refused while an instance on a sheet or a use inside another chain remains, or while it's
  open, and never offered for a built-in chain this BinEye ships. Repeated references
  share one saved entry for the same id and hash. A copy under another chain id keeps its own
  card and lineage, even when its canonical content has the same hash.

**Canonical form.** The version is `sha256:<hex>` over UTF-8 JSON with sorted keys and no
whitespace between tokens. The JSON holds the computed nodes and settings, the interface by
port id (including types, defaults and tests), the promoted parameter ids and their targets,
`pair`, the inline data and the full wire endpoints. Nodes and sources sort by id, interface
references by port, promoted parameters by id, targets by node and parameter, and wires by
their canonical JSON. Each wire starts at the upstream port reached through the reroutes.
A converter travels with the receiving segment. Nested instances contribute their chain ids
and hashes. The hash excludes layout, node sizes, `exactHeights`, `frames`, reroutes, twin sockets, the viewport,
every node's `name` (of a kind this build doesn't know too), the order of the ports, the names and
order of the promoted parameters, the card, lineage, `keptHere` and the inner op
versions (including converters' versions).

**Lineage.** `history` holds up to 64 hashes, newest first. When hashes differ, the document has
an update available if its hash is in the source history. It has changed here if the source
hash is in the document history. Otherwise both have changed. A hash mismatch on read
recomputes the hash, records the old hash at the front of `history`, updates readable
references, and supplies the notice “Its definition was changed outside BinEye.”

**History of an edit**. An edit in a document records the chain's **base**, never the
steps between: the version the document had when it was opened, or when it last came from a source
(*Use a copy here*, an update, *Revert*, *Add to library*). Each new version's `history` is
`[base, ...base.history]`, deduplicated, the last 64. A definition that holds the edited version gets
a new version by the same rule. So any number of edits leave the source's hash in the history, and a
document saved and opened again has its saved version as the base. A change of layout only (a node
moved, a frame, reroutes, twin sockets, the viewport, a port's name) keeps the version's hash and history.
*Use a copy here* gives the copy a new `ch-` id, its name with " (copy)", and the history
`[copied hash, ...its history]`.

**A version from a source**: an update to the library's or BinEye's version, *Revert*,
*Keep both* and *Use that one* take the source's version whole, its hash, history and layout as the
source has them, through the same edit step (`commitDefinition` with `take`); it's its own base,
so a later edit records it. *Update this node* moves the selected instance on the sheet or
definition where the dialog opened. *Update all* moves the matching uses on the tabs.
Both versions are embedded while used. A taken version is its chain's latest over the version it
replaced: a version replaced in this session hides its ancestors (the bytes can't tell it's no
longer current) except the one that replaced it, so a reverted version remains the latest even
after its instances are deleted, and an ancestor of a version another take replaced for some of
its instances goes once nothing uses it. A version's view (a Text view's item, its encoding) is
shared by every instance of its hash: each version a take replaces copies its view to the
version taken when instances stay on it, and moves it when none do (a version left with no
instances keeps no view, whether or not the version taken has a view of its own, which it keeps).
A take forgets the *Keep it here* that the session's edits pruned of the version it replaces and
of the versions in its history, so an edit back to one is a change here again; another lineage of
the chain keeps its own. A built-in definition is read-only. A built-in instance can take the
version shipped under its id. The
versions it holds come with it where the document hasn't them. The wires on its removed ports and
the instances' values of its removed parameters go. *Add to library* makes the document's version
its own base once the write succeeds. Nested rows select one version per id by lineage or by
an explicit choice. When a nested row takes a copy, the outer is committed with a reference to
the copy, and its library file embeds that copy. Copies receive the first free numbered name
in the library and document, with room reserved for the suffix.

**`keptHere`** (optional, `true`): *Keep it here* on a version that changed here from its
source's. The "changed here" mark isn't shown for it; a later change at the source still shows "both
changed". Outside the hash, as the card is: it's kept by a change of presentation (a name, the
layout). An edit returning to the same hash restores it. It's a change to the document. Never written
to the library. An older reader keeps it as any field it doesn't know (Jest: the archived codec's
round trip carries it).

**`editedOutside`** (optional, `true`): a repaired definition carries this flag when its
recorded hash differs from its content. The flag is outside the hash and survives a save and
reopen. A built-in version with this flag and the shipped hash in its history is classified as
changed here, with *Revert to BinEye's*. The notice "Its definition was changed outside BinEye" is
said by the read that repairs the hash, once; after a save the flag alone drives the mark and its
hover. Taking a version or making a copy clears the flag from the new entry.

**`lastPorts`** (optional, `{ "i": 3, "o": 1, "p": 2 }`): the highest input, output and promoted
parameter numbers the chain has given, so a port or a promoted parameter removed is never given
again (`i1`, `i2`, … `p1`, `p2`, … never reused). Layout: kept with the definition, outside the
hash. Without it, the next is past the ones there are; `p` is left out while the chain has given
none.

**A new chain from a Collapse** is the document's (a `ch-` id, "Chain N"): its first version, its
`history` empty, its own base. What changes the hash among the chain's properties: the card and the
interface order (the ports' and promoted parameters' `order`) don't, so a name, a colour or a new
order makes no version (the document is still changed); `pair` does.

**Unreadable definitions.** The format retains the entry as read and supplies an opaque
instance with its wires and a reason. An opaque reference retains its recorded target if
that dependency's hash is repaired for readable uses. The rest of the document opens.
Messages below use “Example” as the definition name.

| Check | Message |
| --- | --- |
| Newer `defVersion`, or a port of a newer `kindVersion` | “Example was made by a newer BinEye. It's kept as it is, and computes nothing here.” |
| An instance of a newer `kindVersion` | “This node of Example was made by a newer BinEye. It's kept as it is, and computes nothing here.” |
| Invalid schema | “Example's definition can't be read (node n4, op: Invalid input). It's kept as it is, and computes nothing.” |
| File node | “Example contains a File node (n4). It's kept as it is, and computes nothing.” |
| Effect | “Example uses an effect (bridge.words.send). It's kept as it is, and computes nothing.” |
| Non-inline constant | “Example contains a constant (src-1) that isn't inline. It's kept as it is, and computes nothing.” |
| Constant past 64 KiB | “Example has a constant (src-1) of 65537 bytes, past 64 KiB. It's kept as it is, and computes nothing.” |
| All constants past 1 MiB | “Example holds 1114112 bytes of constants, past 1 MiB. It's kept as it is, and computes nothing.” |
| Missing local constant | “Example's node n4 names a constant (src-1) its definition doesn't have.” |
| Missing nested version | “Example uses Inner at a version this document doesn't have. It computes nothing.” |
| Unreadable nested version | “Example uses Inner, whose definition can't be read. It computes nothing.” |
| Repeated chain id on a path | “Example contains itself or a nested chain contains itself (through Inner).” |
| A path deeper than 16 definitions | “Example is nested deeper than 16.” |

The constant limits count decoded hex bytes and the UTF-8 bytes of stored text. A text that is past 64 KiB
only in UTF-8, as one in Windows-1253 can be, is stored as hex with `view: "text"`. An `embedded` constant
past 64 KiB is refused for its size.

The manifest stays at version 1. An older reader keeps `chains` as an unknown field, preserves
the instances as opaque nodes and writes their wires back. Jest archives the codec at
`8cbb8deb`, passes it a document with a nested built-in definition and reopens its save
with the current codec. Old documents open without an upgrade.

### Variables

An optional `variables` holds the groups of variables that all sheets share, as `chains` holds the chains. A group has names, and a
text for each in one or more environments. One environment is picked for the whole document.

```jsonc
"variables": {
  "version": 1,
  "groups": [{
    "id": "variables-9b1f…", "name": "Servers", "picked": "e-5d20…",
    "variables": [{ "id": "v-71aa…", "name": "root" }, { "id": "v-03c4…", "name": "port" }],
    "environments": [
      { "id": "e-5d20…", "name": "Local", "values": { "v-71aa…": "localhost", "v-03c4…": "8080" } },
      { "id": "e-e811…", "name": "Production", "values": { "v-71aa…": "app.example.com" } }
    ] }] }
```

```jsonc
{ "id": "n8", "type": "variables", "kindVersion": 1, "x": 40, "y": 40, "group": "variables-9b1f…", "environment": "e-e811…" }
```

- **A node** shows a group, and its outputs are the variables: a wire's `from.port` is the variable's id. `environment` is the one it always
  shows; without it, the picked one. It has no name of its own.
- **Ids** are made once and never again from a name, so a name or an order that changes moves no wire.
- **A variable's name** is a letter or `_`, then letters, digits and `_`, 1 to 64 characters, as in `{{name}}`. The app keeps it
  the only one of its name in the document. A file that has it twice opens: the first one counts for `{{name}}`, also when it has
  no value, and a wire takes either.
- **A value** is a text. An environment without one for a variable leaves its id out, which isn't the empty text.
- **A value can name a secret**: `{ "secret": "STAGING_TOKEN" }`, a name as a Secret node's, and no value of it. It's the same secret as
  that of a Secret node with this name, and a text. Every environment's names count as the document's secrets, whether it's picked or any
  sheet uses the group: a save, `secrets` and a new secret's name go by all of them (`secretNamesIn` in `projection/secret.ts`).
- **Who takes one by name** isn't written anywhere: a `{{name}}` of an HTTP request and a Template's slot do, when no wire ends at
  them.
- **Which environment counts** when `picked` is missing or names none: the first. The file isn't repaired for it. A node whose `environment` the
  group doesn't have gives no values.
- **A value that is neither** gives nothing and is kept: an object is for what a newer BinEye may have there, and the app puts no
  text in its place. Anything else is damaged.
- **A group this build can't read** (no environment, an id twice, a field of another type) stays where it is in the list, and the others
  work. So does the second of two groups with one id. A node of a group that isn't there keeps its wires and says so.
- **A higher `version`**, or a `variables` that isn't of this shape, is kept whole: nothing in it can be used or changed.
- **Unknown fields** of the whole, a group, a variable and an environment are kept.
- **The key is absent** in a document without groups. A group stays when its last node is deleted.
- **A chain's definition** has no Variables node (`format/bitsmixer/chains.ts` refuses it) and takes nothing by name, as a chain goes
  from document to document.
- **Copied nodes** bring their group ([Copied nodes](UI.md#copied-nodes)).
- **An older BinEye** keeps `variables` as a field it doesn't know, and the node as one it doesn't know, with its wires: 4.4.0 opened,
  changed and saved such a document, and both came back as they were. A `{{name}}` without a wire has no value there.

`format/bitsmixer/variables.ts` reads and writes it, `projection/variables.ts` says what each gives, for the page, the command line and the
agents' server, and `edit/variables-edits.ts` changes it. In the engine's graph each variable that a sheet takes is an input with its
text, or a secret's input (ENGINE.md, "The cover"), and the others aren't in it. Jest: `format/bitsmixer/variables.test.ts`,
`stores/variables.test.ts`, `features/secrets/environment-secrets.test.ts`, `stores/variables.model.test.ts` (seeded
random edits and undo over several sheets against a plain model), `features/request/variables-asking.test.ts`.

### An export of chains (bitsmixer-chains.md 2.7)

**An export is an ordinary document**: a `.bitsmixer.bineye` whose `chains` hold the exported
versions and every version they hold (flat, as any document's), and whose one sheet, "Chains", has
one unwired instance of each, in a row 360 apart. The format builds it
(`format/bitsmixer/new-document.ts` `chainsDocument`), the document's own writer writes it
(`serializeManifest`, then the engine's `docCreate` and `docSave` of a container holding only the
manifest), and the host's save dialog says where. The document's own flags (`keptHere`,
`editedOutside`) are left out. A BinEye that doesn't know chains opens it with opaque frames and
writes it back as read (the archived `8cbb8deb` codec's round trip, `chains.test.ts`). An import
reads any document the same way (`parseManifest`, the engine's `docOpen`), and offers its user chains
to the library (UI.md, "The picker's chains, the library's place, export and import").

### Versioning (as `DOCUMENT_V2.md`)

- `version` is an integer; above 1 the document is refused (`newerVersion`: "made with a newer
  version of BinEye"); missing, not an integer or ≤ 0: `invalidStructure`. `tool` other than
  `bitsmixer`: `invalidStructure`. The `reroute` kind is a node kind, not a version: `version`
  stays 1, because an older BinEye keeps the dot as an opaque frame with its wires (above, and the
  kind's own bullet). `twinSockets` doesn't change it either: an older BinEye keeps the
  sheet's field and draws those wires on the side sockets.
- **Unknown node kinds** (a `type` this build doesn't know, or a monitor's `monitorType`) are opaque
  frames (D7): only `id`, `type`, `x`, `y` are required; drawn as the library's unknown node; moved
  and deleted, written back unchanged, the rest of the document open. An op node of an op the build
  doesn't know stays an op node (the engine keeps it opaque).
- **A newer `kindVersion`.** A node of a kind this build knows, saved with a `kindVersion` above the
  ones it reads, is an opaque frame too, whatever the kind: an op, a chain's instance, a File, an
  Input, a Number, a List, a Reroute, every view. Its frame names it in words, with the op's or
  chain's name when it has one, and says it needs a newer BinEye. Its sources are kept, as long as it
  names them where the kinds do today: in `source`, or in `images[].source`, and go with it when it's
  deleted. An absent
  `kindVersion` is 1. Inside a chain's definition a node kept so computes nothing and the rest of
  the chain does; a port kept so leaves the whole definition unread (the table above), since
  nothing could be wired to it.
- **What stays with an opaque node while the rest is edited:** the node itself, the wires at its ends
  with their converters (above), its sources, and the version of a chain it names, which no edit of
  that chain moves. A chain collapsed around it, or expanded, takes it as it is, under a new id there
  with its place, and its sources under new ids. Two things are written into it: Expand gives it the
  instance's values of the parameters the chain shows of it (`params`, `forms`), as it gives a known
  op, and a move on the canvas its `x` and `y`. A chain's port beside it has no type to take from it:
  it takes the one its readers want, and Collapse is refused when they want several, or none tells.
  Not kept:
  - a source it names in another field: Collapse leaves that source with the sheet, and Expand gives it
    another id. An edit inside a chain keeps it;
  - the entry of a chain changed outside BinEye, as it was before the change, when only a newer
    instance names it by the hash it had: an edit of the document writes the chain at its own hash.
- **The op's version.** An op node keeps the `opVersion` it was saved with when it's higher than this
  build's: a save writes the higher of the two, and an unknown op's as it was. The op runs all the
  same, as this build has it, and nothing says so: a version rises with any fix of an op, so
  refusing a higher one would stop most of a newer BinEye's documents. The same inside a chain's
  definition and for a wire's converter. No hash holds an op's version.
- **Unknown source kinds**, a newer `kindVersion`, or an unknown `mode` are opaque sources
  (bitsmixer-sources.md 1.4): only `id` and `kind` are required; shown `unsupported-here` ("This
  needs a newer BinEye"); written back unchanged.
- **Unknown fields are kept**, as in Words' documents: every object is read loose and written
  back with its fields: the document, its sheets, nodes and sources, a wire, a converter, a Tree
  view's pin and `repeat` among them. A File node without a file yet keeps its own too. Not kept:
  a field inside a wire's `from` or `to`, one of a `twinSockets` entry, and one of a Report's slot
  (the slots are made again from its text). The app shows and writes every sheet (`activeSheet`,
  above).
- **A chain's card:** a `category` or `colour` this build doesn't know reads as none (a chain
  without a category, the colour of its category) and is kept on a save. The chain computes.
- Invalid fields on a known node or source fail the document (`invalidValue`, naming it).
  Unreadable chain definitions and instances are kept opaque as described above.
- **Ops that went.** An op that leaves a release can be read as the one that replaced it, with the
  parameters that make it do the same (`document-sheet.ts`, `REPLACED_OPS`). No release has had to:
  the table is empty.
- The manifest's nesting is counted before parsing (`tooDeep` past 64), as the engine does.

Jest: `format/bitsmixer/schema.test.ts` (every kind, the opaque ones, a round trip with unknown
fields, the newer version, the refusals, ids, edges; an Input's text in UTF-16 LE as version 2,
`view`, an embedded value's encoding, the node's size; an Input's `origin`, with and without a path,
an old sheet without one, one that isn't an object; a patch as version 2, kept as written, refused
on version 1 or in the wrong shape, a version 3 opaque; the integers in readInt's forms, written
back as numbers, and the refusals) and the app's `features/document/manifest-glue.test.ts` (the
sheet to the manifest and back, unknown parts kept), `features/document/manifest-reroute.test.ts`
(the Reroute to the manifest and back, its angles written only off their defaults, and what an older
BinEye does with the kind — its opaque frame keeps every field and wire),
`features/document/newer-parts.test.ts` (a newer `kindVersion` of every kind beside a good node, on
a sheet and in a chain; the ops' versions; the fields this build doesn't know; a card's),
`features/document/newer-edits.test.ts` (the same parts in the stores, with the rest edited, a chain
collapsed or expanded around them, and deleted), `features/document/newer-parts.model.test.ts`
(every case in one document, through seeded random edits, what a save writes compared after each)
and `edit/input-value.test.ts` (in `src-shared/typescript/tools/bitsmixer/`) (an Input's bytes to
the manifest's forms and back).

### The writer's rules

What a later BinEye writes decides what an earlier one can do with it. The rules above protect a
document only if the writer keeps to these.

1. **Write the lowest version that can read the file.** A `version`, a `kindVersion` or a
   `defVersion` rises only for a document, node or chain that uses what the older one can't read: a
   Tree view is `kindVersion` 2 only when a pin has a list type.
2. **A new field an older build may ignore without harm: just add it.** On a wire, put it in a list on
   the sheet instead, as `twinSockets` and `exactHeights` are. A thing on the sheet that is no node is a
   list of its own too, as `frames` is.
3. **A new value or shape an older build would misread or refuse: a higher `kindVersion`** on that
   node. The older build keeps that node as a frame and opens the rest. A new choice of an op's
   parameter needs none: the older build says the choice it doesn't know, runs the rest, and saves
   the choice as it was.
4. **A new parameter's default must do what the op did before it.** Write the parameter only when it
   isn't the default, or an older build's engine refuses the node for nothing. (Today every
   parameter is written: the first op to gain one after a release has to see to it.)
5. **Never change what a stored value means.** Add a parameter, or a new op. An op's `version` is for
   fixes.
6. **An absent field means the same forever.** A new default is written into new nodes.
7. **A chain with a port type, or a structure, that older builds can't read: `defVersion` 2,** so they
   say "made by a newer BinEye" and not "can't be read".
8. **A field added to a node counts in a chain's hash, `name` alone excepted,** so it makes another
   version of every chain that has it. What is only for the eye goes in a list on the sheet. A node
   names its sources in `source` or in `images[].source`, where an older build finds them.

### Detecting the type on Open

`detectFileKind(firstBytes)` (`format/common/detect.ts`): `PK\x03\x04` with an 8-byte name
`mimetype`, no extra field, and BitsMixer's type at byte 38 is BitsMixer; `{` after whitespace or
a UTF-8 BOM is Words; anything else is neither (Words' reader then answers as before). The app's
Open (Words' toolbar, the desktop's command line and the macOS Finder's open-file event) reads the
first bytes first (the desktop's host `head`, the web's `File.slice`) and hands a BitsMixer file to
BitsMixer, which reads it in place; nothing reads it whole as text. Jest:
`format/common/detect.test.ts`.

## Sources

### Linked or embedded (2.1)

**Embed added files up to** sets when a newly picked File node embeds its file. The default is
16 MiB, the maximum is 256 MiB, and 0 always makes a link. Files above the setting are linked.
Existing sources keep their mode. An Input node's *Load file…* and *Update from the file* copy data
into the document and accept up to the greater of 16 MiB and the setting. A setting of 0, 1 or 4 MiB
still lets an Input load up to 16 MiB. Firefox and Safari can use a picked link in the current
session. After reopening, *Pick again…* supplies the file because the browser has no saved handle.

The File node's popover offers *Embed in the sheet* and shows the size it adds. Above 256 MiB the
dialog explains that every save and copy carries those bytes. *Keep the link* has focus by default.
Above 4 GiB embedding from a link is disabled to keep save and compaction times manageable. The
popover points to keeping the link and to *Save the data as a file…* on a connected view. Embedding
keeps the previous link as `origin`. *Link to a file instead* saves embedded data outside the sheet
and links to that file on the desktop and in VS Code.

### Embedded data read again (2.1)

An embedded source keeps its file as `origin`, so the popover offers it back
(`features/document/origin.ts`):

- ***Update from the file***: the origin read again and embedded as a **new entry** (the old one
  goes at the next compaction); the origin is kept, with the new size, time and fingerprint; what
  reads the source runs again. **The same fingerprint** (size and quick hash, and above 192 KiB,
  where the quick hash's three 64 KiB samples miss bytes, the same time too) says "The file
  hasn't changed" and changes nothing. An Input keeps its editor's look; its edits went with the
  old bytes. An Input accepts the replacement up to the greater of 16 MiB and the setting above.
- ***Link to this file*** (a File node's data, the desktop and VS Code): the origin becomes the
  source's link (*Reload*, `changed`, *Always reload*). When the file's bytes differ from the
  embedded ones, the popover says so first ("The file changed since it was embedded: link to it
  and use its current data?").
- **Reading the origin is reading a path from the sheet:** the host resolves it as a link
  (`resolve`), with the same approvals, the same refused paths, and network paths that always ask
  ("Security", below). A path not approved for this document answers `awaiting-approval` and
  nothing is touched; the popover asks with the links' *Allow* ("This data came from … Read it
  again?"), then reads. A file the user picks to embed is approved for the document as it's
  picked (`linkCreated`), as a link is when it's made: so the user's own sheets never ask, and a
  sheet copied or moved elsewhere asks once (its owner is another file).
- **Per host:** the desktop and VS Code read the path through their hosts. **The web** has no
  paths: a Chromium pick keeps its handle in IndexedDB under (document, source), as a link's, and
  *Update from the file* asks the browser's permission on the click when it's `prompt`. Without
  a handle (Firefox and Safari, an Input's file input, a sheet from another browser or the
  desktop) the action is ***Pick <name> again…***, the file chosen again.
- **No action** without an origin: bytes typed or pasted into an Input never were a file; an
  origin without a path (a sheet made in a browser) has nothing for the desktop or VS Code to
  follow.

**Embedded bytes never cross to the page:** the engine copies them from the file the host opened
(or another container's entry) into the container (`docSave`'s `add`), and reads them back in place
(an input `{ entry: { doc, name, mask } }`, with a `patch` over it when a large Input value has
edits: "The patch"). Only typed bytes come from the page (they were typed there). Until its entry
is written, a new embedded source reads from the picked file.

### A reply

The reply of an HTTP request is a `data` source with one field more, `reply`: a record of what is known of it. The bytes are in
its entry, each once.

```jsonc
{ "id": "reply-8564516d69015b64", "kind": "data", "kindVersion": 1, "mode": "embedded", "size": 22,
  "entry": "sources/reply-8564516d69015b64/1.bin", "masking": { "seed": "…" }, "content": "blake3:…",
  "reply": {
    "version": 1, "requestKey": "1:31e7…", "http": "1.1", "status": 200, "reason": "OK", "size": 22,
    "sentAt": 1798832289513, "tookMs": 31,
    "times": { "name": 4.021, "connect": 9.452, "tls": 11.3, "send": 0.1, "wait": 5.797, "receive": 0.157 },
    "headers": [ { "name": "Content-Type", "value": "application/json" },
                 { "name": "Set-Cookie", "value": "(covered)", "isCovered": true } ],
    "address": "https://api.example.com/login", "ip": "192.0.2.10", "certificates": ["MIIF…"],
    "request": { "version": 1, "method": "POST", "address": "https://api.example.com/login",
                 "headers": [ { "name": "Authorization", "value": [ { "text": "Bearer " }, { "secrets": ["TOKEN"] } ] } ] },
    "hadCookies": true } }
```

**It's a `data` source, and no kind of its own, because a build that doesn't know a source's kind keeps none of its entries for an
undo:** 4.4.0 would lose the bytes when the node is deleted, the document saved, and the delete undone.

- **The entry** has, in this order:
  1. the body, `reply.size` bytes, so that a reader of the first bytes needs to know nothing else;
  2. what came before it, the status line, the headers and the empty line: `raw.head` bytes;
  3. what was around the chunks, when it came in chunks: `raw.aroundChunks` bytes;
  4. each redirect that was followed, whole as it came: `redirects[].raw.size` bytes.

  *Raw* is 2 and 1, or 2 with 1 put between the pieces of 3. With `raw.isJoined` the chunks weren't kept. Without `raw`, *Raw* wasn't
  saved. The sizes must add up to the source's.
- **The record** is the reply as the host tells it (`format/bitsmixer/request.ts`), with `trailers`, `isProxied`, `stoppedAt` and
  `redirects` where there is such a thing. The names of secrets are in the place of their values.
- **What isn't in it.** A reply that a secret came back in isn't saved at all. Cookies never are: `(covered)` is in the place of
  a `Set-Cookie`'s value, `hadCookies` says that there were some, and *Raw* isn't saved then. A covered redirect is
  `{ "isCovered": true }` with its `http`, `status`, `size`, `sentAt`, `tookMs` and `times`, and no more. What covers a reply is the
  host's matter ([HOST.md](HOST.md#requests)).
- **`requestKey`** is a hash of the request as the node had it, with its wires, and with the secrets by name. When the node's isn't the
  same any more, it says that the request changed after this reply. `1:` is how it's made; another prefix is compared with nothing.
- **Sizes:** the record has at most 1 MiB as JSON, and what follows the body at most 1 MiB. Over that, the redirects' bytes stay out
  first; then nothing of the reply is saved, and the node says so. Two redirects take some 2.5 KB, and the three
  certificates of a usual site some 3.5 KB.
- **`reply.version`** rises when a reader of the one before would misread it. A newer record, and one that doesn't fit its
  bytes, never fails the document: the node says what is wrong with it, and it's kept as it is.
- **A Request has one source, and a source one Request.** A copy of the node has no reply, and a chain has no Request. When two nodes of a
  made-up file name one source, each gets it under a name of its own.
- **When `save` is off or the reply is removed,** the next Save writes the whole file anew, so that the bytes aren't left in
  a part of it that nothing uses.
- **The command line and agents** give what is saved, and say of the rest that it isn't (`headless/bitsmixer/sources.ts`).

### A value damaged in the file

A read of an embedded entry doesn't compare it with its CRC: a value is read in parts, from anywhere in
it. The bytes of an entry that something changed in the file are therefore shown and computed with
as they are, and nothing is refused or repaired. That they are damaged is found by a check of its own.

- **When.** The page checks each embedded entry of a document once, after it opened (`entry-checks.ts`,
  the engine's `docCheck`): in steps of 1 MiB, one at a time, and none while the engine has something
  else to do, but for one every 250 ms. A save, a Save As or another tab doesn't begin it again; the
  file read again does, such as in VS Code after *Revert*. An entry that the session wrote itself isn't
  checked, nor one that says already that it can't be read. A linked file has no CRC here. A check that
  fails is made again when the engine has answered the page's next change, at most six times in all, and
  whenever *Collapse*, a copy or a paste asks for the value. One that can't be checked even then counts
  as a value that nobody checked.
- **What is said.** The node that holds the value has the warning *This value is damaged in the file*
  in its status, and a Report *A picture here is damaged in the file*. What reads the value says
  nothing. A value edited or loaded again isn't the file's any more, so its warning goes, and comes back
  with an undo.
- **By the entry's name.** An open document gives no name of its file's entries to a new one, so what was
  found stays with the value. A text field's own undo doesn't bring the entry back but types the bytes
  again: a value of the size of a damaged one is compared with it, and the one that is the same reads the
  damaged entry again rather than going into a new one.
- **What nothing tells any more.** An edit ends the warning, but the other bytes stay as they were
  damaged. The next save writes the edited value into a new entry, with a CRC that is right for it. The
  same goes for a value pasted into another document, or into a chain from another window: only the message
  of the copy said it.
- **What is refused.** *Collapse*, a paste into an open chain and an agent's `save_chain`: a chain's hash
  and a chain exported would make the bytes look sound. A value that is still being checked is checked
  first.
- **What works.** Nodes copied or duplicated keep the bytes, and the message of the copy says that a
  value in it is damaged. A *Save*, a *Save As*, a compaction and a copy into another document that
  names the entry (`docSave`'s `from` an entry) keep the CRC of the first write with the bytes, so
  the damage is found again wherever the document goes.
- **The command line and agents** check what they use before they answer (`headless/bitsmixer/embedded.ts`)
  and say it in `warnings`: `describe` of every value, `run` and `read_value` of those that a result
  comes from. The exit code doesn't change.

### The linked reference (2.2)

`name`, `path` (`relative` to the sheet's folder with `/`, `absolute`, `platform`), and the
fingerprint: `size`, `mtime`, `quick` (BLAKE3 of the size as 8 little-endian bytes and the first,
middle and last 64 KiB; the engine's `fileQuick`), `content` (`null`: not computed lazily yet; an
embedded entry's is written with it). **Resolution order:** the relative path, the absolute path,
then a file of the same name in the sheet's folder (only when approved: it never asks on its own).
A reference is written back as it was read; it changes only when the user accepts new data
(*Reload*, *Locate…*, *Embed*, a pick), and at Save As, where `relative` follows the new folder.

### The states (1.3, 3.2)

| State | When | Glyph | Actions |
| --- | --- | --- | --- |
| `ready`, linked | resolved; its fingerprint matches | none (the node says "linked") | *Embed in the sheet*, *Remove the link* |
| `ready`, embedded | its entry is in a container | none ("in the sheet") | with an origin: *Update from the file* (web: or *Pick <name> again…*), *Link to this file* (a File node's, desktop and VS Code); then *Save the data as a file…*, *Link to a file instead* (desktop and VS Code, a File node's) |
| `changed` | resolved, but its size, time or quick hash differ; a read failed in a run (the web) | a dot | *Reload*, *Remove the link* |
| `missing` | not at any candidate | a broken link | *Locate…* (desktop), *Pick again…* (web), *Remove the link* |
| `needs-permission` | Chromium: a kept handle whose permission is `prompt` | a lock | *Grant* (the click is the gesture) |
| `awaiting-approval` | a link not approved here; nothing read, not even stat'ed | a shield | *Allow*, *Allow all links of this sheet*, *Don't read* |
| `unsupported-here` | a refused path (device, stream, system); the web without a handle; another platform's path; a newer kind | a dimmed link | *Pick again…* (web), *Remove the link* |
| `blocked` | the OS refused the read: antivirus (error 225), locked, access denied | a warning | *Retry* |
| `error` | anything else; an embedded entry missing from the file ("an antivirus may have removed it") | a warning | *Retry*, *Remove the link* |

The glyph sits in the File node's header; its popover has the state's line and actions. A ready
source's popover opens from the node's mode label. **A broken link never stops a sheet from
opening** (3.3): the node says why in its own body (the popover's first line), its
strip says "no value: see above", and the nodes after it say "no input", quietly. The sheet shows one line at its top
left while sources need the user: "This sheet links to N files. Review…" (a list of their paths
with *Allow*, *Don't read*, *Allow all*), else "N linked files need your permission" with *Grant*,
else "N linked files need attention", or "N inputs need attention" when some of them are embedded
(an embedded file, an Input node's data): a list of them, of every sheet, each with what is wrong,
its first action (never *Remove the link*) and a click that shows its node on its sheet.

**Pick files…** (`pickFiles`, `features/document/links.ts`) ends that list when two rows or more have
*Locate…* or *Pick again…*: one dialog for files that moved together. Each picked file goes to the
link that asks for its name, or for the last part of its path; upper and lower case are the same on
Windows and macOS only. When a name is asked for twice, or two picked files have it, the size and
the fingerprint decide: a file goes to every link whose file it is, and of two copies the first
picked is taken. A link whose name no picked file has gets the file with its size and fingerprint, as
one that was renamed. A file that is none of theirs goes to nobody. Each link has an opening of its own:
on the web the browser's file opened again, in VS Code a copy of its own in the editor's folder. The
desktop's host has one opening of an unchanged path and gives its id to both links, and the page
closes a file only when no source reads it. A file under the right name
with other contents is taken and marked *different*, as *Locate…* does. A file nobody asks for is
closed again and leaves nothing in the document, its approvals included (the desktop's native code
approves for the session what its own dialog returned, one file or several). The list then shows what
is still missing, and a line under it how many were found.

**Change detection** (3.1 (b)): focus and visibility checks use the host's `stat` (desktop and
VS Code) or `getFile()` (Chromium). A different size is `changed`. A different modification time is
too, unless the file has the size the reference says and is no larger than 192 KiB, which the quick
hash reads whole: then it's read, and one with the same contents stays ready. Gone is `missing`. A
missing link that's back, and a changed one that has its contents back, are ready again. Wherever a
file with the fingerprint's size and hash is found (the document opened, a focus, a pick, *Reload*),
its new time goes into the reference; that alone doesn't mark the document as changed.
Whole-op steps and finished streaming reads also check their sources. Desktop reads check the
open handle against its size and modification time at open. Chromium and Safari check the File
snapshot with an uncached read. A snapshot read error names the File node and carries the file's
stamp identity, including when the node has Hex edits. Every ready link to the same snapshot or
resolved path goes to Changed and offers Reload. The stamp still identifies the snapshot when
the supplying node was deleted. VS Code's worker reads a private copy and the editor checks
the original through the extension before showing the finished result. Firefox's private copy
continues to serve the session's snapshot until the user picks the file again.

Reload opens a fresh desktop handle, takes a fresh Chromium File, or makes a fresh VS Code copy.
Without a browser handle, Reload asks the user to pick the file again. The new fingerprint keys
the next run. `snapshot` is the only `follow`; `auto-reload` and watchers wait.

**The web's files** (2.4, 6): Chromium keeps each link's `FileSystemFileHandle` in IndexedDB
(`bineye-bitsmixer`, keyed by document id and source id), never in the file. A reference can't name
its file there, so every file a source had keeps its own handle, found by the reference's name, size
and quick hash: after an undo, a redo or changes that were discarded, *Reload* reads the file the
reference means ([the keys](../formats/OTHER_PERSISTED_DATA.md#the-webs-file-handles-bineye-bitsmixer)).
A reference that is new to the browser gets the source's last handle only when that file has the
contents the reference says, and else asks for the file. After a reload the
permission is `prompt` (`needs-permission`). Firefox and Safari have no handles: a link there reads
the picked `File` for the session, and is `unsupported-here` ("Pick the file again") after a
reload. Firefox copies a picked linked file into the origin's private file system at once (its
`File` reads changed bytes under stale metadata), into a file of its own for each pick; a later
start removes the copies whose page is gone (`sweepPicked`). Safari doesn't need to copy.

### A node whose source is missing

A typed value is never dropped while a node of any sheet reads it (`dropUnread`, `dropSourcesOf`),
so a node that names a source the document doesn't hold can only come from a fault. A dev server's
hot update did it once: the page ran two documents, and the older one wrote its sheets with the
sources the newer one had emptied (UI.md, "The build"). Two rules keep such a fault out of the
files, and a third keeps it from spreading:

- **The save's guard** (`features/document/lost-values.ts`). Before a manifest is written, to the
  user's file (Save, Save As, the web's and VS Code's saves) or to the working copy, every node
  that reads a source (Input, File, List) must name one the manifest holds. Otherwise nothing is
  written, not even an empty working copy, and the toolbar says which node and sheet:
  - a save: "Input on sheet “Sheet 2” has lost its value: not saved, so the last file stays as it
    was";
  - the working copy: "…: changes aren’t kept until it has one, and the last file stays as it was".
  - With more than one: "Input on sheet “Sheet 2” and 3 more have lost their values: …".
  - An entry that nothing open has any more (a fault too) doesn't stop a save, or nothing could be saved:
    the file is written, and the toolbar says "…: the file was saved without it". One that wasn't in the
    file when it was opened is said by its node alone.
- **A document opened with such a node** (a file saved before the guard) opens as it is. Those nodes
  are recorded at the open (`absentAtOpen`) and written back as they were read, so the rest of the
  document can still be saved; any other node that loses its source stops the write. The node says
  so in words and is typed into at once (UI.md, "The Input node's states"). Typing gives it a new,
  empty inline source; nothing is guessed or recovered.
- **A new source id never takes one a node names** (`setSourceIdNamed`, read by `newId`). Before,
  the next id only skipped the store's own, so a file loaded after the loss took `src-1` while
  another sheet's Input still named `src-1`: that Input showed the file.

## The patch

A large Input value is edited as a **patch over its entry** (UI.md, "The value the editor holds"):
an edit sends a few bytes to the engine, never the value again. The engine reads the patched value
in place (`engine/patch.h`: `PatchedSource` over the base, no copy). The same patch is the manifest's
`patch` (above), the engine's input value and a document write's source. **These rules are the one
text both languages follow:** the engine's `session.cpp` `patchOf` and `engine/patch.cpp`
`patchProblem`, and the page's `features/input-editor/patched-bytes.ts` `patchProblem`, refuse with
the same words, and both run `src-shared/cpp/bitsmixer/tests/patch-vectors.json` (32 cases: results and
refusals, word for word).

- **The form:** an array of pieces `{ "at", "delete", "hex" }`, in the base's offsets:
  - `at`: where, in the base (a whole number, at most the base's size);
  - `delete`: how many base bytes are removed there (a whole number; 0 for an insert);
  - `hex`: the bytes put there, as hex digits, either case (empty for a pure delete).

  The patched value is the base with each piece applied: the base's bytes up to `at`, the piece's
  bytes, then the base again from `at + delete`.
- **The rules,** checked in this order, the first broken one naming the piece (`patch: piece 3:
  …`):
  1. the form, piece by piece: an object with all three fields (`not { at, delete, hex }`), `at`
     and `delete` whole numbers, `hex` a string; the bytes so far at most 1 MiB (`the patch's
     bytes pass 1 MiB`), counted before they're decoded; `hex` an even number of hex digits;
  2. then each piece against the base and the one before it: `at` within the base (`at is past the
     base's end`), `at + delete` too (`delete goes past the base's end`), something changed
     (`delete` > 0 or bytes; else `changes nothing`), and after the piece before it: not at the
     same `at` (`at the same offset as the one before`: two pieces at one place are merged by the
     page), not before it (`unsorted`), not inside what it deletes (`overlaps the one before`).
     Back to back (`at` = the one before's `at + delete`) is fine.
  3. An empty patch is the base itself (the same cache key).
- **Limits:** at most 1 MiB of bytes in all (`kPatchMaxBytes`), so the commands stay well under
  the protocol's 16 MiB frame. The page folds long before (4 KiB), and folds a larger patch (a
  paste of MiBs) in steps.
- **As an input:** `{ entry: { doc, name, mask? }, patch }` or `{ file, patch }`. A patch over
  anything else (`{ hex }`, `{ text }`) is refused. Its cache key is the base's (the entry's token,
  the file's stamp) and BLAKE3 of the patch's canonical form (per piece: `at`, `delete` and the byte
  count as 8-byte little-endian numbers, then the bytes): the same base and patch, however the JSON
  wrote them, hit the cache; another patch misses it.
- **As a document write** (`docSave` and `docCompact`'s `add`): `from: { doc, entry, mask?, patch }`
  or `from: { file, patch }`. The engine copies the base's unchanged stretches and the patch's bytes
  into the new entry; the page never reads the value. A masked base entry is read through its
  `mask`, and the new entry is written under its own (`add`'s `mask`), as `{ file }` is.
- **The fold** (`document.ts` `fold`): the patched value written into a new entry by the engine
  (`from: { doc, entry, mask, patch }`, or `{ file, patch }` while the loaded file isn't copied
  yet), and the source then names it with no patch (version 1). It happens:
  - at the document's write (300 ms after a change) when the patch passes **4 KiB of bytes** (the
    line of inline typed bytes) **or 1024 pieces** (deletes add no bytes, but each piece is manifest
    text);
  - at every **Save** and **Save As**, and before *Save the data as a file*: a saved file never has
    a patch. The Input editors commit what waits on their delay first;
  - **in steps** for a patch past 1 MiB: its first MiB (`splitPatch`, a piece cut where the MiB
    ends), the rest kept as a patch over the new entry, folded at the next write.

  An edit made while a fold is written keeps the source as the edit left it: the new entry isn't
  used, and the next write folds again.
- **Proven**: the engine's tests, native and WebAssembly (the vectors as inputs over a
  file and a masked entry and as document writes, with sizes and CRCs; every window size from 1 to
  72 bytes and more across the pieces' edges; the refusals; the cache; a run through Reverse and
  Base64 decode), Python's `zipfile` `testzip` on the containers written, and the app on the web,
  the desktop and VS Code.

## Saving per host (5.4)

### The working copy

Edits are written 300 ms after the last edit to the document's **working copy**, a container of the
app's own. Each write appends a few KB plus any new entries. On desktop and web, view changes
settle one second after the last committed gesture. For unsaved documents the view goes into the
working copy. The desktop flushes the pending viewport and writes when the window is asked to close.

A saved document's view differences are kept in one `bineye.bitsmixer.sessionView` record beside
the session, in the desktop's storage file or the browser's local storage. The record carries sheet
and chain-version viewports and the selected sheet. It applies to the session's file path (the
browser's slot) and manifest revision. The browser validates against its cached file and also
checks the source file's size and modification time when the handle is readable. Reloading a
matching file applies the view and offers Save while the document stays clean. A different file or
revision, New, Open, or a successful Save drops the record. Save writes the view into the file and
the web keeps it in its cached copy as well. A browser page that is being closed or reloaded can
flush this record synchronously through `pagehide`.

| | The working copy | The user's file |
| --- | --- | --- |
| the desktop | `<app data>/BinEye/bitsmixer/work/<doc id>-<file>.bitsmixer.bineye`, `<file>` 16 hex digits of the file's real path (the id alone for a document with no file yet), with a note beside it (`<same name>.json`: the id, the name and the file). A copy of the file has the same id and a working copy of its own | **opened in place** (read and written): its embedded entries are read from it; the working copy holds only the manifest and what was embedded since. **Save** appends to the file (the new entries copied in by the engine, the manifest), or writes it anew ("Compaction"); **Save As** compacts everything into the new file. The working copy goes once the file has it all |
| the web | the origin's private file system, `bitsmixer/docs/<slot>.bitsmixer.bineye`, one slot per (document id, file) (below), **always complete** (a picked `File` can't be read again after a reload) | **Open** reads the picked `File` and compacts it into the working copy. **Save** compacts the working copy into a scratch file and writes it into the user's file (Chromium: the File System Access handle) or **downloads** it (Firefox, Safari) |
| VS Code | the webview's private file system, in the editor's own folder (`bitsmixer/vscode/<key>/work-<generation>`): the manifest and what was embedded since the save, as the desktop's; it is also VS Code's backup (its record and side file, VSCODE.md) | **the extension reads** the file with Node `fs`, and the page **copies** it into its folder as the **base**, read in place. **Save** and **Save As**: the page **compacts** the base and the working copy into a file the extension **writes** to a temp file in the target's folder, flushes and renames over the target (no appended save: the container's code runs in the webview's worker). **Revert** copies the file in again. VS Code owns dirty state, the dialogs and hot exit |

- The toolbar is Words' row: *New*, *Open*, *Save* with *Save As* in its menu, the name with a dot
  while the file lacks changes, and × to close it ([UI.md](UI.md#the-documents-toolbar)). The web adds **"Saved in the browser, not in the file"** until Save.
  When live embedded entries exceed 256 MiB, the status shows their total size. For a clean
  document with a known saved file size, it shows that file's size. A browser session restored
  from its working copy uses the live total because the copy can also contain replaced entries.
- **The session** keeps only the document's id, name and file (the desktop's storage file, the
  browser's `localStorage`), and whether there was a working copy when it was written (`work`:
  `features/document/session-record.ts`). Reopening the app opens the working copy when there is one
  (a torn save cut back, and the toolbar says so), else (the desktop) the file the note names. A
  launch of the desktop or the installed web app without a file goes straight to BitsMixer when it
  was the last tool shown and its record names a file or a working copy, unless it's a new document
  with no changes: the record says which is new (`isNew`: no file yet). An
  [example](../START_SCREEN.md#the-examples) is new too. Until something is written for it the
  record names it (`example`), and a reload reads it from the app again ([State management: The last
  tool](../STATE_MANAGEMENT.md)), but not when another example or a new document waits to take its
  place.
- **A window started for an agent** keeps its record under a key of its own, with the working copy it names
  ([State management](../STATE_MANAGEMENT.md), "A window started for an agent's document"), so neither it
  nor a reload touches what the user's own session holds.
- **A document that doesn't reopen forgets nothing.** When the
  session's file can't be opened at start (gone, held by another program, denied, damaged, or
  another document), or a working copy can't be read (also on the web, and of a document with no file
  yet), the sheet says why in words and waits
  (`features/sheets/bitsmixer-sheet/reopen-notice.tsx`). The session's record and the working copy
  stay, and nothing is written meanwhile. The choices:
  - *Retry*, once the cause is undone;
  - *Locate…*, the file where it went (a file holding another document leaves the record as it
    was), and *Open the unsaved edits* (when the working copy has any), without the file: Save then
    asks where. Both only for a file of the desktop;
  - *New sheet*, or the toolbar's New and ×, which alone drop the record and the working copy,
    asking first when unsaved edits would go. A working copy whose edits couldn't be read isn't in
    that question, so it stays, for its file's next open;
  - *Open without them*, for a file whose unsaved changes can't be read: asks first, then drops them and
    opens the file. Opening such a file in any other way asks the same.
- **Unsaved changes in a newer format version** are never replaced. Their file isn't opened, and the notice
  has only *Retry* and *New sheet*, which leaves them.
- Leaving a document from the toolbar (New, Open, ×) asks first when it has changes; its working
  copy then goes. × leaves a new document nobody touched in its place, so the record names nothing
  to reopen. A file handed over (the command line, a double-click, Words' Open, macOS's open
  event) asks nothing, so on the desktop the document left keeps its working copy. When it is the open
  document's own file, that stays as it is while it has changes, and is read again when it has none.
  An untitled document has no file that leads back to its working copy, so its session record is kept: the
  toolbar says so, with _Open it now_, which asks as Open does (`openWaiting`). Else a later start shows it,
  once the last document has no unsaved changes ([State management](../STATE_MANAGEMENT.md),
  "Unsaved work that another document takes the place of"). A document that was open when the page stopped, and
  that the user started BinEye without, waits in the same way until the user opens it (the same page, "Start
  with an empty session").
- **What undo and the last copied nodes still need of a saved document** (the desktop and VS Code): an
  entry that a save left out goes into a container of its own in the `work` folder, named by an id of its own and with no note. It goes with its
  document. A window that ended without removing it leaves it, so each is recorded
  (`bineye.bitsmixer.historyArchives`), and a start removes those recorded that no window has open and no
  session names (`history-archives.ts`). Unsaved work never needs one: what it takes from there is
  copied into its working copy.
- **The open document stays until the other one is shown** (`inPlace`): whatever fails in an Open or a
  New, it is there as it was, with its containers open. Only then is it let go of. The sheet the engine
  still computes reads its containers, so they are closed with their files (`docClose` with `keep`).
- **A working copy is its file's** (the desktop). Every byte copy of a file (the
  Explorer's or the Finder's, a file sent and sent back, Save As) has the same id, since the id is
  in the manifest. Keyed by the id alone, opening the copy deleted the original's working copy,
  with no question when another instance had the original open or the copy came from the
  command line. Now:
  - the name is the id and a hash of the file's real path, compared as the approvals compare
    paths (`WorkCopies.h`); the note names the id and the file. A document with no file yet
    keeps the id alone;
  - the host finds the name from the file the page names (`docPath`). A file whose real path
    can't be found (gone, or a junction moved) is matched by the note that names it;
  - the restore opens the session's file's working copy, a remove touches only its file's, and an
    Open shows the opened file's own working copy (its changes kept from before: another
    instance's, a document left with no question, a crash). With one that another instance
    writes, or a damaged one, the file is shown alone. One that can't be read for another reason
    fails the open, as the first change made over the file alone would replace it;
  - Save As: the working copy this session wrote goes, under the old file's name (or the id's),
    and the note follows the new file. The old file's note stays; a document with no file had
    only this session's, and it goes. The id doesn't change. A working copy that the chosen file
    had goes as soon as the file is replaced, or its next open would show those changes in the
    place of what was saved. When another window has it open, it stays that window's;
  - *Locate…* moves the working copy and its note to the file picked (`workMove`), and back when
    that file holds another document; *Open the unsaved edits* moves them to the id's name.
  - **Old names** (`<doc id>.*`, from before a working copy had its file's name) are moved at the
    first working-copy op of a run. A note without an id that names a file makes its working copy
    and note that file's; a note with no file stays the id's. Nothing is deleted or overwritten: a
    working copy with no note, or one whose new name is taken, stays as it is.
  - **The web: a slot per file** (`web-storage.ts`, "slots"). A browser gives no
    path, but it tells whether two handles are one file (`isSameEntry`). A slot is one file's
    working copy (`<slot>.bitsmixer.bineye`), its handle (`<slot>\n$doc` in IndexedDB), whether
    its working copy has changes the file doesn't (`<slot>\n$dirty`) and what the file was
    (`<slot>\n$mark`). A document's first slot is
    its id; another file of the same id gets `<doc id>-<n>`.
    - An Open with a handle takes the slot whose handle is the same file (one with changes
      first), else a free one; a file without a handle (a drop, Firefox's input) always gets a
      free one, so it never takes another slot's working copy. Nothing of another slot is touched.
    - A slot that keeps changes shows them, as the restore does; any other gets the file
      compacted into it. Kept changes that can't be read just now, though they aren't damaged, fail
      the open. When another slot of the document keeps changes, the toolbar says
      "Unsaved changes of another file of this document are kept", with no dialog.
    - The slot's working copy is taken before the open document is left: another tab that has
      the file open refuses it ("This document is open in another BinEye tab"), and nothing is
      left behind.
    - The open document's own file, opened again, gets another slot, as the sheet still reads the
      working copy of the one it has. That one goes, with its handle, once the file is shown.
    - The session's record names the slot (`slot`); a record from before names none, read as the
      id's. An old `<doc id>` working copy with a handle kept under the id is that handle's file's
      slot already, so nothing moves; one without a handle stays the id's.
    - A Save As over a file that has a slot of its own drops that slot, unless another tab has it
      open.
    - Nothing else sweeps the working copies: one goes only when its own document is left after the
      toolbar's question (its handle stays, so its file's next Open reuses the slot).
      Leftovers of files opened without a handle stay until the user opens that file again.
  - **VS Code's are per editor** (`<key>/work-<generation>`, a lock per editor), so two editors
    never share one.
- **One writer per document file**. Windows' sharing mode lets only one process
  write a working copy or a document. The POSIX host takes an exclusive `flock` when it opens one
  for writing, held until it closes it, and truncates a new one only once the lock is its own; a
  second instance is refused ("Resource busy"), so nothing of the first's is written or emptied.
  Either refusal reads "This document is open in another BinEye window" on the toolbar. One
  exception: on Windows, a refused open of the user's own document file (the host's
  `open` and `base`, not a working copy) may be another program's, an antivirus scan, a backup
  tool or an editor, so it reads "This document is open in another BinEye window or another
  program". The page tells the two apart by which open was refused (`markDocumentFile`,
  `inUseKey` in `reopen-reason.ts`). POSIX's refusal comes only from BinEye's own flock, and the
  working copies live in BinEye's app data, so their words stay.
- **A window that is started with a file** opens that one and not the session's document, which another
  window may be opening at that moment (`waitForFile`). The session's record and working copy stay as they are
  until the file is open. If it doesn't open, the session's document is shown, with the reason.
- **A second instance** (or tab) started while another has the session's document can't have it:
  it starts a new, untitled sheet and says once "The last document is open in another BinEye
  window" (tab, on the web; "…window or another program" on Windows when the refused open was
  the document file's). It never opens the other's working copy, and doesn't write the
  session's record until its own sheet has something.
- **Not saved:** cached results (never), monitors' scroll and selection, file ids and handles.

Measured (a Debug build of the desktop app): a one-node edit on a sheet with a 2 GiB
embedded input wrote 7,226 bytes to the working copy in about 7 ms; once the 2 GiB was in the
user's file, an edit and Save appended 7,319 bytes in 6.7 ms (probe D: 5.9 KB, 3.2 ms). The web
(Chrome Beta) saved a 409 KB sheet into a File System Access file in 40 ms.

## Security (7.1, layer 1; 7.2)

- **Save to file destinations** are stored on the device under the approvals owner. A file uses the node id.
  A folder uses `folder:<node id>`, so version 4.3.0 can prune the folder key without taking
  its path for a file. Save As copies both choices and pruning keeps them while the node exists.
  The manifest contains the node and its name. The destination path, handle and any write token
  stay out of the manifest. The host records a destination only from its own file or folder dialog. The
  user's Save As copies bindings to the new owner. Opening a document prunes bindings for nodes
  absent from that document. Deleting a node and then undoing within the session keeps its binding,
  even across a Save. Another owner of the same document id can offer a binding by name and
  **Use it here** adopts that one binding. **Forget the file** and **Forget the folder** remove their respective choices.
- **An Input made a secret** (*Make this a secret…*, `make-secret.ts`): every Input of the document that
  reads its source becomes a Secret in its place, with its wires and as text or hex. The undo and redo steps go, as
  any could hold the value, and so does what was last copied from it. `leaveNothingOld` does the rest (above,
  "Compaction"). The value is then in the page's secrets alone, or on this device when the user keeps it there. On the web, and wherever
  this device can't keep it, the dialog offers the document instead, once the Input is a secret. Keeping it on this device is
  done first: the document is changed only once the value is kept, and only if the Input still has it then.
  On the web the working copy has the value until the next Save.
  Older copies of the file have it still, as has the clipboard when it was copied.
- **A document's `.env` file** is in the same map under `secrets:file`, no node's key. The value is the
  file's full path, and nothing that was read in it. VS Code has it in a file of its own
  ([VSCODE.md](VSCODE.md#secrets)). On the web it's the browser's handle, where the browser has handles that last.
  - The host records it from its own dialog alone, reads the file for the page, and gives it for no other owner: a copy
    of the document or another document of its id starts without one, and isn't offered it.
  - Save As copies it. Opening keeps it while the document has a Secret, else it's pruned. _Don't use the .env file_
    removes it.
  - The path is in this file only: not in the manifest, the working copy, the session, a Report, a picture or a log.
- **The secrets kept in the document** are encrypted with a password of the user's
  ([the format](../formats/DOCUMENT_SECRETS.md)). Whoever has the file can try passwords on it for as long as they like, so
  the password alone protects them; its key takes 64 MiB and a while each time. An older copy of the file still opens with the password it had.
  - The page has the values once the password was given, and writes the block before each write of a manifest
    (`features/secrets/in-document.ts`). It has the values of the Secrets there are, so a deleted Secret's is left out,
    and comes back with an undo. While it's locked the block is written as it is.
  - Keeping one, taking one out and another password mark the document as changed and are no steps of undo.
  - The session, the undo steps and the working copy's own fields have nothing of it but the block.
- **The secrets on this device that a document may use** (desktop, and VS Code in its own file) are in the same map under `secrets:device`:
  the secrets' ids, separated by spaces, and neither a name nor a value. The secrets themselves are in a file for all
  documents ([HOST.md](HOST.md#secrets-on-this-device)).
  - An id gets in only when the user allows that secret for this document; for a copy of the document, or another one of its
    id, they are asked again.
  - Save As copies them. An open drops those whose names the document has no more.
  - The list is never offered, adopted or read as a file.
- **The per-device map** also holds a sheet's **monitor sidebar pins** under
  `pins:<sheet id>`. The value is the pinned monitors' ids in tab order separated by single spaces
  (ids of letters, digits, `.`, `_` and `-`; no node id has a colon, so the keys never meet).
  The sidebar's own window (every host's but VS Code's) has pins of its own, keyed
  `window-pins:<sheet id>` in the same map and under the same rules. They are those of all its panes, one
  pane after another; which pane each is in is kept in the settings
  ([other persisted data](../formats/OTHER_PERSISTED_DATA.md#panes-of-pinned-monitors-tool-words-panes-and-tool-bitsmixer-panes)).
  A pinned Report whose tab has a mode is `<id>..edit`, `<id>..split` or `<id>..preview` there:
  an id's letters, so no host reads it differently (the bare id when that would pass 64).
  The tab a locked sidebar or window holds has `..lock` last: `<id>..lock`, or with a mode
  `<id>..<mode>..lock`. A host takes ids of at most 64 characters: past that the mode is left out
  first, then the lock. Nothing else is kept for a lock, so it lives and goes with its pin. A window with
  panes has one for each locked pane; a version without panes reads the first.
  Each host keeps it where it kept the destinations: the desktop in
  `<app data>/BinEye/bitsmixer/save-destinations.json`, VS Code in the extension's global storage,
  the web in IndexedDB beside its file handles
  (`src-shared/typescript/tools/bitsmixer/links/save-bindings.ts`, the hosts' `Links.cpp`,
  `save-destinations.ts`, `web-storage.ts`).
  - **Save As** copies every entry, pins included, to the new owner. The pins, the `.env` file and the allowed
    secrets of a file that it replaces go.
  - **Opening** prunes destinations of nodes the document lacks and, given each sheet's monitors,
    pins of sheets it lacks and pinned ids that aren't a sidebar monitor on their sheet (Save to
    file never is; an id's forms with a mode or a lock count as it). An emptied entry goes.
  - A pins entry is never offered or adopted as a destination. Only a document with a file has
    pins on the device; an Untitled document's are the session's until its first save writes them.
  - The manifest holds none of it: pins are a reader's state on one device, not the document's.

- **Approvals are the app's own**, never the sheet's: `<app data>/BinEye/bitsmixer/approvals.json`,
  `{ "<owner>": [<link's path>, …] }`, paths compared case-insensitively on Windows.
  - **The owner is the document's id and the real path of its file** (`"<doc id> <path>"`). A
    document with no file yet owns them through its working copy's path. The id alone is in the
    file, so keying by it let any copy of a sheet reuse the original's approvals.
  - **The desktop's working copies have the same owner**: the id and the file's real
    path name each one, so a copy of a sheet never opens, writes or deletes the original's
    ("The working copy", above).
  - The host takes the document's file from the page (`docPath`) only when the user chose it: an
    open or save dialog, the command line, the Finder, or the session's note. It finds the real
    path itself.
  - A link the user makes (a pick, *Locate…*, *Link to a file instead*) is approved as it's made,
    its real path too; so the user's own sheets never ask. So is a file the user
    picks to embed (a File node's file within the automatic embedding setting or an Input's
    *Load file…*). Its `origin` is read
    again by *Update from the file* and shown by *Show in folder* without asking.
  - **An embedded source's `origin`** is read and shown under the same rule: a path
    not approved for the document asks with *Allow* first, and that one approval covers reading
    it and *Show in folder*.
  - **The user's own Save As** (and the first Save of an Untitled document) copies the document's
    approvals to the new file (`approvalsCopy`, whose target must be the save dialog's). An Open
    never does. So a sheet moved, copied or renamed asks again, once, for each link, a sheet moved
    with its data folder too.
  - Entries keyed by the id alone are ignored.
  - The key rule's tests: `bm-links-tests` (`src-bin/bitsmixer/tests/links_tests.cpp`, built with
    `--target bm-links-tests`, never shipped).
- **A sheet from elsewhere** (hand-edited, another machine's): its links aren't approved, so each is
  `awaiting-approval` and **nothing is read or stat'ed**; one line on the sheet, not a modal.
  Proven: a link to a nonexistent path stayed `awaiting-approval` (a stat would have
  said `missing`); a file held open exclusively by another process stayed `awaiting-approval`, and
  became `blocked` (locked) at once after *Allow*.
- **Paths** (`Links.cpp`): normalized lexically, then checked before anything touches them: device
  names (`CON`, `NUL`, `COM1`…), `\\.\` and `\\?\GLOBALROOT` (any `\\?\` but `\\?\X:\` and
  `\\?\UNC\`), alternate data streams, and `/proc`, `/sys`, `/dev` are refused (`unsupported-here`,
  no *Allow*); a link whose own path is refused is never offered through the same-name fallback.
  After approval the real path counts (`GetFinalPathNameByHandle`, `realpath`): a link whose real
  path differs (a symlink or junction pointing out) asks again, naming it. The host opens the file
  read-only, a regular file only, and gives the engine a handle.
- **Network paths always ask:** UNC paths and drives `GetDriveType` calls remote are approved for the
  session only, never kept; nothing touches them before the user agrees (Windows would send the
  user's NTLM credentials on a mere open). A real path on a share is one too, whatever the way to it:
  a mapped drive's file is allowed by its drive and by its share's name (`onShare`), and no other
  file there. Network mounts on macOS and Linux aren't told apart.
- **Hostile containers** are bounded (above); a manifest is parsed only after its size and depth
  are checked, and with its schema.
- **VS Code** (VSCODE.md "Links"): the same rules in the extension host, in TypeScript
  (`src-shared/typescript/tools/bitsmixer/links/rules.ts`, Links.cpp ported, its tests mirroring
  `bm-links-tests`); approvals in the extension's global storage, keyed by the document's id and its
  file's real path (an untitled sheet's: its URI), copied by Save As, never by an Open. **Restricted
  Mode** (7.1 layer 2's other case): every link is `awaiting-approval` whatever the approvals say,
  nothing is touched, *Allow* is disabled with the reason; trusting the workspace lifts it at once.
  VS Code itself refuses UNC hosts its setting `security.allowedUNCHosts` doesn't list (`blocked`).
- Not built: the Mark of the Web (layer 2: a downloaded sheet asks for every link), *Embed all*'s
  list of paths outside the folder.

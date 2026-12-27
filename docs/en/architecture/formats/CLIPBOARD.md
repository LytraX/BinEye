# Copied nodes

What BitsMixer puts on the clipboard for copied and cut nodes, so that they can be pasted in another
sheet, document or window, and in a web page beside the desktop app. What a copy takes along and what a
paste makes of it: [Copied nodes](../bitsmixer/UI.md#copied-nodes).

## On the clipboard

| Type | Holds |
| --- | --- |
| `text/html` | `<span data-bineye-nodes="…"></span>`: the text below, in an attribute. An empty element, so a program that takes HTML shows nothing |
| `application/x-bineye-nodes` | `1`. The browser keeps it among its own formats, so its name tells the desktop's host that the HTML is nodes ([Paste](../HOST.md#paste)) |

There is no plain text: a field or a text editor pastes nothing.

The text is in the HTML because WebKit gives a type of the page's own only to pages of the same address, and
each window of the desktop app has an address of its own (a random port). An attribute comes whole through
WebKitGTK and Chrome, where the HTML of a page is cleaned.

`node-canvas/canvas/copied-content.ts` writes and finds it, for any tool.

## The text

JSON, in ASCII alone (other letters as `\u…`), written and read by `format/bitsmixer/copied-nodes.ts`:

```json
{
  "version": 1,
  "id": "7a4d6332-…",
  "size": 5120,
  "document": { "format": "bineye", "tool": "bitsmixer", "sheets": [], "sources": [], "chains": [] },
  "entries": { "data/….bin": "…" }
}
```

| Field | Is |
| --- | --- |
| `version` | The format's version. One more when an older BinEye would paste something else than what was copied |
| `id` | This copy's own, a random UUID |
| `size` | The bytes of all values kept in the document, one that several nodes share once |
| `unreadable` | `true` when `document` is `null` because a value can't be read. Absent otherwise |
| `document` | A manifest ([DOCUMENT.md](../bitsmixer/DOCUMENT.md)) of one sheet with the copied nodes, the wires between them, the frames, their sources, and the chains they use. `null` when only the window the nodes were copied in can paste them |
| `entries` | The bytes of the sources that are entries of the document, in base64, by the entries' names. They're the whole value: the edits in a source's `patch` are in them already, under an entry name of the source's own, as the copies of one value share its entry |

**`document` is `null`** when the values are together larger than *Embed added files up to*, and
for the moment in which the page still reads the bytes: a browser takes the clipboard's content only in the
copy's own event, so a second text with the bytes follows once they're read. When one of them can't be read
the second text says `unreadable` in their place, and the user is told that the nodes can only be pasted in
their own document.

## Reading

Anyone can put such a text on the clipboard, so it's read as strictly as a file from elsewhere: the
manifest by the document's own reader, with its limits, and

- a newer `version`, or a node or manifest from a newer BinEye that a file wouldn't open with, is said;
- a text that isn't whole, no sheet or more than one, no nodes, a source without its entry, and entries whose length
  isn't their source's are *damaged*;
- a chain is taken when its hash is right, as in a file;
- a link has no approval: the document it's pasted in looks for the file by its own rules.

Nothing is added unless all of it can be. The window that made the copy knows its own text again, and takes from
its memory what the text can't carry: values of any size, and a browser's permission for a linked file.

# The MCP server

An agent uses BinEye through an MCP server: it finds ops, reads their pages and the guides,
describes and runs the user's documents, and makes and edits them. The server speaks the Model
Context Protocol over stdin and stdout. Two programs run it:

- **`BinEye --mcp`**, the desktop app's own: everything below, and what is open in the app
  ([In the app](#in-the-app)). It works by the folders of Settings, Agents.
- **`bineye-cli mcp`**, for files on a machine without the app. It also takes folders by
  `--allow-read` and `--allow-write`.

Both run one script on one host (`src-shared/cpp/headless`), so a tool that works with files is the
same in both. The code is in `src-shared/typescript/mcp/` ([STRUCTURE.md](STRUCTURE.md#the-command-line-program-and-the-agents-server)).

## The two generations

The protocol has two generations, and a client speaks one of them. The server answers each in its
own, by what the client sends first:

- **The older one** (2025-11-25 and 2025-06-18, `LEGACY_VERSIONS` in `protocol.ts`). A connection
  begins with `initialize`; the version is agreed there, the client's own when the server speaks it
  and the latest otherwise, and it holds for the rest of the process. Before it, only `ping` is
  answered. A second `initialize` is an error (`-32600`): the lifecycle has one initialization.
  `ping` is answered at any time, also while a call is under way.
- **The current one** (2026-07-28, `MODERN_VERSION`). There is no handshake: each request carries
  its version and the client's capabilities in `_meta` (`io.modelcontextprotocol/protocolVersion`,
  `io.modelcontextprotocol/clientCapabilities`). A version the server doesn't speak is `-32022`, with
  the versions it does; a request without the capabilities is `-32602`. `server/discover` gives what
  `initialize` gave. Every result says `resultType: "complete"`, and the description and the tool
  list say how long a client may keep them (`ttlMs`).

The rules both share:

- Messages are JSON-RPC 2.0, one to a line. stdout carries the protocol's messages and nothing else;
  anything else goes to stderr.
- One call is served at a time. A message that comes while one is under way is heard at once
  (`McpServer.heard`): `notifications/cancelled` for that call stops it, and nothing more is sent
  for it. A request waits its turn; cancelled while it waits, it is never run and never answered.
- A call has a deadline: the tool says how long (`seconds`), otherwise 60 seconds. Past it the call
  is answered with an error result that says so, and the server goes on.
- A tool's refusal or mistake is its result (`isError: true`, with `structuredContent.error`: the
  text key and the sentence), never a protocol error. Arguments that don't fit the tool's input
  schema are such a result too (`arguments.ts`).
- Nothing goes over a network, so every tool says `openWorldHint: false`. A tool that may write
  says `readOnlyHint: false`. The tools that change a document the user has (`edit_document`,
  `arrange_sheet`, `save_chain`) say `destructiveHint: true`: what they write replaces the file.
  `create_document` makes only a file that isn't there, and `run_document` replaces only a file this
  server made, so neither does.

The recorded sessions in `mcp/sessions/` are written from the two specifications, one for each
generation, and `sessions.test.ts` replays them against the server.

## Where it runs: the transport

`McpServer` knows no transport. Its host gives it two things (`transport.ts`): `McpTransport.send`,
which sends one message, and `McpClock.limit`, which sets the deadline of the call under way. The
host hands it each message with `receive`, one after the other, and those that come during a call
with `heard`.

`headless/mcp-stdio.ts` is the host over stdio, for both programs. The program reads stdin on a
thread of its own, so a message is heard while the engine works. When stdin ends, the server ends: at once if a call is under
way, which is stopped, and after the call when the engine isn't working on it. A deadline met while
the script itself computes stops the script; `stoppedServer` answers the call and serves again.

`BinEye --mcp` is told apart at the top of the app's `main`, before anything that writes to a log or
opens a window (`src-bin/agents/McpMain.cpp`), and reaches no other command of the command-line
program. It serves on a thread of its own, for the script's 64 MB stack.

## In the app

`BinEye --mcp` is a process that the agent's client starts, apart from the app's windows. It reaches
them by the entries of the BinEyes that run, and by their pipes or sockets
([HOST.md, Agents](HOST.md#agents)). The code is in `mcp/app/`: `session.ts` (the user's leave),
`tools.ts`, `document-tools.ts`, `recent-tools.ts` and `picture-tool.ts` (the tools), `live.ts` (a document open in a window), `messages.ts`
(what the server asks a window, and what its page answers).

**The switch.** *Let agents use BinEye*, in Settings, Agents, is off at first. While it's off the
server starts, lists its tools, and answers `find_ops`, `describe_op` and `read_guide`; every other
call gets the sentence that says where to turn it on (`mcp.app.off`). It's read at each call, so
nothing is restarted.

**The question.** Work on files needs none: the folders allow it. The first call that needs the app's
windows, or a document open in them, makes BinEye ask, in the window used last, whether the agent may:

| Answer | Counts for |
| --- | --- |
| *Allow once* | this server process, in every window, also those opened later |
| *Always allow* | every server of that name. The names are in Settings, Agents, where one can be removed |
| *Don't allow* | this server process: it isn't asked about again |
| none, the question closed | nothing: the next call asks anew |
| none within 55 seconds | the call says that BinEye waits for the user; the question stays, and its answer counts for the next call. It's under a minute because a client may give up on a call after one |

The name is what the client says of itself (`clientInfo` in `initialize`, or in a request's `_meta`
in the current generation). **It proves nothing:** any program of the user's can give any name, so
*Always allow* spares a question and keeps nobody out. What keeps others out is that only the same
user can open the pipe or the socket. The first name a process gives stays its name, bounded to 120
bytes, on one line, without characters that aren't seen.

**Connected.** From then on every window shows the agent, with *Stop* (HOST.md). *Stop* ends the
session in all windows, and the call under way; the server goes on running, and each later call says
that the user stopped it. A call that was ended, by *Stop* or by its time, says which file it had
written by then, and a document's new revision (`headless/written.ts`). A new server process is a new session.

**The tools** only this server has (`tools/index.ts` leaves them out of `bineye-cli`'s):

- `list_open` asks every window at once, each within a time of its own: one that doesn't answer, or
  speaks another version of the messages, has a line that says so, and the others are there. So has one
  that is still opening, beside the documents it has. A document on screen comes with all its sheets,
  one in the background with how many it has and the one shown; `document` gives all of any one's. A new document nobody touched isn't listed.
  A window keeps a document in each tool: `onScreen` is true for that of the tool it shows, also while
  Settings or Help is over it, and it comes first. A document's id is for one document in one window: a save keeps it, and it stops working when the
  document is closed or another takes its place.
- `open_app` starts BinEye when none runs, unless the user said no to this agent, and waits for its
  window; otherwise it brings the window
  used last to the front. The BinEye it starts isn't the server's child, so it stays when a client
  ends the server with everything under it. With `document`, a file in an allowed folder opens there, or
  its window comes to the front where it is open already.
- `list_recent` gives the documents the user opened or saved last
  ([START_SCREEN.md, Recent documents](START_SCREEN.md#recent-documents)), from the page of the window
  used last: each by a random id, its name, its tool and when, `missing` where the file system has said
  so within half a second, and `open` with the id `list_open` gives. `open_recent` opens one as
  `open_app` does a file, in any folder: the user opened it before, and let the agent in. A save over it
  still asks the user. **Where a file is isn't in the replies of these two**, nor in their refusals, so what the app
  says of a file it can't open is left out too (`recent-tools.ts`). `list_open`, `describe_document` and
  `open_app` don't tell it of an open document either. `save_document`, and `close_document` with
  `changes: "save"`, do: the user agreed to the save, and the agent must be able to say where it went.
  `open_recent` opens only a file that the file system says is there, which it has 4 seconds for: the window
  reads it on its own thread, so one on a computer that doesn't answer would hold the window up.
  A switched-off list and an empty one are told apart.
- `show` brings a window to the front, by its id or a document's. `front` in the reply is what the
  system says after it was asked, since a system may refuse: the window then asks for attention, and
  the reply says what the user sees. With `sheet` or `nodes` it shows that place of a document: its sheet,
  the view moved and zoomed until the nodes are seen (`fitToNodes` of the canvas), and the nodes
  selected, which Words has no such thing for; `monitor` opens one in BitsMixer's sidebar.
- `create_document` without a path, `save_document`, `close_document` and `undo`:
  [below](#an-open-document).

**The file of a document that is open in the app** is as it was last saved. Without the user's leave
both servers read that, and say so beside it (`open`). They and the command line refuse to write over it
(`write.openInApp`), also with the switch off. It's looked at before a write and again just before
the file is exchanged. They know it by the marks in the entries
([HOST.md](HOST.md#a-running-bineyes-entry)), by whatever path leads to the file.

**Its texts.** A sentence that differs between the two servers has a twin: the app's server looks for
`mcp.app.cli.*`, then `mcp.cli.*`, then `cli.*` (`speakToAgents`, `headless/texts.ts`). The
`instructions` are put together for each server in `headless/mcp-stdio.ts`.

## An open document

Every tool that takes a `document` takes the id `list_open` gives, or the path of a document open in a
window once the user let the agent in. It works on what the window has then, with unsaved changes, and
needs no folder for it. One open in two windows isn't guessed: the reply gives both ids.

**The window gives a copy; the server does the work.** The page answers with the text that Save would
write (`document-copy.ts` in `src-app/features/agents/`), with what waits in its fields, and closes no
step of someone typing or dragging. The server runs it, describes it and edits it with the code it has
for files, in its own engine. So a run with other inputs never touches the user's document, and the page
has no second set of rules. The bytes of embedded files aren't in the copy: it says where each is (an
entry of a container the app has open, or a file), the host gives the paths of those files alone, and the
server's engine reads them in place. The copy has each entry's size and checksum from the file the window
has open, and the server takes no entry that differs. A save may exchange such a file meanwhile. The server
then sees that its reader is of another file, and asks for the copy again (`CopyOutdated`). When the file was
moved, deleted or replaced by another program, everything that needs no embedded bytes works on, and what
needs them says that the file isn't where BinEye opened it, and what helps.

**The revision** is the document's id and a number, which an agent only passes back. It changes with
every change but the view's: not with a pan, a zoom, a selection or a save. The server keeps the
contents of the last revisions it gave. One it doesn't keep is refused, for the agent to read again.

**An edit is one step of the user's undo**, named after the agent. The page puts the server's content in
the place of its own (`agent-content.ts`, `open-document-source.ts`): what is the same stays the object it is,
so nothing else runs again, and the sheet shown, the view, the selection, an open definition and
the focus stay. It does so only when the document is still at the revision the content was made from;
otherwise the server makes the edit again on the document as it is now.

**When the user changed the document since the agent read it**, the two are compared by parts: a sheet (its
name), a node, an input's value, a Check's rule, the wires of one input, a chain, a frame.

- The edit is made on the document as it is now. It is refused when a part it changes is one that somebody
  else changed, and the reply names those parts. Nothing is changed then.
- A node that was taken away counts as changed, and so do its wires.
- The edit is also made on what the agent read, and what it changes there counts too. So one that now
  does something else than the agent meant is refused as well.

**While the user is in the middle of something** (a button held, a drag, a field being typed in, a menu
or a dialog open) an edit waits up to 4 seconds, then says so and changes nothing. It never ends a
drag, closes a field or takes the focus. A field that only has the focus holds nothing up: it's a text the
user changed, and that isn't in the document yet, that does (`useUncommitted`). A field left as it was
opened writes nothing, so it never puts an old value over the agent's. A text the check refused stays
while the value it was typed over is the same.

**A call given up** (cancelled, out of time, or its server ended) while it waits for the user isn't made
later: the window hears of it (`off`), also between the parts of a close.

**Undo.** `undo` takes back the last step, only where this server's process made it. After a step of the
user's it is refused. It leaves the sheet shown, the view, the selection and refused texts as an edit does;
only the user's own undo goes to where the step was.

**New, opened, saved, closed.**

- A document comes into a window whose tool has none, else into a window of its own, started for
  it. Nothing of the user's is replaced. Such a window starts without the last session's documents (`--fresh`,
  [HOST.md](HOST.md#agents)).
- `save_document` is the app's Save. Over the document's own file BinEye asks the user, once for each
  document and agent, unless the agent made the file in this session. With `path` it's a new file in a folder the
  agent may write in.
- `save_document` and `open_app` take whole paths only (`mcp.path.relative`).
- `close_document` leaves a document with unsaved changes open until `changes` says what to do with them. It
  looks again once the window has left the tool: what the user did meanwhile keeps the document open.

**Stopped in the middle.** An edit, a save or a close is one message to the window, so it is made whole or not
at all. The reply says which when the window said so, also after *Stop*. When it didn't (it closed, or took too
long), the reply says that this isn't known and what to look at. A change that was made is always told, with
the revision that is known, also when the window is gone before it gave its new copy.

### A picture of a sheet

`export_sheet` gives a sheet of nodes as a picture, or writes it into a file. The window draws it with
the [Export menu's own code](node-canvas/README.md#export) (`open-picture.ts`), so the picture is what
the user's export would be. Only a document open in a window has one; a number sheet of Words, and a
sheet without nodes, don't.

**In the reply** it's a PNG made to fit: at most twice the sheet's size, with a longer side of 1,568
px, which clients scale larger pictures down to, and within a reply's [768 KiB of
pictures](#a-replys-size). `scale` says what came of it. Under 0.5 the reply adds that the nodes' text is too small to
read and that `nodes` pictures a part. On real sheets every value can be read at 0.53, and hex
digits can't be told apart at 0.38. `nodes` are drawn with the wires between them and no others.

**In a file** it's an SVG or a PNG by the file's ending, or by `format` where a folder is given. The
rules are those of `into` (`into-files.ts`): a folder the user allowed for writing, and no file
replaced but the server's own. The window gives the picture and the server writes it.

**A sheet that isn't shown** is shown for a moment, as its nodes are measured on the page. The user's
sheet comes back with its view, its selection and the definition open over it (`leaveForNow` in
`open-chain.ts`), and the document stays as saved as it was. The focus comes back too, with the caret or
the selection in a text, and so does what the nodes' texts and lists are scrolled to (`sheet-place.ts`).
It's back as soon as the sheet is measured: the picture is drawn from what was measured. A tool that isn't on the screen is drawn
under the page shown, unseen ([LOADING.md](LOADING.md#tools-kept-alive)), so
nothing covers Settings or Help. What the user does in that moment reaches nothing and ends the
picture: the reply says they are busy. An agent's change waits until their sheet is back. A document
opened in that moment stays as it is, and ends the picture too.

- Like an edit, it waits for a user in the middle of something.
- It's refused as busy while the user's window is in front with the focus in a field that is there only while
  they edit it (`data-while-editing`): the field would be gone. The same goes for the hex editor of an
  Input (`data-own-caret`), whose caret the page doesn't know, when another sheet is asked for. With another
  program in front the picture is given, and that caret goes to the start.
- It waits up to 10 seconds for the sheet's results, then says that not all were there.
- BitsMixer runs the sheet shown alone. One with work under way, or with a run the user stopped, isn't left
  (`pictureHeld`): the work would be lost, or start again. Its own picture is given.
- A window behind others draws as ever. A minimized one draws no frames, so the nodes are
  measured at once (`measureAll`); the system slows its timers, and the picture takes some seconds. The window
  stays minimized.

A picture shows what the sheet does, also a key or a password in an input: the tool's description says so.

**Secrets aren't in it,** and neither is any node made with one, however many wires later: `leftOut` counts them, and the
reply says so. Covering their values isn't enough. A result, a failure or a node that is taller already answers a
question, and an agent could wire a Check to each letter of a secret and read them all from one picture. For the same
reason the window doesn't give these nodes' drawn sizes, so `arrange_sheet` takes the usual ones.

## Adding a tool

1. Write it in a file of `mcp/tools/`, as an `McpTool` (`tool.ts`): its name, its title and
   description as text keys (`src-shared/typescript/i18n/languages/en/mcp.ts`), its input and output schemas, and
   `call`. A schema's descriptions are texts too: the schemas are built when the tools are listed.
2. Say whether it writes (`readOnly`), and how long a call may take if its arguments say so
   (`seconds`).
3. A file it opens is let go when the call ends: give the release to `call.onEnd`. A document is
   opened through `mcp/documents.ts`, which keeps a few between calls.
4. A refusal is a `ToolRefusal` with a key and a sentence the agent can pass on as it is; a mistake
   the command line would print as usage is a `UsageError`. Name inputs, outputs and sheets as the
   tools take them, not as the command line does: the server calls `speakToAgents` (`texts.ts`), and
   from then on a `cli.*` text that has an `mcp.cli.*` twin says it in the tools' words
   ([In the app](#in-the-app), "Its texts").
   `mcp/words.test.ts` lists every text a reply can carry and fails on a command-line option in one
   (`--in`, `--out`, `--given`, `--format`).
5. Add it to `MCP_TOOLS` (`tools/index.ts`), in the order the list gives it, and to the recorded
   sessions.

## A reply's size

A client takes a tool's reply into the agent's context, and may cap it: one widely used client at
about 25,000 tokens, past which it saves the reply to a file the agent must read again. So every
reply stays within a budget (`mcp/replies.ts`), and `describe_document` and `run_document` take
`sheets` and `node` to ask for less:

- **The budget is in characters**, not tokens: the server has no tokenizer, and a client's is its
  own. `REPLY_BUDGET` is 30,000 characters of `structuredContent`; the text block repeats it as
  JSON, so a reply is about 60,000 characters, which even hex, the densest a value comes in, keeps
  near 20,000 tokens.
- **A long value comes as a summary.** Bytes over 2 KiB give their size, their type (`media`), the
  first 64 bytes in hex, their SHA-256, and `more`, a sentence that says how to read the rest with
  `read_value`. A text over 4,096 characters gives its first 1,024 and its length. Every other kind
  of result has a summary too: a record or a list its start, an Entropy view its block count, size,
  least, greatest and mean and its first blocks, a byte Diff its counts and first ranges, a line
  Diff the start of its patch, a Check its row counts and its failed rows first, a Report the start
  of its page. `preview` (16 to 12,288) sets how much is given whole and how much of the start. A
  value is never cut in the middle of a character, and never left half in a list. Bytes whose type
  is text (an SVG, JSON, XML, plain text) and that are valid UTF-8 come as text, whole within those
  4,096 characters, and never with a note that only their start is given.
- **The hash is the engine's own.** While the engine still has a sheet's values, the server adds an
  SHA-2 node (`hash.sha2.digest`, native or WebAssembly as the engine is) on the port of each value
  the reply will give in part, reads its 32 bytes and takes the node away. It does this once for
  each port, and never for a value written into a file. It counts the reply as it goes, as the
  reply itself is counted or less, and hashes no value past what the reply holds: those are left
  out, so their hash would go unused. Counting less, it may hash a value that is then left out, but
  a value given in part always has its hash. The script's own SHA-256 runs at under
  1 MB/s, far too slow for a value of tens of megabytes within a call's minute.
- **A value that doesn't fit is left out, and the next is tried** (`Room`): a large result never
  takes the smaller ones after it with it. The reply says what it left out in `left`: how many of
  each list, as many of their ids and sheets as the room left holds (the note is counted in the
  budget), and a sentence saying how to ask for them (`sheets`, `node`, or `read_value`). A result
  that failed gives its place and its error (its key, its sentence up to 300 characters, and its
  values where they are as short) and no value, and is counted like any other: where the room is
  gone, it is left out with the rest. Results that failed with the same sentence, those after one
  node that failed, are one error: the later ones say `same_as` the first. Results that failed on
  different nodes stay apart, since the sentence names the node.
- **What a reply has said once isn't said again.** An input, an output, a Check or a saved input gives
  its sheet's name, and the sheet's id only where two sheets have that name, since `sheets` has the ids. What to
  call it (`use`) comes only where it isn't its name alone.
- **`describe_document` gives the whole document's overview first**: each sheet's id, name and how
  many nodes, inputs and outputs it has, then the Checks, then the inputs and outputs, then, with
  `full`, each sheet's nodes and wires, then the chains, as room allows. A sheet whose graph doesn't
  fit is named in `left` (`graphs`), with how to ask for it alone. A sheet with frames says how many
  (`frameCount`), and with `full` lists them (`frames`), each with the nodes in it. A node has its place and its size
  as it will be drawn, a Check its `rules`, and a chain's node the `chain` it uses: what the chain
  holds (its ports, the parameters it shows, its nodes and wires) comes once in `chains`, not at
  every node that uses it. The values its Inputs keep aren't given.
- **The document's variables** are in `variables`, with the first part: each group's names, its environments and which one is picked; with
  `values` also the texts, as far as room allows, a long one cut. A node that shows a group names it. They are the user's: `add_node` and
  `set_value` refuse them in a sentence, and no edit picks an environment.
  `run_document` and `read_value` take `environments`, for that call alone.
- **A value that is damaged in the document's file** is given as any other, and said beside it in
  `warnings`, each with its node, `key` and `text`, in the reply of `describe_document`,
  `run_document` and `read_value`. The last two name only the values that what they give comes from.
  The field is there only when it has something. A reply without it says that no damage was found in
  the values it's about, not that there is none: a linked file isn't checked, an edited value isn't
  the one that was stored, and one that can't be checked (such as an entry that another program
  compressed) isn't named. `save_chain` refuses a damaged value.
- **What a value left out** is in `warnings` too, in `run_document` and `read_value`, and on the
  command line's error output, in the node's own words (`SheetRun.lacksOf`): the items that *Items that
  don't fit: Skip* left out, the frames after a file's damage in *All frames*, and what a Decode image kept of a
  damaged file. `ok` and the exit code don't change. An output that no list can hold, on a node run
  per item, has an error of its own (`tools.bitsmixer.list.noList`), not a missing input's.
- **A node or output that isn't there** is refused with the nearest nodes of the sheet it names, by
  their ids, names and titles (`sheet/id (name)`); where the sheet isn't there either, with the
  document's sheets.
- **One sheet too large for a reply comes in parts.** `describe_document` with `full` and one sheet
  gives, in this order, the sheet's inputs, outputs, checks and results not run, then its nodes, then
  those of the chains it uses, each node with the wires into it: from `from` (0 at first), as many
  as fit. `part` says where the part begins and how many entries the sheet has; `left.from` says
  where the next part begins. The parts together have each entry and wire once, so the lists come first and the nodes after them,
  however long the lists are. `node` goes through the same budget: a long parameter by its start,
  then its wires and ways up as they fit, and for a chain's node what the chain holds, in parts by
  `from` too.
- **A value is given once.** A result that is the same value as one the reply has given earlier in
  it says `same_as` with that one's id instead. Two results are the same when what the reply would
  give for them is the same: a Text view of a port and the port itself, given as the same text,
  are one value, and two Text views whose encodings give different texts are two; two Image views
  of one port are one. A value given in part is compared by its hash, or, where it
  has none, by the port it was read from. A pointer only ever names a value given before it: where
  that one was left out, the next copy is given in its place. A value under 64 bytes is given each
  time: the pointer would be no shorter.
- **`read_value` reads in pieces** of at most 12 KiB, a result of any kind and an input's saved value:
  its reply says `length` and, while there is more, how to ask for the next piece. A list is read as
  its items (`items`, each as `run_document` gives it), counted by item: `size` is how many there
  are, `offset` and `length` are in items, and an item over 12 KiB comes as its start, its size and
  `cut`. A number, a bool and a record come as `run_document` gives them, read as that text: only
  bytes and text are read by their bytes, since a number's, a record's or a list's are the engine's
  own way of keeping them. An `image` has no text: its reply is `picture`, as in a run. An input saved as
  text gives that text, as `describe_document` shows it, counted in its characters; bytes whose type
  is text come as text unless `as` asks for hex. An Entropy view, a Diff, a Check and a Report are
  read as the JSON (or the Markdown) of their result. A piece of text ends on a whole character, so
  the pieces join back to the text: in UTF-8 before a character's first byte, in UTF-16 (either byte
  order) on a two-byte unit counted from the value's start and before a high surrogate. An odd
  `offset` in UTF-16 starts a unit earlier, and the reply's `offset` says so.
- **A picture** goes as the protocol's image content (`type: "image"`, `data` in base64,
  `mimeType`) when `run_document` is called with `images: true`: an Image view's result, or a byte
  result that is PNG, JPEG, GIF or WebP. Both generations define it the same way ("Tools › Data
  Types › Tool Result › Image Content" in 2025-11-25 and in 2026-07-28), with no limit of size or
  type. A picture is counted beside the budget, not in it: a client hands image content to the model
  as a picture, scaled down to the model's own limit, and the model counts it by its pixels (a block
  of 28 by 28 pixels is a token, so even a large picture costs at most a few thousand tokens), not by
  its base64. A client that saves a long reply to a file does so only for one with no image
  content, and keeps a picture inline. A reply carries at most 768 KiB of pictures, counted after
  `same_as`; one past that is left out with a sentence that says so. What a result says of its
  picture (`image`: its type and where it is in the content, or why it isn't) is counted in the
  budget with the result. An SVG is text, and comes as text, with `image.left` saying why: the
  server has no renderer. `export_sheet` pictures a sheet with nodes that show one.
- **An `image` value** (Make image's result) comes as `picture`: its `width`, `height`, pixel `format`
  and `alpha`, and `leftOver` when bytes were left over. Its pixels are never printed. With
  `images: true` it's also given as a picture, the PNG that Encode image writes, within the same 768
  KiB, and `into` writes that PNG into the file.

A value's type comes from what BinEye already detects: the Image view's signatures
(`image-model.ts`, `detectImageType`), then the engine's format detection, the same as the Detect
format op's (`analyse.format.detect`), which each read of a value carries; `mcp/media.ts` maps
both to a media type and an extension. `run_document` with a folder as `into` names each file after
its result with that extension (`save-name.ts`, as the app's Save does), and says the name. It
passes over a name the call has used, a file the call reads, or a file this server didn't make in
its session for the next (`-2`), and gives a name Windows keeps for a device (`CON`, `nul`) an
underscore. A file `into` names that is there already, and that this server didn't make in its
session, is never replaced: that result gives an error (`mcp.write.exists`) that says to name
another file or give a folder, and the call's other results come as usual. No argument replaces it.

## Editing a document

Four tools change documents: `create_document` makes an empty one, `edit_document` makes a list of
edits, `arrange_sheet` lays a sheet out, and `save_chain` puts nodes into a chain of the document.
They make each change with the rules the canvas uses, from the same code:

- BitsMixer's edits are `tools/bitsmixer/edit/document-edits.ts` (`editDocument`, then one function
  for each edit, then `editedManifest`). Its rules are the ones the sheet's store calls: a wire's
  types and loops (`edit/wires.ts`, `canWire`), names (`utils/names.ts`), Repeat and bypass,
  converters, a Check's rows. A wire between two types gets the converter the canvas would put in,
  as the setting's default asks (on), and the reply says which. A refusal is an `EditRefusal` with
  the reason; `mcp/bitsmixer-edits.ts` says it in the words the canvas's drop hint and the name
  editor use (`edit/wire-words.ts`). A model test (`stores/document-edits-model.test.ts`) makes the
  same random edits through these functions and through the stores, and compares the documents. Both
  sides share the rules, so it holds what is around them (the ids, the order, the sources dropped);
  the rules' own answers are in `edit/document-edits.test.ts` and the stores' tests.
- Words' edits are `tools/words/edit/` (a number sheet's value and width, the document's sheets)
  and the calculator's own model (`NODE_MODELS`, `edit/calculator-sheet.ts`), with the wire's rule from
  `tools/words/edit/wire-rules.ts`. The types `add_node` takes are the ids of the documentation's pages, such as
  `operation.truncate` or `number.link` (`tools/words/node-types/type-ids.ts`), which `find_ops` gives. Every
  setting a node's controls have is in one table (`tools/words/edit/node-settings.ts`): its id, its value,
  what it takes, and how the store sets it. `set_param`, `add_node`'s `params`, `describe_document`
  and the node's page all read that table. A list, such as a Bit Range Selector's ranges, is given
  whole. A value the control wouldn't take is refused with what it takes, and so is one that a wire
  decides. Ports that a setting takes away lose their wires, and `unwired` names them. A test goes
  through every type and every setting, so a new one without an entry fails there
  (`mcp/words-settings.test.ts`).
- `mcp/bitsmixer-edits.ts` and `mcp/words-edits.ts` read the list. Each edit has the fields it
  takes (`BM_FIELDS`, `WORDS_FIELDS`), and one it doesn't take is refused, not passed over. So is one
  inside a field that is an object: `at` (a place, `x` and `y` alone), a Check's `rule` and each part
  of it (`strayIn` in `check-rules.ts`), and a bytes parameter's `{"hex"}`. A node is
  named by its name, its id, `SHEET/NODE`, or the `as` an earlier edit gave it; a port by
  `NODE.PORT`, or the node alone.
- The edits are made all or none: the first that can't be made is refused with its place in the
  list and why, and nothing is written. A node added without a place goes beside what feeds it or
  what it feeds (`domain/arrange.ts`, `placeNear`), where nothing else is, and where its
  wires pass behind no node and none passes behind it, if such a place is near; nothing else moves. It
  goes into no frame of the sheet, except one that the call puts around it.
- `add_node` takes a `width` and a `height`, and `resize_node` changes them, each on its own too, for
  the nodes the canvas lets a user resize (`leastSizeOf` in `edit/node-sizes.ts`). Under the least the
  canvas goes to is refused with that least, and so is a size for a node that has none. `height` is the
  one the document keeps, the content's without the header; `describe_document` gives the whole node's.
  An Input's is its field's exact height, as a drag of its corner gives (`exactHeights`, DOCUMENT.md);
  a `width` alone leaves the height to the value.
- A sheet no edit touched is written as the file had it, byte for byte (`manifestText` in
  `tools/edits.ts`): the manifest's reader puts keys in its own order, and an edit of one sheet
  doesn't rewrite the others. The container's other entries are copied (`docCompact`), and those
  no source of the manifest names are left out, as the app's Save leaves them out
  (`unreferencedEntries`, `format/bitsmixer/entries.ts`): an Input's old bytes don't stay in the file
  when it gets a short value.
- A parameter takes what its control gives (`edit/param-value.ts`): one of its options, a number in
  its range, whole bytes of hex. A value the control stores and the op then refuses, such as a key of
  a wrong length, is stored here too, and comes back as that node's error. A Number input takes what
  its field does, and Repeat what its popover offers for the node (`repeatProblem`).
- `set_value` writes as the Input's editor does: text in the encoding the Input has, with its Enter
  setting and the file it was loaded from kept. The value stays in the manifest, so it is at most
  4 KiB (`INLINE_MAX_BYTES`); a longer one is given to `run_document` as an input.
- A Secret is added by its name and `form`. Its value can't be set: `set_value` says that only the
  user can type it, and `run_document` doesn't have it among the inputs. Whatever an agent runs, runs
  in the server's own engine on a copy, so a Secret has no value there, also when the user typed one
  in the window.
- A Check's rule has one form, the document's, which `describe_document` gives too, so a rule read
  can be given back (it gets an id of its own). The description of `edits` and each refusal of a rule
  have one whole example, made from one constant (`mcp/check-rules.ts`), and a refusal names the
  field that is wrong with what it may be: the format's list, or the part of it that the type of
  what is wired into the rule's input has. A test makes a rule of every example the texts give.
- `arrange_sheet` and `save_chain` find their nodes as the edits do, `SHEET/NODE` included
  (`nodesOfSheet`). The sheet may be left out when the nodes say it, and nodes of two sheets are
  refused.
- Nothing an edit adds is called by a number the agent chose: an edit without an `as` is called by
  its place in the list, so an `as` of digits is refused, and so is one used twice.

**The reply** of `edit_document` gives the ids of what was added, the converters, and `errors`, each
with the `node` that has it: first what can be told without a run (an input that nothing reaches, an
op this build doesn't have), then what a run of the edited sheets fails with. The run comes after the
document is written and has 10 seconds of its own (`RUN_SECONDS`); past them its waits end
(`setDeadline` with `waitsOnly`), and `notRun` says that `run_document` finds the rest. Even a large
sheet mostly runs in under a second, and its values are in the engine's cache for the next call.
A palette or a delay that a sound picture doesn't have (`DECODE_LACKS`) isn't one of them.
In Words, `errors` names each node of an edited calculator that has no value because of what is wired
to it or set on it, with the app's words for it (`mcp/words-errors.ts`). A node that only waits for
another isn't named. `places` has the place and the size of each node added. On an open document
the reply also says `unsaved`, and which sheet is `shown`.
`over` names the nodes the call added or moved that now lie over others, by the sizes they will be
drawn at ("Layout", below), or as the window draws them: a note, since BinEye lets
nodes lie over each other. `framesOver` names each frame the call put around nodes that lies over others
too. `behind` is the same for
wires: each one the call made, or of a node it added, moved or resized, with the nodes it passes behind and
isn't wired to, and any other wire that one of those nodes now covers. The lists share one reply's budget, the ids before the errors, and `left` counts what had no room.

**The edits.** BitsMixer: `add_node`, `remove_node`, `move_node`, `resize_node`, `name_node`, `set_param`,
`set_value` (an Input's text, hex or number), `connect`, `disconnect`, `repeat` (with its popover's
`until`, `max`, `maxSize`, `pass` and `text`), `bypass`,
`report_text`, `template_text`, `add_check_rule`, `remove_check_rule`, `add_sheet`,
`rename_sheet`, `remove_sheet`, `remove_chain`, and the frames' three below. Words: `add_sheet`, `rename_sheet`, `remove_sheet`, `set_number`
and `set_width` for a number sheet, and a calculator's `add_node`, `remove_node`, `move_node`,
`name_node`, `set_param`, `set_value` (a Number's, a Switch's), `set_sign`, `connect`, `disconnect`, and the
frames'. What they leave to the app:

- A name is an Input's or a view's, as on the canvas; an op isn't named. A sheet's new name can't be
  another sheet's.
- `set_sign` does what the sign chip does: a Number or a Number monitor reads the same bits as signed or
  not. A linked Number sets its sheet's sign. `describe_document` gives `signed` for each of them and beside a
  saved value, and a run gives a monitor's number by the sign it shows. `set_param` with `signed`
  does the same.
- `add_frame`, `set_frame` and `remove_frame` (`mcp/frame-edits.ts`, the same for both tools) are the titled
  frames around nodes. One is given its place, or `nodes` to go around. Around nodes it's placed once the
  call's edits are made, so nodes added in the same call have their places by then. A frame is called by its
  `as`, its id, its title when no other has it, or `SHEET/FRAME`. None of the three moves a node. What a
  document would cut or take as something else is refused: a longer title, a colour that isn't one, a side
  under the least, a frame past the 500. The reply gives each new one's id and place in `frames`. A frame
  around a new one, or around one given `nodes`, grows where that one would cover its title or an edge
  ([Frames](node-canvas/README.md#frames)). `set_frame` with only a title or a colour leaves the place as it is.
- A File node keeps no file: `run_document` gives it one. In BitsMixer, parameters go to an op only.
- `save_chain` makes a chain of the document, the same one that *Collapse into a chain* makes of these nodes
  in a window, and refuses in the same words. The user's library is never written: the user adds
  the chain to it in the app. Which frames go along is told by the sizes the nodes are drawn with, where the
  document is open in a window. An Input's long value is read from the document (`Content.bytesOf`), from its
  file or from where the window has it, and only once nothing else stops the chain: one that is too long is
  refused by its size. A value that can't be read is refused with the name of its node, and nothing is
  written. That is an entry that is missing or damaged (its CRC fails), or a text in an encoding this build
  doesn't have.
- `remove_chain` takes a chain, by its name or its id, and every version of it out of the document.
  One that a node or another chain uses is refused with where, by the rule of the app's _Delete
  chain_ (`chainUses` in `chain-texts.ts`), and so is one the user has open by itself. What the
  edits before it in the call took away counts: a node and its chain go in one call.

**A wire's sides.** A port is at its node's side, an output at the right and an input at the left, and
most nodes have each port a second time at the bottom or the top
([UI.md, Twin sockets](bitsmixer/UI.md#twin-sockets)). `connect` takes `fromSide` (`right` or
`bottom`) and `toSide` (`left` or `top`), each on its own, and the same wire connected again moves
to the sides given. A side left out follows the places: from bottom to top where the receiver is
whole under the sender and begins no further right than the sender's right edge (`goesDown` in
`domain/wire-sides.ts`), else the usual ones. It is worked out once every node of the call has its
place, for the wires the call made and those of the nodes it added or moved; a wire of neither keeps
its sides. `arrange_sheet` does it for the wires of the nodes it places. A Reroute and a Tree record
have no second ports, so `bottom` and `top` are refused there. `describe_document` gives a wire
`fromSide: "bottom"` and `toSide: "top"`, and nothing for the usual sides.

**A file's revision.** `describe_document` and `run_document` give a document's revision: the SHA-256 of
its file's bytes, worked out by the engine's own digest (`mcp/revision.ts`). The tools that change a
document take the revision the agent read. They read the file again and compare its digest before
they change anything, and again just before the file is replaced; when it differs, nothing is
written and the reply says to read the document again (`mcp.revision.changed`). The reply gives the
new revision, so an agent can go on editing without reading again.

**Writing.** A document is written the way `run_document` writes a file (`mcp/document-writes.ts`):
into a temporary file beside it, named only at the end, in a folder the user allowed for writing.
A BitsMixer container is first made in a scratch file of the program's (`scratchFile`, deleted when
let go of) and copied (`writeOutputFile`). What is written is read back with the app's reader
first: a document BinEye couldn't open is never written (`mcp.edits.unreadable`).

**Layout.** The layout, the place of a node added, a wire's way and its sides are one code for both
tools (`domain/arrange.ts`, `domain/wire-paths.ts`, and `mcp/placing.ts` for the end of a call). It
knows a node by its size, where its ports are, the width of its title and whether it is a view, which
each tool gives as a `NodeDrawing` (BitsMixer's `edit/node-drawing.ts`, Words'
`tools/words/edit/node-drawing.ts`).

`arrange_sheet` places a sheet's nodes with the layout the documentation's drawings use
(`docs/drawing-layout.ts`, `layoutGraph`): columns by how far each node is from the inputs, views in
the last. A number sheet has no nodes, and is refused. A BitsMixer node's size is `edit/node-sizes.ts` (`estimatedSize`), the one the app places a node by
before it is drawn: an Input's field as high as its value takes, with the editor's own metrics
(`input-field-layout.ts`), an op and a chain from their rows (`edit/node-rows.ts`), which the spec
or the definition gives, so a new op needs nothing added. `scripts/e2e/measure-node-sizes.mjs`
measures every op and what the other kinds may hold in Chrome (`edit/measured-node-sizes.json`), and
`measured-node-sizes.test.ts` holds the sizes to it: no node drawn more than 8 px larger than its
estimate, nor more than 60 px smaller. Some nodes draw what no document says. A long text wired into
a text parameter makes its row up to two lines higher than the estimate. A Tree view has the line
that says a row can be pinned only while it has a value, and is given its room always. A linked File
says on the node why it isn't read, which isn't known before it is tried: it is given the room of those
words, so one that is read is drawn shorter, by more than 60 px where its name or path is long. Run
the script again when a node's drawing changes. With `nodes`, only those are laid out, by the wires
between them, on the free place nearest to where they were; the others stay. The wires of the nodes it
places get the sides their places ask for, and `behind` names those that still pass behind a node.
A frame is laid out as one node, its own nodes inside it by the wires between them. Once any node goes
elsewhere, each frame with a node that was laid out is fitted again around its own, so that one with
room to spare isn't over those put beside it; when all stay, so do the frames. Two frames that share only some of their nodes can't both be: the
smaller one is, and the other may lie over nodes that weren't in it. `framesOver` names it, with them.

A calculator's node has its size from its kind, its rows and the width of its value
(`tools/words/edit/node-sizes.ts`), and its ports' heights from `tools/words/edit/port-heights.ts`.
`scripts/e2e/measure-words-node-sizes.mjs` measures every type, with values of several widths and with
the settings that change its rows (`tools/words/edit/measured-node-sizes.json`), and
`mcp/words-layout.test.ts` holds both to it: no node drawn more than 2 px larger than its estimate nor
more than 40 px smaller, and no port more than 8 px from its place. A 1024-bit value is given
room for all its digits, so a small one is drawn up to 130 px lower.

Where a wire runs is worked out before it is drawn (`domain/wire-paths.ts`): the canvas's own curve
(`domain/wire-curve.ts`), from the ports' heights (BitsMixer's: `edit/port-places.ts`) and, for the second ports, the
canvas's own spread along the edge with the title's width estimated. A node counts as in the way from
16 px inside its edge, so a wire that only brushes one isn't named.

## The folder check

An agent reads and writes only in the folders the user allowed: those of Settings, Agents in the app,
and, for `bineye-cli`, those of `--allow-read` and `--allow-write`. `src-shared/cpp/headless/folders.*` checks each path where it really
leads before a byte of it is read or written:

- A path is resolved through its links, junctions, `subst` drives and mapped drives to the file it
  names, and compared with each allowed folder as the folder's volume compares names: without case
  where the volume ignores it (Windows asks the folder, macOS asks the volume), with case on Linux.
- A path given to a tool must be whole. The server has no folder of its own to start from, so a
  relative one is refused (`mcp.path.relative`). `--allow-read` and `--allow-write` resolve against
  the folder the program started in.
- BinEye's own data folder (`core/data_folder.h`, the one function both programs use) is never
  read or written, even inside an allowed folder. It is told by its identity (volume and file id on
  Windows, device and inode elsewhere), so a share, a mapped drive or a `subst` drive that reaches
  it is refused too, and so is a file with another name in it (a hard link). A share of this
  computer (`\\localhost\C$\…`) is refused with a sentence that gives the drive's path to allow
  instead.
- A file outside the folders is refused with the same sentence, byte for byte, whether it is there
  or not: the refusal names the folder from the path as it was given, never from where it leads,
  and a link that leads nowhere is taken as outside, as one whose target is there would be. When
  that folder lies in an allowed one, the sentence says so instead of asking to allow it: the path
  leads out of the folder through a link (`outsideAllowed`), or the allowed folder isn't there any
  more (`outsideGone`). Both are told from the path as given and the user's own list. A file or
  folder open whose place its volume can't tell (some virtual volumes) is refused as such
  (`outsideUnknown`), without naming a link.
- A file is written beside its name and named at the end (`output_file.cpp`). Its folder is checked
  through the handle it was opened by, again after the file is made in it and before it is named.
  The file is made and named relative to that handle, so a folder swapped for a link during the
  run takes nothing.
- On Windows, a file replaced while another program has it open is replaced if that program lets
  it be deleted and the volume can (NTFS, Windows 10 1809 and later); otherwise the refusal says
  it is in use (`locked`).
- A read-only file is never replaced, on any system: it is the user's mark (`readOnlyFile`). On
  Linux and macOS, where the folder's permission decides a rename, a file with no write permission
  for anyone is taken as marked so.
- On Windows, a name the system keeps for a device (`CON`, `PRN`, `AUX`, `NUL`, `COM1` to `COM9`,
  `LPT1` to `LPT9`, with any extension), one that ends in a dot or a space, or one with a colon
  (which names a stream of another file) is refused, for `run --out` too.
- The settings' file is read so that it never stands in the way of the app's write of it, and one that
  the app replaces at that moment is waited for, at most 200 ms (`running/settings.cpp`). One that
  can't be read leaves what the server read last, for the switch, the names and the folders; with
  nothing read yet, agents are off and no folder is allowed. A file that is gone, or that says
  something else, counts at the next call.
- The settings are read again at each call, and a document's linked files are checked again at each
  call: a folder the user added or removed counts at once.
- A kept document holds no file between calls: its own and its linked files are let go of at the
  end of each call, so the user can move or delete their folders, and opened again at the next.
  One that can't be let go of is closed, and the others still let go of theirs.
- A kept document is used again only while its file holds what was read. The file's stamp (size
  and time) spares opening one that changed, but an edit can keep both: at each call the manifest
  and each entry's name, size and CRC are compared with the first reading (a Words document's whole
  text), and on any difference the document is opened as new.

`scripts/cli/check-mcp.mjs` runs these cases against a built program, in a work folder of its own
with its own data folder: `node scripts/cli/check-mcp.mjs --program PATH --work FOLDER`, with
`--also FOLDER` for another volume to write on. With `--app PATH` too, a BinEye, the server it
checks is that one's `--mcp`. On Windows it also reaches the data folder through
`\\localhost`, `subst` and `net use`. `scripts/cli/check-writes.mjs` writes a result of each kind
into a file (bytes, text, a Check, a Diff's patch, a Report in Markdown and HTML) and compares it
with `--format raw`. `scripts/cli/check-images.mjs` runs an image: its text and JSON, its PNG in a file, which
it decodes, what's refused, and the exit codes.

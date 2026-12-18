# The MCP server

`bineye-cli mcp` lets an agent use BinEye: it finds ops, reads their pages and the guides, and
describes and runs the user's documents. It speaks the Model Context Protocol over stdin and stdout.
The code is in `src-shared/typescript/mcp/` and `src-cli/` ([STRUCTURE.md](STRUCTURE.md#src-cli));
what users read about it is in the command-line program's guide.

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
  says `readOnlyHint: false`; none says `destructiveHint`, because none replaces or removes a file
  the user didn't name with an option that allows it.

The recorded sessions in `mcp/sessions/` are written from the two specifications, one for each
generation, and `sessions.test.ts` replays them against the server.

## Where it runs: the transport

`McpServer` knows no transport. Its host gives it two things (`transport.ts`): `McpTransport.send`,
which sends one message, and `McpClock.limit`, which sets the deadline of the call under way. The
host hands it each message with `receive`, one after the other, and those that come during a call
with `heard`.

`headless/mcp-stdio.ts` is the host over stdio. The program reads stdin on a thread of its own, so a
message is heard while the engine works. When stdin ends, the server ends: at once if a call is under
way, which is stopped, and after the call when the engine isn't working on it. A deadline met while
the script itself computes stops the script; `stoppedServer` answers the call and serves again.

## Adding a tool

1. Write it in a file of `mcp/tools/`, as an `McpTool` (`tool.ts`): its name, its title and
   description as text keys (`src-app/i18n/languages/en/mcp.ts`), its input and output schemas, and
   `call`. A schema's descriptions are texts too: the schemas are built when the tools are listed.
2. Say whether it writes (`readOnly`), and how long a call may take if its arguments say so
   (`seconds`).
3. A file it opens is let go when the call ends: give the release to `call.onEnd`. A document is
   opened through `mcp/documents.ts`, which keeps a few between calls.
4. A refusal is a `ToolRefusal` with a key and a sentence the agent can pass on as it is; a mistake
   the command line would print as usage is a `UsageError`. Name inputs, outputs and sheets as the
   tools take them (`names.ts`, `nameAsArguments`), not as the command line does.
5. Add it to `MCP_TOOLS` (`tools/index.ts`), in the order the list gives it, and to the recorded
   sessions.

## The folder check

An agent reads and writes only in the folders the user allowed: those of Settings, Agents in the app,
and those of `--allow-read` and `--allow-write`. `src-cli/folders.*` checks each path where it really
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
`--also FOLDER` for another volume to write on. On Windows it also reaches the data folder through
`\\localhost`, `subst` and `net use`. `scripts/cli/check-writes.mjs` writes a result of each kind
into a file (bytes, text, a Check, a Diff's patch, a Report in Markdown and HTML) and compares it
with `--format raw`.

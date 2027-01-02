# The code's structure

Where code goes, in the TypeScript the app, the VS Code extension, the scripts and the tests share
(`src-shared/typescript`) and in the app (`src-app`).

## `src-shared/typescript`

```
src-shared/typescript/
  tools/
    words/            Words': BitInt and the word helpers (bitint.ts, words.ts), the document
                      loader, its sheets' and nodes' types (domain/), its VS Code protocol
                      (vscode/protocol.ts); node-values.ts (what every port of a calculator sheet
                      carries), node-titles.ts (a node's title)
      node-types/     the model of each kind of node, in a folder of its name: what it stores, its
                      ports, its values, when a port is invalid. models.ts lists them,
                      model-types.ts is their shape, type-ids.ts names them for an agent. How a
                      kind looks is the app's (calculator/node-types/<kind>/definition.ts)
      edit/           number-sheet.ts, sheets.ts and calculator-sheet.ts: a number sheet's, the
                      document's and a calculator sheet's edits, each a sheet in, a sheet out;
                      connection-helpers.ts and wire-rules.ts (which wire a port takes, which port
                      is invalid), node-settings.ts (each setting as an agent sets it),
                      node-sizes.ts, port-heights.ts and node-drawing.ts (a node before it is
                      drawn). The stores' actions and the MCP server call them
    bitsmixer/        BitsMixer's: the op spec and texts, values, the engine client, the web and
                      VS Code protocols, the engine's cache (web/), the self-test, records, links,
                      encodings, hex-layout.ts (a Hex view's rows)
      edit/           a sheet's edit rules, without a store: wires.ts (which wire a port takes,
                      canWire, a refusal's reason), wire-words.ts (a refusal in the drop hint's
                      words), sheet-edits.ts (connect, remove, name, bypass, Repeat, a Check's
                      rows: each a sheet in, a sheet out), new-node.ts, node-name.ts,
                      node-sizes.ts and node-rows.ts (a node's size before it is drawn),
                      bypass.ts, repeat.ts, converters.ts, template-edits.ts,
                      variables-edits.ts (the document's variables, and the sheets with them),
                      custom-alphabet.ts, collapse.ts, collapse-env.ts, chain-values.ts and
                      per-item.ts (nodes into a chain with their values; which of its inputs
                      take one item of a list),
                      chain-sheet.ts, chain-port-layout.ts, input-value.ts (an Input's value and
                      its source), manifest-glue.ts (a sheet of the store from and to the
                      manifest), sheet-names.ts. The stores' actions call them. document-edits.ts
                      edits a whole document with them, away from any store (the MCP server), and
                      arrange.ts lays a sheet out with domain/arrange.ts, which Words uses too.
                      MCP.md, "Editing a document"
  format/
    common/           what every document format uses: int-value.ts (readInt, maskInt,
                      intToHex), int-schema.ts (IntSchema, SafeIntSchema), detect.ts (which tool
                      a file is for)
    words/            Words' document format (*.words.bineye)
    bitsmixer/        BitsMixer's document format (*.bitsmixer.bineye)
    session/          the app's session (app-wide)
    vscode-view/      the VS Code view state (app-wide)
    __fixtures__/ __frozen__/ test-utils.ts    the formats' shared test data and the frozen v1
                      schema
  domain/             app-wide types: blocks.ts (widths, block types, bit operations), colors.ts,
                      tools.ts (the tools' identifiers and routes); a node graph's edges.ts,
                      junction-edges.ts, placement.ts (a free place near a point), and where a
                      wire runs: wire-curve.ts, wire-sides.ts and twin-places.ts, which the
                      canvas and the edits share; what a node declares: ports.ts, junction-ports.ts
                      and anchor-positioning.ts (its ports), node-models.ts (a kind's model)
  i18n/               every text, for the app, the program, the agents' server and the
                      documentation: languages/<language>/, keys.ts (the type of their keys),
                      options.ts (i18next's), init.ts (i18next without React). Only the texts of the
                      nodes' pages are the app's, whose lists they describe (docs-words.ts and
                      docs-bitsmixer.ts in src-app/i18n/languages/<language>/)
  host/               the desktop host's bindings
  shortcuts/          the app's shortcuts: one list, and whether a press is one of them ([below](#to-add-a-shortcut))
  docs/               the documentation's page model, its drawings and its plain text, without React
                      or DOM (DOCS.md)
  headless/           the script of the command-line program and the agents' server, which runs
                      without a page ([below](#the-command-line-program-and-the-agents-server))
  services/ theme/ ui/ utils/    app-wide (ui/start-loader-html.ts: the start's loader, also VS
                      Code's page; utils/names.ts: a name's refusal; utils/letter-numbers.ts: A,
                      B, … AA as sheets are named; utils/integer/: an integer read and written in
                      any base; utils/compact-number.ts: a number's text and labels;
                      utils/password/: the passwords' draw and strength, ENGINE.md, "Passwords")
```

### The rule

- It never imports from the app, as it also runs where there is no page: the command-line program, the
  agents' server, the VS Code extension. ESLint refuses any of the app's aliases or paths, and React
  outside `ui/`. Code that sets up a text asks `i18next` itself, whoever set it up: the app
  (`@i18n`, with React's hook), or the program and the tests here (`@shared/i18n/init`).
- What a test needs of the app puts the test on the app's side.
- Code one tool uses goes in `tools/<tool>/`.
- Code two tools or the app use goes in a top-level folder.
- Each document format goes in `format/<tool>/`, its tests beside it.
- What the formats share goes in `format/common/`: an integer in any document is read by `readInt`
  (a safe JSON integer, or a decimal, `0x`, `0b` or `0o` string) and written by the format's own
  rule (Words: `intToHex`; BitsMixer: JSON numbers, and past 2^53 `intToHex` for an op's `int`
  parameter).
- No loose files at the root.

The aliases follow the folders: `@shared/tools/bitsmixer/…`, `@shared/format/words`,
`@shared/format/common/int-value`, `@shared/domain/blocks`. Every top-level folder has one in
`src-shared/tsconfig.json`; the root and VS Code tsconfigs map `@shared/*` as a whole. There are no
aliases or re-exports for older paths.

### The format folders

Each folder names a part the same way where the formats have it, and has no part it doesn't need.

| Part | `format/words/` | `format/bitsmixer/` | `format/session/` |
| --- | --- | --- | --- |
| The schema and its types | `schema.ts` (`DocumentV2Schema`) | `schema.ts` (`ManifestSchema`) | `schema.ts` (`SessionViewV2Schema`, `SessionV2`) |
| Detect | `detectDocumentVersion` in `parse.ts`: the version of a parsed document | the tool from a file's first bytes: `format/common/detect.ts` (`detectFileKind`), as it tells the tools apart | `detectSessionVersion` in `parse.ts` |
| Read | `parse.ts`: `parseDocument` | `parse.ts`: `parseManifest` | `parse.ts`: `parseSession` |
| Write | `serialize.ts`: `serializeDocument`, `toDocumentJson` | `serialize.ts`: `serializeManifest` | `serialize.ts`: `serializeSession`, `toSessionJson` |
| The new document | `new-document.ts`: `createEmptyDocument`, `createNumberSheet` | `new-document.ts`: `createManifest`, `newDocumentId` | none |
| The exports | `index.ts` | `index.ts` | `index.ts` |
| Its own | `upgrade-v1.ts`: v1 to v2 (the frozen v1 schema is `format/__frozen__/`) | the sources, embedded ones among them (`EmbeddedFileSchema`, `EmbeddedDataSchema`, `isEmbedded`, in `schema.ts`); the container (ZIP) is the engine's (`container.cpp`, bitsmixer/DOCUMENT.md) | `legacy/`: the 1.x session, read once |
| Tests | `document-codec.test.ts`, `document-reading.test.ts`, `new-document.test.ts` | `schema.test.ts` | `session-codec.test.ts` |

`format/vscode-view/` is one codec (`index.ts`, `vscode-view.test.ts`).

## `src-app`

```
src-app/
  features/
    tools/
      words/          Words: features/, stores/, ui/, utils/, vscode/ (its side of the VS Code
                      protocol: channel.ts, requests.ts)
      bitsmixer/      BitsMixer: features/, stores/, engine/, oracle/, utils/
    history/          undo and redo, for every tool with steps
    docs/             the documentation's view, for every tool (DOCS.md)
    agents/ node-canvas/ examples/ help/ index-controller/ settings/ side-bar/ welcome/    app-wide
                      features
  services/           app-wide: the VS Code host (vscode/host.ts, the route for both tools), the
                      desktop's open-file (both tools), the service worker, shortcuts
  i18n/               `useTranslation`, and the texts of the nodes' pages; the other texts are in
                      src-shared/typescript/i18n/
  domain/ ui/ utils/ assets/ styles/    app-wide
```

### The rule

- Code one tool uses goes in `features/tools/<tool>/`, its tests beside it.
- Code two tools or the app use goes in a top-level folder (`features/` for a feature, `ui/` for a
  control, `services/`, `utils/`, `domain/`).
- Aliases: `@/words/features`, `@/words/stores`, `@/words/ui` and BitsMixer's alike; the rest of a
  tool's folder through `@features/tools/<tool>/…`.

## The command-line program and the agents' server

`bineye-cli` runs a document without a window, and `BinEye --mcp` serves agents. Both are C++
(`bm_engine_session`, the engine the app uses) with QuickJS-ng in it, and QuickJS-ng runs BinEye's own
TypeScript: the two document formats, BitsMixer's graph and Words' evaluator. That part is a library
both link, `src-shared/cpp/headless`.

```
src-cli/              bineye-cli
  CMakeLists.txt      a project of its own: the app's build doesn't know it
  CMakePresets.json   how it is built
  main.cpp            hands the script the arguments and the way to this computer's secrets, and ends with the
                      code it answers
  tests/              this computer's secrets as the program reads them, and that a server can't
src-shared/cpp/headless/
  CMakeLists.txt      the library, with the script, the reference pages and the guides built into it
  run_script.*        a program's whole run of the script
  script_host.*       the JavaScript engine, and the C++ functions the script can call
  output_file.*       a file a result is written into, which has its name only once it's whole
  folders.*           the folders an agent's server may read and write, each path checked where it
                      really leads before a byte of it is read or written
  launch.*            BinEye started by its own server, to outlive it
src-shared/cpp/lent/       a file's place and the name it opens by in a Flatpak's sandbox (HOST.md)
src-shared/cpp/running/    the running BinEyes and how a server reaches them, without a document's or
                           a page's types (HOST.md, "Agents")
  entry.*             the file each running BinEye keeps, and who reads it
  identity.*          which file a path leads to, whatever its spelling
  channel.*           messages over a named pipe or a Unix socket
  window.* links.*    a window's side, and the server's
  settings.*          what the user set for agents
  tests/              both sides against a simple model, seeded
src-bin/secrets/      the desktop's secrets on this device (bitsmixer/HOST.md): the encrypted file, its key
                      with the system or from a password. ReadStores.* is bineye-cli's way to read it
src-bin/requests/     the HTTP requests a user sends from the desktop (bitsmixer/HOST.md): libcurl, the questions, the
                      approvals, with nothing of the window or the engine in it
src-bin/agents/       the app's: McpMain.* (`BinEye --mcp`), AgentHost.* (a window's side and its page)
src-app/features/agents/    the page's: what is open, the question, the icon and its popover
src-shared/typescript/headless/
  main.ts             the script's entry: the arguments in, the exit code out; `serveApp` for
                      `BinEye --mcp`
  commands/           a file for each command, and index.ts, the table of them. parse.ts reads a
                      command line and help.ts writes the help, both by what a command declares
  document.ts         a document of either tool as the commands see it: its inputs and its outputs
  bitsmixer/ words/   how each tool's document is read, set and worked out
  names.ts            the names of inputs and outputs, and what one that is typed means
  texts.ts            the program's texts: the app's own, said in the same way
  host.ts             those C++ functions, as one typed interface; a test gives its own
  globals.ts intl.ts  what a browser has and QuickJS doesn't (url.ts: the links a Report keeps)
  catalog.ts          the ops, the other kinds of node and the library's chains, found by words
  mcp-stdio.ts        both programs' MCP server over stdin and stdout
src-shared/typescript/mcp/
  server.ts           the MCP server: JSON-RPC in and out, both generations of the protocol, one
                      call at a time, its deadline and its cancellation. It knows no transport:
                      transport.ts is what a host gives it (stdio here, a page's own later).
                      MCP.md has its rules
  tools/              a file for each group of tools, and index.ts, the list of them
  app/                what only the app's server has: the user's leave, the tools for what is open,
                      and the messages between the server and a window (MCP.md, "In the app")
  documents.ts        the documents a server keeps open between calls
  bitsmixer-edits.ts, words-edits.ts    each tool's edits; placing.ts, where both put what they add
                      (with domain/arrange.ts and domain/wire-paths.ts)
  arguments.ts        a tool's arguments checked against its input schema
  replies.ts          a reply within its budget: long values summed up, each value once, what was
                      left out said (MCP.md, "A reply's size"); media.ts, a value's type
  nodes.ts            one node by its name or id: its wires and the chains upstream of it, and
                      the nearest to a name no node has
  lists.ts            a list's items read a piece at a time, for read_value
  revision.ts         a document's revision, the SHA-256 of its file, and the check of one given
  document-writes.ts  a document written over the one read, or made, as run_document writes a file
  bitsmixer-edits.ts  edit_document's list read for BitsMixer, each edit made by the shared rules
  words-edits.ts      the same for Words
  chain-save.ts       nodes put into a chain of the document (save_chain)
scripts/cli/          the script's bundle, the check of the ops' examples, check-mcp.mjs: the
                      folder check's cases against a built program, check-writes.mjs: a
                      result of each kind written into a file, check-images.mjs: an image, and
                      check-secrets.mjs: what run gives of a document's secrets
```

How to build it: [Development, The command-line program](../setup/development.md#the-command-line-program).

- What both programs need is in `src-shared/cpp`, not in `src-bin` or `src-cli`.
- What the app's own sources include of `running/` is C++17; its `.cpp` files are C++20.
- The script imports what the app runs. Code it needs can't import React or a store: that part moves
  to a file of its own, in the shared code. `scripts/cli/build-script.mjs` refuses a script that holds
  React, zustand or a file of the app but its texts.
- A view that works out its own answer (Check, Diff, Entropy) is read and put in words by the app's
  own readers, in `tools/bitsmixer/check/`, `diff/` and `entropy/`. The script gives them a
  `BmClient` over the host (`bitsmixer/client.ts`), and `bitsmixer/views.ts` makes a result of what
  they read.
- A Report is read and made by the code of the app's own export, in `tools/bitsmixer/report/`
  (`bitsmixer/report.ts`). What that code draws on a canvas, or reads through the page's runtime,
  it is given: the app's canvas and probe (`features/report/report-pictures.ts`,
  `report-probe.ts`), the script's numbers in words and nodes it adds to the engine for a while.
- A large value stays in the engine. The script asks for a window of it, and the host writes all of
  one to stdout by itself (`writeValue`), or into a file (`writeOutputValue`). That file is written
  with no name of its own, or a hidden one beside it, and named at the end, so that a run that fails
  or is stopped leaves nothing (`output_file.cpp`). `commands/run-writes.ts` refuses a file before
  anything runs, the files the run reads among them, compared as the file system compares names.
- A batch (`run --each`, `commands/run-batch.ts`) runs one engine for every file: what doesn't
  depend on the file is worked out once. `glob.ts` finds the files, by the script's own rules on
  every system; `**` never goes through a linked folder, so a link can't make it loop. Each file is opened so that the host can let go of it once its line is printed
  (`releaseFile`), so a batch holds one of its files open at a time.
- What is made with a secret is refused by the engine ([ENGINE.md, The cover](bitsmixer/ENGINE.md#the-cover)).
  `bitsmixer/engine-window.ts` has the secrets that are shown while one result is read and written,
  and `commands/run-secrets.ts` the options: the values from the environment, a file, this computer
  (`device-secrets.ts`, [HOST.md](bitsmixer/HOST.md#secrets-on-this-device)) and the document, in that order.
  A server for an agent has none of it: its host shows no secret and reads no environment variable and
  none of this computer's secrets, whatever the script asks.
- `--environment`, and an agent's `environments`, change the manifest's text before the document is
  opened (`commands/environments.ts`), so what runs is a document that has those environments chosen, and its file stays.
- `ops` searches with the palette's own search (`utils/sidebar-search.ts`) through the same entries
  (`tools/bitsmixer/op-entries.ts`). `ops --id` prints an op's reference page as text: the pages
  are a second file the program embeds (`reference.json`, made by `scripts/cli/build-script.mjs`
  with `scripts/docs/reference.ts`), read through `bineyeHost.resource` only then, so the script
  every start compiles doesn't carry them.
- The C++ knows no command and no text of one. It has sentences only for when the script can't start
  or its output can't be written.
- The program says an error with the app's own sentence. What only the program says is in
  `src-shared/typescript/i18n/languages/en/cli.ts`.

### To add a command

1. `commands/<name>.ts` exports a `Command` (`commands/command.ts`): its arguments and options, the
   keys of its help, its examples, the exit codes it can end with, and `run`.
2. Add it to the table in `commands/index.ts`. The parser, `--help` and the program's list of
   commands follow from there.
3. Its texts go in `cli.commands.<name>` of `src-shared/typescript/i18n/languages/en/cli.ts`.
4. `run` opens the document with `openedOr` (`commands/common.ts`), prints with `print`, tells what
   isn't the answer with `tell`, which goes to stderr, and returns one of `EXIT`
   (`commands/exit-codes.ts`). What is wrong with the command line is a `UsageError`; what only an
   option allows, such as writing, a `Refusal`.
5. Its test runs the program by its arguments (`runProgram` in `test-documents.ts`), with the
   expected output written by hand.

## When code gets its own file

- When another file uses it.
- When it has its own tests.
- When its file passes about 400 lines.

A short hook or helper used once stays beside its component.

## Before a new tool

First look at what the tools there already have that the new one can share: the views, the stores,
the canvas, the host's parts. What it can share moves out of the tool it's in, to a top-level
folder, and then both use it. The tools' list is `domain/tools.ts`: a new one is added there, and
the typecheck names the records and switches that need an answer for it.

## To add a shortcut

`src-shared/typescript/shortcuts/shortcuts.ts` has every shortcut of the app: where it works, and
what it's pressed with, also on a Mac where that differs.

1. Its entry in `SPECS`, under the place it works in.
2. What it does, in `src-shared/typescript/i18n/languages/en/docs-shortcuts.ts`. It doesn't compile without.
3. Its handler asks `isShortcut(event, id)`, and the menu that shows it `shortcutKeys(id)`. Undo and
   redo go through `ShortcutManager.registerListed`; Save's is the file row's (`use-save-key.ts`).
4. Its presses in `shortcuts.test.ts`, with the Mac's keys.

The documentation's page and its search have it from the list. The plain keys of a control (a
field's Enter, a list's arrows) stay in its handler, and `control-keys.ts` lists them for the page. VS
Code has its own keys for its commands (`src-vscode/package.json`); the test holds them equal to the
list's.

## Tooltip kinds

Use `@ui/controls/hint-tooltip`. Give `HoverHint` a required `kind` of `help` for an explanation
or a shortcut, `state` for information about the current document or action. **When it isn't
clear, it's state.** With `kind="both"`, give `hint` the full text and `stateHint` just the parts
that must stay. `CutHint` is always state. For a port or a repeated row spread
`{...hintProps({ help, state })}` on its element. A function can make those parts on entry.
Keep the accessible name on the control. Only the shared renderer imports the tooltip.

## In every file

- Imports come first, with no code between them.
- A text the user can read goes through i18n (`src-shared/typescript/i18n/`). A console or log text
  may stay in the code.

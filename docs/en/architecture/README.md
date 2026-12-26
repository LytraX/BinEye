# Architecture

- [STRUCTURE.md](STRUCTURE.md): `src-shared/typescript`'s folders, the rule for where code goes,
  the document formats' parts, and the rules for a new file and a new tool.
- [COLOURS.md](COLOURS.md): the app's colours: one table with both modes, how a stylesheet, a component
  and a canvas take them, and the check.
- [HOST.md](HOST.md): the hosts (desktop, web, VS Code).
- [LOADING.md](LOADING.md): the app's start.
- [START_SCREEN.md](START_SCREEN.md): the start screen and the examples, and how to add one.
- [DOCS.md](DOCS.md): the documentation at `/help`: where its pages come from, and how to add a guide,
  a component or a tool's section.
- [LIFECYCLE.md](LIFECYCLE.md): what to do when an op or a node is added, changed or removed.
- [STATE_MANAGEMENT.md](STATE_MANAGEMENT.md): the stores.
- [SETTINGS.md](SETTINGS.md): the settings layer, each host's store, the settings screen, and VS
  Code's settings.
- [UPDATES.md](UPDATES.md): who checks for a newer version, when, and what the request says.
- [MCP.md](MCP.md): the agents' server, `BinEye --mcp` and `bineye-cli mcp`: the protocol's two
  generations as it follows them, its transport, the user's leave to use the open app, how to add a
  tool, and the check of the folders an agent may use.
- [formats/](formats/README.md): the persisted formats (Words' documents, sessions, the VS Code
  view state).
- [node-canvas/](node-canvas/README.md): the node canvas both tools draw on.
- [sheets/](sheets/): Words' sheets (Bits, Calculator and its nodes).
- [bitsmixer/](bitsmixer/ENGINE.md): BitsMixer: [ENGINE.md](bitsmixer/ENGINE.md),
  [UI.md](bitsmixer/UI.md), [DOCUMENT.md](bitsmixer/DOCUMENT.md), [HOST.md](bitsmixer/HOST.md),
  [WEB.md](bitsmixer/WEB.md), [VSCODE.md](bitsmixer/VSCODE.md).

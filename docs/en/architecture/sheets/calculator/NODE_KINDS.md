# Calculator Sheet: Node Kinds

How the calculator knows its kinds of nodes, and how to add one. A kind has two halves, each in a
folder of its name: its **model** (what it stores, sends and refuses) in the shared code, under
`src-shared/typescript/tools/words/node-types/`, as the command-line program and the agents' server
run it too; its **definition** (how the app draws and lists it) in the app, under
`features/calculator/node-types/`. Paths here that start with `tools/words/` are under
`src-shared/typescript/`, the others under `src-app/features/tools/words/`. The shapes of a kind are
the [node canvas library's](../../node-canvas/README.md#kinds), generic over a tool's kinds; Words
fills them in. Connections and values are in
[Graph and Values](GRAPH.md), rendering in [Rendering and Performance](RENDERING_AND_PERFORMANCE.md),
the stored form in [Document v2](../../formats/DOCUMENT_V2.md#calculator-sheet).

## Kinds

A kind is a node's `type`, plus its subtype for the types that have one:

| Kind | Stored as | Notes |
| --- | --- | --- |
| `number` | `type: "number"` | Number and Number Link (`refId`): one kind, a link is a variant |
| `operation` | `type: "operation"` | one kind; `operation` (AND, `<<`, ...) is data |
| `mapper.bits`, `mapper.color32` | `type: "mapper"`, `mapType` | |
| `selector.integer-words`, `selector.color-rgba`, `selector.bit-range` | `type: "selector"`, `selectorType` | Bit Range: user-defined `ranges` ([Selector](nodes/SELECTOR.md#3-bit-range-selector)) |
| `composer.integer-words`, `composer.color-rgba` | `type: "composer"`, `composerType` | one component (`ComposerNode`) for the composers ([Composer](nodes/COMPOSER.md)); Integer Words: `wordBits`, `wordCount` |
| `converter.endianness` | `type: "converter"`, `converterType` | `ConverterNode` ([Converter](nodes/CONVERTER.md)); its more menu is the monitors' (`MonitorNodeMoreMenu`) |
| `monitor.number`, `monitor.color`, `monitor.bits`, `monitor.led` | `type: "monitor"`, `monitorType` | one component (`MonitorNode`) and more menu for the four ([Monitor](nodes/MONITOR.md)); LED: `ledColor` |
| `switch` | `type: "switch"` | `SwitchNode` ([The Switch node](nodes/OPERATION.md#10-the-switch-node)); `on`; its more menu is the monitors' (`MonitorNodeMoreMenu`) |
| `reroute` | `type: "reroute"`, `angleIn`, `angleOut` | a dot a wire passes through ([Reroute](nodes/REROUTE.md)); drawn by the library's `JunctionDot`, without `NodeBody` |

`kindOf(node)` (`tools/words/node-types/models.ts`) maps a node to its kind, or to `null` for a kind this version
doesn't know: an unknown type (`future`), an unknown subtype (`monitor.graph`), a `composer` or
`converter` without its subtype field, or a kind the format knows but this version hasn't
registered (no model in `NODE_MODELS`). It is the only
code that reads type/subtype pairs; everything else asks for the kind:

- `kindOf(node) === 'monitor.number'`, or `isKind(node, 'monitor.number')`, which also narrows the
  node's TypeScript type;
- `modelOf(node)` and `definitionOf(node)` give the kind's model and definition (`null` when
  unknown);
- `kindName(node)` is the kind's name, known or not (the unknown-node placeholder shows it); the
  bare type when the subtype field is missing (`composer`, not `composer.undefined`).

Which field holds a type's subtype (`mapType`, `selectorType`, `composerType`, `converterType`,
`monitorType`) and which subtypes exist is format knowledge: `NODE_SUBTYPES` in
`src-shared/typescript/format/words/schema.ts`.

### Names

A Number, a Switch and the monitors can have a name
([Document v2](../../formats/DOCUMENT_V2.md#nodes); `isNameable`, `tools/words/domain/node-names.ts`).
It replaces the title in the header, in the ports' hovers and in an export, and the kind's icon
stands before it: the monitors' own, `#` for a Number, a toggle for a Switch (its hover says the kind).

- Renamed by a double-click on the title or the menu's _Rename…_, in the edit popper of the sheet
  tabs; an empty name removes it. The title still drags the node, and a name is one undo step. The
  editor and the rules are both tools' (BitsMixer's [UI.md](../../bitsmixer/UI.md#names)).
- A Number Link shows its sheet's name and can't have one. Linking a Number drops its name; undo
  brings it back. A `name` a document has on a link is kept, not shown, and counts as taken.
- Every node's more menu has _Copy ID_: `<sheet id>/<node id>`. A kind without a menu of its own,
  and an unknown one, has the monitors' (`MonitorNodeMoreMenu`) with _Copy ID_ and _Remove_; a
  Reroute has it in its right-click menu.
- A sheet's tab can't be given another sheet's name. A document that has two of one name opens and
  is saved as it is.

### Unknown kinds

A node of an unknown kind is kept from the document unchanged, edges included, and saved back as it
was (D7, [Document v2](../../formats/DOCUMENT_V2.md#unknown-node-kinds-d7)). The sheet renders it with
`nodes/unknown/unknown-node.tsx`: the node canvas library's frame (`UnknownNode`), named after the
kind (`kindName`) or with its own `name`, that can be moved and deleted. It has
no ports and no value; its edges are kept but not drawn.

The same frame shows a node whose kind the format knows but the app hasn't registered yet: the
document store holds it as a known node (read and written with its fields), `kindOf` returns
`null` because `NODE_MODELS` has no entry, and every lookup (`modelOf`, `definitionOf`, ports,
values) treats it as unknown. No such kind is left: the last one, the Endianness Converter,
was registered in task 23. Registering such a kind keeps a stored node's edges: they were in the
store all along, and its ports now draw them.

## Layers

| File | What | Imported by |
| --- | --- | --- |
| `tools/words/node-types/model-types.ts` | A model's shape: the library's (`domain/node-models.ts`) filled in with Words' values and contexts (`WordsNodeModels`: `ComputedValue`, the compute and validity contexts), as `NodeKindModel` and `NodeInputs` | (types only) |
| `node-types/types.ts` | A view's shapes: the library's (`features/node-canvas/kinds/types.ts`) over those (`WordsNodeKinds`: `NodeColorToken`, `PaletteGroup`, the palette item's `numberSheet` and `mark`), as `NodeKindDefinition`, `NodeKindView`, `PaletteItem`, `KindNodeProps` | (types only) |
| `tools/words/node-types/<kind>/model.ts` | The kind's **model**: plain TypeScript, no React | `models.ts`, the kind's component, the edits |
| `tools/words/node-types/models.ts` | `NODE_MODELS` (every model, by kind), `kindOf`, `isKind`, `modelOf`, `kindName` | evaluator, validity, store, components, tests |
| `node-types/<kind>/definition.ts` | The kind's **definition**: the model plus its view | `registry.ts` |
| `node-types/registry.ts` | `NODE_DEFINITIONS` (every definition, by kind), `definitionOf`, a node's colour (`nodeColorToken`), `nodeMinSize` | sheet, sidebar, minimap |
| `node-types/kind-looks.ts` | `KIND_LOOKS`: each kind's colour and the size of a new node, without its component | definitions, `palette.ts` |
| `node-types/operation/palette.ts` | The operations' sidebar items, with their groups, icons and colours (`OPERATION_PALETTE`, `operationColor`) | `palette.ts`, the operation's definition |
| `tools/words/node-types/node-colors.ts` | `NodeColorToken`, `nodeAccentColor`, `nodeHeaderTextColor` ([Colours](#colours)) | definitions, components, sidebar, minimap |
| `tools/words/node-types/port-shapes.ts` | What each port carries and its shape (`portCarries`, `shapedPorts`, [Port shapes](#port-shapes)) | `NodeBody`, the ports' hovers, the sidebar's rows |
| `tools/words/node-titles.ts` | `nodeTitle`: a node's name as its header shows it, for the hover of a port wired to it, and for an agent | the ports' hovers, the command line |
| `tools/words/edit/` | A sheet's edits (`calculator-sheet.ts`), which wires are allowed (`connection-helpers.ts`, `wire-rules.ts`), each setting as an agent sets it (`node-settings.ts`), a node's size and ports before it is drawn (`node-sizes.ts`, `port-heights.ts`, `node-drawing.ts`) | the stores, the agents' server |
| `node-types/palette.ts` | `PALETTE_GROUPS`, `PALETTE_ITEMS` (each kind's items) and `paletteEntries()`: what the operations sidebar lists (with the library's `paletteEntriesOf`, `features/node-canvas/kinds/palette.ts`) | `sheets/calculator-sheet/sidebar-entries.tsx`, the documentation |

Two lists, because the models run without a page and the definitions import components. ESLint
holds the models to it ([The code's structure](../../STRUCTURE.md#the-rule)). The palette is the
app's, with its icons, but imports no component: the documentation is built from it in Node.

**Import rule.** A definition imports its component, so a component (and anything a component
imports at load time) must not import `registry.ts`: that would be an import cycle. `palette.ts`, `kind-looks.ts` and
`operation/palette.ts` must not import a component or a definition.
Components import their own kind's model (or `models.ts`) and get the rest as props. Kind modules
may import `models.ts` but must only use it inside functions (it imports them).

`NODE_DEFINITIONS` is typed `{ [K in NodeKind]: NodeKindDefinition<K, ...> }` with `NodeKind` the
keys of `NODE_MODELS`: a kind with a model but no definition, a definition of the wrong kind, or a
definition missing a required field doesn't compile.

## The definition

### Model (`model.ts`)

| Field | Used by | Does |
| --- | --- | --- |
| `kind` | everything | the kind id (the key in both lists) |
| `create(at, options)` | the operations sidebar (through `palette.ts`) | a new node with its top-left corner at `at`, a `nanoid()` id and the kind's defaults. `options` is the kind's own (`{ refId }` for Number, `{ operation }` for Operation, `void` for the others) |
| `ports(node)` | `getNodeConnectionDefinitions`, the node's `BaseNode`, validity, the document store (input count) | the node's `ConnectionPointDefinition`s, relative or anchored ([Connection points](../../node-canvas/README.md#connection-points)). Port ids that encode data are built and parsed only in the kind's folder (`selector-integer-words/ports.ts`); a Bit Range's output ids are its ranges' ids. A port's optional `description` is its tooltip: an i18n key and its values (`PortDescription`), translated by the dot, since models don't translate |
| `compute(node, inputs, ctx)` | `computeNodeValues` | the values the node sends, per transmitter port. `inputs.value(port)` is the value at a receiver, `inputs.source(port)` the node feeding it; `ctx.references` are the number sheets Number Links read (document v2 data) |
| `value(node, ports)` | `getNodeValue` | the value the node shows, from its port values |
| `invalidPorts?(node, ctx)` | `getInvalidPorts` | ports the kind's own rules mark invalid (red); the generic rules (loops, invalid sources) follow |
| `invalidReason?(node, port, ctx)` | the port's hover (`invalidPortReason`) | why the kind's own rule has the port invalid: an i18n key of `tools.words.nodes.invalid` and its values. Every kind with `invalidPorts` has it (tested) |

Helpers that belong to one kind live in its model too: `isValueNumberNode`,
`isReferencedNumberNode` and `isTopSigned` (Number), `shiftValue` (Operation),
`computeColor32MapperValue`, `isColor32InputInvalid` and `getColor32MapperEditableChannels`
(Color32 mapper), `isColorRGBAInputWidthValid` (Color RGBA), `createMonitor`, `monitorPorts` and
`monitorEmptyState` (all monitors, in the Number monitor's model), `colorMonitorColor` (Color
monitor), and each monitor's copy text.

### View (`view`)

| Field | Used by | Does |
| --- | --- | --- |
| `component` | the sheet's render | the node component; it gets `KindNodeProps` (`node`, `value`, `titleKey`, `colorToken`, ...). One component may serve several kinds (`MapperNode` for both mappers) and branch with `isKind` |
| `titleKey` | the node header | i18n key of the kind's name |
| `colorToken` | node, the sidebar's bar and icon, minimap | what the node does, with its colour in the theme ([Colours](#colours)) |
| `nodeColorToken?(node)` | same | a node's colour when it isn't the kind's (a Number Link) |
| `moreMenu?` | the sheet | the menu of the header's "more" button; the sheet mounts each menu once and passes `active` when the open menu's node uses it, and, to the active one, `copyText` ([Copy text](#copy-text-copytext)). No `moreMenu`, no button |
| `minSize` | placement of new nodes (the library's `findFreePosition`, through `sheets/calculator-sheet/utils.ts`), minimap and placement before a node is measured (`nodeMinSize`) | the rendered size of a **new** node of the kind, header included, as measured in the browser (a Number Monitor without input: 202 × 108). Not a CSS minimum: nodes grow with their content. Re-measure it when the kind's default look changes |

### Copy text (`copyText?`)

`copyText(node, value)` is the text of the more menu's "Copy All Values": what the node shows, as
plain text, one line per row, or `null` when the node has no value. It is pure (it lives in the
kind's `model.ts` and the definition points to it: `copyText: numberMonitorCopyText`), so it is
tested without React.

The sheet (`NodeMoreMenus` in `calculator-sheet.tsx`, which may import the registry) calls it for
the open menu's node, with the live node and the value the node shows, and passes the result to the
active menu as `MoreMenuProps.copyText`: a string (the item copies it), `null` (the item is
disabled) or `undefined` (the kind has no `copyText`: no item). A menu component never imports the
registry (see the import rule above), so this is how it gets the kind's text. The monitors define
it ([Monitor](nodes/MONITOR.md#copy-all-values)).

### Palette

The operations sidebar's entries that create the kind: its items in `PALETTE_ITEMS`
(`node-types/palette.ts`), an operation's in `operation/palette.ts`. Each `PaletteItem` has:

- `group`, and `order` within it; `dividerBefore` draws a thin line before the entry;
- `labelKey`, the entry's text. An operation also has `nameKey`: its text is then the name, and the
  label (its mnemonic) the chip before it, or its `icon` when it has one;
- `variant`, when the kind has more than one entry: the entry's key is the kind, or
  `<kind>.<variant>` (`operation.add`, `number.link`). **The pins are kept by it, so it never
  changes**;
- `descriptionKey`, what it does, in one to three sentences (`tools.words.nodes.descriptions`, an
  operation's in `operationDescriptions`): the row's hover and the first lines of its page in the
  documentation. What it does first, then what is easy to get wrong: widths, signs, overflow. It is
  required: an item or an operation without one doesn't compile;
- `aliasesKey`, other words the search finds it by, separated by commas (`+` finds Add);
- `colorToken`, when the entry isn't the kind's colour;
- `mark`, an icon in place of the row's colour bar: the monitors' and the Number Link's, the same as
  in their nodes' headers;
- `options(sheetId)`, the `create` options. A `numberSheet` entry (Number Link) first asks for a
  number sheet, beside its row or where it was dropped, and passes the one chosen.

Every kind has at least one item: `PALETTE_ITEMS` is typed by `NodeKind`.

The groups and their order are in `palette.ts` (`PALETTE_GROUPS`); one without entries isn't shown:

| Group | What it lists |
| --- | --- |
| `number` | Numbers: Number, Number Link and Switch |
| `wiring` | Wiring: the [Reroute](nodes/REROUTE.md) |
| `mapper`, `selector`, `composer`, `converter`, `monitor` | Mappers, Selectors, Composers, Converters, Monitors: one entry per kind |
| `operation-*` | Logic, Math, Bits, Compare, Width and Float: one entry per operation, with its symbol (a gate, shift, rotate or composite icon, or its mnemonic in a chip) at the row's right ([The sidebar](nodes/GATES.md#the-sidebar)) |

The sidebar is the node canvas library's
([The operations sidebar](../../node-canvas/README.md#the-operations-sidebar)), and
`sheets/calculator-sheet/` holds Words' part: `sidebar-entries.tsx` turns the entries into rows
(translated, with the symbol or the ports), and `calculator-sidebar.tsx` adds the nodes, asks for a
Number Link's sheet and keeps the panel's settings (`sheets.calculator.picker`,
[Other Persisted Data](../../formats/OTHER_PERSISTED_DATA.md#words-settings-tool-words-settings)).

**A row ends with its ports**, its inputs, an arrow and its outputs as the canvas draws them, each
with its hover, so one sees what an entry takes and gives before adding it. They are the ports of a
new node (`entryPorts` creates one and asks its model), so a flag that is off isn't shown. An operation
has a symbol, and at 232 px its name, its symbol and its ports don't all fit in a row: it shows the
symbol only. `PORTS_WITH_SYMBOL` in `sidebar-entries.tsx` is the one place of that choice; `true`
gives the operations both, and cuts the longest names. A few rows have a shorter name than their node
so it isn't cut (`ROW_NAMES`: Words Selector, RGBA Selector, Words Composer, RGBA Composer, Endian
Converter); the full one is in the row's hover and the search finds it.

### The popover on empty canvas

The same entries are offered on the canvas, with the sidebar's names, icons and search, in its order
(`sheets/calculator-sheet/drop-add.tsx`, `use-drop-add.tsx`; the popover and the placing are the
[library's](../../node-canvas/README.md#junctions-and-drop-to-add-task-160)):

- **A right-click** offers them all and adds the chosen one there, as an entry dropped there.
- **A new wire let go** offers those with a port that takes it, the [Reroute](nodes/REROUTE.md) first.
  The rule is the drop's own: an entry's new node is made and `droppedWire` is asked for each of its
  ports, so a new kind needs nothing here. The wire lands on the first that takes it, named after the
  title when there are more ("into DIVIDEND"). From
  a Number's round port the mappers come after the rest, as the wire goes by the Mapper port.
- **A Number Link** asks for its number sheet at the point, with the sidebar's menu
  (`number-sheet-menu.tsx`). Closed without a choice, nothing is added.

A node with its wire is one change of the document, and its exact place, known once it's measured, a
second. `drop-add.test.tsx` lists what every entry takes and gives: a new one without a row fails.

## Port shapes

A port's shape says what it carries, its strength whether it's wired, its colour its side. The shapes
are BitsMixer's where both tools have the thing:

| Shape | Carries | Ports |
| --- | --- | --- |
| circle | a number, of any width | every port not named below, the half and full adders' carries included: they add bit by bit at any width |
| diamond | one bit, yes or no | the Switch's output; the result of Parity, Bit test and every compare (`EQ`, `NE`, `LT`, `LE`, `FEQ`, `FLT`, `FLE`, `FUNORD`); every flag output (carry, borrow, overflow, and the float flags) |
| filled square | a mapper's link | the Number's and the Number Link's `mapper-a`, the Bits Mapper's input, the Color32 Mapper's inputs |

**The shape comes from the kind, the operation and the port, never from the value that flows**
(`portCarries`, `tools/words/node-types/port-shapes.ts`): an AND's output is a circle with two 1-bit values on it,
so a wire never changes a port's look. **A shape tells, it doesn't forbid:** a diamond may be
wired to a circle; which wires are allowed is `isConnectionValid`'s, as before.

A Reroute's sockets are circles whatever it carries, as BitsMixer's; its hover says what that is.

`NodeBody` (`nodes/base/node-body.tsx`) is every kind's body: it gives the library's `BaseNode` the
shapes, which ports are wired, the hovers (`nodes/port-hover.ts`) and the twin sockets, so no
component has a rule of its own. A hover says what the port carries, then its wires, then the port's
own description: "A: a number in. Wired from Number.", "One bit: yes or no, out. Not wired.". The
toolbar's `?` opens the legend (`calculator-port-legend.tsx`,
[The ports' legend](../../node-canvas/README.md#the-ports-legend)).

`port-shapes.test.ts` lists every port of every kind and operation: a new one without a row fails.

## Colours

A node's colour says what it does, and it's BitsMixer's where the two tools mean the same. A
`NodeColorToken` (`tools/words/node-types/node-colors.ts`) stands for a path in the theme
(`src-shared/config/theme/colors.json`), never for a copy of the value:

| Token | Nodes | The theme's colour |
| --- | --- | --- |
| `number` | Number, Switch | `tools.bitsmixer.categories.input` |
| `numberLink` | Number Link | `tools.words.sheets.number.accent`, the number sheets' own: its value is in one |
| `bits` | the Logic and Bits operations | `tools.bitsmixer.categories.bits` |
| `math` | the Math, Compare, Width and Float operations | `tools.bitsmixer.categories.math` |
| `mapper` | Mappers | `tools.bitsmixer.categories.analyse` |
| `selector` | Selectors | `tools.bitsmixer.categories.parse` |
| `composer` | Composers | `tools.bitsmixer.categories.format` |
| `converter` | Endianness Converter | `tools.bitsmixer.categories.bytes` |
| `reroute` | the Reroute on the minimap (its sidebar row has the numbers' colour, the dot itself the canvas's) | `tools.bitsmixer.nodes.line` |
| `monitor` | Monitors | `tools.bitsmixer.categories.monitor`, with `tools.bitsmixer.nodes.monitorText` for the title |

The node's header and frame, its sidebar row, its minimap box and its icon's tint are all drawn in
it. An operation's token is its sidebar group's (`GROUP_COLORS`, `OPERATION_COLORS` in the
operation's `palette.ts`).

## Adding a kind

What else goes with a new or a changed node (guides, examples) is in
[LIFECYCLE.md](../../LIFECYCLE.md).

Example: a Boolean (LED) monitor, `monitor.led` (a subtype of a known type, without data of its
own). Each step says where.

1. **Stored form** (`src-shared`, shared with the VS Code extension, no app imports):
   - `format/words/schema.ts`: add `led` to `NODE_SUBTYPES.monitor.known`; add fields to the
     type's schema if the kind has data of its own;
   - `format/words/serialize.ts`: write those fields (only with data of its own);
   - `tools/words/domain/nodes.ts`: the subtype constant and the node type (`CalculatorNode`, the
     v2 data the document store holds);
   - `format/words/index.ts`: export new types of the kind's data (`BitRange`);
   - `DOCUMENT_V2.md`: the subtype (and fields) in the node table; a fixture (listed in
     `__fixtures__/README.md`) and a codec test when the stored form changes.

   The document store holds nodes as the codec reads them, so there is no conversion to update.
   A kind with data of its own that the user edits gets a pure function in
   `tools/words/edit/calculator-sheet.ts` (with its test) and a document store action
   ([State Management](../../STATE_MANAGEMENT.md)), plus the calculator store action the node
   component calls, which forwards it for the shown sheet (`addBitRange`, `updateBitRange`, ...).
2. **The kind's folders** `monitor-led/`, in `tools/words/node-types/` and in `node-types/`:
   - `model.ts`, in the shared one: `create`, `ports`, `compute`, `value`, `invalidPorts?` with its `invalidReason?`;
   - `definition.ts`, in the app's: `...model` and `view`, with the kind's colour and size from `KIND_LOOKS`;
   - `copyText` in `model.ts` when the node has a "Copy All Values" (and its more menu shows the
     item);
   - its ports in `port-shapes.test.ts`, and a rule in `port-shapes.ts` when one is always one bit.

   The component is not in the kind's folders: node components are per type, in
   `features/calculator/nodes/<type>/` (`monitor-node.tsx` serves the three monitors and would serve
   the LED one, branching with `isKind`), built on `NodeShell`, `NodeHeader` and `NodeBody`. Reusable
   widgets they draw (the Bits Mapper grid, the compact number views) are in `words/ui/`. A
   component imports its own model (or `models.ts`), never `registry.ts`. A new type gets its own
   `nodes/<type>/` component and more menu.

   Export needs no code of the kind: it draws what the mounted node shows
   ([Export](EXPORT.md)). In the component, mark action controls and hover-only elements
   `data-export="skip"`, and an element drawing the alpha checkerboard `data-export="checkerboard"`;
   a new canvas component registers its vector drawer with `registerCanvasExport(canvas, draw)` in
   the effect that draws it, without hover state (a canvas without one is exported as a bitmap, with
   a development warning).
3. **The lists:** one line (and its import) in `models.ts`, one in `registry.ts`, one in
   `kind-looks.ts`, and its sidebar item in `palette.ts`. The compiler reports a missing one.
4. **Text:** the i18n keys (title, description, sidebar label and other search words, empty-state
   text) in
   `i18n/languages/en/tools/words.ts`. English is the only locale the app ships today. No
   user-visible text is hard-coded, `aria-label`s included (export takes its text from the
   screen); console messages and thrown errors stay in English.

   **Its page in the documentation** comes from these and from
   `src-app/features/tools/words/features/docs/`: at least one example in `examples.ts`, with its
   caption in `i18n/languages/en/docs-words.ts`, the words of a port whose hover has none, and its
   settings in `settings.ts`. A kind or an operation without an example doesn't compile, and
   `npm run check-docs` names what else is missing
   ([Words' reference](../../DOCS.md#words-reference)).
5. **For agents** ([MCP.md](../../MCP.md#editing-a-document)): what the node's controls set goes in the
   table of `tools/words/edit/node-settings.ts`, with the id an agent sets it by. The size and the ports'
   heights go in `node-sizes.ts` and `port-heights.ts`. Cases with the settings that change the node's
   rows go in `mcp/test-nodes.ts`; then run `scripts/e2e/measure-words-node-sizes.mjs`. The same after a
   change to how a node is drawn.
6. **Spec:** `docs/en/architecture/sheets/calculator/nodes/MONITOR.md`.
7. **Tests:** the model (`tools/words/node-types/models.test.ts` covers `kindOf` and `create` for every kind;
   add the kind's own `compute`/`invalidPorts` cases; `node-types/monitors.test.ts` has the
   monitors' empty states, copy text and stored form), the format test when the stored form
   changed.

A new **type** (Composer, Converter) is the same, plus `KNOWN_NODE_TYPES` and a schema in `schema.ts`.
A new sidebar group also touches `PaletteGroup` (`types.ts`) and `PALETTE_GROUPS` (`palette.ts`, with
its name in the i18n file). A new colour is a token in `node-colors.ts`, with a path the theme
already has when BitsMixer has nodes that do the same.

### Files touched

What some kinds touched when they were added. Creating nodes was then the toolbar's, with menus and
buttons to drag; where a list below says the toolbar, the menus or drag-drop needed nothing, that
holds for the sidebar.

For the LED monitor (no data of its own): 2 new files in its folder (`model.ts`, `definition.ts`),
and 8 existing files: `models.ts`, `registry.ts`, the i18n file, `nodes.ts`, `schema.ts`,
`monitor-node.tsx` (its body, with its `.module.scss`), `MONITOR.md`, `DOCUMENT_V2.md`, plus tests. With data of its own (the Bit Range Selector's ranges, a Composer's parts) add
`serialize.ts`, and the edit function and action for that data.

Giving a declared kind data of its own and a body (the Bit Range Selector, task 19) touched 14
existing files and 4 new ones, plus tests:

- predicted: its `model.ts` and `definition.ts` (and a new `ranges.ts` for its pure helpers), `schema.ts`,
  `serialize.ts`, `nodes.ts`, the edit functions (`calculator-sheet.ts`) and actions
  (`document-store.ts`), the type's component (`selector-node.tsx`; its rows are a new widget in
  `words/ui/selectors/bit-range-selector/`, now `ui/controls/bit-range-selector/`, `.tsx` and
  `.module.scss`), the i18n file,
  `SELECTOR.md`, `DOCUMENT_V2.md`, and a fixture;
- not predicted before: `format/words/index.ts` (exporting `BitRange`), `calculator-store.ts`
  (the forwarding actions the component calls) and the fixtures' `README.md` (now in the steps
  above);
- tests: the codec test, the edit functions' and the document store's tests, and the kind's
  `selector-bit-range.test.ts`;
- nothing in `models.ts`, `registry.ts`, `palette.ts`, the toolbar, the menus, drag-drop, the
  minimap or `export-sheet.ts` (a kind's sidebar item was in its `definition.ts` then).

Port tooltips (`description`, the same task) were shared work: `connection-helpers.ts`,
`connection-dot.tsx`, `base-node.tsx` (the port type and the last two are the node canvas
library's since task 110), and the Integer Words `ports.ts`, `model.ts` and
`use-selector-node-handler.ts`.

Giving a declared kind its body (the Bits Monitor, task 17) touched its `model.ts` and
`definition.ts` (`copyText`, comments), the type's component and its `.module.scss`, a `readOnly`
prop on the reused `BitsMapper`, `MONITOR.md` and a test: nothing in `models.ts`, `registry.ts`, the
toolbar, palette, minimap, export or the stored form.

Two new **types** with their toolbar groups and colours, and the first kind of one of them (the
Color RGBA Composer, task 21), touched 15 existing files and 6 new ones, plus tests:

- format: `schema.ts` (types, subtypes with `missingIsOpaque`, two schemas), `serialize.ts`,
  `index.ts`, `nodes.ts`, a fixture and its README row, `DOCUMENT_V2.md`;
- the new groups and colours: `types.ts`, `palette.ts` (a menu group without entries has no
  button), `colors.json`;
- `models.ts` (the kind, and `kindName` for a missing subtype field), `registry.ts`, the i18n file;
- the kind: `composer-color-rgba/model.ts` and `definition.ts`, the shared rule
  `composer-parts.ts`, the new type's component `nodes/composer/` (`.tsx`, `.module.scss`), a
  `dotsSide` prop on the reused `ColorRGBASelector`;
- nothing in the toolbar, menus, drag-drop, minimap or `export-sheet.ts`.

Registering a kind the format already knows, with data of its own and a body (the Integer Words
Composer, task 22), touched 9 existing files and 4 new ones, plus tests:

- the kind: `composer-integer-words/words.ts`, `model.ts` and `definition.ts`; one line each in
  `models.ts` and `registry.ts`; the Color RGBA Composer's palette `order` (Integer Words comes
  first);
- the body: `integer-words-composer-controls.tsx` (new) and the type's component and
  `.module.scss` (`nodes/composer/`);
- the edit: `setComposerWords` (`calculator-sheet.ts`), its action (`document-store.ts`) and the
  forwarding action (`calculator-store.ts`); the i18n file;
- tests: the kind's `composer-integer-words.test.ts` (new), `models.test.ts`, the edit function's,
  the document store's and the calculator store's tests;
- nothing in the format, `serialize.ts`, the fixtures, `palette.ts`, the toolbar, the menus,
  drag-drop, the minimap or `export-sheet.ts` (the format and the fixture came with the type, task
  21).

Registering a kind the format already knows, without data, with a body and a more menu (the
Endianness Converter, task 23), touched 5 existing files and 4 new ones, plus tests:

- the kind: `converter-endianness/model.ts` and `definition.ts`; one line each in `models.ts` and
  `registry.ts`; the i18n file;
- the body: the new type's component `nodes/converter/` (`.tsx`, `.module.scss`);
- the more menu: none of its own. The monitors' `MonitorNodeMoreMenu` already shows Copy All Values
  for any kind with `copyText` and the formats only for a Number monitor, so the definition names
  it (only its comments changed); the sheet mounts each menu component once;
- tests: the kind's `converter-endianness.test.ts` (new) and `models.test.ts`;
- nothing in the format, the fixtures, `palette.ts`, the toolbar, the menus, drag-drop, the minimap
  or `export-sheet.ts`. The Converter button appears because the group now has an entry.

Before the registry, the same kind touched about 14 places in some 20 files: type guards, ports
and dimensions, the value evaluator, the render switch, the more menus, the toolbar and its
per-group menu file and store state, drag-drop, export title, colour and content, the minimap and
node colours, plus the type, schema, i18n, spec and tests.

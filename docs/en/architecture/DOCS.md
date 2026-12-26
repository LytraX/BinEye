# The documentation

One documentation for all of BinEye, in the app at `/help/<language>/…` (`src-app/features/docs/`).
Each tool has a section in it, beside *Install* and *The app*. Nothing is written twice: an op's page
comes from the op's own files, a calculator node's from what its sidebar and its hovers say, an
install note from the file GitHub shows.

| Page | Address | Comes from |
| --- | --- | --- |
| The first page | `/help/en/` | the texts in `src-app/i18n/languages/en/docs.ts` |
| An install note | `/help/en/install/<system>` | `docs/en/setup/<system>-install.md` |
| A guide | `/help/en/guides/<section>/<name>` | `docs/en/guides/<section>/<name>.mdx` |
| A section | `/help/en/install`, `/help/en/guides/<section>` | its guides, and its reference |
| BitsMixer's reference, a category | `/help/en/reference/bitsmixer`, `…/ops/<category>` | the ops' folders |
| An op | `/help/en/reference/bitsmixer/ops/<category>/<folder>` | `op.json`, `texts.en.json` and `examples.json` in its folder |
| Words' calculator, a group | `/help/en/reference/words/calculator`, `…/<group>` | the sidebar's groups (`PALETTE_GROUPS`) |
| BitsMixer's nodes that aren't ops | `/help/en/reference/bitsmixer/nodes`, `…/<name>` | the picker's entry, the node's model and its example ([BitsMixer's nodes](#bitsmixers-nodes)) |
| A node or an operation | `/help/en/reference/words/calculator/<group>/<name>` | its entry in the sidebar, its model, and its example ([Words' reference](#words-reference)) |
| Every shortcut | `/help/en/reference/shortcuts` | `SHORTCUTS` and `CONTROL_KEYS` (`src-shared/typescript/shortcuts/`), with what each does in `docs-shortcuts.ts` |
| Every setting | `/help/en/reference/settings` | the settings screen's own texts and the settings' defaults (`settings-page.ts`) |
| Every command | `/help/en/reference/cli` | the command, option, example and exit code declarations used by `bineye-cli --help` (`headless-pages.ts`) |
| Every agent tool | `/help/en/reference/mcp` | the tool registries and each tool's descriptions and JSON schemas (`headless-pages.ts`) |
| The bits sheet | `/help/en/reference/words/bits-sheet` | the list its toolbar is made from (`bits-sheet-items.ts`) |

`/help/whats-new`, `/help/license` and `/help/third-party` are pages of the app with their own
addresses. `/help/<system>` and `/help/<system>-install` lead to the install notes: released versions
and the site link them. An address has no dot in it, since the web server takes one for a file's, and
no page is under `/docs/`, which the service worker leaves to the server.

## How it works

```
the ops' files ───┐
Words' reference ─┤
the guides ───────┼─ scripts/docs/site.ts ── buildSite ── pages ─┬─ the app (Vite's virtual modules)
the notes ────────┘                                              └─ plain text (renderText)
```

- **The page model** is `src-shared/typescript/docs/`: a page (`page.ts`) has an address, a title, a
  description, search words and a body of blocks (`body.ts`). It has no React and no DOM, so Node
  loads it too. `op-page.ts` makes an op's page, `ops-reference.ts` and `nodes-reference.ts` a tool's
  reference, `shortcuts-page.ts` and `settings-page.ts` the two lists of *The app*, `site.ts` all of them and the contents.
- **An error's values** show as words, "‹size of A›". `slots` in `docs.ts` has the words for a name,
  true in every op that uses it; `opSlots` has an op's own where it means something else by the name.
- **The build** is `scripts/docs/`. `site.ts` reads the files, `markdown.ts` turns a guide or a note
  into blocks, and `vite-plugin-docs.ts` gives the app its modules. `app-module.ts`
  loads a module of the app that imports by its aliases, with Vite's runner. MDX only parses: none of it is in
  the app.
- **The app** loads nothing of this until `/help` opens. Then come the view and the contents; a
  page's text comes with its group (an op category, a group of nodes, the guides, the install notes), the search's
  index at the first search, the examples' documents at the first one opened. The installed web app
  keeps all of them, so the documentation works offline. What doesn't load says so in its place, with
  *Try again*, which loads the whole page again.
- **VS Code's build** has all of it, in a panel of its own
  ([HOST.md](HOST.md#the-documentations-panel)), without the examples that hold a private key:
  `vsce` refuses to pack one, whoever's it is. Their place has a link to the page on the web
  (`scripts/docs/without-private-keys.ts`).

**The ways in** are the book in the side bar, the start screen, Settings > About, the `?` of a
sheet's toolbar, and *Documentation* in a node's menu, which opens the node's page. Each tool has the
address from what its reference is made of (`node-page.ts`), without the documentation being loaded.
A chain, and a node this version doesn't know, have no page and no entry. The tools stay mounted
behind a page, so coming back finds the sheet, its place, the selection and the undo history. In VS Code
the `?` and *Documentation* open the panel, and the editor stays behind it.

With the dev server up, a changed guide, note or op shows at the next load of the page.

### Words' reference

`src-app/features/tools/words/features/docs/` describes Words' nodes as data (`NodesReference`), and
`nodes-reference.ts` makes the pages. Only the build runs it: it imports by the app's aliases, so
`scripts/docs/node-references.ts` loads it with Vite's runner. None of what it imports may import a
component.

| On the page | Comes from |
| --- | --- |
| Title, symbol, group, colour, *Also found as* | the entry in the sidebar (`palette.ts`, `operation/palette.ts`) |
| Description | the entry's `descriptionKey`, the sidebar's hover |
| Inputs and outputs | the model's `ports`, with the words of their hovers; `docs-words.ts` has them for the ports without one, or where a page has to say more |
| Settings | `settings.ts`, from the tables the node's body reads; what each does is in `docs-words.ts` |
| Examples | `examples.ts`: the values in, the settings, the results. The caption is in `docs-words.ts` |

`src-app/i18n/languages/en/docs-words.ts` has the texts only the documentation shows, so the app
doesn't load them. An example's results are worked out by hand or with another implementation, never
copied from the calculator; `examples.test.ts` computes each with the app's evaluator and opens its
document.

### BitsMixer's nodes

`src-app/features/tools/bitsmixer/features/docs/` describes the nodes that aren't ops (File, Input,
the views, Tree, a chain's ports) the same way, as BitsMixer's second reference. The list of them is
`NODE_ENTRIES` (`src-shared/typescript/tools/bitsmixer/node-entries.ts`), which the picker, the sidebar and the search read too.

| On the page | Comes from |
| --- | --- |
| Title, group, colour, description, search words | the entry in `NODE_ENTRIES` |
| Ports | the node as a sheet makes it, so a row of it that adds a port has it on the page |
| Header, toolbar and menu | `controls.ts`: the app's own names of what is there; what each does is in `docs-bitsmixer.ts` |
| What it's for, limits | `docs-bitsmixer.ts`, where `{{keys:tree.up}}` is a shortcut by its id. A limit's number is the constant the app uses |
| Example | `examples.ts`: the nodes, their wires and what each view shows |

To add a node kind:

1. Its entry in `NODE_ENTRIES`, with its group and its page's address.
2. Its controls in `controls.ts`, its texts in `docs-bitsmixer.ts`, and its example in `examples.ts`.

Without any of these it doesn't compile. A node without an example says so there (`withoutExample`).

### The drawings

An op's or a node's card and an example's graph are drawn from data: nothing runs and nothing is measured.
`drawing.ts` says what is in a graph, `drawing-size.ts` how big each node is from the characters in
it, `drawing-layout.ts` where each goes, and `features/docs/drawing.tsx` draws it. `Drawing.tool`
says whose nodes they are, and `TOOL_LOOKS` (`tool-look.tsx`) has each tool's colours, icons and port
shapes, from the tool's own modules. A height in `drawing-size.ts` is also one in `drawing.module.scss`:
change both. A graph a little wider than its frame is drawn smaller, down to 85 %; a wider one
scrolls. A value's long lines are cut to its node; text drawn with block characters, such as a QR
code, keeps its lines, and its node is as wide as they are.

*Open in BitsMixer* and *Open in Words* open the example's document (`example-document.ts`, Words'
`example-graph.ts`), which has the drawing's nodes and a view on each result, by the way the start screen's examples open
([START_SCREEN.md](START_SCREEN.md#the-examples)).

### The plain text

```sh
node scripts/docs/text.mjs                        # every page's address
node scripts/docs/text.mjs encode.base64.encode   # an op, by its id
node scripts/docs/text.mjs operation.shift-left   # a calculator node, by its key in the sidebar
node scripts/docs/text.mjs words/bits-sheet       # a page, by its address or the end of it
```

`renderText` (`text.ts`) writes a page in 80 columns, tables aligned, a drawing as its values. The
composed pages in `docs/en/app` use the same code (`text-format.ts`).

### The static pages

On the web every page's text is in the HTML the server sends, for search engines, a slow connection
and a browser without JavaScript. `npm run build:pages` (`scripts/docs/static-pages.mjs`) makes these
files from a finished `npm run build`, into a folder of their own:

| In `dist-pages/` | What |
| --- | --- |
| `site/help-pages/en/….html` | a page: the app's own `index.html` with the page drawn in `#root`, its title, description and canonical address |
| `site/assets/help-pages-<hash>.css` | the theme and the components' styles, which the app writes itself when it runs |
| `site/sitemap.xml`, `site/robots.txt` | every page's address, and where the sitemap is |
| `reference.json` | every reference page's text form, with its address, id, title and other names. For a command line to carry (`bineye-cli ops --id` has its own copy of the ops' pages, made by `scripts/cli/build-script.mjs`); it isn't put on the server |

`dist/` stays as it was: the service worker's precache is made from it.
In `build.yml` the static pages are an artifact of their own (`…-web-pages`), which only the deploy
takes.

- **Drawing them.** `src-app/features/docs/static/static-pages.tsx` draws the app's frame and the view
  with React's server renderer. Vite builds it for Node with the app's configuration, so the styles'
  and the pictures' names are the app's. What it imports may not need a `document` while it loads.
- **What depends on the reader** (a Mac's keys, their own system first, a wide drawing's scale, the
  place they were at before a reload) is done by a small script inside the page before it's painted,
  `settle.ts`. It uses the same functions as the app. Something new of that kind in a page goes there
  too, or it moves when the app starts.
- **The app starts over it** (`features/help/static-start.ts`): it reads the view and the page's group
  first, then draws the page in place of the static one, at the place the reader is at, with no loader
  and no fade-in. When a part doesn't load, the static page stays: its text and links work. Until the
  app is there the search and the buttons take no press (`inert`); without JavaScript they don't show,
  and what they would unfold does.
- **The addresses** stay as they are, with or without a slash at the end, and no redirect: the
  server's rule (`src-app/public/.htaccess`) answers `/help/en/install` with
  `help-pages/en/install.html`, and any other address under `/help` with the app. The files' own
  addresses are 404. They are cached as `index.html` is: not at all.
- **A page that goes away.** A deploy never deletes a file, so `scripts/docs/retired-pages.mjs`
  compares the site's sitemap with the new version's pages, and puts an empty file in the place of
  each that is gone. The server's rule passes an empty
  file by, so the app answers, and says there is no such page.
- **Search engines** are asked to leave the test site out by its host name, in `.htaccess`
  (`X-Robots-Tag: noindex`).
- **Offline** the service worker gives the app for every address, with the documentation's chunks from
  its precache. The static pages aren't in it.

The script fails when a page of the site has no static page, when one lacks a word of its text form or
its title, and when one names a style or a file that isn't there. `checks.yml` runs it on every pull
request.

## Adding a guide

1. Write `docs/en/guides/<section>/<name>.mdx`. The section is a tool's name, `install` or `app`; the
   name is the address: `a-z`, `0-9` and `-`.
2. Start it with its title, its description (the line under the title, in the search and on the
   cards), its place among the section's guides, and words people may search for:

   ```
   ---
   title: A number, bit by bit
   description: Type a number, read it in four bases, and change it one bit at a time.
   order: 1
   words: tutorial, binary, hexadecimal
   ---
   ```

3. Write it in Markdown, with headings of level 2 and 3, and the components below. Try every step in
   the app.
4. Run `npm run check-docs`. It names the file and line of what it finds.

No code changes: the contents, the search and the checks follow the folder.

A guide stays a text, so it has limits, and the check names the file and line of what breaks one:

- only the components below, their properties written out (`id="encode.hex.decode"`), each once;
- no imports, exports or `{expressions}`;
- no check boxes (`- [ ]`);
- a title and a description in plain words, each once: no Markdown in them and no quotes around them.

| Component | Shows |
| --- | --- |
| `<Op id="encode.hex.decode" />` | the op's name, a link to its page; it stands in a line of text |
| `<OpCard id="…" />` | the op's node with its ports, and what it does |
| `<Operation id="shift-left" />`, `<Node id="selector.bit-range" />` | the name of an operation or a node of any tool, a link to its page (`words/…` or `bitsmixer/…` before a name both tools have); it stands in a line of text |
| `<NodeCard id="operation.shift-left" />` | a node of any tool with its ports, and what it does |
| `<Example op="…" id="…" />` | one of the op's examples, drawn, with *Open in BitsMixer* |
| `<Keys id="chain.collapse" />` | a shortcut of the app, by its id in `SHORTCUTS` or `CONTROL_KEYS`, as the reader's system writes it; it stands in a line of text |
| `<Keys keys="Ctrl+S" />` | the same for keys that aren't the app's, such as the browser's |
| `<Setting id="…" />` | a setting's name, a link to its section of the settings screen; the id is the row's `data-setting` there |
| `<Note>…</Note>` | a remark in a frame |
| `<Picture src="…" caption="…" />` | a PNG beside the guide, with its caption |

A link to another page is its address (`/help/en/install/windows`), and one to a heading ends with
the heading's id (`#adding-a-guide`). The app's own pages (`/settings`, `/help/whats-new`) are linked
without a heading: the check can't know theirs.

### A guide's picture

Every node or row in it is whole, with an even margin around them all, and the nodes stand close
together: the page is at most 820 px wide, and a wide picture is hard to read there. It's taken at a
device scale of 2 and shows at half its pixels, so it stays sharp when a press opens it larger.

A script takes every picture, from its **scene**: a document that BinEye opens, and a few lines in
`scripts/docs/pictures/scenes.mjs` with what is done after that and which part of the page to take. It
needs the web engine in `build/bm-wasm` and Chrome Beta, or another Chrome with `--chrome <path>`, which
macOS and Linux always need. It starts the dev server and the browser itself:

```sh
npm run docs:pictures                       # all of them, in three to four minutes
npm run docs:pictures -- chains diff        # these two
npm run docs:pictures -- --write            # the changed and the new ones go into the guides
```

It says of each picture whether it's the same, changed or new. For a changed one it says how much, and
where the old one, the new one and their difference are, one under the other (`build/docs-pictures`).
Look at them before you write them: a picture has to fit the steps beside it. A picture that couldn't
be taken is listed with the reason, the others are still taken, and the script ends with 1. Without the
app or Chrome it ends at once.

**To add one:**

1. Make the document in BinEye and save it as
   `scripts/docs/pictures/<section>/<name>.bitsmixer.bineye` or `.words.bineye`. The picture gets the
   same name. Keep it small, and have it hold all it can: the nodes' places and sizes, the values, the
   settings, and its files embedded, not linked.
2. Add `'<section>/<name>': {}` to `scenes.mjs`. That takes all nodes of the first sheet. The top of
   the file lists what else a scene can say, for a menu that is open or a row that is selected.
3. `npm run docs:pictures -- <name> --write`, and look at the PNG.
4. Put `<Picture src="<name>.png" caption="…" />` in the guide. `npm run check-docs` fails for a
   picture without a scene, and for a scene that no page shows.

Each scene starts the app anew, without animations, a caret or a pointer over it, and is taken once the
engine is at rest and nothing on the page moves, so the pictures come out the same each time on one
computer. Fonts are drawn differently on another one: **CI doesn't compare them**, and a run on another
system than Windows shows every picture as changed.

The pictures are of the dark mode, the one the app has. A scene's run takes the mode as a parameter:
`MODES` in `scripts/docs/pictures/files.mjs` lists them, and `pictureFile` beside it names the files.
When the app gets its light look, in 4.5.0, `light` goes into that list, and each scene also gives
`<name>.light.png`. What is left then is `<Picture>`, which has to show the one of the page's mode.

## Adding a component

1. Its data in `DocComponentData` and its entry in `DOC_COMPONENTS`
   (`src-shared/typescript/docs/components.ts`): the properties it takes, what the build looks up for
   them, and its plain text.
2. How the app draws it in `DOC_VIEWS` (`src-app/features/docs/doc-components.tsx`).
3. A line in the table above.

Without either of the first two it doesn't compile. What a component names (an op, a file) is looked
up in the build, so a wrong name stops it.

## Adding a tool's section

A tool in `TOOLS` (`src-shared/typescript/domain/tools.ts`) doesn't compile until `sections.ts` has
its section: its place in the contents, and what fills its reference (`'ops'`, `'nodes'`, or `null`
when it has none). Its title and its line on the first page are in `src-app/i18n/languages/en/docs.ts`,
and its guides go in `docs/en/guides/<tool>/`.

A tool with nodes on sheets describes them as `NodesReference` in its own folder, as Words does, and
`scripts/docs/site.ts` reads it. How its nodes look in a drawing is its entry in `TOOL_LOOKS`, without
which it doesn't compile. A reference made from something else is a new `ReferenceKind`, with its
builder in `REFERENCES` (`src-shared/typescript/docs/site.ts`).

## Checks

| What | Where |
| --- | --- |
| The guides' limits; every op and example named exists; every link leads to a page, and to a heading of it (`https://` links aren't opened); every public op has a page; every node, operation and bits sheet operation has a page or a row, a description and an example; every shortcut has its row with its words; every page has a text form; every picture has its scene, and every scene its page; an error's value with a name of three letters or fewer has words | `npm run check-docs` (in `npm run check`), and the build |
| A link to a heading of a Markdown page, between the pages of `docs/en` or from the sources (`docs/en/architecture/HOST.md#bindings`, or the page's name alone), finds the page and the heading | `npm run check-docs` too (`scripts/docs/check-anchors.ts`) |
| Every page draws in the app; every example's document is one BitsMixer reads | `docs-pages.test.tsx` |
| Every page has a static one, with its title and all the words of its text form | `npm run build:pages`, after `npm run build` |
| Every example of Words gives what it says, computed by the app's evaluator | `examples.test.ts` in `words/features/docs/` |
| Every example of BitsMixer's other nodes has a valid document with the nodes drawn | `docs-pages.test.tsx` |
| Every setting on the settings screen is on the page, with its name, and the other way round | `settings-docs.test.tsx` |
| Every command and tool has a reference entry found by name | `headless-pages.test.ts` |
| The command-line and agent guides' examples give the results shown | `node scripts/cli/check-guides.mjs --program <bineye-cli> --work <new folder>` |
| *Documentation* in a node's menu opens a page that exists, for every op, node kind and calculator entry | `node-menu-pages.test.ts` |
| The addresses, the contents, the search | `docs-view.test.tsx`, `search.test.ts`, `address.test.ts` |
| The guides' pictures show the app as it is | `npm run docs:pictures`, by hand: [A guide's picture](#a-guides-picture). CI has other fonts, so it can't compare them |
| Every example of BitsMixer, opened from its page, gives the results it says; a view in a node's example shows what is drawn | `node scripts/docs/check-examples.mjs`: in Chrome Beta, by hand, with the dev server up |

`node scripts/docs/affected.mjs` lists what a changed op or node may make untrue in the guides and the
examples ([LIFECYCLE.md](LIFECYCLE.md#changing-or-fixing-one)).

Run the last one when an example, the drawing's layout or the way an example opens changes.

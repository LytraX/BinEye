# Adding, changing and removing an op or a node

What has to be done, from the idea to the pull request, so that the code, the documentation and the
examples say the same. How each thing is done is on the page the line links.

The **Checked** column says what fails when a line is forgotten. **You** means that nothing does: a
person, or an AI tool, has to look.

| | Is | Lives in |
| --- | --- | --- |
| **An op** | a BitsMixer operation the engine runs | `src-shared/ops/<category>/<name>/` |
| **A BitsMixer node** | a File, an Input, a view, a Tree: what isn't an op | `src-app/features/tools/bitsmixer/` |
| **A Words node or operation** | a node of the calculator | `src-shared/typescript/tools/words/node-types/` (what it does), `src-app/features/tools/words/` (how it looks) |

## Adding one

| To do | Checked |
| --- | --- |
| An issue with a yes ([CONTRIBUTING.md](../../../CONTRIBUTING.md)) | You |
| Look whether an op that exists can do it with one more parameter | You |
| **Build it.** An op: [How to add an op](bitsmixer/ENGINE.md#how-to-add-an-op). A Words node: [Adding a kind](sheets/calculator/NODE_KINDS.md#adding-a-kind). A BitsMixer node: [The node kinds](bitsmixer/UI.md#the-node-kinds) | The compiler, for what it can't do without |
| **Tests** against values from outside BinEye | An op without vectors fails; where they come from: you |
| **What a document stores** of it can still be read by every later version ([The writer's rules](bitsmixer/DOCUMENT.md#the-writers-rules), [Words' format](formats/DOCUMENT_V2.md)) | The format tests, for what released versions wrote; the rest: you |
| **The words people search by**: an op's `aliases`, an entry's search words. Other names, the standard's name, what it's for | You |
| **Its page.** It makes itself from the op's or the node's own files. Read it: `node scripts/docs/text.mjs <id>` | That there is one: `npm run check-docs`. That it's true and clear: you |
| **Its examples**: an op one to four ([An op's examples](bitsmixer/ENGINE.md#an-ops-examples-examplesjson)), a node at least one ([DOCS.md](DOCS.md#words-reference)) | `check-op-docs`, the compiler. Their results: the engine's tests, Jest |
| **Open each example** from its page in the app, and look | `node scripts/docs/check-examples.mjs` compares the results; how it looks: you |
| **A guide, or a line in one**, when it needs it ([below](#does-it-need-a-guide)) | You |
| **A new library**: its license and the notices ([How to add an op](bitsmixer/ENGINE.md#how-to-add-an-op)) | CI |
| **Every host**: the desktop, the web, VS Code ([HOST.md](HOST.md)). One that can't do it says so in words | You |
| **Headless**: say which values, outputs and Checks the command line and the agents' servers can get from the op or node, and what needs the app. For a node, also give the size and port positions the agent uses to place it ([MCP.md, Layout](MCP.md#editing-a-document)) | You, and the layout tests in `mcp/` |
| A line in [CHANGELOG.md](../../../CHANGELOG.md) | You |

## Changing or fixing one

Start with what the change touches:

```sh
node scripts/docs/affected.mjs                       # the ops this branch changed
node scripts/docs/affected.mjs text.encoding.decode  # an op
node scripts/docs/affected.mjs bitsmixer/monitor.hex operation.add   # nodes: they have to be named
```

It lists the page, the guides that name it or quote its errors, their pictures, the other ops'
examples that run it and the start screen's examples with it. It changes and judges nothing.

| To do | Checked |
| --- | --- |
| **A fix starts with a test that fails**: for an op a vector, its expected value from outside the engine | You |
| **Look at its relatives**: the inverse, the ops of its folder, the code they share. The same mistake is often there too | You |
| **The version** of an op counts releases, not changes ([Versions](bitsmixer/ENGINE.md#how-to-add-an-op)) | `check-version-bump.mjs` |
| **A stored value keeps its meaning**, and a new parameter's default does what the op did before ([The writer's rules](bitsmixer/DOCUMENT.md#the-writers-rules)) | You |
| **Its texts**: the descriptions, tooltips, errors and the examples' captions are still true | You |
| **Its examples**: results that changed, and whether the new behaviour deserves one | Results: the tests. A new one: you |
| **Other ops' examples** that run it: their results and captions | Results: the tests. Captions: you |
| **The guides**: read each listed place, and do its steps in the app when the behaviour or the look changed | That what they name exists: `npm run check-docs`. The text: you |
| **The guides' pictures**: when a guide that names it has one, `npm run docs:pictures -- <name>` says whether it changed. Look at the difference, and write the new one with `--write` ([A guide's picture](DOCS.md#a-guides-picture)) | That a picture has its scene: `npm run check-docs`. The rest: you |
| **The start screen's examples**: values and pictures ([START_SCREEN.md](START_SCREEN.md#the-examples)) | Words' values: Jest. BitsMixer's: `node scripts/examples/check-values.mjs`, by hand. Pictures: you |
| **The architecture pages** that describe it | You |
| **The changelog**: a line, under *Fixed* when a released version had the bug. For something not released yet, correct the line that introduces it, or write none. A wrong result says what was wrong, so people know which of theirs to check | You |

## Renaming or removing one

- **An id is for good.** Documents name it, so it's never renamed, used again for something else, or
  removed once a release had it. One that no release had can go.
- **A title can change.** Keep the old one among the search words. Guides that name the op by its
  component follow by themselves; their pictures and the texts beside them don't: run `affected.mjs`.
- **A better op beside an old one:** the old one stays and works as it did. Its description names the
  new one.
- **An op's folder is part of its page's address.** Moving it changes the address, and links from
  outside then lead to a page that isn't there: leave it where it is.

## Does it need a guide?

Every op and node has its page. A guide is for a task, not for a feature:

- **A new guide** when it makes a kind of work possible that no guide shows, or when people need
  several ops or nodes together to use it.
- **A line in a guide that exists** when it does a step of that guide better, or belongs in a list
  there (the views in `views.mdx`, the limits in `limits-and-memory.mdx`).
- **Nothing** when it's one more of a kind, as another hash is. Its page and its examples are enough.

A pull request that leaves one out says why in a sentence. How a guide is written:
[Adding a guide](DOCS.md#adding-a-guide).

## Before the pull request

1. `npm run check`, and for an op [the engine's checks](bitsmixer/ENGINE.md#the-checks-and-how-to-run-them-locally).
2. `node scripts/docs/affected.mjs` once more, and every line of it read.
3. The pull request says what was looked at by hand, and what wasn't.

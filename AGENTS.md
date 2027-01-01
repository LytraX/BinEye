# AGENTS.md

For people who work on BinEye with AI tools, and for the tools. These are the rules a review of a
pull request checks; [CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

- **Build and check before you open it.** `npm run check` passes, the code is formatted
  ([Development, Checks](docs/en/setup/development.md#checks)), and what CI runs passes:
  [CI checks](docs/en/setup/ci.md).
- **An op is a folder** under `src-shared/ops/<category>/<name>/` with its spec, texts, code,
  vectors and examples: [How to add an op](docs/en/architecture/bitsmixer/ENGINE.md#how-to-add-an-op).
- **Adding, changing or removing an op or a node** has a list of what goes with it: its page, its
  examples, the guides it touches. Go through it:
  [Adding, changing and removing](docs/en/architecture/LIFECYCLE.md).
- **Vectors come from an independent source**: a standard, another implementation, a value worked
  out by hand. Never copy the op's own output into its expected values (same page).
- **Versions count releases.** An op that changed since the last release is at that release's
  version + 1, however often it changed; `check-version-bump.mjs` says which number it needs
  ([How to add an op](docs/en/architecture/bitsmixer/ENGINE.md#how-to-add-an-op), "Versions").
- **A comment says what the code can't show**: why, a pitfall, a limit from outside. None that
  repeats the code, no task numbers, no history of fixes ([Development, Comments](docs/en/setup/development.md#comments)).
- **No organization is named as the reason for anything**, in code, comments, docs or texts. A
  standard is cited plainly (RFC 8259, FIPS 197).
- **No new dependency without the maintainer's yes:** contributors open an issue first, and the
  maintainer decides. Its license must be on the list in `scripts/bitsmixer/check-licenses.mjs`,
  and `node scripts/third-party-notices.mjs` updates the notices.
- **Texts people read go through i18n** (`src-shared/typescript/i18n/`), never written in a component:
  [The code's structure, In every file](docs/en/architecture/STRUCTURE.md#in-every-file).
- **A colour is a role of the app's table**, with both dark and light values, plain values must never be
  written in a stylesheet/component: [Colours](docs/en/architecture/COLOURS.md).
- **Code goes where the structure says**, and a helper that exists is used rather than written
  again: [The code's structure](docs/en/architecture/STRUCTURE.md).
- **A change to what BinEye saves** keeps the format tests passing:
  [Formats](docs/en/architecture/formats/README.md). Test fixtures are files written by released
  versions, never snapshots of what the current code writes.
- **Commit subjects are `type(scope): what changed`**, at most 100 characters. A body only for what
  the subject and the diff can't show, such as a bug's cause:
  [CONTRIBUTING.md, Commit messages](CONTRIBUTING.md#commit-messages).
- **A change users see gets a line in [CHANGELOG.md](CHANGELOG.md)**, in the same pull request.
  It compares with the last release: what changes in a feature that isn't released yet goes into the line
  that introduces the feature, never under *Changed* or *Fixed*.
- **Tests never touch your own app data**: give a test its own profile and data folder.

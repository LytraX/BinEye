# Contributing to BinEye

Thank you for helping. This page says how a bug report, an idea and a pull request reach BinEye.

## Bugs and ideas

Both are [issues](https://github.com/LytraX/BinEye/issues/new/choose). Look first whether one is
already open; if so, add what you know there.

**A good bug report** has the BinEye version (Settings, About), where it runs (Windows, macOS,
Linux, the web in which browser, VS Code), the steps that lead to the problem, what you expected and
what you saw. A small document that shows it helps most. A document holds everything that was put
in it, keys and passwords included: attach only one you can share.

**A good request for an op** says what it does, the specification it follows (a standard, an RFC,
a format's documentation), an example with its input and its output, and what people use it for.

Security problems don't go in an issue: [SECURITY.md](SECURITY.md).

## Pull requests

- **A new op or feature starts with an issue**, and waits for a yes there before the work starts.
  A fix with a test can come directly.
- **One subject per pull request.**
- **Every one needs** the checks CI runs to pass ([Development](docs/en/setup/development.md),
  [CI checks](docs/en/setup/ci.md)), tests for what it changes, and a line in
  [CHANGELOG.md](CHANGELOG.md) when users see the change.
- **A new op needs besides:** test vectors from an independent source (the standard's own, another
  implementation's, never the op's own output), its texts and its documentation, and a library
  only under a license from the list in
  [`scripts/bitsmixer/check-licenses.mjs`](scripts/bitsmixer/check-licenses.mjs). How an op is
  made: [ENGINE.md, How to add an op](docs/en/architecture/bitsmixer/ENGINE.md#how-to-add-an-op).
- **Adding or changing an op or a node** touches its documentation, examples and guides too. All of it
  is in one list: [Adding, changing and removing](docs/en/architecture/LIFECYCLE.md).
- **No new dependency without the maintainer's yes:** open an issue first, and the maintainer decides.

The maintainer may change a pull request before merging it, or close it when it doesn't fit
BinEye, with a short reason.

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org): `type(scope): what changed`.

- **Types:** `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `revert`.
- **Scope**, optional: the part it touches, such as `bitsmixer`, `calculator`, `words`, `desktop`,
  `vscode`, `windows`, `macos`, `linux`.
- **The subject** is one change in plain words, at most 100 characters, with no full stop.
- **The body** is optional, and most commits need none. Write one for what the subject and the diff
  can't show: what caused a bug, why it's done this way and not the obvious one, a limit or an effect
  someone will meet later.

For example: `fix(bitsmixer): same error offset for a damaged zstd block however it is read`.

## AI tools

AI tools are fine. Whoever opens the pull request has read it, has run it, and answers for it:

- **You can explain it.** Questions in a review are for you, not for your tool.
- **Expected values in tests come from a standard or another implementation,** never from an AI's answer.
- **A pull request that nobody has read or run is closed** without a review.

You don't have to say whether you used AI: the rules are the same either way. [AGENTS.md](AGENTS.md) holds the rules a review checks, for you and for your tools. [AI.txt](AI.txt) is the author's own statement on how BinEye was made.

## The license of a contribution

By opening a pull request you confirm that you have the right to contribute this work, and you license it under BinEye's license, the terms in NOTICE.md included. You keep your copyright.

## Forks

A fork is welcome, under its own name: [NOTICE.md](NOTICE.md) says what that means.

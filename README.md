# BinEye

BinEye is for looking into data and working on it, byte by byte and bit by bit.

In **BitsMixer** you put a file, a text or some bytes on a sheet and wire them through operations:
decode them, decrypt them, hash them, read the format they're in. You see the result of every step,
and a Check tells you when one isn't what you expected. It's inspired by the awesome
[CyberChef](https://gchq.github.io/CyberChef/).

In **Words** you take a number apart: its bits, its bytes, its other bases, the float or the colour
it makes. On a calculator sheet you wire numbers together and watch the result change as you edit.

It runs on Windows, macOS and Linux, in VS Code and in the browser, and works offline. The first
BinEye came out in 2007, built from a tool written in 1999. The early story is on
[my blog](https://lytrax.io/blog/projects/bineye), and [AI.txt](AI.txt), my statement on AI, tells the
rest.

![A BitsMixer sheet: a Base64 text decoded and read as JSON, and a Check on the note inside it](src-vscode/images/bitsmixer-app.png)

## Get it

- **Windows** 10 or newer, x64 and ARM64: the
  [Microsoft Store](https://apps.microsoft.com/detail/9n9n3k1xxc7k), or the installer or the
  portable exe ([x64 installer](https://bineye.lytrax.io/downloads/win64-installer),
  [x64 portable](https://bineye.lytrax.io/downloads/win64-portable),
  [ARM64 installer](https://bineye.lytrax.io/downloads/win-arm64-installer),
  [ARM64 portable](https://bineye.lytrax.io/downloads/win-arm64-portable)).
  [Install notes](docs/en/setup/windows-install.md).
- **macOS** 12 or newer: [Apple Silicon](https://bineye.lytrax.io/downloads/macos-arm64),
  [Intel](https://bineye.lytrax.io/downloads/macos-x64). [Install notes](docs/en/setup/macos-install.md).
- **Linux**, x64: the [Snap Store](https://snapcraft.io/bineye) (`sudo snap install bineye`) or
  the [AppImage](https://bineye.lytrax.io/downloads/linux-x64-appimage).
  [Install notes](docs/en/setup/linux-install.md).
- **VS Code:** [BinEye in the Marketplace](https://marketplace.visualstudio.com/items?itemName=lytrax.bineye),
  or search for BinEye in the Extensions view. [Other editors](docs/en/setup/vscode-install.md).
- **The web:** [bineye.lytrax.io](https://bineye.lytrax.io), which installs as an app and works
  offline once loaded. [How to install it](docs/en/setup/pwa-install.md).
- **The command line:** `bineye-cli`, for scripts, servers and CI, on Windows, macOS and Linux.
  [Install notes](docs/en/setup/cli-install.md).

What changed in each version: [CHANGELOG.md](CHANGELOG.md).

## Build it

You need Node 24 or newer:

```sh
npm ci
npm ci --prefix src-vscode   # the VS Code extension's tools, for the type-check
npm run dev                  # the dev server, http://localhost:5173/
npm run check                # type-check, lint and tests
```

BitsMixer's WebAssembly engine, the desktop app and the VS Code extension each need a little more:
[Development](docs/en/setup/development.md) has every step, and the release builds.

Bugs and ideas go to the [issues](https://github.com/LytraX/BinEye/issues), and pull requests are
welcome: [CONTRIBUTING.md](CONTRIBUTING.md) says how. Security problems are reported in private:
[SECURITY.md](SECURITY.md).

## Yours to use

BinEye is free to use, on every platform and for any purpose, at work too. What you make with it is
yours: your documents and the files you export belong to you, and BinEye claims no right to them.
The file formats BinEye saves are open, for any program to read and write.

## License

BinEye is free software under the GNU Affero General Public License, version 3
([LICENSE.txt](LICENSE.txt)), with the additional terms in [NOTICE.md](NOTICE.md): a changed
version goes under a name and an icon of its own, and the BinEye name and logo aren't part of the
license. BinEye includes software and data by others, under their own licenses:
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

Copyright (c) 2007–2026 Christos Lytras.

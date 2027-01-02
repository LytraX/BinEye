# bineye-cli - Install Guide

`bineye-cli` is BinEye's command-line program, for scripts, servers and CI. It runs BitsMixer and Words documents without a window and prints their results, and with `bineye-cli mcp` it gives an AI agent BinEye's tools on a machine without the app. It is one file, with nothing to install beside it, for Windows, macOS and Linux.

You don't need it to use the app: on a computer with BinEye, an agent uses the app itself (Settings → Agents).

## Download

| System                           | Download                                                                         |
| -------------------------------- | -------------------------------------------------------------------------------- |
| Windows 10 or newer, x64         | [bineye-cli for Windows x64](https://bineye.lytrax.io/downloads/cli-win64)       |
| Windows 10 or newer, ARM64       | [bineye-cli for Windows ARM64](https://bineye.lytrax.io/downloads/cli-win-arm64) |
| macOS 12 or newer, Apple Silicon | [bineye-cli for macOS arm64](https://bineye.lytrax.io/downloads/cli-macos-arm64) |
| macOS 12 or newer, Intel         | [bineye-cli for macOS x64](https://bineye.lytrax.io/downloads/cli-macos-x64)     |
| Linux, x64                       | [bineye-cli for Linux x64](https://bineye.lytrax.io/downloads/cli-linux-x64)     |

Each download has one folder, `bineye-cli-<version>-<system>`, with the program, its license, the third-party notices and a short `README.txt`.

## Install on Windows

```powershell
winget install LytraX.BinEye.CLI
```

Open a new terminal, and `bineye-cli --version` answers. `winget upgrade LytraX.BinEye.CLI` brings a newer version.

Without winget, unpack the `.zip` (right-click → **Extract All**), or in PowerShell:

```powershell
Expand-Archive .\bineye-cli-4.4.0-win64.zip -DestinationPath $HOME\Tools
```

To run it from any folder, add its folder to your `PATH`: **Settings → System → About → Advanced system settings → Environment Variables**, select **Path** under your user's variables, **Edit → New**, and enter the folder, such as `C:\Users\you\Tools\bineye-cli-4.4.0-win64`. Open a new terminal, then:

```powershell
bineye-cli --version
```

It needs no Visual C++ runtime and no WebView2. It isn't signed, so SmartScreen may warn the first time: **More info → Run anyway**.

## Install on macOS

macOS refuses a program that isn't notarized when a browser downloaded it, in Terminal too. Download it with `curl` instead, which doesn't mark the file:

```bash
curl -LO https://bineye.lytrax.io/downloads/cli-macos-arm64
tar -xzf cli-macos-arm64
```

(`cli-macos-x64` on an Intel Mac.) If you downloaded it with a browser, unpack it and remove the mark from the program:

```bash
tar -xzf ~/Downloads/bineye-cli-4.4.0-macos-arm64.tar.gz
xattr -d com.apple.quarantine bineye-cli-4.4.0-macos-arm64/bineye-cli
```

To run it from any folder, move it to a folder on your `PATH`:

```bash
sudo mkdir -p /usr/local/bin
sudo mv bineye-cli-4.4.0-macos-arm64/bineye-cli /usr/local/bin/
bineye-cli --version
```

## Install on Linux

It runs on Ubuntu 22.04, Debian 12 and newer, and other distributions with glibc 2.35 or newer, x64. It needs nothing else: no desktop, GTK or other package, so it runs on servers and in containers too. Distributions with musl, such as Alpine, can't run it.

```bash
curl -LO https://bineye.lytrax.io/downloads/cli-linux-x64
tar -xzf cli-linux-x64
mkdir -p ~/.local/bin
mv bineye-cli-4.4.0-linux-x64/bineye-cli ~/.local/bin/
bineye-cli --version
```

Ubuntu and Debian have `~/.local/bin` on the `PATH` once it exists, after the next login.

## Check your download

The latest release's `SHA256SUMS` lists the SHA-256 of each file: https://bineye.lytrax.io/downloads/SHA256SUMS (an older version's is in its folder, `downloads/<version>/SHA256SUMS`). The printed hash must equal the file's line there.

- Windows, in PowerShell: `Get-FileHash .\bineye-cli-4.4.0-win64.zip`
- macOS: `shasum -a 256 bineye-cli-4.4.0-macos-arm64.tar.gz`
- Linux: `sha256sum bineye-cli-4.4.0-linux-x64.tar.gz`

A file downloaded with `curl -LO` from the links above has the link's name, such as `cli-linux-x64`: check that file, under that name.

## Use it

```bash
bineye-cli --help
bineye-cli run document.bitsmixer.bineye
```

`bineye-cli <command> --help` says more about each command.

[Run a document from the command line](/help/en/guides/app/run-a-document) shows how to find its inputs and outputs, set values and save results.

## Uninstalling

Delete the program, and the folder you unpacked it into.

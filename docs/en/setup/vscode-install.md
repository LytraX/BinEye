# BinEye for VS Code

The BinEye extension opens BinEye's documents in VS Code, each in an editor of its own: **Words documents** (`*.words.bineye`), with number and calculator sheets, and **BitsMixer documents** (`*.bitsmixer.bineye`).

## VS Code (Marketplace)

**[BinEye in the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=lytrax.bineye)** - or search for *BinEye* in the Extensions view (`Ctrl+Shift+X`). VS Code keeps the extension up to date automatically.

## Other editors (Open VSX)

Editors that use the open extension registry - VSCodium, Cursor, Windsurf - install from **Open VSX**: [open-vsx.org/extension/lytrax/bineye](https://open-vsx.org/extension/lytrax/bineye), once BinEye is listed there. While it isn't, use the file below.

## Install from the `.vsix` file (offline)

Download the latest extension package: https://bineye.lytrax.io/downloads/vsix (an older version's is in its folder, `downloads/<version>/bineye-<version>.vsix`). Then in VS Code:

1. Open the Extensions view, click the **⋯** menu at the top.
2. Choose **Install from VSIX…** and pick the downloaded file.

Check the download against https://bineye.lytrax.io/downloads/SHA256SUMS: `Get-FileHash` in PowerShell, `shasum -a 256` on macOS, `sha256sum` on Linux.

## After installing

Open a `*.words.bineye` or `*.bitsmixer.bineye` file and it opens in BinEye. To make one, run **BinEye: New Words Document** or **BinEye: New BitsMixer Sheet** from the Command Palette (`Ctrl+Shift+P`). **BinEye: Open Documentation** opens the guides and the reference in a tab.

The extension works offline, the documentation included.

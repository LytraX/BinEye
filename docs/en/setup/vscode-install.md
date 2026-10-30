# BinEye for VS Code

The BinEye extension opens **BinEye Words documents** (`*.words.bineye`) in VS Code, with number and calculator sheets inside the editor.

## VS Code (Marketplace)

**[BinEye in the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=lytrax.bineye)** - or search for *BinEye* in the Extensions view (`Ctrl+Shift+X`). VS Code keeps the extension up to date automatically.

## Other editors (Open VSX)

Editors that use the open extension registry - VSCodium, Cursor, Windsurf - install from **Open VSX**: [open-vsx.org/extension/lytrax/bineye](https://open-vsx.org/extension/lytrax/bineye), once BinEye is listed there. While it isn't, use the file below.

## Install from the `.vsix` file (offline)

Every release's download folder has the extension package, e.g. https://bineye.lytrax.io/downloads/2.0.0/bineye-2.0.0.vsix (the version number is the folder your browser downloads from). Then in VS Code:

1. Open the Extensions view, click the **⋯** menu at the top.
2. Choose **Install from VSIX…** and pick the downloaded file.

Check the download against the `SHA256SUMS` file in the same folder: `Get-FileHash` in PowerShell, `shasum -a 256` on macOS, `sha256sum` on Linux.

## After installing

Open or create a `*.bineye` file and it opens in BinEye. The extension works offline.

# BinEye for Windows - Install Guide

BinEye runs on **Windows 10 or newer, 64-bit** - on **x64** (Intel, AMD) and on **Windows on ARM (ARM64)**. Both builds are native for their architecture; on an ARM PC the x64 build also works, under emulation. There are three ways to get it.

## Which one is for my PC?

Open **Settings → System → About** and look at **System type**:

| System type says | Your PC is | Download |
| --- | --- | --- |
| "64-bit operating system, **x64**-based processor" | x64 | the **x64** files below |
| "64-bit operating system, **ARM**-based processor" | ARM64 | the **ARM64** files below |

The **Microsoft Store** needs no choice: it always gives your PC the package built for it.

## Microsoft Store (recommended)

**[Get BinEye from the Microsoft Store](https://apps.microsoft.com/detail/9n9n3k1xxc7k)**

The Store version is signed by Microsoft and **updates itself**; nothing warns you when you install or run it. Use the Store unless you specifically want the plain files below. Since 2.1.0 the Store has a native ARM64 package next to the x64 one and picks the right one per device.

## Installer (from bineye.lytrax.io)

- x64 PC: [Download the installer](https://bineye.lytrax.io/downloads/win64-installer) (`BinEye-<version>-win64-installer.exe`)
- ARM64 PC: [Download the ARM64 installer](https://bineye.lytrax.io/downloads/win-arm64-installer) (`BinEye-<version>-win-arm64-installer.exe`)

The installer puts BinEye under your user (no admin needed) and links `.bineye` documents to it. It carries the Visual C++ runtime, so nothing else has to be installed. The ARM64 installer refuses to run on an x64 PC (the ARM64 exe cannot run there) and points at the x64 download instead.

## Portable (from bineye.lytrax.io)

- x64 PC: [Download the portable exe](https://bineye.lytrax.io/downloads/win64-portable) (`BinEye-<version>-win64-portable.exe`)
- ARM64 PC: [Download the ARM64 portable exe](https://bineye.lytrax.io/downloads/win-arm64-portable) (`BinEye-<version>-win-arm64-portable.exe`)

The portable exe is one self-contained file: keep it anywhere and double-click it. No install.

## "Windows protected your PC"

The installer and the portable exe are **not signed** with a code-signing certificate (a certificate is a paid yearly product; the Store signs BinEye for free, which is why the Store is the recommended way). SmartScreen therefore warns the first time you run either file:

1. On the blue **"Windows protected your PC"** window click **More info**.
2. Click **Run anyway**.

Your browser may also call the download "harmful" - choose **Keep** to keep it. The warning is about the missing signature, not about the file. If you want certainty before running anything, check the download against its published checksum, below.

## Check your download

The latest release's `SHA256SUMS` lists the SHA-256 of each file: https://bineye.lytrax.io/downloads/SHA256SUMS (an older version's is in its folder, `downloads/<version>/SHA256SUMS`).

In PowerShell, in the folder you downloaded to:

```powershell
Get-FileHash .\BinEye-4.4.0-win64-installer.exe
```

The printed hash must equal the line of that file in `SHA256SUMS`.

## After installing

BinEye opens `*.bineye` documents and works with no network; your documents stay on your device. It asks for its newest version if you say yes, and it sends the HTTP requests you make, when you press Send: [Privacy Policy](https://bineye.lytrax.io/docs/en/app/privacy-policy.html).

## Updating while an AI agent uses BinEye

An agent that is set up to use BinEye (Settings → Agents) keeps BinEye running for as long as the agent runs, without a window. Windows can't replace a program that runs, so before an update close BinEye's windows **and** the agents that use it, such as Claude Code:

- **The installer** says "BinEye is in use" and waits: close them, then press **Retry**. **Cancel** leaves the version you have as it was. A silent install (`/S`) doesn't wait: it ends with exit code 2 and changes nothing.
- **The portable exe** can't be overwritten or deleted while it runs. Close them, put the new file in its place under the same name, and the agents find it as before. Under another name or in another folder, copy the setup again from Settings → Agents.
- **The Store version** updates itself; if an update waits, it goes through once they are closed.

If Task Manager still shows **BinEye.exe** after its windows are closed, an agent is what keeps it.

## Uninstalling

Open **Settings → Apps → Installed apps**, find **BinEye** and click **Uninstall** (the Store version uninstalls the same way, or right-click its Start Menu tile → **Uninstall**). The uninstaller removes BinEye with its shortcuts and Start Menu folder, the `.bineye` file association and the debug log it wrote. One thing stays on purpose: the folder **`%APPDATA%\BinEye`** with your session and settings (`storage.json`) - like most apps, an uninstall keeps them in case you install BinEye again. Delete the folder to leave nothing behind.

The **portable exe** is not installed anywhere: delete the file; its debug log is written next to it. Its session lives in the same `%APPDATA%\BinEye` folder as the other versions.

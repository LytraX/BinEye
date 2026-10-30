# BinEye for Windows - Install Guide

BinEye runs on **Windows 10 or newer, 64-bit (x64)**. There are three ways to get it.

## Microsoft Store (recommended)

**[Get BinEye from the Microsoft Store](https://apps.microsoft.com/detail/9n9n3k1xxc7k)**

The Store version is signed by Microsoft and **updates itself**; nothing warns you when you install or run it. Use the Store unless you specifically want the plain files below.

## Installer (from bineye.lytrax.io)

[Download the installer](https://bineye.lytrax.io/downloads/win64-installer)

`BinEye-<version>-win64-installer.exe` installs BinEye for your user (no admin needed) and links `.bineye` documents to it. It carries the Visual C++ runtime, so nothing else has to be installed.

## Portable (from bineye.lytrax.io)

[Download the portable exe](https://bineye.lytrax.io/downloads/win64-portable)

`BinEye-<version>-win64-portable.exe` is one self-contained file: keep it anywhere and double-click it. No install.

## "Windows protected your PC"

The installer and the portable exe are **not signed** with a code-signing certificate (a certificate is a paid yearly product; the Store signs BinEye for free, which is why the Store is the recommended way). SmartScreen therefore warns the first time you run either file:

1. On the blue **"Windows protected your PC"** window click **More info**.
2. Click **Run anyway**.

Your browser may also call the download "harmful" - choose **Keep** to keep it. The warning is about the missing signature, not about the file. If you want certainty before running anything, check the download against its published checksum, below.

## Check your download

Every version's download folder has a `SHA256SUMS` file listing the SHA-256 of each file, e.g. https://bineye.lytrax.io/downloads/2.0.0/SHA256SUMS (the version number is the folder your browser downloads from).

In PowerShell, in the folder you downloaded to:

```powershell
Get-FileHash .\BinEye-2.0.0-win64-installer.exe
```

The printed hash must equal the line of that file in `SHA256SUMS`.

## After installing

BinEye opens `*.bineye` documents and works fully offline; nothing is sent anywhere: [Privacy Policy](https://bineye.lytrax.io/docs/en/app/privacy-policy.html).

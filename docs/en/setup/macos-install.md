# BinEye for macOS - Install Guide

BinEye runs on **macOS 12 Monterey or newer**, with **Safari updated to 16.4 or newer**: the app runs in the system's web engine (WebKit), which Safari updates bring. Software Update keeps both current (Monterey still gets Safari 17.6).

Pick the build for your Mac:

- **Apple Silicon (M1 or newer):** [Apple Silicon build (arm64)](https://bineye.lytrax.io/downloads/macos-arm64)
- **Intel Mac:** [Intel build (x64)](https://bineye.lytrax.io/downloads/macos-x64)

## Install

1. Double-click the downloaded `.zip` to get `BinEye.app`.
2. Drag `BinEye.app` into your **Applications** folder - move it out of Downloads first.

## The first launch

BinEye is **ad-hoc signed, not notarized** - notarization requires a paid Apple developer account. Gatekeeper therefore blocks the first launch ("cannot be opened because the developer cannot be verified"). Nothing is wrong with the app; it is just not registered with Apple. Two ways past it, both work on current macOS (including macOS 26):

**System Settings** (no Terminal): open BinEye and dismiss the warning. Then open **Apple menu → System Settings → Privacy & Security**, scroll to the Security section, find *"BinEye.app" was blocked from use because it is not from an identified developer* and click **Open Anyway**. (macOS 15 and newer no longer have the old Control-click → Open bypass.)

**Terminal**: remove the quarantine flag macOS puts on downloaded files:

```bash
xattr -cr /Applications/BinEye.app
```

**Tip:** type `xattr -cr ` (with the space), drag `BinEye.app` from Finder into the Terminal window, press Enter. Then double-click the app; later launches open normally.

## Check your download

Every version's download folder has a `SHA256SUMS` file with the SHA-256 of each file, e.g. https://bineye.lytrax.io/downloads/2.0.0/SHA256SUMS (the version number is the folder your browser downloads from).

In Terminal, in the folder you downloaded to:

```bash
shasum -a 256 BinEye-2.0.0-macos-arm64.zip
```

The printed hash must equal the line of that file in `SHA256SUMS`.

## After installing

BinEye opens `*.bineye` documents and works fully offline; nothing is sent anywhere: [Privacy Policy](https://bineye.lytrax.io/docs/en/app/privacy-policy.html).

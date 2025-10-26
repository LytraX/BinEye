# BinEye for macOS - Installation Instructions

Since this app is not notarized with Apple, you need to bypass Gatekeeper security.

## Installation Steps

### 1. Extract the App
Double-click the `.zip` file to extract `BinEye.app`

### 2. Move to Applications
**IMPORTANT:** You MUST move the app out of the Downloads folder first!

Drag `BinEye.app` from Downloads to your **Applications** folder (or Desktop)

### 3. Remove Quarantine Flag
Open Terminal and run:

```bash
xattr -cr /Applications/BinEye.app
```

**TIP:** Type `xattr -cr ` then drag `BinEye.app` from Finder into Terminal to auto-fill the path, then press Enter.

### 4. Launch the App
Double-click `BinEye.app` to launch

---

## Why These Steps Are Required

macOS blocks unsigned apps downloaded from the internet with a "quarantine" flag. This flag cannot be removed while the app is in the Downloads folder. Moving it to Applications (or any other location) allows you to remove the quarantine and run the app normally.

---

For more info: https://bineye.lytrax.io/downloads

# BinEye for Linux - Installation Instructions

BinEye is distributed as an **AppImage** - a universal Linux package format that works on all distributions.

## Quick Start

### Method 1: Using Terminal (Recommended)

1. Download `BinEye-{version}-linux-x64.AppImage`
2. Open terminal in the download folder
3. Make it executable and run:
   ```bash
   chmod +x BinEye-*.AppImage
   ./BinEye-*.AppImage
   ```

### Method 2: Using GUI

1. Download `BinEye-{version}-linux-x64.AppImage`
2. Right-click the file → **Properties**
3. Go to **Permissions** tab
4. Check **"Allow executing file as program"** (or similar)
5. Close properties and **double-click** the file to run

**⚠️ IMPORTANT:** If you double-click the AppImage without making it executable first, Ubuntu/Linux will try to "mount" it as a disk image instead of running it. You MUST make it executable first using one of the methods above!

That's it! No installation needed.

## Desktop Integration (Optional)

To add BinEye to your application menu with an icon:

### Automatic Integration
Many desktop environments will offer to integrate the AppImage when you first run it. Click "Yes" or "Integrate" when prompted.

### Manual Integration
If automatic integration doesn't work:

```bash
# Move AppImage to a permanent location
mkdir -p ~/.local/bin
mv BinEye-*.AppImage ~/.local/bin/bineye

# Make executable
chmod +x ~/.local/bin/bineye

# The AppImage will automatically register its desktop entry on first run
~/.local/bin/bineye
```

## Running from Terminal

Add `~/.local/bin` to your PATH (if not already):

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
```

Then you can run:
```bash
bineye
```

## What is AppImage?

AppImage is a portable application format that:
- ✅ Works on **all** Linux distributions
- ✅ No installation or root access required
- ✅ Single file - just download and run
- ✅ Includes all dependencies
- ✅ Doesn't interfere with system packages

## Uninstalling

Simply delete the AppImage file:
```bash
rm ~/.local/bin/bineye
```

If you integrated it, also remove:
```bash
rm ~/.local/share/applications/appimagekit-bineye.desktop
rm -rf ~/.local/share/icons/hicolor/*/apps/appimagekit-bineye.png
```

---

For more info: https://bineye.lytrax.io/downloads

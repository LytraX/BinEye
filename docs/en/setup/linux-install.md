# BinEye for Linux - Install Guide

BinEye comes as an **AppImage** for x64: one file you run directly, no installation.

## Requirements

- **Ubuntu 22.04**, **Debian 12** or newer (anything with glibc 2.34 or newer)
- The system libraries **GTK 3** and **WebKitGTK 4.1**. A stock Ubuntu desktop (22.04, 24.04) already has both; on a minimal install add them:

```bash
sudo apt install libgtk-3-0 libwebkit2gtk-4.1-0
```

(The package names are the same on Debian; other distributions have equivalents.)

[Download BinEye for Linux (x64)](https://bineye.lytrax.io/downloads/linux-x64-appimage)

## Run it

A downloaded AppImage is not executable yet. Make it executable first, or your desktop will try to open it with another program:

```bash
chmod +x BinEye-*.AppImage
./BinEye-*.AppImage
```

Or in the GUI: right-click the file → **Properties** → **Permissions** → tick **Allow executing file as program**, then double-click it.

**If it refuses to start with a FUSE error**, install FUSE:

```bash
sudo apt install libfuse2
```

or run it without FUSE:

```bash
./BinEye-*.AppImage --appimage-extract-and-run
```

## Add it to the applications menu (optional)

Give the file a permanent place:

```bash
mkdir -p ~/.local/bin
mv BinEye-*.AppImage ~/.local/bin/bineye
chmod +x ~/.local/bin/bineye
```

Then create the file `~/.local/share/applications/bineye.desktop`:

```ini
[Desktop Entry]
Type=Application
Name=BinEye
Comment=Manipulate, view and analyze binary data
Exec=/home/YOU/.local/bin/bineye %f
Icon=bineye
Terminal=false
Categories=Development;
MimeType=application/x-bineye;
```

Replace `YOU` with your user name. BinEye appears in the menu (after a logout/login at the latest).

To teach the system that `*.bineye` files are **BinEye documents**, also create the file `~/.local/share/mime/packages/io.lytrax.bineye.xml`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/x-bineye">
    <comment>BinEye document</comment>
    <glob pattern="*.bineye"/>
  </mime-type>
</mime-info>
```

and refresh the two databases:

```bash
update-desktop-database ~/.local/share/applications
update-mime-database ~/.local/share/mime
```

Double-clicking a `.bineye` document now opens it in BinEye (or right-click it → **Open With** → BinEye).

To start it from a terminal, add `~/.local/bin` to your `PATH`:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
bineye
```

## Check your download

The latest release's `SHA256SUMS` lists the SHA-256 of each file: https://bineye.lytrax.io/downloads/SHA256SUMS (an older version's is in its folder, `downloads/<version>/SHA256SUMS`).

In a terminal, in the folder you downloaded to:

```bash
sha256sum BinEye-2.0.0-linux-x64.AppImage
```

The printed hash must equal the line of that file in `SHA256SUMS`.

## Uninstalling

Delete the AppImage file, and the `bineye.desktop` and `io.lytrax.bineye.xml` files if you created them (run the two `update-*-database` commands again afterwards). BinEye keeps no settings of its own, but the browser engine caches its app data in `~/.cache/BinEye` and `~/.local/share/BinEye` — delete those two folders too to leave nothing behind.

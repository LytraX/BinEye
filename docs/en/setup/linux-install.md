# BinEye for Linux - Install Guide

BinEye comes in two forms for x64: a **snap** from the Snap Store - it installs, updates itself
and appears in your applications menu - and an **AppImage**: one file you run directly, no
installation.

## Install the snap

```bash
sudo snap install bineye
```

Start BinEye from the applications grid, or in a terminal:

```bash
bineye
```

- **Requirements:** [snapd](https://snapcraft.io/docs/installing-snapd). It comes preinstalled on
  Ubuntu; the snap brings its own GNOME runtime, so it needs no GTK or WebKit packages from your
  system and runs on any recent distribution.
- **Files:** BinEye is strictly confined - it reads and writes the folders of your home directory
  and removable media, and nothing else. A `.bineye` document outside those folders, the snap
  cannot open it: move it into your home folder first.
- **Its own data:** BinEye keeps its settings under `~/snap/bineye/current/.local/share/BinEye`
  and caches under `~/snap/bineye/current/.cache/BinEye`.
- **Updates:** snapd refreshes snaps automatically (four times a day by default);
  `snap refresh bineye` fetches one right away.

### Open `.bineye` files by double-clicking (one time)

A strict snap may not add its file type to your system, so right after installing, the file
manager does not yet know that `*.bineye` files are BinEye documents. Tell it once (the
definition ships inside the snap):

```bash
mkdir -p ~/.local/share/mime/packages
cp /snap/bineye/current/usr/share/mime/packages/io.lytrax.bineye.xml ~/.local/share/mime/packages/
update-mime-database ~/.local/share/mime
xdg-mime default bineye_bineye.desktop application/x-bineye
```

Double-clicking a `.bineye` file now launches BinEye (reopen already-open file managers for the
change to show). BinEye itself can always open these files through its **Open** menu, with or
without this step.

## Or: run the AppImage

### Requirements

- **Ubuntu 22.04**, **Debian 12** or newer (anything with glibc 2.35 or newer)
- **WebKitGTK 4.1**, and GTK 3, which comes with it. A stock Ubuntu desktop (22.04, 24.04) has both. Where it's
  missing, BinEye says so when you start it, with the command that installs it:

| System | Command |
|---|---|
| Debian, Ubuntu | `sudo apt install libwebkit2gtk-4.1-0` |
| Fedora | `sudo dnf install webkit2gtk4.1` |
| Arch | `sudo pacman -S webkit2gtk-4.1` |
| openSUSE | `sudo zypper install libwebkit2gtk-4_1-0` |

[Download BinEye for Linux (x64)](https://bineye.lytrax.io/downloads/linux-x64-appimage)

### Run it

A downloaded AppImage is not executable yet. Make it executable first, or your desktop will try to open it with another program:

```bash
chmod +x BinEye-*.AppImage
./BinEye-*.AppImage
```

Or in the GUI: right-click the file → **Properties** → **Permissions** → tick **Allow executing file as program**, then double-click it.

**If it says "Cannot mount AppImage"**, your system has no `fusermount`. Install it, from the package `fuse3`
(the older `libfuse2` isn't needed):

```bash
sudo apt install fuse3
```

or run it without FUSE:

```bash
./BinEye-*.AppImage --appimage-extract-and-run
```

## Add the AppImage to the applications menu

Put the file where it can stay, such as `~/Applications`, and start it. Then open **Settings → General**
and press **Add to menu**, beside *Applications menu*. BinEye is then in the menu and has its icon in the dock and the
title bar, and a double click on a `.bineye` document opens it.

- **Another version:** if you deleted the older file, start the new one once: the menu then starts that.
  If you keep both, press **Use this version** in the new one.
- **Remove** takes away what was added, and nothing else.

### By hand

Without the button, create `~/.local/share/applications/bineye.desktop`, with your own path to the file:

```ini
[Desktop Entry]
Type=Application
Name=BinEye
Exec=/home/YOU/Applications/BinEye.AppImage %f
Icon=bineye
Terminal=false
Categories=Development;
MimeType=application/x-bineye;
```

For the double click, also create `~/.local/share/mime/packages/io.lytrax.bineye.xml`:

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

The icons come only with the button.

## Check your download

Only the AppImage needs a check: the snap comes from the Snap Store, where snapd verifies its
signature while installing.

The latest release's `SHA256SUMS` lists the SHA-256 of each file: https://bineye.lytrax.io/downloads/SHA256SUMS (an older version's is in its folder, `downloads/<version>/SHA256SUMS`).

In a terminal, in the folder you downloaded to:

```bash
sha256sum BinEye-4.3.0-linux-x64.AppImage
```

The printed hash must equal the line of that file in `SHA256SUMS`.

## Uninstalling

**The snap:**

```bash
sudo snap remove bineye
rm -rf ~/snap/bineye
```

The second command removes BinEye's settings and cache, which the snap keeps under
`~/snap/bineye`; skip it to keep them for a later reinstall.

**The AppImage:** press **Remove** in **Settings → General**, beside *Applications menu*, if you added it to
the menu, then delete the AppImage file. If you made `bineye.desktop` and `io.lytrax.bineye.xml` by hand, delete
those too, and run the two `update-*-database` commands again. BinEye
keeps no settings of its own, but the browser engine caches its app data in `~/.cache/BinEye` and
`~/.local/share/BinEye` — delete those two folders too to leave nothing behind.

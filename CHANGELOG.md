# Changelog

Changes to BinEye that users see: the web app, the desktop builds (Windows, macOS, Linux) and the
Microsoft Store app. The VS Code extension has its own changelog:
[src-vscode/CHANGELOG.md](src-vscode/CHANGELOG.md).

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/): one `## X.Y.Z – date`
heading per release, newest first, with `### Added`, `### Changed`, `### Fixed` and `### Removed`
sections (only the ones a release needs). Release candidates (`X.Y.Z-rc.N`) get no heading of their
own; their changes are listed under the release they lead to. Versions follow
[semantic versioning](https://semver.org/).

## Unreleased

### Added

- Windows on ARM: native arm64 installer, portable exe and Store package. On an ARM
  Windows PC BinEye now runs native instead of emulated; the Store picks the package
  for your PC, and the install guide tells which download fits which machine.

### Changed

- The developer console (F12, right-click Inspect) is open only in development builds of BinEye;
  the released app no longer opens it.
- Desktop and the installed web app: starting BinEye without a file now opens straight into the
  document you had open - it really does reopen where you left it.

### Fixed

- Desktop: clicking a link whose kind BinEye cannot open (an ftp:// address, a system-settings
  link, anything but a web or mail address) no longer closes the app. The link simply doesn't open
  and a short message is shown.
- Linux: clicking a link that contains shell characters ($, backticks, semicolons) no longer runs
  hidden commands in the background; the address is handed to the browser exactly as written.
- Windows: BinEye opens from a folder whose name uses letters your PC's language settings can't
  spell - a Chinese-named install folder on a Greek PC, for example - and a document with such a
  name opens from the command line too.
- Windows: a link with letters outside your PC's language settings (an accent, a non-Latin name)
  opens the right address instead of a garbled one.
- Desktop: if BinEye can't start its small built-in web server, it now says so and closes, instead
  of opening an empty window that only shows an error.
- Windows: moving the window between monitors with different scaling resizes the page to the
  right scale at once - it could stay stuck at the old scale (tiny text on the sharper screen, or
  a page spilling out of the window), and dragging along the edge between the monitors made the
  window flicker between the two sizes.
- The web app opens the current version on the first visit for people who used it in 2025 - a
  leftover 2025 service worker no longer keeps them on the old app until they close every tab.
- A session from an early 1.x version opens with its sheet tabs and toolbar again - it could get
  stuck on one sheet, with no way to add another.
- macOS and Linux: a change made just before closing the window is no longer lost - the window
  waits for it to be written before closing, as it already did on Windows.
- Windows: the uninstaller now removes the Start Menu folder and the debug log too. Your session
  and settings (`%APPDATA%\BinEye`) stay, like after any uninstall; the install guide says how
  to remove them.
- Windows: the uninstaller now removes BinEye's `Software\Lytrax` registry entry too - the key
  survives only if other Lytrax software uses it.
- The Store app's icons (Start menu, taskbar, app list, Settings) are now the right pixel size
  at every display scaling - the package carried icons that were scaled to the wrong sizes.
- An error at start-up (a bad command-line argument, a file that is gone) is shown again even
  when its message runs over several lines - such an error could get lost and BinEye opened
  as if nothing happened.

## 2.0.0 – 2026-10-31

### Added

- **Calculator sheet**: a new sheet that computes values from other values. Connect nodes on the
  canvas: Number, Integer Words Selector, Color RGBA Selector, Color32 Mapper, Monitors, Integer
  Words Composer, Color RGBA Composer, Endianness Converter and the Bit Range Selector, with the
  operations AND, OR, XOR, NOT and the shifts (`<<`, `>>`, `>>>`). Nodes are dragged from the
  toolbar; a minimap keeps big graphs navigable.
- **Export**: a calculator sheet exports as SVG or PNG, saved through the system's save dialog
  (desktop) or the browser (web).
- **The web app installs as an app** (PWA): from Chrome/Edge, Safari's Add to Dock, or the iPhone
  home screen. Once loaded it **works offline**, and a new version announces itself with a Reload
  button.
- **Desktop: BinEye reopens where you left it** - the document and sheets you had open, and your
  settings, come back on the next start.
- Desktop: copy and paste of values use the system clipboard.
- macOS: a menu bar (BinEye, Edit, Window), so Cmd+C, Cmd+V, Cmd+X and Cmd+A work in text fields
  and Cmd+Q quits.
- VS Code: the BinEye view in the Activity Bar is back, now listing the workspace's documents, with
  New and Open buttons.

### Changed

- New document and session formats: files from 1.x open as before and are upgraded when saved.
- The Bits sheet renders only the blocks in view: big files open and scroll smoothly.
- Windows: the installer now carries the Visual C++ runtime and the portable exe links it
  statically - both run on a clean Windows 10 or 11 machine without installing anything else.
- macOS: **native Apple Silicon builds** (the 1.5.x ones never launched); the minimum is now
  macOS 12 Monterey with Safari 16.4 or newer.
- Linux: the AppImage runs on Ubuntu 22.04 / Debian 12 and newer (it needed 24.04-class systems
  before); GTK 3 and WebKitGTK 4.1 come from the system.

### Fixed

- Opening a document could lose number sheet settings and break calculator sheets.
- Calculator: losing data when a document was reopened, selector inputs losing typed text,
  Color32 edits, new nodes landing on top of existing ones, and a stuck pan after a fast drag.
- Bits: converter bases, all-ones at 1024 bits, scroll positions not restored, and inaccurate
  minimaps.
- Sheet canvases went blurry when zoomed.
- macOS: documents open from Finder (double-click, Open With, a drop on the Dock icon). If BinEye
  is running with unsaved changes, it asks first.
- macOS: quitting BinEye no longer ends in a crash report.

## 1.5.4 and earlier

Release notes for 1.x were published on the BinEye site and blog, not here.

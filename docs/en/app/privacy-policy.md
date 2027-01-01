# Privacy Policy for BinEye

{.last-updated}**Last Updated: December 2026**

This policy is for BinEye everywhere it runs: the desktop app on Windows, macOS and Linux, the web app, and the VS Code extension.

## In short

- BinEye works on your device. **The files you open and the documents you make are never sent anywhere.**
- There are no accounts, no analytics, no telemetry and no crash reports.
- BinEye makes the few requests listed here, and no others.

## What BinEye requests

| What | When | Where to | What it contains | How to turn it off |
| --- | --- | --- | --- | --- |
| **The check for updates**, in the Windows installer and portable versions, the macOS app and the AppImage | At most once a day, and only after you answered yes. Also when you press *Check now* | bineye.lytrax.io | The version of BinEye you have | Settings → General → Updates. It is off until you say yes |
| **The web app's own files** | When you open the web app, and while it is open, to look for a new version | bineye.lytrax.io | What your browser sends for any page, like its name and language. Nothing about you or your documents | It can't be turned off: it is how a web app gets to you. The desktop app has its files with it |
| **A picture from the web in a BitsMixer report** | When you press *Embed* on that picture | The picture's address, which is in the report | What a browser sends for any picture, without cookies and without saying where it was asked from | Don't press *Embed*. Until then the picture isn't loaded |

A link opens in your browser when you click it, and from there it is a visit like any other. The download links go through our site to GitHub, so that the links in older versions of BinEye keep working. GitHub sees the download as it sees any visit.

The Microsoft Store, the Snap Store and VS Code update BinEye themselves, by their own rules. BinEye asks for nothing there; the extension's page shows pictures from bineye.lytrax.io.

The desktop app is drawn by the web view that comes with your system. That part of the system may make requests of its own, for example for its own updates. They aren't BinEye's: BinEye doesn't start them and puts nothing in them.

## What our server sees

Any server sees the internet address a request comes from, and the time. Ours also sees the address that was asked for and the name and version of the program that asked: your browser's, or `BinEye/4.4.0` for the check for updates. Our web server's access log keeps this for up to three months, then deletes it.

The site is served through a content delivery network, which passes the requests on and so sees the same. It may ask your browser to report to it when the site can't be reached.

## What stays on your device

- BinEye reads and writes the files that you choose to open or save.
- BinEye reads your clipboard when you paste. To know whether *Paste* has something to offer, it also looks at what kind of thing is on it, such as a picture, a text or files, and not at what is in it.
- It keeps your settings, and the documents you are working on, so they are there the next time you start it. The desktop app keeps them in your user folder, the web app in your browser's storage, and the extension in VS Code's.
- The desktop app also keeps a list of the last 20 documents you opened or saved: the name of each, where it is on your device and when you last used it. It stays on your device. **Clear the list**, in the menu beside **Open**, empties it, and Settings → General turns it off.
- The desktop app can keep secrets, such as keys and passwords, when you ask it to. They are encrypted in a file on your device, and the key is with your system or made from your master password. Settings → Secrets lists them and deletes them. In VS Code, the extension gives such secrets to VS Code, which keeps them encrypted on your device. The command *BinEye: Secrets on This Device* lists them and deletes them.
- The web app also keeps a copy of itself in your browser, so it starts and works offline.
- The desktop app keeps a small file in its own folder while it runs, so that BinEye's other programs on your device don't write over a document you have open. It names no document.
- An AI agent can use the BinEye app only after you turn that on in Settings → Agents. Once you let it in, it can read and change the documents open in BinEye, also those you haven't saved, and take pictures of their sheets or export them to files in the folders it may write to. It can also see the names of the documents in the list above and when you last used them, and open one, also outside those folders. It learns where such a document is only when it saves it.
- BinEye's servers for agents run on your device and talk only to the agent's program there. Of your other files an agent reads only those in the folders you choose in Settings → Agents. The separate command-line program, `bineye-cli`, goes by the same folders whether that switch is on or off, and by any folders you give it when you start it. BinEye keeps those folders, and the names of the agents you always allow, with your settings. What an agent reads, it may send to the service it runs on: that is the agent's doing, by its own policy.

A document holds what you put in it, keys and passwords included, so look it over before you share it.

## Changes to this policy

When BinEye requests something new, or no longer does, this page says so: https://bineye.lytrax.io/docs/en/app/privacy-policy.html

## Contact

If you have a question about this policy, contact us through our website: https://bineye.lytrax.io

---

**Summary: your files and documents never leave your device. BinEye asks for updates only if you say yes, and the request says which version you have.**

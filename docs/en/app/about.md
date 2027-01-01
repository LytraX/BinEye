BinEye is for looking into data and working on it, byte by byte and bit by bit. It is made for developers, reverse engineers and anyone who works with binary formats.

In **BitsMixer** you put a file, a text or some bytes on a sheet and wire them through operations: decode and encode, hash, encrypt and sign, compress, search, compare, read formats, from JSON and certificates to photos and programs, and work on the pixels of a picture. In the desktop app, a sheet can also send an HTTP request and go on with its reply. You see the result of every step, as hex, text, a tree or a picture. A Check says whether a result is what you expect, a Report puts your results on a page you can save, and a chain turns the steps you use often into one node of your own.

In **Words** you take integers of 8 to 1024 bits apart: flip single bits, and read the value split into words, in any base from 2 to 64, as a floating-point number or as an RGBA color. Calculator sheets compute new values: wire numbers through operations and watch the results change as you edit.

A document holds several sheets. A calculator sheet and a BitsMixer sheet export as SVG or PNG. The file shows everything on the sheet, keys and passwords included, so look it over before you share it. An SVG can also hold the parts of a value that are cut on the sheet; a PNG has only what you see.

BinEye runs as a desktop app on Windows, macOS and Linux and as an extension in VS Code. The web app installs as an app and works offline once loaded. `bineye-cli` runs your documents from a terminal, and in the desktop app AI agents can work with BinEye once you turn it on in Settings.

## [Words](/tools/words)

Words takes numbers apart and computes with them. For files, texts and bytes (decoding, hashing, encryption, file formats) there is [BitsMixer](/tools/bitsmixer), the other tool in BinEye.

- Integers from 8 to 1024 bits: flip single bits, or type a value
- See a value split into words of 8, 16, 32 and 64 bits, signed or unsigned
- Read and type each word in any base from 2 to 64 and as a float: FLOAT (IEEE 754, E4M3 at 8 bits), with BF16 and E5M2 next to it; a typed float rounds to the nearest one, and inf, nan and -0 can be typed
- See and edit 32-bit words as RGBA colors
- Calculator sheets: compute new values by wiring numbers through operations (logic gates from AND to XNOR, arithmetic, bits, compare, width and sign, and float arithmetic, compares and conversions), half adders, full adders and multiplexers, selectors, composers, converters and monitors; bend or split a wire with a Reroute; flip a bit on with a Switch and watch it on an LED monitor
- Undo and redo every edit, and name your Numbers, Switches and monitors
- Export a calculator sheet as SVG or PNG: the file shows everything on the sheet. An SVG can also hold the parts of a value that are cut on the sheet; a PNG has only what you see

Each tab starts with a short vertical mark in its sheet type's colour. The active tab also has a
rounded top accent. Use **+** to add a Number or Calculator sheet, or double-click a title to
rename it: Enter or a click elsewhere keeps the new name, and Escape keeps the old one.
Hover or focus a truncated title to read it in full. Left and Right, Home and End move focus.
Enter or Space switches to the focused sheet, and Delete closes it when a close button is
available. Closing a sheet with content or incoming Number Links asks for confirmation. Use the
wheel over the tabs to scroll sideways when they overflow.

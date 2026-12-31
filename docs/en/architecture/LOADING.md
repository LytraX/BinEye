# The app's start

How long BinEye takes to start on each host, which steps the time goes to, what the app does at
its start and why, and how to measure it again. Measured in November 2026 on one
Windows 11 PC (WebView2 157, Chrome Beta 159), an M4 Mac mini (macOS 26, WKWebView) and the
Ubuntu 24.04 Hyper-V VM (WebKitGTK under Xvfb: software rendering, for comparison only). The
loader that shows these steps is in [bitsmixer/UI.md](bitsmixer/UI.md#the-starts-loader).

## The stages

The page marks each stage with `performance.mark('bineye:<stage>')` (`src-app/utils/load-marks.ts`).
The marks stay in the page: the loader reads them, and a measuring script reads them over CDP.
Nothing sends them anywhere.

| mark | what it is |
| --- | --- |
| `main` | the main bundle evaluated (`main.tsx`'s body) |
| `react-commit` | React's first commit |
| `bm-chunk`, `bm-ops` | BitsMixer's chunk evaluated, its op table and texts registered |
| `engine-start` | the engine asked for: the desktop's process, the web's worker |
| `wasm-fetched` | the web: the engine's `.wasm` in the page |
| `engine-ready` | the engine answered its hello (the web's worker adds its own steps as the detail); on the desktop, after a page's reload, the host's engine already running (`__bmInfo`), its start time the host's last |
| `doc-restore`, `doc-restored` | BitsMixer's session document restored (its working copy opened) |
| `tool-painted` | the tool's first frame with its document (Words, BitsMixer, or the index when it stays) |
| `input-ready` | the first idle moment after it: the page takes input |

Before the page: the process starts, the host opens its window and its web view, and navigates
(the desktop's own timestamps, from the measuring script's launcher).

## Desktop, Windows

Milliseconds from the process start, median of 5 (min–max). *Cold*: a new app-data folder and a
new WebView2 data folder. *Warm*: the second start. The starts: `fresh` (a first start: the
Welcome screen), Words with one empty sheet or 8 sheets, BitsMixer with one empty sheet or 8
sheets of 5 nodes (both unsaved: the working copy is restored).

**The Release build** (its page built in), before and after the work on the start (both before
4.3.0):

| start | takes input, before | takes input, after |
| --- | ---: | ---: |
| fresh, cold | 3,704 (3,603–3,789) | 1,398 (1,335–1,651) |
| fresh, warm | 3,550 (3,455–3,616) | 998 (890–1,066) |
| Words, 1 sheet, cold | 4,181 (4,115–5,108) | 1,554 (1,521–1,687) |
| Words, 1 sheet, warm | 3,788 (3,638–4,658) | 1,153 (1,071–1,177) |
| Words, 8 sheets, cold | 4,032 (3,956–4,833) | 1,457 (1,353–1,603) |
| Words, 8 sheets, warm | 3,634 (3,618–3,715) | 1,104 (1,078–1,118) |
| BitsMixer, 1 sheet, cold | 5,895 (5,818–7,764) | 1,354 (1,315–1,699) |
| BitsMixer, 1 sheet, warm | 5,613 (5,494–5,743) | 1,213 (1,194–1,313) |
| BitsMixer, 8 sheets, cold | 5,907 (5,872–5,989) | 1,524 (1,463–1,819) |
| BitsMixer, 8 sheets, warm | 5,679 (5,555–5,734) | 1,292 (1,251–1,352) |

BitsMixer with 8 sheets, cold, step by step:

| step | before | after |
| --- | ---: | ---: |
| window shown | 767 | 732 |
| HTML | 733 | 710 |
| main bundle evaluated | 3,527 | 912 |
| React's first commit | 3,563 | 954 |
| first contentful paint | 3,818 | 1,334 |
| BitsMixer's chunk evaluated | 5,332 | (before React's commit) |
| engine asked for | 5,434 | 1,071 |
| engine process started | 5,482 | 1,095 |
| engine ready | 5,527 | 1,140 |
| document restored | 5,622 | 1,237 |
| tool painted | 5,906 | 1,382 |
| takes input | 5,907 | 1,524 |

**The three biggest costs:**
- before: the main bundle's download (2.7 s), BitsMixer's chunk (1.8 s), the window (0.75 s);
- after: the window (0.7–0.8 s: the process, WebView2's environment and browser process; shown at
  about 0.12 s with the early window, below), the first paint on a cold WebView2 profile (React's
  commit to the tool's frame, 0.4–0.5 s; 0.13–0.19 s warm: the GPU process starts on the critical
  path), and the main bundle (its download 0.1 s, its evaluation 40 ms).

### The window before the web view

The window is shown as the process starts (HOST.md, "The window's start"; the webview fork's
`early_window`): BinEye's title, icon, size and the page's background, while WebView2 starts inside
it. Same setup and profiles as above, the Release build, 5 runs each, from the process start:

| start | window shown, before | after | HTML, before | after | takes input, before | after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fresh, cold | 778 | 125 | 766 | 947 | 1,356 | 1,479 |
| fresh, warm | 782 | 122 | 752 | 757 | 1,037 | 1,063 |
| BitsMixer, 8 sheets, cold | 781 | 127 | 808 | 893 | 1,499 | 1,720 |
| BitsMixer, 8 sheets, warm | 708 | 117 | 701 | 726 | 1,368 | 1,394 |

- **The window appears 0.6–0.65 s sooner.** "Window shown" is when it's visible to Windows; on
  screen it shows painted 60–100 ms later (it's cloaked until it has painted its background).
- **Cold starts took longer after the change:** the HTML by 85–180 ms, "takes input" by 120–220 ms;
  warm starts didn't move. These are 5 runs with wide spreads, and the "after" runs were made before
  the cloaking was added. The likely cost: WebView2 now starts its browser and GPU processes under a
  shown window. It's not confirmed: measure it again before a release.
- **Frames**: no white frame, and the window's place and size don't change, from its first frame to
  the page. In Windows' dark mode WebView2 shows its own `#121212` for about 0.5 s between the
  window's background and the page. In a light WebView2 (`--blink-settings=preferredColorScheme=1`),
  the build before the early window showed white for its first 2 frames, and this one shows none.
- **Linux (the Ubuntu VM, Xvfb):** the window shows 180–520 ms after the process starts. WebKitGTK
  creates its view at once and the window shows at the app's `set_size`, so there's no wait to
  move; the GTK backend didn't change. macOS's whole start is 0.6 s.

**The Debug build against the Vite dev server** (as the app is developed): 712 modules for
BitsMixer, 500 for Words, from `localhost`.

| start | Vite running a while | Vite just started |
| --- | ---: | ---: |
| Words, 8 sheets, cold | 2,281 (2,264–2,302) | 5,324 (4,940–6,513) |
| BitsMixer, 8 sheets, cold | 2,638 (2,587–2,864) | 7,247 (7,123–7,330) |

A dev server that has just started transforms every module on the first page (3.5 to 3.8 s before
the main bundle is evaluated); one that has served the page already answers in 0.5 s. The Debug
build's own numbers didn't change with the work on the start (1.7 to 2.8 s with a warm Vite).

## Desktop, macOS and Linux

The Release build, median of 3, from the process start (no window time: there's no CDP):

| start | macOS before | macOS after | Linux VM before | Linux VM after |
| --- | ---: | ---: | ---: | ---: |
| fresh, cold | 431 | 446 | 553 | 494 |
| Words, 8 sheets, cold | 457 | 472 | 751 | 696 |
| BitsMixer, 8 sheets, cold | 883 | 604 | 1,497 | 1,359 |

Warm starts are within 30 ms of the cold ones on both. WKWebView and WebKitGTK don't ask the
embedded server for brotli, so the compression below never cost them anything. **The three
biggest costs** after: macOS: the main bundle (90 ms), the restore (60 ms), BitsMixer's first
render (60 ms); Linux: the restore (470 ms), BitsMixer's first render (300 ms), the main bundle
(170 ms).

## The web

Chrome Beta 159, `vite build` served by `vite preview`, milliseconds from the navigation, median
of 5 (Slow 4G: 3; 3G: 3 before, 1 after). DevTools' presets: Fast 4G (9 Mbps × 0.9, 165 ms),
Slow 4G (1.6 Mbps × 0.9, 562 ms), 3G (500 kbps × 0.8, 2 s); CPU 4× and 6×. *Cold*: no HTTP cache,
no service worker; *warm*: the service worker's precache; *hard*: a reload that ignores the cache.
The throttling is set on every target (the page, the service worker, the engine's worker): CDP's is
per target, so each one has a link of that speed to itself, where a real one is shared. `vite
preview` sends the `.wasm` uncompressed (5.0 MB); the site behind Cloudflare would compress it.

| start | takes input, before | after | engine ready, before | after |
| --- | ---: | ---: | ---: | ---: |
| Words, no throttling, cold | 192 | 192 | – | – |
| Words, Slow 4G, cold | 3,845 | 3,961 | – | – |
| Words, Slow 4G + 4×, cold | 4,985 | 4,702 | – | – |
| Words, 3G, cold | 13,178 | 13,667 | – | – |
| Words, any network, warm | 242–253 | 178–181 | – | – |
| BitsMixer, no throttling, cold | 607 | 343 | 650 | 373 |
| BitsMixer, no throttling, warm | 700 | 359 | 694 | 353 |
| BitsMixer, Fast 4G, cold | 1,775 | 1,643 | 7,648 | 7,388 |
| BitsMixer, Slow 4G, cold | 7,292 | 6,737 | 37,222 | 36,482 |
| BitsMixer, Slow 4G + 4×, cold | 9,893 | 8,181 | 39,496 | 36,849 |
| BitsMixer, Slow 4G + 4×, warm | 3,696 | 2,424 | 3,676 | 2,231 |
| BitsMixer, 3G, cold | 24,904 | 23,500 | 131,554 | 129,598 |
| BitsMixer, CPU 4×, warm | 3,785 | 2,418 | 3,768 | 2,251 |
| BitsMixer, CPU 6×, warm | 7,494 | 4,592 | 7,459 | 4,239 |
| BitsMixer, Slow 4G, hard reload | 4,576 | 6,270 | 5,155 | 6,778 |
| BitsMixer 8 sheets, no throttling, cold | 744 | 499 | 624 | 374 |
| BitsMixer 8 sheets, Slow 4G + 4×, cold | 40,747 | 37,785 | 39,486 | 36,888 |

(BitsMixer's empty sheet takes input before its engine is there; the loader waits for both.)

**The three biggest costs** (cold): Words: the main bundle's download (436 KB gzipped: 3.6 s on Slow
4G, 13 s on 3G), the HTML (one round trip), React's first render. BitsMixer: the `.wasm`'s download
(5.0 MB here: 29 s on Slow 4G, 103 s on 3G; 1.74 MB gzipped), BitsMixer's chunk (278 KB gzipped,
3.3 s on Slow 4G), the main bundle. Warm, with a slow CPU: the `.wasm` read from the service
worker's precache and copied (2.1 s at 4×, before), and its compile (0.3 s at 4×).

**What changed:** the warm starts lost 40 to 45 % (the `.wasm` starts as BitsMixer's chunk is
evaluated, and is read as it streams); the cold ones 5 to 17 %, the download being most of them.
**The price:** a hard reload on a slow network is slower (Slow 4G: 4.6 → 6.3 s): BitsMixer's chunk
and the `.wasm` now load while the main bundle does, and share its bandwidth; and the main bundle
is 5.5 KB bigger (2.1 KB gzipped: the loader and the start's marks).

**The service worker on a first visit** precached the whole app (8 MB, the `.wasm` among it) while
the page loaded. A Words visit downloaded the `.wasm` (5 MB of its 6.5) without using it, and every
deploy that changed the engine downloaded it again for everyone. A cold BitsMixer visit did *not*
download it twice: Chrome's HTTP cache makes a second request for the same URL wait for the first,
so the worker's copy was a 145-byte revalidation, unthrottled and on Slow 4G alike.

### The `.wasm` out of the precache

The worker no longer precaches the `.wasm`; the page keeps it at BitsMixer's first start (HOST.md,
"Web and PWA"). Same setup as above (Chrome Beta, `vite preview`, CDP's conditions on every target),
the build with the `.wasm` in the precache against the one without, measured the same day.

**Bytes from the network** (every target: the page, the service worker, the engine's worker; CDP's
`Network` events, a request seen through two sessions counted once):

| visit | precached | not precached |
| --- | ---: | ---: |
| Words, first visit (no throttling; Slow 4G the same) | 6,477,325 | 1,476,111 |
| BitsMixer, first visit (the `.wasm` once in both) | 6,473,328 | 6,473,739 |
| A deploy with a new engine, someone who used only Words | 5,723,780 | 722,547 |
| A deploy with a new engine, someone who used BitsMixer | 5,723,780 (the same precache) | 5,724,336 |
| BitsMixer offline, after one start online | 0 | 0 |

**Timings**, ms from the navigation, takes input / engine ready, median of 5 (Slow 4G: 3):

| start | precached | not precached |
| --- | ---: | ---: |
| Words, no throttling, cold | 200 | 195 |
| Words, no throttling, warm | 248 | 230 |
| Words, Slow 4G, cold | 4,215 | 4,024 |
| Words, Slow 4G, warm | 275 | 239 |
| BitsMixer, no throttling, cold | 364 / 402 | 363 / 418 |
| BitsMixer, no throttling, warm | 511 / 496 | 501 / 477 |
| BitsMixer, Slow 4G, cold | 6,888 / 36,750 | 6,843 / 35,639 |
| BitsMixer, Slow 4G, warm | 491 / 499 | 474 / 474 |

The starts barely change: each target has a link of its own in CDP's throttling, so the worker's
precache never slowed the page's downloads here. On a real link, which the two share, a Words
visit no longer shares it with 5 MB it doesn't need. **The offline worker is ready sooner**: on Slow
4G, the three cold Words runs (each waiting for the worker before its warm run) took 182 s with the
precached build and 94 s with the other, about 29 s less per visit. A warm BitsMixer start reads the
`.wasm` from the page's cache where it read it from the precache: no difference measured.

## VS Code

VS Code Insiders, a document opened from the command line into BinEye's custom editor (a fresh
user-data folder; warm: the same folder again), milliseconds from the launch, median of 5:

| document | workbench | webview frame | takes input, before | after |
| --- | ---: | ---: | ---: | ---: |
| Words (a fixture), cold | 702 | 2,936 | 3,486 | 3,505 |
| Words, warm | 532 | 2,120 | 2,650 | 2,644 |
| BitsMixer, 8 sheets, cold | 652 | 2,872 | 3,823 | 3,844 |
| BitsMixer, 8 sheets, warm | 532 | 2,087 | 3,005 | 2,918 |

VS Code's own start and its webview's take 2.1 to 2.9 s; the app adds 0.5 s (Words) to 0.9 s
(BitsMixer: its engine's worker and `.wasm` from the extension's folder). The work on the start
changed nothing measurable there.

## The loader's numbers

The loader ([bitsmixer/UI.md](bitsmixer/UI.md#the-starts-loader)) takes its timing and its
weights from these runs (Windows' Release after the work on the start, from the HTML's end to the
tool's first frame, median (min–max)):

| start | cold | warm |
| --- | ---: | ---: |
| fresh | 602 (582–624) | 287 (254–376) |
| Words, 1 sheet | 721 (665–728) | 427 (377–467) |
| Words, 8 sheets | 671 (587–693) | 371 (346–375) |
| BitsMixer, 1 sheet | 620 (591–954) | 517 (509–621) |
| BitsMixer, 8 sheets | 648 (598–718) | 633 (521–646) |

macOS: 90 to 330 ms, cold or warm. So **nothing shows for 700 ms** (`SHOW_AFTER_MS`): no warm
start measured here reaches it, and 300 ms would have flashed the loader on most warm Windows
starts. Once shown it stays **at least 300 ms** (`MIN_SHOWN_MS`).

**The bar's weights** (`STEP_WEIGHTS`): the desktop's BitsMixer steps from the cold 8-sheet start
(React's commit to the engine asked for 120 ms, the engine's start 70, the restore 140, the
restored sheet to its frame 145); the web's from [The web](#the-web).

## What the start does, and why

- **The desktop serves the page itself, uncompressed** (`Server.cpp`). cpp-httplib's vcpkg port
  has brotli as a default feature, and with it the server compressed every response again at each
  start, at brotli's highest quality, for WebView2 (it asks for `br`): 2.7 s for the 1.4 MB main
  bundle, 1.8 s for BitsMixer's 1 MB chunk. `vcpkg.json` takes cpp-httplib without it (and the
  three brotli DLLs go). The page is on the machine; compression saves nothing there.
- **Windows shows the window before WebView2 is ready**: its title, icon, size and
  the page's background from its first frame, and WebView2 starts inside it. The app appears about
  0.65 s sooner; the start itself isn't shorter.
- **The origin changes at each start** (`localhost:<random port>`, HOST.md "The UI's origin"), so
  the web view's HTTP cache and code cache never serve a second start: every desktop start compiles
  the scripts again. That costs about the main bundle's evaluation (40 ms), and the fixed port that
  would avoid it was rejected for its own reasons (D6).
- **BitsMixer's chunk loads while React renders the shell.** `main.tsx` knows the start's tool
  before React does (`startToolNow`: the URL's tool, else what a launch at `/` reopens) and loads
  BitsMixer's chunk right away. The route (`bitsmixer-route.tsx`) then shows it at once: not
  `React.lazy`, because a lazy component suspends once even when its module is loaded, and React
  19 holds a Suspense boundary's content until its fallback has been shown 300 ms. That cost
  BitsMixer's starts 270 ms on macOS and Linux, and 320 ms on Windows once the chunk came early.
- **The web fetches the engine's `.wasm` as BitsMixer's chunk is evaluated** (`prefetchEngine`),
  while React renders the tool and the document starts; the worker takes those bytes. The desktop's
  engine is a process, started by the document's restore: starting it earlier would race the
  host's `page` op on a reload (HOST.md "A page's start"), for at most 90 ms.
- **A missing `.wasm` fails at once, in words.** A server answers a missing file with the app's page
  (`vite preview`, the site's `.htaccess`): the engine's client checks the bytes are WebAssembly,
  and the start's loader says the file didn't arrive, with Retry. Before, the worker failed to
  compile the page and started again, and again.
- **The web's `.wasm` is kept at its first use, not precached** (HOST.md, "Web and
  PWA"): a visit that never opens BitsMixer never downloads it, and a deploy downloads it again
  only for those who used BitsMixer (the new worker's install). The page keeps it, since a first
  visit's page isn't the worker's yet.
- **Every web start keeps the `.wasm` once the start is over**: in the
  background, after the tool takes input and at an idle moment, at low priority, when this build's
  copy isn't kept. So every tool works offline once BinEye has been opened online. A first visit
  to Words still downloads it (6.5 MB in all), but after the start: on Slow 4G
  the start's requests end at 3.9 s, Words takes input at 4.0 s, and the `.wasm` goes from 4.0 to
  33.6 s. The start doesn't change: Words cold, 202 → 200 ms with no throttling and 3,966 → 3,968
  ms on Slow 4G (without the background download → with it, medians of 5 and 3). A second start
  fetches nothing.
- **Nothing else runs before the first frame** that it doesn't need: the engine only for
  BitsMixer, the byte count only on the web.

## Light and dark

No start shows a frame of the other mode ([Appearance](SETTINGS.md#appearance)).
- **index.html** has a script in its head (`src-app/ui/first-paint.js`, put there by `vite.config.ts`)
  that reads the choice and writes the mode on the page's root before the body exists. A style beside it
  has the page's background in both modes, and the loader's style its own colours in both. The app's
  scripts come after the first frame, which is too late for either.
- **The documentation's static pages** have the same script, as they're made from index.html. Without
  scripts they're dark.
- **The desktop's window** has its colour before there is a page: [the host](HOST.md#light-and-dark).
- **VS Code's page** has no such script. Its body is see-through over VS Code's own ground, the loader
  takes its colours from VS Code's class on the body, and the app writes the mode before its first render.
- **The installed web app** shows its icon on the manifest's `background_color` as it starts, and a
  manifest has one colour for both modes: the dark one. Its title bar is the manifest's too until the
  page's `theme-color` says the light one.

## Tools kept alive

**A tool stays mounted once it has been visited** (`src-app/ui/app-layout.tsx`). Every route under
`/tools/<tool>` (Words, BitsMixer: `src-shared/typescript/domain/tools.ts`) is mounted at its
first visit and stays mounted. React's `<Activity mode="hidden">` hides it while another page
shows. Settings, Help and the index stay plain routes, mounted anew at each visit and keyed by
their first path segment: a move inside one (a settings section to another) keeps the page mounted,
without its fade-in.
- **The cost of a switch, before:** each switch unmounted the tool left and mounted the other from
  nothing, every node, control, monitor and wire in one render, before anything painted. The
  traces show that time as the page's own scripting, style and layout. The engine took none of it
  (the desktop's other threads: 0 ms; the web's worker: under 50 ms, in parallel). BitsMixer's
  engine and document are module singletons and were never started again.
- **What a hidden tool keeps:** its state, its DOM (`display: none`), its canvas's engine with the
  zoom, scroll and selection. The tool's element is kept as the same object, so a hidden tool isn't
  rendered again when the route changes.
- **What a hidden tool stops:** Activity cleans up its effects, so these are off:
  - its key shortcuts and window listeners;
  - its monitors' view requests and refreshes;
  - its store subscriptions: nothing in it renders while hidden;
  - BitsMixer's `listenForOpenRequests`. A request made while it's hidden waits in
    `open-request.ts`, and the tool takes it when it shows, as at its first mount.
- **What still runs while hidden:** what ran before for a tool that wasn't mounted. That is the
  module-level code: BitsMixer's graph sync and the engine (a run in progress finishes, and a
  change to a source re-runs the graph), the linked files' focus checks (`links.ts`), the
  document's working copy, Words' session storage.
- **Drawn under another page:** for an agent's picture of its sheet ([MCP.md](MCP.md#a-picture-of-a-sheet))
  a hidden tool is shown for a moment under the page (`drawn-tool.ts`): laid out at its size, transparent,
  behind the page and out of reach of the pointer and of screen readers. One never visited is mounted for it.
- **On show:** the effects come back. The monitors ask for their views again and show any change
  made while hidden, and a waiting open request is handled. The route's fade
  (`AnimationLayout`'s CSS animation) plays again: an element that goes from `display: none` to
  shown starts its CSS animations again.
- **What changed while hidden is seen only by a new reader.** On show React subscribes to the stores
  again, but it looks for a changed value only where the component's last render gave the store a new
  function to read with. With one that is the same at each render, such as `useSheetList`'s, a sheet
  that an agent renamed kept its old name in the tabs. So a store is read with an inline
  `state => …`, or through `useSelected` and `useSnapshot` (`utils/store/shown-value.ts`), which give a
  new one each time. ESLint refuses the rest (`shown-value/new-reader`, `scripts/eslint/shown-value.mjs`).
- **Only what's visited:** a tool never visited isn't mounted, so a session that only uses Words
  never loads BitsMixer's chunk.
- **VS Code:** its editors show one tool each. The same layout keeps that tool mounted while
  Help shows.

**The rule** (decided before the change): keep tools alive only if a hidden tool costs under 50 MB
of process memory with large documents, and under 20 MB with the empty start sheet.

**The documents:**
- **Words:** 8 Number sheets and 8 Calculator sheets of 60 nodes each (17 sheets with the first);
  the last Calculator sheet shown.
- **BitsMixer:** 100 nodes and 80 wires. 19 groups of Input → Base64 decode → Parse JSON → Tree
  view, plus a Hex, Text or Entropy view. One File node of a 256 MiB file (text and random
  bytes) wired to two Hex views, a Text view and an Entropy view.
- **Empty:** one empty sheet each.

### The memory

Taken after a GC (CDP `HeapProfiler.collectGarbage`, `Runtime.getHeapUsage`,
`Memory.getDOMCounters`, the renderer's private bytes):
- **Mounted** is measured before the change: the tool shown, against Settings shown with both
  tools' code loaded.
- **Hidden** is measured after the change against before, in the same state. BitsMixer: Words
  shown, BitsMixer visited. Words: Settings shown, BitsMixer never visited.

| | private MB, mounted | hidden | JS heap MB, mounted | hidden | DOM nodes |
| --- | ---: | ---: | ---: | ---: | ---: |
| BitsMixer, large, desktop | 33.6 | 32.6 | 22.7 | 21.6 | 9,500 |
| Words, large, desktop | 18.3 | 8.8 | 8.4 | 8.3 | 4,700 |
| both hidden, large, desktop | | 45.6 | | 29.7 | 14,200 |
| BitsMixer, empty, desktop | 2.3–6.0 | 3.9 | 2.2 | 2.2 | 2,700 |
| Words, empty, desktop | 3.2 | 4.2 | 2.0 | 2.1 | 1,600 |
| BitsMixer, large, Chrome (production) | 31.7 | 31.9 | 22.6 | 19.0 | 9,500 |
| Words, large, Chrome (production) | 14.8 | (noise) | 8.4 | 6.0 | 4,500 |

- **Most of the memory is the DOM and the React tree.** BitsMixer's 100 nodes are about 9,500
  elements and 1,400 listeners. The engine and the document are the same whether the tool is
  mounted or not.
- **Hiding saves little** over mounted. `display: none` drops the layout objects, not the DOM or
  the fibers.
- **Chrome's private bytes are noisy:** the engine's worker and its `.wasm` memory share the
  renderer process, and they moved by ±20 MB between two readings of the same state (hidden Words
  read +30 MB with its heap +6 MB). The JS heap is the steadier figure there.
- **The dev server's page** (React's development build) took about twice as much: BitsMixer
  mounted with the large sheet took 60 MB.

### The switch

From the click on the sidebar's button to the frame that has the tool's sheet drawn: a
`requestAnimationFrame` loop sees its nodes, and the next frame's start is when it painted.
Median and worst of 10, ms:

| switch | before | after |
| --- | ---: | ---: |
| to BitsMixer, desktop (Release) | 290 (365) | 182 (198) |
| to Words, desktop (Release) | 198 (265) | 115 (198) |
| to BitsMixer, Chrome (production) | 341 (407) | 266 (399) |
| to Words, Chrome (production) | 241 (292) | 172 (281) |
| to BitsMixer, Chrome (dev server) | 799 (826) | 591 (666) |
| to Words, Chrome (dev server) | 542 (576) | 296 (342) |

- **What's left after the change** is the hidden tool's effects coming back. React runs every
  layout and passive effect of the tree again on show, and BitsMixer's monitors and node shells
  render again as their subscriptions and views reconnect: several renders each, 1,800 component
  renders for the 100-node sheet in the dev server's trace. Nothing renders from the root.
- **BitsMixer is still slower than Words** (182 against 115 ms on the desktop), from its 100
  nodes' effects, not from mounting them.

## Bigger options, not taken

What part 1 says they'd save; each is a decision of its own.

- **Words in a chunk of its own** and BitsMixer's texts out of the main bundle (66 KB of its English
  texts' source are in it): a BitsMixer start would skip Words' code and those texts. On the
  desktop that's a few ms of evaluation; on the web, the bytes at the network's speed.
- **On-demand engine modules** (the `.wasm` split by op family) and **a smaller engine**: the web's
  cold BitsMixer start is dominated by the `.wasm` (5.0 MB, 1.74 MB gzipped).
- **Compression of the `.wasm` on the production site** (Cloudflare may already do it; nothing of
  BitsMixer is deployed yet to check): 5.0 MB → 1.74 MB gzipped, about 19 s less on Slow 4G.
- **The `.wasm` compiled as it streams** (`WebAssembly.compileStreaming`, the `Module` given to the
  worker): its compile hidden behind the download, up to 0.3 s at 4× CPU, and the browser's code
  cache for it. The loader's byte count would need the stream teed, which loses the code cache.

## Measuring it again

Before a release, run the same measurements and compare with the tables below. The scripts aren't
in the repository; this section says what each one does. Node is the fnm one (`node` below),
Windows' PowerShell 7 (`pwsh`) launches the desktop app.

**What a run records.** The page marks its own stages with `performance.mark('bineye:<stage>')`
(`src-app/utils/load-marks.ts`): `main` (the main bundle evaluated), `react-commit`, `bm-chunk`,
`bm-ops`, `engine-start`, `wasm-fetched` (the web), `engine-ready` (the engine's hello; the web's
worker adds its own steps as the mark's detail), `doc-restore`, `doc-restored`, `tool-painted` (the
tool's first frame with its document) and `input-ready` (the first idle moment after it). The marks
stay in the page; nothing reads them but the loader and a measuring script over CDP, and nothing
sends them anywhere. Each run also reads the page's Navigation and Resource Timing, and a Chromium
trace for the scripts' compile and evaluation and the requests.

**The desktop, Windows (WebView2):** your own builds only, with their own exe name and app data.
- `make-profiles.mjs <scratch> <Debug exe> <dev port>`: the start profiles, once: `fresh` (a first
  start: the Welcome screen), `words-empty` (one empty Number sheet), `words-8` (8 sheets),
  `bm-empty` (one empty BitsMixer sheet, unsaved) and `bm-8` (8 sheets of 5 nodes, unsaved).
- `measure-desktop.mjs <scratch> <exe> <label> 5 <out> [--profiles …] [--restart-vite]`: five pairs
  of starts per profile. *Cold*: a new app-data folder from the profile and a new WebView2 data
  folder (`WEBVIEW2_USER_DATA_FOLDER`). *Warm*: the same folders again. `launch.ps1` starts the exe
  and takes the process start and the window's first appearance (a visible `webview` window of
  that process) from the same clock; WebView2's startup trace (`--trace-startup`, through
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`) has the rest. `--restart-vite` restarts your own dev
  server before each cold start (a Debug build against a Vite that has just started).
- `summarize.mjs <runs.json>…`: the medians, the spreads and the gaps between the stages.

**The web, Chrome Beta:** `vite build`, served by `vite preview` on a port of your own; Chrome Beta
with its own profile and CDP (`chrome.ps1`). `measure-web.mjs <cdp> <origin> <label> 5 <out>
[--conds …] [--paths …]`: per condition (no throttling; DevTools' Fast 4G, Slow 4G and 3G; CPU 4×
and 6×; Slow 4G with 4×) and path: *cold* (the HTTP cache, Cache Storage and the service worker
cleared; the origin's other storage kept, so a document stays), *warm* (the service worker's
precache) and a *hard reload* (`ignoreCache`).
- **The bytes and the offline cases**: `proof.mjs <case> <out>` starts its own
  `vite preview` and a fresh Chrome Beta profile per case, and counts each target's bytes from the
  network (the worker's target answers through two CDP sessions: count a request once).
  `FIX1_NET=slow4g` throttles every target. On Windows, keep the profile's path short: past 260
  characters inside Chrome's CacheStorage, the precache's install fails ("Entry already exists").
- In Git Bash, set `MSYS_NO_PATHCONV=1` for `--paths /tools/…`: Git Bash turns the path into a
  Windows one, and every run of that path fails.

**VS Code Insiders:** `measure-vscode.mjs <scratch> <vsix> <label> 5 <out> <document>…`: the
custom editor opening a document from the command line, cold (a new user-data folder) and warm.

**macOS and Linux:** no CDP. `prep-posix.sh` makes the build's source from a copy of the tree with
a scratch-only beacon (`beacon-148.ts`: at the start's end the page asks its own server for
`/__b148/<its timeline>`, which the host's `debug.log` records) and its own bundle id;
`build-posix.sh` builds it in `~/t148`, `run-posix.sh` starts it (cold: a new HOME, and on macOS
WebKit's folders of that bundle id removed, since WebKit keeps them in the real `~/Library`), and
`posix-runs.mjs` pairs each start with its timeline. On macOS the app is started with `open -n`:
started from ssh behind other windows, WebKit stops its frames and App Nap its timers.

**The switch and a tool's memory**:
- **The measuring script:** `m151.mjs <cdp port> <origin> <label> <out> large|empty [--file <256
  MiB file>]`, with `--profile <Chrome profile>`, `--prod` (a production page: Words' document
  copied into its storage by `lsdump.mjs`) or `--desktop <WebView2 folder> --pid <pid>`.
  - It records the memory in six states (each tool shown, Settings shown, each tool shown again).
  - It times 10 switches each way, sidebar clicks through CDP's mouse.
  - It traces one switch each way and sums the main thread's time by kind.
- **The desktop:** `run-desktop.ps1` starts a fresh copy of your build (new app-data and WebView2
  folders) with the Words file and runs the script. The host takes only a file its own Open dialog
  gave, so `pick151.ps1` answers that dialog with the 256 MiB file's path.
- **Chrome's private bytes** are the renderer's whose command line names your profile. Close other
  tabs of the same site (`localhost` on any port): they share the process.
- **A production page served before** may come from the service worker's precache. Unregister it
  and clear its caches before measuring a new build.

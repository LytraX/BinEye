# BitsMixer on the web and in VS Code

How the web app and the VS Code webview run BitsMixer's engine (ENGINE.md): the same C++ as the
desktop's, compiled to WebAssembly, in a worker, behind the same client interface as the desktop's
engine process (HOST.md). The decisions behind it come from measurements in the browsers.

**It ships with the app's web build** since BitsMixer's first UI: the build bundles the
worker and copies the engine's glue and `.wasm` (from the engine's WebAssembly build) into `dist/`
as hashed assets. The service worker precaches the worker and the glue; the page keeps the
`.wasm` after every start (HOST.md, "Web and PWA"). The `.vsix` carries them too, for BitsMixer's
editor in VS Code ([VSCODE.md](VSCODE.md)). The self-test still builds into a folder of its own
(below).

Not here yet: pthreads and the site's COOP/COEP headers (below), sources beyond the user's local
files. The document (its working copy in OPFS, Save per browser, the links' handles) is
DOCUMENT.md.

## The layout

```
src-shared/cpp/
  bitsmixer/web/worker_main.cpp   the session (ENGINE.md, session/) behind a small C API for the
                                  worker
  bineye/core/platform_web.cpp    the platform seam in WebAssembly (BinEye's shared code): the
                                  worker's files, OPFS spill, the chunk pool
  bineye/core/small_blocks_web.cpp   malloc's small blocks, in regions of their own ("Memory")
src-shared/typescript/tools/bitsmixer/
  web/protocol.ts         the messages between the page and the worker, their version and checks
  web/engine-worker.ts    the worker: the engine, OPFS, the work loop
  web/transport.ts        the page's side: WorkerTransport (kind "worker"), behind BmClient
  web/selftest-page.ts    the web self-test's host (selftest.html is its page)
  selftest/script.ts      the self-test's script, shared with the desktop
src-vscode/src/bm-selftest.ts   the self-test in the VS Code webview (test only)
scripts/bitsmixer/build-web-selftest.mjs   the engine's worker and the self-test, into a folder
scripts/bitsmixer/web-selftest.mjs         runs the self-test in Chrome Beta, Firefox or VS Code
```

The engine's target is `bm-engine-worker` in `src-shared/cpp/bitsmixer/CMakeLists.txt`, built by
`build-engine.mjs --wasm`: an ES module for a worker (`-sENVIRONMENT=worker -sEXPORT_ES6`), SIMD
(`-msimd128`), no pthreads, at most 512 MB of memory, malloc that returns null instead of
aborting (`-sABORTING_MALLOC=0`). Its `.wasm` is given to the module as bytes through Emscripten's
`instantiateWasm` hook: Emscripten 7 compiles the `wasmBinary` option out, and a `blob:` worker in
VS Code can't fetch the file (14.5.3).

The page fetches the bytes early. The worker compiles and instantiates them during `hello`.
The browser's Cache Storage entry holds the bytes for offline startup. Chromium's persistent
compiled-code cache uses a streaming response with a resource URL, whereas both of our worker
hosts instantiate from an `ArrayBuffer`. A second start can still compile code on first use.
[V8's WebAssembly compilation pipeline](https://v8.dev/docs/wasm-compilation-pipeline)

The first graph edit that looks up an op loads only that op's metadata (ENGINE.md). One generated
constructor for all the specifications would cost about a second there: its body takes around 1 ms
in Chrome Beta, but V8 compiles all of it first. So each op has its own short loader. The same
lookup applies when a saved graph already refers to one or more ops.

## One thread, in slices

There are no threads: pthreads need cross-origin isolation, which the site doesn't send yet and VS
Code gives only with `--enable-coi` (14.5.3). The worker's one thread does everything: it takes
the page's messages, runs the engine, reads the files and writes the spill. So the engine runs as
a sliced executor (ENGINE.md, "Executors"), pumped from the worker's event loop:

- **A slice is one piece of 256 KiB of work**, whatever the op: a piece fed into a fused run, a
  piece of a whole op's step (ENGINE.md, "Slices").
- **The work loop** runs slices for about 8 ms, answers what finished, and posts itself a message
  (a `MessageChannel`) to run again. Messages from the page queued meanwhile run first. So a window
  request or a cancel waits at most for the end of that batch.
- **Status and progress** go to the page 10 times a second at most while work goes on, and once
  when it stops, as on the desktop. They also go before a long call that can't be cut into slices
  (an SLH-DSA signature of an s set takes seconds), which ends the batch: `bm_pump` gives -1
  (ENGINE.md, "Slices").

Measured (the self-test, 2 GiB through Base64 decode → AES-CBC decrypt → Reverse, about 23,300
slices): with an OPFS input the longest slice is 8.5–8.6 ms (Chrome Beta), 5–6 ms (Firefox),
8.4–8.6 ms (VS Code) and 4–5 ms (Safari 26.5 on the M4), 99.9 % within 2.5–4.5 ms. In one VS Code
run of six, four slices took 58–506 ms, 14–20 s into the run; the cause wasn't found (the other
five runs had none over 16 ms). With a disk `File` in Chrome, 0.2 % of the slices pass 10 ms: each
1 MiB read of a `File` (`FileReaderSync`) takes about 3.6 ms and makes a new buffer, and the
worker's garbage collection lands in a slice about every half second. The longest is 15–20 ms in
most runs, and one slice of 31–45 ms in 3 runs of 9, early in Base64's reads. A whole op as one
slice would block for as long as it runs: Reverse of 1.5 GiB was one slice of 1.5 s.

## The protocol (version 3)

`web/protocol.ts`. One message per `postMessage`, each with an `id`; the worker's reply carries it.
The commands and their replies are HOST.md's, as JSON; what differs is what a worker can do: no
frames, no shared memory, no OS handles.

| Message (`t`) | Fields | Reply |
| --- | --- | --- |
| `hello` | `protocol`, `budget`, `spillLimit`, `glue` (the Emscripten glue's URL), `wasm` (its bytes), `test?` | `{ ok, folder, sweep, estimate, ms }`; the first message |
| `command` | `cmd`: `{ cmd: load \| edit \| status \| stats \| closeFile \| doc… \| fileQuick, ... }` (HOST.md), or `slices` (the worker's slice numbers) | the engine's reply |
| `request` | `id` is the request's own; `node`, `port?`, `offset`, `length` (≤ 4 MiB), `priority?`, `pin?`, `shown?`, `runCovered?` (ENGINE.md, "The cover") | `{ ok, outcome, state, length, size, cut?, error?, covered? }` and the window's bytes as a transferred `ArrayBuffer` |
| `write` | `id` is the write's own; `node`, `port?`, `offset`, `length` (≤ 64 MiB), `priority?`, `shown?`, `file`, `at`, `last?`: HOST.md's `valueWrite` | `{ ok, outcome, state, written, size, cut?, error? }`, once it's written |
| `secrets` | `id` is its own; `cmd`: HOST.md's `secretsOpen` or `secretsSeal` | `{ ok, values }`, `{ ok, block }`, `{ ok, refused }` or `{ ok, outcome }`, once it's done |
| `cancel` | `rid`: the id of the request, the write or the secrets | `{ found }`; it then ends as `cancelled` |
| `file` | `file` (its id in the graph), and `source`: a `File` or an OPFS `FileSystemFileHandle`, or `opfsPath`: the file's path in the origin's OPFS, for a browser that can't post the handle (Safari); `writable?` (an OPFS file only: a document the engine writes), `saveTarget?` (an OPFS file a save fills: writable, and the only kind `write` and `fileWrite` take) | `{ ok, size, stamp }` |
| `test` | `test`: `trap`, `abort`, `fill`, `release`, `stall`, `generate`, `opfs`; only for a worker whose hello said `test` | per test |
| `bye` | | `{ ok }`; the worker removes its OPFS folder, releases its lock and closes |

From the worker, besides replies: `{ t: "event", event: { event: "status", ... } }`, and
`{ t: "fatal", reason, message }` just before it closes after a trap or an abort.

**The version.** `BM_WORKER_PROTOCOL`, raised on any change to the messages or their fields. A
`hello` of another version gets `{ ok: false, error: { code: "protocol" } }` and the worker closes,
as the desktop's engine exits with code 2. Each version:

- **1**: the messages above.
- **2**: `file`'s `writable`; the document commands. A container's refusal is
  `{ ok: false, error: { code: "document", reason } }`, as on the desktop.
- **3**: `write`.

**Hostile input.** The worker checks every message before it acts (`checkToWorker`): its type, an
id of 1..2^53, every field's type and range, offsets and lengths against 2^53 and the largest window
or stretch, a file id of letters and digits, a source that is a `File` or an OPFS handle. The engine checks requests
again (`worker_main.cpp`). A bad message gets `{ ok: false, error: { code: "bad-command" } }`, or
nothing when it has no usable id, and the worker goes on. The self-test sends 29 such messages.

**A window's bytes** are copied out of the engine's rope into one buffer in WebAssembly memory,
then into a buffer of the worker's own, which is transferred to the page: two copies of at most
4 MiB, about 0.2 ms for a kept 64 KB window end to end (0.04–0.12 ms for the bare hop).

## The transport

`WorkerTransport` (`web/transport.ts`) is a `BmTransport` of kind `"worker"`: the same `BmClient`
runs over it as over the desktop's routes. `maxPiece` is 4 MiB.

- **The worker starts lazily,** at the first call. Its `hello` carries a copy of the `.wasm`'s
  bytes, which the transport keeps for the next worker. Then the files the page opened are given to
  it again under the same ids, before anything else, and the transport emits `started` with the
  worker's number as its `pid`.
- **Its own messages' ids** (commands, files, cancels, `hello`, `bye`) count from 2^40, apart
  from the client's request ids (`rid`, from 1): with one count, a command and a window request
  could share an id, and so a waiter, and one of them would never be answered. A second call under
  an id that's under way is refused.
- **The worker is gone** after a `fatal` message, an `error` event, a `terminate()` of the
  transport's, or once its lock is free ("Spill to OPFS"): a browser that ends a worker, for its
  memory or as its `self.close()` does, tells the page nothing, and a call would wait for ever. The
  transport asks for the lock after the hello, so there is no time limit: a worker that works for an
  hour keeps its lock. `fatal` is any throw out of the engine: a trap, an abort, a full stack
  (a `RangeError`) or a C++ exception that nothing caught; the worker calls nothing of that engine
  again, not even its shutdown. As on the desktop, the `gone` event comes first, then every pending call ends with
  `engine-gone` (`crash`, or `killed` for a terminate). The next call starts a new worker, and the
  client sends it the graph and the edits again (HOST.md, "A restart"). A worker that can't start is
  the same once an engine has run; a first one's refusal is `unavailable`. Each page has a worker of
  its own, so another page's engine goes on. When the page's own JavaScript memory is full, the browser
  ends the whole page, and says so itself.
- **A cancel** is a message, taken up between slices: 3–9 ms end to end in the self-test. If the
  user stopped the work (`enforceCancels`: a node's Cancel, a chain's checks out of time) and a
  cancelled request isn't answered in `cancelDeadlineMs` (1 s), the transport terminates the
  worker: the last resort, for a slice that never ends. A view's own cancel, of a window scrolled
  past, only waits its turn, so reading a value never ends a long signature. Chrome keeps a terminated busy worker's
  OPFS handles locked for about 2 s, and the next worker's start waits for an input's
  handle: it retries for up to 10 s, whatever the error's name (Chrome says
  `NoModificationAllowedError`, Safari another). The self-test measures it with a slice stalled
  for 5 s: 1.0 s to `engine-gone`, and the next request 10–14 ms later. A document's write that
  waited behind the cancelled work is lost with the worker, as with one that stopped by itself: the
  page makes it again, twice at most (`Documents.writeAgain`), and the client opens the documents in a
  new engine without the graph, so a sheet that stops each engine is still saved.
- **A file a new worker can't take** (its handle stays locked past the 10 s) fails the worker's
  start, with the reason; the next call tries again. Without it, the graph names a file the worker
  doesn't have.
- **Files:** `openFile(source)` takes a `File` the user picked (an input, a drop) or an OPFS file
  handle; a path is refused (`unavailable`): the web has no paths, so a sheet can't name a file the
  user didn't give. Safari can't post a `FileSystemHandle` to a worker (`DataCloneError`), so where
  `structuredClone` refuses the handle, the transport sends its path in the origin's OPFS
  (`resolve()`), and the worker opens it. A handle outside the origin's OPFS can't reach the worker
  there.

What changed in the client for the web:

- `openFile(source, { writable })` for a document's working copy or scratch file in
  OPFS; `closeFile(id)` gives its handle back, so the page can remove or move the file.
- `BmTransport.openFile` and `BmClient.openFile` take `string | BmFileSource` (`Blob` or
  `FileSystemFileHandle`): the desktop takes a path the user picked, the web the file itself.
- A `started` event during a replay doesn't ask for another replay: a transport that starts its
  engine as the first command comes (the worker's) would otherwise have the client send the graph
  twice.

## The platform seam

`core/platform_web.cpp` is `platform.h` for the worker; `platform_posix.cpp` and
`platform_win.cpp` are the native ones. Without a worker (the test runner under Node) it falls back
to Emscripten's POSIX layer, and the store has no spill there.

**Files are handles the worker registers, never paths.** The worker keeps a table
(`Module.bmIO`), and the engine calls into it:

- a `File` or `Blob`: read in slices with `FileReaderSync`;
- an OPFS file: through its `FileSystemSyncAccessHandle`, read and written straight into
  WebAssembly memory; a writable one (a document) also takes `length`, `truncate` and
  `flush` (the container's save flushes before its directory, and a writable open cuts a torn
  tail off);
- the spill file, under the name the store asks for.

A file comes to the engine open, as a handle (`FileSource::adopt`), with its **change stamp**: its
name, size and `lastModified` (file inputs are keyed by it). An OPFS sync access handle is
exclusive, so one file can be open in one worker at a time.

**Small file reads.** `platform_web.cpp` caches eight aligned 64 KiB blocks in WebAssembly, a
512 KiB LRU shared by all handles. A scan typically needs its current block, a block near the end
for tags or a directory, and room for other files in use. A hit avoids a synchronous trip through
JavaScript to `FileReaderSync` or OPFS. An unaligned read of up to 64 KiB can span two blocks. The
cache remembers the available bytes in the last block and a larger request goes straight to the
host. Each write attempt or truncate drops all blocks for that handle, including any old partial
end block. Close and reopen for creation also clear its blocks, including for the reused spill
handle. The cache holds the bytes as stored on disk, so a document entry or spill read still applies
its own mask after reading.

A whole-op step can also retain up to eight 1 MiB source chunks under the engine's store budget.
This avoids sending repeated full chunks through `FileReaderSync` while a step jumps among file
regions. Before publishing results the engine probes the original File snapshot with an uncached
read, so a changed File can still raise a read error. The retained chunks are released when the
step ends, including on failure or cancellation.

**Spill to OPFS.** Before the engine starts, the worker:

1. sweeps: every OPFS folder `bm-spill-*` whose `navigator.locks` lock nobody holds or waits for
   (its worker or its page is gone) is removed;
2. takes a lock named after this launch's folder, `bm-spill-<16 hex digits>`, held for the
   worker's life (the browser drops it when the worker or its page ends, crashed or not);
3. makes the folder and its `spill.bin`, and opens its sync access handle.

The store gets the folder's name (`StoreConfig::spillFolder`) and neither sweeps nor names one
itself. OPFS has no delete-on-close and removing an entry is asynchronous, so "closing" the spill
file truncates it, which frees the space at once; the worker removes its folder at `bye`, and a
dead worker's folder goes at the next start's sweep. Spill writes and reads run at 1.6–9.9 GB/s.

**The disk cap holds.** The store's `spillLimit` (8 GiB by default in the transport) bounds the
spill: Safari grows its quota without limit, so the browser's quota can't be the limit.
Past the cap, the store drops whole cached values, and when nothing more can go, the node gets
`engine.errors.limitSpill`. A spill write the browser refuses (Chrome throws `QuotaExceededError`
at the quota, Firefox writes short) is a node error too; it reads as `engine.errors.limitMemory`
today, without the browser's reason.

## Memory

- **The WebAssembly memory grows to at most 512 MB, and the store's budget is 448 MiB** (memory
  less 64 MB, 14.5.3). In the self-test's full run the memory peaks at 495 MiB.
- **Chunk buffers come from a pool,** because WebAssembly memory never shrinks and malloc
  fragments it. Only buffers of the chunk size are pooled; a short chunk's buffer (a value's last
  chunk, a preview's flush, a chunk read back from the spill at its own size) goes back to malloc,
  and before malloc gives a short one, one pooled buffer goes back to it. Without that, pooled
  buffers and short chunks together passed the budget and the memory sat at its maximum (113 MB
  pooled beside 401 MB of chunks).
- **Small blocks have regions of their own** (`small_blocks_web.cpp`): the program's malloc takes up
  to 128 KiB from a region of 8 MiB at the memory's start, and from more of 4 MiB, which go back
  when they are empty. Emscripten's malloc cuts a small block from the piece it split last, so the
  states, keys and names that the engine keeps of its nodes lay between the chunks and the pictures.
  38 of them, 12 to 2,052 bytes each, left no piece of 170 MB in a memory with 390 MB free, and a
  picture that was decoded once was refused from then on. Chunk buffers and aligned blocks are
  Emscripten's.
- **An op that needs one very large block takes it first,** before what it reads. Its own buffers
  would lie in the only piece that is large enough (a lossless WebP, `image/webp_reader.cpp`).
- **Kept results make room for an op's own memory** (ENGINE.md, "The core"): it counts in the
  store's budget, so idle chunks are evicted, and the pooled buffers given back, before it's
  allocated. One the 512 MiB can't hold with every idle chunk gone is refused first, and the
  results stay.
- **A failed `memory.grow` is the node's error or a worker restart, never a broken page.** malloc
  returns null at the maximum, a chunk allocation that fails is the node's
  `engine.errors.outOfMemory` (the self-test fills the memory and checks it), and anything that
  aborts is a trap: the worker says `fatal` and the page starts another. The engine's replies for a
  failed allocation are fixed texts (`worker_main.cpp`), as there may be no memory to build one, and
  a call has 128 KiB of its own to end with (`giveReserve`): the JSON library allocates in its
  destructors, which would end the engine. OpenSSL is the exception: when its first use finds no
  memory at all, no hash works until the worker starts again, or it calls itself until the stack
  is full, which is a trap.

## The chain library

The library of chains (bitsmixer-chains.md 2.6) is in the origin's private file system,
`bitsmixer/library/` beside the working copies' `bitsmixer/docs/`: `chains/<chain id>.json`, one
file per chain, and `removed/<chain id>.<time>.json`. The page reads and writes it itself
(`features/library/web-library.ts`, over `tools/bitsmixer/library/store.ts`, the rules every host
shares; HOST.md, "The chain library").

- **A write** goes through `createWritable()`: Chromium writes a swap file beside the file and puts
  it in the file's place when the stream closes, so a tab closed mid-write leaves the old file. A
  swap file (`.crswap`) or temp file left over goes at the next library open, under the lock.
- **A read** is strict UTF-8 (`libraryTextOf`, a fatal `TextDecoder` that keeps a byte order
  mark): bytes that aren't UTF-8 read as the empty text, which no check accepts, as the other hosts
  read them.
- **A move** (to and from *Removed*) is `FileSystemHandle.move()`. A browser without it copies the
  bytes as they are, then removes the original, under the lock; a tab closed between the two leaves one write's file in
  both folders (the same revision token), and the next open removes the `removed/` copy: the chain
  stays in the library. A chain removed and added again has a token of its own, and both of its
  files stay.
- **Revision tokens** (`r-` and 32 random hex digits) are made with `crypto.getRandomValues`.
- **The lock** is a Web Lock, `bm-library`, held around each write's check and write (and remove,
  restore, the open's sweep), for every tab of the origin.
- **The news**: a `BroadcastChannel`, `bm-library`, tells the other tabs at each change; each reads
  the library again at once and says so (`onChange`, `elsewhere`).
- **Persistent storage**: at a page's first write it asks the browser to keep the origin's storage
  (`navigator.storage.persist()`), unless `persisted()` says it's kept already. Chrome Beta 159
  answered `false` for `http://localhost` in a fresh profile: the browser decides by its
  own measures (an installed app, the site's engagement), so the library's place says what clearing
  site data does (spec 2.6), whatever the answer.
- **Clearing site data** deletes the library with the working copies (spec 2.6). The library's
  place says it in a line at its foot: "Kept in this browser. Clearing this site's data deletes it:
  export it to keep a copy."
- **Export and import**: an export is written into a scratch file in the private file
  system by the engine (`docCreate`, `docSave`), then into the user's file through
  `showSaveFilePicker` (Chromium) or as a download (Firefox, Safari), as *Save the data as a file*
  does; the scratch file goes a minute later. An import reads a `File` from `showOpenFilePicker` or
  a file input, through the engine's `docOpen`.

Proven (Chrome Beta 159, two tabs, an isolated profile): a write in one tab seen in the
other 9.3 ms after it; a stale write answered `changed` with revision 2; two writes of one chain at
once, one `changed`; two chains at once, both written; remove and restore, each seen in the other
tab; a file of a newer version listed with its words and not written over. A stale write (read in
one tab, removed and added again in the other, then written) answered `changed` with the new chain's
token, and the new chain stayed. The other tab was told 10 ms after a write.

## A document's .env file

The `.env` file of a document's secrets (`onWeb` in `features/secrets/secrets-file-hosts.ts`; DOCUMENT.md, "Security") is chosen
in the browser's picker, without a filter: Chrome can't name a type without an ending.

- **With file handles** (Chrome and Edge) the handle is kept under the document's entry in the map of the next section, as
  `secrets:file`. When the document opens again, the page reads the file if the browser lets it. If the browser wants to ask the
  user first, which takes a press, the Secret has a button _Grant_.
- **Without them** (Firefox and Safari) a file input gives a `File`, which the page holds until the document is closed. What was
  read stays. Once the file changed on the disk, the browser doesn't read it any more, and it has to be chosen again.

Nothing that was read in it is written to the browser's storage.

## Save to file

Chromium stores the Save picker's `FileSystemFileHandle` in `bineye-bitsmixer` IndexedDB under
the document id, its local entry and the node id. On reload the **Write** click requests write
permission directly on the handle. Each Write stages the value in private storage and streams it
to the chosen file. Save As copies bindings to the saved file's entry. Open keeps the entries
separate. Firefox and Safari download a single value each time **Write** is pressed.

When `showDirectoryPicker` is available, a Save to file node can bind a directory handle under
`folder:<node id>`. **Write** requests permission on the directory handle and stages each file
in private storage before streaming it to the directory. Browsers without the directory picker
show that list export is unavailable.

The same IndexedDB map holds the monitor sidebar's pins (DOCUMENT.md, "The per-device
map") under the same entry: a string of monitor ids beside the handles, read and written by
`webPins` and `setWebPins`, copied on Save As and pruned on open with the destinations. A document
opened without a handle (a dropped file, Firefox and Safari) has no entry: its pins are the
session's.

## VS Code

The webview can't load a worker from its resource origin (`vscode-resource` is another origin than
the webview's document), and a `blob:` worker's own fetches don't go through the webview's service
worker (14.5.3). So:

- the page fetches `engine-worker.js` and the glue, and makes a `blob:` URL of each; the worker is a
  module worker of the first, and imports the second;
- the `.wasm` is fetched by the page and given as bytes in `hello`;
- the webview's CSP allows only that: `script-src 'nonce-…' <cspSource> blob: 'wasm-unsafe-eval'`,
  `worker-src blob:`, `connect-src <cspSource>`. The self-test's page and BitsMixer's editor have
  it (VSCODE.md); Words' editor keeps its own.

OPFS and its sync access handles work in the webview, and the VS Code webview runs the same
single-threaded build.

BitsMixer's editor in VS Code (its document, saving, backups, links and trust) is
[VSCODE.md](VSCODE.md).

**VS Code's files: the extension reads the file, and the page copies it into OPFS.** The worker's
reads are synchronous (one thread), so the extension host can't serve windows on demand: that
would need `Atomics.wait` on shared memory, and the webview isn't cross-origin isolated. A file
input in the webview would give a `File`, but a sheet's linked file is a path the extension
resolves (`bitsmixer-sources.md` 1.2), with no file dialog in the webview. So the extension reads
the file and posts it to the page 4 MiB at a time, 4 pieces in flight; the page writes each piece
into OPFS (`createWritable`), and the worker reads the copy through its sync access handle. Neither
side holds the whole file. Measured with the 2 GiB input on this PC: 7.7–9.3 s (232–277 MB/s),
most of it the OPFS writes. The copy costs its size in OPFS while it's open.

A file input does work in the webview: the self-test's probe (`--browser vscode --input file`)
sets it through VS Code's remote debugging port, and the worker reads the `File` in place, with no
copy. It's the slower route there, though: `FileReaderSync` reads are slower in VS Code's Electron
than in Chrome, so the full run took 42.9 s against about 20 s on the OPFS copy (28–30 s with the
copy itself), and 4 % of the slices passed 10 ms (the longest 17.6 ms).

## The self-test

**One script for every host** (`selftest/script.ts`): the desktop's page (HOST.md) and the web's
(`web/selftest-page.ts`) each give it a host: the client over their transport, the 2 GiB input,
and their own failures. The shared steps: the desktop self-test's chain on the 2 GiB input; 16
windows of the input against the generator; previews and an undo; prefix windows; the full run and
Reverse against AES-CBC; kept, sought and cold 64 KB windows; cancels; the frame gaps at 4 windows
per frame against the idle and allocation controls.

The web's own steps:

| Step | What it checks |
| --- | --- |
| a path | `openFile('/etc/passwd')` is refused |
| memory and slices | the store's peak within its budget, the memory at most 512 MB; 99 % of the slices within 10 ms, none over 30 ms |
| first graph edit | a fresh worker loads an empty graph and adds Parse media in under 150 ms, including round-trip transport |
| small file reads | Parse media walks a generated 3.2 MiB CBR MP3 through a Blob and a reopened masked OPFS entry. Worker-side host reads are bounded by the file's 64 KiB blocks plus a few whole-chunk reads for hashing. |
| terminate | the worker terminated mid-run: the request ends with `engine-gone` (`killed`); the next one starts a new worker, with the file and the graph again, and gives the same bytes |
| cancel by terminate | a slice stalled for 5 s: the cancel can't get in, and the transport terminates the worker after 1 s |
| trap, abort | `unreachable` and `abort()` in the engine: the worker goes (`crash`), the next request works |
| memory.grow fails | a worker of its own fills its memory to the maximum: a window that needs new chunks is the node's `outOfMemory`, and after the memory is given back the same worker answers |
| an op's own memory | a worker of its own, its store full of finished values: XZ at its default preset and a scrypt of 128 MiB give their results, XZ's preset 9 is refused with the kept results still in memory, and a kept value is right |
| a large picture again | a worker of its own: a lossless WebP of 50 megapixels (191 MiB in one block) and ten small results, all new five times: decoded each time, by the same worker |
| hostile messages | 29 malformed messages: each refused, or dropped when it has no id; the same worker answers after |
| protocol | a worker refuses a `hello` of another version, and ends |
| disk cap | a worker with a 32 MiB budget and a 256 MiB cap: the full run is the node's `limitSpill`, the spill stays under the cap, the worker answers after |
| quota | Chrome only (the runner lowers the origin's quota through CDP): the node's `LimitError`, and the worker answers after |
| OPFS after | no `bm-spill-*` folder and no input left in the origin's OPFS |

**The input.** In Chrome, a disk `File`: the runner writes the 2 GiB input and sets the page's
file input through CDP (`DOM.setFileInputFiles`). Firefox and Safari can't be given a file
without a person, so the worker writes the input into OPFS with the engine's own generator
(`?input=opfs`). In VS Code, the extension streams it from disk (above).

**How it runs:**

```
node scripts/bitsmixer/build-engine.mjs --build <wasm dir> --wasm --emsdk <emsdk> --vcpkg <vcpkg>
node scripts/bitsmixer/build-web-selftest.mjs --out <page dir> --build <wasm dir>
node scripts/bitsmixer/web-selftest.mjs --page <page dir> --out out.json --work <dir> --browser chrome|firefox|safari|vscode
```

- `build-web-selftest.mjs` bundles the worker and the page with Vite's build API into the folder,
  with the engine's glue and `.wasm` and their sizes (`sizes.json`); it refuses `dist/`.
- `web-selftest.mjs` serves the folder on 127.0.0.1 and takes the results (`POST /log`,
  `/partial`, `/done`; Chrome's `/control` for the file input and the quota). Each browser runs
  with a profile of its own in the work folder, removed afterwards with its OPFS: Chrome Beta
  through CDP (never the stable Chrome), Firefox with frames and timers kept running when covered,
  VS Code Insiders (never the stable VS Code) with its own user-data and extensions folders. A
  browser is closed by its own profile's processes, never another's. Safari (macOS) runs as a
  `safaridriver` session, which keeps its own website data and window and needs Safari's "Allow
  remote automation"; the session's end closes its window, and the user's Safari stays.
- **VS Code:** the extension opens the self-test only in an extension development host, and only
  when `BINEYE_BM_SELFTEST` names the page's folder. Its module (`out/bm-selftest.js`) is a file of
  its own that `.vscodeignore` keeps out of the `.vsix`; nothing in `package.json` contributes it.
  The runner opens a Words document to activate the extension (an editor association in the run's
  settings makes VS Code wait for it), the extension writes `<out>.partial.json`, `.done.json` and
  `.log`, and quits when the page is done (`BINEYE_BM_SELFTEST_QUIT=1`).
- **Deadlines** (HOST.md, "The self-test"): 15 minutes in all, and 2 minutes after the partial
  results. A run past them is written as it stands, marked `forced`, with exit code 2; 0 when every
  check passed, 1 when one failed.

The sizes (Emscripten 7.0.0, `-O3`, gzip 9): the engine's `.wasm` 1,566 KB (598 KB gzipped), its
glue 12.6 KB (4.5 KB), the worker 14.7 KB (5.1 KB).

## Later

- **Pthreads, where the page is cross-origin isolated** (14.5.3): the site needs COOP
  `same-origin` and COEP `require-corp`; VS Code only with `--enable-coi`, and its pthread glue
  then needs a patch for its `blob:` worker URL. Threads would give a cancel by a flag and free
  OPFS handles at once on `terminate()`; the single-threaded build stays for the rest.

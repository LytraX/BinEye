# BitsMixer's engine

The engine is the C++ library that holds BitsMixer's data and runs its operations ("ops"), alone or
as a graph. The same code is built natively (Windows, macOS, Linux) and to WebAssembly. This page
covers what exists today: the layout, the op interface, how to add an op, the graph and its
evaluator, the cache, bypass and limits, repeat, chains (inlined), the trimmed OpenSSL, and the
checks.

The desktop host, which runs the engine as a process of its own, is HOST.md; the web worker,
which the web app and VS Code run it in, is WEB.md. Not built yet: sources beyond values in memory
and local files, the iteration nodes (Map, Try range, and Repeat over a group: Repeat is a node's
mode for now, below), chains per item and repeating (below), and recorders.

## Layout and namespaces

The C++ is two libraries in two folders. BinEye is the application, and BitsMixer is
one of its tools: the code another tool could use is BinEye's, and only the graph and what runs it
are BitsMixer's.

| | BinEye's shared code | BitsMixer's engine |
| --- | --- | --- |
| Folder | `src-shared/cpp/bineye/` (`core/`, `text/`, `record/`, `hash/`) | `src-shared/cpp/bitsmixer/` (`engine/`, `session/`, `web/`, `tests/`) |
| Namespace | `bineye::` (`bineye::text`, `bineye::record`, `bineye::hash`, `bineye::number`, `bineye::plat`, …) | `bineye::bitsmixer::` (`…::ops::<op>` for the generated specs, `…::list`, `…::doc`, `…::test`; the desktop host's `…::host`, `…::proto`, `…::links`) |
| CMake | `bineye_shared`, a static library | `bm_engine_core`, `bm_engine_ops`, `bm_engine`, `bm_engine_session`, each on `bineye_shared` |
| Macros | `BINEYE_` (`BINEYE_COLD`, `BINEYE_NOINLINE`, the HTML tags' X-macros) | `BM_` (`BM_OP`) |

- **The rule:** a file is BinEye's when nothing in it is about graphs, nodes, ops, ports, runs, the
  cache, a session, a document or the worker. The chunk store is BinEye's: the rope, the sink and
  every parser stand on it, and it knows nothing of graphs.
- **The boundary:** `bineye/` never includes a `bitsmixer/` header. `bineye_shared`'s include
  folder is its own only, so a stray `#include "engine/op.h"` in a `bineye/` file doesn't compile
  (`C1083: Cannot open include file`). No grep script stands in for this.
- **Includes** are written from the library's folder: `core/rope.h`, `text/unicode.h` and
  `record/record.h` are `bineye/`'s, `engine/op.h`, `session/session.h` and `tests/check.h` are
  `bitsmixer/`'s. A path in this page is written the same way.
- **Names:** code in `bineye::bitsmixer` finds `text::`, `record::`, `Rope`, `ChunkSink` and the
  rest unqualified, because `bineye` encloses it. An op's anonymous namespace is inside
  `bineye::bitsmixer` for that reason (a `using namespace` of it wouldn't reach `bineye`'s names).
- **The error ids** are in two headers, read through one `engine_errors`: the limits, the cancel,
  I/O and the number reader's in `core/errors.h` (the store, the sinks and the parsers throw
  them); the parameters', the constraints', the graph's, the repeat's and the lists' in
  `engine/errors.h`, whose `engine_errors` sees the shared ones too (a using-directive) and holds
  `engine_errors::all`. Their texts are BitsMixer's (`engine.texts.en.json`): another tool that
  shows them brings its own.
- **Split for the boundary:** `Value` (a rope's read view, `core/value.h`) left `engine/op.h`, so
  `text/regex.h`, `text/unicode.h` and `core/numeric_op.h` need no op header; an element's
  string-value and a kind's name (`record/item_text.h`) left the list writer
  (`engine/record_values.h`, which builds a `list` and stays BitsMixer's).

```
src-shared/
  cpp/
    CMakeLists.txt     both libraries: the packages, the compile settings, the standalone build
    bineye/            BinEye's shared code (bineye_shared, namespace bineye)
      CMakeLists.txt   the library and its include folder (the boundary)
      core/            the chunk store, ropes, the sink, an input value, the typed errors, hashing,
                       masking, CRC-32, the number value and its text, the wide integers and the
                       Math ops' semantics, the platform seams, the encoders' alphabets
      text/            the text encodings' table and streaming codecs, Detect encoding, Fix
                       mojibake, Unicode, regex (RE2), the line index ("Text encodings" below)
      compress/        the compression formats on zlib-ng, bzip2, liblzma and zstd
      image/           the `image` value's layout and its reader of rows, its PNG writer, the readers
                       of picture files ("Images" below), and the bilevel PNG writer of Generate
                       QR's image, all on zlib-ng
      record/          the `record` value's layout and reader, the parsers (JSON and its dialects,
                       YAML on rapidyaml, TOML, XML, HTML), the writers (Format JSON, YAML, TOML,
                       XML to JSON), JSONPath (RFC 9535), XPath, CSS selectors, Query, and what
                       the Tree monitor's pins share ("Records" below)
      hash/            the digests on OpenSSL, HMAC, BLAKE2's MAC (header-only)
      password/        the rules and the draw of passwords ("Passwords" below)
    bitsmixer/         BitsMixer's engine (namespace bineye::bitsmixer)
      CMakeLists.txt   the engine's libraries, the op table, the test runner, the fuzz targets, the
                       WebAssembly builds
      engine/          the op interface, parameters, one op's run, the graph, the evaluator and its
                       executors, the cache and the value pool, lists and their order, a record's
                       matches as a list, the document's container, the patched input
      session/         the hosts' side: the graph's JSON form, and the session (commands, files
                       handed over open, asynchronous requests), HOST.md
      web/             the web worker's engine: the session behind a C API (WEB.md)
      tests/           the test runner (core tests, vectors, generic checks, graph scenarios,
                       session tests, concurrency tests), the fuzz targets, the benchmarks
    triplets/          the vcpkg triplet of the WebAssembly build
    vcpkg-ports/       overlay ports for both builds: the trimmed OpenSSL, zstd without its legacy
                       decoders and threads (its README.md)
  ops/
    op.schema.json     the JSON Schema of op.json (generated: don't edit)
    chain.schema.json  the JSON Schema of a built-in chain's chain.json (generated: don't edit)
    shared-params.json the parameters several ops share (Most output), by name
    engine.texts.en.json   the engine's own error texts
    <category>/<op>/   one folder per op: op.json, the C++ code, texts.en.json, vectors/
    <category>/<chain>/  or one per built-in chain: chain.json, definition.json, texts.en.json,
                       vectors/ ("How to add a built-in chain"); never both in one folder
    graphs/            the graph scenarios: graphs, edits, requests and what they must give
  encodings/           the text encodings: encodings.json (the list), data/ (the standards'
                       index and mapping files and tables of ours, SOURCES.md), vectors.json
                       (both engines' codec vectors)
  password/            the passwords' rules, words and vectors, for C++ and TypeScript
  jsonpath/cts/        the JSONPath Compliance Test Suite, as data (SOURCE.md)
  yaml/test-suite/     the YAML test suite's cases with a JSON form, as data (SOURCE.md); yaml/
                       ryml-fails.json, the cases rapidyaml reads wrong, with the reasons
  toml/toml-test/      toml-test's files for TOML 1.0.0, as data (SOURCE.md)
  ops-fixtures/chains/ the test fixture's chains, in chain folders as src-shared/ops/ holds
                       them: never shipped, read by the chains' tests and the runner
  typescript/tools/bitsmixer/  the zod schema of op.json, the texts module's builder, their tests;
                       encodings/, the page's codecs on the same table
scripts/bitsmixer/     the generators and the check scripts
```

`src-shared/ops/` stays where it was: BitsMixer's op specs, vectors and sources, which the
TypeScript reads too. Its C++ is in `bineye::bitsmixer`.

Generated code goes to the build folder, never into git:

- **the op table** (`bm_ops_gen.h`, `bm_ops_table.cpp`, namespace `bineye::bitsmixer::ops`), made
  from every `op.json` and `texts.en.json` by `scripts/bitsmixer/gen-op-table.mjs`, which CMake
  runs at build time;
- **the texts module**, one TypeScript object of every op's texts (and every built-in chain's, under
  `chains.<id>`), made by `scripts/bitsmixer/gen-op-texts.mjs`. The page's ops module
  (`virtual:bitsmixer-ops`) builds the same tree with the same code (`op-texts.ts`).

One exception, the encoding tables ("Text encodings"): they're committed, because the page imports
its table in every build and test (Vite, Jest, the VS Code bundle, Node scripts), and a check keeps
both from going stale.

### The core

BinEye's `core/` and BitsMixer's `engine/`:

| File | What it is |
| --- | --- |
| `core/store.h` | The chunk store: immutable chunks of 1 MiB under one memory budget, an LRU, and spill to disk. Going over the budget is a `LimitError`, never a crash. |
| `core/op_memory.h` | An op's memory outside the chunks (a library's, an op's arrays): counted in the store's budget while it's held, idle chunks making room first ("An op's own memory", below). |
| `core/rope.h` | A value's bytes: a rope of pieces of chunks. Slicing and concatenating copy no bytes. A rope's key is structural: the chunk hashes, offsets and lengths of its pieces. |
| `core/value.h` | An input value: a rope's size, random access and pinned runs (an op's `ctx.input(i)`). |
| `core/hash.h` | The chunk hash (xxh3-128 under a random secret made per launch) and key hashing (BLAKE3). The secret and the chunk hashes never leave the engine. The hash algorithm's id is part of every key. |
| `core/chunk_sink.h` | The only way an op writes output. It cuts the output into chunks from its start, seals them (the store hashes them), and enforces the output's budget. |
| `core/errors.h` | The typed errors (`OpError`: `InputError`, `LimitError`, `Cancelled`, `EngineError`) and the shared error ids. Every value an error carries is capped where it is made: 256 characters, then `…(N characters)`. |
| `core/mask.h`, `core/crc32.h` | The masking keystream (the spill, a document's entries); CRC-32. |
| `core/platform.h` | The two platform seams: files (paths natively, the worker's handles on the web) and the chunk pool. Nothing else calls the OS. `platform_posix.cpp`, `platform_win.cpp`, `platform_web.cpp` (WEB.md). |
| `engine/value_pool.h` | Whole values kept for later. Under pressure the store asks the pool to drop values whole, least recently used first, never a held one. |
| `engine/op.h`, `engine/op_spec.h`, `engine/params.h`, `engine/errors.h` | The op interface, below. |
| `engine/run.h` | Runs one op on values: checks the parameters, reads wired parameters, enforces the constraints and limits, and drives the op by its shape. Its preparation step is what the evaluator uses per node. |
| `engine/graph.h` | The graph: nodes, wires, edits, and the checks on load and on every edit. |
| `engine/evaluator.h` | Runs a graph: requests for byte windows, fused runs, generations, cancel, states and progress. |
| `engine/executor.h` | Who runs the evaluator's slices: a thread pool natively, a pump the host calls in WebAssembly. |
| `engine/cache.h` | The cache's keys, and the cache: finished values in the value pool, one budget with the store. |
| `engine/container.h` | The document's container (below and DOCUMENT.md): the ZIP reader, appended saves, recovery, compaction. |

An input's bytes can also come from any `ChunkSource` (`core/store.h`): a file (`FileSource`), or, in
the tests, a generated value. Its chunks hold it, so it lives as long as any value that reads from
it, cached ones included.

The store's rules:

- **Inputs** are read into budgeted chunks and hashed when first pinned. The last pin drops an
  input chunk unless an item walk retains it in the store's LRU. A partial rope read of an already
  hashed input takes the requested range from the source, or from the resident chunk during an
  item walk.
- **Web file reads** of up to 64 KiB use a 512 KiB LRU cache in WebAssembly. It holds eight aligned
  blocks shared by opened files, document containers and the spill. A hit copies from memory
  without a trip to JavaScript. A larger read goes straight to the host. Writes, truncation and
  close discard the cached blocks for that handle. Native builds use the OS file cache.
- **Spill** goes to one file per store, which is deleted on close (Windows) or unlinked (POSIX). The
  file sits in a folder of its own with a lock file. Opening a store removes the folders of stores
  that are gone (a crash, a power cut). **Spill is masked**: the store draws a key per
  launch and XORs every write with the documents' keystream (`mask.h`), so the user's bytes never
  sit on disk as they are; the key never leaves the engine.
- **A chunk that doesn't fit**: the store can be under its budget while malloc has no
  piece large enough for a chunk, as in the web worker, where a short chunk's buffer goes back to
  malloc (its pool keeps only whole chunks' buffers): a fused run whose producer flushes a short
  chunk every step (Zeros into Zstandard compress, which outran it) filled the store with chunks
  of 367 KB on average, and a 1 MiB chunk couldn't be cut from their gaps afterwards
  (`outOfMemory` while the store held 101 MB of its 448 MiB). A chunk's allocation, and a spilled
  chunk's read back, now evict chunks one at a time until one fits (`Store::allocEvicting`):
  each evicted buffer goes back whole to the pool, or to malloc beside its neighbours. Idle chunks
  that can't be spilled go with the cached values that hold them (`Store::dropIdle`). When no piece
  is large enough after that, cached values are dropped until one is: a great many short values
  leave what the engine keeps of each between the gaps, also with their bytes in the spill
  (`evaluator/no-piece`, and `evaluator/no-piece-small` for the engine's own small allocations).
- **An op's own memory** (`core/op_memory.h`): a library an op calls, and an op's large arrays,
  take memory outside the store's chunks, so results kept only to be quick would leave it none. It
  counts in the store's budget beside the chunks for as long as it's held, on every host: chunks and
  op memory together stay under the budget, and what's above it (64 MiB on the desktop and in the
  web worker) stays for the rest of the engine.
  - **Room first:** `opAlloc` asks the store (`Store::takeForOp`), which counts the block and evicts
    idle chunks until both fit, then allocates. Never a pinned chunk or a held value. A chunk
    reserved while the op runs finds the same count, so the room isn't taken back.
  - **What can't fit is refused first, with nothing evicted** (null, never an exception: the callers
    are C). `Store::roomForOp` says the most there is: what's free where the host knows it (the web
    worker), else the limit on the engine's process (`StoreConfig::memoryLimit`, from the host's
    Hello), less what's in use, the chunks' 16 MiB below, and the engine's own memory; plus every
    idle chunk. A library that takes its memory in pieces is asked for as a whole first (`opFits`:
    XZ compress), or its first pieces would evict values for a run its last piece refuses.
  - **An op larger than the budget still runs when the process can hold it:** a budget isn't a
    reason to refuse it. The chunks keep 16 MiB then, or the op couldn't write its result; the
    total passes the budget for that long. When chunks in use can't be evicted either (no spill, or
    no room left in it), the chunks may take up to the budget alone, while the process holds both.
  - **The count falls by what it rose:** a block of 64 KiB or more is listed by its address, so
    whoever frees it needs no size. It goes back through `opFree`, libarchive's `free` too; a plain
    `free()` would leave it counted. Smaller blocks aren't counted.
  - A C library gets `opAlloc` and `opFree` through its allocator hook: liblzma
    (`compress/op_lzma.h`), zstd, bzip2, ryml, and libarchive
    (`libarchive/include/bm_libarchive_config.h`). An op's own array uses `OpVector`: scrypt's
    table, SLH-DSA's message, the line diff's. **A new library or array that can take more than a
    few MB needs one of them**: C++'s `new` isn't counted.
  - **When an allocation fails anyway** (memory in pieces, or taken by something not counted) while
    an op runs (`OpMemoryScope`, set by the evaluator around each slice), idle chunks are evicted
    until it fits; C++'s `new` has this through a new-handler.
  - A thread that holds the store's or the value pool's lock can't evict (`NoEviction`), and an
    eviction that runs out of memory itself ends without one: it never throws to the library, and
    never ends the engine. Dropping values takes no memory (`ValuePool::relieve`), nor does a pin's
    end: a chunk owns its place in the LRU, as a destructor can't fail.
  - **The engine's own small allocations** are in such a scope too: a slice from its first line to
    its last, and each call of the web worker. One that fails with nothing left to drop ends its run
    with `limitNoMemory`, and what the exception left half done is put right (`settle`): a run that
    ended before its requests were answered answers them, a run planned without its job fails, a job
    whose wait is over goes on. Otherwise the engine would be busy for good with nothing to run. A
    value there's no memory to keep isn't kept (`ValuePool::put`).
  - **Saying so takes no memory**, as the next allocation may fail as well: a run and a request have
    room for that error's name from their start (`failForMemory`, `refuseForMemory`), and a
    request's end, a destructor, marks what's still needed on the runs themselves (`needed`).
    `evaluator/new-fails` lets every seventh allocation of a sheet fail, alone and with the one
    after it, one a run (`BM_NEW_FAILS_EVERY=1`: each of them; `BM_NEW_FAILS_ROW=7`: seven in a row
    instead).
  - **With nothing left to evict** the node fails with `limitNoMemory`, whatever C++ code asked
    (`std::bad_alloc`, evaluator item `evaluator/no-memory`).
- **A small value holds only what it uses:** a chunk is made at its full size, as the output's size
  isn't known. A value that ends in its first chunk, at most a quarter full, is copied into a buffer
  of its own size (`ChunkWriter::fit`), so one of a few bytes holds 4 KiB. A long run's short chunks
  stay whole: the pool takes their buffers back as they are.
- **A spill extent can be split**: a freed extent waits for a chunk of its length; with
  none, the shortest longer one is taken and its rest freed again. Before, a spill at its cap whose
  extents were all freed whole chunks' (a decompression bomb stopped at `limitSpill`) refused
  every short chunk, so nothing more could be evicted and the next run failed at `limitMemory`.
- **The disk cap** (`spillLimit`) bounds the spill. When neither memory nor spill has room, whole
  values are dropped through the value pool.
- **WebAssembly** spills to OPFS, in a folder the web worker makes and locks before the store
  opens (`StoreConfig::spillFolder`; WEB.md). Without a worker (the test runner under Node) it runs
  in memory only.

## Documents

The session (`session/session_docs.cpp`) holds documents: containers open on files the
host gave it (a File frame with `writable` to write), each under a name the page chose (`doc`).
The commands are HOST.md's table; a container's refusal is a `ContainerError` with its code, which
the hosts answer as `{ code: "document", reason }`. The format is DOCUMENT.md.

- **`add`** in `docSave` and `docCompact` names new entries: `{ name, mask?, from: { file } }` copies
  an engine file's bytes (masked with `mask` on the way), `{ name, mask?, from: { doc, entry } }`
  another document's entry (as stored), `{ hex }` or `{ text }` typed bytes, and `{ file,
  patch }` or `{ doc, entry, mask?, patch }` a patched value, written applied: the base read
  through its mask, the new entry under its own. The page never sends embedded bytes; only the
  manifest (a string) is sent. `drop` names entries a save leaves out.
- **An embedded input** is `{ entry: { doc, name, mask } }` in an input's value: read in place from
  the container, unmasked on the way. Its cache key is the entry's identity token, which a copy
  (`add` from another document, a compaction) inherits: saving a sheet or saving it elsewhere
  doesn't rerun anything.
- **A patched input** is `{ entry, patch }` or `{ file, patch }`: the base read in place
  through `engine/patch.h`'s `PatchedSource`, with the patch's pieces between its stretches. Its key
  is the base's identity and the patch's hash. The rules, the limits and the fold are DOCUMENT.md's
  "The patch"; `tests/patch_tests.cpp` runs `tests/patch-vectors.json`, which the page runs too.
- **`docCheck`** compares an entry's stored bytes with their CRC. Reading a value never does: a value
  whose bytes changed in the file is given as it is, and whoever shows it or passes it on asks. It
  keeps nothing between two steps, so a check begun in one container goes on in another one that a
  save copied the entry into. A compressed entry is refused (`entryUnreadable`): its CRC is of what
  it unpacks to, and no source reads one.
- **`docExport`** writes one entry, unmasked, into a file the user chose (*Save the data as a file*).
  The page asks for 16 MiB at a time, so other commands go between two steps and a cancel stops it at
  the next one. As with `docCheck`, a step reads the entry in the container that has it by then.
- **`valueWrite`** writes a stretch of a node's output into a file the user chose: a monitor's *Save
  the data as a file…* asks for its value a stretch at a time, so the value is never held whole and
  none of it goes through the page. It's a request (`Session::write`), not a command: the window
  comes from the evaluator as a view's does, with a priority, and ends `cancelled` or `stale` the
  same way; then it's written in pieces of at most 1 MiB, a cancel taken up between two
  (`session/value_writes.h`). Natively that is a thread of its own, there only while something is
  written, so a slow disk holds up no view; in a worker the pieces take turns with the evaluator's
  slices. The file is cut at `at` first, so a stretch asked again (after a restart, or an edit that
  was undone) replaces what its first try left. The reply comes once nothing more is written, and
  `closeFile` ends the writes into its file before it answers.
- **`fileWrite`** writes bytes the page made (a Diff's patch, a Report's page) at an offset into a
  file the user chose, in order: the first piece empties the file, the last flushes it.
- Both write only a file opened as a save target (the desktop's file created after its save dialog,
  VS Code's save file, the web's export scratch), refusing any other (`notSaveTarget`: a document,
  its working copy, an input), and `at` is at most the file's length (`writeGap`), so a file never
  has a hole.
- **`fileQuick`** is a linked file's quick fingerprint (DOCUMENT.md, "The linked reference").

## The op interface

An op is one class, made by the generated table for its id. `findOp` binary-searches the generated
index of ids and loaders. The matching loader initializes its specification once in a stable slot.
Opening a graph or adding its first op builds only the specifications that the graph uses. Full
enumeration through `opTable()` initializes all slots and returns them in their original order.

```cpp
#include "bm_ops_gen.h"   // the generated header: bineye::bitsmixer::ops::<op>::Params, errors, port indices
#include "engine/op.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = bineye::bitsmixer::ops::encode_base64_decode;   // the id, dots and dashes as underscores

class Base64Decode : public StreamingOp {   // the engine's names, and bineye's (ChunkSink, text::), unqualified
    void begin(OpContext& ctx) override { p_ = spec::readParams(ctx.params); }
    void push(OpContext& ctx, ByteSpan piece) override { /* ... ctx.out(spec::outputs::out) */ }
    void end(OpContext& ctx) override { /* ... */ }
    spec::Params p_;
};
} // namespace
} // namespace bineye::bitsmixer

BM_OP(encode_base64_decode, Base64Decode)
```

- **`WholeOp`** is the default. `run(ctx)` sees its inputs whole, through the rope (`ctx.input(i)`:
  `size()`, `read()`, `span()`), and writes through `ctx.out(i)`. This is safe for any size, because
  the store spills what doesn't fit. The evaluator calls `step(ctx, bytes)` instead, until it
  returns true: about `bytes` of work a call, the op keeping its place between calls, so a slice
  stays short ("Slices", below). The default `step` is `run` whole; an op that can run long on a
  large input overrides it (Reverse does).
- **`StreamingOp`** is an optimisation the op declares (`"shape": "streaming"`). Its main input
  arrives in pieces of any size (`push`), and its output must not depend on where the pieces are
  cut. The chunk-boundary checks hold it to that.
- **Seekable ops** (`"seekable": true`) give a window of their output without the prefix: a
  streaming op implements `seek` and `beginAt`, a whole op `readWindow`. A whole op whose
  `outputSize` isn't exact for its input, or that has no input, also implements `windowSize`: the
  output's size for this run, which the evaluator cuts its windows to (Slice's range, Concat's two
  sizes, a generator's size parameter). The runner's seek check holds every seekable whole op to
  it: the window size must be the full output's. `readWindow` may decline a window for a run
  (false: Extract file's compressed entry), and the evaluator runs the value instead
  ("Archives", below).
- **A `bytes` port takes `text`** (the page shows it as an Encode text chip at UTF-8, UI.md), an
  input or a wired parameter: as its UTF-8 bytes, which is what a `text` value is inside
  (bitsmixer-nodes.md 1.1), so nothing is converted. One rule, `portTakes` in `engine/op_spec.h`,
  the same as the page's (`op-spec.ts`). Not the other way: `bytes` into a `text` port is refused,
  as decoding needs a choice (Decode text: the page puts its converter, a hidden Decode text,
  between them, UI.md). Graph vectors: `text-into-bytes.json`, and `refusals.json`'s bytes into
  text.
- **An input that accepts another type:** a port's `accepts` lists other types it takes
  as they are, besides `portTakes`. No op uses it (Parse JSON's `text` is the rule's). The graph's
  check takes such a wire; any other mismatch is refused (the page inserts converters).
- **Inputs:** an op has one input, several (Concat's `a` and `b`) or none (the generators). A whole
  op reads each through `ctx.input(i)`. A streaming op gets its main input in pieces (its bypass
  pair's input, or its first) and any other whole. An op with no input is a whole op: the evaluator
  runs it in steps, and seeks it from its parameters alone when it's seekable.
- **`SinkWriter`** (`core/chunk_sink.h`) puts bytes one at a time straight into the sink's chunks, for
  an encoder; `flush()` commits them, once at the end of each piece.
- **Parameters are typed.** The generated `Params` struct has one field per parameter: an enum class
  per `enum`, `bool`, `int64_t`, `double`, `std::vector<uint8_t>` for bytes, and `std::string`.
  `ParamSet::validate` has already checked them against the spec: types, enum values, ranges, length
  constraints. A parameter with a `port` can be wired, and then the wire wins.
  `ctx.params.wired(id)` says whether it was, for an op whose refusal names the port (PEM encode's
  `badLabelWired`): the same rule, the words saying where the value came from. A parameter's
  `port` can say `"accepts": ["list"]`, as an input can (`ParamSpec::portAccepts`, read as an
  input's spec through `asPort()`): a list wired into it is taken whole, not run per item. The
  typing names such parameters (`Typing::listParams`), `prepareRun` keeps the list for the op
  (`ctx.params.wiredList(id)`, a list's value) and leaves the field's own value as the node's.
  A port without `accepts` behaves as before: a list into it runs the op per item.
- **Errors are typed:** `InputError`, `LimitError`, `Cancelled` (`core/errors.h`). Each carries an i18n
  key and its values, never English.
  - An op throws only the errors its `texts.en.json` names. The generated header has one constant
    for each (`spec::errors::badPadding`), so any other name doesn't compile. Its key is
    `<op id>.errors.<name>`.
  - The engine's own errors (limits, parameters, constraints, cancel) are `engine.errors.<name>`.
- **`ctx.kept`** holds values an op keeps for its later runs on the same main input, whatever its
  parameters: `put(name, value)`, `get(name, out)`. They lie in the cache under the op's id and
  version, the input's key and the name, so anything may be gone, and a run gives the same without
  them. They go there when the run has ended well: one that failed or was cancelled leaves nothing. Null outside a graph and in a run per item. Decode image keeps the canvas after a frame there,
  and where the frames' chunks are.
- **`ctx.progress`** takes bytes done and the total; an op that looks for something says `setSearch`
  instead, a share of its work and what it tries now (["Read QR"](#read-qr)). **`ctx.checkCancel()`** throws `Cancelled`.
  Check it once per chunk (1 MiB).
- **An op never allocates its output itself, never opens a file, never reads the clock and never
  starts a thread.** The import check refuses those. MSVC's `std::chrono` clocks are inline, so
  on Windows the check looks for what they import (`_Query_perf_counter`,
  `_Query_perf_frequency`, `_Xtime_get_ticks`, with or without the leading underscore, also as
  `__imp_` names). A step's length is bounded by its work: a budget
  of bytes or items a step, never a deadline.

## The cover

What is made with a secret isn't given to anyone who doesn't name the secret. It is the engine that
refuses, so a view, a strip or a tool that forgets to ask gets a refusal and never the value.

- **A secret** is an input of the graph with `"secret": true` (`session/graph_form.h`). One without
  a value has `{ "missing": "API_KEY" }` in its place: what reads it fails with `secretMissing`, "API_KEY is a
  secret and has no value here", and nothing is covered by it.
- **What is covered** (`engine/cover.h`): every output with a secret anywhere before it, with its
  size, its counts and its errors. It's worked out from the graph, again at each load and edit, and
  a graph without a secret pays only for the search for one. An instance's inner nodes are covered
  as what is wired into them; where an instance repeats, or runs per item, by all that comes in, also
  in an instance inside it with nothing wired in. A wired parameter covers whether another one hides
  it or not, as what comes in is checked before that.
- **It's no part of a value or of its key.** A secret with the bytes of an ordinary input makes the
  same cached value, covered at the one node and given at the other.
- **The permission** is `shown` on a request or a write: the ids of the secrets' nodes that the user
  chose to show there. All of an output's have to be among them. As it names secrets and not the
  output, a secret wired in later covers again, also for a request already under way: it's checked
  when the answer is made, not when the request comes. `bineye-cli run` names the sheet's secrets for
  the results of `--show-secret`, and a server for an agent can name none (`headless/script_host.cpp`).
- **The refusal** is the error `covered`, with the ids (`covered` in the reply). `runCovered` runs the
  node all the same and refuses then, with its state and its error, for a strip or a Check that says
  no more than that.
- **What is said without permission:** the state, the progress as a share out of 100, the list of the
  covered outputs (`covered` in a status), and an error with its place and its kind. An error's
  values are given only where they name parts of the graph (a port, an op, a parameter); any other is
  `…`, as an error can quote what it couldn't read. So is the item or the pass that failed, and how
  many there were.
- **Not covered:** how long a run took, and whether two values were equal where a list's items share
  one run. `stats` gives the size of all stored values together, from which that of a covered one can be
  guessed. A Check's pass or fail is given on purpose, so whoever may edit the sheet can try a guess
  against a secret.

`tests/cover_tests.cpp` makes random graphs with secrets in them, asks for everything in every way,
and looks for the secrets' bytes in each reply. `client/covered-ways.test.ts` lists each command of
the engine, each function of the web's, each method of the page's client and each function that the
program without a window gives its script, and what it gives of a covered value; one it doesn't list
fails. So are the requests to the secrets on this device, where only `read` answers with a value. `scripts/cli/check-secrets.mjs` searches all that a built `bineye-cli` prints and writes.

## Text encodings

`text` is UTF-8 inside (`bitsmixer-nodes.md` 1.1); every other encoding is at the edges: the
Decode text and Encode text ops, the Input's Text mode, the text monitor. They share one table of
48 encodings: UTF-8, UTF-16 LE/BE, UTF-32 LE/BE; ISO-8859-1 to 16 (no 12); Windows-1250 to 1258;
Mac Roman, Mac Greek, Mac Cyrillic; the DOS pages 437, 737, 850, 852, 866, 869; KOI8-R and KOI8-U;
Shift_JIS, EUC-JP, ISO-2022-JP, GBK, gb18030, Big5, EUC-KR and windows-874 ("The CJK encodings"
below).

**The table, for both engines.** `src-shared/encodings/encodings.json` lists each encoding: its id
(stored in documents, never renamed), its names, its group, and the data file a single-byte one
comes from. `scripts/bitsmixer/gen-encodings.mjs` (the builder is
`src-shared/typescript/tools/bitsmixer/encodings/gen-tables.ts`) reads these files and writes:

- `src-shared/cpp/bineye/text/encoding_tables.inc`, the C++ table, included by `text/encodings.cpp`;
- `src-shared/typescript/tools/bitsmixer/encodings/tables.gen.ts`, the page's.

A single-byte table is the 128 code points of bytes 0x80 to 0xFF (0xFFFD: undefined); the build
fails if a file's lower half isn't ASCII. The data files are the WHATWG Encoding Standard's index
files and, for the encodings WHATWG lacks, Unicode.org's mapping files (ISO-8859-9 and 11) and
tables of ours with only bytes and code points (the DOS pages but 866, Mac Greek);
`src-shared/encodings/SOURCES.md` gives each one's URL and date, or where its values were checked.
`gen-encodings.mjs --check` and `tables.test.ts` fail when a committed table differs from what the
files give, so neither table is edited by hand.

- **ISO-8859-1 is the real Latin-1.** WHATWG maps the label to windows-1252; here every byte is
  its own code point, so 0x80 to 0x9F are the C1 controls. `tables.test.ts` tests it.
- **Where two bytes map to one code point**, the encoder takes the first (WHATWG's index pointer).

**The codecs** (`text/codec.h`): a streaming `Decoder` (bytes in any pieces, code points out, with
each error unit's bytes and offset) and `encodeCodePoint` (a code point's bytes, or none). The
error units are WHATWG's: UTF-8's maximal subparts, UTF-16's lone surrogates and an odd last byte,
a single-byte encoding's undefined byte; UTF-32, which WHATWG doesn't have, as Python reads it (a
unit past U+10FFFF or a surrogate, and 1 to 3 bytes left at the end). The page's codecs
(`src-shared/typescript/tools/bitsmixer/encodings/encodings.ts`) have the same units (`Decoded.units`).

**Own code, not simdutf.** Measured with `em++ -Oz` (Emscripten 7.0.0), the same seven calls
(decode UTF-8, 16 LE/BE and 32 to UTF-8; encode UTF-8 to 16 LE/BE and 32): simdutf 9.1.1 is
39.4 KB, 8.7 KB gzipped; this codec is 3.5 KB, 1.5 KB gzipped. simdutf's checked conversions also
stop at the first error, so replace, escape and pieces of any size would be own code around it
anyway.

**The shared vectors** (`src-shared/encodings/vectors.json`, 375 cases, the CJK
encodings' from an own WHATWG implementation, below): for every encoding, every
byte value decoded, every character it defines encoded, a long mixed text both ways, its undefined
bytes, and characters it can't hold; for the UTF encodings, the edges of each length, every kind of
invalid sequence, surrogates, odd lengths and BOMs. `scripts/bitsmixer/encoding-oracle.py` writes
them from Python's codecs, run apart from both engines (`--write`; without it, it checks), and
records which oracle each encoding has. Where Python's own codec disagrees with the standard's
table (Windows-1250 to 1258 but 1256, KOI8-U), the table wins: SOURCES.md lists the bytes. They
run in the engine's runner (`tests/text_tests.cpp`, in the vectors suite: each case whole and in
1-, 3- and 7-byte pieces, one report line each, compared between native and WebAssembly) and in
Jest (`encodings/vectors.test.ts`, which also checks the 29 WHATWG encodings against Node's
`TextDecoder`).

**`internal`** in an `op.json` marks an op the page uses itself and the picker doesn't offer (the
line index, below).

**An `encoding` parameter** must name one of the table's ids: anything else (a newer document's
Shift_JIS) is refused by the parameter check (`engine.errors.paramValue`, with the parameter and
the id), never read as another encoding.

### Decode text and Encode text

`text.encoding.decode` (`bytes` → `text`) and `text.encoding.encode` (`text` → `bytes`), in
`src-shared/ops/text/`: streaming, not seekable (a character's size varies), on the codec above.

- **Decode text's invalid bytes:** *replace* (the default) writes U+FFFD per error unit; *error*
  stops at the first unit, with its bytes and its offset in the input; *escape* writes each of the
  unit's bytes as `\xNN` (lower case, as Python's `backslashreplace`).
- **Decode text's BOM:** *use* (the default) is WHATWG's "decode": a UTF-8 or UTF-16 BOM at the start
  picks the encoding and is dropped, and so does a UTF-32 one when the encoding set is UTF-32 (WHATWG
  has no UTF-32, and `FF FE 00 00` is also a UTF-16 LE BOM and U+0000). It's the default because a
  BOM is never part of the text, and a file that has one says its own encoding better than a guess.
  *keep* decodes it as U+FEFF; *ignore* drops the set encoding's own BOM and never changes the
  encoding. The op holds the first 4 bytes until it can decide; an error's offset counts a dropped
  BOM.
- **Encode text's characters it can't hold:** *error* (the default: a lost character is the bug a
  user would want to see) stops at the first, with the character, its code point and its offset in
  the text; *replace* writes `?`; *escape* writes `&#N;` in decimal, WHATWG's "html" error mode, what
  browsers write in a form: every HTML or XML reader reads it back, and it holds any code point
  (`\uNNNN` would need surrogate pairs above U+FFFF and has no standard reader).
- **Encode text's BOM:** *Write a BOM* puts U+FEFF first in the UTF encodings; the others have none.
  A text that isn't valid UTF-8 (it can't come from a `text` port, but a fuzzer sends anything) is
  read as WHATWG's UTF-8 decode reads it, U+FFFD per error unit.
- **Budgets:** Decode text's output is at most 4 times its input (an escaped byte), its budget's
  ratio. Encode text has no budget: its output is at most 8 times its input (`&#65533;` for one
  invalid byte) plus a 4-byte BOM, and a ratio budget would refuse a BOM on an empty text
  (`outputSize` is `unknown` for the same reason).
- **Vectors** (`vectors/made.json`, 152 and 118 cases), all from Python's codecs, written by
  `encoding-oracle.py --ops` and checked by `op-oracle.py`: every byte of every encoding decoded, and
  every character it defines encoded; a mixed text of each; each mode over several units of each
  codec's kind; 10 KB of 2-, 3- and 4-byte characters and of UTF-16 surrogate pairs (one unit
  first, so 4 KiB pieces split a pair), which the runner's pieces split at every byte; every BOM in
  each mode, half BOMs, and errors after one; characters each mode can't hold; 3 MiB + 1 of random
  bytes (decode) and of Base64 text (encode).
- **Round trips** (`decode/roundtrips.json`): random bytes through Decode and Encode text, unchanged,
  in the 26 single-byte encodings that define all 256 bytes, each to its own code point. Not in the
  UTF encodings (random bytes aren't valid there) nor in the nine pages with undefined bytes
  (ISO-8859-3, 6, 7, 8, 11, Windows-1253, 1255, 1257, DOS 869): such a byte comes back as U+FFFD.

### The encoders' alphabets

Base64, Base32 and Base58, encode and decode, take more standard alphabets and a custom one
(`core/alphabet.h`, each with its source):

| Op | Alphabets | Their definitions |
| --- | --- | --- |
| Base64 | standard, URL, **IMAP** (`+,`), **crypt** (`./0-9A-Za-z`), custom (64) | RFC 4648 §4, §5; RFC 3501 §5.1.3 (modified BASE64 of IMAP mailbox names: no padding); Drepper's "Unix crypt using SHA-256 and SHA-512" (the alphabet; no padding) |
| Base32 | standard, extended hex, **Crockford**, **z-base-32**, **Geohash**, custom (32) | RFC 4648 §6, §7; crockford.com/base32.html (no padding; decoding takes either case, I and L as 1, O as 0, and skips hyphens); Zooko's z-base-32 (no padding); Geohash's alphabet (no padding) |
| Base58 | **Bitcoin** (the only one before), **Ripple**, **Flickr**, custom (58) | draft-msporny-base58-03; the XRP Ledger's address alphabet; Flickr's short URLs' |

- **Dropped:** bcrypt's alphabet (`./A-Za-z0-9`): it has no published definition, only OpenBSD's
  source code. The vector of an unknown alphabet names it.
- **Padding:** the alphabets whose definitions have none (IMAP, crypt, Crockford, z-base-32,
  Geohash) never pad, whatever *Padding* says; *Padding* is for the others. A single-case alphabet
  (z-base-32, Geohash) is read in either case unless *Strict*; Crockford's always.
- **Custom:** the `custom` text parameter, shown only while *Alphabet* is Custom (`visibleWhen`),
  its default the standard alphabet. Its spec's `alphabet: { size, exclude }` rule: `size`
  printable ASCII characters (! to ~), none twice, none of `exclude` (the padding, `=`). The page
  checks it as it's typed (UI.md, `text`), and the op checks it again (an error each:
  `alphabetLength`, `alphabetRepeat`, `alphabetPad`, `alphabetAscii`). A leading zero byte in
  Base58 is the alphabet's first letter (Bitcoin's `1`, Ripple's `r`).
- **Versions:** each of the six ops is `version` 2 and `paramsVersion` 2. The stored parameters
  only gained values and a parameter with a default, so an old sheet's parameters are valid as they
  are and mean what they meant: the migration from 1 is none (`alphabet.test.ts` checks the old
  forms against the new specs, and the old vectors still pass). Base58's old sheets have no
  *Alphabet*: its default is Bitcoin's.
- **Vectors** (`vectors/alphabets.json`): RFC 3501's example (`台北` → `U,BTFw`, `日本語` →
  `ZeVnLIqe`), the XRP Ledger's special addresses (ACCOUNT_ZERO `rrrrrrrrrrrrrrrrrrrrrhoLvTp`,
  ACCOUNT_ONE), Crockford's decoding rules; for every alphabet, every byte value both ways and
  10,007 random bytes (5,003 for Base58), and the custom alphabet's errors; outputs from Python
  (`op-oracle.py`). Round trips for every new alphabet, past 4 MiB (Base58 to its limit).

### Base85

`encode.base85.encode` and `encode.base85.decode` stream four-byte groups as five characters
using one of three alphabets. Ascii85 abbreviates four zero bytes as `z`. Its optional Adobe
markers `<~` and `~>` stay together when the encoder wraps lines. Wrapping defaults to off.
Unframed Ascii85 can also fold four spaces into `y`. Its decoder ignores ASCII space, tab, CR,
LF and VT, including around a frame, and checks that shortcuts begin on a group boundary.

Z85 requires a multiple of four input bytes or five encoded characters. The RFC 1924 alphabet
follows Python's Base85 grouping used for binary data. The encoder can keep the final zero padding
as a full group, as used in Git binary patches, or omit its extra digits. A decoder returns all
four bytes of a full group. Z85 and RFC 1924 both refuse whitespace. All variants report malformed
input with a zero-based byte offset, including groups whose value exceeds 32 bits.

### To radix and From radix

`encode.radix.encode` and `encode.radix.decode` convert between raw bytes and unsigned
numbers in bases 2 through 36. Charcode converts between text characters and their Unicode code
points. Radix reads and writes groups of 1, 2, 4 or 8 bytes, with big- or little-endian order for
groups wider than one byte. To radix offers lowercase or uppercase letters and optional zero padding
to the digit width of the largest number that fits the group. With no delimiter, padding is required.

From radix reads either letter case and accepts a matching `0b`, `0o` or `0x` before each number.
Space mode accepts runs of ASCII white space. Comma, semicolon and line break modes also allow white
space around each number. In fixed-width mode, the prefix takes no digit positions, and white space
is allowed only at group boundaries. Errors name the one-based number and a zero-based byte offset
for an invalid digit, overflow, a missing number or delimiter, or a partial fixed-width group. The
encoder refuses a partial byte group. Both ops stream with one group's worth of state.

### Charcode and escapes

Three families in **encode**, an op each way, with a *Style* (or a *Base*) instead of an op per
variant. Like the URL ops they take bytes and give bytes; where the text matters it's read as UTF-8
(`text/utf8_reader.h`, the Encoding Standard's decoder fed a byte at a time, so a character crosses
pieces), and bytes that aren't are refused at their first byte (`badUtf8`). Every refusal names the
byte offset where it is (`offset`), and the page marks that byte in the Hex and Text views on the
op's input, as it does a parser's (`parse-error-highlight.ts`). All six are streaming, not
seekable: the state between pieces is a few bytes and a value.

- **To Charcode, From Charcode** (`encode.charcode.encode`, `.decode`): each code point as a
  number in *Base* 10, 16 (lower case, no prefix), 2 or 8, joined by *Delimiter* Space, Comma,
  Semicolon, Line break or None. None pads each code to U+10FFFF's width in the base (7, 6, 21, 7
  digits) so it reads back. From Charcode reads any run of white space as Space's delimiter, allows
  white space around a code for the others, and CRLF for Line break. White space at the very end
  (spaces, tabs, line breaks, as pasted text has) is ignored with every delimiter, None included;
  inside the codes the rules stay. A code's value stops counting past U+10FFFF, so leading zeros are read as written with no
  width limit. Refused: a digit not in the base (`badDigit`), past U+10FFFF (`pastMax`), a surrogate
  (`surrogate`), an empty code (`emptyCode`: a delimiter at the start, two together, a Comma or
  Semicolon at the end), two codes with no delimiter between (`noDelimiter`), a fixed-width code cut
  short (`cutShort`).
- **Escape string, Unescape string** (`encode.string.escape`, `.unescape`), *Style*:
  - **JSON**, RFC 8259 §7: `\" \\ \/ \b \f \n \r \t \uXXXX`, surrogate pairs past U+FFFF;
  - **JavaScript**, ECMA-262 12.9.4 in strict mode: also `\v`, `\0` (not before a digit), `\xHH`,
    `\u{…}`, a line continuation (LF, CR, CRLF, U+2028, U+2029), and a backslash before any other
    character as that character (NonEscapeCharacter); `\1`–`\9` and `\0` before a digit are legacy
    octal (`legacyOctal`);
  - **C**, C11 6.4.4.4: the simple escapes, octal (1 to 3 digits) and `\x` (every hex digit after
    it), each a byte up to 0xFF (`octalRange`, `hexRange`); `\u`/`\U` as UTF-8, never a surrogate
    nor under U+00A0 but $, @ and the backtick (6.4.3, `cUniversal`); a backslash before a line break is spliced
    out (5.1.1.2 phase 2). C works on bytes: any byte outside an escape is kept, and Escape string
    takes any bytes;
  - **Python**, the str literal: `\\ \' \" \a \b \f \n \r \t \v`, octal up to `\377`, `\xHH`,
    `\uXXXX`, `\UXXXXXXXX`, a line continuation. `\N{name}` is refused in words (`pythonName`): the
    engine holds no character names. Python reads `\ud83d\ude00` as two code points, which have no
    UTF-8, so a surrogate is refused (`pythonSurrogate`).

  Escape: *Escape* Needed (the chosen quote, the backslash, the controls: U+0000–U+001F in JSON,
  and U+007F in the others) or Non-ASCII too (every character from U+007F as well, in the style's
  own form: JSON `\uXXXX` as `json.dumps` writes; JavaScript `\xHH`, `\uXXXX`, `\u{…}`; Python as
  `ascii()`; C each UTF-8 byte as `\xHH`), so the output is ASCII. Hex is lower case. *Quote* (`"`
  or `'`, shown for the styles with two) is the only quote escaped. In C a hex digit right after a
  `\x` escape is written as a three-digit octal escape, since `\x` would read it, and a `?` right
  after a `?` is written `\?`, since `??` begins a trigraph (5.2.1.1) for a compiler that reads
  them. Unescape reads
  exactly the style: an escape it doesn't have (`unknownEscape`) or one cut short (`cutShort`,
  naming the escape's start, `\x`, `\u`, `\u{`) is refused at its backslash, and a lone surrogate
  in JSON or JavaScript at its escape (`loneSurrogate`); a past-U+10FFFF value is `pastMax`. Text
  that isn't an escape is kept as written, raw line breaks and quotes included: the input is a
  body, and no quotes are expected or taken off. This is lenient on purpose: a JSON or JavaScript
  literal can't hold a raw tab, a raw line break or an unescaped `"`, but text with escapes in it
  is often pasted from a log, not from source code, and refusing those would refuse it for nothing
  (the vectors keep cases that show it). The output is UTF-8 except C's bytes.
- **Escape Unicode, Unescape Unicode** (`encode.unicode.escape`, `.unescape`), *Style* `\u`
  (`\uXXXX`, surrogate pairs; Unescape also reads JavaScript's code point form `\u{X…}`, 1 to 6
  hex digits, where a surrogate is refused and a `\u{` with no `}` stays as written), `U+` (4 to
  6 hex digits; `U+` has no end mark, so an escape followed by a hex digit kept as written is
  widened to six, `U+0000E9`, and reads back), `%u` (as `\u`) or HTML/XML (`&#xXXXX;`, no leading
  zeros). Escape: *Escape* Non-ASCII only (from U+0080) or Everything; upper-case hex
  unless *Lower case*. Unescape turns the style's escapes into characters and keeps everything else
  as written, a form that doesn't match (`\u12z`, `U+12`, `&#x;`, `&amp;`) included: `U+` reads as
  many hex digits as there are up to six, HTML/XML also `&#X` and decimal `&#NNN;`, both with any
  leading zeros, and `\u` and `%u` pair surrogates. A reference's value is the code point as written,
  XML 1.0 4.1's reading (`&#x80;` is U+0080; HTML's parser would map it to €). Refused: a lone
  surrogate (any surrogate in `\u{…}`, `U+` and HTML/XML) and a value past U+10FFFF.
  - **Round trips:** Everything always reads back. Non-ASCII only reads back when the text holds
    none of the style's escapes already (`réalité` in `U+` is `rU+0000E9alitU+00E9`).

**The proofs.** `scripts/bitsmixer/escapes-oracle.py` (the standard library only) holds every case
and writes `vectors/made.json` for the six ops (1,017 cases) and the 12 KB `mixed-text.txt` input:
JSON by `json.dumps`/`json.loads`, Python by `ast.literal_eval` (warnings as errors) and
`ascii()`/`repr()`, HTML/XML by `html.unescape` where HTML and XML agree, charcode by `int(…,
base)` and `format`; C, JavaScript and the other Unicode styles by its own reading of the grammar,
cross-checked by the round trip. Its `--check` also runs the ops' examples. The vectors have each
style both ways, the controls, quotes and backslashes, ASCII, BMP and astral text, each refusal at
its place, the round trips (an escape's output read back), 1.1 MB inputs (words, repeated escapes)
by SHA-256, and Escape string's `roundtrips.json` (C on random bytes, past 4 MiB). The fuzz targets
`charcode`, `string-escape` and `unicode-escape` (`tests/fuzz_escapes.cpp`, built once a family)
read any bytes and check that writing then reading gives the input back, in a rope cut anywhere.

### The line index

`text.lines.index` (a `text` input) and `bytes.lines.index` (`bytes`), in `src-shared/ops/text/` and
`src-shared/ops/bytes/`, on `text/line_index.h`: the newlines in each 64 KiB block of their input,
a little-endian u32 per block, for the text monitor's line numbers (UI.md, "The text monitor's line
index"). `unit` says what a newline is: the byte `0A`, or LF's unit in UTF-16 LE/BE or UTF-32 LE/BE
at an offset that's a multiple of it. `bytes.lines.index`'s `encoding` (version 2; wired from a
Detect encoding, the Diff monitor's) overrides it: a UTF-16 or UTF-32 encoding gives its unit, any
other the byte; empty, `unit`'s. Streaming and seekable (output `[4b, 4b + 4)` is input block
*b*); `outputSize` is `unknown`, as 4 bytes per started block isn't a ratio. They're **internal**
(`"internal": true` in `op.json`): the page adds them itself, and the picker leaves them
out; otherwise they're ops like any other (vectors from Python, chunk checks, fuzzing, sizes).

## Records

`record/`. A `record` is a parsed tree whose leaves are byte ranges of its input, never
copies (`bitsmixer-nodes.md` 1.5). JSON was its first format; YAML and TOML write the
same layout, XML the same layout with kinds of its own, HTML XML's kinds by
HTML's rules, P-lists JSON text built over the input, and Fields what a format description reads.
Everything that reads records (the Tree view, the pins, Query, Format JSON; Format YAML, Format TOML
and XML to JSON) reads them all; Query and the pins speak XPath on XML, CSS selectors or XPath on
HTML (the pins XPath), JSONPath on the others.

### The layout (`record/record.h`)

```
[ the source: the input's bytes, shared with the input (no copy) ]
[ the items: 32 bytes each ]
[ the trailer: 64 bytes ]
```

- **The source is the input itself:** `ChunkSink::appendShared` appends the input rope's pieces to
  the output, so a 100 MB JSON's record holds its 100 MB without a byte copied (they take no memory
  of their own, so they don't count against the output budget). An item's offset is an offset in
  the record, which is the same offset in the input: a range a Tree monitor shows is the same range
  in a hex monitor of the input (UI.md, "Highlighting").
- **An item** (little-endian): its kind (null, false, true, number, string, array, object), its
  flags (a name shadowed by a later one, a name or a string with escapes, an integer, a lone
  surrogate), its value's offset and length (48 bits each; a string's quotes included), an
  array's or an object's child count and first child's index, and a member's name as a distance
  back from its value and a length (quotes included).
- **Children side by side:** a container's children are written as one run when it closes, after
  their own children; the root is the last item. So the child *k* of an item is item `first + k`,
  and the children of any item are read with one window. A container's children always come before
  it: the reader (`Reader::item`) refuses children that don't, so no walk of a forged record loops,
  and every walk is bounded at 4096 levels (`kMaxWalkDepth`; Parse JSON's *Deepest nesting* can't
  be set past it).
- **The trailer** at the value's end: `BMR1`, the layout's version, the format (1 JSON, 2 YAML, 3
  TOML, 4 XML, 5 HTML, 6 CSV, 7 P-list, 8 Fields), the item count, the root's index, the items' offset (the source's
  length), the deepest nesting, flags (a name twice; an alias somewhere), and YAML's document
  count; XML's: bytes 44..63 name the encoding its declaration gave when the bytes were
  read as UTF-8 all the same (byte 44 the name's length, 45..63 its first 19 bytes), for Parse
  XML's note.
- **Dialect and comments:** a JSON record's byte 40 is its dialect (0 JSON, 1 JSONC, 2 JSON5); bytes
  48..55 count the comment table's entries (JSON, YAML, TOML); the flag `kTrailerComments` (16) says
  some string is a comment (a Comments output). Below, "JSON's dialects and the comments in the
  layout".

### YAML and TOML in the layout

One layout for every format; the trailer's format says which, and so how a string's text is read.

- **The style** (an item's bytes 14..15, 0 in JSON; `record.h`'s `style`): the value's scalar style
  and its name's (YAML: plain, 'single', "double", | literal, > folded; TOML: bare, 'literal',
  "basic", '''multi-line literal''', """multi-line basic"""; YAML's empty name), a TOML date-time's
  kind (offset date-time, local date-time, local date, local time: strings flagged as such), and
  flags: a YAML tag that isn't a standard one (kept), an anchor, a name that is a mapping or a
  sequence (a complex key: its range is the name's), a number JSON can't hold (.inf, nan).
- **A string's text** is read from its range by its format and style (`record/scalar_text.h`; the
  page's `scalar-text.ts`, held to the same cases, `scalar-text-vectors.json`): JSON's escapes;
  YAML's folding, quoting, escapes and block scalars (a block scalar's range runs from its
  indicator, its content's indentation in `count`); TOML's four kinds of string. A number is written
  as JSON writes it when it's needed (`Reader::numberText`: `0x1F` 31, `1_000` 1000, `.5` 0.5).
- **An alias** is a kind of its own (7): its bytes are the alias (`*name`), its `first` a copy of
  its anchor's item, written as the anchor's node completes, so it always comes before the alias
  (and children still come before parents: an alias deep in a later sibling may close before its
  anchor's own run, which a copy avoids). `Reader::item` gives the anchor's item in the alias's
  place, with the alias's name; `rawItem` gives the alias. "Aliases and the walk limit", below.
- **The layout's version:** JSON's records are byte for byte as before (version 1). YAML's and
  TOML's are version 2, since a version 1 reader would misread them (their strings aren't JSON's,
  an alias isn't a kind it knows): it refuses them as not a record, and the page's reader
  (`record.ts`) reads both.
- **Keys:** a YAML scalar name is addressed by its text (`1:`, `true:` are the names "1" and
  "true"); a complex key shows in the tree but no name selector finds it, so it can't be pinned or
  queried (the Tree view says why). TOML refuses a name twice, as its spec says; YAML's are kept and
  flagged, as JSON's.
- **Ranges:** YAML's are its own (a block mapping from its first name or `?` to its last value).
  TOML's tables are defined in any order, so a table's range is the section that defined it (from
  its name in the header, or in the dotted key), an array of tables' from its first header to its
  last table's end, the root's the whole input; a byte in a table defined elsewhere is found
  through its own section.

### XML in the layout

XML's data model isn't JSON's, so it isn't mapped onto maps and lists (an xmltodict-style mapping
loses things and picks an answer for each of them): the record has XML's nodes as kinds of their
own (`record.h`: Element 8, Attribute 9, Text 10, CData 11, Comment 12, PI 13, Doctype 14,
Document 15), in an XML record only.

- **The root is the document**, its children the prolog's comments and processing instructions,
  the doctype, the root element and what follows it (white space outside the root element isn't
  kept: XPath's root has no text children).
- **An element is a container:** its attributes first (its `attrs`, item bytes 24..27), then its
  content in document order. Its bytes run from its `<` to its end tag's `>`; its name follows its
  `<` (bytes 28..31 its length). An **attribute** is a member as in JSON: its value with its quotes,
  its name `keyDelta` before it. A **text** is its characters as written (references undecoded,
  `kValueEscapes` when it has one or a CR), flagged `kXmlSpace` when it's white space only. A
  **CDATA section**, a **comment**, a **processing instruction** (its target after `<?`) and the
  **doctype** (its name `keyAhead` in, bytes 24..27) keep their markup. `Reader::rawItem` gives
  the names' places as `Item::keyAhead` (two bytes a character in UTF-16).
- **XML's style bits:** `kXmlSpace`; `kXmlDefaulted` (an attribute the DTD's ATTLIST supplied: its
  bytes are the declaration's, in the internal subset); `kXmlTokens` (declared not CDATA: its spaces
  collapsed); `kXmlNsDecl` (`xmlns`, `xmlns:p`: a namespace declaration, not an attribute to XPath);
  `kXmlMixed` (a query's text node over CDATA sections); `kXmlId` (declared ID, for `id()`).
- **The text of an item** (`record/xml_text.h`; the page's `xml-text.ts`, held to the same
  `xml-text-vectors.json`, from expat): character data with the five predefined entities and
  character references read, CDATA sections as they are, line ends as LF; an attribute value
  normalized (3.3.3); a comment's and a PI's text.
- **UTF-16:** the trailer's `kTrailerUtf16LE`/`BE` say the ranges are of UTF-16 bytes; the readers
  decode them.
- **The layout's version stays 2:** an older reader refuses a format it doesn't know
  (format 4) before it reads an item, so it can't misread one; JSON, YAML and TOML records are byte
  for byte as before.
- **An XPath value** (a Query's string, number or bool) is a record of one item of kind String,
  Number, True or False in an XML record: its text is the value, written after the source.

### JSON's dialects and the comments in the layout

```
[ the source ][ the items: 32 bytes each ][ the comment table: 16 bytes each ][ the trailer ]
```

- **JSONC's records are JSON's** (its strings and names are JSON's): version 1, the dialect 1 in
  the trailer. **JSON5's** strings and names have a style, as YAML's do: a string `kSingle` or
  `kDouble` by its quotes, a name `kPlain` (an identifier), `kSingle` or `kDouble`; Infinity and
  NaN are numbers flagged `kNonFinite`. A version 1 reader would read a single-quoted string as
  JSON's, so a JSON5 record is version 2. The reader keeps a JSON record's style only in JSON5.
- **The comment table** (`record.h`, `Comment`; `record/comments.h`): after the items, in file
  order, one entry a comment: its offset and length (its markers included; a line comment ends
  before its line break), its kind (1 `//`, 2 `/* */`, 3 `#`, 4 `<!-- -->`), and its text's range
  without the markers (bytes 13 and 14: the markers' lengths). Its count is the trailer's bytes
  48..55. It's beside the data, never in it: no item points at it, so JSONPath, XPath, the pins,
  Query and Format never see a comment, and a Query's or a pin's record shares the source and the
  items only (`Reader::itemsEnd`), never the table.
- **Layout version 3:** a record with a comment table, or with comment strings (a Comments
  output). An older reader refuses version 3, so it can't misread either: its items
  must fill the room up to the trailer exactly, and a table there would otherwise be read as items.
  Every other record keeps its version, byte for byte: strict JSON's records are as they were.
- **XML has no table:** its comments are nodes already, which XPath's `comment()` must
  see. Its Comments output lists them.
- **A Comments output** (each parser's second port, `comments`): the input's bytes shared, one
  item a comment, a synthetic array of them as the root (Query's matches' shape: a Tree view, pins,
  counts and highlighting work on it), the trailer (version 3, `kTrailerComments`). In JSON, YAML
  and TOML a comment is a string styled `kComment` (bit 13; bits 14..15 its kind less one), whose
  text is its range less its markers (`Reader::text`, the page's `textOf`); in XML it's a Comment
  node, as `//comment()` gives. Written in the parser's own run, from what it found: no second
  parse.

### HTML in the layout

HTML is format 5, with XML's kinds (element, attribute, text, a CDATA section, comment, processing
instruction, doctype, document) and layout version 2: an older reader refuses a format it doesn't
know before it reads an item, so it can't misread one. JSON, YAML, TOML and XML records are byte for
byte as before. What differs from XML (`record.h`, the style bits `kHtml*`):

- **Names aren't their bytes:** an element's and an attribute's name is its bytes lowercased (ASCII
  letters, as the tokenizer does), then SVG's and MathML's case fixed (13.2.6.5's tables: an
  element's namespace in style bits 6..7, an attribute's case table in bits 12..13); an HTML
  `<image>` is an `img`. A foreign attribute (`xlink:href`, `xml:lang`, `xmlns`) has its namespace
  in bits 6..7. `record/html_text.h` reads them; the page's `html-text.ts` is its twin, held to the
  same `html-text-vectors.json`.
- **Implied elements:** an `html`, `head`, `body`, `tbody`, `tr`, `colgroup` or `p` the source
  doesn't write is flagged `kHtmlImplied`, with an **empty range where it was inserted** (the
  token that made the parser insert it); its name is a code in bits 12..14. Its children keep their
  own ranges.
- **Moved nodes and copies:** a node the tree puts away from where its bytes are (foster parenting
  out of a table; the adoption agency's re-parenting of the furthest block, of the nodes it appends,
  of the furthest block's children) keeps its own bytes and is flagged `kHtmlMoved`. An element the
  parser makes again from a formatting element's start tag (the adoption agency's copies, the
  active formatting elements reopened, a `<selectedcontent>`'s clone of its option's content) is
  flagged `kHtmlCopy` and points at that start tag's bytes.
- **An element's range** runs from its start tag's `<` to the end of its end tag when its own end
  tag closed it, else to the start of the token that closed it (`<p>a<p>b`: the first `p` ends
  where the second starts), else to the input's end; never shorter than its start tag. The body and
  the html element end with their end tags when the source has them. A `</br>` (a `br` element)
  starts at its `/`.
- **Texts are ranges of their characters:** the parser joins adjacent characters into a text item
  only while they're side by side in the source; characters the tree joins from places apart (text
  foster-parented around a table's rows, a NUL it drops between them) are text items side by side,
  which XPath reads as one text node (5.7). A text's characters are its bytes with HTML's character
  references read (the named table of 13.5, all 2,231 names, `html_entities.inc`, made by
  `scripts/bitsmixer/gen-html-entities.py` from the standard's `entities.json`; the numeric ones and
  their windows-1252 fixes), line ends as LF and NUL as U+FFFD. RAWTEXT, script data and PLAINTEXT
  read no reference (`kHtmlRaw`); RCDATA (`<title>`, `<textarea>`) reads them, as the spec says. A
  text of white space only is `kXmlSpace`, as XML's, so the Tree view's white space toggle works on
  it.
- **An attribute's value** has its quotes when it has them, none when unquoted, and an empty range
  at its name's end when it has no value; its references are read by the attribute's rule (no `;`
  before `=` or a letter or digit: none, 13.2.5.73). `id` is `kXmlId`, so XPath's `id()` finds it.
- **A comment's markers vary** (`<!-- -->`, `<!-->`, `<!x>` and `</3>` as bogus comments, an
  unclosed one), so its style says how many characters each end takes (bits 0..2 and 3..5). A
  processing instruction (`<?target data?>`, which the standard parses since 2025) is XML's kind:
  its target after `<?`. A CDATA section is one only in SVG or MathML; elsewhere it's a bogus
  comment, as the spec says. The doctype keeps its name's place (`keyAhead`).
- **The trailer:** bytes 40..43 count the parse errors found; bytes 44..63 name the encoding a
  `<meta charset>` declared when the bytes were read as UTF-8 all the same (as XML's);
  the flags say the document's mode (`kTrailerQuirks` 32, `kTrailerLimitedQuirks` 64), which CSS's
  class and id matching follows.
- **The parse errors' table:** after the items, the first 4,096 errors (`kMaxHtmlErrors`), 16 bytes
  each (`HtmlError`: the byte, the error's code, the line, the column in characters), in the order
  of their bytes. A query's or a pin's record has none (`Trailer::htmlErrors` 0).
- **Comments are nodes,** as XML's: no comment table; the Comments output lists them (Comment
  nodes, their markers in their style).

### P-lists in the layout

A P-list is format 7, layout version 2, built over its input as Parse media's record is
(`record/tree_record.h`: scalars and names are JSON text in a block after the input, the trailer
`kTrailerScattered`). A reader from before it refuses the format before it reads an item, and every
other format's record is byte for byte as before. Its items are JSON text, so its names, strings
and numbers read as JSON's; what JSON can't say is in the style (`record.h`), and a reader keeps
only these bits on a P-list's items:

- **A date:** a string whose date kind (bits 6..8, TOML's) is 1, `kOffsetDateTime`: its text is
  ISO 8601 in UTC, `2026-12-04T09:30:00Z`. The Tree view shows it as TOML's offset date-time,
  titled as a P-list's date.
- **Data:** a string whose date kind is 5, `style::kData`: its text is the bytes in Base64
  (RFC 4648's alphabet, padded). The Tree view shows it as such.
- **NaN and the infinities:** a number with `kNonFinite`, written `.nan`, `.inf` and `-.inf` as
  YAML's are. `Reader::numberText` gives no JSON number for them, so Format JSON refuses one
  (`nonFinite`), as it does YAML's.

Pins, Query and Format JSON read a date and data as the strings they are. A dict's name twice is
kept, the earlier flagged shadowed and the trailer `kTrailerDup`, as JSON's. The page's reader
(`record.ts`: `FORMAT.plist`, `DATA_KIND`, `jsonItems`) masks the same bits, and its tests
(`record-plist.test.ts`) check them.

### Fields in the layout (format 8)

A Fields record is what a format description reads ("Format descriptions" below): format 8, layout
version 2, written by `record/fields.h` from the interpreter's tree. A reader from before it
refuses the format before it reads an item. **Every field's value is a range of the input**,
shared, never copied, and its type says how its bytes are read:

```
[ the input ][ the names ][ the tables ][ the computed integers ][ the items, 32 B each ][ the trailer, 64 B ]
```

- **Kinds:** a struct is an object, an array an array, an integer or a float a number, a string or
  plain bytes a string (the type says which), a missing value (an `if` that was false) null.
- **The style:** bits 0..4 the leaf's type (`field::Type`): 1 u8, 2 i8, then u16, i16, u32, i32,
  u64 and i64, each little then big endian (3..14), f32 and f64 likewise (15..18), 19 ASCII, 20
  Latin-1, 21 UTF-8, 22 UTF-16LE, 23 UTF-16BE, 24 bytes, 25 ULEB128 and 26 SLEB128 (1 to 10 bytes,
  a 64-bit value: the reader decodes its seven-bit groups). Then the marks: `kFieldComputed` (32, a
  `let`), `kFieldPartial` (64, a data error stopped the parse inside it), `kFieldAt` (128, read at
  an offset, not in sequence), `kFieldZeroEnded` (256, a string whose zero isn't in its range),
  `kFieldHoldsAt` (512, a container with a field read at an offset somewhere inside it: a ZIP's
  central directory and its entries, whose local headers are elsewhere; the writer marks every
  container on the way up from each `kFieldAt` field), `kFieldBits` (1024, a bit field: its value is
  some bits of its bytes' unsigned integer, their shift in the item's byte 20 and their count in byte
  21; a reader that finds them outside that integer drops the mark and reads the integer whole).
- **Ranges:** a struct's is the bytes it read in sequence, an array's its items', a struct read
  `at` an offset the range it read there; the root's is the whole input. So a container's children
  may lie outside its range, and the trailer has `kTrailerScattered`.
- **Names:** each distinct name once, JSON-quoted, side by side after the input. An item's bytes
  24..27 are its name's offset in that table, 28..31 its length with the quotes (0: an array's item,
  or the root). `Reader::rawItem` puts the name's place in the record, so every reader of names
  (the Tree view, JSONPath, the pins, Format JSON) reads them as JSON's. Array items have no name.
- **Enums and flags:** a directory of 4-byte offsets, then each table: a byte (0 enum, 1 flags),
  three zero bytes, its entries' count (4 bytes) and its entries, 16 bytes each (the value, its
  name's offset and length in the names). A leaf's bytes 16..19 are its table's index + 1 (0: none).
  `fieldTable` reads one; the Tree view's value column will show `0x8664 (amd64)` from it.
- **Computed values** (`let`) have no bytes in the input: an integer's eight bytes (i64le) are in
  the block after the tables, and its range is theirs; a computed string or bytes value is the range
  it names. Either is `kFieldComputed`, and marks nothing in a view of the input.
- **The trailer:** bytes 40..47 the names' offset (the input's length: `Reader::inputSize`), 48..55
  the tables' offset, 56..59 the tables' count. A name twice in one struct is kept, the earlier
  flagged shadowed and the trailer `kTrailerDup`, as JSON's.
- **The flags a reader keeps** (`record.h`'s `kFieldsFlags`, `record.ts`'s `FIELDS_FLAGS`): an
  item's byte 1 holds shadowed, the name's escapes and lone surrogates, `kInteger`, and
  `kSynthetic` (a Query's matches over a Fields record: the root array has no range, its children
  are the record's own items). Both readers mask the byte to these, so a Query's root stays
  synthetic: Kinds gives each match's kind, a Hex click finds its row, and the root has no range.

**What a leaf reads as** (`record/fields.h`: `fieldText`, `fieldNumberText`): an integer as its
decimal (a u64 or i64 whole: the page reads it as a BigInt, and a pin or JSON gives every digit);
a float as the shortest text that reads back as it (`floats::shortest`; NaN and the infinities as
YAML's, decoded from the value, never read from its bytes, in every reader: YAML, TOML (`nan`,
`-nan`, `inf`, `-inf`), JSONPath's comparisons, the pins, the Tree view; so Format JSON refuses
them, `nonFinite`, and a number pin `floatOverflow`); ASCII with a byte over 0x7F, UTF-8 or UTF-16 that
isn't the encoding's, or a lone surrogate, as U+FFFD (a leading U+FEFF is text, kept, never taken
for a BOM); Latin-1 byte for byte; plain bytes in
lowercase hex. The page's reader (`record.ts`, `fields-text.ts`) reads the same, held to it by
`fields-agree.mjs` below.

**The model test** (`tests/fields_tests.cpp`, the runner's `core/fields`): 300 trees built at
random from a fixed seed, with every leaf type, computed values, arrays, structs read in sequence and
`at` an offset, and enum tables, written as records. Each record's accessors, the normalized path of
every item through JSONPath, `$..*` and Format JSON are compared with the model. With
`BM_FIELDS_DUMP=<dir>` it writes each record and the model's JSON and rows;
`node scripts/bitsmixer/fields-agree.mjs --build <dir> --dump <empty folder>` runs it so, reads
every record with the page's `record.ts` and compares each row (path, kind, range, marks, text) and the JSON, numbers exact.

### How the page reads it: windows

The page reads a record through the ordinary window requests every monitor uses: its size, the
trailer (`size - 64`), a page of items (`itemsOffset + 32 × index`), and the source bytes of the
names and values it shows. Neither an internal op (as the line index) nor a new request kind:

- the layout is the value, so a read is a window, cached, pinned and windowed as any value's, the
  same in the four transports, with nothing new in the hosts (an old desktop host serves it);
- an internal op would need a parameter per page asked (an edit per scroll), and a request kind a
  command in each host;
- a child's index is known from its parent's item (`first + k`), so a page of children, a row at
  any depth or the middle of a million-item array is one or two windows.

The page's reader is `src-shared/typescript/tools/bitsmixer/record/record.ts` (the same layout; Jest
checks it against the table above), its reads `features/tree/use-record.ts` (UI.md).

### Parse JSON

`parse.json.parse` (`src-shared/ops/parse/json-parse`): `bytes` (or `text`, as every `bytes` port
takes it) → `record`. A whole op run in steps: its tokenizer (`record/json_index.h`) is a state machine that
keeps its place at any byte, reading through the rope a piece at a time, so a slice stays short and
a cancel lands within a megabyte.

- **UTF-8 only** (RFC 8259 8.1). A UTF-8 BOM is skipped (the root's range starts after it). A
  UTF-16 or UTF-32 BOM, or the zero bytes either puts in the first characters (RFC 4627 3's sniff),
  is refused with an error that names Decode text. Invalid UTF-8 in a string is refused (a `text`
  pin must be valid UTF-8); outside strings, any byte that isn't JSON is.
- **Errors in words,** with the line, the column (in characters) and the byte offset, and what was
  expected and found: "Expected `,` or `}` after the value of `name` at line 1, column 12 (byte
  11); found `"`". An unterminated string or an unclosed container points at where it began.
- **Limits** (5.3): *Deepest nesting* (512; at most 4096) and *Most values* (16 M items), each a
  `LimitError` naming the limit; and the output budget (1 GiB of index, the source not counted).
- **Duplicate names** (RFC 8259 4 allows them): every member is kept; all but the last of a name
  are marked (`kDupShadowed`). Names are compared as text (`"a"` and `"a"` are the same name;
  two different lone surrogates aren't).
- **Numbers keep their text:** `1e400` and a 300-digit integer are kept as written; a pin decides
  what they become.
- **Own tokenizer, not yyjson 0.13.0.** Measured on the same 101 MiB file (a
  1,000,000-item array of objects, 9,000,006 values; MSVC `/O2`, best of 3):

  | | Time | Peak (process) | WebAssembly (gzipped) |
  | --- | --- | --- | --- |
  | own tokenizer, building the record | 0.72 s (146 MB/s) | 528 MB (the store: 376 MB, the input and the index) | its share of the engine: `wasm-size.mjs` |
  | yyjson (its DOM) | 0.20 s | 436 MB | 21.3 KB alone (reader only, `-Oz`) |

  yyjson is faster, but it can't build the index: its values carry no position for objects,
  arrays and literals (only a string or a raw number points into the buffer, in situ, where
  unescaping in place loses a string's raw length), it needs the input in one contiguous buffer
  (a 100 MB copy, past what the web worker's 512 MB can take with the index), and it parses in one
  call, which would hold the web's one thread for the whole parse. In the web worker the own
  tokenizer parses that file in 2.0 s, the tree's first rows included.
- **Vectors** (`vectors/`, 402 cases), every expected record from Python's `json` module
  (`scripts/bitsmixer/json-oracle.py`, run apart: its scanner driven through its own hooks, which
  see where each value starts and ends):
  - **RFC 8259 13's examples** (`rfc8259.json`);
  - **JSONTestSuite's 318 files** as inputs (`jsontestsuite.json`, MIT, byte for byte,
    `vectors/jsontestsuite/SOURCE.md`): the 95 `y_` accepted, the 188 `n_` refused (any of the
    op's errors, `"<op>.errors.*"`); of the 35 `i_`, 22 accepted (huge and tiny numbers, lone
    surrogates, 500 nested arrays, a UTF-8 BOM) and 13 refused (invalid UTF-8 and UTF-16/32
    encodings), each with a `note`;
  - **79 made cases** (`made.json`): every error with its line, column and offset, the BOMs and
    zero patterns, the limits, duplicates, escapes, numbers, whitespace, and 1.2 MiB of mixed JSON
    (`big-json.txt`) that the runner's 4 KiB chunks and uneven ropes cut through every token.

### Parse JSON's dialects

Parse JSON's *Dialect* (version 2; `paramsVersion` stays 1, the parameter's default is JSON):

- **JSON:** RFC 8259, as it was. Where it fails on what a dialect reads, the error names it:
  `commentNotJson` ("Comments aren't JSON: choose the JSONC or JSON5 dialect. The first is at line
  2, column 3 (byte 4)"), `trailingCommaNotJson` (`[1,]` and `{"a":1,}`), `singleQuoteNotJson` and
  `unquotedNameNotJson` (both name JSON5; in JSONC too).
- **JSONC:** JSON with `//` and `/* */` comments (VS Code's, as `tsconfig.json` and
  `settings.json` have them) and trailing commas. A comma alone (`[,]`) or twice is refused.
- **JSON5** (json5.org, 1.0): names that are ECMAScript 5.1 identifiers (Unicode letters, `$`,
  `_`, digits after the first, combining marks, connectors, ZWNJ and ZWJ, and `\uHHHH` escapes of
  them; `record/json5_ident.inc`, from Unicode 14 by `scripts/bitsmixer/gen-json5-ident.py`);
  strings in single or double quotes, with `\x`, `\0` (never before a digit), `\v`, `\'`, line
  continuations (a backslash before LF, CR, CR LF, U+2028, U+2029) and any other character escaped
  as itself, a control character but LF and CR as it is; numbers in hex, with a leading `+`, a
  leading or trailing `.`, Infinity and NaN; comments, trailing commas; its white space (VT, FF,
  NBSP, the BOM, Unicode Zs, U+2028, U+2029). A `\u` high surrogate pairs with a low one past line
  continuations, as ES5's code units do.
- **One state machine** (`record/json_index.h`), in steps, compiled for each dialect
  (`consumeT<D>`, `stepT<D>`): what the dialects add lives in cold, out-of-line functions
  (`extraSpace`, `nameOther`, `escapeOther`, `numberOther`, `consumeOther`), and so do the errors'
  words (`failAt`, `unexpectedByte`, ...). A multi-byte character outside a string (JSON5's white
  space, an identifier's letter, a comment's) is checked as UTF-8 and decided once whole (`Cp`).
- **Speed** (the parser's bench; Xeon w7-3465X, best of 3, five runs before and after interleaved):

  | | Before | After |
  | --- | --- | --- |
  | Strict JSON, 100 MiB, native (MSVC) | 425.4 ms (235 MB/s) | 391.3 ms (256 MB/s), -8 % |
  | Strict JSON, 100 MiB, WebAssembly (Node) | 373.5 ms | 374.6 ms, +0.3 % |
  | JSONC, 10 MiB (35,486 commented users), native / WebAssembly | | 45.7 ms / 41.0 ms |
  | JSON5, 10 MiB (39,827 users), native / WebAssembly | | 72.4 ms / 58.2 ms |

  The first build was 19 % slower on strict JSON natively: building the errors' strings and vectors
  in the hot functions weighed on them (MSVC). Moving the errors out of line made strict JSON
  faster than before.
- **The proofs:**
  - `vectors/dialects.json` (52 made cases): a `tsconfig.json` and a VS Code `settings.json` with
    comments in every place and trailing commas, CRLF, `//` and `/*` in strings, comments with
    UTF-8; JSON5's example from json5.org, identifiers, escapes, numbers, white space, a name
    three times written three ways, lone and paired surrogates; every new error. Each accepted
    case's two records (the tree and the Comments output, their sha256) come from
    `scripts/bitsmixer/json5-oracle.py`, a reader of JSONC and JSON5 of its own, written from the
    specs in Python's standard library; each error's line and column from its offset.
  - **json5-tests** (`src-shared/json5/json5-tests`, MIT, as data, never run; `SOURCE.md`): 83 of
    83 valid files (`.json`, `.json5`) give the oracle's records and JSON, in steps of 1, 7 and
    4096 bytes; 31 of 31 invalid ones (`.js`, `.txt`) are refused; the `.json` files read as strict
    JSON as the oracle says (25 of 26: one holds a comment). `json5-oracle.py --report` checks the
    runner's `json5-suite` lines again.
  - JSON5's texts (strings, names, numbers as JSON writes them): 57 cases in
    `scalar-text-vectors.json`, the engine's reader and the page's held to them.

### Parse YAML

`parse.yaml.parse` (`src-shared/ops/parse/yaml-parse`, `record/yaml_index.h`): `bytes`
(or `text`) → `record`. YAML 1.2, the core schema.

- **rapidyaml** (`ryml` 0.16.0, vcpkg, MIT; c4core MIT, BSD-2-Clause, BSL-1.0): YAML's grammar is too
  large to own. Its parse engine runs with an event handler of our own and its scalar filtering
  off, so every scalar it reports is a range of the input, never a rewritten copy (proved before
  anything was built on it: plain, quoted and block scalars, flow brackets, anchors, tags and
  complex keys all come as ranges or places of the input). The handler streams the items out as
  each container closes, as Parse JSON's tokenizer does; it doesn't use ryml's tree (which refuses
  complex keys). ryml's checks are on in that file (`RYML_USE_ASSERT`: off, a hostile input wrote
  past a two-entry array in its parse engine, which the yaml fuzz target found), and its error
  callbacks, the handler's and its process-wide ones, throw a refusal.
- **One buffer, one call:** ryml parses a contiguous buffer in one go, so the input is copied once
  (a megabyte a step, cancellable), then parsed in one step. On a 10 MiB file that copy is 10 MiB
  more memory for the parse's length, and the parse holds the slice: about 0.26 s natively and 0.23
  s in WebAssembly. A cancel lands within a few thousand events natively (the handler calls the op's
  cancel check: 0.14 ms in the benchmark); in the web worker it lands when the parse step ends, as
  every cancel lands between slices there.
- **The core schema** (YAML 1.2.2 10.3.2): a plain scalar is null (`~`, `null`, empty), a bool
  (`true`, `False`), an int (`12`, `0o17`, `0x1F`), a float (`1.5`, `.5`, `.inf`, `.nan`) or a
  string; `yes`, `no`, `on`, `off` are strings. Quoted and block scalars are strings.
- **Tags:** the standard ones apply (`!!str`, `!!int`, `!!float`, `!!bool`, `!!null`, `!!map`,
  `!!seq`, and their `!<tag:yaml.org,2002:…>` forms; a `%TAG` that gives `!!` another prefix turns
  them off); one that doesn't fit its value is refused (`tagMismatch`). Any other tag is kept as a
  flag, shown in the tree, and the value is read as written. `!!binary` (Base64 inside YAML) is a
  later idea: today it's a kept tag on a string.
- **The merge key `<<`** (YAML 1.1's) is an ordinary key: its value, often an alias, shows under
  it. Merging it into its mapping is a later option.
- **Documents:** *Document*: **First** (the default; the root is its value) or **All** (the root is
  an array of them, with no bytes of its own, as a Query's matches). The trailer counts them either
  way; the Tree view's bar says "document 1 of 3" when First shows one of several. An empty stream
  (or only comments) is refused with First (`empty`), an empty array with All.
- **Anchors and aliases:** an alias whose anchor isn't before it in its document is refused
  (`aliasUnknown`); one inside its own anchor (a cycle) is refused with its path (`aliasCycle`).
- **The encoding:** UTF-8, its BOM skipped; a UTF-16 or UTF-32 BOM, or their zeros, is refused
  naming Decode text (ryml reads UTF-8 only); invalid UTF-8 is refused at its byte.
- **Errors:** ryml's syntax errors with the line, the column and the byte offset, and ryml's words
  when it has more than "parse error" (`syntax`, else `invalid`); one of ryml's own checks
  (`unreadable`). *Deepest nesting* (512; at most 4096) and *Most values* (16 M) as Parse JSON's.
- **ryml's limits:** 6 of the YAML test suite's 279 cases with a JSON form are read wrong by ryml
  itself (its own tree parser gives the same): each uses a tab as separation space
  (`src-shared/yaml/ryml-fails.json`, with the reasons).

### Parse TOML

`parse.toml.parse` (`src-shared/ops/parse/toml-parse`, `record/toml_index.h`): `bytes` →
`record`. TOML 1.0.0 (toml-test's list for it: none of 1.1's additions). Our own parser: the grammar
is small and its ranges exact; toml++ wasn't needed.

- **In steps:** the input copied a megabyte a step, parsed a few statements a step, then written a
  few items a step: no slice holds long, and a cancel lands between steps (9 ms natively, 22 ms in
  WebAssembly, on 10 MiB).
- **In memory first:** tables come in any order (`[a.b]` after `[c]`, dotted keys, `[[arrays]]`),
  so the tree is built whole, then written, each container's children as one run. TOML's rules on
  defining things once are checked as it's built: a key twice (`duplicateKey`), a table twice
  (`duplicateTable`), a dotted key into a table a header defined (`tableDefined`), a value or a
  static array used as a table (`notATable`), an inline table extended (`inlineFrozen`), `[[a]]`
  over a static array (`appendToStatic`).
- **Values:** strings (basic, literal, and both multi-line), integers (decimal, hex, octal,
  binary, underscores between digits; past 64 bits refused, `integerRange`), floats (`inf`, `nan`
  flagged), bools, and the four date-times as strings flagged with their kind (each date checked:
  a month 13 or a February 30 is refused, `badDate`); arrays and inline tables (one line, no comma
  after the last value, as TOML 1.0 has them).
- **Errors:** with the line, the column and the byte offset, in words (`expectedEquals`,
  `badEscape`, `unclosedArray`, ...); *Deepest nesting* (512; at most 4096); 16 M values.

### Parse XML

`parse.xml.parse` (`src-shared/ops/parse/xml-parse`, `record/xml_index.h`): `bytes` (or
`text`) → `record`. XML 1.0 (fifth edition) with Namespaces in XML 1.0, our own parser from the
specs: no library, exact ranges, in steps.

- **In steps:** the input copied a megabyte a step, checked (UTF-8, XML's characters) a megabyte a
  step, then parsed a few constructs a step (a tag, a text, a comment); items stream out as each
  element closes, its children as one run. A cancel lands between steps: 9 ms natively, 5 ms in
  WebAssembly on 10 MiB.
- **Encodings:** UTF-8 (its BOM skipped) and UTF-16 with a BOM. **Bytes that are UTF-8 are read as
  UTF-8 whatever the declaration says:** text from Decode text is UTF-8 and keeps its old
  declaration (`encoding="ISO-8859-1"`), and the engine keys a value by its bytes, so a text wire
  can't be told from the same bytes on a bytes wire (the op's hover says so). **Never silently:**
  the trailer then names the declared encoding (bytes 44..63), and the op's strip shows a quiet
  note, "Declared ISO-8859-1, read as UTF-8" (the name as written; its hover says why). Bytes that aren't
  UTF-8 under a declaration of another encoding are refused with the way round it (`encodingOther`:
  "Decode text from ISO-8859-1 first, then Parse XML"); a BOM that disagrees with the declaration
  is refused (`encodingMismatch`); UTF-32, or UTF-16 with no BOM, names Decode text.
- **The DTD is read, never fetched:** the internal subset is checked (element, attribute list,
  entity and notation declarations, parameter-entity references between them) and kept in the
  doctype's item. Its ATTLIST defaults are supplied (attributes whose bytes are the declaration's),
  its types say which values collapse their spaces and which are IDs. Declarations after an unread
  parameter entity aren't processed (5.1). No external DTD or entity is ever loaded.
- **No entity the DTD declares is expanded:** a reference to one is refused with the reason and
  where it is (`entityNotExpanded`: "BitsMixer doesn't expand DTD entities: `&lol9;` at line 15,
  column 7 (byte 797) refers to an entity the DTD declares"); an external one in an attribute is
  `externalInAttribute`, an unparsed one `unparsedEntity`, an undeclared one `undeclaredEntity`
  where the spec says it must be declared, else `entityUnread` (the external DTD may declare it).
  Billion laughs and XXE can't happen; both classic files are vectors, refused.
- **Namespaces:** prefixes bound, `xml` and `xmlns` reserved, no prefix undeclared (1.0), no two
  attributes with one expanded name, names that are QNames (and entity names, PI targets and
  notation names with no colon). Always on, with no toggle: no real file needs it off (a document
  that isn't namespace-well-formed turns up as a test case, not as a file people keep).
- **Errors** with the spec's constraint names in their words ("doesn't match <title>, open since
  line 4, column 16 (Element Type Match)"), the line, the column (in characters) and the byte
  offset, which the page marks in a hex or text monitor of the input; *Deepest nesting* (512) and
  *Most items* (16 M) as `LimitError`s.
- **Speed** (10 MiB of the same records as an 11 MiB JSON, best of 3): 116.5 ms natively (83 MB/s;
  Parse JSON 47.1 ms), 109.8 ms in WebAssembly (Node; JSON 41.8 ms); peak 107 MB natively (JSON 61
  MB).
- **Its size:** the web worker's engine grows by 109 KB gzipped with XML and XPath (959,304 bytes
  gzipped in all, from 850,169), its three sources built with `-Oz` in WebAssembly only (130 KB
  with `-O3`). Accepted, and the total is one for the web build's load indicator.

### XPath

`record/xpath.h`: XPath 1.0 (W3C, 16 November 1999), our own code, over an XML record:
one parser for checking (`record.path.check`, *language* `xpath`), the page's completion and running;
the Query node's language and the pins' on XML.

- **All of it:** every axis (ancestor, ancestor-or-self, attribute, child, descendant,
  descendant-or-self, following, following-sibling, namespace, parent, preceding,
  preceding-sibling, self), node tests, predicates with proximity positions in the axis's
  direction, the operators, the four types and their conversions (4.2..4.4, numbers written with no
  exponent), the core function library (all 27; `id()` by the DTD's ID attributes, `lang()` by
  `xml:lang`). Variables: none is bound, so `$x` is refused as it's parsed (`xpathVariable`).
- **The data model:** the document (or a root node above a record whose root isn't one: a
  sub-record, a query's matches), elements, attributes (not the xmlns declarations: they're
  namespace nodes), text (every adjacent text and CDATA section as one node, 5.7), comments,
  processing instructions, namespace nodes (in prefix order, which the spec leaves open). The
  doctype isn't a node. White space between elements is text, as the spec has it.
- **Namespaces:** a prefix in the expression is the namespace the document declares for it (its
  first declaration in document order; `xml` always); an unprefixed name in an element test is in
  **the root element's default namespace**, XPath 2.0's static-context rule, so `/project/version`
  finds a pom.xml's version with no prefix. An attribute's unprefixed name is in no namespace. A
  prefix the document doesn't declare is `xpathUnboundPrefix`. In a sub-record (a record pin of an
  element), the declarations outside it aren't there.
- **Errors** are `XPathError`s with the byte offset; the ops give it as a 1-based character
  position (`xpathExpected` with what was expected and found, `xpathUnknownFunction`,
  `xpathFunctionArgs`, `xpathUnknownAxis`, `xpathUnclosedString`, `xpathNotNodeSet` for a
  node-set's place given another type, ...).
- **In steps** (`xpath::Evaluation`): the document's model first (a parent, a document-order key
  and a namespace per item, one item a step), then every path that isn't inside a predicate, in
  steps with its place kept (the step, the context node, the axis walked part way, the predicate's
  candidate), memoized; a predicate's test on one node runs whole, as JSONPath's filter does. The
  same result whatever the budget (the vectors run in steps of 1, 7 and 4096). `//x` with no
  positional predicate on `x` walks once (`descendant::x`).
- **Bounded:** 16 M nodes in a node-set, 2^32 steps (`xpathTooMany`), 64 levels of nesting in the
  expression; a cancel lands every 4096 steps (0.33 ms natively, 0.03 ms in WebAssembly, half way
  through `//user[@vip]` on the 10 MiB file, which takes 511 ms natively, 327 ms in WebAssembly:
  5,715 matches of 40,000).
- **Query on XML** (`record/query.h`'s `XPathQueryRun`): a node-set is the matches' record as
  JSONPath's (in document order; a text node over several items is one text item over them all,
  `kXmlMixed`; a namespace node the attribute that declared it, xml's own an empty string), its
  count the set's size; a string, a number or a bool is a record of one item (above), its count 1.
  *Most matches* as JSONPath's.
- **The pins on XML** (`select.h`'s `selectXml`): the path is an XPath that finds one node (or gives
  a value): text is its string-value (`string()`), number `number()` (NaN refused: `notANumber`),
  bool an XPath bool or a node's text `true`, `false`, `1`, `0`, record an element's subtree, bytes
  the node's own bytes; another kind is `xpathWrongKind` ("The XPath finds a comment; this pin
  gives ..."). The pin ops and Query are version 2 (Pin: Number 3), Check a path version 2 (its
  *language*), Format JSON version 3 (it refuses an XML record: `xmlTree`, "XML has no single JSON
  form").

### The XML vectors and suites

- **The W3C XML Conformance Test Suite** (`src-shared/xml/xmlconf`, the 2013-09-23 release, the W3C
  3-clause BSD licence for test suites, SOURCE.md): `scripts/bitsmixer/xml-suite.py --select` picks
  the valid and not-well-formed cases for XML 1.0 fifth edition and Namespaces 1.0, non-validating,
  and writes `cases.json` with each skip's reason (XML 1.1, an earlier edition's rule, external
  entities, a DTD entity, not namespace-well-formed, the second canonical form, a declaration of
  another encoding on UTF-8 bytes). The runner (`tests/suite_tests.cpp`) parses each in steps of 7
  bytes; a valid case's record, written in James Clark's canonical form, must equal its `out/`
  file. **549 of 549 valid equal; 950 of 950 not well-formed refused; 811 skipped.** Each case is
  an `xml-suite` report line, which `xml-suite.py --report` checks again from expat (which differs
  from the spec on 302 cases: the fifth edition's name characters, which Python's expat lacks, 301;
  a UTF-8 BOM before a declaration of ISO-8859-1, 1).
- **Made cases** (`xml-parse/vectors/made.json`, 68, by `scripts/bitsmixer/xml-oracle.py`): accepted
  documents' records built from expat's events (where each node starts, the ends and the
  attributes' places scanned from there), every error with its place written by hand (its line and
  column worked out), billion laughs and XXE refused, 1.2 MiB of every construct (`big-xml.txt`,
  its sha256) that the runner's chunks cut anywhere; the texts both readers decode
  (`xml-text-vectors.json`, 61, expat's).
- **XPath** (`src-shared/xml/xpath-vectors.json`, 229 cases, `tests/xpath_tests.cpp`): six documents
  (a catalog, a pom, namespaces, an SVG, mixed content, IDs) and expressions over each axis, the
  predicates, every core function, the conversions and comparisons, the default-namespace rule,
  and errors; each run whole and in steps of 1, 7 and 4096. **The expected results come from
  `scripts/bitsmixer/xpath-oracle.py`,** an XPath 1.0 evaluator of its own in Python over
  `xml.dom.minidom` (Python has none): another tree (the DOM), a plain recursive evaluation of the
  spec's rules with every axis walked from its definition (no steps, no `//` shortcut, no memo),
  another number formatting; it shares with the engine only the spec and the three conventions above
  (namespace nodes in prefix order, a prefix's first declaration, the default element namespace).
  Each case is an `xpath` report line it checks again (`--report`). **229 of 229 equal.**
- **The W3C QT3 suite isn't used:** it tests XPath 2.0 to 3.1, whose results are typed (an
  `xs:integer` 3, an `xs:decimal` 0.5, sequences) where 1.0 has a double and node-sets, and whose
  comparisons and functions differ in many small ways; picking the cases whose answer is the same
  in 1.0 would mean reviewing them one by one, for ground the made cases cover.
- **A graph scenario** (`graphs/xml-record.json`): a pom-like file's pins (`/project/version` with
  no prefix, a number, a bool, a record pin queried, an element's bytes), a Query of the test
  dependencies and its count, `count(//dependency)` as a one-item tree, Format JSON refused, billion
  laughs refused, a path checked as XPath; `xpath-oracle.py --graphs` checks its texts.
- **Fuzz targets** `xml` and `xpath` (`tests/fuzz_xml.cpp`, built twice): a document parsed in
  steps, every item read, the tree walked by XPath (`//node()`, `//@*`, `//namespace::*`, ...) whole
  and in steps, as Query runs it, and each top element as a sub-record; an expression and a
  document, run whole and in steps (the same result), then as Query. They run as `jsonpath` does.

### Comments

Every parser keeps its file's comments beside the data (above, "JSON's dialects and the comments
in the layout"), in its own run:

- **JSONC and JSON5:** the tokenizer's comment states (`Slash`, `LineCom`, `BlockCom`) record each
  one as it ends. A line comment ends before LF or CR (JSON5: U+2028 and U+2029 too) or at the
  input's end; an unclosed block comment is refused where it starts.
- **TOML:** the parser records each `#` comment as it reads it (to the line's end, its CR LF not in
  it).
- **YAML: in the gaps.** rapidyaml 0.16's parse engine skips comments with no event (its
  `_skip_comment`; `RYML_WITH_COMMENTS` is only in its tree's handler, not in the parse engine), so
  they're found once the parse is done: every `#` at a line's start or after white space, outside
  every scalar's and name's range (block scalars included), to the line's end. The handler keeps
  the ranges of the scalars and names that hold a `#` (no others are needed), and one memchr pass
  over the input finds the rest; a block scalar's header line (`| # note`) is read for its comment,
  since its range starts at the indicator. A name that is a mapping or a sequence keeps no range of
  its own here: its scalars have theirs.
- **XML:** its comment nodes, in document order, for the Comments output; no table.
- **Limits:** *Most values* counts comments apart: past it, `limitComments`.
- **The checks** (`tests/suite_tests.cpp`):
  - **YAML's way, on the YAML test suite:** each of its 53 cases that have a `#` (and read): every
    comment found is a `#` at a line's start or after white space, to the line's end; the file
    with the comments taken out (and the lines they leave blank) gives the same tree and no
    comment, so none was inside a scalar; and every `#` after white space is in a comment found or
    inside a scalar's or a name's range, so none was lost. 89 comments found; 9 `#` after white
    space inside scalars. The same on toml-test's 70 valid files with a `#`: 201 comments.
  - **The made cases** (`runCommentVectors`): comments in every place each format allows them
    (JSONC, JSON5, YAML: after a directive, a document marker, a value, a quoted value, a block
    scalar's header, in flow collections, after a tag, an anchor, an alias; TOML: after values,
    headers, in arrays; XML: the prolog, an element, after the root) and where a format has none
    (`#` in YAML quoted and plain scalars and a block scalar's content, `//` and `/*` in a JSON5
    string, `#` in TOML strings, `--` in an XML attribute, `<!--` in CDATA). Each comment's text
    and range, in steps of 1, 5 and 1 MiB.
  - **The walk check:** Format JSON, Query and the pins give the same answers on each file and on
    the same data without its comments.

### Parse HTML

`parse.html.parse` (`src-shared/ops/parse/html-parse`, `record/html_index.h`,
`record/html_tokenizer.h`): `bytes` (or `text`) → `record`, and the Comments output. The
WHATWG HTML Standard's parsing algorithm (13.2), as browsers parse: our own code from the spec, no
library, exact ranges, in steps.

- **The tokenizer** (`html_tokenizer.cpp`): every state of 13.2.5, the processing instructions the
  standard added in 2025 included; the input stream's preprocessing (a CR LF or a lone CR is one
  LF; the controls and noncharacters reported, 13.2.3.5). A run of characters is one token, a
  character reference a token of its own with its code points.
- **The tree construction** (`html_index.cpp`): every insertion mode of 13.2.6.4 as the standard
  has them today (the `<select>` content model of 2025: no "in select" mode), foreign content
  (SVG, MathML, the integration points, the breakout tags), foster parenting, the adoption agency
  (its outer loop of 8 and inner loop of 3), the active formatting elements with Noah's Ark, the
  implied end tags, quirks and limited-quirks modes from the doctype, and the form element pointer.
  A `<selectedcontent>` gets a copy of its select's selected option's content at the end (the
  forms chapter's rule; WPT's trees have it).
- **Never refused for being malformed:** the spec recovers from every parse error, and so does
  this. The errors are notes in the record (above): the tokenizer's with the spec's names (13.2.2:
  `eof-in-tag`, `missing-attribute-value`, ...), the tree construction's with ours, in the same
  style, since the spec says only "parse error" there (`missing-doctype`, `non-conforming-doctype`,
  `unexpected-doctype`, `unexpected-start-tag`, `unexpected-end-tag`, `unexpected-character`,
  `foster-parented`, `end-tag-with-open-elements`, `eof-with-open-elements`,
  `misnested-formatting-element`, `unexpected-in-foreign-content`, `xmlns-mismatch`). A run of
  characters in a mode that drops them is one error, not one per character.
- **The scripting flag is off** (nothing ever runs), so `<noscript>`'s content is parsed as markup
  (in head: "in head noscript"). **Nothing is fetched or run:** no script, no style applied, no URL
  resolved, no image or frame loaded; `<template shadowrootmode>` makes no shadow root (as
  `DOMParser` doesn't). **A template's contents are its children** in the record (the DOM keeps them
  in a fragment of their own), so the Tree view, CSS and XPath see them. Out of scope:
  `document.write`, form state, styles, and the fragment (innerHTML) case: Parse HTML parses
  documents.
- **In steps:** the input copied a megabyte a step (UTF-16 decoded to UTF-8 with a mark every 64
  bytes, as XML's), checked (UTF-8, the input stream's errors), then tokenized and built a megabyte of
  input a step, then written a few thousand nodes a step (children before their parent, a
  container's children as one run). The tree is built in memory first because the spec's tree
  changes as it's built (foster parenting inserts before a table; the adoption agency moves nodes).
- **Encodings:** UTF-8 (its BOM skipped) and UTF-16 with a BOM. **Bytes that are UTF-8 are read as
  UTF-8 whatever a `<meta charset>` (or `http-equiv` Content-Type) says,** never silently: the
  trailer names it, and the op's strip says "Declared windows-1252, read as UTF-8" (as Parse XML's
  note: a text wire can't be told from the same bytes on a bytes wire). A declaration of UTF-16 is
  UTF-8 (13.2.3.4). Bytes that aren't UTF-8 under a `<meta charset>` naming another encoding (the
  first 1,024 bytes looked at, as the spec's prescan does) are refused with the way round it
  (`encodingOther`: "Decode text from windows-1252 first, then Parse HTML"); with no declaration,
  `badUtf8` says browsers read such a page as windows-1252, through Decode text. UTF-32, or UTF-16
  with no BOM, names Decode text.
- **Limits:** *Deepest nesting* (512; the standard caps nothing, the record's walks do) and *Most
  items* (16 M), as `LimitError`s with the place.
- **Speed** (a 10 MiB page: 133,000 table rows without `<tbody>`, `</td>` or `</tr>`, and nested
  lists; the same shape as a 12.9 MiB XML; best of 3): Parse HTML 525 ms natively (19 MB/s; Parse
  XML 183 ms, 70 MB/s), 546 ms in WebAssembly (Node; XML 259 ms), peak 248 MB natively. Most of it
  is the tokenizer and the tree construction (about 300 ns a token); the writing about 60 ms. A
  cancel half way lands within 7 ms natively, 18 ms in WebAssembly.
- **Its size:** the web worker's engine grows by 68,463 bytes gzipped with Parse HTML and CSS
  selectors (979,789 to 1,048,252 bytes; `-Oz` for their four sources in WebAssembly); the named
  references' table is 19,255 bytes of it (a build with a one-name table, otherwise the same).
- **Version 1.** The pins, Query (version 4), Check a path (version 3, *language* `css`) and Format
  JSON (version 5) read HTML records.

### CSS selectors

`record/css_select.h`: Selectors Level 4 over an HTML record, our own code: one parser
for checking (`record.path.check`, *language* `css`) and running; Query's language on HTML. An SVG's
style sheets run on it too, over an XML record, with each selector's weight (`specificity`).

- **What it takes:** type and universal selectors, `#id`, `.class`, attribute selectors with every
  operator (`=`, `~=`, `|=`, `^=`, `$=`, `*=`) and the `i` and `s` flags; the descendant, `>`, `+`
  and `~` combinators; `:root`, `:empty`, `:first-child`, `:last-child`, `:only-child`,
  `:nth-child(An+B [of S])`, `:nth-last-child`, `:first-of-type`, `:last-of-type`, `:only-of-type`,
  `:nth-of-type`, `:nth-last-of-type`, `:not()`, `:is()`, `:where()`, `:has()` (relative selectors,
  any combinator first), `:scope` (the root: a query runs on the document) and `:lang()`; selector
  lists, the matches in document order without duplicates. CSS's escapes and comments.
- **Refused, with the reason:** pseudo-elements (`cssPseudoElement`: "`::before` is a
  pseudo-element: it selects no node in the tree"; `:before` and the three others CSS 2 wrote with
  one colon too); the pseudo-classes that depend on a browser's state (`cssStatePseudo`: `:hover`,
  `:checked`, `:visited`, `:focus`, `:target`, `:disabled`, `:any-link`, ... 52 of them); namespace
  prefixes (`cssNamespace`: none is bound; XPath has them); an unknown pseudo-class
  (`cssUnknownPseudo`, naming the ones there are). Errors point at the character, as JSONPath's and
  XPath's do (`cssExpected` with what was expected and found, `cssBadNth`, `cssUnclosedString`,
  `cssTooDeep` past 32 levels of `:not()`, `:is()`, `:has()` ...).
- **Matching as HTML's:** a type selector and an attribute's name match an HTML element's ignoring
  ASCII case, an SVG or MathML element's exactly (`foreignObject`, `[viewBox]`); an attribute
  selector matches attributes in no namespace; class and id match exactly, ignoring ASCII case in a
  quirks-mode document; the values of the 46 attributes the HTML Standard lists (`type`, `lang`,
  `rel`, `hreflang`, ...) match ignoring ASCII case on HTML elements unless the `s` flag says
  otherwise. Selectors select elements only (CSS can't select an attribute or a text: XPath does).
- **In steps** (`css::Evaluation`): the model first, a few items a step (each element's parent, its
  siblings, its name, and its place among its siblings and among those of its type, so
  `:nth-child` and the `-of-type` ones cost nothing more), then each element tested against the
  list; `:has()` looks at the element's descendants (and its following siblings' trees for a
  sibling combinator). A cancel lands every 4096 steps; 2^32 steps at most (`cssTooMany`).
- **Speed** (the 10 MiB page above, 1.3 M items): `tr:nth-child(2n) > td.price` 429 ms natively
  (66,500 matches), `li:has(> img)` 434 ms, `ul:has(img)` 452 ms; 362 to 376 ms in WebAssembly. The
  model is most of it. A cancel half way lands in under 1 ms.

### Query and the pins on HTML

- **Query on HTML runs CSS, or XPath:** an expression that starts with `/`, `(` or a function call
  (`count(`) is XPath 1.0 (`css::isXPath`), anything else a CSS selector (no CSS selector starts that
  way, so there's no setting). An empty expression is the root, shown as `/`. CSS's result is the
  matched elements' record, as XPath's node-set is written (`record/query.h`'s `CssQueryRun`), its
  count the matches; *Most matches* as the others' (`limitMatches`).
- **XPath on HTML** is XML's engine on the same tree, with the HTML Standard's rules for an HTML
  document ("Interactions with XPath and XSLT"): an unprefixed name in an element test is in HTML's
  namespace, and matches an HTML element's name ignoring ASCII case (`//A` finds the `a`
  elements); an attribute's on an HTML element too. An SVG or MathML element needs its namespace:
  the prefixes `html`, `svg`, `math` and `xlink` are bound on an HTML tree (`//svg:path`), or
  `//*[local-name()='path']`. Namespaces are the parser's (an element's style), so
  `namespace-uri()` answers right; `id()` finds the `id` attributes. A text node of several items
  (characters joined from places apart) is written in a Query's matches as its first item; its
  string-value has them all.
- **The pins on HTML** use XPath paths, as on XML: the Tree view writes `/html/body/div[2]/a/@href`,
  or by a key match `//a[@id='main']` (the choice a repeated element offers); SVG's and MathML's
  elements with their prefixes. The pin types as on XML (text: the string-value).
- **Format JSON on an HTML record is refused** (`htmlTree`: "HTML has no single JSON form"), as on
  XML.

### The HTML vectors and suites

- **html5lib-tests' tokenizer** (`src-shared/html/html5lib-tests/tokenizer`, MIT, its licence
  beside it, master at c5495c5): every test from each of its initial states, the tokens (adjacent
  characters as one) and the errors (codes, lines, columns: the suite counts columns in UTF-16
  units) compared with the suite's (`tests/html_tests.cpp`). **7,042 of 7,042 runs give the suite's
  tokens; 7,026 its errors,** and the 16 others differ only in the column of
  `eof-in-processing-instruction`, which the suite places where the data starts and the spec's
  states find at the end (13.2.5.75, 76). Skipped: 4 with a lone surrogate (UTF-8 bytes can't hold
  one) and the 4 `xmlViolation` tests (the infoset coercion of 13.2.9, not the tokenizer's output).
  Each run is an `html-tokenizer` report line.
- **The tree construction suite** (`src-shared/html/wpt-parsing`: the `.dat` files that were
  html5lib-tests' and are now web-platform-tests' `html/syntax/parsing/resources`, 3-clause BSD,
  its licence beside it, at 42e2740 of 2026-11-21): each document parsed in steps of 7 bytes into a
  record, the record written in the suite's tree format and compared with the suite's tree. **1,753
  of 1,753 documents equal; every item's range holds its source** (an element's `<` and its name,
  an implied one empty, an attribute's name and quotes, a comment's `<`). Skipped: the 206 fragment
  (`#document-fragment`) cases and the 14 `#script-on` ones. Each is an `html-tree` report line.
- **Made cases** (`html-parse/vectors/made.json`, 15, by `scripts/bitsmixer/html-records.py`): the
  records of small documents written from item tables made by hand from the standard's steps
  (Python has no WHATWG parser: `html.parser` builds no tree and isn't the standard's), so they
  hold the layout: every field of every item, the parse errors' table, the trailer's mode and
  note, UTF-16's ranges; and the refusals with their places. The texts and names both readers
  decode (`html-text-vectors.json`, 88): a text's references from Python's `html.unescape` (the
  standard's algorithm and table; where it drops the controls and noncharacters a reference names,
  the standard's text by hand), the rest by hand.
- **CSS** (`src-shared/html/css-vectors.json`, 228 cases over three documents, `runCssVectors`):
  every selector above, the case rules (HTML and SVG names, the attribute value list, a quirks-mode
  document's classes and ids), `:has()` with each combinator, `:nth-child(… of S)`, and the refused
  ones; each run whole and in steps of 1, 7 and 4096. **228 of 228 equal.** The expected matches
  come from `scripts/bitsmixer/css-oracle.py`, a matcher of its own in Python over html.parser's
  tree of documents written whole and well-formed (every element opened and closed, `tbody`
  written, so the tree a browser builds is the one the events give; SVG's and MathML's names get
  their case back from the oracle's own copy of the tables): another parser (recursive descent),
  another matching (each combinator walked from its definition, `:has()` over every element,
  `:nth-child` counted afresh). It shares the spec's words and the refused ones' error names; the
  runner checks that the record's elements, by name and namespace, are the oracle's.
  **web-platform-tests' invalid selectors** (`src-shared/html/wpt-selectors`, 33 of
  `dom/nodes/selectors.js`'s list, read as data by `css-oracle.py --wpt` with a regular expression,
  the empty one left out: an empty Query is the root) are refused. Its valid selectors, and the
  `nwmatcher`/`css-select` suites, aren't used: their expected ids are for a document their set-up
  scripts change first (elements made in other namespaces, the URL's fragment for `:target`), which
  can't be read without running them.
- **XPath on HTML:** 24 made cases in the same runner (lowercase names, the default namespace, the
  bound prefixes, `id()`, `namespace-uri()`).
- **A graph scenario** (`graphs/html-record.json`, 17 steps): a page with a table without `<tbody>`
  through the pins (an attribute, a key match, number(), a bool, the bytes of a cell under the
  implied tbody, a record pin queried with CSS), Query with CSS and with XPath, the root, a state
  pseudo-class refused, Format JSON refused, a selector checked as CSS.
- **Fuzz targets** `html` and `css` (`tests/fuzz_html.cpp`, built twice): a page parsed in steps,
  every item's name and text read, the parse errors read, the Comments output read, XPath and CSS
  over the tree whole and in steps (the same result), each top element as a sub-record queried; a
  selector and a page, run whole and in steps, then as Query. They run as `xml` does.

### Aliases and the walk limit

A YAML file of aliases of aliases ("billion laughs": nine lines, each nine aliases of the one
before) is small, and walked whole it's 9^9 strings. Parsing it is linear (an alias is one item).
Every walk of a record (Query, Format JSON, the pins, a record pin's sub-record) reads through one
`Reader`, which counts the aliases it follows and stops past 16 for each item the record holds
(never fewer than 262,144) with a `LimitError`, `engine.errors.limitVisits`: "reading the tree
followed more than … YAML aliases". A legitimate file with many aliases gets room in proportion;
billion laughs (100 items) stops at 262,144. The output budget bounds what's written on the way.
The Tree view never walks: its rows are read a page at a time, an alias's children being its
anchor's. Vectors: the classic file (`vectors/billion-laughs.yaml`, its record built by
`yaml-oracle.py`), and the graph scenario `yaml-record.json` (Query and Format JSON stop).

A record pin's sub-record (`record/select.h`) keeps aliases as aliases, each anchor's copy written
once before them, and shares the whole source for YAML and TOML (an anchor, a TOML table's
children, can be anywhere in it).

### The vectors and the suites

- **The YAML test suite** (`src-shared/yaml/test-suite`, MIT, the `data` branch at 2022-01-17):
  every case with a JSON form (282: 279, and 3 that also say `error`). The runner
  (`tests/suite_tests.cpp`) reads each with Document: All, writes it with Format JSON minified, and
  compares it with the suite's JSON as values; Document: First gives the first document. **273 of
  279 equal; 3 of 3 refused; 6 are ryml's** (above). Each case is a `yaml-suite` report line,
  compared again in Python (`scripts/bitsmixer/yaml-oracle.py --report`).
- **toml-test** (`src-shared/toml/toml-test`, MIT, v2.2.0): the 679 files of its TOML 1.0.0 list.
  A valid file's record is written as toml-test's tagged JSON and compared with its `.json`;
  `toml-oracle.py --report` compares each again with that JSON and with Python's tomllib. **205 of
  205 valid equal both; 474 of 474 invalid refused** (by tomllib too).
- **Made cases** (`vectors/made.json`, written by `yaml-oracle.py` and `toml-oracle.py`): records
  built from item tables made by hand from this section's layout (Python has no YAML parser, and
  tomllib gives no ranges); every error with its line, column and offset; billion laughs; the yaml
  fuzz target's two findings. The scalars both readers decode: `scalar-text-vectors.json` (28,
  the runner's and Jest's).
- **Graph scenarios** (`graphs/yaml-record.json`, `toml-record.json`): YAML → JSON and TOML → JSON
  through Format JSON, a text pin through an alias, number pins (`0x10`, `0x20`), Query and its
  count, Document: All, `.inf` and `-inf` refused, billion laughs stopped. The expected texts are
  checked against the scripts' own values and tomllib (`--graphs`).
- **Fuzz targets** `yaml` and `toml` (`tests/fuzz_structured.cpp`, one source built twice): a
  mode byte, then the text: parsed in steps, every item read raw and followed, Format JSON both
  ways, `$..*` in steps and as a Query, the root as a sub-record. They run with every op when the
  core changes, and with the `parse.*` ops and `jsonpath` when `record/` changes.

### The number value

A `number` value, as the pins give it: 4 bytes of head, then the value, little-endian.

| Bytes | Integer | Float |
| --- | --- | --- |
| 0 | 0 | 1 |
| 1 | flags: `0x01` signed, `0x02` chosen width | 1 (binary64) |
| 2..3 | the width in bits: 8, 16, 32, ... 1024 | 64 |
| 4.. | two's complement, `width / 8` bytes | IEEE 754 binary64 |

Byte 0 is the kind: 0 an integer, 1 a float; **2 is reserved for a decimal** ("Lists"
below), and every reader refuses a kind it doesn't know.

Readers refuse unknown integer flag bits. A negative integer is always signed, and a signed one
may be positive. For example, `00 03 10 00 05 00` represents signed 5 at a chosen 16-bit width.
Read number, a Number input with a width set by hand, Change width, Float conversions to an integer,
typed Fields integers and fixed-width checksums choose a width. Text readers, adapted Number
inputs, computed Fields values, counts, sizes and dates leave the width unchosen. Readers decode
the stored integer before adapting it. Readers and writers use the narrowest width that fits
an unchosen value, signed only when negative. A number list stores each item's flags with that item.

A JSON number with no fraction and no exponent is an integer, exactly, up to 1024 bits (Words'
widest); anything else is binary64 (correctly rounded, `std::from_chars`). An integer past 1024 bits
or a float past binary64's range (`1e400`) is the pin's *wrong kind*, saying why; a float under it
(`1e-400`) is zero, as every binary64 reader reads it.

### JSONPath

`record/jsonpath.h`: RFC 9535, own code from its grammar and semantics, the engine's library (the
pins and the Query node).

- **All of it:** the name, wildcard, index, slice and filter selectors; the descendant segment;
  filter expressions with `&&`, `||`, `!`, parentheses and the comparisons; the function type
  system (2.4.3: a test needs a query or a function of LogicalType or NodesType, a comparison needs
  ValueType, an argument the parameter's type, a comparison's query must be singular); `length`,
  `count`, `value`, `match` and `search` (below, "I-Regexp").
- **Duplicate names:** a name selector finds the **last** member of the name. RFC 9535 leaves it
  open (2.1: an object's names are assumed unique); the last is what JavaScript's `JSON.parse` and
  Python's `json` keep, so a pin agrees with what other tools show. The wildcard and the descendant
  segment see every member as written.
- **Comparisons:** numbers as binary64 (`1 == 1.0`), strings by code point (UTF-8 byte order),
  objects and arrays deeply (an object's last member of each name counts).
- **Order:** a nodelist is in document order; the descendant segment visits a node before its
  descendants.
- **Errors** are `PathError`s with the byte offset; the pin ops give it as a 1-based character
  position (`position`), with the expected and found.
- **Bounded:** a nodelist's size and the steps (16 M nodes, 2^32 steps) and the nesting of
  parentheses, filters and calls (64); a cancel lands every 4096 steps.
- **In steps** (`jsonpath::Evaluation`): the outermost query keeps its place between
  calls: the segment, the current node, the selector, the child inside a wildcard, slice, name or
  filter, and for the descendant segment an explicit stack in place of the recursion. `step(n)`
  goes on for about `n` steps (a child looked at, a filter's test, a value compared) and stops
  anywhere inside a long selector; a filter's test on one item runs whole. `evaluate()` is the same
  evaluation with no budget. The compliance suite runs every case it passes again in steps of 1, 7
  and 4096: the same nodes in the same order (1,248 runs); the `jsonpath` fuzz target does the
  same with a budget its input picks.
- **The compliance suite** (`src-shared/jsonpath/cts/cts.json`, the JSONPath Compliance Test
  Suite at `20ebdcc` of 2026-10-14, BSD-2-Clause, SOURCE.md) runs in the runner's vectors suite
  (`tests/jsonpath_tests.cpp`): each case's document is written by nlohmann's `dump` and read by
  Parse JSON's tokenizer, the query run with normalized paths, and the values and paths compared
  with the suite's. **715 cases, 715 pass**: the 56 that call `match()` or `search()`
  are counted apart too. Each case is a report line, compared between native and WebAssembly.

### The pin ops

Internal ops the page adds per pin (UI.md, "Pins"), in `src-shared/ops/record/path-*`, on
`record/select.h`:

- `record.path.text`, `.number`, `.bool`, `.record`, `.bytes`: a `record` in, the one item the
  `path` finds out, as the type: a string's text (its escapes read, a lone surrogate as U+FFFD); the
  number value; one byte, 1 or 0; the item's sub-record (its bytes shared, its items rebased, the
  same bytes as Parse JSON gives for the item's text alone); the item's own bytes (shared). Their
  errors: the path's (`path*`), `notFound`, `severalMatches` (unless `first`), `wrongKind`,
  `integerTooWide`, `floatOverflow`, `notRecord`.
- **What isn't in the input** (`.bytes` and `.text` version 4):
  - `.bytes` refuses an object or an array whose bytes lie past the root's range, in words
    (`notInInput`). Only a built record has such an item: Parse media's `$.tags` or `$.streams`,
    whose two bytes are the record's own `{}` or `[]`. Before, that pin gave `{}`.
  - `.text` refuses any object or array (`treeAsText`) by saying to pin it as a tree, and that
    Format JSON turns a tree into JSON text.
  - Unchanged: an array item with its range in the input (a frame, a chunk), the root, every
    parsed record's raw bytes.
  - The proof is `graphs/media-pins.json`: Parse media on an MP3 vector, then the pins of
    `$.tags`, `$.streams`, a frame, the title and the root.
- `record.path.check`: no input; nothing out, or the path's error. The path field's parser.
- **Vectors** (`vectors/made.json` each, 85 cases): one JSON with duplicates, escapes, a lone
  surrogate, huge numbers and nesting; the paths by name, index, from the end, by key, wildcard;
  each error. Every output from Python (`scripts/bitsmixer/pin-oracle.py`: its record is
  json-oracle's, and a small walker of the simplest selectors finds the value on `json`'s own
  tree); the check op's 28 cases are made from RFC 9535's grammar, with positions worked out by
  hand.
- **Speed:** the record's reader keeps the run of bytes it read last pinned, so walking
  neighbouring items costs no rope lookup each: `$.users[?@.id==500000].name` over the 1,000,000
  objects of the 101 MiB file takes 0.57 s natively and about 0.7 s in the web worker. A pin op runs
  in one go, not in steps ("Slices", below): a filter over a million items holds the web's
  thread that long.

### Query

`record.path.query` (`src-shared/ops/record/path-query`, `record/query.h`): a `record`
in, every value a JSONPath finds out, as a record whose root is an array of the matches in RFC
9535's order, and their count on a second output (`count`, a `number`). On an XML record the
expression is XPath 1.0 ("XPath", above). **No expression** (empty, the default since
Query version 3) is the format's root, `$` or `/` (on HTML too: CSS selectors or XPath, below in
"Query and the pins on HTML"), so a new Query works on any tree; `$` first
on XML is `xpathJsonPathRoot`, `/` first on the others `pathXPathRoot` (the pins and Check a path
say the same: `record/select.cpp`'s `checkPath` and `checkXPath`). The graph scenario
`xml-record.json` has both defaults and both messages. The expression is a `text`
parameter with a port: a pin or an Input can drive it. The language follows the record's format;
JSON's is JSONPath.

- **No copy:** the output is the input record's bytes but its trailer, shared
  (`ChunkSink::appendShared`: its source and its items), then one run of match items, a root and a
  trailer. A match item is the matched item itself with its name taken off (an array's item has
  none): the same kind, flags, offset, length, count and first child, so its children are the
  input's own items at the same indexes, and its sub-tree costs nothing more. **32 bytes a match**
  in the value, and 16 bytes a match while the evaluation holds its nodelist. A query of a query's
  result shares the same way again.
- **The root** is flagged `kSynthetic` (`record.h`): no bytes of its own (offset and length 0), so
  Format writes its brackets, a record pin of `$` shares the whole source, and the page's
  deepest-row lookup starts at its matches. The trailer is the input's with the new item count and
  root and one more level of nesting, and no YAML document count (record-query version
  5: the matches are one list, which Format YAML must not take for Parse YAML's *Document: All*
  root); the item count stays under 2^32 (a child's index).
- **In steps:** a whole op run with `WholeOp::step`: the evaluation in steps of about the slice's
  bytes / 16 (measured: a step is a child looked at or a test), then the matches written 256 at a
  time. On the web a newer expression's edit cancels the older run between slices; natively the
  evaluation checks the token every 4096 steps too.
- **The match limit:** *Most matches* (1 M by default, at most 16 M), a `LimitError` naming it
  ("The query finds more than 1048576 values (Most matches)"), raised in the advanced options. It
  counts the query's last nodelist only; the nodelists on the way are bounded by JSONPath's own
  16 M (`pathTooMany`).
- **Errors:** the expression's own, with the 1-based position (the pins' table,
  `path_errors.inc`); `notRecord`.
- **Vectors** (`vectors/made.json`, 28 cases): queries on one JSON, the expected records and counts
  from `scripts/bitsmixer/query-oracle.py` (json-oracle's record, its own walker of the selectors
  used, over `json`'s tree): names, wildcards, slices, the descendant segment, filters, the root, no
  match, a name twice, escapes and numbers as written, the limit (past and at it), a wired
  expression, a query of a query's result, the errors. **The compliance suite again:** every case
  JSONPath passes (416) is run as Query (in steps of 3), then Format minified (in steps of 2); the
  text is a report line that `query-oracle.py --report` compares, in Python, with the suite's
  `result` as JSON values in order (a bool never a number), and each match's text with its own text
  in the document. **A graph scenario** (`graphs/query.json`): 600,000 items, a cancel 5 ms into the
  run (it lands in under 1 ms), the count asked again, the matches' record from the same run, an
  edit to an expression with no match.

### Parse CSV

`parse.csv.parse` (`src-shared/ops/parse/csv-parse`, `record/csv_index.h`): `bytes` → `record`.
CSV as RFC 4180 quotes it, our own reader in steps.

- **The bytes:** UTF-8; a BOM is dropped (the first row starts after it); a UTF-16 or UTF-32 BOM is
  refused (`notUtf8Bom`), and so is a byte that isn't UTF-8, at its line and column (`badUtf8`).
- **Quoting:** a field that starts with a quote ends at the next quote not doubled; inside it, the
  delimiter, CR and LF are text and `""` is one quote. An unclosed quote is refused where it opens
  (`unclosedQuote`), a quote inside an unquoted field where it is (`quoteInField`), and anything but
  the delimiter or a line break after a closing quote (`afterQuote`).
- **Lines:** CRLF, LF and CR end a row, mixed in one file. A blank line between rows is a row of one
  empty field (refused by the field count when the rows have more); blank lines at the end of the
  file aren't rows, however many and whatever their line breaks (a spreadsheet's export often ends
  with some). The reader holds the blank lines it meets and makes them rows only when a row follows.
- **Excel's `sep=` line:** a first line (after a BOM) of exactly `sep=` and one character, then a line
  break or the end, declares the delimiter. It is never data: *Header line* 1 is the line after it,
  and the errors keep the file's own line numbers. With Detect the declared delimiter is used (the
  node shows *Detect: Semicolon (sep=)*); a set delimiter that differs is refused naming both
  (`sepConflict`), and so is a character that isn't one of the four (`sepUnknown`).
- **The header:** *First line is a header* (on) and *Header line* (1): the lines before the header's
  are skipped as they are (a title, a comment: not read as CSV, but their bytes must be UTF-8). With a
  header, the root is a list of records, each named by the header's fields; without, a list of lists.
  *Rows as* Lists (with a header) gives the data rows as lists of lists, the header's row left out;
  the names aren't checked then (an empty or repeated name is read as it is). The output `names`
  (*Names*) is a list of the header's names, as text; with *First line is a header* off it writes nothing
  (the page hides the port).
  Refused with the row's line: a row with another field count than the header's (`fieldCountHeader`)
  or, without a header, than the first row's (`fieldCountFirst`); a name twice (`duplicateName`); an
  empty name (`emptyName`); a header line past the file's last line (`headerPast`).
- **Every value is text**, as written: `12` and `true` are strings. Format JSON shows them quoted.
- **In the layout** (format 6, CSV): the root is an array of rows, a row an object (with a header)
  or an array (without), a field a string whose range is its bytes as written, quotes included. A
  quoted field is styled "double" (`style::kDouble`), and its text is read without its quotes, a
  doubled quote as one (`record::csvText`). A row's members' names are the header's fields (each a
  distance back from the value, as every format's names are), so the header's bytes are named once
  and shared by every row. Items: the fields, then the rows, then the root; the deepest nesting is 2.
- **In steps:** about the slice's bytes a step, half a megabyte at most; the rows' items are
  written in steps after the last byte is read, through 1 MiB blocks. Output budget 1 GiB; past
  4 GiB from a header's name to a value, refused (`limitDistance`).

#### Detect's rule

*Delimiter*: Detect (the default), Comma, Semicolon, Tab, Pipe or None (one column: each line one
field, whatever it holds). Detect is computed once, inside the op, when its reader reaches the
header's line (it reads the sample ahead of itself). The op gives what it chose on the internal
output `chosen` (`comma`, `semicolon`, `tab`, `pipe`, or `none`; followed by ` sep` when a `sep=`
line declared it), which the node shows as *Detect: Semicolon* in its Delimiter field.

1. **The sample:** from the header's line (the lines skipped before it don't count), the first 64 KiB
   or the first 100 records past the header (101 with it; 100 without a header), whichever ends
   first. A record the 64 KiB cut leaves open is left out, unless no record ends inside the 64 KiB:
   then that one record is the sample.
2. **Each candidate** (comma, semicolon, tab, pipe) is counted per record, outside quoted fields:
   the sample is read with the candidate as the delimiter, so a quote opens a field only at a field's
   start, and a delimiter or a line break inside quotes doesn't count.
3. **It scores** when it appears in every record of the sample and its most common count (the larger
   count when two are as common) is the count of more than half the records.
4. **The best:** the scoring candidate with the most records at that count, then the most fields.
   Two at the top on both is a tie, refused (`detectTie`), naming the two with their field counts
   and rows ("Comma (2 fields in 3 of 3 rows) and Semicolon (…)"). Some candidate appears but none
   scores: refused (`detectNone`), naming the ones that appear; when the header's line (the
   sample's first record) has none of them, the refusal suggests None (one column)
   (`detectOneColumn`: a one-column file whose values hold decimal commas). None appears at all:
   the file is one column, and the note says so (*Detect: one column*). The line breaks at the
   very end of the file are left out of the sample, so blank lines there don't count as records
   without a candidate.

There is no silent fallback to comma: a file Detect can't decide is refused with words, and the
user picks the delimiter. **Where it differs from Python's `csv.Sniffer`** (the oracle runs both on
every Detect vector and notes where they differ): Sniffer reads a fixed sample and settles a tie by
a preference order (comma first), where Detect refuses a tie; Sniffer gives up ("Could not determine
delimiter") on a file of one column, where Detect reads one column, and on a file whose rows mostly
agree, where Detect takes the delimiter most rows agree on (and the row that doesn't is then refused
by its field count); Sniffer doesn't count records past its own sample, where Detect samples by
records and bytes from the header line.

- **The proof:** `scripts/bitsmixer/csv-oracle.py` (standard library only) reads each vector by its
  own byte reader and by `csv.reader(strict=True)` (each field's text must agree), writes the record
  by `record.h`'s layout, and runs its own Detect beside `csv.Sniffer`. Vectors
  (`vectors/made.json`, 112 cases): each delimiter and None, quoting, line breaks, blank lines at
  the end (one, two, CRLF) and in the middle, BOMs, the header's line, `sep=` lines (used, conflicting,
  unknown, with a BOM, with a header line), Rows as Lists and the header's names, every refusal with
  its words (singular and plural counts), Detect's sample edges (100 records, 64 KiB, a record across
  the cut), ties and one column, and two files over a megabyte generated when the tests run.

### Format JSON

`format.json.format` (`src-shared/ops/format/json-format`, `record/format.h`): a `record`
in, JSON text out, pretty (2 spaces, 4 spaces or a tab a level) or minified. Any record (version 2):
YAML → JSON and TOML → JSON work through it.

- **A YAML or TOML tree** is written as JSON writes its values: a string's text (read by its style)
  quoted with JSON's escapes; a number as JSON writes it (`0x1F` 31, `1_000` 1000, `.5` 0.5, `1.`
  1.0); true, false, null (YAML's `True`, `~` too); a date-time as a string, its text; an alias as
  its anchor's value. A number JSON can't hold (`.inf`, `nan`) is refused (`nonFinite`), and so is
  a name that is a mapping or a sequence (`complexKey`), each with its path. The layout is JSON's.
- **A JSON tree's values: their own source text, byte for byte:** a string with its escapes as written, a number
  as written (`1.0`, `1e2`, a 30-digit integer), a member's name as written; every member, a name
  twice too, in the source's order. Only the whitespace between tokens is the layout's: minified,
  none; pretty, one member or item a line, the indent per level, `": "` after a name, `{}` and `[]`
  when empty, no line break at the end. A UTF-8 BOM isn't written (the root starts after it). A
  synthetic root (a Query's matches) is written as an array of its children.
- **In steps:** a token at a time, about the slice's bytes / 32 tokens a step (each 32 bytes
  written counting as a token more, so long strings keep a step short), through a 64 KiB buffer;
  the output budget is 1 GiB. A record from another format keeps its last names' quoted forms (64,
  by the name's place), since a list of records repeats the same names row after row.
- **The proof:** `json-oracle.py` lays the text out again from the spans of `json`'s own tokens by
  the same rules (`format_record`) and the output must equal it byte for byte; `json.loads` of the
  output must equal `json.loads` of the input. Vectors (`vectors/made.json`, 34 cases, written by
  `query-oracle.py`): nested empties, escapes and numbers, a name twice, scalar roots, mixed arrays,
  each four ways; a BOM; 512 levels and a 70,000-character string (their sha256); a Query's results,
  an empty one; not a record. The runner also formats Parse JSON's 1.2 MiB `big-json.txt` each
  way (a `json-format` report line with its sha256 and size), checked by `json-oracle.py --report`.
- **HTML** (version 5): refused as XML is (`htmlTree`: "HTML has no single JSON form").
- **JSON5 and comments** (version 4): a JSONC tree is a JSON tree (as written, comments
  dropped). A JSON5 tree is written as JSON writes its values: a name in quotes, a string re-escaped
  from its text, a number as JSON (`0x1F` 31, a hex integer past 2^53 exact in decimal digits, `+1`
  1, `.5` 0.5, `5.` 5, `5.e3` 5e3); Infinity and NaN are refused (`nonFinite`) with their path. A
  Comments output is written as an array of its comments' texts. Format writes data: comments are
  never written. Vectors: `vectors/dialects.json` (19 cases, records and texts from
  `json5-oracle.py`), which the page's reader also reads back to the same text (Jest).
- **XML and HTML** stay refused; the refusal now names XML to JSON, the op that writes
  them by a convention the user picks.

## Conversions

`record/convert.h`: three ops beside Format JSON, each a `record` in and `text` out, a
run in steps (a member or an item a step, about the slice's bytes / 32, through a 64 KiB buffer;
the output budget 1 GiB). What all three keep:

- **Data, not comments:** a comment table, YAML's tags and anchors, XML's comments, processing
  instructions and doctype are never written. An alias is its anchor's value.
- **Nothing guessed silently:** what the target can't hold is refused with its path (a normalized
  path, `$['a'][0]`, as Format JSON's), or converted only by a parameter the user sets.
- **Order:** a map's members in the record's order (TOML: each group in that order, below).
- **Values by their written style** (`Reader::text`, `key`, `numberText`): a number keeps its
  written digits where the target allows them (`1.50` stays `1.50`, `1E+2` stays `1E+2`; JSON5's
  `0x1F` is `31`, YAML's `0o17` is `15`).
- **The round trip** is the proof (below): *X → Format Y → Parse Y → Format JSON* equals *X →
  Format JSON*.

### Format YAML

`format.yaml.format` (`src-shared/ops/format/yaml-format`, `record/convert_yaml.cpp`): any data record
(JSON, JSONC, JSON5, YAML, TOML, a Query's) as YAML 1.2 in block style. *Indent*: 2 or 4.

- **Layout:** `name: value` a line, `- item` a line, a level a step in. A collection in a sequence
  starts on its dash's line (`- a: 1`, the next member under `a`); one in a mapping on the next line,
  a step in (sequences too). With 4, a dash is followed by 3 spaces, so every level is 4 columns.
  Empty collections are `{}` and `[]`. The text ends with a line break. No `%YAML` directive.
- **Strings are plain unless they need quotes** (`convert::yamlPlain`), then in double quotes:
  - a plain scalar that YAML 1.2's core schema reads as something else (`yaml::resolve`: `null`,
    `~`, the empty string, `true`, `False`, `12`, `0x1F`, `0o17`, `1.0`, `.5`, `.inf`, `.nan`);
  - what YAML 1.1's readers take for something else (`yaml11Typed`): `y`, `n`, `yes`, `no`, `on`,
    `off` in their three cases; any text that starts like a number after a sign (a digit, or `.`
    and a digit) and holds only a number's characters (`012`, `1_000`, `0b1010`, `1:30`, `4.3.0`);
    a date first (`2001-12-14`, so every timestamp); `<<` (the merge key) and `=`;
  - a first character that is an indicator (`- ? : , [ ] { } # & * ! | > ' " % @` and the
    backtick; `-`, `?` and `:` too, though YAML allows them before a non-space), `...` first,
    `: ` or ` #` inside, `:` last, a space at either end;
  - a character a plain scalar here doesn't hold: a tab, a line break, a control, and what YAML
    1.2 doesn't print or YAML 1.1 reads as a line break (C1 controls, U+0085, U+2028, U+2029,
    U+FEFF, U+FFFE, U+FFFF).

  A quote inside a plain scalar (`it's`) is allowed by YAML and stays plain. Double quotes escape
  `\"`, `\\`, `\n`, `\t`, `\r`, `\b`, `\f`, `\0`, and `\uXXXX` for the rest of the above.
- **A string of several lines is a literal block** (`|`), its lines a step in from its
  collection's column: `|-` when it ends with no line break, `|` with one, `|+` with more; an
  indentation indicator (`|2-`, the step) when its first line with anything on it starts with a
  space. Double quotes instead when it holds a CR or a character above, when it has no line but
  empty ones, or when it's the root and would need the indicator.
- **Names** follow the same rule, on one line (a name with a line break is quoted). A name longer
  than 1000 bytes as written is an explicit key (`? name`, then `: value`): an implicit key is at
  most 1024 characters (7.4.2).
- **Numbers** as `numberText` writes them; one JSON can't hold as `.inf`, `-.inf`, `.nan` (YAML has
  no signed nan). null, true, false. A TOML date-time is a string (quoted, as a timestamp).
- **Documents:** Parse YAML's *Document: All* (a synthetic root whose count is the trailer's
  documents) is written as its documents, `---` between them; a stream with none (a record of its
  root alone) as no text. A Query's matches are one sequence: Query's record says no documents
  (`query.cpp`, record-query version 5).
- **Refused, with the path:** XML and HTML (`markupTree`: "Use XML to JSON first"), a name twice in
  one mapping (`dupName`: YAML's names are unique), a complex name (`complexKey`, its text the
  name's bytes), a string with a lone surrogate (`loneSurrogate`: JSON's `"\ud800"`, which YAML
  can't hold), nesting past 4096 (`tooDeep`).

### Format TOML

`format.toml.format` (`src-shared/ops/format/toml-format`, `record/convert_toml.cpp`): a data record
whose root is a map, as TOML 1.0 (the version Parse TOML reads). No parameters.

- **A table** is written as its own values (`key = value`, in the record's order), then its
  sub-tables (`[a.b]`, each followed by its own, depth first), then its arrays of tables (`[[a.c]]`,
  each element a header, its own sub-tables after it). A blank line before each header. A table
  with no values of its own but with sub-tables or arrays of tables gets no header (`[a.b]` defines
  `a`); an empty one does (`[a]`).
- **An array of tables** is a non-empty array of maps only. Any other array is a value.
- **An array** is on one line (`[1, 2, 3]`) unless `key = [...]` would pass 80 columns: then an
  item a line, indented by 2, a comma after each (the last too), `]` alone. Inside an array a map
  is an inline table (`{ x = 1, y = [2, 3] }`, always one line) and an array is on one line. TOML
  1.0 lets an array mix types, so a mixed array is written as it is.
- **Keys** are bare when they can be (`A-Za-z0-9_-`, not empty), else basic strings (`"a.b"`, `""`,
  `"é"`); a header's keys joined by dots.
- **Strings** are basic (`"..."`: `\"`, `\\`, `\b \t \n \f \r`, `\uXXXX` for the other controls and
  DEL). A table's value with a line break is a multi-line basic string (`"""`, a line break after
  the opening quotes; a quote before a quote or at the end escaped, so no three come together).
  Inside arrays and inline tables, strings are one line.
- **Numbers** as `numberText` writes them: an integer when the text has no fraction or exponent
  (64 bits at most), else a float (`1.50`, `1E+2`). `inf`, `-inf`, `nan` and `-nan` for YAML's,
  JSON5's and TOML's.
- **Dates and times from a TOML record** keep their type and their text (`1979-05-27 07:32:00`
  stays as written); from any other record they're strings.
- **Refused, with the path:** null (`nullValue`: TOML has none), an integer past 64 bits
  (`intRange`), a root that isn't a map (`rootNotTable`, YAML's documents and a Query's matches
  too), `dupName`, `complexKey`, `loneSurrogate`, `markupTree`, `tooDeep`.

### XML to JSON

`record.xml.to-json` (`src-shared/ops/record/xml-to-json`, `record/xml_json.cpp`): an XML or HTML
record (a Query's too) as JSON, by a convention the user picks, each from its own published
description. XML has no single JSON form, so nothing converts it implicitly. Any other record is
refused (`notMarkup`, naming its format: "This tree is a P-list, not XML or HTML. Use Format
JSON").

| Convention | An element | Attributes | Text | What it loses |
| --- | --- | --- | --- | --- |
| **xmltodict-style** (xmltodict's README; the default) | an object; its text alone (a string) when it has neither attributes nor child elements; null when it has nothing | `@name` | `#text`, after the children | the order of mixed content (its texts joined into `#text`), the order between children of different names |
| **BadgerFish** (badgerfish.ning.com's rules) | always an object | `@name`; the namespaces it declares in `@xmlns` (the default one as `$`, a prefix by its name), only where declared | `$`, before the children | the same as xmltodict-style |
| **JsonML** (jsonml.org) | `["tag", {attributes}, ...children]`, the object only when there are attributes | an object | a string child, in order | nothing of the elements and texts: the closest to the tree, the usual one for HTML |

- **All three:** the document is its root element (xmltodict-style and BadgerFish: an object
  holding it under its name; JsonML: its array). Names as written, prefixes kept (`dc:title`);
  HTML's as the parser named them (lowercase, SVG's case fixed). Child elements by name, in the
  order each name first appears; a name seen once a value, more an array. A text is its characters
  (references read, CDATA sections as they are, adjacent texts and CDATA sections one; JsonML joins
  a text's pieces across a comment it drops). A text item of white space only is dropped (an
  element's `<a> </a>` included). Comments, processing instructions and the doctype aren't
  written. xmlns declarations are attributes in xmltodict-style and JsonML (as xmltodict keeps
  them without namespace processing).
- ***Always arrays for*** (xmltodict-style and BadgerFish): names, separated by commas (white
  space around each dropped), written as arrays even when one appears once, so the shape is the
  same from file to file. Empty by default. JsonML ignores it.
- ***Guess numbers and bools*** (off): a text, or an attribute's value, that is exactly a JSON
  number (RFC 8259's grammar: `-1.5e3`, not `01`, `1.`, `+1`) or `true`/`false` is written as one,
  its digits as written. In JsonML, attributes' values only (its grammar has texts as strings).
  Off, every text is a string, as XML's are.
- ***Trim text*** (off): each text (and attribute value) trimmed of XML's white space at its ends.
- **The layout** is Format JSON's: pretty (2 spaces, 4, a tab) or minified.
- **A Query's matches** are an array: an element as the root element would be, an attribute as an
  object of it (`{"@id": "1"}`; JsonML `{"id": "1"}`), a text as a string, comments and PIs left
  out; an XPath value (a string, a number, a bool) as itself (`nonFinite`: NaN and the infinities).

### Format XML

`format.xml.format` writes a record as UTF-8 XML under Format. For JSON-shaped data, **Convention**
selects the element, attribute and text mapping. YAML aliases use the anchor's value, and YAML,
TOML and JSON5 numbers use their JSON spelling.

| Convention | Element data | Text and order |
| --- | --- | --- |
| **xmltodict-style** | A member names an element. An array repeats that name. A scalar is its text. Null and an empty object write an empty element. Members beginning with `@` give attributes. | `#text` follows the named child elements. |
| **BadgerFish** | Every element's data is an object. `@name` gives an attribute. `@xmlns` holds the namespace declarations, with `$` for the default and other keys for prefixes. | `$` precedes the named child elements. |
| **JsonML** | The root and each element are arrays with the tag first and an optional attributes object second. | Strings and tag arrays follow in content order. |

A dictionary with one member supplies the root name. **Root name** supplies a wrapper for a
dictionary with multiple members, an empty dictionary, a top-level array, or a sole member with
zero or multiple occurrences. The default wrapper is `root`. Top-level array entries are named
`item`. JsonML takes its root name from the tag.

Names must satisfy XML 1.0's Name production. Nested repeat arrays, structured attributes and text,
non-finite numbers, illegal XML characters and invalid convention shapes have path-bearing
refusals. HTML records are refused. Text escapes `&`, `<` and `>`. Double-quoted attributes
escape `&`, `<` and double quotes. Numeric references preserve carriage returns in text and
attribute whitespace through XML normalization.

For data, **Pretty** indents with two spaces, four spaces or a tab. Mixed content and its
descendants stay inline. **Minified** omits generated layout whitespace. Both include
`<?xml version="1.0" encoding="UTF-8"?>` by default.

For a parsed XML document, Convention is ignored. **As written** keeps the source byte for byte,
with its existing declaration. Pretty and Minified change only the layout, as `xmllint --format`
does:

- **Element content is laid out.** An element whose content is child elements, comments and
  processing instructions, with only white space between them, has those white-space-only texts
  replaced. **Pretty** writes each child on its own line, indented one step deeper than the
  element, and the end tag on its own line. **Minified** writes nothing between the children.
- **Everything else stays as parsed.** This covers an element with mixed content (a text with
  other than white space beside its children), an element with a CDATA section, an element whose
  content is only white space, an empty element, and an element with `xml:space="preserve"`
  (written, or supplied by the DTD's default). Such an element and all of its descendants are
  written exactly as parsed, as their white space may be data.
- **Markup is copied.** Start and end tags, attribute spelling and quotes, comments, processing
  instructions, CDATA sections and texts with other than white space keep their source bytes.
  Document-level nodes go one per line in Pretty and adjacent in Minified.

The declaration and doctype are preserved. **Declaration** can drop the declaration. Pretty and
Minified supply it when enabled and absent. UTF-16 input is decoded to the UTF-8 text port and its
declaration's encoding is updated.

The writer visits the record in steps and streams output through a 64 KiB buffer under a 1 GiB
output budget. A step's budget is the work the engine gives it: one visit per 64 bytes of its
byte budget, so a four-chunk step's slice stays near 5 ms and a 256 KiB one under 1 ms. Its conversion tests compare steps of one with a single run.

Work that grows with a name or an element counts against the same budget, so no visit is long:

- **A long name** (over 16 KiB; a member's name in JSON, JSON5, YAML or TOML, and JsonML's tag) is
  read from the source 64 KiB a visit, decoded as the reader decodes it, checked against XML's Name
  and hashed, into one string. JSON's pieces end past a whole escape (12 bytes read past the piece
  for it). The other formats' names go through a resumable decoder (`record/scalar_pieces.h`), one
  per style: YAML's plain, quoted, literal and folded scalars, TOML's bare, literal and basic
  strings and their multi-line forms, JSON5's identifiers and strings. A piece may end anywhere;
  what it can't finish (an escape, a line end, a character cut short, at most 12 bytes) is read
  again with the next. What depends on what follows is carried as state, not text: a fold's line
  breaks counted, a high surrogate waiting for its pair, a block scalar's indentation, chomping and
  empty lines. Only the decoded text no later piece changes is checked and hashed, so the window
  never grows. The name's string is reserved once for the most its source decodes to: the source's
  size, half again for YAML's double-quoted escapes (`\L` and `\P` are two bytes that write three),
  and a few bytes for a block scalar's last line feed. A complex key (a mapping or a sequence as a
  name) is refused at once from its first bytes, without reading it. A key with a lone surrogate
  is read in pieces like any other, then refused. The name is then held once: the path (spelled
  out only for a refusal), the element and the attribute table share it, and the tags write it
  4 KiB a visit. (TOML's multi-line strings are never a name: its keys are on one line, and JsonML
  needs an array at the root. The decoder reads them all the same.)
- **An attribute among an element's members** is known by its name's first character: a long
  name is read only until its first character is settled, to see whether it is `@` (for most names
  the first piece; for a quoted name that opens with white space a fold could drop, until that
  white space is settled), then read whole once, as an attribute's or an element's.
- **Bytes of other work** (a piece written; a name decoded, copied or compared; a table filled)
  cost a visit per 8 bytes. A visit that cost more than it was given is owed, and paid from the
  next.
- **Duplicate attributes** are compared one by one while an element has up to 32 of at most 64
  bytes, then found through a table sized by the names seen. It doubles when half full, and the
  names move to the new table eight slots an insert, so no visit rehashes them all. Nothing is
  reserved for an element's members, which may be mostly children.
- **xml:space** on a parsed element is looked for 256 attributes a visit. A value of up to 64
  bytes is read at once, a longer one (white space, references) 4 KiB a visit while it can still
  be `preserve`. A reference in it is read by a small state machine across the pieces: its kind
  (decimal, hexadecimal, an entity), the code point so far (leading zeros only counted), and an
  entity's name up to the longest XML predefines; nothing held grows with the value.
- **A refusal under a long name** holds only what its error keeps: every value an error carries is
  capped at 256 characters where the error is made (`core/errors.h`, `kErrorValueChars`). A longer
  value keeps its first 256 characters, cut on a whole character, then `…` and its full length:
  `…(52,428,800 characters)`. Only an error's values are capped, never a value, an output or a
  record. A long name's characters, and those its path name spells, are counted while it is read,
  so its refusal writes the path and the name only up to the cap and gives their lengths beside;
  no layer after it holds a long value. Text a fold held back until the name's end is checked,
  hashed and counted two pieces a visit. A 50 MiB name of spaces is refused with its longest slice
  under 2 ms.

The slice benchmark on these inputs (an element of a million attributes, 4 MiB element and
attribute names, forty 512 KiB attribute names, an XML element of 100,000 attributes and one of a
4 MiB name; 50 MiB element and attribute names, JsonML tag, YAML plain and double-quoted keys and
a TOML basic key; an element of 33 attributes and 5 million children): the longest slice is under
8 ms in four chunks and under 6 ms in 256 KiB ones. Before, it was up to 480 ms (the JsonML tag),
and the element of 5 million children took 297 MiB more memory while it was written instead of
119 MiB. The output is the same byte for byte. On 50 MiB names that decode through the resumable
decoders (a JSON5 key and a YAML key and JsonML tag of escaped line breaks back to back, YAML
literal and folded block keys and a literal block tag) and an `xml:space` reference of 50 MiB of
leading zeros, the longest slice is under 4 ms in four chunks and under 1 ms in 256 KiB ones.
Before, these were read whole in one slice (250 to 470 ms), and the reference was searched again
every piece (1.9 s slices, 99 s in all). A 50 MiB attribute name takes 101 MiB more memory while
it is written instead of 152 MiB, its name no longer read in full to find its `@`.
`scripts/bitsmixer/xml-format-oracle.py` generates independent ElementTree reference vectors and
checks the round trips with C14N 2.0. It removes layout indentation only for generated
element-only content. For parsed documents, both sides of the comparison first lose the
white-space-only texts of element content, by the rule above. A Pretty output read back and
written Minified must equal the source written Minified, byte for byte. The inverse cases
document the losses of each convention.

### Format CSV

`format.csv.format` (`src-shared/ops/format/csv-format`, `record/csv_write.h`): a `record` in, CSV
text out (RFC 4180), UTF-8 without a BOM.

- **The input:** a list of records, or a list of lists (as the first row is); anything else is
  refused with its kind (`notTable`, `firstRow`, `rowNotRecord`, `rowNotList` with the row's path).
  XML and HTML trees are refused (`xmlTree`, `htmlTree`).
- **Columns** (a list of records): the first record's names in order, then each name a later record
  has first, at the end; a record without a column's name gives an empty field. A header row of the
  names first, when *Header row* is on (the default). A list of lists is written row by row, each as
  long as it is: nothing is padded.
- **Values:** a string's text as it is; a number as Format JSON writes it (YAML's `0x1F` 31); true and
  false; null as an empty field; a record or a list as its compact JSON (Format JSON's minified). A
  number JSON can't hold (`.inf`) is refused (`nonFinite`), and so is a complex name (`complexKey`),
  each with its path.
- **Quoting only where needed:** a field holding the delimiter, a quote, a CR or an LF, or with a
  space at either end, is quoted, its quotes doubled. The text's first field is quoted when it
  starts with U+FEFF (Parse CSV would drop it as a byte order mark). A row of one empty field is
  written `""` (an empty line at the end would read as no row).
- ***Delimiter***: Comma (default), Semicolon, Tab, Pipe. ***Line ending***: CRLF (default) or LF.
  ***End with a line break*** (on by default): the last row ends with the line ending too, as
  Excel, Python's `csv` and pandas write, so a file read by Parse CSV and written back is the same
  bytes; off, nothing follows the last row. RFC 4180 allows either, and Parse CSV reads both
  alike. An empty list is no text either way.
- **In steps:** a pass over the records' names first, then rows, a step's work the slice's bytes
  / 32 (half a megabyte at most), each cell, name or 32 bytes written one unit, through a 64 KiB
  buffer; output budget 1 GiB. A row's names are matched to the columns by their place first (CSV's
  rows share the header's names), then by their bytes.
- **The proof:** `csv-oracle.py` writes each case with `csv.writer` (QUOTE_MINIMAL, the line ending
  asked after every line, the last one stripped when *End with a line break* is off; a field
  quoted by the rules above where QUOTE_MINIMAL wouldn't), from the values
  `json-oracle.py` reads (Python's `json`). Vectors (`vectors/made.json`, 39 cases), and the round
  trips in `graphs/csv.json`: JSON records → Format CSV → Parse CSV (Detect) → Format JSON, each text
  the oracle's; a file's bytes → Parse CSV → Format CSV equal to the file (Equal), and not with one
  byte changed; Rows as Lists → Format CSV, the data rows without the header.

### The conversions' proofs

- **The round trips** (`tests/convert_tests.cpp`, report lines `convert-suite`, also run alone with
  the runner's `--convert`): each case X through Format Y, its text read back by Parse Y (Document:
  All for documents), then Format JSON, compared with X's Format JSON as JSON values in order
  (nlohmann's `ordered_json`: numbers by value, strings by their characters); for TOML, each map
  grouped as Format TOML writes it (values, maps, arrays of maps, each group in order), and TOML to
  TOML also in toml-test's tagged form, so dates keep their types. A Format JSON refusal (a number
  JSON can't hold) must come back as the same refusal; a text a writer wrote that its parser
  refuses is a failure. Each text is also written in steps of 1 and in one step, the same.
  Counts: JSONTestSuite's 95 y_ files: YAML 93 equal, 2 refused (`dupName`);
  TOML 10 equal, 83 `rootNotTable`, 2 `dupName`; wrapped as `{"v": X}`, TOML 89 equal, 4
  `nullValue`, 2 `dupName`. The YAML suite's 273 cases with a JSON form (ryml's six left out): 273
  equal. toml-test's 205 valid: TOML 205, YAML 205. json5-tests' 83 valid: YAML 82 (1 `dupName`),
  TOML 17 (65 `rootNotTable`, 1 `dupName`); XML to JSON refuses all 83.
- **The made cases** (`scripts/bitsmixer/convert-oracle.py`, 59 cases): every expected text by hand
  from YAML 1.2.2, TOML 1.0 and each convention's description, in `graphs/convert.json` (a text,
  its parser, a Query when there's one, the op; each Format YAML text read back by Parse YAML and
  Format JSON) and, for JSON and XML sources (records from `json-oracle.py` and `xml-oracle.py`),
  each op's `vectors/made.json`. The oracle checks each TOML text with `tomllib`, and the
  xmltodict-style and JsonML texts with its own converter from expat's events (names as written),
  as values and as `json.dumps` lays them out; `--report` reads every TOML text of the round trips
  with `tomllib` against its case's JSON. Graph steps can now expect an error's values
  (`errorValues`), so the refusals' paths are checked there.
- **Fuzz:** the target `convert` (`tests/fuzz_convert.cpp`, `bm-fuzz-convert`): a mode byte picks
  the parser (JSON, JSONC, JSON5, YAML, YAML All, TOML, XML, HTML) and the options; the record goes
  through all three ops in steps; every text written must be read back by its parser, hold the same
  values (as the round trips compare), and be a fixpoint one round later (written from what was
  read, read and written again: the same text); XML to JSON's text must be JSON. Its seeds are the
  other structured targets' shapes. It runs with the `parse.*` ops when `record/` changes.
- **Speed** (10 MB, best of 3, steps of 32,768 members): natively Format YAML
  246 ms and Format TOML 264 ms beside Format JSON's 90 ms (pretty); XML to JSON 133 to 222 ms;
  in WebAssembly about the same. A step lasts at most 14 ms, so a cancel lands within that.

## Trees: built and changed

The Tree node builds a record from rows; Set at path, Delete at path
and Merge change one.

### One layout writer: JSON text, then Parse JSON's items

A built or changed record is a **JSON record (format 1, layout version 1) over its own JSON
text**, as a parsed one is: the op writes the text, and Parse JSON's tokenizer makes the items
over it (`record/edit.h`'s `TextRecord`: the text shared into the output, no copy, then
`JsonIndexer` in steps). So there is one writer of the layout, and everything that reads records
reads these unchanged: the Tree view, the pins, Query, the path ops, Format JSON, YAML and TOML
(`graphs/tree-readers.json`: the built record is byte for byte the one Parse JSON makes of its
text, and each reader gives the same output on both).

- **Why not a second writer of the items** (`TreeBuilder`, Parse media's): the text is what the
  record's leaves point into, so it has to be written anyway; the tokenizer is the one that is
  proven against JSONTestSuite and Python's `json` (its numbers, escapes, duplicate names,
  limits), and building items as it parses costs about what Format JSON costs. A second writer
  would be a second layout to keep right.
- **The text's budget** is the output budget (1 GiB by default), counting every byte of the
  text, shared ones too: a value set at a million places is a million copies in the text
  (`TextRecord::checkBudget`). The items are the output's own bytes, as Parse JSON's are.
- **The parser's limits** on the text: depth 4096 (`kMaxWalkDepth`, `tooDeep`) and 2^31 values
  (a child's index is 32 bits, `tooManyValues`).

### What's written

- **The Tree node's text is canonical and minified:** the rows' literals and slot values written
  by the engine, a wired record's root written by Format JSON's walker, minified (JSON's own
  tokens as written; YAML's, TOML's and JSON5's values as Format JSON writes them).
- A Tree row with the bytes rule `detect` checks up to 64 KiB of each value or list item using
  Detect encoding's UTF-8 content check. It uses Text for a readable sample and Base64 otherwise.
  The Text writer validates the whole value. Chain instances apply the rule during evaluation.
- **Set, Delete and Merge** copy what they don't change: from a **strict JSON record** (no
  dialect, no comment table, not Parse media's scattered record: `record::jsonItself`) a value's
  own bytes as written, **shared with the input past 64 KiB** (`kShareAt`), copied under it;
  from any other record as Format JSON writes it, minified, with its refusals (`nonFinite`,
  `complexKey`) and their paths. A changed record over strict JSON keeps the input's white space
  inside what it copied.
- **Any record in, a JSON record out:** YAML's and TOML's comments, tags, anchors and styles are
  lost (spec 9.3, accepted for this version). XML and HTML are refused (`treeXmlRecord`:
  "Convert it with XML to JSON first").
- **YAML's aliases: each position is its own value.** The output writes an alias as a copy of its
  anchor's value, so a path names positions: an edit of an alias changes that alias only, an edit
  of an anchor changes the anchor only and its aliases keep the value they had, and Count counts
  what changed. A record with aliases is expanded first (`record::Expansion`: the text Format JSON
  writes, then its items, in steps), and the path and the edit run on that, where every position
  is an item of its own: JSONPath and the edit both key by items, and in a YAML record an alias's
  children are its anchor's items. Merge writes positions anyway.

### A wired value as JSON (`engine/tree_value.h`)

| Type | As a value | As text (a name, a text slot) |
| --- | --- | --- |
| text | a string, escaped by the engine (Format JSON's escapes) | itself |
| number | its exact text: an integer's every digit (to 1024 bits), a float the shortest text that reads back to it, with `.0` when it has neither fraction nor exponent (it stays a float) | the same |
| bool | `true`, `false` | the same |
| bytes | by the row's bytes rule: Base64 (the default, RFC 4648 with padding), Hex (lowercase), or Text (UTF-8, refused in words: `treeNotUtf8`) | the same |
| record | its root as a subtree, any format; XML and HTML by XML to JSON's default convention (xmltodict) | refused (`treeNameType`, `treeSlotType`) |
| list | an array of its items' values, in order | refused |

A float that's infinite or NaN is refused (`treeNonFinite`); a text that isn't valid UTF-8 too.
A long value (a text, bytes, a record, a list) is written 64 KiB or a few tokens a step.

**`any`:** there is no `any` port type: a port that takes every type is a `bytes` port that
`accepts` text, number, bool, record and list (op.json). Since it accepts `list`, a list wired
there is taken whole (never run per item), and the graph's typing now gives such a port `list` as
its input type (`graph.cpp`, `run.cpp`; before, a list into a port that takes one whole gave its
item's type), so the op tells a `list<text>` from a text.

**An absent input:** `Value::present()` (`core/value.h`) tells an optional input that isn't wired,
or whose source failed (`absentWhenFailed`), from an empty value: the missing rule needs it.

### The Tree node: `record.tree.build` (internal)

Its id is `record.tree.build` (an op's id has three parts; the spec's `record.build`). Inputs:
`slot` (variadic, `slot1` to `slot256`, optional, `absentWhenFailed`); one parameter, `template`;
one output, `record`. It runs in steps: the rows a row at a time, a long wired value 64 KiB at a
time (written once into a value of its own and shared wherever the slot goes, so a single value in
a list of a million items isn't written a million times), then the items.

**The template** uses canonical JSON with `treeVersion: 1` and an `outline` rooted in an Object or
Array. This is the only Tree template shape accepted by the op.

```json
{
  "treeVersion": 1,
  "outline": {
    "kind": "object",
    "children": [
      { "kind": "text", "name": "id", "value": "user-${value}", "slot": 0 },
      { "kind": "text", "name": "item-${key}", "nameSlot": 1, "slot": 2, "bytes": "hex" },
      {
        "kind": "array", "name": "users", "perItem": true,
        "children": [
          { "kind": "object", "children": [{ "kind": "text", "name": "name", "slot": 3 }] }
        ]
      }
    ]
  }
}
```

| Field | Meaning |
| --- | --- |
| `kind` | The literal kind, one of `object`, `array`, `text`, `number`, `bool`, `null` |
| `name` and `nameSlot` | An object member's key. Provide its text, its input slot, or both for a key wrapped in text. |
| `value` and `slot` | A literal of the row's kind or the value input slot. With a slot, an optional string is the text to render with that value. |
| `bytes` | Value bytes as `base64` (default), `hex` or UTF-8 `text` |
| `missing` and `nameMissing` | Missing value rules are `fail`, `null` and `omit`. Missing key rules are `fail` and `omit`. Both default to `fail`. |
| `children` | Object or array rows in order |
| `perItem` | An array with exactly one child uses that row as the template for each list item. |

Slot indexes are 0 to 255 and correspond to input ports `slot1` to `slot256`. Invalid fields, types
and slot indexes produce `treeTemplate`. An unsupported version produces `treeVersion`. A typed
number is a JSON number that reads as finite in binary64. Its spelling is preserved, including
underflowing values such as `1e-999`.

- **Cell text** uses the slot parser in `record/text_slots.h`. Tree permits `${key}` and `${value}`.
  `${key}` refers to the incoming key in a wired key cell and to the resolved key in a value cell.
  `${value}` refers to the value input. A value consisting of `${value}` preserves the input's
  type. Other text renders the referenced scalars using the row's conversion rules and then
  escapes the result for JSON. A record or list inside text is `treeSlotType`. Write `$${` for a
  literal `${`. An unknown word is `treeSlotWord`, an unclosed word is `slotUnclosed`, and a
  reference to an unavailable cell is `treeSlotUnwired` or `treeSlotKey`.
- **Missing inputs** include failed sources and optional slots without wires. A missing key
  reports `treeNameMissing` or leaves out the member. A missing value reports `treeMissing`,
  writes null, or leaves out the member or item. A missing value set to leave out skips the row
  before evaluating its key. With the null or fail rule, a key expression that references a
  missing value follows the key's rule. A wired value cannot also have child rows.
- **One item per list item** pairs the template's list inputs by position. Inner per-item arrays
  pair their own lists. Key lists pair like value lists. Single values apply to every item, and
  `listLengths` names the two rows
  when lengths differ. With no list the template runs once, and with an empty list it runs zero
  times.
- **Duplicate names** made by the Tree's own rows produce `treeNameTwice` with the name and both
  row locations. Literal names are checked when the template is read. Computed names are
  checked when the member is written. A wired record keeps the names it was parsed with.
- **Row errors** carry the human-readable location and a separate one-based preorder `rowRef`.
  A known location is a path such as `$.meta.note` or `$.users[*].name`. An unresolved
  key uses the row's place, such as “row 2 of `meta`” or “row 1 of the root”.
- **Limits** are 256 rows, 64 levels, 256 slot indexes, 1 MiB and 65,536 parsed values in the
  template, and the normal output budget. The JSON reader counts rows and values as it reads
  them. Canonicalization uses the same bounds and leaves oversized text for the op to refuse.

**`"canonical": "json"`** (a new op.json field on a text parameter, `op-spec.ts`, the op table's
`ParamSpec::canonicalJson`): `ParamSet::validate` reads the text as JSON (`record/json_value.h`, a
small JSON value for parameters) and keeps its canonical text: no white space, each object's
members by their names' bytes, strings escaped as Format JSON escapes them, numbers as written. The
op and the cache key both see that text, so a template that differs only in white space or member
order is the same key (`tests/tree_tests.cpp`). Text that isn't JSON is kept as it is, and the op
refuses it. A lone surrogate's `\uXXXX` escape is JSON here
as it is for the records: it's kept, and written as the escape again, in the canonical text and in
the tree a template builds.

### Set at path, Delete at path, Merge (`record.path.set`, `.delete`, `.merge`)

Category Records, since 4.3.0, each passing its first tree through when bypassed.

- **Set at path:** a tree, a value (any type, the table above, with *Bytes as*); a JSONPath (the
  path ops' reader: Query's errors; `$` is the root, and Set there replaces the whole tree),
  *Create missing*. Every match is replaced by the value (its
  text written once, shared at every match); a match inside another match changes nothing more.
  With *Create missing*, a path whose last segment is one name (`$.a.b`, `$..x['b']`) adds the
  member, at the end, to every object its parent path finds that hasn't the name. Count: the
  values set and added.
- **Delete at path:** every match removed, a member or an item; the root is refused
  (`deleteRoot`). No match isn't an error: the tree comes out as it was (as JSON), Count 0.
- **Merge:** A and B, deeply. Objects by name; arrays B's (*Replace*) or A's items then B's
  (*Concatenate*); two values otherwise B's; an object or an array against another kind: B's
  (*B wins*) or refused naming the path and the two kinds (`mergeClash`, *Refuse*).
- **Duplicate names** (spec 9.1): a path names the last member of a name, as the name selector
  finds it, and Set replaces it; Delete removes every member of a name it finds in that object, so
  a shadowed one never comes back to light; Merge matches B's names against A's last member of
  each (A's shadowed ones stay as they were), and takes each of B's names once, at its first place
  in B, with its last value (what a JSON reader sees of B).
- **An empty path** is refused in words (`pathEmpty`), as the path ops refuse it: every output is a
  JSON record, and `$` names the root.
- **A value that only looks like a tree** (a record's trailer, items no parser wrote): the new
  text is copied from where the input's items place its values, so it's JSON for every parser's
  record; when it isn't, the input wasn't a tree and the op refuses it as one (`notRecord`; the
  Tree node's build at the row the wired tree went into). libFuzzer found it: a trailer over an
  empty text, deleted at `$` (`tree-oracle.py`'s forged record, a vector of Set and Delete).
  Set at path, Delete at path and Merge 4, 4 and 3, Tree build 9.
- **How each reads its input:** all in steps. Set and Delete: the path's evaluation
  (`jsonpath::Evaluation`, about the slice's bytes / 16 steps), the value, then the edit
  (`record::EditRun`): one pass up the items marks every container that holds a match (children
  come before their parent, so one pass finds the ancestors whatever order a format wrote its
  runs in), then a walk down to the changes only, each other value copied or shared whole; then
  the items over the new text. Merge (`record::MergeRun`): an object pair's names indexed (B's
  last member of each name, A's names) a member a step, then written a member a step, the rest
  copied; then the items.
- **Speed** (the runner's `--bench-tree <MiB>`; natively, 100 MiB of JSON, one
  array of 1.4 M objects, best of 3): Format JSON minified 1.94 s; Set at path of one member
  2.51 s (1.3 times), with no match 1.29 s, of every name (1.4 M matches) 5.17 s (2.7 times);
  Delete of one member 2.49 s; Merge, arrays concatenated, 1.69 s; Parse JSON alone 1.29 s (the
  part every op ends with). **Slices:** in the web worker's executor (a 256 KiB piece a slice) at
  30 MiB in an object of 1,000 arrays, at most 3.9 ms; over one array of 430,000 objects, about
  25 ms, which is Parse JSON's own longest step (its tokenizer writes the closing array's children
  as one run). At 100 MiB under the store's default 256 MiB budget the record spills, and a step
  that reads names or copies text across the spilled source lasts up to about 90 ms, as Parse
  JSON's does there (67 ms).

**A JSONPath fix on the way:** JSONPath's name selector compared a JSON5 record's names as quoted
JSON names, so an unquoted (`{a: 1}`) or single-quoted name was never found by Query, the pins or
these ops; a JSON5 name is now read by its style (`jsonpath.cpp`'s `keyIs`). Query (version 7)
and the pins (`record.path.text` 5, `.number` 5, `.bool` 4, `.record` 4, `.bytes` 5, `.list` 2) were
bumped for it, each with `vectors/json5-names.json` (unquoted, single-quoted and double-quoted
names, from `tree-oracle.py`, the records `json5-oracle.py`'s).

### The proofs

- **The oracle** `scripts/bitsmixer/tree-oracle.py` (Python's standard library: `json`, `base64`,
  `struct`, `tomllib`): its own reading of the rows and of the three edits on its own
  raw-preserving tree (every token as written, every member kept), the duplicate names' rule
  written out in its docstring. It writes `graphs/tree-build.json` (85 cases, 56 values and 29 refusals: every kind, slot
  type, bytes rule and missing rule, text with slots with escapes, `$${`, a quote and a line break
  in a value, one item per list item, nesting to the limits and past them, names twice refused
  when made and kept when wired, numbers past 2^64 and long decimals, wired JSON, YAML, TOML,
  JSON5 and XML records, every refusal with its values), `graphs/tree-edit.json` (Set, Delete,
  Merge on JSON, JSONC and JSON5 with comments, YAML (aliases of a scalar, a mapping and a
  sequence, nested), TOML and a Query's matches, names twice, tokens as written, every
  value type, the refusals: 76 cases, 116 steps with Set's and Delete's counts) and
  `graphs/tree-readers.json` (13 steps); each value is the op's record
  formatted by Format JSON minified, compared byte for byte, and for the edits `json.loads` of the
  text is checked against the same edit done on `json.loads`'s own tree. It also writes the four
  ops' `vectors/made.json`. `--check` compares instead.
- **`tests/tree_tests.cpp`** (the core suite): the text slots' parser and substitution, the
  canonical JSON and its one cache key, the edit, merge and record-over-text runs writing the same
  bytes in steps of 1 and whole.
- **Fuzz:** the target `tree` (`tests/fuzz_tree.cpp`, `bm-fuzz-tree`): the Tree op on forged rows
  (any shape, depth, size, slot index) with slots of every type, some left out; Set, Delete and
  Merge on a path and a document; every output a record whose Format JSON text is JSON. It runs
  when `record/` or `engine/tree_value` changes.
- **The op table's size:** a run of 8 or more numbered ports alike but for their ids (a variadic
  input expanded: the Tree node's `slot1` to `slot256`, the Check summary's `row1` to `row64`) is
  written by the generator as a loop (`gen-op-table.mjs`'s `portsOf`), not an initializer each:
  256 of them cost the WebAssembly worker about 23 KB gzipped. The worker grows 45 KB gzipped with
  the four ops and their shared code.

## Template

Template (`text.template.fill`, category Text, since 4.3.0) fills a text's slots (`${name}` by
default, or another syntax) with the values wired into them and outputs text. It is the Tree node's slots for plain text: a JSON
body, a URL, an XML fragment, a message.

### Text with slots (`record/text_slots.h`)

One parser, shared by Template and the Tree node's Text rows. The Tree's cells are always read
in the dollar syntax; Template reads its text in the syntax its `syntax` parameter names:

| Syntax | A slot | A literal | Refused |
| --- | --- | --- | --- |
| `dollar` (default) | `${name}` | `$${` for `${`; any other `$` is itself | `slotUnclosed`, `slotName` |
| `shell` | `$name` (the longest name) or `${name}` | `$$` for `$`; a `$` before no name is itself | `slotUnclosed`, `slotName` |
| `brace` | `{name}` | `{{` for `{`, `}}` for `}` | `slotUnclosed`, `slotName`, `slotStray` (a `}` that closes nothing) |
| `mustache` | `{{name}}`, spaces and tabs inside trimmed | none | `slotUnclosed`, `slotName`, `slotTag` (sections, inverted sections, partials, comments, delimiter changes, `{{&…}}` and `{{{…}}}`) |
| `percent` | `%name%` | `%%` for `%` | `slotUnclosed`, `slotName` |

- A name is `[A-Za-z_][A-Za-z0-9_]*`. The same name twice is one slot.
- Read from the left: in the dollar syntax `$$${a}` is `$` then the escape, the text `$${a}`.
- An error carries its slot's first byte's offset (Template's errors say the character's place,
  from 1, and name the syntax's marks: what opens, what closes, how to write a literal).
- The names come once each, in the order of their first appearance: their ports' order.
- It reads in one pass: literal text a run at a time up to the next character that can open a
  slot or an escape, the names by a hash table. A megabyte of distinct names is read in about
  5 ms natively in every syntax before Template refuses more than 256 of them.
- `slotMarks(syntax)` and `slotWord(name, syntax)` give the marks and a slot's name as the
  syntax writes it (the shell's with braces): the errors' words. The page has the same reader
  (`projection/text-slots.ts`), so a text it takes is one the engine takes, refused at the same
  place.

### The op

| Part | What it is |
| --- | --- |
| Input `slot` | Variadic, `slot1` to `slot256`, optional, `absentWhenFailed`. Type bytes, accepting text, number and bool. Slot k of the template's names is `slot{k+1}`. |
| Parameter `syntax` | `dollar`, `shell`, `brace`, `mustache` or `percent` (default `dollar`): how the template writes its slots. |
| Parameter `template` | The text with slots. Multi-line. |
| Parameter `slots` | `"canonical": "json"`, `"internal": true`: each slot's rules in the template's order, `[{"name":"id","escape":"json"}, ...]`, a rule at its default left out. The page writes it with the template in one edit. |
| Output `out` | Text. |

`internal: true` (a new op.json field, `op-spec.ts`) marks a parameter the node writes for
itself: it has no row and no port, and the schema refuses one that has a port. The cache key is
the syntax, the template and the canonical rules alone, so an edit that changes nothing changes no key, and
neither do white space or member order in `slots` (`tests/template_tests.cpp`).

**A slot's rules:**

| Field | Values (default first) |
| --- | --- |
| `escape` | `none`, `json`, `xmlText`, `xmlAttribute`, `url`; `xml` (the earlier name) reads as `xmlAttribute` |
| `bytes` | `base64`, `hex`, `text`, `detect` |
| `missing` | `fail`, `empty` |

A rules list that doesn't name the template's slots in their order, or has an unknown field or
value, is `templateSlots` with the reason.

**A value becomes text first:**

- a text as it is;
- a number as Number to text writes it by default: an integer's every digit, a float's shortest
  round-trip digits, `inf`, `-inf` and `nan` as their words;
- a bool `true` or `false`;
- bytes by the slot's bytes rule: Base64 (padded), Hex (lower case), UTF-8 text (refused when it
  isn't UTF-8: `slotBytesNotUtf8`), or Detect. Detect reads each value's first 64 KiB with
  Detect encoding's check (`text::detect::isPlainUtf8`): text when they're readable UTF-8, else
  Base64. The page stores the rule it found from the first value (UI.md, "Template"); a rule left
  at `detect` decides per value.

A record reaches a slot through the page's Format JSON converter, and a list runs the op once per
item (the lifting rule: two lists pair by position, `listLengths` names both slots when their
lengths differ).

**Then the slot's escaping, on the value's text alone** (never on the template's):

| Escaping | What changes | Refused |
| --- | --- | --- |
| None | Nothing | Nothing |
| JSON | For inside a JSON string, without the quotes: `"` `\` and `\b \f \n \r \t` as Format JSON writes them, other controls `\u00xx` (lower case), everything else as it is | Text that isn't UTF-8 (`slotNotUtf8`) |
| XML text | For between tags: `&` `<` `>` as `&amp;` `&lt;` `&gt;`, and CR as `&#13;` (a parser would turn a raw CR into LF) | Text that isn't UTF-8, a character XML 1.0 can't hold (`slotXmlChar` with its U+ code) |
| XML attribute | For inside an attribute in either quote: `&` `<` `>` `"` `'` as `&amp;` `&lt;` `&gt;` `&quot;` `&apos;`, and TAB, LF, CR as `&#9;` `&#10;` `&#13;` (attribute normalization would turn them into spaces) | As XML text |
| URL | Every byte but RFC 3986's unreserved (`A-Z a-z 0-9 - . _ ~`) as `%XX`, upper-case hex | Nothing |

**A missing value** (its source failed, or nothing is wired) fails the run naming the slot
(`slotMissing`, checked before anything is written) or is written as nothing.

**Limits:** the template's text 1 MiB, checked before it's read (`templateSize`); 256 distinct
slots (`templateSlotsMax`); the output budget, 1 GiB by default, counting every byte of the text,
a shared value's too (`engine.errors.limitOutput`). Errors about a slot name it as the syntax
writes it (`${name}`, `{name}`, `{{name}}`, `%name%`).

**On the page** a slot's port is `slot:<name>`, so a slot can be named `out`, `in` or as any
other port of the op; the engine's ports stay `slot1` to `slot256` by the names' order
(`projection/template.ts`, `templateEnginePort`).

**In steps:** about 64 KiB of the template's text or of a value a step. A step's work is the bytes
read and written, and at least 64 for a piece, so a template of many short pieces takes few steps
and none takes long. A value of 64 KiB or less is made once (converted and escaped) and copied at
each of its uses; a longer text with nothing to check or escape is shared with the input, not
copied; any other long value is made a piece at a time, a UTF-8 sequence cut by a piece's end
carried into the next. Escaping copies runs of plain bytes between the bytes a table marks.

### The proofs

- **The oracle** `scripts/bitsmixer/template-oracle.py` (Python's standard library: `json`,
  `xml.sax.saxutils.escape` with the extra entities, read back through `xml.etree.ElementTree`
  as text and as an attribute in both quotes, `urllib.parse.quote` with safe as RFC 3986's
  unreserved, `base64`, `string.Template` for the shell syntax's names and fill and
  `string.Formatter` for the braces'): its own parser in each syntax and filling. It writes
  `vectors/made.json` (132 cases: 70 values and 62 refusals: every escaping, both XML rules and
  the old `xml`, every slot type, the bytes rules, missing both ways, every syntax's slots,
  literals and refusals, a slot used twice, the limits, the rules' refusals) and
  `graphs/template-fill.json` (15 steps: a JSON body from a braces template, lists per item, two
  lists paired and of different lengths, numbers and detected bytes per item, a failed source
  and an unwired slot each way, a JSON body read back by Parse JSON, a measured size, a record's
  JSON URL-escaped, Template into a Tree value, a chain's instances detecting plain and binary
  bytes). `--check` compares instead.
- **`tests/template_tests.cpp`** (the core suite): the same text in steps of 1, 7, 4096 and whole
  for every escaping, long bytes and a long template; a cut character refused in any steps; a
  megabyte of the worst case read in each syntax in under a second, and an opener never closed
  refused at its place; the template's size and slot limits, the output budget (shared, copied and stepped), the rules' one
  cache key. `--bench-template <MiB>` times long values and a 1 MiB template of 60,000 slots
  with their longest slice.
- **Fuzz:** the target `template` (`tests/fuzz_template.cpp`, `bm-fuzz-template`): a template
  and values in any syntax, every escaping, bytes rule and missing rule, in steps of 1, 7, 4096
  or whole, against a reference reader and filling written in the harness, exactly: the text, or the first refusal in the
  text's order. It runs when `record/`, the op's folder or the harness changes.

## Lists

The `list<T>` type, every op run on a list item by item, the list ops, the number reader, and lists
from records.

### The list value (`engine/list.h`)

A `list<T>` is an ordered sequence of items of one type T: `bytes`, `text`, `number`, `bool` or `image`.
There's no list of lists and no list of records yet. An empty list keeps its type. The value is laid
out as a record is, so the page reads it through ordinary windows, never whole:

```
[ the payload: the items' bytes ][ the index: 16 bytes an item ][ the trailer: 64 bytes ]
```

- **An index entry** is the item's offset and length in the value (8 bytes each, little-endian).
- **The trailer:** `BML1`, the layout's version (1), the item type (1 bytes, 2 text, 3 number,
  4 bool, 5 image), flags, the count, the index's offset (the payload's length), the stride, the stride's
  base, the last item's length, the items skipped, and the first skipped (from 1; 0: none). A
  reader refuses another version or item type (`engine.errors.listInvalid`), so it never misreads
  a later layout.
- **A stride** replaces the index when every item is one length, side by side (the last may be
  shorter). `list::Builder` finds it as items are added and drops the index. A list of numbers of
  one width or of bools is then a packed array, and Chunk's chunks need no index at all.
- **Zero copy** (flag `source`): Split and Chunk share their input as the payload (`appendShared`),
  so each item is a slice of the input, and its offset is the input's. Query's Values as bytes
  shares the record's source the same way. Slice list and Reverse list share their input list's
  payload and write a new index. A list made per item (below) holds its items' bytes back to back.
- **The count limit** is 16 M items (`list::kMaxItems`, `engine.errors.limitItems`).
- **Items:** a number item is a number value (below), a bool item one byte, 1 or 0, a text item
  valid UTF-8, an image item a whole image value with its own trailer ("Images"), so whatever reads one
  image reads an item in place.
- **A port of a list takes images only when it names them** in its `items`: an op that joins, sorts or types
  items knows nothing of a picture. The list ops that only pick or move items name them: Count, First, Last,
  Item at, Slice list, Reverse list, Filter list, Unique.

### The number value's kind

Byte 0 of a number value is its kind: 0 an integer, 1 a binary64 float, and **2 is reserved for a
decimal** (`bitsmixer-lists.md` 5.1b), which nothing makes yet. Every reader goes through
`number::read` (`core/number.h`), the page's through `number-value.ts`, and refuses a kind it
doesn't know (`engine.errors.numberKind`: "A number kind this version of BinEye doesn't know (2)"),
never reading it as a float or an integer. Format JSON of a list, a number wired into an int
parameter and the page's strips all refuse kind 2; the tests say so (`lift_tests.cpp`,
`list-value.test.ts`, Item at's vectors).

### The run per item: the lifting rule (`engine/graph.cpp`, `engine/evaluator.cpp`)

**The rule** (`bitsmixer-lists.md` 2.1–2.3):

- **A port that takes a single value**, given a `list<T>` of a type it takes, is *lifted*: the op
  runs once per item, and **every output gives a list**. This holds for inputs and for wired
  parameters (a wired key from a list counts as one of the lists).
- **An output that no list can hold is left out:** one that gives a list or a record for one item. It has no
  value, its row says so, and the others are lists as ever.
- **Single values apply to every item.** Two lists (inputs or wired parameters) pair by position,
  and different lengths are the node's error, naming both (`engine.errors.listLengths`: "The lists
  don't pair: Data has 12 items and Key has 10 items").
- **Refused, on a wire** (graph errors, so the edit is refused with the graph unchanged):
  `listOfLists` (Split on a list: "Split gives a list for each item; lists of lists come later") and
  `listOfRecords` (a parser on a list), when every output of the op is left out, when the wire starts
  at one that is, or when Repeat gives the next pass one that is. A wire that would make a list reach such an op through other nodes is refused
  too: connecting checks every node after the wire (`Graph::checkTypesFrom`).
- **An item's failure stops the node and names the item:** the op's own error key and values, with
  `item` and `items` added ("Item 7 of 12: …", the page's prefix), and `itemPort`, `itemOffset`,
  `itemLength` when the item is a range of a source, so the page marks it in a Hex view of that
  source.
- **Skip** is the one exception: an op's spec can say `"skipItems": { "param", "equals" }` (Text to
  number's *Items that don't fit: Skip*, Read QR's *Pictures it can't read: Skip*). An item whose run gives
  one of the op's own errors, or fails an output that something reads, is then left out of every output,
  counted in the trailer and in the facts (below), the first 16 listed with their errors. On one value Skip
  changes nothing: the error stands.

**Where it lives:** once, in the engine, for every op. No op knows it runs per item.

- **The types** (`Graph::typing`, memoised per graph): the type each wire carries, from the inputs'
  types up. A port's spec says whether it takes a list whole: its `type` is `list` (with its
  `items`, the item types it takes; Join's are bytes and text), or it `accepts` `list` (Format
  JSON; a parameter's port too, PEM encode's Label). Every other port takes a single value, so an
  op is lifted when such a port is given a list.
  An output's type can follow an input (`typeOf`: Split's list of texts from a text, Join's text
  from a list of texts, Item at's item type) or an enum parameter (`itemParam`: Query's Values).
  An op learns its outputs' types in its run (`OpContext::outputType`: Split writes its item type
  in the trailer).
- **The job** (`Job::Kind::Lift`, `stepLift`): it reads every input whole (its lists and the single
  values), pairs the lists, then runs the items one after another, each the op's own run
  (`prepareRun`, the op's class, its own `OpContext`) with the item's rope in each lifted port: zero
  copy, a slice of the list. The outputs' items are written into one sink per output, back to back,
  then `list::Builder` adds the index and the trailer. A streaming op is fed its item's pieces; a
  whole op is stepped (`WholeOp::step`). A long item runs across slices, the op kept.
- **Slices, cancel, progress:** the budget counts item bytes, item hashing, setup (256 per op run)
  and source reads at the size actually loaded. A long item's key can yield between pieces, as its
  op can. The node's status gives `done` and `total` in items,
  and `lift` facts: `{ items, done, reused, skipped, skippedList }` (`Session::liftToJson`, in the
  status and in each request's completion). A 1 M-item list cancels at once (0.14 ms natively,
  0.02 ms in WebAssembly in the tests), its longest slice 1.4 to 2 ms.
- **The cache per item:** each item's result is found by its own key: BLAKE3 of the recipe (the
  op's run key with every lifted port keyed as "a list", so it doesn't change with the lists'
  contents) and the item's bytes. A run keeps its items' keys (`LiftMemo`, 16 bytes and 4 an item)
  for its recipe, the last 64 recipes; the next run of the recipe looks each item up (by position
  first, then by key) and shares the result from the run before's output, still in the cache,
  instead of running it. Items side by side there are shared as one slice. Changing one item of a
  100 k-item list runs that item alone (99,999 found). A list past 4 M items keeps no keys. The
  list's own value key is the node's as for any value, and a skipped item runs again.
- **Source chunks across items:** the lift or group job's `SourceChunkWalk` retains up to four
  source chunks for memo-key hashing, sequential item reads and the most recent reads of whole ops.
  A whole-op step inside the job uses an eight-chunk walk and also touches each chunk in the enclosing
  four-chunk walk. Together the walks hold up to twelve chunk slots, or 12 MiB at the default chunk
  size. Successful item steps defer snapshot checks until the stage finishes. If a whole op throws,
  the engine checks the inputs before reporting the error. Cancellation takes precedence and releases
  the retained chunks, as does completion.
  Idle chunks count against the store budget and can be evicted. An active `ChunkPin` keeps the
  bytes valid for its reader.
- **Bypass** passes the list through: a bypassed node's pair output is what its input gets.
  **Repeat** runs each pass on the whole list, the pass a lifted job; its text rule and `same` look
  at the items (`readableItems`, `sameItems`). When the list is on a port beside a single main input,
  pass 1 gives a list, and the passes after it read that list per item too (`pairList`), paired with
  the others by position: each item goes on from its own value. `same` compares every item of pass 1
  with the single input (`samePass`). A failing item ends the pass for all of them.
- **Not fused, not seekable:** a lifted node's value is whole; `staticSize` and `sizeBound` know
  nothing of it, and a port constraint (a key's length) is checked per item.
- **One output's own error** (`OpContext::failOutput`): an op can fail one output and keep the
  others; Query's Values uses it, so a match that doesn't fit fails Values alone. In a run per item
  that output alone has the item's error, and the others go on.
- **The left-out outputs** are `Typing::leftOut`. An op may ask `ctx.wants(output)` to spare itself their work;
  what it writes to one goes nowhere. A node's strip, status and views take the first output that has a value
  (`shownOutputPort` on the page).

### An output made apart

An output's `"apart": { "without": [parameters] }` in `op.json` says that it's made by a run of its own, and only
when something asks for it: neither waits for the other. `without` names the parameters that run
doesn't read, so another value of one isn't another run. Decode image's _All frames_ has it: a node that shows
one frame never makes them all, and another _Frame_ leaves the list as it is. The op sees which run it's in by
`ctx.wants`.

### The list ops

In the picker's *Lists* group (category `list`, `src-shared/ops/list/`):

| Op | What it does |
| --- | --- |
| **Split** (`list.split.split`) | A text or bytes into a list at line breaks (LF, CRLF, CR; a final break makes no empty item, as `bytes.splitlines()`) or at a separator (every occurrence, as `bytes.split()`). *Keep empty items* (on), *Most items* (0: no limit; the last item the rest as it is). A text gives a list of texts (its separator must be UTF-8), bytes a list of bytes. Zero copy; in steps; 707 MB/s natively. |
| **Chunk** (`list.split.chunk`) | Bytes cut into chunks of one size, the last one shorter. A stride: no index. |
| **Join** (`list.join.join`) | A list of texts or bytes into one value, a separator (LF by default) between each two. A list of texts gives a text. An empty list gives an empty value. Items of 64 KiB and more are shared, smaller ones copied. |
| **Count** (`list.shape.count`) | The items, an integer. |
| **Item at** (`list.shape.item-at`) | One item by its index, negative from the end; past either end an error. Its index can be wired from a number (an integer, or a float with no fraction); from a list of numbers it runs per index, picking those items. |
| **First**, **Last** | The first or the last item; an empty list is an error. |
| **Slice list** (`list.shape.slice`) | Items `[start, end)`, or every _Step_-th of them from _From_ on, as Python slices them (`list[start:end:step]`): negative from the end, clamped, never an error. No negative step: Reverse list is there. A list of numbers side by side gets an index when items are left out. |
| **Reverse list** | The items last first. |

Slice list, Reverse list, Item at, First and Last share the items' bytes. **Text to number**
(`bridge.text.to-number`, the *Bridge* group) is below. **Format JSON** takes a list too
(version 6): a JSON array of its items (a text a string, a number as JSON writes it, a float with
`.0` when its digits would read as an integer, a bool), its layout the record's; bytes items are
refused unless *Bytes items* is Base64.

### The number reader (`core/number.h`)

One text to one number, the same rules wherever a text becomes a number: Text to number, Query's
Values and the list pin as numbers (`bitsmixer-lists.md` 5.1a).

- **The text:** white space around it (ASCII's, U+00A0, U+202F), a sign, then decimal digits with a
  fraction and an exponent, or `0x`, `0o`, `0b` and their digits. Nothing else: no currency, unit
  or `%` (the error says which character, at which position).
- **Decimal mark** (dot, comma) and **group separator** (none, comma, dot, space with U+00A0 and
  U+202F, apostrophe with U+2019, underscore), chosen, never guessed. A separator stands between
  two digits of the whole part (Indian grouping too); the same character for both is refused.
- **As:** *Auto* (an integer when there's no fraction or exponent, at the narrowest width of 8 to
  1024 bits, else a float), *Integer* (a value with a fractional part is refused, never rounded;
  `1.0` and `1.5e3` are integers) or *Float* (binary64, correctly rounded by `floats::parse`, "Floats" below; an
  integer or a hex past 2^53 rounded to even). Past 1024 bits is `tooWide` with the bits needed;
  past binary64's range `floatRange`; under it zero.
- **The digits are kept as text** until the kind is decided, so a decimal kind can read them
  exactly later.
- **Text to number** (`bridge.text.to-number`): a text in (at most 64 KiB), a number out; *Items
  that don't fit: Stop or Skip* (`skipItems`). Vectors: `scripts/bitsmixer/number-oracle.py`, an
  own reader of the rules over Python's `int()`, `float()` and `Fraction` (85 cases).

### Lists from records

- **Query's *Values*** (`record.path.query` version 6): a third output beside `count`, a list of
  the matches as the *Item type* (text, number, bool, bytes; `engine/record_values.h`). Text: a string's
  text, a number or a bool as JSON writes it, an XML or HTML node's string-value. Number: a number
  as JSON writes it (read with JSON's marks), a string or a node's text with the reader's
  parameters (*Decimal mark*, *Group separator*, *As*, shown for Number). Bool: true or false (a
  node's text `true` or `false`). Bytes: the match's own range in the source, its quotes and
  escapes kept, zero copy. *Items that don't fit:* Stop fails Values alone, naming the match
  ("Item 3 of 4: …"), the matches and the count kept; Skip leaves it out (the trailer counts it and
  names the first). Values are written after the matches, in steps.
- **A list pin** (`record.path.list`, internal): a pin with a list type (*list of text*, *numbers*,
  *bools*, *raw bytes*) on an array: the array's items, by Values' rules. A path that finds no
  array is `wrongKind`; XML and HTML have no arrays.
- **Nothing implicit:** a record into a text port stays refused.
- **Query's steps** (a fix found here): its XPath and CSS runs started again at every step, as
  only JSONPath's run was checked for; a markup query that needed more than one step never ended.

### The lists' proofs

- **The rule, on every op** (`tests/lift_tests.cpp`, the runner's `--lift`, report lines
  `lift-rule` and `lift-rule-count`): from each op's own vectors, three cases with the same
  parameters and other inputs make a list in the op's main input; the run per item must give, on
  each output, a list of the three separate runs' outputs (`runOp`), in order, with its facts. 189
  ops run per item, 9,517 lists of three; Split, Chunk and the
  parsers are refused with `listOfLists` and `listOfRecords`; the others take a list whole,
  a record, or no input. The edges: two lists paired and their length error, a single value with
  a list, a wired parameter from a list (XOR's key), an item failing in the middle (named, with its
  range), an empty list, Skip and Stop, bypass, repeat, the refusals (also downstream), the cache
  per item (100 k items, one changed), a 1 M-item list's cancel, and the decimal kind refused.
- **The vectors:** `scripts/bitsmixer/list-oracle.py` (176 cases: Python's `splitlines`, `split`,
  `join`, indexing and slicing, CRLF at the ends, the limits, Chunk's last chunk, Join of an empty
  list, Item at negative and out of range, the wired index), `number-oracle.py` (85),
  `values-oracle.py` (the list pin's 20 and Query's Values' 8 on JSON, and `graphs/values.json`:
  every item type on YAML, TOML, XML and HTML matches, from `tomllib`, ElementTree and
  `html.parser`, YAML's by hand; the user's comments case; a prices list with a decimal comma,
  Skip and Stop). A vectors file writes a list `{ "list": { "type", "items" } }`, or one of many whole
  numbers `{ "type": "number", "ints": "0 3 1" }`; the runner lays an
  input out and compares an output item by item (its layout is the op's); `"types"` gives an
  input's type (Split of a text). Graph steps expect `"list"` and `"lift"` facts.
- **Fuzz:** the target `list` (`tests/fuzz_list.cpp`, `bm-fuzz-list`): Split's parameters, Join's
  separator, an op of one bytes or text input and its parameters, then an input; Split's items must
  be slices of the input and join back to it, Join's output the items with its separator, the op
  per item its separate runs (Skip leaving out the items whose runs fail), and Text to number per
  item with Skip the reader's numbers, numbers and skipped adding up. It runs with every op when
  the core changes, alone when its harness does. The op per item and its separate runs have the
  engine's 1 s time limit, as an op's target: the target leaves wirable parameters at
  their defaults, so PBKDF2 ran its 600,000 iterations, about 1 s natively and 57 s under
  AddressSanitizer with Whirlpool, twice. A run past the limit ends the input's checks there.
- **Speed** (natively, the sliced executor at 256 KiB pieces, best of 3): Split
  of a 100 MB text into 1,972,502 lines 141 ms; URL decode over 1 M items 1,382 ms against 34 ms
  for one run over the same bytes joined, 1.35 µs an item; one item changed of 100 k runs that item,
  84 ms (154 ms the first time).
- **Size:** the list sources that aren't hot are built `-Oz` in WebAssembly (the number reader,
  Values, the list ops and pin, the graph's typing, the list layout, Query's and Format JSON's
  op files): the worker grows 37.6 KB gzipped.

## Images

### The image value (`bineye/image/pixels.h`)

An `image` is a picture's pixels as they lie in memory, and what says how. It's laid out as a list
and a record are, so any part of it is read through an ordinary window:

```
[ the pixels, row after row ][ the palette, when there is one ][ the trailer: 64 bytes ]
```

| Bytes | The trailer (little-endian) |
| --- | --- |
| 0 to 3 | `BMI1` |
| 4, 5 | the layout's version (1) |
| 6 | the pixel format: 1 Grey 8, 2 Grey 16, 3 Grey 16 big-endian, 4 RGBA 8, 5 RGBA 16, 6 Index 8, 7 BGRA 8, 8 RGB 8, 9 BGR 8, 10 RGB565, 11 RGB555, 12 1 bit |
| 7 | flags: 1 the first row is the picture's last, 2 the fourth channel isn't alpha, 4 no pixel shows (every alpha is 0; `image.view.fit` alone says it, of the exact pixels) |
| 8 to 15 | width, height (4 bytes each) |
| 16 to 23 | bytes a row, from the start of one to the start of the next |
| 24 to 31 | the first stored row's offset |
| 32 to 43 | the palette's offset (8) and its colours (4), each R, G, B, A |
| 48 to 55 | bytes after the last row that the picture doesn't have |

- **A reader refuses** a version, a format or a flag it doesn't know, sizes that don't fit the
  value's length, and more than 100 megapixels (`engine.errors.imageInvalid`), before it allocates
  anything. The last row may end without its padding.
- **`RowReader` is the one place that knows a pixel format's bytes.** It gives a row, from the top
  one down, as Grey 8 or 16, RGBA 8 or 16 or Index 8 (`row`), as RGBA 8 (`rgba8`), or as RGBA at the bits it has (`rgba`: 16 where `wide`, else 8). A channel of 5
  or 6 bits becomes the nearest value of v × 255 / 31 or v × 255 / 63, and 16 bits the nearest of 8.
  An index the palette doesn't have is an error (`imageIndex`), never a colour.
- **In a list** an image is an item with its own trailer ("Lists"), so its size and format are its own, and the
  ops on an image run per item.

### The image ops

- **Make image** (`image.raw.make`) shares its input's bytes and appends the trailer, and **Pixels to
  bytes** (`image.raw.to-bytes`) slices the rows back out: neither copies or reads a pixel. The
  second is also the chip on a wire from an image into a `bytes` port (UI.md).
  - With a _Format_ it writes the rows anew (`image/row_writer.h`), so that Make image with the same settings reads them
    back. A channel goes to fewer bits as the nearest number, straight from its 16 bits where it has them. Colour
    becomes grey only where red, green and blue are equal, and 1 bit takes only black and white: how to weigh
    three colours into one is a choice, so the error names the first pixel that would need it.
- **Encode image** (`image.file.encode`) writes a PNG (`png_writer.h`): grey at 1, 8 or 16 bits, RGB
  or RGBA at 8 or 16, or a palette with its alpha as `tRNS`. An image that can't have alpha is
  written without it. Each row takes the filter whose bytes have the smallest sum of absolute
  values (a palette and 1 bit: none); zlib-ng's level is 4, which is about 3 % larger than level 6 at less
  than half its time. The same image gives the same bytes on every platform. It goes a few rows at a time, with
  progress.
  - As a BMP (`image/bmp_writer.h`) it takes the smallest kind that holds the format: 1 bit, 8 with the palette or 256
    greys, 16 with masks for RGB565 and RGB555, 24, or 32 with an alpha mask. Only the last needs the longer header
    (`BITMAPV4HEADER`); its colour space is the system's, since a picture here names none. A palette in a BMP has no alpha,
    so one with a colour that isn't opaque is written as 32 bits. An RGBA picture whose
    every pixel is opaque is written with 24 bits, unlike in a PNG: *Decode image* gives every colour
    picture an alpha, a photo's too.
- **Encode animation** (`image.animation.encode`) writes a list of images as an APNG, a GIF or a WebP (["Writing
  an animation"](#writing-an-animation-bineyeimageanimationh)).
- **Decode image** (`image.file.decode`) reads a JPEG, a PNG, a GIF, a BMP or a WebP ("Reading a picture
  file", below), and draws an SVG as Draw SVG does by its defaults.
- **Draw SVG** (`image.svg.draw`) draws an SVG at a size and on a ground of your choice (["Drawing an SVG"](#drawing-an-svg-bineyeimagesvgh)).
- **Channels** (`image.channels.select`) switches red, green, blue and alpha: one enum has the sixteen
  combinations, so it's one row, one step of undo and one parameter of a chain. A colour that's off is 0, alpha that's off is
  255 (65,535 at 16 bits), and the colours under an alpha of 0 stay. One alone with _As grey_ is a grey picture of its
  values, at 8 or 16 bits. The input passes with its bytes shared when nothing would change: all are on, alpha is off
  in a format without one, or one colour of a grey picture is taken as grey. Every other result is RGBA or
  grey: an index goes through its palette, and a grey picture without one of its colours is no longer grey.
- **The ops inside a picture** move or pick out values and never change one: **Bit plane** (`image.bits.plane`), **Lowest
  bits** (`image.bits.lowest`), **Set palette** (`image.palette.set`), **Split channels** and **Join channels**
  (`image.channels.split`, `.join`), **Crop** (`image.area.crop`) and **Turn** (`image.area.turn`). They read with
  `RowReader`, so their pictures are grey, RGBA or Index at 8 or 16 bits, and write a piece of rows a step (`ops/image/rows.h`).
  - A result that takes the picture by columns, a quarter turn or the bits _by columns_, needs all rows for each of
    its own. `ops/image/columns.h` reads the picture once for each band of columns, as many as fit into 16 MiB or half of the memory that is
    free.
  - Crop copies its part, so that a cropped picture holds nothing of the rest. The whole picture passes with its bytes shared.
  - Turn's words are those of Decode image's _Not applied_, so what it says is what to set. Only _flipped top to
    bottom_ (orientation 4) is said otherwise: 180° and _Mirror_. A number on its optional input `orientation`, an Exif
    orientation, takes the place of both settings; one that isn't 1 to 8 is refused, and 1 passes the picture.
  - Set palette takes an Index or a Grey 8 picture and refuses an index the palette doesn't have, with its place.
  - Split works out its four pictures at once: an op isn't told which of its outputs have a wire.
- **The ops on two pictures**, **Raster operation** (`image.combine.raster`) and **Compare images**
  (`image.compare.images`), and **Histogram** (`image.analyse.histogram`) read and write rows in the same way. A palette
  counts as its colours and grey as three channels of one value, and the node says so.
  - Raster operation is Windows' BitBlt with any of its 256 codes, and gives RGBA, or grey when every picture it reads
    is grey. Alpha stays as the destination's until _Change alpha_ is on. Its _Source_ and _Pattern_ are
    optional ports, and an operation that needs one without a wire says which. A source that goes past the
    destination is refused, not cut.
  - Raster operation takes pictures of the same depth only: 8 bits spread over 16 have bits that nobody chose. Compare
    images takes both, with v × 257.
  - Compare images refuses pictures of two sizes. Its _Where_ has an error of its own when nothing differs, and the rest of its
    outputs have their values.
  - Histogram's lists have 256 counts at 16 bits too, by the upper 8. A list for a channel that the picture
    doesn't have is an error of that output alone, which the node shows quietly.
- **Premultiply alpha** (`image.alpha.premultiply`) multiplies each colour by its alpha or divides it again, each value to
  the nearest whole number, and keeps the format, BGRA too. An index's colours change in its palette, so the picture
  stays an index. Where every pixel is opaque by its format or its palette, the picture passes with its bytes shared.
  An internal output, `facts`, counts the pixels that lost a value, for the node's line: a colour under alpha 0 when
  multiplying, one above its alpha when dividing.
- **Convolve** (`image.filter.convolve`) sums each value's neighbours by a kernel, divides to the nearest whole number,
  halves up, adds the offset and cuts. Every number is exact, and a page can work each one out:
  - The sums are whole numbers held in `float` where none can reach 2^24, else in `double`: at most 225 × 65,535 × 65,535,
    under 2^53. That is as exact as 64-bit integers and runs on SSE2 and on WebAssembly's SIMD.
  - A kernel that is a column times a row of whole numbers, as a box, a Gaussian and Sobel are, runs as two passes with
    the same sums. The division comes once, after both.
  - It holds as many rows as the kernel is high, in blocks of 65,536 pixels, since a picture can be one row of
    100 million.
  - The kernels it names have their numbers twice, in `convolve.cpp` and in `convolve-kernels.ts`, from which _Your
    own_ starts. The op's vectors give each by its name and by its numbers, and Jest compares them.
- **`image.view.fit`** and **`image.view.tiles`** (internal) are what the Image view draws: the whole
  picture as RGBA 8 with no side over 2,048 (each pixel the average of those it stands for, weighted
  by their alpha), and the picture at its own size in tiles of 256 × 256, each made when a window
  asks for it. An average weighted by alpha has none of the colours that alpha hides, so for a picture it makes
  smaller `image.view.fit` has a second output, `plain`: the colours averaged alike, 3 bytes a pixel, for the
  view with alpha switched off.

- **Read QR** (`image.qr.read`) finds the QR codes in a picture and reads them (["Read QR"](#read-qr)).

- **On a list of images** every op that takes one runs per picture ("the lifting rule"), and those on two pictures take
  them in pairs. Compare images' _Different_ is then a number for each pair; its _Where_ of a pair without a difference
  fails that output alone.

**Proofs.** `scripts/bitsmixer/image-oracle.py` (Python's standard library) has a model of each
format, checked first against rows worked out by hand; it writes the vectors, and reads the PNGs the
runner keeps (`BM_COMPRESS_OUT`) with its own reader, and with Pillow (`--pillow`). `scripts/bitsmixer/picture-ops-oracle.py` writes the
vectors of the ops inside a picture from rows worked out by hand and from a model that numpy and Pillow must agree with. A PNG's vector holds
its SHA-256, which the script writes only once it has read the right pixels out of it (`--outputs <dir> --write`).
`scripts/bitsmixer/compare-pictures-oracle.py` does so for the ops on two pictures and Histogram, and with `--windows` it compares its
model of all 256 codes with what BitBlt and PatBlt draw. `scripts/bitsmixer/filter-ops-oracle.py` has the ops that work out
new values, in whole numbers and fractions beside numpy and Pillow.
`src-shared/ops/graphs/image.json` runs the ops together, under a small memory budget too, and `image-lists.json`
runs them on lists of images, its values worked out in `image-oracle.py`. The fuzz
target is `image` (`tests/fuzz_image.cpp`), and `--bench-image <out.json>` in the runner times 12 and
50 megapixels (`tests/image_bench.cpp`), never in CI; with `--bench-pictures <dir>` it times Decode image
on that folder's files.

### Reading a picture file (`bineye/image/picture.h`)

Decode image finds the file's kind by its signature and refuses one it has no reader for by its name
(`otherKind`). `openPicture` gives a `PictureFile`, which says which pictures there are and where, and its
`PictureRows` give one picture's pixels some at a time. The op itself composes the frames, the same for a
GIF and an APNG. Each kind's blocks have one reader, which Parse media uses too: `media/png_chunks.h`,
`media/gif_blocks.h`, `media/bmp_header.h`, `media/jpeg_markers.h`, `media/riff.h` with `media/webp_frame.h`.

| The file has | The image has |
| --- | --- |
| PNG, grey, 1 to 8 bits | Grey 8, 1, 2 and 4 bits scaled to 0 to 255; with a transparent grey (`tRNS`) RGBA 8 |
| PNG, grey, 16 bits | Grey 16, or RGBA 16 with a transparent grey |
| PNG, grey and alpha, RGB, RGBA | RGBA 8 or 16; RGB's alpha is full, but its transparent colour's is 0 |
| PNG or GIF, a palette | Index 8 and the palette, its alphas from `tRNS`, or 0 for a GIF's transparent index |
| JPEG, one component | Grey 8 |
| JPEG, YCbCr or RGB | RGBA 8, every alpha 255 |
| WebP | RGBA 8; a lossy one without an alpha plane has every alpha 255 |
| BMP, 1 to 8 bits | Index 8 and the palette |
| BMP, 16 to 32 bits | RGBA 8: a channel of other than 8 bits becomes the nearest value of v × 255 / its largest |

- **Nothing is applied and nothing guessed.** The alpha is the file's, never multiplied in. A colour
  profile, a gamma, HDR's transfer and an Exif orientation are said in the internal output `facts`, which
  the node shows; so are a palette or a `tRNS` in a picture that has no use for them, the pixels that a
  run-length encoded BMP leaves out (they're index 0), and the one byte of a BMP's 32-bit pixels that no
  mask uses, when it isn't always 0. A BMP has alpha only where its header has a mask for it; a bit of
  that mask that a 16-bit pixel doesn't have counts for nothing.
- **The orientation is an output too**, a number for Turn: 1 when the file states none, or one that isn't 1 to 8. `facts`
  has it only when it's stated.
- **The limits come first:** 100 megapixels is checked before anything is allocated. An interlaced
  picture and a drawn frame need the whole picture at once, taken from the store, and a JPEG in several
  scans its coefficients, two bytes for each sample, in pieces of 512 KiB; without the room for it the
  file is refused with what it needs (`memory`).
- **A damaged file is refused** with the place: the row and the offset where they're known, a wrong CRC
  with its chunk's name. A row's damage lies before the offset said: how far the reader had got. Each
  inflate call takes the same bytes however the file lies in memory, so that offset is the same in every
  host. Bytes after the last row and after the file's end are counted in the trailer.
- ***Keep damaged*** (`keepRows`) gives the whole rows that are sure to be right as a shorter picture.
  No row is filled in. A PNG gives those before the damage, but for a chunk with a wrong CRC, whose
  damage can be anywhere in it. A JPEG, a GIF, a BMP and a WebP have no checksum, and a wrong bit shows
  only in what comes of it later, or never: they give rows only when the file ends early. A GIF does
  when its last bytes aren't a whole file's (`00 3B`), a BMP and a WebP when it's shorter than its
  header says, a JPEG when it ends before its EOI marker. The frames before a damaged one are kept;
  where a GIF goes on after its damage, those whose data ends right after their last pixel, with its end
  code. The header, the palette and `tRNS` have to be right all the same.
- **An animation (GIF, APNG, WebP).** *Frame* counts from 1; 0 is the file's own picture when no frame is it.
  Any other number is refused with the ones there are (`noFrame`, `oneFrame`), so its spec has no range of
  its own. *As drawn* is the canvas at that frame by each frame's disposal and blending, RGBA 8 or 16; *As
  stored* is the frame's own rectangle in the file's format. A file with one picture gives its own format,
  whatever *Take* says, but for a GIF or a WebP whose one frame isn't all of its canvas. An APNG's sequence numbers
  out of order, a wrong count of frames and a frame outside the picture are refused.
- **_All frames_** is the list of what _Image_ gives for each _Frame_, by _Take_, in one run over the file
  ("An output made apart"): each frame is drawn on the canvas that the one before it left, so 300 frames cost
  300 and not 45,000.
  - A drawn list is RGBA throughout. As stored, each picture has its own size and format.
  - Its size is known before a pixel is read: a list with no room in the store is refused with what it needs
    (`allTooLarge`).
  - _Keep damaged_ ends the list before the first damaged frame, which never comes as a part of itself. The
    frames left out are the trailer's skipped ones. Without it one damaged frame fails the output.
  - A file with one picture gives a list of one.
  - The status counts in frames (`setFrames`), and the node says "Frame 37 of 300".
- **_Delays_** is a number for each frame, in milliseconds, 0 as it is; a file with one picture has none (`noDelay`).
- **A GIF** starts from a transparent canvas, and "back to the background" makes a frame's rectangle
  transparent, as browsers draw it: the background colour the file names isn't used. A frame outside the
  canvas is cut to it. A graphic control speaks of the next picture or plain text, so one before a plain
  text isn't the next frame's; the text itself isn't drawn. The delay is in milliseconds, 0 as it is. A
  disposal the standard doesn't have is refused only where another frame is drawn over that one.
- **A BMP** has its rows from the bottom up, unless its height is negative; the image has the top one first,
  so *Keep damaged* gives the lower rows of most files. A JPEG or a PNG inside, Huffman's encoding and
  24-bit runs are refused by name; a run past its row's end or the picture's is damage.
- **A JPEG** is read as ITU-T T.81 has it: baseline, extended and progressive with Huffman codes, 8 bits a
  sample, one component or three, each with a sampling of 1 to 4 by 1 to 4, with restarts, in one scan or
  several, and with its height after the first scan (DNL). Arithmetic coding, lossless and hierarchical files,
  other depths and CMYK or YCCK are refused by name.
  - *Its pixels are those that libjpeg's defaults give*, value for value. The standard leaves the last bit of
    the transform open, and says nothing of how smaller planes grow. So the transform is the integer one with
    13-bit constants (Loeffler, Ligtenberg and Moschytz, 1989), arranged as in libjpeg's `jidctint.c`, which
    the third-party notices name. A plane of half the width, the height or both
    grows by weights of 3 and 1; any other whole ratio repeats its samples; and each colour is rounded from
    16-bit constants. Whether three components are YCbCr goes by JFIF's segment, then Adobe's, then the names
    `R`, `G`, `B`.
  - *Two things are ours.* With samplings that aren't a whole number of times apart, 3 and 2, which libjpeg
    refuses, a pixel has the sample its middle lies on. And where a progressive file never sends its finest
    bits, libjpeg smooths the blocks; here they stay as they were sent, and the node says so (`coarse`).
  - *What no file can have is damage*: a code that no table has, a run past its block, a coefficient over 10
    bits or a DC over 11, a restart that is missing or out of turn. Most wrong bits still give a picture that
    looks a little off and says nothing.
  - *What is only odd is read.* Where a marker is due and something else is there, as after a segment whose
    length is a little wrong, the reader goes on to the next marker, as libjpeg does. The bytes passed over,
    and those that a scan has too many of, are counted with the ones left over. A baseline file without any
    Huffman table takes the ones that the standard prints (Annex K), as the frames of motion JPEG need.
  - *Two or more zeros at the file's end are none of its data*: a download that broke off has them. They are
    codes too, so without this the rows after the break would look read. A whole scan seldom ends in two or
    more, when the last part of its picture is even and it has Huffman tables of its own. Only if its end mark
    is missing too, it's taken for a cut file then: rows are lost, none is wrong.
  - *Without its end mark* a file is read when each bit of the picture came, and the node says so (`noEnd`).
    Else it was cut and is refused.
  - *Keep damaged* gives a row of a file in one scan when every sample it is made of has come: the row of the
    colours below it too. With several scans it's the rows of which every bit of every coefficient has come,
    so a progressive file has some only when it ends inside its last scan. All this holds for a file that was
    only cut: with bytes left over after a scan, or with an end mark after too little data, no row is sure.
  - One scan with everything is read a row of blocks at a time. Several keep the coefficients until the end.
  - Other pictures in the file, as a phone puts there (`MPF`), are counted in the facts and not read. Where
    its index says they lie, their bytes aren't left over. An Exif thumbnail isn't mentioned.
- **A WebP** is read by libwebp 1.6.0's decoder, behind a patch of ours that gives its rows in steps
  (`src-shared/cpp/vcpkg-ports/README.md`, "libwebp-trimmed"); the file's chunks are ours to read (RFC
  9649).
  - *Its pixels are libwebp's*, which browsers use. A lossless one is exact. For a lossy one RFC 6386
    gives every sample, and leaves open how the colours, kept at half the size, grow; libwebp weighs the
    four nearest ones 9, 3, 3 and 1. The colour under an alpha of 0 stays. The hint in a lossless file
    that it has no alpha is no part of its pixels.
  - *An animated one* is what its header's flag says. Its frames are ours to find and to draw: libwebp's
    demuxer isn't used. As in browsers, the canvas starts transparent, and the background colour in the file
    isn't used. A pixel over another is worked out by the standard's formula and rounded to the nearest. Of two
    that don't show, the one below stays, where the standard has 0, as for an APNG. The
    standard also asks for a linear colour space there, which no reader known does, and neither do we. In a step
    libwebp's own compositor is up to 1 lower where the result is opaque, and a few where it hardly shows, as
    it counts in 24 bits and rounds down. A frame whose picture has another size, or none, and one outside the
    canvas are refused.
  - *A file that was cut between two frames* has only its length to say so: it's refused when over 8 bytes
    are missing, which are more than writers miscount.
  - *Keep damaged* gives the rows that are final where the file ends. A lossy picture's rows of blocks
    come out when the filter over their edges is done, which needs the row below: up to 9 rows above the
    row of blocks where it ends aren't given either. When its data lies in several parts, a file cut
    before the last of them gives none: each part has only every second, fourth or eighth row of blocks.
    A lossless one gives each row that has come whole. A row isn't taken when any bit of it was past the
    end.
  - *Zeros at the end of a file that was cut* are none of its data, as for a JPEG, also when they reach
    past the picture into the place of what follows it. Two such files pass for sound ones: one whose
    length is exactly that of the picture, with or without the byte that pads it, as some writers give a
    size that is too large; and one of its full length, which isn't short.
  - *An empty end:* for those two the node can say that the end of the file is empty (`emptyEnd`), which
    is no error. It does when more than 3 bytes are left over at the end of the data, all of them zeros,
    and 16 zeros or more before them were read as pixels. A sound file has 2 bytes left over, seldom 3,
    and the data of a flat picture can end in many zeros, all of them its own. In a trial with 2,019
    files of full length whose emptied end gave wrong pixels it was said for 80 of 100; most of the
    others have bytes left over, and for 2 or 3 of 100 nothing shows it.
  - *Memory:* the file's own data in one block, and what `WebPRowsMemory` says: some rows of a lossy
    picture and its alpha, and a lossless one as a whole, 4 bytes a pixel in one block, taken before
    the file is read. One of 16 colours or fewer keeps 2, 4 or 8 pixels in those 4 bytes; how many
    colours it has is at the start of its data (`storedWidth`). A web page has 512 MB in all (WEB.md,
    "Memory"). The format's largest, 16,383 × 16,383, is over the limit of 100 megapixels.
- **A step to the next frame** starts from the canvas the last one left (`ctx.kept`), and a jump from
  the nearest canvas that is still kept, else from the last frame that covers what's before it, or the
  first. Where the chunks are is kept too, so a step reads its frames' own bytes and not a part of all
  the file. A canvas with any damage isn't kept: a later run would take it for a sound one.

**Proofs.** `scripts/bitsmixer/png-oracle.py` makes PNGs with Python's zlib from the standard's text,
reads them back with a reader of its own, composes the animations by a model of its own, and works out
where each damaged file is damaged; `--pillow` compares its pixels with Pillow's. `pngsuite.json` has
the files of PngSuite as they are. `gif-oracle.py` and `bmp-oracle.py` do the same for GIFs and BMPs,
with an LZW writer and reader of their own; `--files` writes their files for a browser to draw.
`jpeg-oracle.py` writes JPEGs with an encoder of its own, for what others don't write, and by Pillow's;
their pixels are those that Pillow reads, whose reader is libjpeg-turbo. `webp-oracle.py` writes plain
lossless WebPs of its own, where each pixel's place in the file is known, and others by Pillow's
libwebp; a lossless one's pixels are those it was made from, a lossy one's what Pillow reads, and
`--ffmpeg` compares these with FFmpeg's decoder. Animations are put together from such frames, and drawn
by a model of its own; `--pillow` says how far libwebp's compositor is from it. Their files lie beside
`webp-animation.json`, each once. `--random <dir>` makes thousands for
`bm-engine-tests --vectors`. In `src-shared/ops/graphs/`, `image-frames.json`, `image-frames-gif.json` and
`image-frames-webp.json` step through the frames of animations, forward, back and by a wire. `frames-oracle.py` writes the vectors of
_All frames_ and _Delays_ and `image-all-frames.json`, from the models of the three formats above. `tests/image_tests.cpp` compares any order of
frames, *Take* and *Keep damaged* on one node with runs that find nothing kept, counts the bytes a step
reads, and compares the rows kept of GIFs, BMPs, JPEGs and WebPs with a bit changed or their end cut
off, and of the last two with zeros for their end, with the sound file's.

### Writing an animation (`bineye/image/animation.h`)

Encode animation looks at every picture's trailer first: they must have one size. `Survey` also finds the
smallest kind of row that holds them all. Then an `AnimationWriter` goes over the pixels about a row a piece, with
at most the rows of three pictures at hand, so a list larger than the memory can be written. The progress counts
frames. What comes back from Decode image is what went in.

- **Each frame is the smallest area that holds every change** since the one before, and one pixel when nothing
  changed.
- **A frame of an APNG or a WebP is written in two ways, and the smaller one is kept** (`Tries`): its pixels as they
  are, in the place of what's there, or laid over that, with 0, 0, 0, 0 for each pixel that didn't change.
  - Laid over the last frame only when every pixel that changed is opaque: a half transparent one would mix with what's
    there, and one that stops showing would show on. Colours under an alpha of 0 stay either way.
  - How much is unchanged doesn't say which is smaller. In a screen recording made from a GIF, 94 % of an area is, and
    clear pixels make a WebP's frame a twelfth as large. In a film with noise in 1 % of its pixels it's 97 %, and they
    make it larger: single pixels spread over the picture cost more than the smooth ground between them.
  - The two are in the store, not in memory. The numbers of an APNG's chunks are given to the one that is kept.
- **No text, date or program name** is written, and the arithmetic is in whole numbers, or only adds doubles: the
  same list gives the same bytes on every platform.
- **An APNG** has one colour type and depth for all frames: grey, a palette, or RGB(A), with 16 bits when a picture has
  them. Its delay is the closest fraction of a second of two 16-bit numbers. `png_writer.h` writes it, as it does Encode
  image's.
  - The palette is for pictures that have at most 256 colours together, whatever kind they are; two that differ only
    under an alpha of 0 are two. The pictures are gone over once more to count them, up to the first colour too many.
    With 255 or fewer, one more is the clear one.
  - Grey and RGB pictures have no clear pixels: they would need an alpha channel in the whole file. For RGB it makes
    each full frame 6 to 21 % larger, and gives something back only in long recordings of a screen.
- **A GIF** is written by our own `gif_writer.h`. A pixel shows or doesn't, and one that doesn't leaves what is there.
  So a pixel that stays the same isn't drawn, and before one can stop showing, the frame before clears its area.
  - All frames share the file's palette when their colours fit into it, else each has its own. One of the 256 colours
    is for pixels that aren't drawn. A frame that has 256 without it draws all of its area.
  - _Too many colours_ counts what a frame has to draw, so a picture with more is no error when few of them are new.
    The message has the picture's own number.
  - _Reduce_ is a median cut (`colour_table.h`) of the pixels that a frame draws, without dithering: a picture that
    hardly moves would flicker with it. An alpha of 128 or more shows.
- **A WebP** has lossless frames alone, by libwebp's encoder for them (`src-shared/cpp/vcpkg-ports/README.md`,
  "libwebp-trimmed"); the chunks around them are ours. An area begins at an even place, as the file has half of it.
  - The colour under an alpha of 0 is kept.
  - A frame's data is made in one call. It asks for a cancel now and then, and takes about 24 bytes a pixel, which
    must be there before it starts.
  - It's the library's method 1. On frames of 480 × 270 in WebAssembly it takes 6 to 60 ms. Method 0 takes 4 to 12, but
    makes no use of a palette: a GIF's frame gets five times as large. From method 3 on, the memory grows to 50 to 280
    bytes a pixel for files that are about as large.
  - The header says how long the file is, so the frames are kept in the store until the last one is done.
- **Delays in steps**, 10 ms in a GIF and 1 ms in a WebP, are rounded so that each frame starts at the step nearest to
  its time (`Ticks`): what one loses the next one gets. The node says so.
- **16 bits a channel** are refused for a GIF and a WebP, unless they are those of 8 (v × 257).

**Proofs.** `scripts/bitsmixer/animation-oracle.py` makes the pictures and reads the files that the runner keeps, with
readers of its own and with Pillow: each frame's pixels, its area, whether it may lie over the last one, its delay and
how often the file plays. Only then it writes a file's SHA-256 into its vector. The kept colours of a reduced picture are compared with Pillow's own median
cut. `tests/animation_tests.cpp` has Decode image read back lists of random pictures in each format, and counts that
frames of both ways and files with and without a palette are among them.

### Drawing an SVG (`bineye/image/svg.h`)

`Drawing` makes an SVG's pixels, RGBA 8, for Draw SVG and for Decode image, with code of our own: a library
that draws as much is about three times as large in the web engine, opens a file that the SVG names, doesn't say what it
leaves out, and has no limit for `use` of `use`. The longer side is *Size*, the other follows the drawing's `width` and `height`, or its `viewBox`; with
neither it's 300 × 150, as in a browser. A drawing with a `viewBox` alone is laid out at the size asked for, so the
root's `transform`, which the `viewBox` doesn't scale, is in pixels of the picture. A stroke that keeps its width
(`vector-effect="non-scaling-stroke"`) and its dashes are in pixels of the picture always, whatever size the file gives:
3 is 3 pixels at any *Size*.

- **In steps:** the file becomes an XML record by Parse XML's reader (`record/xml_index.h`), its elements are indexed, the
  style sheets are matched with the engine's own selectors (`record/css_select.h`, "CSS selectors"), a walk
  through the elements makes a list of fills (`svg_canvas.h`), and the list is painted a row at a time. A row
  is finished before the next begins, so there's never a picture of the whole in memory.
- **What it draws:** paths, the basic shapes, `g`, `svg`, `symbol`, `use`, `a` and `switch`; transforms, `viewBox` and
  `preserveAspectRatio`; fills with both rules, strokes with dashes, joins and caps; colours with their CSS names,
  `currentColor` and opacity; linear and radial gradients; clip paths; and styles from attributes, `style` and style
  sheets.
- **What it leaves out is counted** by name in `facts` (`kMissingNames`), and changes nothing of the rest: text,
  pictures, HTML, masks, filters, patterns, markers, blend modes, scripts, animations, a style rule or a colour it can't
  read, a reference to another file, an element that uses itself, and a shape whose data is damaged, which is
  drawn up to there.
- **A length it can't read** (`calc()` and the other functions, `vw`, a unit it doesn't know) leaves the value before it
  in place, such as the attribute a style would replace, and counts as a style rule not drawn. For the drawing's own size
  `vw`, `vh` and percentages are the page's, so they're no size and nothing is said.
- **It's a picture that nobody points at,** so a rule for `:hover` or another state never applies, and the other
  selectors in its list do. `@media` and `media` are answered for a light screen with motion, and what asks for
  more, such as a width, counts as a style rule not drawn. `:has()` is asked once for each element and selector (`css_select.h`, `parse`'s `still`).
- **The root is a box.** Its `background` is painted over the ground, and its `transform` turns the drawing about
  the middle. A `transform` in a style is CSS's, with units, and in an attribute SVG's own, without. What
  isn't read of either (`transform-origin`, percentages, 3D) counts as a style rule not drawn.
- **Nothing is loaded and nothing runs.** A reference goes only to the file itself.
- **An entity of plain text is read** when the file itself declares it, as old Illustrator files do for their
  namespaces (`XmlOptions::entityText`; Parse XML refuses all of them). Its text has no `&`, `%` or `<`, so one
  can't grow into others, and what all of them give counts as work. Every other one is refused with its
  line (`entity`).
- **The file is UTF-8, or UTF-16 with its mark.** Any other encoding is refused, with Decode text
  as the way to it (`encoding`, `notUtf8`).
- **Progress** is the bytes of the rows that are finished. Until the first row it has no total, as nothing says how
  long the list will take.
- **The same pixels everywhere.** A pixel's cover is worked out in whole numbers, on places in 1/256 of a pixel.
  Before that there are only `+ - * /` and square roots, which every platform rounds alike: no sine, cosine or
  power of a library's, and the files are built without fused operations. A curve becomes lines that stay
  within 1/50 of a pixel, and a slanted edge is cut in eighths of a row. A dash that ends where the line turns
  makes no second point there, and an arc is halved 12 times at most: between two directions that rounding made
  opposite there is no middle to find.
- **Limits.** Elements 512 deep, and 100 megapixels. A small file can ask for hours by `use` of `use`, or by large
  shapes in thousands of layers, so work is counted as it's done, selectors tried, attributes read, edges and pixels painted,
  and too much of it is refused (`tooMuch`) in some seconds. It counts work and never time, so the same file is refused on every machine.

**Proofs.** `scripts/bitsmixer/svg-oracle.py` writes the vectors of both ops: SVGs whose shapes lie on whole,
half and quarter pixels, with the area of each pixel worked out in fractions beside them; `--files` writes the SVGs
for a browser to draw. `tests/svg_tests.cpp` has what no hand works out: circles, arcs and curves against their
formulas, steps of any size against one run, files cut at every byte and changed at random, little
memory, a path of a million points, and drawings that ask for too much or have costly selectors. The fuzz target is `svg` (`tests/fuzz_svg.cpp`).

### Read QR

`image.qr.read` is ZXing-C++ 3.2.2's QR reader behind a patch of ours that lets it run in steps
(`src-shared/cpp/vcpkg-ports/README.md`, "zxing-cpp"). It reads QR codes, Micro QR and rMQR, on any
background it can tell them from, turned, mirrored, light on dark and seen from an angle.

- **One grey picture, 8 bits a pixel,** is made first, by the library's own weights of red, green and
  blue. Transparent pixels lie on white; when nothing was found and a pixel isn't opaque, the picture is
  searched once more on black, as nothing says which of the two the code was meant for.
- **Memory comes first:** a grey byte, a byte of the library's black and white picture and its smaller
  copies, and up to 8,192 possible codes: 9/4 bytes a pixel and 3 MiB in all, checked against `memoryAvailable` before anything is
  taken (`memory`). The library allocates for itself, which can't evict the cache, so that much is taken
  from the store and given back just before. A side over 65,535 is refused (`tooLong`): the library
  counts a row's runs in 16 bits.
- **In steps.** A step looks at about 8 pixels for each byte of its budget and asks for a cancel every
  2 million. `Progress::setSearch` gives a share of the passes that are known beforehand (rows of the
  picture at its own size and at a ninth and an 81st, plain and inverted), and which possible code is
  being read of how many. Those tries are no part of the share: their number is known only once a pass
  has found them. A second search, with small gaps closed, is counted in the total and left out once a
  code was found: the share then ends below 100%. The status has them as `search` (`at`, `of`), and the node says "Searching: 42%" or
  "Trying possible code 37 of 210".
- **What was found is kept** (`ctx.kept`, "codes"), so another *Code* of the same picture searches for
  nothing. The codes are in the order of their highest corner, then of the one farthest to the left.
- **The bytes are the code's**, whatever the text is: digits and capitals as ASCII, Kanji as Shift JIS,
  Hanzi as GB 2312, and a GS1 code's separator as `1D`. An ECI number isn't among them.
- **Text** goes through our own decoders (`text/codec.h`). A stated encoding (ECI, AIM ITS/04-023) wins,
  over bytes packed as Kanji too: the mode is only how they're packed then. Bytes before the first
  statement are Latin-1, as the standard has it. Without one, everything but
  Kanji and Hanzi is UTF-8 when all of it is valid UTF-8, else Latin-1. `encodingRule` in Details is
  `stated`, `utf8`, `latin1` or `mode` (all of it Kanji or Hanzi); `unknown` and `bytes` (ECI 899)
  refuse Text, and Data still has the bytes. Bytes an encoding doesn't have are U+FFFD, and the node
  counts them. ASCII (27, 170) is read as UTF-8 and GB 2312 (29) as GBK, which have all of them.
- **No code is no failure:** *All* is empty, *Count* 0 and *Details* an empty list; only Data and Text
  say why they have nothing (`none`, `oneCode`, `noCode`). For a picture that is all white and opaque they
  say so (`allWhite`), as an SVG with a white code looks when it's drawn on white.

- **On a list of pictures** _Pictures it can't read_ says whether one without such a code stops the node or is left out
  (`skipItems`). Only _Data_ and _Text_ can fail so. _All_ and _Details_ give a list and a record for one picture, so
  they are left out there.

**Not read:** a QR code of Model 1, other barcodes, and what no reader can: a code with too little left
of it, a module of less than about 2 pixels in a photo.

**Proofs.** `scripts/bitsmixer/qr-read-oracle.py` writes the vectors: codes made by `qr-oracle.py`'s
encoder and by its own for Micro QR, both checked against the standard's worked examples, the modules
that seven other generators drew, and rMQR's from the library's tests with their texts; drawn straight,
turned, seen from an angle, blurred, with noise and in bad light by a transform written there.
`tests/qr_tests.cpp` compares steps of any size with one run, stops a search in its middle, asks for one
code after another, and gives too little memory. `src-shared/ops/graphs/image-codes-of-frames.json` reads the frames of an
animation, with Stop and with Skip. The fuzz target is `image`.

## The text ops

Batch 2b's second part: Trim, Pad text, Change case, Replace, the regex ops (RE2) and their
templates, and Find bytes. Each is a single-value op, so each runs on a list item by item by the
lifting rule ("Lists"), with no list code of its own; Find all and Find bytes give a list and a
record for each value, so on a list only their *Count* has a value.

### The rules they share (`text/unicode.h`)

- **Text in.** The text ops take `text` (UTF-8 inside). Bytes are refused at the wire
  with "Put Decode text between them" (the page's `decode` refusal). Find bytes is the one bytes op.
- **Characters are code points:** a length or a position the ops count is in code points, never
  bytes or grapheme clusters (é is one, an emoji with a skin tone is two). The hovers say so.
- **No locale.** Case and white space follow Unicode's default rules, the same on every machine;
  Turkish, Azeri and Lithuanian rows of SpecialCasing aren't applied.
- **One Unicode version:** 18.0.0, from the UCD's own files kept as data in
  `src-shared/unicode/ucd` (UnicodeData, SpecialCasing, CaseFolding, PropList,
  DerivedCoreProperties; DerivedNormalizationProps, and NormalizationTest for the
  tests) with their licence (`src-shared/unicode/LICENSE.txt`, Unicode License v3).
  `scripts/bitsmixer/gen-unicode.py` writes `text/unicode_tables.inc` from them; JSON5's identifier
  table (`record/json5_ident.inc`) is made from the same files (`gen-json5-ident.py`), so the
  engine's tables share one version. RE2 brings its own tables (below).
- **Bytes that aren't UTF-8** are kept as they are, read as one character each, never turned into
  U+FFFD; Trim never trims one, Replace matches one only with itself.
- **Large values:** the ops read their input by blocks (`unicode::Reader`), in steps of about the
  slice's bytes. Trim and Pad text share their input in their output when the part is 64 KiB or
  more, and copy a smaller one (`unicode::emitRange`): a list run per item gives one piece an item,
  and a million shared slivers cost the evaluator far more than their bytes.

### Trim and Pad text

- **Trim** (`text.trim.trim`): *Where* both ends (the default), the start or the end; *What*
  white space (`White_Space`) or *These characters* (a set of code points, typed). The output is
  the slice between.
- **Pad text** (`text.pad.pad`): to a *Length* in code points, at the *Side* start (the default)
  or end, with a *Fill* (a space by default) repeated and cut at the length; text at the length or
  past it is unchanged, never cut. An empty fill is the node's error (`fillEmpty`). Bytes' *Pad*
  (PKCS #7 and the others) keeps its name, in its own category.

### Case mapping

**Change case** (`text.case.change`), *To* Upper, Lower or Title:

- **Full mappings:** SpecialCasing's unconditional rows first (ß to SS, ŉ to ʼN, the ligatures, so
  a text may get longer), then UnicodeData's simple ones.
- **Final sigma** (the standard's Final_Sigma): a capital sigma lowers to ς when the code point
  before it, past any Case_Ignorable ones, is Cased, and the one after it, past any Case_Ignorable
  ones, isn't; else to σ. The same test as CPython's.
- **Title:** a word is a run of letters (L*), marks (M*), decimal digits (Nd) and the apostrophes
  ' and ’; its first Cased code point takes its titlecase mapping (Ǆ to ǅ, ß to Ss), the rest of the
  word is lowered (final sigma too). Anything else isn't changed and ends the word. Simpler than
  UAX #29 on purpose: "don't" stays one word, "3rd" is "3Rd".
- **The tables** are our own (`unicode_tables.inc`): runs of (first, count, stride, delta), so A–Z
  is one run and the alternating Latin pairs one run of stride 2; the special rows of two or three
  code points apart; White_Space, Cased, Case_Ignorable and the word classes as ranges. The Basic
  Multilingual Plane's facts are spread into flat tables on first use (about 1 MiB: a lookup a code
  point, no search). **Measured against utf8proc** (vcpkg's 2.12.0, also Unicode 18), each in a
  WebAssembly probe of its own lookups at `-O3`: our tables add 8.2 KB gzipped, utf8proc 83.7 KB,
  and utf8proc's case functions are the simple mappings (no ß to SS) and it has no White_Space,
  so it would need our special rows anyway. Our own tables, then; utf8proc's normalisation can be
  weighed on its own when it's wanted.

### Normalisation and Remove Diacritics

Two ops in **text**, beside Change case and Trim. Unlike the text ops above, both take **bytes**
read as UTF-8 and give UTF-8 bytes, like the escape ops: bytes that aren't UTF-8 are refused at
their first byte (`badUtf8`, with its `offset`; the page marks it in the input's views, as a
parser's error), never turned into U+FFFD. Both are streaming and not seekable.

- **Normalise Unicode** (`text.unicode.normalize`): *Form* NFC (the default), NFD, NFKC or NFKD,
  UAX #15 (Unicode Normalization Forms) at the tables' version, Unicode 18.0.0. NFKC and NFKD
  can grow a text eleven times in UTF-8 bytes (U+FDFA's 3 bytes are 33), so `outputSize` is
  `[11, 1]`.
- **Remove Diacritics** (`text.unicode.remove-diacritics`): the canonical decomposition (NFD),
  every code point of general category Mn dropped, then the canonical composition (NFC):
  `naïve résumé` gives `naive resume`, `Ελληνικά` gives `Ελληνικα`, `Å` (U+212B) gives `A`.
  Letters that don't decompose stay (ø, ł, đ, ß, æ, œ, ı): nothing is transliterated. Spacing
  marks (Mc) and enclosing marks (Me) stay, since dropping them changes the word; Mn marks of other
  scripts go (Hebrew points, Arabic vowel marks, Thai vowel and tone marks, the kana voicing marks,
  Devanagari's virama and its vowel signs above or below), and so do variation selectors (an
  emoji's U+FE0F). The words say so. `outputSize` is `[3, 1]`, NFC's bound. *Keep the Greek
  dialytika* (`keepDialytika`, off by default) keeps a U+0308 whose starter in the decomposition
  (the last code point of class 0 before it) is in U+0370 to U+03FF: `Ευρωπαϊκή` gives
  `Ευρωπαϊκη`, and polytonic letters decompose to such starters, so `ῒ` gives `ϊ`; U+0344 is
  U+0308 U+0301, so its dialytika stays and the tonos goes. A Latin U+0308 is dropped either way
  (`naïve` gives `naive`). It changes no step: a step starts at a starter, so every mark's starter
  is in its step.

**The algorithm** (`unicode::Normalizer`, `text/unicode.h`): each code point's mapping applied
again until none is left (the compatibility ones only in NFKC and NFKD), Hangul syllables by the
standard's arithmetic; each run of non-starters sorted by combining class, stably; then, for NFC
and NFKC, the canonical composition: a code point joins the last starter when nothing between them
blocks it (a starter, or a mark of its class or higher; the marks between are in order, so the
last one's class is the highest) and the pair has a primary composite.

**Steps.** A text is cut only at a boundary: before a code point of combining class 0 that
composes with nothing before it (not NFC_QC=Maybe) and whose decomposition starts with such a
code point. Remove Diacritics also never cuts before a code point whose canonical decomposition
starts with an Mn mark: the mark is dropped, and the code points on each side of it may then
compose (a Hangul leading consonant and a vowel with U+0941 between them).
Normalising each side apart then gives the text normalised whole, so the ops take
their input in pieces of any size and the output never depends on where they were cut: what
follows the last boundary waits for the next piece. Within a piece the normaliser gives out what
it holds every 65,536 code points. A run with no boundary in it (a base and its combining marks)
waits whole, however long: UAX #15's Stream-Safe Text Format (30 non-starters at most) isn't
applied, so a run of any length is still normalised correctly. It costs its code points' memory
(4 bytes each, about twice its UTF-8) and the canonical ordering's stable sort, n log n; a run
that long is in no real text.

**The tables** (`text/unicode_tables.inc`, generated by `scripts/bitsmixer/gen-unicode.py` with the
case tables, from the same UCD files plus `DerivedNormalizationProps.txt`):

- `kCombiningClass`: the nonzero canonical combining classes (UnicodeData's field 3), as runs of
  one class;
- `kDecomposition` and `kDecompositionCps`: every decomposition mapping (field 5), one level, with
  whether it is a compatibility one; the code applies them again;
- `kComposition`: the primary composites (the canonical mappings of two code points, less
  Full_Composition_Exclusion), sorted by the pair;
- `kComposesBack`: the code points that can be a pair's second (with Hangul's vowels and trailing
  consonants);
- `kNoBoundaryCanonical`, `kNoBoundaryCompat`: the code points a text can't be cut before, for
  NFC and NFD, and NFKC and NFKD;
- `kNonspacingMark`: Mn.

The generator checks its facts against the UCD's derived properties before it writes them: the
singletons and the decompositions that start with a mark are excluded, no composite is
NFC_QC=No, the code points that compose back plus the chained composites (U+113C5, whose
decomposition starts with one) are exactly NFC_QC=Maybe and NFKC_QC=Maybe, and no code point of
class 0 with a quick check of Yes is one a text can't be cut before. `--check` fails when the file
differs. The Basic Multilingual Plane's facts are spread into two flat tables (128 KiB) on first
use, apart from the case tables; past it the sorted tables are searched.

**The WebAssembly growth:** the engine's `.wasm` with both ops is 58,907 bytes (57.5 KB) larger
gzipped than without either (2,345,813 against 2,286,906 bytes; 122.7 KB raw). Nearly all of it is
the tables, about 107 KB raw: the decompositions (47.9 KB of entries and 35.2 KB of code points),
the composites (11.5 KB) and the ranges. The ops' own code is 0.5 KB and 0.4 KB gzipped.

**The proofs.**

- **NormalizationTest.txt** (`tests/normalize_tests.cpp`, in the vectors suite natively and in
  WebAssembly, and with `--op text.unicode.*`): read at test time, never committed as vectors.
  Every line of every part (0 to 5) under the four forms, by the file's invariants, whole and fed
  one code point a step; every code point Part 1 doesn't list (all but the surrogates) its own
  normal form in all four; and Normalise Unicode itself on each part's columns joined by line
  breaks, whole, in 7-byte pieces and in random pieces. Each part and form is a report line,
  compared between native and WebAssembly. Remove Diacritics, with the dialytika kept and
  dropped, on each part's columns joined by line breaks, the vectors' long text and texts with a
  dropped mark of class 0: in steps of one code point and of random sizes, against the text
  removed whole.
- **The oracle** (`scripts/bitsmixer/normalize-oracle.py`, the standard library only): its own
  UAX #15 on the repo's UCD files, written from the standard's definitions apart from the
  engine's code (the canonical ordering as the exchange of adjacent marks, blocking checked over
  every code point between). `--check` first runs it on every line of NormalizationTest.txt and
  every assigned code point Part 1 doesn't list. Python's `unicodedata` is older (its own Unicode
  version), so it also normalises every case whose code points it has with the same category,
  class and mapping as the repo's files, and the two must agree. The vectors cover Latin, Greek
  (an iota subscript typed before the accent), Vietnamese (marks typed out of the canonical order),
  Hangul both ways, compatibility characters (ﬁ, ①, full width, U+212B), singletons, exclusions,
  non-starter decompositions, astral characters (musical symbols, Kaithi, Kirat Rai), each
  refusal at its offset, and a 100 KB Vietnamese text (and 1.3 MB of it) where a combining run
  crosses byte 4096 and code point 65,536; for Remove Diacritics, Thai, kana, and the dialytika
  kept and dropped (`Ευρωπαϊκή`, `πρωτεΐνη`, `ΠΡΩΤΕΪΝΗ`, `ρολόι`, polytonic `Ἀχαΐα` and `ῒ`,
  U+0344, `naïve`).
- **Fuzz:** `normalize` (`tests/fuzz_normalize.cpp`): bytes that aren't UTF-8 refused in words;
  on UTF-8, the output the same whole, one byte a step and in random pieces, the library's,
  idempotent, NFC(NFD(x)) = NFC(x) and NFKC(NFKD(x)) = NFKC(x); Remove Diacritics, with the
  dialytika kept or dropped as the mode byte says, the library's and idempotent.

### Filter bytes, Remove ANSI, Change IP format, MIME header decode

Four ops that take **bytes** and give **bytes**, all streaming and not seekable. The two that
refuse name the byte offset (`offset`), and the page marks it in the input's views
(`parse-error-highlight.ts`'s `PARSER_OPS`), as it does a parser's.

- **Filter bytes** (`bytes.filter.filter`, in **bytes**; C's `isspace` in the "C" locale for white
  space): *Mode* Remove (the default) or Keep only, *What* White space (20, 09–0D), Null bytes (00),
  Controls (00–1F and 7F), Non-ASCII (80–FF) or These bytes (*Bytes*, the `bytes` control, shown
  only then; an empty set removes nothing or keeps nothing). Bytes, not characters: U+00A0 and
  U+3000 aren't white space here, and the words point at Replace by regex for text. A 256-entry
  table, runs of kept bytes written as one span; no state between pieces. Never refuses.
- **Remove ANSI** (`text.ansi.remove`, in **text**; ECMA-48 5th edition 5.3–5.6, ECMA-35 6th
  edition clause 13): control sequences (ESC `[`, parameter bytes 30–3F, intermediate bytes
  20–2F, a final byte 40–7E), control strings (OSC, DCS, SOS, PM, APC up to ST; BEL also ends an
  OSC, as xterm takes it, so an OSC 8 link keeps its text and loses its address) and every other
  escape sequence (ESC, intermediates, a final byte 30–7E) are removed. A byte the grammar has no
  room for ends the sequence before it and is read again as if no sequence had begun: kept, or an
  ESC that starts the next one (in a control sequence, anything out of its order, CR and LF
  included: ECMA-48 allows no control there; inside a control string, an ESC not followed by `\`).
  A sequence the input ends inside is removed. The 8-bit C1 forms (9B and the rest) aren't read:
  in UTF-8 those bytes are continuation bytes. Nothing in a sequence is ever kept, so nothing is
  held: the state alone crosses pieces. Never refuses.
- **Change IP format** (`text.ip.convert`, in **text**; IPv4, the C convention of `inet_aton`'s
  one-number forms): *From* Detect (the default), Dotted, Decimal, Hex, Octal; *To* Dotted (the
  default), Decimal, Hex (`0x` and eight lower-case digits), Octal (a leading 0; `0` for
  0.0.0.0). One address a line; LF and CR LF and blank lines kept, spaces and tabs around an
  address dropped. Detect: a dot means dotted, `0x` hex, a leading 0 octal, anything else
  decimal; hex without `0x` needs From Hex. Refused: a dotted part with a leading zero
  (`leadingZero`, at the zero), a part past 255 (`partPast255`) or a value past 2^32 − 1
  (`pastMax`), at the digit that takes it past; three parts or fewer (`tooFewParts`, at the
  address's end) and five (`tooManyParts`, at the fourth dot); a byte not of the form
  (`notDigit`, its message naming the form being read), a hex letter on a line read as decimal
  (`hexWithout0x`, the hint that hex without `0x` needs From Hex: Detect or From Decimal), missing
  digits (`noDigits`), anything after the address (`moreOnLine`). No buffer:
  under Detect the dotted reading and the one-number reading run side by side until a dot or the
  address's end decides, each keeping its first refusal.
- **MIME header decode** (`encode.mime.decode`, in **encode**; RFC 2047, with RFC 2045 6.8's
  Base64 and RFC 2231's `*language`): the encoded words `=?charset?B?…?=` and `=?charset?Q?…?=`
  in header text, each written as its text in UTF-8; everything else stays as written. A word is
  read only when it's whole and well formed (section 2: the charset a token, B or Q, encoded text
  of printable ASCII but `?` and space, `?=`). White space between two words, a folded line's
  break included, is dropped (section 6.2); words in a row with the same encoding (whatever the
  names) have their bytes joined in one decoder, since mailers split a character across words.
  ISO-2022-JP's encoders start each word afresh (an escape sequence at its start, ASCII at its
  end), so at a word's start the decoder's rule against two escape sequences side by side (WHATWG's
  output flag) starts over; inside a word, and in Decode text, it stays. A charset may hold a dot
  (`ANSI_X3.4-1968`, glibc's name for ASCII). Charset names are read as browsers read them
  (WHATWG), through `text/charset_names.h`: WHATWG's 221 labels as WHATWG maps them (ISO-8859-1,
  latin1 and US-ASCII as windows-1252, ISO-8859-9 as windows-1254, TIS-620 and ISO-8859-11 as
  windows-874, UTF-16 and UCS-2 as UTF-16LE); IANA's other registered names and aliases for the
  same charsets (74, from IANA's `character-sets-1.csv` of 2026-10-13, kept in `src-shared/iana`
  with its source and licence; `scripts/bitsmixer/charset-names.py` makes the table from it and the
  WHATWG labels, and checks it), each to the encoding WHATWG
  gives that charset; Microsoft's names for its code pages (`cp932`, `cp949`, `ms949`, `cp950`,
  `ms950`, `cp874`, `cp737`, `ibm737`, `cp65001`); `x-mac-greek`; 305 names in all, each
  checked to name an encoding the engine has (`text_tests.cpp`). UTF-32 only with its byte order.
  The names go to the engine's codecs (`text/codec.h`, Decode text's). Refused: an unknown charset (`unknownCharset`), bad Base64 (`badBase64`: a character
  outside the alphabet, a length not a multiple of 4, padding in the wrong place), a bad `=XX` in
  Q (`badQ`), bytes the charset can't decode (`badBytes`, at the encoded character the bad bytes
  start in). A word waits until it's whole or broken, and the white space after a word until the
  next word or text decides; a broken word's `=` is text and the bytes after it are read again.
  Only decoding.
- **Vectors** (`vectors/made.json`, 30, 93, 74 and 62 cases), written and checked by
  `scripts/bitsmixer/filter-ansi-ip-mime-oracle.py` (`--check` also checks the examples):
  - Filter bytes by a comprehension over the bytes: every byte value under each class both ways,
    a hex dump, UTF-16 text, Unicode spaces kept, the empty set both ways, 1.1 MB of words and of
    random bytes;
  - Remove ANSI by the oracle's own scanner of the standards' grammar, cross-checked by a second
    reading (one regular expression per kind of sequence, written from the same sections): real
    output of `ls --color`, `git log --color` (with `--graph`) and `grep --color`, a progress bar
    with CR and `ESC [K`, a title set with OSC 0 and BEL, an OSC 8 link, every kind of string and
    escape, each way a sequence breaks, 8-bit C1 bytes kept, a cut at every byte of six sequences,
    and 1.1 MB of coloured lines that ends inside a sequence;
  - Change IP format by Python's `ipaddress` (dotted) and `int` (the others), the refusals by the
    oracle's own reading (every dotted address it refuses, `ipaddress` refuses too): every form to
    every form, given and detected, CR LF and blank lines, each refusal, and 1.1 MB of addresses;
  - MIME header decode by the oracle's reading of RFC 2047 and Python's incremental decoders, and,
    for the 26 cases Python reads under the same rules, by `email.header.decode_header` and
    `make_header` too (the oracle's docstring lists where Python is more lenient: spaces in a word,
    missing Base64 padding, a bad `=XX` kept, `*language`, a word against text). The engine's 305
    charset names are checked against Python's codec lookup: 150 the same codec, 106 unknown to
    Python, 49 read as WHATWG reads them where Python's codec differs (ISO-8859-1 and US-ASCII as
    cp1252, TIS-620 as cp874, GB2312 as GBK, Big5 and cp950 as Big5-HKSCS, Shift_JIS as
    windows-31j, EUC-KR as windows-949, UTF-16 as UTF-16LE). Real header forms: UTF-8 B and Q,
    ISO-8859-1 Q (Outlook's `=92`, `=93` and `=94` quotes), Greek (UTF-8 and ISO-8859-7), Japanese
    (ISO-2022-JP and Shift_JIS), two- and three-word ISO-2022-JP subjects (one folded by hand,
    two from Python's `email.header.Header`, whose codec has no output flag and agrees: each word
    is its own stream), `ANSI_X3.4-1968`, a word split mid-character (B, and Q across a folded
    line; not in ISO-2022-JP, whose encoders never split a character), a word next to text, a
    folded header, words that aren't (kept as written), each refusal, and 1.1 MB of folded headers
    that ends inside a word.
- **Fuzz:** `filter-bytes`, `ansi`, `ip` and `mime` (`tests/fuzz_filters.cpp`, a build each), as
  well as each op's own target: every op on the input whole and cut gives the same bytes, or the
  same refusal at the same offset; Filter bytes equals a filter written in the harness, Remove and
  Keep only splitting the input; Remove ANSI's output holds no ESC, is a subsequence of the
  input, and is the input when it holds no ESC; Change IP format's output read back (from its form
  and under Detect) gives the input's dotted lines; MIME header decode leaves an input with no
  `=?` as it is.

### Replace

**Replace** (`text.replace.literal`): *Find* as written, *Replace with*, *Which* all (left to right,
never overlapping) or the first, *Ignore case* by Unicode's simple case folding (CaseFolding's C
and S rows: one code point to one, so K, k and the Kelvin sign match, ß and SS don't). Knuth-Morris-
Pratt over code points: linear whatever *Find* is. An empty *Find* is the node's error
(`findEmpty`). Replacing by a pattern is Replace by regex.

### Regex (RE2) and its limits (`text/regex.h`)

- **RE2** (vcpkg's 2025-11-05, BSD-3-Clause, with abseil 20260107.1, Apache-2.0): matching is
  linear in the text whatever the pattern, so no pattern runs forever. The price: no
  backreferences and no lookaround.
- **The syntax is RE2's**, UTF-8 throughout. *Ignore case*, *Multi-line* (`^` and `$` at each line,
  as `(?m)`) and *Dot matches newline* are the flags; Unicode is always on. RE2's `\d`, `\w`, `\s`
  and `\b` are ASCII; `\pL`, `\p{Greek}` and the other classes are Unicode, from RE2's own tables.
- **A pattern RE2 refuses** is the node's error, with our words for RE2's reason, the character it
  points at (1-based, in code points) and the part it names: `badEscape`, `badCharClass`,
  `badCharRange`, `missingBracket`, `missingParen` and `unexpectedParen` (at the parenthesis itself:
  RE2 names the pattern from there), `trailingBackslash`, `repeatArgument`, `repeatSize`,
  `repeatOp`, `badPerlOp`, `badUtf8`, `badNamedCapture`, `patternTooLarge`. A backreference
  (`\1`, `\k<name>`) and lookaround (`(?=`, `(?!`, `(?<=`, `(?<!`) are found by our own scan and
  refused as `backreference` and `lookaround`: "RE2 doesn't support … (it keeps matching linear in
  time)". An empty pattern is `patternEmpty`.
- **Limits:** RE2's memory per pattern, its default 8 MiB (the program and its DFA's cache); a
  pattern whose program is past it is refused (`patternTooLarge`). The text is read in one piece
  (RE2 matches a contiguous string: `regex::Contiguous` takes the value's own run, or copies it),
  so the regex ops take at most 1 GiB (`maxInput`). Find all's *Values* follows the list's 16 M
  items, and *Most matches* (1 M by default) bounds the matches. A cancel lands between matches.
- **The empty matches:** matches go left to right, never overlapping; after an empty match the
  next search starts one character on, and an empty match right after a non-empty one counts, as
  JavaScript's and Python's do (`x*` in "abxd": "", "", "x", "", "").
- **Bytes**: "Regex on bytes" below.

### The regex ops

- **Find all** (`text.regex.find`): three outputs.
  - *Matches*: a record in Query's shape (below), so the Tree view, pins, Query, Format JSON and
    highlighting work on it;
  - *Values*: a list of texts, each match's whole text or one group's (*Group*: a number or a
    name), slices of the input, nothing copied; a group that took no part gives an empty text;
  - *Count*.
  A group named `text`, `start` or `end` would hide the match's own members: refused
  (`groupReserved`).
- **Matches regex** (`text.regex.test`): whether the pattern matches anywhere, a bool; on a list,
  a list of bools.
- **Replace by regex** (`text.regex.replace`): all or the first; the replacement takes `$1` .. `$99`
  (two digits when there are that many groups, else one: `$12` with two groups is group 1 then
  "2"), `${1}`, `${name}`, `$0` or `$&` for the whole match, `$$` for a dollar; any other `$` is
  refused (`replacementDollar`), and a group the pattern hasn't (`replacementGroup`), each
  pointing at it. `$`, not RE2's `\1`: it's what editors and JavaScript write, and a backslash is
  already the pattern's escape. A group that took no part gives nothing.
- **Split by a pattern:** Split's third *Split at* (`pattern`, Split version 2; on bytes too since
  version 3): the items between the matches, the empty matches by the rule above,
  so a pattern that can match nothing splits between characters with an empty item at each end, as
  Python's `re.split()` does.

### Find all's Matches (`record/match_record.h`)

A JSON record (format 1, layout version 1), read as any JSON record is:

    [ the input, shared ][ the block: "text":"…","start":3,"end":7,"1":"…", … ]
    [ the members' items, a match's together ][ the matches' items ][ the root ][ the trailer ]

- The root is a synthetic array of the matches, in the order found.
- Each match is an object whose range is its match in the input, so a Tree view's row highlights
  the match's bytes in the input's Hex and Text views (the page counts Find all and Find bytes as
  parsers: a record out of an input that isn't one).
- Its members are JSON text in a block after the input: `text`, `start` and `end` (in code points,
  the end past the last), then the groups (a named group by its name, the others `1`, `2`, …;
  `null` where it took no part).
- The trailer's flag `kTrailerScattered` (128): a container's children aren't inside its range, so
  a record made from one of its items (a pin, `writeSubRecord`) shares the whole source, as one made
  from a synthetic root does.
- Find bytes' Matches are the same shape, each match `start` and `end` in bytes.

### The templates (`src-shared/regex/templates.json`)

A menu on the regex ops' pattern field, not ops of their own: a pick fills in the pattern and its
flags, which the user sees and can edit. One data file for the page (the menu), the engine's tests
(`tests/regex_tests.cpp`, RE2) and `regex-oracle.py` (Python's `re`): 18 templates, each with at
least 10 texts it must match (the spans marked « » by hand) and 10 where it must find nothing.

- **Comments:** `//`, `/* */`, `#`, `--`, `<!-- -->`. Their hovers say a string literal can fool
  them, and that a parser's Comments output is exact where a parser exists. The line
  comments stop before `\r` too.
- **Data:** URLs (RFC 3986, with an authority; a last `.`, `,`, `)` … left out), emails (RFC 5321's
  dot-atom, no quoted local parts or IP literals), IPv4 (dotted decimal, no leading zeros), IPv6
  (RFC 4291 and 5952's forms; the groups of a compressed one aren't counted), UUIDs (RFC 9562),
  MAC addresses, Windows and POSIX file paths, hex runs, Base64 blobs, JWTs (RFC 7519's compact
  form), PEM blocks (RFC 7468; the END label isn't checked against BEGIN's, RE2 having no
  backreferences) and card-like numbers ("pattern only": no Luhn check). Each hover says where it's
  simpler than its spec.

### I-Regexp in JSONPath

`match()` and `search()` (RFC 9535 2.4.6, 2.4.7) take an I-Regexp (RFC 9485). `regex::fromIRegexp`
checks the pattern against RFC 9485's grammar (a checking implementation, its 3.1) and writes it in
RE2's syntax as its section 5.4 maps it: an unescaped dot outside a class is `[^\n\r]`, `^` and `$`
are left as they are (anchors in RE2, as the compliance suite expects, though XSD reads them as
characters), and the whole is wrapped in `\A(?:…)\z` for `match()`, `(?:…)` for `search()`.
`\p{Cn}` and `\p{C}` are the complement of the assigned categories (RE2's tables hold assigned
code points only); inside a class they can't be written, and such a pattern is false. A pattern that
isn't an I-Regexp, or one past RE2's limits, makes the function false (RFC 9535 2.4.6); a string
argument that isn't a string too. Each pattern is translated and compiled once a run (256 kept).
The compliance suite's 50 cases that waited for it pass (715 of 715); `regex_tests.cpp` holds RFC
9485's examples (its Table 1, the dot's mapping, `[^]` refused) and RFC 9535's, 110 cases.

### Find bytes

**Find bytes** (`bytes.find.find`, bitsmixer-nodes.md row 25): *Find* as hex or text (its UTF-8
bytes), 1 to 4,096 of them; *Overlapping* off (after a match, on past it) or on (one byte on).
Outputs: *Offsets* (a list of numbers), *Matches* (the record above) and *Count*. Windowed: the
input is read a span at a time, never whole, and a match across two spans is found as any other
(Knuth-Morris-Pratt keeps its state from byte to byte, so the time is linear; while no match is
under way, `memchr` skips to the pattern's first byte). An empty pattern is refused (`patternEmpty`).

### Line ends

**Line ends** (`text.lines.ends`, in **text**): every line end of a text written as *To* LF (the
default), CRLF or CR, or *Keep* (no change). Two outputs: *Text*, and *Found*, a record of the
input's line ends before the conversion: `crlf`, `lf` and `cr` (counts) and `kind` (`none`, `lf`,
`crlf`, `cr`, or `mixed` when more than one count isn't 0).

- **A line end** is CRLF (0D 0A, one line end, never a CR and an LF), a lone LF or a lone CR. A CR
  at the very end of the text is a lone CR; LF CR is an LF and then a lone CR.
- **Every other byte is kept**, so the op works on any ASCII-based encoding and on bytes that
  aren't UTF-8; it isn't for UTF-16 or UTF-32, whose line ends are two or four bytes.
- **Keep** writes nothing new: *Text* is the input, shared (`unicode::emitRange`).
- **Large values:** a whole op in steps, reading 4 KiB blocks; a CR that ends a block waits for
  the next block's first byte. Never refuses. *Found* is a record, so it's left out on a list.
- **Bypassed**, the text goes on unchanged (`passThrough` in → text).
- **Why:** files made on Windows come with CRLF, and ops that write text, PEM encode by default
  among them, write LF, so a Check of a written text against
  the file it came from fails on the line ends alone. Line ends between them makes the two the
  same; *Found* says what a file has.

### The text ops' proofs

- **The oracles** (Python's standard library only, `sys.dont_write_bytecode`):
  - `text-oracle.py`: Trim (`str.strip` and its sides, with the UCD's White_Space), Pad text
    (`rjust`, `ljust`, the repeat-and-cut rule), Replace (`str.replace`; Ignore case by its own
    search over CaseFolding's simple folding), Find bytes (`bytes.find` in a loop), Line ends
    (`re.sub` over `\r\n|\r|\n`, the counts by `re.findall` checked against `bytes.count`, texts
    past a 4 KiB chunk with a CRLF across it and a lone CR as its last byte) and the scenario
    `graphs/line-ends.json` (a CRLF PEM through PEM decode and PEM encode, then CRLF again, equal
    to the file);
  - `case-oracle.py`: Upper and Lower on every code point Python's UCD and ours agree on (assigned
    in both, the same category, the same full mappings), one a line; the rest counted. Final sigma
    and Title on made texts (Title by its own rule);
  - `regex-oracle.py`: Python's `re` on the patterns both read the same way (`re.ASCII` for `\d`,
    `\w`, `\s`, `\b`; no text that ends in `\n` under `$`; Ignore case only where both fold alike;
    no `\p{…}`), for Find all, Matches regex, Replace by regex (its `$` templates turned into
    `\g<…>`) and Split; the Matches record through Format JSON in `graphs/regex-matches.json`; the
    templates' texts; the refusals by hand;
  - `query-oracle.py` and `pin-oracle.py`: `match()` and `search()` on Query's vectors (Python's
    `re` with the dot's mapping) and as valid paths.
- **The lifting rule:** each new op's vectors as lists of three, against three runs
  (`lift_tests.cpp`, generated); Find all and Find bytes refused.
- **Fuzz:** `regex` (`tests/fuzz_regex.cpp`: patterns and texts with RE2's limits, the match loop's
  order, the templates' parser, I-Regexp's translation) and `text` (`tests/fuzz_text.cpp`: Trim,
  Pad text, Change case and Replace on random UTF-8, every output valid UTF-8, each op's own rule).

## Take or drop every nth

`bytes.range.stride` considers successive strides of `n` bytes starting at a zero-based offset.
It selects the first `length` bytes of every stride, including the available bytes of the last
partial stride. Take keeps those bytes. Drop removes them and keeps the prefix before the offset.
Zero stride or a length greater than the stride is refused. The defaults take every other byte
starting at zero. For 16-bit stereo, use a stride of four, a length of two and offsets of zero
and two to split the channels. The op reads one piece at a time and carries the current stride
position across pieces.

The standard-library oracle `scripts/bitsmixer/byte-ops-oracle.py` checks these byte ops' fixtures.
Their engine vectors exercise every piece size from 1 through 17 as well as the usual larger cuts.
The Radix, Base85 and keyed arithmetic round trips also use generated inputs larger than 1 MiB.

## Arithmetic on bytes

`bits.arithmetic.add-key` adds or subtracts a repeating key using 8-, 16-, 32- or 64-bit
unsigned units. The same byte order applies to input, key and result. The result wraps modulo
2 to the power of the unit width. A partial input or key unit is refused. The key can be entered
as bytes or wired in. The shared byte-length constraint requires at least one key byte, as for
XOR. Streaming keeps one incomplete input unit and the position in the key across pieces.

## Numbers

From `bitsmixer-lists.md` 5 and 7.3: wired integer parameters, Read and Write number,
the Number and List inputs (UI.md), Number to text, Is number, Filter, Sort, Unique, Range, the
*Math* ops, Compare and the reducers; with them Change case's Upper first and Lower first and
Contains text (part 0). Every op is a single-value op where it can be, so lists run item by item by
the lifting rule; Filter, Sort, Unique and the reducers take their lists whole.

### Integers past 2^53

An `int` parameter is exact to 64 bits, Words' way, with the documents' common reader
(`src-shared/typescript/format/common/int-value.ts`), so a feature is never cut because a JSON
number can't hold its value:

- **The spec** writes a bound or a default past 2^53 as a string, read by `readInt` ("How to add an
  op"). The generator (`gen-op-table.mjs`) gives `ParamSpec` its range exactly: `imin` and `imax`,
  or with a range past 2^63 − 1 `uintRange` and `umax`, where the op's field is a `uint64_t` (its
  bits in `ParamValue::i`). The doubles `min` and `max` stay for what reads a range as a number.
- **The page** holds the value as a BigInt and writes it, in the sheet, the document and the
  bindings, as a JSON number up to ±(2^53 − 1) and past it `intToHex`'s `"0x…"` of its 64 bits (a
  negative as its two's complement: `"0x8000000000000000"` is −2^63). UI.md, "Integers past 2^53".
- **The engine** (`params.cpp`) takes an int as an int64 JSON number, a JSON number past
  INT64_MAX (nlohmann reads it as unsigned: `RawParam::Kind::UInt`), a whole double, or a string
  of `readInt`'s forms (decimal with a minus, 0x, 0b, 0o). A `0x`, `0b` or `0o` string for a
  parameter that takes negatives is a 64-bit pattern, as Words reads masked hex; a decimal one keeps
  its sign. The range is compared as integers; out of it is `paramRange` with the exact bounds
  (`0` to `18446744073709551615`), anything else `paramType`. A wire past INT64_MAX: "Wired integer
  parameters".
- **The cache key** hashes a raw value past INT64_MAX too, and only then, so every other key is as
  it was.
- **Lifted:** xxHash's and Random's *Seed* (0 to 2^64 − 1), Counter's *Start* (0 to 2^64 − 1) and
  *Step* (−2^63 to 2^63 − 1). Their code read the field as a `uint64_t` already, so no op's code or
  version changed but xxHash's (new since 4.2.0). Vectors: the new tops and refusals (Random's
  `made.json` and `wired.json`, Counter's, xxHash's from `fast-hash-oracle.py`), their outputs from
  Python's integers (`op-oracle.py`), 2^64 wired and refused (`wired-oracle.py`).
- **Kept as they are,** each a limit of what it counts rather than of a JSON number: the byte
  offsets and lengths at ±(2^53 − 1) (8 PiB, past any value the store holds; lifting them takes an
  overflow review of each op), counts and limits under 2^32. The Number input's value is its decimal
  text, exact to 1024 bits, and a number value is binary to 1024 bits; the page reads both as
  BigInt. Range's *From*, *To* and *Step* are texts read by the one reader.

### Wired integer parameters

Every integer parameter that is a size, a count, an offset, a length, an amount, a shift or an
index takes a `number` wire (`"port": { "type": "number" }`), as Item at's index does: Slice's
Offset and Length, Pad's and Unpad's Block, Reverse's Unit, Caesar's Shift, RC4's Drop, Rotate bits'
and Rotate bytes' Amount, Counter's Start, Step and Count, Pattern's, Random's and Zeros' Size,
Random's Seed, Chunk's Size, Split's Most items, Slice list's Start, End and Step, Pad text's Length; the
new ones (Read number's Offset, Number to text's Count, Shift's Amount, Bit test's Bit) too. Left
out: the parsers' depth and item limits and the regex ops', Query's and Find bytes' *Most matches*
(limits that guard a run, not a quantity of the data).

- **A range past 2^63 − 1** (a seed to 2^64 − 1): the wired integer is a `uint64_t`,
  from the parameter's bottom to 2^64 − 1; 2^64 is `wiredRange`. Ranges are compared as integers,
  never as doubles.
- **The rule** (`run.cpp`, `prepareRun`): a wired integer must be in the parameter's range; a float,
  whatever its fraction, is the node's `engine.errors.wiredFloat` ("Length is a float, 3.5: it takes
  a whole number, never rounded"), and a value out of the range `engine.errors.wiredRange` ("Length
  is 70000: it must be from 0 to 65535"), both naming the parameter and the value. Never clamped,
  never rounded. An op's own range errors stay its own.
**Slice's negatives:** Slice (`bytes.range.slice`, version 2) takes Python's rule
for `b[start:end]`, as Slice list does: a negative *Offset* counts from the end (−20: the last 20
bytes), a negative *Length* stops that many bytes before the end, and an index past either end
stops there, so a range that holds nothing is empty, never an error (`startPastEnd` and
`endPastEnd` are gone). A positive *Length* is that many bytes from where the offset lands. Its
`min` is −(2^53 − 1), wired values too. A negative value needs the input's size: a run and a
seek (`readWindow`, whose inputs are the produced values) both see the input whole, so it's
always known. `paramsVersion` stays 1: no stored value was negative. The vectors are Python's
slices (`op-oracle.py`'s `slice_`).

- A float with no fraction (`1.0`) is refused too, Item at's with the rest.
- **A list of numbers wired in** follows the lifting rule: paired by position with the other lists,
  lengths matching (`graphs/wired-number.json`: a list of sizes into Pattern gives a pattern a size).
- **A text parameter with a number port** (Range's From, To and Step): a wired number arrives as its
  text, its kind kept (a float with `.0` when its digits would read as an integer), and the op reads
  it with the one reader.
- **The vectors** (`scripts/bitsmixer/wired-oracle.py`, each op's `vectors/wired.json`, 66 cases):
  for each parameter a typed case of the op's own vectors with the parameter wired instead (its
  expected output that case's), a signed parameter's negative value too, one past the range and one
  float, refused naming the parameter. The typed case is the one the committed `wired.json` names,
  while it exists; else the first in a fixed order, `made.json` first, then the files by name (by
  name alone, a new `legacy.json` would change PBKDF2's choice).

### Wide integers (`core/wide.h`)

- **Wide integers:** own code, no dependency. An `Int` is an exact signed integer in two's
  complement over 1152 bits (36 32-bit limbs): every value a number holds (1024 bits, signed or
  not) and every exact intermediate the ops need (a sum, a difference, a quotient, Range's
  `from + i × step` with i below 2^24) fits; a product is exact modulo 2^1152, which a wrapping
  multiply at a width of 1024 or less needs. Add, subtract, multiply (schoolbook, the limbs in use),
  divide (shift and subtract, truncated, the remainder with the dividend's sign), the logic and
  shifts, compare, `wrap(v, width, signed)`, `fits`, `narrowest`, decimal and base 2, 8, 16 text,
  and the correctly rounded conversion to binary64 and back. 20,000 random pairs equal 64-bit
  arithmetic (`core_tests.cpp`, "numbers").


### The kind table (`core/numeric.h`)

An op chooses its behaviour by its operands' kinds through one table (`kindsOf`), never by
branches of its own (`bitsmixer-lists.md` 5.1b):

| A \ B | integer | float | decimal |
| --- | --- | --- | --- |
| integer | integers | floats | not yet |
| float | floats | floats | not yet |
| decimal | not yet | not yet | not yet |

- **Integers with a chosen width on any data operand** use the calculator's *Wrap at input width*.
  For operations that calculate a new integer, the result has a chosen width equal to the
  widest data operand, including adapted operands.
  Arithmetic is signed when a data operand with a chosen width is signed. Adapted operands
  enter arithmetic by their exact values. Bitwise logic zero-extends chosen
  patterns, reduces each adapted operand's exact value modulo the result width and returns
  unsigned. Chosen-width shifts and rotates use the calculator's amount rules.
- **Integer MIN and MAX** compare exact values and return the selected operand's value, width,
  signedness and chosen flag. On a tie, Arithmetic returns A and Reduce keeps the first item.
- **Integers with no chosen width** give the exact result at the narrowest width that fits, signed
  when negative. Division truncates toward zero and the remainder takes the dividend's sign.
  AND, OR, XOR and NOT act on indefinitely sign-extended two's complement. Left shifts are exact
  and right shifts extend the sign. An unsigned right shift of a negative, a rotate, popcount of a
  negative, a leading-zeros count or a trailing-zeros count of zero needs a chosen width.
  The error says “Choose a width with Change width to use this operation”. For a chosen zero, CTZ
  returns the width. The highest-bit index uses the magnitude. A result beyond the supported width
  gives “The result needs more than 1,024 bits”.
- **Change width with an adapted input** keeps the exact value for SEXT, ZEXT and RESIZE, or
  reports when the value cannot fit the target reading. TRUNC, SIGNED and UNSIGNED keep the low
  bits at the target. For a chosen input, SIGNED and UNSIGNED keep its width and reinterpret the
  pattern.
- **Floats** follow FLOAT_OPERATION.md at binary64, rounded to nearest, ties to even. The NaNs are
  made by hand, so native code and WebAssembly agree with Words: a NaN input propagates (the first
  signaling one in port order, else the first quiet one), made quiet, its sign and payload kept;
  an invalid operation with no NaN input gives `0x7FF8000000000000`. FNEG and FABS change the sign
  bit only.
- **An integer meeting a float** is converted to binary64 (exact up to 2^53, rounded to nearest
  past it, Words' ITOF) and the float operation runs (decided, 8.5). Each such op's hover says so.
- **A decimal** (kind 2): "not yet", refused as `engine.errors.numberKind` (no reader makes one).
- **Compare** is the one exception to the conversion: an integer and a float are compared exactly
  (2^53 + 1 is above the float 2^53), so Compare, Sort and Unique share one "=".

### The Math ops (category `math`)

One op per family of operations that share their ports, the operation a parameter whose values
the picker lists one by one (`picks`: "add", "xor", "shl" find their operation and add the op set
to it):

| Op | Ports | Operations |
| --- | --- | --- |
| **Arithmetic** (`math.arithmetic.two`) | A, B → number | ADD, SUB, MUL, DIV (truncated), MOD (A's sign; integers only), MIN and MAX (keep the selected integer; A on a tie) |
| **Negate, absolute, root** (`math.arithmetic.one`) | A → number | NEG, ABS, √ (a float's: an integer is converted first) |
| **Fused multiply-add** (`math.arithmetic.fma`) | A, B, Addend → number | A × B + C, one rounding (binary64) |
| **Bitwise** (`math.bits.bitwise`) | A, B → number | AND, OR, XOR (integers) |
| **Bits of one integer** (`math.bits.one`) | A → number | NOT, POPCNT, CLZ, CTZ, MSB (0 has no highest bit: an error) |
| **Shift** (`math.bits.shift`) | Value, *Amount* (0–1024, wireable) → number | <<, >> (the sign bit in when signed), >>>, ROL, ROR |
| **Bit test** (`math.bits.test`) | Value, *Bit* (wireable) → bool | BIT, PARITY |
| **Compare** (`math.compare.compare`) | A, B → bool | =, ≠, <, ≤, >, ≥ |
| **Change width** (`math.width.change`) | A, *To* (8–1024) → number | SEXT, ZEXT, TRUNC, RESIZE, SIGNED, UNSIGNED |
| **Float conversions** (`math.float.convert`) | A → number | ITOF; FTOI to a width, signed or not (truncated, clamped, NaN 0) |
| **Logic** (`math.logic.two`) | bool A, B → bool | AND, OR, XOR |
| **Not** (`math.logic.not`) | bool A → bool | NOT |

- An operation that takes integers given a float (MOD, the bit ops, Width and sign) is the node's
  error naming the port. ITOF of a float returns that float. FTOI of an integer clamps it to the
  target range and chooses that width.
- Words' AND, OR, XOR, NOT and Rotate on bytes (the *Bits* category) stay; the new ones
  work on numbers, and the hovers tell them apart.
- Compare's outputs and Bit test's are bools (BitsMixer's 1-bit value), so Filter takes them.
  BIT uses the integer's two's complement. With Auto width, bits above the value extend its
  sign, up to index 1023. With a chosen width, an index at or beyond that width is an error.
  PARITY of a negative adapted integer requires a chosen width.

### Read number and Write number (`bridge.number.read`, `bridge.number.write`)

- **Read number:** at an *Offset* (wireable), an integer of 8, 16, 24, 32, 64 or 128 bits, signed
  or not, or a float of 32 or 64 bits, little or big endian. Windowed: it reads only the bytes it
  needs. An integer has a chosen width from the type (24 bits at 32, sign-extended when signed),
  read signed when *Signed* is on. A float32 becomes the binary64 of the same value, its bits
  widened by hand (`number::float32To64`: a NaN's sign and payload kept). Too few bytes is the
  node's error, naming how many were there. On a list of chunks (Chunk by 4) it runs per item.
- **Write number:** the same types. A value that doesn't fit is the node's error, naming the range
  ("300 doesn't fit an unsigned 8-bit integer (from 0 to 255)"), never cut. A float written as an
  integer type is refused (Float conversions first). An integer written as a float is rounded once
  (`number::integerToBinary`: exact in binary64 up to 2^53, in binary32 up to 2^24); a finite value
  that rounds past the format's largest is the node's error. A float64 written as float32 rounds to
  nearest; a NaN keeps its sign and its payload's top 23 bits (made quiet when they're zero).
- **The vectors** (`scripts/bitsmixer/bytes-number-oracle.py`): Python's `struct` for 8 to 64 bits
  and the floats, `int.from_bytes` and `int.to_bytes` for 24 and 128 (204 and 871 cases); the NaNs
  by hand (struct's float32 to float64 quiets a signaling NaN through the C cast).

### Floats (`core/floats.h`)

Every double the engine writes or reads as text goes through `bineye::floats`: `shortest` (as
`std::to_chars(d)`), `scientific` (as `std::to_chars(d, chars_format::scientific)`) and `parse` (as
`std::from_chars` on a double, general format). The number reader, the number value's text, Number
to text's Shortest, the record's numbers, JSONPath's and XPath's numbers use them: the same text as
before, on every machine.

- **Why not the OS's:** Apple's libc++ has `std::to_chars` and `std::from_chars` on floats in the
  OS's own `libc++.dylib`, not in the headers, from macOS 13.3 and 26.0. Below those the headers
  refuse them, so the macOS app couldn't build at its deployment target (12.0); only a tag's build
  would have shown it. CI's checks-cpp greps for any `std::to_chars(` or `std::from_chars(` call
  outside `floats.*` (an integer's is marked `// an integer (floats.h)`).
- **The libraries (vcpkg, the `engine` feature):** parsing is **fast_float** (`fast-float` 8.3.1;
  Apache-2.0, BSL-1.0 or MIT), the algorithm inside LLVM's libc++ and GCC's libstdc++
  `from_chars`. The shortest digits are **Dragonbox** as **{fmt}** ships it (`fmt` 12.2.0, MIT;
  `fmt::detail::dragonbox::to_decimal`, which `fmt` exports; vcpkg has no `dragonbox` port at our
  baseline). `floats.cpp` lays the digits out as `to_chars` does: fixed or scientific, whichever is
  shorter, fixed on a tie; a whole number in fixed form is its exact digits (printf's `%.0f`: 2^70
  is `1180591620717411303424`); scientific's exponent has a sign and at least two digits
  (`1e+16`, `1e-05`); `inf`, `-inf`, `nan`, `-nan`, `-0`.
- **Two choices where the platforms' std differ:** a NaN is `nan` or `-nan` (libc++'s and
  libstdc++'s; MSVC wrote `-nan(ind)` for the NaN of 0/0 and `nan(snan)` for a signalling one, so a
  message naming a NaN on Windows now reads as on the other engines). Out of range, `parse` leaves
  the value as it was (the standard's words; MSVC writes the infinity or the zero): every caller
  sets its own value on that error.
- **The proofs** (`tests/floats_tests.cpp`):
  - `tests/floats-vectors.json` (`scripts/bitsmixer/floats-oracle.py`: Python's `repr()` for the
    shortest digits, laid out as above, and `float()` on the prefix `from_chars` reads): 5,462
    doubles (the edges: ±0, the subnormals, the smallest and largest, the powers of 10 from 1e-30
    to 1e30 with their neighbours, the switches between fixed and scientific, 2^53 and past; 5,000
    random) and 3,067 texts (every error, `+`, white space, hex, inf, nan(chars), out of range
    both ways, 400-digit numbers; 3,000 random). Every engine checks them, the Mac too.
  - Where std's build (Windows, Linux, WebAssembly): `floats.h` against `std::to_chars` and
    `std::from_chars` on the vectors, 10^7 random doubles' bit patterns (shortest and scientific;
    a NaN's payload left out, 4,814 of them) and 10^6 random texts (the value, the error and how
    much was read): 0 different on Windows (MSVC), Linux (libstdc++) and WebAssembly (libc++).
  - Every op vector reads and writes the same text as before (Number to text, the number reader's
    vectors, Format JSON, the pins), and `number-oracle.py` and `number-text-oracle.py` still find
    0 problems against Python.
- **Speed** (`--bench-floats`, 5 million each, MB/s of text; std's in brackets):

  | | Format, random bits | Format, short decimals | Parse, random bits | Parse, short decimals |
  | --- | --- | --- | --- | --- |
  | Windows native (MSVC) | 255 (437) | 128 (117) | 517 (102) | 276 (80) |
  | WebAssembly (libc++) | 259 (266) | 108 (55) | 467 (163) | 240 (187) |
  | Ubuntu native (libstdc++, the 2011 i7) | 205 (323) | 115 (74) | 468 (430) | 230 (188) |
  | M4 native | 619 | 256 | 1,233 | 621 |

  MSVC's own Ryu formats random bit patterns faster; short decimals (what numbers usually are)
  are as fast or faster, and parsing is faster everywhere (1.1 times libstdc++, 4 to 6 times
  MSVC's). The M4 has no std column: std's can't build there.
- **Size:** the web worker loses libc++'s Ryu and `from_chars` (4,106,139 → 4,012,210 bytes,
  gzipped 1,462,318 → 1,423,472).

### Number to text and Is number (`core/number_text.h`)

- **Number to text** (`bridge.number.to-text`): the one place a number's decimals and their
  rounding live (5.1b).
  - Integers: base 10 exactly; base 16, 2 or 8 as Words writes them (`printToBase`): the pattern at
    the value's width, upper case, so −1 at 8 bits is `FF` (with *Prefix* `0x`, `0b`, `0o`).
  - Floats, base 10 only (a float in another base is refused): *Shortest*, the shortest digits that
    read back to the same binary64, laid out as Python's `repr()` (fixed from 1e-4 up to under
    1e16, `.0` for a whole number; else `d.ddde+XX`); or a fixed count of decimals (0–20), the
    binary64's exact value rounded half to even (wide integers: `mant × 10^n` shifted by the
    exponent, the rest compared with half), so 2.675 to 2 decimals is 2.67. An integer is written
    exactly, without decimals.
  - The decimal mark and the group separator are the reader's choices; groups of three in the whole
    part, base 10 only; the same character for both is refused.
  - The round trip: every Shortest text reads back to the same float (200,000 random floats in
    `core_tests.cpp`, and the `number` fuzz target).
- **Is number** (`bridge.number.is`): whether Text to number would read a text with the same
  parameters, true or false, never an error but the marks' (a text past 64 KiB is false).

### Filter, Sort, Unique, Range

- **Filter** (`list.choose.filter`): a list and a `list<bool>` (*Keep*), both whole, the same
  length (else the error naming both counts); *Keep* Matching or Not matching. A single bool wired
  into Keep is refused at the wire (Keep is a list port). Zero copy: the input's payload with a new
  index.
- **Sort** (`list.choose.sort`) and **Unique** (`list.choose.unique`) share one order
  (`engine/item_order.h`): texts by code points (their UTF-8 bytes compared as bytes), bytes byte by
  byte, false before true, numbers by value (an integer and a float exactly, with an int64 and
  double fast path; -0 equal to 0; every NaN equal and after every number, in either order). Sort is
  stable (`std::stable_sort`). Its keys are read in steps (a step's bytes at a time), then sorted
  in one step, as pairs of a 64-bit key and the item (a text's first 8 bytes big-endian, a
  number's value rounded to a double made orderable; rounding keeps the order, so different keys
  decide and equal ones ask the full order), so most comparisons stay in the cache. Unique keeps
  the first of each by a key that's equal for equal items (a whole float is the integer it
  equals). Zero copy.
- **Range** (`generate.list.range`): *From*, *To* (included) and *Step*, texts read by the one
  reader, each wireable. Items are `from + i × step` (wide integers; in binary64 the product then
  the sum, two roundings, never fused), at the narrowest width. A float among the three gives
  floats. Step 0 is the node's error; a step pointing away from To gives an empty list; the count
  is known before anything is made, and past 16 M it's the node's error.
  - **The time limit:** the items are written in steps (a step's bytes), checking the run's time
    limit and cancel every 4,096 items, so a long range ends as `limitTime` (a runner test holds
    1 to 7,777,777 to a 50 ms limit).
  - **A step below From's precision**: a float count is searched from its estimate, `floor((To -
    From) / Step)`, one item at a time. When `From + i × Step` rounds back to From (1 to 1 by
    1e-300), it does for every i, and that walk would never end. So it checks the time limit, and
    past 16 M items the count is found by doubling and halving (the items only grow, each rounding
    being monotone): `tooMany` with the count (1 to 1 by 1e-25: 1,110,223,025 items), or "more than
    18446744073709551615" past 2^64 - 1. Version 2.
- **The List input's items** (`list.make.lines`, internal): its text, one item a line (LF, CRLF,
  CR; a final break makes no empty item), as texts, numbers (the reader, with the node's
  parameters), bools (`true`, `false`) or bytes (hex, white space between). A line that doesn't fit
  is the node's error naming the line. The page puts it after the List input's text (UI.md).
- **The vectors** (`scripts/bitsmixer/choose-oracle.py`): a comprehension, `sorted()` with
  `fractions.Fraction` keys, the first of each, Python's own `from + i * step`, `splitlines` on LF,
  CRLF and CR.

### The reducers

- **Reduce** (`list.reduce.numbers`) on a `list<number>`, *By*:
  - Sum, Product: ADD and MUL folded from the first item, the kind table at each step (a chain of
    Arithmetic nodes): exact until a chosen integer width enters the fold, then wrapping. From
    the first float on, binary64. While every item has a chosen integer width of 64 bits or less,
    the fold runs on 64-bit patterns
    (a sum or a product modulo 2^64 is right modulo the width), the same rule without wide
    arithmetic;
  - Min, Max: the item itself, including its flags; the first of equal ones; a NaN wins
    (IEEE's minimum and maximum), the first, as it is;
  - Average, Median: binary64, the exact mean rounded once (the finite values summed in fixed
    point, 2^-1074 a unit, 2304 bits; divided by the count; rounded to nearest, ties to even);
    a Median of an even count is the exact mean of the middle two, found over 16 bytes an item
    (its binary64 and its place; integers past 2^53 that share one are read again); a NaN gives the quiet NaN; +∞
    with −∞ in the average gives the positive NaN;
  - Standard deviation and Variance, each of the whole population (÷ n) or of a sample (÷ n − 1):
    binary64, from the exact sum and the exact sum of squares, so (n·Σx² − (Σx)²) / n·d is exact and
    is rounded once, the root included (nearest, ties to even). Any float and any integer to 1024
    bits. A NaN or an infinity gives the NaN Average's rule gives;
  - Distinct: how many items Unique keeps, by its comparison (`list/unique`), an unsigned
    integer;
  - AND, OR, XOR of all: a fold of Bitwise operations. A single adapted integer keeps its value.
    A single chosen integer gives its unsigned pattern at that width.
  - **An empty list:** Sum 0, Product 1, AND 255 (all ones at 8 bits), OR and XOR 0, each an
    unsigned 8-bit integer; Distinct 0; Min, Max, Average, Median and the four measures of
    spread the node's error `noItems`. A sample of one item is the error `oneItem`.
- **Running total** (`list.accumulate.numbers`), a list as long as its input: item i is what Reduce
  gives for the first i items, kind and width too. *By* is Reduce's Sum, Product, Min, Max, Average,
  AND, OR and XOR. Both use one fold (`list/fold.h`, its exact sums in `list/exact_sum.h`), which can
  give its result after any item: a new *By* that can be kept up to date item by item goes there, and
  `lift_tests.cpp` holds the two together. One pass, in steps, so a cancel stops it.
- **All / Any** (`list.reduce.bools`) on a `list<bool>`: All of an empty list is true, Any false.
- *Count* exists.

### Contains text and the new case choices (part 0)

- **Contains text** (`text.test.contains`): *Find* anywhere (Knuth-Morris-Pratt, ending at the first
  match), at the start, or at the end (UTF-8 read backwards); *Ignore case* by simple case folding,
  as Replace's. An empty Find is the node's error. A bool, so Filter keeps the lines that contain a
  text, whole.
- **Change case:** *Upper first* (the text's first letter, the first code point of category L*, to
  its full titlecase mapping, ǆ to ǅ, ß to Ss; everything else lowered, with final sigma) and *Lower
  first* (that letter to its full lowercase, everything else uppered). The first letter of the
  text, not of each line. A text with no letter is all lowered or all uppered. `kLetter` in
  `unicode_tables.inc` (`gen-unicode.py`). The version stays 1: the old choices give the same
  outputs, and an older build refuses the new values as unknown parameters.

### The proofs

- **The calculator is the oracle** (5.2): `src-app/features/tools/bitsmixer/oracle/math-oracle.test.ts`
  runs Words' own calculation code under Jest (operations.ts at Wrap, float-operations.ts at
  binary64 and nearest, its ITOF for an integer meeting a float; imported, never changed) over
  widths 8 to 1024, signed and unsigned, the edges (0, 1, -1, the extremes, wrap) and the floats'
  (±0, ±∞, subnormals, quiet and signaling NaNs with payloads, a rounding tie), and writes each Math
  op's `vectors/words.json` and Reduce's folds (`BM_WRITE_VECTORS=1`), or checks them. What Words
  has no operation for is `scripts/bitsmixer/math-rules-oracle.py`'s (`vectors/rules.json`):
  Compare of an integer and a float (`Fraction`), the refusals, the conversions' pass-through,
  Logic and Not, Min, Max, Average and Median (`Fraction`), the empty lists, All and Any.
- **The lifting rule:** each single-value op's vectors as lists of three (`lift_tests.cpp`).
- **Fuzz:** `number` (`tests/fuzz_number.cpp`, `bm-fuzz-number`): the reader on random texts with
  random marks, a group and As, and every number it reads written by Number to text and read back
  the same; Read number then Write number on random bytes giving the bytes read; Number to text on
  random number values (UTF-8, never empty). The `text` target covers Contains text and the new
  case choices. They run when their files change, and with every op when the core does.
- **The runner** keeps an op's stores from case to case when a case sets no budget of its own:
  making a store makes its spill folder, which cost most of a small case's time (Shift's 2,720
  cases took 95 s, now 0.2 s).

## The Check monitor's ops

The Check monitor (UI.md, "The Check monitor")
evaluates nothing itself: each of its rows is a few hidden ops in the engine's graph, and
a summary op gives the node's two outputs. The ops the rows need are public where they're useful on
their own, with vectors from Python's standard library (`scripts/bitsmixer/check-oracle.py`, 225
cases).

| Op | What it does |
| --- | --- |
| **Size** (`bytes.measure.size`) | A value's bytes, an integer at the narrowest width (a text's UTF-8 bytes). A whole op: a stream's size when it ends; no byte is read. |
| **Length** (`text.measure.length`) | A text's code points (its bytes that aren't continuation bytes), in steps. |
| **Equal** (`bytes.test.equal`) | Whether two values are the same bytes, read a span at a time side by side, stopping at the first difference. A text is its UTF-8 bytes. Its second output, *Same for*, is **internal** (below): how many bytes from the start the two share, which is where they first differ, the shorter one's size when it's the start of the other, or their size when they're equal. Always a fact about the values, never a made-up offset, and it never fails, so Equal runs per item like any single-value op (an output that failed when the values are equal would stop a run per item at its first equal pair). |
| **Compare text** (`text.compare.compare`) | =, ≠, <, ≤, >, ≥ of two texts by code points, as Sort orders texts: UTF-8's byte order is code-point order, so the bytes are compared as unsigned bytes, window by window. A separate op rather than Compare's: Compare's ports are numbers, and a port spec can't say "two ports of one type, number or text". |
| **Within** (`math.compare.within`) | \|A − B\| ≤ *Tolerance* by the kind table: two integers exactly (wide integers); with a float among A and B, the difference and its absolute value in binary64 (an integer converted by ITOF), then compared exactly with the tolerance. A NaN, and ∞ − ∞, is within nothing. The tolerance is a text read by the number reader (Range's way), wireable from a number; negative or not finite is the node's error. |
| **Contains bytes** (`bytes.test.contains`) | A run of bytes (*Find*, hex or text, up to 4096 bytes) anywhere (Knuth-Morris-Pratt in steps, Find bytes' search, stopping at the first match), at the start (only the start is read) or at the end (only the end). An empty Find is the node's error. |
| **Is valid UTF-8** (`text.test.utf8`) | Decode text's rule: the WHATWG decoder's state machine (bytes needed, seen, lower and upper boundaries) kept across spans, so overlongs, surrogates, past U+10FFFF and a cut sequence are invalid. |
| **Kinds of the matches** (`record.path.kinds`, internal) | A Query's matches' kinds, a list of texts: JSON, YAML and TOML's `string`, `number`, `bool`, `null`, `object`, `array`; XML and HTML's `element`, `attribute`, `text` (CDATA too), `comment`, `instruction`, `doctype`, `document`. A record that isn't a Query's matches gives its root's kind. For *is of type*. |
| **Equal records** (`record.test.equal`, internal) | Whether two records hold the same value, whatever their formats: a record's members by name in any order (a name twice by its last value), a list's items in order, text by its characters, numbers by value as Compare's = (1 = 1.0, YAML's `0x1F` = 31; a number no number value holds by its spelling), true, false and null as themselves, XML and HTML trees item by item. The pairs to compare are kept on a stack, so a deep tree is no deeper a call chain; it stops at the first pair that differs. For a record row's = and ≠. Vectors from `check-oracle.py` (Python's `==` on the `json` module's values, a bool never a number). |
| **The summary** (`math.logic.checks`, internal) | Row 1 to Row 64 (bools), `rows` (how many are wired) and `notChecked` (the rows the page couldn't make ops for): *passed* (every wired row true and none not checked) and *failures* (an integer: the rows that didn't pass). |

**Port flags** (`op-spec.ts`, `op.schema.json`, the op table's `PortSpec`):
- **`absentWhenFailed`** on an optional input: when its source fails, the input arrives absent (as
  an unwired one) instead of failing the op (`evaluator.cpp`: `sidesReady`, `begin` and the content
  key treat that failure as no input). The summary's rows have it, so a row whose ops fail (a path
  that finds a value of another type, an error upstream) counts as not passed and the other rows
  still count. Graph scenario `graphs/check-rows.json`.
- **`internal`** on an output: the op node doesn't draw it and the picker doesn't list it; it's an
  output like any other in the engine (Equal's Same for).
- **`previewSummary`** on a text output (the page's alone; the engine and the op table ignore it):
  the output's row shows words in its preview's place for a value whose start says nothing there.
  `textArt`, "Text art · <characters> × <lines>", is Generate QR's Text (UI.md, "The result
  strip").

**A variadic input** (`variadic: { min, max }`, in the schema but unused until now) is expanded by
the ops loader (`scripts/bitsmixer/lib/ops.mjs`, `expandVariadic`): the summary's `row` is the ports
`row1` to `row64`, optional past `min`, their texts the port's, numbered. Every reader of the ops
(the op table, the texts module, the page's specs) sees the expanded ports, so the engine needs
nothing of its own.

**A row's hidden graph** (`stores/check.ts`, `checkGraph`; ids `<check>~row~<row>~<role>`):
- **the left value:** the input's own value, or its Size, Length, Count, First, Last or Item at
  (`L`), or a path's Query (`q`: its Values as the row's item type, or its `count` for the match
  count, *exists* and *is missing*);
- **the right value:** a typed number is a hidden text input (`rv`) read by Text to number with the
  row's reader parameters (`R`); a typed text or bytes value is a hidden input; another input's
  value or property is built as on the left, a path giving its first match (Query's Values, then
  First);
- **the test** (`T`): Compare, Compare text, Equal (and Not for ≠), Within, Contains text, Contains
  bytes, Matches regex, Is number, Is valid UTF-8, Size or Count against a hidden 0 (*is empty*),
  the Query's count against 0 (*exists*, *is missing*), the kinds compared with a typed kind (*is of
  type*); a bool against a typed true is the Not of its Not (the row's own ops, so its result is a
  strip the monitor reads whichever output the value comes from: a Diff's `same` among them),
  against false its Not, against another bool Logic XOR (and Not for =, `x`: a strip too); a
  record against another record Equal records (and Not for ≠); a text against bytes, either way
  round, Equal on the text's UTF-8 bytes (the row says *as UTF-8*, and Ignore case folds ASCII's
  letters there), only for = and ≠;
- **the quantifier** on a list's items or a path's matches (the test runs per item by the lifting
  rule and gives a list of bools): All, Any, Any then Not (*none*), or Filter of the bools by
  themselves, Count and Compare with n (*exactly n*);
- the row's last op is wired to the summary's next row port. A row that can't be checked (an input
  not wired or without a value, a property or test its type doesn't have, an *against* of another
  type, nothing typed) has no ops; a disabled row isn't counted at all.

**Wires connect upstream first** (`session/graph_form.cpp`'s `readGraph`, the page's `diffGraphs`):
a wire's types are checked against what its source gives at that moment, and a node run per item
gives a list only once its list is wired in. A loaded graph's wires came sorted by their target
(the page's order), so a run of ops such as a test per item then All (or a user's URL decode per
item then Join, when Join's id sorted first) was refused with `graphTypeMismatch`. Both now connect
a node's inputs before the wires out of it. Graph scenario `graphs/load-order.json`. Edits given as
one are checked only at their end ("Edits" below), where the order doesn't matter to the types.

**The proofs:**
- the vectors: Size and Length on made texts with characters of every UTF-8 length; Equal on
  equal values, a difference at the first byte, the last, the middle of a 64 KiB window, a window's
  last byte and the next one's first, across the 1 MiB chunk, different lengths; Compare text's six
  operations on code-point edge cases (U+FFFF before U+1F600, which UTF-16 order would reverse);
  Within with integers, 1024-bit extremes, floats, mixed kinds, ties at the tolerance, NaN and
  infinities; Contains bytes at each *Where* on 3 MiB values with the pattern across a chunk and a
  4 KiB piece; Is valid UTF-8 on the WHATWG decoder's cases (overlongs, surrogates, CESU-8, past
  U+10FFFF, cut sequences) and 1 MiB of random bytes; the kinds of nine queries; the summary's
  rule. Large inputs are generated values (`generate` with `set`: bytes planted after the value is
  made), so nothing large is committed;
- the lifting rule covers the new single-value ops (65 ops run per item);
- fuzz: the `check` target (`tests/fuzz_check.cpp`, `bm-fuzz-check`): Equal, Contains bytes and Is
  valid UTF-8 on ropes cut where the input says, against `std::mismatch`, `std::search` and an own
  UTF-8 decoder written apart from the op's;
- speed: Equal on two 100 MB values, one byte different at the end, 15 ms
  natively and 18 ms in WebAssembly; a row *all > 0* on 1 M numbers 2.4 s natively and 1.3 s in
  WebAssembly (the run per item's cost).

## The Diff monitor's ops

The Diff monitor (UI.md, "The Diff monitor") compares two
values by line or by byte. Its ops are **internal** (not in the picker): the monitor runs them
hidden (`projection/diff.ts`): the line diff (`<monitor>~diff`), the byte diff (`<monitor>~bytes`),
a pick (`<monitor>~pick`) whose `same` and `changes` are the monitor's outputs, and the patch
(`<monitor>~patch`), its third.
- **A side of bytes** gets a Detect encoding (`<monitor>~a~detect`): its `encoding` is wired into
  the line diff's *encodingA* (or *encodingB*) and into the side's line index (`bytes.lines.index`'s
  *encoding*), so the diff reads the side's own bytes in that encoding, no decoded copy. A text
  side (a record as its JSON) is UTF-8 and is read as it is (`text.lines.index`).
- **Auto** (no mode picked) with a side of bytes: both diffs are in the graph, each gated by the
  detections' `found` (*textA*, *textB*): Lines when every side reads as text, else Bytes. A
  verdict that's empty is not text, in all three ops (the line diff, the byte diff, the pick). The
  diff gated off ends at once with nothing read; the pick passes the one that ran, and says which
  (`lines`, for the view). Two texts are Lines, with nothing to detect; a picked mode runs its diff
  alone. The graph's shape never depends on a value, so a Diff is the same in a chain and with no
  view open.

| Op | What it does |
| --- | --- |
| **Line diff** (`text.diff.lines`) | The fewest lines to remove from A and add to make B: Myers' O(ND) algorithm, linear space (the middle snake, divide and conquer). A line ends after each LF in *Newline*'s unit (`byte`, `utf16le`, `utf16be`, `utf32le`, `utf32be`; the monitor always runs it on UTF-8). Options, all off: *Ignore white space* (Unicode's White_Space, anywhere in the line), *Ignore case* (simple case folding), *Ignore line endings* (a final LF, and a CR before it, aren't compared, so CRLF matches LF and a last line without one matches; a CR is an ending only before an LF, as the line index has it, so a last line ending in a lone CR keeps it). The ending is *Ignore line endings*' alone: with white space ignored and endings compared, CRLF and LF still differ. *Budget*: the most changed lines it finds (10,000 by default, 1 to 1,000,000). *encodingA*, *encodingB* (wired from a Detect encoding; empty: *Newline*'s unit): the side in that encoding: UTF-16 or UTF-32 in its unit and UTF-8 as it is, each after its BOM; any other through its decoder, a line at a time (a line's key is then its code points, as with an option on). *textA*, *textB* (optional bools, Auto's gates): one false, nothing is read: no hunks, a zero summary, `same` false. |
| **Byte diff** (`bytes.diff.ranges`) | Where two values differ byte by byte at the same offset, no insertions: read side by side a span at a time, compared 64 bytes at a time, any size, memory flat. Only the common length is compared. *textA*, *textB* (optional bools, Auto's gates): every one wired true, the line diff answers and nothing is read. |
| **Pick** (`text.diff.pick`) | The Diff's outputs: the line diff's `same` and `changes` when it ran (wired, and every gate wired true), else the byte diff's; `lines` (internal) says which. |
| **Patch** (`text.diff.patch`) | The unified diff of the line diff's hunks, 3 lines of context: the `patch` output, what the view copies and saves, and what the command line gives. It is the only maker of one. *nameA*, *nameB*: the names in its first two lines (`A` and `B` for the output and the command line; the nodes' titles for the view, from an op of its own, `<monitor>~copy`, there while a copy or a save reads it). |

**Line diff's work, in steps (so the web's one thread stays free; a cancel is checked between
them and lands within one):**
- **One read of each side:** a piece a step; each line, found by `memchr` for LF (a wider unit:
  the unit compared), is keyed as it's found. A line's key is its bytes, or with an option on its
  code points (UTF-8 by `unicode::decode`, each invalid byte as U+DC00 + the byte; UTF-16 and UTF-32
  by unit, a cut unit's bytes as U+DC00 + the byte; another encoding through its decoder) without
  white space, folded, written as UTF-8 straight into the arena's end (a value past U+10FFFF as
  0xFF and 4 bytes), no copy of the line; its ending (LF, or CR LF) after them unless *Ignore line
  endings* is on. A key already kept is taken off the arena's end again. Each distinct key is kept once:
  its bytes in an arena of 1 MiB blocks (a full block never moves, so the arena grows a block at
  a time and never holds two copies; only the key being written moves to a new block when the
  last has no room), its number in an open-addressed table (a hash, then the kept bytes
  compared), so nothing is read from the value twice and the diff compares integers. A line keeps
  only its key's number (4 bytes); no offsets.
- **Memory:** before any buffer grows (the lines' numbers, the keys, the table, the arena, the
  hunks, the stack, and the carry holding a line a piece's end cut), what the diff would hold is
  checked against what the host gives (`OpContext::memoryAvailable`, the store's `roomForOp` ("An
  op's own memory"): on the web the heap's most less what's in use, kept 32 MiB short, on the
  desktop the limit on the engine's process less what's in use, and the store's idle chunks, which
  give way; `RunOptions::memoryLimit` lowers it in the tests). The arrays count as the op's own
  memory. A buffer grows to
  twice its size, or when that doesn't fit, to what it needs and an eighth more. Past it, the
  rest of the values is counted (lines only, no keys) and the op refuses: "Too large to compare as
  lines here: 25,000,000 lines need about 2.4 GB" (`tooLarge`), never a failed allocation.
  The figure is what the whole diff would hold: 4 bytes a line, the keys and the arena as read so
  far scaled to the values' size, the table's slots for that many keys, and the search's arrays.
  The count can fit while the heap has no block that size in one piece (the holes freed buffers
  leave, the other nodes' share of a heap of 512 MiB): a failed allocation in a step is the same
  refusal with the same figure, never the engine's failure. A single line of 100 MB a side with
  *Ignore case* is refused that way ("2 lines need about 327 MB"): the line held while it's read and
  its key in the arena, on each side.
- **The common start and end** are trimmed; then **the middle snake** of what's left, searched
  forward and backward up to half the budget. The path's length follows from where the snake is
  found (2d − 1 forward, 2d backward). Found within the budget: divide and conquer on each side of
  it (an explicit stack, not recursion), which gives the fewest edits. Not found, or longer than the
  budget: it **stops**. A greedy forward pass to D = budget finds the furthest point a path of that
  many edits reaches, and the hunks up to it are the answer, the summary saying where it stopped.
  Every search keeps its place between steps (d, the diagonal, the V arrays) and does a bounded
  amount of work a step (the step's bytes, as diagonals walked), so a search over millions of
  units of work spans many steps (`core/diff-steps`: the same answer stepped as whole, the
  greedy pass past the budget too, UTF-16 and UTF-32 sides whose units a chunk's end cuts, a
  cancel inside one search ending the run within its step, a 4 MB line refused in 2 MiB, and Auto's
  gates: the diff not chosen reads no byte).
  Points as far along tie when few lines match (with none, every diagonal does): the one nearest
  the line from the range's start to its end wins, so two texts that differ everywhere stop with
  lines removed and added in proportion to their lengths (12,000 lines each: 5,000 and 5,000),
  not with B's lines added alone.
- **Hunks:** adjacent edits merged into runs of removed and added lines.

**Outputs:**
- `out` (Hunks): each change as A's first line and count, B's first line and count, four u64 LE
  (lines from 0), 32 bytes a hunk.
- `summary` (internal): A's lines, B's lines, the hunks, the lines removed, the lines added, whether
  it stopped, and the lines of A and B the hunks cover when it stopped: eight u64 LE.
- `same` (bool): no hunk, and it didn't stop.
- `changes` (number): the hunks; when it stopped, the hunks up to there. The budget never fails it,
  so the op runs per item by the lifting rule (an output that failed past the budget would stop a
  run per item at its first long pair); the page says it stopped from the summary. It fails only
  on too many lines for the memory (`failsOnInput`).
- The byte diff's `out` (Ranges): each differing range's start and end, two u64 LE; differing bytes
  fewer than 16 bytes apart are one range. Its `summary` (internal): A's size, B's size, the ranges,
  the differing bytes. `same`: the same size and bytes. `changes`: the ranges, and one more when the
  sizes differ.
- The byte diff has no error of its own (`errors: {}`); the line diff only `tooLarge`. A value
  upstream that fails fails them as any.

**The patch** reads the hunks and streams its text, a piece a step; nothing is kept but the piece and
the lines' offsets it's at. It is asked for only when something reads it.
- **Applied to A it gives B**, when the diff ignores nothing. Two corrections of the hunks make it so
  (`patchHunks`, internal, 32 bytes a hunk as the line diff's): a **BOM** is part of its side's first
  line, though the diff skips it, so first lines that differ in one are removed and added; and two
  **last lines** the diff keeps equal, one ending without a line break, go into a hunk too. With
  something ignored, the context is A's lines.
- **A UTF-8 side** is written with its own bytes, invalid ones and its BOM too; any other encoding's
  lines as UTF-8, without its BOM.
- **No hunk:** an empty text, also when only a BOM differs, as the Diff finds them the same.
- **No patch, and why:** `bytes` (no line diff wired, or a gate not true) and `stopped` (the budget
  stopped the diff: the lines after it aren't compared).

**The oracle** (`scripts/bitsmixer/diff-oracle.py`, the standard library only, its own Myers, not
`difflib`): the middle snake, trim, greedy reach and the stop as the C++ has them, and a proof of
each answer apart from them: applying the hunks to A gives B (with no option, byte for byte;
with options, key for key), and the edit count equals the fewest an independent greedy search
finds; when it stopped, that search finds no path within the budget. `--check` / `--write` keep the
committed vectors (`vectors/made.json`: 51 line cases, among them the three changed JSON values,
CRLF against LF with and without the option and with white space ignored, UTF-16 and UTF-32,
white space and case, empty
values, one side empty, no final newline, invalid UTF-8, the paper's ABCABBA against CBABAC,
budgets of 1, 3, 4, 11 and 12, 3,000 lines; 13 byte cases: both empty, equal, one byte, differing
bytes 15 and 16 bytes apart, either side longer, one side empty, every byte, a run across a 64-byte
block's edge, differences in many blocks; and Auto's gates: both text, one empty, one false, for
each diff). The line cases include a blank first line with white space ignored (an empty key).
`--generated <dir> --runner <bm-engine-tests>` makes 400 cases of each op at test time (random lines
from a small alphabet, shuffles, repeats, CRLF and LF mixed, empty values, one side empty, no final
newline, UTF-16 and UTF-32, each side in its own UTF encoding (*encodingA*, *encodingB*) with or
without its BOM; random bytes with planted differences and sizes), proves each, and runs them through
the runner with `--item op/text/diff-lines` (and `op/bytes/diff-ranges`, `op/text/diff-patch`);
nothing generated is committed. A patch is made by the script's own writer, and proved by `git apply`
and GNU `patch`, where they are installed: applied to A, each gives B byte for byte.

**Fuzz:** the per-op targets (`tests/fuzz_op.cpp`, `bm-fuzz-text_diff_lines`,
`bm-fuzz-bytes_diff_ranges`): the parameters, the cut and both inputs from the fuzzer's bytes.

**Reads:** each side is read once, front to back, a piece a step, and the piece being read is held
between steps; a key is checked against the arena's copy, never the value. (Before, the lines were
scanned first and keyed in a second pass that re-read each line's piece, a held pin a side making
that bearable: 12.5 s to 4.7 s for the 100 MB case in Chrome's worker.)

**Measured** (each once; `bm-engine-tests --bench-diff <out.json> --bench-diff-case <case>
--peak-rss`, `tests/diff_bench.cpp`, one case a process; this PC, Windows, a Release build):

| Case | Native | Op's own peak (native) |
| --- | --- | --- |
| Lines, 2 × 100 MB (a million lines of about 100 bytes), 10 lines replaced | 630 ms | 151 MiB |
| Lines, the same with 10,000 lines replaced (20,000 changed lines: it stops at the budget, at line 500,050) | 1,100 ms | 151 MiB |
| Lines, a pretty-printed JSON of 89 MB a side (440,000 records, 6.6 million lines, most repeated), 100 names edited | 806 ms | 101 MiB |
| Lines, 2 × 100 MB of 8-byte lines (25 million lines in all), 10 replaced | 3,803 ms | 542 MiB |
| Bytes, 2 × 2 GiB (32 rounds of 64 MiB shared, 3 rounds changed: 198 bytes in 9 ranges) | 331 ms | none over the inputs (flat) |

The op's own peak is the process's peak less what it was with the inputs made. With distinct lines
it's mostly the arena (each distinct line's bytes once: the 100 MB cases' lines are all distinct);
with repeated lines (the JSON) the keys are few and a line costs its 4 bytes. The 25 million short
lines cost their 4 bytes each, the V arrays and the table's slots: in the web's worker that's past
what it gives, and it refuses (below).

**In Chrome Beta's worker** (the files in OPFS, chosen in File nodes wired into a Diff in Auto, so
Lines; the time from B shown in its node to the Diff's count, which takes in each side's decode and
the diff; one run each, a fresh page each):

| Case | Time | The worker's memory after (wasm memory / malloc's arena / the store's peak) |
| --- | --- | --- |
| Lines, 2 × 100 MB, 10 lines replaced: "10 changes" | 2.0 s | 199 / 173 / 31 MiB |
| Lines, a minified JSON of 100 MB a side (one line each), *Ignore case*: refused, "2 lines need about 327 MB" | 2.1 s | 280 / 278 / 17 MiB |
| Lines, 2 × 100 MB, 10,000 replaced: "Over 10,000 changed lines" | 4.2 s | 473 / 471 / 295 MiB |
| JSON, 89 MB a side, 100 names edited: "100 changes" | 3.2 s | 412 / 356 / 346 MiB |
| 2 × 100 MB of 8-byte lines: refused, "25,000,000 lines need about 2.4 GB" | 4.0 s | 495 / 437 / 192 MiB |

Each began at 32 MiB (arena 7.6 MiB). The store holds both values' pieces read (its peak), the
diff the rest; the wasm memory only grows, so it stays at its peak until the worker is replaced.
The first two rows read the values as they are, a piece at a time; the last three were measured
when each side was first decoded into a value of its own, which the store held whole (their store
peaks). The 10-line case's 199 MiB is mostly the arena: every distinct line's bytes once, which a
key is checked against instead of the value (about 100 MB, as the native peak). The 25-million-line
refusal comes from the check before an array grows.

## Encodings 2c

The CJK encodings and windows-874, regex on raw bytes, Fix mojibake, Detect encoding and Decode
text's *Detect*.

### The CJK encodings

Shift_JIS, EUC-JP, ISO-2022-JP, GBK, gb18030, Big5 and EUC-KR, as the WHATWG Encoding Standard's
decoders and encoders, in both engines; windows-874 is one more single-byte page (WHATWG's index).

- **The indexes:** WHATWG's own files (jis0208, jis0212, ISO-2022-JP's katakana, gb18030 and its
  ranges, big5, euc-kr; the 2024-09-18 snapshot, so gb18030 has its 2022 changes), read by
  `gen-encodings.mjs` (`gen-tables.ts`: `buildCjk`) into `text/cjk_tables.inc` and
  `encodings/cjk-tables.gen.ts`. `--check` and `tables.test.ts` fail when either differs from
  the files.
- **A compact form:** per pointer, the zigzag varint of the delta from the previous code point
  plus one (0: no code point). Each engine expands an index on its first use, so a document that
  never reads a CJK encoding never pays for them. Packed, the five large indexes are 111,483 bytes
  (67,634 gzipped): jis0208 15,294 (10,174), jis0212 7,313 (3,311), gb18030 29,925 (16,055), big5
  29,805 (25,509), euc-kr 29,146 (12,585); gb18030's ranges 1,656 bytes.
- **The encoders' reverse lookups** (WHATWG's "index pointer" and its variants) are built on their
  first use too: a direct table for the BMP (16-bit pointers) and a sorted list for the rest (Big5's
  plane 2). The variants are the standard's: Big5's encoder takes the *last* pointer for its six
  duplicated code points and skips the HKSCS pointers below (0xA1 − 0x81) × 157; Shift_JIS skips
  the pointers 8272 to 8835; gb18030 encodes its 18 PUA code points by its own table and the rest
  past the index by the ranges.
- **The decoders** are WHATWG's handlers, byte by byte (`text/codec.h`'s `Decoder`, the page's
  `cjk.ts`). An error unit is the bytes the handler took for the error; the bytes it gives back to
  the stream ("restore": a lead followed by an ASCII byte) are read again after it. ISO-2022-JP's
  state (ASCII, Roman, katakana, lead, trail, escape) crosses pieces; an ESC after a lead is given
  back, so it starts its own escape sequence.
- **`text::Encoder`:** any encoding's encoder, with ISO-2022-JP's state: the escape sequence before
  each change of set, and the return to ASCII at the end (`finish`). Encode text uses it (version
  2, its parameters unchanged).
- **The page:** the CJK codecs are a chunk of their own (`cjk.ts` and `cjk-tables.gen.ts`, 159,460
  bytes, 79,928 gzipped), loaded on first use (`loadEncoding`: the encoding picker, a document's
  typed Inputs, the Text view). The page's first load grew 303 bytes (the loader). The Text view's
  blocks decode from a context: the previous block's last byte below 0x30 (no CJK trail byte is
  that low), or ISO-2022-JP's last escape sequence.
- **Speed** (100 MB of Japanese; native, WebAssembly): Shift_JIS decode 763 ms, 956 ms, encode
  948 ms, 874 ms; gb18030 decode 823 ms, 940 ms, encode 1,046 ms, 890 ms.
- **The oracles:** Node's `TextDecoder` is ICU's, not WHATWG's (over every byte pair it differs
  on 1,376 Shift_JIS, 10,841 EUC-JP, 6,889 Big5 and 13,427 EUC-KR inputs; ISO-2022-JP, GBK and
  gb18030 agree), so the vectors come from an own Python implementation of WHATWG's
  decoders and encoders (`scripts/bitsmixer/whatwg_cjk.py`), written from the standard's text and
  the index files, standard library only. Python's own codecs are compared with it and listed where
  they differ (SOURCES.md). The vectors: every byte pair of each encoding's ranges, EUC-JP's
  three-byte codes, gb18030's four-byte range, ISO-2022-JP's escapes and states, every code point
  each encoding holds both ways (round trips but the standard's one-way mappings), the errors with
  their units, pieces of 1, 3 and 7 bytes. The large sets (over about 1 MB) are generated when the
  tests run from a spec in `vectors.json` and checked by SHA-256, never committed.

### Regex on bytes

Find all, Matches regex, Replace by regex and Split's *pattern* take bytes too, in RE2's Latin-1
mode: each byte is one character.

- **The pattern's characters are bytes:** U+0000 to U+00FF is that byte (`\xNN` or the character);
  anything past it is refused (`byteChar`). `.` is any byte but `\n`; `\d`, `\w`, `\s` and `\b` are
  ASCII. A replacement's characters are bytes the same way (`replacementByte`).
- **Ignore case is ASCII only**, as Python's `re` on bytes: the pattern's ASCII letters are given
  both cases (`foldAsciiLetters`; inside a class the added letters go as escapes before a last
  `-`), and RE2's own folding, which would fold Latin-1's letters too, stays off. The fold reads
  the pattern as RE2 does: in a class, `[:name:]` only when a `:]` follows somewhere after it, else
  `[` is a character of the class (the fold took `[:` without a `:]` for a POSIX
  class's head, stopped the class there, and RE2 refused what it made; CI's fuzzer found it, and
  the runner holds its pattern to RE2's own case-insensitive Latin-1 matches). A pattern the fold
  still can't make RE2 take is the node's error (`regexInternal`, RE2's words), never a crash.
- **After an empty match** the next search starts one byte on.
- **The outputs follow the input:** on bytes, *Values* is a list of bytes, Replace by regex gives
  bytes, Split a list of bytes; the Matches record's `start` and `end` are in bytes, its `text` the
  bytes read as Latin-1 (a record member is JSON text).
- **The type:** an op learns its input's type from the graph (`OpContext::inputType`, from
  Typing's inputs). The ops are version 2 (Split 3), `paramsVersion` unchanged: a text pattern means
  what it meant. The fold made them version 3 (Split 4).
- **Speed:** Find all `\x89PNG` on 100 MB of random bytes, 52 ms natively, 46 ms in WebAssembly.
- **Vectors** from Python's `re` on `bytes` patterns (`regex-oracle.py`), bytes 0x80 to 0xFF as
  themselves, a NUL inside a value.

### Fix mojibake (`text.encoding.fix-mojibake`, `text/mojibake.h`)

Text that was bytes in one encoding read with another, read back: the text is encoded with the
wrong encoding and decoded with the right one. Own code, no library (ftfy's ideas only).

- **Nothing is guessed** (the user's rule): an encoding mistake is undone where
  the bytes say so; a lost byte is never put back, nor a likely character put in its place. That
  would be forensic repair, which this op isn't.
- **Parameters:** *Wrong encoding*, Auto (the default) or one of the table's; *Right encoding*,
  UTF-8 by default. Outputs: the text, fixed or as it came, and what was fixed in words ("UTF-8
  read as Windows-1252, twice", or "nothing to fix"). Places a step left as they were are said
  after it: "UTF-8 read as Windows-1252; 1 place left as it was", "…; 2 places left as they
  were" (the last step's places).
- **A step fixes the stretches that decode** (version 2). The text is encoded with the
  wrong encoding a character at a time and read back with the right one. **Where a stretch
  ends** is decided from the bytes:
  - a character the wrong encoding can't hold is a stretch of its own, left as it was, and the
    bytes on either side of it are read back apart;
  - in a run of characters it holds, the stretches are cut where a character's bytes and the right
    decoder's units end at the same byte; a stretch whose bytes hold an error unit (a sequence the
    right encoding doesn't decode: `E2 80` with its `9D` lost) is left as it was, character for
    character; any other is what the right encoding reads.
  `CafÃ© â€œniceâ€` (its last U+009D lost in a copy from a web page) gives `Café “niceâ€`.
    If a step needed the whole text to decode, one broken spot would leave everything as it was.
    Where the right encoding's units can't be told from its code points (ISO-2022-JP, a mapping that
    doesn't encode back), a run is one stretch.
- **A step is taken** only when the whole text's badness falls (below), and only when what it
  leaves doesn't outweigh what it fixes: no more characters left as they were than characters read
  back as another text (a clean French text with one `Ã©` among its accents stays as it was). A
  step that reads the whole text back cleanly comes first; a step that leaves places is taken only
  when no clean one (alone, or two together) lowers the badness, so a partial reading never
  stands in for the clean one a text has. It repeats while it improves, at most 4 steps; when no
  single step improves, two clean steps whose second does (UTF-8 read as DOS 866 twice: its middle
  text looks worse).
- **A Wrong encoding chosen** (version 3). Auto's rule needs the badness to fall, and
  some mojibake has none: Greek read as ISO-8859-1 is clean-looking accented Latin ("ÁÃÍÙÓÔÏÓ").
  - With *Wrong* chosen (not Auto), the step is one, taken when the whole text reads back cleanly
    (every character held by the wrong encoding, no error unit in the right one), whatever its
    badness.
  - When it doesn't, the stretches' rule applies with one step at most: they're taken when the
    badness falls.
  - One step, never repeated: the user named one. A double mojibake is undone once.
  - **The words:** "read as ISO-8859-1, now Windows-1253" (with the places left).
  - When nothing is taken, "nothing fixed: " and the first broken spot: "character 10, “€”
    (U+20AC), isn't in ISO-8859-1", or "character 3, “Ò” (U+00D2), gives D2 in ISO-8859-1, which
    Windows-1253 doesn't read". Only ASCII is still "nothing to fix".
  - Auto is unchanged.
  - **Before** (reproduced on `fca2bfac`): "ΑΓΝΩΣΤΟΣ" read as ISO-8859-1, with ISO-8859-1 and
    Windows-1253 chosen, gave "nothing to fix". Greek with lower-case letters, and every Cyrillic
    text tried, were already fixed: their mojibake's case breaks counted.
  - **Its vectors** (12 more, 579 in all): Greek in Windows-1253 and Cyrillic in Windows-1251 read
    as ISO-8859-1, three each with the same parameters, so the lifting rule (`lift_tests.cpp`) also
    runs them as a list, item by item; the user's capitals under Auto (unchanged); a character
    ISO-8859-1 can't hold and a byte Windows-1253 doesn't define (unchanged, with why); ASCII only;
    a double mojibake undone once; the stretches with the pair chosen.
- **Auto's list,** in the order tried (the first wins a tie): Windows-1252, ISO-8859-1, the other
  Windows pages, the DOS pages, Shift_JIS, GBK, Big5.
- **The badness,** what mojibake leaves and clean text rarely has: U+FFFD (4), a C1 control (3),
  private use or unassigned (2); a character the list's pages give a UTF-8 lead byte right before
  one they give a continuation byte that isn't a Greek or Cyrillic letter (`Ã©`, `â€`: 2); a box
  drawing or block character (1, the DOS pages); a letter of another script inside a Latin word
  (2: `caf茅`, `manhรฃ`); a Han character outside Unihan's common lists (1); half-width katakana
  (1); a case break, a lower case letter before an upper case one (1: two Cyrillic pages read for
  each other).
- **A long text:** the steps are chosen on its first 64 K characters (cut after a space or a line
  break in its second half, else at 64 K) and taken on the whole, kept only when the whole's
  badness falls. The whole is never searched: 30 MB of random bytes read as Windows-1252 take 2.5 s
  natively, and 102 s when searched whole once the start finds nothing.
- **A whole op in steps** ("Slices"), at most 256 MiB (`maxInput`). Each step does about
  its budget of work: a part of the input read, a part of the fix (`mojibake::Fixer`: the badness
  before, the search on the start, each step taken in pieces, the badness after), a part of the
  output written. A step's pieces end right after an ASCII character, where every encoding it
  cuts writes that byte and reads it as a unit of its own, so the pieces give what one pass gives
  (the fuzzer checks it); where that doesn't hold (ISO-2022-JP, UTF-16 or UTF-32 wrong, a CJK or
  UTF-16 right encoding) a step is one piece. On the web a cancel gets in only between steps: in one
  slice, cancelling a long one would pass the page's 1 s deadline and the worker would be terminated
  (UI.md, "A node's busy state ends with its run").
- **Speed:** 10 MB of French read as Windows-1252, 618 ms natively, 570 ms in WebAssembly (289 ms
  and 405 ms with a step taken on the whole text; the stretches' bookkeeping and the steps cost the
  rest).
- **Vectors** (`vectors/made.json`, 567 cases, `mojibake-oracle.py`): the corpus's 16 texts (below)
  as Python's `text.encode('utf-8').decode(wrong)`, once and twice, for each of Auto's 20
  encodings; where Python's decode can't be undone (an undefined byte becomes U+FFFD, or a
  character the page lacks), the case expects the text unchanged. Clean texts that use `Ã` and
  the like rightly (Portuguese, French) come back unchanged. 62 cases of the stretches: a text with
  a broken spot, and the pieces with four or more non-ASCII characters read as Windows-1252 with a
  character of their mojibake dropped (as a copy loses a byte's character) at the start, in the
  middle, at the end, at three places, and at all but one (they outweigh it: unchanged); the oracle
  reads them by the same rule with Python's codecs (`fix_parts`: UTF-8's error units from Python's
  decoder).

### Detect encoding (`text.encoding.detect`, `text/detect.h`)

Which of the table's encodings a value's bytes are in, from at most their first 64 KiB, with every
candidate's reason in words. Own code, explainable, no trained model (uchardet's and chardetng's
ideas read, nothing copied).

- **Outputs:** *Encoding*, the best's id; *Candidates*, a record in Find all's Matches shape, each
  `encoding`, `score` (0 to 100), `errors` and `why`, best first; *Found* (internal),
  false when no encoding reads the bytes as text (below), when *Encoding* is `utf-8` only because
  something must be named. A Text view's Auto reads *Encoding* and *Found*, never *Candidates*: the
  record shares the whole input, and a 1 GiB file's would be read whole.
- **The steps:** a BOM decides. Then, when the bytes have zero bytes, UTF-32 and UTF-16 by where the
  zeros are (nearly all at one place of each unit). Valid UTF-8 with non-ASCII is UTF-8; ASCII only
  is reported as UTF-8 ("ASCII only: any ASCII-compatible encoding reads it the same"); 7-bit text
  with ISO-2022-JP's escape sequences that decodes cleanly is ISO-2022-JP.
- **Not text**: a reading with control characters (below U+0020 but tab, line feed,
  carriage return, form feed and ESC) in more than 1 % of its characters isn't text, as one with an
  error isn't; the ASCII step says the same of ASCII. When no reading is left, the one candidate is
  UTF-8's reading, score 0, with its errors and why ("10 % control bytes: not text (each encoding
  that reads it without an error reads control characters)"; "N errors: no encoding reads it
  without one" when it's errors). Before, a binary's best was a weak single-byte page (random bytes:
  Macintosh 55, Windows-1258 55, Windows-1252 54), since the scores below weigh only the characters
  past ASCII and C0 controls are ASCII. A UTF-16 text without a BOM isn't caught by it: its kanji's
  low bytes are below 0x20, but its reading is kanji. Detect encoding is version 2 and Decode text
  (its Detect) version 3; their vectors have two binaries (4 KiB of random bytes, an executable's
  start), *Found* false.
- **The rest is scored:** every encoding that decodes the bytes without an error is a candidate,
  its characters outside ASCII (all of them in UTF-16 and UTF-32) weighed by their bytes:
  - a letter of the text's main script +1, of another script −0.5; a Han character +1 when
    Unihan lists it as common, else +0.1; a Hangul syllable +1 when it's one of KS X 1001's 2,350,
    else +0.1; half-width katakana +0.2;
  - a mark, a space, common punctuation, a full-width or Arabic-Indic digit +0.5; a currency sign,
    ©, ®, °, ™ and other punctuation 0; another symbol or number −0.5; a control, private use or
    unassigned −1 (an ASCII control byte but tab, newlines, form feed and ESC counts too);
  - a letter of a script other than Latin right next to a Latin letter or a digit −1 (French read
    as Windows-1256; gb18030's four-byte codes read as Windows-1251);
  - a case break −1 more;
  - a Latin reading whose letters are mostly past ASCII (Russian read as Windows-1252): past half,
    its Latin letters count for less, nothing at three quarters.
  The score is 50 × (1 + the mean); when most sentences start with a lower case letter (a cased
  script that isn't the text's: Hebrew read as Windows-1251), 25 less.
- **Equal texts are one reading:** the first in the preference order leads (UTF-8, Windows-1252,
  1251, 1250, Shift_JIS, GBK, Big5, EUC-KR, the other Windows pages, windows-874, EUC-JP, gb18030,
  ISO-2022-JP, KOI8, …), the others named in its reason ("the same text as …"). Candidates are
  ranked by the unrounded score, the preference order on a tie.
- **Tie and weak:** the best's reason says "a tie with …" when the next has the same score, and
  that it's weak when its score is under 60 or the next is within 2.
- **The data** (`text/stats.h`, generated by `gen-text-stats.py` into `text/text_stats.inc`): each
  code point's class (UnicodeData's general category, folded), its script by blocks, its case;
  the common Han characters (Unihan 18.0's kHanyuPinlu, kJoyoKanji, kJinmeiyoKanji and kGradeLevel:
  the fields' lines are kept in `src-shared/unicode/unihan/`); the KS X 1001 syllables from
  WHATWG's euc-kr index. 13,813 bytes in the wasm (7,965 gzipped).
- **Speed:** 64 KiB of Japanese in Shift_JIS, 92 ms natively, 77 ms in WebAssembly (every
  encoding's reading scored).
- **Accuracy,** measured on the corpus (`src-shared/encodings/corpus/`: own texts in English,
  French, German, Portuguese, Polish, Czech, Turkish, Russian, Greek, Hebrew, Arabic, Thai,
  Japanese, Chinese simplified and traditional, Korean), each encoded with every encoding that can
  hold it, cut at 20, 100, 1,000 and 10,000 bytes (184 samples a length; `--detect-report`). The
  best reads the bytes as the true encoding does in 175 of 184 at 20 bytes and 178 of 184 at 100
  bytes and more. The misses are Latin pages that read a text alike but for a letter or two
  (Windows-1257, 1254, 1250, ISO-8859-9 and 13 taken for Windows-1252; ISO-8859-3 for 8859-2) and,
  at 20 bytes, EUC-KR for GBK and EUC-JP for EUC-KR. The exact encoding is the best less often (96
  to 107 of 184), as a subset reads the same text (GBK for gb18030, Windows-1252 for ISO-8859-1):
  the hover names them. The hover claims no more than that.
- **Vectors:** `detect/vectors/made.json` (30 cases, `detect-vectors.py`): BOMs, UTF-16 and UTF-32
  without one, ASCII only, ISO-2022-JP, a sample of each script in its pages, ties, weak bests,
  nothing clean; `tests/detect_tests.cpp` the corpus's samples.

### Decode text's *Detect*

Decode text's *Encoding* takes *Detect* (`values: ["detect"]`; version 2, `paramsVersion` 1: the
stored ids mean what they meant). It holds the first 64 KiB (or the whole input, when shorter),
takes Detect encoding's best, and decodes with it, the BOM and the invalid bytes as for a set
encoding. The page shows which on the strip (UI.md) from a hidden Detect encoding of its own on the
same input (`graph-glue.ts`: `<id>~detect`, and `<id>~detectJson`, Format JSON on its
Candidates), never sent as nodes of the document. An `encoding` parameter's `values` are the
choices it takes besides the table's ids (Fix mojibake's *Wrong encoding*: `auto`).

### The proofs

- **Fuzz:** `text` gets the CJK decoders and windows-874 (the same text and error units in random
  pieces as whole, ISO-2022-JP's state across them; encoding stable after one round,
  encode(decode(encode(t))) = encode(t)) and Fix mojibake (on text with characters dropped,
  what a step leaves is the input's own, in order, its places are the runs it left, and the step in
  tiny pieces gives what it gives whole); `regex` gets bytes input (Ignore case's
  ASCII folding never makes a pattern RE2 refuses; an ASCII pattern on ASCII finds the same matches
  on bytes as on text). 60 s each, no finding.
- **The lifting rule:** Detect encoding and Fix mojibake's vectors as lists of three.
- **Speed:** `--bench-text <out.json>` in the runner (`tests/text_bench.cpp`), never in CI.
- **The wasm:** 4,011,114 bytes (1,455,555 gzipped), +121.5 KB gzipped: the CJK
  indexes and codecs +79.9 KB, regex on bytes +5.3 KB, Fix mojibake and Detect encoding with their
  lists +36.3 KB. Its compile time 7.1 to 7.5 ms. With Fix mojibake's stretches and steps: 4,022,969
  bytes (1,461,882 gzipped, +6.3 KB).

### Ignore case on the comparing ops

Every comparison of the Check monitor can ignore case, by the rule of what's compared:

| Op | Parameter | Folding |
| --- | --- | --- |
| Compare text (`text.compare.compare`, version 2) | *Ignore case* (off) | Unicode's simple case folding (`unicode::fold`, CaseFolding.txt's C and S rows), every script, no locale: the one Contains text and the regex ops use. =, ≠ and the orders (<, ≤, >, ≥) compare the folded code points |
| Equal (`bytes.test.equal`, version 2) | *Ignore ASCII case* (off) | A–Z and a–z only: bytes aren't text. *Same for* is where they first differ once folded |
| Contains bytes (`bytes.test.contains`, version 2) | *Ignore ASCII case* (off) | the same, anywhere, at the start or at the end |

- **Off is the path of before:** the same loops, and no parameter is added to a graph when it's
  off (the page sends `ignoreCase` only when it's on), so the cache keys of a Check without it
  don't change beyond the ops' versions.
- **Compare text on:** a fold can change a character's UTF-8 length (the Kelvin sign, 3 bytes,
  folds to k, 1 byte), so the two texts are read side by side at their own byte positions, each
  through a 64 KiB buffer that keeps a whole sequence ahead across the chunks' edges. ASCII runs
  are compared 8 bytes at a time, folded in a register; two-byte sequences (Latin, Greek, Cyrillic,
  Armenian, Hebrew…) fold through a 2,048-entry table made once; equal bytes past ASCII skip 16 at
  a time, backing up to a sequence's start. A byte that isn't UTF-8 compares as itself, after
  every code point.
- **Equal on:** 64-byte blocks compared with memcmp, a differing block folded byte by byte, so
  equal bytes cost what they did.
- **Contains bytes on:** the same Knuth-Morris-Pratt over folded bytes; the memchr skip looks for
  the pattern's first byte in both cases when it's a letter.
- **Full folding isn't used** (where ß matches SS): CaseFolding.txt's F rows map one character to
  up to three, 105 of them (81 Greek, 79 of those polytonic Greek Extended with their iota
  subscripts; 17 Latin: ß, ẞ, İ, ŉ, ǰ, ẖ … and the seven ligatures ﬀ to ﬆ; 6 Armenian, և and
  ﬓ to ﬗ). It would change only texts holding one of those, and would need a queue of pending
  code points on each side. The simple folding is the one rule for every op.
- **Vectors:** `check-oracle.py`, its expected values from `text-oracle.py`'s FOLD (the simple
  folding read from the UCD, the oracle of Contains text's Ignore case) for Compare text, and
  `bytes.lower()` (A–Z only) for the bytes ops: Greek, Cyrillic, Armenian, Deseret, the Kelvin
  sign at a 64 KiB block's edge and across the 1 MiB chunk, ß and ẞ, @ [ ` { (not letters), 3 MiB
  of the generated `words`.
- **Speed** (`--bench-check <out.json> [--bench-mib <n>]` in the runner, `tests/check_bench.cpp`,
  1 GiB each way, a 64 MiB round shared 16 times): with *Ignore case* off, Equal and Compare text
  run at memcmp's speed.

## Hashes, checksums, HMAC and the KDFs

`bitsmixer-nodes.md` section 6's rows 26 to 34 and 41 to 43: 14 ops in two categories, `hash` and
`kdf`. Their shared pieces are header-only, in `src-shared/cpp/bineye/hash/` (`digest.h`,
`blake2.h`), for the ops that link OpenSSL.

### The hashes (`hash.*.digest`, `hash.blake2.*`)

| Op | Id | Algorithm | Parameters |
| --- | --- | --- | --- |
| MD5 | `hash.md5.digest` | RFC 1321, OpenSSL's | none; 16 bytes |
| SHA-1 | `hash.sha1.digest` | FIPS 180-4, OpenSSL's | none; 20 bytes |
| SHA-2 | `hash.sha2.digest` | FIPS 180-4, OpenSSL's | *Variant*: SHA-224, SHA-256 (the default), SHA-384, SHA-512, SHA-512/224, SHA-512/256 (their own initial values, section 5.3.6) |
| SHA-3 | `hash.sha3.digest` | FIPS 202, OpenSSL's | *Variant*: SHA3-224, SHA3-256 (the default), SHA3-384, SHA3-512 |
| SHAKE | `hash.shake.digest` | FIPS 202's XOFs, OpenSSL's | *Variant* SHAKE128 or SHAKE256; *Length* 1 B to 1 MiB (32 by default) |
| BLAKE2b, BLAKE2s | `hash.blake2.blake2b`, `.blake2s` | RFC 7693: OpenSSL's BLAKE2B-512 / BLAKE2S-256 digest with its `size` set; with a key, its BLAKE2BMAC / BLAKE2SMAC | *Length* 1 to 64 (32); *Key* up to 64 (32) bytes; *Salt* and *Personalisation* up to 16 (8) bytes, zero-padded, advanced |
| BLAKE3 | `hash.blake3.digest` | the `blake3` library (1.8.7) the engine links for its keys | *Mode*: hash, keyed hash (a 32-byte *Key*), derive key (a *Context* string); *Length* 1 B to 1 MiB (32) |

- **In:** `bytes`, a text as its UTF-8 bytes (the port's rule); a list per item (the lifting rule).
  **Out:** the digest as `bytes`.
- **Streaming:** each op takes its input in pieces of any size (`StreamingOp`), so a 10 GB value is
  hashed in the evaluator's slices and a cancel lands between them ("Slices"); the digest is
  written when the input ends. The runner's chunk checks and the `hash` fuzz target hold the
  output to the same whatever the cut.
- **BLAKE2's salt and personalisation** are its parameter block's, which OpenSSL takes only in its
  BLAKE2 MAC (`salt`, `custom`): with no key they're refused (`needsKey`), never dropped. The
  length is in the parameter block too, so a shorter BLAKE2 digest isn't the start of a longer one;
  SHAKE's and BLAKE3's are (their XOFs).
- **Natively OpenSSL uses the CPU's instructions where it has them:** x86's SHA extensions
  (SHA-NI) for SHA-1 and SHA-256, ARMv8's for SHA-1, SHA-256 and SHA-512 on the M4. Measured on the
  Xeon w7-3465X: SHA-256 1,547 MB/s with them, 428 MB/s with them masked (`OPENSSL_ia32cap`).
  WebAssembly has none of them.

### HMAC (`hash.hmac.digest`)

RFC 2104 on MD5, SHA-1, a SHA-2 or a SHA-3 (*Hash*), with a *Key* of any length (a bytes port);
streaming. It's `hash/digest.h`'s `Hmac`, built on OpenSSL's digests rather than taken from its
EVP_MAC, because PBKDF2 runs it hundreds of thousands of times: the states after the inner and
outer padded key are kept and copied per message (two compressions a short message, as OpenSSL's
own PBKDF2 does). A key longer than the block is hashed first (RFC 2104 section 2); SHA-3's block is
its rate, as OpenSSL gives it (FIPS 202's HMAC). BLAKE2 and BLAKE3 aren't offered: their keyed
modes are MACs of their own.

### CMAC (`hash.cmac.digest`)

SP 800-38B on AES with its three key sizes, or on Triple DES with two or three keys; streaming, the
MAC one whole block. The trimmed OpenSSL has no CMAC ("vcpkg-ports/README.md"), so it's built on
OpenSSL's CBC, as HMAC is on its digests: the message but for its last block through CBC with a zero
IV, then the last block masked with one of the two subkeys. *Cipher* says the key's length, which
*Generate* follows; another one is refused. The vectors: `protocol-oracle.py` ("The checks").

### The checksums (`hash.crc.checksum`, `hash.adler32.checksum`, `hash.simple.checksum`)

- **CRC** is the CRC RevEng catalogue's model (Williams's "A Painless Guide to CRC Error
  Detection Algorithms", section 15): *width* 1 to 64, *poly*, *init*, *refin*, *refout*, *xorout*,
  own code. A *Preset* is one of the catalogue's: CRC-32/ISO-HDLC (the default: zlib, PNG,
  Ethernet), CRC-32/ISCSI (CRC-32C), CRC-32/BZIP2, CRC-32/MPEG-2, CRC-32/JAMCRC, CRC-24/OPENPGP,
  CRC-16/ARC, CRC-16/IBM-3740, CRC-16/XMODEM, CRC-16/MODBUS, CRC-16/KERMIT, CRC-16/USB, CRC-8/SMBUS,
  CRC-8/MAXIM-DOW, CRC-64/XZ, CRC-64/ECMA-182; or *Custom*, its poly, init and xorout as bytes,
  most significant first, refused when wider than the width (`tooWide`, never cut).
  - **The register is 64 bits wide** whatever the width: with reflected input the CRC sits in its
    low bits, reflected, and the table is indexed by the low byte; otherwise in its top bits, and
    the table by the top byte. So one loop serves every width.
  - **Slice-by-8** (Kounavis and Berry): eight tables of 256, made for the run's model when it
    begins; eight bytes a step, the rest a byte at a time. No CPU CRC instructions (SSE 4.2's
    `crc32` would serve CRC-32C alone): 1.4 GB/s natively for every model.
- **Adler-32** (RFC 1950 section 8.2), own code: the two sums modulo 65521, taken once per 5552
  bytes (zlib's NMAX).
- **Checksum**, own code, one op with a *Kind*: the sum of the bytes in 8, 16 or 32 bits, as it is or
  as its one's or two's complement; their XOR; RFC 1071's Internet checksum; Fletcher-16, -32 and -64.
  - Fletcher's sums are modulo 2^k − 1 for words of k bits and are given reduced (0, never all
    ones). The words of Fletcher-32 and -64 are read little- or big-endian, and a last word that is
    too short is filled with zero bytes.
  - One's complement has two zeros: the Internet checksum of bytes that are all zero is `FFFF`, and
    one whose words add up to `FFFF` is `0000`.
- **Luhn** (`hash.luhn.check-digit`, ISO/IEC 7812-1), own code: a text of digits, with spaces and
  hyphens anywhere, streaming. *Valid* reads the last digit as the check digit; *Digit to add* is the
  one for a number that has none yet, with no chosen width. Any other character, and a byte that isn't
  UTF-8, is refused with its place, a character that can't be seen by its name (`text/char_name.h`,
  BCD encode's too).
- Checksum's and Luhn's vectors: `protocol-oracle.py` ("The checks").
- **Out** is a chosen unsigned integer. CRC uses the smallest supported number width that holds
  its register (8, 16, 32 or 64 bits), so CRC-24 uses 32 bits. Adler-32 uses 32 bits, and Checksum
  what its kind has. The numeric value compares in a Check and can be written with Write number.

### The KDFs (`kdf.*`)

| Op | Id | Standard | In, parameters |
| --- | --- | --- | --- |
| PBKDF2 | `kdf.pbkdf2.derive` | RFC 8018 section 5.2 with HMAC | the password in; *Salt* (a port), *Iterations* 1 to 2³² − 1 (600,000 by default), *Hash* (HMAC's), *Length* 1 B to 1 MiB (32) |
| scrypt | `kdf.scrypt.derive` | RFC 7914 | the password in; *Salt*, *N* (16,384), *r* (8), *p* (1), *Length* (64) |
| Argon2 | `kdf.argon2.derive` | RFC 9106, version 1.3 | the password in; *Variant* (Argon2id, the default, Argon2i, Argon2d), *Salt*, *Memory* in KiB (65,536), *Passes* (3), *Lanes* (4), *Length* 4 B to 1 MiB (32), *Secret* and *Associated data* (ports); out the key and *Encoded*, the text password stores keep |
| Argon2 verify | `kdf.argon2.verify` | the same, and version 1.0 | the password and the stored text in; *Secret*, *Associated data*; out *Valid* and *Settings* (a record) |
| HKDF | `kdf.hkdf.derive` | RFC 5869 with HMAC | the key material in (for Expand only, the pseudorandom key); *Mode* (extract and expand, the default; extract only; expand only), *Hash*, *Salt*, *Info* (ports), *Length* |

- **In steps** (`WholeOp::step`): OpenSSL's PBKDF2, scrypt, HKDF and Argon2 each run in one call, with
  no place for a cancel or a step, so the KDFs are written here on OpenSSL's digests (`hash/digest.h`'s
  `Pbkdf2`, `Hmac`; scrypt's Salsa20/8 and BlockMix in `hash/scrypt.h`; Argon2 in `hash/argon2.h`).
  - PBKDF2 runs about its step's budget of iterations a step (an iteration hashes two blocks: 2,048
    a step on the web), keeping its place in the block under way; its progress is the iterations
    done of all (blocks × iterations). 10⁸ iterations show their progress and cancel within a step.
  - scrypt runs about its budget's BlockMix calls a step (each 128 × r bytes of Salsa20/8): ROMix's
    N filling V, then N reading it back, for each of B's p blocks; its progress the calls done of
    2 × N × p. Its two PBKDF2-HMAC-SHA256 calls have one iteration each.
  - Argon2 fills about its budget's blocks of 1 KiB a step, the lanes one after another: within a
    slice no lane reads what another writes in it, so threads would change the time only. Its
    progress is the blocks done of the memory × the passes.
  - HKDF is at most 255 HMACs of short messages: one step.
- **Integers** are wired-able ("Wired integer parameters"): a float or a value out of range is the
  node's error naming the parameter, never rounded or clamped.
- **Limits, said in errors, never clamped:**
  - **scrypt's memory**, V's 128 × N × r bytes, against the run's memory budget (the store's,
    256 MiB by default), checked before anything runs: "scrypt needs 2 GiB of memory (128 × N ×
    r), more than the run's memory budget of 256 MiB" (`memory`, a limit error). V is the op's own,
    outside the store. RFC 7914's fourth case (N = 2²⁰, r = 8: 1 GiB) is refused under the default
    budget, as a vector says.
  - **Argon2's memory** the same way (`memory`), and at least 8 KiB a lane, as RFC 9106 has it
    (`memoryLow`). Its salt may be any length, where OpenSSL refuses one under 8 bytes.
  - **RFC 7914's own:** N a power of two over 1 (`notPowerOfTwo`), r × p < 2³⁰ (`rp`), N <
    2^(128 × r / 8) (`nr`: with r = 1, N up to 2¹⁵).
  - **HKDF's** 255 × the hash's size (`tooLong`, naming both); Expand only from a pseudorandom key
    shorter than the hash (`shortPrk`, RFC 5869 section 2.3's "at least HashLen octets").
  - **PBKDF2's** iterations up to 2³² − 1 and the lengths up to 1 MiB are the parameters' ranges
    (RFC 8018 allows longer keys; a key past 1 MiB isn't a key).
- **Out:** the key as `bytes`.
- **Argon2's text** is `$argon2id$v=19$m=65536,t=3,p=4$<salt>$<tag>`, the salt and the tag in Base64
  without padding. It has neither the secret nor the associated data. Argon2 verify takes *m*, *t* and
  *p* in any order, `v=16` and a text without `v=` as version 1.0 (which overwrote its blocks in
  later passes instead of XORing them), and refuses any other part in words.
- **Argon2's vectors** are `argon2-oracle.py`'s: RFC 9106's three, and OpenSSL's command line
  (`openssl kdf`) for the rest; the few with a salt OpenSSL refuses are the script's own Argon2's,
  which first gives all the others.

### The vectors

`scripts/bitsmixer/hash-oracle.py` writes and checks them; `op-oracle.py` runs its oracles in its
whole run too. **The standards' first** (`--standards <dir>`, read from the standards' own files,
`src-shared/ops/SOURCES.md`): RFC 1321 A.5, RFC 6234 section 8.4's tests, NIST CAVP's SHA, SHA-3
and SHAKE byte vectors (the short messages at the block edges, the first long ones), RFC 7693's
examples, the BLAKE3 repository's `test_vectors.json`, RFC 2202 and RFC 4231, RFC 6070 and RFC 7914
sections 11 and 12, RFC 5869 Appendix A (each case whole, extract only and expand only), and each
CRC preset's `check` and `residue` from the RevEng catalogue (the residue: the CRC of "123456789"
followed by its CRC, which gives the residue XORed with xorout), and each preset typed as Custom.
**Then the oracles** (`--write`): CPython's own hash modules (`_md5`, `_sha1`, `_sha256`, `_sha512`,
`_sha3`, `_blake2`: not OpenSSL), `hashlib` for SHA-512/t and SHAKE, `hmac` on them,
`hashlib.pbkdf2_hmac` and `hashlib.scrypt`, `zlib.adler32`, and two written from their standards,
not the engine's code: HKDF from RFC 5869 section 2 and a CRC bit by bit from the catalogue's
model, both checked against their standards' cases first. **BLAKE3 has no standard-library
oracle:** its vectors are its repository's only.

- **Cases:** empty input; 1, 3, 55, 56, 63, 64, 65, 111, 112, 127, 128, 135, 136, 137 bytes;
  1,052,675 bytes (past 1 MiB, generated: only its digest is committed); every variant; keys of
  0 bytes, of the block and longer than it (HMAC hashes them); SHAKE's and BLAKE's lengths; Custom
  CRC widths 3, 5, 7, 12, 13, 31, 40, 64 and refin without refout; every error. The runner's 1-,
  7-byte and 4 KiB pieces and its uneven ropes run on each.
- **Counts:** 1,273 cases: the standards' 507 (BLAKE3's 120 among them), the made 717, 16 errors,
  and `wired.json`'s 33 for the lengths and the KDFs' integers (`wired-oracle.py`). The oracles
  check 1,104 (every case with an output but BLAKE3's).
- **Lists:** the lifting rule runs every one of the 14 ops' vectors as lists of three.
- **Fuzz:** the `hash` target (`tests/fuzz_hash.cpp`): a mode byte picks the op (every hash and
  variant, HMAC on every hash with a key cut from the input, every CRC preset and a Custom model
  from the parameter bytes, Adler-32, Checksum's kinds, CMAC's ciphers); the op runs whole and in random pieces of 1 to N bytes on
  the input cut at random places, and both must give the same output. 60 s: 49,247 runs, no
  finding; each of the 14 ops' own targets 60 s, no finding.
- **The `openssl` line** of the report lists every digest and MAC the ops fetch (SHA2-224 to
  SHA2-512/256, SHA3-224 to SHA3-512, SHAKE128 and SHAKE256, BLAKE2B-512, BLAKE2S-256, HMAC,
  BLAKE2BMAC, BLAKE2SMAC). **Nothing had to come back** into the trimmed OpenSSL: every one was
  kept.

### Speed

`--bench-hash <out.json> [--bench-mib <n>]` in the runner (`tests/hash_bench.cpp`), never in CI:
each op on 1 GiB (64 MiB of random bytes as a rope, repeated, so the time is the op's), PBKDF2 and
scrypt once each. MB/s; natively on the Xeon w7-3465X (Windows), WebAssembly in Node 26.

| Op | Native, Windows (Xeon w7-3465X) | Native, M4 Pro (macOS) | WebAssembly (Node 26, the Xeon) |
| --- | --- | --- | --- |
| MD5 | 696 MB/s | 992 MB/s | 519 MB/s |
| SHA-1 | 1,696 MB/s (SHA-NI) | 3,473 MB/s (ARMv8 SHA) | 531 MB/s |
| SHA-256 | 1,336 MB/s (SHA-NI) | 3,471 MB/s (ARMv8 SHA) | 254 MB/s |
| SHA-512 | 527 MB/s | 1,949 MB/s (ARMv8.2 SHA-512) | 467 MB/s |
| SHA3-256 | 321 MB/s | 1,108 MB/s (ARMv8.2 SHA-3) | 192 MB/s |
| BLAKE2b-512 | 608 MB/s | 1,683 MB/s | 835 MB/s |
| BLAKE3 | 4,820 MB/s (its AVX-512 code) | 2,594 MB/s (NEON) | 726 MB/s |
| HMAC-SHA-256 | 1,484 MB/s | 3,472 MB/s | 201 MB/s |
| CRC-32/ISO-HDLC | 1,434 MB/s | 2,379 MB/s | 969 MB/s |
| CRC-32C | 1,379 MB/s | 2,389 MB/s | 965 MB/s |
| Adler-32 | 1,246 MB/s | 3,851 MB/s | 2,127 MB/s |
| PBKDF2-SHA256, 600,000 iterations | 117 ms | 36 ms | 489 ms |
| scrypt, N = 2¹⁴, r = 8, p = 1 | 68 ms | 15 ms | 40 ms |

- **The CPU's instructions:** natively OpenSSL picks them at run time: SHA-NI for SHA-1 and
  SHA-256 on the Xeon (with them masked, SHA-256 falls from 1,547 to 428 MB/s), ARMv8's SHA-1,
  SHA-256, SHA-512 and SHA-3 instructions on the M4. The CRCs and Adler-32 are own code and use no
  CRC instruction anywhere (slice-by-8, plain loops). WebAssembly has none of these: there SHA-256
  is 0.19 of native on the Xeon.
- **Where WebAssembly is faster** (BLAKE2b, Adler-32, scrypt): the native Windows build is MSVC's,
  which doesn't vectorise those loops; Emscripten's clang does, with SIMD128 on. BLAKE2 has no
  assembly in OpenSSL on any platform.

### The WebAssembly growth

The worker's `.wasm` (gzip -9), measured with the parts left out in turn (`build-engine.mjs
--exclude`): before them 4,022,997 bytes (1,446,496 gzipped).

| Part | Its ops | Adds, gzipped |
| --- | --- | --- |
| 1, the hashes | MD5, SHA-1, SHA-2, SHA-3, SHAKE, BLAKE2b, BLAKE2s, BLAKE3 | 4.2 KB |
| 2, HMAC | HMAC | 1.2 KB |
| 3, the checksums | CRC, Adler-32 | 4.1 KB |
| 4, the KDFs | PBKDF2, scrypt, HKDF | 5.8 KB |
| all | | 4,103,342 bytes (1,462,170 gzipped): +15.3 KB |

Small, because OpenSSL is already linked with these algorithms (the trim keeps them) and BLAKE3 is
the engine's own key hash.

## AES, ChaCha20 and the AEADs

`bitsmixer-nodes.md` section 6's rows 35 and 36: five ops in the `cipher` category, on OpenSSL 3's
ciphers. Their shared piece is header-only, `src-shared/cpp/bineye/cipher/evp.h`: a cipher
context fetched by name from the trimmed OpenSSL (`AES-256-GCM`, `ChaCha20`), fed pieces of any
size, and CTR's counter step.

| Op | Id | What | Parameters |
| --- | --- | --- | --- |
| AES encrypt | `cipher.aes.encrypt` | FIPS 197 in SP 800-38A's ECB, CBC, CTR, CFB (CFB128), OFB, or SP 800-38D's GCM | *Mode* (CBC by default); *Key* 16, 24 or 32 bytes; *IV* (CBC, CTR, CFB, OFB: 16 bytes; CTR's first counter block); *Nonce* (GCM: 12 bytes by default, 1 to 128), *Associated data*, *Tag length* (12 to 16, 16 by default); *Padding* (ECB, CBC: PKCS #7 or None). Out: the ciphertext, and GCM's *Tag* |
| AES decrypt | `cipher.aes.decrypt` | the same, the other way | as encrypt, with GCM's *Tag* (12 to 16 bytes) a parameter in place of its length |
| ChaCha20 | `cipher.chacha20.crypt` | RFC 8439 section 2.4: encrypting and decrypting are the same | *Key* 32 bytes, *Nonce* 12 bytes, *Counter* 0 to 2³² − 1 (0 by default, wired-able) |
| ChaCha20-Poly1305 encrypt | `cipher.chacha20.poly1305-encrypt` | RFC 8439 section 2.8 | *Key*, *Nonce*, *Associated data*. Out: the ciphertext and the 16-byte *Tag* |
| ChaCha20-Poly1305 decrypt | `cipher.chacha20.poly1305-decrypt` | the same, the other way | *Key*, *Nonce*, *Tag* (16 bytes), *Associated data* |

- **Every key, IV, nonce, tag and associated data takes a wire** (a bytes port), as AES-CBC
  decrypt's key did; the key is bytes: a password goes through PBKDF2, scrypt or HKDF first. A key
  never reaches an error or a log (the errors name modes, lengths and offsets), and the ops clear
  their copy once the context has it.
- **Streaming** (`StreamingOp`), every mode: ECB and CBC are fed whole blocks, a partial one kept
  between pieces (and, decrypting with PKCS #7, the last block held back until the end); the stream
  modes give as many bytes as they take.
- **Seekable by the mode** (`seekableWhen`, below): AES encrypt in ECB and CTR, AES decrypt in ECB,
  CBC and CTR, and ChaCha20 (by its 64-byte blocks: block k's keystream is the block function at
  Counter + k). CTR's counter block for block k is the IV plus k as a 128-bit big-endian number,
  modulo 2¹²⁸ (SP 800-38A appendix B.1, as OpenSSL counts); CBC decrypt's IV is the ciphertext block
  before. CBC encrypt, CFB, OFB and GCM chain from the start: a window there needs its prefix.
- **Lengths and errors, in words, never clamped:** ECB and CBC take whole 16-byte blocks (decrypt
  always, encrypt with *None*): `notBlocks` names the mode, the size and the bytes past the last
  block. PKCS #7 that isn't valid is `badPadding`, naming the last block's offset; an empty input
  with PKCS #7 too (offset 0). ChaCha20's counter never wraps (RFC 8439 leaves no room for it, and
  OpenSSL would carry into the nonce): from Counter c there are (2³² − c) × 64 bytes of keystream,
  and a longer input is refused before any byte past them is written (`counterOverflow`, its
  limit named). ChaCha20-Poly1305 encrypts at most (2³² − 1) × 64 bytes under one nonce
  (`tooLong`). The keys', IVs', nonces' and tags' lengths are the specs' constraints.
- **A hidden parameter's length isn't checked** (`ParamSet::validate`): GCM's tag is
  empty by default and hidden in CBC mode; only the shown parameters' lengths are checked, as only
  they count in the cache key.
- **Not here:** XChaCha20 (OpenSSL has none); OpenSSL's `enc` key from a password (`Salted__`,
  EVP_BytesToKey: parity's "Derive EVP key", later); CFB1 and CFB8; CCM.

### The AEAD rule (`holdOutput`)

**A decryption that checks a tag shows nothing before the tag is checked.** GCM decrypt and
ChaCha20-Poly1305 decrypt write their plaintext as they decrypt it, as any streaming op does, but
their spec says `holdOutput` (always for ChaCha20-Poly1305; with `{ "param": "mode", "in":
["gcm"] }` for AES decrypt), and the evaluator then:

- **holds the run's bytes** (`Run::held`, `heldBack`): what the op's sinks seal goes to the run's
  held rope, not to `produced`, so no window, no preview, no reader and no fused stage sees a byte;
- **runs it to its end:** its wants are never met before (`wantsMet`), as a whole op's aren't once
  it begins, so a preview of 64 bytes runs the whole input;
- **publishes it whole when the run ends** (`finishRun`): the op's `end()` has called OpenSSL's
  final, which compares the tag; a wrong tag throws `badTag` there, the run fails, and the held
  bytes are dropped unseen (`failRun`);
- **never fuses a stage after it** (`fusable`): the next node reads its finished value;
- **fails it at a limit** instead of cutting it: a cut keeps a prefix, and this prefix wasn't checked.

This takes one pass, not two: the plaintext is in the store (spilling past the budget, as any value)
while the tag is checked, and it's released at once. **What it costs on a large input:** the first
bytes come only after all of it is read, so a 1 GiB GCM decryption's preview waits the whole run
(about 0.2 s natively on the M4, 1.4 s on the 2011 i7, longer in WebAssembly; the speed table
below), with its progress on the ring; the encryption streams as before. GCM decrypt isn't
seekable.

`graphs/aead-hold.json` holds it to that: 3 MiB encrypted by AES-128-GCM and ChaCha20-Poly1305
(Node's values) and decrypted with the tag wired from the encryption: a 64-byte preview comes with
the run done; other associated data or another nonce gives the error and no bytes, and the hash
that reads it stops at it; a CTR window at 32 MiB of 64 MiB is computed alone.

### `seekableWhen`, and a multi-output op's sizes

- **`seekableWhen: { param, in }`**: a seekable op seeks only while an enum parameter has
  one of these values (`OpSpec::seekableFor`, the evaluator's `trySeek`, the runner's seek check).
  The values are kept as a mask of their indexes (`seekMask`, `holdMask`): plain integers, because
  the generated table builds every op's spec, and two `std::vector<std::string>` members added
  their construction and unwinding to every op there, 15 KB gzipped of the web worker.
- **`outputSize` is the first output's** (`staticSize`): the size known before a run was
  taken for any port, so ChaCha20-Poly1305 encrypt's 16-byte *Tag* was its input's size, and a
  wire from it into a decrypt's *Tag* was refused by the 16-byte constraint before anything ran.

### The vectors

`scripts/bitsmixer/cipher-oracle.py`. **The oracle is its own:** Python's standard library has no
AES, ChaCha20 or Poly1305, so it has AES from FIPS 197 (the S-box from section 5.1.1's inverse and
affine map, the key expansion, the equivalent inverse cipher), SP 800-38A's modes, GCM from SP
800-38D (GHASH, GCTR, J0 for any IV length), and ChaCha20, Poly1305 and the AEAD from RFC 8439
sections 2.3 to 2.8; each checked first against its standard's vectors. **The standards' cases**
(`--standards <dir>`, the files read as data, `src-shared/ops/SOURCES.md`): FIPS 197 (2001)
appendix C, SP 800-38A appendix F (each mode and key size, encrypt and decrypt), CAVP's AESAVS KAT
and MMT files (ECB, CBC, CFB128, OFB), CAVP's GCM files (gcmEncryptExtIV and gcmDecrypt, their
FAIL cases among them), RFC 8439's 2.4.2, 2.8.2, A.1, A.2 and A.5. **The made cases** (`--write`):
empty input under each mode's rule; 1, 15, 16, 17, 31, 32, 33 bytes; past 1 MiB (generated: only
its SHA-256 is committed); every key size; PKCS #7's edges and bad paddings; CTR's counter wrapping
at 2¹²⁸; GCM nonces of 1, 12, 16, 60 and 128 bytes, AADs of 0 to 70 bytes, tags of 12, 13 and 16
bytes; wrong tags (a flipped ciphertext byte, a flipped tag byte, other associated data, another
tag cut to 12 bytes); ChaCha20's counters 0, 1, 7 and its last block, and past it; every error.

| Op | Standards' cases | Made | Errors among them |
| --- | --- | --- | --- |
| AES encrypt | 571 (FIPS 197 3, SP 800-38A 15, AESAVS 424, GCM 129) | 224 | 14 |
| AES decrypt | 700 (3, 15, 424, GCM 258) | 247 | 160 (GCM's 129 FAIL among them) |
| ChaCha20 | 9 | 51 | 5 |
| ChaCha20-Poly1305 encrypt | 2 | 35 | 3 |
| ChaCha20-Poly1305 decrypt | 2 | 40 | 9 |

- **1,881 cases**, every one computed again by the oracle (`cipher-oracle.py`: 0 different); the
  oracle also decides the errors (the ops' own and the engine's length refusals).
  `op-oracle.py` doesn't run it (its cases' second outputs, the tags, are this script's).
- **Round trips** (`roundtrips.json`): AES encrypt there and AES decrypt back in ECB and CBC with
  PKCS #7, CTR, CFB and OFB, and ChaCha20 twice, on sizes from 0 to past 4 MiB.
- **Lists:** the lifting rule runs the five ops' vectors as lists of three.
- **Nothing committed past 1 MB:** the largest file is AES decrypt's `made.json`, 138 KB; the CAVP
  subsets are 205 KB (AESAVS) and 290 KB (GCM, both ops).
- **Fuzz:** the target `cipher` (`tests/fuzz_cipher.cpp`, `bm-fuzz-cipher`): a mode byte picks a
  round trip (AES encrypt in each mode, each key size, PKCS #7 or none; ChaCha20; ChaCha20-Poly1305):
  the encryption whole and in pieces of 1 to N bytes on a rope cut at places, the same both ways,
  then the decryption with the encryption's tag, whole and in pieces, the input again; or hostile
  bytes into AES decrypt (each mode; a GCM tag from the bytes must be refused), ChaCha20-Poly1305
  decrypt, ML-KEM decapsulate (keys and ciphertexts cut from the bytes; a real key and a hostile
  ciphertext gives a secret), ML-DSA and SLH-DSA verify (a forged signature never verifies) and
  X25519 key agreement ("SLH-DSA and X25519"). It runs with
  every op when the core changes, and alone when its harness, `cipher/` or these ops change.

## ML-KEM and ML-DSA

FIPS 203 and FIPS 204, OpenSSL 3.6.5's, in a new category `pq` ("Post-quantum"). Their shared
piece is `src-shared/cpp/bineye/cipher/pq.h`: the sets' sizes, an OpenSSL key from its raw
encoding and read back as it, and ML-DSA's μ.

| Op | Id | What | In, parameters | Out |
| --- | --- | --- | --- | --- |
| ML-KEM key generation | `pq.mlkem.keygen` | ML-KEM.KeyGen_internal(d, z) | *Set* (ML-KEM-512, -768 by default, -1024); *Seed* 64 bytes (d ‖ z) | the encapsulation key, the decapsulation key |
| ML-KEM encapsulate | `pq.mlkem.encapsulate` | ML-KEM.Encaps_internal(ek, m) | the encapsulation key; *Set*; *Randomness* m, 32 bytes | the ciphertext, the 32-byte shared secret |
| ML-KEM decapsulate | `pq.mlkem.decapsulate` | ML-KEM.Decaps(dk, c), implicit rejection | the decapsulation key, the ciphertext; *Set* | the shared secret |
| ML-DSA key generation | `pq.mldsa.keygen` | ML-DSA.KeyGen_internal(ξ) | *Set* (ML-DSA-44, -65 by default, -87); *Seed* ξ, 32 bytes | the public key, the private key |
| ML-DSA sign | `pq.mldsa.sign` | pure ML-DSA.Sign with a context | the message (streaming), the private key; *Set*, *Context* (0 to 255 bytes), *Randomness* (Deterministic or Hedged), *Rnd* (32 bytes, Hedged) | the signature |
| ML-DSA verify | `pq.mldsa.verify` | pure ML-DSA.Verify | the message (streaming), the public key, the signature; *Set*, *Context* | *Valid* (a bool), *Reason* (text, empty when true) |

- **Deterministic by design:** the ops are cached by their inputs, so every random value is an
  input: the seeds (OpenSSL's `seed` parameter of its key generation, which runs the standards'
  KeyGen_internal), ML-KEM's m (OpenSSL's `ikme` of `EVP_PKEY_encapsulate_init`), ML-DSA's rnd (32
  zero bytes, OpenSSL's `deterministic`, or the given 32, its `test-entropy`). Nothing is drawn in
  an op; the page says "Wire Random bytes here" (UI.md).
- **The keys are FIPS 203's and 204's raw encodings** (OpenSSL's `pub` and `priv` octet strings).
  Their lengths are checked against the set first, in words ("An ML-KEM-768 encapsulation key is
  1,184 bytes; this is 1,183": `ekLength`, `dkLength`, `ctLength`, `pkLength`, `skLength`); then
  OpenSSL's import runs FIPS 203's input checks (an encapsulation key's coefficients reduced mod q;
  a decapsulation key's hash of its encapsulation key): `badKey`.
- **Implicit rejection:** a wrong ciphertext of the right length gives a pseudo-random secret, not
  an error (FIPS 203 section 6.3); the op's hover says so.
- **ML-DSA streams the message:** μ = H(tr ‖ 0 ‖ |ctx| ‖ ctx ‖ M, 64) (FIPS 204 algorithms 2 and 3
  with algorithm 7's line 6) is SHAKE256 fed in the message's pieces, tr the private key's bytes 64
  to 127 (sign) or H(pk, 64) (verify); OpenSSL then signs or verifies μ itself (its `mu`
  parameter, the standard's external-μ form). So a 10 GB file is signed in the evaluator's slices.
- **Verify answers false, with words, for a signature that doesn't verify:** of another length
  ("The signature is 3,308 bytes; an ML-DSA-65 signature is 3,309"), or not the key's for this
  message and context. A public key of another length is the node's error.
- **Pure ML-DSA only:** HashML-DSA (the pre-hash variant) isn't here.

**The vectors are ACVP's only** (`scripts/bitsmixer/pq-vectors.py --acvp <dir>`, NIST's
ACVP-Server JSON read as data): ML-KEM keyGen (12), encapsulation (12), decapsulation (15, its
modified ciphertexts among them); ML-DSA keyGen (9), sigGen (18: the external interface's pure
groups, deterministic and hedged, with contexts), sigVer (15: valid and modified). There's no
oracle: neither is in Python's standard library, and both are too large to write again for this
(as BLAKE3's vectors are its repository's). **The errors** (`--write`, `made.json`, 17 cases):
each length refusal, the two FIPS 203 key checks, a hedged signature with no rnd, a 256-byte
context, a short signature (false and its reason), another context (false), a key as another
set's.

### Read PQ key (`pq.key.read`)

`src-shared/ops/pq/key-read`: `bytes` → `record` (format 8, `fields`), native and WebAssembly,
pure. The first user of the format descriptions, and the smallest: a key's parts have no names in
its bytes, so it reads them as a description says.

- **Kind** (an enum): ML-KEM encapsulation key, decapsulation key or ciphertext; ML-DSA public
  key, private key or signature. One is needed because the sizes repeat across kinds: an
  ML-KEM-1024 encapsulation key and an ML-KEM-1024 ciphertext are both 1,568 bytes.
- **The parameter set is found from the size.** A size that's none of the kind's three is refused
  in words before the description runs: "An ML-KEM encapsulation key is 800, 1,184 or 1,568 bytes
  (ML-KEM-512, -768 or -1024); this is 1,183" (`ekSize`, `dkSize`, `ctSize`, `pkSize`, `skSize`,
  `sigSize`). A size another kind has names that kind and its set (`ekSizeFits` … `sigSizeFits`, the
  value `fits`): "…; this is 2,400 bytes, the size of an ML-KEM-768 decapsulation key". Only 1,568
  bytes repeats, so it names both: "an ML-KEM-1024 encapsulation key or an ML-KEM-1024
  ciphertext". `made.json` reads each of the 18 sizes as a kind it isn't.
- **Six descriptions** (`src-shared/formats/ml-kem-ek.bmf`, `ml-kem-dk`, `ml-kem-ct`, `ml-dsa-pk`,
  `ml-dsa-sk`, `ml-dsa-sig`), each citing its algorithm in FIPS 203 or 204. The names are the
  standards', spelled in ASCII; the op's texts give the Greek:

| Kind | Parts |
| --- | --- |
| ML-KEM encapsulation key (FIPS 203 Algorithm 13) | `t_hat` (t̂, encoded), `rho` (ρ) |
| ML-KEM decapsulation key (Algorithm 16) | `dk_PKE` (ŝ, encoded), `ek`, `h_ek` (H(ek)), `z` |
| ML-KEM ciphertext (Algorithm 14) | `c1` (c₁, the compressed u), `c2` (c₂, the compressed v) |
| ML-DSA public key (FIPS 204 Algorithm 22) | `rho` (ρ), `t1` |
| ML-DSA private key (Algorithm 24) | `rho` (ρ), `K`, `tr`, `s1`, `s2`, `t0` |
| ML-DSA signature (Algorithm 26) | `c_tilde` (c̃), `z`, `h` |

  Each has computed rows too: `k`, `parameter_set` (512, 768, 1024; 44, 65, 87) and its own
  (ML-KEM's `du` and `dv`, ML-DSA's `l`, `eta_bits`, `omega`, `z_bits`), shown as computed.
- **Its cache key** holds the six descriptions' versions (`formats` in `op.json`; "The cache and its
  key").
- **A parser, not a slice:** its output isn't `ownBytes`, so a Hex view of it is the record's, and
  a row's click marks the part's bytes in a Hex view of the key (UI.md, "Highlighting").

**The vectors** (`vectors/acvp.json`, 18 cases; `vectors/made.json`, 15) are written by
`scripts/bitsmixer/pq-key-oracle.py`, our own reading of FIPS 203's and 204's tables in Python's
standard library (`python -I -B`), never the engine's:

- `acvp.json`: the first key pair of each set from the ACVP keyGen files that `pq/mlkem-keygen`'s
  and `pq/mldsa-keygen`'s vectors read, and ciphertexts and signatures from the encapsulation and
  sigGen files, each with its expected tree (every part's offset and length, the computed rows);
- `made.json`: each kind a byte short and a byte long, an empty input, an ML-KEM-768
  encapsulation key read as a decapsulation key (refused), and an ML-KEM-1024 encapsulation key read
  as a ciphertext (the same size: it reads, as the kind says);
- **the facts** it checks beside the sizes: in a decapsulation key, `h_ek` is SHA3-256 of `ek`
  and `ek` is the pair's encapsulation key; in an ML-DSA private key, `tr` is SHAKE256 of the public
  key (64 bytes) and `rho` is the public key's.

`--check` (the default) checks the committed vectors against the oracle, as JSON (the formatter
may lay them out again); `--write` writes them;
`--engine <build> --scratch <dir> [--count n]` makes keys with BinEye's own ops: random seeds
through ML-KEM and ML-DSA key generation, their keys through encapsulation and signing, run by the
build's test runner; then it checks the facts, and runs `pq.key.read` over every key, ciphertext
and signature with the oracle's expected trees.

### Speed

`--bench-cipher <out.json> [--bench-mib <n>]` in the runner (`tests/cipher_bench.cpp`), never in
CI: each cipher on 1 GiB in rounds of 128 MiB (64 MiB of random bytes as a rope, twice, each
round's output dropped: a cipher's output is its input's size, and the web worker's memory is 512
MiB); GCM's and ChaCha20-Poly1305's decryption of random bytes (the pass and the tag's check, the
tag refused at the end); ML-KEM-768's and ML-DSA-65's operations, each run 2,000 or 500 times.

Measured on 2026-11-24: Windows on the Xeon w7-3465X, the same binary with
`OPENSSL_ia32cap=~0x200000200000000` (AES-NI and the carry-less multiply masked; ChaCha20 is slower
there too, which this table records without a reason found), the M4 Pro (ARMv8's AES and PMULL), the
2011 i7 on Ubuntu (AES-NI, no AVX2), and the WebAssembly runner in Node 26 on the Xeon (OpenSSL's C,
no assembly).

| Case | Xeon | Xeon, AES-NI masked | M4 | 2011 i7 | WebAssembly |
| --- | ---: | ---: | ---: | ---: | ---: |
| AES-128-ECB encrypt | 2,698 MB/s | 321 MB/s | 8,862 MB/s | 1,268 MB/s | 198 MB/s |
| AES-128-CBC encrypt | 1,150 MB/s | 285 MB/s | 2,635 MB/s | 480 MB/s | 197 MB/s |
| AES-128-CBC decrypt | 2,655 MB/s | 406 MB/s | 8,551 MB/s | 1,314 MB/s | 195 MB/s |
| AES-128-CTR | 2,572 MB/s | 454 MB/s | 8,558 MB/s | 1,303 MB/s | 176 MB/s |
| AES-128-GCM encrypt | 2,476 MB/s | 436 MB/s | 6,617 MB/s | 748 MB/s | 100 MB/s |
| AES-128-GCM decrypt (tag checked) | 2,335 MB/s | 426 MB/s | 6,570 MB/s | 756 MB/s | 99 MB/s |
| AES-256-ECB encrypt | 2,337 MB/s | 219 MB/s | 7,944 MB/s | 1,139 MB/s | 147 MB/s |
| AES-256-CBC encrypt | 875 MB/s | 207 MB/s | 2,012 MB/s | 370 MB/s | 147 MB/s |
| AES-256-CTR | 2,378 MB/s | 342 MB/s | 7,366 MB/s | 1,153 MB/s | 130 MB/s |
| AES-256-GCM decrypt (tag checked) | 2,325 MB/s | 321 MB/s | 6,001 MB/s | 701 MB/s | 84 MB/s |
| ChaCha20 | 2,082 MB/s | 980 MB/s | 2,631 MB/s | 788 MB/s | 453 MB/s |
| ChaCha20-Poly1305 encrypt | 1,487 MB/s | 786 MB/s | 2,006 MB/s | 600 MB/s | 321 MB/s |
| ChaCha20-Poly1305 decrypt (tag checked) | 1,499 MB/s | 772 MB/s | 1,994 MB/s | 604 MB/s | 321 MB/s |
| ML-KEM-768 key generation | 84 µs | 84 µs | 17 µs | 85 µs | 83 µs |
| ML-KEM-768 encapsulate | 95 µs | 98 µs | 21 µs | 94 µs | 90 µs |
| ML-KEM-768 decapsulate | 287 µs | 252 µs | 44 µs | 188 µs | 244 µs |
| ML-DSA-65 key generation | 229 µs | 244 µs | 77 µs | 319 µs | 324 µs |
| ML-DSA-65 sign (1 KiB, deterministic) | 781 µs | 840 µs | 260 µs | 1,057 µs | 978 µs |
| ML-DSA-65 verify (1 KiB) | 241 µs | 227 µs | 81 µs | 346 µs | 340 µs |

CBC's encryption is a chain (each block waits for the one before), so it runs at a third of the
other modes where those are parallel; its decryption isn't. ML-KEM and ML-DSA are OpenSSL's C on
every target, so WebAssembly is as fast as native there.

### The WebAssembly growth

The worker's `.wasm` (gzip -9), measured by builds: the whole tree, its parts left out in turn
(`build-engine.mjs --exclude`), and OpenSSL built without a part (the overlay's block changed in a
copy of the tree). Before them (`9b08b1ae`): 4,012,311 bytes, 1,423,568 gzipped.

| Part | Its share, gzipped |
| --- | --- |
| SLH-DSA, dropped from the trim | −14.7 KB |
| AES encrypt and decrypt | 4.8 KB |
| ChaCha20, ChaCha20-Poly1305 | 2.7 KB |
| the ML-KEM ops | 4.3 KB |
| the ML-DSA ops | 5.0 KB |
| all 11 ops together (OpenSSL's EVP_PKEY, KEM and signature layers counted once) | 33.7 KB |
| after: 4,075,161 bytes (1,440,863 gzipped) | **+16.9 KB** |

**ML-KEM's and ML-DSA's own code isn't new:** OpenSSL's default provider references every
algorithm it has, so it was linked before the ops (19.9 KB and 17.5 KB gzipped, measured with
`no-ml-kem` and `no-ml-dsa`), as SLH-DSA was until it was dropped.

## SLH-DSA and X25519

FIPS 205 and RFC 7748, OpenSSL 3.6.5's: three ops in `pq` beside ML-DSA's, two in `pki`. The raw
keys in and out are `cipher/pq.h`'s; the twelve sets' sizes and SLH-DSA's encoded message are in
`cipher/slhdsa.h`.

| Op | Id | What | In, parameters | Out |
| --- | --- | --- | --- | --- |
| SLH-DSA key generation | `pq.slhdsa.keygen` | slh_keygen_internal(SK.seed, SK.prf, PK.seed) | *Parameter set*; *Seed*, the three one after another: 48, 72 or 96 bytes | the public key, the private key |
| SLH-DSA sign | `pq.slhdsa.sign` | pure slh_sign with a context | the message, the private key; *Parameter set*, *Context* (0 to 255 bytes), *Randomness* (Deterministic or Hedged), *Rnd* (16, 24 or 32 bytes, Hedged) | the signature |
| SLH-DSA verify | `pq.slhdsa.verify` | pure slh_verify | the message, the public key, the signature; *Parameter set*, *Context* | *Valid* (a bool), *Reason* (text, empty when true) |
| X25519 key generation | `pki.x25519.keygen` | X25519(k, 9) | *Private key*, 32 bytes | the public key, the private key |
| X25519 key agreement | `pki.x25519.agree` | X25519(k, u) | the private key, the other side's public key | the 32-byte shared secret |

- **As ML-KEM's and ML-DSA's:** every random value is an input, keys are the standard's raw
  encodings, a key, seed or rnd of another length is the node's error and names the set
  (`seedLength`, `skLength`, `rndLength`, `pkLength`), and a signature that doesn't verify is `false`
  with its reason in words, a wrong length among them.
- **The twelve sets are one list** (SHA2 and SHAKE, 128, 192 and 256, s and f). A key doesn't say its
  set: the sets of one security category have keys of the same size. Seed's and Rnd's lengths follow
  the set (`lenBy`, "UUIDs and stored parameter actions").
- **The message is held in memory,** up to 128 MiB (`maxInput`, then `limitInput`): slh_sign hashes
  it twice, so ML-DSA's streaming isn't possible. It's copied once, behind the context's header, into
  one buffer that OpenSSL reads (`slhMessage`). When the heap has no piece that large with every idle
  chunk gone, the node says `outOfMemory`.
- **A signature is one call with nothing to stop it.** On the desktop it holds one of the pool's
  threads and other nodes go on. In the web worker, one thread runs everything: other nodes wait for
  it, and the page never does. An s set's call takes seconds there, so it's a step of its own that
  the step before it announces ("Slices"): the node shows that it works, with its Cancel. Cancel says
  so at once, and the worker, which can't answer, is replaced after a second (WEB.md, the cancel
  deadline). On the desktop the call runs to its end on its thread and what it made is dropped.
  A parameter changed meanwhile makes the run stale: it ends when the call returns, and
  the new one follows.
- **The default set is SLH-DSA-SHA2-128f:** the smallest signature among the sets that sign in about
  a second or less in the web worker. Its SHAKE twin has the same size and is slower.
- **X25519's private key comes out as it went in.** RFC 7748 clamps it at each use, and so does
  OpenSSL. The public key's top bit is ignored, as the RFC says. A public key of low order gives an
  all-zero secret with any private key: `zeroSecret`, an error (RFC 7748 section 6.1's check).
- **Not here:** HashSLH-DSA, X448 and the named hybrid groups.

**The vectors** have an oracle of their own, `scripts/bitsmixer/slhdsa_x25519.py`: SLH-DSA and X25519
in plain Python, from the two standards. `pq-vectors.py` works out the 93 cases that give a value with
it (about a minute and a half); the other 35 are errors. SLH-DSA: ACVP's key generation (24),
signatures (18) and verifications (24, six kinds of modification among them), and 23 made ones.
X25519: RFC 7748's (7), and 32 made ones, the low-order points among them; the runner also runs the
RFC's 1,000 rounds. SOURCES.md says what is left out. The fuzz target `cipher` gives X25519 hostile
public keys and SLH-DSA verify hostile keys and signatures, in every set.

**The times,** a 1 KiB message, on the Xeon w7-3465X. *Worker*: from the edit of the message to the
signature in the page, Chrome Beta, the median of three. *WebAssembly*: the runner in Node 26.
*Desktop*: the native runner; in the app itself the f sets took 30 to 149 ms, the s sets 0.3 to 1.5 s.

| Set | Signature | Sign, worker | Sign, WebAssembly | Sign, desktop | Key generation, WebAssembly / desktop | Verify, WebAssembly / desktop |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| SHA2-128s | 7,856 B | 1,573 ms | 1,527 ms | 357 ms | 211 / 45 ms | 1.6 / 0.5 ms |
| **SHA2-128f** | 17,088 B | 102 ms | 78 ms | 19 ms | 3.0 / 0.8 ms | 5.0 / 1.2 ms |
| SHA2-192s | 16,224 B | 2,771 ms | 2,662 ms | 753 ms | 282 / 86 ms | 2.0 / 0.7 ms |
| SHA2-192f | 35,664 B | 143 ms | 121 ms | 37 ms | 4.6 / 1.4 ms | 6.9 / 2.0 ms |
| SHA2-256s | 29,792 B | 2,429 ms | 2,391 ms | 710 ms | 200 / 48 ms | 3.5 / 1.0 ms |
| SHA2-256f | 49,856 B | 255 ms | 249 ms | 73 ms | 12 / 3.3 ms | 6.1 / 1.9 ms |
| SHAKE-128s | 7,856 B | 2,156 ms | 2,152 ms | 930 ms | 267 / 147 ms | 2.4 / 0.9 ms |
| SHAKE-128f | 17,088 B | 115 ms | 102 ms | 48 ms | 5.1 / 1.8 ms | 6.3 / 3.0 ms |
| SHAKE-192s | 16,224 B | 3,622 ms | 3,752 ms | 1,721 ms | 420 / 199 ms | 2.9 / 1.9 ms |
| SHAKE-192f | 35,664 B | 204 ms | 173 ms | 91 ms | 6.5 / 3.7 ms | 10 / 4.6 ms |
| SHAKE-256s | 29,792 B | 3,368 ms | 3,302 ms | 1,506 ms | 261 / 131 ms | 4.5 / 1.7 ms |
| SHAKE-256f | 49,856 B | 388 ms | 337 ms | 150 ms | 16 / 6.6 ms | 11 / 4.7 ms |

X25519: 55 µs a key and 83 µs an agreement natively, 37 and 132 µs in WebAssembly.

**The WebAssembly growth** (gzip -9), OpenSSL's SLH-DSA and the five ops together: the worker from
3,052,708 to 3,072,021 bytes (**+18.9 KB**), the engine without the worker's part from 2,919,533 to
2,941,379 (+21.3 KB).

## JSON Web Tokens

RFC 7519's tokens in their compact JWS form (RFC 7515 7.1), in a new category `token` ("Tokens").
The ops' shared piece is `src-shared/ops/token/jwt.h`: strict base64url, the token's parts, the
algorithms' table, reading a key, and the signatures through OpenSSL's EVP.

| Op | Id | In, parameters | Out |
| --- | --- | --- | --- |
| JWT Decode | `token.jwt.decode` | the token (text; white space and a leading `Bearer ` left out) | *Header* and *Payload* (records), *Payload bytes*, *Signature*, *Signing input* |
| JWT Verify | `token.jwt.verify` | the token, the key; *Key format* (Auto, Secret, PEM, JWK), *Algorithm* (By key, or one of the 14), *Time* (Set to now, a port), *Leeway* (s), *Issuer*, *Audience*, *Subject*, *Required claims* | *Valid* (a bool), *Reason* (text), *Header*, *Payload*, *Checks* (records) |
| JWT Sign | `token.jwt.sign` | the payload (a record, or text holding a JSON object), the key; *Algorithm*, *Key ID*, *Type* (JWT), *Header* (more members), *Issued at* (Keep, Set from time), *Time*, *Rnd* (Generate; PS256, PS384, PS512) | the token |

The algorithms: HS256, HS384, HS512 (HMAC); RS256, RS384, RS512 (RSA PKCS #1 v1.5); PS256, PS384,
PS512 (RSA-PSS, MGF1 with the same hash, a salt as long as the hash); ES256, ES384, ES512, ES256K
(ECDSA on P-256, P-384, P-521, secp256k1, RFC 8812 for the last); EdDSA (Ed25519, RFC 8037).

- **Decode never checks the signature.** Its Payload strip says "not verified". A token of five
  parts is a JWE: refused (`encrypted`), as is one not of three (`notThreeParts`, its count), a
  part not base64url (`badPart`: the URL alphabet, no padding, no white space, and the bits past
  the last byte zero, so one token has one spelling), a header not a JSON object. A payload that
  isn't JSON fails Payload alone (RFC 8037 A.4's is text); its bytes are on Payload bytes.
- **Reading a key** (Verify; Sign takes a private one, Auto only). A leading UTF-8 byte order mark
  is skipped under every format. Auto decides by the content: a key's `-----BEGIN <label>-----`
  line anywhere (real files put text before the block: `openssl pkcs12 -nokeys`'s Bag Attributes,
  `openssl x509 -text`'s dump, comment lines), or any `-----BEGIN` start, is a PEM; a JSON object
  with `kty` or `keys` a JWK or a JWK Set; anything else an HMAC secret's bytes. A PEM: the first block that is a PUBLIC KEY, RSA PUBLIC KEY,
  CERTIFICATE (its public key), PRIVATE KEY, RSA PRIVATE KEY or EC PRIVATE KEY (the public half
  verifies); an encrypted one is refused (`keyPemEncrypted`). A JWK: RSA (`n`, `e`; `d` and the CRT
  members for signing), EC (`crv` P-256, P-384, P-521 or secp256k1; `x` and `y` of the curve's
  length, the point checked on the curve: an invalid-curve key is refused), OKP Ed25519, oct (`k`).
  Each member is strict base64url. Keys over 1 MiB are refused. The key's errors are the node's.
- **The algorithm rule** (RFC 8725 3.1): Verify takes the header's `alg` only when it fits the
  key, so an RSA public key's PEM can never be an HMAC secret. Under every Key format, Secret
  included, an HS* token is refused when the secret holds a PEM block of any label (a key's, a
  `TRUSTED CERTIFICATE`'s, a `CERTIFICATE REQUEST`'s: all public text) or is a JWK or a JWK Set,
  white space and a byte order mark before it allowed ("the key is a PEM", "the key is a JWK"), or
  is empty or only white space ("the key is empty"; any other secret is used byte for byte); Sign refuses the
  same secrets for HS* (`keyNotFit`, `keyEmpty`). `alg: none` never verifies. A fixed Algorithm also refuses a token
  that names another. ES* need the algorithm's curve. A JWK's own `alg` and `use: enc` count; a JWK
  Set's key is picked by the header's `kid` (its type must fit), or, with no `kid`, the one key that
  fits (several: refused). Keys in the header (`jwk`, `jku`, `x5u`, `x5c`, `x5t`) are never used or
  fetched; the detail says so. `crit` (RFC 7515 4.1.11): a name RFC 7515 defines, one the header
  lacks, or any extension but `b64: true` fails; `b64: false` (RFC 7797) isn't supported.
- **The signatures through EVP only.** HMAC compares with `CRYPTO_memcmp`. ECDSA's JOSE r ‖ s (each
  of the curve's length; another length, or r or s zero or not below the order, is refused before
  OpenSSL; the orders written in `jwt.h` are checked against OpenSSL's in `graph_tests.cpp`) is DER for OpenSSL and back; signing uses RFC 6979's nonces (`nonce-type` 1). RSA-PSS
  signs EMSA-PSS encoded here (RFC 8017 9.1.1) with Rnd's first bytes as the salt, then OpenSSL's
  raw RSA; verifying is OpenSSL's PSS with the salt as long as the hash. So **the same inputs give
  the same token** for every algorithm, and nothing in the ops reads a clock or draws a random
  value (OpenSSL's own blinding inside RSA and ECDSA leaves the output as it is). Every OpenSSL
  call is checked and its error queue cleared; no OpenSSL text reaches a message.
- **Short keys verify with a note** in Reason: a secret shorter than the hash (RFC 7518 3.2), an
  RSA key under 2,048 bits (3.3). Sign doesn't refuse them either.
- **The claims** (RFC 7519 4.1), each a row of Checks (`result` passed, failed or not checked, and
  a `detail` in words): `exp` and `nbf` against Time with Leeway (exp passes while the time is
  before it, nbf from it on; a NumericDate may have a fraction; a claim that isn't a number, or is
  in the payload twice, fails); `iss` and `sub` equal; `aud` equal or held in its list; Required
  claims present. A check with no value given is "not checked"; no Time says "time not checked" in
  Reason. Valid is true when the signature and every check that ran pass. A token Verify can't read
  is false with Decode's words, its Header and Payload failing.
- **Time** is Now's shape (Set to now, a port a Now node wires): an ISO 8601 date and time with Z
  or an offset, or Unix seconds with up to nine fraction digits. Sign's Set from time writes `iat`
  in whole seconds, in place or at the end.
- **Sign writes the payload as given**: its members in their order, each value's own text (Format
  JSON's minified layout). The header: `alg`, `typ` and `kid` when set, then Header's members.

**The tests.** `scripts/bitsmixer/jwt-oracle.py` (Python's standard library: `hmac` and `hashlib`
for HS*, OpenSSL's command line for the rest: Git for Windows' OpenSSL 3.5.5) makes the vectors
from test keys it made with `openssl genpkey` (`jwt-oracle-keys.json`), and checks every token it
signs with the command line before writing it; `--check` verifies the RFCs' signatures again and
that every file is as it writes it.

| File | Cases | What |
| --- | ---: | --- |
| Verify `rfc.json` | 9 | RFC 7515 A.1 to A.4, RFC 8037 A.4, RFC 7520 4.1 to 4.4, typed in from the RFCs |
| Decode `rfc.json` | 10 | the same tokens and RFC 7515 A.5 (alg none) |
| Sign `oracle.json` | 51 | the oracle's token byte for byte, every algorithm, from each form of the private key |
| Verify `oracle.json` | 89 | the oracle's tokens under each form of the key (public and private PEM, certificate, RSA PUBLIC KEY, JWK, JWK Set by kid), each changed (false), a fixed algorithm |
| Verify `attacks.json` | 61 | algorithm confusion (the public key as a PEM, a JWK, and as real files hold it: after a byte order mark, Bag Attributes, `x509 -text`'s dump, comments; under Auto and Secret, and each file verifying its own RS256 token), an empty secret, alg none, a header jwk, jku and x5u, crit and b64, kid to a key of another type, ECDSA's DER and out-of-range r and s on every curve, the curve, short keys |
| Verify `claims.json` | 54 | exp and nbf at the edges with and without leeway, offsets and fractions, iss, sub, aud, required, Time's refusals, tokens it can't read |
| Decode `made.json`, Sign `made.json` | 19, 35 | each refusal with its words |

The scenario `graphs/jwt.json`: Decode of a pasted `Bearer` token, Sign into Verify for HMAC,
Ed25519, P-256 (a JWK Set by kid) and RSA-PSS (a traditional PEM), Now wired into Verify's Time.
The fuzz target `jwt` (`tests/fuzz_jwt.cpp`): hostile tokens, keys and headers, Sign into Verify
under each algorithm, a signed token changed at one place (never valid), Valid only with an alg
for the key's kind, and HS* tokens MACed with a public key's own text (the PEM after hostile bytes
or a byte order mark, the JWK after a byte order mark: never valid, by key or as a Secret).

**The size** (`wasm-size.mjs`, Emscripten 7.0.0, gzip 9, 2026-12-07): the whole engine went from
2,405.7 KB to 2,607.6 KB gzipped (6,423.7 KB to 6,896.3 KB), 201.9 KB more. The ops' own shares:
Decode 1.5 KB, Sign 10.1 KB, Verify 25.8 KB; the rest, about 164 KB, is OpenSSL's EC and X25519
coming back ("OpenSSL, trimmed") with the code the three ops share.

## Keys and certificates

PEM, OIDs and ASN.1 read and written, and X.509 certificates, CRLs, CSRs and keys read, in a new
category `pki` ("Keys and certificates") and in Encode and Parse. The shared pieces are a library,
`src-shared/cpp/bineye/pki/` (no OpenSSL in it): `pem.h` (RFC 7468's blocks, and the loose reader
JWT's key reading has always used, moved there unchanged from `jwt.h`), `oid.h` (X.690 8.19 with
arbitrary-precision arcs, `bignat.h`), `der.h` (headers, names of types, INTEGERs as decimal,
times, strings, a strict DER reader) and `error.h` (a refusal's name and values, turned into each
op's own error). The X.509 ops share `src-shared/ops/pki/pki.h` (OpenSSL's objects, names, keys,
the extensions).

| Op | Id | In, parameters | Out |
| --- | --- | --- | --- |
| PEM decode | `encode.pem.decode` | text; *Block* (1-based, 1) | the block's bytes, *Label* (text), *Blocks* (list of bytes), *Labels* (list of text) |
| PEM encode | `encode.pem.encode` | bytes; *Label* (CERTIFICATE, wirable), *Line ends* (LF, CR LF) | the PEM text |
| OID encode | `encode.oid.encode` | dotted text; *With tag* (off) | the content bytes, or the whole 06 element |
| OID decode | `encode.oid.decode` | bytes; *Form* (Auto, Content only, Element only) | the dotted text |
| Parse ASN.1 | `parse.asn1.parse` | BER or DER bytes; *Nested* (on) | a record, over its input |
| Parse X.509 | `pki.x509.parse` | PEM or DER; *Kind* (Auto, Certificate, CRL, CSR) | a record (`ownBytes`) |
| Public key | `pki.key.public` | a certificate, a CSR, a private or a public key, PEM or DER | *PEM* (SPKI), *DER*, *Key details* (a record, `ownBytes`) |
| Open key | `pki.key.open` | an encrypted private key, PEM or DER; *Password* (text, wirable) | *PEM*, *DER*, *Key details* (a record, `ownBytes`): "Keys with a password" |
| Open PKCS #12 | `pki.pkcs12.open` | a .p12 or .pfx file; *Password* (text, wirable) | *Private keys* (PEM), *Certificates* (PEM), *Contents* (a record, `ownBytes`): "Keys with a password" |

- **PEM decode** reads lines ended by CR LF, LF or CR. A UTF-8 byte order mark on the first line,
  any text before and between blocks (openssl's `subject=` lines, PKCS #12's Bag Attributes), white
  space around each line and blank lines are allowed; RFC 1421's header lines (`Proc-Type:`,
  `DEK-Info:`, any line with a colon before the Base64) are skipped. Markers are found anywhere in a
  line, as the loose reader finds them: a marker's label runs to the first `-----` after
  `-----BEGIN ` or `-----END `, so a whole PEM on one line (`-----BEGIN X-----MIIB…-----END X-----`)
  reads as on several, and text before a BEGIN marker or after an END marker on its line is
  skipped. A BEGIN label holding `--` (outside RFC 7468's labelchars) isn't one: when every BEGIN
  marker's label is such, the refusal says so (`badLabel`, the first one's line), in PEM decode,
  Parse X.509 and Public key alike (JWT's reader is unchanged). The Base64 is
  strict (the standard alphabet, padding only at the end, at most two, a multiple of four), lax only
  on the bits after the last byte. Refused, with the line: no BEGIN marker (`noBegin`), a block
  without its END or with a second BEGIN inside (`noEnd`), an END of another label
  (`endMismatch`), line breaks written as `\n` or `\r`, two characters (`escapedLineEnd`: text
  copied out of JSON or YAML; "unescape it first (Unescape string)"), a character outside Base64
  (`badBase64`, the character in quotes or as `0xNN`), padding misplaced (`badPadding`), Base64 not
  whole (`badLength`), a block past the last (`noBlock`, with the count).
  An `ENCRYPTED PRIVATE KEY` block or one with `Proc-Type: 4,ENCRYPTED` is refused (`encrypted`:
  "Open key opens it with its password"); Parse X.509 and Public key refuse it with the same words.
  *Blocks* and *Labels* hold every block, in the text's order. The picked block's refusal refuses
  the whole run; another block that can't be read (an encrypted key in a bundle) fails *Blocks*
  alone, with that block's words, and *Bytes*, *Label* and *Labels* keep their values. The page's
  *Block* is a stepper whose range reads "1 .. N", N from *Labels*' count, and + stops at N
  (`OP_COUNTS`, `op-choice.ts`). A run refused for a block past the last (`noBlock`) gives N from
  that refusal's own `count`; any other refusal, or an input not wired, gives no count, and the
  range is the spec's (1 .. 16777216). Between two runs the last count stays until the next one is
  read, so the range doesn't blink.
- **PEM encode** writes `-----BEGIN <label>-----`, the Base64 in lines of 64 characters, `-----END
  <label>-----`, each line ended by LF, the last too (openssl's and Python's `DER_cert_to_PEM_cert`
  layout, byte for byte), or by CR LF with *Line ends* CR LF (every line, the last too). A label is
  letters, digits and single spaces between words (`badLabel`). *Label* takes a wire (`"port":
  {"type": "text"}`, as XOR's Key): a wired label wins over the typed one, which stays in the
  node for when the wire goes; a wired label is held to the same rule, and refused with words that
  name the port (`badLabelWired`). The usual wire is PEM decode's *Label*, so a block goes back
  under its own label.
  **Lists.** *Bytes* (`"accepts": ["list"]`) and *Label*'s port (`"accepts": ["list"]`) each take
  one value or a list, whole: one bytes and one label give one block, as before; a list of
  blocks and one label (typed or wired) give every block under that label; a list of blocks and a
  list of labels of the same length are paired in order. The output is one PEM text, every block
  in order, each ended with the chosen line ends; an empty list of blocks gives an empty text.
  Refused: lists of different lengths (`countMismatch`, both counts), one block with a list of
  labels (`labelsForOne`: Bytes is one block, no guessing), a label in a list that isn't one
  (`badLabelItem`, its place), a list of another item type (`bytesItemType`, `labelItemType`,
  the item and its type). PEM decode's *Blocks* and *Labels* wired in give the file's blocks
  back.
  **Round trips.** A PEM text that holds nothing but one block, written as openssl writes it (64
  columns, every line ended, the last too), comes back byte for byte through PEM decode and PEM
  encode with the matching *Line ends*. Text outside the block (openssl's `subject=` lines, Bag
  Attributes, a byte order mark) doesn't come back; a file of several blocks can't equal one
  block encoded again, though its *Blocks* and *Labels* give it back whole: a file of nothing
  but blocks, as openssl writes them, comes back byte for byte in LF and in CR LF (a key and its
  certificate, a chain of three certificates: `key-and-cert.pem`, `chain.pem` and their `-crlf`
  forms, made by `pki-fixtures.py --derived`).
- **OIDs.** Arcs of any size (no 64-bit cut: 2.25's UUID arcs and longer). The first arc is 0, 1 or
  2; under 0 and 1 the second is 0 to 39; the first two are one subidentifier (first × 40 +
  second), so under 2 the second may be any size. Encode trims white space around the text and
  refuses an empty text, a single arc, anything but decimal arcs without leading zeros and single
  dots, a first arc past 2, a second past 39. Decode refuses an empty input, an arc starting with
  0x80 (not minimal) and a cut last arc, each with its byte offset (the tag and length counted for
  an element). Decode's *Form*: Auto reads the bytes as one 06 element when they are one (06, then
  a length of at least 1, short or long form, covering exactly the rest), else as the content;
  Content only and Element only force either reading (Element only refuses bytes that aren't one
  element). **The rule for bytes that read both ways:** content whose first byte is 06 and whose
  next byte counts exactly the bytes after it (`06 01 2A`: the content `0.6.1.42`, the element
  `1.2`) reads as the element under Auto, as DER dumps write an OID; Content only reads it as
  content. The header alone decides: bytes that are one element by it read as the element even
  when that reading refuses them (`06 81 80`, then 128 bytes starting `80 01`: Auto gives the
  element's `nonMinimal` at byte 3, though Content only reads the same bytes).
- **Parse ASN.1** takes BER: definite and indefinite lengths, constructed strings, the high tag
  number form, long-form lengths longer than needed. Each top-level element is checked whole first
  (its headers, lengths, depth and the element count), then written; the first one that can't be
  read is refused with the offset, a later one starts the trailing bytes.

**Parse ASN.1's tree.** The root is an array of the top-level elements; each element is an object
over its own bytes (the Tree view's row marks them in a Hex view of the input):

| Member | What |
| --- | --- |
| `class` | universal, application, context or private |
| `tag`, `type` | the tag number; its name (`SEQUENCE`, `UTF8String`…), `[3]` for context, `[APPLICATION 1]`, `[PRIVATE 2]`, `[UNIVERSAL 99]` for a number X.680 doesn't name |
| `constructed`, `offset`, `headerLength`, `length` | the header: the content's length without the end-of-contents |
| `indefinite` | true for BER's indefinite length (else left out) |
| `children` | a constructed element's elements |
| `value` | BOOLEAN true or false; NULL null; INTEGER and ENUMERATED as decimal text; OBJECT IDENTIFIER and RELATIVE-OID dotted, with OpenSSL's long name in `name` when it has one; a time as written, with `date` (ISO 8601: UTCTime's years 1950 to 2049, a GeneralizedTime's fraction and offset kept, no zone a local time); a string type's characters (UTF8String checked; TeletexString as Latin-1, BMPString as UTF-16, UniversalString as UTF-32; the others 7-bit) |
| `hex` | an INTEGER's two's complement, a BIT STRING's bits after `unusedBits`, an OCTET STRING's bytes, a non-universal primitive's or any other primitive's content, and any value that isn't its type's (with a `note`) |
| `encapsulates`, `children` | an OCTET STRING, or a BIT STRING with no unused bits, whose content is whole elements within the limits: they are written as children too (an extension's value, a public key). *Nested* off writes none |
| `note` | why a value is hex: a BOOLEAN not one byte, a NULL with content, an INTEGER of no byte, a non-minimal or cut OID, bytes not the string type's, a time the type doesn't allow, more than 7 unused bits |

A last item `{trailing: true, offset, length, note, hex}` lists bytes after the last whole element
that don't parse, the note saying why. **Limits:** depth 64 (`depth`), 1,000,000 elements
(`limitElements`), a length past the input's end or its parent's (`lengthPastEnd`,
`lengthPastParent`, with the length and the end), an indefinite length on a primitive
(`indefinitePrimitive`), no end-of-contents (`eocMissing`), a cut header (`headerCut`), a tag number
or a length past 2^64 (`tagHuge`, `lengthHuge`), the reserved length byte FF (`lengthReserved`);
each with the element's offset. A nested reading that would pass a limit isn't nested. A value's hex
shows at most 65,536 bytes (`hexCut` true; the row still marks them all); an INTEGER's decimal and an
OID's dotted form are left out past 4,096 bytes (the conversion is quadratic in the length).

**Parse X.509's records.** Auto reads a PEM block by its label (CERTIFICATE, TRUSTED CERTIFICATE,
X509 CERTIFICATE, X509 CRL, CERTIFICATE REQUEST, NEW CERTIFICATE REQUEST) and DER as a certificate,
else a CRL, else a CSR; a fixed Kind reads every item as that. One item gives an object; several (a
PEM bundle, DER elements one after another) an array of objects, in their order.

- **Blocks of other labels.** Under Auto, when any block is a certificate, a CRL or a CSR, the
  blocks that aren't (a server's private key beside its certificate, as haproxy and nginx read
  them) are skipped: the first record gets `skipped` [{`block`, `label`}], the block's number and
  label only, never its contents. With no such block, a key's label is refused (`isKey`) and any
  other label too (`otherLabel`).
- **TRUSTED CERTIFICATE** (OpenSSL's `x509 -trustout`) is read with `d2i_X509_AUX`: the
  certificate, then OpenSSL's X509_CERT_AUX. The record adds `trust` {`trusted`, `rejected`
  ([{`oid`, `name`}], the uses), `alias`}; the fingerprints are over the certificate alone.
- **The refusals say what the input is.** The DER reader runs first: a first byte other than a
  SEQUENCE's 30 (`notDer`: "neither PEM nor DER"), a header it can't read (`derHeader`), a length
  past the input (`derCut`: "the element at byte 0 says N bytes, and the input has M after its
  header"), bytes after an element that aren't one (`trailingBytes`). An item of another kind is
  named by its PEM label, else by its DER's layout (the outer SEQUENCE: a signed object's signed
  part, a key's fields): a CRL's signed part holds its thisUpdate right after the issuer's Name, a
  SEQUENCE (an OCSP response's producedAt follows a [1] or [2] responder: not a CRL); two INTEGERs
  are a PKCS #1 public key only when they are an RSA modulus (positive, odd, 512 bits or more) and
  an odd exponent above 1 (DH parameters, a prime and its generator 2, and an ECDSA signature are
  two INTEGERs too, and get the general words). `otherKind` ("Item 1 is a certificate (its PEM label says CERTIFICATE),
  not a CRL"), `isKey` ("Item 1 is a private key, … Public key reads its public key"). Else
  `notKind` or, under Auto for DER, `notPki`, with the reason: bytes left over after the item
  ("it ends at byte 888 of the item's 932"), or OpenSSL's. This build has no error strings
  (`no-err`), so OpenSSL's reason is its packed code; the common ASN.1 reasons (library 13) get
  words with the code kept: 168 WRONG_TAG "a field has another ASN.1 tag than the structure needs",
  123 HEADER_TOO_LONG, 155 TOO_LONG, 142 NOT_ENOUGH_DATA, 58 NESTED_ASN1_ERROR; any other stays a
  code (`error:068000A8:lib(13)::reason(168)` is WRONG_TAG's).

| Kind | Members |
| --- | --- |
| certificate | `kind`, `version`, `serial` {`hex`, `decimal`}, `signatureAlgorithm` {`oid`, `name`}, `issuer` and `subject` {`text`, `attributes`}, `validity` {`notBefore`, `notAfter`}, `publicKey`, `extensions`, `signature` (hex), `fingerprints` {`sha1`, `sha256`} of the certificate's DER, `selfSigned`, `trust` (a TRUSTED CERTIFICATE) |
| crl | `kind`, `version`, `signatureAlgorithm`, `issuer`, `thisUpdate`, `nextUpdate` (when there), `extensions`, `revoked` [{`serial`, `date`, `reason`, `invalidityDate`}], `signature` |
| csr | `kind`, `version`, `signatureAlgorithm`, `subject`, `publicKey`, `extensions` (the requested ones), `signature`, `signatureValid` |

- A name's `text` is RFC 4514's (OpenSSL's RFC 2253 form: the last RDN first, short names, `+`
  between an RDN's values, `,` `+` `"` `\` `<` `>` `;` escaped, UTF-8 as it is); `attributes` lists
  each value as written: `oid`, `name`, `short`, and `value` (or `hex` for bytes not its type's).
- An empty name (a subject left empty, the name in a critical SAN, as short-lived certificates
  are) has the `text` "" and no attributes.
- A serial's `hex` is the INTEGER's DER content, two's complement as written: a positive serial
  whose top bit is set keeps DER's leading `00` (`00 80 81 …`); `decimal` is its value.
- Times are ISO 8601 as Parse ASN.1's `date`.
- `publicKey`: `algorithm` (OpenSSL's type name: RSA, RSA-PSS, EC, ED25519, ED448, X25519, X448),
  `oid`, `name`, `bits` (OpenSSL's: Ed25519 256, X25519 253, Ed448 456, X448 448), `curve` (P-256,
  P-384, P-521, or OpenSSL's group name, secp256k1), `pem` (the SubjectPublicKeyInfo); a key this
  build's OpenSSL doesn't read (DSA) gives `oid`, `name` and a `note` instead.
- Each extension: `oid`, `name`, `critical`, `hex` (its value's DER), and `value` decoded for
  subject and issuer alternative names (`names` [{`type`, `value`}]: email, dns, uri, ip as
  RFC 5952 text, directoryName as RFC 4514 text, registeredId, otherName's `typeId` and `hex`), key
  usage (`usages`), extended key usage (`usages` [{`oid`, `name`}]), basic constraints (`ca`,
  `pathLength`), subject and authority key identifiers (`keyId`, `issuer`, `serial`), CRL
  distribution points and freshest CRL (`points` [{`names`, `reasons`, `crlIssuer`}]), authority and
  subject information access (`access` [{`method`, `location`}]), certificate policies (`policies`
  [{`oid`, `name`, `qualifiers` [{`oid`, `name`, `cps` or `hex`}]}]), CRL number and delta CRL
  indicator (`number`). A known extension whose value isn't its structure has a `note` instead of
  `value`; any other extension is its hex.
- A revoked entry's `reason` is RFC 5280 5.3.1's name; `invalidityDate` its date.
- **What is verified, and what isn't.** `selfSigned` is true when the issuer equals the subject
  (OpenSSL's `X509_NAME_cmp`) and the certificate's own key verifies its signature
  (`X509_verify`); `signatureValid` is a CSR's proof of possession (`X509_REQ_verify`). Nothing else
  is checked: no chain, no trust store, no clock (a certificate out of its validity reads as any
  other), no revocation, no key usage, no name constraints, and nothing is fetched (AIA's and CRL
  distribution points' URLs are text). A CRL's signature isn't checked.
- A CRL of 100,000 entries is read (a vector; the cancel is checked every 4,096 entries).

**Public key** takes, as PEM (the first block holding a key or a certificate; a TRUSTED
CERTIFICATE read with its trust settings) or DER (tried in turn: an encrypted PKCS #8 is refused
first, and a CRL by its layout, `isCrl`; then a certificate, a CSR, PKCS #8, a
SubjectPublicKeyInfo, a traditional RSA or EC private key, PKCS #1's RSA public key, tried only on
the layout above: OpenSSL reads any two INTEGERs as one, DH parameters too). Its DER and
PEM refusals are Parse X.509's (`notDer`, `derHeader`, `derCut`, `escapedLineEnd`); `badKey` and
`notKey` give bytes left over or OpenSSL's reason in the same words. It reads certificates, CSRs,
PKCS #8 and
traditional (RSA, EC) private keys, SubjectPublicKeyInfo and RSA PUBLIC KEY. The algorithms: RSA,
RSA-PSS, EC on P-256, P-384, P-521 and secp256k1, Ed25519, Ed448, X25519, X448; another is refused by
name before OpenSSL reads the key (`unsupported`: "dsaEncryption (1.2.840.10040.4.1) keys aren't
supported", this build being `no-dsa`). The outputs: the SubjectPublicKeyInfo as a PUBLIC KEY block
and as DER, and *Key details* {`from`, `algorithm`, `bits`, `curve`}. **A private key never leaves
the op:** its input bytes and DER are held in buffers cleansed (`OPENSSL_cleanse`) when they go, the
PEM's decoded bytes reserved at once so no reallocation leaves a copy, and OpenSSL's key freed by
`EVP_PKEY_free`, which cleanses it; no output and no error holds any of its values.

**JWT.** The JWT ops read keys with the loose PEM reader they always had, now in `pki/pem.h`: the
same behaviour, and their outputs and versions unchanged (their vectors pass as they were).

**The tests.** `scripts/bitsmixer/pki-fixtures.py` makes the fixtures once with Git for Windows'
`openssl.exe` (3.5.x; nothing downloaded): RSA, P-256, P-384, P-521, secp256k1, Ed25519, Ed448,
X25519 and X448 keys as PKCS #8 and their public keys, traditional and DER forms, a PKCS #1 public
key, encrypted keys (PKCS #8 and `Proc-Type`, under the test passphrase
`test-passphrase-not-a-secret`, a test value), a DSA key, an RSA CA, an EC leaf (SAN of every kind,
EKU, AIA, CRL distribution point, two policies with a CPS, a critical key usage), an Ed25519
self-signed certificate, a P-384 CSR with requested extensions, a CRL of three entries with reasons,
a bundle with openssl's `subject=` lines, and a certificate built by hand (a long-form length where
a short one would do, UTCTime 2049, GeneralizedTime 2099, a BMPString name, two private extensions)
signed with `openssl dgst` and checked with `openssl verify`. Made from those without new keys
(`--derived` makes only these): the CA as a TRUSTED CERTIFICATE (trusted for server
authentication, rejected for client authentication, an alias), a leaf with an empty subject and a
critical SAN, and the leaf with its private key in one PEM. DER laid out like a key or a CRL that
is neither: RFC 7919's ffdhe2048 parameters (`genpkey -genparam`, then `dhparam -outform DER`; a
prime `dhparam` makes is written with a third INTEGER, its privateValueLength), an ECDSA signature
value (`openssl dgst -sign`), and a BasicOCSPResponse (`openssl ocsp` answering for the leaf with
the CA's key, no network, without its certificates); the last two are made only when missing, as
they differ from run to run. `scripts/bitsmixer/pki-oracle.py`
(`python -I -B`, the standard library only; `--check`, `--write`) works out every expected output by
its own readers: the DER tree, PEM's lines and Base64 (checked against `ssl.PEM_cert_to_DER_cert`
and `DER_cert_to_PEM_cert`), OIDs with Python's integers, the X.509 records (every certificate
also read by `ssl._ssl._test_decode_cert`, whose subject, issuer, dates, serial and SAN must agree;
RSA PKCS #1 v1.5, ECDSA P-384 and Ed25519 signatures verified by hand), the public keys against
`openssl pkey -pubout`'s, and that the private key beside a certificate reaches no output: no
8-byte run of its DER in hex and no 16-character run of its PEM's Base64, in the records or the
refusals. A refusal quoting OpenSSL's reason is checked by its key alone; one
with the ops' own words by its values too.

| Op | Cases |
| --- | ---: |
| PEM decode | 50 (Blocks and Labels in each, but where a block can't be read) |
| PEM encode | 51 (14 of lists, 4 files back byte for byte), and round trips through PEM decode at 15 sizes from 0 to 4,100 bytes, LF and CR LF |
| OID encode, OID decode | 51, 82 |
| Parse ASN.1 | 35 (the 1,000,001-element refusal on 3 MB made at test time) |
| Parse X.509 | 47 (the 100,000-entry CRL made at test time) |
| Public key | 51 |

The scenario `graphs/pki.json`: PEM decode into Parse ASN.1 (the serial number), a bundle into
Parse X.509 (its three records), the CA's private key into Public key, the same PEM as the CA
certificate's key; a CR LF key and certificate into PEM decode (Labels joined, Blocks' last item),
its first block into PEM encode with the label wired and CR LF (the file's key lines, byte for
byte), the wire removed (the typed label back), and a second block that can't be read (Bytes
stays, Blocks fails with `badBase64`); openssl's key and certificate with CR LF, and a chain of
three with LF, through Blocks and Labels into PEM encode (each file again, byte for byte), then
Labels' wire removed (the typed label for both blocks). The engine's `paramPortLists`
(`lift_tests.cpp`) and the page's `lists.test.ts` type the same wires alike: a text into Label, lists
into Bytes and Label (whole), a list of numbers into Label (whole, refused by the op), a list into
XOR's Key (per item). The fuzz target `pki` (`tests/fuzz_pki.cpp`, "The fuzz job").

**The size.** The seven ops add about 82 KB to the engine's wasm gzipped (2,673,789 to 2,757,499
bytes) and 75 KB to the worker's (2,808,679 to 2,885,899), with the same build without them. Most of
it is Parse X.509 (42 KB by `wasm-size.mjs`'s shares: OpenSSL's X.509, X509V3 and CRL readers);
Public key 6.9 KB, Parse ASN.1 5.4 KB, the PEM and OID ops 1 to 2 KB each. TRUSTED CERTIFICATE
(`d2i_X509_AUX`), the one-line PEM reader and the refusals in words added 6.2 KB of that.

## Keys with a password

**Open key** decrypts a private key and gives it as it was inside: PKCS #8's bytes under PRIVATE
KEY, an older form's under its own label. `src-shared/ops/pki/password.h` reads the encryption,
makes the key in steps ("Slices") and decrypts.

- **What it reads:** PKCS #8's EncryptedPrivateKeyInfo, as an ENCRYPTED PRIVATE KEY block or DER, and
  a PEM with `DEK-Info` (RSA, EC and DSA PRIVATE KEY). The first private key of a PEM is taken. A
  plain key passes through, so a file of either kind can be wired in.

  | Scheme | Key made by | Ciphers |
  | --- | --- | --- |
  | PBES2 (RFC 8018 6.2) | PBKDF2 with HMAC-MD5, SHA-1, SHA-2 or SHA-3; scrypt (RFC 7914 section 7) | AES-128, 192, 256 and 3DES, CBC |
  | PBES1 (RFC 8018 6.1) | PBKDF1 with MD5 or SHA-1 | DES-CBC |
  | PKCS #12's (RFC 7292 appendix C) | its own KDF with SHA-1 | 3DES of three or two keys, RC2-128, RC2-40, CBC |
  | `DEK-Info` | OpenSSL's `EVP_BytesToKey` with MD5, once; the IV's first 8 bytes the salt | AES-128, 192, 256, 3DES, DES, CBC |

  Any other is refused by its name (`unknownScheme`). RC2 is written here (`cipher/rc2.h`): the
  trimmed OpenSSL has none, and no op offers it.
- **The password** is text, used as its UTF-8 bytes; PKCS #12's KDF takes it in UTF-16BE with two
  zero bytes, and where the text has more than ASCII, also as older OpenSSL wrote it, each UTF-8
  byte widened. An empty *Password* is tried like any other before `noPassword` asks for one.
- **A wrong password** can't be told from damage: these forms have no check. The padding must be
  PKCS #7's and the bytes a whole key's structure, else `wrongPassword` says both. Data that isn't
  whole blocks is damage alone (`cutData`).
- **Limits,** checked before anything runs: 10,000,000 iterations (`iterations`), scrypt's memory
  against the run's budget (`memory`) and 2 GiB mixed in all, 128 × N × r × p (`scryptWork`).
- **The vectors** are `key-files-oracle.py`'s: the test keys of Public key encrypted by OpenSSL's
  command line and by Windows' ssh-keygen (LibreSSL), 600,000 and 2,000,000 iterations among them;
  the PRFs no tool here writes are built with Python's hashlib and `openssl enc`.

**Open PKCS #12** reads a file (RFC 7292) and writes none. The keys come out as PRIVATE KEY blocks and
the certificates as CERTIFICATE blocks, in the file's order, as Public key, Parse X.509 and PEM
decode take them. No keys, or no certificates, is that output's error alone. *Contents* has each
one's name (`friendlyName`) and `localKeyId`, a certificate's subject, how each key and each part is
encrypted, and the check's settings. CRLs, secrets and other items are listed by their type
(`others`) and not given.

- **BER:** the file may have indefinite lengths and OCTET STRINGs in pieces. `pki/ber.h` makes it DER,
  the outer file first, then what each OCTET STRING holds; the check is over the held bytes as they
  are.
- **The check first** (the MAC): an HMAC with SHA-1, SHA-2 or MD5 under a key from PKCS #12's KDF, or
  PBMAC1 (RFC 9579), whose key PBKDF2 makes. The password is tried in each of its forms, and an
  empty one also as no bytes at all, as Windows writes a file without a password; the form that
  fits is used for the parts too.
- **Wrong or damaged:** the check can't say which it is, so when it fits no form, the first encrypted
  part is tried: if it opens, the password was right and the file is `damaged`; if not,
  `wrongPassword` says both. When the check fits, a part that doesn't open is `partNotOpened`; a key
  that doesn't fails *Private keys* alone (`keyNotOpened`), since a file may hold a key with a
  password of its own.
- **Encryptions** are Open key's, for the parts and for the keys. 30,000,000 iterations are the most for
  one file in all (`iterationsInAll`).
- **Not read:** a file signed instead of checked by a password (`signedFile`), a part encrypted to a
  certificate (`envelopedPart`), RC4 (`unknownScheme`).
- **The vectors,** by the same script: files from OpenSSL's command line (its defaults, `-legacy`,
  PBMAC1, no MAC, nothing encrypted, 600,000 and 2,000,000 iterations), Java's keytool in its new and
  old settings, and .NET on Windows with a password, an empty one and none; BER, older
  OpenSSL's password form, two keys and the refusals are built by the script. What must come out is
  its own reader's, written from the RFC, whose KDF must first agree with `openssl kdf`.

**The size.** Open key adds about 20 KB to the engine's wasm gzipped and Open PKCS #12 about 21 KB
(3,672,790 to 3,692,831 to 3,713,688 bytes); Argon2 and Argon2 verify added 10 KB before them.

## Web values

The text of cookies (RFC 6265) and URIs (RFC 3986) as HTTP headers, logs and captures hold it,
read into records and written back, in a new category `web` ("Web values"). The ops never fetch,
resolve a host or follow anything. Their shared piece is `src-shared/ops/web/web.h`: the character
classes, percent-encoding, the cookie date algorithm, IMF-fixdate, IPv6 literals, pairs, and a
record input read from a record or from JSON text.

| Op | Id | In, parameters | Out |
| --- | --- | --- | --- |
| Parse cookies | `web.cookie.parse` | text; *Form* (Auto, Cookie header, Set-Cookie) | *Cookies* (a list of records), *Pairs* |
| Compose cookie | `web.cookie.compose` | a cookie's record, a list of them, or pairs (a record, or JSON text); *Form* (Auto, Set-Cookie, Cookie header) | the header's value (text) |
| Parse URI | `web.uri.parse` | text; *+ is a space* (on) | *URI* (a record), *Query* (pairs) |
| Compose URI | `web.uri.compose` | a URI record (or JSON text), *Query* (pairs, optional); *+ is a space* (on) | the URI (text) |

All records are `ownBytes`. **Pairs** are one shape in all four ops: a list of `{ name, value }`
records in their order, a name repeated as often as it's written (a record's keys can't repeat,
and both cookies and queries repeat names). A `null` value comes only from a query: a query part
with no `=` has one, so `a&b=` and the pairs it gives write back to the same text. A cookie's pair
always has a value: a cookie part with no `=` is a nameless cookie, its text the value (below).

**Parse cookies** reads as a user agent does (RFC 6265 5.2 and 5.4) and lists, per cookie, where
the text breaks the server syntax (4.1, 4.2) in `problems`, a list of words; these are notes, never
refusals, since a capture is what it is.

- **The text.** A UTF-8 byte order mark is skipped; lines end at LF, CR LF or CR; blank lines are
  skipped; a leading `Cookie:` or `Set-Cookie:` (any case, white space before the colon) is
  skipped on each line. A line whose header name isn't the form read gets a problem.
- **Auto.** Set-Cookie when the first line with a header name says `Set-Cookie:`, a Cookie header
  when it says `Cookie:`; with no header names, Set-Cookie when some line has, after its first
  `;`, an attribute named Expires, Max-Age, Domain, Path, Secure, HttpOnly, SameSite or
  Partitioned (any case), else a Cookie header.
- **A Cookie header**: `;`-separated pairs, each name and value trimmed of white space; several
  lines are one after another, as HTTP/2's several `cookie` fields. Cookies gives `{ name, value,
  form: "Cookie", problems }` per pair (a Cookie header has no attributes). Problems: an empty part
  (`;;`, a final `;`), a `;` not followed by exactly one space, white space around `=` or before a
  `;`, an empty name, a name that
  isn't a token (the character named), a value with a character outside cookie-octet or a double
  quote at one end only.
- **Set-Cookie**: one cookie a line. The record: `name`, `value` (its double quotes kept, as
  browsers keep them), the attributes **in their written order**, then `form`, `spelling` and
  `problems`:
  `expires` (`{ text, date }`: as written, and 5.1.1's reading in the date ops' form, UTC), `maxAge`
  (a number; leading zeros dropped, `-0` as 0), `domain` (a leading dot dropped, as 5.2.3 says),
  `path`, `secure`, `httpOnly`, `partitioned` (true when present; absent otherwise), `sameSite`
  (as written), and `other` for everything else: `{ name, value, at }` items (a `null` value for
  an attribute with no `=`), where its first attribute stood, `at` each one's place among all the
  attributes (0 the first after `name=value`).
- **What writing it back needs**: `form` is `"Set-Cookie"` (a Cookie header's records say
  `"Cookie"`), so Compose cookie's Auto writes a record as what it was read as, attributes or not.
  `spelling` is there when an attribute's name is written in another case than RFC 6265's (ABNF
  literals are case-insensitive, RFC 5234 2.3, so `path=/` follows 4.1): a record of the members
  and their names as written, `{ "path": "path", "httpOnly": "httponly" }`. Together with `at`,
  Compose cookie writes text with no problem noted back byte for byte.
- **What a user agent ignores goes to `other`, never dropped**: an unknown attribute, an Expires
  that isn't a date (5.2.1), a Max-Age that isn't `-`/digits then digits (5.2.2), an empty Domain
  (5.2.3), and, when a name is given twice, the earlier ones (the last counts, 5.3). Each is noted
  but the unknown attribute, which 4.1's extension-av allows.
  Also noted: a date that reads but isn't IMF-fixdate (or names the wrong weekday), leading zeros
  in Max-Age, a Domain's leading dot, a Path not starting with `/` (browsers use the request's
  directory), a value after Secure, HttpOnly or Partitioned, a SameSite other than Strict, Lax or
  None (browsers use their default), an empty attribute, a `;` not followed by one space, white
  space around an attribute's `=` or before its `;`, Max-Age `-0` (read as 0).
- **The date** (5.1.1): the delimiters split date-tokens; the first time (`h:m:s`, one or two
  digits each), day of the month (one or two digits), month (its first three letters) and year
  (two to four digits) are taken in that order; years 70–99 are 1970–1999 and 0–69 are 2000–2069.
  Not a date: a part missing (so `10:18` without seconds), a day outside 1–31 or past the month's
  last (`31 Jun`, `29 Feb 2021`), a year before 1601, an hour past 23, a minute or second past 59.
  The words say which.
- **A part with no `=`** is a nameless cookie: its text is the value, the name empty, as RFC
  6265bis 5.6 and browsers read it (RFC 6265 ignored it), noted. An empty name and value (`=`, or
  an empty first part as in `; Path=/`) is kept and noted as a cookie browsers ignore (6265bis 5.6). Refused only when there's nothing to read: no line left
  (`empty`), or a Cookie header whose first part has no `=` (`noPair`).

**Compose cookie** writes as a server must (RFC 6265 4.1); a character the syntax doesn't allow is
refused with the field and the character named, and the words say that URL encode makes a value
safe. Nothing is encoded here.

- **Auto**: by `form` first: a record whose `form` is `"Cookie"` is one pair of a Cookie header,
  and a list with an item whose `form` is `"Set-Cookie"` is Set-Cookie lines. Without it, a record
  is one Set-Cookie cookie, and so is each item of a list whose items carry a member beside `name`,
  `value`, `form` and `problems`, a line each; any other list is a Cookie header's pairs, joined by
  `; `. So Parse cookies' Cookies from `Set-Cookie: a=1` and `Set-Cookie: b=2` (no attributes)
  come back as two lines, not `a=1; b=2`. The header name isn't written. `form` must be
  `"Set-Cookie"` or `"Cookie"`; the *Form* chosen wins over it.
- **Set-Cookie**: `name=value`, then the members in the record's order, named as `spelling` writes
  them or else with RFC 6265's spelling (`Expires`, `Max-Age`, `Domain`, `Path`, `Secure`,
  `HttpOnly`, `SameSite`, `Partitioned`), `; ` between them. `other`'s items without `at` go where
  `other` stands; those with `at` are then put each at that place among all the attributes, the
  smallest `at` first (past the end: at the end), so a record Parse cookies made writes its
  attributes back in their written order. A null value writes the name alone; `false` flags and
  `problems` aren't written. `spelling` must name a member and spell its attribute in another case
  (`spelling` refuses `Paths` for `path`), and `at` must be a whole number 0 or more. **Expires** takes a date in the date ops' form (or Parse cookies'
  `{ text, date }`), which needs an offset, whole seconds and a year from 1601 to 9999, and is
  written as IMF-fixdate in UTC (`Wed, 09 Jun 2021 10:18:14 GMT`).
- **Strict**: the name a token; the value cookie-octets, in double quotes at both ends or neither;
  Domain, Path and other's names and values printable US-ASCII without `;` (other's names without
  `=`), with no white space at their ends; Max-Age an integer (any sign: `0` and negative values
  are what servers send to delete a cookie, though 4.1's grammar writes a positive one); SameSite
  Strict, Lax or None; the flags bools. An unknown member is refused by name. SameSite=None without
  Secure is written as asked, though browsers refuse that cookie.
- **The round trip**: Parse cookies, then Compose cookie, gives the same text byte for byte for
  text with no problem noted (the `cookie` fuzz target checks it): the attribute names' case, the
  places of the ones in `other` and the separators come back as written. What changes otherwise is
  what a problem names: a Domain's dot, a date in IMF-fixdate, white space, Max-Age's leading
  zeros.

**Parse URI** splits by RFC 3986: appendix B's reading, then 3.2's authority (the userinfo to the
last `@`, the user to its first `:`, the host, the port after the host's first `:` or after `]`).

- **The record**: `scheme`, `user`, `password`, `host`, `ipv6` or `ipvFuture` (true for an IP
  literal), `port` (a number), `path`, `query` (as written), `fragment`, then `decoded` (the user,
  password, host, path and fragment percent-decoded into UTF-8 text) and `problems`. **A part that
  isn't there is absent; one that's there and empty is empty**: `http://h/?` has an empty query and
  `http://h/` none; `file:///x` an empty host and `mailto:x` none. The path is always there.
- **Only the scheme is lowercased** (3.1 makes it case-insensitive); the host is kept as written,
  with no IDNA and no lowercasing. An IP literal's host is written without its brackets, its zone
  (RFC 6874's `%25`) kept as written. A `%` is a zone when the text before it is an IPv6 address,
  written `%25` or not (`fe80::1%12`, Windows' zone numbers, is zone 12, not an escape), and
  `decoded.host` has the zone's `%` and the zone decoded (`fe80::1%12`, `fe80::1%eth0`). A `%` or a
  `%25` with nothing after it is no zone: the two are one host, whose `decoded.host` ends in `%`
  (so `fe80::1%25` isn't zone 25, which is written `fe80::1%2525`).
- **Problems, not refusals**: a character a part doesn't allow (one note per part, the first named
  and the rest counted; a space, a backslash, `"`, `<`, `[` in a path, non-ASCII), a `%` without
  two hex digits (its byte offset), `@` inside the userinfo, an IPv6 literal that isn't one or a
  zone not written `%25`, an empty port (left out), a port's leading zeros, a byte order mark or
  white space or controls around the text (left out), bytes that aren't UTF-8, a decoded part or
  query pair that isn't UTF-8 (U+FFFD for its bytes).
- **Refused**: a scheme with a bad character, or empty (`:foo`); a port that isn't digits (with an
  IPv6 hint when it holds `:`) or is past 65535; a `[` never closed; anything but `:port` after `]`.
- **Query**: the raw query split at `&`, empty parts left out, each at its first `=`; names and
  values percent-decoded into UTF-8 (U+FFFD for bytes that aren't, noted: `?q=caf%E9`, Latin-1 in
  an old log, gives `caf�`), `+` a space with *+ is a space* on (URL decode's *plus*). A `%`
  without two hex digits stays as it is, as URL decode reads it. No query: no pairs. The URI's
  `query` keeps the bytes as written, so Compose URI with the record alone writes `caf%E9` back;
  with Query wired too it writes the pairs, U+FFFD and all (`caf%EF%BF%BD`).
- **Not the browsers' URL Standard (WHATWG)**: a backslash is a character like any other, not a
  slash; a special scheme's default port (80 for http) is kept as written, not dropped; a host
  isn't lowercased, IDNA-mapped or parsed as an IPv4 number; tabs and newlines inside aren't
  removed; dot segments aren't removed; nothing is resolved against a base.
- **Relative references** (`/a?b`, `?q`, `//host/x`, ``) parse with the parts they have.

**Compose URI** writes `scheme ":" ["//" [user [":" password] "@"] host [":" port]] path ["?"
query] ["#" fragment]`, each part encoded for its place: what the place takes stays, a valid `%XX`
stays as it is (never encoded twice), any other byte (UTF-8 for non-ASCII) is `%XX` in capitals.
The user keeps unreserved and sub-delims (so `:` and `@` are encoded), the password those and `:`,
the path pchar and `/`, the query and fragment pchar, `/` and `?`. A host flagged `ipv6` or
`ipvFuture`, or holding `:`, is written in brackets. An IPv6 zone (a `%` after an IPv6 address)
is written `%25` and the zone, its `%` written as `%25` unless it is already (`fe80::1%12` as
`[fe80::1%2512]`, `fe80::1%25eth0` as it is), as Parse URI reads it back; an empty one, `fe80::1%` or
`fe80::1%25`, is `[fe80::1%25]` (both ops ask `ipv6Zone`, `ops/web/web.h`). An IPv6 address holds no
escape, so a character it would need one for (before any `%`) is refused (`ipLiteralChar`): an
escape there would make the text before it read as an address and a zone. `decoded` and
`problems` aren't read; a null part is absent.

- **Query, when wired**, replaces the record's query: `name=value` joined by `&`, a null value the
  name alone. The pairs are decoded text, so they're encoded in full: `%`, `&` and `#` always, `=`
  in a name, a space as `+` and `+` as `%2B` with *+ is a space* on (a space as `%20` and `+` kept
  with it off).
- **Refused**: a scheme with a bad character or empty; a port that isn't a whole number from 0 to
  65535 (a number, or text of digits); an IPv6 address with a character it can't hold; a user,
  password or port with no host; and paths that would
  read back as something else: one not starting with `/` after a host, one starting with `//`
  without a host, and a relative path (no scheme, no host) with `:` in its first segment, which
  would read as a scheme (the words suggest `./`).
- **The round trip**: Parse URI, then Compose URI, gives the same text for normalised input (a
  lowercase scheme, no leading zeros in the port, no characters that need encoding); with Parse
  URI's Query wired too, the same for a query whose pairs encode only what Compose URI encodes
  (`+` for a space, `%XX` for `%`, `&`, `=` in a name, `+`, `#` and what a query doesn't take). A
  browser's form encodes more (`,` as `%2C`, `/` as `%2F`); those come back as the characters,
  the same URI by RFC 3986 6.2.2.2's equivalence, but other text.

**The tests.** `scripts/bitsmixer/web-oracle.py` (Python's standard library, `--check`) reads
cookies and URIs by its own code from the RFCs and checks that reading with Python's modules where
they follow the RFCs: `http.cookies.SimpleCookie` for the cases that follow 4.1 (it is stricter than
5.2 and differs from it elsewhere: it refuses a header with a bad character instead of reading on,
keeps no nameless cookie and reads no lenient date), `email.utils.parsedate_to_datetime` and
`format_datetime` for every IMF-fixdate, `urllib.parse.urlsplit` for each URI's parts (it can't
tell an absent query or fragment from an empty one, and lowercases the host, so those come from the
text), `parse_qsl` for the pairs, `unquote` for the decoded parts, `ipaddress.IPv6Address` for IPv6
hosts. Every composed text is read back by the oracle (cookies) or `urlsplit` (URIs).

| Op | Cases |
| --- | ---: |
| Parse cookies | 96: RFC 6265's examples, 19 dates (two-digit years, asctime, missing seconds, bad days, the wrong weekday), names, values and separators, every attribute, the forms, every attribute in lower case, capitals and mixed, white space around `=` and before `;`, a browser's 20-pair Cookie header, a login response's Set-Cookie list, the refusals |
| Compose cookie | 79: round trips of 4.1 text (every spelling, other's places, a repeated Path), the login list and the 20 pairs back, Expires from offsets and the basic form, `form`, `spelling` and `at`, each refusal |
| Parse URI | 110: RFC 3986's examples and 5.4's 43 references, IPv6 zones (`%12`, `%ab`, `eth0`, `%25eth0`, the empty `%` and `%25`), IPvFuture, a byte order mark, query pairs that aren't UTF-8, ports 0 and 65535, Unicode in a query, pairs, problems, the refusals |
| Compose URI | 85: round trips (the zones too), a query from pairs and a changed pair, each part's encoding, each refusal |

The scenario `graphs/web.json`: a login response's Set-Cookie list into Parse cookies, its second
cookie (Path record `$[1]`, standing for Item at: there's no list of records yet) and its
`expires` date and text, the Cookies list composed again; a URL into Parse URI, its Query's second
value, its URI and Query into Compose URI (the same URL), and with a changed pair. The fuzz targets
`cookie` and `uri` (`tests/fuzz_web.cpp`, a build each): the parsers whole and in pieces, their
records composed and read back (the same names and values, the same text again, and cookie text
with no problem noted written back byte for byte; a URI record Parse URI makes composes, but an
IPv6 address with a character it can't hold, which Parse URI notes, and reads back to the same
decoded parts and pairs).

**The size.** The four ops add about 39 KB to the engine's wasm gzipped, by `wasm-size.mjs`'s
shares (the same build without each): Parse cookies 13.3 KB, Compose cookie 10.3 KB, Parse URI
9.0 KB, Compose URI 6.3 KB. No library: their code, `web.h`'s helpers and the date code they
share with the date ops.

## The bytes of protocols

The ops that write and read values as protocols, cards and firmware keep them, own code. The vectors
of all are `protocol-oracle.py`'s ("The checks").

### BCD (`encode.bcd.encode`, `encode.bcd.decode`)

Decimal digits in half bytes, as text on one side and bytes on the other, never as a number: zeros
in front count in a phone or card number, and BCD doesn't say whether they do.

- **Formats:** packed (two digits a byte), signed packed (the sign in the last half byte: `C`, `D`,
  `F`) and unpacked (a digit a byte, `00` to `09`). *Digit order* says which half of a byte is first.
- **An odd number of digits** is the writer's choice in packed: a zero in front, a zero behind, or
  the filler `F` behind. Signed packed always has the zero in front, where it doesn't change the
  number.
- **Encode** skips spaces. A hyphen isn't skipped, as it could be a minus: outside signed packed a
  sign in front of the digits is refused with a message that names that format.
- **Decode** refuses a half byte above 9 with its offset. *F fills the end* takes the first `F` as
  the end of the digits, with only more `F` after it. In packed, a `C` or a `D` that is only the last
  half byte, and an `F` with nothing but `F` after it, are refused with the choice that reads them.
- Both are whole ops: a zero in front and a minus are known only from the other end.

### LEB128 (`bridge.leb128.encode`, `bridge.leb128.decode`)

Integers in groups of 7 bits (DWARF 5 section 7.6), on `core/wide.h`, so up to the 1024 bits of a
number value. The forms: unsigned; signed, as WebAssembly's and DWARF's; ZigZag, Protobuf's `sint32`
and `sint64`; and *int32/int64*, Protobuf's types of these names, whose 64 bits of two's complement
are written as an unsigned number, so one below zero takes ten bytes, an `int32` too.

- **Encode** takes one number or, whole, a list of them (`"accepts": ["list"]`), written one after
  the other, each in the fewest bytes its form has. A float, a number below zero in Unsigned and one
  that doesn't fit 64 bits in int32/int64 are refused with the item's place.
- **Decode** gives *First*, *Numbers* (a list) and *Rest*. *Count* stops after that many; 0 reads to
  the end. The numbers have the chosen *Width* (32, 64, 128 bits), or with Any none.
- **What Decode refuses,** with the offset the number starts at: one the bytes end in the middle of;
  one that goes on past the bytes its width needs (5, 10, 19, and 147 for Any; 10 in int32/int64); one
  whose value doesn't fit the width, so in int32/int64 with *Width* 32 one that isn't an `int32`. A
  number written longer than it has to be, inside those, is read: linkers write them so.
- **A fault after the first number** fails *Numbers* and *Rest* alone, with the *Count* that stops before
  it: *First* is right without them. No bytes is an empty list, and only *First* fails.
- Numbers of up to 64 bits, nearly all there are, are read without `core/wide.h`: about 50 ns each
  natively, where the wide integers take 200 to 1500.

### Parse TLV (`parse.tlv.parse`)

Elements of a tag, a length and a value as a record tree over the input (`record/tree_record.h`), as
Parse ASN.1's: an array of objects with `tag`, `offset`, `headerLength`, `length` (the value's) and
`hex` (its first 64 KiB, then `hexCut`), each over its element's bytes, so its row marks them in Hex.

- **Fixed:** *Tag bytes* and *Length bytes* of 1, 2 or 4 in either *Byte order*; `tagNumber` is the tag
  as a number. *Length counts* says whether the length has the tag and itself in it, as RADIUS's has.
- **EMV:** ISO/IEC 7816-4's BER-TLV. Bit 6 of a tag's first byte says its value is more elements, which
  are its `children`. A tag has up to 4 bytes, a length 1 to 5 (`00` to `7F`, `81` to `84`). Zeros between
  elements are an item with `padding: true`, and so are bytes of `FF` that fill the rest of the input or
  of the parent, as in a card's record that isn't full (ISO/IEC 7816-4:1995, annex D.1, which has no tag
  `FF`). An indefinite length (`80`) is refused with a message that names Parse ASN.1.
- **A length that doesn't fit is refused** with its element's offset, wherever it is, unlike Parse
  ASN.1's later elements: with a wrong size every length after it is at random too. The bytes at the end
  that are too few for a tag and a length are a last item with `trailing: true` and a note.
- At most 64 levels and 1,000,000 elements. `core/trees` holds each item's range to its members.

## Compression, Entropy and Strings

`bitsmixer-nodes.md` section 6's rows 44 to 47, 50 and 51: eight compression ops in the `compress`
category, Entropy and Byte frequency in `analyse`, and Strings in a new category, `extract`.

### The compression ops

| Op | Id | Parameters (default first) |
| --- | --- | --- |
| Deflate compress | `compress.deflate.compress` | *Format* gzip, zlib, raw (raw deflate); *Level* 0 to 9 (6) |
| Deflate decompress | `compress.deflate.decompress` | *Format*; *Most output* |
| bzip2 compress | `compress.bzip2.compress` | *Block size* 1 to 9 (9: 900 KB) |
| bzip2 decompress | `compress.bzip2.decompress` | *Most output* |
| XZ compress | `compress.xz.compress` | *Format* xz, lzma (the old `.lzma`); *Preset* 0 to 9 (6), *Extreme*; for xz, *Check* CRC64, CRC32, SHA-256, none |
| XZ decompress | `compress.xz.decompress` | *Format*; *Most output* |
| Zstandard compress | `compress.zstd.compress` | *Level* 1 to 19 (3), *Checksum* (on) |
| Zstandard decompress | `compress.zstd.decompress` | *Most output* |

**The libraries** (vcpkg's ports at the baseline, the `engine` feature): zlib-ng 2.3.3 (Zlib) in its
own API (`zng_*`, not its zlib-compatible one), bzip2 1.0.8 (bzip2-1.0.6), liblzma 5.8.4 (0BSD) and
zstd 1.5.7 (`BSD-3-Clause OR GPL-2.0-only`: BinEye takes its BSD side; `check-licenses.mjs` passes it
on that side, and each op's `library` says `BSD-3-Clause`). The formats' code is BinEye's
(`src-shared/cpp/bineye/compress/`: `codec.h`, the chain of streams in `chain.h` and `codec.cpp`,
one file per library); the ops are thin (`compress/op_glue.inc`, included by each op as
`text/regex_errors.inc` is), and each calls its own library's factory, so a build links only the
libraries its ops use.

**Compress: the same bytes everywhere.** For the same input and parameters the output is the same
on Windows, macOS (the M4), Linux and in WebAssembly, so the ops are cacheable:

- **Nothing of the machine or the time:** gzip's header has no name and no time (MTIME 0), its OS
  byte 255 (unknown), XFL as zlib-ng sets it from the level; every library runs one thread
  (zstd's `nbWorkers` 0; liblzma's single-threaded encoder).
- **Nothing of the pieces:** the input goes to the library in blocks of 64 KiB (`kFeed`) whatever
  pieces it arrives in, each call with room for all the output a block can make, so neither the
  pieces nor the output's room can move a block's boundary (deflate's stored blocks would). The
  runner's chunk checks hold every compressor to it (1-, 7-byte and 4 KiB pieces, uneven ropes).
- **zlib-ng's SIMD paths** give the same bytes: the reports of Windows (the Xeon: AVX-512, AVX2),
  WebAssembly (SIMD128), the M4 (NEON) and Ubuntu (gcc, the Xeon under Hyper-V) were compared,
  compressed bytes included (each case's SHA-256): 0 differences. So zlib 1.3.x isn't needed for
  compression.
- **Zstandard's content size:** no size is pledged (a streaming op doesn't know its input's), so a
  frame has none, but for an input under 64 KiB, which comes whole in zstd's first and last call:
  zstd writes its size then. Both depend on the input only.

**A library upgrade can change the compressed bytes.** `check-version-bump.mjs` treats a change of
a library's version as a change to the ops whose `op.json` names it (`library.vcpkg`). A port's
version is our overlay's (`src-shared/cpp/vcpkg-ports/`), else an override's (`vcpkg.json`'s
`overrides`), else the one of vcpkg's baseline (`vcpkg-configuration.json`); the check reads it at the
last release and now (`lib/vcpkg-ports.mjs`), and asks for a raised `version` from an op whose port's
version moved. An override that pins the version the baseline has moves nothing. When the baseline
moved, the check reads both from a vcpkg clone (`--vcpkg`, or `VCPKG_ROOT`), and one the clone hasn't
is fetched by itself from the repository that `vcpkg-configuration.json` names: that commit and the
one file that's read, into a temporary folder that is removed. It stops with an error only when the
fetch fails too. A port of ours changed at the same version (a patch) may change its ops' bytes or
not: both versions pass ("How to add an op", "Versions"). Every op with a library is held to it, the
decompressors and OpenSSL's too: a raise there costs only a cache miss.

**Decompress, the same rules for every format** (`chain.h`):

- **No guessing:** *Format* says what's read. A stream that isn't it fails, and says what the bytes
  are when their header proves it: `notFormatIs` ("This isn't gzip: it starts with 78 9C, which is
  zlib's header": gzip, zlib, bzip2, xz, zstd, ZIP, 7z, `identify()`), else `notFormat` ("…it starts
  with 68 65 6C 6C"). A raw deflate stream has no header: one that fails in its first 8 bytes,
  which another format's header proves, is `notFormatIs` too. Nothing switches format by itself.
  The decision waits for the first 8 bytes (or the input's end), so the pieces can't change it.
- **Concatenated streams are read whole** where the format defines them: gzip members, bzip2
  streams, xz streams with the zero padding between them (in fours, the `.xz` format's section
  2.2; padding not in fours is `damaged`), zstd frames, skippable frames skipped. zlib, raw deflate
  and `.lzma` are one stream.
- **Bytes after the last stream fail,** naming their offset and how many (`trailing`, counted to
  the input's end), never ignored: "4 bytes after the last gzip stream, from byte 116, aren't gzip.
  Slice them off if they belong there". A stream's first bytes at the end, cut (`BZh`), are
  `truncated`.
- **A truncated stream** is `truncated` at the input's size; **a damaged one** is `damaged` at the
  offset where the decoder found it; **a wrong check** is `badCheck` with its name (gzip's CRC-32
  and ISIZE, zlib's ADLER-32, zstd's XXH64; xz's CRC32, CRC64 and SHA-256 and bzip2's CRCs are
  liblzma's and bzip2's data errors: `damaged`). The bytes before it aren't the node's value: the
  run fails.
- **The offsets don't depend on the pieces:** zlib-ng, bzip2 and liblzma take input as far as
  they've read; zstd takes it ahead into its own buffer and says nothing of where it is on an error,
  so the decoder feeds it one unit of the frame at a time (RFC 8878's magic, frame header, each
  block's header and body, the checksum; a skippable frame's header and data), and a failure's
  offset is that unit's end. One exception in zlib-ng: a zlib stream whose header asks for a
  preset dictionary (FDICT) returns `Z_NEED_DICT` before inflate counts the call's input, so its
  `damaged` offset is the header's FLG byte (the stream's start plus 1), not `total_in`; the
  other errors leave through inflate's common exit, which counts it. The chunk checks hold every
  error case to it.
- **Zstandard's window:** at most 128 MiB (`ZSTD_d_windowLogMax` 27, zstd's default without
  `--long`); a frame asking for more is `window`, naming the window its header asks for (read from
  its frame header descriptor and window descriptor, RFC 8878 3.1.1.1.2). **liblzma's memory:** at
  most 256 MiB on every platform (the same answer everywhere): a stream whose dictionary needs more
  is `dictionary`, naming what it needs.
- **Decompression bombs: *Most output*** (`maxOutput`, an advanced parameter, 4 GiB by default, 1
  byte to 1 TiB). The spec's `outputBudget` takes no parameter, so the op checks it: one byte past it
  is `mostOutput`, a `LimitError` naming it ("…Raise it if the data is meant to be this large: a
  few bytes that expand this far may be a decompression bomb"). The store's budget and spill still
  apply as for any op, and come first where they're smaller. **The default is 4 GiB on every
  platform** (16 GiB before): below the web worker's 8 GiB spill, so a bomb stops
  with *Most output*'s words everywhere, never the spill's (`limitSpill`, which named the disk).
  Anyone decompressing more raises it on the node.
  - **One definition:** every decompressor's and Extract file's *Most output* is
    `src-shared/ops/shared-params.json`'s `mostOutput` ("Shared parameters"), so its default and
    its maximum change in one place. The hovers name the default ("4 GiB by default, up to 1 TiB").
  - **Saved sheets:** a node is given every parameter's default when it's added, and the manifest
    saves a node's parameters as they are, so a sheet saved with 16 GiB reads 16 GiB again; a node
    added now holds 4 GiB. No `paramsVersion` bump: the stored form didn't change.
- **Streaming, not seekable:** a window far into the output reads from the start.

**A push bounded by its output** (`StreamingOp::pushSome`, `owes`; "Slices"). One 256 KiB piece of a
bzip2 bomb makes gigabytes, so a decompressor stops once it has written about the slice's room and
returns how much of its piece it took; the evaluator keeps the rest (`Stage::rest`), and the next
slice takes the stage's owed work first (the output it owes for input it took, then the rest),
before anything queued after it. A slice's budget counts what a stage wrote as well as what it
read. `push()` stays the whole piece's (the runner, a node run per item, a seek). Without it, a
bomb's first piece would run in one slice to *Most output*, and no preview, window or cancel could
get in on the web's one thread.

**Memory:** XZ preset 9 (and 9e) needs 65 MiB to decompress (its 64 MiB dictionary) and 674 MiB to
compress (liblzma's figure, 705,794,219 bytes: its match finder); preset 6 compresses in 94 MiB,
7 in 186, 8 in 370. Zstandard's largest window is 128 MiB, plus its block buffers. All of these are
an op's own memory ("The core"), counted in the store's budget. **In the web worker** (512 MiB in all, the store's budget 448
MiB), measured in Chrome Beta: XZ compresses at presets 0 to 8 (8 took its heap to 485 MB);
**preset 9 can't compress there at all**: it's XZ compress's `memoryNeed` ("This preset needs
705794219 bytes of memory to compress as xz, more than there is here (BinEye in a browser has 512
MB in all): choose a lower preset"). Idle results make room for it, so results kept from before never refuse a preset: `memoryNeed`
and `memory` are for what can't fit with nothing left to drop, said before anything is dropped, and
never a crash (`-sABORTING_MALLOC=0`).
Natively the ceiling is the desktop's limit on the engine process.

### Entropy and Byte frequency

- **Entropy** (`analyse.bytes.entropy`): bytes in, two outputs: *Entropy*, the whole value's Shannon
  entropy in bits per byte (0 to 8), a float number value; *Per block*, a list of numbers, one per
  block of *Block size* bytes (4,096 by default, 16 to 16 MiB), the last block as long as it is.
  Streaming: each block's counts are kept while it fills (four tables of 32-bit counters, so
  neighbouring equal bytes don't wait on one counter), then its entropy goes to the list and its
  counts to the whole's. An empty input: entropy 0, no blocks.
- **Byte frequency** (`analyse.bytes.frequency`): bytes in, a list of 256 numbers, each byte value's
  count (integer number values, the narrowest width). Streaming; an empty input gives 256 zeros.
- **The same bits on every platform** (`core/entropy.h`): H = Σ (c / n) log2(n / c) over the values
  seen, in the bytes' order, clamped to 0..8. A platform's `log2` may differ in its last bit
  (MSVC's, Apple's, musl's in WebAssembly), so the logarithm is IEEE's basic operations only:
  `frexp` (exact), then ln m = 2 atanh((m − 1) / (m + 1)) by 13 terms of its series, with no fused
  multiply-add (clang contracts `a * b + c` by default, the M4's case: `#pragma clang fp
  contract(off)` in the functions, gcc's `optimize("fp-contract=off")`). It's within a few units in
  the last place of the true value, 8 exactly for every value equally often and 0 for one value.
  `analyse-oracle.py` computes it the same way, step for step, and checks each value against
  `math.log2`'s within 10⁻¹².
- The lifting rule doesn't run either per item: Entropy gives a list, Byte frequency is a list (no
  lists of lists).

### Strings

**Strings** (`extract.strings.find`): the runs of printable characters, as GNU `strings` reads them by
default: 0x20 to 0x7E and tab. *Encoding*: ASCII (one byte a character), UTF-16LE (a printable byte
then 0, at either alignment, as `strings -el`), or Both, the runs in the order they start (ASCII
first at the same offset); *Shortest* 4 characters (1 to 1,024); *Most matches* (1,048,576).

- **Past *Most matches*** (version 2): Strings stops reading and gives the first
  *Most matches* runs on all three outputs, never an error (before, "More than 1048576 runs" on all
  three, which a large binary at *Shortest* 4 always hit). The run past the last one allowed is the
  sign: the last run given waits until the next run is found (then it's written with
  `"truncated": true` and `"stoppedAt"`, the offset where the first run not given starts, so every
  run before it is given and a Slice from there finds the rest) or until the input ends (then it's
  written as any other). *Count* is the count given, never an estimate. An internal output,
  *Truncated* (bool), says it for the node's status note ("The first 1,048,576 runs: the input has
  more. Raise Most matches or Shortest for the rest"), so the page never reads the record for it.
  A sheet saved with version 1 opens on version 2 as any sheet does (its node takes the op's
  version); its outputs on such an input are the first runs instead of the error.

- **Find all's outputs:** *Matches* (`record/match_record.h`: an array of the runs, each with its
  `text`, `start` and `end` in bytes and its `encoding`, `ascii` or `utf-16le`, its range the run's),
  *Values* (a list of the runs' bytes, slices of the input, nothing copied) and *Count*. So pins,
  counts and the highlight work as on Find all's, and its Matches count among the parsers
  (`parserOpIds`: a Tree view's row marks the run in a Hex view of the input).
- **Windowed, a whole op in steps** (about the slice's bytes a step), as Find bytes: its outputs
  share the input, which a streaming op can't. The input is read a span at a time, never whole;
  each run's state goes on from one span to the next, so a run across a chunk is found whole.
  UTF-16LE's two alignments can't overlap (a unit's second byte is 0, which no unit starts with),
  and an ASCII run can sit inside a UTF-16LE one (*Shortest* 1); the runs wait until no open run
  can start before them, so they come out in order.
- **Its cost is its record:** each run is a record object (its text again, its numbers, its
  encoding) and a list entry, so on text, where almost everything is a run, the outputs are about 5
  times the input (the speed table).

### The vectors

**Decompress** (`scripts/bitsmixer/compress-oracle.py`, Python's standard library):

- streams made by Python's `zlib`, `gzip`, `bz2` and `lzma`: every format, every level 0 to 9,
  every preset 0 to 9, every xz check, bzip2's block sizes 1, 5 and 9, each read back to its
  input; empty, 1 byte, a sentence, 4 KiB and 7 of random, 30,000 bytes of text, 70,000 zero
  bytes, past 1 MiB (2 MiB and 7 of a counter: its expected output a SHA-256);
- RFC 1950's, 1951's and 1952's edge cases made by hand: a stored block, a stored block and an empty
  final one, fixed and dynamic Huffman, an empty stream, a reserved block type, NLEN not LEN's
  complement, every gzip header field (FTEXT, FHCRC, FEXTRA, FNAME, FCOMMENT), a wrong header CRC,
  a wrong CRC-32, ISIZE and ADLER-32;
- concatenated members and streams (an empty member between two, three empty ones, members at
  levels 1 and 9; xz with padding between and after, padding not in fours), trailing bytes (text,
  512 zero bytes, a newline, `BZ`), truncation at every byte of a short stream, another format's
  header, *Most output* exceeded and met exactly;
- the formats' own test files (SOURCES.md): xz's `tests/files` (94: the good ones as Python reads
  them, the bad and unsupported ones and lzip's as errors), bzip2's `sample1-3.bz2` with their
  `.ref`, zstd's golden decompression files (4) and its error files (3);
- **Zstandard has no oracle** in Python 3.11 (3.14's `compression.zstd` isn't here), as BLAKE3 has
  none: its frames are made by hand from RFC 8878 (raw and RLE blocks, a window or a content size of
  1, 2, 4 and 8 bytes, skippable frames, XXH64, written in the oracle and checked against XXH64's
  published values first), and its golden files are read by the oracle's own reader of raw, RLE and
  literals-only blocks;
- every expected failure is one Python (or the oracle's reader) refuses too; Most output and zstd's
  window are the op's own limits. 990 decompress cases, 0 different.

**Compress is proven by round trips, never by its bytes:** each case has `back` (a vectors case's
new field: the output through that op must give the main input again) and no expected bytes. The
runner writes each output to `BM_COMPRESS_OUT`, and `compress-oracle.py --outputs` decompresses it
with Python's `zlib`, `gzip`, `bz2` and `lzma` back to its input, and checks gzip's header (no flags,
MTIME 0, OS 255), xz's check id and bzip2's block size (Zstandard: its magic and checksum flag; its
bytes come back through our decompressor only). Every format, level, preset, check and block size,
inputs from empty to 2 MiB of a counter and 1.5 MiB of random; zstd's golden-compression files at
levels 1, 3 and 19. 176 outputs, 0 different; each compressed size is printed. Native and
WebAssembly, Windows, the M4 and Ubuntu give the same compressed bytes.

**The generated text**: the vectors' `generate` has a pattern `words`: text-like bytes,
words of a fixed list of 64 picked by `random`'s bytes two at a time (`lib/generate.mjs`,
`vectors.cpp`, the oracles), so a compressor's input past 1 MiB isn't committed.

**Entropy, Byte frequency and Strings** (`scripts/bitsmixer/analyse-oracle.py`): empty, one byte
value, all 256 equally, two values, a sentence in blocks of 16 (the last short) and in one block
larger than it, exactly 16 bytes, 17, random, plain then random, past 1 MiB of random and of a
counter; Byte frequency's counts past 16 bits; Strings' runs at 4 KiB boundaries (ASCII, and
UTF-16LE at an odd offset), *Shortest* exactly, tabs, line feeds, UTF-16LE at both alignments, a
high byte that ends a run, both encodings in order, ASCII inside UTF-16LE, *Most matches* (the first
runs, *Truncated*, the last run's `truncated` and `stoppedAt` in *Matches*, at 1, 2 and 3, both
encodings at one start, a last run at the input's end, across 4 KiB boundaries, 1,000 of past 1 MiB
of random, and exactly all of them). 49 cases.

**Fuzz:** the target `compress` (`tests/fuzz_compress.cpp`, `bm-fuzz-compress`): round trips whole
and in pieces for every format at a level from the fuzzer's bytes (the compression the same bytes
both ways, the decompression the input again); hostile bytes into every decompressor with *Most
output* at 1 MiB, the same outcome whole and in pieces (its error and its values) and never past
1 MiB. It runs with every op when the core changes, and alone when its harness,
`bineye/compress/` or the compression ops change.

### Speed

`--bench-compress <out.json> [--bench-mib <n>]` in the runner (`tests/compress_bench.cpp`), never in
CI: two inputs of 64 MiB, text-like (`words`) and random; each op in rounds of them, each round's
output dropped, until 1 GiB or 20 s, whichever comes first (the slowest levels make 1 to 3 MB/s);
each compressor at its fastest, default and slowest level (MB/s of input), each decompressor of its
default level's output (MB/s of output), Entropy, Byte frequency and Strings (Both) (MB/s of
input); natively, a 64 KiB window at 1 GiB of a 2 GiB output (2 GiB of zero bytes compressed at the
fastest level, then the evaluator's request, its value spilling).

Measured on 2026-11-25: Windows on the Xeon w7-3465X, the M4 Pro (macOS), Ubuntu 24.04 in the
Hyper-V VM on the same Xeon, and the WebAssembly runner in Node 26 on the Xeon. MB/s; a compressor's
of its input, a decompressor's of its output. The text is the generated `words` (64 words: very
repetitive, so the match finders work hard at their slower levels).

| Case | Xeon, Windows | M4 Pro | Xeon, Ubuntu VM | WebAssembly (Node 26, Xeon) |
| --- | ---: | ---: | ---: | ---: |
| gzip compress level 1, text | 249.9 | 497.6 | 250.0 | 245.5 |
| gzip compress level 6, text | 22.0 | 74.0 | 22.9 | 19.2 |
| gzip compress level 9, text | 11.8 | 32.6 | 11.4 | 10.5 |
| gzip decompress (of level 6), text | 700.6 | 977.6 | 566.1 | 453.3 |
| bzip2 compress blockSize 1, text | 12.7 | 26.0 | 12.2 | 11.4 |
| bzip2 compress blockSize 9, text | 11.3 | 23.9 | 12.7 | 10.0 |
| bzip2 decompress (of blockSize 9), text | 24.0 | 74.3 | 26.1 | 22.3 |
| xz compress preset 0, text | 19.7 | 47.1 | 20.3 | 16.7 |
| xz compress preset 6, text | 1.0 | 2.8 | 1.0 | 1.0 |
| xz compress preset 9, text | 0.8 | 1.9 | 0.8 | 0.8 |
| xz decompress (of preset 6), text | 106.3 | 195.0 | 141.9 | 97.3 |
| zstd compress level 1, text | 205.7 | 446.0 | 239.8 | 175.5 |
| zstd compress level 3, text | 186.7 | 395.5 | 214.3 | 181.9 |
| zstd compress level 19, text | 1.1 | 3.0 | 1.2 | 1.2 |
| zstd decompress (of level 3), text | 485.4 | 1,230.0 | 555.1 | 481.6 |
| Entropy, text | 1,496.5 | 3,410.0 | 1,764.7 | 1,486.6 |
| Byte frequency, text | 2,542.0 | 4,649.0 | 2,571.9 | 2,192.6 |
| Strings, text | 48.5 | 92.9 | 70.6 | 40.9 |
| gzip compress level 1, random | 74.7 | 156.6 | 82.8 | 77.3 |
| gzip compress level 6, random | 34.8 | 86.6 | 37.2 | 41.5 |
| gzip compress level 9, random | 41.3 | 73.1 | 44.8 | 36.6 |
| gzip decompress (of level 6), random | 2,629.5 | 6,088.9 | 1,835.7 | 2,700.6 |
| bzip2 compress blockSize 1, random | 9.3 | 16.7 | 8.3 | 10.0 |
| bzip2 compress blockSize 9, random | 8.7 | 16.8 | 7.9 | 8.9 |
| bzip2 decompress (of blockSize 9), random | 13.4 | 35.0 | 15.2 | 13.7 |
| xz compress preset 0, random | 5.9 | 15.0 | 5.9 | 6.8 |
| xz compress preset 6, random | 2.2 | 5.5 | 2.2 | 2.3 |
| xz compress preset 9, random | 2.0 | 4.0 | 2.0 | 1.9 |
| xz decompress (of preset 6), random | 1,884.1 | 1,235.4 | 1,635.7 | 746.6 |
| zstd compress level 1, random | 1,269.4 | 3,653.6 | 1,087.1 | 1,530.5 |
| zstd compress level 3, random | 1,018.4 | 3,196.4 | 973.3 | 1,232.6 |
| zstd compress level 19, random | 4.6 | 10.9 | 4.7 | 3.7 |
| zstd decompress (of level 3), random | 677.6 | 1,682.7 | 608.5 | 1,148.1 |
| Entropy, random | 640.2 | 2,062.3 | 716.6 | 552.4 |
| Byte frequency, random | 2,607.3 | 5,176.8 | 2,730.5 | 2,357.0 |
| Strings, random | 59.8 | 135.0 | 78.8 | 42.3 |

**A 64 KiB window at 1 GiB of a 2 GiB output**, in ms, natively (the bench: the evaluator, its value spilling): Xeon, Windows: gzip 1241, xz 3286, zstd 1269; M4 Pro: gzip 367, xz 1725, zstd 291; Xeon, Ubuntu VM: gzip 871, xz 2873, zstd 1009; in WebAssembly, in Chrome Beta 159 (the web worker; 2 × 1 GiB of zeros concatenated, compressed at the fastest level and cached first): gzip 1,199, xz 3,454, zstd 971.

- **The slowest levels can't do 1 GiB in a run:** xz -6 and -9 and zstd -19 make about 1 MB/s on
  this text (1 GiB would take 15 minutes); the bench stops at 20 s and says how much it did.
- **WebAssembly is within about 20 % of the Xeon natively** in most cases (faster in zstd on random
  data), and well behind in xz's decompression of random data (747 MB/s against 1,884) and gzip's
  of text (453 against 701).
- **Strings is its record:** on this text nearly every line is a run, and the outputs (the record's
  objects, each with its text again, and the list's index) are about 5 times the input.


### The WebAssembly growth

The worker's `.wasm` (gzip -9), measured by builds: the whole tree, each part's ops left out in turn
(`build-engine.mjs --exclude`), and the tree before them (`3b6adfa4`). Each op calls its own
library's factory, so leaving a library's two ops out leaves its library out.

| Part | Its share, gzipped |
| --- | --- |
| Zstandard (zstd 1.5.7: every level's compressor, its decompressor, and its legacy formats' decoders, which vcpkg's port builds in and the op never reaches) | 152.3 KB |
| XZ (liblzma 5.8.4) | 53.1 KB |
| Deflate (zlib-ng 2.3.3) | 34.0 KB |
| bzip2 (1.0.8) | 25.9 KB |
| the eight compression ops together (`compress/`'s shared part counted once) | 273.8 KB |
| Strings | 1.3 KB |
| Entropy and Byte frequency | 1.2 KB |
| the engine's own changes (the bounded push, the store's allocation and spill extents) | 2.0 KB |
| before (1,440,928) → after (1,721,771) | **+280.8 KB** |

zstd's legacy decoders (`ZSTD_LEGACY_SUPPORT=1` in vcpkg's port) are dead code here: the op reads
only RFC 8878's frames.

**zstd without them.** An overlay of vcpkg's zstd port
(`src-shared/cpp/vcpkg-ports/zstd`, "vcpkg overlays" below) builds it with
`ZSTD_LEGACY_SUPPORT=0` and `ZSTD_MULTITHREAD_SUPPORT=0`, on every triplet. Each option's saving,
alone against vcpkg's port, of the worker gzipped: the legacy decoders 24,485 bytes, the
multithreaded compressor 6,067 bytes; the dictionary builder (`ZSTD_BUILD_DICTBUILDER=0`) 4 bytes,
so it isn't kept (the linker drops it already). The worker: **1,747,979 → 1,717,381 bytes** gzipped
with both (−30.6 KB; zstd's share 152.3 → about 122 KB). The compressed bytes and every vector are
as before: the decoder never let an old frame reach zstd (`magicMatch`: a frame's or a skippable
frame's magic only), and no vector is in a legacy format.


## Archives

`bitsmixer-nodes.md` row 49 and `cyberchef-parity.md`'s Zip/Unzip and Tar/Untar: two ops in the
`compress` category, on BinEye's own readers of ZIP (APPNOTE 6.3.10) and tar (POSIX.1-2017's ustar
and pax, and GNU's long names) in `src-shared/cpp/bineye/compress/` (`archive.h`, `zip.cpp`,
`tar.cpp`). No new library: an entry's data goes through the decompressors' decoders ("Compression,
Entropy and Strings").

| Op | Id | Parameters (default first) |
| --- | --- | --- |
| List archive | `compress.archive.list` | *Format* Detect, ZIP, tar; *Most entries* 1,000,000 (1 to 16,777,216, advanced) |
| Extract file | `compress.archive.extract` | *Format*; *Entry* (a name, a text with a port); *Occurrence* 1; *Most entries*; *Most output* 4 GiB (1 byte to 1 TiB, advanced); the **Password** input |

**The rules both keep:**

- **Nothing is written to a disk.** A name is only a name: `../`, an absolute path or a drive
  letter mean nothing here.
- **No guessing:** *Format* says what's read, and nothing switches it. Bytes that aren't the format
  fail, and say what the header proves (`notFormatIs`, "This isn't a ZIP: it starts with 1F 8B 08
  00 00 00 00 00, gzip"; `identify()`), else `notFormat`. A tar or a ZIP is named by Detect's own
  signatures (`notFormatTar`, `notFormatZip`, "Detect" below).
- **No recovery:** a ZIP is read from its central directory only. With no end record it fails
  (`noEnd`): scanning for local headers would be forensic recovery, which BitsMixer doesn't do.
- **Every failure names its offset** in the archive (or, past the index, the entry's name).

### List archive

Strings' shape, port for port: **Entries** (a record of matches, `record/match_record.h`: an array
of the entries in the archive's order, each object's range its data in the archive, so a Tree
view's row highlights the data in a Hex view, and the op counts among the parsers), **Names** (a
list of texts) and **Count**. Each entry's members, in this order:

| Member | ZIP | tar |
| --- | --- | --- |
| `name` | the full path, as stored: UTF-8 when bit 11 is set, else the Unicode path field (0x7075) when its CRC-32 is the header name's, else IBM 437 (APPNOTE's appendix D) | the GNU long name (`L`), else ustar's prefix and name (the prefix in a POSIX header only), pax's `path` over either |
| `kind` | `folder` (a name ending in `/`), `link` (Unix's `S_IFLNK` in the external attributes, made by Unix or OS X), else `file` | `file` (0, 7, NUL, any unknown typeflag, as POSIX says), `folder` (5, or NUL with a `/`), `link` (1 and 2), `special` (3, 4, 6: devices and FIFOs) |
| `target` | links only: the entry's data, read when it's at most 64 KiB, its method read here, UTF-8 and its CRC-32 holds; else `null` (not read, never a guess) | links only: the link name (GNU's `K`, pax's `linkpath`) |
| `size` | the central directory's, or ZIP64's | the header's (octal or base-256), or pax's `size` |
| `compressedSize` | the central directory's | (none) |
| `method` | `stored`, `deflate`, `bzip2`, `lzma`, `zstd`, `xz` (0, 8, 12, 14, 93, 95), else its number | `stored` (GNU's sparse `S`: `sparse`) |
| `modified` | the extended timestamp (0x5455) in UTC, `2023-11-14T22:13:20Z`; else the DOS time as stored, with no zone (`2024-05-06T07:08:10`), the local time where it was made: the hover says so | the mtime in UTC; pax's with its fraction's digits as given (`2020-09-13T12:26:40.5Z`) |
| `crc32` | 8 hex digits, `9DB55CD3` | (none) |
| `encrypted` | bit 0 | (none) |
| `start`, `end` | the data's first byte and the byte past its last (a ZIP's after its local header) | |

A whole op in steps (an entry at a time, 256 bytes of the budget each and the bytes read). *Most
entries* is a `LimitError` (`limitEntries`), as the parsers' *Most values*. On a list of archives only
*Count* has a value.

### ZIP

- **The end record** is searched backwards from the end over its comment (at most 65,535 + 22
  bytes): the last signature whose comment reaches the archive's end exactly. ZIP64's locator just
  before it, when it's there, names the ZIP64 end record, whose values are taken.
- **Its checks, each an error in words:** a split archive's part (`multiDisk`: a disk number other
  than 0); a central directory outside the area before the end records (`cdOutside`); a central
  header that isn't one (`cdHeader`); a count that isn't the end record's (`cdCount`); a ZIP64
  record or field that isn't one or is cut (`zip64`); an extra field past its length
  (`extraField`, as Python's zipfile has it); a name that says UTF-8 and isn't (`nameNotUtf8`).
- **Bytes before the ZIP** (a self-extracting program) move every offset. unzip and Python's
  zipfile shift them; here that's a guess, so it's said instead (`cdShifted`: the central
  directory is N bytes later than its end record says).
- **A local header** is read only to find where an entry's data starts (`localHeader` when it isn't
  one); the data must end before the central directory (`dataOutside`). List archive reads every
  entry's; Extract file only its own.
- **Data descriptors** (bit 3) aren't read: the central directory's sizes and CRC-32 are.
- **ZIP64's extra field** (0x0001) holds the 8-byte values of the fields that are 0xFFFFFFFF, in
  APPNOTE's order (4.5.3).

### tar

- **Each header's checksum** is checked: the unsigned sum POSIX gives, or the signed one old tars
  wrote, as Python's tarfile and GNU tar take either. A bad first header means it isn't a tar
  (`notFormat`); a later one is `tarChecksum`, with its offset.
- **Numbers:** octal, up to the first NUL, spaces around it (tarfile's rule), or GNU's base-256
  (first byte 0x80, or 0xFF negative: an mtime before 1970). Anything else is `tarNumber` (the
  field and the header's offset).
- **pax:** an extended header (`x`) sets the next entry's `path`, `size`, `mtime` and `linkpath`;
  a global one (`g`) every entry's after it, an entry's own over it; an empty value takes a key
  away. A record that isn't `<length> <key>=<value>\n` is `tarPax`. GNU's `L` and `K` give the
  next entry's long name and link. These headers may hold 1 MiB at most (`tarLong`).
- **The end:** two zero blocks; what follows them isn't read (tar pads its records with zeros).
  Data that ends right after a complete entry (its data padded to 512) is taken without them.
  Anything else is `tarTruncated`, with the offset of the header or entry it cuts; a zero block
  with a header after it is `tarLoneZero`.
- **Names are read as UTF-8:** one that isn't fails (`nameNotUtf8`), rather than be shown as
  something it isn't.

### Extract file

- **The entry:** the *Occurrence*-th whose name is *Entry*, byte for byte. The whole index is read
  first, as List archive reads it, so a broken one fails the same way in both. A name held twice
  isn't a guess: *Occurrence* 1 is the first in the archive's order, and the hover says so. A name
  not there is `notFound` (or `notFoundOccurrence`, with how many there are); no *Entry*,
  `noEntry`.
- **What it can't give, in words:** a folder (`folder`), a link (`link`, "a link to …", or
  `linkUnread` when its target isn't read), a device or FIFO (`special`), an encrypted entry
  (`encrypted`: not read here), GNU's sparse file (`sparse`), a method not read here by its name
  and number (`method`: Deflate64 (9), PPMd (98), WinZip's AES (99) and APPNOTE's others) or by its
  number alone (`methodUnknown`).
- **ZIP's LZMA (14)** is APPNOTE 5.8.8's: a 2-byte version, the properties' size (5), the
  properties, then the data. The `.lzma` decoder reads it, given the 13-byte header made from them,
  its size unknown when bit 1 says the end marker is there. Its failures' offsets are the
  archive's.
- **Integrity:** an entry's output is held to its size as it comes (more is `sizeMore` at once, so a
  bomb stops at the size the archive gives; fewer is `sizeLess`), and to its CRC-32 at the end
  (`badCrc`, the two values). A decoder's failure is the entry's, at the archive's offset
  (`damaged`, `truncated`, `trailing`, `notMethod`, `badCheck`), and the decoders' limits stay
  (`window`, `dictionary`, `memory`). A stored ZIP entry's two sizes must be one (`storedSizes`).
- ***Most output*** (4 GiB) is checked before anything is read: an entry whose size is past it
  fails at once (`mostOutputSize`), and no entry gives more than its size.
- **A stored entry** (ZIP's method 0, every tar entry) is a range of the archive: the output shares
  the archive's chunks (no copy). A run checks a ZIP entry's CRC-32, a span at a time.
- **A whole op:** its output is published when its run ends, so a run never shows a byte of an
  entry whose check fails.
- **Seekable:** a window of a stored entry is read straight from the archive (`readWindow`), with
  no run. Its CRC-32 is a run's to check: a window before a damaged byte is shown, as a
  decompressor's preview before its failure is. A compressed entry's windows are declined
  (below), since each would decompress from the start; its value is run once, and its windows come
  from it. `windowSize` is the entry's size from the index in both cases.
- It runs per item (the lifting rule: 42 of its vectors as lists of three), so a list of names
  wired into *Entry* extracts each.

### A window a seekable whole op declines (`readWindow` false)

`WholeOp::readWindow` may say false ("it can't for this run"):

- **The evaluator's seek job** that gets false hands its ticket to a run of the value (`attach`,
  what a request that can't seek does) and remembers the value's key (`declinedSeeks`, pruned with
  the graph's keys), so that value's later windows don't try to seek.
- **`runFrom`** returns nothing for a declined window, and the runner's seek check passes it over:
  the window size must still be the output's.
- `graphs/archive.json` holds it to that: a stored entry's window is one seek and no run; a deflated
  one's is one seek, declined, and one run; its next window neither.

### The vectors

`scripts/bitsmixer/archive-oracle.py` (Python's standard library only; `--write` writes them, without
it the files are checked to be what it writes):

- **ZIP**, made by Python's zipfile: every method it writes (stored, deflate, bzip2, lzma), deflate's
  levels, ZIP64 (`force_zip64`'s local headers, and ZIP64's end records and extra fields made by
  rewriting an archive), a 65,535-byte comment, data descriptors (written to an unseekable stream),
  names in UTF-8 and IBM 437, folders, Unix links, a name held twice, an empty archive, an empty
  file, DOS's first and last dates. Listings are compared field by field with zipfile's reading,
  extractions with `zipfile.read`.
- **What Python 3.11's zipfile doesn't read** is read by the script itself by APPNOTE's rules: the
  extended timestamp, the Unicode path field (a right and a wrong CRC), links.
- **zstd and xz entries** (`ours.zip`): their data is the Zstandard and XZ compress ops' own output
  (the runner's `BM_COMPRESS_OUT`; `--frames <dir>` rebuilds it). Python's lzma reads the xz ones;
  the zstd ones are proven by the round trip (Python 3.11 has no zstd).
- **tar**, made by tarfile: ustar (a name in its prefix), GNU (long names and links, base-256 for a
  size and an mtime before 1970), pax (long and UTF-8 names, mtimes with fractions, before 1970, a
  global header, a size over the header's), an empty archive, one with its record's padding, one
  that ends right after its entry.
- **Made by hand:** an encrypted entry, Deflate64's, PPMd's and an unnamed method's numbers,
  truncation at each structure, a central directory outside the data, a bad tar checksum, octal
  garbage, and the other errors above. Each expected failure is one Python refuses too, or a rule
  of the format it doesn't keep (the script says which: zipfile doesn't compare the count, a
  stored entry's two sizes, an entry's size with what it reads, or the ZIP64 locator's offset;
  tarfile stops without a word at a bad header past the first).
- **Large ones are generated:** a stored entry of 2 MiB and 7 is the archive's headers around the
  runner's `words` (a vector value's new `concat`: parts one after another). Each archive is a file
  in both ops' vectors folders (a folder's cases name only its own files), about 400 KB each.
- **A record's expected value** is a JSON value (`{"json": …}`, new in the runner): the output is
  written as minified JSON by the engine's own writer (`record/format.h`) and compared as JSON
  values, member by member.

225 cases: List archive 79, Extract file 146.

**Fuzz:** the target `archive` (`tests/fuzz_archive.cpp`, `bm-fuzz-archive`): List archive of hostile
bytes as ZIP and tar, whole and on a rope cut at places, the same outcome both ways; then Extract
file of the first 8 names (an occurrence from the input) with *Most output* at 1 MiB, the same
outcome on a cut rope, at most 1 MiB, the listed size, and each window the op gives equal to the
run's. Seeded with the vectors' archives.

### Speed

`--bench-archive <out.json> [--bench-mib <n>]` in the runner (`tests/archive_bench.cpp`), never in
CI. Natively on Windows (the Xeon, MSVC), the M4 (clang) and Ubuntu (the Hyper-V VM on the Xeon,
gcc); WebAssembly in Node 26 on the Xeon.

| Case | Windows | M4 | Ubuntu VM | wasm |
| --- | --- | --- | --- | --- |
| List archive, a ZIP of 20,000 entries (2.7 MB; the best of 5 runs) | 48 ms | 22 ms | 35 ms | 57 ms |
| List archive, a tar of 20,000 entries (20.5 MB) | 42 ms | 20 ms | 37 ms | 59 ms |
| Extract file, a stored entry of 1 GiB (its CRC-32; the output shares the archive) | 1,732 MB/s | 2,478 MB/s | 2,044 MB/s | 1,562 MB/s |
| A 64 KiB window at its middle (a seek: no run) | 0.2 ms | under 0.1 ms | 0.1 ms | 0.2 ms |
| Extract file, a deflated entry (64 MiB of `words` at level 6, in rounds to 1 GiB) | 524 MB/s | 724 MB/s | 475 MB/s | 407 MB/s |

- **The 1 GiB stored entry is real:** its archive is a 64 MiB round of `words` shared 16 times, so
  neither it nor the output (which shares it) needs memory.
- **The deflated one runs in rounds:** a 1 GiB output would need the spill past the bench's store,
  as the decompressors' rounds do. Its rate is the output's, Deflate decompress's own
  (701 MB/s natively) with the CRC-32 and the size checks on top.
- **Listing a ZIP costs its local headers:** List archive reads each one (20,000 random reads of
  30 bytes) for where the data starts.

### The WebAssembly growth

The worker's `.wasm` (gzip -9), built from `3d00e409` (the tree before them) and with them:
1,721,595 → 1,748,082 bytes, **+26,487 (26.5 KB)**. No new library: the four decompressors were
linked already. The growth is the two ops, the ZIP and tar readers, the evaluator's declined seek,
and `MatchRecord`'s bool.

### Detect

*Format* has a third value, **Detect**, first and the default (List archive and Extract file,
version 2). A saved node keeps its stored *Format*: the page stores every parameter, so no
`paramsVersion` bump.

- **Fixed signatures only** (`archive::detect`, `archive.cpp`), nothing guessed: it reads the
  first 512 bytes and the last 65,557 at most.
  - **tar:** block 0 is a header whose checksum holds (the unsigned or the signed sum), with
    ustar's magic (`ustar\0`) or GNU's (`ustar  \0`) at 257 (`tarSignature`, `tar.cpp`).
  - **ZIP:** the end record, found as the ZIP reader finds it (`zipEndRecord`, `zip.cpp`: the
    last whose comment reaches the end exactly).
  - **Both** (a tar whose last member is a ZIP whose comment is the tar's padding): `detectBoth`,
    asking to choose, naming both.
  - **Neither:** `detectNone` (`detectNoneIs` with what `identify()` proves, such as gzip), which
    says what the start is and that an old tar, from before ustar, has no signature and needs
    *tar* chosen. A ZIP's local header at 0 with no end record keeps the ZIP reader's `noEnd`.
- **The explicit choices name what they see:** ZIP chosen on a tar is `notFormatTar` ("This
  isn't a ZIP: it's a tar (ustar header at 0)"), tar chosen on a ZIP `notFormatZip` ("…: it's a
  ZIP (its end record at 683)"), by the same signatures.
- **What Detect found** is shown on the node from an internal op, **Archive format**
  (`compress.archive.detect`: `zip`, `tar-ustar` or `tar-gnu`), which the page adds on the same
  input (`graph-glue.ts`, `archiveDetectId`), as Decode text's Detect encoding.
- **Vectors:** every 141 archive whose signature Python finds as its format is a Detect case with
  the explicit run's result (List archive 79 → 218 cases, Extract file 146 → 381, with part 3's);
  hand-made: both, neither (text, gzip), an old v7 tar (no magic, the checksum made again: tar
  reads it, Detect refuses it), a cut ZIP, empty. The signatures are Python's own checks
  (`tarfile.nti`, `tarfile.calc_chksums`, the end record's layout with `zipfile.is_zipfile`
  agreeing).

### Encrypted ZIP entries

Extract file (version 2) has a **Password** input (bytes, optional): an input, not a parameter, so
the op never stores it. A text wired in is its UTF-8 bytes (the Encode text chip, its encoding the
user's). Unwired, or empty, is no password.

| Scheme | How it's read | A wrong password |
| --- | --- | --- |
| Traditional PKWARE ("ZipCrypto", APPNOTE 6.1) | three keys from the password through CRC-32's table (`compress/zip_crypt.h`, our own code); a 12-byte header whose last byte is the CRC-32's high byte, or the DOS time's with bit 3 | `wrongPassword`, "Wrong password, or … is damaged", for the check byte and for anything that fails after it (the check passes 1 time in 256: the CRC-32 or the decoder catches it) |
| WinZip AES, AE-1 and AE-2 (method 99, extra field 0x9901), AES-128, 192, 256 | the salt (8, 12, 16 bytes), PBKDF2-HMAC-SHA1 at 1,000 rounds for the AES key, the HMAC key and the 2-byte verifier; AES-CTR with WinZip's little-endian counter from 1 (OpenSSL's AES-ECB on counter blocks made here); the 10-byte HMAC-SHA1 of the encrypted data | `wrongPasswordAes` at the verifier; `badMac` when the code fails |

- **The checks before bytes:** AES's code is checked in a pass over the encrypted data before
  anything is decrypted, so a damaged entry never reaches a decompressor. Extract file is a whole
  op: nothing of a run that fails is published (as GCM's `holdOutput` holds a streaming op's).
  AE-1 keeps the CRC-32 too; AE-2 has none (its field is 0).
- **Then the real method** (stored, deflate, …) through the same decoders. An encrypted stored
  entry is decrypted, so it's neither shared nor seekable: its window is declined.
- **Not read, in words:** PKWARE's strong encryption (bit 6, or the 0x0017 field:
  `strongEncryption`), an encrypted central directory (bit 13 on the local header at 0 with a
  central directory that isn't one: `encryptedDirectory`), method 99 without its field
  (`aesField`), an entry shorter than its encryption's header and code (`encryptedShort`), no
  password (`noPassword`, naming the scheme).
- **List archive** (version 2) gives a new member, `encryption`: none, zipcrypto, aes-128, aes-192,
  aes-256 or strong; `encrypted` is as it was. An AES entry's `method` is the one under its
  encryption.
- **Libraries:** OpenSSL's AES and SHA-1 (already linked), `hash/digest.h`'s HMAC and PBKDF2 on
  them.
- **Extract file's bypass** is declared (`passThrough` in → out): the Password input made it two
  ports, and its bypass and Repeat stay the archive's.
- **Oracles** (`archive-oracle.py`): ZipCrypto archives written by the script's own small writer
  (`zw`, `zlib.crc32` driving the keys), each read back by `zipfile` with its password, bit 3
  included; WinZip AES written with `cipher-oracle.py`'s own AES (its FIPS 197 and SP 800-38A
  self-test first), `hashlib.pbkdf2_hmac` and `hmac`, at AE-1 and AE-2 and the three strengths,
  each decrypted back with every check. Real tools' archives in `scripts/bitsmixer/archive-tools/`
  (`tools.json` says which): Info-ZIP's `zip -P` on macOS (ZipCrypto, its data descriptors, a pipe)
  and 7-Zip 24.09's AES-256, AES-128 and ZipCrypto. 7-Zip also tests the script's own archives.
  Hand-made: wrong passwords for each scheme (one that passes ZipCrypto's check byte, found by
  trying), a damaged code, damaged data, a damaged CRC-32 (AE-1 and ZipCrypto with bit 3), a cut
  salt and header, strong encryption's bit, method 99 without its field, an encrypted central
  directory. The fuzz target `archive` gives a password from its parameter bytes, and reads with
  Detect.

## 7z and RAR

List archive and Extract file read 7z, RAR5 and RAR 1.5 to 4.x too. Their **indexes are the
engine's own** (`bineye/compress/sevenzip.cpp`, `rar.cpp`), as ZIP's and tar's are: every member of
the listing, every failure and its offset. **Their data is libarchive's** (3.8.9: its 7z, RAR and
RAR5 readers, built from their source in `src-shared/cpp/libarchive`, BSD-2-Clause), through
callbacks over the rope (`bineye/compress/libarchive_data.h`). No op is added: *Format* gains 7z
and RAR (`sevenZip`, `rar`), and the ops' versions are 3 (Archive format's 2).

### The choice: measured

Both candidates were linked into the web worker with a probe that lists every entry and reads its
data (`bm-engine-worker.wasm`, Release, gzip -9; the same tree, a probe file only):

| Linked | gzipped | growth |
| --- | --- | --- |
| nothing (the worker as it is) | 1,763,504 | |
| libarchive: 7z, RAR and RAR5 | 1,822,220 | +58,716 |
| libarchive: RAR and RAR5 | 1,811,682 | +48,178 |
| libarchive: 7z | 1,798,565 | +35,061 |
| the LZMA SDK 26.06's 7z (`7zArcIn`, `7zDec`, LzmaDec, Lzma2Dec, PPMd, BCJ2, the branch filters, Delta) | 1,780,902 | +17,398 |
| the LZMA SDK's 7z, libarchive's RAR and RAR5 | 1,830,365 | +66,861 |

**libarchive for both:** smaller together (its readers share its core, about 24.5 KB, and its 7z
decodes LZMA and LZMA2 with the engine's liblzma where the SDK brings its own decoder), and more
complete: the SDK's C reader has no BZip2 or Deflate and decodes a whole block into memory, where
libarchive streams.

**Its record isn't enough, so the index is the engine's.** libarchive's entries carry a name, a
mode, a size and times only: no method, packed size, CRC-32, block or offset, and its RAR readers
skip comments and recovery records. Its names are converted to the locale's character set and
normalized (NFC; NFD on macOS), so they aren't as stored and differ between platforms. The engine
reads the headers itself, from 7zFormat.txt and RARLAB's technote, and asks libarchive only for an
entry's bytes, by its place in the archive (`ordinal`): libarchive's order is the archive's, as the
index's is, and each file's size is checked against the index's on the way.

**Built from its source, not through vcpkg** (`src-shared/cpp/libarchive/README.md`): vcpkg's port
builds every format and writer (no switch in libarchive's CMake; the desktop's Windows triplet makes
it a DLL, which keeps them all), depends on zlib, and has no license field. Here only the 17 files
the three readers link are built (no writer, no other format or filter, no disk access), on a
hand-made configuration (`PLATFORM_CONFIG_H`). `check-vcpkg-overlays.mjs` holds them to the
release at vcpkg's baseline (`SOURCE.json`: its version and tarball SHA-512 are the port's, each
file's SHA-256; `--libarchive-tarball` compares each with the tarball's), and `check-licenses.mjs`
reads its license.

**Deflate in a 7z** goes to the engine's zlib-ng: libarchive's 7z reader calls zlib's inflate, and
`include/zlib.h` maps its five calls onto zlib-ng's own (`zng_inflateInit2`, `zng_inflate`,
`zng_inflateReset`, `zng_inflateEnd`, `zng_crc32_z`; `zng_stream` has `z_stream`'s members). zlib-ng's
compatible API is a switch of its whole build, so it can't sit beside the engine's own. liblzma
decodes LZMA, LZMA2 and the branch filters; bzip2, BZip2; libarchive's own code PPMd, BCJ2 and RAR's
algorithms.

### 7z's index (7zFormat.txt)

- **The signature header** (32 bytes): version 0 only (`szVersion`), its CRC-32 (`szStartCrc`),
  the header's offset and size inside the archive (`szHeaderOutside`, which is also what the first
  volume of a split 7z gives: its words say so), the header's CRC-32 (`szHeaderCrc`).
- **A packed header** (kEncodedHeader, 7-Zip's default) is one folder of LZMA, LZMA2 or Copy, its
  chain followed by the bind pairs: unpacked with liblzma's raw decoder (`szHeaderMethod`,
  `szHeaderDamaged`). It and a plain one may hold 128 MiB at most (`szHeaderLarge`, a
  `LimitError`).
- **The header:** the streams (pack info, folders with their coders, bind pairs, packed streams and
  unpack sizes, substreams with their sizes and CRCs), then the files (empty streams, empty files,
  anti-items, names, modification times, attributes). Anything that isn't one fails with its
  offset (`szHeader`), or, in a packed header, with where the packed data starts and the byte of
  the unpacked header (`szPacked`). Folders, names or times in another stream (External) aren't
  read. More files than the header has bytes is refused before anything is allocated.
- **The entry:** a folder by its attribute or an empty stream that isn't an empty file; a link by
  Unix's mode in the attribute's high half (its target isn't read: `null`); the name in UTF-16LE,
  given in UTF-8 as stored (7-Zip stores `/`; a lone surrogate fails); the time from its FILETIME in
  UTC; the CRC-32 when the header has one.
- **`method`:** the folder's coders in 7-Zip's order, its last coder first, by Methods.txt's IDs:
  `copy`, `lzma`, `lzma2`, `ppmd`, `bzip2`, `deflate`, `deflate64`, `bcj`, `bcj2`, `ppc`, `ia64`,
  `arm`, `armt`, `arm64`, `riscv`, `sparc`, `delta`, `7zaes`, else the ID in hex: "bcj lzma2",
  "lzma2 7zaes", "bcj2 lzma2 lzma lzma".
- **`solid`:** the entry's block (folder) holds other entries' data, so reading it decodes the
  block from its start. A block of Copy alone isn't solid: each entry's bytes are its own range.
- **`start`, `end`, `compressedSize`:** only where the entry's bytes are its own in the archive: a
  block of this entry alone in one packed stream, or its range in a block of Copy. Otherwise they're
  absent, and the row marks its whole block (its packed streams), or nothing for an entry without
  data.
- **`anti`:** an update's mark that the name is deleted (7-Zip's `-up…q3`); extracting one is
  `anti`.

### RAR's index

- **RAR5** (RARLAB's technote, "RAR 5.0 archive format"): headers of a CRC-32, a size (3 bytes at
  most), a type and flags, then an extra area and a data area. The main archive header first; a
  volume (`rarVolumeFirst`, `rarVolume` with its number) and the archive encryption header
  (`rarHeadersEncrypted`) stop the reading where they're met. File headers are the entries; service
  headers aren't: `CMT` is the comment (UTF-8 and stored, as the technote says), `RR` the recovery
  record. The end of archive header ends it (`rarNoEnd` when the data ends first). The file's
  extra records: encryption, the high-precision time (Unix's with nanoseconds, or FILETIME), a
  redirection (a link, with its target; hard links and file copies too). An unknown size (archived
  from a pipe) and a file split across volumes are refused in words.
- **RAR 1.5 to 4.x** (its blocks as libarchive's reader reads them: RARLAB's technote.txt for them
  shipped with RAR 4 and isn't online any more): blocks of a CRC (CRC-32's low 16 bits), a type,
  flags and a size, with an added size (a file's packed size, its high half with `FHD_LARGE`).
  The main header's volume flags (`rarVolumeFirst`, `rarVolumeOther`: RAR4 doesn't number them)
  and `MHD_PASSWORD` (`rarHeadersEncrypted`); `NEWSUB` blocks `CMT` and `RR`, RAR 2's comment
  inside the main header, the old recovery block. Data that ends right after an entry, without an
  end of archive block, is taken (RAR before 3.0 didn't write one).
- **Names:** RAR5's are UTF-8 (`nameNotUtf8` otherwise). RAR 3's Unicode form (`FHD_UNICODE`:
  the name, a zero, the encoded form) is decoded as libarchive decodes it; with no zero, it's
  UTF-8. A name without it is bytes in the code page it was made in, which isn't stated: read when
  it's ASCII, else `rarName` (never a guess; 7-Zip shows such a name in the machine's OEM code
  page). Names are as stored: RAR4's separator is `\`.
- **`method`:** `stored`, `fastest`, `fast`, `normal`, `good`, `best`; **`version`:** the version
  its data needs (RAR4's `UNP_VER`, "2.9"; RAR5's "5.0" or "7.0"). **`solid`:** the file's own
  solid bit or the archive's. **`start`, `end`, `compressedSize`:** its data area, always its own.
  **`modified`:** RAR5's in UTC; RAR4's DOS time as stored, with no zone (local, as a ZIP's), with
  its extended time's 100 ns when it has one.

### The Archive output (List archive)

A tree of one object, the archive's own facts, its range the whole archive: `format` (ZIP, tar,
7z, RAR4, RAR5), `version` (7z's), `solid`, `locked` and `recoveryRecord` (RAR), `headersEncrypted`
(7z, RAR), `comment` and `commentUnread` (ZIP's in IBM 437, as APPNOTE says; RAR5's; RAR4's when
it's stored and ASCII; `null` with `compressed`, `encoding` or `large` when it's there and not
read), `entries`. Recovery records are only listed: nothing is repaired with them.

### Extract file on a 7z or a RAR

- **Before any data:** a folder, a link (RAR5's with its target), an anti-item, an encrypted entry
  (`encryptedNotRead`, with its scheme: libarchive decrypts neither), a 7z coder libarchive doesn't
  decode (`methodWords`), a decoder past 256 MiB of memory (`dictionary`: LZMA's and LZMA2's
  dictionary, PPMd's model, RAR's window, as the decompressors' limit), past *Most output*.
- **A stored entry** (RAR's stored, a 7z's Copy range) is a range of the archive, as a stored ZIP
  entry is: shared, seekable, its CRC-32 checked a span at a time.
- **The others are libarchive's**, in steps: the walk to the entry by its ordinal (each file's size
  checked against the index's), then **its block's earlier entries** read and dropped (a solid 7z
  folder's, a RAR solid run's), then its data, a block of libarchive's output at a time, held to the
  index's size as it comes (`sizeMore` at once) and checked at the end (`sizeLess`, the CRC-32 when
  there is one: `badCrc`). libarchive's failure is `libarchive`, in its words, with the entry's
  bytes (or its block's) in the archive. A cancel is seen between steps, and inside a libarchive
  call at its next read of the archive, which then fails (`LibarchiveStopped`).
- **libarchive reads the archive in blocks of 1 MiB,** copied from the rope, never the rope's own
  pieces: its 7z PPMd reader re-reads a symbol that crosses a block's end from the next block
  (`ppmd_read`), and on a rope cut at places (a one-byte piece at a cut) it decoded wrongly. The
  fuzz target found it (the CRC-32 caught the bytes: no wrong byte was given); fixed blocks make its
  reads the same whatever the rope's pieces, as its own file reader's are.
- **What the engine's limits catch for libarchive:** it decodes BCJ2's three side streams whole into
  memory, so their unpack sizes count in the entry's memory; its LZMA dictionary, PPMd model and
  RAR window come from the headers and are checked before it runs (RAR4's PPMd takes its memory
  from the data itself, 256 MiB at most); a header's own sizes are bounded by the index's checks,
  which run first. Its 7z and RAR readers search a self-extracting archive for their signature; the
  engine hands them only archives whose signature is at 0.

### Encryption

- **7z's encrypted header** (`-mhe`, 7zAES: AES-256 in CBC, the key SHA-256 over 2^NumCyclesPower
  rounds of the salt, the UTF-16LE password and a round counter, 7zFormat.txt's Methods) is
  decrypted by the index's reader with List archive's and Extract file's **Password** (its bytes
  read as UTF-8 text: 7-Zip's password is Unicode), on OpenSSL, given by the ops
  (`compress/sevenzip_aes.h`, as `archive.h`'s `Secret`). Without one: `szHeaderPassword` (not even
  the names); a wrong one: `szHeaderWrongPassword`; more than 2^24 rounds (7-Zip's own most):
  `szHeaderKey`.
- **Encrypted entries** (`encryptedNotRead`): RAR 3's AES-128 and RAR5's AES-256 aren't read.
  libarchive decrypts none, and giving it a decrypt stage means changing its readers' decoding
  (RAR's and RAR5's reads before their decoders). 7zAES's entries are the engine's own to decode
  (below), beside libarchive, which stays as it ships.
- **RAR's encrypted headers** (`-hp`) are refused even with a password (`rarHeadersEncrypted`): the
  index could decrypt RAR5's (PBKDF2-HMAC-SHA256 and AES-256), but libarchive couldn't read a byte of
  such an archive's data.

### What's refused, in words

A volume of a set (a split 7z's first volume: its header past the data; a later one has no
signature; a RAR's by its main header), RAR 1.4 (`rarOld`, its `RE~^`), a self-extracting archive
(its signature not at 0: not searched for), RAR's encrypted entries, 7zAES over a method liblzma
doesn't decode, RAR's encrypted headers, 7z's External streams.

### The vectors

`scripts/bitsmixer/archive-7z-rar-oracle.py` (Python's standard library only) writes List
archive's, Extract file's and Archive format's `made147.json` and `graphs/archive-7z-rar.json`:

- **7z:** 7-Zip 24.09's archives of the script's own sources, one per method and filter it writes
  (LZMA, LZMA2, PPMd, BZip2, Deflate, Copy; BCJ, BCJ2, ARM, ARMT, ARM64, PPC, SPARC, IA64, RISCV,
  Delta:4), solid and not, its header unpacked, encrypted (header and entries), an anti-item, a
  volume set's two volumes. In `archive-extract/vectors/sevenzip-rar/`, which List archive's vectors
  name (`../../archive-extract/…`: kept once; op-spec.test.ts allows another op's file).
- **RAR:** libarchive's own test archives (42 of them, BSD-2-Clause), kept uuencoded as libarchive
  ships them and decoded by the runner (`{"file": …, "uudecode": true}`).
- **The oracles:** 7-Zip's `l -slt` and `x`, recorded once by `--make` in
  `scripts/bitsmixer/archive-tools/7z-rar.json` (CI has no 7-Zip): every field it shows, every
  entry's SHA-256 (the made archives' also their sources'). What it doesn't show is read by the
  script from the formats' documents: where the data is (7-Zip's packed streams one after another
  from byte 32; a Copy entry's bytes found in the archive), RAR's blocks walked from the signature
  (its link kinds and targets, RAR5's times, its comment and recovery record). Its walkers raise
  the readers' failures in the same order, written apart from them.
- **Made by hand** (the script's own Copy 7z, stored RAR5 and stored RAR4 writers, which 7-Zip
  lists and tests at `--make`): an empty 7z, a RAR5 and a RAR4 with a comment, a recovery record
  and the lock; a cut at each structure, damaged CRCs, a header pointing outside, version 1, a
  RAR5 set's second volume, RAR 1.4's signature, a 7z with a ZIP's end record after it (Detect's
  `detectTwo`), each format chosen on another's bytes.
- **An entry of 2^32 + 1 bytes** in a 7z, a RAR5 and a RAR4 (`FHD_LARGE`): `graphs/archive-7z-rar.json`,
  their data the runner's lazy counter between the script's headers (a lazy value's `before` and
  `after`), so nothing is committed or held: List archive's size and range through Query, and a
  window at the end read straight from the archive.
- **Where 7-Zip and libarchive differ:** 7-Zip fails an unencrypted entry after an encrypted one
  in libarchive's `rar_encryption_partially`; a stored entry's bytes are then its range, its CRC-32
  checked by the script. libarchive's `rar5_bad_tables` fails in both, as libarchive's own test
  says: `libarchive`.
- **A large output runs alone:** the 230 MiB of libarchive's PPMd test (from 176 KB) has a budget of
  its own, so the lifting rule doesn't run three of it at once (WebAssembly has no spill).

**Cut ropes** (`tests/archive_tests.cpp`, with the vectors): every entry of seven 7z and RAR
archives (PPMd, LZMA2, BCJ2, BZip2, Deflate; RAR5 solid, RAR 2.9 best) extracted whole, then from
the archive cut every 97, 1,009 and 4,093 bytes with a one-byte piece at each cut: 150 runs, each the
whole one's outcome. With the rope's own pieces given to libarchive, five of them fail.

**The fuzz target `archive`** (`tests/fuzz_archive.cpp`) reads 7z and RAR in modes 2 and 3 (6 and 7
extract each listed entry), its seeds the 7z archives and the RAR ones (uudecoded), with the made
7z's password on a bit; libarchive is built with the fuzzer's instrumentation, so the target
reaches into its readers. A cut rope gives libarchive's reads other sizes, and the outcome must
not change (the PPMd defect above was this check's finding). Its inputs may be 64 KiB
(`fuzz.mjs`), so a 7z seed keeps its header, which is at its end; it prints both outcomes when
Extract file's differ.

### Speed

`--bench-archive`: natively on the Xeon (MSVC), the M4 (clang) and the Ubuntu VM (gcc), and in
WebAssembly under Node 26 on the Xeon:

| Case | Windows | M4 | Ubuntu VM | wasm |
| --- | --- | --- | --- | --- |
| List archive, 20,000 entries: 7z (Copy, its header unpacked) | 51 ms | 21 ms | 35 ms | 56 ms |
| RAR5 (stored) | 48 ms | 20 ms | 36 ms | 55 ms |
| RAR4 (stored) | 56 ms | 23 ms | 40 ms | 68 ms |
| Extract file, a stored RAR5 entry of 1 GiB (its CRC-32) | 1,674 MB/s | 2,466 MB/s | 2,037 MB/s | 1,510 MB/s |
| a 7z Copy entry of 1 GiB | 1,666 MB/s | 2,468 MB/s | 2,030 MB/s | 1,526 MB/s |
| a 64 KiB window at either's middle | 0.2 ms | < 0.1 ms | 0.1 ms | 0.1 ms |
| 7-Zip's LZMA2, 64 MiB in its own block, in rounds to 1 GiB | 100 MB/s | 238 MB/s | 125 MB/s | 93 MB/s |
| the second of two 64 MiB entries in a solid block (both decoded), its output | 54 MB/s | 126 MB/s | 67 MB/s | 49 MB/s |

The LZMA2 cases need `BM_BENCH_7Z`, a folder of 7-Zip's `words.7z` and `words-solid.7z` (its
words in `archive_bench.cpp`'s header). No tool here writes a compressed RAR: none is measured.

### The WebAssembly growth

Gzip -9 of the web worker's `.wasm`, built from `f5254ed2` and from this tree, each from a copy at a
path of the same length (assert texts carry the source paths): **1,761,926 → 1,865,235 bytes,
+103,309 (103.3 KB)**. libarchive's readers are about 58.7 KB of it (the measurement above); the
rest is the engine's own: the 7z and RAR indexes, the libarchive glue, 7zAES for a header, the
Archive output and the ops' new words.


## Names that can't be read, and 7z's encrypted entries

### A name that can't be read is listed

Before, a name the format says is UTF-8 and isn't, or a RAR4 name past ASCII with no Unicode form,
failed the whole listing: one bad name hid every other entry. Now the entry is listed, its other
members as usual, with:

| Member | |
| --- | --- |
| `name` | `null` |
| `nameHex` | the name's stored bytes, as Hex encode writes them (lower case, no separator) |
| `nameError` | `notUtf8`, `notUtf16` or `codePage` (the Entries hover says each in words) |

A name that reads is unchanged, and its record has neither member. No code page is tried and no
byte is replaced. The cases, by format:

| Format | `nameError` | When | `nameHex` |
| --- | --- | --- | --- |
| ZIP | `notUtf8` | bit 11 set, or the Unicode path field (0x7075, its CRC-32 the header name's), and the bytes aren't UTF-8 | the header's name, or the field's |
| tar | `notUtf8` | the name (ustar's prefix and name, GNU's long name, pax's `path`) isn't UTF-8 | the name as assembled from those fields |
| RAR5 | `notUtf8` | the name isn't UTF-8 (RAR5's names are) | the stored name |
| RAR4 | `codePage` | no Unicode form (FHD_UNICODE clear) and a byte past ASCII, or a zero: the creator's code page isn't stated | the stored name |
| RAR4 | `notUtf8` | FHD_UNICODE set with no zero in the name (its UTF-8 form) and it isn't UTF-8 | the stored name |
| RAR4 | `notUtf16` | RAR 3's encoded Unicode form decodes to UTF-16 with a lone surrogate | the whole stored field: the plain name, the zero, the encoded form |
| 7z | `notUtf16` | a UTF-16LE name with a lone surrogate (before, the header failed: `szHeader`, "a name with a lone surrogate") | the name's UTF-16LE bytes, without its zero |

A RAR 3 encoded form that doesn't decode (it runs past the field) is damage, as before
(`rarHeader`). A link's target the same way, where the format says it's UTF-8 (tar's link name
and pax's `linkpath`, RAR5's redirection record): `target` null, `targetHex`, `targetError`
`notUtf8` (before, tar's failed the listing and RAR5's was a plain `null`). A pax record other than
`path` and `linkpath` that isn't UTF-8 still fails, as pax says every value is: its error is now
`paxNotUtf8` (it was `nameNotUtf8`, which no name raises any more); `rarName` is gone.

**Names** keeps the entries' places: an unreadable name is an empty item. An error's words name such
an entry by its place, as a Tree view shows it (`[3]`).

### Extract file's *Index*

*Entry* is a text port and can't carry the bytes, so Extract file reaches such an entry by its
place: **Index** (More options), from 0, in the archive's order, as List archive lists it.

- Empty (the default): by name, as before. A name that can't be read never matches an *Entry*.
- *Entry* and *Index* both set: `entryAndIndex` ("Entry or Index, not both").
- Not a whole number from 0 (a sign, a space, a fraction, more than 19 digits):
  `indexNotNumber`.
- Past the last entry: `indexPast`, with the count.
- *Occurrence* counts names only: with *Index* it's not read.

*Index* is a text parameter (the schema has no empty number), `paramsVersion` 1: a stored node
without it has it empty, by name. The whole index is read before the entry, as by name.

### 7z's encrypted entries: the engine's own folder decoder

7-Zip with a password writes a folder of 7zAES, then LZMA2 (or LZMA), with a filter before it for
executables. libarchive decrypts none, and its files stay byte for byte as
`check-vcpkg-overlays.mjs` holds them, so the engine decodes these folders itself
(`compress/sevenzip_folder.h`, header-only for the ops, on OpenSSL and liblzma):

- **The shape:** the 7z reader keeps, for an entry of an encrypted folder, the chain from the
  folder's output to its one packed stream through the bind pairs (every coder one in, one out),
  with 7zAES last, on the packed side: its packed stream, 7zAES's properties and output size, the
  coders after it with their properties, and the entry's offset in the folder's output
  (`Entry::SevenZipChain`). Another shape (BCJ2's four streams, 7zAES not on the packed stream)
  has none.
- **The methods read:** LZMA or LZMA2 next to 7zAES, and before it any of the filters liblzma has:
  BCJ (x86), ARM, ARMT, ARM64, PPC, SPARC, IA64, RISC-V, Delta. **Refused**, naming the method
  (`encryptedMethod`, before the password is asked for): PPMd, BZip2, Deflate, BCJ2 under 7zAES
  (7-Zip writes them only when asked).
- **The key:** `sevenZipKey` (the derivation 147 wrote for a header, now apart from the
  decryption): SHA-256 over 2^NumCyclesPower rounds of the salt, the UTF-16LE password and a
  counter, once per entry; more than 2^24 rounds, or a password that isn't UTF-8, is `sevenZipKey`
  in words.
- **The data:** AES-256-CBC on OpenSSL, 64 KiB of the packed stream at a time, its padding cut at
  7zAES's output size; then liblzma's raw decoder with the chain (filters first, LZMA or LZMA2
  last: liblzma's order), `LZMA_FINISH` once the last piece is in.
- **In steps,** as libarchive's path: the op's budget, cancel and progress; a solid block's earlier
  entries are decoded first and dropped (the entry's offset). The decoder's memory is checked
  before (`dictionary`, 256 MiB), and the entry's size against *Most output*.
- **The checks:** the size, and the CRC-32 where the archive has one. 7z keeps no check of a
  password, so a wrong one shows as a decoding error, a stream that ends early or a CRC-32 that
  fails, all in the same words as damage: `sevenZipWrongPassword` ("Wrong password, or … is
  damaged"). A whole op publishes nothing of a run that fails: no byte of an entry whose CRC-32
  fails is ever given.
- **The password:** Extract file's *Password*, the port ZIP's entries and a 7z's header use, read
  as UTF-8 text. Missing: `noPassword` (scheme 7zAES), as ZIP's.
- **List archive** is unchanged for them: `method` (`lzma2 7zaes`) and `encrypted` as before.
- RAR's encrypted entries (RAR 3's AES-128, RAR5's AES-256) are still refused.

### The vectors

- **Names** (`archive-oracle.py`): ZIP with bit 11 and with a Unicode path field, a name that isn't
  UTF-8 between two good ones (zipfile refuses such a bit-11 name, so the archive is listed by
  zipfile with an ASCII placeholder of the same length, the bad bytes put in after); tar in ustar,
  GNU (a long name) and pax (`hdrcharset=BINARY`), made and read by tarfile with surrogateescape;
  a pax link's target. Each listed, every entry extracted (the bad one by *Index*), the bad one's
  damaged CRC-32 naming it `[1]`, *Index*'s refusals.
- **Names** (`archive-7z-rar-oracle.py`): libarchive's `test_read_format_rar_unicode.rar` (refused
  whole before) lists, its `codePage` entry extracted by *Index* against 7-Zip's extraction; by
  hand, a 7z with a lone high surrogate and one with a lone low one, a RAR5 that isn't UTF-8, and
  RAR4's three (`codePage`, `notUtf8`, `notUtf16` in RAR 3's encoded form), each between two good
  ones, which 7-Zip lists and tests (`--make` records it).
- **7zAES** (7-Zip 24.09, `7z a -p…`, its `7z x -p` the oracle in `7z-rar.json`): LZMA and LZMA2,
  solid and not, the header encrypted and not; BCJ, ARM64 and Delta:4 with LZMA2 (its sources:
  `exe.bin` of x86 calls); an empty file and folders in each; a Unicode password (past the BMP);
  PPMd, BCJ2, BZip2 and Deflate with a password (refused); every extraction against 7-Zip's and the
  sources' bytes. A wrong password (solid and not, BCJ), none, the Unicode password's ASCII half, a
  password that isn't UTF-8; on a small archive of one entry (inline), a byte changed at the packed
  stream's start, middle and end, and the archive cut inside its encrypted data.
- **`--make` keeps the archives it has** and makes only the missing ones: 7zAES's salt and IV are
  random, so an encrypted archive made again differs each time.
- **Cut ropes** (`archive_tests.cpp`): four 7zAES archives join (LZMA2 solid, LZMA solid, BCJ,
  LZMA2 a block an entry with the header encrypted), each entry decoded whole, then from the
  archive cut every 97, 1,009 and 4,093 bytes.
- **Fuzz:** the archive target's seeds take every 7z of the vectors' folder (the 7zAES ones now
  among them), half of them with the made 7z's password; an entry whose name can't be read is
  extracted by its *Index*.

The archive target, 60 s with the vectors' 7zAES archives as its seeds and the made 7z's
password (663 runs: each derives a key, 2^19 rounds of SHA-256 under AddressSanitizer), and 60 s
through `fuzz.mjs` with its own seeds (5,471 runs): no finding.

### Speed

`--bench-archive`, one row more: 7-Zip's `words-aes.7z` (`7z a -ms=off -pbench`: the same 64 MiB of
words in one LZMA2 entry, under 7zAES), extracted in rounds to 1 GiB. Each round derives the key
again (2^19 rounds of SHA-256).

| Case | Windows | M4 | Ubuntu VM | wasm |
| --- | --- | --- | --- | --- |
| 7z LZMA2, 64 MiB in its own block (libarchive) | 93.0 MB/s | 238.0 MB/s | 94.1 MB/s | 92.4 MB/s |
| 7z 7zAES and LZMA2, the same entry (the engine's decoder) | 74.1 MB/s | 238.1 MB/s | 108.7 MB/s | 79.1 MB/s |

`BM_BENCH_7Z`'s folder holds `words-aes.7z` too (its password `bench`).

### The WebAssembly growth

Gzip -9 of the web worker's `.wasm`, built from `be01e0ce` and from this tree, each from a copy at
a path of the same length: **1,865,235 → 1,868,517 bytes, +3,282**. AES, SHA-256 and liblzma were
linked already: it's the decoder, the 7z reader's chain, Index and the new words.


## Parse media

**Parse media** (`parse.media.parse`, category Parse) reads an image, audio or video file's
structure and metadata into a record: images, audio ("Audio" below) and video ("Video" below) and
ASF, WMV and WMA ("ASF, WMV and WMA" below), on one record, box reader and moov reader. The readers
are in `bineye/media/`, the op in `ops/parse/media-parse/`.

- **Input:** `in`, bytes.
- **Outputs:**
  - `media`: the record;
  - `formatName`: text, the format's word (`jpeg`, `png`, `gif`, `webp`, `tiff`, `bmp`, `heic`,
    `avif`, `heif`; `mp3`, `flac`, `ogg`, `wav`, `aiff`, `m4a`; `mp4`, `mov`, `3gp`, `3g2`, `mkv`,
    `webm`, `avi`, `flv`; `asf`, `wmv`, `wma`), labelled *Format*. Its id isn't `format` because
    the parameter has that one;
  - `pictures`: a list of bytes. Its payload is the input, shared, and each item is a range of it
    (`list::kSource`), never a copy. A picture the file stores encoded (an unsynchronised
    or compressed ID3 frame, base64 in a Vorbis comment, an Ogg packet over pages) is its decoded
    bytes, written after the input's; such a list isn't marked `kSource`.
- **Parameters:**
  - *Format*: `detect` (the default), `jpeg`, `png`, `gif`, `webp`, `tiff`, `bmp`, `heif` (shown
    as "HEIC / AVIF"), `mp3`, `flac`, `ogg`, `wav`, `aiff`, `m4a`, `mp4`, `mov`,
    `threegp` ("3GP"), `mkv` ("Matroska"), `webm`, `avi`, `flv`, `asf`, `wmv` or `wma`.
    Each value's label is what the Tree view's bar names the format by ("from 4.7 KiB
    of MP3");
  - *Most entries* (advanced): default 1,000,000, at most 16,777,216.
- **Run:** a whole op in one step. It reads kilobytes (below), so it stays short.
- **Lists:** on a list of files only *Format* has a value.

### It reads the structure, never the payload

Every read goes through `media::Bytes` (`media/internal.h`), which checks the range against the
input first and counts the bytes read (`Result::touched`). `tests/media_tests.cpp` builds files
over a 64 MiB round shared 16 times, so they cost no memory, and holds each run under 64 KiB read:

| File | Its size | Bytes read |
| --- | --- | --- |
| a TIFF with one strip of 1 GiB | 1,073,741,934 | 166 |
| a PNG with one IDAT of 1 GiB | 1,073,741,881 | 45 |
| the vectors' camera JPEG, its scan data grown to 20 MB | 20,003,014 | 4,234 |

**Speed** (`--bench-media`, the best of 5; 2026-11-27): Windows on the Xeon w7-3465X (MSVC), the M4
Pro (clang), the Ubuntu 24.04 Hyper-V VM on the same Xeon (gcc), and the WebAssembly runner in Node
26 on the Xeon. Each run reads the bytes above, the same on every target.

| Case | Windows | M4 | Ubuntu VM | wasm |
| --- | --- | --- | --- | --- |
| the camera JPEG, 20 MB | 0.281 ms | 0.113 ms | 0.171 ms | 0.728 ms |
| the TIFF, 1 GiB | 0.163 ms | 0.028 ms | 0.041 ms | 0.084 ms |
| the PNG, 1 GiB | 0.129 ms | 0.023 ms | 0.035 ms | 0.054 ms |

The times are a fraction of a millisecond whatever the file's size: the read is the structure,
never the payload.

What's never read:

- **pixels:** a strip or tile, an IDAT or fdAT (their CRCs included), a JPEG scan, a GIF frame's
  LZW data (skipped by its sub-blocks' lengths, one byte read per sub-block), a VP8 or VP8L
  bitstream past its first 10 or 5 bytes, a HEIF item's coded data;
- **MakerNote:** kept as a range. Vendors' formats aren't public, and reading them would be
  guessing.

A JPEG with a valid MPF index (CIPA DC-007) is read by it, never searched: the first
image ends where the index says, and **the reads are bounded by the index, whatever the scans'
size**: the MPF segment (at most 65,533 bytes, its entries read once, and a count of images above
what the segment can hold refused before anything is allocated), 2 bytes at each image's two ends
(SOI, EOI), and each other image's markers up to its SOS, as the walk before SOS reads the first
image's. `tests/media_tests.cpp`'s MPF file of 32 MiB (a primary and a large thumbnail, each with a
16 MiB scan, and bytes after them) reads 217 bytes.

Without one, a JPEG's EOI is searched for only when the file doesn't end with FF D9. The search
reads the scans, skipping a segment between them by its length, to say how many bytes trail EOI. A
file that ends with FF D9 is taken to end with its EOI, so a picture appended after the first EOI
without an MPF index isn't seen there.

**The search reads each byte of the scans once**: through a 64 KiB window,
refilled only when the position leaves it, and a segment between scans longer than the window is
jumped, never read. So it reads at most the scans' bytes and one window, whatever the bytes: a
16 MiB scan with a stuffed FF 00 every 200 bytes reads 16,842,777 bytes. Before, each FF 00, FF FF
or restart marker moved the position 1 or 2 bytes and read a fresh window there: that scan read
5.8 GB (a stuffed byte every 200 bytes is ordinary in a real scan).

**The other forward walks** read a fixed header per step of at least its own size, or a bounded
window once, so none reads a byte more than a few times:

| Walk | Bytes read |
| --- | --- |
| JPEG's markers before SOS | each segment's header and its read parts; bytes between segments in windows of 4,096 |
| JPEG's MPF images | the MPF segment once; 2 bytes at each image's start and end; each other image's markers to its SOS, as above |
| GIF's sub-blocks | 1 byte per sub-block, the length byte, never the data |
| PNG's chunks | 8-byte headers; a non-image chunk's data once, for its CRC |
| MP3's frame walk | 4 bytes per frame; no sync search (lost sync is a warning) |
| FLAC's metadata blocks | 4-byte headers, a block's body read once when it's read |
| Ogg's pages | each page header and its packets until the headers are read, then one window of 65,307 bytes at the end |
| ISO BMFF boxes (HEIF, MP4, M4A) | 8 or 16 bytes per box of at least 8 |
| RIFF and IFF chunks (WAV, AVI, WebP, AIFF) | 8 bytes per chunk of at least 8 |
| Matroska's elements, an unknown-size Cluster's children | 12 bytes per element of at least 2 (at most 6 times each byte), each counted toward Most entries |
| FLV's tags | 11 bytes per tag of at least 15 |
| ASF's objects | 24 bytes per object of at least 24, the Header's objects' bodies once |
| ZIP's end record (archives) | its last 65,557 bytes, once; 7z, RAR and tar search nothing |

### Detect

Fixed signatures only (`media::detect`, the first 32 bytes, and an `ftyp` of up to 4 KiB):

| Format | Signature |
| --- | --- |
| JPEG | `FF D8 FF` |
| PNG | the 8-byte signature, then `IHDR` at 12 |
| GIF | `GIF87a`, `GIF89a` |
| WebP | `RIFF` at 0, `WEBP` at 8 |
| TIFF | `II*\0`, `MM\0*`, BigTIFF's `II+\0`, `MM\0+` |
| BMP | `BM`, and a DIB header size at 14 of 12, 40, 52, 56, 64, 108 or 124 |
| HEIF | an `ftyp` at 0 (32- or 64-bit size, or 0) whose major or compatible brands include one of these sets |

The HEIF brands give the word:

- `avif`, `avis`, `avio`: **avif**;
- else `heic`, `heix`, `heim`, `heis`, `hevc`, `hevx`, `hevm`, `hevs`: **heic**;
- else `mif1`, `mif2`, `msf1`: **heif**.

No match: `detectNone`, with the first 8 bytes in hex. A chosen format that Detect doesn't see:
`notFormat` (with the head), or `notFormatIs` (with Detect's word). A raw built on TIFF reads as
TIFF. The record names it only where the file states it: `raw` `dng` (the `DNGVersion` tag) or
`cr2` (`CR` at 8, its version in `tiff.cr2Major` and `cr2Minor`).

### The record

A JSON record, built by `record/tree_record.h`.

**The builder.** It generalises the record of matches to a tree:

- every scalar and every name is JSON text in a block after the input;
- containers' children sit side by side in the items, the root last, the trailer
  `kTrailerScattered`.
- **A range in the input is only possible for an array's item** (`objectAt`, `arrayAt`): a
  member's name must come before its value's bytes (keyDelta), and names are in the block, after
  the input. So the objects that mark bytes in a Hex view are array items: EXIF entries, IPTC
  datasets, comments, pictures, structure nodes, GIF and WebP frames, HEIF items. A named
  container's own range is two bytes of the block (`{}` or `[]`).
- **Sections are built by cursors** (`TreeBuilder`): the root's, and detached ones for `exif`,
  `iptc`, `comments`, `structure` and the format's details. A parser finds things in file order
  (EXIF before a JPEG's frame, structure interleaved with EXIF), and the record still reads in one
  order: `Ctx::write` attaches each section.
- An open container's children wait in memory, spilling to a sink of their own past 256 KiB.

**The top level** is the same for every format, and audio and video add theirs to it. Absent means
the file doesn't state it: nothing is estimated or defaulted.

| Member | What |
| --- | --- |
| `format`, `mime` | the word; its media type (`image/heic-sequence` and `image/heif-sequence` for a sequence brand as major) |
| `raw` | `dng` or `cr2`, as above |
| `width`, `height` | as the header states them: SOFn, IHDR, the logical screen, VP8X or VP8/VP8L, IFD0, the DIB header, the primary item's `ispe` |
| `bitDepth` | a number, or an array when samples differ (TIFF's BitsPerSample, HEIF's `pixi`) |
| `colorType` | PNG's, in its words |
| `colorSpace` | JPEG's from JFIF (`greyscale`, `YCbCr`) or Adobe's APP14 transform (`YCbCr`, `YCCK`, `RGB`, `CMYK`); TIFF's PhotometricInterpretation; BMP's CSType; HEIF's `colr` (`nclx` or `ICC profile`) |
| `frames` | GIF's frames, an APNG's acTL, an animated WebP's ANMF, HEIF's image items that aren't hidden, a thumbnail or auxiliary |
| `resolution` | `{x, y, unit, source}`: the format's own (`jfif`, `png:pHYs`, `tiff`, `bmp`), else the first Exif block's IFD0 (`exif`). A value is a number when exact, else `{num, den}`. `unit`: `inch`, `centimetre`, `metre`, `none`, or absent when unstated |
| `jpeg`, `png`, `gif`, `webp`, `tiff`, `bmp`, `heic`/`avif`/`heif` | the format's own facts (below) |
| `tags` | the common names, **by source**: `tags.exif.model`, `tags.xmp.title`, `tags.iptc.copyright`, `tags["png:tEXt"].title`, `tags["jpeg:COM"].comment`, `tags["gif:comment"].comment`. Two blocks that disagree are both kept, never merged; within one block the first wins |
| `exif` | each IFD by name (`IFD0`, `Exif`, `GPS`, `Interop`, `IFD1`, `SubIFD0`..., a second block's with `-2`), an array of entries |
| `gps` | `latitude`, `longitude` (decimal degrees, signed by their refs), `altitude` (as stated), `altitudeRef` and its words, `timestamp` (UTC, when both date and time are there), else `date` or `time` |
| `xmp` | `text` (the packet, for Parse XML; `null` when it isn't UTF-8), `start`, `end`, `source`; `extended` (JPEG: `guid`, `size`, `parts`, `text`) |
| `iptc` | IIM datasets: `record`, `dataset`, `name` (IIM 4.2's records 1 and 2), `value`, `range` |
| `icc` | `start`, `end` (a split JPEG profile: from the first part's data to the last's end), `size` (as joined or inflated), `parts`, `description` (its `desc` or the first `mluc` record), `source` |
| `mpf` | a JPEG's MPF index (below): `version`, `byteOrder`, `start` and `end` (the MP header to the segment's end), `count` (NumberOfImages), `images`, and its IFDs by name as `exif` has them (`MPIndex`, `MPAttribute`, another image's `MPAttribute (image 2)`) |
| `comments` | JPEG COM, GIF comment extensions, PNG `tEXt`/`zTXt`/`iTXt` (keyword, language, translated keyword, `compressed`) |
| `pictures` | `{kind, source, mime, offset, size}`: EXIF IFD1's JPEG thumbnail, JFXX's, HEIF's `thmb` items (their coded data, no mime), a JPEG's MPF images after the first (`mpf`, `jpeg:MPF`) |
| `structure` | `{name, offset, size, children}` in file order, nested where the format nests |
| `warnings` | `{code, offset, text}`, at most 1,000 (`warningsMore` counts the rest) |

**An EXIF entry** is `{tag, name, type, count, value, meaning, range}`:

- Names come from TIFF 6.0, CIPA DC-008-2023 (Exif 3.0), the GPS and Interoperability IFDs, DNG
  and Microsoft's XP tags. An unknown tag has no `name`; an unknown type keeps its number and no
  value.
- `value` is a scalar for one value, else an array of at most 1,024 (`valueCut`, with a warning).
- A RATIONAL is `{num, den, decimal}`, with `decimal` only where it's exact (the reduced denominator
  has no prime but 2 and 5).
- ASCII is trimmed of its trailing NULs. A byte past 127 gives `value: null`, `valueHex` and
  `valueError: "notAscii"`. Exif 3.0's UTF-8 type the same, with `notUtf8`.
- UNDEFINED is hex. ExifVersion, FlashpixVersion and InteroperabilityVersion add `text`;
  UserComment adds `charset`, and `text` for ASCII only (its other charsets' byte order isn't
  stated). XP tags add `text` (UTF-16LE, as Microsoft documents).
- An enumerated value has `meaning`, in the specification's words; Flash's bits are spelt out.
- MakerNote has no value.
- The entry object's range is its value's bytes, so its row marks them.

**The format's facts:**

- `jpeg`: `jfifVersion`, `jfifUnits`, the aspect or thumbnail size, `adobeVersion`,
  `adobeTransform`, `process`, `components`, `sampling`, `heightInDnl`;
- `png`: `colorType`, `compression`, `filter`, `interlace`, `paletteEntries`, `transparencyBytes`,
  `gamma`, `chromaticities`, `srgbIntent`, `cicp`, `significantBits`, `physUnit`, `modified` (tIME),
  `iccName`, `plays`, `idatChunks`, `idatBytes`, `idatStart`;
- `gif`: `version`, `colorResolution`, the global table, `loops`, and `frames`, each
  `{left, top, width, height, interlaced, localColors, delay, disposal, transparentIndex}`;
- `webp`: `kind`, VP8X's flags, `backgroundColor`, `loops`, and `frames`, each
  `{x, y, width, height, duration, blending, disposal}`;
- `tiff`: `byteOrder`, `bigTiff`, `ifds`, CR2's version;
- `bmp`: every header field, with the words for compression, CSType and intent, the masks, the
  linked profile's name (when ASCII) and range;
- HEIF: `majorBrand`, `minorVersion`, `compatibleBrands`, `handler`, `primaryItem`, and `items`,
  each `{id, type, name, contentType, hidden, primary, construction, extents, start, end,
  properties, <reference type>: [ids]}`; the primary's `nclx`, `rotation` and `mirror`.

### The formats' rules

- **TIFF** (`media/tiff.cpp`):
  - IFD chains in both byte orders, BigTIFF's 64-bit counts and offsets, SubIFDs and the Exif, GPS
    and Interop pointers (LONG, IFD, LONG8, IFD8), walked depth first;
  - a loop is a warning, its IFD read once; a sub-IFD's next pointer is a warning, not followed;
  - strips and tiles: their offsets and counts are checked, and one structure node gives their
    hull and count;
  - IFD1 of an Exif block gives the thumbnail;
  - a TIFF file's IFD0 gives the image's facts, its XMP (700), IPTC (33723), Photoshop resources
    (34377) and ICC profile (34675).
- **JPEG** (`media/jpeg.cpp`): the markers to SOS:
  - APP0 JFIF and JFXX; APP1 Exif, XMP, and XMP's extended parts (joined by the GUID the standard
    packet names in `xmpNote:HasExtendedXMP`, else the first part's; they must tile its full length
    once each); APP2 ICC (joined by sequence, 1 to its count, each once); APP2 MPF (below);
  - APP13's Photoshop resources (IPTC in 0x0404); APP14 Adobe; COM (ASCII, else hex: its encoding
    isn't stated);
  - SOFn (the first: size, precision, components, sampling; a later one is a warning);
  - bytes where a marker is due are passed over up to the next one, with a warning (`notMarker`): a
    segment whose stated length is a little wrong leaves them.
  - **MPF** (CIPA DC-007): APP2 `MPF\0`, then the MP header (a TIFF header, `II*\0` or
    `MM\0*`) and its IFDs, read by the TIFF reader's IFD walk (its own tag names, `MPF…`). Every
    offset counts from the MP header; the first image's data offset is 0. The first image's
    segment holds the MP Index IFD (MPFVersion `B000`, NumberOfImages `B001`, MPEntry `B002`: 16
    bytes per image, ImageUIDList `B003`, TotalFrames `B004`) and its MP Attribute IFD as the
    next IFD (`B000`, MPIndividualNum `B101`, `B201` to `B20D`); each other image's holds an MP
    Attribute IFD alone, and its next IFD isn't followed. Nodes under `APP2 MPF`: `MP header`,
    `MP Index IFD`, `MP entries` (each `MP entry n: <type>`, 16 bytes), `MP Attribute IFD`.
  - An MP entry: the image attribute (bit 31 dependent parent, 30 dependent child, 29
    representative; bits 24 to 26 the data format, 0 JPEG; bits 0 to 23 the MP type code), size,
    data offset, dependent images 1 and 2 (entry numbers, 0 none). `mpf.images[]`:
    `{index, type, typeName, dataFormat, dataFormatName, dependentParent, dependentChild,
    representative, offset (in the file), dataOffset (as stated), size, dependent (the entry
    numbers that aren't 0), read, width, height, xmp}`, the item's range the image's when it's
    inside the file. The type names: `0x000000` undefined, `0x030000` baseline MP primary image,
    `0x010001` to `0x010005` large thumbnails (VGA, full HD, 4K, 8K and 16K equivalent),
    `0x020001` to `0x020003` multi-frame images (panorama, disparity, multi-angle), `0x040000`
    original preservation image, `0x050000` gain map image; another code has no
    `typeName`.
  - **The index is used** when NumberOfImages and MPEntry are there, the count is 1 or more and
    no more than the segment holds (`mpfCount`), MPEntry is 16 bytes per image (`mpfEntries`),
    the first entry's offset is 0 (`mpfIndex`), and FF D9 sits at the first image's stated end,
    after its SOS (`mpfFirst`). Then `scan data` ends at the first image's EOI, and each other
    image, in its offsets' order, is a node `image n: <type>` holding its markers read to its SOS
    by the same walk (its Exif as `exif`'s `IFD0 (image n)`..., nothing of it in `tags` or
    `gps`, and its IFD1 thumbnail a node of that image, not a picture; its XMP in
    `mpf.images[]`'s `xmp`; its MPF's attribute IFD), its scan data to its EOI, not read (an SOS
    segment that runs into the image's last two bytes ends where its EOI starts). An image past
    the file (`mpfOutside`), overlapping the one before it (`mpfOverlap`), of size 0 or not
    starting with FF D8 (`mpfNotSoi`) is a warning with its offset, and isn't walked; one that
    doesn't end with FF D9 is walked with a warning (`mpfNoEoi`). Every stated image's bytes,
    clipped to the file, are its own whether it's walked or not: bytes no image
    claims give `mpfGap` between images, `trailing` after the last. A file cut inside an image
    gives `mpfOutside` and no `trailing`. Otherwise (no MPF, or an index that fails these checks,
    with its warning) the reader does what it does without one.
- **PNG** (`media/png.cpp`):
  - every chunk's CRC is checked but IDAT's and fdAT's, and a chunk over 16 MiB says it isn't;
  - the order PNG gives is checked (PLTE and the colour chunks before IDAT, consecutive IDATs,
    nothing after IEND), as is an unknown critical chunk;
  - consecutive IDATs are one structure node;
  - `noIdat` only when the walk proves there's none: not when the cut chunk is an
    IDAT (the image data is there, cut short), nor when a chunk's length past 2^31 − 1 stops the
    walk (the rest isn't read);
  - zTXt and compressed iTXt are inflated through the zlib decoder, at most 1 MiB, and iCCP at
    most 16 MiB;
  - an `iTXt` keyed `XML:com.adobe.xmp` is XMP.
- **GIF** (`media/gif.cpp`): the screen descriptor, the colour tables' sizes, graphic control,
  comment, plain text and application extensions (NETSCAPE2.0's and ANIMEXTS1.0's loops), frames.
- **WebP** (`media/webp.cpp`): RIFF's size against the file, VP8X, VP8, VP8L, ANIM, ANMF (with
  their own chunks), ICCP, EXIF (a leading `Exif\0\0`, which RFC 9649 doesn't have, is a warning
  and skipped), XMP.
- **BMP** (`media/bmp.cpp`): the file header, every DIB header version (OS/2 2.x's common part
  only), the bit masks, the colour table, an embedded or linked profile, the pixel data's range.
- **ISOBMFF** (`media/isobmff.h`, its own module, for the video formats too):
  - `readBox`: 32- and 64-bit sizes, size 0 to the end of what holds the box, `uuid`, each size
    checked against its holder;
  - `fullBox`: a full box's version and flags;
  - `container`: the boxes of boxes and their headers' extra bytes;
  - `structure`: every box, nested, at most 32 deep.
- **HEIF** (`media/heif.cpp`): `ftyp`; `meta`'s `hdlr`, `pitm` (v0, v1), `iinf` (v0, v1) and `infe`
  (v0 to v3: hidden by flag 1, `mime`'s content type), `iloc` (v0 to v2, field sizes 0, 4 or 8,
  construction 0 or 1, extents checked against the file or `idat`), `iref` (v0, v1), `iprp`'s
  `ipco` (`ispe`, `pixi`, `colr`, `irot`, `imir`) and `ipma` (7- or 15-bit indexes).
  - The Exif item: its 4-byte offset, then the TIFF reader. Its nodes go under an "Exif item"
    node after the boxes.
  - The XMP item, by its content type `application/rdf+xml`.
  - An item's data is one range only when its extents follow each other.
- **XMP's common names** (`media/xmp.cpp`): a small XML scanner, namespaces matched by URI. A
  property is an `rdf:Description` attribute or child element: a text, or an `rdf:Alt` (its
  `x-default`, else the first), `Seq` or `Bag` (joined by "; ").
  - The names: `tiff:` Make, Model, Software, DateTime, Artist, Copyright, ImageDescription,
    Orientation; `xmp:` CreatorTool, ModifyDate; `exif:` DateTimeOriginal, UserComment; `dc:`
    title, creator, rights, description.
- **IPTC**: 1:90 `ESC % G` makes record 2's text UTF-8; without it, text past ASCII is `null` with
  `valueHex` and `valueError: "charset"`.
  - The common names: 2:05 title, 2:80 artist, 2:116 copyright, 2:120 description.
- **ICC**: the `acsp` signature, the declared size against the profile's, the tag table, `desc`.

### Limits and errors

- Every offset is checked before it's read. Every count is counted against *Most entries*: IFD
  entries, strips, segments, chunks, GIF blocks, RIFF chunks, boxes, iloc items and extents, ipma
  entries, IPTC datasets and Photoshop resources. Past it: `limitEntries`.
- **Depths:** IFDs 8, boxes 32, XMP elements 256.
- **Texts:** a tag's text 64 KiB, a comment 1 MiB, XMP 16 MiB, an inflated chunk 16 MiB, an
  entry's values 1,024, hex 1 KiB. A cut is a warning naming where (`textCut`, `valueCut`).
- **Errors** (the op fails only when the header can't be read): `empty`, `detectNone`, `notFormat`,
  `notFormatIs`, `limitEntries`, `tiffShort`, `tiffHeader`, `pngIhdr`, `gifShort`.
  - `pngIhdrFirst`, `webpShort`, `bmpShort` and `heifFtyp` are declared and thrown by the readers,
    but Detect's signatures already rule them out from the op.
- **Warnings' words** are the engine's English, as Detect encoding's reasons are: `Ctx::say` fills
  a pattern (`{}`, `{,}` for a grouped number) from its values, one function for every site.

### Proofs

- **`scripts/bitsmixer/media-oracle.py`** (standard library only): its own writers of every format,
  with metadata it chose. It works out each record from what it wrote, by the specifications and
  apart from the engine. 48 cases, 39 files (61 KB):
  - 29 whole records (`json`);
  - 10 made by hand checked as `jsonSubset` (the runner's new form: the members listed, so a
    warning's code and offset are checked without restating its words);
  - 9 errors.
  - `--write`, then prettier on `made.json`; without it, the script checks the vectors are what it
    writes.
- **The systems' own readers** (not in CI; the runner's `BM_RECORD_DUMP`
  writes each record): WIC on Windows and `sips`/`mdls` on macOS, on files their encoders made
  from our own picture. Every disagreement left is a reader's default or assumption (WIC's 96 DPI
  for a GIF; sips's sRGB name for files that embed no profile).
- **Fuzz:** `tests/fuzz_media.cpp` (`media`). A mode byte picks the format, whose signature goes in
  front of the fuzzer's bytes (`BM_FUZZ_MEDIA_FORMAT` fixes it). It checks:
  - the same outcome on a cut rope;
  - a record Format JSON writes;
  - at most 8 times the input read.
- **The engine on every target**: the M4 and the Ubuntu VM natively, their reports against
  Windows': 104,781 cases, 0 differences each.

### The WebAssembly growth

Gzip -9 of the worker against `cee777b6`: **+72.0 KB** (1,868,514 → 1,940,539 bytes). No library is
added: it's the readers' code (about 112 KB of WebAssembly, the biggest being HEIF's run, JPEG's and
PNG's readers and TIFF's entry), and 11.6 KB of data (the tag names, the specifications' words, the
warnings' patterns).

- **What brought it down:** `-Oz` for `media/` and `tree_record.cpp` (from +121.6 KB), the one
  warning formatter, and an insertion sort in place of `std::sort`'s instantiations (−4.7 KB).
- **Kept whole:**
  - HEIF and AVIF stay: HEIC is the iPhone's photo format.
  - The warnings keep their English words in the record, beside `code` and `offset`. The record
    is data: its words don't depend on the page's language, so a Check or a cache never sees them
    change. A page may word a warning by its `code` later.
  - No module of its own: splitting the engine is a question for the whole engine.


### Audio

Version 2 of the op (its outputs for these files changed). Six formats, from their public
specifications (SOURCES.md, "Parse media (audio)"), no library and no library's source read.

**Detect** (`media::detect`), after the images' signatures:

| Format | Signature |
| --- | --- |
| MP3 | `ID3` with a version of 2 to 4, a revision that isn't FF and a syncsafe size; or an MPEG audio frame header at 0 that's valid (the sync, no reserved version, layer, bitrate, rate or emphasis) whose next frame's header, at its size, is valid too and of the same version, layer and rate |
| FLAC | `fLaC`; also an ID3v2 tag whose end is followed by `fLaC` (read, with a warning: RFC 9639 has no such tag) |
| Ogg | `OggS` at 0, version 0 |
| WAV | `RIFF`, `RF64` or `BW64`, then `WAVE` at 8 |
| AIFF | `FORM`, then `AIFF` or `AIFC` at 8 |
| M4A | an `ftyp` whose brands include `M4A `, `M4B ` or `M4P `; or `mp42` or `isom`, then moov's tracks by their handlers (`mp4TrackKinds`: the top-level boxes walked, mdat skipped by its size): all `soun` is **m4a**, any other **mp4** |

HEIF's brands are looked at first. An M4A chosen as *Format* on a file with a video track reads it
as `mp4`.

**The record adds** (absent when the file doesn't state it):

| Member | What |
| --- | --- |
| `duration`, `durationFrom` | seconds as `{num, den, decimal}` (decimal only where exact), and its source: `samples` (FLAC's total samples, AIFF's frames, WAV's data over its block align, or fact), `xing`, `vbri`, `frames` (MP3's frames walked), `granule` (Ogg's last page), `mvhd` or `mdhd` |
| `streams[]` | `kind` (`audio`; for M4A also `video`, `text` or hdlr's own), `codec` as stored (a FourCC, `0x0001`, a GUID, `MPEG-1 Layer III`, an Ogg signature), `codecName` (our table; none for an unknown code), `sampleRate` (a number, or `{num, den}` for AIFF's exact rate), `channels`, `channelMask`, `bitsPerSample`, `bitrate` (only where stated, or computed exactly from an exact byte count and duration; reduced), `language`, `encoder`, and the codec's own object (`flac`, `vorbis`, `opus`, `esds`, `alac`, `btrt`) |
| `mp3`, `flac`, `ogg`, `wav`, `aiff`, `m4a` | the format's own facts (below) |
| `tags.<source>` | `id3v2`, `id3v1`, `ape`, `vorbis` (FLAC, Ogg Vorbis, Opus), `riff` (INFO), `bext`, `aiff`, `itunes`: the common names the specification maps, and every raw frame, comment, item, field or chunk kept as an array beside them, each with its range (`frames`, `comments`, `items`, `fields`, `chunks`), plus the block's own facts (`header`, `vendor`). A second block of a source is `id3v2-2`, `vorbis-2` |
| `chapters[]` | `{source, id, start, end, unit, title}`: ID3's CHAP (`ms`), Vorbis comments' CHAPTERxxx (`hh:mm:ss.sss`, as stated), FLAC's CUESHEET tracks and WAV's cue points (`samples`), M4A's chpl (`100 ns`) |
| `pictures[]` | cover art: `kind` `picture`, `source`, `mime`, `type` and `typeName` (ID3's picture types, which FLAC's use), `description`, FLAC's `width`, `height`, `depth`, `colors`; `offset`, `size` (the encoded bytes' range when decoded), `decoded` (`unsync`, `zlib`, `base64`, `pages`) and `decodedSize` |

**The common names** are the specifications' own mappings, never a convention they don't make:

- ID3v2 (2.3 and 2.4 ids; 2.2's mapped to them): TIT2 `title`, TPE1 `artist`, TALB `album`, TYER
  (2.3) or TDRC (2.4) `date`, TRCK `track`, TPOS `disc`, TCON `genre` (numbers as ID3v1's names),
  TCOM `composer`, TSSE `encoder`, TCOP `copyright`, the first COMM with an empty description
  `comment`, USLT `lyrics`. TPE2 is "band/orchestra/accompaniment" in the specification, so it's
  kept raw, not mapped to `albumArtist`. TLEN is kept as a frame, never used as the duration.
- Vorbis comments (the Vorbis I specification's field names, case-insensitive): TITLE, ARTIST,
  ALBUM, DATE, TRACKNUMBER `track`, GENRE, DESCRIPTION `comment`, COPYRIGHT; several values joined
  by "; ". ALBUMARTIST, YEAR and the like are kept raw.
- APEv2's items: Title, Artist, Album, Year `date`, Track, Genre, Comment, Composer, Copyright.
- RIFF INFO: INAM `title`, IART `artist`, IPRD `album` (the specification's "product"), ICRD
  `date`, IGNR `genre`, ICMT `comment`, ICOP `copyright`, ISFT `encoder`.
- AIFF: NAME `title`, AUTH `artist`, `(c) ` `copyright`, ANNO `comment`.
- iTunes: ©nam, ©ART, ©alb, aART `albumArtist`, ©day `date`, ©gen or gnre `genre`, ©cmt, ©wrt,
  ©lyr, ©too `encoder`, cprt; trkn and disk as numbers (`track`, `trackTotal`, `disc`,
  `discTotal`).

#### The formats' rules

- **ID3v2** (`media/id3.cpp`):
  - the header, the extended header (2.3's size, flags, padding size and CRC; 2.4's flags,
    CRC and restrictions), the frames, the padding (counted, never read), 2.4's footer;
  - 2.2's and 2.3's unsynchronisation is the whole tag's: it's decoded in memory first (at most
    16 MiB, `Piece` keeps each byte's offset in the input), so a 00 inserted in a frame's header
    or between frames is removed where it is; 2.4's is the frame's (or the tag flag's, for every
    frame);
  - a frame's range is its encoded bytes in the input; a compressed frame (2.3's with its
    4-byte size, 2.4's with its data length indicator) is inflated through the zlib decoder, at most
    16 MiB; an encrypted frame is kept as its range;
  - text by its encoding byte: ISO-8859-1, UTF-16 with a BOM (the frame's later strings keep its
    byte order, as 2.4 says), UTF-16BE, UTF-8; one that doesn't decode is `null` with its hex and
    reason (`notUtf16`, `notUtf8`, `noBom`). 2.4's NUL-separated values are each kept; 2.2's and
    2.3's text after a NUL is ignored, as their specifications say;
  - the frames read: every T and W frame, TXXX, WXXX, COMM, USLT (language, description, text),
    APIC and 2.2's PIC, PRIV, UFID, GEOB (owner, file name, description, the data's range), CHAP
    and CTOC with their sub-frames; any other frame is its range;
  - TCON: 2.4's numbers ("17"), 2.3's references ("(17)", RX, CR, "((") and their refinement,
    each as `genres` items (`number` and ID3v1's `name`, or `text`);
  - a declared size past the input is a warning, and what's there is read; 2.4's footer and an
    appended tag only where the specification places them (at the end, before ID3v1).
- **ID3v1 and v1.1**: "TAG" in the last 128 bytes; ISO-8859-1 fields, trailing NULs and spaces
  off; v1.1's track when byte 125 is 0 and 126 isn't; the genre's ID3v1 name (0 to 125).
- **APEv2** (and v1): its 32-byte footer at the end (before ID3v1, beside an appended ID3v2.4),
  the header when its flag says so, each item's key and value (UTF-8 text split at NULs, a binary
  or locator item's range). Only the items: no picture is taken from them.
- **MP3** (`media/mp3.cpp`):
  - the tags at the end are found first (their signatures where their specifications place
    them), so the audio's end is known; then the first frame's header at the audio's start (no
    search: a header that isn't there is a warning);
  - Xing or Info after the side information (layer III), or VBRI at 32 bytes after the header;
    LAME's tag after Xing's fields, read when its version starts with a letter, its CRC (CRC-16
    over the frame's first 190 bytes, from 0, reflected) checked, its fields as stated (the
    replay gains' bits, the encoder delay and padding, the preset);
  - **the duration:** Xing's or VBRI's frames × the frame's samples ÷ the rate. Without either,
    the frames are walked to the audio's end, 4 bytes read a frame: a header that isn't the
    stream's (version, layer and rate) or a frame past the end loses sync, a warning with its
    offset, and no duration. The free format can't be walked. **Never the size over a bitrate;**
  - **the bitrate:** Info's frame header's; Xing's or VBRI's bytes × 8 ÷ the duration; the walk's
    one bitrate, or its bytes over its duration when frames differ; else none.
- **FLAC** (`media/flac.cpp`): every metadata block to the last: STREAMINFO (first, else the op
  fails), VORBIS_COMMENT, PICTURE, CUESHEET (its tracks, indices, and its tracks as chapters but
  the lead-out), SEEKTABLE's count, APPLICATION's id, PADDING's size; each block's length checked
  against the input; the first frame's sync code checked. Total samples of 0 is unknown: no
  duration.
- **Vorbis comments**: the vendor, every comment in order with its range (in Ogg, its first to
  last byte, page headers between), METADATA_BLOCK_PICTURE's base64 decoded (at most 16 MiB) and
  read as a FLAC PICTURE, CHAPTERxxx and CHAPTERxxxNAME as chapters.
- **Ogg** (`media/ogg.cpp`):
  - pages walked from the start, each read whole and its CRC checked, until every stream has its
    header packets read: Vorbis's identification and comment headers (the setup header isn't
    read), OpusHead and OpusTags, FLAC's mapping packet and its metadata blocks; packets joined
    over pages in memory, at most 16 MiB; any other codec named by its first packet's signature
    (Theora, Speex, Skeleton, Kate, VP8, CELT) and not read;
  - a stream's duration: its last page's granule position, the last page found by searching back
    from the end within 65,307 bytes, over its rate (Opus: less its pre-skip, at 48 kHz). The
    file's: its longest stream's, when every stream of a known codec has one;
  - a file that doesn't end with a whole page is cut: no duration, a warning. A first page after
    other streams' pages, or a page near the end of a stream that didn't start at the file's
    start, is a chained file, whose later streams aren't read (a warning);
  - a picture's bytes over two pages are joined (`decoded: "pages"`), the range their hull.
- **WAV** (`media/wav.cpp`, on `media/riff.h`):
  - RIFF, RF64 and BW64; RF64's sizes of 0xFFFFFFFF from ds64 (its RIFF and data sizes, sample
    count, table);
  - fmt: WAVEFORMATEX, WAVEFORMATEXTENSIBLE's valid bits, channel mask and subformat GUID (its
    format tag when it's the KSDATAFORMAT base GUID); the codec is the tag (`0x0001`) or the GUID;
    the bitrate the stated average bytes a second × 8;
  - the duration: data's size ÷ the block align for PCM, IEEE float, A-law and µ-law (else
    fact's sample count) ÷ the rate; a data size that isn't whole blocks, or a data chunk past the
    end, gives none;
  - LIST/INFO and LIST/adtl (labl as the cue points' titles), bext (every field with its range,
    loudness from version 2, the coding history), cue (as chapters), smpl, `id3 `/`ID3 ` (the ID3
    reader); INFO's and bext's text is ASCII, else its hex with `notAscii` (no encoding is stated);
  - a chunk past what holds it is a warning, and the walk stops; an odd size's pad byte is
    skipped.
- **AIFF and AIFF-C** (`media/aiff.cpp`, IFF on `media/riff.h`, big-endian): COMM (the 80-bit
  extended rate read exactly: its mantissa over a power of two, or none past 64 bits; AIFF-C's
  compression type and name), SSND's offset, block size and data's range, FVER, NAME, AUTH,
  `(c) `, ANNO, COMT, MARK, INST, an `ID3 ` chunk. The duration is COMM's sample frames ÷ the
  rate, as the specification defines them, for AIFF and the uncompressed AIFF-C types only. A
  compressed AIFF-C has none ("Video", question 1).
- **M4A** (`media/mp4.cpp`, `media/mp4.h`, on `media/isobmff.h`): the box structure (`ilst` is a
  container now, so its items are nodes); ftyp; mdat skipped by its size; moov's mvhd, each trak's
  tkhd, mdhd (its language when it packs three letters a to z, else `languageCode`), hdlr, and the
  first sample entry: an audio one's channels, sample size and rate, then esds (the descriptors'
  expandable lengths checked against the box; ES, DecoderConfig with its object type and
  bitrates, AudioSpecificConfig's object type, frequency and channels), alac, dOps, dfLa's
  STREAMINFO, btrt; a track of another handler gives its FourCC only (158 reads the rest).
  udta's or moov's meta (ISO's full box or QuickTime's plain one) and its ilst: every item with
  its data boxes (well-known types 1, 2, 4, 5 as text; 21 and 22 as integers; 13, 14, 27 and
  covr's 0 as a picture's range; others as hex), `----` items by their mean and name; Nero's
  chpl. The duration: mvhd's, else the first audio track's mdhd. The edit lists' `playedDuration` is
  beside it ("Video"); iTunSMPB is kept raw.
  - **Not in a public specification, read as real files lay them out:** iTunes' aART, trkn, disk
    (the number at bytes 2–3, the total at 4–5), gnre (ID3v1's genre plus one), covr's data type
    0, and Nero's chpl (version 1: 4 reserved bytes, a count, then each start in 100 ns units and
    a length-prefixed title). Our own writer and AVFoundation's files are their check.

#### The bytes read

`tests/media_tests.cpp` adds four files built at test time (never committed):

| File | Its size | Bytes read |
| --- | --- | --- |
| a WAV with 1 GiB of data | 1,073,741,868 | 44 |
| an M4A with 1 GiB of mdat, moov after it (the vectors' own moov) | 1,073,743,280 | 1,512 |
| a CBR MP3 of 524,286 frames, no Xing (walked) | 201,325,824 | 2,097,230 (4 bytes a frame) |
| an Ogg Vorbis of 3,084 pages (the vectors' header pages, then our own) | 201,277,878 | 66,776 (the header pages and the last 65,307 bytes) |

**Speed** (`--bench-media`, best of 5, 2026-11-27; the same machines as the pictures', Windows' run
alone): a fraction of a millisecond but for the MP3 walked, whose time is its 524,286 reads of 4
bytes.

| Case | Windows | M4 | Ubuntu VM | wasm |
| --- | --- | --- | --- | --- |
| the WAV, 1 GiB | 0.074 ms | 0.021 ms | 0.035 ms | 0.048 ms |
| the M4A, 1 GiB, moov last | 0.183 ms | 0.059 ms | 0.092 ms | 0.289 ms |
| the CBR MP3, 201 MB, walked | 58.953 ms | 21.522 ms | 35.406 ms | 36.907 ms |
| the Ogg Vorbis, 201 MB | 0.799 ms | 0.465 ms | 0.807 ms | 1.048 ms |

#### Limits

The pictures' limits, and: the MP3 frame walk, the Ogg page walk, the APE items, Vorbis comments,
CUESHEET tracks, cue points, ds64's table, smpl's loops, chpl's chapters and ilst's items count
against *Most entries*; a decoded picture, a decompressed or unsynchronised frame, an unsynchronised
2.2 or 2.3 tag, an Ogg header packet and base64 are capped at 16 MiB (`kMaxDecoded`), with a warning
past it; ID3's declared size, a FLAC block's length, an esds descriptor's length, a RIFF or IFF
chunk's size and an Ogg page's lacing are checked against the input before anything in them is read.
Errors added: `flacStreamInfo` (no STREAMINFO first), `oggPage` (the first page isn't whole or fails
its CRC).

#### Proofs

- **`media-oracle.py`** (standard library only) writes every format and feature above with its own
  writers and works out each record: 77 cases (29 for audio: 19 whole records, 6 made by hand, 4
  refusals), 65 files. Python's own `wave` writes one WAV independently. By hand: an ID3 tag whose
  size runs past the file, unsynchronisation inside a frame header and before the padding, an MP3
  that loses sync, one whose last frame is cut, a FLAC with total samples 0, an Ogg whose last
  page is cut, two Ogg streams interleaved, an odd chunk's pad byte and a data chunk past the end,
  an ilst item with a bad length, ID3v2, APEv2 and ID3v1 disagreeing.
- **The systems' own encoders and readers**: the M4's `afconvert` (WAV, RF64, BW64, AIFF, AIFF-C,
  M4A with AAC, HE-AAC, ALAC and FLAC, M4B, MP4 with AAC and Opus, FLAC; its MP3, Vorbis and every
  Ogg output fail), a Swift program of ours on AVFoundation (an M4A with iTunes items and cover
  art), `afinfo` and `mdls`; Windows' MediaTranscoder (MP3, AAC and ALAC M4A, FLAC, WAV) and
  MusicProperties, and the Shell property system. Every disagreement is a tool's estimate, its
  decoder's view or a convention the specification doesn't make: a duration from the size over a
  bitrate where the record counts frames or has none; M4A's duration less iTunSMPB's priming and
  remainder where the record gives mvhd's; a 16-bit sample size for AAC, MP3 and Opus, which state
  none; a computed bitrate beside the one esds states; TPE2, ALBUMARTIST and YEAR mapped to album
  artist and year; Windows cutting an odd-sized INFO chunk's last byte and showing Latin-1 as UTF-8;
  Windows' 2.0 s for FLACs whose STREAMINFO says 2.5; Apple's ima4 AIFF-C, whose numSampleFrames
  counts packets of 64 where the specification says sample frames (so a compressed AIFF-C has no
  duration); afinfo's count of a VBRI header's frames (one less than it states, which the record
  keeps as stated).
- **Fuzz:** the `media` target's audio signatures (`BM_FUZZ_MEDIA_FORMAT` 7 to 13), 60 s each, and
  WebP on the RIFF reader: no finding.
- **The engine on every target:** Windows natively (319,956 passed) and in WebAssembly (317,983),
  104,810 cases compared, 0 differences; the M4 (319,953) and the Ubuntu VM (319,956) against
  Windows, 104,810 cases each, 0 differences. 0 build warnings but the M4's two duplicate
  `libcrypto.a` linker notes.

#### The WebAssembly growth

Gzip -9 of the worker against `b7ca5f04`, built at paths of the same length: **+56.7 KB**
(1,940,553 → 1,997,280 bytes; 5,622,766 → 5,749,561 raw). No library.

### Video

Parse media reads MP4, MOV and 3GP (and fragmented MP4), Matroska and WebM, AVI with OpenDML, and
FLV, from their public specifications (SOURCES.md, "Parse media (video)"). No library is used, and
no library's source was read. The op is still version 2. The *Format* parameter gains `mp4`, `mov`,
`threegp` (shown as "3GP"), `mkv` ("Matroska"), `webm`, `avi` and `flv`.

**Detect**, after the images' and audio's signatures:

| Format | Signature | Word |
| --- | --- | --- |
| MP4, MOV, 3GP | an `ftyp` whose brands name it. M4A's brands come first (the audio's rule). Then the major brand, else the first compatible one, that's QuickTime's `qt  `, 3GPP2's `3g2*`, 3GPP's `3gp*`, `3gr*`, `3gs*`, `3ge*`, `3gh*`, `3gm*` or `3gt*`, or one of MP4's (`mp41`, `mp42`, `isom`, `iso2` to `iso9`, `avc1`, `dash`, `msdh`, `msix`, `M4V `, `M4VH`, `M4VP`, `mp71`, `f4v `, `cmfc`, `cmf2`, `MSNV`, `XAVC`). An MP4 brand whose tracks are all audio is still **m4a** (`mp4TrackKinds`) | **mov**, **3g2**, **3gp**, **mp4** |
| QuickTime without `ftyp` | a first box of `moov`, `mdat`, `wide`, `free` or `skip`, **and** a `moov` among the top-level boxes (`hasMoov`, at most 4,096 boxes walked by their sizes) | **mov** |
| Matroska, WebM | the EBML header `1A 45 DF A3`, whose `DocType`, read within the first 4 KiB, is `matroska` or `webm` | **mkv**, **webm** |
| AVI | `RIFF` at 0, `AVI ` at 8 | **avi** |
| FLV | `FLV`, then version 1 | **flv** |

**M4A and the movies are one family.** Any of `m4a`, `mp4`, `mov` and `threegp` chosen reads a
file Detect calls any of them. The word stays Detect's, except that a chosen movie value makes an
`m4a` an `mp4`.

**The record adds** (absent when the file doesn't state it):

| Member | What |
| --- | --- |
| `durationFrom` | also `mehd` (a fragmented MP4's whole duration, when mvhd's is 0), `info` (Matroska), `avih`, `dmlh` (AVI) and `onMetaData` (FLV) |
| `playedDuration`, `playedDurationFrom` | an MP4's (and an M4A's) edit lists' duration, `"elst"` (below) |
| `streams[]` | also `kind` `video`, `text`, `timecode`, `metadata`, `subtitle` (Matroska), `midi` (AVI). A video stream adds `width` and `height` (the sample entry's, PixelWidth/Height, BITMAPINFOHEADER's), `displayWidth` and `displayHeight` (tkhd's 16.16, or Matroska's), `rotation` (0, 90, 180 or 270, only where tkhd's matrix is exactly one), `matrix` (tkhd's 9 values as stored, when it isn't the identity), `frameRate` and `frameCount` (below), `codecs` (RFC 6381's, from avcC, av1C or vpcC's stated bytes). Then the codec's configuration as stated (`avcC`, `hvcC`, `av1C`, `vpcC`, `esds`), `pixelAspectRatio`, `colour` (`colr`'s nclx or nclc with H.273's names, or the ICC profile's range; Matroska's Colour), `cleanAperture`, `compressorName`, `depth`, `edits`, and the format's own objects (`strh`, `bitmapInfoHeader`, `waveFormatEx`, `vprp`, `indx`, `flv`, `timecode`) |
| `mp4`, `mov`, `3gp`, `3g2`, `mkv`, `webm`, `avi`, `flv` | the format's own facts (below) |
| `tags.<source>` | also `quicktime` (moov's meta with `keys`: every item by its key and namespace), `udta` (the user data's ©-items and other boxes), `3gpp` (TS 26.244's user data), `matroska` (`tags`: each Tag with its `targets` and its SimpleTags, nested), `riff` (AVI's INFO) and `flv` (`onMetaData`, its AMF values as a tree) |
| `gps` | also `text` (ISO 6709's string as stated) and `source`: `quicktime:location.ISO6709`, `udta:©xyz`, `3gpp:loci`. The first location stated is kept; a later one stays in its tags |
| `chapters[]` | also Matroska's: `{source "matroska", edition, depth, uid, stringUid, start, end, unit "ns", hidden, enabled, title, language}`, a nested atom after its parent with its `depth` |
| `pictures[]` | also QuickTime's `com.apple.quicktime.artwork` (`quicktime:artwork`) and a Matroska attachment whose MIME is an image (`matroska:attachment`, its FileDescription as `description`) |

**The common names:**

- **QuickTime's keys** (QTFF, "QuickTime Metadata Keys"): `com.apple.quicktime.` + title,
  artist, album, creationdate (`date`), genre, comment, composer, copyright, description, make,
  model, software.
- **The user data's ©-items** (QTFF's text atoms): ©nam, ©ART, ©alb, ©day, ©cmt, ©too `encoder`,
  ©wrt, ©cpy, ©mak, ©mod, ©swr, ©des, ©gen. An item holding `data` boxes, as ffmpeg writes them, is
  read as iTunes' items are.
- **3GPP:** titl `title`, perf `artist`, albm `album`, gnre, cprt, dscp `description`, yrrc `date`
  (a number). auth, rtng, clsf, kywd and loci are kept raw.
- **Matroska:** Info's Title `title`; the tags document's TITLE, ARTIST, COMPOSER, GENRE, COMMENT,
  COPYRIGHT, ENCODER, DESCRIPTION, DATE_RELEASED and DATE_RECORDED (`date`), only from a tag for
  the whole segment (no UIDs in its Targets, its TargetTypeValue 50 or not stated). A track's or a
  chapter's tag is kept, never mapped.
- **AVI:** INFO's, as WAV's.
- **FLV:** none. onMetaData's properties are the muxer's (FLV 10.1, E.5).

#### The formats' rules

- **MP4, MOV and 3GP** (`media/mp4.cpp`, which reads M4A's moov too):
  - **the top level:** ftyp, the first moov, the first mdat (`mdatOffset`, `mdatSize`; more are
    counted, `mdats`), `moof` boxes counted (`fragments`) and never read, each `sidx`'s header
    (`references` counted, never read). A moov of size 0 runs to the end, as 14496-12 says. The
    structure no longer opens `moof` and `traf`;
  - **tkhd:** its matrix and its width and height (16.16). `rotation` is given only when the
    matrix is exactly a rotation: a, b, c, d of 0 and ±1, u and v of 0, w of 1 (any translation);
  - **mvhd:** `creationDate` and `modificationDate` (seconds since 1904-01-01 UTC as ISO 8601; 0
    is unset);
  - **the sample entries:**
    - a `vide` track's VisualSampleEntry (QTFF's video sample description has the same bytes):
      width, height, compressor name, depth. Then its boxes: avcC (profile, compatibility,
      level, NAL length, the SPS and PPS counts), hvcC (profile space, tier, profile,
      compatibility, constraints, level, chroma format, bit depths, the stated average frame
      rate, its NAL arrays' types and counts), av1C, vpcC (version 1), esds (an MPEG-4 Visual
      stream's DecoderSpecificInfo isn't read: it's a VOL header, not an AudioSpecificConfig),
      pasp, colr, clap, btrt;
    - a `soun` track's: QTFF's sound description v1 and v2 (v2's rate is a 64-bit float, written
      as stated; its channels and bits), the codec boxes inside QuickTime's `wave` too;
    - a `tmcd` track's timecode description (flags, timescale, frame duration, frames a second);
    - a text, subtitle or caption track: its FourCC;
  - **stts:** its entry count and first entry only. One entry is one constant delta: `frameRate`
    is the track's timescale over it (reduced), and `frameCount` its sample count. Otherwise
    neither is given: never an average;
  - **elst**: each edit as stated (`segmentDuration` in the movie's timescale,
    `mediaTime`, -1 for an empty edit, `mediaRate`), at most 1,024 listed (`editsMore`). Its
    segment durations summed, over mvhd's timescale, are the stream's `playedDuration`. The
    record's `playedDuration` is the longest track's, given only when every track has an edit list
    that can be read whole. `duration` stays mvhd's;
  - **mvex:** mehd's fragment duration and the trex count. With mvhd's duration 0, mehd's is the
    duration (`durationFrom: "mehd"`);
  - **moov's meta with `keys`** (QuickTime's metadata, hdlr `mdta`): ilst's items are keys'
    1-based indexes. Each item gives its key, namespace and data boxes (types 1, 2, 4, 5 as text;
    21, 22 as integers; 23 and 24 as the big-endian floats they are; 13, 14 as a picture's range).
    `com.apple.quicktime.location.ISO6709` is the GPS. An item naming a key that isn't there is a
    warning;
  - **udta:** meta and chpl as in M4A ("Audio"); a ©-item as QTFF's text list (each with its
    language: an ISO 639-2/T code, or `macLanguage` below 0x400) or as data boxes; ©xyz is the GPS;
    3GPP's items; Adobe's `XMP_` as the XMP packet; any other box by its key and range;
  - **ISO 6709** (`iso6709`): latitude, longitude and an optional altitude, then an optional CRS
    and `/`. Degrees as stated keep their digits; degrees with minutes (and seconds) are computed
    as a double, as Exif's GPS is. Anything else is a warning, and no GPS;
  - **loci:** its longitude, latitude and altitude are 16.16 fixed-point. Each is exactly a
    decimal, written as stated;
  - **the handler's name:** QuickTime's (component type `mhlr` or `dhlr`) is a Pascal string.
- **Matroska and WebM** (`media/mkv.cpp`):
  - EBML elements: an ID of 1 to 4 bytes (its marker kept), a size of 1 to 8 bytes (all ones:
    unknown). An element longer than its parent is a warning (`ebmlSize`). It's read to its
    parent's end, and nothing after it in that parent;
  - the EBML header (its versions and DocType), then the Segment (its size, or `null` when
    unknown);
  - **the top-level elements are read up to the first Cluster.** At it, if the SeekHead names an
    element after it (other than a Cluster), the reader jumps: the SeekHead's elements not yet
    read (Cues, Chapters, Tags, Attachments, a second SeekHead, whose entries are followed too)
    are read in their offsets' order, and **the Clusters are never walked** (`clusters` is then
    absent). Without one, the walk goes on: **each Cluster is skipped by its size** (its header
    read) and counted;
  - **a Cluster of unknown size** (a live WebM) has no size to skip by. Its children are walked by
    their sizes until a top-level ID, at most the entries left before *Most entries*. Then a
    warning (`clusterWalk`) says where the walk stopped and how many bytes weren't read;
  - a SeekHead entry past the Segment is a warning (`seekOutside`) and isn't followed. One whose
    target holds another element is a warning (`seekMismatch`);
  - **Info:** TimestampScale (1,000,000 ns when not stated, RFC 9559's default), Duration (its
    float as stored, `duration`, with `durationBytes` 4 or 8), DateUTC (`dateUtc` in ns since
    2001-01-01, and `date` in ISO 8601), Title, MuxingApp, WritingApp, SegmentUUID;
  - **the duration** is Duration × TimestampScale ns, exactly. A binary float is a fraction whose
    denominator is a power of two, so the seconds are a `{num, den}` whose `decimal` is always
    exact: **the decimal is the stored float's own value, every digit of it**. A float64 Duration
    of 1001.1 ms gives 1.0011000000000000227373675443232059478759765625 s, not 1.0011
    (`exactRatio`);
  - **each TrackEntry:** its type (as `kind`), CodecID (as `codec`), CodecPrivate's range (and
    for `V_MS/VFW/FOURCC` its BITMAPINFOHEADER's FourCC, for `A_MS/ACM` its format tag, for AVC
    its `codecs`), Language, and LanguageBCP47, which wins as `language` (the other is
    `languageLegacy`). Then Name, the enabled, default, forced and lacing flags, CodecDelay,
    SeekPreRoll, and DefaultDuration in ns (a video track's `frameRate` is 10⁹ over it, reduced).
    Video gives the pixel and display sizes, crops, interlacing, stereo and alpha modes, and
    Colour. Audio gives SamplingFrequency and OutputSamplingFrequency (floats as stored), Channels
    and BitDepth. **Only what's stated:** RFC 9559's defaults aren't written for an element that
    isn't there;
  - **Tags:** each Tag's Targets (TargetTypeValue, TargetType, the UIDs), then its SimpleTags,
    nested (name, language, default, string, or a binary's range);
  - **Chapters:** each EditionEntry (`editions`: its UID, flags and atom count), and each
    ChapterAtom as a chapter. Its title and language are the first ChapterDisplay's;
  - **Attachments:** each AttachedFile (name, MIME, description, UID, its data's range); an image
    is a picture too;
  - **Cues:** its range and CuePoints counted, never read.
- **AVI** (`media/avi.cpp`, on WAV's `media/riff.h`):
  - hdrl's avih (every field), each strl's strh (every field), strf (BITMAPINFOHEADER for `vids`,
    WAVEFORMATEX for `auds`), strn, vprp and indx (a super index's header: its entries in use, its
    chunk id), and odml's dmlh;
  - LIST INFO's chunks to `tags.riff`, as WAV's;
  - **movi and idx1 are skipped by their sizes, never read** (`idx1.entries` is its size over 16).
    The AVIX RIFFs after the first are listed by offset and size (`avix`), each skipped;
  - **the duration:** the total frames × avih's dwMicroSecPerFrame, exactly. dmlh's total frames
    (OpenDML's, the whole file's) are used when there's a dmlh (`durationFrom: "dmlh"`), else
    avih's, which are the first RIFF's (`"avih"`);
  - **a stream:** `frameRate` (video) or `rate` is strh's dwRate / dwScale, reduced. `frameCount`
    is dwLength, and the stream's `duration` is dwLength × dwScale / dwRate. All as stated;
  - the codec: a video stream's biCompression, an audio stream's format tag (`0x0055`), named by
    our tables. An audio `bitrate` is its stated nAvgBytesPerSec × 8;
  - a chunk past what holds it is a warning (`chunkCut`), and that level's walk stops.
- **FLV** (`media/flv.cpp`):
  - the header (version, its audio and video flags, DataOffset), then the tags from DataOffset,
    each skipped by its DataSize. The first script tag named `onMetaData` is read (AMF 0: numbers,
    booleans, strings and long strings, objects, ECMA and strict arrays, dates, null, undefined,
    references; a typed object as an object). So are the first audio and video tags' codec bytes,
    with AAC's AudioSpecificConfig (the stream's `sampleRate` and `channels`) and AVC's
    configuration record (`codecs`) when that tag is the sequence header;
  - **the walk stops** once it has them (as the header's flags say), or after 64 tags. The tags
    after them are never walked (`tagsWalked`, `notWalkedFrom`);
  - the audio tag's SoundRate, SoundSize and SoundType are in the stream's `flv` object as stated.
    They aren't the stream's `sampleRate` or `channels`, since FLV 10.1 says AAC's are always 3 and
    1 and its AudioSpecificConfig says the real ones;
  - **the duration** is onMetaData's `duration` (a double of seconds), the muxer's claim, given as
    the exact fraction the double is (`durationFrom: "onMetaData"`). Its width, height, frame rate
    and data rates stay in `tags.flv.onMetaData`;
  - onMetaData cut short (its tag ends inside its values) is a warning (`amfCut`), and what was
    read stays. A name that's there twice, or isn't UTF-8, is a warning (`amfName`): its value is
    read past, not kept.

**Four decisions about what the record states, each with a vector:**

1. **A compressed AIFF-C has no duration.** Apple's writers put packets where AIFF-C says sample
   frames (an ima4 file's COMM counts its 34-byte packets of 64 frames). So numSampleFrames can't
   be read as frames exactly. The uncompressed types (NONE, sowt, twos, fl32, FL32, fl64, FL64,
   in24, in32, `raw `) keep it. `comm.sampleFrames` is kept as stated. The vector: "AIFF-C: ima4,
   compressed: no duration".
2. **No `albumArtist` from ID3's TPE2 or Vorbis's ALBUMARTIST.** Both stay raw under their own
   names (the audio's vectors hold it). iTunes' aART is iTunes' own `albumArtist`.
3. **The edit lists' `playedDuration`**, for M4A and the movies alike (above). The vector: "M4A:
   an edit list's played duration".
4. **VBRI's frame count is kept as stated**, without subtracting one. afinfo's duration is one
   frame shorter (it counts the VBRI frame out). With no public specification, the record doesn't
   adjust it (the VBRI vector).

#### The bytes read

`tests/media_tests.cpp` adds four 1 GiB files built at test time (never committed), each held
under 64 KiB read:

| File | Its size | Bytes read |
| --- | --- | --- |
| an MP4 with 1 GiB of mdat, moov after it (the vectors' H.264 and AAC moov) | 1,073,743,161 | 1,541 |
| a Matroska of 1,024 Clusters of 1 MiB, a SeekHead naming its Tags after them | 1,073,754,593 | 565 |
| the same without a SeekHead: the Clusters skipped by their sizes | 1,073,754,455 | 12,685 (12 bytes a Cluster) |
| an OpenDML AVI: the vectors' hdrl, a RIFF AVI and an AVIX of 512 MiB of movi each | 1,073,742,628 | 442 |

The audio's M4A with moov last reads 1,584 bytes, its stts too.

**Speed** (`--bench-media`, best of 5, 2026-11-27; the same machines as the pictures'):

| Case | Windows | M4 | Ubuntu VM | wasm |
| --- | --- | --- | --- | --- |
| the MP4, 1 GiB, moov last | 0.177 ms | 0.060 ms | 0.092 ms | 0.250 ms |
| the Matroska, 1 GiB, SeekHead | 0.131 ms | 0.043 ms | 0.054 ms | 0.095 ms |
| the Matroska, 1 GiB, walked | 0.946 ms | 0.376 ms | 0.508 ms | 1.164 ms |
| the OpenDML AVI, 1 GiB | 0.108 ms | 0.036 ms | 0.053 ms | 0.088 ms |

A fraction of a millisecond, or about one for the 1,024 Clusters walked: the bytes read are the
same on every target, and the media data is never read.

#### Limits

The pictures' and the audio's, and:

- the top-level boxes, the moof count, sidx, edits, keys, ilst's items, the user data's values,
  hvcC's arrays, every EBML element, the AVI chunks and the FLV tags and AMF properties count
  against *Most entries*;
- an unknown-size Cluster's walk stops with a warning before *Most entries*;
- the FLV walk stops after 64 tags;
- the nesting of AMF values and Matroska's SimpleTags and ChapterAtoms is held to fixed depths
  (32 and 8);
- every element's, box's and chunk's size is checked against what holds it before anything in it
  is read.

No error was added: a file Detect takes has a header the readers can always start on.

#### Proofs

- **`media-oracle.py`** writes every format above with its own writers, and works out each
  record: 104 cases, 87 files. The video's are 27: 16 whole records, 6 made by hand (subsets), 3
  with a *Format* chosen in the movies' family, and 2 refusals. The cases made by hand: a box whose size runs past the file, a tkhd
  matrix that isn't a rotation (a whole record), a moov of size 0, an EBML element longer than its
  parent, a SeekHead pointing outside the Segment, Clusters of unknown size (a whole record) and
  one past *Most entries*, an AVI whose movi runs past the file, an AVI with an AVIX RIFF (a whole
  record), and an FLV whose onMetaData is cut. moov after a 1 GiB mdat is in the tests above.
- **The systems' own encoders and readers:**
  - **the M4:** a Swift program of ours on AVFoundation's AVAssetWriter wrote 7 movies. They are
    H.264 and HEVC, in MOV, MP4, M4V and 3GP, with AAC, QuickTime's metadata and a location, or
    the common keys, and rotations. `avconvert` re-wrapped 2 of them. AVFoundation's own reading
    (`video-read.swift`) and Spotlight (`mdls`) read them and our vectors: 288 fields compared, 278 agree, 10 disagree, 44 not compared
    (bit rates, which Spotlight measures, and the files AVFoundation can't open: our Matroska,
    WebM, AVI and FLV, and three made-by-hand MP4s);
  - **Windows:** MediaTranscoder made 3 MP4s (H.264 and HEVC) and an AVI from the Mac's MP4.
    VideoProperties wrote their titles (not the AVI's). The Shell property system read those,
    the Mac's files and our vectors: 213 fields compared, 191 agree (9 by the system's rounding),
    22 disagree, 67 not compared (bit rates, which the system measures);
  - **No system tool here writes Matroska or FLV:** our writer and hand-made files are their only
    files;
  - **Every disagreement is explained:**
    - AVFoundation leaves out a video track whose codec configuration it can't use: our vectors'
      made-up parameter sets, an avc1 without avcC, AV1 and VP9 with no samples;
    - AVFoundation gives a movie's duration less AAC's priming (2,112 samples) where the record
      gives mvhd's;
    - AVFoundation gives 0 s for our fragmented MP4 with no samples, where mehd states 12 s;
    - Windows names H.264 and HEVC by its decoder's subtype (`H264`, `HEVC`), where the record
      gives the sample entry's FourCC as stored (`avc1`, `hvc1`);
    - Windows gives an AVI the longest stream's length (dwLength × dwScale / dwRate), where the
      record gives the frames × µs a frame. The record has each stream's
      duration too;
    - Windows gives FLV the onMetaData's width and height and SoundRate's nominal 44,000 Hz,
      where the record gives AudioSpecificConfig's 44,100;
    - Windows takes a Matroska TITLE whose Targets name a track as the file's title.
- **Fuzz:** the `media` target with each video signature at the front (`BM_FUZZ_MEDIA_FORMAT` 14 to
  21: MP4, MOV, QuickTime without ftyp, 3GP, Matroska, WebM, AVI, FLV), and M4A and an mp42 ftyp
  again (12, 13: the moov reader grew), 60 s each: no finding.
- **The engine on every target:** Windows natively (320,051 passed) and in WebAssembly (318,078),
  104,837 cases compared, 0 differences; the M4 (320,048) and the Ubuntu VM (320,051) against
  Windows, 104,837 cases each, 0 differences. 0 build warnings but the M4's two duplicate
  `libcrypto.a` linker notes.

#### The WebAssembly growth

Gzip -9 of the worker against `e899c746`, each built from a copy at a path of the same length:
**+45.4 KB** (2,002,591 → 2,047,966 bytes; 5,749,579 → 5,845,354 raw). No library; `media/mkv.cpp`,
`avi.cpp` and `flv.cpp` build with `-Oz`, as the other readers do. Parse media in all: +72.0 KB
(pictures), +56.7 KB (audio), +45.4 KB (video), about 174 KB gzipped, each measured against its own
base.

### The Text encoding

Old files often keep text that their specification calls ISO-8859-1 or ASCII in a local code page
instead: Greek tags in Windows-1253, Cyrillic in Windows-1251. Read as the specification says,
the record is right and unreadable ("ÁÃÍÙÓÔÏÓ" for "ΑΓΝΩΣΤΟΣ"). The *Text encoding* parameter
(`textEncoding`, under More options) reads that text in a code page the user chooses. The op is
still version 2. `paramsVersion` stays 1: the new parameter's default is the old reading.

- **Its values:** `spec` (the default, "As the specs say"), or any encoding of the engine's table
  (`text/encodings.h`), with the control Fix mojibake's encodings use.
- **Never guessed:** the user chooses it. Nothing reads a code page from the text.
- **The text that takes it** (each reader calls `Ctx::legacy`):

| Text | Reader | Its specification says |
| --- | --- | --- |
| ID3v1 and v1.1's fields | `id3.cpp` | ISO-8859-1 |
| ID3v2.2 to 2.4's strings of text encoding 0: text frames, TXXX, COMM and USLT (their descriptions too) | `id3.cpp` | ISO-8859-1 |
| RIFF INFO's chunks (WAV, AVI) | `wav.cpp`, `avi.cpp` | not stated (read as ASCII, else hex) |
| WAV's adtl `labl` and `note` | `wav.cpp` | not stated |
| bext's text fields and its coding history | `wav.cpp` | ASCII (EBU Tech 3285) |
| AIFF's NAME, AUTH, `(c) ` and ANNO, COMT's comments, MARK's marker names | `aiff.cpp` | ASCII (AIFF 1.3) |
| AVI's `strn` | `avi.cpp` | not stated (UTF-8 when it's valid) |
| QuickTime's user data text whose language is a Mac language code | `mp4.cpp` | that language's Mac encoding |

- **What doesn't take it, and why:**
  - text whose encoding is stated as UTF-8 or UTF-16: ID3v2's encodings 1 to 3, Vorbis comments,
    APEv2, iTunes' `ilst`, QuickTime's keys, 3GPP's user data, Matroska's UTF-8 elements, FLV's
    AMF strings, XMP;
  - QuickTime's user data text with an ISO 639 language (UTF-8, by QTFF);
  - identifiers: ID3v2's URLs (W frames, WXXX's URL), MIME types (APIC, GEOB), PRIV's and UFID's
    owners, Matroska's String elements (CodecID, Language). They're ASCII in practice, and a code
    page doesn't make one;
  - the images' text (Exif's ASCII, PNG's tEXt and zTXt, GIF's and JPEG's comments, IPTC): left out,
    as the case is audio's. `Ctx::legacy` would take them as it is;
  - ASF: its text is UTF-16 (below).
- **The record:**
  - `textEncoding` at the top, after `mime`: the encoding's id, only when it isn't `spec`;
  - a unit the chosen encoding doesn't define is U+FFFD, with a `textEncoding` warning at the
    unit's offset in the input: "The ID3v2 frame TIT2 at 22: D2 isn't Windows-1253 text, read as
    U+FFFD". At most 16 such warnings for one value;
  - every value's range stays the input's, so "Its bytes", a Hex view's marks and pins are the same
    whatever the encoding. An unsynchronised ID3 tag's units keep their own offsets (its Piece).
- **The proofs:**
  - `media-oracle.py --generated <ops>` writes 7 cases into a copy of `src-shared/ops` when the
    tests run. They're never committed: `made.json` is 798 KB. The cases:
    - a Greek Windows-1253 MP3, as a whole record (ID3v2.3's encoding 0 with a UTF-16 TALB that
      doesn't take it, COMM, ID3v1.1);
    - the same file at the default (ISO-8859-1's reading);
    - a Cyrillic Windows-1251 MP3, as a whole record;
    - a byte Windows-1253 doesn't define (U+FFFD, its warning at 22);
    - RIFF INFO in a WAV, in Windows-1251 and at the default (hex, `notAscii`);
    - RIFF INFO in an AVI, in Windows-1253;
  - `tests/media_tests.cpp` makes a Greek MP3 at test time and checks both readings, in CI;
  - the fuzz target takes `BM_FUZZ_MEDIA_TEXT`: 6 runs of 60 s (MP3 in Windows-1253 and Shift_JIS,
    WAV, AIFF, MOV, AVI), no finding.
- **The WebAssembly growth** (Fix mojibake's and the pins' changes too): gzip -9 of
  the worker against `fca2bfac`, each built from a copy at a path of the same length, **+10.2 KB**
  (2,042,797 → 2,053,001 bytes; raw 5,845,346 → 5,870,359). It wasn't broken down. The likely
  bulk is the text decoders' code instantiated for Parse media's own sink.

### ASF, WMV and WMA

Parse media reads ASF files' Header Object: WMV, WMA, and ASF files of other streams. It's written
**without Microsoft's ASF specification**, whose licence ended its grant on 2012-01-01 (it asks for
new implementations to cease, for a full implementation, and for its information not to be
disclosed). That licence binds those who use that document; a file format's layout (its GUIDs, sizes
and field order) is functional fact. So the reader is learned from four sources only, each object's
on record in SOURCES.md, "Parse media (ASF, WMV, WMA)":

- **VLC's ASF demuxer and muxer** (`modules/demux/asf/`, `modules/mux/asf.c` at `a75e766d82`,
  LGPL-2.1), read for the layout only: which objects, which fields, their sizes and order. No code
  was copied or transliterated: `media/asf.cpp` is our own module, in our shape and words. The
  GUIDs are facts, in our own table;
- **Microsoft's public Windows Media Format SDK documentation:** the attribute list (the `WM/`
  names and their types), `WM_PICTURE`;
- **the Library of Congress's format descriptions** of ASF, WMV and WMA: the Header Object's GUID
  as the signature, the media types;
- **files Windows' own writers made, with values we set** (MediaTranscoder, the Shell's property
  system, the Windows Media Format SDK's metadata editor): what VLC doesn't read is learned from
  their bytes. That's WM/Picture's layout, the Metadata Library's records, an attribute of type 6
  (a GUID), and that markers' times count the preroll.

The op is still version 2. The *Format* parameter gains `asf`, `wmv` and
`wma`: one family, so any of them reads a file Detect calls any of them.

**Detect:** the Header Object's GUID at 0 (`30 26 B2 75 8E 66 CF 11 A6 D9 00 AA 00 62 CE 6C`).
The word follows the streams: **wmv** with a video stream, **wma** with audio only, else **asf**.
Detect walks the Header's objects' headers, at most 256, and reads their Stream Properties' types.
The reader decides again from every stream it reads (a stream inside an Extended Stream Properties
Object included), and its word is the record's `format`. The MIME types are LoC's:
`video/x-ms-wmv`, `audio/x-ms-wma`, `application/vnd.ms-asf`.

**The record adds** (absent when the file doesn't state it):

| Member | What |
| --- | --- |
| `duration`, `durationFrom` | File Properties' play duration less its preroll, in 100 ns units, exactly: `{num, den 10000000, decimal}`, `"asf"` (below). None for a broadcast file, or when the play duration isn't longer than the preroll |
| `streams[]` | each Stream Properties Object, in the file's order (the Header's, then those inside an Extended Stream Properties Object): `kind` (`audio`, `video`, `command`, `binary`, or the type's GUID), `number` (the flags' low 7 bits), then from `WAVEFORMATEX` `codec` (`0x0161`), `codecName`, `sampleRate`, `channels`, `bitsPerSample`, `bitrate` (its average bytes a second × 8), or from the video's `BITMAPINFOHEADER` `codec` (its compression FourCC), `codecName`, `width`, `height`, `bitsPerPixel`. `frameRate` is 10,000,000 over the Extended Stream Properties' average time per frame, reduced (as stated: 666,666 gives 5,000,000/333,333). `language` (the Language List's entry the Extended Stream Properties names), `averageBitrate` (Stream Bitrate Properties'), `encrypted` (the flags' top bit). Then `streamProperties` (type, error correction and its name, time offset, the sizes, flags), `image` (the 11 bytes before the BITMAPINFOHEADER: encoded width and height, flags, the format data's size), `waveFormatEx`, `bitmapInfoHeader` (every field, and the bytes after it: `extraSize`, `extra` as hex), `binary` (its major type, subtype and format type), `extendedStreamProperties` (every field, `names`, `payloadExtensions`) |
| `asf` | the file's own facts: `header` (its stated object count, reserved bytes), `data` (the Data Object's offset and size), `indexes` (the objects after it, each by name, offset and size), `fileProperties` (file ID, file size, creation date as stated and as `creationTime`, data packets, play and send durations, preroll in ms, flags, `broadcast`, `seekable`, packet sizes, max bitrate), `headerExtension`, `languages`, `codecs` (the Codec List: type, name and description as stored, information as hex), `drm`, `markerName`. It's named `asf` for WMV and WMA too |
| `tags.asf` | the common names (below); `contentDescription` (title, author, copyright, description, rating); `attributes`, every attribute of the Extended Content Description, Metadata and Metadata Library objects in the file's order: `name`, `type` and `typeName` (`string`, `bytes`, `bool`, `dword`, `qword`, `word`, `guid`), `object`, `stream` and `languageIndex` with `language` (the metadata objects'), `valueSize`, `value` (a text, a boolean, a number, a GUID's text) or `valueHex` (bytes, the first 1,024), `time` for `WM/EncodingTime` (a FILETIME, as the SDK's list says), its range |
| `chapters[]` | the Marker Object's markers: `{source "asf:marker", start, unit "100 ns", title, presentationTime, packetOffset, entryLength, sendTime, flags}`. `start` is the presentation time less the preroll (Windows' own markers: one added at 0 is stored as the preroll) |
| `pictures[]` | each `WM/Picture` attribute (`asf:WM/Picture`): its data's range, `type` and `typeName` (ID3v2's table, as the SDK's WM_PICTURE says), `mime`, `description` |
| `structure` | the Header with its objects (the Header Extension's nested, an Extended Stream Properties Object's own Stream Properties nested in it), the Data Object, the objects after it |

**The common names** (the file's: stream 0 and language 0 only; a stream's or another language's
attribute stays raw): Content Description's title, author (`artist`), copyright and description
(`comment`); `WM/AlbumTitle` `album`, `WM/AlbumArtist` `albumArtist`, `WM/Year` `date`,
`WM/Genre` `genre`, `WM/TrackNumber` `track` (a text, or a number when it's a DWORD or WORD),
`WM/PartOfSet` `disc`, `WM/Composer` `composer`, `WM/ToolName` `encoder`.

#### The rules

- **The objects:** each is a GUID and a 64-bit size (its 24-byte header included), little-endian.
  The Header holds a count, two reserved bytes, then its objects. The Header Extension holds a
  reserved GUID, a reserved word, its data's size, then its own objects.
- **ASF's text is UTF-16LE**, its NULs at the end dropped. Text that isn't UTF-16 is `null` with
  its hex and `"notUtf16"`. The Text encoding doesn't apply. Its lengths are bytes,
  except the Codec List's and the markers' descriptions, which are characters.
- **The attributes' values:** a BOOL is 4 bytes in the Extended Content Description and 2 in the
  metadata objects (VLC's reader and Windows' files). A fixed type whose size isn't its own, or a
  type past 6, keeps its bytes: `value` null, `valueHex`, `valueError` `"size"` or `"type"`, and a
  warning. A metadata record's first word is the Language List's index in the Metadata Library,
  and 0 in the Metadata Object (given as `languageIndex` only when it isn't).
- **WM/Picture** (Windows' bytes): the picture type (a byte), the data's size (4 bytes), the MIME
  type and the description (each UTF-16 ending with a NUL), then the data. The data must fit in
  the value, else `pictureCut` and no picture. The two texts are looked for in the value's first
  5 + 8 × 64 KiB bytes.
- **Extended Stream Properties:** 64 bytes of fields, the stream names (each its language index and
  a length in bytes), the payload extension systems (a GUID, a data size, an info length and its
  info), then, when there's room, a Stream Properties Object of its own.
- **What's never read:** the Data Object past its 24-byte header, and the objects after it
  (Simple Index, Index, Media Object Index, Timecode Index), each skipped by its size. A 1 GiB WMV
  is about 1.4 KB read. The encryption objects (Content Encryption, Extended Content Encryption,
  Advanced Content Encryption) are only noted (`asf.drm`); a stream's flag says it's encrypted.
- **Named, not read** (our sources don't give their fields' meanings, so they're structure nodes
  only): Script Command, Bitrate Mutual Exclusion, Error Correction, Content Branding, Digital
  Signature, Padding, Advanced Mutual Exclusion, Group Mutual Exclusion, Stream Prioritization,
  Bandwidth Sharing, Index Parameters, Media Object Index Parameters, Timecode Index Parameters,
  Compatibility. Nor are the Extended Stream Properties' flags' bits named, or the binary stream's
  three numbers after its subtype read (VLC doesn't use them).
- **The limits** (the pictures' rules):
  - every object's size against its container, the file for the Header and what follows it. Less
    than 24 is `objectSize`, and what follows isn't read. Past the end is `objectCut`, read to
    the end, and the objects after it aren't there;
  - the Header's object count against what's there: `objectCount`;
  - a Header Extension inside a Header Extension isn't opened (`asfDepth`); its data's size past
    its object is read to the object's end;
  - each object, attribute, codec, marker, name and language counts toward Most entries;
  - text is cut at 64 KiB (as UTF-8), bytes' hex at 1,024.
- **Errors:** a Header Object shorter than 30 bytes is `asfHeader`.

#### The duration: play duration less preroll

File Properties states three durations: the play and send durations (100 ns) and the preroll
(ms). **The duration is the play duration less the preroll.** That's a fact about real files,
checked against Windows:

- Windows' 7 files (MediaTranscoder's WMV and 2 WMAs, and 4 copies the SDK's editor edited) state
  play durations of 5.112 s and 5.108 s with a preroll of 3,000 ms. The Shell's
  `System.Media.Duration` gives 21,120,000 and 21,080,000 (2.112 s and 2.108 s): the play duration
  less the preroll, exactly, on every file;
- 6 of our writer's 8 files (play duration 5.112 s, preroll 3 s) give 2.112 s in the Shell too; it
  reads nothing of the other 2 (below);
- VLC's demuxer subtracts the preroll from the length it computes;
- Windows' own markers agree: a marker added at 0 is stored at 30,000,000, the preroll.

The source movie was 2.0 s long; the extra 0.112 s is the encoder's. The stated fields stay in
`asf.fileProperties`, and the send duration isn't used.

#### The proofs

- **Our writer** (`media-oracle.py`, standard library only, independent of the engine): 11 ASF
  cases among `--generated`'s 18 (made when the tests run, never committed):
  - 3 whole records:
    - a WMA with every object the reader reads and every attribute type, WM/Picture and markers;
    - a WMV: VC-1 and WMA 2, a command stream inside its Extended Stream Properties, stream names,
      payload extensions, AspectRatio in Metadata, an Index;
    - a DRM'd WMA (its encryption objects only) with an encrypted stream;
  - made by hand: an object whose size runs past the file, a Header whose object count is wrong, a
    WM/Picture cut, an attribute of a type not known, a Header Extension past the header;
  - WMA chosen on a WMV; the Header cut short of 30 bytes; WMA chosen on a FLAC.
- **Windows' own files** (`vectors/windows.json`, committed: 3 files of 22 to 33 KB, their
  expected values the ones we set and the Shell's): MediaTranscoder's WMV with its tags written
  through the Shell's property system; its WMA and WMV edited by the Windows Media Format SDK's
  editor (WM/Picture, the album artist, every attribute type, markers, codec info).
- **The Shell's properties against the records** (`System.Media.Duration`, the title, artist,
  album, album artist, year, genre, track, copyright, comment, compilation, DRM, encoding time,
  size, and the streams' rate, channels, bits, bitrates, format, FourCC, frame size and rate): 15
  files (Windows' 7, our writer's 8), 277 fields, **0 disagreements**. The frame rate agrees by
  the Shell's rounding (15,000 for 5,000,000/333,333). The Shell reads nothing of our files with
  an attribute of an unknown type or a Header Extension past the header; the record reads them,
  with a warning.
- **`tests/media_tests.cpp`:** a WMA made at test time (its duration, Greek UTF-16 title and
  artist, album, track, stream and WM/Picture checked), and a 1 GiB WMV (Windows' WMV's header, a
  Data Object of 1 GiB, its Simple Index): 1,385 bytes read.
- **Fuzz:** the ASF signature (format 22), 60 s, no finding.
- **The engine:** natively and in WebAssembly on Windows, natively on the M4 and the Ubuntu VM:
  104,879 cases compared, 0 differences.
- **The WebAssembly growth:** gzip -9 of the worker against `9568d93a`, each built from a copy at
  a path of the same length: **+18.7 KB** (2,057,944 → 2,076,625 bytes; raw 5,870,359 →
  5,913,083). No library; `media/asf.cpp` builds with `-Oz`, as `media/`'s others do.

## The legacy algorithms

Batch 3's last ops: the hashes and ciphers that old file formats, CTFs and reverse engineering still
use. Three hashes, HMAC's and PBKDF2's choices on them, and two cipher families, encrypt and
decrypt, shaped as AES's.

| Op | Id | What | Parameters |
| --- | --- | --- | --- |
| MD4 | `hash.md4.digest` | RFC 1320, 16 bytes (NTLM's hash of a password's UTF-16LE) | none |
| RIPEMD-160 | `hash.ripemd160.digest` | Dobbertin, Bosselaers and Preneel's, 20 bytes | none |
| Whirlpool | `hash.whirlpool.digest` | ISO/IEC 10118-3's final version (2003), 64 bytes | none |
| DES encrypt | `cipher.des.encrypt` | DES (FIPS 46-3) or Triple DES (SP 800-67, E D E) in FIPS 81's ECB, CBC, CFB (64-bit), OFB | *Variant* (DES, the default; 3DES 2-key; 3DES 3-key: `des`, `tdes2key`, `tdes3key`); *Mode* (CBC by default); *Key* 8, 16 or 24 bytes, the variant's; *IV* 8 bytes (CBC, CFB, OFB); *Padding* (ECB, CBC: PKCS #7 or None). Out: the ciphertext, and the internal *Weak key* |
| DES decrypt | `cipher.des.decrypt` | the same, the other way | as encrypt |
| Blowfish encrypt | `cipher.blowfish.encrypt` | Schneier's (1993), a 64-bit block, in the same four modes | *Mode*, *Key* 1 to 72 bytes, *IV*, *Padding* |
| Blowfish decrypt | `cipher.blowfish.decrypt` | the same, the other way | as encrypt |

**HMAC (version 2) and PBKDF2 (version 2)** gain `md4`, `ripemd160` and `whirlpool` at the end of
*Hash*'s values (so the earlier values keep their indexes, and a saved sheet reads as before). HKDF
didn't change. HMAC-RIPEMD-160 is RFC 2286's; HMAC on Whirlpool pads its key to Whirlpool's 64-byte
block.

### Where the algorithms come from: OpenSSL's default provider, and the engine's own code

OpenSSL 3 keeps MD4, Whirlpool, single DES and Blowfish in its **legacy provider**; 3DES (DES-EDE3,
DES-EDE) and RIPEMD-160 are in the default provider (RIPEMD-160 since 3.0.7). With `no-module`, as
the engine's static builds are, the legacy provider is compiled into libcrypto and needs one
`OSSL_PROVIDER_load(NULL, "legacy")` (with the default provider loaded too, since an explicit load
stops the default's automatic one). But its table references every algorithm it has (DESX, CFB1
and CFB8 DES, PBKDF1, the PVK KDF among them), so the linker keeps them all. **Measured first**
(builds of the tree before the ops with the overlay's block changed, gzip -9 of the
web worker, against the same tree's 1,727,702 bytes):

| Way | The worker grows by (gzipped) |
| --- | ---: |
| the legacy provider built in (`no-des no-bf no-md4 no-rmd160 no-whirlpool no-legacy` removed), no op yet | 31,386 |
| only `no-des` and `no-rmd160` removed: 3DES and RIPEMD-160 in the default provider | 11,838 |
| that, and MD4, Whirlpool and Blowfish written here (`bineye/hash/md4.h`, `whirlpool.h`, `cipher/blowfish.h`) | 20,471 (+8,633) |
| that, but OpenSSL's own low-level MD4, Whirlpool and Blowfish code (`no-legacy` kept, its deprecated `MD4_*`, `WHIRLPOOL_*`, `BF_*`) | 27,304 |

**So the trim removes only `no-des` and `no-rmd160`, and the legacy provider stays out.** Nothing
loads a provider. Every platform, native and WebAssembly, is built the same way, so the ops are the
same everywhere; the runner's `openssl` line lists DES-EDE3 in each mode and RIPEMD-160 as present,
and DES-CBC, BF-CBC, MD4, WHIRLPOOL and the legacy provider as absent.

- **DES and 3DES are OpenSSL's DES-EDE3** in each mode (`DES-EDE3-ECB`, `-CBC`, `-CFB`, which is
  CFB64, `-OFB`), with the 24-byte key the variant makes (`cipher/des_keys.h`): K K K for single DES
  (E, D, E under one key is one E: FIPS 46-3's DES, three times the work), K1 K2 K1 for two keys
  (SP 800-67's keying option 2), K1 K2 K3 for three. OpenSSL's DES-EDE3 checks neither parity nor
  weak keys.
- **MD4, Whirlpool and Blowfish are written here**, header-only, each checked against its
  standard's vectors and the system's openssl (below). Whirlpool's eight 2 KB tables are built at its
  first use from the design's three 4-bit mini-boxes and its circulant matrix, so the worker carries
  none of them; Blowfish's 1,042 words of pi are a generated table (`cipher/blowfish_pi.inc`, from
  `scripts/bitsmixer/gen-blowfish-pi.py`, Machin's formula in Python's integers, equal to the
  published table), the one part that can't be smaller.
- **Blowfish's modes are written here too** (`cipher/modes64.h`: ECB, CBC, CFB64, OFB over any
  64-bit block cipher), with the same interface as `cipher/evp.h`'s OpenSSL context, so one run
  serves both families: `cipher/block64_op.inc` (PKCS #7 and its errors, a partial block kept
  between pieces, a decrypt's last block held back for the padding, the seeks), as AES's ops do.
- **HMAC and PBKDF2 on MD4 and Whirlpool:** `hash/digest.h`'s `Hmac` keeps its inner and outer
  states in a `HashCtx`: OpenSSL's digest by name, or one of the two written here (copied by value).

### The ops

- **Streaming,** every mode; **seekable** where AES is (`seekableWhen`): ECB both ways, and CBC
  decrypt (its IV at an offset is the ciphertext block before). CBC encrypt, CFB and OFB chain from
  the start.
- **The key's length is the variant's,** never inferred from it: a 16-byte key with *Variant* DES
  is `keyLength`, in words ("DES takes a key of 8 bytes: this one is 16 bytes"); a length no variant
  takes (12) is the engine's constraint ("8, 16 or 24"). **Blowfish's key is 1 to 72 bytes**, as
  OpenSSL's `BF_set_key` takes: the standard's range is 4 to 56 bytes (32 to 448 bits), but
  BitsMixer mostly reads what other tools made, and some took shorter or longer keys (Eric Young's
  set tests 1 to 3 bytes; old PHP mcrypt code, CTF puzzles). The key schedule feeds the key's bytes
  cyclically into the P-array's 18 words, as the reference does, so past 72 bytes nothing more would
  be used: 0 and 73 and up are the engine's constraint ("1 to 72"). The key's hover gives the
  standard's range and why the others are taken; a key past 56 bytes doesn't add strength in every
  bit (its last bytes reach only the last subkeys). No status note for a key outside 4 to 56.
- **Errors in words:** `notBlocks` (ECB or CBC with no padding, or any ECB or CBC decrypt, not
  whole 8-byte blocks: the mode, the size, the bytes past the last block); `badPadding` naming the
  last block's offset: "The PKCS #7 padding of the last block (at offset N) isn't valid: the key or
  IV is wrong, or the bytes aren't this cipher's, or they have no padding". An empty input with PKCS
  #7 is `badPadding` at 0, as AES's.
- **Weak keys are accepted, as FIPS 46-3 and SP 800-67 do, and noted:** the DES ops' internal
  output *Weak key* (a number, written when the run ends) is 1 for one of FIPS 74's 4 weak keys
  (encrypting twice gives the plaintext back), 2 for one of its 12 semi-weak keys (its pair
  decrypts what it encrypts), 3 for a 3DES key whose parts cancel to single DES (K1 = K2, or K2 =
  K3), 0 otherwise; each 8-byte part is compared with its parity bits left out. The page reads it
  as Strings' Truncated is read and shows a note in the status (UI.md). Because the output is
  internal, the ops declare `passThrough` (in → out), so bypass and repeat work as they do for
  Blowfish.
- **The keys never reach an error or a log;** the ops clear their copies once the cipher has them.

### The vectors

`scripts/bitsmixer/legacy-oracle.py`. **Its oracles are written from the standards**, Python's
standard library only: MD4 (RFC 1320), RIPEMD-160 (the specification's tables), Whirlpool (the
mini-boxes and the matrix, as above but independently written), DES (FIPS 46-3's tables, its E
expansion checked against the table), Triple DES, Blowfish (its pi words from `gen-blowfish-pi.py`),
FIPS 81's modes, PKCS #7, HMAC (Python's `hmac` on these hashes) and PBKDF2; and FIPS 74's weak
and semi-weak keys, each proved with that DES (twice gives the plaintext back; the pairs undo each
other). Each is checked first against its standard's vectors (`selftest()`), and every standards'
file as it's read. `op-oracle.py` runs these oracles too, for the seven ops and for HMAC's and
PBKDF2's cases on the three hashes (hash-oracle.py has the others).

**The standards' cases** (`--standards <dir>`, `src-shared/ops/SOURCES.md`):

| Op | The standards' cases | Made | Errors and notes among them |
| --- | --- | --- | --- |
| MD4 | 7 (RFC 1320 A.5) | 19 | |
| RIPEMD-160 | 9 (the authors' set, the million "a"s generated) | 19 | |
| Whirlpool | 649 (ISO/IEC 10118-3's 9 examples; NESSIE's 128 zero strings of whole bytes and 512 one-bit strings) | 19 | |
| HMAC | 25 (RFC 2286's 7; the RIPEMD-160 page's 18) | 87 | |
| PBKDF2 | (none published for these hashes) | 15 | |
| DES encrypt | 983 (FIPS 81's B1, C1, D3; CAVP KAT_TDES's 940 in four modes; tdesmmt's 40) | 321 | 35 errors; 16 cases expect *Weak key* |
| DES decrypt | 1,023 (3; 940; 80) | 313 | 24 errors; 16 expect *Weak key* |
| Blowfish encrypt | 61 (Eric Young's ECB set 34, set_key 24, the three chaining examples) | 219 | 14 errors |
| Blowfish decrypt | 61 | 223 | 22 errors |

- **The made cases** (`--write`): 0, 1, 7, 8, 9, 15, 16, 17, 55, 56, 63, 64, 65, 119, 120, 127, 128
  and 129 bytes, and past 1 MiB (generated: only the output's SHA-256 is committed) in every
  variant, mode and padding; random bytes past 1 MiB decrypted; keys around each block for HMAC;
  PBKDF2 at 1, 2, 3, 1,000 and 4,096 iterations; the padding's edges (a whole block of padding,
  one byte, 9, 0, bytes that disagree, bytes that aren't this key's); every error; the weak keys,
  with *Weak key*'s value expected.
- **The system's openssl is the second oracle** (`--openssl <exe>`, with `-provider legacy
  -provider default`): `dgst -md4/-ripemd160/-whirlpool -binary`, `mac -digest … HMAC`, `kdf …
  PBKDF2`, `enc` in every variant (`des-*`, `des-ede-*`, `des-ede3-*`) and mode with `-nopad` where
  the case has no padding, and Blowfish's `bf-*` with a 16-byte key (enc pads or cuts any other
  key to 16, so those cases are this script's only). An error case must make openssl refuse too.
  **`--sweep <dir>`** adds every length from 0 to 65 and 1 MiB in every variant, mode and padding
  (and the hashes and HMAC at those lengths), made at the time and never committed: openssl's
  output against the oracle's, written as `sweep.json` into a copy of `src-shared` for the engine's
  runner (`--ops <dir>/ops --op <id>`), so the engine is compared with openssl directly.
- **The `repeat` pattern** is a generated input: a text repeated to a size (`{ "pattern":
  "repeat", "text": "a", "size": 1000000 }`), for RIPEMD-160's and ISO 10118-3's million "a"s
  (`vectors.cpp`, `lib/generate.mjs`, `op-oracle.py`).
- **Round trips** (`roundtrips.json`): DES encrypt there and DES decrypt back in each variant, every
  mode and padding that takes any length (12), and Blowfish's (4, and the same with keys of 1 and
  72 bytes: 12), 0 bytes to past 1 MiB.
- **Lists:** the lifting rule runs every new op's vectors as lists of three.
- **Nothing committed past 1 MB:** the largest files are the CAVP KAT subsets, 389 KB each (DES
  encrypt and decrypt), then Whirlpool's NESSIE set, 295 KB.
- **`op-oracle.py` takes about 5 minutes now:** the pure-Python 3DES of the 1 MiB cases (about 8 s
  a MiB) is most of it.
- **Fuzz:** the `cipher` target gains DES and 3DES (each variant, mode and padding, a weak key now
  and then) and Blowfish (a key of 1 to 72 bytes) there and back, whole and in pieces, and hostile
  bytes into both decrypts (whole and in pieces the same; refused only for not whole blocks or a bad
  padding); the `hash` target gains MD4, RIPEMD-160, Whirlpool and HMAC on them.

### Speed

`--bench-cipher` and `--bench-hash` on 1 GiB (the runner's, as for AES), beside AES-128-CBC and
SHA-256 for scale. In MB/s:

Measured on 2026-11-26: Windows on the Xeon w7-3465X; the M4 Pro (macOS 26);
the Ubuntu 24.04 Hyper-V VM on the same Xeon; the WebAssembly runner in Node 26 on the Xeon. The
Windows and the VM's runs overlapped on the one host, so their numbers are low by up to a third:
Whirlpool alone on Windows gave 197 MB/s on 256 MiB, 121 here.

| Case | Xeon, Windows | M4 Pro | Ubuntu VM | WebAssembly |
| --- | ---: | ---: | ---: | ---: |
| MD4 | 621 | 1,178 | 956 | 676 |
| RIPEMD-160 | 205 | 519 | 264 | 124 |
| Whirlpool | 121 | 267 | 61 | 68 |
| HMAC-RIPEMD-160 | 191 | 524 | 203 | 225 |
| SHA-256, for scale | 1,520 | 3,447 | 1,110 | 140 |
| AES-128-CBC encrypt, for scale | 1,137 | 2,490 | 883 | 141 |
| AES-128-CBC decrypt, for scale | 2,621 | 8,359 | 1,767 | 143 |
| DES-ECB encrypt | 26 | 48 | 26 | 23 |
| DES-CBC encrypt | 26 | 44 | 25 | 23 |
| DES-CBC decrypt | 26 | 49 | 26 | 23 |
| DES-CFB encrypt | 25 | 43 | 23 | 22 |
| DES-OFB | 24 | 45 | 25 | 21 |
| 3DES-ECB encrypt | 26 | 49 | 27 | 23 |
| 3DES-CBC encrypt | 26 | 45 | 24 | 24 |
| 3DES-CBC decrypt | 26 | 49 | 27 | 24 |
| 3DES-OFB | 26 | 45 | 25 | 23 |
| Blowfish-ECB encrypt | 156 | 336 | 190 | 113 |
| Blowfish-CBC encrypt | 120 | 185 | 102 | 85 |
| Blowfish-CBC decrypt | 150 | 303 | 135 | 112 |
| Blowfish-CFB encrypt | 99 | 164 | 100 | 79 |
| Blowfish-OFB | 115 | 173 | 106 | 89 |

- **Single DES runs at 3DES's speed:** it's DES-EDE3 with one key three times (no legacy
  provider). OpenSSL's DES is C on every target (no assembly on x86-64 or ARM), so WebAssembly is
  close to native for DES and 3DES; a 1 GiB file takes about 40 s natively and 45 s in the browser.
- **MD4, Whirlpool and Blowfish are the engine's own C++**, the same code natively and in
  WebAssembly; RIPEMD-160 is OpenSSL's C.

### The WebAssembly growth

The worker (`bm-engine-worker.wasm`, gzip -9: the tree, and its parts left out with `--exclude`):

| Part | Its share, gzipped |
| --- | ---: |
| before them (`b48c0741`) | 1,727,702 |
| OpenSSL's 3DES and RIPEMD-160 (`no-des`, `no-rmd160` removed) | 11.8 KB |
| HMAC's and PBKDF2's MD4 and Whirlpool (`digest.h`'s `HashCtx`), with no new op | 3.6 KB |
| the three hash ops | 0.5 KB |
| DES encrypt and decrypt | 4.4 KB |
| Blowfish encrypt and decrypt (Blowfish, its pi words, the modes) | 8.8 KB |
| all seven ops together | 11.4 KB |
| after: 1,754,513 gzipped | **+26.8 KB** |

## The fast hashes

The non-cryptographic hashes other software checks with: xxHash (zstd's and LZ4's frames, rsync,
databases, caches), MurmurHash3 and FNV. Each op's description says it in one line: "Fast, not for
security: anyone can make two inputs with the same hash". No status note. HMAC and PBKDF2 don't
offer them (none is a keyed hash of that kind).

| Op | Id | What | Parameters |
| --- | --- | --- | --- |
| xxHash | `hash.xxhash.digest` | XXH32, XXH64, XXH3-64, XXH3-128 (vcpkg's `xxhash` 0.8.4, the library the chunk store already links) | *Variant* (`xxh32`, `xxh64` the default as xxhsum's, `xxh3v64`, `xxh3v128`); *Seed*, 0 by default, a whole number up to 2^32 − 1 for XXH32, 2^64 − 1 for the others, with a number port |
| MurmurHash3 | `hash.murmur3.digest` | Austin Appleby's x86_32, x86_128, x64_128, the engine's own (`bineye/hash/murmur3.h`) | *Variant* (`x86v32` the default, `x86v128`, `x64v128`); *Seed*, a 32-bit `int` with a number port |
| FNV | `hash.fnv.digest` | Fowler, Noll and Vo's FNV-1 and FNV-1a, 32 and 64 bits, the engine's own (`bineye/hash/fnv.h`) | *Variant* (`fnv1v32`, `fnv1av32` the default, `fnv1v64`, `fnv1av64`) |

The enums' ids are lower-case letters and digits (the generator's C++ identifiers), so `xxh3v64` and
`x86v32`; their labels are XXH3-64, x86_32, FNV-1a 32 and so on. Every op is streaming, `since`
4.3.0, version 1.

### The outputs, as other tools show them

- **xxHash: the canonical form,** `XXH32_canonicalFromHash`, `XXH64_canonicalFromHash`,
  `XXH128_canonicalFromHash`: big-endian, XXH128's high half first; what `xxhsum` prints and other
  tools compare (7-Zip's XXH64 too). Read number, big-endian and unsigned, gives the number
  `XXH64()` returns.
- **MurmurHash3: the bytes the reference writes to its `out` buffer,** its state words
  little-endian: 4 bytes for x86_32, h1 to h4 for x86_128, h1 and h2 for x64_128. Python's
  `mmh3.hash` shows x86_32 as a signed 32-bit number: Read number (int32, signed, little-endian)
  gives it ("hello" at seed 0: `47fa8b24`, 613153351). `mmh3.hash128` shows x64_128 as an unsigned
  128-bit number: Read number (int128, unsigned, little-endian). The output port's hover says so.
- **FNV: big-endian,** as the authors write their test values (FNV-1a 32 of "a" is `e40c292c`).

### The seed

- **xxHash's *Seed*** reaches 2^64 − 1: an `int` from 0 to
  `"0xFFFFFFFFFFFFFFFF"` ("Integers past 2^53"), a `uint64_t` in the op. The engine refuses what
  isn't in that range or isn't an integer, typed (`paramRange`, `paramType`) or wired
  (`wiredRange`, `wiredFloat`). The op's own error is XXH32's narrower range: `seedRange` ("Seed is
  4294967296: XXH32 takes a seed from 0 to 4294967295 (0xFFFFFFFF)").
- **MurmurHash3's *Seed*** is an `int` 0 to 4294967295; a wired number out of that range or a
  float is the engine's `wiredRange` or `wiredFloat`.
- **XXH3's custom secret** isn't offered: no tool people compare with takes one on its command line
  (`xxhsum` has no seed or secret option either), and a secret is 136 bytes or more of a program's
  own; whoever uses one hashes their own data with it. If it's wanted, it's a *Secret* bytes
  parameter on XXH3's two variants (`XXH3_*_reset_withSecret`).

### Streaming

- **xxHash** runs on the library's own state API (`XXH32_update`, `XXH64_update`,
  `XXH3_64bits_update`, `XXH3_128bits_update`), its state from `XXH*_createState`: a 1 GiB value is
  hashed in the evaluator's slices and never held.
- **MurmurHash3's tail and length are only known at the end.** The reference hashes a whole buffer:
  its blocks (4 bytes for x86_32, 16 for the others), then the tail, then the length mixed into the
  finalization. The op keeps only the part of a block a piece ends in (at most 15 bytes), completes
  it with the next piece's first bytes, and does the tail and the length when the input ends. The
  length the reference mixes in is its `int len`; here the x86 variants take it modulo 2^32 (their
  state words are 32 bits) and x64_128 the whole 64-bit length, as Python's `mmh3` does; the
  reference says nothing past 2^31 − 1 bytes.
- **FNV** is one byte at a time: its state is the hash.
- The runner feeds every vector whole, in 1-, 7-byte and 4 KiB pieces and uneven ropes, and as a
  list of three (the lifting rule); SMHasher's verification (below) runs each hash in 7-byte pieces
  at random cut points, so every remainder length is crossed.

### The vectors

| Op | The standards' cases | Made | Wired | Errors among them |
| --- | ---: | ---: | ---: | --- |
| xxHash | 37,449 | 682 | 8 | 9 typed seeds refused, 3 wired |
| MurmurHash3 | 3: Python mmh3's README's examples; and SMHasher's 3 verification values (the runner, below) | 303 | 4 | 2 wired |
| FNV | 828 | 84 | | |

- **xxHash's 37,449:** the library's `tests/sanity_test_vectors.h`, every length 0 to 4,160 of its
  sanity buffer at its seeds: XXH32 8,322 (seeds 0 and 2654435761), XXH64 8,322 and XXH3-64 8,322
  (the same two), XXH128 12,483 (those and 0x9E3779B185EBCA8D), as a `series`. The custom-secret
  tables are left out.
- **FNV's 828:** Noll's `test_fnv.c` (203 strings × FNV-1 and FNV-1a, 32 and 64 bits: 812) and
  draft-eastlake-fnv-35's FNV-1a values (4 strings, with and without their NUL, 32 and 64: 16).
- **The oracle, `scripts/bitsmixer/fast-hash-oracle.py`** (Python's standard library only): its own
  xxHash (XXH32, XXH64, XXH3's paths for 0 to 16, 17 to 128, 129 to 240 bytes and the long loop,
  the seeded secret) written from the library's reference, its own MurmurHash3 from
  `MurmurHash3.cpp` (whole buffers, as the reference does) and its own FNV. Before anything it
  checks itself (`selftest`): SMHasher's three verification values, the draft's FNV-1a values; and
  `--standards` checks every sanity value and every `test_fnv.c` value as it reads them (all equal).
  The made cases: lengths 0 to 65,537 around each block and path, 1,048,583 bytes (generated), the
  seeds 0, 1, 2^32 − 1, 2^64 − 1 (and one fixed other) where the variant takes them, typed and
  wired, and the refusals. `op-oracle.py` runs its oracles too (`_FAST.ORACLES`).
- **MurmurHash3's proof the files can't hold:** SMHasher's `VerificationTest` (keys 0, 0 1, … of 0
  to 255 bytes hashed with the seed 256 − i, the 256 hashes hashed with seed 0, its first 4 bytes
  little-endian) through the op itself (`tests/fast_hash_tests.cpp`, in the runner's vectors phase
  and its report): Murmur3A (x86_32) `B0F57EE3`, Murmur3C (x86_128) `B3ECE62A`, Murmur3F (x64_128)
  `6384BA69`, as SMHasher's `main.cpp` table has them.
- **xxhsum, the second oracle for xxHash** (`fast-hash-oracle.py --xxhsum`, installed tools only:
  `-H0` XXH32, `-H1` XXH64, `-H3` XXH3-64, `-H2` XXH3-128; it has no seed option, so seed 0): every
  committed case at seed 0 (16,788) and the sweep, every length 0 to 300 and 1 MiB made at the time,
  never committed. `--sweep <dir>` also writes those cases, and the seeds 1, 2^32 − 1, 2^64 − 1 and
  a random one per run (printed) at the paths' edges, as `sweep.json` into a copy of `src-shared` for
  the runner. **`--7z`** does XXH64 the same way with 7-Zip's `h -scrcXXH64` (it prints the
  canonical form) where xxhsum isn't installed.
- **Not committed past about 1 MB:** the 1 MiB inputs are generated; the sweep is made at test time.
  `sanity.json` is 1.18 MB: the 37,449 digests themselves, published values that can't be
  generated, as a series (as plain cases it would be about 7 MB).

### Speed

`--bench-hash` on 1 GiB (the runner's: 64 MiB of random bytes repeated), beside CRC-32 and BLAKE3
for scale. In MB/s, measured 2026-11-26: Windows on the Xeon w7-3465X; the M4 Pro (macOS 26); the
Ubuntu 24.04 Hyper-V VM on the same Xeon (while the Windows test runs were going, so some of its
numbers are low); the WebAssembly runner in Node 26 on the Xeon.

| Case | Xeon, Windows | M4 Pro | Ubuntu VM | WebAssembly |
| --- | ---: | ---: | ---: | ---: |
| XXH32 | 5,225 | 5,329 | 5,560 | 3,767 |
| XXH64 | 6,948 | 24,565 | 8,020 | 4,190 |
| XXH3-64 | 8,723 | 18,964 | 9,977 | 6,363 |
| XXH3-128 | 8,754 | 19,003 | 10,395 | 6,249 |
| MurmurHash3 x86_32 | 1,555 | 3,206 | 2,924 | 975 |
| MurmurHash3 x86_128 | 1,893 | 2,998 | 5,179 | 2,133 |
| MurmurHash3 x64_128 | 2,125 | 4,178 | 5,709 | 2,623 |
| FNV-1 32 | 791 | 1,067 | 779 | 789 |
| FNV-1a 32 | 790 | 1,074 | 774 | 790 |
| FNV-1 64 | 776 | 1,076 | 496 | 792 |
| FNV-1a 64 | 764 | 1,076 | 782 | 792 |
| CRC-32/ISO-HDLC, for scale | 1,396 | 2,245 | 1,621 | 890 |
| BLAKE3, for scale | 4,623 | 2,379 | 5,077 | 389 |

- **xxHash is vcpkg's library as built:** on x86-64 its XXH3 is SSE2 (vcpkg's `xxhash` has no
  runtime dispatch; the chunk store dispatches its own one-shot XXH3-128, `core/hash_isa.cpp`, but
  not the streaming state API); on the M4, NEON. XXH3 with AVX2 would be about twice as fast
  natively on the Xeon: a follow-up if it's needed. In the browser, a 1 GiB file's XXH3-128 took
  2.7 s (Chrome Beta, the File node to the digest).
- **FNV is a multiply per byte,** a dependency chain, about 1.3 ns a byte everywhere: it isn't for
  large data.

### The WebAssembly growth

The worker (`bm-engine-worker.wasm`, gzip -9: the tree with each op left out, `--exclude`):

| | .wasm | gzipped |
| --- | ---: | ---: |
| before (HEAD's tree, `3f965ab7`; the same as the tree with the three ops left out) | 5,115,718 | 1,754,740 |
| without xxHash | 5,125,283 | 1,756,579 |
| without MurmurHash3 | 5,156,012 | 1,764,041 |
| without FNV | 5,157,399 | 1,765,423 |
| after | 5,161,493 | 1,766,436 (**+11.4 KB**) |

xxHash's share is 9.6 KB (the library's XXH32, XXH64 and XXH3 streaming code, which the chunk
store's one-shot XXH3-128 didn't pull in), MurmurHash3's 2.3 KB, FNV's 1.0 KB; gzip's shares don't
add up to the whole exactly.

## Dates

The eight Date operations use text ports. The wire value is an ISO 8601 extended calendar date
and clock, such as `2026-12-04T21:29:07.123456789+02:00`. Writers drop trailing fractional zeros
and use `Z` for UTC. Consumers also accept the basic form, such as `20261204T212907Z`.
A date with no offset is civil time. Parse date and Number to date can assign an offset with
**Offset if none**. Other date inputs go through Parse date first.

The calendar is proleptic Gregorian with astronomical years. Year zero is 1 BC, and years outside
0000–9999 have an explicit sign in ISO text. The supported local years run from
−300,000,000,000 through +300,000,000,000. The date library stores the local day and nanoseconds
within that day separately. It uses wide integers to combine them for epoch arithmetic and
differences. The engine consults neither the machine's time zone nor a zone database. UNIX time
has no leap seconds, so the date wire refuses a clock second of 60.

| Operation | Parameters and behavior |
| --- | --- |
| Number to date | **Epoch**, **Offset if none** (DOS), **Output offset**. Read UNIX s, ms, µs or ns, FILETIME, Cocoa, HFS+, GPS or a packed DOS time. UTC is the default output offset. A DOS date stays civil unless assigned an offset. |
| Date to number | **Epoch**. Integer epochs require exact alignment to their units. An instant needs an offset. DOS requires a civil date in 1980–2107 at a whole even second. |
| Parse date | **Pattern** and **Offset if none**. Auto recognizes ISO calendar, ordinal and week dates, email and HTTP dates, the web log timestamp, and PHP absolute forms such as `7 August 2008` and `@1700000000`. One final line break is ignored. |
| Format date | **Pattern** and **Output offset**. Write in the date's offset, UTC or a selected fixed offset. A civil date keeps its missing offset. The HTTP preset uses UTC for instants. Translate DateTime Format is Parse followed by Format. |
| Shift date | **Duration**, which can also be wired as text. Use a signed ISO duration. Years and months move together, clamping to the end of the destination month. A day adds 86,400 seconds. |
| Date difference | **Form**. Subtract A from B as exact seconds, a signed ISO duration in days and time, or a calendar duration containing the largest whole months allowed by the same clamping rule. For two offset dates, the calendar calculation uses A's offset. Both dates need matching offset presence. |
| Now | **Stored time**. **Set to now** reads the page clock in UTC at millisecond resolution and saves the text as a parameter. Empty time asks for the button. Runs use the stored value. |
| Date parts | Build a record with year, month, day, hour, minute, second, nanosecond, fraction as written, offset and offset seconds, ISO weekday and name, ISO week and week-year, ordinal day, leap year and exact UNIX seconds. A missing offset yields null for offset, offset seconds and UNIX seconds. Tree, record paths and Query can read the parts. |

The number port currently holds integers up to 1024 bits and binary64. The decimal kind is
reserved. Binary64 input is read using its shortest round-trip decimal spelling. An epoch unit is
then applied exactly and a value finer than a nanosecond is refused. Cocoa output rounds once to
the nearest binary64. FILETIME counts 100 ns since 1601-01-01. Cocoa, HFS+ and GPS start on
2001-01-01, 1904-01-01 and 1980-01-06 respectively. DOS uses the packed FAT date in the high
16 bits and the packed clock in the low 16, as ZIP does.

The [vendored IERS list](../../../../src-shared/cpp/bineye/date/iers/README.md) supplies the GPS
transitions. The offset is 18 seconds from 2017-01-01 and the last offset holds after expiry.
A GPS value within an inserted leap second has no date representation and is refused.
HFS+ reads UTC counts, such as the volume's modification date.

Auto refuses ambiguous numeric text and asks for a pattern. Relative text points to Now and
Shift date. English month and weekday names follow the C locale. UTC names are Z, UTC, GMT and
UT. The eight RFC 5322 US abbreviations are fixed offsets. Obsolete email military letters
other than J and Z, and the email marker `-0000`, leave the offset absent. RFC 5322 permits an
omitted weekday or a weekday comma immediately followed by the date. The RFC 850 two-digit HTTP
year has a fixed 1950–2049 interpretation so it has no dependency on the current time. Custom
two-digit years use the same window. Other zone names require a numeric offset.

Patterns use Unicode date fields `y yy yyyy`, `u`, `M MM MMM MMMM`, `d dd`, `D DD DDD`,
`E EEE EEEE`, `e`, `a`, `h hh H HH`, `m mm s ss`, `S` through `SSSSSSSSS`,
`X XX XXX`, `x xx xxx`, `Z`, `z`, `Y` and `w`. Here `y` is the calendar year of the
era, `u` is the signed extended calendar year, `Y` is the ISO week-year, and `D` is the
ordinal day. Quote literal letters with single quotes and double a single quote to write it.
Patterns containing `%` instead use strftime: `%Y %y %m %d %e %j %H %I %M %S %p %a %A %b %B
%z %:z %Z %F %T %G %V %u %% %f %N`. Parse accepts both numeric offset layouts and Z for `%z`.
Format writes `%z` without a colon and `%:z` with one. Fraction fields emit the requested leading digits. The field's
legend names the tokens as the user types and warns about `YYYY` without `w` and `DD` beside
`MM`. It also warns when a calendar year accompanies an ISO week. Parse refuses the
combination when the date it describes falls in a different calendar year. Both nodes use the
same edge-pill preset picker. Offset parameters offer their named settings in the same kind of
picker and accept a typed fixed offset.

## UUIDs and stored parameter actions

**Generate UUID** (`generate.uuid.make`) emits one UUID per line, up to 100,000. It supports
RFC 9562 versions 1, 3, 4, 5, 6, 7 and 8, and Nil and Max. Forms are lowercase canonical,
uppercase canonical, braced, URN and 32 hex digits. Versions 3 and 5 hash the namespace's
16 bytes followed by the name's exact bytes, using MD5 and SHA-1 respectively. The Namespace
field accepts DNS, URL, OID, X.500 or a UUID. The Name field accepts UTF-8 text or bytes.
The **Bytes** output concatenates one 16-byte UUID per line of text. **Byte order** applies
to Bytes alone. RFC keeps the fields in canonical order and Microsoft writes the first
three GUID fields little-endian. To read Bytes back, pass them through Hex and feed the
hex text to Analyse UUID. Choose Microsoft in Analyse UUID for Microsoft-order output or
for GUID bytes read from a file.

Versions 1, 4, 6, 7 and 8 take a 128-bit seed as 32 hex digits. The random stream is the
unkeyed BLAKE3 XOF of those 16 bytes. Versions 4 and 8 take 16 successive bytes per UUID
and overwrite the version and variant bits. Versions 1 and 6 take the clock sequence and node
from the first eight bytes and set the node's multicast bit. The clock sequence and node stay
fixed within a batch. Both versions take unsigned 100 ns ticks since 1582-10-15 and advance one
tick per UUID. Version 7 takes unsigned Unix milliseconds and sets its initial 74-bit random
field from the first 16 stream bytes in their UUID field positions. It increments that field
by one per UUID while keeping the millisecond fixed (RFC 9562 §6.2, Method 2). The generator
refuses overflow. Time is date wire text with a UTC or fixed offset and must fall on a boundary
of the version's time unit. Now, Parse date and Number to date can supply this port.

**Analyse UUID** (`analyse.uuid.read`) reads canonical, braced, URN and compact hex text in
either case. It accepts one final line break. Microsoft order reverses the first four, next
two and next two bytes before interpreting the fields. This is the order of the fields of a
GUID stored as bytes. The Tree record gives the RFC-order bytes, canonical spelling, variant
and version. Versions 1, 6 and 7 include the UTC date. Versions 1 and 6 include the
clock sequence and node, with the node's multicast bit reported as `randomNode`. The random
or custom bits of versions 4, 7 and 8 are packed into a hex string with the leading nibble
padded. Name-based versions identify their hash. Tree pins can read fields such as `time`.

An op can declare `action: "now"` or `action: "generate"` on a parameter. Set to now stores
UTC date text. Generate takes `actionBytes` bytes from the page's `crypto.getRandomValues`
and writes the existing parameter representation for text, number or bytes. Extra clock
targets in `actionFills` are written only while their parameters are shown and unwired. A
wired parameter's action is hidden. One click saves all eligible values in one sheet edit,
with one undo step. An action replaces an active draft in a field that it fills. On a
chain node, the action fills the corresponding promoted parameters. Random bytes gets a
64-bit integer and the ML-KEM and ML-DSA keygens get 64-byte
and 32-byte seeds. Encapsulate and ML-DSA's hedged signing each get 32 bytes. The encrypting
ciphers' keys, IVs and nonces, the MACs' keys and the KDFs' salts have it too. The decrypting ops
don't: a random key opens nothing. The engine receives only saved or wired values. It has no clock or
random-source dependency for these operations.

**How many bytes Generate gives a bytes field** (`generatedLength` in `op-spec.ts`): as many as the
field holds, when the constraint allows that length and it is 1 to 64, so a 16-byte AES key gives way
to another of 16. An empty field, one of a length the constraint refuses and one over 64 bytes get
`actionBytes`, which must be a length the constraint allows (`checkOpSpecRules`). While the field is
edited, what is typed counts if it reads as bytes of an allowed length; otherwise the stored value
does. A pause in typing stores what reads as bytes, whatever its length.

**A size that follows an enum** (`lenBy`): SLH-DSA's seed is 48, 72 or 96 bytes, by its
parameter set. `"lenBy": { "param": "set", "len": { "sha2v128s": 48, … } }` on a bytes parameter
gives a length for each of the enum's values, in place of `constraint` and `actionBytes`. The page
reads it (`sizedParam` in `op-spec.ts`): the row's length and Generate's byte count are the chosen
value's, and a stored value of another set's length shows red. The engine doesn't: the op checks the
length itself, so a wired value is checked too and its error names the set. DES's key follows
*Variant* so (8, 16 or 24 bytes) and keeps a `constraint` with all three lengths, which the engine
and the wires go by. On a chain, a promoted
parameter follows the promoted enum, or has the inner value's fixed length when the enum stays
inside (`projection/chain-interface.ts`).

## Fake data

`generate.fake.data` makes a table of made-up values: a list of objects, a row each, with the
members in the fields' order, as Parse CSV gives a table. The rows are written as JSON text and
the record's items go over it (`TextRecord`, `record/edit.h`). The draw is
`src-shared/cpp/bineye/fake/fake.cpp`. This section says every step of it, so that another program
can give the same rows: `scripts/bitsmixer/fake-data-oracle.py` is written from it.

### The fields

The `fields` parameter is JSON text, kept in its canonical form:
`{"fakeVersion": 1, "fields": [...]}`. Its page describes each kind and its settings
(`texts.en.json`), which is also what an agent reads. `fake-fields.ts` reads and writes it for the
node, and the engine checks it: every refusal names the field by its id (`fieldRef`), so that the node
shows it at its row.

- A field's `id` is a whole number from 1 to 4,294,967,295, and no two fields share one. It is what
  its values are drawn from, so it stays when the field is moved, renamed or gets another kind.
- A setting left out has its default. An unknown setting, another type or another version is refused.
- `from`, `to`, `first` and `step` are read as decimal text, exactly, never as a float. As a JSON
  number they have at most 15 digits, as a longer one may have been rounded by a program on its way.

### The draw

Every number is unsigned, of 64 bits, and wraps around. `mix(x)` is one step of SplitMix64
(`core/splitmix.h`, which Random fills its state with):

```
mix(x):  z = x + 0x9E3779B97F4A7C15
         z = (z XOR (z >> 30)) * 0xBF58476D1CE4E5B9
         z = (z XOR (z >> 27)) * 0x94D049BB133111EB
         z XOR (z >> 31)
```

1. **A stream** belongs to a seed, a source and a row, the first row being 0. Its state starts at
   `mix(mix(mix(seed) XOR source) XOR row)`. Each number it gives is `mix(state)`, and then the
   state grows by `0x9E3779B97F4A7C15`.
2. **The source** is `2 * id` for a field's value and `2 * id + 1` for whether it's empty. Source 0
   is the row's own.
3. **`choice(n)`**, one of 0 to n − 1, each as likely: for n = 1 it is 0 and takes no number. Else k
   is the number of bits of n − 1, and the choice is the low k bits of the stream's next number,
   drawn again while it's n or more. A remainder would favour the first ones. For n above 2^64, two
   numbers are taken each time: the first is the low 64 bits, and the low k − 64 bits of the second
   are the rest.
4. **Empty**: when `empty` isn't 0, the value is null where `choice(100)` of the field's second
   stream is less than it. Nothing else changes.

So a value depends on the seed, its field's id and its row's number, and on nothing drawn before it.
The email is the one kind that looks at other fields, as it says below.

### The kinds

Each draws from its field's first stream, in the order written here. *One of* a list is the entry at
`choice(its length)`.

| Kind | |
| --- | --- |
| `row` | `first + step * row`. Draws nothing |
| `name` | The row's pair of lists: where men and women have other last names, the country has two pairs, and `choice(2)` of the row's own stream (source 0) says which, so that a first and a last name in one row agree. Then one of the first names, then one of the last names, both also when `part` asks for one. `full` puts them together as the country's `name` says |
| `email` | One of the first names and one of the last names of the row's pair, as `name` draws them; then `choice(3)` for the host, `example.com`, `example.org` or `example.net`; then `choice(999999) + 1`, a number. When the table has `name` fields, their names take the place of the first two: those of the `full` field, else of the `first` and the `last` field, whichever there are; of several, the one with the smallest id, also in a row where Empty leaves that name out. What is before the @ is below |
| `company` | `choice(3)` for the form, then two last names (three in the third form) of the country's first pair, each drawn again while it's one of those before it. The forms: `A & B` and an ending, `A-B` and an ending, `A, B & C`. The ending, one of its list, is drawn last |
| `city` | One of the cities. Brazil has none: one of the last names, a space, one of the endings |
| `address` | One of the country's formats, then its parts from left to right: `$f` and `$l` a first and a last name of the first pair, `$n` a street, `$p` and `$s` the words before and after it. Each `#` is a number: one of the ways to write one, in which every `#` is a digit, the first of them `choice(9) + 1` and the others `choice(10)` |
| `country` | One of the countries |
| `number` | From and To times 10^decimals are whole numbers; the value is From + `choice(To − From + 1)`, with the point put in before the last `decimals` digits, all of them written |
| `bool` | Whether `choice(100)` is less than `percent` |
| `date` | From + `choice(the days from From to To, both counted)`; with `time`, then `choice(86400)`, the second of the day, in UTC |
| `words` | `count` times one of the words, with a space between |
| `oneOf` | One of the items |
| `pattern` | From left to right: `#` is `choice(10)`, `A` and `a` are `choice(26)` counted from that letter; the character after `\` is itself, as is any other |
| `uuid` | Two numbers, the first 8 bytes and the last 8, big-endian; then the version, 4, and the variant are set (RFC 9562, 5.4) |
| `ip` | Version 4: `choice(3)` of 192.0.2.0, 198.51.100.0 and 203.0.113.0 (RFC 5737), then `choice(256)`. Version 6: 2001:db8 (RFC 3849) and six groups, each `choice(65535) + 1`, so none is 0 and there's never a run of zeros to shorten |
| `password` | A password by its options, each `choice` from the field's stream ([Passwords, The draw](#the-draw-1)). 16 characters when `length` is left out |

**Before the @:** the first and the last name with a dot between, or the one there is. Each loses its
accents, by the code of Remove diacritics; then ASCII letters are made small and kept with the
digits, everything else in ASCII and ’ is left out, and the Latin letters that no accent makes become
`ae` (æ), `d` (ð, đ), `o` (ø), `th` (þ), `ss` (ß), `i` (ı), `l` (ł) and `oe` (œ). A name with any
other letter, or with nothing left, makes the whole `user` and the number.

### The lists

`fake/lists.inc` is written by `scripts/bitsmixer/gen-fake-data.mjs` from the data of faker-cxx 4.4.1
(MIT; none of its code). The script names the files and their SHA-256, and says what is taken out and
why. **What a list holds, and its order, is a part of what a seed gives**: any change raises the op's
version, as a change of the draw does.

A country is there when the source has names and places for it. Names are in the letters the source
has them in: Cyrillic for Russia, Ukraine and North Macedonia, Hebrew, Persian, Chinese, Japanese and
Korean in their own, Greek and Arabic ones in Latin letters.

## Passwords

One set of rules makes every password in BinEye: in the dialogs that ask for a new one, for a
Secret's value, on the node **Generate password** and as a kind of Fake data. There are two
implementations of it. The dialogs and a Secret use `src-shared/typescript/utils/password/`, as they
work without the engine, and what they make mustn't travel through it. The node and Fake data use
`src-shared/cpp/bineye/password/`. This section says every step, so that another program can make
the same: `scripts/bitsmixer/password-oracle.py` is written from it, and both implementations run the
vectors it writes (`src-shared/password/vectors.json`).

`src-shared/password/rules.json` has the characters, the sets of symbols, the limits and the
defaults. TypeScript reads it, and `scripts/bitsmixer/gen-password.mjs` writes it into `rules.inc` and
`words.inc` for C++. A test fails when those, or the node's own defaults in its `op.json`, aren't what
the file says.

### The options

| Option | | Default |
| --- | --- | --- |
| `of` | `characters` or `words` | `characters` |
| `length` | 1 to 256, without the separators of groups | 20, in Fake data 16 |
| `lower`, `upper`, `digits`, `symbols` | The kinds of characters, at least one of them | all |
| `symbolSet` | Which symbols: `everywhere`, `url`, `shell`, `file`, `all` or `own` | `everywhere` |
| `ownSymbols` | For `own`: the symbols, a second one of the same left out | none |
| `oneOfEach` | At least one of each kind that is on | on |
| `noLookAlikes` | Without `0` `O` `o` `1` `l` `I` and `\|` | on |
| `leaveOut` | Characters that aren't used. One that wouldn't be anyway changes nothing | none |
| `letterFirst` | The first one is a letter | off |
| `groups`, `groupSize`, `groupSeparator` | A separator after every `groupSize` characters (1 to 64), but not at the end | off, 4, `-` |
| `words` | For `words`: how many, 1 to 64 | 7 |
| `wordSeparator` | Between two words | `-` |
| `capitals` | Each word starts with a capital | off |
| `addDigit` | A digit after the last word | off |

A separator is up to 16 characters of printable ASCII, the space among them. One's own symbols are of
ASCII's 32. The separator of words has no letter in it, and when it's empty the words have capitals:
otherwise two choices of words could give the same password, and the strength would be less than
what is said.

**What can't be is refused**, by name: no kind of character, a kind that `leaveOut` and
`noLookAlikes` leave nothing of, `letterFirst` without letters, and a length that is too short for one
of each, with the least that works.

### The sets of symbols

| Set | | |
| --- | --- | --- |
| `url` | `-._~` | What RFC 3986 calls unreserved: no part of a URL needs them encoded |
| `shell` | `+-.:@]_~` | Unquoted, one argument and nothing else |
| `file` | ``!#$%&'()+,-.;=@[]^_`{}~`` | In a file's name on Windows, macOS and Linux |
| `everywhere` | `-._~` | What is in all three. Today they are those of `url` |
| `all` | | ASCII's 32 |

`shell` was tried in bash, dash, zsh, PowerShell 7, Windows PowerShell and cmd: each symbol inside a
word, every pair of them, and long words of many. These fail where one wouldn't look for it: `#` and
`^` in a zsh with extended patterns, `!` where a shell keeps a history, `%` in a batch file, `,` in
PowerShell, `=` where a batch file hands its arguments on, and `/` beside `:` in Git's bash on
Windows, which takes them for a list of paths.

With one of the four safe sets, **the first and the last character are never a symbol**, when there is
another kind to take. A program reads a `-` in front as an option, and Windows drops a dot at the end
of a name.

### The draw

`choice(n)` gives 0 to n − 1, each as likely. The rest asks for nothing else, so the vectors are the
options, each `choice` with what it gave, and the password.

**Characters.** The kinds in the order `lower`, `upper`, `digits`, `symbols`, those that are on, each
with its characters in the order of `rules.json` (one's own symbols as they were typed), without the
look-alikes and what is left out. A place takes the characters of all kinds, in that order, but

- the first and the last one take no symbols, when the set is a safe one and another kind is on;
- the first one takes only letters with `letterFirst`.

1. For each place from the first to the last: `choice` of how many characters it takes, and the
   password has the character at that index.
2. With `oneOfEach`, when a kind has no character in the password: all of it again from the first
   place. Putting the missing ones in would make some passwords more likely than others.
3. With `groups`, the separator goes in after every `groupSize` characters that others follow.

**Words.** `choice(2048)` for each word, the index in the list; with `capitals` its first letter is a
capital; the separator goes between them. With `addDigit`, then `choice(10)`, right after the last
word.

So every password that the options allow is as likely as any other.

### The strength

It's log2 of how many passwords the options can give, rounded down. For characters, that is how many
have at least one of each kind, counted over the sets of kinds S that are left out entirely: the sum
of (−1)^|S| times the product, over all places, of how many characters the place takes without those
of S. Without `oneOfEach` only the empty S counts. For words it is 2048^words, times 10 with
`addDigit`. The separators add nothing, as everybody may know them.

The node never says more than 256 bits, which is what its seed has.

### Where the chance comes from

A `choice(n)` from a source of bytes, in both implementations: for n = 1 it is 0 and takes none. Else
k is the number of bits of n − 1. It takes one byte, or two when k is over 8 (the first is the high
one), and the low k bits are the choice. While that is n or more, it takes the next ones. A remainder
would favour the first characters.

- **The dialogs and a Secret:** the page's `crypto.getRandomValues`.
- **The node:** the output stream of BLAKE3 in its mode for deriving keys, with the context
  `BinEye 2027-01-02 Generate password`, over the 32 bytes of the seed and then the password's
  number, from 0, as 8 bytes, the low one first. The stream can't be run backwards, so a password
  says nothing about the seed or the others, and one of a list is the same however many there are.
- **Fake data:** the `choice` of its field's stream, as for its other kinds
  ([Fake data, The draw](#the-draw)). It can be run backwards, so those passwords are for tests only.

A node that is placed has a seed of its own at once (`fresh` on the parameter, `new-node.ts`). With
a default everybody would get the same passwords. Without a seed the node gives an error.

### The words

`src-shared/password/words.txt` is the English word list of BIP-39: 2,048 words of 3 to 8 letters, in
alphabetical order, each with first four letters of its own. It's `src/mnemonic/wordlist/english.txt`
of trezor/python-mnemonic at b57a5ad77a981e743f4167ab2f7927a55c1e82a8 (MIT). `gen-password.mjs` refuses
another one by its SHA-256. What is in it and in what order is a part of what a seed gives. The page
loads it when somebody asks for words.

## Generate QR

**Generate QR** (`generate.qr.make`, category Generate) encodes its input as a QR code (ISO/IEC
18004): an image, PNG or SVG, on **Image**, and the same symbol as text on **Text**. The op is
`ops/generate/qr/`; the PNG writer is `bineye/image/png.h`.

- **The encoder** is Nayuki's QR Code generator (vcpkg's `nayuki-qr-code-generator` 1.8.0, MIT,
  its C++ library `qrcodegen.hpp`), linked into `bm_engine_ops` only. It was checked before use:
  the same symbols, byte for byte, from MSVC (`/W4 /WX`), clang and gcc (`-Wall -Wextra -Werror`)
  and Emscripten with the engine's flags (`-fwasm-exceptions`). Its `data_too_long` is the only
  exception the op catches: it becomes a refusal in words. The op uses two libraries, so an
  `op.json`'s `library` may now be a list as well as one entry (`op-spec.ts`; `check-version-bump`
  reads each port's version).
- **Input:** `in`, bytes; text arrives as its UTF-8 bytes. An empty input is allowed (version 1,
  an empty numeric segment).
- **One segment:** numeric when every byte is a digit, alphanumeric when every byte is one of its
  45 characters, else bytes; *Mode* Byte always takes bytes. *UTF-8 ECI* puts an ECI designator 26
  before the segment, in any mode.
- **Parameters:** *Error correction* L, M (the default), Q or H, never raised to fit a larger
  level in the same version (the encoder's `boostEcl` is off). *Version* Auto (the smallest that
  holds the data) or Fixed (1 to 40). *Mask* Auto (the lowest penalty under ISO/IEC 18004's rule,
  the encoder's) or Fixed (0 to 7). *Quiet zone* 0 to 16 modules (4). *Image format* PNG or SVG.
  *Module size* 1 to 32 pixels (8). *Text art for* a dark background (the light modules are drawn)
  or a light one (the dark modules are).
- **The PNG** is 1-bit greyscale (white 1, black 0): the signature, IHDR, the IDAT chunks (each
  64 KiB, the last shorter) and IEND, nothing else, each chunk with its CRC-32. The rows are
  deflated by zlib-ng at level 9 with the default strategy, fed in 64 KiB blocks whatever the
  rows' lengths, every row's filter None; the same input gives the same bytes on every platform
  and in WebAssembly.
- **The SVG** is `<svg>` with a `viewBox` in modules and `width`/`height` in pixels (the side times
  *Module size*), `shape-rendering="crispEdges"`, a white `<rect>` the size of the symbol and its
  quiet zone, and one black `<path>` of each row's runs of dark modules (`M x y h w v1 h-w z`). No
  scripts, styles or references to anything outside it.
- **The text** draws two module rows a line with the half blocks: `▀` the upper, `▄` the lower,
  `█` both, a space neither; the quiet zone is in it; lines end with `\n`, the last one with
  nothing. It reads square in the Text view (its line height is about twice a character's width).
- **Refusals:** data that no version holds at the level (`tooLongNumeric`, `tooLongAlphanumeric`,
  `tooLongByte`: the data's size and the most version 40 holds at that level in that mode),
  whether the version is Auto or Fixed; a Fixed version too small for data that version 40 holds
  (`versionNumeric`, ...: the version, the level, the most it holds and the data's size). The most is found by the encoder itself (a halving search, only when refusing).
  More bytes than any symbol holds (7,089) are never read whole: their mode is found in 1 MiB
  pieces, then refused. *Mode* Auto stops reading once the mode is settled (a byte outside the
  alphanumeric set makes it byte mode, whatever follows). No image can pass 8,192 pixels a side (version 40 with a 16-module quiet
  zone at 32 pixels a module is 6,688), so that refusal has no case; a static assert keeps it so.
- **Budget:** 6,400,000 bytes of output, enough for the largest PNG (version 40, quiet zone 16,
  module 32: 6,688 rows of 837 bytes, stored).
- **Tests:** `scripts/bitsmixer/qr-oracle.py` is an independent encoder (`python -I -B`, the
  standard library only), checked first against published examples typed in with their sources:
  ISO/IEC 18004's Annex I (`01234567` at 1-M: its data and error correction codewords), Thonky's
  QR tutorial ("HELLO WORLD" at 1-Q: its data and error correction codewords), the format
  information of M with mask 5 and the version information of version 7, and the capacities of
  versions 1 and 40. `--check` runs them; `--write` writes the vectors (`vectors/made.json`: every
  mode and level, versions 1, 7, 10, 27 and 40, every fixed mask, ECI, quiet zones 0 and 4, module
  sizes 1 and 8, empty data, each refusal's boundary) and the examples. The SVGs and the text art
  are the vectors' expected bytes, drawn from the oracle's matrix. A PNG's bytes depend on
  zlib-ng's deflate, so its cases are kept (`"keep": true`: the runner writes the output under
  `BM_COMPRESS_OUT`), and `--outputs <dir>` decodes each (zlib, struct), checks its chunks and
  CRCs, and compares its pixels with the oracle's matrix.

## Parse P-list

**Parse P-list** (`parse.plist.parse`, category Parse) reads an Apple property list, binary
(`bplist00`) or XML, into a record (format 7, "P-lists in the layout" above), for a Tree monitor,
its pins and Query (JSONPath). The reader is `bineye/record/plist.h`, the op
`ops/parse/plist-parse/`.

- **Input:** `in`, bytes. **Output:** `out`, the record.
- **Parameters** (advanced): *Deepest nesting* (`maxDepth`, 512, 1 to 4,096) and *Most items*
  (`maxItems`, 16,777,216). Every value counts against Most items, and a UID counts twice (its
  object and its number); dicts and arrays against Deepest nesting.
- **Run:** a whole op; a long read can be cancelled (it checks every 4,096 values, and between the
  XML reader's steps). It isn't run per item: the lifting rule refuses a record per item
  (`listOfRecords`).
- **Which format** is read from the first bytes, with no parameter: `bplist` starts the binary
  one; an XML start (a UTF-8 or UTF-16 byte order mark, white space, then `<` within the first 512
  bytes) the XML one. Anything else is refused as not a P-list. When an XML P-list lies further
  in, among the first 64 KiB (an XML declaration whose document, after white space and comments,
  starts with the plist DOCTYPE or `<plist`, to its `</plist>` within that scan), the refusal is
  `plistAt` with its range, from the declaration to just past `</plist>` and the line break after
  it, pointing at Slice: a signed `.mobileprovision` or `.mobileconfig` holds its XML P-list inside
  CMS (DER), from about byte 60. A binary one inside other bytes gives no range (its offsets are
  its own, and `bplist00` turns up by chance in images and archives: an iPhone photo's maker
  note). Otherwise it's `notPlist` (its first 16 bytes in hex), or, when
  Detect format's catalog knows the bytes, that format's name (`notPlistIs`: "a PNG image").
  Old-style text P-lists (`{ key = value; }`) aren't read.
- **Detect format** knows both: `bplist` ("Binary property list", `bplist00` at 0) and `xml-plist`
  ("XML property list": the plist DTD's public identifier, or `<plist version="1.0"`, in the first
  1,024 bytes, and where the document starts: after a UTF-8 byte order mark, white space, the XML
  declaration and comments, its confirmation `xmlPlist` checks). A P-list inside other bytes isn't
  named, so Parse P-list isn't offered for it. Detect format's version is 4.

### The binary format

As CoreFoundation's `CFBinaryPList.c` (CF-1153.18, apple-oss-distributions on GitHub) lays it out
and reads it: `bplist00`, the objects, the offset table, and a 32-byte trailer (5 unused bytes,
the sort version, the offsets' size, the references' size, then the object count, the top
object's index and the table's offset, 8 bytes each, big-endian).

- **The trailer is checked first,** as CF's `__CFBinaryPlistGetTopLevelInfo` does: offsets and
  references of 1 to 8 bytes (`trailerSizes`), at least one object and the top one among them
  (`trailerCount`), the table after the header and ending where the trailer starts
  (`trailerTable`), and each offset in the objects, 8 to the table's start (`offsetPast`). A file
  under 41 bytes is `binaryShort`; another version than `00` is `binaryVersion` (CF reads `bplist0?`;
  its writer writes `00`).
- **Every object is checked against the table** before it's read: a reference past the objects
  (`refPast`), an object or a count running past the table (`objectPast`), a count that isn't an
  integer of 1 to 8 bytes (`badCount`).
- **Markers:** `08` false, `09` true; `1n` an integer of 2^n bytes, n 0 to 4; `22` and `23` a real
  of 4 or 8 bytes; `33` a date; `4n` data; `5n` ASCII; `6n` UTF-16BE; `8n` a UID of n + 1 bytes;
  `An` an array; `Dn` a dict (n 15: an integer object follows with the count). A set or an
  ordered set (`Bn`, `Cn`) is `binarySet`; null, fill, a URL, a UUID, UTF-8 strings (the
  `bplist1x` markers) and the unused ones are `unknownMarker`, each at its place.
- **Integers aren't cut:** 1, 2 and 4 bytes are unsigned and 8 signed, as CF reads them; 16 bytes
  are 128 bits unsigned (CF keeps their low 64; `plistlib` reads them signed). A 4-byte real is
  widened to binary64; a number's text is the shortest that reads back the same (`floats::shortest`).
- **Strings:** ASCII past 0x7F is `notAscii`; UTF-16 with a lone surrogate `loneSurrogate`, at its
  byte. A dict's keys are read before its values and must be strings (`keyNotString`).
- **Dates** are seconds from 2001-01-01 UTC, a binary64: written in ISO 8601, floored to whole
  seconds as Apple's XML writes them; one that isn't a number, or outside the years 0001 to 9999,
  is `binaryDate`. A UID past 32 bits is `uidRange` (CF's limit).
- **Objects referenced twice** appear in each place, and count against both limits each time; an
  object that contains itself through its references is `cycle`, found by the offsets on the
  path, as CF does. The walk is iterative: no nesting the limits allow can exhaust a stack.
- **Copies are bounded by the file.** Writing an object again (a second reference's copy, and
  everything inside it) is a copy: it counts once, and its text (a string's, a date's, data's
  Base64, and a key object's name used again) counts its bytes. Past 16 copies for each byte of
  the file and 4,096 more (a reference costs at least a byte), or past 16 bytes of copied text for each byte of the file and 64 KiB
  more, the read stops with `tooManyCopies` at the reference that passed it. Without the bound a
  file of 146 bytes (25 arrays, each `[next, next]`) writes about 0.5 GiB before Most items stops
  it, and a dict whose keys are all one long string grows the text with few items. Real files are
  far below it: a file of repeated values (20,000 booleans, a 100 by 100 grid of 0 and 1, 65,536
  values of 0 to 255, each equal value stored once) reaches one copy per byte, its references'
  own size, and the vectors' files at most 0.27 copied bytes of text per byte.

### The XML format

Apple's `PropertyList-1.0.dtd`, read by Parse XML's reader (`record/xml_index.h`), then its
elements as CoreFoundation's `CFPropertyList.c` reads them. XML that isn't well-formed is
`badXml` at the reader's place (Parse XML on the same input says what's wrong); a root element
other than `<plist>` is `notPlistXml`, pointing at Parse XML.

- `<plist>` holds one value (`emptyPlist`, `plistTwo`); `<dict>` holds `<key>` and value pairs
  (`keyMissing`, `valueMissing`); a `<key>` elsewhere is `keyOutside`; text between elements
  `strayText`; an element inside a string, a key, a number, a date or data `textOnly`; any other
  element `unknownElement`. Comments and processing instructions are skipped.
- `<string>` and `<key>`: their text, entities, character references and CDATA as Parse XML reads
  them.
- `<integer>`: CF's grammar, white space, a sign, white space, then decimal digits or `0x` and hex
  digits (white space after is allowed too), from -2^63 to 2^64 - 1 (`badInteger`,
  `integerRange`).
- `<real>`: a decimal number binary64 holds (`badReal`; one past its range is refused, never
  infinity), or CF's words in any case: `nan`, `inf`, `+inf`, `-inf`, `infinity`, `+infinity`,
  `-infinity`.
- `<true/>`, `<false/>`: empty (`notEmpty`).
- `<date>`: `YYYY-MM-DDTHH:MM:SSZ`, a real date and time of the years 0001 to 9999 (`badDate`).
- `<data>`: Base64 with white space anywhere, in groups of four, `=` padding the last
  (`badBase64`).
- A UID is a `{"CF$UID": n}` dict, as Apple's XML writes it; it reads as one.

Every XML refusal has its line, its column (in characters, from 1; LF, CR LF and CR end a line)
and its byte, which the page marks in the input's Hex view (`PARSER_OPS`). A long text quoted in a
refusal is cut to its first 60 bytes (whole characters) and an ellipsis. Deepest nesting and Most
items are met while the values are walked; the XML reader's own limits sit past them (4,098
levels of elements), so a document nesting elements deeper still is refused as `limitDepth` where
the reader stops.

### The record

dict → object (its keys in the file's order), array → array, string → string, integer and real →
number, true and false, date → a string flagged as a date, data → a Base64 string flagged as data,
a UID → `{"CF$UID": n}`. A root that isn't a container is the record's root. An array's dicts and
arrays have their bytes in a binary P-list (`objectAt`, `arrayAt`), so a click marks them in a
Hex view of the input; named members' ranges are the block's, as Parse media's.

### The vectors

`scripts/bitsmixer/plist-oracle.py` (standard library only, `python -I -B`, `--check` by
default, `--write` writes them) makes `vectors/made.json`, its nine files and the examples:

- **Real-shaped files** written by `plistlib`: an app's Info.plist in XML and in binary, a
  preferences file, an NSKeyedArchiver archive with UIDs, a dict `plistlib` shares between places, and three files of repeated values (20,000 booleans,
  a 100 by 100 grid, 65,536 values of 0 to 255), checked by their tree's SHA-256 (`treeSha256`).
- **Every type and width** by its own bplist writer (it can write what `plistlib` never does:
  each integer width, 16-byte integers, 4-byte reals, long counts, a name twice, damage), XML as
  text: every element, CF's integer and real grammars, UTF-16, a byte order mark, 512 nested
  arrays, and past 1 MiB (`concat` around `generate`: a megabyte no reference reaches, a megabyte
  comment).
- **Each refusal at its place,** binary and XML, and the limits: among them the doubling file and
  the shared long strings (`tooManyCopies`), and a provisioning profile's shape, CMS SignedData
  around an XML P-list (`plistAt` with its range), and a JPEG whose Exif holds a binary P-list
  (`notPlistIs`).
- **The records** are worked out by the script's own readers (binary from the bytes, XML over
  expat), never the engine; every accepted case is read by `plistlib` too and must give the same
  record, but where it differs by design (a case's `plistlib` note): a name twice (it keeps the
  last value), a 16-byte integer with its top bit set (it reads it signed), an XML integer with
  white space after its sign (its `int()` refuses it). The expected records use the runner's
  `tree` form (below).

**Fuzz:** `tests/fuzz_plist.cpp` (`plist`). A mode byte puts nothing, `bplist00`, `<plist
version="1.0">` or `bplist00` with a trailer after the rest in front of the fuzzer's bytes, and
picks the two limits. The rules: no crash, leak or hang; the same outcome whole and on a rope cut
at places; only the op's own errors; the record is one a Reader takes, and Format JSON writes it
or refuses a non-finite number. Seeds are the vectors' files.

## Format descriptions

A format description says how a format's bytes are laid out; the interpreter (`format/interp.h`)
runs it over an input and builds the tree a Fields record (format 8, "Fields in the layout" above)
is written from. No op is in `format/`: an op runs a description and writes the record. Read PQ
key is the first ("ML-KEM and ML-DSA"); Read format ("Read format", below) runs the shipped
file formats' (PNG, ZIP, gzip, tar). The language is our own, the probe's
(`bitsmixer-nodes.md` 5.2) with UTF-16 strings added.

### Where they live

- **`src-shared/formats/<id>.bmf`**, one file a format, shipped. The id is the detection
  catalog's where there is one; a description that reads several of the catalog's ids names them in
  its format block, `detects "pe32", "pe32+";` (a string list), and Detected reads any of them with
  it, its own id aside (`descriptionForDetected`; `gen-format-read.mjs` writes them into `reads`).
- **`src-shared/cpp/bitsmixer/tests/formats/`**: descriptions only the tests and the fuzz target
  read, embedded apart (`formats::kTest`); none today (the probe's PNG and ZIP grew into the shipped
  ones).
- **Embedded at build time:** the engine's CMake first loads every description with the engine's own
  loader (`bm-format-check`, `tests/format_check_main.cpp`; a Node program in the WebAssembly
  build), then `scripts/bitsmixer/gen-formats.mjs` writes `bm_formats_gen.h`: each description's
  id, version and text. **A description that doesn't load fails the build**, with its file, line
  and column: `src-shared/formats/x.bmf:4:3: a field needs a name`.
- **Parsed once:** `formatDescription(id)` (`engine/format_descriptions.h`) loads a description at
  its first use and keeps it for the engine's life.

### The language

A description is a text file: one `format` block, `enum` and `flags` tables, and `struct`s. `#`
starts a comment to the end of the line.

```
format "ml-kem-ek" {
  title "ML-KEM encapsulation key";
  version 1;
  endian le;        # optional: le (the default) or be
  root ek;
}

struct ek {
  let k = _size == 800 ? 2 : _size == 1184 ? 3 : _size == 1568 ? 4 : 0;
  require k != 0 "an ML-KEM encapsulation key is 800, 1184 or 1568 bytes";
  let parameter_set = k == 2 ? 512 : k == 3 ? 768 : 1024;
  bytes(384 * k) t_hat;
  bytes(32) rho;
}
```

| Construct | Form | Notes |
| --- | --- | --- |
| Integers | `u8` `u16` `u32` `u64`, `i8` … `i64`, each with an optional `le` or `be` (`u32be`) | the struct's endianness (`struct x be { … }`), else the format's |
| Floats | `f32`, `f64`, with `le` or `be` | |
| Bytes | `bytes(n)` | plain bytes, shown in hex; `bytes` alone in a `match` arm: the rest of its window |
| Text | `str(n)` UTF-8 of n bytes; `strz(max)` UTF-8 ending at a zero, looked for in at most `max` bytes; `ascii(n)`, `asciiz(max)` and `latin1(n)`, `latin1z(max)` the same in ASCII (a byte past 0x7F is U+FFFD) and ISO 8859-1; `str16le(n)`, `str16be(n)` n UTF-16 code units; `strz16le(max)`, `strz16be(max)` ending at a zero unit | a zero-ended string's range is its text; the zero is after it (`kFieldZeroEnded`); in a window (`size`) with no zero, the text fills the window (tar's 100-byte name), and outside one a missing zero is an error |
| A struct | its name as the type: `chunk header;` | a field of fields, read in sequence |
| A field | `TYPE name [modifiers];` | each starts where the last ended |
| Padding | `bytes(n) _;` | read past, with no row: tar's 12 unused header bytes, a block's padding; only plain bytes can be padding |
| Arrays | `TYPE name[count]`, `TYPE name[] until EXPR`, `TYPE name[] eos` | `_` is the item just read, `_index` its index; `eos` reads to the window's end; an item of no bytes ends an open array (an error); while an array is read, its complete items so far are its items to the next item's expressions: `len(_parent.members)`, `_parent.members[len(_parent.members) - 1]` and `find()` over them (tar's pax `size` for the member after it) |
| A condition | `… if EXPR;` on a field, a `let` or a `match` | a field not read is missing (null): `exists(x)` tests it, and `x.y` of a missing `x` is missing |
| A choice | `match (EXPR) name [size EXPR] { VALUE => TYPE; "TEXT" => TYPE; _ => TYPE; }` | the first arm that equals; `_` the default; no arm that equals: nothing is read (missing) |
| A window | `… size EXPR` | the field reads inside a window of that size, and the next field starts after the window, whatever it read; a read past the window is an error, never a read of what follows |
| An offset | `… at EXPR` | read at that offset of the input, not in sequence (`kFieldAt`); the sequence goes on where it was |
| A computed value | `let name = EXPR;` | shown as computed; an integer, a text (`let kind = k == 1 ? "one" : "other";`, its bytes in the record's block), or a string or bytes value naming a range; it doesn't move the position, so one that can't be worked out is a data error of its own (`uid_value: int_be(): …`), left out, and the statements after it are read |
| Checks | `require EXPR "message";`, `magic name = "bytes";` | a failed one is a data error at that place, with its message |
| Enums, flags | `enum NAME { 0 = none, 0x14c = i386 }`, `flags NAME { 0x1 = read, 0x2 = write }`; `u16 machine enum NAME;`, `u32 attrs flags NAME;` | the table goes into the record |
| Expressions | 64-bit integers (decimal, `0x`); `"strings"` with `\x41`, `\n`, `\r`, `\t`, `\0`, `\\`, `\"`; `+ - * / % << >> & \| ^ ~ ! && \|\| ?:` and comparisons; a string compared with a text or bytes field | overflow, division by zero and a shift past 63 are data errors, never undefined; a `u64` field of 2^63 or more is exact as a value, but in an expression it's a data error in words ("x: 0xffffffffffffffff is larger than an expression can hold (2^63 - 1)") |
| Names | a field or `let` of this struct or an enclosing one; `a.b`, `a[i]`; `_root`, `_parent` | a name not read yet is missing |
| Places | `_pos` (the position now), `_start` and `_end` (the struct's window), `_size` (the input's size) | offsets in the input |
| Functions | `len(x)` (an array's items, a string's or bytes' length); `exists(x)`; `min(a, b)`, `max(a, b)`; `find(array, predicate)` (the first item for which the predicate, over `_`, is true) and `find_last(array, predicate)` (the last); `search(needle, from, to)` (the needle's offset, or -1; backwards when `from > to`); `u8(o)`, `u16le(o)` … `u64be(o)` (a peek); `uint_be(o, n)`, `int_be(o, n)` (n bytes, 1 to 16, big-endian, unsigned or two's complement); `parse_int(text, base)` | an offset below zero counts from the input's end (`search("PK\x05\x06", -22, -65557)`); a `u64` peek of 2^63 or more is a data error in words, as a field's is; `uint_be()` and `int_be()` take leading bytes that only extend the value (zeros, or a negative's 0xFF), and a value past 64 bits is a data error at those bytes: `uint_be(): the 12 bytes at 0x7c are larger than an expression can hold (2^63 - 1)`, `int_be(): … are below -2^63`, `uint_be(): the length 17 isn't 1 to 16` |
| `parse_int(text, base)` | a text field or a string as an integer in base 2 to 36, either case: leading spaces, the digits, then only spaces and NULs (tar's `"0000644\0"`, `"   755 "`); only padding is 0 | anything else is a data error at the text's bytes: `parse_int(): "12x4" isn't a base-10 number`, `… is larger than an expression can hold (2^63 - 1)`, `parse_int(): the base 37 isn't 2 to 36` |
| A float in an expression | its value, toward zero (`-2.75` is -2) | NaN, the infinities and a value past 64 bits are a data error: `x: inf doesn't fit an expression's integer` |
| Functions | `fn rva_to_offset(rva) = rva < _root.headers_size ? rva : rva + _root.sections_map[rva];`, called as `rva_to_offset(x)` | one expression over its arguments; its body sees its arguments, `_root`, `_size`, and `_` and `_index` in a `find()`'s predicate, never the fields where it's called (the load refuses another name: "f: y isn't one of its arguments"); a function may call another and be written after its use; calls nest at most 64 deep, recursion included ("Stopped at a depth of 64 function calls."); a call's error is the statement's that called it |
| An interval lookup | `let m = map(array, start, length, value);`, then `m[x]` | built once, where the `let` is read (it's only a `let`'s whole expression), over the array's items (`_`, `_index`): each item's interval `[start, start + length)` with its value, an empty one left out; kept as disjoint sorted ranges, so `m[x]` is a binary search (O(log n)); where intervals overlap, the one that starts last holds the address (a section inside another), and of two that start together, the first in the array; an address in no interval is a data error at the statement that asked: `past: 0x1100 is in none of m's intervals`; a map is not a row |
| Bit fields | `u16 characteristics { 1 relocs_stripped; 1 executable_image; 3 _; 4 align enum align; }` | an unsigned integer's bits from the lowest, each a field (`_`: read past), at most its bits; the integer is a container whose range is its bytes, and in an expression it is its integer wherever a value is used: arithmetic, a comparison (`==` included), a condition (`if`, `!`, `?:`, `&&`), a `match`'s selector, an `until` and a `let` (`characteristics & 0x2000`, `require c != 0`, `let c = characteristics;`); a u64 of 2^63 or more fails there as an integer field does; each field's range is the bytes that hold its bits (1, 2, 4 or 8 of them, inside the integer), its type their unsigned integer and its bits their shift and count there (`kFieldBits`), so a click marks those bytes; an enum or flags goes on a field, not the integer; the `;` after the block is optional |
| LEB128 | `uleb128 delta;`, `sleb128 addend;` | DWARF's and Mach-O's variable-length integers: seven bits a byte, lowest first, at most 10 bytes; a ULEB128 is unsigned 64-bit, an SLEB128 signed (its last byte's bit 6 the sign); one of more than 10 bytes, a tenth byte past bit 63 (more than 1 unsigned, other than 0 or 0x7f signed), or one not ended in its window is a data error: `v at 0x0: a ULEB128 of more than 10 bytes`, `… past 64 bits`, `… not ended in the 2 bytes left`; padding bytes (`0x80 0x00`) are allowed |
| A byte order from the data | `… endian EXPR` on a field: `elf_body body endian e_ident.data == 2;` | 0 little-endian, 1 big-endian: the field's own numbers, and a struct's and every struct inside it that doesn't say its own (`struct x be { … }`), arrays' items and fields read `at` an offset included; anything else is an error as a size's is: `b: the byte order 2 isn't 0 (little-endian) or 1 (big-endian)`; a number type that says `le` or `be` (`u32be`) and a peek keep theirs |

**Not in the language yet** (spec, "The description language"): building a text from others (so
ZIP's DOS date is its parts, not an ISO date). It comes
with the format that needs it.

### The limits

The work a parse may do grows with its input and is counted, never timed, so the same input stops
at the same place on every machine, native and WebAssembly alike (`format::Limits`):

- **steps:** 1,000,000 + 8 per input byte, at most 200,000,000 (a step: an expression's node, a
  field, an array's item);
- **fields:** 65,536 + one per two input bytes, at most 1,000,000 (32 MB of items);
- **a struct nests at most 64 deep;** an array has at most 4,194,304 items; a zero-ended string is
  looked for in at most 64 KiB; a `search()` scans at most 1 MiB;
- **a pointer loop** (a struct read again at the same offset inside itself) is an error, and every
  read is checked against its window.

**What parsed is kept.** A data error marks its field partial (`kFieldPartial`) and the parse goes
on where the next position is known (after a sized window, a field read `at` an offset); else it
stops there. A field read `at` an offset whose `at` or `size` expression fails, or whose size is
more than the input holds, is that kind of error: the field is an error, and the sequence goes on
after it, as it was. An expression's error that has no bytes of its own (a division by zero) is
placed at the start of the statement it's in. `find()` leaves `_` and `_index` as they were,
however its predicate ends. An array's item whose read failed stays in the tree, partial, but isn't
one of its items in an expression: `len()`, `find()` and `a[i]` see the complete ones (a ZIP entry's
extra field cut inside its window). A limit stops the parse, keeps the tree so far, and says which
in words: "Stopped at 1,000,000 fields.", "Stopped at a depth of 64 structs.", "Stopped at 4,194,304 items in one array
(chunks).", "Stopped: a search() looked at 1,048,576 bytes.". The limit's place is the item the
outermost array was reading when it was reached (a ZIP's central directory entry, a tar member),
else the field last read (`ParseResult::stopAt`). A data error says where:
"b at 0x4 needs 8 bytes; 2 left", "s at 0x0: no zero in 65,536 bytes", "m at 0x0 doesn't match".

**Reads go through the rope** in bounded ranges. The interpreter pins the last four spans, so
nearby fields use the same chunk. The evaluator's whole-op step also retains up to eight recently
used source chunks across all inputs to the step, which covers jumps among more regions than the
interpreter can pin. These eight chunks are at most 8 MiB with the default 1 MiB chunk size and
count against the store budget. Once unpinned they can be evicted to make room for other chunks.
The interpreter can pin up to four additional chunks independently. A standalone step rechecks
each file when its last retained chunk is displaced or the step ends. A snapshot read error takes
precedence over an op error, and cancellation takes precedence over snapshot checks. The interpreter
checks for cancellation every 4,096 steps.

A snapshot failure carries the supplying File node and the file's stamp identity, including when
a Hex patch wraps the link.
Streaming reads check source snapshots before finishing, including hashes. A lift or group checks
its inputs before publishing the finished list. Desktop checks use the open handle's size and
modification time. A touch counts as a change even if the bytes are identical. Chromium and
Safari check through an uncached read of the picked File. Firefox and VS Code run on private
copies. In VS Code the editor also stats the original through the extension before displaying a
finished result. See [linked sources](DOCUMENT.md#sources) for Reload and host permissions.

### Read format

Read format (`parse.format.read`, `src-shared/ops/parse/format-read/`) runs a shipped description
over its input and writes the tree: native and WebAssembly, pure, its input whole.

- **Format:** _Detected_ (the default) or a description by its title. The list is generated from
  `src-shared/formats/` (`scripts/bitsmixer/gen-format-read.mjs` writes op.json's `params`,
  `formats` and `reads`, and the texts' titles), less the descriptions another op reads (Read PQ
  key's): `gen-op-table.mjs` refuses a stale list ("run node scripts/bitsmixer/gen-format-read.mjs").
- **Detected** runs the detection (`detect::detect`) and takes its matches strongest first; for each,
  its own id, then its chain's ids from the nearest (a DOCX's or a JAR's `zip`), the first that has a
  description in the list is read. None: the strongest match's title in words, "7z archive was
  recognised, but there's no format view for it yet."; no match at all, "The format wasn't
  recognised; pick one in Format.". Both are refusals (the op fails on its input).
- **Outputs:** `fields`, the Fields record; `errors`, a Fields record too, a list whose items are the
  data errors, each the range it's about in the input (so a row's click marks it) with its words as
  a computed `message`; a limit that stopped the read is an item at the limit's place (above: the
  entry or member being read, inside the input, never its end), with the limit's words; `formatName`, the id of the description that ran, as text, labelled
  _Format_ (not `format`: the parameter has that id, as Parse media's).
- **A limit is not a refusal:** a ZIP of 400,000 entries gives the tree up to the 1,000,000th field,
  the containers cut short marked partial, and "Stopped at 1,000,000 fields." in `errors`.
- **The cache key** holds every listed description's id and version (`formats`), so the one that
  ran, Detected's choice included, is always in it; a description's new version re-reads every
  format's inputs.
- **`reads`:** each description's id with `{ "format": <its value> }`, so the format badge knows
  which formats have a view (UI.md, "Open as format view"), a description's `detects` ids
  included. Its aliases: format, structure, header, fields, png, zip, gzip, tar, pe, exe, dll, elf,
  so, mach-o, dylib.

The descriptions, each from the specification its header names:

- **PNG** (W3C PNG Third Edition, sections 5 and 11): the signature, then the chunks to IEND; IHDR,
  PLTE, tRNS (by IHDR's colour type), cHRM, gAMA, iCCP's name and method (the profile as bytes),
  sRGB, tEXt, zTXt, iTXt, pHYs, tIME, and APNG's acTL and fcTL field by field; any other chunk as its
  type and data. The colour type, interlace, units, rendering intent and APNG's dispose and blend
  ops are enums. CRCs are read, not checked; the image data isn't inflated.
- **ZIP** (APPNOTE 6.3.10): the end record by a backward search from the end, the ZIP64 locator and
  record when there's one, the central directory read `at` its offset, and each entry's local header
  read `at` its own, with the data as a range and a data descriptor when bit 3 says so. The extra
  fields ZIP64, NTFS, the extended timestamp and Info-ZIP's Unix ones are read; any other as its id
  and data. The method is an enum and the general purpose bits flags; a DOS time and date are their
  value with the hour, minute, second, year, month and day computed (no ISO date: a text can't be
  built from parts yet). Entries are read from the central directory, not by a forward scan.
- **gzip** (RFC 1952): the first member's header (ID, CM, FLG as flags, MTIME, XFL, OS as an enum),
  FEXTRA's subfields, FNAME and FCOMMENT (ISO 8859-1, zero-ended), FHCRC, the compressed data as one
  range, and the trailer (CRC32, ISIZE) as the file's last 8 bytes. A file of several members is
  read so: the first header, the data up to the last 8 bytes, and the trailer there.
- **tar** (POSIX.1-2017 ustar and pax): the 512-byte headers until a zero block or the end, each
  field as the standard's text, the numbers as computed values: octal through `parse_int(…, 8)`, or
  GNU's base-256 (the first byte's bit 7 set: the field big-endian two's complement, bit 6 its
  sign, through `uint_be()` and `int_be()`); the typeflag an enum; a pax header's records split into
  length, key and value; each member's data as a range, its padding to 512 read past. A number that
  can't be read is a data error of its own and the member goes on; a size that can't be read stops
  the members there ("this member's size can't be read, so where the next member starts isn't
  known"), the rest an unread tail, never read as headers. A pax `x` header's `size` record is the
  next member's data size (`data_size`), its last `size` record when it has several (POSIX's later
  record overrides, as Python's `tarfile` reads it); a pax header after it (`x` or `g`) and a GNU long
  name or link (`L`, `K`) keep their own sizes, and the size goes on past them to the next member
  that isn't one (`size_for_next`; in a run of `x` headers the first that has one, as `tarfile`). Its `path` and `linkpath` stay text, not applied, and a `g`
  header's `size` isn't applied. GNU's L and K are their typeflag and data only (the long name
  isn't applied to the next header).
- **PE** (Microsoft's "PE Format", winnt.h of SDK 10.0.26100; ARM64EC and ARM64X by "Overview of
  ARM64EC ABI conventions", "Arm64X PE files" and LLVM's `chpe_metadata`), Detected for `pe32` and
  `pe32+`: the DOS header, its stub as a range and the signature; the COFF header (Machine an enum of
  the whole list, Characteristics flags); the optional header, PE32 or PE32+ by its magic, Subsystem
  an enum, DllCharacteristics flags, and the data directories by name; the section headers, their
  characteristics flags with the alignment a 4-bit field, each section's raw data a range. An RVA is
  turned into a file offset through a `map()` of the sections' intervals (`rva_to_offset()`), the
  headers below SizeOfHeaders read in place. Then: the exports (names, ordinals, functions,
  forwarders as texts), the imports and the delay imports (each DLL's name and its thunks, by
  ordinal or with hint and name, 32- or 64-bit by the magic), the debug directory (CodeView's RSDS
  with its GUID, age and PDB path, and NB10), the base relocations (each entry a 4-bit type and a 12-bit
  offset), the exception table (`.pdata`: x64's 12-byte entries, ARM64's and ARMv7's 8-byte ones
  with their packed bits, each split its own way: "ARM64 exception handling", "ARM exception
  handling"), TLS, the CLR's COR20 header, the resources three levels deep (type, name,
  language; names as UTF-16 texts, each data entry its range), the load configuration (32 or 64,
  read as far as its Size says) and, from it, the CHPE metadata: its code ranges (the kind in the
  low 2 bits) and its extra exception table, whose entries are the other architecture's. The
  computed `architecture` row names it: `amd64` (0x8664, no CHPE), `arm64` (0xaa64, no CHPE),
  `arm64ec` (0x8664 with CHPE metadata) or `arm64x` (0xaa64 with CHPE metadata); the header's
  exception table follows the header's machine, the CHPE's extra table the other one (checked
  with `dumpbin /headers /pdata` on both kinds). The certificate table is read at its file offset
  (it's not an RVA), each certificate's revision and type enums and its data a range. The overlay
  is the bytes past the last section's raw data. Not read: the Rich header (undocumented), the COFF
  symbol table and its string table (an image has none), a resource's data beyond its range, the
  CLR's metadata streams, and the certificate's PKCS #7 (a range: Read PKCS #7 reads it).
- **ELF** (the System V gABI's "Object Files" chapter, its 2013 draft and later additions, and glibc's
  `elf.h` for the GNU and OS values),
  Detected for `elf32` and `elf64`: `e_ident`'s class, data, version and OS ABI as enums; then the
  header in its class (32 or 64) and its byte order (`endian e_ident.data == 2`), `e_type` an enum
  and `e_machine` the whole list. The program headers (type an enum, flags, `PT_INTERP`'s path as a
  text) and the section headers, each with its name as a text read in `.shstrtab` at `sh_name`
  (`e_shnum` 0 and `e_shstrndx` 0xffff mean section 0's size and link, as the gABI says). Each
  section's contents by its type: `SHT_SYMTAB` and `SHT_DYNSYM` as symbols (`st_info` a 4-bit bind
  and a 4-bit type, the name from the linked string table), `SHT_DYNAMIC` as tags to `DT_NULL`
  (`DT_NEEDED`, `DT_SONAME`, `DT_RPATH` and `DT_RUNPATH` with their texts), `SHT_RELA` and `SHT_REL`
  with `r_info` split as its class splits it (8 and 24 bits, or 32 and 32), `SHT_NOTE` as notes
  (GNU's types named when the name is GNU, each descriptor as bytes: the build ID shows in hex), and any other as a range. Not read: DWARF, the
  version sections' entries (`.gnu.version*`, ranges), `.gnu.hash`'s buckets, and the
  processor-specific values' names (relocation types, and `p_type` and `sh_type` in the processor
  ranges: numbers).
- **Mach-O** (the macOS SDK's `mach-o/loader.h`, `mach-o/fat.h`, `mach-o/nlist.h` and
  `mach/machine.h` of Xcode 26, and `kern/cs_blobs.h` for the code signature), Detected for `macho32`, `macho64` and `macho-fat`: a fat
  file's header and `fat_arch` or `fat_arch_64` entries (big-endian), each slice read as a thin file
  at its offset, in its own byte order; a thin file's `mach_header` (cputype an enum, cpusubtype
  bits with the subtype an enum by the cputype, filetype and flags); the load commands, each `cmd`
  and `cmdsize`: `LC_SEGMENT` and `LC_SEGMENT_64` with their sections (each a range, zero-fill ones
  aside), `LC_SYMTAB` with the `nlist` entries (`n_type` split in its bits, the names from the
  string table), `LC_DYSYMTAB`, the dylib commands (versions as major, minor, patch), `LC_UUID`,
  `LC_BUILD_VERSION` with its tools, `LC_MAIN`, `LC_SOURCE_VERSION`, `LC_RPATH` and the dylinker's
  path; `LC_DYLD_INFO`'s and the linkedit commands' data as ranges; `LC_FUNCTION_STARTS` as ULEB128
  deltas with each function's address computed from `__TEXT`'s; `LC_CODE_SIGNATURE`'s SuperBlob
  with its index and the CodeDirectory's header (version, flags, hash type, identifier, team ID, the
  special and code slots as their hashes). Any other command is its `cmd`, `cmdsize` and data. Not read: the dyld opcode
  streams and the export trie (ranges), the chained fixups, the requirements and entitlements
  blobs' contents (ranges, the entitlements as text), and the CMS signature (a range). A Java class
  starts with 0xCAFEBABE too: Detected follows the catalog, which tells them apart, so a class file
  is "Java class was recognised, but there's no format view for it yet.", never a fat Mach-O.

**The tests.** `vectors/oracle.json` is written by `scripts/bitsmixer/format-read-oracle.py` (Python's
standard library only, `python -I -B`), which makes the samples and the expected fields: ZIPs by
`zipfile` (stored and deflated entries, a comment, `force_zip64`, a directory, a UTF-8 name) and one
with a hand-made ZIP64 end, tars by `tarfile` (USTAR, PAX with a long name and a large uid, GNU with a base-256 uid and gid of
3,000,000,000 and 3,000,000,001 and a negative mtime, each with members after it) and a hand-made
PAX whose `size=1000` is over a ustar size of 0, two `x` headers in a row (the first with `size=1000`)
and one `x` header with two `size` records (5, then 1000), and an `x` header's `size=1000` followed by
a GNU long name (`L`) or a `g` header, each before a member of 1,000 bytes and one after it,
gzips (a plain member, hand-made FEXTRA, FNAME, FCOMMENT and FHCRC members, checked against
`zlib.crc32`, and several members), and PNGs built by hand (every chunk above, an unknown one and
APNG's). Each case checks fields by path in the `fields` form: `{ "$.a.b": [offset, length, value] }`
(`[null, null, value]` for a computed one, a container's value its count, two elements for the
range alone). `--check` makes everything again and compares it with what's committed. Detected,
Format set to each, a 7z (no view) and unrecognised bytes (each refusal), and a PNG cut short
(its error at its bytes) are among the cases; the 400,000-entry ZIP is made in the interpreter's
tests.

The executables' samples (`vectors/pe-*`, `elf-*`, `macho-*`, about 650 KB in all) were built once
and committed, their sources and a build script for each machine in `vectors/src/` (its README
says which source makes which sample, and how a rebuild compares): the PE DLLs by VS 18's MSVC (x86, x64, ARM64, ARM64EC, ARM64X), a C# one by Roslyn's
`csc /deterministic`, the ELFs by gcc 13 and clang 18 on Ubuntu 24.04 (x86-64 PIE, executable and
`.so`; i386, AArch64, big-endian MIPS and PowerPC64 objects), the Mach-Os by Apple clang, `lipo` and
`codesign` on macOS 26 (arm64, a dylib, x86-64, a two-slice fat file, a fat file of `fat_arch_64` entries, an i386 object);
`pe-signed.dll` is the x64 DLL with a certificate table appended by the oracle, and `pe-armnt.dll` an
ARMv7 PE32 the oracle makes (no installed MSVC builds for 32-bit ARM): its headers and one `.pdata`
section of an `.xdata` entry, a packed one and a packed fragment. The oracle reads
each with its own reader, by the specifications above (the first two and the last items of an
array), and its values were checked against `dumpbin`, `readelf` and `otool -l`. The interpreter's
tests read a PE of 65,535 sections (COFF's most), made there.

### Add a description

1. Write `src-shared/formats/<id>.bmf`: a header comment citing the format's specification
   (its section and table for every struct), the `format` block with `version 1`, and the structs.
   Names are the specification's, in ASCII (`t_hat`, `c_tilde`); the op's texts give its symbols.
2. Name it in the op's `op.json` `formats` (`"formats": ["ml-kem-ek"]`): the op's cache key then
   holds the description's version, and a build without it fails.
3. Test it: the op's vectors, with the expected tree written by an oracle outside the engine, from
   the specification (as `pq-key-oracle.py`), never from the engine's own output.
4. Build: the build loads it, and fails on a description that doesn't.

**Versioning.** A description's `version` is part of the cache key of every op that names it (as
`id@version`, in `OpSpec::formats`; "The cache and its key"). It counts releases, as an op's does, and
`check-version-bump.mjs` holds it to the same three rules ("How to add an op", "Versions"):
against the last release, a description that changed is one above its version there, one that didn't
keeps it, and a new one is at 1. It changed when its tokens did, comments, spacing and the version
itself aside (`lib/formats.mjs`, `bmfTokensButVersion`). The ops that name it keep their versions: an
expected result of theirs that changed with it is a note on the check's line, not a reason to raise.

### The tests

- **The interpreter's** (`tests/format_interp_tests.cpp`, the runner's
  `vectors/format-descriptions`): loading (each error with its line and column), every leaf type in
  both endiannesses (the record's JSON compared whole), every construct, each limit and data error
  in its words, the PNG and ZIP test descriptions over files made in the test (whole, cut short,
  forged), the additions tar and PNG needed (`parse_int`, the texts' encodings, a text filling its
  window, padding, computed texts, floats and u64 peeks in expressions, an expression's error placed
  at its statement), a ZIP of 400,000 entries made in the test that stops at the fields' cap with
  the tree so far, and the cache key with `formats`. Each case's report line holds where it stopped, its
  words, its errors and the record's SHA-256, so `--report` compares native and WebAssembly.
- **The record's** (`tests/fields_tests.cpp`, above) and the page's (`record-fields.test.ts`).
- **Fuzz:** `tests/fuzz_format_views.cpp` (`format-views`, `bm-fuzz-format_views`). The fuzzer's
  bytes are the input of every shipped and test description in turn. The rules: no crash, no leak,
  no hang; the same parse on a rope cut at places (where it stopped, its words, its errors, its
  steps and its tree); every field read inside the input and every name and table one the tree has;
  the record a Reader takes, every item's name and value read, and Format JSON writes it or refuses
  a non-finite number. Its seeds (`fuzz.mjs`) are Read PQ key's vectors, Parse media's PNGs,
  Extract file's ZIPs and Read format's samples, each with four mutants made from a fixed seed, as the probe's were: up to 16
  bits flipped, a boundary value (0, 1, 0x7F, 0x80, 0xFF, 0x7FFF, 0xFFFF, 0x7FFFFFFF, 0x80000000,
  0xFFFFFFFF, 0x10, 0x1000) written at an aligned offset or in the first KiB, cut short, or a region
  of up to 4 KiB copied after itself. It runs alone when `format/`, `record/fields.*`, the
  descriptions or its harness change, and with every target when the core does.

## Format detection

The shared C++ catalog under `bineye/detect/` gives each format an ID, title, family, strength,
signature rules and specification references. A rule can compare masked
bytes at an offset from either end, look for bytes within a bounded window, or follow one
little-endian offset plus a constant. Every condition in a rule must hold.

The detector shares the head and tail windows across formats and reads their overlap once.
The current head covers 32,775 bytes and can grow to 64 KiB. The tail covers at most 65,557 bytes.
Fixed-offset groups dispatch through byte tries with 256 first-byte buckets. A shared
Aho–Corasick matcher scans the search ranges and tries tail occurrences from the end. Matching
rules alone reach their structure checks. An indirection and its confirmation share the entry's
read budget. The most an entry can read outside the shared windows is 64 KiB. A refinement runs
after its parent matches and records the parent in its chain.

The result ranks definitive signatures before strong ones and weak ones. It keeps independent
matches, for example a PE followed by a ZIP. A refinement names its parent in its chain.
Weak matches are tentative. A result includes the signature's offset and length, confirmation
status and refinement chain. Detect format produces a record and the highest-ranked ID.
The shared `bineye::detect::detect` entry point takes a byte source with a known available size
and completion flag. The result has a completion flag and a list of matches. Each match has
`id`, `title`, `family`, `strength`, `confirmation`, `chain`, `offset` and `length`. Offsets
are absolute byte offsets from the beginning of the value. ELF and Mach-O also give
`byteOrder`, and ELF gives `objectType` from the file header.
In a browser worker, `detectFormatsInMemory` in `src-shared/typescript/format/detection/wasm.ts`
calls the WebAssembly export `bm_detect_formats` with bytes already available in memory. On the
sheet, a window request with `format: true` returns the same result through either host.
JSON, YAML, CSV, plain text and raw keys have no signature rules. Parse them or use Detect encoding
for text.

Parse media and the archive Detect option use compatibility profiles so the readers keep their
existing format words and errors. ZIP's archive profile recognizes an end record that reaches
the end of the input and leaves the directory checks to the reader. The badge also checks that
the end record leads to a directory.

### Declare a reader

An op's `reads` entries in `op.json` are catalog IDs. Use a string for a reader that needs only
its ordinary defaults, or an object such as `{ "id": "zlib", "params": { "format": "zlib" } }`
for a reader that needs a different parameter value. The schema lists the catalog IDs and the
spec checks validate IDs, uniqueness, and presets against the resolved op parameters. The sheet
makes one action per reader, taking the first match it supports in detection order. It checks the
match itself first and then the chain from the nearest parent. The action adds a reader with those
presets and connects its bytes input to the source output.

### Add a format

1. Choose a stable ID and add a catalog entry. Cite the specification and section for its signature.
2. Add the fixed bytes or masks and their offsets or windows. For a refinement, name the parent and
   the distinguishing evidence.
3. Choose the strength. If structure distinguishes the format, add a bounded confirmation and
   declare its read budget.
4. Run `node scripts/bitsmixer/write-op-schema.mjs` to update the reader ID enum. Raise Detect
   format's op version when the catalog changes.
5. Add positive, truncated and ambiguous vectors as applicable. Run the cross-format corpus,
   native and WebAssembly engine tests, and the work-counter checks.

## Index of Coincidence, Chi Square and the score

Three analysis ops and the score the cracking ops rank by. All three are pure, and the ops that
rank candidates break ties by the lowest key or shift, so the same input and params always give the
same output.

### The text-likeness score

`core/text_score.h`, shared by XOR brute force and ROT brute force (Chi Square's letter statistic is
its first term): how much a byte string looks like English text, **lower being more text-like**.
Every byte counts, in three terms:

```
score = Σ over A..Z of (O − L·p)² / (L·p)          the letters' chi-squared
      + Σ over 3 classes of (C − n·q)² / (n·q)     the byte classes' chi-squared
      + 4 · B  +  K / 1024                         the costs
```

O is a letter's count (letters case-folded to A–Z), L the letters' total and p the letter's share of
all letters. The classes split all n bytes into letters of either case, spaces and every other byte;
C is a class's count and q its share of English text. B counts the bytes that are neither printable
ASCII (0x20 to 0x7E) nor tab, line feed or carriage return, and K the capitals.

The letter term alone can't rank a candidate with few letters: it is 0 for none, so a wrong key
byte that turns letters into punctuation would beat English. The class term is what makes that
cost: punctuation or digits in place of letters and spaces score far above English. The penalty, 4
points a byte, keeps control bytes dearer than punctuation.

| Class | Weight (per 100 words) | Reason |
| --- | --- | --- |
| Letters | 479 | A word is 4.79 letters on average (Peter Norvig, "English Letter Frequency Counts: Mayzner Revisited", 2013, over the Google Books corpus) |
| Space | 100 | One after each word |
| Other | 20 | About one byte every five words: punctuation, digits, line ends |

q is a weight over their sum, 599. The weights are rounded estimates of ordinary prose, not fitted
to the test texts: the oracle's matrix and ROT rows (below) hold with any one of them halved or
doubled, with two exceptions. Letters halved (239) sends ROT47's `attack at dawn` to shift 32.
Other doubled (40) does the same, and loses one byte of the 16-byte key over 418 bytes.

**Capitals: a tie-breaker, 1/1024 of a point each.** Case changes neither the letter term nor the
class term, so the score can't tell `attack at dawn` from `ATTACK AT DAWN` — and ROT47 holds that
twin 32 shifts away, where `attack at dawn` maps letters to letters only. A capital's cost decides
such a tie for lowercase. It must stay that small. Text in capitals has to beat its case-flipped
twin under XOR, whose spaces become NUL bytes at 4 points each. A whole point per capital outweighs
those wherever a column holds few spaces, and under ROT47 it hands text in capitals to its
lowercase twin (shift 79 for shift 47), whose only other difference is a few punctuation bytes
turned into letters. 1/1024 is far inside that range: the matrix and the ROT rows hold with the
cost 16 or 64 times higher too.

Most text's ROT47 twin is more than a case flip, so the capital's cost doesn't decide it. The twin
turns lowercase into capitals, but capitals into `!` to `:`, and those (punctuation and digits)
mostly into lowercase: a capital becomes punctuation and punctuation a letter (`Meet me at noon.`
and `-EET ME AT NOONl`). Those moves change the letter and class terms by more than any capital's
cost; on a short mixed-case sentence the twin can win (see the limits below).

The letter frequencies are Robert Lewand's, *Cryptological Mathematics* (Mathematical Association
of America, 2000), p. 36, as tabulated by Wikipedia's "Letter frequency" (from Pavel Mička's
table). They sum to 0.99999. The arithmetic is FMA-free by construction: the letter term's products
are each divided before they are added; the class term is `(T·C − n·w)² / (T·n·w)`, its difference
an exact integer, squared and divided once; the costs are one integer count of 1/1024ths (4,096 a
non-text byte, 1 a capital), divided once by 1024, which is exact. No double is ever `a * b + c`, so
every platform gives the same bits, and `scripts/bitsmixer/analysis-oracle.py` computes it the same
way in Python (each chi-squared also checked against exact rational arithmetic).

**What the score can't do.** It ranks by how English the letters, spaces and punctuation look, so
it may not put the right answer first:
- on very short inputs, a few letters, where letter counts say little;
- on texts with unusually flat letter counts — a pangram under ROT47 has rotations that look as
  English as it does;
- on key columns of fewer than about 25 bytes, where a wrong byte can fit a column better;
- on text in capitals where a key column holds only letters: case is then the only difference
  between the key byte and its case-flipped twin, and the column comes back in lowercase;
- on short mixed-case sentences under ROT47, which may come back as their capitals twin 32 shifts
  away (`Meet me at the station at noon.` as `-EET ME AT THE STATION AT NOONl`): the capital turned
  into punctuation and the punctuation turned into a letter barely move the class counts, and a
  sentence has too few letters to tell the two apart (another mostly-capitals rotation can win the
  same way). The oracle measures seven such sentences; each puts the right shift second in Results.

In those cases, look down the Results list (ROT's every shift, XOR's every one-byte key), where the
right answer is usually near the top, or give XOR brute force a fixed length.

### Index of Coincidence

`analyse.bytes.coincidence`: how often two bytes picked at random from the input are equal, the sum
over the counted symbols of nᵢ(nᵢ − 1) over n(n − 1), nᵢ a symbol's count and n the symbols' total.
Streaming: the counts are the only state. **Alphabet**: letters (A–Z, case-folded, every other byte
skipped — the classical index, about 0.066 for English and 0.038 for random letters) or all 256 byte
values (about 0.0039 for random bytes). Out: the index, a number. Fewer than two counted symbols:
refused, in words (`tooFewLetters`, `tooFewBytes`, each naming the count).

### Chi Square

`analyse.bytes.chi-square`: how far the input's counts sit from the counts a distribution expects,
the sum over the categories of (observed − expected) squared over expected. Streaming. **Against**:
English letters (case-folded, against the published frequencies above) or uniform bytes (each of the
256 values expected equally often). Out: the statistic, a number. Fewer than one counted symbol:
refused, in words (`noLetters`, `noBytes`).

## XOR and ROT brute force

The two cracking ops, each ranking by the score above. Each is a whole op in steps: the solve in
chunks, then the record and the best, then the whole input decrypted in chunks, so a cancel or a
slice lands between them. Both hold their sample and their outputs' previews over bytes of their
own (`ownBytes`); a preview is the candidate's first 64 bytes made valid UTF-8 the way
`record.h`'s `validUtf8` decoder reads it — every valid sequence kept, every other byte one U+FFFD.

### XOR brute force

`bits.logic.xor-bruteforce`: the cipher text's key, found column by column. Each key position is
solved on its own column — the byte value 0 to 255 giving the best text-likeness score over that
column, ties to the lowest value — scored from the column's byte histogram, so any length is one
pass over the sample and 256 scorings per column. The key found is collapsed to its shortest period
(a fixed length of 6 over the key ICE finds ICEICE and gives ICE). A one-byte key lists every key by
score; a crib keeps only the keys whose result contains it.

- **Key length:** Auto (default) or fixed 1–64. **Auto** measures the normalised Hamming distance
  between consecutive blocks — the classic method — averaged over every pair of blocks in the
  sample, for the lengths 1 to 40 **whose columns hold at least 25 bytes** (`sample ÷ length ≥ 25`;
  length 1 when none does). A length and its multiples all compare text with text, so their
  distances sit together near the lowest, and which of them is lowest is chance; a key with inner
  repeats (`Old key for xor!`, its 4-byte blocks alike) can bring a divisor close too. So the
  distance only names the candidates — every length within a fifth of the lowest (`5 · d ≤ 6 ·
  lowest`, in integers) — and the score decides: each candidate is solved and collapsed, its
  decryption of the sample scored, and the **smallest length scoring at most twice the lowest
  candidate score** wins. A wrong length's key decrypts to bytes that score many times the right
  one's. A multiple of the right length fits its narrower columns better the narrower they are:
  over 300 bytes the key `Mango` scores 44 at its own length, 32 at 15 and 16 at 20, so without the
  columns' floor Auto would pick a multiple. The floor keeps only lengths whose columns are wide
  enough to solve, and the matrix's 300- and 400-byte rows come back right with it. On text with
  many line ends and quotation marks the distances spread less, and every measured length can be a
  candidate; each costs one solve.
- **Crib** (optional text): only keys whose result contains it are kept.
- **Results:** how many keys to list for a one-byte key, 1–100, 10 by default.
- **Sample:** the bytes scored, the input's first 4 KiB by default, at most 1 MiB; the whole input is
  decrypted, the sample only scores.

Outputs: **Results** (a record: each candidate's key in hex, its score and a 64-byte preview of its
decryption), **Key** (bytes, the best key) and **Text** (bytes, the whole input XORed with the best
key). An empty input is refused (`empty`), and so is a crib no kept key's result contains
(`noCrib`). The steps: Auto's distances a length at a time, the solve 16 values of a column at a
time, a one-byte key's 256 scores, the crib one key at a time, then the record, then the text in
chunks.

**Recovery** (the oracle's matrix, asserted wherever each key column holds at least 25 bytes: the
planted key back exactly, and the text):
- two public-domain texts of different styles — the Declaration of Independence's paragraph and a
  dialogue from *Pride and Prejudice* — each once, twice and lengthened to 4 KiB, XORed with keys of
  1, 3, 7 and 16 bytes, fixed and Auto;
- text in capitals (300 bytes) with keys of 1, 3 and 7 bytes, fixed and Auto;
- the opening of the Gettysburg Address cut to 300 and 400 bytes, with keys of 2, 4, 5 and 10 bytes
  on Auto;
- a 26-byte sentence with a one-byte key on Auto.

Below the floor the cells are measured: over the 209-byte paragraph with the 16-byte key (13 bytes a
column), the fixed length loses one byte and Auto, which can't measure 16 there, returns a shorter
key.

### ROT brute force

`cipher.rot.bruteforce`: every shift of the alphabet tried and ranked by the score over the input's
first bytes, at most 1 MiB. **Alphabet**: ROT13's letters (shifts 1 to 25, case kept) or ROT47's
printable ASCII 33 to 126 (shifts 1 to 93, `33 + (b − 33 + shift) mod 94`), as Caesar's own
alphabets. Outputs: **Results** (a record: every shift, best first — the lowest score, ties to the
lowest shift — each its shift, its score and a 64-byte preview of its rotation), **Shift** (number,
the best) and **Text** (bytes, the whole input rotated by it). An empty input is accepted: every
shift scores 0, so shift 1 wins. Text in capitals comes back in capitals under both alphabets, and
the paragraph under both too (the oracle's ROT rows, asserted). Of short sentences under ROT47,
`attack at dawn` and `Hello, World! Meet me at noon.` come back at their own shift, asserted; other
short mixed-case sentences may come back as their capitals twin 32 shifts away, or another
mostly-capitals rotation, with the right shift second in Results (seven measured, such as
`Meet me at the station at noon.` and `Hello there`). What the score can't do (above) holds here
too: on a short sentence, a few letters or flat letter counts, look down the Results list.

## Distance

`analyse.bytes.distance`: how far apart the two inputs are, as a whole number. **Measure**:

- **Hamming, bits** — the differing bits of the inputs' XOR, each byte's popcount; **Hamming,
  bytes** — the differing byte positions. Both need inputs of equal length; different lengths are
  refused with words (`lengths`, naming both). The Hamming pass reads its inputs in chunks, so a
  cancel lands within a chunk.
- **Levenshtein** — the fewest single-character insertions, deletions and substitutions between the
  two, by the dynamic program's table row by row (two rows only), a block of rows of about 4 M cells
  a step, so a cancel or a slice lands between blocks. **Unit**: characters (each input
  decoded as UTF-8, invalid UTF-8 refused — `notUtf8`, naming the input) or bytes. Each input is at
  most 64 KiB, the cost being the product of the lengths; past it, refused (`tooLong`, naming both).

Out: **Distance**, a number.

## The graph

`graph.h`. A host builds a `Graph` through the C++ API; the tests load one from a JSON form
(`tests/graph_json.h`).

- **Op nodes** are stored as in `bitsmixer-nodes.md` 2.2: the op's id and `opVersion`, its
  parameters, `bypass`, and its own limits. An id the build doesn't know, or an `opVersion` newer
  than the build's, makes an **opaque** node (D7): kept as it is, giving no value
  (`engine.errors.opUnknown`, naming the node). The app sends a known op at this build's version,
  whatever the document says, so a document's newer op runs here as this build has it
  ([DOCUMENT.md](DOCUMENT.md), "Versioning"): only a host that passes a newer version on gets the
  opaque node.
- **Input nodes** hold a value the host gives (`InputValue`): bytes in memory, a local file read
  through the store, or any `ChunkSource`.
- **Converter chips** (1.2) are op nodes marked `chip`, with a wire on each side. They can't be
  bypassed.
- **Wires** go from an output port to an input port or to a parameter that has a `port`. A wired
  parameter wins over its value.
- **Refused, on load and on every edit** (`engine.errors.graph*`, `bypass*`), with the graph left as it
  was:
  - a wire that closes a cycle;
  - an unknown node or port, or a second wire into a port;
  - bypass on a chip;
  - on an edit that makes the wire, port types that differ (the UI inserts the chips, so the engine
    never converts); a list ("Lists" above) into a port that takes its item type is no difference:
    the node runs per item; a wire that would give a list or a record per item is refused, with
    every node after it checked;
  - the `setBypass` edit turning bypass on for an op whose input and output don't pair (below).
    A graph that comes bypassing such an op (a document's, from a hand edit or a later spec)
    isn't refused: it loads, and the node fails when asked.
- **Port constraints** (1.4) aren't load errors. The evaluator checks them before running when the
  size is known: an input, or an output whose spec gives its size up front (`outputSize` exact). It
  checks them at run time otherwise.
- **Types that don't hold in a loaded graph** (a document made elsewhere, a bypassed node whose
  single value goes into Join) aren't refused: the node such a wire goes into gives no value, its
  status `error` with the type error, and what reads it fails with that; the others run. A definition
  (below) is still refused for them, and its instances alone fail. Graph scenario
  `graphs/single-at-list.json`.
- **A list wire whose types don't hold isn't sent** (a list into Split, which would give a list of
  lists; texts into Reduce): the page can't make it, but a document made elsewhere has it, and the
  engine would refuse the edit that brings it. Its reader has `refused`, the engine error by its name
  with its values, and fails with that; nothing goes into it (`projectGraph`,
  `graphs/refused-by-host.json`).
- **An op whose needed input has no wire gives no value** (`inputMissing`, naming the input), as one
  whose wire brings none, and never runs: a streaming op would give an empty value
  (`graphs/unwired-input.json`).
- **Edits** (`Edit`): set or reset a parameter, connect or disconnect a wire, add or remove a node,
  toggle bypass, set a node's limits, set an input's value, set or clear its repeat (`setRepeat`);
  add, replace or drop a chain's definition, and give an instance another (`setChain`,
  `dropChain`, `setNodeChain`, "Chains" below). Several can be given as one
  (`{ "cmd": "edit", "edits": [ … ] }`): they're applied in order to one copy of the graph, which is
  then checked, expanded and run once, as one new generation. A node a wire goes to and a free port
  are asked for as each edit is applied; loops, types, and an instance's repeat and bypass only at
  the end, so the graph may be wrong between two of them. A refusal of any leaves the graph as it
  was. Graph scenarios `graphs/edits.json` and `graphs/edits-kept-instances.json`.
- **Edits take what a load of the same graph takes, with three differences:** `setRepeat` and
  `setBypass` refuse to turn on what the node can't do, where a node loaded or added with it is kept
  and fails when asked; `setChain` refuses a bad definition, which a load keeps as one that gives no
  value; and an edit that makes a wire is refused when a type doesn't hold at it or after it, where a
  load keeps the wire. An edit that makes none (a wire or node taken out, a parameter, bypass) isn't
  refused for the types it leaves after it: as in a load, the node there fails with
  `graphTypeMismatch`.
- **Chains** (below): the graph holds definitions by name and `chain` nodes that use them, checked
  at their interface as an op at its ports; the evaluator runs the graph expanded.
- **The wires are indexed** by their target port and by their source and target nodes, built when
  first asked for and kept as wires are connected, and a new wire forgets only the types of its
  target and what's after it: a graph of 10,000 nodes in long runs of ops is read in about 100 ms
  (31 s before, with every wire looked up by a scan and every type worked out again).
- **Repeat** (below): a repeating chip is refused (`repeatChip`), and so is `setRepeat` on
  an op that can't repeat (`repeatNoPair`); a graph that comes repeating such an op loads, and the
  node fails when asked, as bypass's.

## The evaluator

`evaluator.h`. Pull-based and lazy (`bitsmixer.md` 14.2 to 14.4): nothing runs until a request asks
for it, and then only what the request needs.

### Requests

A request names a node's output port and a byte window ("the first 64 KiB", "1 MiB at 1 GiB"),
with a priority, and gets a `Ticket`: the window, or an error, or *cancelled* or *stale*.

- **Previews are prefixes.** A request's demand reaches upstream as a number of bytes: a node asks
  its input for one more chunk when it has used what it has. A preview after a 2 GiB run of ops
  reads its first chunk or two.
- **A seekable op computes a window alone** when its inputs are finished: a whole op (Reverse) reads
  its window straight from its input; a streaming one (AES-CBC) starts at its seek point. A
  streaming op seeks only when the window starts past what a prefix run would reach soon (four
  chunks). A window computed this way isn't a value, so it isn't cached. A whole op that declines
  the window (`readWindow` false) has its ticket joined to a run of the value, and the
  value's later windows don't seek (`declinedSeeks`).
  A successful seek whose output size is exact includes that full size in the window reply, when
  the size is what a run would give: the op can't fail on its input (`failsOnInput` false, so
  nothing past the window can fail it, as a stored ZIP entry's CRC-32 does), and the size is within
  the node's output limit (over it, a run ends at the limit). A window that is all of the value,
  from an op that can fail, isn't computed alone: its ticket joins a run, which costs no more and
  gives the size, or the failure (graph scenario `seek-size`). Otherwise the window has no size, and
  the page shows "≥ N B so far": a preview of a longer value. An instance's output reports done from
  such a seek for its expanded value key while nothing ran the value: a run's own state (cancelled,
  an error, cut) is what the instance says. The evaluator keeps this fact while the key is live. The window itself is
  still computed without materializing the full output. A window that ends past the node's output
  limit is one no run gives: a whole op's (or a holding op's) seek fails on the limit
  (`limitOutput`), and that failure is kept as the value's failed run, so the node's state and its
  later requests say it with no run; a streaming op's window comes from its run, which keeps its
  prefix, cut. The limit is tested on the window's real end: a whole op's offset clamped to the
  value's size, plus the bytes given. A window asked past the value's end (a Hex view still
  scrolled there after its input shrank) is an empty window, not a failure, when the value is
  within its limit; a streaming op's empty window is never a failure, the seek not learning the
  value's size, unless the op holds its output (a held run fails at the limit rather than cutting,
  so its window is tested as a whole op's). A whole op over its limit asked past the value's end
  still fails: its clamped offset is past the budget (graph scenarios `chain-seek-size`, `chain-seek-bad-crc`, `chain-seek-cancel`,
  `chain-seek-limit`, `chain-seek-past-limit`).
- **Priorities:** the most urgent ready job runs first, and a job waiting on another lends it its
  priority. A visible monitor's request outranks one off screen.
- **Pins:** a request with `pin` keeps its window's chunks in memory while its ticket lives, and
  holds the value in the cache. Everything else spills under pressure.
- **A host's listener** (`setListener`) is called whenever a ticket's outcome may have
  changed, so a host that answers tickets asynchronously (the desktop's engine process) needs no
  thread per ticket. It's called under the evaluator's lock and may only signal.

- **An op's outputs come from one run** (the first op with two: Query's matches and
  count). Every output of a node is registered as the job starts, and a request on any of them
  joins that run; before, a new job returned its first output's run whatever port was asked, so a
  request for `count` got the matches' bytes.

### Fused runs, and the fusion policy

Consecutive streaming nodes run as one job, a *fused run*: each node's output goes straight into
the next node, and is teed into the cache too, under its own key. Measured: fused, a run's
intermediate values don't make a round trip through the spill (9.6 GB of re-reads became 2 MB), and
the first run was 17–25 % faster.

**The policy.** A node joins the run of the node it feeds when it's a streaming op, not bypassed,
not run or cached already, and not a value a request names. The run is cut:

- **before and after a whole-buffer op:** it needs its whole input, and its output starts only when
  it ends;
- **at a node with several readers:** its output is shared, so it's made once, in a run of its own,
  and each reader reads it as it grows. The readers are the value's: those of every node with the same
  key, and those behind a bypassed node or chain;
- **where a request names a value:** that value must exist on its own, to be windowed and pinned.

**A job never waits for a value within a fused run** (`mayWaitFor`), only for one that a run ends with. A
fused run needs its side inputs before it starts, and its inner values come only while it runs: with the
same value as its data and as its key (an XOR of a text with itself), or needed again by a Repeat that
plans its next pass, each would wait for the other for ever. The job makes such a value itself. What a
job waits for is then always something its own values are made from, so no circle can form. A request may
read any run: nothing waits for it (`graphs/value-needed-twice.json`).

**Early cutoff, and where it's lost.** Every node is keyed by its recipe (the cache's key, below),
which is known before anything runs. A node whose inputs are all *finished* when its run starts is
also looked up by its inputs' *contents*: if an edit upstream gave the same bytes as before, the
node is a hit and doesn't run. That happens wherever a run starts on finished inputs: always before
a whole op, and at a cut whose upstream finished first. Inside a fused run it can't happen, since
the nodes run together; that's what fusion gives up, and why the run is cut where a value is shared
or named. Finished values are stored under both keys, and so is what a node run per item says of its
items (graph scenario `per-item-found-by-content`).

A value often reads its source instead of holding a copy (a record's text, a slice of an entry). When
a host lets go of a file but goes on (`docClose` with `keep`, the command line's released files), such
a value stays in the cache with nothing to read, and a document with the same bytes would find it by
its inputs' contents. So a value is a hit only while every source it reads is open (`ChunkSource::open`):
else it's made again.

A run can still be reading when its host lets go of the file. That read fails with `ioError`, but it says
nothing about the value (`SourceReadError::closed`): the requests that wait get the error, and the next
request runs again, where a damaged file's error is kept and not read again. An input that may be absent
isn't absent for it either. Nor is any failure of a cancelled run kept; a run that waits on it plans it
again.

### Generations, cancel, states and progress

- **Every edit makes a new generation**, and so do several given as one. The keys are worked out
  again; work whose key isn't in the new graph is stale, and is cancelled by its token (requests on
  it end as *stale*). Work whose key is still there goes on: an edit downstream doesn't stop the run
  upstream. A fused run whose last nodes changed keeps its first ones.
- **Cancel:** a ticket's `cancel()` cancels the work no other request needs. Ops check the token
  once per chunk, so a cancel lands within a chunk (14.5.2: under 50 ms).
- **A paused prefix stays.** A run paused at its prefix (*partial*: what was asked for is made,
  nothing runs) isn't cancelled when the tickets that asked for it go; only an edit that takes its
  key out of the graph ends it. The next window of the value goes on from where it stopped. A host
  that drops each ticket once it has answered (the desktop's engine process, HOST.md) otherwise
  made every later window compute the prefix again from its start (4.7 ms per 64 KiB
  window at the start of a 2 GiB run of ops, 280 ms per 4 windows inside its first 64 MiB, and now
  0.5 ms and 1.1 ms). So is a run about to pause: its slice publishes the prefix (which answers
  the ticket) under the lock, and the job is taken in as paused only after the slice returns, under
  the lock again. A ticket dropped between the two (the session drops it from another thread as it
  completes) found a job still running and cancelled it, and the next window ran the prefix again
  (seen under ThreadSanitizer's timing). A running fused job whose open runs have
  all published what they were asked for, none held, and at least one asked for something, is kept
  as a paused one is. Only that one: a job planned but never asked (an upstream job of a fan-out, a
  side input before its consumer's first slice) goes with the ticket, as any job nothing needs
  does. The graph unit tests force the order with the evaluator's hooks, and drop
  a fan-out's ticket before anything ran.
- **Work given up is planned again.** A run its job gave up (cancelled, or before a fused run's
  failure) is left unfinished, and nothing will finish it. A request never joins a run whose job is
  already cancelled: a new job makes the value. A job that reads a run given up plans it again (in
  progress, from the cache, or a new job) before it waits on it. A job waiting on all of a run stays
  its waiter while the slice that began the wait ends (the concurrency suite hung on
  the first of these).
- **States** (`NodeStatus`, for 4.4 and 4.5): *running*, *waiting* (on another node, named), *partial*
  (a prefix done, paused until more is asked for), *done*, *cut* (at a limit, below), *error* (with
  its key, its values and the node it came from), *cancelled*, *stale* (it had a value, its inputs
  changed, and nothing asked for it again yet), *bypassed*, *opaque*, *idle*.
- **Progress:** per node, the bytes of its input done, of the total (the input's size when it's
  known, else a bound from the specs; 0 when there's none). A whole op reports its own `Progress`.

### Executors

The evaluator cuts its work into **slices**: one job, up to N chunks, then back to the scheduler, so a
more urgent request or a cancel is taken up within a slice. Who calls the slices:

- **`ThreadPoolExecutor`** (native): worker threads that run slices while there are any. Each
  thread first calls the host's thread-start hook (`setThreadStartHook`): the desktop's engine
  process gives each one an alternate signal stack there (HOST.md), and the library stays free of
  signal code;
- **`SlicedExecutor`** (WebAssembly without threads, `bitsmixer.md` 14.5.3): nothing runs until the
  host calls `pump(chunks)` from its event loop; it runs slices up to that many chunks and returns.
  The tests run every graph scenario on both, natively, and on the sliced one again with pieces of
  4 KiB + 17 bytes (below), natively and in WebAssembly: each must give the same results.

### Slices

**The rule: a slice is short, about 10 ms at most at 1 MiB chunks**. On the web one
thread does everything, so a window request or a cancel gets in only between slices (WEB.md).

- **A slice's budget is in bytes:** its chunks at the executor's piece size (`pieceBytes`: a whole
  chunk natively, 256 KiB in the web worker, with one chunk a slice). AES-CBC runs at about
  70 MB/s in WebAssembly, so a whole chunk through it alone was 10–15 ms, and a chunk through a
  fused run up to 73 ms.
- **A whole op runs in steps** (`WholeOp::step`), each of about the slice's bytes. As one slice,
  Reverse of 1.5 GiB would take 1.5 s.
- **A long call that can't be cut is announced**: the step before it calls
  `Progress::announceLong` and returns false, and `pump` gives `kLongSliceNext` in place of the
  chunks used. The web worker then sends the status before it goes on, since nothing leaves its one
  thread during the call. SLH-DSA sign does this for its s sets. Inside a node that repeats or runs
  per item, and inside a chain run as a group, it isn't passed on.
- **A fused run counts every stage's bytes.** What a stage seals waits in the next stage's inbox,
  in order; a slice pushes queued input first, the last stage first, and the head takes new input
  only when nothing is queued. A preview's flush and the run's end go one stage at a time, each
  after the stages before it have taken their input, so neither runs past the budget. The output's
  chunks are cut where they were before: a flush comes where a whole piece of the head's input ends.
- **The head's input chunk is held** between the slices of a job that runs: an input's chunk is
  dropped once nothing pins it, and four pieces of 256 KiB would read it four times (on the web,
  each a `FileReaderSync` read of 1 MiB).
- **A run is paused only when it's settled:** a begun fused run whose prefix is asked for flushes
  it out before it pauses.

Measured in the web worker (2 GiB through Base64 decode → AES-CBC decrypt → Reverse, about 23,300
slices): the longest slice 4–9 ms with an OPFS input in Chrome, Firefox, Safari and VS Code (but
one VS Code run of six had four of 58–506 ms, WEB.md), and with a disk `File` in Chrome 99 %
within 6 ms and the longest 15–20 ms, or 31–45 ms in 3 runs of 9 (`File` reads and the worker's
garbage collection). Natively the slices are as before: 4 chunks, now counted at every stage.

- **A push bounded by its output**: a streaming op whose output can be far larger than
  its input (a decompressor) implements `pushSome(ctx, piece, room)`: it stops once it has written
  about `room` bytes and returns how much of the piece it took; `owes()` says it has output for
  input it already took. The evaluator keeps what it didn't take as the stage's `rest`, and a
  slice does a stage's owed work first (its owed output, then its rest), the last stage first,
  before queued input and before the head's next piece; what a stage wrote counts against the
  slice's budget as what it read does. A run's end, and a cut's stages after it, take everything
  at once (no room). Every other op keeps `push`, which the default `pushSome` calls whole. The
  rest's first chunk stays pinned between the slices (`restPin`), as the head's input chunk does:
  a small compressed input is one short chunk, read back from the spill every slice otherwise.

## The cache and its key

`cache.h`. Finished values, by key, in the value pool: one budget with the store. Their chunks sit
in the store's LRU and spill under pressure; whole values are dropped, least recently used first,
when the spill reaches its cap. A pinned window's chunks stay in memory.

**It keeps 16,384 values at most** (`kValuesKept`), the least recently used dropped first, but never
one of the current graph's or a held one. The budget doesn't bound short values: it counts 32 bytes
for a digest, which takes about 8 KiB of the web worker's 512 MB (its chunk's page, the gap beside
it, its keys), in memory or in the spill. So 16,384 of them take up to 128 MB. What the engine keeps
beside the values (a Repeat's and a list's facts, counts, cuts, texts' checks) goes with the last
value of its run (`sweepFacts`). `evaluator/repeat-typed` types above a Repeat and counts both.

**The key** of an op node's output is BLAKE3 of:

- the op's id and `version` (what it counts is below);
- the versions of the format descriptions its `op.json` names (`formats`, "Format descriptions");
- its parameters, normalised: defaults filled in, enums as their value ids, parameters hidden by
  `visibleWhen` dropped, so two nodes that do the same thing share a key;
- its inputs' keys, by port. **A wired parameter's key is its input's key**, never its value;
- the chunk hash's algorithm id (14.5.2);
- the node's effective output limits: its output budget and its time (below);
- the types of its inputs and outputs, the inputs that give one item a run, in their order, and the
  parameters that take a list whole (`RunTypes`). An input's key is of its bytes, which can be a text
  in one place and bytes in another (`graphs/same-bytes-as-text.json`);
- the output port.

An input's key is its own: the structural key of bytes in memory (their content), or, for a file,
its path, size and the host's change stamp. Hashing a 2 GB file before its first preview would miss
the targets. **A bypassed node's key is its input's**, so the cache downstream hits. Keys never leave
the engine.

What holds, and the scenarios count it (runs and hits, never timings): an edit reruns only the nodes
whose key changed; identical work in two branches runs once (the second node shares the first's
run, or hits its value); an undo is a hit.

**A shared run's failure is each node's own.** The run was planned for one of the nodes with its key,
which may even have left the graph since, or have given its id to another node. So a failure keeps
the key of the value that failed first, and whoever says it (`status`, a ticket) names the nearest
node upstream of itself with that key, the inner path of a chain included (graph scenario
`failure-names`). An error's values are the run's, the same for all.

**A version counts releases**, an op's and a description's ("How to add an op", "Versions"), so two
development builds can give different results under the same version, and the same key. Results are
therefore never kept longer than the running engine: the pool and its spill file end with it. If
they are ever saved to disk or shared between engines, the key must also hold the engine's build
stamp (`bm-engine-worker.stamp.json`'s `sources`; UI.md, "The build").

## Bypass and limits

**Bypass** (`bitsmixer-nodes.md` 2.10): a bypassed node's output is its main input's value, with no
copy and no run. The pair is the spec's `passThrough`, or, without one, the op's one input and one
output when they have the same type (an `internal` output isn't counted); the node's other outputs give no value
(`engine.errors.bypassNoValue`). Bypass on a chip is refused, on load and on every edit; so is
`setBypass` on for an op with no pair.

**A graph bypassing an op with no pair** loads: the node gives no value, its status is
`error` with `engine.errors.bypassNoPair` (`{ node, op }`, naming the node), and the nodes after
it fail with its error, as after an opaque node. `setBypass` off is the way out. Graph vector:
`graphs/load-bypass-no-pair.json`.

**The declared pairs** (`passThrough`), the ops with more than one input or output that pass one
on:

| Op | Pair | The other ports |
| --- | --- | --- |
| Concat (`bytes.join.concat`) | `a → out` | `b` isn't read |
| Query (`record.path.query`) | `in → out`: the whole record goes on | `count` gives no value (`graphs/query-bypass.json`) |

Every other op is inferred (one input and one output of one type) or has no pair; `op-spec.test.ts`
lists each, so a new op's pair is always known (UI.md, "Bypass").

**Limits** (2.7): a node's effective limits are its spec's defaults with the node's own overrides
applied, each raised, lowered or set to "no limit": the output budget (absolute and as a ratio to the
input), `maxInput`, and the run's time. The memory budget isn't a node's limit: it's the engine's own
setting (`StoreConfig`). Approving raised limits in a foreign document is the host's and the UI's
job; the engine applies what it's given.

- **A limit that's hit** ends the run with `LimitError`. Where the op's output is a prefix (a
  streaming op, at its output budget or its time), the prefix is kept and the value is marked *cut*,
  with the limit's name and value; the nodes after it in a fused run end on it. A whole op's output
  isn't a prefix, so there it's an error.
- **The output limits are in the key**, because a value cut at a limit is another value than the whole
  one, and so is everything computed from it. Raising a limit reruns the node; lowering it back is a
  hit. A cut at the time limit depends on the machine, so it isn't cached: it's kept only while its
  node's key is in the graph.
- `maxInput` only refuses a value, never changes one, so it isn't in the key: a node's errors are
  forgotten when its limits change.
- In a fused run, an output budget as a ratio uses its input's size bound (from the specs) while the
  input is still being made. A fused run has one time limit: the smallest of its nodes'.

## Repeat

**A node's mode** (`bitsmixer-nodes.md` 2.7), like bypass: its op runs again on its own
output. Its parameters and wires stay as they are. 2.7's inner chain waits for groups (2.6); a
group node will get the same mode.

```json
"repeat": { "until": "fails", "max": 64, "text": false, "pass": "last" }
```

In the graph form on an op node, and as the edit `{ "setRepeat": { node, repeat } }` (`null` turns
it off). Each field is optional, with the defaults shown (`session/graph_form.h`); `maxSize` (fix
1), the size limit in bytes, too: absent, the default below. `maxSize` is in the node's key and the
passes' memo.

**Which ops:** the ones with a bypass pair that are pure (`OpSpec::repeatPair`). **`until: fails`
needs an op some inputs fail**: every op's spec says so in `failsOnInput` (`true`
for the decoders, Parse JSON, the pins, Unpad, AES-CBC decrypt, Decode and Encode text;
`false` for the encoders, XOR, Reverse, Slice, the ciphers that accept any bytes, Format JSON), and
`failsWith` names the parameter that decides which inputs fail, where one does (Base64 decode's
Strict). An encoder never fails, so *until it fails* ran it to its pass limit: `setRepeat` asking
it of an op with `failsOnInput: false` is refused (`repeatNeverFails`), and a graph that comes
with it loads, the node failing with that error. The specs' test lists the repeatable ops that
fail. The pair's output
feeds the pair's input on the next pass; the other inputs and the parameters are the same on every
pass. **Bypass wins:** a bypassed node doesn't repeat.

**The stop rules**, looked at after each pass in this order:
1. **A failure.** Under `fails` (the default), a pass after the first that gives an error ends the
   run on the pass before: the last good pass. Pass 1 failing is the node's error, as without
   repeat; so is any pass failing under `same` or `count`, and any pass whose bytes couldn't be
   read (`ioError`): that isn't the op refusing its input.
2. **The text rule** (`text`, on a bytes or text pair): a pass whose output isn't readable text (valid
   UTF-8 with no control characters but tab, LF and CR; no overlongs or surrogates) ends the run on
   the pass before. Pass 1 is kept whatever it is. Plain words like "test" are valid Base64, so a
   lenient decode over-decodes without it.
3. **`same`:** a pass whose output equals its input, byte for byte, ends the run on the pass before
   (pass 1 when it's the first).
4. **`count`:** exactly `max` passes.
5. **The pass limit:** reaching `max` under `fails` or `same` is 2.7's limit: the last pass is kept,
   marked cut (`{ limit: "passes", value: "<max>" }`), so the page offers *Run with 10×*.
5a. **The size limit** (2.7's output budget for iteration): a pass after the first whose
   output passes the limit isn't kept; the node gives the pass before, cut at `{ limit: "passSize",
value: "<bytes>" }`. The limit is the mode's `maxSize`, or by default the larger of 64 MiB and 4
   times pass 1's input. It's checked as the pass is made: the repeat's job waits on the pass's
   output chunk by chunk and cancels the pass as soon as it's over, so a streaming op stops within a
   chunk (and a slice) of the limit. A whole op's output comes only at its end, so the worst case
   there is that pass whole, bounded by the op's own output budget. Pass 1 is the op's own run,
   under its own budget. Measured on the user's case (Base64 encode of 12 bytes, which ran its 64
   passes up to 1.4 GiB and held about 5.45 GiB of passes in the cache, past the memory budget):
   it stops before pass 54 (78.6 MiB) and keeps pass 53 (58.9 MiB), in 1.25 s in the web worker;
   the passes held come to 236 MiB, and the store's peak was 344 MiB. They're values like any
   other, under the cache's budget.
6. **The time limit:** the node's `time` limit, if it has one, over all its passes: the last pass is
   kept, cut at `time`.

**`pass`** is the pass the node gives: `last`, or a number. A number past the last gives the last,
with `past` in the facts.

**The keys.**
- **Each pass is its own run, cached by its own key:** the op's key with the pass before's output key
  in the pair's input. Pass 1's key is the node's key without repeat, so a node that stops repeating
  is a hit. The early cutoff holds too: a pass whose input has the bytes of an earlier run is a hit
  by content (Reverse's third pass, ROT13's from the third on).
- **The node's value** is keyed by its recipe: pass 1's key with `until`, `max`, `text` and `pass`, and a
  chain's pair, which chains with the same first pass can differ in (`graphs/chain-repeat-pairs.json`).
  Downstream keys follow it, so changing the pass given reruns what's after the node, never the
  passes.
- **Stepping back:** a run's facts are kept by its passes' recipe (pass 1's key with the stop rules,
  not `pass`). Another `pass` then computes that pass's key through the recipes of the passes
  before it, no values read, and takes its value from the cache: one hit. When the value is gone,
  the passes run again up to it, from the nearest pass before it that the cache holds, and the facts
  are the first run's. The first look into the middle runs the passes from the 1,024th on, and the
  pass after the one given last is one run. A probe of a pass (`passAgain`) goes the same way.
- **What's kept of the passes** doesn't grow with their number: the first 1,024 and the latest
  1,024 (`kPassesKept`) stay in the cache with their counts, the ones between are forgotten as the
  passes go on (`forgetPass`), but for one whose value another node gives too. A pass of 32 bytes
  takes about 8 KiB of the web worker's memory (its chunk's page, the gap beside it, 600 bytes of
  keys and counts), so 64,000 of them would fill its 512 MB. 200,000 passes of SHA-2 end with 22 MB
  there, and with 23 MB in the engine's native test program (`evaluator/repeat-many`). Each edit
  above the node leaves such a run in the cache, which bounds them together ("The cache and its
  key").
- A change upstream (an input, a parameter, a wire) changes pass 1's key: the passes run again from
  pass 1.

**The job:** a repeating node's job runs one pass after another. Each pass is a job of its own (a
a one-stage job for a streaming op, a whole job otherwise), never fused: the stop rules need the
pass's whole value. A pass found in the cache is looked at at once; one being made is waited on. The
passes of a node whose value is still in the graph live with it: an edit elsewhere doesn't stop them;
an edit that changes the node's key (its mode, its pass, upstream) cancels them by their tokens.
When another node still makes the value, the passes go on, planned by that one from then on (`rehome`).
Seeking into a repeating node's value and fusing it into a run are off: its value is whole.

**The facts** (`NodeStatus::repeat`, `Session::repeatToJson`), in the status and in each request's
completion (the page reads them from its strip's request: a fast run sends no status event):

```json
"repeat": { "passes": 4, "last": 3, "output": 3, "stop": "fails",
            "error": { "key": "encode.base64.decode.errors.invalidCharacter", "values": { ... } },
            "list": [ { "size": 140, "head": "5a586c4b…" }, ... ] }
```

`passes` is the passes run (while it runs, the pass under way), `last` the last that counts,
`output` the pass given, `stop` why it ended (`fails`, `text`, `same`, `count`, `max`, `time`, or
`error`: a pass failing under `same` or `count`), `error` the failing pass's, `list` each pass's size
and first 16 bytes (the first 256 passes). While it runs the node's state is `running` (or `waiting`
on what pass 1 reads) with that pass's progress.

**A graph repeating an op that can't** loads: the node gives no value, its status is `error` with
`engine.errors.repeatNoPair` (`{ node, op }`), and the nodes after it fail with its error.
`setRepeat` with `null` is the way out. Graph vector: `graphs/load-repeat-no-pair.json`.

**The vectors** (made, expected values from `scripts/bitsmixer/repeat-oracle.py`, which writes and
checks the scenario files):
- `graphs/repeat-limits.json`: `until: fails` on Base64 encode loaded (the node's
  `repeatNeverFails`) and asked by an edit (refused); N times 2; the size limit at 1,000 bytes
  (the last pass under it, cut) and raised ten times;
- `graphs/repeat-base64.json`: Base64 decode until it fails over 1, 3 and 5 layers of Python's
  `base64.b64encode` of a sentence, Strict on and off; with Strict off the sentence over-decodes, and
  the text rule stops it; `pass` 3 of 5 and the last again, each one hit; a pass past the last;
  pass 1 failing;
- `graphs/repeat-modes.json`: `same` on URL decode (a fixpoint), `count` on Reverse, the pass limit
  on ROT13 and raising it, bypass over repeat, repeat off (a hit);
- `graphs/repeat-cancel.json`: a cancel during the passes, then fewer passes;
- `graphs/repeat-list-beside.json`: a single main input with a list on another port, for an op, a
  chain, and either inside a chain run per item (worked out by hand);
- the evaluator's own test: an edit elsewhere leaves the passes going, an edit of the mode cancels
  them, and the status says the pass under way.

The fuzz target `repeat` (`tests/fuzz_repeat.cpp`) picks an op with a bytes or text pair, its
parameters, the mode and an input, runs the node on the sliced executor, gives another pass and runs
it again, and checks the facts hold together. The node has the engine's 1 s time limit, as an op's
target: up to 12 passes of an op slow by design at its defaults (PBKDF2's 600,000
iterations), twice, went past libFuzzer's `-timeout`.

## Chains

`chain.h`, `chain.cpp`. A
**chain** is an op made from a sheet: a definition with *Chain input* and *Chain output* nodes. The
engine runs every origin's chain the same way (built in, library, this document): it gets the
definition the document embeds, through the graph form. An instance on single values that doesn't
repeat is **inlined** (below); one that runs **per item** (a list into a single-value Chain input or
a wired promoted parameter) or **repeats** is a **group node** run by a group job (`group.h`,
`group.cpp`); a **bypassed** one passes its pair's input on.

### In the graph form

```jsonc
{ "chains": { "sha256:…": {
    "id": "ch-3f…",
    "nodes": { "i1": { "type": "chainInput", "port": "i1", "valueType": "text",
                       "default": { "text": "", "valueType": "text" } },
               "n2": { "type": "op", "op": "encode.base64.decode", "params": { … } } },
    "wires": [ { "from": "i1.out", "to": "n2.in" } ],
    "outputs": [ { "port": "o1", "from": "n2.out", "valueType": "bytes" } ],
    "params": [ { "id": "p1", "targets": [ "n2.alphabet" ] } ],
    "pair": { "from": "i1", "to": "o1" } } },
  "nodes": { "n5": { "type": "chain", "chain": "sha256:…", "params": { "p1": "url" },
                     "bypass": false, "repeat": null, "limits": {} } },
  "wires": [ { "from": "src.out", "to": "n5.i1" }, { "from": "n5.o1", "to": "hex.in" } ] }
```

- **`chains`**: definitions by name. The name is the page's hash, an opaque name here: the engine
  never computes or checks it (spec 2.1). `id` is the chain's own id (`ch-…`, or a built-in
  chain's), optional; without it the name stands for it. Cycles are by id (below).
- **A definition's nodes** are a sheet's (ops, inputs, chips on its wires, other chains' instances)
  and `chainInput` nodes: one per input port, with `port`, its type (`bytes`, `text`, `number`,
  `bool`, `record`, `list<T>`). A scalar `default` is an input value with its own `valueType`
  matching the boundary port. A list default uses `defaultFrom: "node.port"` and reads a hidden
  `list.make.lines` op fed by a constant text input. An outer wire takes precedence over either
  default. A record can only be wired. `outputs` give each port's type and an optional inner
  source. An unwired output omits `from` and gives no value: what reads it fails (`noValue`, below).
  `params` are the promoted parameters, each with its targets (`node.param`). `pair` is Bypass's and
  Repeat's, given or inferred (one input and one output of the same type).
- **An instance**: `type: chain`, its definition's name, its promoted values in `params` (by the
  promoted id), and the frame's `bypass`, `repeat` and `limits`. Its wires name its ports
  (`n5.i1`, `n5.o1`), and a wire into a wirable promoted parameter names its id (`n5.p1`).
- **`noValue`**, of an op or an instance: the ports and parameters a wire comes into whose source
  gives no value and isn't in the graph (a file that isn't there, a newer BinEye's node, a bypassed
  node's other output). An op fails with `inputMissing` naming the first, and never runs with the
  parameter typed on it. An `absentWhenFailed` input has its own rule. An instance takes neither its
  Chain input's default nor its promoted value there, and what is asked for decides: only the outputs
  made from that port fail, with the inner op that read it, inlined or run per item or per pass.
  Run per item without any of its lists, it has no items and none of its outputs a value. A list that
  isn't in the graph also changes the types after it: the page sends only the wires whose types hold
  without it (`projectGraph`). In a run per item or per pass the types are those of the lists that
  come too: what a missing list made a single value counts as nothing where only a list goes
  (`Compiler::emptyInput`, `lostList`), and the outputs that don't read it give theirs
  (`graphs/chain-lost-list.json`). The same goes for a wire from an op that never has a value because
  something before it, however far, has nothing in an input it needs or is refused (`neverComes`,
  `graphs/chain-unwired-upstream.json`, `graphs/chain-refused-beside.json`); the outputs that read it name that op as their error's node
  (`withReasons`). A source that fails as it runs fails the whole job.
- **Node ids have no `/`**: an inner node's id is a path (below). The form refuses one with words,
  as a definition without `nodes`, a type it doesn't know, a target that isn't `node.param`.
  An unreadable or invalid definition in a load gives its instances a reason and leaves the
  rest of the sheet available.
- **Edits**: `{ "setChain": { hash, chain } }` adds a definition or replaces one;
  `{ "dropChain": "<hash>" }`; `{ "setNodeChain": { node, chain, wires } }`, an instance's new
  version with the wires it keeps (its other wires go, and its promoted values the new version
  doesn't have).

### Checks

- **At the interface**, as an op's ports are: an instance's port types are its definition's. A
  Chain input takes its type, and what a port of that type takes as it is (text into bytes); a list
  exactly. A wire that doesn't fit is refused (`graphTypeMismatch`), as an unknown port
  (`graphUnknownPort`). A wired promoted parameter takes what its targets' ports take.
- **A definition** (`Graph::checkChain`, on load and at `setChain`): its nodes and wires as a graph
  of their own, each Chain input giving its declared type, a nested instance checked at its
  interface; its outputs' sources and types; its promoted parameters' targets (an inner op's
  parameter, of one type for all, not wired inside: `graphPortTaken`); its pair. Replacing a
  definition checks again the definitions that use it and the instances' wires. One that a load
  refused keeps what was written (`ChainDef::written`), and is judged by it again whenever a
  definition is set or dropped (graph scenarios `chain-judged-again` and `chain-judged-dropped`).
- **Refused where the user makes them** (`setRepeat`, `setBypass`, each for what it turns on; an
  added instance is kept): Repeat on an instance whose definition has no
  pair (`chainRepeat`), Bypass the same (`chainBypass`), and Repeat *until it fails* on a chain
  with no op inside, at any depth, that fails on its input (`repeatNeverFails`,
  `chainFailsOnInput`). A list into a single-value Chain input runs the chain per item, an output that
  would give a list or a record per item left out; one with no other output is refused on the wire (`listOfLists`,
  `listOfRecords`, with the chain's hash in `op` and `chain`), as for an op. A bypassed one runs
  nothing per item, so its outputs refuse no list.
- **An instance that can't be expanded gives no value**, with its reason, and the rest of the graph
  runs (it stays in the expanded graph as a node that fails what reads it). Checked on load and on
  every edit, for the instance on the sheet, over its whole tree:

  | Error | When | Values |
  | --- | --- | --- |
  | `graphTypeMismatch`, `listOf…` | loaded, or left by an edit, with a wire whose type it doesn't take | as for an op |
  | `chainUnknown` | its definition, or one in its tree, isn't in the graph | `chain`, and `in` for one inside |
  | `chainCycle` | a definition contains itself by id, on any path, at any version | `chain`, `through` |
  | `chainTooDeep` | nested past 16, counted from the sheet | `chain`, `depth` |
  | `chainTooLarge` | the expanded graph would pass 10,000 engine nodes; the sheet's own nodes count first, then the instances in their ids' order | `chain`, `nodes`, `limit` |
  | `chainRepeat`, `chainBypass` | loaded or added repeating or bypassed, its definition with no pair, on the sheet or inside | `node`, `chain`, and `in` inside |
  | `repeatNeverFails` | loaded or added repeating until it fails, nothing inside failing on its input | `node`, `op` (the chain's hash) |

  The words take the chain's name from the page (the values hold the hash): "Strip PEM and decode
  would expand to 12400 nodes on this sheet, past the limit of 10000".

### Inlining and path ids

Before the evaluator runs a graph, `expand` replaces each instance by its definition's nodes, down
the nesting. **An inner node's id is its path through the instances**: `n5/n2`, and `n5/n3/n1`
inside a nested one. A graph without instances is run as it is.

- **A Chain input dissolves** into the wire its port gets outside, or into its `default` (an input
  node at the Chain input's path, `n5/i1`), or into nothing: its readers then get it in their
  `noValue`, a parameter too, and fail with `inputMissing`. A wire outside that brings nothing is
  nothing, not the default.
- **A Chain output is its inner source**: what reads `n5.o1` outside reads `n5/n2.out`, and a
  request on `n5` (its first output, or `port`) is one on that node.
- **A promoted parameter** writes the instance's value into each target; unset, the inner node's
  own value stands. A wire into it is a wire into each target's port.
- **The instance's limits** cap each inner node's, nested instances' too: the smallest wins, and a
  cap above an inner node's own limit leaves it, so its key.
- Every mechanism works unchanged across the boundary: fused runs (a streaming op outside and the
  first ones inside run as one), prefixes, seeking, early cutoff, progress, the cache.

The evaluator keeps both forms: `Evaluator::graph()` is the graph as it was given (the sheet's
nodes, instances among them), `runGraph()` the expanded one, `instance(path)` an instance's
outputs and inner nodes. A request, a status and the counters take a path id, so a monitor inside
an opened definition reads that instance's value (spec 3.5).

### The cache keys

**An inner node's key is its own recipe**, as any node's (its op, version, normalised parameters
with the promoted values put in, its inputs' keys): no key for the chain as a whole, and the page's
hash isn't in it. So two instances on the same inputs share every inner value; an edit inside one
branch of a definition keeps the other branch's values; identical work inside two chains, or a
chain and a plain sheet, is done once; early cutoff works inside (100 Reverses run 2, then the
input's own content key).

**An edit of a definition** (`setChain` for a name in use, `setNodeChain`) expands its instances
again: one generation, and the inner nodes whose recipes didn't change keep their values (an
unchanged branch is a hit). Every edit expands the whole graph again; it's cheap next to keying it
(below).

### Status and cancel

- **An instance's status** follows its inner nodes: its reason when it gives no value; else an
  output's error (`errorNode` is the inner path, `n5/n2`); else the inner node that runs or waits,
  with that node's progress; else its outputs' states together (done, cut, partial, stale, idle).
  `NodeStatus::inner` and `innerOp` name the inner node and its op, in the status JSON as `inner`
  and `innerOp`, for "Strip PEM and decode › Base64 decode: Not valid Base64 at byte 3".
- **The status command** lists the sheet's nodes, instances among them; an inner node's status is
  asked for by its path (`"nodes": ["n5/n2"]`).
- **Cancel**: a request's cancel on an instance cancels its inner nodes' work that nothing else
  needs, as on a sheet. `{ "cmd": "cancelNode", "node": "n5" }` cancels every pending request on
  the instance or inside it, by path.

### Sizes and times

`tests/chain_tests.cpp` measures, natively and in WebAssembly:

| Case | Native (Xeon w7-3465X, MSVC) | WebAssembly (Node 24) |
| --- | --- | --- |
| 50 instances of 199 Reverses (10,000 nodes): read and checked | 2.3 ms | 2.1 ms |
| expanded | 15 ms | 14 ms |
| loaded (expanded and keyed) | 70 ms | 73 ms |
| an edit (every instance expanded again) | 78 ms | 72 ms |
| the same 10,000 nodes without chains: read, loaded, an edit | 106, 78, 106 ms | 127, 69, 81 ms |
| an edit inside a definition used 50 times | 1.5 ms, 100 runs of 200 | 1.45 ms, the same |

Expanding is a fifth of a load: the rest is keying 10,000 nodes, as a sheet without chains costs.
A definition is read and checked once, however many instances use it.

### Per item, Repeat and Bypass: the group node

Spec 3.1 to 3.6. **Which instances:** `expand` keeps an instance as one node of the expanded graph
(`ChainInstance::Mode`) when it's bypassed, repeats, or runs per item: its ports' types (the
sheet's graph, or for an instance inside a definition the definition's own, `Graph::chainBody`) put
a `list<T>` into a single-value Chain input or a wired promoted parameter. Its wires come from their
real sources (through inlined instances around it); what reads it reads `n5.o1`. Everything else is
inlined as before.

**The typing at its ports** (`Graph::chainTyping`) is the lifting rule: single values apply to every
item, two lists pair by position (different lengths are `listLengths`, naming the ports), and every
output gives a list of its declared type. Lists inside a definition are its own business. A bypassed
instance's pair output has its input's type, and the declared one with no wire there, whatever comes into
its other inputs (`graphs/bypassed-default-list-beside.json`).

**The program** (`compileGroup`): the definition as a sheet of its own (each given port a
placeholder input of the item's type, an unwired one its default or nothing, the promoted values
in their targets, a wired promoted parameter a placeholder wired into each target), expanded as a
sheet is (`expand`: inlined instances inside it by their paths, nested group nodes kept), then its
nodes in their wires' order as **steps**, each with the step the evaluator has for its kind: an op
run whole or streamed, an op run per item on a list inside the item, a nested group node run per
item or per pass, and Repeat on either (the op's rules, `RepeatRun`). A bypassed op or instance
inside is its pair's slot; an opaque op, a refused instance or an op whose types don't hold is a
slot that fails what reads it. What reads a port with nothing in it (the instance's `noValue`, an
unwired input, an inner instance's empty output) has no step either: its slot is `empty`, known
before any item runs, and so is that of all it feeds. An output on an empty slot fails with
`inputMissing` and leaves the others alone, where any other failure is the whole run's; a repeating
instance needs both ends of its pair. Only the steps the outputs need run. Compiled once a generation per
group node (`EvalCore::programs`).

**The job** (`Job::Kind::Group`, `stepGroup`): every input read whole first; per item, a
`GroupRunner` runs the steps one after another inside the job's slices (an op run costs 256 bytes of
the slice's budget, its bytes aside, as an item of a node run per item does), the item's values
living only while its run does. The step whose outputs are the definition's, in its order, read by
nothing else, writes each item's results straight into the job's output lists (`writeOutputsTo`),
with no value of its own and no copy; other outputs are appended. An item found by its own key (the
recipe's run before, `LiftMemo`) isn't run. A group node on single values (a pass of its Repeat)
runs its program once and gives its outputs as they are.

- **No fusion across it, no seeking into it:** its value is whole (`fusable`, `staticSize`,
  `sizeBound` say so).
- **The limits:** the inner ops keep their own output budgets; the instance's output budget is over
  each whole output list, including shared bytes, its index and trailer. A budget failure belongs
  to that output and is published as soon as the job crosses the budget. The last op writing
  straight into a list is capped by the room left for that item. The job stops when no wanted
  output remains. A later request for a sibling can compute that output, with the original budget
  failure retained. A later item's failure also leaves the original failure in place. The instance's
  deadline is over its job. A repeating node at any depth keeps the completed pass when the
  elapsed time reaches its limit, after the other stop rules. An inner op or a nested chain also
  has its own deadline for one pass, and its own output budget. A nested repeat can continue when
  a non-pair output exceeds its budget because its pair output can still feed the next pass.
  A probe of a selected earlier pass keeps that pass's inner values when a later pair output
  exceeds the budget and stops the repeat.
- **Short values:** an item's intermediate value is written into a sink whose first chunk is 4 KiB
  (`ChunkSink`'s `firstChunk`), and a chunk under 64 KiB comes from the heap (`kHeapChunk`,
  `platform_win.cpp`, `platform_posix.cpp`; the web's chunks already did): a page mapping per value,
  with its system calls and its first touch, cost more than the work on it.

**The cache keys.** No key per inner value: only the outputs are cached.
- **The recipe** (`recipeKey`): each step's key from its inputs' keys, as any node's run key
  (`opRunKey`, the op's id and version, its normalised parameters with the promoted values put in,
  its limits and types; Repeat's mode added), from the ports' keys: a lifted port's placeholder
  (`bm.group.item` and the port), a single input's value key. The recipe is BLAKE3 of the outputs'
  keys. Node ids aren't in it: an edit that leaves the engine form as it was (a node renamed, a
  monitor, an op nothing reads) keeps it.
- **The base** (`groupBase`): the recipe with the instance's output budget and time, and the ports the
  lists are on, in their order. An item's key has only bytes, and the recipe doesn't name a port that no
  output reads: without them the same lists on other ports would find each other's results
  (`graphs/chain-same-lists-other-ports.json`).
- **An item's key:** the base with the item's bytes (`itemKeyOf`, as a node run per item's); a list
  with one item changed runs that item alone.
- **The run key:** the base with every input's key by port (`groupKey`), also of one that no output
  reads: the job waits for all that can come and fails with any, so a run that failed isn't the one of the
  mended input. A chain inside has its inputs' keys in its step's the same way. The outputs' value keys
  are `outputKey(run key, port)`. A Repeat pass's key is the base's run key with the pass before's output
  key in the main input, so the passes are cached as an op's are.

An example (`chain-per-item.json`'s `n5`, Base64 encode then Reverse, on the list `items`):
`recipe = BLAKE3("bm.group.recipe", "o1", outputKey(opRunKey(reverse, in = outputKey(opRunKey(
base64 encode, in = BLAKE3("bm.group.item", "i1")), 0)), 0))`; `base = BLAKE3("bm.group.base",
recipe, budget, time)`; `run key = BLAKE3("bm.group.run", "i1", items' key, base)`; item 3's key is
`BLAKE3("bm.item", base, 3 (its size), "def")`. Changing the third item keeps the base and finds the first two
by their keys; taking Reverse out changes the recipe, and every item runs again.

**Repeat and Bypass.** The pair is the definition's `pair`, or its one Chain input and one Chain
output of one type (`finishChain`). Repeat is the op's Repeat (`stepRepeat`, `planPass`,
`fromPasses`, its facts and its stop rules unchanged), each pass a group job on the pass before's
output; on a list, each pass runs per item over the whole list, also when only another input or a
promoted parameter has the list (as for an op, above). A pass that fails under `count` or
`same`, or pass 1, is the instance's error with `pass` and `passes` added. A repeating instance whose
main input is unwired takes its default for pass 1, and a bypassed one passes it on, a list default
too (`Expander::addWires`). Bypass is followed by `resolve`: the pair's
output is the value its input gets (a list as it is), the others give `bypassNoValue`. Turning
Repeat off on single values inlines the instance again: its inner ops run under their own keys,
once.

**One item, one pass** (`Request::item`, `pass`, from 1; 0 for the first): a request on a node
inside a group node (a path under it, `groupOf`, the outermost) is a probe: a group job that runs
that item's program (the pass's, its input found through the passes' keys, after the node's Repeat
when it hasn't run, and after the passes up to it again when that one isn't kept, `passAgain`) with
every value kept, gives the node asked for, and caches the others of that
item under their own probe keys for the monitors beside it. A Chain input inside gives the item's
value of its port. Nested group nodes inside show their first item and their last pass. Past the
list: `chainNoItem` (`node`, `item`, `items`); past the passes: `chainNoPass` (`node`, `pass`,
`passes`). The hosts take `item` and `pass` on a request (the web worker, the desktop's engine
process and its scheme URL).

**Errors, status, progress, cancel.**
- An item's failure stops the instance: the inner op's error and values, `errorNode` the inner path
  (`n5/dec`), with `item` and `items` added. Two instances on the same inputs share their runs; a
  failure made by the other's run names the asking instance's path (`relocated`).
- The instance's status (`groupStatus`) is its own node's: running with `lift` facts (`items`,
  `done`) or `repeat` facts, `inner` and `innerOp` for the inner node that runs or failed.
- Cancel on the instance cancels the job (between items, or within an op's chunk); a probe's cancel
  is its own.

### The per-item target, measured

`chain_tests.cpp`'s `perItemTarget`: 100,000 items of 16 bytes (List chunk of 1.6 MB in memory)
through Base64 encode, Reverse and Hex encode, as one chain run per item and as the 3 ops each run per
item, the median of three runs each, the list made first:

| Where | As a chain | As 3 ops | Times | Longest slice (chain, 3 ops) |
| --- | --- | --- | --- | --- |
| Native, slices of 4 chunks (Xeon w7-3465X, MSVC) | 776 ms | 499 ms | 1.55 | 52.6 ms, 34.4 ms |
| Native, the web worker's slices (one 256 KiB piece) | 784 ms | 476 ms | 1.65 | 4.2 ms, 2.4 ms |
| WebAssembly (Node 24), the web worker's slices | 460 ms | 288 ms | 1.59 | 2.4 ms, 1.7 ms |
| Chrome Beta's page worker (the graph loaded through the page's engine client) | 638 ms | 345 ms | 1.85 | 8.1 ms, 6.4 ms (the worker’s longest since it started, the page’s load included) |

Before the short values above (a 4 KiB sink's chunk from the OS per value, each item's output
copied into its list) the chain took 4.5 times the 3 ops natively: per 100,000 items, the ops' run
730 ms (their own work about 130 ms: the rest the chunks' system calls and first touches), the copy
into the lists 740 ms, the seals 170 ms.

### Typed Chain input defaults

The session resolves a Chain input default using the port's declared type. The default can be
bytes or text, a number, a bool, or a list of bytes, text, numbers or bools. Bool uses one byte,
`00` or `01`. A list default sends its item type as `valueType` and its lines as `text`. The
resolver uses the number reader for number items and writes the engine's list value through
`list::Builder`. A record input requires a wire.

The session tests load and request pass-through graphs for all eight supported default types.
The same resolver and assertions run in native and WebAssembly sessions.

### The scenarios

`graphs/chain-*.json` (the values from `graph-oracle.mjs`'s `chains`; the two largest written by
`scripts/bitsmixer/gen-chain-scenarios.mjs`): one instance inlined and fused across the boundary
(`chain-inline`), two and three levels (`chain-nested`), a promoted parameter set, unset and wired
(`chain-params`), a default (`chain-default`), an edit inside keeping the other branch
(`chain-edit-inside`), three instances sharing values (`chain-shared`), the refusals
(`chain-refusals`, `chain-too-deep`, `chain-too-large`), an inner error and the instance's limits
(`chain-errors`), and a cancel (`chain-cancel`). Run per item, repeating, bypassed:
`chain-per-item` (one list, two lists paired, a single value for every item, a wired promoted
parameter given a list, different lengths, lists inside an item, a nested group node, an inlined
instance inside one, an item's failure with its item, a list or a record per item refused, `item`
requests, an edit keeping the form and one changing it), `chain-repeat` (each rule, *until it
fails* through an op inside an inlined chain, the size and pass limits, a list per item, `pass`
requests, the refusals, repeat off), `chain-bypass` and `chain-group-cancel` (65,536 items). The
session's test covers the status JSON (a group job's items, its passes, an item's failure),
`cancelNode`, one generation per definition edit and the form's refusals.

## OpenSSL, trimmed

`vcpkg-configuration.json` makes `src-shared/cpp/vcpkg-ports` an overlay: the engine's
OpenSSL is vcpkg's port at the baseline with only BitsMixer's algorithms (`bitsmixer-nodes.md`
section 6), on every triplet, so native and WebAssembly offer the same ones. The test runner lists
them on every platform (`openssl` in its report). The folder's `README.md` gives the diff, the
reasons, and **what to do when the baseline moves**; `check-vcpkg-overlays.mjs` fails until then.

**zstd** is the folder's second port: vcpkg's at the baseline, its one block adding
`-DZSTD_LEGACY_SUPPORT=0 -DZSTD_MULTITHREAD_SUPPORT=0` to `VCPKG_CMAKE_CONFIGURE_OPTIONS` (which
`vcpkg_cmake_configure` puts after the port's own options, so they win). No source patch. Its
version stays the baseline's (the check holds every overlay to it), so the version-bump check still
sees a new zstd. The README gives each option's saving ("Compression, Entropy and Strings", "The
WebAssembly growth").

The last measurement (Emscripten 7.0.0, `-Oz`, gzip 9; `wasm-size.mjs`), of the 33 ops there were
then:

| | .wasm | gzipped |
| --- | --- | --- |
| the engine with every op | 1428.1 KB | 546.0 KB |
| the engine with no op (the store, ropes, hashing, the graph, the evaluator, the cache) | 277.5 KB | 113.7 KB |
| AES-CBC decrypt adds (it brings in OpenSSL) | 1025.2 KB | 403.8 KB |
| each own-code op adds (the 32 others) | 1.3 to 7.8 KB | 0.1 to 1.8 KB |

The largest own-code ops, gzipped: Counter 1.8 KB, Base32 decode, Base58 decode, Rotate bits and
Reverse 1.5 KB each; the smallest, ROT13 0.1 KB. 30 of them add about 22 KB together.

**The hashes, HMAC, the checksums and the KDFs** brought nothing back: every digest and MAC they
fetch was kept by the trim (the runner's `openssl` line lists them), and the 14 ops add 15.3 KB
gzipped to the worker ("Hashes, checksums, HMAC and the KDFs").

**AES, ChaCha20, ML-KEM and ML-DSA** brought nothing back either: OpenSSL 3.5+ builds ML-KEM and
ML-DSA by default and the trim names neither. The `openssl` line lists ML-KEM-512/768/1024 and
ML-DSA-44/65/87. The 11 ops add 16.9 KB gzipped net ("AES, ChaCha20 and the AEADs", "ML-KEM and
ML-DSA").

**SLH-DSA and X25519** brought back SLH-DSA (`no-slh-dsa` removed); X25519 came with the JWT ops.
The `openssl` line lists the twelve SLH-DSA sets and X25519 as present, and the same check runs RFC
7748's 1,000 rounds through the op ("SLH-DSA and X25519").

**RSA can't be dropped** (`no-rsa`): OpenSSL 3.6.5's `Configure` has no `rsa` among its disablables
(the option went in 1.1.0), so it would take a patch to OpenSSL's sources (the default provider's
tables and the build files), which the overlay's rule (only the block between its markers differs
from vcpkg's port) doesn't allow.

**MD4, RIPEMD-160, Whirlpool, DES, 3DES and Blowfish** brought back `des` and `rmd160`
only: 3DES (DES-EDE3, which single DES and two-key 3DES run on too) and RIPEMD-160 are in the
default provider. The legacy provider (`no-legacy`), Blowfish, MD4 and Whirlpool stay out: the
provider would have cost 31.4 KB gzipped, against 20.5 KB for 3DES and RIPEMD-160 with the
engine's own MD4, Whirlpool and Blowfish ("The legacy algorithms"). The `openssl` line lists
DES-EDE3-ECB, -CBC, -CFB and -OFB and RIPEMD-160 as present, and DES-CBC, BF-CBC, MD4, WHIRLPOOL
and the legacy provider as absent.

**The JWT ops** brought back **EC and X25519/X448** (`no-ec`, `no-ecx`): ECDSA on
P-256, P-384, P-521 and secp256k1, and Ed25519. With them came the hybrid groups (X25519MLKEM768 …),
which no op uses. The worker grew 201.9 KB gzipped with the three ops ("JSON Web Tokens"); the
`openssl` line lists RSA, RSA-PSS, EC and ED25519 keys, the RSA, ECDSA and ED25519 signatures and
the four curves as present. `enable-ec_nistp_64_gcc_128` stays out (the README says why).

## How to add an op

This is how it's built. What else goes with a new or a changed op (its page, the guides and examples it
touches) is in [LIFECYCLE.md](../LIFECYCLE.md).

The structured-data categories are:

- **Parse** (`parse`): reads JSON, YAML, TOML, XML, HTML, CSV and media into records. A P-list
  parser will join this category.
- **Records** (`record`): builds, queries and edits records. It also holds XML to JSON, the
  internal pin and path ops, and Kinds of the matches.
- **Format** (`format`): writes records as JSON, YAML, TOML, XML or CSV text.

1. **A folder** `src-shared/ops/<category>/<name>/`, where the category is the first part of the id.
2. **`op.json`:** the spec (`"$schema": "../../op.schema.json"` gives editors the schema). The id is
   `<category>.<family>.<name>`, and it's never renamed or reused. Start at `"version": 1`.
   - **An `int`'s control:** `"stepper"` (− and + with the range beside them) for a small pick or
     count with a known small range: an index among what the op found (PEM decode's *Block*,
     Extract file's *Occurrence*), a level, a shift, a width in a few units. `"number"` (the field
     with a base) for a large or computed value: an offset, a size, a seed, a key or a mask, a
     count into the millions. A stepper's + and − move one at a time, so a range a person would
     step through for long, or a value typed from elsewhere, takes the number field. A text
     parameter that can't hold a line break (a name, a label, a path, a time) says
     `"lines": false`, so its field is one line, without the LINES chip.
   - **Shared parameters**: a parameter several ops must hold alike is written
     `{ "id": "maxOutput", "shared": "mostOutput" }`, the definition in
     `src-shared/ops/shared-params.json` under the op's id, and nothing else beside the id. Every
     reader resolves it the same way before it looks at the spec: `lib/ops.mjs`
     (`resolveSharedParams`: the op table, the texts, the page's ops module, the fuzz targets,
     `op-oracle.mjs`) and `op-spec.ts` (Jest's ops module and the spec's tests). The op table is
     generated again when the file changes (CMake), and the dev server reloads the ops. Today one:
     `mostOutput`, the decompressors' and Extract file's *Most output*.
   - **`"unit": "bytes"`**: an `int` parameter that counts bytes (a size, an offset, a
     length), so its field also reads sizes (`1 GiB`, `1.5 MiB`, `-2 KiB`) and shows the value's
     largest exact IEC unit (UI.md, "Number fields that read sizes"). Only the page uses it: the
     engine's table ignores it, and the value, its range and its outputs are the same, so it never
     needs a raised version (the version check takes either one for a changed `op.json`). `op-spec.ts`
     (zod: `bytes` only; the rules: an `int`'s only), `lib/ops.mjs` (the same check, for every
     generator) and the page's specs read it; a shared parameter carries it in its definition
     (`mostOutput`). A count of items, characters or bits isn't bytes. Marked: Entropy's *Block
     size*, Rotate bytes' *Bytes*, Read number's *Offset*, Slice's *Offset* and *Length*, RC4's
     *Drop*, Pattern's, Random's and Zeros' *Size*, the *Length* of BLAKE2b, BLAKE2s, BLAKE3, SHAKE,
     HKDF, PBKDF2 and scrypt, Chunk's *Size*, and *Most output*. Byte counts drawn as steppers
     (Pad's and Unpad's *Block*, Reverse's *Unit*, AES's *Tag length*) aren't: a stepper isn't a
     number field.
   - **A number past 2^53** ("Integers past 2^53"): an `int`'s `default`, `min` and
     `max` are a JSON number up to ±(2^53 − 1) and past it a string, as Words' documents write
     integers (`"max": "0xFFFFFFFFFFFFFFFF"`, `"min": "-9223372036854775808"`), read by Words'
     `readInt` everywhere (`op-spec.ts`, `lib/ops.mjs`'s `intOfSpec`, the page); a JSON number past
     2^53 is refused (it isn't exact in every reader). The range is inside 64 bits: int64, or from
     0 or more to 2^64 − 1, where the op's field is a `uint64_t`.
3. **`texts.en.json`:** the title, the description, each port's and parameter's label and tooltip,
   each enum value, and each error, with its values as `{{name}}`. Port and parameter tooltips are
   required and take up to 160 characters. A port or parameter can also have a `description` when its
   full text takes more than 160 characters. The reference page uses that description if present
   and the tooltip otherwise. The op needs a `summary` of up to 160 characters only when the first
   sentence of its description is longer. On an op with two or more outputs, an output whose label is longer
   than 12 characters has a `short` too: its name on the node's strip (UI.md, "Output names").
   A list that the description would bury, as Raster operation's codes, is a `table` (`title`, `head`,
   `rows`): the reference page shows it after the parameters, and the node doesn't.
4. **The code:** `<name>.cpp`, against the interface above: its classes in an anonymous namespace
   inside `namespace bineye::bitsmixer` (so `engine/`'s names and BinEye's shared ones, `text::`,
   `record::`, `ChunkSink`, are found unqualified), ending in `BM_OP(<namespace>, <Class>)`. Code
   another BinEye tool could use goes in `src-shared/cpp/bineye/`, never in the op ("Layout and
   namespaces").
5. **`vectors/*.json`:** each file names its `source` (the standard first, `"made": true` for made
   cases). A case has `params`, `in` (by port, or by a wired parameter's id), and either `out` or
   `error` (a key, or `{ "key", "values" }`). Values are `text`, `hex`, `base64`, `file` (beside
   the vectors; Jest checks that every such file is used, and git never converts a `.txt` or
   `.bin` there), or `generate` (`random`, `counter`, `base64`, `hex`; `set`, `[offset, byte]` pairs
   written over the made bytes, a planted difference or pattern; `words`, text-like bytes of a fixed
   list of words), or `concat` (parts one after another, an archive's headers around generated data;
   `xxhsanity`, xxHash's sanity buffer, byte i the top byte of PRIME32 × PRIME64^i). A file can also
   hold a **`series`**: one generated input at every length from `from`, an expected `hex` per
   length, each with the series' `params` and named "<name>, <n> bytes"; every reader expands it
   into those cases (`vectors.cpp`'s `expandSeries`, `lib/generate.mjs`'s `casesOf`, `op-oracle.py`
   and `fast-hash-oracle.py`'s `expand_series`, `op-spec.test.ts`), so 37,449 digests of one buffer
   are committed as the digests alone. A large expected output is a `sha256`, computed outside the
   engine. An expected record can be `json`: the output is written as minified JSON by
   `record/format.h` and compared with that JSON value, member by member; or `tree`: the record
   walked as a JSON value that keeps what JSON text loses, an object as `{"object": [[name, value],
   ...]}` (a shadowed name's pair ends in `"shadowed"`), a number as `{"number": text}`, a date-kind
   string as `{"date": s}` (kind 1), `{"data": s}` (5) or `{"kind": k, "string": s}`; or
   `treeSha256`: that tree, minified, by its SHA-256, for a large one; or `fields`, for a Fields
   record: its fields by path, `{ "$.a.b": [offset, length, value] }` (`$.chunks[2]` an item), a
   computed one's range `null`, a container's value its count, and two elements for the range alone.
   A case can set its own memory `budget`. Every vector needs:
   - the standard's own vectors, cited by section, where there is a standard;
   - cases several units long (a group, a block, a key's length, a word), with a length that isn't
     a multiple of the unit, and long enough that the runner's 1-byte, 7-byte and 4 KiB pieces and
     its uneven ropes split a unit (a `%` at a piece's end, a soft line break split, a key
     wrapping), and past 1 MiB for the store's chunks;
   - expected outputs from outside the engine, named in `source`: the standard's table, or an
     independent implementation run apart. `scripts/bitsmixer/op-oracle.py` (Python's standard
     library: base64, binascii, quopri and email.quoprimime, urllib.parse) and
     `scripts/bitsmixer/op-oracle.mjs` (Node's crypto and Buffer, its WHATWG URL code, and the
     Input's paste parser for Hex decode) compute each case from its own parameters and input;
     `--write` fills in the `sha256` of large cases and makes the input files they own, and
     without it they check. A case they can't make is `"oracle": false` (the source says why).
     The older `vector-oracle.mjs` prints the first three ops' hashes;
   - error vectors: bad characters, wrong lengths, bad padding, a key of length 0, each with its
     key and values.
6. **`roundtrips.json`** (for an op that has an inverse: encode and decode, pad and unpad, XOR
   twice): its `trips`, each with `there` (this op, with `params`), `back` (an op id and `params`),
   `sizes` and a `seed`. The runner sends seeded random bytes of each size there and back, and they
   must come out unchanged; the sizes go past 4 MiB, so values of several chunks go both ways. The
   middle value's hash per size is in the report, compared between native and WebAssembly.
7. **`examples.json`** (every public op): one to four small graphs a person reads, each run as a
   test, and each one's caption in `texts.en.json` under `examples.<id>` ("An op's examples",
   below). `check-op-docs.mjs` fails without them.
8. **Run the checks** below.

A library comes from vcpkg, in the `engine` feature of `vcpkg.json`, and its license must be on
the allowlist. It goes into `THIRD-PARTY-NOTICES.txt` too: `node scripts/third-party-notices.mjs
--update --vcpkg <vcpkg> --installed <build>/vcpkg_installed/<triplet>` takes the packages and their
license texts into `scripts/third-party/`, and `node scripts/third-party-notices.mjs` writes the file.

**The CyberChef rule** (`bitsmixer.md` 12): standards first. Never copy code, tests or texts from
CyberChef or any other project.

**The versions start at 1 in 4.3.0**, the first release with BitsMixer: each op's `version` and
`paramsVersion`, and each format description's version, were set back to 1 before it. A version named in an op's section of this document
is the one it had while it was built.

**Versions:** an op's `version` counts releases, not the changes made between two of them.
`check-version-bump.mjs` compares the tree with the last release, the newest `vX.Y.Z` tag that `HEAD`
descends from (a pre-release's tag isn't one; `lib/changes.mjs`, `lastRelease`), and prints which one
it used. It needs the tags: without one it stops and says to fetch them. `--base <ref>` names another
base, for a run by hand. The rules, and a failed line says the version the op must have:

- an op that **changed** since the base is at exactly the base's version + 1, however many times it
  changed: released at 5, it is at 6 until the next release;
- one that **didn't change** has the base's version;
- one that is **new** since the base is at 1.

An op changed when its code or the expected result of one of its vectors did, or the version of the
library its `op.json` names (`library.vcpkg`): a compressor's bytes can change with its
library. When the stored parameters change, raise `paramsVersion` (that needs a migration; the check
doesn't look at it). Comments don't count: a `.cpp` or `.h` whose code is the
base's, comments aside, hasn't changed (the check compares their tokens, strings and raw strings
whole, through `scripts/utils/comments.ts`), so a comment-only edit isn't a change. An example's
expected result is an output too: one that changes while its graph and request stay the same is a
change of the op, as a vector's is; a new example, or one that runs another graph, isn't
(`lib/changes.mjs`, `changedExampleResults`). One put down to another op of its graph that changed
asks nothing of its own op, which keeps its version. An example whose graph runs an op that no longer
exists says so: "…, which was removed". A result that changed with a format description the op reads
(`op.json`'s `formats`) is put down to the description in the same way. The shared library
(`src-shared/cpp/bineye/`, every folder but `core/`) and the headers that the ops of a category share
(`src-shared/ops/web/web.h`) are each op's code too: the files
its `.cpp` includes, directly or through one another (each header with the `.cpp` beside it, and with
every `.cpp` of its folder that includes it first, as `date/epoch.cpp` does `date.h`: **a `.cpp`
includes the header that declares it first**, and a test fails at a shared file that no op reaches),
are read for code changes as its own folder is (`includedFiles`), so a change
to `record/edit.cpp` is a change of Set at path, Delete at path and the other ops that include it,
and one to `format/interp.cpp` of every op that runs a description. libarchive's sources are the code
of the ops that read an archive through them. A format description (`.bmf`) has
its own version, by the same rules ("Format descriptions", "Versioning").

An op **may have changed** when only these did:

- the engine's core (`core/`, `bitsmixer/engine/`), as far as the op's code reaches it through its
  includes;
- its `op.json`, apart from the version and the texts (`aliases`, `notes`), and the definition of a
  shared parameter it has (`shared-params.json`);
- our port of its library, at the same version.

Nearly every op is built on these, and most changes of them change no op's output, so no script can
tell. The base's version and the base's + 1 both pass then, and the line names the files: "version 1:
it may have changed (core/rope.cpp changed)". Who made the change knows whether the op gives out
something else, and raises it if so. A changed expected result settles it: the raise is asked for.

The check is a step of `checks.yml`, on every pull request, and takes about two seconds
(`lib/op-changes.mjs` collects what changed, `lib/changes.mjs` judges it).

### An op's examples (`examples.json`)

The op's documentation takes its facts from its own files and nothing else: its ports, parameters
and words from `op.json` and `texts.en.json`, and its examples from `examples.json`, beside them.
Every example is a test, so the documentation can never show a result the engine doesn't give.

- **The file:** `{ "$schema": "../../examples.schema.json", "examples": [ ... ] }`, one to four
  examples. Each has an `id` (kebab-case, once in the op: `set-member`, `create-missing`), a
  `source`, a `graph` and `steps`: a graph scenario's form ("The graph suite", below), its input
  and op nodes only, and requests with their expected results (`out` as text or hex, a `list`,
  or an `error`). The schema is `op-spec.ts`'s `opExamplesSchema`; `write-op-schema.mjs` writes
  `src-shared/ops/examples.schema.json` from it, and `op-spec-support.ts` reads each file onto
  its op (`examples`), failing the op's tests with the file's path when it doesn't fit.
- **Written for a person:** inputs are literal text where the op takes text, or bytes that are
  text; hex only when the point is binary; each input at most 1 KiB. The op carries only the
  parameters the example is about; a bytes parameter's value is `{ "hex": "…" }`, as a document has
  it. A number and a bool, alone or a list's item, are the engine's bytes in hex ("The number
  value"), and the documentation shows them as `1000` or `true`: an output that follows an input
  (Last's) has the type that reaches it through the graph. A parser before it or a formatter after it (Parse
  JSON before Set at path, Format JSON after it; Number to text after a count) keeps the input and
  the output text.
- **Only what an input node can give**, as *Open in BitsMixer* makes a document of the example
  (`example-input.ts`; `checkOpExamples` refuses the rest). A list becomes a List node, its items
  written one a line: texts without a line break, finite numbers of no chosen width, bools, and
  bytes, given as text or hex. No node gives a single bool: give a list of them, or make it with an
  op (Compare). A list, given or expected, has its items all as text or all as hex.
- **The captions:** `texts.en.json`'s `examples.<id>`, one sentence each: what the example shows.
- **The expected outputs are never copied from the engine:** they are written by hand, or made by
  the op's oracle where it has one, and `source` says which.
- **They run as tests:** the graph suite runs every example as a scenario of its own, natively on
  both executors and in WebAssembly. The report names each by the op's id and the example's id
  (`{"op": "example", "file": "record.path.set/set-member", "case": ...}`), and
  `compare-reports.mjs` compares them as any case.
- **Internal ops** (`"internal": true`) need none: the nodes that use them are documented instead.
- **The check:** `scripts/bitsmixer/check-op-docs.mjs` (in `npm run check`, so in CI; its rules
  are `scripts/bitsmixer/lib/op-docs.ts`) requires an `examples.json` with one to four examples
  for every public op, a caption for every example and an example for every caption, each id once,
  and each graph running its own op.

## How to add a built-in chain

A built-in chain (bitsmixer-chains.md 2.8) is an op made from a sheet that BinEye ships. It has no
code: the engine gets its definition through the graph form, as any chain's (3.7), and the op table
never lists it.

1. **A folder** `src-shared/ops/<category>/<name>/`, the category the id's first part, as an op's.
   It holds `chain.json` and no `op.json`: `lib/ops.mjs`'s `loadOps` (and every generator on it)
   skips a folder without `op.json`, `loadChains` reads the chain folders, and both refuse a folder
   with the two.
2. **`definition.json`:** the definition in the document's shape (DOCUMENT.md "Chains": `defVersion`,
   `inputs`, `outputs`, `params`, `pair`, `sheet`, `sources`, `view`), without `id`, `hash`,
   `history` or `card`. Export a chain from BinEye and trim it, or write it. A nested chain is
   another built-in chain, named by its id and hash.
3. **`texts.en.json`:** `title` (the card's name, up to 64 characters), `description`, an optional
   `detail` (the hover's second paragraph), and a label and tooltip for each port (`ports`, by
   `port`) and each promoted parameter (`params`, by id). The labels are the definition's `name`
   fields, in English.
4. **`chain.json`:** `"$schema": "../../chain.schema.json"`, `id` (op-style, never reused or
   renamed, never an op's id or alias), `category`, `aliases` (search words), `since` (the first
   BinEye that ships it), `hash` and `history`. `node scripts/bitsmixer/hash-chains.mjs --write`
   records `hash` with the page's code (`format/bitsmixer/chains.ts`), and the hash of each nested
   chain inside `definition.json`, inner chains first: the folders are read together as a
   document reads its entries (`chain-spec.ts`' `readBuiltInChains`), which rehashes each
   definition after the chains inside it. Each definition is parsed with the document's schema
   first. A folder that can't be hashed (a file that isn't JSON, no id, a folder with `op.json`
   too, a malformed definition, a cycle, a chain inside it that can't be hashed) is one `FAIL` line
   naming the folder and the file, and the exit status is 1. `history` starts empty; the first
   change of the definition after a release puts that release's hash first in it (the version check,
   below).
5. **`vectors/*.json`:** the op vectors' shape, with `source`: `in` by Chain input `port`, `params`
   by promoted id, `out` by Chain output `port`, or `error` with the inner op's key.

**What reads it:**

- **The check** (`chain-spec.ts`'s `checkBuiltInChains`, run by Jest's `chain-spec.test.ts` over
  `src-shared/ops/`), each problem naming its folder: the id (op-style, its folder's category,
  unique among chains, not an op's id or alias); the definition (the document's schema and 1.4: no
  File node, constants within their limits, no effect, no cycle by id, nesting up to 16); its inner
  ops and chains (in this tree; a nested chain by id and hash); the recorded `hash` (the
  definition's, by the page's code); the texts (every port and promoted parameter, no other, the
  English labels the definition's names); the vectors (there, with a source, naming only the chain's
  ports and parameters). `chain.schema.json` is generated from the zod schema by
  `write-op-schema.mjs`, beside `op.schema.json`.
- **The version check** (`check-version-bump.mjs`, `lib/chain-bump.mjs`): a chain has no version
  number. One whose definition's hash changed against the base must have the base's hash first in
  its `history` (and a new hash in `chain.json`), so a document holding the base's version is told
  "newer in BinEye". A new chain, or a change to the card, the texts or the layout (positions, the
  viewport, the ports' names and order), passes: its hash is the same. An inner op's raised
  version needs nothing more. The base is the last release, as for an op's version, and a document
  only ever holds a hash a release shipped, so the history holds released hashes only: the base's
  and the ones in the base's own history, all of them, for a document can hold any: one that is gone
  from the history fails the check. A hash the chain had between two releases fails it too, as does
  any in the history of a chain new since the base. Both definitions, the base's and the
  tree's, are parsed with the document's schema before they're hashed: a malformed one is a `FAIL`
  line naming the folder, the file and the field. The base's `chain.json` is read for its `hash`
  alone, so a field `chain.json` gains later never refuses an older base. A folder `loadChains`
  can't take is a `FAIL` line of its own, and the others still get their verdicts.
- **The vectors** (the runner's vectors suite, `tests/chain_vectors.cpp`): `test-engine.mjs` reads
  the chain folders of `src-shared/ops/` and of the fixture with `loadChains`, reads them together
  as a document reads its entries, and makes each graph form with the page's own projection
  (`tools/bitsmixer/projection/`, `projectDefinition`; `lib/chain-plan.mjs`). It writes the forms
  and the cases to one file for the runner (`--chain-plan`), which parses the forms with the
  engine's own graph reader: the runner finds no folder and builds no form of its own, so it runs
  what the page sends. What it can't run is only what the engine can't. Each case runs as one
  instance: on whole chunks, on slices of small pieces, and natively on the thread pool, the same
  results each time. Its outputs and errors are compared by the op vectors' code (`vectors.h`:
  `sameOutput`, `errorMatches`, with an error's values and `<prefix>.*`). An error case expects
  the error from every Chain output. The report's lines (`"op": "chain <id>"`) are compared native
  against WebAssembly by `compare-reports.mjs`. No chunk-boundary or fuzz target: those are the
  inner ops'.
  - `--op <id>` runs that op's vectors and the vectors of every chain whose graph form, or a
    nested chain's, has an op node of that id: the sheet's ops and the ones the projection adds (a
    converter's, a List input's `list.make.lines`, a Tree pin's, a Check's, a renamed op's new id).
    Every chain is projected to tell.
  - `--chain <id>` runs that chain's vectors alone: `test-engine.mjs` passes the runner
    `--plan-only` (the plan's chain vectors, no op vectors and no other suite's cases), and only
    the chain and the chains inside it are projected. With `--op` too, the op's vectors run as
    `--op` runs them, and the one chain's vectors.
  - The plan is made only when the vectors suite runs (`test-engine.mjs` imports `chain-plan.mjs`
    then): the projection needs the npm packages, which the other suites and the format corpus
    don't.
  - A folder no reader can take (a file that isn't JSON, no id, an id another root's folder has, a
    folder with `op.json` too, a definition the reader refuses, a graph form that fails) is a run
    with its problem: the runner says `FAIL <folder>: <file>: …` and counts it, whatever the
    selection. An unknown `--chain` is one `FAIL` line and exit status 2, before the runner.
  - A case gives a `list<T>` Chain input a `{ "list" }` value and a scalar one a single value;
    the other way round is refused with words.
  - `lib/chain-plan.test.ts` holds the selection, the clean failures and the engine workflow's
    paths (every module the plan imports) in Jest.
- **One walker** finds the folders for the JavaScript and TypeScript code:
  `tools/bitsmixer/op-folders.ts` (`findOpDirs`, `findChainDirs`, `loadChains`), which
  `lib/ops.mjs` loads through Node's type stripping and Jest's ops module, the tests and the Node
  oracles import. The chain folders have no other. The C++ runner's op vectors and the Python
  oracles, which can't load it, read the op folders on their own.
- **The page** (`engine/builtin-chains.ts`): `import.meta.glob` over the folders' `chain.json` and
  `definition.json`, each chain as its document entry (`chain-entry.ts`: the definition with the
  id, hash, history and the card from `chain.json` and the English texts). The texts come from the
  ops module, where the op texts' builder merged them under `tools.bitsmixer.chains.<id>`, so a
  chain's `texts.en.json` is bundled once. While no chain ships, both globs are empty.

**The test fixture** (`src-shared/ops-fixtures/chains/`):

- `encode.fixture.reverse-hex` (Reverse, then upper-case Hex) inside
  `encode.fixture.xor-reverse-hex` (XOR with the promoted Key, through a reroute into the inner
  chain, and the XOR's bytes as a second output);
- `encode.fixture.conversion`: a converter chip (Encode text at UTF-16LE), a Number input wired to
  Slice's start, a bypassed Reverse, a Hex encode repeated twice, a List input read by a Tree pin,
  and a Check, each feeding a Chain output;
- `encode.fixture.limited`: the reverse-hex chain inside, with the instance's `maxInput` limit, and
  a vector expecting `limitInput` with its values.

The check, the loader, the version rule and the runner run on it; Jest refuses a broken copy of the
nested pair for each of the check's rules. Each path of the conversion fails its chain's vectors
when the projection drops it. `scripts/bitsmixer/chain-fixture-oracle.mjs` computes every case's
expected value with Node's Buffer and crypto alone, outside the engine and the projection, and
checks the vectors files against it.

## The checks, and how to run them locally

Every check is a script in `scripts/bitsmixer/`. The workflow `.github/workflows/bitsmixer-engine.yml`
runs the same scripts on pull requests into `master` and the `release/**` branches.

| Check | Command |
| --- | --- |
| Build the engine (natively) | `node scripts/bitsmixer/build-engine.mjs --build <dir> --vcpkg <vcpkg>` |
| The vectors, chunk boundaries, determinism, sizes, seeks, budgets | `node scripts/bitsmixer/test-engine.mjs --build <dir> --report native.jsonl` (`--op <id>`: one op and the chains whose graph forms run it; `--chain <id>`: one built-in chain alone) |
| The same in WebAssembly | `build-engine.mjs --build <wasm dir> --wasm --emsdk <emsdk>`, then `test-engine.mjs --build <wasm dir> --report wasm.jsonl` |
| Native and WebAssembly, byte for byte | `node scripts/bitsmixer/compare-reports.mjs native.jsonl wasm.jsonl` |
| The spec, the texts, the vectors files | `npx jest src-shared/typescript/tools/bitsmixer` and `node scripts/bitsmixer/write-op-schema.mjs --check` |
| The vectors' expected outputs, outside the engine | `python -I scripts/bitsmixer/op-oracle.py` and `node --openssl-legacy-provider scripts/bitsmixer/op-oracle.mjs` (`--write` fills in hashes); the fixture chains' `node scripts/bitsmixer/chain-fixture-oracle.mjs`; Parse JSON's `python -I scripts/bitsmixer/json-oracle.py`, the pins' `python -I scripts/bitsmixer/pin-oracle.py`; Parse YAML's and Parse TOML's `python -I scripts/bitsmixer/yaml-oracle.py` and `python -I scripts/bitsmixer/toml-oracle.py` (`--report <report.jsonl>` checks the suites' lines, `--graphs` the graph scenarios); Parse XML's `python -I scripts/bitsmixer/xml-oracle.py` and `python -I scripts/bitsmixer/xml-suite.py --report <report.jsonl>`; XPath's `python -I scripts/bitsmixer/xpath-oracle.py` (`--report`, `--graphs`); Parse HTML's `python -I scripts/bitsmixer/html-records.py` (the made records and the texts both readers decode), CSS's `python -I scripts/bitsmixer/css-oracle.py` (`--report <report.jsonl>` checks the runner's `css` lines), the named references' files `python -I scripts/bitsmixer/gen-html-entities.py --check`; the conversions' `python -I scripts/bitsmixer/convert-oracle.py` (`--write` writes `graphs/convert.json` and the made vectors; `--report <report.jsonl>` reads the round trips' TOML with tomllib); the lists' `python -I scripts/bitsmixer/list-oracle.py`, `number-oracle.py` and `values-oracle.py` (`--write` writes their vectors and `graphs/values.json`; the check compares them as JSON values) |
| The charcode and escape ops' vectors and examples | `python -I -B scripts/bitsmixer/escapes-oracle.py --check` (`--write` writes the vectors and their input file) |
| Normalise Unicode's and Remove Diacritics' vectors and examples, and the oracle on NormalizationTest.txt | `python -I -B scripts/bitsmixer/normalize-oracle.py --check` (`--write` writes the vectors and their input file) |
| Filter bytes', Remove ANSI's, Change IP format's and MIME header decode's vectors and examples, and the charset names against Python's codecs | `python -I -B scripts/bitsmixer/filter-ansi-ip-mime-oracle.py --check` (`--write` writes the vectors) |
| Parse P-list's vectors, their files and examples, with plistlib reading every accepted case | `python -I -B scripts/bitsmixer/plist-oracle.py --check` (`--write` writes them) |
| Read PQ key's vectors and the facts of its parts | `python -I -B scripts/bitsmixer/pq-key-oracle.py` (checks; `--write` writes them; `--engine <build> --scratch <dir>` reads keys from BinEye's own ops) |
| Fields records against the page's reader | `node scripts/bitsmixer/fields-agree.mjs --build <dir> --dump <empty folder>` (it runs the model test with `BM_FIELDS_DUMP`) |
| The Unicode tables | `python -I scripts/bitsmixer/gen-unicode.py --check` (without it, writes `text/unicode_tables.inc`) |
| The hashes', checksums', HMAC's and KDFs' vectors | `python -I scripts/bitsmixer/hash-oracle.py` (checks; `--write` writes the made cases, `--standards <dir>` the standards' from their downloaded files) |
| Argon2's and Argon2 verify's vectors and examples | `python -I -B scripts/bitsmixer/argon2-oracle.py` (checks with OpenSSL's command line, 3.2 or later; `--write` writes them) |
| Open key's and Open PKCS #12's vectors and examples | `python -I -B scripts/bitsmixer/key-files-oracle.py` (`--write` writes them; `--make keys` and `--make stores` make the files again, on Windows) |
| Checksum's, Luhn's, CMAC's, BCD's, LEB128's and Parse TLV's vectors | `python -I -B scripts/bitsmixer/protocol-oracle.py` (checks; `--write` writes them, `--cavp <dir>` CMAC's from NIST's files) |
| The passwords' vectors, and Generate password's with its examples | `python -I -B scripts/bitsmixer/password-oracle.py --check` (without it, writes them; `--draws <file>` says whether passwords that were made, one a line, have each character at each place as often as they should) |
| The passwords' rules and words for C++ | `node scripts/bitsmixer/gen-password.mjs --check` (without it, writes `password/rules.inc` and `words.inc`) |
| The hashes' speed (never in CI) | the runner's `--bench-hash <out.json> [--bench-mib <n>]` |
| The ciphers' vectors | `python -I scripts/bitsmixer/cipher-oracle.py` (checks every case of AES, ChaCha20 and ChaCha20-Poly1305 with its own AES, GCM, ChaCha20 and Poly1305; `--write` writes the made cases, `--standards <dir>` the standards' from their files) |
| The post-quantum ops' vectors | `python -I scripts/bitsmixer/pq-vectors.py` (checks the files, and works out SLH-DSA's and X25519's values again with `slhdsa_x25519.py`, about a minute and a half; `--acvp <dir>` writes ACVP's subsets, `--rfc <dir>` RFC 7748's, `--write` the made cases) |
| The ciphers' and the PQ ops' speed (never in CI) | the runner's `--bench-cipher <out.json> [--bench-mib <n>]` |
| The compression ops' vectors | `python -I scripts/bitsmixer/compress-oracle.py` (checks every decompress case with Python's `zlib`, `gzip`, `bz2`, `lzma` and its own zstd reader; `--write` writes the made cases, `--standards <dir>` the formats' test files; `--outputs <dir>` decompresses the compressors' outputs, written by the runner to `BM_COMPRESS_OUT=<dir>`) |
| The vectors of Pixels to bytes' formats and of Encode image's BMPs, and those BMPs read by Decode image | `python -I -B scripts/bitsmixer/formats-oracle.py --check` (`--write` writes them; `--others` compares with numpy and Pillow, `--windows` with Windows' own decoder) |
| The vectors, examples and graph scenario of the ops that work out new values for a picture | `python -B scripts/bitsmixer/filter-ops-oracle.py --check` (`--write` writes them; needs numpy and Pillow) |
| The vectors, examples and graph scenario of the ops inside a picture | `python -B scripts/bitsmixer/picture-ops-oracle.py --check` (`--write` writes them; needs numpy and Pillow) |
| The vectors, examples and graph scenario of the ops on two pictures and Histogram | `python -B scripts/bitsmixer/compare-pictures-oracle.py --check` (`--write` writes them; `--windows` compares the model with BitBlt; needs numpy and Pillow) |
| Entropy's, Byte frequency's and Strings' vectors | `python -I scripts/bitsmixer/analyse-oracle.py` (`--write` writes them) |
| The compression ops', Entropy's, Byte frequency's and Strings' speed (never in CI) | the runner's `--bench-compress <out.json> [--bench-mib <n>]` |
| The archive ops' vectors | `python -I scripts/bitsmixer/archive-oracle.py` (checks that the vectors, their archives and `graphs/archive.json` are what it writes, from Python's zipfile and tarfile; `--write` writes them, `--frames <dir>` rebuilds `ours.zip` from the runner's `BM_COMPRESS_OUT`) |
| The archive ops' speed (never in CI) | the runner's `--bench-archive <out.json> [--bench-mib <n>]` |
| 7z's and RAR's vectors | `python -I scripts/bitsmixer/archive-7z-rar-oracle.py` (checks that the vectors and `graphs/archive-7z-rar.json` are what it writes from `scripts/bitsmixer/archive-tools/7z-rar.json`; `--write` writes them; `--make <libarchive's test folder>` makes the archives with 7-Zip on Windows and records its listings and extractions) |
| The versions | `node scripts/bitsmixer/check-version-bump.mjs` (against the last release's tag) |
| Every public op's examples and captions | `node scripts/bitsmixer/check-op-docs.mjs` (in `npm run check`) |
| No side effects in pure ops | `node scripts/bitsmixer/check-op-imports.mjs --build <dir>` |
| Fuzz targets (libFuzzer + AddressSanitizer) | `build-engine.mjs --build <fuzz dir> --fuzz`, then `node scripts/bitsmixer/fuzz.mjs --build <fuzz dir> --all --seconds 60` (or `--base <ref>`: only what changed, below) |
| The WebAssembly size | `node scripts/bitsmixer/wasm-size.mjs --work <dir> --emsdk <emsdk> --base <ref>` (against the ref's engine) or `--all` (every op's share, about one build each) |
| The store and the evaluator from several threads | `test-engine.mjs --build <dir> --suites concurrency --scale 1` |
| Under ThreadSanitizer or AddressSanitizer (clang or gcc) | `CC=clang CXX=clang++ build-engine.mjs --build <dir> --sanitize thread` (or `address`), then `test-engine.mjs --build <dir> --suites core,vectors,graphs,concurrency` |
| The overlay ports (OpenSSL, zstd) against vcpkg's, and libarchive's source against its release | `node scripts/bitsmixer/check-vcpkg-overlays.mjs --vcpkg <vcpkg> [--libarchive-tarball <its .tar.gz>]` |
| The benchmarks (never in CI) | `node scripts/bitsmixer/bench-engine.mjs --build <dir> --work <dir> --json <file>` |
| The web worker's self-test (WEB.md; never in CI) | `build-web-selftest.mjs --out <page dir> --build <wasm dir>`, then `web-selftest.mjs --page <page dir> --out out.json --work <dir> --browser chrome` (or `firefox`, `vscode`) |
| Licenses | `node scripts/bitsmixer/check-licenses.mjs --vcpkg <vcpkg>` |
| Third-party notices | `node scripts/third-party-notices.mjs --check` (and `--native --vcpkg <vcpkg>`) |
| Format | `node scripts/bitsmixer/check-format.mjs` (`--fix` rewrites) |

What the test runner checks on every vector case:

- **vector:** the output, or the error with its values, is the expected one.
- **determinism:** a second run gives the same bytes and the same structural key.
- **chunks:** the result is the same in every one of these cases:
  - a streaming op's input fed in 1-byte, 7-byte, 4 KiB and random pieces;
  - the input as a rope of uneven chunks;
  - a store of 4 KiB chunks.
- **size:** the output agrees with `outputSize`.
- **seek:** a seekable op's windows equal the same windows of the full output, and a whole op's
  window size is the output's.
- **budget:** a case with its own budget stays within it (natively; WebAssembly has no spill yet, so
  there a case's budget is its own only from 256 MiB up, which needs no spill: scrypt's refusals,
  which name it).

And every op folder's `roundtrips.json` ("How to add an op"): random bytes of each size there and
back, unchanged.

The graph suite (`--graphs`, in the default run):

- **the graph scenarios**, `src-shared/ops/graphs/*.json`: a graph, then steps (requests, several
  requests at once, edits, a cancel during a run), each with what it must give: the outcome, the
  bytes (as hex, text or a SHA-256), the size, the error and the node it came from, the cut, each
  node's state, and the runs, hits, seeks and fused runs counted since the step before. A scenario
  can instead expect its graph to be refused. Each runs on both executors, with the same results;
  the report has the sliced run, compared between native and WebAssembly like the vectors. Large
  expected values come from Node, never from the engine (`scripts/bitsmixer/graph-oracle.mjs`);
  generated inputs (`lazy`) are read on demand, so a 2 GiB input costs nothing until it's read;
- **the evaluator's own tests:** states while a run goes (waiting on another node, progress), a pump
  that stops at its budget, priorities, a stale request, a pinned window under pressure; and the
  orders between threads that once lost a request, forced with `EvaluatorHooks` (a test blocks a
  slice as it starts or ends): a request while a cancelled run is in its slice, a waiter published to
  during its slice, and an input a failed fused run gave up;
- **every op's examples** (`examples.json`, "An op's examples"): each a scenario of its own,
  named in the report by the op's id and the example's id;
- **the trimmed OpenSSL's algorithms**: the same set on every platform.
- **the lists** (also alone with `--lift`): the lifting rule generated from every op's
  vectors, and its edges ("The lists' proofs" above);

The container suite (`--container`, in the default run): 66 checks of the container and
the session's document commands (DOCUMENT.md, "Tests"), the same natively and in WebAssembly; each
check is a report line (`op: "container"`), compared between the two. `BM_KEEP_CONTAINERS=<dir>`
keeps the files it writes (the outside tools' samples).

The concurrency suite (`--concurrency`, opt-in): eight threads on the store and the value pool, then
six threads of requests (random windows, pins, priorities, cancels) on the evaluator while another
thread edits the graph, both in budgets small enough that everything spills and is evicted. Every
byte read back is checked. It's what the sanitizer builds run. A ticket late by 30 s fails it at once
and prints the evaluator's state (`Evaluator::describe()`: every job and its phase, every run with
its job, readers, waiters and tickets); a watchdog ends the process if the shutdown then takes over
90 s, so a hang shows as this test's failure, not as CI's deadline.

### The wasm job's sizes

`bitsmixer-engine.yml`'s `wasm` job ends with "The engine's size" (`wasm-size.mjs`): the engine's
`.wasm` (`bm-engine-wasm`) with every op, gzipped, and what changed in it. The job's own build is
taken as it is (`--built`).

- **On a PR**, the engine is compared with the base's (`--base`: the PR's, or the manual run's): one
  build more at most, however many ops changed.
- **The same code: no build.** The base's engine isn't built when no C++, CMake or library file
  changed, comments aside (`engineCodeChanges` in `lib/changes.mjs`), and the generators write the
  same op table and descriptions from both trees. An `op.json` change that only the page reads
  (Generate's byte count) is such a one.
- **Which op it is** is measured only when the engine grew by more than the limit: a build without
  each op whose own files changed (`changedOps`), its share being the size with every op minus the
  size without it.
- **Finished `.wasm` files are compared, not object files:** the linker drops what nothing reaches,
  takes parts of the libraries and shrinks the result.
- **Every op** (`--all`, also the engine with no op, the core): the manual run's input
  `sizes: all`, about 85 minutes:
  `gh workflow run bitsmixer-engine.yml --ref <branch> -f sizes=all` (add `-f runners=self` for the
  self-hosted runners).
- **The 100 KB limit:** growth over 100 KB gzipped, the engine's or an op's share, is listed ("needs
  the size-ok label"); the table goes to the run's summary.
- **The job's timeout:** on the self-hosted runner 30 minutes (150 with `sizes: all`), on GitHub's
  180 (360).

### The fuzz job

`bitsmixer-engine.yml`'s `fuzz` job runs `fuzz.mjs`. It fuzzes only what changed, because a
target per op for 60 s, one after another, grows past any job's timeout as ops are added (48 ops
would take about 50 minutes), and every other Linux job waits behind it on `bineye-linux`.

- **What changed** is compared as the version check compares (`scripts/bitsmixer/lib/changes.mjs`,
  which both use): against `master` as it was a day before, or
  the manual run's `base`, with the working tree's files.
  - An op whose folder changed: that op, for 60 s.
  - The engine's core, the fuzz harness (`tests/fuzz_op.cpp`, `fuzz.mjs`, `lib/`), the build
    (`src-shared/cpp/CMakeLists.txt` and the libraries', the generator), the vcpkg ports, the manifests or the
    workflow: every op, for 10 s.
  - Nothing of these: the job ends after its first step, `fuzz.mjs --plan`, without building.
- **In parallel:** on the self-hosted runner up to 12 targets at once, fewer when their children
  (`-fork=2` in the long run) would take more than half the runner's cores, or more than half its
  free memory at 2 GiB each (`bineye-linux`, the user's workstation, has run 7 at once). GitHub's
  runner has 4 cores and 16 GB for the job alone: 4 targets at once, 2 in the long run, so 4
  processes and 8 GiB at most. Each process has `-rss_limit_mb=2048`, and each target a deadline of
  its time plus 2 minutes.
- **The corpus is kept** per op between runs: on the self-hosted runner beside its vcpkg cache
  (`/home/runner/cache/bitsmixer-fuzz-corpus/<op>`), on GitHub's runners in the Actions cache. A run
  reads it with the op's seeds, its new inputs are merged in with `-merge=1`, and the oldest files
  go until the op's corpus is under 16 MiB.
- **An op's target** (`tests/fuzz_op.cpp`) takes its parameters, the cut of its input and the
  input from the fuzzer's bytes. An op with several inputs gets one byte per input but the last,
  saying how much of the rest that input takes (Concat's `a`, then `b`); an op with none gets only
  its parameters, and one that holds JSON (Fake data's fields) all the bytes left. Each run has the engine's time limit, 1 s: parameters that are slow by
  design (scrypt's r and p, PBKDF2's iterations and lengths) end the run as `limitTime`, an expected
  refusal, rather than as libFuzzer's `-timeout`.
- **A crash's input** (and the run's JSON, written after each target) is uploaded as the artifact
  `bitsmixer-fuzz-crashes`, when a target failed and when the job was stopped, by its limit or by
  hand: a stopped job isn't a failed one to `failure()`, so the step asks `cancelled()` too.
- **When it runs:** every night but Sunday's from `master`, on what changed in the last day, and by
  hand on any branch; not on pull requests.
- **The weekly long run:** a `schedule` (Sundays) fuzzes every op with `-fork=2` in **240 minutes in
  all** (`fuzz.mjs --total-minutes 240`), inside the job's limit of 300 (360 on GitHub's runners):
  the rest is for the build (a minute and a half with ccache) and the last merges. It runs from `master`, and no other job.
  - **Each op's share** (`scripts/bitsmixer/lib/fuzz-time.ts`): as many come after each other as the
    ops divided by how many run at once, rounded up, and each such round gets an equal part of the
    time, less 15 s for the op's start and its corpus merge (8 s on average in a long run, a minute
    at most). With 265 ops, 7 at once: 38 rounds, so 363 s each. Ten minutes each would be 6 hours
    20 minutes before any merge.
  - The plan is printed before anything runs. Each op asks for its share again as it starts, from
    the time that is left, so merges that took longer make the next ones shorter, never the run
    longer. Too few minutes for 10 s each are refused, with how many it takes.
  - More ops make each share smaller; the run still ends on time. A **manual run with `minutes`**
    gives each op that long, whatever that comes to.

**A repeating node** is a target beside the ops, `repeat` (`tests/fuzz_repeat.cpp`,
above in "Repeat"). It runs with every op when the core changes, and alone when its harness changes;
`--op repeat` runs it.

**JSONPath and the record** are a target beside the ops too, `jsonpath` (`tests/fuzz_jsonpath.cpp`,
`bm-fuzz-jsonpath`): the fuzzer's bytes up to the first zero byte are a query, the rest a
JSON document; the query is parsed, the document read into a record, the query run with normalized
paths, and the first container found written as a sub-record. It runs with every op when the core
changes, and with the `parse.*` ops when `record/` changes; `--op jsonpath` runs it.

**Parse XML and XPath** are two targets beside the ops, `xml` and `xpath` (`tests/fuzz_xml.cpp`,
built as `bm-fuzz-xml` and `bm-fuzz-xpath`; above in "The XML vectors and suites"). They
run as `jsonpath` does; `--op xml`, `--op xpath` run them.

**Parse HTML and CSS selectors** are two targets beside the ops, `html` and `css`
(`tests/fuzz_html.cpp`, built as `bm-fuzz-html` and `bm-fuzz-css`; above in "The HTML
vectors and suites"). They run as `xml` does; `--op html`, `--op css` run them.

**Lists and the run per item** are a target beside the ops, `list` (`tests/fuzz_list.cpp`,
`bm-fuzz-list`; above in "The lists' proofs"). It runs with every op when the core
changes, and alone when its harness changes; `--op list` runs it.

**The image value and its ops** are a target beside the ops, `image` (`tests/fuzz_image.cpp`,
`bm-fuzz-image`; above in "Images"). It runs with every op when the core changes, and alone when its
harness changes; `--op image` runs it. So is **the SVG drawing**, `svg` (`tests/fuzz_svg.cpp`, `bm-fuzz-svg`).

**The regex engine and the text ops** are two targets beside the ops, `regex`
(`tests/fuzz_regex.cpp`, `bm-fuzz-regex`) and `text` (`tests/fuzz_text.cpp`, `bm-fuzz-text`; above
in "The text ops' proofs"). They run with every op when the core changes, and alone when `text/` or
their harnesses change; `--op regex` and `--op text` run them. Their seeds are the templates on
their own texts, and made texts of each op.

**The numbers** are a target beside the ops, `number` (`tests/fuzz_number.cpp`, `bm-fuzz-number`;
above in "Numbers"). It runs with every op when the core changes, and alone when its harness or the
number bridges change; `--op number` runs it.

**The hashes, HMAC and the checksums** are a target beside the ops, `hash` (`tests/fuzz_hash.cpp`,
`bm-fuzz-hash`; above in "Hashes, checksums, HMAC and the KDFs"). It runs with every op
when the core changes, and alone when its harness, `hash/` or the `hash.*` ops change; `--op hash`
runs it.

**The ciphers and the post-quantum ops** are a target beside the ops, `cipher`
(`tests/fuzz_cipher.cpp`, `bm-fuzz-cipher`; above in "AES, ChaCha20 and the AEADs"). It
runs with every op when the core changes, and alone when its harness, `bineye/cipher/` or the
cipher, `pq.*` and X25519 key agreement ops change; `--op cipher` runs it.

**The JWT ops** are a target beside the ops, `jwt` (`tests/fuzz_jwt.cpp`, `bm-fuzz-jwt`; above in
"JSON Web Tokens"). It runs with every op when the core changes, and alone when its harness,
`src-shared/ops/token/` or `bineye/pki/` (its PEM reader) changes; `--op jwt` runs it. Its seeds:
tokens of each algorithm and each refusal's shape, keys of each form, payloads and headers.

**The keys and certificates ops** are a target beside the ops, `pki` (`tests/fuzz_pki.cpp`,
`bm-fuzz-pki`; above in "Keys and certificates"): hostile bytes into Parse ASN.1 (whole
and in pieces the same), PEM decode then PEM encode then decode again (the same bytes and label),
PEM encode then decode, OID decode then encode and encode then decode (the same bytes, the same
text), Parse X.509 and Public key (a record or their errors; the key's PEM read back is its DER).
It runs with every op when the core changes, and alone when its harness, `bineye/pki/` or one of
the seven ops changes; `--op pki` runs it. Its seeds: the vectors' certificates, CSR, CRL and keys,
PEM and DER, in each mode, and OIDs.

**The compression ops** are a target beside the ops, `compress` (`tests/fuzz_compress.cpp`,
`bm-fuzz-compress`; above in "Compression, Entropy and Strings"). It runs with every op
when the core changes, and alone when its harness, `bineye/compress/` or the compression ops
change; `--op compress` runs it.

**The Check monitor's byte ops** are a target beside the ops, `check` (`tests/fuzz_check.cpp`,
`bm-fuzz-check`; above in "The Check monitor's ops"). It runs with every op when the core
changes, and alone when its harness or Equal, Contains bytes or Is valid UTF-8 change; `--op check`
runs it.

**The charcode and escape ops** are three targets beside the ops, `charcode`, `string-escape` and
`unicode-escape` (`tests/fuzz_escapes.cpp`, built as `bm-fuzz-charcode`, `bm-fuzz-string_escape`
and `bm-fuzz-unicode_escape`; above in "Charcode and escapes"). Each runs with every op
when the core changes, and alone when its harness, `text/utf8_reader.h` or its two ops change;
`--op charcode` (and the others) runs it.

**The conversions** are a target beside the ops, `convert` (`tests/fuzz_convert.cpp`,
`bm-fuzz-convert`; above in "The conversions' proofs"). It runs as `xml` does; `--op
convert` runs it.

**Parse YAML and Parse TOML** are two targets beside the ops, `yaml` and `toml`
(`tests/fuzz_structured.cpp`, built twice as `bm-fuzz-yaml` and `bm-fuzz-toml`; above in
"The vectors and the suites"). They run as `jsonpath` does; `--op yaml`, `--op toml` run them.
**Parse JSON's dialects** are the target `json5` (`tests/fuzz_structured.cpp` again, built as
`bm-fuzz-json5`): its first byte picks the dialect. All three structured targets check
the comments: the table is what the parser found, in file order, inside the source, each starting
with its marker, and the Comments output holds as many strings with the same ranges.
Their seeds are the suites' files and the made vectors. On MSVC the fuzz builds turn off the
standard library's AddressSanitizer annotations (`_DISABLE_STRING_ANNOTATION`,
`_DISABLE_VECTOR_ANNOTATION`): vcpkg's ryml isn't built with ASan, and a `std::string` crossing
into it would mismatch.

**The container's reader** is a target beside the ops, `container` (`tests/fuzz_container.cpp`,
`bm-fuzz-container`): its first byte picks the file: patches to a valid container it
builds once, the bytes themselves, or the valid container with the bytes appended (a torn tail).
It opens the file read-only (the manifest, every entry's head), then writable, and saves once: no
crash, no leak, no hang, no exception but a `ContainerError`. It runs with every op when the core
changes, and alone when its harness changes; `--op container` runs it.

Locally: `node scripts/bitsmixer/fuzz.mjs --plan --base <ref>` says what a PR into `<ref>` would
fuzz; `--build <fuzz dir> --base <ref>` runs it, `--all` every op, `--op <id>` one, with
`--corpus <dir>` to keep the corpus and `--total-minutes <n>` to give the whole run a time.

### Benchmarks

`bench-engine.mjs` runs `bm-engine-bench`, never in CI. It writes a 2 GiB Base64 file and, on the
run file → Base64 decode → AES-CBC decrypt → Reverse, measures 14.5.2's targets: a preview of
64 KiB (under 100 ms) and a cancel (under 50 ms), five times each from a fresh evaluator; then a rerun
after an edit (Base64 is a hit, AES-CBC and Reverse rerun) and its undo (a hit), and the same run on
1 GiB in a 16 MiB budget. It needs about 2.5 times the input's size free in its work folder, and
removes what it wrote.

What the builds need:

- **CMake and Ninja**, and a C++20 compiler: MSVC from Visual Studio, clang or gcc 12 or newer (gcc 11
  leaks the members already made of a braced struct when a later one throws).
- **vcpkg** at the baseline of `vcpkg-configuration.json`. The engine's packages are the `engine`
  feature: xxhash, blake3, openssl, nlohmann-json and ryml (rapidyaml 0.16.0, without its default
  callbacks; it brings c4core), among others; Generate QR's encoder is nayuki-qr-code-generator
  (1.8.0, MIT).
- **Node, at build time:** CMake runs the op table's generator with it. Set `BM_NODE` when Node
  isn't on PATH. The type-stripping scripts (`gen-op-texts.mjs`, `write-op-schema.mjs`) need Node
  22.18 or later.
- **For WebAssembly:** Emscripten 7.0.0 (`EMSDK`).
- **For the fuzz targets:** MSVC, or clang (`CC=clang CXX=clang++`).
- **For the sanitizer builds:** clang or gcc. On Linux the runner then runs with address
  randomisation off (`setarch -R`), as the fuzz targets do: sanitizers before LLVM 18 can die as
  they start on kernels that randomise with 32 bits.

**The desktop app:** the root `CMakeLists.txt` builds the engine and its desktop host (HOST.md)
when `BINEYE_ENGINE` is on, and adds the `engine` feature to vcpkg's install. It's on by default, so
every desktop build needs Node; with it off, the desktop app builds without BitsMixer and needs no
Node.

# BitsMixer's engine

The engine is the C++ library that holds BitsMixer's data and runs its operations ("ops"). The same
code is built natively (Windows, macOS, Linux) and to WebAssembly. This page covers what exists
today: the layout, the op interface, how to add an op, and the checks.

Not built yet: the evaluator and the cache (which run graphs of ops), and the hosts (the desktop's
engine process, the web worker, VS Code).

## The layout

```
src-shared/
  cpp/engine/
    CMakeLists.txt     the library, its test runner, the fuzz targets, the WebAssembly builds
    core/              the store, ropes, hashing, the op interface, parameters, the runner
    tests/             the test runner (core tests, vectors, generic checks), the fuzz target
    triplets/          the vcpkg triplet of the WebAssembly build
  ops/
    op.schema.json     the JSON Schema of op.json (generated: don't edit)
    engine.texts.en.json   the engine's own error texts
    <category>/<op>/   one folder per op: op.json, the C++ code, texts.en.json, vectors/
  typescript/bitsmixer/    the zod schema of op.json, the texts module's builder, their tests
scripts/bitsmixer/     the generators and the check scripts
```

Generated code goes to the build folder, never into git:

- **the op table** (`bm_ops_gen.h`, `bm_ops_table.cpp`), made from every `op.json` and `texts.en.json`
  by `scripts/bitsmixer/gen-op-table.mjs`, which CMake runs at build time;
- **the texts module**, one TypeScript object of every op's texts, made by
  `scripts/bitsmixer/gen-op-texts.mjs`. The app's i18n will import it when the UI exists.

### The core

| File | What it is |
| --- | --- |
| `store.h` | The chunk store: immutable chunks of 1 MiB under one memory budget, an LRU, and spill to disk. Going over the budget is a `LimitError`, never a crash. |
| `rope.h` | A value's bytes: a rope of pieces of chunks. Slicing and concatenating copy no bytes. A rope's key is structural: the chunk hashes, offsets and lengths of its pieces. |
| `hash.h` | The chunk hash (xxh3-128 under a random secret made per launch) and key hashing (BLAKE3). The secret and the chunk hashes never leave the engine. The hash algorithm's id is part of every key. |
| `value_pool.h` | Whole values kept for later. Under pressure the store asks the pool to drop values whole, least recently used first, never a held one. |
| `chunk_sink.h` | The only way an op writes output. It cuts the output into chunks from its start, seals them (the store hashes them), and enforces the output's budget. |
| `op.h`, `op_spec.h`, `params.h`, `errors.h` | The op interface, below. |
| `run.h` | Runs one op on values: checks the parameters, reads wired parameters, enforces the constraints and limits, and drives the op by its shape. |
| `platform.h` | The two platform seams: files (paths natively, handles on the web later) and the chunk pool. Nothing else calls the OS. |

The store's rules:

- **Inputs** are read with plain reads into budgeted chunks, never memory-mapped. An input's chunk is
  dropped as soon as nothing pins it, because the OS keeps the file in its cache.
- **Spill** goes to one file per store, which is deleted on close (Windows) or unlinked (POSIX). The
  file sits in a folder of its own with a lock file. Opening a store removes the folders of stores
  that are gone (a crash, a power cut).
- **The disk cap** (`spillLimit`) bounds the spill. When neither memory nor spill has room, whole
  values are dropped through the value pool.
- **WebAssembly** runs the store in memory only, behind the same interface. Spill to OPFS comes with
  the web host.

## The op interface

An op is one class, made by the generated table for its id. The table gives it its spec.

```cpp
#include "bm_ops_gen.h"   // the generated header: bm::ops::<op>::Params, errors, port indices
#include "core/op.h"

namespace spec = bm::ops::encode_base64_decode;   // the id with dots and dashes as underscores

class Base64Decode : public bm::StreamingOp {
    void begin(bm::OpContext& ctx) override { p_ = spec::readParams(ctx.params); }
    void push(bm::OpContext& ctx, bm::ByteSpan piece) override { /* ... ctx.out(spec::outputs::out) */ }
    void end(bm::OpContext& ctx) override { /* ... */ }
    spec::Params p_;
};

BM_OP(encode_base64_decode, Base64Decode)
```

- **`WholeOp`** is the default. `run(ctx)` sees its inputs whole, through the rope (`ctx.input(i)`:
  `size()`, `read()`, `span()`), and writes through `ctx.out(i)`. This is safe for any size, because
  the store spills what doesn't fit.
- **`StreamingOp`** is an optimisation the op declares (`"shape": "streaming"`). Its main input
  arrives in pieces of any size (`push`), and its output must not depend on where the pieces are
  cut. The chunk-boundary checks hold it to that.
- **Seekable ops** (`"seekable": true`) give a window of their output without the prefix: a
  streaming op implements `seek` and `beginAt`, a whole op `readWindow`.
- **Parameters are typed.** The generated `Params` struct has one field per parameter: an enum class
  per `enum`, `bool`, `int64_t`, `double`, `std::vector<uint8_t>` for bytes, and `std::string`.
  `ParamSet::validate` has already checked them against the spec: types, enum values, ranges, length
  constraints. A parameter with a `port` can be wired, and then the wire wins.
- **Errors are typed:** `InputError`, `LimitError`, `Cancelled` (`errors.h`). Each carries an i18n
  key and its values, never English.
  - An op throws only the errors its `texts.en.json` names. The generated header has one constant
    for each (`spec::errors::badPadding`), so any other name doesn't compile. Its key is
    `<op id>.errors.<name>`.
  - The engine's own errors (limits, parameters, constraints, cancel) are `engine.errors.<name>`.
- **`ctx.progress`** takes bytes done and the total. **`ctx.checkCancel()`** throws `Cancelled`.
  Check it once per chunk (1 MiB).
- **An op never allocates its output itself, never opens a file, never reads the clock and never
  starts a thread.** The import check refuses those.

## How to add an op

1. **A folder** `src-shared/ops/<category>/<name>/`, where the category is the first part of the id.
2. **`op.json`:** the spec (`"$schema": "../../op.schema.json"` gives editors the schema). The id is
   `<category>.<family>.<name>`, and it's never renamed or reused. Start at `"version": 1`.
3. **`texts.en.json`:** the title, the description, each port's and parameter's label and tooltip,
   each enum value, and each error, with its values as `{{name}}`.
4. **The code:** `<name>.cpp`, against the interface above, ending in `BM_OP(<namespace>, <Class>)`.
5. **`vectors/*.json`:** each file names its `source` (the standard first, `"made": true` for made
   cases). A case has `params`, `in` (by port, or by a wired parameter's id), and either `out` or
   `error` (a key, or `{ "key", "values" }`). Values are `text`, `hex`, `base64`, `file`, or
   `generate` (`random`, `counter`, `base64`). A large expected output is a `sha256`, computed
   outside the engine (`scripts/bitsmixer/vector-oracle.mjs`). A case can set its own memory
   `budget`.
6. **Run the checks** below.

A library comes from vcpkg, in the `engine` feature of `vcpkg.json`, and its license must be on
the allowlist.

**The CyberChef rule** (`bitsmixer.md` 12): standards first. Never copy code, tests or texts from
CyberChef or any other project.

**Version bumps:** when an op's code or the expected result of one of its vectors changes, raise
`version`, because cached results are keyed by it. When the stored parameters change, raise
`paramsVersion` (that needs a migration).

## The checks, and how to run them locally

Every check is a script in `scripts/bitsmixer/`. The workflow `.github/workflows/bitsmixer-engine.yml`
runs the same scripts on pull requests into `feature/bitsmixer`.

| Check | Command |
| --- | --- |
| Build the engine (natively) | `node scripts/bitsmixer/build-engine.mjs --build <dir> --vcpkg <vcpkg>` |
| The vectors, chunk boundaries, determinism, sizes, seeks, budgets | `node scripts/bitsmixer/test-engine.mjs --build <dir> --report native.jsonl` |
| The same in WebAssembly | `build-engine.mjs --build <wasm dir> --wasm --emsdk <emsdk>`, then `test-engine.mjs --build <wasm dir> --report wasm.jsonl` |
| Native and WebAssembly, byte for byte | `node scripts/bitsmixer/compare-reports.mjs native.jsonl wasm.jsonl` |
| The spec, the texts, the vectors files | `npx jest src-shared/typescript/bitsmixer` and `node scripts/bitsmixer/write-op-schema.mjs --check` |
| The version bump | `node scripts/bitsmixer/check-version-bump.mjs --base <ref>` |
| No side effects in pure ops | `node scripts/bitsmixer/check-op-imports.mjs --build <dir>` |
| Fuzz targets (libFuzzer + AddressSanitizer) | `build-engine.mjs --build <fuzz dir> --fuzz`, then `node scripts/bitsmixer/fuzz.mjs --build <fuzz dir> --seconds 60` |
| The WebAssembly size per op | `node scripts/bitsmixer/wasm-size.mjs --work <dir> --emsdk <emsdk>` |
| Licenses | `node scripts/bitsmixer/check-licenses.mjs --vcpkg <vcpkg>` |
| Format | `node scripts/bitsmixer/check-format.mjs` (`--fix` rewrites) |

What the test runner checks on every vector case:

- **vector:** the output, or the error with its values, is the expected one.
- **determinism:** a second run gives the same bytes and the same structural key.
- **chunks:** the result is the same in every one of these cases:
  - a streaming op's input fed in 1-byte, 7-byte, 4 KiB and random pieces;
  - the input as a rope of uneven chunks;
  - a store of 4 KiB chunks.
- **size:** the output agrees with `outputSize`.
- **seek:** a seekable op's windows equal the same windows of the full output.
- **budget:** a case with its own budget stays within it (natively; WebAssembly has no spill yet).

What the builds need:

- **CMake and Ninja**, and a C++20 compiler: MSVC from Visual Studio, clang or gcc.
- **vcpkg** at the baseline of `vcpkg-configuration.json`. The engine's packages are the `engine`
  feature: xxhash, blake3, openssl and nlohmann-json.
- **Node, at build time:** CMake runs the op table's generator with it. Set `BM_NODE` when Node
  isn't on PATH. The type-stripping scripts (`gen-op-texts.mjs`, `write-op-schema.mjs`) need Node
  22.18 or later.
- **For WebAssembly:** Emscripten 7.0.0 (`EMSDK`).
- **For the fuzz targets:** MSVC, or clang (`CC=clang CXX=clang++`).

**The desktop app:** the root `CMakeLists.txt` builds the engine when `BINEYE_ENGINE` is on, and
adds the `engine` feature to vcpkg's install. It's off by default until the desktop host links the
engine; with it off, the desktop app builds as before and needs no Node.

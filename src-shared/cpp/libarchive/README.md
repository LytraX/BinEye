# libarchive's 7z and RAR readers, built from their source

BitsMixer's Extract file decodes a 7z's and a RAR's entries with libarchive's readers (task 147;
`docs/en/architecture/bitsmixer/ENGINE.md`, "7z and RAR"). The archives' indexes are the engine's own
(`bineye/compress/sevenzip.cpp`, `rar.cpp`); libarchive only decodes the data
(`bineye/compress/libarchive_data.cpp`).

## What's here

- `upstream/`: libarchive 3.8.9's own files, byte for byte as its release ships them, and only
  these: the 7z, RAR (1.5 to 4.x) and RAR5 readers, the reading core they link (`archive_read.c`,
  the entry, the strings, PPMd, BLAKE2s), the headers they include, and `COPYING` (BSD-2-Clause).
  No writer, no other format or filter, no disk access.
- `include/bm_libarchive_config.h`: the configuration, by hand, for every platform the engine builds
  on (MSVC; clang and gcc on macOS and Linux; Emscripten). libarchive takes a hand-built one through
  `PLATFORM_CONFIG_H` (`archive_platform.h`), as its Android build does.
- `include/zlib.h`: zlib's calls as the 7z reader makes them (Deflate's inflate, and CRC-32), served
  by the engine's zlib-ng in its own API (`zng_*`).
- `CMakeLists.txt`: the static library `bm_libarchive`, linked by `bineye_shared`.
- `SOURCE.json`: the version, the release tarball and its SHA-512, and each file's SHA-256.

## Why not vcpkg's port

`vcpkg-ports/` cuts vcpkg's own ports down with a block in their `portfile.cmake`
(`check-vcpkg-overlays.mjs` allows nothing else). vcpkg's libarchive port can't be cut down that way:

- **Every format and writer is built.** libarchive's CMake has no switch for a format or for the
  writers. Linked statically, the linker would drop the unused objects, but the desktop's Windows
  triplet (`x64-windows`) builds DLLs, and a DLL keeps them all.
- **It depends on zlib.** Its `vcpkg.json` names `zlib`, which an overlay can't change: a second
  zlib beside the engine's zlib-ng. zlib-ng's compatible API is a switch of its whole build
  (`ZLIB_COMPAT`), so the engine's one zlib-ng gives either zlib's names or its own, and the
  compression ops use its own.
- **Its `license` is null,** which `check-licenses.mjs` refuses.
- **The fuzz targets instrument it** when it's built here, as the engine's own code: the `archive`
  target reaches into its readers.

## How it's held

`node scripts/bitsmixer/check-vcpkg-overlays.mjs --vcpkg <vcpkg>` fails when:

- `SOURCE.json`'s version or SHA-512 isn't vcpkg's libarchive port's at the baseline of
  `vcpkg-configuration.json` (a baseline that moves libarchive fails until these files follow);
- a file of `upstream/` isn't the one `SOURCE.json` names, or isn't named there.

With `--libarchive-tarball <libarchive-3.8.9.tar.gz>` (the release, from the tarball URL in
`SOURCE.json`), it also compares every file with the tarball's own.
`check-licenses.mjs` reads `SOURCE.json`'s license (BSD-2-Clause).

## When libarchive moves

1. Download the new release's tarball (the port's `REF`), check its SHA-512 against the port's.
2. Replace `upstream/`'s files with the tarball's of the same names. A reader may need a file it
   didn't: a link error names its symbol (`--why-extract` with Emscripten's linker lists what's
   pulled in).
3. Write `SOURCE.json` again (each file's SHA-256), and run the check with the tarball.
4. Build the engine natively and in WebAssembly, run the vectors (`archive-7z-rar-oracle.py`'s), the
   fuzz target, and measure the size (`scripts/bitsmixer/wasm-size.mjs`).

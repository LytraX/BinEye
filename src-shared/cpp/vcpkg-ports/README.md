# vcpkg overlay ports of BitsMixer's engine

`vcpkg-configuration.json` names this folder in `overlay-ports`, so vcpkg builds the ports here
instead of its own. Three ports of vcpkg's are here, `openssl`, `zstd` and `curl`, each with one block
added, and two of our own, `libwebp-trimmed` and `zxing-cpp`.

## openssl: trimmed to BitsMixer's algorithms

**Why (the user's decision, 2026-11-17):** BitsMixer's engine links OpenSSL 3 for its hashes,
ciphers and KDFs, natively and in WebAssembly. OpenSSL's default provider references every
algorithm it has, so a static link keeps them all: vcpkg's port adds 725 KB gzipped to the
WebAssembly engine, the trimmed one about 400 KB (task 106's measurement). The trim applies to
**every triplet**, so the desktop and the web offer the same algorithms: an op that works on one
works on the other. The engine's test runner checks that set on every platform (`openssl` in its
report, compared between native and WebAssembly).

**What's kept:** what `bitsmixer-nodes.md` section 6 needs: MD5, SHA-1, SHA-2, SHA-3, SHAKE,
BLAKE2b/s; AES (ECB, CBC, CTR, GCM, CFB, OFB, CCM), ChaCha20, ChaCha20-Poly1305; HMAC, PBKDF2,
scrypt, HKDF; and (task 139) ML-KEM (FIPS 203) and ML-DSA (FIPS 204), which OpenSSL 3.5+ builds by
default: no option names them, and none had to come back.

**Task 146 brought back DES and RIPEMD-160** (`no-des` and `no-rmd160` removed): the DES ops'
Triple DES (DES-EDE3 in ECB, CBC, CFB and OFB; single DES is DES-EDE3 with its key three times,
two-key 3DES K1 K2 K1) and RIPEMD-160 are in OpenSSL 3's default provider. **The legacy provider
stays out** (`no-legacy`, with `no-bf`, `no-md4` and `no-whirlpool`): built into libcrypto
(`no-module`), its table references every algorithm it has, and it cost the web worker 31.4 KB
gzipped against 20.5 KB for this way (11.8 KB for OpenSSL's 3DES and RIPEMD-160, 8.6 KB for the
engine's own MD4, Whirlpool and Blowfish, `src-shared/cpp/bineye/hash/md4.h`, `whirlpool.h`,
`cipher/blowfish.h`; OpenSSL's own low-level MD4, Whirlpool and Blowfish without the provider
cost 27.3 KB). ENGINE.md, "The legacy algorithms", has the measurement.

**Task 212 brought back EC and X25519/X448** (`no-ec` and `no-ecx` removed): the JWT ops'
ECDSA (ES256, ES384, ES512 and ES256K, on P-256, P-384, P-521 and secp256k1) and Ed25519 (EdDSA)
are in the default provider with them. With them came the hybrid groups such as X25519MLKEM768
(no op uses them; they come with EC and X25519, not with an option of their own). The size: ENGINE.md,
"JSON Web Tokens".

**Task 248 brought back SLH-DSA** (`no-slh-dsa` removed), FIPS 205's twelve parameter sets, for the
three SLH-DSA ops. Task 139 had dropped it because no op used it. X25519 needed nothing: it came
with EC and the ECX keys. The size: ENGINE.md, "SLH-DSA and X25519".

**What's dropped:** ARIA, Blowfish (the engine has its own), Camellia, CAST, IDEA, MDC2, MD4 (the
engine's own), OCB, RC2, RC4, RC5, SEED, SipHash, SIV, SM2/3/4, Whirlpool and CMAC (the
engine's own), DH, DSA, CT,
OCSP, CMS, TS, SRP, compression, TLS, DTLS and QUIC, the legacy provider (so single DES, DESX, CFB1
and CFB8 DES, PBKDF1 and the PVK KDF aren't there either), the error strings, file names in errors,
sockets, HTTP, CMP, GOST, async, engines, KTLS and RFC 3779. An op that needs one of them brings it
back here (and its size is measured: `scripts/bitsmixer/wasm-size.mjs`).

### The diff against vcpkg's port

`openssl/` is vcpkg's `ports/openssl` at the registry baseline of `vcpkg-configuration.json`
(`9eec002`, openssl 3.6.5, port-version 2), byte for byte, with one block added to `portfile.cmake`,
between `# BinEye: trimmed` and `# BinEye: end`, after the options every platform shares and before
the platform's own portfile is included:

```cmake
list(REMOVE_ITEM CONFIGURE_OPTIONS enable-capieng enable-ec_nistp_64_gcc_128)
vcpkg_list(APPEND CONFIGURE_OPTIONS
    no-aria no-bf no-camellia no-cast no-idea ... no-quic no-multiblock no-rfc3779 no-sm2-precomp
)
```

- The `no-` options are task 106's measured set. Task 106 put them in the Emscripten branch of
  `unix/portfile.cmake`; here they're in `portfile.cmake`, before the branch, so every triplet gets
  them (Windows's nmake build and the Unix make build both read `CONFIGURE_OPTIONS`).
- `enable-capieng` (Windows's CryptoAPI engine) and `enable-ec_nistp_64_gcc_128` (an elliptic-curve
  speed-up on gcc and clang) are vcpkg's defaults that go. The second stayed out when EC came back:
  a token is one signature, so the curves' speed doesn't matter here, and the build stays the same
  on every compiler.
- **The feature `tls`** is ours, in `vcpkg.json` and in the block: TLS and sockets come back with it,
  for the app's requests on macOS and Linux (`curl` below). On Windows nobody asks for it, and never
  the web engine. Without it the library is what it was.
- Nothing else differs: no patch, no version. `.gitattributes` keeps git from changing the files'
  line endings (vcpkg's patches are whitespace-exact).

`scripts/bitsmixer/check-vcpkg-overlays.mjs` holds it to that, and the engine's workflow runs it:
it fails when the overlay's version isn't the baseline's openssl, when any file but `portfile.cmake`
differs from vcpkg's (in `vcpkg.json` only what the script's `MANIFESTS` names may), when the overlay has a file vcpkg's port doesn't, or when `portfile.cmake`
differs outside the block.

### When the baseline moves

A new baseline in `vcpkg-configuration.json` (with `.github/actions/setup-vcpkg`'s commit, as that
file says) makes the check fail until the overlay follows:

1. Replace `openssl/` with vcpkg's `ports/openssl` at the new baseline (from a vcpkg clone at that
   commit: `git -C <vcpkg> archive <baseline> ports/openssl | tar -x --strip-components=1 -C
   src-shared/cpp/vcpkg-ports`).
2. Put the block back into `portfile.cmake`, at the same place. If vcpkg's port changed its options
   (a new `enable-` default, a renamed `no-` option), adjust the block, and say so in the commit.
3. `node scripts/bitsmixer/check-vcpkg-overlays.mjs --vcpkg <vcpkg at the new baseline>`.
4. Build the engine natively and in WebAssembly and run its tests (`ENGINE.md`, "The checks"): the
   `openssl` line of the report lists the algorithms, the same on every platform.
5. Measure the size (`scripts/bitsmixer/wasm-size.mjs`) and compare it with the last one in
   `ENGINE.md`.

## zstd: without what the ops never reach

**Why (the user's decision, 2026-11-25, task 140 fix 1):** vcpkg's port builds zstd with
`ZSTD_LEGACY_SUPPORT=1`, the decoders of the formats before 1.0 (v0.5 to v0.7, level 5), and
`ZSTD_MULTITHREAD_SUPPORT=1`. BitsMixer's Zstandard ops read and write RFC 8878's frames only: the
decoder lets only a frame's or a skippable frame's magic number reach zstd
(`bineye/compress/zstd.cpp`, `magicMatch`), so an old frame was "not Zstandard" before this overlay
too; and the compressor runs in one thread (`ZSTD_c_nbWorkers` 0). Like the OpenSSL trim, it applies
to **every triplet**.

**What's dropped**, each through zstd's own CMake options (no source patch), and what each saves of
the web worker (`bm-engine-worker.wasm`, gzip -9, each option alone against vcpkg's port as it is):

| Option | Saves, gzipped |
| --- | --- |
| `ZSTD_LEGACY_SUPPORT=0`: the legacy formats' decoders | 24,485 bytes |
| `ZSTD_MULTITHREAD_SUPPORT=0`: the multithreaded compressor (`zstdmt`) and its pool | 6,067 bytes |

Measured and **not kept:** `ZSTD_BUILD_DICTBUILDER=0` saves 4 bytes (the linker drops the
dictionary builder already: nothing calls it), and `ZSTD_BUILD_DEPRECATED` is off in vcpkg's port
already. Macros that aren't build options (`ZSTD_STRIP_ERROR_STRINGS`, `HUF_FORCE_DECOMPRESS_X1` …)
aren't used: they'd change the library's behaviour or speed, not only leave out dead code.

**Same bytes:** the compressor's output doesn't change (neither option touches the single-threaded
compressor), and every vector passes as before.

### The diff against vcpkg's port

`zstd/` is vcpkg's `ports/zstd` at the registry baseline (`9eec002`, zstd 1.5.7, port-version 0),
byte for byte, with one block added to `portfile.cmake`, between `# BinEye: without` and
`# BinEye: end`, before `vcpkg_cmake_configure`:

```cmake
list(APPEND VCPKG_CMAKE_CONFIGURE_OPTIONS
    -DZSTD_LEGACY_SUPPORT=0
    -DZSTD_MULTITHREAD_SUPPORT=0
)
```

`vcpkg_cmake_configure` puts `VCPKG_CMAKE_CONFIGURE_OPTIONS` after the port's own options, so these
win over its `-DZSTD_LEGACY_SUPPORT=1` and `-DZSTD_MULTITHREAD_SUPPORT=1` (CMake takes the last `-D`
of a name), without touching the port's lines. zstd's configure cache shows them
(`ZSTD_LEGACY_SUPPORT:BOOL=0`, `ZSTD_MULTITHREAD_SUPPORT:BOOL=0`).

**The licence and the version:** the overlay keeps vcpkg's `vcpkg.json` as it is (`BSD-3-Clause OR
GPL-2.0-only`; BitsMixer takes the BSD side, as `check-licenses.mjs` and the ops' `library.license`
record), and its version is the baseline's, which `check-vcpkg-overlays.mjs` holds it to. So the
version-bump check, which reads zstd's version from the baseline, still sees a new zstd.

**When the baseline moves:** as for OpenSSL above, with `ports/zstd`: replace `zstd/` with vcpkg's
port at the new baseline, put the block back before `vcpkg_cmake_configure`, run the check, build
and test, and measure.

## curl: HTTP/1.1 and HTTPS alone

**Why:** the desktop app sends the requests a user writes in a document with libcurl
(`src-bin/requests`, HOST.md, "Requests"). It needs HTTP/1.1 and TLS, and none of the rest: what isn't
built can't be reached by an address or a server's answer, and isn't in the installer. Only the app
asks for it (the manifest's feature `requests`): the engine, `bineye-cli` and the web have none.

**What's dropped:** every protocol but HTTP and HTTPS, with HTTP/2 and WebSockets; what keeps or reads
something beside the request (cookies, `.netrc`, HSTS, Alt-Svc); signing in, as BinEye writes the
headers itself; decompression, as a reply is shown as it came; forms, DNS over HTTPS, the progress
meter, Unix sockets, libidn2, libpsl and libssh2.

**TLS:** Schannel on Windows, and OpenSSL elsewhere (this folder's, with the feature `tls`), which asks
the system about a certificate on macOS. On Linux no place of the certificates is built in: the
build's computer isn't the user's, so the app looks for it where it runs.

### The diff against vcpkg's port

`curl/` is vcpkg's `ports/curl` at the baseline (curl 8.23.0), with one block added to
`portfile.cmake` after the port's own options, so that the block's win, and without `zlib` in
`vcpkg.json`: the block turns it off, and it would be built for nobody. The same check holds it to
that, and a new baseline is followed as `openssl`'s is. Then look at what the new curl turned on by
default, and run `requests-tests` on every system.

## libwebp-trimmed: a port of our own, with two patches

The WebP of Decode image and Encode animation: libwebp 1.6.0's decoder of one still picture, and its
lossless encoder. It isn't a trimmed copy of vcpkg's `libwebp`: that port has no option to leave out the
lossy encoder, and a patch isn't the one block that a trimmed copy may add. The source is the project's
own, held by its SHA-512 in `portfile.cmake`; the port's `CMakeLists.txt` builds those two alone, without
threads, animations, scaling or most of the decoder's pixel formats. No file of the lossy encoder is in
its list.

### The decoder's patch

`rows.patch` changes five files and adds two, `src/webp/rows.h` and `src/dec/rows_dec.c`; each says
"Changed by BinEye" or "Added by BinEye" at its top. It leaves alone how a sample is decoded:

- **Rows in steps** (`rows.h`): the decoder's own functions, called a row of blocks or 16 rows of
  pixels at a time, so that a web page's one worker shows a progress and a cancel lands. The
  library's incremental decoder isn't used: it has the whole picture as RGBA beside its own copy,
  and works until its bytes are used up, which can be a whole picture for a flat one.
- **An alpha plane in steps too**, also when its levels were reduced. The library reads such a one
  at once, to smooth it afterwards, which it does only when asked to.
- **How it ended:** whether the data is damaged, or only too short, with the rows that are complete
  all the same, and how many bytes were left over.
- **Its memory:** `WebPRowsMemory` says beforehand how much it takes, and every allocation goes
  through the engine's own allocator (`WebPSetAllocator`), which counts it.
- **Without a scaler:** an alpha plane needs none, and the call that prepared for one linked it in.

### The encoder's patch

`pixels.patch` changes two files and adds two, `src/webp/pixels.h` and `src/enc/pixels_enc.c`, marked in
the same way:

- **One call for one picture** (`pixels.h`), around the library's `VP8LEncodeImage()`. `pixels_enc.c` also
  has the few small functions that it needs from files that hold the lossy encoder.
- **The same file everywhere:** the library estimates with the C library's `log()`, whose last bit isn't
  the same on every platform. It's a logarithm in whole numbers now.
- **16,384 pixels a side**, as a lossless picture's 14 bits hold. The library stops one earlier, as its
  lossy format does.

### Licenses

libwebp is under the BSD 3-Clause License (`COPYING`), with a separate grant of patent rights
(`PATENTS`). Both are in the notices. The grant doesn't cover what only a further change infringes,
so the patches stay out of the decoding and the packing themselves.

### On the web

Built with `-Os`, as the engine's download counts. The SIMD code of the library needs `-msse2`, which
`-msimd128` alone doesn't turn on, so the web has the plain C functions; their results are the same
for sound files.

### When the library moves

As for zxing-cpp below, with both patches, the ops' `library` in
`src-shared/ops/image/decode/op.json` and `encode-animation/op.json`, and the list of sources in the port's `CMakeLists.txt`.

## zxing-cpp: a port of our own, with a patch

Read QR's library, ZXing-C++ 3.2.2, built with its QR reader only (QR codes, Micro QR and rMQR). It
isn't a trimmed copy of vcpkg's `nu-book-zxing-cpp`: that port builds every barcode, reading and
writing, and the patch below needs this version's sources. The source is the project's own release
archive, held by its SHA-512 in `portfile.cmake`.

### The patch

`steps.patch` changes 25 files and adds one, `core/src/Steps.h`; each says "Changed by BinEye" or
"Added by BinEye" at its top, as the Apache License asks. What it does:

- **The search runs in steps.** `BarcodeSearch` (`ReadBarcode.h`) is `ReadBarcodes` that comes back
  after about as many pixels of work as it's told, with a progress, so that a web page's one worker
  shows it and a cancel lands. Inside, the passes over the picture and the reader are coroutines
  (`Steps.h`: a `std::generator`, the library's own `StdGenerator.h` where the compiler has none).
  Whoever uses the class sees no coroutine. `ReadBarcodes` gives what it gave before.
- **8,192 possible codes** instead of 256, and the search with *denoise* only when nothing was found.
- **`Barcode::encodings()`**: which encoding each part of the bytes is in, as the code states it.
- **A damaged Micro QR M1 isn't read.** Its two error correction codewords are for detecting alone; the
  library corrected with them, which gave other digits now and then. It had to: it put the 4 bits of the
  shorter codeword that M1 and M3 have into the wrong half of a byte, so a code whose 4 bits aren't all 0
  spent one correction on that, even when it was whole. They are in the right half now.
- **A code that holds nothing is found** (its bytes are empty); before, it was left out.
- **The same result everywhere:** `std::stable_sort` where the order of equal things reached the
  result, and the numbers in a code's extra facts written without `std::format`, which some of our
  compilers don't have. `portfile.cmake` turns off the joining of a product and a sum
  (`-ffp-contract=off`), which moves a code's corners by a pixel on ARM.
- **No number too large for an `int`.** Finder patterns that can't belong together can give a transform
  whose points are no numbers. Turning those into whole ones is undefined in C++, and each kind of
  processor does something else (`Point.h`, `LocalGrid.cpp`).

### What of the archive is left out

- `core/src/libzint` (BSD-3-Clause) draws barcodes and `core/src/libzueci` (BSD-3-Clause) converts
  text; neither is needed to read, and `portfile.cmake` deletes both, and `wrappers`, before the build.
  The engine's own decoders read the text.
- `core/src/Utf.cpp` holds Bjoern Hoehrmann's UTF-8 decoder (MIT). It's built, so `utf-8-decoder.txt`
  is in the notices beside the Apache License.
- The archive has no test pictures, and its tests aren't built.

### On the web

Built with `-Oz`: with `-O3` the engine's download is larger by about a sixth of what Read QR adds,
and the search is up to twice as fast.

### When the library or the baseline moves

A new baseline changes nothing here. For a new version of the library:

1. Unpack its release archive, commit it to a scratch repository, apply `steps.patch`
   (`git apply --3way`), and set the version in `core/CMakeLists.txt` to the new one.
2. Write the diff back to `steps.patch`, the version to `vcpkg.json` and to the op's `library`
   (`src-shared/ops/image/qr-read/op.json`), and the archive's SHA-512 to `portfile.cmake`.
3. `node scripts/bitsmixer/check-vcpkg-overlays.mjs` and `check-licenses.mjs`, and the notices
   (`third-party-notices.mjs`).
4. Build and test, natively and in WebAssembly, and run the image fuzz target: the reader's steps are
   woven through its functions.

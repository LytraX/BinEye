# vcpkg overlay ports of BitsMixer's engine

`vcpkg-configuration.json` names this folder in `overlay-ports`, so vcpkg builds the ports here
instead of its own. One port is here: `openssl`.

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

**What's dropped:** ARIA, Blowfish, Camellia, CAST, DES, IDEA, MDC2, MD4, OCB, RC2, RC4, RC5,
RIPEMD-160, SEED, SipHash, SIV, SLH-DSA (task 139: no op uses it; 14.7 KB gzipped of the web
worker), SM2/3/4, Whirlpool, CMAC, DH, DSA, EC and X25519/X448 (so the hybrid groups such as
X25519MLKEM768 aren't there either: they need EC and X25519), CT, OCSP, CMS,
TS, SRP, compression, TLS, DTLS and QUIC, the legacy provider, the error strings, file names in
errors, sockets, HTTP, CMP, GOST, async, engines, KTLS and RFC 3779. An op that needs one of them
brings it back here (and its size is measured: `scripts/bitsmixer/wasm-size.mjs`).

### The diff against vcpkg's port

`openssl/` is vcpkg's `ports/openssl` at the registry baseline of `vcpkg-configuration.json`
(`9eec002`, openssl 3.6.5, port-version 2), byte for byte, with one block added to `portfile.cmake`,
between `# BinEye: trimmed` and `# BinEye: end`, after the options every platform shares and before
the platform's own portfile is included:

```cmake
list(REMOVE_ITEM CONFIGURE_OPTIONS enable-capieng enable-ec_nistp_64_gcc_128)
vcpkg_list(APPEND CONFIGURE_OPTIONS
    no-aria no-bf no-camellia ... no-quic no-multiblock no-rfc3779 no-sm2-precomp no-slh-dsa
)
```

- The `no-` options are task 106's measured set. Task 106 put them in the Emscripten branch of
  `unix/portfile.cmake`; here they're in `portfile.cmake`, before the branch, so every triplet gets
  them (Windows's nmake build and the Unix make build both read `CONFIGURE_OPTIONS`).
- `enable-capieng` (Windows's CryptoAPI engine) and `enable-ec_nistp_64_gcc_128` (an elliptic-curve
  speed-up on gcc and clang) are vcpkg's defaults for parts that the trim removes, so they go.
- Nothing else differs: no patch, no version. `.gitattributes` keeps git from changing the files'
  line endings (vcpkg's patches are whitespace-exact).

`scripts/bitsmixer/check-openssl-overlay.mjs` holds it to that, and the engine's workflow runs it:
it fails when the overlay's version isn't the baseline's openssl, when any file but `portfile.cmake`
differs from vcpkg's, when the overlay has a file vcpkg's port doesn't, or when `portfile.cmake`
differs outside the block.

### When the baseline moves

A new baseline in `vcpkg-configuration.json` (with `.github/actions/setup-vcpkg`'s commit, as that
file says) makes the check fail until the overlay follows:

1. Replace `openssl/` with vcpkg's `ports/openssl` at the new baseline (from a vcpkg clone at that
   commit: `git -C <vcpkg> archive <baseline> ports/openssl | tar -x --strip-components=1 -C
   src-shared/cpp/vcpkg-ports`).
2. Put the block back into `portfile.cmake`, at the same place. If vcpkg's port changed its options
   (a new `enable-` default, a renamed `no-` option), adjust the block, and say so in the commit.
3. `node scripts/bitsmixer/check-openssl-overlay.mjs --vcpkg <vcpkg at the new baseline>`.
4. Build the engine natively and in WebAssembly and run its tests (`ENGINE.md`, "The checks"): the
   `openssl` line of the report lists the algorithms, the same on every platform.
5. Measure the size (`scripts/bitsmixer/wasm-size.mjs`) and compare it with the last one in
   `ENGINE.md`.

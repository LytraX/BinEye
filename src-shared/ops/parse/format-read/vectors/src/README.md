# Read format's executable samples: their sources

The PE, ELF and Mach-O files in `vectors/` are test inputs. The engine's tests, the oracle
(`scripts/bitsmixer/format-read-oracle.py`) and the fuzz target read them. The app never loads or
ships them, and no build of the app or the engine includes this folder.

Each was built once, from the sources here, on the machine and toolchain its build script names.
Each script copies the sources into the folder it's given and builds there, so no machine's paths
end up in the samples. A rebuild from these sources gives the committed files byte for byte,
except PE's ARM64EC and ARM64X DLLs (see below).

| Folder | Built on | Script | Samples |
| --- | --- | --- | --- |
| `pe/` | Windows 11 x64, Visual Studio 18 (MSVC 14.50.35717), Windows SDK 10.0.26100, Roslyn csc 5.4.0 | `pwsh build.ps1 -Out <dir>` | `pe-x86.dll`, `pe-x64.dll`, `pe-arm64.dll`, `pe-arm64ec.dll`, `pe-arm64x.dll` (`sample.c`, `sample.def`, `sample.rc`, `ordlib.def`); `pe-clr.dll` (`Sample.cs`) |
| `elf/` | Ubuntu 24.04.4 x86-64, gcc 13.3.0, GNU ld 2.42, clang 18.1.3 | `sh build.sh <dir>` | `elf-x86_64-pie`, `elf-x86_64-exec` (`hello.c`); `elf-x86_64.so`, `elf-i386.o`, `elf-aarch64.o`, `elf-mips-be.o`, `elf-ppc64-be.o` (`lib.c`) |
| `macho/` | macOS 26.5.2 arm64, Xcode 26.6: Apple clang 21.0.0, ld-1267, lipo, codesign | `sh build.sh <dir>` | `macho-arm64`, `macho-x86_64`, `macho-fat` (`hello.c`); `macho-arm64.dylib`, `macho-fat64.o`, `macho-i386.o` (`lib.c`) |

`ordlib.def` makes an import library only: `sample.c` imports `ord_five` by ordinal from it, so
the DLLs have an import by ordinal. `sample.c` also has a TLS variable and callback, a delay-loaded
`user32.dll` and an export forwarded to `kernel32`. `sample.rc` holds a version resource, a string
table and a custom resource.

**PE's ARM64EC and ARM64X rebuilds** match the committed files except for the values `/Brepro`
derives from its build hash: the COFF TimeDateStamp, the debug entries' and an export directory's
TimeDateStamp, CodeView's GUID and age, and the REPRO entry's hash. Code, data and every other
field are the same. The committed files are kept.

**Made by the oracle, not built** (`format-read-oracle.py --write`):

- `pe-signed.dll`: `pe-x64.dll` with an attribute certificate table appended. Its WIN_CERTIFICATE
  holds a placeholder, not a signature: only the layout is read.
- `pe-armnt.dll`: a PE32 for ARMv7 (machine 0x1c4), made by hand because no installed MSVC builds
  for 32-bit ARM. It has the headers and one `.pdata` section, whose three entries are an `.xdata`
  RVA, packed unwind data and a packed fragment.
- The ZIP, tar, gzip and PNG samples.

**Licenses:** the sources here are the project's own, under its license (`LICENSE.txt`). The
binaries hold the toolchains' startup code and import stubs, which their compilers' terms let a
program built with them carry. Nothing here is shipped, so no notice is needed in the app. The
license check (`scripts/bitsmixer/check-licenses.mjs`) covers the engine's libraries, not test
inputs.

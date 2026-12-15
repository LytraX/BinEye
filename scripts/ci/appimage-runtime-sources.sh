#!/usr/bin/env bash
# Makes the archive that goes beside the AppImage: the sources of the AppImage's runtime and of
# libfuse, which is linked into it under the LGPL 2.1. It holds the two upstream archives as
# published, and a README that says how to build the runtime again with another libfuse.
#
#   appimage-runtime-sources.sh <version> <output folder>
#
# From the environment (.github/workflows/build.yml pins them): APPIMAGE_RUNTIME_URL, and
# APPIMAGE_RUNTIME_SOURCE_URL and LIBFUSE_SOURCE_URL, each with its _SHA256.
set -euo pipefail
version=$1
out=$2

fail() { echo "::error::$1"; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The runtime's release is the folder of its download; the source is that tag's
tag=$(basename "$(dirname "$APPIMAGE_RUNTIME_URL")")
[ "$(basename "$APPIMAGE_RUNTIME_SOURCE_URL")" = "$tag.tar.gz" ] ||
  fail "APPIMAGE_RUNTIME_SOURCE_URL isn't the source of the runtime's release $tag"

name="BinEye-$version-appimage-runtime-sources"
dir="$work/$name"
mkdir -p "$dir" "$out"
runtime="type2-runtime-$tag.tar.gz"
libfuse=$(basename "$LIBFUSE_SOURCE_URL")
curl -fsSL --retry 3 -o "$dir/$runtime" "$APPIMAGE_RUNTIME_SOURCE_URL"
curl -fsSL --retry 3 -o "$dir/$libfuse" "$LIBFUSE_SOURCE_URL"
(
  cd "$dir"
  echo "$APPIMAGE_RUNTIME_SOURCE_SHA256  $runtime" | sha256sum -c -
  echo "$LIBFUSE_SOURCE_SHA256  $libfuse" | sha256sum -c -
)

# The libfuse the runtime was built with is the one its own build script downloads and checks
script="type2-runtime-$tag/scripts/common/install-dependencies.sh"
tar -xzOf "$dir/$runtime" "$script" > "$work/install-dependencies.sh"
grep -qF "$LIBFUSE_SOURCE_SHA256  $libfuse" "$work/install-dependencies.sh" ||
  fail "The runtime $tag isn't built with $libfuse"

cat > "$dir/README.txt" << EOF
The sources of the AppImage runtime in BinEye-$version-linux-x64.AppImage

BinEye's AppImage starts with the AppImage type 2 runtime, a separate program, unchanged from
$APPIMAGE_RUNTIME_URL
It is linked with libfuse, which is under the GNU LGPL, version 2.1.

$libfuse
  libfuse as its authors published it (LGPL2.txt in it is the license):
  $LIBFUSE_SOURCE_URL
$runtime
  The runtime's source (MIT), its build scripts, and its change to libfuse
  (patches/libfuse/mount.c.diff):
  $APPIMAGE_RUNTIME_SOURCE_URL

To build the runtime with another libfuse, change scripts/common/install-dependencies.sh, which
downloads, patches and builds libfuse, and follow BUILD.md. appimagetool's --runtime-file takes the
new runtime.
EOF

# The same names, owners and times on every run
tar -C "$work" --sort=name --owner=0 --group=0 --numeric-owner --mtime='2000-01-01 00:00Z' \
  -cJf "$out/$name.tar.xz" "$name"
ls -l "$out/$name.tar.xz"

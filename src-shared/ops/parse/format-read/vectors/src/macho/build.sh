#!/bin/sh
# Builds Read format's Mach-O samples into the folder given, from hello.c and lib.c beside this
# script, which it copies there first (the compilers see relative names only):
#   macho-arm64, macho-x86_64   hello.c for each architecture; the x86-64 one ad-hoc signed
#   macho-arm64.dylib           lib.c as an arm64 dylib with an install name and a run path
#   macho-fat                   the two executables joined by lipo, then ad-hoc signed
#   macho-fat64.o               lib.c's arm64 and x86-64 objects joined with fat_arch_64 entries
#   macho-i386.o                lib.c as an i386 object
#
# The committed samples were built on macOS 26.5.2 (arm64) with Xcode 26.6 (17F113): Apple clang
# 21.0.0 (clang-2100.1.1.101), ld-1267, lipo and codesign. The output names (macho64-arm64 …) are
# the ones they were linked as (an ad-hoc signature's identifier is its file's name unless -i
# gives one); each is copied to its sample's name at the end.
#
#   sh build.sh <an empty folder outside the repo>
set -eu
out=$1
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"
cp "$here/hello.c" "$here/lib.c" "$out/"
cd "$out"

clang -O1 -arch arm64 -o macho64-arm64 hello.c
clang -O1 -arch x86_64 -o macho64-x86_64 hello.c
codesign -s - -f -i org.bineye.sample macho64-x86_64
clang -O1 -arch arm64 -dynamiclib -install_name @rpath/libsample.dylib -Wl,-rpath,@loader_path/lib \
  -o macho64-arm64.dylib lib.c
lipo -create macho64-arm64 macho64-x86_64 -output macho-fat
codesign -s - -f -i org.bineye.fat macho-fat
clang -O1 -arch arm64 -c -o lib-arm64.o lib.c
clang -O1 -arch x86_64 -c -o lib-x86_64.o lib.c
lipo -create -fat64 lib-arm64.o lib-x86_64.o -output macho-fat64.o
clang -O1 -arch i386 -c -o macho32-i386.o lib.c

cp macho64-arm64 macho-arm64
cp macho64-x86_64 macho-x86_64
cp macho64-arm64.dylib macho-arm64.dylib
cp macho32-i386.o macho-i386.o

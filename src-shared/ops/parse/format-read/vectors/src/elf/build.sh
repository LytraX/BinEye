#!/bin/sh
# Builds Read format's ELF samples into the folder given, from hello.c and lib.c beside this
# script, which it copies there first (the compilers see relative names only):
#   elf-x86_64-pie, elf-x86_64-exec   hello.c, gcc: a PIE and a position-dependent executable
#   elf-x86_64.so                     lib.c, gcc -shared with a soname and a run path
#   elf-i386.o, elf-aarch64.o,        lib.c, clang 18 for each target, objects only (big-endian
#   elf-mips-be.o, elf-ppc64-be.o     MIPS and PowerPC64 among them)
#
# The committed samples were built on Ubuntu 24.04.4 LTS (x86-64) with gcc 13.3.0
# (Ubuntu 13.3.0-6ubuntu2~24.04.1), GNU ld 2.42 and Ubuntu clang 18.1.3 (1ubuntu1). The output
# names (elf64-x86_64-pie …) are the ones they were linked as; each is copied to its sample's name
# at the end.
#
#   sh build.sh <an empty folder outside the repo>
set -eu
out=$1
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"
cp "$here/hello.c" "$here/lib.c" "$out/"
cd "$out"

gcc -O1 -o elf64-x86_64-pie hello.c
gcc -O1 -no-pie -o elf64-x86_64-exec hello.c
gcc -O1 -shared -fPIC -Wl,-soname,libsample.so.1 -Wl,-rpath,/opt/bineye -o elf64-x86_64.so lib.c \
  -Wl,--unresolved-symbols=ignore-all
clang-18 --target=i386-linux-gnu -O1 -c -o elf32-i386.o lib.c
clang-18 --target=aarch64-linux-gnu -O1 -c -o elf64-aarch64.o lib.c
clang-18 --target=mips-linux-gnu -O1 -c -o elf32-mips-be.o lib.c
clang-18 --target=powerpc64-linux-gnu -O1 -c -o elf64-ppc64-be.o lib.c

cp elf64-x86_64-pie elf-x86_64-pie
cp elf64-x86_64-exec elf-x86_64-exec
cp elf64-x86_64.so elf-x86_64.so
cp elf32-i386.o elf-i386.o
cp elf64-aarch64.o elf-aarch64.o
cp elf32-mips-be.o elf-mips-be.o
cp elf64-ppc64-be.o elf-ppc64-be.o

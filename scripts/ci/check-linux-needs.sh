#!/usr/bin/env bash
set -euo pipefail

# check-linux-needs.sh <program>: the newest symbol versions it asks of the system's glibc, libstdc++
# and libgcc. Fails above what Ubuntu 22.04 and Debian 12 have as installed: the program wouldn't
# start there, and the machine that builds it can have a newer libstdc++
declare -A newest=([GLIBC]=2.35 [GLIBCXX]=3.4.30 [CXXABI]=1.3.13 [GCC]=12.0.0)
needs=$(objdump -T "$1" | grep -oE '\b(GLIBC|GLIBCXX|CXXABI|GCC)_[0-9.]+' | sort -uV || true)
[ -n "$needs" ] || { echo "::error::$1 asks for no version of glibc: not a Linux program?"; exit 1; }
status=0
for library in GLIBC GLIBCXX CXXABI GCC; do
  asked=$(sed -n "s/^${library}_//p" <<< "$needs" | tail -1)
  [ -n "$asked" ] || continue
  echo "$1: ${library}_$asked (at most ${newest[$library]})"
  if [ "$(printf '%s\n' "$asked" "${newest[$library]}" | sort -V | tail -1)" != "${newest[$library]}" ]; then
    echo "::error::$1 needs ${library}_$asked, which Ubuntu 22.04 or Debian 12 doesn't have"
    status=1
  fi
done
exit $status

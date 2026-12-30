#!/usr/bin/env bash
set -euo pipefail

# check-apprun.sh [AppRun]: what the AppImage's start says when a library is missing, where it opens a
# window for it, and that it starts BinEye with its arguments when none is. In the place of BinEye and
# its libraries are small ones made here, so it needs a C compiler and no desktop
apprun=$(readlink -f "${1:-assets/AppRun}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/app/usr/bin" "$work/libs" "$work/tools"
status=0
check() {
  if [ "$2" = "$3" ]; then echo "PASS  $1"; else
    echo "FAIL  $1"; printf '  expected: %q\n  got:      %q\n' "$3" "$2"; status=1
  fi
}

# A program that needs two libraries of WebKitGTK's package, by names this machine can't have, or another
echo 'int here(void) { return 0; }' > "$work/lib.c"
printf '#include <stdio.h>\nint here(void);\nint main(int n, char** a) { printf("started");
  for (int i = 1; i < n; ++i) printf("|%%s", a[i]); return here(); }\n' > "$work/main.c"
program() {
  local flags=() library
  rm -f "$work/libs/"*
  for library in "$@"; do
    cc -shared -fPIC -Wl,-soname,"$library" -o "$work/libs/$library" "$work/lib.c"
    flags+=("$work/libs/$library")
  done
  cc -Wl,--no-as-needed -Wl,-rpath,"$work/libs" -o "$work/app/usr/bin/bineye" "$work/main.c" "${flags[@]}"
}

# What the test gives in the place of the system's: its name, and the programs that show a window
start() {
  : > "$work/shown"
  code=0
  out=$(env -u DISPLAY -u WAYLAND_DISPLAY ${display:+DISPLAY=:9} PATH="$work/tools:$PATH" SHOWN="$work/shown" \
    "$work/app/AppRun" "$@" 2> "$work/errors") || code=$?
  errors=$(cat "$work/errors")
  shown=$(cat "$work/shown")
}
system() {
  printf '%s\n' "$@" > "$work/os-release"
  sed "s|/etc/os-release|$work/os-release|" "$apprun" > "$work/app/AppRun"
  chmod +x "$work/app/AppRun"
}
shows() {
  local tool
  rm -f "$work/tools/"*
  # Every tool there is here, so that no window of the machine's own opens
  for tool in kdialog zenity notify-send; do
    printf '#!/bin/bash\nexit 127\n' > "$work/tools/$tool"
  done
  for tool in "$@"; do
    printf '#!/bin/bash\necho "%s:${LD_LIBRARY_PATH-}" >> "$SHOWN"\nprintf "%%s\\n" "$@" | tail -n +2 >> "$SHOWN"\nexit 1\n' \
      "$tool" > "$work/tools/$tool"
  done
  chmod +x "$work/tools/"*
}

display=yes
shows kdialog
system 'ID=fedora'
program libwebkit2gtk-4.1.so.test libjavascriptcoregtk-4.1.so.test
start 'a b' '' --fresh
check "nothing is missing: BinEye starts, with its arguments" "$code $out" "0 started|a b||--fresh"
check "... and nothing is said" "$errors$shown" ""

rm "$work/libs/"*
start
needs="BinEye needs WebKitGTK 4.1, which isn't installed."
says() { printf "%s\n\nTo install it, run this in a terminal:\n\n%s" "$needs" "$1"; }
check "Fedora: the error output" "$errors" "$(says 'sudo dnf install webkit2gtk4.1')"
check "... the exit code" "$code" 1
check "... and one window, with the same text" "$(grep -c '^kdialog:$' "$work/shown") ${shown#*--error$'\n'}" "1 $errors"
command_on() {
  system "$@"
  start
  echo "${errors##*$'\n'}"
}
apt='sudo apt install libwebkit2gtk-4.1-0'
check "Debian" "$(command_on 'ID=debian')" "$apt"
check "Ubuntu" "$(command_on 'ID=ubuntu' 'ID_LIKE=debian')" "$apt"
check "a system like Ubuntu" "$(command_on 'ID=linuxmint' 'ID_LIKE="ubuntu debian"')" "$apt"
check "Arch" "$(command_on 'ID=arch')" 'sudo pacman -S webkit2gtk-4.1'
check "a system like Arch" "$(command_on 'ID=manjaro' 'ID_LIKE=arch')" 'sudo pacman -S webkit2gtk-4.1'
suse='sudo zypper install libwebkit2gtk-4_1-0'
check "openSUSE Tumbleweed" "$(command_on 'ID="opensuse-tumbleweed"' 'ID_LIKE="opensuse suse"')" "$suse"
check "openSUSE Leap" "$(command_on 'ID="opensuse-leap"' 'ID_LIKE="suse opensuse"')" "$suse"
names=$(printf '%s\n\nMissing:\nlibjavascriptcoregtk-4.1.so.test\nlibwebkit2gtk-4.1.so.test' "$needs")
system 'ID=nixos'
start
check "an unknown system: the libraries' names, no command" "$errors" "$names"
system 'ID="rocky"' 'ID_LIKE="rhel centos fedora"'
start
check "one like Fedora without the package: the names" "$errors" "$names"
rm "$work/os-release"
start
check "a system that doesn't say what it is: the names" "$errors" "$names"

system 'ID=ubuntu'
for arguments in --mcp '--engine --channel 3' '--bm-selftest out.json' --help --version; do
  # shellcheck disable=SC2086
  start $arguments
  check "$arguments: no window, only the error output" "$code $shown ${errors##*$'\n'}" "1  $apt"
done
start document.bineye
check "a document: a window" "$(head -1 "$work/shown")" "kdialog:"
display=
start
check "no desktop: no window" "$code $shown ${errors##*$'\n'}" "1  $apt"
display=yes
shows zenity notify-send
start
check "without kdialog: zenity, alone" "$(grep -E '^(kdialog|zenity|notify-send):' "$work/shown")" "zenity:"
shows notify-send
start
check "without either: a notification" "$(grep -E '^(kdialog|zenity|notify-send):' "$work/shown")" "notify-send:"
shows
start
check "with none of them: the exit code and the error output" "$code ${errors##*$'\n'}" "1 $apt"

shows kdialog
program libother.so.3
rm "$work/libs/"*
start
check "another library: its name, no command" "$errors" \
  "$(printf "BinEye can't start: libraries it needs aren't installed.\n\nMissing:\nlibother.so.3")"
exit $status

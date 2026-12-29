#!/usr/bin/env bash
set -euo pipefail

# Without the packages the runner has already, the package servers aren't asked at all
missing=()
for package in "$@"; do
  dpkg-query -W -f='${Status}' "$package" 2> /dev/null | grep -q '^install ok installed$' ||
    missing+=("$package")
done
[ ${#missing[@]} -gt 0 ] || exit 0

# Runners in one distribution share the apt lists and dpkg database.
sudo flock /var/lock/bineye-apt.lock bash -ec '
  # A server that stops answering can hold apt until the job ends, so what goes over the network
  # has a time limit. Installing has none: dpkg stopped halfway leaves a broken database
  fetch() {
    timeout -k 10 "$1" apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=20 \
      -o Acquire::https::Timeout=20 "${@:2}"
  }
  for attempt in 1 2 3; do
    if fetch 120 update && fetch 300 install -y --no-install-recommends --download-only "$@"; then
      exec apt-get install -y --no-install-recommends --no-download "$@"
    fi
    echo "::warning::The package servers did not answer (attempt $attempt of 3)"
    sleep 10
  done
  exit 1
' apt "${missing[@]}"

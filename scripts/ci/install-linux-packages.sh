#!/usr/bin/env bash
set -euo pipefail

# Runners in one distribution share the apt lists and dpkg database.
sudo flock /var/lock/bineye-apt.lock bash -ec '
  apt-get update
  apt-get install -y --no-install-recommends "$@"
' apt "$@"

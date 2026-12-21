#!/usr/bin/env bash
set -euo pipefail

if ! launcher=$(command -v ccache); then
  echo "ccache is not installed; compiling without a cache"
  exit 0
fi
if [ -z "${BINEYE_CCACHE_DIR:-}" ]; then
  echo "BINEYE_CCACHE_DIR is not set; compiling without a cache"
  exit 0
fi

job_temp=$RUNNER_TEMP
compiler_check=content
case "$RUNNER_OS" in
  Windows)
    launcher=$(cygpath -am "$launcher")
    job_temp=$(cygpath -am "$job_temp")
    ;;
  macOS)
    # The system compiler can be a shim; identify the selected Xcode compiler.
    compiler_check='%compiler% --version'
    ;;
esac
mkdir -p "$BINEYE_CCACHE_DIR"
ccache --version
# The work directory contains both the checkout and the job's generated files and tools.
# Hash compiler contents so reinstalling the same Emscripten SDK can reuse object files.
{
  echo "BINEYE_CCACHE=$launcher"
  echo "CCACHE_DIR=$BINEYE_CCACHE_DIR"
  echo "CCACHE_BASEDIR=$(dirname "$job_temp")"
  echo "CCACHE_COMPILERCHECK=$compiler_check"
  echo "CCACHE_MAXSIZE=${BINEYE_CCACHE_MAXSIZE:-2GiB}"
  echo "CCACHE_STATSLOG=$job_temp/ccache-stats.log"
} >> "$GITHUB_ENV"

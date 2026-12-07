#!/usr/bin/env bash
set -euo pipefail
exec node "$(dirname "$0")/../../backend.mjs" build.docker "$@"

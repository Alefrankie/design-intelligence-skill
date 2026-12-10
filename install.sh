#!/bin/sh
# Installs DIS globally (every project and model, no launcher required). See tools/install.mjs.
#   ./install.sh               install or update
#   ./install.sh --check       report what is missing or outdated without writing
#   ./install.sh --uninstall   remove the links, instruction blocks and hooks it added
set -e
if ! command -v node >/dev/null 2>&1; then
  echo "DIS needs Node.js 26 or later on PATH: install it from https://nodejs.org and run this again." >&2
  exit 1
fi
exec node "$(dirname "$0")/tools/install.mjs" "$@"

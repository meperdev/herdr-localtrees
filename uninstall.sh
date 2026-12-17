#!/bin/sh
# Convenience wrapper: sh uninstall.sh [--layout NAME]
set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec sh "$SCRIPT_DIR/install.sh" uninstall "$@"

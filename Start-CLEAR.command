#!/bin/bash
# Finder opens executable .command files in Terminal.
set -eu
unset CDPATH
cd -P -- "$(dirname "$0")"
if [[ ! -f ./start-clear.sh ]]; then
    echo "Extract CLEAR-1.0.0.zip and open Start-CLEAR.command inside the CLEAR folder." >&2
    if [[ -t 0 ]]; then read -r -p "Press Return to close." _ || true; fi
    exit 1
fi
exec /bin/bash ./start-clear.sh --desktop "$@"

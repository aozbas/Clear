#!/usr/bin/env bash
# Offline checks. Use disposable fixtures instead of the user's tools or cache.
set -euo pipefail
# shellcheck source=scripts/linux_tools.sh
source "$(dirname -- "${BASH_SOURCE[0]}")/linux_tools.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

expect_failure() {
    if "$@" 2>"$scratch/error"; then
        echo "Unexpected success: $*" >&2
        exit 1
    fi
}

# Verify the actual installer, including paths with spaces and failed downloads.
(
    dest="$scratch/portable tool"
    mkdir -p "$scratch/dist/bin"
    echo installed >"$scratch/dist/bin/tool"
    tar -czf "$scratch/test.tar.gz" -C "$scratch" dist
    digest=$(sha256sum "$scratch/test.tar.gz")
    digest=${digest%% *}
    _clear_linux_download() {
        [[ ${download_fails:-0} == 0 ]] || return 1
        cp "$scratch/test.tar.gz" "$2"
    }
    expect_failure _clear_linux_install "$dest" test "$(printf '%064d' 0)"
    grep -q 'SHA-256 verification failed' "$scratch/error"
    [[ ! -e $dest ]]
    _clear_linux_install "$dest" test "$digest"
    [[ $(<"$dest/bin/tool") == installed ]]
    download_fails=1
    expect_failure _clear_linux_install "$dest-2" test "$digest"
    [[ ! -e $dest-2 ]]
)

# Make both incompatible and compatible system installations deterministic.
system="$scratch/system bin"
tools="$scratch/local runtimes"
mkdir "$system"
export PATH="$system:$PATH"
for name in python3.13 python3 python node npm; do
    printf '#!/bin/sh\nexit 1\n' >"$system/$name"
    chmod +x "$system/$name"
done
make_runtime() {
    mkdir -p "$1/bin"
    printf '#!/bin/sh\nexit 0\n' >"$1/bin/python3.13"
    printf '#!/bin/sh\necho "22.13.0 linux x64"\n' >"$1/bin/node"
    printf '#!/bin/sh\nexit 0\n' >"$1/bin/npm"
    chmod +x "$1"/bin/*
}

_clear_linux_install() {
    [[ $3 =~ ^[0-9a-f]{64}$ ]] || return 1
    case "$2" in
        https://github.com/astral-sh/python-build-standalone/releases/download/*-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz) ;;
        https://nodejs.org/dist/v22.*/node-v22.*-linux-x64.tar.gz) ;;
        *) return 1 ;;
    esac
    echo "$2" >>"$scratch/downloads"
    make_runtime "$1"
}

# Reject unsupported hosts before any download, even with no runtimes installed.
(
    getconf() { [[ $1 == GNU_LIBC_VERSION && -n $libc ]] && echo "$libc"; }
    for libc in '' 'musl 1.2' 'glibc unknown' 'glibc 2.9' 'glibc 2.27'; do
        expect_failure clear_linux_tools "$tools" setup
        grep -Fq 'glibc 2.28 or later' "$scratch/error"
        [[ ! -e $tools && ! -e $scratch/downloads ]]
    done
    for libc in 'glibc 2.28' 'glibc 2.28.1' 'glibc 2.100' 'glibc 3.0'; do
        _clear_linux_glibc
    done
)
expect_failure clear_linux_tools "$tools" validate
grep -q 'Python 3.13' "$scratch/error"
expect_failure clear_linux_tools "$tools" unknown
[[ ! -e $tools && ! -e $scratch/downloads ]]

original=$PATH
clear_linux_tools "$tools" setup
[[ $CLEAR_PYTHON == "$tools/"*/bin/python3.13 && $(type -P node) == "$tools/"*/bin/node ]]
[[ $(type -P npm) == "${PATH%%:*}/npm" && $(wc -l <"$scratch/downloads") == 2 ]]
installed=$CLEAR_PYTHON
PATH=$original
clear_linux_tools "$tools" validate
PATH=$original
clear_linux_tools "$tools" setup
[[ $CLEAR_PYTHON == "$installed" && $(wc -l <"$scratch/downloads") == 2 ]]

make_runtime "$scratch/compatible"
export PATH="$scratch/compatible/bin:$original"
clear_linux_tools "$tools" validate
[[ $CLEAR_PYTHON == "$scratch/compatible/bin/python3.13" && $(type -P node) == "$scratch/compatible/bin/node" ]]
for version in '22.12.9 linux x64' '24.0.0 linux x64' '22.14.0 linux arm64'; do
    printf '#!/bin/sh\necho "%s"\n' "$version" >"$scratch/compatible/bin/node"
    expect_failure clear_linux_tools "$scratch/no-cache" validate
    grep -q 'Node.js' "$scratch/error"
done
make_runtime "$scratch/compatible"
chmod -x "$scratch/compatible/bin/npm"
expect_failure clear_linux_tools "$scratch/no-cache" validate
[[ ! -e $scratch/no-cache && $(wc -l <"$scratch/downloads") == 2 ]]
echo "Linux runtime checks passed."

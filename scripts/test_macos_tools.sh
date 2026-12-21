#!/bin/bash
# No downloads or changes to the user's tool cache. Also runnable on Linux.
set -euo pipefail
# shellcheck source=scripts/macos_tools.sh
source "$(dirname "${BASH_SOURCE[0]}")/macos_tools.sh"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/clear-tools.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT

expect_failure() {
    if "$@" 2>"$scratch/error"; then
        echo "Unexpected success: $*" >&2
        exit 1
    fi
}

# Verify the actual installer, including two launchers racing to populate one path.
(
    dest="$scratch/portable tool"
    mkdir -p "$scratch/dist/bin"
    echo installed >"$scratch/dist/bin/tool"
    tar -czf "$scratch/test.tar.gz" -C "$scratch" dist
    _clear_macos_download() { cp "$scratch/test.$1" "$2"; }
    digest=$(shasum -a 256 <"$scratch/test.tar.gz")
    expect_failure _clear_macos_install "$dest" tar.gz "$(printf '%064d' 0)"
    grep -q 'SHA-256 verification failed' "$scratch/error"
    expect_failure _clear_macos_install "$dest" missing "${digest%% *}"
    [[ ! -e $dest ]] || exit 1
    _clear_macos_install "$dest" tar.gz "${digest%% *}" &
    first=$!
    _clear_macos_install "$dest" tar.gz "${digest%% *}"
    wait "$first"
    [[ $(<"$dest/bin/tool") == installed && ! -e "$dest/portable tool" ]] || exit 1
    touch "$dest-conflict"
    expect_failure _clear_macos_install "$dest-conflict" tar.gz "${digest%% *}"
    [[ -f $dest-conflict ]] || exit 1

    echo micromamba >"$scratch/dist/bin/micromamba"
    tar -cjf "$scratch/test.tar.bz2" -C "$scratch/dist" bin/micromamba bin/tool
    digest=$(shasum -a 256 <"$scratch/test.tar.bz2")
    _clear_macos_install "$dest-2" tar.bz2 "${digest%% *}" bin/micromamba
    [[ $(<"$dest-2/bin/micromamba") == micromamba && ! -e "$dest-2/bin/tool" ]] || exit 1
)
# shellcheck disable=SC2181 # Bash 3.2 can ignore errexit for a failed subshell.
[[ $? == 0 ]] || exit 1

uname() { if [[ $1 == -s ]]; then echo Darwin; else echo "$machine"; fi; }
sw_vers() { echo "$os_version"; }
sysctl() { echo "$translated"; }
make_runtime() {
    mkdir -p "$1/bin"
    # shellcheck disable=SC2016 # The fixture checks its own architecture argument.
    printf '#!/bin/sh\ntest "$5" = "%s"\n' "$2" >"$1/bin/python3.13"
    printf '#!/bin/sh\necho "%s darwin %s"\n' "$4" "$3" >"$1/bin/node"
    printf '#!/bin/sh\nexit 0\n' >"$1/bin/npm"
    chmod +x "$1"/bin/*
}

_clear_macos_install() {
    [[ $3 =~ ^[0-9a-f]{64}$ ]] || return 1
    case "$2" in
        https://github.com/astral-sh/python-build-standalone/releases/download/*-"$expected_platform"-apple-darwin-install_only_stripped.tar.gz) ;;
        https://nodejs.org/dist/v22.*/node-v22.*-darwin-"$expected_arch".tar.gz) ;;
        *) return 1 ;;
    esac
    echo "$2" >>"$scratch/downloads"
    make_runtime "$1" "$expected_cpu" "$expected_arch" 22.24.0
}

tools="$scratch/local runtimes"
system="$scratch/system bin"
mkdir "$system"
for name in python3.13 python3 python node npm; do
    printf '#!/bin/sh\nexit 1\n' >"$system/$name"
    chmod +x "$system/$name"
done
original="$system:$PATH"
export PATH="$original"
machine=arm64 translated=0 os_version=13.7
expect_failure clear_macos_tools "$tools" setup
grep -q 'macOS 14' "$scratch/error"
os_version=14.0
machine=unexpected
expect_failure clear_macos_tools "$tools" setup
grep -q 'Unsupported Mac architecture' "$scratch/error"
machine=arm64
expect_failure clear_macos_tools "$tools" validate
grep -q 'Python 3.13' "$scratch/error"
[[ ! -e $tools && ! -e $scratch/downloads ]] || exit 1

for machine in arm64 x86_64; do
    PATH=$original
    expected_cpu=$machine
    if [[ $machine == arm64 ]]; then
        expected_arch=arm64 expected_platform=aarch64
    else
        expected_arch=x64 expected_platform=x86_64
    fi
    clear_macos_tools "$tools" setup
    [[ $CLEAR_NODE_ARCH == "$expected_arch" && $CLEAR_PYTHON == "$tools/"*-"$expected_arch"/bin/python3.13 ]] || exit 1
    [[ $(type -P node) == "$tools/"*-"$expected_arch"/bin/node && $(type -P npm) == "${PATH%%:*}/npm" ]] || exit 1
    PATH=$original
    clear_macos_tools "$tools" validate
done

# Rosetta must prefer the native cache over an installed Intel-only toolchain.
make_runtime "$scratch/intel" x86_64 x64 22.13.0
translated=1
PATH="$scratch/intel/bin:$original"
clear_macos_tools "$tools" setup
[[ $CLEAR_NODE_ARCH == arm64 && $CLEAR_PYTHON == "$tools/"*-arm64/bin/python3.13 ]] || exit 1
[[ $(type -P node) == "$tools/"*-arm64/bin/node && $(wc -l <"$scratch/downloads") -eq 4 ]] || exit 1

make_runtime "$scratch/native" arm64 arm64 22.13.0
PATH="$scratch/native/bin:$original"
clear_macos_tools "$tools" validate
[[ $CLEAR_PYTHON == "$scratch/native/bin/python3.13" && $(type -P node) == "$scratch/native/bin/node" ]] || exit 1
for version in 22.12.9 24.0.0; do
    make_runtime "$scratch/native" arm64 arm64 "$version"
    expect_failure clear_macos_tools "$scratch/no-cache" validate
    grep -q 'Node.js' "$scratch/error"
done
make_runtime "$scratch/native" arm64 arm64 22.13.0
chmod -x "$scratch/native/bin/npm"
expect_failure clear_macos_tools "$scratch/no-cache" validate
[[ ! -e $scratch/no-cache ]] || exit 1
echo "macOS runtime checks passed."

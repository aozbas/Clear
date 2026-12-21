#!/usr/bin/env bash
# Sourced by the Linux launcher. Only this process and its children use these tools.

_clear_linux_glibc() {
    # The pinned CPU wheels for PyTorch and Torchvision target manylinux_2_28.
    local version
    version=$(getconf GNU_LIBC_VERSION 2>/dev/null) || return 1
    [[ $version =~ ^glibc\ ([0-9]+)\.([0-9]+)(\.[0-9]+)?$ ]] || return 1
    (( BASH_REMATCH[1] > 2 || (BASH_REMATCH[1] == 2 && BASH_REMATCH[2] >= 28) ))
}

_clear_linux_python() {
    [[ -x $1 ]] && "$1" -I -B -c '
import ensurepip, sys, sysconfig, venv
sys.exit(sys.version_info[:2] != (3, 13) or sys.maxsize < 2**32 or sys.platform != "linux"
         or sys.implementation.name != "cpython" or bool(sysconfig.get_config_var("Py_GIL_DISABLED")))
' 2>/dev/null
}

_clear_linux_node() {
    local bin=$1 version
    [[ -x $bin/node && -x $bin/npm ]] || return 1
    version=$("$bin/node" -p 'process.versions.node + " " + process.platform + " " + process.arch' 2>/dev/null) || return 1
    [[ $version =~ ^22\.([0-9]+)\.[0-9]+\ linux\ x64$ ]] || return 1
    (( BASH_REMATCH[1] >= 13 )) || return 1
    PATH="$bin:$PATH" npm_config_logs_max=0 npm_config_update_notifier=false \
        "$bin/npm" --version >/dev/null 2>&1
}

_clear_linux_download() {
    if command -v curl >/dev/null; then
        curl -q --fail --silent --show-error --location --proto '=https' \
            --connect-timeout 20 --max-time 300 --retry 2 --output "$2" "$1"
    elif command -v wget >/dev/null; then
        wget --https-only --no-hsts --timeout=30 --tries=3 --quiet -O "$2" "$1"
    else
        echo "CLEAR needs curl or wget to download missing tools." >&2
        return 1
    fi
}

# Verify before extracting. Publish the entire directory at once on the same filesystem.
_clear_linux_install() (
    local dest=$1 url=$2 digest=$3 stage
    umask 077
    mkdir -p -- "${dest%/*}" || return 1
    stage=$(mktemp -d -- "$dest.tmp.XXXXXXXX") || return 1
    trap 'rm -rf -- "$stage"' EXIT
    echo "  Downloading $url" >&2
    if ! _clear_linux_download "$url" "$stage/archive.tar.gz"; then
        echo "Download failed. Check your connection or install the runtime manually." >&2
        return 1
    fi
    if ! (cd "$stage" && printf '%s  archive.tar.gz\n' "$digest" | sha256sum --check --status); then
        echo "SHA-256 verification failed. Nothing was extracted." >&2
        return 1
    fi
    mkdir -- "$stage/runtime" || return 1
    tar -xzf "$stage/archive.tar.gz" -C "$stage/runtime" --strip-components=1 --no-same-owner || return 1
    mv -Tn -- "$stage/runtime" "$dest"
)

clear_linux_tools() {
    local root mode name python='' node bin
    if [[ $# != 2 || -z $1 || $1 == *:* || ( $2 != setup && $2 != validate ) ]]; then
        echo "Expected clear_linux_tools <tools-directory> setup|validate." >&2
        return 1
    fi
    if [[ $(uname -s) != Linux || $(uname -m) != x86_64 ]] || ! _clear_linux_glibc; then
        echo "Automatic setup requires Linux x86_64 with glibc 2.28 or later." >&2
        return 1
    fi
    root=$(realpath -m -- "$1") || return 1
    mode=$2

    for name in python3.13 python3 python; do
        python=$(type -P "$name") || continue
        if _clear_linux_python "$python"; then break; fi
        python=''
    done
    if [[ -z $python ]]; then
        # Astral python-build-standalone release 20261215, SHA256SUMS.
        local py=$root/python-3.13.18
        if [[ $mode == setup && ! -e $py && ! -L $py ]]; then
            _clear_linux_install "$py" \
                'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.13.18%2B20261215-x86_64-unknown-linux-gnu-install_only_stripped.tar.gz' \
                ff74eb4cbfedf13968cb04545b4626bbcd1c05bf976f7dbaa625cb5143ef44b7 || return 1
        fi
        python=$py/bin/python3.13
        if ! _clear_linux_python "$python"; then
            echo "Python 3.13 with venv and ensurepip is missing or incomplete. Run setup or check $py." >&2
            return 1
        fi
    fi

    node=$(type -P node || true)
    if [[ -n $node ]] && _clear_linux_node "${node%/*}"; then
        bin=$(realpath -ms -- "${node%/*}") || return 1
    else
        # nodejs.org/dist/v22.24.0/SHASUMS256.txt
        local js=$root/node-22.24.0
        if [[ $mode == setup && ! -e $js && ! -L $js ]]; then
            _clear_linux_install "$js" \
                'https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.gz' \
                041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463 || return 1
        fi
        bin=$js/bin
        if ! _clear_linux_node "$bin"; then
            echo "Node.js 22.13 or later in 22.x and npm are missing or incomplete. Run setup or check $js." >&2
            return 1
        fi
    fi
    CLEAR_PYTHON=$(realpath -ms -- "$python") || return 1
    export CLEAR_PYTHON
    if [[ ${PATH%%:*} != "$bin" ]]; then export PATH="$bin:$PATH"; fi
}

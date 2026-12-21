#!/bin/bash
# Sourced by the launcher. Compatible with the Bash 3.2 shipped on macOS.

_clear_macos_python() {
    # Apple's developer-tools shim can open an installer even for a version check.
    [[ -x $1 && $1 != /usr/bin/python3 && ! $1 -ef /usr/bin/python3 ]] || return 1
    "$1" -I -B -c '
import ensurepip, platform, sys, sysconfig, venv
sys.exit(sys.version_info[:2] != (3, 13) or sys.platform != "darwin"
         or platform.machine() != sys.argv[1] or sys.implementation.name != "cpython"
         or bool(sysconfig.get_config_var("Py_GIL_DISABLED")))
' "$2" 2>/dev/null
}

_clear_macos_node() {
    local bin=$1 version pattern='^22\.([0-9]+)\.[0-9]+ darwin (arm64|x64)$'
    [[ -x $bin/node && -x $bin/npm ]] || return 1
    version=$("$bin/node" -p 'process.versions.node + " " + process.platform + " " + process.arch' 2>/dev/null) || return 1
    [[ $version =~ $pattern ]] || return 1
    [[ ${BASH_REMATCH[1]} -ge 13 && ${BASH_REMATCH[2]} == "$2" ]] || return 1
    PATH="$bin:$PATH" npm_config_logs_max=0 npm_config_update_notifier=false \
        "$bin/npm" --version >/dev/null 2>&1
}

_clear_macos_download() {
    curl -q --fail --silent --show-error --location --proto '=https' \
        --connect-timeout 20 --max-time 300 --retry 2 --output "$2" "$1"
}

# Extract verified archives into a sibling, then publish by directory rename. Two
# launchers may race before the Python-based setup lock is available.
_clear_macos_install() (
    local dest=$1 parent=${1%/*} name=${1##*/} stage digest
    umask 077
    mkdir -p "$parent" || return 1
    stage=$(mktemp -d "$parent/.clear.XXXXXXXX") || return 1
    trap 'rm -rf -- "$stage"' EXIT
    echo "  Downloading $2" >&2
    if ! _clear_macos_download "$2" "$stage/archive"; then
        echo "Download failed. Check your connection and try again." >&2
        return 1
    fi
    digest=$(shasum -a 256 <"$stage/archive") || return 1
    if [[ ${digest%% *} != "$3" ]]; then
        echo "SHA-256 verification failed. Nothing was extracted." >&2
        return 1
    fi
    mkdir "$stage/$name" || return 1
    case ${4:-} in
        '') tar -xzf "$stage/archive" -C "$stage/$name" --strip-components=1 || return 1 ;;
        bin/micromamba) tar -xjf "$stage/archive" -C "$stage/$name" bin/micromamba || return 1 ;;
        *) return 1 ;;
    esac
    # Target the parent, so an existing destination cannot receive a nested copy.
    mv -n "$stage/$name" "$parent/" || true  # A competing install may have won.
    [[ -d $dest && ! -L $dest ]]
)

clear_macos_tools() {
    local root mode os cpu arch platform py_hash node_hash python='' name node bin
    if [[ $# != 2 || -z $1 || $1 == *:* || ( $2 != setup && $2 != validate ) ]]; then
        echo "Expected clear_macos_tools <tools-directory> setup|validate." >&2
        return 1
    fi
    root=$1
    [[ $root == /* ]] || root=$PWD/$root
    mode=$2
    os=$(SYSTEM_VERSION_COMPAT=0 sw_vers -productVersion 2>/dev/null || true)
    if [[ $(uname -s) != Darwin || ! $os =~ ^[0-9]+\. || ${os%%.*} -lt 14 ]]; then
        echo "CLEAR requires macOS 14 or later." >&2
        return 1
    fi
    cpu=$(uname -m) || return 1
    if [[ $cpu == x86_64 && $(sysctl -in sysctl.proc_translated 2>/dev/null) == 1 ]]; then
        cpu=arm64
    fi
    # Astral python-build-standalone 20261215 SHA256SUMS and Node v22.24.0 SHASUMS256.txt.
    case $cpu in
        arm64)
            arch=arm64
            platform=aarch64
            py_hash=d48c41b0e03bb060c3a87e18b00e4b1947671fb0286fa6c9066e1637f40c82c8
            node_hash=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b ;;
        x86_64)
            arch=x64
            platform=x86_64
            py_hash=f42a1c210e73a27dcbecb5bafc0ef6733b5d9f2606c73fc714ecef3e3428cfc0
            node_hash=c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741 ;;
        *) echo "Unsupported Mac architecture: $cpu." >&2; return 1 ;;
    esac

    for name in python3.13 python3 python; do
        python=$(type -P "$name") || continue
        if _clear_macos_python "$python" "$cpu"; then break; fi
        python=''
    done
    if [[ -z $python ]]; then
        local py=$root/python-3.13.18-$arch
        if [[ $mode == setup && ! -e $py && ! -L $py ]]; then
            _clear_macos_install "$py" \
                "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.13.18%2B20261215-$platform-apple-darwin-install_only_stripped.tar.gz" \
                "$py_hash" || return 1
        fi
        python=$py/bin/python3.13
        if ! _clear_macos_python "$python" "$cpu"; then
            echo "Python 3.13 with venv and ensurepip is missing or incomplete. Run setup or check $py." >&2
            return 1
        fi
    fi

    node=$(type -P node || true)
    if [[ -n $node ]] && _clear_macos_node "${node%/*}" "$arch"; then
        bin=${node%/*}
    else
        local js=$root/node-22.24.0-$arch
        if [[ $mode == setup && ! -e $js && ! -L $js ]]; then
            _clear_macos_install "$js" \
                "https://nodejs.org/dist/v22.24.0/node-v22.24.0-darwin-$arch.tar.gz" \
                "$node_hash" || return 1
        fi
        bin=$js/bin
        if ! _clear_macos_node "$bin" "$arch"; then
            echo "Node.js 22.13 or later in 22.x and npm are missing or incomplete. Run setup or check $js." >&2
            return 1
        fi
    fi
    [[ $python == /* ]] || python=$PWD/$python
    [[ $bin == /* ]] || bin=$PWD/$bin
    export CLEAR_PYTHON="$python" CLEAR_NODE_ARCH="$arch"
    if [[ ${PATH%%:*} != "$bin" ]]; then export PATH="$bin:$PATH"; fi
}

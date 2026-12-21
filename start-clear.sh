#!/usr/bin/env bash
# Start the iPhone app and both trained models on Linux or macOS.
set -euo pipefail
umask 077

system=$(uname -s)
if [[ $system == Darwin && $(uname -m) == x86_64 && $(/usr/sbin/sysctl -in sysctl.proc_translated 2>/dev/null) == 1 ]]; then
    exec /usr/bin/arch -arm64 /bin/bash "$0" "$@"
fi

fail() { echo "Clear: $*" >&2; exit 1; }
pause_on_error() {
    if [[ $? != 0 && -t 0 ]]; then
        read -r -p "Press Enter to close this window." _ || true
    fi
}

mode=start
lan_ip=''
while (( $# )); do
    case $1 in
        --desktop) trap pause_on_error EXIT; export Clear_DESKTOP=1 ;;
        --install-only|--setup-only|--validate-only)
            [[ $mode == start ]] || fail "Choose one setup or validation mode."
            mode=$1 ;;
        --lan-ip)
            [[ $# -ge 2 && -n $2 && $2 != -* ]] || fail "Supply an address after --lan-ip."
            lan_ip=$2
            shift ;;
        -h|--help)
            echo "Usage: bash start-clear.sh [--lan-ip ADDRESS] [--install-only | --setup-only | --validate-only]"
            echo "Run without options to start Clear with both trained models."
            echo "  --lan-ip ADDRESS  Use this computer's private Wi-Fi or Ethernet address."
            echo "  --install-only    Install tools and packages without checking the LAN or models."
            echo "  --setup-only      Install dependencies and verify the LAN and both models."
            echo "  --validate-only   Check an existing setup without installing anything."
            echo "All three setup and validation options leave the servers stopped."
            exit 0 ;;
        *) fail "Unknown option $1. Run with --help for usage." ;;
    esac
    shift
done

# In offline mode Expo reports even a signed-in user as logged out.
if [[ $mode == start ]]; then
    case ${EXPO_OFFLINE-0} in
        0|[Ff][Aa][Ll][Ss][Ee]) ;;
        *) fail "Expo Go needs an online account check. In the Clear folder, run EXPO_OFFLINE=0 bash ./start-clear.sh to allow it for this launch." ;;
    esac
fi

unset CDPATH
if [[ $system == Linux ]]; then
    cd -- "$(dirname -- "$(realpath -- "${BASH_SOURCE[0]}")")"
else
    cd -P -- "$(dirname "${BASH_SOURCE[0]}")"
fi
[[ -f scripts/phone_dependencies.py && -f mobile/package-lock.json ]] ||
    fail "Extract all of Clear-1.0.0.zip before launching."
unset PYTHONHOME PYTHONPATH VIRTUAL_ENV FORCE_COLOR
export PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1
export EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1
tools_mode=setup
if [[ $mode == --validate-only ]]; then
    tools_mode=validate
else
    echo "Checking Python 3.13 and Node.js 22. First setup needs internet access."
fi
busy="Another Clear launcher is active. Stop it with Ctrl+C first."
case $system in
    Darwin)
        home=$HOME/.local/share/clear
        # shellcheck source=scripts/macos_tools.sh
        source scripts/macos_tools.sh
        clear_macos_tools "$home/tools" "$tools_mode"
        if [[ $tools_mode == setup ]]; then
            mkdir -p "$home"
            exec 9>>"$home/launcher.lock"
            # macOS has no flock command. The shell keeps the locked fd open through exec.
            "$Clear_PYTHON" -I -c 'import fcntl
try:
    fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    raise SystemExit(1)' || fail "$busy"
        fi
        venv=$home/venv-$Clear_NODE_ARCH
        ;;
    Linux)
        home=${XDG_DATA_HOME:-"$HOME/.local/share"}/clear
        [[ $home == /* ]] || fail "Use an absolute path for XDG_DATA_HOME."
        if [[ $tools_mode == setup ]]; then
            mkdir -p -- "$home"
            exec 9>>"$home/launcher.lock"
            flock -n 9 || fail "$busy"
        fi
        # shellcheck source=scripts/linux_tools.sh
        source scripts/linux_tools.sh
        clear_linux_tools "$home/tools" "$tools_mode"
        Clear_NODE_ARCH=x64
        venv=$home/venv
        ;;
    *) fail "Use a macOS or Linux computer, or run Start-Clear.cmd on Windows." ;;
esac
python=$venv/bin/python

if [[ $mode != --install-only ]]; then
    echo "Use only non-sensitive samples on a trusted network."
    set -- --address
    if [[ -n $lan_ip ]]; then set -- "$@" --lan-ip "$lan_ip"; fi
    address=$("$Clear_PYTHON" scripts/phone_services.py "$@")
    echo "Using $address. Connect the iPhone to this network."
    export ALLOWED_HOSTS="localhost,127.0.0.1,testserver,$address"
    export CORS_ORIGINS="http://localhost:8081,http://$address:8081"
fi

check_python() {
    [[ -x $python ]] && "$python" scripts/phone_dependencies.py >/dev/null
}
check_mobile() {
    "$Clear_PYTHON" scripts/phone_dependencies.py --app "$Clear_NODE_ARCH"
}

if [[ $mode == --validate-only ]]; then
    check_python || fail "Run bash start-clear.sh --setup-only first."
elif ! check_python 2>/dev/null; then
    echo "Installing the server and CPU version of PyTorch..."
    # venv cannot replace dangling symlinks left by a removed system Python.
    if [[ -d $venv && ( ! -x $python || ( $system == Darwin && $Clear_NODE_ARCH == x64 ) ) ]]; then
        backup=$(mktemp -d "$home/previous.XXXXXXXX")
        mv "$venv" "$backup/venv"
        echo "Saved the incomplete Python environment under $backup."
    fi
    if [[ $system == Darwin && $Clear_NODE_ARCH == x64 ]]; then
        # shellcheck source=scripts/macos_intel.sh
        source scripts/macos_intel.sh
        clear_intel_backend "$home" "$venv"
    else
        "$Clear_PYTHON" -m venv "$venv"
    fi
    "$python" -m pip install --disable-pip-version-check -r backend/requirements.txt
    if [[ $system == Linux ]]; then
        "$python" -m pip install --disable-pip-version-check \
            --index-url https://download.pytorch.org/whl/cpu -r backend/requirements-model.txt
    elif [[ $Clear_NODE_ARCH == arm64 ]]; then
        "$python" -m pip install --disable-pip-version-check \
            --only-binary=:all: -r backend/requirements-model.txt
    fi
    check_python || fail "Check the Python package errors above."
fi

if [[ $mode != --install-only ]]; then
    echo "Checking both trained models against ml/model.json..."
    "$python" backend/check_ready.py --lan-ip "$address" ||
        fail "Check the error above. Both trained models are included in Clear-1.0.0.zip."
fi
if ! check_mobile; then
    [[ $mode != --validate-only ]] || fail "App packages need setup. Run with --setup-only."
    echo "Installing the iPhone app dependencies..."
    (cd mobile && npm ci --include=dev --include=optional --no-audit --no-fund --prefer-offline) ||
        fail "App installation failed. Check the npm output and retry."
    check_mobile || fail "Installed packages do not match mobile/package-lock.json."
fi
if [[ $mode == --install-only ]]; then
    echo "Python and app packages are ready. Run without --install-only to start Clear."
    exit 0
fi
echo "Python, app packages and both models are ready."
[[ $mode == start ]] || exit 0

# Keep account handling in the project's Expo CLI. A network error must not trigger login.
expo_account() {
    local account status
    account=$(NO_COLOR=1 ./node_modules/.bin/expo whoami 2>&1) || {
        status=$?
        if [[ $status == 1 && $account == 'Not logged in' ]]; then return 1; fi
        fail "Could not check Expo. Check your connection and run npx expo whoami in mobile."
    }
    [[ $account =~ ^[A-Za-z0-9_.-]+$ ]] ||
        fail "Expo needs a personal account. Run npx expo login in mobile."
    case $(printf '%s' "$account" | tr '[:upper:]' '[:lower:]') in
        robot|anonymous) fail "Expo needs a personal account. Run npx expo login in mobile." ;;
    esac
    echo "Sign in to Expo Go on your iPhone as $account."
}
(
    cd mobile || fail "Could not open the mobile folder."
    if ! expo_account; then
        echo "Sign in on this computer using Expo's browser link. Free accounts at https://expo.dev/signup"
        ./node_modules/.bin/expo login --browser || fail "Expo sign-in did not finish. Retry setup."
        expo_account || fail "Expo still shows you as signed out."
    fi
) || exit 1

# Hand the terminal and the launcher lock to the process supervising both services.
exec "$python" scripts/phone_services.py --lan-ip "$address"

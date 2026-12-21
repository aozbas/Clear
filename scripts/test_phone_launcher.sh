#!/usr/bin/env bash
# Exercise the real launcher in an offline checkout with fake runtimes and services.
set -euo pipefail
unset Clear_DESKTOP EXPO_OFFLINE
host=$(uname -s)
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
app="$fixture/Developer's Clear folder"
export HOME="$fixture/test home" XDG_DATA_HOME="$fixture/data files"
export PATH="$HOME/bin:/usr/bin:/bin" TRACE="$fixture/trace"
mkdir -p "$app/scripts" "$app/mobile/node_modules/.bin" "$HOME/bin"
# Run the stand-ins on the same Bash as the tests, including macOS Bash 3.2.
ln -s "$BASH" "$HOME/bin/bash"
cp "$root/start-clear.sh" "$root/Start-Clear.command" "$app/"
touch "$app/mobile/package-lock.json" "$app/scripts/phone_dependencies.py"
cat >"$HOME/bin/uname" <<'UNAME'
#!/bin/bash
case ${1:--s} in
    -s) echo "$TEST_OS" ;;
    -m) if [[ $TEST_ARCH == x64 ]]; then echo x86_64; else echo arm64; fi ;;
    *) exit 1 ;;
esac
UNAME
chmod +x "$HOME/bin/uname"

cat >"$app/scripts/linux_tools.sh" <<'TOOLS'
clear_linux_tools() {
    [[ $1 == "$XDG_DATA_HOME/clear/tools" ]] || exit 1
    printf '%s ' "$2" >>"$TRACE"
    export Clear_PYTHON="$HOME/bin/python"
}
TOOLS
cat >"$app/scripts/macos_tools.sh" <<'TOOLS'
clear_macos_tools() {
    [[ $1 == "$HOME/.local/share/clear/tools" ]] || exit 1
    printf '%s ' "$2" >>"$TRACE"
    export Clear_PYTHON="$HOME/bin/python" Clear_NODE_ARCH="$TEST_ARCH"
}
TOOLS
cat >"$app/scripts/macos_intel.sh" <<'TOOLS'
clear_intel_backend() {
    [[ $TEST_ARCH == x64 && $1 == "$HOME/.local/share/clear" && $2 == "$1/venv-x64" ]] || exit 1
    printf 'intel ' >>"$TRACE"
    mkdir -p "$2/bin"
    ln -s "$Clear_PYTHON" "$2/bin/python"
}
TOOLS

cat >"$HOME/bin/python" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
event() { printf '%s ' "$1" >>"$TRACE"; }
case "$*" in
    '-I -c '*)
        [[ $TEST_OS == Darwin && $3 == *'fcntl.flock(9'* ]] || exit 1
        : >&9
        event lock
        [[ $SCENARIO != busy ]] ;;
    'scripts/phone_services.py --address'*)
        if [[ $SCENARIO == signed-in ]]; then
            [[ $# == 4 && $3 == --lan-ip && $4 == 192.168.1.23 ]] || exit 1
        else
            [[ $# == 2 ]] || exit 1
        fi
        event address
        [[ $SCENARIO != no-lan ]] || exit 1
        echo 192.168.1.23 ;;
    '-m venv '*)
        event venv
        [[ $3 == "$TEST_VENV" ]] || exit 1
        mkdir -p "$3/bin"
        ln -s "$0" "$3/bin/python" ;;
    '-m pip install '*'-r backend/requirements.txt')
        [[ $0 == "$TEST_VENV/bin/python" ]] || exit 1
        event api
        if [[ $TEST_OS == Darwin && $TEST_ARCH == x64 ]]; then touch "$TEST_VENV/ready"; fi ;;
    '-m pip install '*'--index-url https://download.pytorch.org/whl/cpu -r backend/requirements-model.txt')
        event torch
        touch "$TEST_VENV/ready" ;;
    '-m pip install '*'--only-binary=:all: -r backend/requirements-model.txt')
        event wheels
        touch "$TEST_VENV/ready" ;;
    scripts/phone_dependencies.py) [[ $0 == "$TEST_VENV/bin/python" && -f $TEST_VENV/ready ]] ;;
    'backend/check_ready.py --lan-ip 192.168.1.23')
        event models
        [[ $SCENARIO != bad-model ]] ;;
    'scripts/phone_dependencies.py --app '*)
        if [[ $SCENARIO == npm-failed ]]; then grep -q 'npm ' "$TRACE" || exit 1; fi
        [[ $# == 3 && $3 == "$TEST_ARCH" && -f $TEST_VENV.app-ready && $SCENARIO != bad-app ]] ;;
    'ci '*)
        event npm
        [[ $PWD == */mobile ]] || exit 1
        touch "$TEST_VENV.app-ready"
        [[ $SCENARIO != npm-failed ]] ;;
    whoami)
        event account
        case $SCENARIO in
            offline) echo 'Network error' >&2; exit 1 ;;
            mixed) echo 'Network error' >&2; echo 'Not logged in'; exit 1 ;;
            anonymous|robot|AnOnYmOuS|RoBoT) echo "$SCENARIO"; exit 0 ;;
            cancelled|still-out) echo 'Not logged in'; exit 1 ;;
            signed-out) grep -q 'login ' "$TRACE" || { echo 'Not logged in'; exit 1; } ;;
        esac
        echo test-user ;;
    'login --browser') event login; [[ $SCENARIO != cancelled ]] ;;
    'scripts/phone_services.py --lan-ip 192.168.1.23')
        event services
        [[ $0 == "$TEST_VENV/bin/python" ]] || exit 1
        [[ $SCENARIO != desktop || ${Clear_DESKTOP:-} == 1 ]] || exit 1
        [[ $ALLOWED_HOSTS == *,192.168.1.23 && $CORS_ORIGINS == *,http://192.168.1.23:8081 ]] || exit 1
        [[ $SCENARIO != failed-start ]] ;;
    *) event unexpected; echo "Unexpected command: $*" >&2; exit 1 ;;
esac
STUB
chmod +x "$HOME/bin/python"
ln -s "$HOME/bin/python" "$app/mobile/node_modules/.bin/expo"
ln -s "$HOME/bin/python" "$HOME/bin/npm"

# An exact sequence catches unwanted installs, login attempts or service starts.
check() {
    local scenario=$1 expected=$2 events=$3 result=ok
    local entry="$app/start-clear.sh"
    if [[ $scenario == desktop ]]; then entry="$app/Start-Clear.command"; fi
    shift 3
    : >"$TRACE"
    SCENARIO=$scenario "$BASH" "$entry" "$@" </dev/null >"$fixture/log" 2>&1 || result=error
    local actual
    actual=$(<"$TRACE")
    if [[ $result != "$expected" || ${actual% } != "$events" ]]; then
        cat "$fixture/log" >&2
        echo "$TEST_OS/$TEST_ARCH $scenario $*: expected $expected [$events], got $result [$actual]" >&2
        exit 1
    fi
}

check_options() {
    check help ok '' --help
    grep -q 'bash start-clear.sh' "$fixture/log"
    check conflict error '' --setup-only --validate-only
    check conflict error '' --install-only --setup-only
    check bad-ip error '' --lan-ip
}

check_installed() {
    local setup=$1 state
    for state in 1 TrUe invalid; do
        EXPO_OFFLINE=$state check offline-flag error ''
        grep -Fq 'EXPO_OFFLINE=0 bash ./start-clear.sh' "$fixture/log"
    done
    EXPO_OFFLINE=1 check ready ok 'validate address models' --validate-only
    EXPO_OFFLINE=1 check reuse ok "$setup address models" --setup-only
    EXPO_OFFLINE=1 check no-lan ok "$setup" --install-only
    for state in 0 FaLsE; do
        EXPO_OFFLINE=$state check signed-in ok "$setup address models account services" --lan-ip 192.168.1.23
    done
    check no-lan ok "$setup" --install-only
    check reuse ok "$setup address models" --setup-only
    check ready ok 'validate address models' --validate-only
    check bad-app error 'validate address models' --validate-only
    check bad-app error "$setup address models npm" --setup-only
    # A failed npm command can leave a complete inventory behind.
    check npm-failed error "$setup npm" --install-only
    check bad-model error "$setup address models"
    check no-lan error "$setup address"
    check signed-in ok "$setup address models account services" --lan-ip 192.168.1.23
    grep -q 'test-user' "$fixture/log"
    check signed-out ok "$setup address models account login account services"
    check cancelled error "$setup address models account login"
    check still-out error "$setup address models account login account"
    for state in offline mixed robot anonymous RoBoT AnOnYmOuS; do
        check "$state" error "$setup address models account"
    done
    check failed-start error "$setup address models account services"
}

cd "$HOME"
export TEST_OS=Darwin TEST_ARCH=arm64 TEST_VENV
check_options
for TEST_ARCH in arm64 x64; do
    TEST_VENV=$HOME/.local/share/clear/venv-$TEST_ARCH
    check missing error 'validate address' --validate-only
    [[ ! -e $TEST_VENV ]] || exit 1
    if [[ $TEST_ARCH == arm64 ]]; then
        check first ok 'setup lock venv api wheels npm' --install-only
    else
        check first ok 'setup lock intel api npm' --install-only
        # A stale Intel environment must move aside even if Python still runs.
        mv "$TEST_VENV/ready" "$TEST_VENV/stale"
        check repair ok 'setup lock intel api' --install-only
        saved=("$HOME"/.local/share/clear/previous.*/venv/stale)
        [[ -f ${saved[0]} ]] || exit 1
    fi
    check_installed 'setup lock'
    check desktop ok 'setup lock address models account services'
    check busy error 'setup lock'
    grep -q 'Another Clear launcher' "$fixture/log"
    echo "macOS $TEST_ARCH launcher checks passed."
done

# These cases need Linux's flock utility and a real Linux lock.
if [[ $host == Linux ]]; then
    TEST_OS=Linux TEST_ARCH=x64 TEST_VENV=$XDG_DATA_HOME/clear/venv
    check_options
    check missing error 'validate address' --validate-only
    [[ ! -e $XDG_DATA_HOME ]] || exit 1
    check first ok 'setup address venv api torch models npm' --setup-only
    ln -sfn "$HOME/missing-python" "$TEST_VENV/bin/python"
    check repair ok 'setup address venv api torch models' --setup-only
    saved=("$XDG_DATA_HOME"/clear/previous.*/venv/bin/python)
    [[ -L ${saved[0]} && ! -e ${saved[0]} ]] || exit 1
    check_installed setup
    exec 8>"$XDG_DATA_HOME/clear/launcher.lock"
    flock -n 8
    check busy error ''
    grep -q 'Another Clear launcher' "$fixture/log"
    echo "Linux launcher checks passed."
fi

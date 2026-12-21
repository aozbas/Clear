"""Find a LAN address or run CLEAR's API and interactive Expo Go server on Linux or macOS."""

import argparse
import http.client
import ipaddress
import json
import os
import re
import signal
import socket
import struct
import subprocess
import sys
import time
from contextlib import suppress
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
MOBILE = ROOT / "mobile"
PRIVATE = tuple(
    ipaddress.IPv4Network(cidr) for cidr in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
)


def usable_interface(path: Path, explicit: bool) -> bool:
    # ARPHRD_ETHER includes Wi-Fi. A real device excludes software bridges, tunnels
    # and container interfaces. Permit an explicit ethN inside a VM or container.
    if path.name.startswith(("lo", "tun", "tap", "wg", "vpn", "tailscale", "docker", "veth")):
        return False
    if (path / "tun_flags").exists() or (path / "bridge").exists():
        return False
    if not (path / "device").exists() and not (explicit and re.fullmatch(r"eth\d+", path.name)):
        return False
    kind = (path / "type").read_text().strip()
    state = (path / "operstate").read_text().strip()
    return kind == "1" and state == "up"


def addresses(explicit: bool) -> dict[str, str]:
    if sys.platform == "darwin":
        from scripts import macos_network

        return macos_network.addresses(explicit)

    import fcntl

    found = {}
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        for _, name in socket.if_nameindex():
            try:
                if usable_interface(Path("/sys/class/net") / name, explicit):
                    # SIOCGIFADDR returns the primary IPv4 address in ifreq.ifr_addr.
                    request = struct.pack("256s", os.fsencode(name))
                    reply = fcntl.ioctl(sock, 0x8915, request)
                    found[name] = socket.inet_ntoa(reply[20:24])
            except OSError:
                # The adapter disappeared or has no IPv4 address.
                continue
    return found


def lan_address(requested: str | None) -> str:
    candidates = {
        name: ip
        for name, ip in addresses(requested is not None).items()
        if any(ipaddress.IPv4Address(ip) in subnet for subnet in PRIVATE)
    }
    if requested is not None:
        if requested not in candidates.values():
            raise ValueError("Choose a private IPv4 address assigned to active Wi-Fi or Ethernet.")
        return requested
    if not candidates:
        raise ValueError("No active Wi-Fi or Ethernet adapter with a private IPv4 address found.")
    if len(candidates) > 1:
        choices = ", ".join(f"{name} ({ip})" for name, ip in candidates.items())
        raise ValueError(f"Choose the phone's network with --lan-ip ADDRESS. Found {choices}.")
    return next(iter(candidates.values()))


def listeners(port: int) -> set[str]:
    """Return listening socket inodes on Linux and owner PIDs on macOS."""
    if sys.platform == "darwin":
        from scripts import macos_network

        return macos_network.listeners(port)

    sockets = set()
    for table in (Path("/proc/net/tcp"), Path("/proc/net/tcp6")):
        if table.name == "tcp6" and not table.exists():
            continue
        for line in table.read_text().splitlines()[1:]:
            fields = line.split()
            if fields[3] == "0A" and int(fields[1].split(":")[1], 16) == port:
                sockets.add(f"socket:[{fields[9]}]")
    return sockets


def owns_listener(pid: int, port: int) -> bool:
    bound = listeners(port)
    if not bound:
        return False
    if sys.platform == "darwin":
        owned = {str(pid)}
    else:
        owned = set()
        for fd in Path(f"/proc/{pid}/fd").iterdir():
            with suppress(FileNotFoundError):
                owned.add(os.readlink(fd))
    if not bound <= owned:
        raise RuntimeError(f"Another process is listening on port {port}. Close it and retry.")
    return True


def ready(address: str, port: int, expected: dict | None) -> bool:
    # Connect directly to the chosen LAN IP. Never use a proxy or follow redirects.
    client = http.client.HTTPConnection(address, port, timeout=3)
    try:
        client.request("GET", "/ready" if expected else "/status")
        response = client.getresponse()
        if response.status != 200:
            return False
        body = response.read(16_384)
        if expected:
            data = json.loads(body)
            return isinstance(data, dict) and expected.items() <= data.items()
        root = unquote(response.getheader("X-React-Native-Project-Root", ""))
        return body == b"packager-status:running" and root == str(MOBILE)
    except (OSError, http.client.HTTPException, ValueError):
        return False
    finally:
        client.close()


def expo_environment(address: str) -> dict[str, str]:
    env = os.environ.copy()
    for key in (
        "CI",
        "EXPO_PACKAGER_PROXY_URL",
        "RCT_METRO_PORT",
        "EXPO_NO_QR_CODE",
        "EXPO_NO_CLIENT_ENV_VARS",
        "EXPO_OFFLINE",
    ):
        env.pop(key, None)
    env.update(
        NODE_ENV="development",
        EXPO_NO_DOTENV="1",
        REACT_NATIVE_PACKAGER_HOSTNAME=address,
        EXPO_PUBLIC_API_URL=f"http://{address}:8000",
    )
    return env


def stop_groups(children: list[subprocess.Popen]) -> None:
    # A group can outlive its leader. Stop the workers too, even on startup failure.
    for child in reversed(children):
        with suppress(ProcessLookupError):
            os.killpg(child.pid, signal.SIGTERM)
    deadline = time.monotonic() + 4
    while time.monotonic() < deadline:
        running = False
        for child in children:
            child.poll()
            with suppress(ProcessLookupError):
                os.killpg(child.pid, 0)
                running = True
        if not running:
            return
        time.sleep(0.1)
    for child in children:
        with suppress(ProcessLookupError):
            os.killpg(child.pid, signal.SIGKILL)
        child.wait()


def supervise(address: str, identity: dict) -> int:
    for port in (8000, 8081):
        if listeners(port):
            raise RuntimeError(f"Port {port} is already in use. Close the other service and retry.")

    import termios

    children = []
    terminal = termios.tcgetattr(0) if os.isatty(0) else None
    stopped = False

    def request_stop(*_):
        # Never raise between creating a process and recording it for cleanup.
        nonlocal stopped
        stopped = True

    prior = {
        sig: signal.signal(sig, request_stop)
        for sig in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM)
    }
    try:
        print(
            "Starting CLEAR. Expo may listen on all network adapters.\n"
            "Photos travel over unencrypted HTTP. Use non-sensitive samples on a trusted LAN.",
            flush=True,
        )
        api = subprocess.Popen(
            [
                sys.executable,
                "-B",
                "-m",
                "uvicorn",
                "backend.app.main:app",
                "--host",
                address,
                "--port",
                "8000",
                "--workers",
                "1",
                "--no-access-log",
                "--no-server-header",
            ],
            cwd=ROOT,
            stdin=subprocess.DEVNULL,
            start_new_session=True,
        )
        children.append(api)
        expected = dict(identity, pid=api.pid, status="ready")
        expo = None
        started = False
        deadline = time.monotonic() + 180
        while not stopped:
            if api.poll() is not None:
                raise RuntimeError("The CLEAR backend stopped. Check the errors above.")
            if expo and expo.poll() is not None:
                if started and expo.returncode in (0, -signal.SIGINT, 130):
                    return 0
                raise RuntimeError("Expo stopped. Check the errors above.")
            if started:
                time.sleep(0.25)
                continue
            if time.monotonic() > deadline:
                service = "Expo" if expo else "The backend"
                raise RuntimeError(f"{service} did not become ready. Check the errors above.")
            if expo is None:
                if owns_listener(api.pid, 8000) and ready(address, 8000, expected) and not stopped:
                    # Expo gets the original terminal for its QR code and keyboard commands.
                    expo = subprocess.Popen(
                        [
                            "node",
                            "node_modules/expo/bin/cli",
                            "start",
                            "--go",
                            "--lan",
                            "--port",
                            "8081",
                        ],
                        cwd=MOBILE,
                        env=expo_environment(address),
                        start_new_session=True,
                    )
                    children.append(expo)
                    deadline = time.monotonic() + 120
            elif owns_listener(expo.pid, 8081) and ready(address, 8081, None):
                if not owns_listener(api.pid, 8000) or not ready(address, 8000, expected):
                    raise RuntimeError("The backend changed while Expo started.")
                print(
                    f"\nOn iPhone, sign in to Expo Go with the same account. Scan the QR code\n"
                    f"with Camera or open exp://{address}:8081 in Safari. Allow local access.\n"
                    f"If it times out, check http://{address}:8000/health in Safari. Use the\n"
                    "same trusted Wi-Fi or connect to your iPhone's Personal Hotspot.\n"
                    "Press Ctrl+C here to stop both services.",
                    flush=True,
                )
                started = True
            time.sleep(0.25)
        return 0
    finally:
        stop_groups(children)
        if terminal is not None:
            with suppress(termios.error):
                termios.tcsetattr(0, termios.TCSANOW, terminal)
        for sig, handler in prior.items():
            signal.signal(sig, handler)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--address", action="store_true", help="Print the LAN address and exit.")
    parser.add_argument("--lan-ip", help="Use this adapter's private IPv4 address.")
    args = parser.parse_args()
    if sys.platform != "darwin" and not sys.platform.startswith("linux"):
        parser.error("Use this launcher on Linux or macOS.")
    try:
        address = lan_address(args.lan_ip)
        if args.address:
            print(address)
            return 0
        from scripts.phone_dependencies import expected_identity

        return supervise(address, expected_identity(False))
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        print(f"CLEAR could not start. {error}", file=sys.stderr)
        if not args.address and os.getenv("CLEAR_DESKTOP") == "1" and sys.stdin.isatty():
            with suppress(EOFError, KeyboardInterrupt):
                input("Press Enter to close this window.")
        return 1


if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))
    raise SystemExit(main())

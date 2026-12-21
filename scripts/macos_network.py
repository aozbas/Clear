"""Inspect macOS interfaces and TCP listeners using the system's read-only utilities."""

import ipaddress
import os
import re
import subprocess


def _output(command: str, *args: str, allow_no_match: bool = False) -> str:
    try:
        result = subprocess.run(
            [command, *args],
            env={**os.environ, "LC_ALL": "C"},
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError(f"{command} timed out while checking the local network.") from exc
    if result.returncode:
        # lsof reports an empty selection as exit 1 without diagnostics.
        if allow_no_match and result.returncode == 1 and not (result.stdout or result.stderr):
            return ""
        raise RuntimeError(f"Could not inspect the local network with {command}.")
    return result.stdout


def addresses(explicit: bool) -> dict[str, str]:
    # macOS names Wi-Fi and Ethernet interfaces enN. Exclude loopback, bridges,
    # peer-to-peer interfaces and VPNs even if explicitly requested.
    hardware = set()
    if not explicit:
        try:
            ports = _output("/usr/sbin/networksetup", "-listallhardwareports")
        except (OSError, RuntimeError) as error:
            raise RuntimeError(
                "networksetup could not list hardware ports. Select the active Wi-Fi or "
                "Ethernet address with --lan-ip ADDRESS."
            ) from error
        hardware = set(re.findall(r"^Device:[ \t]+(en[0-9]+)[ \t]*$", ports, re.MULTILINE))
    found = {}
    config = _output("/sbin/ifconfig", "-a")
    for block in re.split(r"(?=^\S+:)", config, flags=re.MULTILINE):
        header = re.match(r"(en[0-9]+): flags=[^<\n]*<([^>]+)>", block)
        if not header:
            continue
        name, flag_list = header.groups()
        if not explicit and name not in hardware:
            continue
        flags = set(flag_list.split(","))
        if not {"UP", "RUNNING", "BROADCAST"} <= flags or flags & {"POINTOPOINT", "LOOPBACK"}:
            continue
        if not re.search(r"^\s+status:\s+active\s*$", block, re.MULTILINE):
            continue
        primary = re.search(r"^\s+inet\s+(\S+)", block, re.MULTILINE)
        if primary:
            found[name] = str(ipaddress.IPv4Address(primary[1]))
    return found


def listeners(port: int) -> set[str]:
    """Return all owner PIDs, including IPv6 and wildcard listeners, without DNS lookups."""
    output = _output(
        "/usr/sbin/lsof", "-nP", "-t", f"-iTCP:{port}", "-sTCP:LISTEN", allow_no_match=True
    )
    owners = set(output.splitlines())
    if any(not owner.isdecimal() for owner in owners):
        raise RuntimeError(f"Could not identify the process listening on port {port}.")
    return owners

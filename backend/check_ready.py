"""Check the CLEAR LAN configuration and verify both model files without loading PyTorch."""

from __future__ import annotations

import argparse
import ipaddress
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from ml.manifest import (  # noqa: E402
    PHOTO_GATE,
    PhotoGate,
    photo_gate_path,
    verify_checkpoint_file,
    verify_photo_gate_file,
)

PRIVATE_NETWORKS = tuple(
    ipaddress.ip_network(network) for network in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
)


class NotReadyError(ValueError):
    """The LAN configuration or model files failed a startup check."""


def private_ipv4(value: str) -> ipaddress.IPv4Address:
    try:
        address = ipaddress.ip_address(value)
    except ValueError as exc:
        raise NotReadyError("The LAN address must be an IPv4 address.") from exc
    if not isinstance(address, ipaddress.IPv4Address) or not any(
        address in network for network in PRIVATE_NETWORKS
    ):
        raise NotReadyError("The LAN address must be a private (RFC1918) IPv4 address.")
    return address


def check(
    lan_ip: str,
    checkpoint: Path | None,
    allowed_hosts: str | None,
    gate: PhotoGate | None = PHOTO_GATE,
    gate_path: Path | None = None,
) -> None:
    address = private_ipv4(lan_ip)
    if allowed_hosts is not None:
        hosts = {host.strip() for host in allowed_hosts.split(",") if host.strip()}
        if any("*" in host for host in hosts):
            raise NotReadyError("ALLOWED_HOSTS must list explicit hosts only.")
        if str(address) not in hosts:
            raise NotReadyError("ALLOWED_HOSTS must include the LAN address.")
    if checkpoint is None:  # mock server
        return
    if not checkpoint.is_file():
        raise NotReadyError(f"The classifier file is missing at {checkpoint}.")
    try:
        verify_checkpoint_file(checkpoint)
    except ValueError as exc:
        raise NotReadyError(str(exc)) from exc
    if gate is None:
        return
    gate_path = gate_path or photo_gate_path(gate)
    if gate_path is None or not gate_path.is_file():
        raise NotReadyError(f"The photo filter file is missing at {gate_path}.")
    try:
        verify_photo_gate_file(gate_path, gate)
    except ValueError as exc:
        raise NotReadyError(str(exc)) from exc


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lan-ip", required=True, help="Private IPv4 address of this computer.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--checkpoint", type=Path, help="Check this file instead of MODEL_PATH.")
    mode.add_argument("--mock", action="store_true", help="Check network settings for mock tests.")
    args = parser.parse_args(argv)
    try:
        # Use the same environment, backend/.env and project-relative paths as the server.
        from backend.app.config import settings

        checkpoint = None if args.mock else (args.checkpoint or settings.resolved_model_path)
        check(
            args.lan_ip,
            checkpoint,
            settings.allowed_hosts if "allowed_hosts" in settings.model_fields_set else None,
        )
    except (OSError, NotReadyError) as exc:
        print(f"Setup check failed. {exc}", file=sys.stderr)
        return 1
    except ValueError:
        print("Setup check failed. Check the API environment and backend/.env.", file=sys.stderr)
        return 1
    print("Mock server network checks passed." if args.mock else "Network and model checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

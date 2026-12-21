"""Exercise the macOS helpers without network access or a physical adapter."""

import subprocess
import unittest
from unittest.mock import patch

from scripts import macos_network

PORTS = """Hardware Port: Wi-Fi
Device: en0
Ethernet Address: 00:11:22:33:44:55

Hardware Port: USB 10/100/1000 LAN
Device: en7
Ethernet Address: 00:11:22:33:44:66

Hardware Port: Thunderbolt Bridge
Device: bridge0
"""


def adapter(name, ip="192.168.10.2", flags="UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST"):
    return f"""{name}: flags=8863<{flags}> mtu 1500
        ether 00:11:22:33:44:55
        inet6 fe80::1%{name} prefixlen 64 secured scopeid 0x4
        inet {ip} netmask 0xffffff00 broadcast 192.168.10.255
        media: autoselect
        status: active
"""


def result(output="", status=0, error=""):
    return subprocess.CompletedProcess([], status, stdout=output, stderr=error)


class MacNetworkTests(unittest.TestCase):
    def setUp(self):
        self.run = self.enterContext(patch.object(subprocess, "run"))

    def test_selects_active_hardware_and_primary_ipv4_only(self):
        config = (
            adapter("lo0", "127.0.0.1")
            + adapter("en0")
            + "        inet 10.1.1.5 netmask 0xffffff00\n"
            + adapter("en7", "172.20.10.3")
            + adapter("en8")
            + adapter("bridge0")
        )
        self.run.side_effect = [result(PORTS), result(config)]
        self.assertEqual(
            macos_network.addresses(False), {"en0": "192.168.10.2", "en7": "172.20.10.3"}
        )
        commands = [call.args[0] for call in self.run.call_args_list]
        self.assertEqual(commands[0], ["/usr/sbin/networksetup", "-listallhardwareports"])
        self.assertEqual(commands[1], ["/sbin/ifconfig", "-a"])

    def test_explicit_choice_allows_virtual_ethernet_but_no_tunnels_or_inactive_devices(self):
        config = "".join(adapter(name) for name in ("utun2", "awdl0", "bridge0", "llw0", "lo0"))
        config += adapter("en0").replace("status: active", "status: inactive")
        config += adapter("en1", flags="UP,BROADCAST,RUNNING,POINTOPOINT")
        config += adapter("en2", flags="BROADCAST,RUNNING")
        config += adapter("en3").replace("inet 192.168.10.2", "inet6 fe80::2")
        config += adapter("en4").replace("status: active", "")
        config += adapter("en8", "10.0.0.2")
        self.run.return_value = result(config)
        self.assertEqual(macos_network.addresses(True), {"en8": "10.0.0.2"})
        self.run.assert_called_once()

    def test_lsof_limits_results_to_tcp_listeners_and_keeps_all_pids(self):
        self.run.side_effect = [result("51\n51\n52\n"), result(status=1)]
        self.assertEqual(macos_network.listeners(8081), {"51", "52"})
        self.assertEqual(
            self.run.call_args.args[0],
            ["/usr/sbin/lsof", "-nP", "-t", "-iTCP:8081", "-sTCP:LISTEN"],
        )
        self.assertEqual(macos_network.listeners(8000), set())

    def test_failed_checks_are_not_interpreted_as_unoccupied_ports(self):
        for reply in (
            result("invalid\n"),
            result(status=2),
            result(status=1, error="permission denied"),
            subprocess.TimeoutExpired("lsof", 10),
        ):
            with self.subTest(reply=reply), self.assertRaises(RuntimeError):
                self.run.side_effect = [reply]
                macos_network.listeners(8000)

    def test_hardware_lookup_failure_never_enables_unverified_interfaces(self):
        self.run.return_value = result(status=1)
        with self.assertRaisesRegex(RuntimeError, "networksetup"):
            macos_network.addresses(False)
        self.run.assert_called_once()

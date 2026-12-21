"""Offline tests of address selection, readiness and the Linux and macOS supervisor."""

import io
import ipaddress
import json
import os
import signal
import socket
import subprocess
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import quote

from scripts import macos_network
from scripts import phone_services as service

ADDRESS = "192.168.10.2"


class AddressTests(unittest.TestCase):
    def test_only_active_ethernet_and_wifi_devices_are_automatic(self):
        def eligible(name="eth0", *, device=True, explicit=False, state="up", kind="1"):
            directory = Mock(name=name)
            directory.name = name
            files = {"operstate": state, "type": kind}

            def attribute(key):
                result = Mock()
                result.exists.return_value = key == "device" and device
                result.read_text.return_value = files.get(key, "")
                return result

            directory.__truediv__ = Mock(side_effect=attribute)
            return service.usable_interface(directory, explicit)

        self.assertTrue(eligible("wlan0"))
        self.assertTrue(eligible("eth1"))
        self.assertFalse(eligible(state="down"))
        self.assertFalse(eligible(kind="772"))
        self.assertFalse(eligible(device=False))
        self.assertTrue(eligible(device=False, explicit=True))
        for name in ("lo", "tap0", "tun0", "wg0", "tailscale0", "docker0", "veth0"):
            with self.subTest(name=name):
                self.assertFalse(eligible(name, explicit=True))

    def test_address_mode_only_prints_the_address_and_never_touches_ports(self):
        with (
            patch.object(sys, "platform", "linux"),
            patch.object(sys, "argv", ["phone_services.py", "--address"]),
            patch.object(service, "addresses", return_value={"eth0": ADDRESS}),
            patch.object(service, "listeners", side_effect=AssertionError),
            redirect_stdout(io.StringIO()) as output,
        ):
            self.assertEqual(service.main(), 0)
        self.assertEqual(output.getvalue(), ADDRESS + "\n")

    def test_macos_address_mode_uses_the_same_private_ip_rules(self):
        with (
            patch.object(sys, "platform", "darwin"),
            patch.object(sys, "argv", ["phone_services.py", "--address", "--lan-ip", ADDRESS]),
            patch.object(macos_network, "addresses", return_value={"en0": ADDRESS}) as inspect,
            patch.object(service, "listeners", side_effect=AssertionError),
            redirect_stdout(io.StringIO()) as output,
        ):
            self.assertEqual(service.main(), 0)
            self.assertEqual(output.getvalue(), ADDRESS + "\n")
            inspect.assert_called_once_with(True)
            inspect.return_value = {"en1": "172.32.0.1"}
            with self.assertRaises(ValueError):
                service.lan_address("172.32.0.1")

    def test_explicit_address_must_be_assigned_and_private(self):
        with patch.object(
            service, "addresses", return_value={"eth0": ADDRESS, "wlan0": "10.0.0.1"}
        ):
            with self.assertRaisesRegex(ValueError, "--lan-ip"):
                service.lan_address(None)
            self.assertEqual(service.lan_address(ADDRESS), ADDRESS)
            with self.assertRaises(ValueError):
                service.lan_address("192.168.10.3")
        for ip in ("127.0.0.1", "172.32.0.1", "100.64.1.1", "169.254.1.1", "8.8.8.8"):
            with (
                self.subTest(ip=ip),
                patch.object(service, "addresses", return_value={"eth0": ip}),
            ):
                for selection in (ip, None):
                    with self.assertRaises(ValueError):
                        service.lan_address(selection)


class StartupTests(unittest.TestCase):
    def test_metro_gets_a_clean_environment_without_overwriting_parent_settings(self):
        old = {"CI": "1", "EXPO_NO_QR_CODE": "1", "EXPO_PUBLIC_API_URL": "old"}
        with patch.dict(os.environ, old):
            env = service.expo_environment(ADDRESS)
            self.assertEqual(os.environ["EXPO_PUBLIC_API_URL"], "old")
        self.assertEqual(env["REACT_NATIVE_PACKAGER_HOSTNAME"], ADDRESS)
        self.assertEqual(env["EXPO_PUBLIC_API_URL"], f"http://{ADDRESS}:8000")
        self.assertNotIn("CI", env)
        self.assertNotIn("EXPO_NO_QR_CODE", env)

    def test_readiness_checks_the_process_models_and_metro_project(self):
        expected = {"pid": 42, "status": "ready", "mode": "model", "gate_sha256": "abc"}
        with patch.object(service.http.client, "HTTPConnection") as connection:
            response = connection.return_value.getresponse.return_value
            response.status = 200
            response.read.return_value = json.dumps(expected).encode()
            self.assertTrue(service.ready(ADDRESS, 8000, expected))
            for key in expected:
                with self.subTest(key=key):
                    self.assertFalse(service.ready(ADDRESS, 8000, {**expected, key: "wrong"}))
            with patch.object(service, "MOBILE", Path("test app")):
                response.read.return_value = b"packager-status:running"
                response.getheader.return_value = quote(str(service.MOBILE))
                self.assertTrue(service.ready(ADDRESS, 8081, None))
                response.getheader.return_value = "other"
                self.assertFalse(service.ready(ADDRESS, 8081, None))
                response.status = 302
                self.assertFalse(service.ready(ADDRESS, 8081, None))
            connection.return_value.close.assert_called()

    def test_does_not_accept_another_process_on_either_port(self):
        with (
            patch.object(service, "listeners", side_effect=[set(), {"socket:[33]"}]),
            patch.object(service.subprocess, "Popen", side_effect=AssertionError),
            self.assertRaisesRegex(RuntimeError, "8081"),
        ):
            service.supervise(ADDRESS, {})
        with (
            patch.object(sys, "platform", "linux"),
            patch.object(service, "listeners", return_value={"socket:[33]"}),
            patch.object(Path, "iterdir", return_value=[Path("fd")]),
            patch.object(os, "readlink", return_value="socket:[44]"),
            self.assertRaisesRegex(RuntimeError, "8000"),
        ):
            service.owns_listener(42, 8000)

    def test_macos_requires_exactly_the_launchers_own_listener(self):
        with (
            patch.object(sys, "platform", "darwin"),
            patch.object(macos_network, "listeners", side_effect=[set(), {"42"}, {"42", "10"}]),
            patch.object(Path, "iterdir", side_effect=AssertionError),
        ):
            self.assertFalse(service.owns_listener(42, 8000))
            self.assertTrue(service.owns_listener(42, 8000))
            with self.assertRaisesRegex(RuntimeError, "8081"):
                service.owns_listener(42, 8081)


@unittest.skipUnless(sys.platform == "darwin", "Native macOS network utilities")
class MacIntegrationTests(unittest.TestCase):
    def test_lsof_identifies_a_local_listener_and_its_owner(self):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as local:
            local.bind(("127.0.0.1", 0))
            port = local.getsockname()[1]
            self.assertFalse(service.listeners(port))
            local.listen(1)
            self.assertTrue(service.owns_listener(os.getpid(), port))
            with self.assertRaisesRegex(RuntimeError, "Another process"):
                service.owns_listener(os.getppid(), port)

    def test_real_interface_lookup_and_address_cli_without_exposing_addresses(self):
        automatic = service.addresses(False)
        explicit = service.addresses(True)
        self.assertTrue(automatic.items() <= explicit.items())
        # A hosted runner may have no suitable adapter or several of them.
        eligible = [
            ip
            for ip in automatic.values()
            if any(ipaddress.IPv4Address(ip) in subnet for subnet in service.PRIVATE)
        ]
        result = subprocess.run(
            [sys.executable, "-B", service.__file__, "--address"],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if len(eligible) == 1:
            self.assertEqual(result.returncode, 0)
            self.assertTrue(result.stdout.strip() == eligible[0])
        else:
            self.assertEqual(result.returncode, 1)
            self.assertTrue(result.stdout == "")
            self.assertTrue("No active Wi-Fi" in result.stderr or "--lan-ip" in result.stderr)
        for ip in explicit.values():
            if any(ipaddress.IPv4Address(ip) in subnet for subnet in service.PRIVATE):
                self.assertTrue(service.lan_address(ip) == ip)
        with self.assertRaises(ValueError):
            service.lan_address("127.0.0.1")


@unittest.skipUnless(sys.platform in ("linux", "darwin"), "POSIX process groups")
class SupervisorTests(unittest.TestCase):
    def test_service_failure_and_signals_stop_both_groups(self):
        for stop in (None, signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            api, expo = Mock(pid=51), Mock(pid=52)
            api.poll.return_value = None
            expo.poll.return_value = 1 if stop is None else None
            with (
                self.subTest(stop=stop),
                patch.object(service, "listeners", return_value=set()),
                patch.object(service, "owns_listener", return_value=True),
                patch.object(service, "ready", return_value=True),
                patch.object(service.subprocess, "Popen", side_effect=[api, expo]) as spawn,
                patch.object(service, "stop_groups") as cleanup,
                patch.object(service.time, "sleep") as pause,
                redirect_stdout(io.StringIO()),
            ):
                if stop is None:
                    with self.assertRaisesRegex(RuntimeError, "Expo stopped"):
                        service.supervise(ADDRESS, {})
                else:
                    pause.side_effect = lambda _, sig=stop: os.kill(os.getpid(), sig)
                    self.assertEqual(service.supervise(ADDRESS, {}), 0)
                cleanup.assert_called_once_with([api, expo])
                self.assertTrue(
                    all(call.kwargs["start_new_session"] for call in spawn.call_args_list)
                )
                self.assertNotIn("stdin", spawn.call_args.kwargs)

    def test_unresponsive_descendants_are_killed_even_if_the_parent_exited(self):
        child = Mock(pid=67)
        child.poll.return_value = 0
        with (
            patch.object(os, "killpg") as kill,
            patch.object(service.time, "monotonic", side_effect=[0, 5]),
        ):
            service.stop_groups([child])
        kill.assert_any_call(67, signal.SIGTERM)
        kill.assert_any_call(67, signal.SIGKILL)
        child.wait.assert_called_once()

    @unittest.skipUnless(sys.platform == "linux", "The PTY fixture forks without exec")
    def test_interactive_child_reads_control_c_and_terminal_is_restored(self):
        import select
        import termios
        import time

        # A fake Metro puts its inherited terminal into raw mode, as Expo does.
        # No model, network connection or application server is used.
        run = subprocess.Popen
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        original = termios.tcgetattr(slave)
        fake = (
            "import os, signal, tty; signal.alarm(10); tty.setraw(0); "
            "print('input-ready', flush=True); assert os.read(0, 1) == b'\\x03'"
        )

        def spawn(command, **kwargs):
            if command[0] == "node":
                return run([sys.executable, "-B", "-c", fake], **kwargs)
            return run([sys.executable, "-B", "-c", "import time; time.sleep(10)"], **kwargs)

        child = os.fork()
        if child == 0:
            os.close(master)
            os.login_tty(slave)
            try:
                with (
                    patch.object(service, "listeners", return_value=set()),
                    patch.object(service, "owns_listener", return_value=True),
                    patch.object(service, "ready", return_value=True),
                    patch.object(service.subprocess, "Popen", side_effect=spawn),
                ):
                    os._exit(service.supervise(ADDRESS, {}))
            except BaseException:
                os._exit(1)
        deadline = time.monotonic() + 8
        output = b""
        try:
            while b"input-ready" not in output or b"exp://" not in output:
                self.assertTrue(
                    select.select([master], [], [], max(0, deadline - time.monotonic()))[0]
                )
                output += os.read(master, 4096)
            os.write(master, b"\x03")
            while time.monotonic() < deadline:
                done, status = os.waitpid(child, os.WNOHANG)
                if done:
                    child = None
                    self.assertEqual(os.waitstatus_to_exitcode(status), 0)
                    self.assertEqual(termios.tcgetattr(slave), original)
                    return
                time.sleep(0.05)
            self.fail("Supervisor did not stop after Ctrl+C")
        finally:
            if child:
                os.kill(child, signal.SIGTERM)
                os.waitpid(child, 0)

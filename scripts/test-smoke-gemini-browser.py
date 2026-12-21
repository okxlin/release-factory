#!/usr/bin/env python3
"""Keep file browsing covered across LinuxServer's Selkies route migration."""
import importlib.util
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("smoke", Path(__file__).with_name("smoke-gemini-browser.py"))
smoke = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(smoke)


class FileBrowserTests(unittest.TestCase):
    def run_smoke(self, route, *, listing="rf-smoke.txt", content="release-factory files smoke",
                  provider="nginx", version="selkies 2.3.0 (pixelflux, pcmflux)",
                  denied_status="401", wrong_password_status="401"):
        requested = []

        def docker(*args, **kwargs):
            output = ""
            if args[0] == "exec" and "curl" in args:
                url = args[-1]
                if "-w" in args:
                    output = wrong_password_status if "-u" in args else denied_status
                elif url.endswith("/health"):
                    output = '{"service":"browser-daemon"}'
                elif url == "https://127.0.0.1:3001/":
                    output = "desktop"
                else:
                    requested.append(url)
                    if not url.startswith("https://127.0.0.1:3001" + route):
                        raise RuntimeError("curl: (22) The requested URL returned error: 404")
                    output = content if url.endswith("rf-smoke.txt") else listing
            elif args[0] == "exec" and "nginx" in args:
                if provider != "nginx":
                    raise RuntimeError("nginx: executable file not found")
                output = "server { location " + ("/api" if route == "/api/files/" else "/files") + " { } }"
            elif args[0] == "exec" and "sh" in args and "command -v nginx" in args[-1]:
                return subprocess.CompletedProcess(args, 0 if provider == "nginx" else 1, "", "")
            elif args[0] == "exec" and "selkies" in args:
                if provider != "selkies":
                    raise RuntimeError("selkies: executable file not found")
                output = version
            return subprocess.CompletedProcess(args, 0, output, "")

        with patch.object(smoke, "docker", side_effect=docker):
            smoke.main("test-image", "linuxserver")
        return requested

    def test_selkies_v2_lists_and_downloads_through_api(self):
        self.assertEqual(self.run_smoke("/api/files/"), [
            "https://127.0.0.1:3001/api/files/",
            "https://127.0.0.1:3001/api/files/rf-smoke.txt",
        ] * 2)

    def test_older_base_images_keep_the_legacy_file_route(self):
        self.assertEqual(self.run_smoke("/files/"), [
            "https://127.0.0.1:3001/files/",
            "https://127.0.0.1:3001/files/rf-smoke.txt",
        ] * 2)

    def test_selkies_23_native_server_lists_and_downloads_without_nginx(self):
        self.assertEqual(self.run_smoke("/api/files/", provider="selkies"), [
            "https://127.0.0.1:3001/api/files/",
            "https://127.0.0.1:3001/api/files/rf-smoke.txt",
        ] * 2)

    def test_unreviewed_native_version_fails(self):
        with self.assertRaisesRegex(AssertionError, "Unreviewed Selkies"):
            self.run_smoke("/api/files/", provider="selkies", version="selkies 3.0.0 (native)")

    def test_selkies_231_native_server_preserves_file_contract(self):
        self.assertEqual(self.run_smoke("/api/files/", provider="selkies",
                                       version="selkies 2.3.1 (pixelflux, pcmflux)"), [
            "https://127.0.0.1:3001/api/files/",
            "https://127.0.0.1:3001/api/files/rf-smoke.txt",
        ] * 2)

    def test_unreviewed_native_patch_version_fails(self):
        with self.assertRaisesRegex(AssertionError, "Unreviewed Selkies"):
            self.run_smoke("/api/files/", provider="selkies", version="selkies 2.3.2 (native)")

    def test_missing_native_file_still_fails(self):
        with self.assertRaisesRegex(AssertionError, "did not list"):
            self.run_smoke("/api/files/", provider="selkies", listing="empty directory")

    def test_wrong_native_download_still_fails(self):
        with self.assertRaisesRegex(AssertionError, "content"):
            self.run_smoke("/api/files/", provider="selkies", content="wrong file")

    def test_unknown_desktop_provider_fails(self):
        with self.assertRaisesRegex(RuntimeError, "executable file not found"):
            self.run_smoke("/api/files/", provider="unknown")

    def test_native_unauthenticated_requests_still_fail(self):
        with self.assertRaisesRegex(AssertionError, "unauthenticated"):
            self.run_smoke("/api/files/", provider="selkies", denied_status="200")

    def test_nginx_unauthenticated_requests_still_fail(self):
        with self.assertRaisesRegex(AssertionError, "unauthenticated"):
            self.run_smoke("/api/files/", denied_status="200")

    def test_native_wrong_password_still_fails(self):
        with self.assertRaisesRegex(AssertionError, "wrong-password"):
            self.run_smoke("/api/files/", provider="selkies", wrong_password_status="200")

    def test_nginx_wrong_password_still_fails(self):
        with self.assertRaisesRegex(AssertionError, "wrong-password"):
            self.run_smoke("/api/files/", wrong_password_status="200")

    def test_missing_file_still_fails(self):
        with self.assertRaisesRegex(AssertionError, "did not list"):
            self.run_smoke("/api/files/", listing="empty directory")

    def test_wrong_download_still_fails(self):
        with self.assertRaisesRegex(AssertionError, "content"):
            self.run_smoke("/api/files/", content="wrong file")


if __name__ == "__main__":
    unittest.main()

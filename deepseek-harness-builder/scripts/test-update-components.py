#!/usr/bin/env python3
"""Exercise pin refresh and artifact boundaries without network access."""
import copy
import hashlib
import importlib.util
import io
import json
import subprocess
import sys
import tarfile
import tempfile
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("updater", HERE / "update-components.py")
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)


class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.lock = json.loads((HERE.parent / "image/components.lock.json").read_text())
        self.source = json.loads((HERE.parent / "image/dsh-source.json").read_text())
        self.image = lambda image, tag: next(v for k, v in self.lock["build_args"].items()
                                           if k.endswith("_IMAGE") and v.startswith(image + ":"))

    def refresh(self, keys, version, fetch=lambda url: b"archive", image=None):
        policy = [{"name": key, "pin": key} for key in keys]
        with patch.object(updater.checker, "upstream_version", return_value=(version, "https://example.test/release")):
            return updater.refresh(self.lock, self.source, policy, Mock(), fetch, image or self.image)

    def test_no_update_is_idempotent_and_does_not_downgrade(self):
        lock, source, changes = self.refresh(["PNPM_VERSION"], "1.0.0", fetch=Mock(side_effect=AssertionError))
        self.assertEqual((lock, source, changes), (self.lock, self.source, []))

    def test_npm_pin_and_checksum_change_together_without_mutating_input(self):
        original = copy.deepcopy(self.lock)
        lock, _, changes = self.refresh(["PNPM_VERSION"], "99.0.0")
        self.assertEqual(lock["build_args"]["PNPM_VERSION"], "99.0.0")
        self.assertEqual(lock["build_args"]["PNPM_ARCHIVE_SHA256"], hashlib.sha256(b"archive").hexdigest())
        self.assertTrue(changes)
        self.assertEqual(self.lock, original)

    def test_reviewed_npm_tar_override_refreshes_its_archive_without_changing_npm(self):
        original = copy.deepcopy(self.lock)
        selected = [component for component in updater.checker.load_policy(
            HERE.parent / "configs/component-update-policy.json")
            if component.get("pin") == "NPM_TAR_VERSION"]
        self.assertEqual(len(selected), 1)
        self.assertEqual(selected[0]["source"], {"type": "npm", "package": "tar"})
        self.assertIs(selected[0]["auto_update"], False)
        selected[0] = dict(selected[0], auto_update=True)
        archive = b"reviewed tar fixture"
        fetch = Mock(return_value=archive)
        with patch.object(updater.checker, "upstream_version", return_value=("99.0.0", "https://www.npmjs.com/package/tar/v/99.0.0")):
            lock, source, changes = updater.refresh(self.lock, self.source, selected, Mock(), fetch, self.image)
        fetch.assert_called_once_with("https://registry.npmjs.org/tar/-/tar-99.0.0.tgz")
        expected = copy.deepcopy(original)
        expected["build_args"].update(NPM_TAR_VERSION="99.0.0",
            NPM_TAR_ARCHIVE_SHA256=hashlib.sha256(archive).hexdigest())
        self.assertEqual(lock, expected)
        self.assertEqual(self.lock, original)
        self.assertEqual(source, self.source)
        self.assertEqual(len(changes), 1)

    def test_npm_and_tar_review_pins_do_not_block_independent_updates(self):
        original = copy.deepcopy(self.lock)
        selected = {"NPM_VERSION", "NPM_TAR_VERSION", "PNPM_VERSION"}
        policy = [component for component in updater.checker.load_policy(
            HERE.parent / "configs/component-update-policy.json") if component.get("pin") in selected]
        self.assertEqual({component["pin"] for component in policy}, selected)
        review = {component["pin"] for component in policy if component.get("auto_update") is False}
        self.assertEqual(review, {"NPM_VERSION", "NPM_TAR_VERSION"})
        archive = b"independent pnpm fixture"
        fetch = Mock(return_value=archive)
        with tempfile.TemporaryDirectory() as temporary:
            fixtures = Path(temporary)
            for name in ("npm-npm-next-11.json", "npm-tar.json", "npm-pnpm.json"):
                (fixtures / name).write_text('{"version":"99.0.0"}', encoding="utf-8")
            with patch("sys.stderr", new_callable=io.StringIO) as stderr:
                lock, source, changes = updater.refresh(self.lock, self.source, policy,
                    updater.checker.SourceClient(fixtures), fetch, self.image)
        fetch.assert_called_once_with("https://registry.npmjs.org/pnpm/-/pnpm-99.0.0.tgz")
        expected = copy.deepcopy(original)
        expected["build_args"].update(PNPM_VERSION="99.0.0",
            PNPM_ARCHIVE_SHA256=hashlib.sha256(archive).hexdigest())
        self.assertEqual(lock, expected)
        self.assertEqual(self.lock, original)
        self.assertEqual(source, self.source)
        self.assertEqual(len(changes), 1)
        self.assertIn("pnpm", changes[0])
        for name in ("npm 11 for workstation", "npm tar security override"):
            self.assertIn(f"{name}:", stderr.getvalue())
        self.assertEqual(stderr.getvalue().count("requires consumer review"), 2)

    def test_caddy_sdk_log_and_smtp_refresh_only_their_independent_pins(self):
        self.lock["build_args"].update(OTEL_SDK_LOG_VERSION="0.22.0", GO_SMTP_VERSION="0.25.0")
        original = copy.deepcopy(self.lock)
        selected = {"OTEL_SDK_LOG_VERSION", "GO_SMTP_VERSION"}
        policy = [c for c in updater.checker.load_policy(HERE.parent / "configs/component-update-policy.json")
                  if c.get("pin") in selected]
        self.assertEqual({c["pin"] for c in policy}, selected)
        with tempfile.TemporaryDirectory() as temporary:
            fixtures = Path(temporary)
            (fixtures / "go-module-go.opentelemetry.io-otel-sdk-log.txt").write_text("v0.22.0\nv1.47.0\n", encoding="utf-8")
            (fixtures / "go-module-github.com-emersion-go-smtp.txt").write_text("v0.25.0\nv0.25.1\n", encoding="utf-8")
            lock, source, changes = updater.refresh(self.lock, self.source, policy,
                updater.checker.SourceClient(fixtures), Mock(side_effect=AssertionError), self.image)
        expected = copy.deepcopy(original)
        expected["build_args"].update(OTEL_SDK_LOG_VERSION="1.47.0", GO_SMTP_VERSION="0.25.1")
        self.assertEqual(lock, expected)
        self.assertEqual(self.lock, original)
        self.assertEqual(source, self.source)
        self.assertEqual(len(changes), 2)

    def test_changed_license_rejects_entire_update(self):
        original = copy.deepcopy(self.lock)
        with self.assertRaisesRegex(ValueError, "license changed"):
            self.refresh(["PNPM_VERSION", "CADDY_VERSION"], "99.0.0")
        self.assertEqual(self.lock, original)

    def test_two_architecture_binary_hashes_are_independent(self):
        self.lock["build_args"]["RUFF_LICENSE_SHA256"] = hashlib.sha256(b"license").hexdigest()
        def fetch(url):
            return b"license" if url.endswith("/LICENSE") else url.encode()
        lock, _, _ = self.refresh(["RUFF_VERSION"], "99.0.0", fetch)
        for arch, triple in [("AMD64", "x86_64"), ("ARM64", "aarch64")]:
            url = f"https://github.com/astral-sh/ruff/releases/download/99.0.0/ruff-{triple}-unknown-linux-gnu.tar.gz"
            self.assertEqual(lock["build_args"]["RUFF_SHA256_" + arch], hashlib.sha256(url.encode()).hexdigest())

    def test_same_version_base_image_rebuild_is_detected(self):
        def image(name, tag):
            return f"{name}:{tag}@sha256:" + "a" * 64
        lock, _, changes = self.refresh([], "1.0.0", image=image)
        self.assertEqual(len(changes), 4)
        self.assertNotEqual(lock, self.lock)

    def test_caddy_source_release_can_precede_its_versioned_builder_image(self):
        major, minor, patch_version = self.lock["build_args"]["CADDY_VERSION"].split(".")
        version = f"{major}.{minor}.{int(patch_version) + 1}"
        builder_tag = f"{major}.{minor}-builder-alpine"
        self.lock["build_args"]["CADDY_LICENSE_SHA256"] = hashlib.sha256(b"license").hexdigest()

        def fetch(url):
            return b"license" if url.endswith("/LICENSE") else b"archive"

        def image(name, tag):
            if name == "caddy":
                self.assertEqual(tag, builder_tag, "the new patch release has no versioned builder yet")
                return f"caddy:{tag}@sha256:" + "a" * 64
            return self.image(name, tag)

        lock, _, _ = self.refresh(["CADDY_VERSION"], version, fetch, image)
        self.assertEqual(lock["build_args"]["CADDY_VERSION"], version)
        self.assertEqual(lock["build_args"]["CADDY_SOURCE_ARCHIVE_SHA256"], hashlib.sha256(b"archive").hexdigest())
        self.assertEqual(lock["build_args"]["CADDY_IMAGE"], f"caddy:{builder_tag}@sha256:" + "a" * 64)

    def test_source_archive_is_inspected_without_extraction(self):
        client = Mock()
        client.get_json.return_value = {"sha": "a" * 40}
        raw = io.BytesIO()
        with tarfile.open(fileobj=raw, mode="w:gz") as archive:
            for name in ["root/package.json", "root/apps/cli/package.json"]:
                data = b'{"version":"0.3.0"}'
                entry = tarfile.TarInfo(name); entry.size = len(data)
                archive.addfile(entry, io.BytesIO(data))
        result = updater.source_metadata("0.3.0", client, lambda url: raw.getvalue())
        self.assertEqual(result["version"], "0.3.0")
        self.assertEqual(result["archiveSha256"], hashlib.sha256(raw.getvalue()).hexdigest())
        with self.assertRaisesRegex(ValueError, "version does not match"):
            updater.source_metadata("0.3.1", client, lambda url: raw.getvalue())

    def test_artifact_redirects_allow_official_cdn_only(self):
        handler = updater.ArtifactRedirect()
        request = urllib.request.Request("https://github.com/astral-sh/uv/releases/download/x/asset")
        good = handler.redirect_request(request, None, 302, "", {}, "https://release-assets.githubusercontent.com/asset")
        self.assertEqual(good.host, "release-assets.githubusercontent.com")
        for target in ["https://attacker.test/asset", "http://github.com/asset", "https://user@github.com/asset"]:
            with self.assertRaises(ValueError):
                handler.redirect_request(request, None, 302, "", {}, target)


class PythonRequirementsTests(unittest.TestCase):
    def run_update(self, error=None, wheel_host="files.pythonhosted.org", report_version="1"):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            original = {}
            for name in ("components.lock.json", "dsh-source.json", "python-requirements.lock"):
                original[name] = (HERE.parent / "image" / name).read_text(encoding="utf-8")
                (root / name).write_text(original[name], encoding="utf-8")
            lock = json.loads(original["components.lock.json"])
            lock["build_args"]["PYTEST_VERSION"] = "99.0.0"
            source = json.loads(original["dsh-source.json"])

            def resolve(command, **kwargs):
                if error:
                    raise error
                report = {"version": report_version, "environment": {"python_version": "3.12", "sys_platform": "linux"}, "install": []}
                for line in original["python-requirements.lock"].splitlines():
                    name, version = line.split()[0].split("==")
                    if name == "pytest":
                        version = "99.0.0"
                    report["install"].append({
                        "metadata": {"name": name, "version": version},
                        "download_info": {"url": f"https://{wheel_host}/{name}-{version}-py3-none-any.whl",
                                          "archive_info": {"hashes": {"sha256": "a" * 64}}},
                    })
                Path(command[command.index("--report") + 1]).write_text(json.dumps(report), encoding="utf-8")
                return subprocess.CompletedProcess(command, 0, "", "")

            with patch.object(updater, "refresh", return_value=(lock, source, ["pytest update"])), \
                 patch.object(updater.checker, "SourceClient"), \
                 patch.object(subprocess, "run", side_effect=resolve), \
                 patch.object(sys, "version_info", (3, 12)), patch.object(sys, "platform", "linux"), \
                 patch.object(sys, "argv", ["update-components.py", "--image-dir", str(root), "--apply"]):
                if error or wheel_host != "files.pythonhosted.org" or report_version != "1":
                    expected = type(error) if error else ValueError
                    with self.assertRaises(expected):
                        updater.main()
                    for name, content in original.items():
                        self.assertEqual((root / name).read_text(encoding="utf-8"), content)
                else:
                    updater.main()
                    requirements = (root / "python-requirements.lock").read_text(encoding="utf-8")
                    self.assertIn("pytest==99.0.0 --hash=sha256:" + "a" * 64, requirements)
                    for line in original["python-requirements.lock"].splitlines()[1:]:
                        self.assertIn(line.split()[0], requirements)
                    self.assertEqual(json.loads((root / "components.lock.json").read_text(encoding="utf-8"))["build_args"]["PYTEST_VERSION"], "99.0.0")

    def test_pytest_update_regenerates_hash_lock_before_applying_pins(self):
        self.run_update()

    def test_resolution_failure_leaves_all_three_inputs_unchanged(self):
        self.run_update(error=RuntimeError("resolution failed"))

    def test_untrusted_wheel_source_leaves_all_three_inputs_unchanged(self):
        self.run_update(wheel_host="attacker.test")

    def test_unknown_report_version_leaves_all_three_inputs_unchanged(self):
        self.run_update(report_version="2")


if __name__ == "__main__":
    unittest.main()

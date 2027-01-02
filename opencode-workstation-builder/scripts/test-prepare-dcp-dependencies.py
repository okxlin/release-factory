#!/usr/bin/env python3
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

SPEC = importlib.util.spec_from_file_location("dcp", Path(__file__).resolve().parents[1]
                                           / "image/scripts/prepare-dcp-dependencies.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
PACKAGE = "@tarquinen/opencode-dcp@3.1.15"


class DcpTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="dcp-dependencies-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.baseline = self.root / "baseline"
        self.baseline.mkdir()
        (self.baseline / "package.json").write_text(json.dumps({"config": {
            "dcpPackage": PACKAGE, "dcpSerovalVersion": "1.6.9",
            "dcpTomlVersion": "5.0.1", "dcpZodVersion": "4.6.6",
            "dcpBabelVersion": "7.29.13", "dcpCrossSpawnVersion": "7.1.2",
            "dcpParse5Version": "8.1.1"}}))
        self.cache = self.root / "cache"
        self.directory = self.cache / "opencode/packages" / PACKAGE
        self.config = self.root / "config/opencode"
        self.run = Mock()

    def prepare(self, package=PACKAGE):
        MODULE.prepare(package, self.baseline, self.cache, self.run, config_dirs=[self.config])

    def seed(self, serializer, override=None, toml="5.0.1", zod="4.6.6", babel="7.29.13",
             cross_spawn="7.1.2", parse5="8.1.1"):
        (self.directory / "node_modules/@tarquinen/opencode-dcp").mkdir(parents=True, exist_ok=True)
        data = {"dependencies": {"@tarquinen/opencode-dcp": "3.1.15"},
                "overrides": {"unrelated": "2.0.0"}, "description": "keep this"}
        if override:
            data["overrides"]["seroval"] = override
        if toml:
            data["overrides"]["toml"] = toml
        if zod:
            data["overrides"]["zod"] = zod
        if babel:
            data["overrides"]["@babel/core"] = babel
        if cross_spawn:
            data["overrides"]["cross-spawn"] = cross_spawn
        if parse5:
            data["overrides"]["parse5"] = parse5
        (self.directory / "package.json").write_text(json.dumps(data))
        (self.directory / "package-lock.json").write_text(json.dumps({"packages": {
            "node_modules/seroval": {"version": serializer},
            "node_modules/toml": {"version": toml},
            "node_modules/zod": {"version": zod},
            "node_modules/@babel/core": {"version": babel},
            "node_modules/cross-spawn": {"version": cross_spawn},
            "node_modules/parse5": {"version": parse5}}}))

    def seed_config(self, zod="4.6.6", toml="5.0.1", cross_spawn="7.1.2", nested=False):
        plugin = "node_modules/@opencode-ai/plugin"
        (self.config / plugin).mkdir(parents=True)
        (self.config / "package.json").write_text(json.dumps({
            "dependencies": {"@opencode-ai/plugin": "1.18.30"},
            "overrides": {"unrelated": "2.0.0", "@opencode-ai/plugin": {
                "unrelated": "3.0.0", "zod": "4.6.6", "effect": {"toml": "5.0.1"},
                "@opencode-ai/sdk": {"cross-spawn": "7.1.2"}}}}))
        dependency_root = plugin + "/node_modules/" if nested else "node_modules/"
        effect = dependency_root + "effect"
        sdk = dependency_root + "@opencode-ai/sdk"
        toml_path = effect + "/node_modules/toml" if nested else "node_modules/toml"
        cross_spawn_path = sdk + "/node_modules/cross-spawn" if nested else "node_modules/cross-spawn"
        packages = {plugin: {"version": "1.18.30"}, effect: {"version": "4.0.0-beta.83"},
                    sdk: {"version": "1.18.30"}, cross_spawn_path: {"version": cross_spawn},
                    dependency_root + "zod": {"version": zod}, toml_path: {"version": toml}}
        if nested:
            packages["node_modules/zod"] = {"version": "3.25.76"}
            packages["node_modules/cross-spawn"] = {"version": "6.0.8"}
        (self.config / "package-lock.json").write_text(json.dumps({"packages": packages}))

    def test_fresh_cache_seeds_override_for_opencode_install(self):
        self.prepare()
        data = json.loads((self.directory / "package.json").read_text())
        self.assertEqual(data["overrides"], {"seroval": "1.6.9", "toml": "5.0.1", "zod": "4.6.6",
                                             "@babel/core": "7.29.13", "cross-spawn": "7.1.2",
                                             "parse5": "8.1.1"})
        config = json.loads((self.config / "package.json").read_text())
        self.assertEqual(config["overrides"], {"@opencode-ai/plugin": {
            "zod": "4.6.6", "effect": {"toml": "5.0.1"},
            "@opencode-ai/sdk": {"cross-spawn": "7.1.2"}}})
        self.run.assert_not_called()

    def test_existing_vulnerable_cache_is_refreshed_without_lifecycle_scripts(self):
        self.seed("1.5.6")
        self.prepare()
        data = json.loads((self.directory / "package.json").read_text())
        self.assertEqual(data["overrides"], {"unrelated": "2.0.0", "seroval": "1.6.9", "toml": "5.0.1",
                                             "zod": "4.6.6", "@babel/core": "7.29.13",
                                             "cross-spawn": "7.1.2", "parse5": "8.1.1"})
        self.assertEqual(data["description"], "keep this")
        self.assertEqual(data["dependencies"], {"@tarquinen/opencode-dcp": "3.1.15"})
        self.run.assert_called_once_with(["npm", "install", "--prefix", str(self.directory),
                                         "--ignore-scripts", "--no-audit", "--no-fund"], check=True)

    def test_fixed_cache_avoids_repeated_network_install(self):
        self.seed("1.6.9", "1.6.9")
        self.seed_config()
        self.prepare()
        self.run.assert_not_called()

    def test_stale_lock_is_retried_after_an_interrupted_refresh(self):
        self.seed("1.5.6", "1.6.9")
        self.prepare()
        self.run.assert_called_once()

    def test_stale_cache_dependency_is_refreshed_with_current_overrides(self):
        for name, version in (("toml", "4.3.0"), ("zod", "4.1.8"),
                              ("@babel/core", "7.29.0"), ("cross-spawn", "7.0.6"),
                              ("parse5", "7.3.0")):
            with self.subTest(package=name):
                self.seed("1.6.9", "1.6.9")
                lock = json.loads((self.directory / "package-lock.json").read_text())
                lock["packages"]["node_modules/" + name]["version"] = version
                (self.directory / "package-lock.json").write_text(json.dumps(lock))
                self.run.reset_mock()
                self.prepare()
                self.run.assert_called_once()

    def test_babel_major_is_preserved(self):
        data = json.loads((self.baseline / "package.json").read_text())
        data["config"]["dcpBabelVersion"] = "8.0.0"
        (self.baseline / "package.json").write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "Babel.*reviewed major"):
            self.prepare()
        self.assertFalse(self.cache.exists())

    def test_cross_spawn_major_is_preserved(self):
        data = json.loads((self.baseline / "package.json").read_text())
        data["config"]["dcpCrossSpawnVersion"] = "8.0.0"
        (self.baseline / "package.json").write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "cross-spawn.*reviewed major"):
            self.prepare()
        self.assertFalse(self.cache.exists())

    def test_parse5_override_is_seeded_for_the_default_plugin(self):
        data = json.loads((self.baseline / "package.json").read_text())
        data["config"]["dcpParse5Version"] = "8.1.1"
        (self.baseline / "package.json").write_text(json.dumps(data))
        self.prepare()
        actual = json.loads((self.directory / "package.json").read_text())
        self.assertEqual(actual["overrides"].get("parse5"), "8.1.1")
        self.run.assert_not_called()

    def test_parse5_major_is_preserved(self):
        data = json.loads((self.baseline / "package.json").read_text())
        data["config"]["dcpParse5Version"] = "9.0.0"
        (self.baseline / "package.json").write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "HTML parser.*reviewed major"):
            self.prepare()
        self.assertFalse(self.cache.exists())

    def test_stale_parse5_cache_is_refreshed_before_plugin_load(self):
        data = json.loads((self.baseline / "package.json").read_text())
        data["config"]["dcpParse5Version"] = "8.1.1"
        (self.baseline / "package.json").write_text(json.dumps(data))
        self.seed("1.6.9", "1.6.9")
        manifest = json.loads((self.directory / "package.json").read_text())
        manifest["overrides"]["parse5"] = "8.1.1"
        (self.directory / "package.json").write_text(json.dumps(manifest))
        lock = json.loads((self.directory / "package-lock.json").read_text())
        lock["packages"]["node_modules/parse5"] = {"version": "7.3.0"}
        (self.directory / "package-lock.json").write_text(json.dumps(lock))
        self.prepare()
        self.run.assert_called_once_with(["npm", "install", "--prefix", str(self.directory),
                                         "--ignore-scripts", "--no-audit", "--no-fund"], check=True)

    def test_stale_config_dependencies_are_refreshed_without_changing_other_overrides(self):
        self.seed_config(zod="4.1.8", toml="4.3.0")
        self.prepare()
        self.run.assert_called_once_with(["npm", "install", "--prefix", str(self.config),
                                         "--ignore-scripts", "--no-audit", "--no-fund"], check=True)
        data = json.loads((self.config / "package.json").read_text())
        self.assertEqual(data["dependencies"], {"@opencode-ai/plugin": "1.18.30"})
        self.assertEqual(data["overrides"]["unrelated"], "2.0.0")
        self.assertEqual(data["overrides"]["@opencode-ai/plugin"]["unrelated"], "3.0.0")

    def test_nested_fixed_config_dependencies_preserve_unrelated_zod_major(self):
        self.seed_config(nested=True)
        self.prepare()
        self.run.assert_not_called()

    def test_stale_nested_config_cross_spawn_refreshes_only_plugin_consumer(self):
        self.seed_config(cross_spawn="7.0.6", nested=True)
        self.prepare()
        self.run.assert_called_once_with(["npm", "install", "--prefix", str(self.config),
                                         "--ignore-scripts", "--no-audit", "--no-fund"], check=True)
        data = json.loads((self.config / "package.json").read_text())
        self.assertNotIn("cross-spawn", data["overrides"])
        self.assertEqual(data["overrides"]["@opencode-ai/plugin"]["@opencode-ai/sdk"],
                         {"cross-spawn": "7.1.2"})

    def test_custom_plugin_is_untouched(self):
        self.prepare("@tarquinen/opencode-dcp@3.2.0")
        self.assertFalse(self.cache.exists())
        self.assertFalse(self.config.exists())
        self.run.assert_not_called()

    def test_cache_symlink_cannot_retarget_writes(self):
        self.cache.mkdir()
        outside = self.root / "outside"
        outside.mkdir()
        (self.cache / "opencode").symlink_to(outside, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "symlink"):
            self.prepare()
        self.assertEqual(list(outside.iterdir()), [])

    def test_config_symlink_cannot_retarget_writes(self):
        self.config.parent.mkdir()
        outside = self.root / "outside"
        outside.mkdir()
        self.config.symlink_to(outside, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "symlink"):
            self.prepare()
        self.assertEqual(list(outside.iterdir()), [])


if __name__ == "__main__":
    unittest.main()

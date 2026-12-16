import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {patchRuntimePackages, verifyRuntimePackage} from '../openclaw-builder/image/patch-vendored-deps.mjs';

const runtimePins = JSON.parse(fs.readFileSync(new URL('../openclaw-builder/configs/components.json', import.meta.url))).runtime_packages;
const names = ['cross-spawn', 'ws'];
const pins = Object.fromEntries(names.map(name => [name, runtimePins[name]]));

test('repairs the real OpenClaw spawn and WebSocket packages without rewriting current packages or pnpm links', {timeout: 150000}, async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-spawn-ws-'));
  try {
    const dependencies = Object.fromEntries(names.flatMap(name => [
      [name, pins[name].from[0]], [`${name}-current`, `npm:${name}@${pins[name].version}`],
    ]));
    fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({private: true, dependencies}));
    execFileSync('npm', ['install', '--prefix', temporary, '--ignore-scripts', '--package-lock=false',
      '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {timeout: 120000, stdio: 'pipe'});
    const root = path.join(temporary, 'node_modules');
    const copies = names.flatMap(name => [false, true].map(current => {
      const version = current ? pins[name].version : pins[name].from[0];
      const original = path.join(root, current ? `${name}-current` : name);
      const directory = path.join(root, '.pnpm', `${name}@${version}`, 'node_modules', name);
      fs.mkdirSync(path.dirname(directory), {recursive: true});
      fs.renameSync(original, directory);
      fs.symlinkSync(path.relative(root, directory), original);
      return {name, current, version, original, directory, link: fs.readlinkSync(original),
        packageFile: path.join(directory, 'package.json')};
    }));
    const originals = new Map(copies.map(copy => [copy, fs.readFileSync(copy.packageFile)]));
    for (const copy of copies.filter(copy => !copy.current)) {
      const symptom = copy.name === 'ws' ? /automatic Pong queue exceeded the default limit/
        : /Missing expected exception/;
      assert.throws(() => verifyRuntimePackage(copy.name, copy.directory),
        error => symptom.test(error.stderr?.toString() ?? ''), `${copy.name} old package missed its advisory regression`);
    }
    const badPins = structuredClone(pins);
    badPins['cross-spawn'].sha512 = '0'.repeat(128);
    await assert.rejects(patchRuntimePackages(root, badPins), {code: 'ERR_ASSERTION'});
    for (const copy of copies) assert.deepEqual(fs.readFileSync(copy.packageFile), originals.get(copy),
      'invalid archive integrity changed an installed package');
    const receipt = await patchRuntimePackages(root, pins);
    assert.equal(receipt.length, copies.length);
    for (const copy of copies) {
      const repaired = JSON.parse(fs.readFileSync(copy.packageFile));
      assert.equal(repaired.version, pins[copy.name].version);
      assert.equal(repaired.license, 'MIT');
      assert.ok(fs.readFileSync(path.join(copy.directory, 'LICENSE'), 'utf8').trim());
      assert.equal(fs.readlinkSync(copy.original), copy.link);
      if (copy.current) assert.deepEqual(fs.readFileSync(copy.packageFile), originals.get(copy),
        'an already-current reviewed package was rewritten or downgraded');
      assert.deepEqual(repaired.dependencies, JSON.parse(originals.get(copy)).dependencies,
        'the reviewed replacement changed its runtime dependency ranges');
      verifyRuntimePackage(copy.name, copy.directory);
    }
    const preserved = new Map(copies.map(copy => [copy, ['package.json', 'index.js'].map(relative =>
      [relative, fs.readFileSync(path.join(copy.directory, relative))])]));
    await patchRuntimePackages(root, pins);
    for (const [copy, files] of preserved) {
      for (const [relative, bytes] of files) assert.deepEqual(fs.readFileSync(path.join(copy.directory, relative)), bytes);
    }
    for (const copy of copies.filter(copy => copy.current)) {
      const bytes = fs.readFileSync(copy.packageFile);
      const metadata = JSON.parse(bytes);
      metadata.version = copy.name === 'ws' ? '8.99.99' : '7.1.3';
      const unreviewed = JSON.stringify(metadata);
      fs.writeFileSync(copy.packageFile, unreviewed);
      await assert.rejects(patchRuntimePackages(root, pins), new RegExp(`unreviewed ${copy.name} version`));
      assert.equal(fs.readFileSync(copy.packageFile, 'utf8'), unreviewed);
      fs.writeFileSync(copy.packageFile, bytes);
    }
  } finally {
    fs.rmSync(temporary, {recursive: true});
  }
});

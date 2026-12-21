import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { patchMarkdownPackages, verifyMarkdown } from '../openclaw-builder/image/patch-vendored-deps.mjs';

const pins = JSON.parse(fs.readFileSync(new URL('../openclaw-builder/configs/components.json', import.meta.url))).markdown_packages;
const fromVersions = pin => Array.isArray(pin.from) ? pin.from : [pin.from];

for (const [markdownBaseline, argparseBaseline] of [
  [fromVersions(pins['markdown-it'])[0], '3.0.2'],
  [fromVersions(pins['markdown-it'])[0], '3.0.3'],
  [fromVersions(pins['markdown-it'])[1], '3.0.4'],
]) {
test('repairs Markdown ' + markdownBaseline + ' and preserves CLI consumers (argparse ' + argparseBaseline + ')', {timeout: 120000}, async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-markdown-test-'));
  try {
    const dependencies = {'markdown-it': markdownBaseline, argparse: argparseBaseline,
      entities: '8.1.0', 'linkify-it': '6.1.0', mdurl: '2.1.0', 'punycode.js': '2.3.1', 'uc.micro': '3.0.0'};
    fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({private: true, dependencies}));
    execFileSync('npm', ['install', '--prefix', temporary, '--ignore-scripts', '--package-lock=false',
      '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {timeout: 90000, stdio: 'pipe'});
    const root = path.join(temporary, 'node_modules');
    const directories = {};
    for (const [name, pin] of Object.entries(pins)) {
      const original = path.join(root, name);
      const baseline = name === 'argparse' ? argparseBaseline :
        name === 'markdown-it' ? markdownBaseline : fromVersions(pin)[0];
      const directory = path.join(root, '.pnpm', `${name}@${baseline}`, 'node_modules', name);
      fs.mkdirSync(path.dirname(directory), {recursive: true});
      fs.renameSync(original, directory);
      fs.symlinkSync(path.relative(root, directory), original);
      directories[name] = directory;
    }
    const directory = directories['markdown-it'];
    const unrelated = path.join(root, '.pnpm/argparse@2.0.1/node_modules/argparse');
    fs.mkdirSync(unrelated, {recursive: true});
    fs.writeFileSync(path.join(unrelated, 'package.json'), '{"name":"argparse","version":"2.0.1"}\n');
    const argparseLink = path.join(path.dirname(directory), 'argparse');
    fs.symlinkSync(path.relative(path.dirname(argparseLink), directories.argparse), argparseLink);
    const linkTarget = fs.readlinkSync(argparseLink);
    // The untouched advisory PoC exceeds the same deadline that the fixed package must meet.
    if (markdownBaseline === '15.0.2') assert.throws(() => verifyMarkdown(directory), {code: 'ETIMEDOUT'});
    else verifyMarkdown(directory);
    const badPins = structuredClone(pins);
    badPins['linkify-it'].sha512 = '0'.repeat(128);
    await assert.rejects(patchMarkdownPackages(root, badPins), {code: 'ERR_ASSERTION'});
    assert.equal(JSON.parse(fs.readFileSync(path.join(directories['linkify-it'], 'package.json'))).version,
      fromVersions(pins['linkify-it'])[0]);
    badPins['linkify-it'] = pins['linkify-it'];
    badPins.argparse.sha512 = '0'.repeat(128);
    await assert.rejects(patchMarkdownPackages(root, badPins), {code: 'ERR_ASSERTION'});
    assert.equal(JSON.parse(fs.readFileSync(path.join(directories.argparse, 'package.json'))).version, argparseBaseline);
    badPins.argparse = pins.argparse;
    badPins['markdown-it'].sha512 = '0'.repeat(128);
    await assert.rejects(patchMarkdownPackages(root, badPins), {code: 'ERR_ASSERTION'});
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'package.json'))).version, markdownBaseline);
    await patchMarkdownPackages(root, pins);
    for (const [name, pin] of Object.entries(pins)) {
      assert.ok(fs.lstatSync(path.join(root, name)).isSymbolicLink());
      assert.equal(JSON.parse(fs.readFileSync(path.join(root, name, 'package.json'))).version, pin.version);
    }
    assert.equal(fs.readlinkSync(argparseLink), linkTarget);
    assert.equal(JSON.parse(fs.readFileSync(path.join(unrelated, 'package.json'))).version, '2.0.1');
    await patchMarkdownPackages(root, pins); // Verify repaired packages without another download.
    const linkifyFile = path.join(directories['linkify-it'], 'package.json');
    const linkifyPackage = fs.readFileSync(linkifyFile);
    const unknownLinkify = JSON.parse(linkifyPackage);
    unknownLinkify.version = '6.1.99';
    fs.writeFileSync(linkifyFile, JSON.stringify(unknownLinkify));
    await assert.rejects(patchMarkdownPackages(root, pins), /unreviewed linkify-it version/);
    fs.writeFileSync(linkifyFile, linkifyPackage);
    const outside = path.join(temporary, 'outside');
    fs.renameSync(directory, outside);
    fs.symlinkSync(outside, directory);
    await assert.rejects(patchMarkdownPackages(root, pins), /unexpected Markdown dependency path/);
  } finally {
    fs.rmSync(temporary, {recursive: true});
  }
});
}

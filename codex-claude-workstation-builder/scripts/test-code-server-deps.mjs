import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { patchCodeServerDeps, verifyCodeServerWs, verifyEditorConfigDeps, verifyZod } from '../image/patch-code-server-deps.mjs';

function install(directory, dependencies) {
  fs.mkdirSync(directory, {recursive: true});
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({name: 'code-server', private: true, dependencies}));
  execFileSync('npm', ['install', '--prefix', directory, '--ignore-scripts', '--package-lock=false',
    '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {timeout: 120000, stdio: 'pipe'});
}

function installEditorConfig(extensions) {
  const vsix = process.env.CODE_SERVER_TEST_EDITORCONFIG_VSIX || path.join(path.dirname(extensions), 'editorconfig.vsix');
  if (!process.env.CODE_SERVER_TEST_EDITORCONFIG_VSIX) {
    execFileSync('curl', ['--proto', '=https', '--proto-redir', '=https', '--tlsv1.2',
      '--retry', '3', '--connect-timeout', '20', '--max-time', '120', '-fsSLo', vsix,
      'https://open-vsx.org/api/EditorConfig/EditorConfig/0.18.2/file/EditorConfig.EditorConfig-0.18.2.vsix'],
    {timeout: 130000, stdio: 'pipe'});
  }
  assert.equal(createHash('sha256').update(fs.readFileSync(vsix)).digest('hex'),
    'cbc0370ff204bc16d84a3ee6830536fc04355856fa0e895ab064e1a03cfcb84a');
  const directory = path.join(extensions, 'editorconfig.editorconfig-0.18.2-universal');
  execFileSync('python3', ['-c', `
import pathlib, stat, sys, zipfile
source = pathlib.Path(sys.argv[1]).resolve(strict=True)
destination = pathlib.Path(sys.argv[2]).resolve()
assert not destination.exists()
with zipfile.ZipFile(source) as archive:
    members = [entry for entry in archive.infolist() if entry.filename.startswith('extension/') and not entry.is_dir()]
    assert len({entry.filename for entry in members}) == len(members)
    assert 0 < len(members) < 200 and sum(entry.file_size for entry in members) < 1000000
    for entry in members:
        relative = pathlib.PurePosixPath(entry.filename).relative_to('extension')
        assert '..' not in relative.parts and chr(92) not in entry.filename
        assert not stat.S_ISLNK(entry.external_attr >> 16)
        assert (destination / pathlib.Path(*relative.parts)).resolve().is_relative_to(destination)
    print(f'EditorConfig VSIX: source={source}; target={destination}; files={len(members)}; bytes={sum(entry.file_size for entry in members)}', flush=True)
    for entry in members:
        relative = pathlib.PurePosixPath(entry.filename).relative_to('extension')
        target = destination / pathlib.Path(*relative.parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as stream:
            stream.write(archive.read(entry))
`, vsix, directory], {timeout: 15000, stdio: 'inherit'});
  return directory;
}

function treeDigest(directory) {
  const hash = createHash('sha256');
  function visit(relative) {
    const file = path.join(directory, relative);
    const stat = fs.lstatSync(file);
    hash.update(JSON.stringify([relative, stat.mode]));
    if (stat.isSymbolicLink()) hash.update(fs.readlinkSync(file));
    else if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) visit(path.join(relative, name));
    else hash.update(fs.readFileSync(file));
  }
  visit('');
  return hash.digest('hex');
}

test('repairs real code-server dependency layouts and preserves the sandbox v3 contract', {timeout: 240000}, () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'code-server-deps-test-'));
  const root = path.join(temporary, 'code-server');
  const staging = path.join(temporary, 'security');
  const extensions = path.join(temporary, 'extensions');
  const editorConfig = path.join(extensions, 'editorconfig.editorconfig-0.18.2-universal');
  const bracePackage = path.join(editorConfig, 'node_modules/editorconfig/node_modules/brace-expansion/package.json');
  const vscode = path.join(root, 'lib/vscode');
  const versions = new Map([
    ['node_modules/ws', '8.23.0'],
    ['node_modules/body-parser', '2.3.0'],
    ['node_modules/follow-redirects', '1.16.0'],
    ['lib/vscode/node_modules/ws', '8.21.0'],
    ['lib/vscode/node_modules/zod', '4.4.3'],
    ['lib/vscode/node_modules/@github/copilot-sdk/node_modules/zod', '4.3.6'],
    ['lib/vscode/node_modules/@vscode/sandbox-runtime/node_modules/zod', '3.25.76'],
  ]);
  const patch = (requested = 'editorconfig.editorconfig') => patchCodeServerDeps(root, staging, extensions, requested);
  const trees = () => [treeDigest(root), treeDigest(extensions)];
  let originalTrees;
  function unchanged() {
    for (const [relative, version] of versions) {
      assert.equal(JSON.parse(fs.readFileSync(path.join(root, relative, 'package.json'))).version, version);
    }
    assert.equal(JSON.parse(fs.readFileSync(bracePackage)).version, '5.0.5');
    assert.equal(fs.readdirSync(root).some(name => name.startsWith('.release-factory-security-')), false);
    if (originalTrees) assert.deepEqual(trees(), originalTrees, 'rejected input or rollback changed an installed tree');
  }
  try {
    assert.equal(installEditorConfig(extensions), editorConfig);
    install(root, {'body-parser': '2.3.0', 'follow-redirects': '1.16.0', express: '5.2.1', ws: '8.23.0'});
    install(vscode, {ws: '8.21.0', zod: '4.4.3', 'copilot-zod': 'npm:zod@4.3.6', '@vscode/sandbox-runtime': '0.0.1'});
    const copilot = path.join(vscode, 'node_modules/@github/copilot-sdk/node_modules');
    fs.mkdirSync(copilot, {recursive: true});
    fs.renameSync(path.join(vscode, 'node_modules/copilot-zod'), path.join(copilot, 'zod'));
    unchanged();
    assert.throws(() => verifyCodeServerWs(root), /automatic Pong queue exceeded the default limit/);
    for (const [relative, version] of [...versions].filter(([relative]) => relative.endsWith('/zod'))) {
      assert.throws(() => verifyZod(path.join(root, relative), version.startsWith('3.') ? 'v3' : 'v4'),
        /bounded zod container parsed oversized elements/);
    }
    fs.mkdirSync(staging);
    for (const name of ['package.json', 'package-lock.json']) {
      fs.copyFileSync(new URL('../image/code-server-security/' + name, import.meta.url),
        path.join(staging, name));
    }
    execFileSync('npm', ['ci', '--prefix', staging, '--install-strategy=nested', '--omit=dev',
      '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'],
    {timeout: 120000, stdio: 'pipe'});
    originalTrees = trees();
    assert.throws(() => verifyEditorConfigDeps(editorConfig), /5\.0\.5/);

    for (const [file, version, expected] of [
      [path.join(editorConfig, 'package.json'), '0.18.3', /unreviewed EditorConfig extension version/],
      [path.join(editorConfig, 'node_modules/editorconfig/package.json'), '3.0.3', /unreviewed editorconfig consumer version/],
      [bracePackage, '5.0.12', /unreviewed brace-expansion version/],
      [path.join(root, 'node_modules/ws/package.json'), '8.23.1', /unreviewed ws version/],
      [path.join(vscode, 'node_modules/ws/package.json'), '8.21.1', /unreviewed ws version/],
    ]) {
      const original = fs.readFileSync(file);
      fs.writeFileSync(file, JSON.stringify({...JSON.parse(original), version}));
      assert.throws(patch, expected);
      fs.writeFileSync(file, original);
      unchanged();
    }
    const unknownEditorConfig = path.join(extensions, 'editorconfig.editorconfig-0.18.3-universal');
    fs.renameSync(editorConfig, unknownEditorConfig);
    assert.throws(patch, /unreviewed EditorConfig extension layout/);
    fs.renameSync(unknownEditorConfig, editorConfig);
    unchanged();
    const absentEditorConfig = path.join(temporary, 'absent-editorconfig');
    fs.renameSync(editorConfig, absentEditorConfig);
    assert.throws(patch, /requested EditorConfig extension is missing/);
    fs.renameSync(absentEditorConfig, editorConfig);
    unchanged();

    const zodPackage = path.join(vscode, 'node_modules/zod/package.json');
    const originalZod = fs.readFileSync(zodPackage);
    fs.writeFileSync(zodPackage, JSON.stringify({...JSON.parse(originalZod), version: '4.4.2'}));
    assert.throws(patch, /unreviewed zod version/);
    fs.writeFileSync(zodPackage, originalZod);
    unchanged();

    const parser = path.join(root, 'node_modules/body-parser');
    const outside = path.join(temporary, 'outside-body-parser');
    fs.renameSync(parser, outside);
    fs.symlinkSync(outside, parser);
    assert.throws(patch, /unexpected dependency path/);
    fs.unlinkSync(parser);
    fs.renameSync(outside, parser);
    unchanged();

    const rootWs = path.join(root, 'node_modules/ws');
    const outsideWs = path.join(temporary, 'outside-root-ws');
    fs.renameSync(rootWs, outsideWs);
    fs.symlinkSync(outsideWs, rootWs);
    assert.throws(patch, /unexpected dependency path/);
    fs.unlinkSync(rootWs);
    fs.renameSync(outsideWs, rootWs);
    unchanged();

    const brace = path.dirname(bracePackage);
    const outsideBrace = path.join(temporary, 'outside-brace-expansion');
    fs.renameSync(brace, outsideBrace);
    fs.symlinkSync(outsideBrace, brace);
    assert.throws(patch, /unexpected dependency path/);
    fs.unlinkSync(brace);
    fs.renameSync(outsideBrace, brace);
    unchanged();

    // A deliberately mismatched resolved dependency must roll back every replacement.
    const contentTypePackage = path.join(staging, 'node_modules/body-parser/node_modules/content-type/package.json');
    const originalContentType = fs.readFileSync(contentTypePackage);
    fs.writeFileSync(contentTypePackage, JSON.stringify({...JSON.parse(originalContentType), version: '2.0.0'}));
    assert.throws(patch, /2\.0\.0/);
    fs.writeFileSync(contentTypePackage, originalContentType);
    unchanged();

    const balancedPackage = path.join(staging, 'node_modules/brace-expansion/node_modules/balanced-match/package.json');
    const originalBalanced = fs.readFileSync(balancedPackage);
    fs.writeFileSync(balancedPackage, JSON.stringify({...JSON.parse(originalBalanced), version: '4.0.3'}));
    assert.throws(patch, /4\.0\.3/);
    fs.writeFileSync(balancedPackage, originalBalanced);
    unchanged();
    console.log('Verified unknown/missing EditorConfig, unsafe paths and complete rollback without installed-tree changes');

    const lowerLayerDirectories = new Set([...versions.keys()].map(relative => path.join(root, relative)));
    lowerLayerDirectories.add(brace);
    const rename = fs.renameSync;
    try {
      // Reproduce overlayfs: directories from an older image layer cannot be renamed.
      fs.renameSync = (source, destination) => {
        if (lowerLayerDirectories.has(source)) {
          throw Object.assign(new Error('EXDEV: cannot rename an old image-layer directory'), {code: 'EXDEV'});
        }
        return rename(source, destination);
      };
      patch();
    } finally {fs.renameSync = rename;}
    assert.equal(JSON.parse(fs.readFileSync(bracePackage)).version, '5.1.6');
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'node_modules/ws/package.json'))).version, '8.23.4',
      'code-server must replace its own vulnerable WebSocket dependency');
    const sandboxPackage = JSON.parse(fs.readFileSync(path.join(root,
      'lib/vscode/node_modules/@vscode/sandbox-runtime/node_modules/zod/package.json')));
    assert.equal(sandboxPackage.main, './v3/index.cjs');
    assert.equal(sandboxPackage.module, './v3/index.js');
    assert.equal(sandboxPackage.types, './v3/index.d.cts');
    assert.deepEqual(sandboxPackage.exports['.'], sandboxPackage.exports['./v3']);
    const patchedTrees = trees();
    patch();
    assert.deepEqual(trees(), patchedTrees, 'repeated replacement changed an installed tree');
    console.log('Verified content-hash idempotency of code-server and EditorConfig dependency trees');

    // code-server 4.145.2 bundles this newer upstream redirect client.
    install(root, {'body-parser': '2.3.0', 'follow-redirects': '1.16.2', express: '5.2.1', ws: '8.23.0'});
    const redirectsPackage = path.join(root, 'node_modules/follow-redirects/package.json');
    const originalRedirects = fs.readFileSync(redirectsPackage);
    fs.writeFileSync(redirectsPackage, JSON.stringify({...JSON.parse(originalRedirects), version: '1.17.0'}));
    assert.throws(patch, /unreviewed follow-redirects version/);
    fs.writeFileSync(redirectsPackage, originalRedirects);
    patch();

    // A custom list that did not request EditorConfig can omit it.
    const beforeOmission = trees();
    fs.renameSync(editorConfig, absentEditorConfig);
    patch('redhat.vscode-yaml');
    fs.renameSync(absentEditorConfig, editorConfig);
    assert.deepEqual(trees(), beforeOmission);
    console.log('Verified custom extension omission remains supported');

    // Reviewed code-server releases bundle these exact Microsoft SDK versions.
    // The newest reviewed SDK resolves VS Code's hoisted Zod 4.6.7 tree.
    const legacySdk = path.join(vscode, 'node_modules/@github/copilot-sdk');
    const microsoftSdk = path.join(vscode, 'node_modules/@microsoft/copilot-sdk');
    fs.mkdirSync(path.dirname(microsoftSdk), {recursive: true});
    fs.renameSync(legacySdk, microsoftSdk);
    const sdkManifest = path.join(microsoftSdk, 'package.json');
    for (const version of ['2.0.3', '2.0.10-unstable.48192117278.g64d038d',
      '2.0.12-unstable.49385676310.g5d55d6d']) {
      const hoisted = version === '2.0.12-unstable.49385676310.g5d55d6d';
      const nestedZod = path.join(microsoftSdk, 'node_modules/zod');
      const movedZod = path.join(temporary, 'previous-sdk-zod');
      if (hoisted) fs.renameSync(nestedZod, movedZod);
      fs.writeFileSync(sdkManifest, JSON.stringify({name: '@microsoft/copilot-sdk', version,
        ...(hoisted ? {dependencies: {zod: '4.6.7'}} : {})}));
      const reviewedSdk = fs.readFileSync(sdkManifest);
      if (hoisted) {
        const beforeUnknownZod = trees();
        fs.renameSync(movedZod, nestedZod);
        assert.throws(patch, /unreviewed Microsoft Copilot SDK Zod layout/);
        fs.renameSync(nestedZod, movedZod);
        fs.writeFileSync(sdkManifest, JSON.stringify({name: '@microsoft/copilot-sdk', version,
          dependencies: {zod: '4.6.8'}}));
        assert.throws(patch, /unreviewed Microsoft Copilot SDK Zod dependency/);
        fs.writeFileSync(sdkManifest, reviewedSdk);
        assert.deepEqual(trees(), beforeUnknownZod);
      }
      const beforeUnknownSdk = trees();
      for (const unknownVersion of ['2.0.4', '2.0.10', '2.0.10-unstable.48192117278.g64d038e',
        '2.0.12', '2.0.12-unstable.49385676310.g5d55d6e']) {
        fs.writeFileSync(sdkManifest, JSON.stringify({name: '@microsoft/copilot-sdk', version: unknownVersion}));
        assert.throws(patch, /unreviewed Microsoft Copilot SDK version/);
        fs.writeFileSync(sdkManifest, reviewedSdk);
        assert.deepEqual(trees(), beforeUnknownSdk);
      }
      fs.mkdirSync(legacySdk);
      assert.throws(patch, /unreviewed Copilot SDK layout/);
      fs.rmdirSync(legacySdk);
      patch();
      const migratedTrees = trees();
      patch();
      assert.deepEqual(trees(), migratedTrees);
      const resolvedZod = hoisted ? path.join(vscode, 'node_modules/zod') : nestedZod;
      assert.equal(JSON.parse(fs.readFileSync(path.join(resolvedZod, 'package.json'))).version, '4.6.7');
    }
    console.log('Verified Microsoft Copilot SDK layout, rejection of unknown or duplicate SDKs, and idempotency');
  } finally {fs.rmSync(temporary, {recursive: true, force: true});}
});

test('keeps the agent SDK archive extraction contained with the reviewed tar API', {timeout: 120000}, async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'code-server-tar-test-'));
  try {
    const dockerfile = fs.readFileSync(new URL('../image/Dockerfile', import.meta.url), 'utf8');
    const version = process.env.CODE_SERVER_TEST_TAR_VERSION || dockerfile.match(/^ARG CODE_SERVER_TAR_VERSION=(\S+)$/m)?.[1];
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const runtime = path.join(temporary, 'runtime');
    install(runtime, {tar: version});
    const require = createRequire(path.join(runtime, 'package.json'));
    const pkg = require('tar/package.json');
    const esm = path.join(runtime, 'node_modules/tar', pkg.exports['.'].import.default);
    const fixture = path.join(temporary, 'fixture');
    execFileSync('python3', ['-c', `
import io, pathlib, sys, tarfile
root = pathlib.Path(sys.argv[1]); root.mkdir()
for name, records in {
    'valid': [('valid.txt', b'valid', None)],
    'direct': [('evil', None, '../secret.txt')],
    # https://github.com/advisories/GHSA-mhqm-9wj8-w7r4
    'nested': [('s1', None, '.'), ('s2', None, 's1/../secret.txt')],
}.items():
    with tarfile.open(root / (name + '.tar.gz'), 'w:gz') as archive:
        for path, data, link in records:
            entry = tarfile.TarInfo(path); entry.mode = 0o644
            if link is not None:
                entry.type = tarfile.SYMTYPE; entry.linkname = link
                archive.addfile(entry)
            else:
                entry.size = len(data); archive.addfile(entry, io.BytesIO(data))
`, fixture], {timeout: 10000, stdio: 'pipe'});
    for (const [mode, tar] of [['cjs', require('tar')], ['esm', await import(pathToFileURL(esm))]]) {
      const base = path.join(temporary, mode);
      fs.mkdirSync(base);
      fs.writeFileSync(path.join(base, 'secret.txt'), 'canary');
      for (const name of ['valid', 'direct', 'nested']) {
        const destination = path.join(base, name);
        fs.mkdirSync(destination);
        try {
          // VS Code agentHostMain uses this exact file/cwd Promise API.
          await tar.x({file: path.join(fixture, name + '.tar.gz'), cwd: destination});
        } catch (error) {
          if (name === 'valid') throw error;
        }
        if (name === 'valid') assert.equal(fs.readFileSync(path.join(destination, 'valid.txt'), 'utf8'), 'valid');
        for (const link of ['evil', 's2']) {
          const file = path.join(destination, link);
          if (fs.existsSync(file)) assert.ok(fs.realpathSync.native(file).startsWith(destination + path.sep),
            'SDK archive symlink escapes extraction root');
        }
        assert.equal(fs.readFileSync(path.join(base, 'secret.txt'), 'utf8'), 'canary');
      }
    }
    console.log('Verified agent SDK tar.x file extraction, valid control, and direct/nested symlink containment in CJS/ESM');
  } finally {fs.rmSync(temporary, {recursive: true, force: true});}
});

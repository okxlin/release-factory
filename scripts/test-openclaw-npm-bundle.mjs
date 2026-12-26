import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { patchNpmBundles, verifyIpAddress, verifySelectorParser } from '../openclaw-builder/image/patch-vendored-deps.mjs';

const pins = JSON.parse(fs.readFileSync(new URL('../openclaw-builder/configs/components.json', import.meta.url))).npm_bundled;

// GHSA-xjj6-f33q-929c: the caught fetch rejection must not leave a crashing internal stream.
const undiciRegression = `
  import assert from 'node:assert/strict';
  import {once} from 'node:events';
  import {createRequire} from 'node:module';
  import {createServer} from 'node:net';
  const {Client, fetch} = createRequire(import.meta.url)(process.argv[1]);
  const response = Buffer.from('HTTP/1.1 200 OK\\r\\nContent-Encoding: ' +
    Array(6).fill('gzip').join(', ') + '\\r\\nContent-Length: 1\\r\\nConnection: close\\r\\n\\r\\n');
  let closed;
  const socketClosed = new Promise(resolve => { closed = resolve; });
  const server = createServer(socket => {
    socket.once('close', closed);
    socket.once('data', () => socket.end(response));
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const client = new Client(url);
  try {
    await assert.rejects(fetch(url, {dispatcher: client}), error => {
      assert.match(error.cause?.message || '', /content-encoding/);
      return true;
    });
    await socketClosed;
    await new Promise(resolve => setTimeout(resolve, 100));
    console.log('bundled undici rejected excessive encoding without an orphan stream');
  } finally { await client.destroy(); await new Promise(resolve => server.close(resolve)); }
`;

test('repairs real old npm undici copies and rejects unsafe replacement inputs', {timeout: 150000}, async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-npm-undici-'));
  try {
    const pin = pins.undici;
    const versions = Array.isArray(pin.from) ? pin.from : [pin.from];
    const dependencies = Object.fromEntries(versions.map((version, index) => [`undici-${index}`, `npm:undici@${version}`]));
    fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({private: true, dependencies}));
    execFileSync('npm', ['install', '--prefix', temporary, '--ignore-scripts', '--package-lock=false',
      '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {timeout: 120000, stdio: 'pipe'});
    const root = path.join(temporary, 'node_modules');
    const directories = versions.map((version, index) => {
      const original = path.join(root, `undici-${index}`);
      const npmVersion = index ? `12.2.${index - 1}` : '11.20.0';
      const directory = path.join(root, `.pnpm/npm@${npmVersion}/node_modules/npm/node_modules/undici`);
      fs.mkdirSync(path.dirname(directory), {recursive: true});
      fs.renameSync(original, directory);
      fs.symlinkSync(path.relative(root, directory), original);
      return {directory, original, version, link: fs.readlinkSync(original)};
    });
    const run = directory => spawnSync(process.execPath,
      ['--input-type=module', '-e', undiciRegression, directory], {encoding: 'utf8', timeout: 15000});
    for (const {directory, version} of directories) {
      const result = run(directory);
      // The previous reviewed target already fixes the orphan-stream bug;
      // keep its safe behavior covered while upgrading to the new target.
      if (version === '6.29.1') {
        assert.equal(result.status, 0, result.stderr || result.stdout);
        assert.match(result.stdout, /without an orphan stream/);
      } else {
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /Unhandled 'error' event|UND_ERR_RES_CONTENT_LENGTH_MISMATCH|ResponseContentLengthMismatchError/);
      }
    }
    await assert.rejects(patchNpmBundles(root, {undici: {...pin, sha512: '0'.repeat(128)}}), {code: 'ERR_ASSERTION'});
    for (const {directory, version} of directories) {
      assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'package.json'))).version, version);
    }
    const packageFile = path.join(directories.at(-1).directory, 'package.json');
    const originalPackage = fs.readFileSync(packageFile);
    fs.writeFileSync(packageFile, JSON.stringify({...JSON.parse(originalPackage), version: '6.28.2'}));
    await assert.rejects(patchNpmBundles(root, {undici: pin}), /unreviewed bundled undici version/);
    fs.writeFileSync(packageFile, JSON.stringify({...JSON.parse(originalPackage), version: '7.18.0'}));
    await assert.rejects(patchNpmBundles(root, {undici: pin}), /unreviewed bundled undici version/);
    fs.writeFileSync(packageFile, originalPackage);
    await patchNpmBundles(root, {undici: pin});
    for (const {directory, original, link} of directories) {
      assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'package.json'))).version, pin.version);
      assert.equal(fs.readlinkSync(original), link);
      const result = run(directory);
      assert.equal(result.error, undefined, result.error?.message);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.match(result.stdout, /without an orphan stream/);
    }
  } finally {
    fs.rmSync(temporary, {recursive: true});
  }
});

// These bundled versions come from https://registry.npmjs.org/npm/12.2.1.
test('repairs the complete real npm 12.2.1 pnpm bundle and preserves its CLI', {timeout: 150000}, async () => {
  const version = '12.2.1';
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-npm-12-2-1-'));
  try {
    fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({private: true, dependencies: {npm: version}}));
    execFileSync('npm', ['install', '--prefix', temporary, '--ignore-scripts', '--package-lock=false',
      '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {timeout: 120000, stdio: 'pipe'});
    const root = path.join(temporary, 'node_modules');
    const original = path.join(root, 'npm');
    const directory = path.join(root, `.pnpm/npm@${version}/node_modules/npm`);
    fs.mkdirSync(path.dirname(directory), {recursive: true});
    fs.renameSync(original, directory);
    fs.symlinkSync(path.relative(root, directory), original);
    const link = fs.readlinkSync(original);
    const packageFile = path.join(directory, 'package.json');
    const packageBytes = fs.readFileSync(packageFile);
    const npmLicense = fs.readFileSync(path.join(directory, 'LICENSE'));
    assert.equal(JSON.parse(packageBytes).version, version);
    const bundled = name => path.join(directory, 'node_modules', name);
    const sourceVersions = {'brace-expansion': '5.0.12', undici: '6.29.0',
      'ip-address': '10.7.2', 'postcss-selector-parser': '7.1.6', tar: '7.5.22'};
    assert.deepEqual(Object.keys(pins).sort(), Object.keys(sourceVersions).sort());
    for (const [name, version] of Object.entries(sourceVersions)) {
      assert.equal(JSON.parse(fs.readFileSync(path.join(bundled(name), 'package.json'))).version, version);
    }
    await patchNpmBundles(root, pins);
    const licenses = {'brace-expansion': ['LICENSE'], undici: ['LICENSE', 'lib/web/fetch/LICENSE'],
      'ip-address': ['LICENSE'], 'postcss-selector-parser': ['LICENSE-MIT'], tar: ['LICENSE.md']};
    for (const [name, pin] of Object.entries(pins)) {
      const repaired = JSON.parse(fs.readFileSync(path.join(bundled(name), 'package.json')));
      assert.equal(repaired.version, pin.version);
      assert.equal(repaired.license, name === 'tar' ? 'BlueOak-1.0.0' : 'MIT');
      for (const license of licenses[name]) {
        assert.ok(fs.readFileSync(path.join(bundled(name), license), 'utf8').trim(), `missing ${name} ${license}`);
      }
    }
    assert.deepEqual(fs.readFileSync(packageFile), packageBytes);
    assert.deepEqual(fs.readFileSync(path.join(directory, 'LICENSE')), npmLicense);
    assert.equal(fs.readlinkSync(original), link);
    const cli = path.join(directory, 'bin/npm-cli.js');
    assert.equal(execFileSync(process.execPath, [cli, '--version'], {encoding: 'utf8', timeout: 10000}).trim(), version);
    const query = JSON.parse(execFileSync(process.execPath, [cli, 'query', '[name="npm"]'],
      {cwd: temporary, encoding: 'utf8', timeout: 15000}));
    assert.ok(query.some(pkg => pkg.name === 'npm' && pkg.version === version));
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', undiciRegression, bundled('undici')],
      {encoding: 'utf8', timeout: 15000});
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /without an orphan stream/);
    const unknownVersions = {'brace-expansion': '5.1.1', undici: '6.29.3',
      'ip-address': '10.7.9', 'postcss-selector-parser': '7.2.2', tar: '8.0.6'};
    for (const [name, version] of Object.entries(unknownVersions)) {
      const packageFile = path.join(bundled(name), 'package.json');
      const repairedPackage = fs.readFileSync(packageFile);
      const unreviewedPackage = JSON.stringify({...JSON.parse(repairedPackage), version});
      fs.writeFileSync(packageFile, unreviewedPackage);
      await assert.rejects(patchNpmBundles(root, pins), new RegExp(`unreviewed bundled ${name} version`));
      assert.equal(fs.readFileSync(packageFile, 'utf8'), unreviewedPackage);
      fs.writeFileSync(packageFile, repairedPackage);
    }
    const integrityPackage = path.join(bundled('ip-address'), 'package.json');
    const repairedPackage = fs.readFileSync(integrityPackage);
    const reviewedPackage = JSON.stringify({...JSON.parse(repairedPackage), version: sourceVersions['ip-address']});
    fs.writeFileSync(integrityPackage, reviewedPackage);
    const badPins = structuredClone(pins);
    badPins['ip-address'].sha512 = '0'.repeat(128);
    await assert.rejects(patchNpmBundles(root, badPins), {
      code: 'ERR_ASSERTION', actual: pins['ip-address'].sha512, expected: badPins['ip-address'].sha512,
    });
    assert.equal(fs.readFileSync(integrityPackage, 'utf8'), reviewedPackage);
    fs.writeFileSync(integrityPackage, repairedPackage);
    await patchNpmBundles(root, pins);
  } finally {
    fs.rmSync(temporary, {recursive: true});
  }
});

test('repairs only the two vulnerable dependencies inside bundled npm', async () => {
  const selected = {'brace-expansion': pins['brace-expansion'], undici: pins.undici};
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-npm-test-'));
  try {
    const root = path.join(temporary, 'node_modules');
    const npm = path.join(root, '.pnpm/npm@11.20.0/node_modules/npm');
    fs.mkdirSync(npm, {recursive: true});
    fs.writeFileSync(path.join(npm, 'package.json'), '{"name":"npm","version":"11.20.0"}\n');
    const bundled = [];
    for (const [index, npmVersion] of ['11.20.0', '12.2.0', '12.2.1', '12.2.2'].entries()) {
      for (const [name, pin] of Object.entries(selected)) {
        const directory = path.join(root, `.pnpm/npm@${npmVersion}/node_modules/npm/node_modules`, name);
        fs.mkdirSync(directory, {recursive: true});
        const versions = Array.isArray(pin.from) ? pin.from : [pin.from];
        fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({name, version: versions[index % versions.length]}));
        bundled.push({name, directory, version: pin.version});
      }
    }
    const unrelated = path.join(root, 'unrelated');
    fs.mkdirSync(unrelated);
    fs.writeFileSync(path.join(unrelated, 'package.json'), '{"name":"undici","version":"6.28.0"}');
    await patchNpmBundles(root, selected);
    for (const {name, directory, version} of bundled) {
      const pkg = JSON.parse(fs.readFileSync(path.join(directory, 'package.json')));
      assert.equal(pkg.version, version);
      assert.equal(pkg.name, name);
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(unrelated, 'package.json'))).version, '6.28.0');
    assert.equal(fs.readFileSync(path.join(npm, 'package.json'), 'utf8'), '{"name":"npm","version":"11.20.0"}\n');
    await patchNpmBundles(root, selected); // Idempotent and does not download the archives again.
  } finally {
    fs.rmSync(temporary, {recursive: true});
  }
});

test('rejects a bundle dependency that escapes its npm root', async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-npm-escape-'));
  try {
    const root = path.join(temporary, 'node_modules');
    const npm = path.join(root, '.pnpm/npm@11.20.0/node_modules/npm/node_modules');
    const outside = path.join(temporary, 'outside');
    fs.mkdirSync(npm, {recursive: true});
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'package.json'), '{"name":"undici","version":"6.28.0"}');
    fs.symlinkSync(outside, path.join(npm, 'undici'));
    await assert.rejects(patchNpmBundles(root, pins), /unexpected bundled npm dependency path/);
  } finally {
    fs.rmSync(temporary, {recursive: true});
  }
});

for (const refresh of [false, true]) {
  test(`repairs the real global npm bundle${refresh ? ' after upstream npm update' : ''} and preserves its CLI`, {timeout: 150000}, async () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-global-npm-'));
    try {
      const components = JSON.parse(fs.readFileSync(new URL('../openclaw-builder/configs/components.json', import.meta.url)));
      const version = components.build_args.OPENCLAW_NPM_VERSION;
      fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({private: true, dependencies: {npm: version}}));
      execFileSync('npm', ['install', '--prefix', temporary, '--ignore-scripts', '--package-lock=false',
        '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {timeout: 120000, stdio: 'pipe'});
      const root = path.join(temporary, 'node_modules');
      const directory = path.join(root, 'npm');
      const packageFile = path.join(directory, 'package.json');
      const originalPackage = fs.readFileSync(packageFile);
      assert.equal(JSON.parse(originalPackage).version, version);
      const cliFile = path.join(directory, 'bin/npm-cli.js');
      if (refresh) {
        // Replay the upstream Dockerfile: its semver update changes the bundled
        // dependencies even when OPENCLAW_NPM_VERSION stays pinned.
        const pkg = JSON.parse(originalPackage);
        delete pkg.devDependencies;
        fs.writeFileSync(packageFile, `${JSON.stringify(pkg, null, 2)}\n`);
        execFileSync(process.execPath, [cliFile, 'update', '--prefix', directory, '--omit=dev',
          '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'],
          {timeout: 120000, stdio: 'pipe'});
        fs.writeFileSync(packageFile, originalPackage);
        // Keep live registry drift tied to the exact reviewed target. Unknown
        // versions still fail here and in patchNpmBundles until reviewed.
        assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'node_modules/brace-expansion/package.json'))).version,
          pins['brace-expansion'].version);
      }
      const braceFile = path.join(directory, 'node_modules/brace-expansion/package.json');
      const refreshedBrace = refresh ? fs.readFileSync(braceFile) : null;
      await patchNpmBundles(root, pins);
      for (const [name, pin] of Object.entries(pins)) {
        assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'node_modules', name, 'package.json'))).version, pin.version);
      }
      if (refresh) assert.deepEqual(fs.readFileSync(braceFile), refreshedBrace);
      assert.deepEqual(fs.readFileSync(packageFile), originalPackage);
      const cli = execFileSync(process.execPath, [cliFile, '--version'],
        {encoding: 'utf8', timeout: 15000});
      assert.equal(cli.trim(), version);
      execFileSync(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import {createRequire} from 'node:module';
        const {minimatch} = createRequire(process.argv[1])('minimatch');
        assert.equal(minimatch('file02.txt', 'file{01..03}.txt'), true);
        assert.equal(minimatch('file04.txt', 'file{01..03}.txt'), false);
      `, packageFile], {timeout: 10000, stdio: 'pipe'});
      await patchNpmBundles(root, pins);
    } finally {
      fs.rmSync(temporary, {recursive: true});
    }
  });
}

test('rejects a global npm bundle that escapes its supplied root', async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-global-npm-escape-'));
  try {
    const root = path.join(temporary, 'node_modules');
    const outside = path.join(temporary, 'outside/npm');
    fs.mkdirSync(root);
    fs.mkdirSync(path.join(outside, 'node_modules/brace-expansion'), {recursive: true});
    fs.writeFileSync(path.join(outside, 'package.json'), '{"name":"npm","version":"11.21.2"}');
    const packageFile = path.join(outside, 'node_modules/brace-expansion/package.json');
    fs.writeFileSync(packageFile, '{"name":"brace-expansion","version":"5.0.12"}');
    const original = fs.readFileSync(packageFile);
    fs.symlinkSync(outside, path.join(root, 'npm'));
    await assert.rejects(patchNpmBundles(root, pins), /unexpected bundled npm.*path/);
    assert.deepEqual(fs.readFileSync(packageFile), original);
  } finally {
    fs.rmSync(temporary, {recursive: true});
  }
});


test('repairs the actual pnpm npm distribution networking and selector dependencies', {timeout: 150000}, async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-npm-network-'));
  try {
    fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({private: true, dependencies: {npm: '12.2.0'}}));
    execFileSync('npm', ['install', '--prefix', temporary, '--ignore-scripts', '--package-lock=false',
      '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {timeout: 120000, stdio: 'pipe'});
    const root = path.join(temporary, 'node_modules');
    const original = path.join(root, 'npm');
    const directory = path.join(root, '.pnpm/npm@12.2.0/node_modules/npm');
    fs.mkdirSync(path.dirname(directory), {recursive: true});
    fs.renameSync(original, directory);
    fs.symlinkSync(path.relative(root, directory), original);
    const link = fs.readlinkSync(original);
    const packageFile = path.join(directory, 'package.json');
    const packageBytes = fs.readFileSync(packageFile);
    const selected = {'ip-address': pins['ip-address'], 'postcss-selector-parser': pins['postcss-selector-parser']};
    const bundled = name => path.join(directory, 'node_modules', name);
    const oldVersions = Object.fromEntries(Object.keys(selected).map(name =>
      [name, JSON.parse(fs.readFileSync(path.join(bundled(name), 'package.json'))).version]));
    assert.equal(oldVersions['ip-address'], '10.5.0');
    assert.equal(oldVersions['postcss-selector-parser'], '7.1.4');
    assert.throws(() => verifyIpAddress(bundled('ip-address')),
      error => /IPv6 link-local address escaped classification/.test(error.stderr?.toString()));
    assert.throws(() => verifySelectorParser(bundled('postcss-selector-parser')),
      error => error.code === 'ETIMEDOUT' || /flat selector parsing exceeded/.test(error.stderr?.toString()));
    const bad = structuredClone(selected);
    bad['ip-address'].sha512 = '0'.repeat(128);
    await assert.rejects(patchNpmBundles(root, bad), {code: 'ERR_ASSERTION'});
    for (const [name, version] of Object.entries(oldVersions)) {
      assert.equal(JSON.parse(fs.readFileSync(path.join(bundled(name), 'package.json'))).version, version);
    }
    await patchNpmBundles(root, selected);
    for (const [name, pin] of Object.entries(selected)) {
      assert.equal(JSON.parse(fs.readFileSync(path.join(bundled(name), 'package.json'))).version, pin.version);
    }
    assert.deepEqual(fs.readFileSync(packageFile), packageBytes);
    assert.equal(fs.readlinkSync(original), link);
    const cli = path.join(directory, 'bin/npm-cli.js');
    assert.equal(execFileSync(process.execPath, [cli, '--version'], {encoding: 'utf8', timeout: 10000}).trim(), '12.2.0');
    // npm query is the actual selector-parser consumer, using the repaired bundle.
    const query = JSON.parse(execFileSync(process.execPath, [cli, 'query', '[name="npm"]'],
      {cwd: temporary, encoding: 'utf8', timeout: 15000}));
    assert.ok(query.some(pkg => pkg.name === 'npm' && pkg.version === '12.2.0'));
    await patchNpmBundles(root, selected);
  } finally {
    fs.rmSync(temporary, {recursive: true});
  }
});

const templateConsumerProbe = String.raw`
  import assert from 'node:assert/strict';
  import fs from 'node:fs';
  import {createRequire} from 'node:module';
  const consumer = process.argv[1];
  const specifier = fs.readFileSync(consumer, 'utf8').match(/^const promzard = require\('([^']+)'\)/m)[1];
  const template = createRequire(consumer)(specifier);
  globalThis.rfContextKeyExecuted = false;
  const context = {'α = (globalThis.rfContextKeyExecuted = true)': undefined};
  if (process.argv[2] === 'original') {
    await template.fromBuffer('module.exports = {trusted: true}', context);
    assert.equal(globalThis.rfContextKeyExecuted, true);
    console.log('RED: trusted template executed an untrusted Unicode context key');
  } else {
    await assert.rejects(template.fromBuffer('module.exports = {trusted: true}', context),
      /Context property names must be valid JavaScript identifiers/);
    assert.equal(globalThis.rfContextKeyExecuted, false);
    const data = await template.fromBuffer('module.exports = {unicode: 名称, asyncValue: async () => 7, callbackValue: cb => cb(null, 8)}', {名称: 'works'});
    assert.deepEqual(data, {unicode: 'works', asyncValue: 7, callbackValue: 8});
    const random = Math.random;
    let calls = 0;
    try {
      Math.random = () => ++calls === 1 ? 0.125 : 0.25;
      await assert.rejects(template.fromBuffer('throw new Error("trusted fixture error")'), /trusted fixture error/);
      for (let i = 0; i < 2; i++) {
        calls = 0;
        const result = await template.fromBuffer('module.exports = {filename: __filename}');
        assert.equal(result.filename, '\0' + 0.125);
        assert.equal(calls, 1, 'fromBuffer retained a failed or successful buffer');
      }
    } finally { Math.random = random; }
    console.log('GREEN: context keys, Unicode, async/callback exports and buffer cleanup passed');
  }
`;

function installTemplateNpm(temporary, version) {
  fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({private: true, dependencies: {npm: version}}));
  execFileSync('npm', ['install', '--prefix', temporary, '--ignore-scripts', '--package-lock=false',
    '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {timeout: 120000, stdio: 'pipe'});
  return path.join(temporary, 'node_modules');
}

for (const version of ['11.21.3', '12.2.1']) {
  test(`retires vulnerable promzard through the real npm ${version} init consumer`, {timeout: 150000}, async () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-npm-template-'));
    try {
      const root = installTemplateNpm(temporary, version);
      const npm = path.join(root, 'npm');
      const consumer = path.join(npm, 'node_modules/init-package-json/lib/init-package-json.js');
      const originalPackage = fs.readFileSync(path.join(npm, 'package.json'));
      const originalLicense = fs.readFileSync(path.join(npm, 'node_modules/promzard/LICENSE'));
      const probe = phase => spawnSync(process.execPath, ['--input-type=module', '-e', templateConsumerProbe, consumer, phase],
        {encoding: 'utf8', timeout: 15000});
      const red = probe('original');
      assert.equal(red.status, 0, red.stderr || red.stdout);
      assert.match(red.stdout, /RED: trusted template executed/);
      console.log(red.stdout.trim());
      await patchNpmBundles(root, {});
      const green = probe('repaired');
      assert.equal(green.status, 0, green.stderr || green.stdout);
      console.log(green.stdout.trim());
      const init = path.dirname(path.dirname(consumer));
      const pkg = JSON.parse(fs.readFileSync(path.join(init, 'package.json')));
      assert.equal(pkg.dependencies.promzard, undefined);
      assert.ok(pkg['release-factory'].template_source.startsWith('promzard@'));
      assert.deepEqual(fs.readFileSync(path.join(init, 'lib/release-factory-template.LICENSE')), originalLicense);
      assert.equal(fs.existsSync(path.join(npm, 'node_modules/promzard')), false);
      assert.deepEqual(fs.readFileSync(path.join(npm, 'package.json')), originalPackage);
      const project = path.join(temporary, 'project');
      fs.mkdirSync(project);
      const cli = path.join(npm, 'bin/npm-cli.js');
      const env = {...process.env, npm_config_userconfig: path.join(temporary, 'empty.npmrc'), npm_config_cache: path.join(temporary, 'cache')};
      execFileSync(process.execPath, [cli, 'init', '--yes', '--silent'], {cwd: project, env, timeout: 15000, stdio: 'pipe'});
      assert.equal(JSON.parse(fs.readFileSync(path.join(project, 'package.json'))).name, 'project');
      const input = path.join(temporary, 'custom-init.cjs');
      fs.writeFileSync(input, 'module.exports = {name: "custom-template", version: "2.3.4", description: cb => cb(null, "callback works"), author: async () => "Fixture Author"}\n');
      execFileSync(process.execPath, [cli, 'init', '--yes', '--silent', '--init-module', input], {cwd: project, env, timeout: 15000, stdio: 'pipe'});
      const custom = JSON.parse(fs.readFileSync(path.join(project, 'package.json')));
      assert.equal(custom.name, 'custom-template');
      assert.equal(custom.version, '2.3.4');
      assert.equal(custom.description, 'callback works');
      assert.equal(custom.author, 'Fixture Author');
      execFileSync(process.execPath, [cli, 'init', '--yes', '--silent', '--init-module', path.join(temporary, 'missing.cjs')],
        {cwd: project, env, timeout: 15000, stdio: 'pipe'});
      assert.equal(JSON.parse(fs.readFileSync(path.join(project, 'package.json'))).name, 'custom-template');
      await patchNpmBundles(root, {});
    } finally { fs.rmSync(temporary, {recursive: true}); }
  });
}

test('refuses unreviewed npm template sources, consumers and symlinks before writing', {timeout: 150000}, async () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-npm-template-guard-'));
  try {
    const root = installTemplateNpm(temporary, '12.2.1');
    const npm = path.join(root, 'npm');
    const snapshot = () => {
      const entries = [];
      const walk = directory => {
        for (const name of fs.readdirSync(directory).sort()) {
          const file = path.join(directory, name), stat = fs.lstatSync(file);
          if (stat.isDirectory()) walk(file);
          else entries.push([path.relative(npm, file), stat.isSymbolicLink() ? fs.readlinkSync(file) : fs.readFileSync(file).toString('base64')]);
        }
      };
      walk(npm);
      return entries;
    };
    for (const [relative, expected] of [
      ['node_modules/promzard/lib/index.js', /unreviewed npm template source/],
      ['node_modules/init-package-json/lib/init-package-json.js', /unreviewed npm template consumer/],
    ]) {
      const file = path.join(npm, relative), original = fs.readFileSync(file);
      fs.appendFileSync(file, '\n// unreviewed fixture change\n');
      const before = snapshot();
      await assert.rejects(patchNpmBundles(root, {}), expected);
      assert.deepEqual(snapshot(), before);
      fs.writeFileSync(file, original);
    }
    const file = path.join(npm, 'node_modules/promzard/lib/index.js');
    const original = fs.readFileSync(file), outside = path.join(temporary, 'outside.js');
    fs.writeFileSync(outside, original);
    fs.unlinkSync(file);
    fs.symlinkSync(outside, file);
    const before = snapshot();
    await assert.rejects(patchNpmBundles(root, {}), /unexpected npm template/);
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(fs.readFileSync(outside), original);
    fs.unlinkSync(file);
    fs.writeFileSync(file, original);
    await patchNpmBundles(root, {});
    const helper = path.join(npm, 'node_modules/init-package-json/lib/release-factory-template.cjs');
    fs.appendFileSync(helper, '\n// unreviewed helper drift\n');
    const changed = snapshot();
    await assert.rejects(patchNpmBundles(root, {}), /unreviewed npm template helper/);
    assert.deepEqual(snapshot(), changed);
  } finally { fs.rmSync(temporary, {recursive: true}); }
});

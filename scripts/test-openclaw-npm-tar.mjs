import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { prepareNpmTar } from '../openclaw-builder/image/patch-vendored-deps.mjs';

// Official tar 8.0.5 fixes the reviewed archive-parser and extraction advisories.
// https://registry.npmjs.org/tar/8.0.5
const tarPin = JSON.parse(fs.readFileSync(new URL('../openclaw-builder/configs/components.json', import.meta.url))).npm_bundled.tar;
const tarVersion = tarPin.version;
const tarSha512 = tarPin.sha512;
assert.match(tarVersion, /^8\.0\.\d+$/);

let verifiedArchive;
async function archiveBytes() {
  if (verifiedArchive) return verifiedArchive;
  const response = await fetch(`https://registry.npmjs.org/tar/-/tar-${tarVersion}.tgz`,
    {signal: AbortSignal.timeout(30000)});
  assert.equal(response.status, 200);
  assert.ok(Number(response.headers.get('content-length')) < 4 * 1024 * 1024);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    assert.ok(size < 4 * 1024 * 1024, 'reviewed tar archive exceeds the download limit');
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  assert.equal(createHash('sha512').update(bytes).digest('hex'), tarSha512);
  verifiedArchive = bytes;
  return bytes;
}

async function replaceTar(directory, temporary) {
  const archive = path.join(temporary, 'reviewed-tar.tgz');
  fs.writeFileSync(archive, await archiveBytes());
  const stage = path.join(temporary, 'reviewed-tar');
  fs.mkdirSync(stage);
  // Reject links/traversal before extracting the verified official artifact.
  execFileSync('python3', ['-c', `
import pathlib, sys, tarfile
target = pathlib.Path(sys.argv[2]).resolve()
with tarfile.open(sys.argv[1], 'r:gz') as archive:
    members = archive.getmembers()
    assert 0 < len(members) < 2000
    assert sum(member.size for member in members) < 30 * 1024 * 1024
    for member in members:
        name = pathlib.PurePosixPath(member.name)
        assert name.parts[0] == 'package' and '..' not in name.parts and not name.is_absolute()
        assert member.isfile() or member.isdir()
        assert (target / member.name).resolve().is_relative_to(target)
    archive.extractall(target, filter='data')
`, archive, stage], {timeout: 10000, stdio: 'pipe'});
  fs.renameSync(directory, `${directory}.reviewed-old`);
  fs.renameSync(path.join(stage, 'package'), directory);
}

function installCompatibility(directory) {
  prepareNpmTar(directory, tarVersion);
}

function npm(cli, cwd, args) {
  return execFileSync(process.execPath, [cli, ...args],
    {cwd, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe']});
}

function fixture(root, version, value) {
  const directory = path.join(root, `fixture-${version}`);
  fs.mkdirSync(directory);
  const files = {
    'package.json': `${JSON.stringify({name: 'rf-tar-fixture', version, main: 'index.js', bin: {'rf-tar-fixture': 'index.js'},
      files: ['index.js', 'payload.txt'], scripts: {postinstall: 'node -e "throw new Error(\'scripts must stay disabled\')"'}})}\n`,
    'index.js': `module.exports = {value: ${value}};\n`,
    'payload.txt': `${value === 1 ? 'before' : 'after'}\n`,
  };
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(directory, name), content);
  return {directory, files};
}

function pack(cli, root, source, name) {
  const output = path.join(root, name);
  fs.mkdirSync(output);
  const parsed = JSON.parse(npm(cli, root, ['pack', source.directory, '--json',
    '--ignore-scripts', '--pack-destination', output]));
  const metadata = Array.isArray(parsed) ? parsed : Object.values(parsed);
  assert.equal(metadata.length, 1);
  const pkg = metadata[0];
  assert.equal(pkg.entryCount, 3, 'npm must observe all synchronous tar listing callbacks');
  assert.deepEqual(pkg.files.map(file => file.path).sort(), Object.keys(source.files).sort());
  assert.equal(pkg.unpackedSize, Object.values(source.files).reduce((sum, text) => sum + Buffer.byteLength(text), 0));
  for (const file of pkg.files) assert.equal(file.size, Buffer.byteLength(source.files[file.path]));
  assert.ok(pkg.files.find(file => file.path === 'index.js').mode & 0o111,
    'npm must preserve the executable mode assigned by pacote\'s tar filter');
  return path.join(output, pkg.filename);
}

function install(cli, root, archive, name) {
  const destination = path.join(root, name);
  fs.mkdirSync(destination);
  fs.writeFileSync(path.join(destination, 'package.json'), '{"private":true}\n');
  npm(cli, root, ['install', archive, '--prefix', destination, '--ignore-scripts', '--offline',
    '--package-lock=false', '--no-audit', '--no-fund']);
  assert.equal(fs.readFileSync(path.join(destination, 'node_modules/rf-tar-fixture/payload.txt'), 'utf8'), 'before\n');
  const moduleFile = path.join(destination, 'node_modules/rf-tar-fixture/index.js');
  assert.ok(fs.statSync(moduleFile).mode & 0o111, 'the installed npm bin must remain executable');
  assert.equal(execFileSync(process.execPath, ['-e', 'console.log(require(process.argv[1]).value)', moduleFile],
    {encoding: 'utf8', timeout: 10000}).trim(), '1');
  return destination;
}

const streamChecks = `
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const {Readable, Writable} = require('node:stream');
  const {pipeline} = require('node:stream/promises');
  const {createRequire} = require('node:module');
  const {gzipSync} = require('node:zlib');
  const tar = createRequire(process.argv[1])('tar');
  (async () => {
    const archive = fs.readFileSync(process.argv[2]);
    const destination = process.argv[3];
    fs.mkdirSync(destination);
    // This is node-gyp's actual stream extraction pattern, with fragmented input.
    const chunks = function* () { for (let offset = 0; offset < archive.length; offset += 137) yield archive.subarray(offset, offset + 137); };
    await pipeline(Readable.from(chunks()), tar.extract({cwd: destination, strip: 1}));
    assert.equal(fs.readFileSync(path.join(destination, 'payload.txt'), 'utf8'), 'before\\n');
    const bad = path.join(destination, 'invalid'); fs.mkdirSync(bad);
    await assert.rejects(pipeline(Readable.from([Buffer.from('invalid archive')]), tar.extract({cwd: bad})));
    const badListing = tar.list({onentry() { throw new Error('consumer rejected entry'); }});
    const rejected = new Promise(resolve => badListing.once('error', error => { assert.match(error.message, /consumer rejected entry/); resolve(); }));
    badListing.end(archive);
    await rejected;
    for (const method of [tar.create, tar.extract, tar.list]) {
      assert.throws(() => method({unknownOption: true}, []), /unsupported npm tar/);
      assert.throws(() => method({}, [], () => {}), /legacy callbacks/);
    }
    for (const options of [{onentry: () => Promise.reject(new Error('async entry rejected'))},
      {filter: () => Promise.reject(new Error('async filter rejected'))}]) {
      const listing = tar.list(options);
      const error = new Promise(resolve => listing.once('error', error => {
        assert.match(error.message, /must be synchronous/); resolve();
      }));
      listing.end(archive);
      await error;
    }
    await assert.rejects(tar.create({cwd: destination,
      filter: () => Promise.reject(new Error('async create rejected'))}, ['payload.txt']).concat(), /must be synchronous/);
    await assert.rejects(pipeline(Readable.from([archive]), tar.extract({cwd: bad,
      filter: () => Promise.reject(new Error('async extraction rejected'))})), /must be synchronous/);
    let pausedEntry;
    let sawEntry;
    const observed = new Promise(resolve => { sawEntry = resolve; });
    const pausedList = tar.list({onentry(entry) {
      if (pausedEntry) { entry.resume(); return; }
      pausedEntry = entry;
      entry.on('data', () => {}); entry.pause(); sawEntry();
    }});
    const pending = pipeline(Readable.from(chunks()), pausedList);
    pending.catch(() => {});
    await observed;
    await new Promise(resolve => setImmediate(resolve));
    const closed = new Promise(resolve => pausedList.once('close', resolve));
    pausedList.destroy(new Error('paused entry abort'));
    await closed;
    await assert.rejects(pending, /paused entry abort/);
    assert.equal(pausedEntry.destroyed, true, 'destroy must release a paused entry awaiting drain');
    const createOptions = {cwd: destination, gzip: true, portable: true, mtime: new Date(0)};
    const expected = await tar.create(createOptions, ['payload.txt']).concat();
    assert.ok(expected.length > 0);
    let slowBytes = 0;
    const slow = new Writable({highWaterMark: 1, write(chunk, encoding, callback) {
      slowBytes += chunk.length; setTimeout(callback, 1);
    }});
    await pipeline(tar.create(createOptions, ['payload.txt']), slow);
    assert.equal(slowBytes, expected.length, 'backpressure must preserve every packed byte');
    // A missing rejection handler would crash this fresh Node process here.
    await new Promise(resolve => setTimeout(resolve, 100));
    const npmRoot = path.dirname(process.argv[1]);
    const {Header} = createRequire(process.argv[1])(path.join(npmRoot, 'node_modules/tar.reviewed-old'));
    const encoded = (fields, body = Buffer.alloc(0)) => {
      const block = Buffer.alloc(512);
      new Header({type: 'File', mode: 0o644, uid: 0, gid: 0, mtime: new Date(0),
        ...fields, size: body.length}).encode(block);
      return Buffer.concat([block, body, Buffer.alloc((512 - body.length % 512) % 512)]);
    };
    const guard = path.join(destination, 'security'); fs.mkdirSync(guard);
    const foreign = path.join(destination, 'foreign'); fs.mkdirSync(foreign);
    const sentinel = Buffer.from('task-owned sentinel');
    fs.writeFileSync(path.join(destination, 'foreign.txt'), sentinel);
    fs.writeFileSync(path.join(foreign, 'file.txt'), sentinel);
    const records = [
      [encoded({path: 'control.txt'}, Buffer.from('valid'))],
      [encoded({path: '../foreign.txt'}, Buffer.from('damage'))],
      [encoded({path: 'alias', type: 'SymbolicLink', linkpath: '../foreign'}),
        encoded({path: 'alias/file.txt'}, Buffer.from('damage'))],
    ];
    for (const entries of records) {
      const input = gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
      assert.ok(input.length <= 2048);
      try { await pipeline(Readable.from([input]), tar.extract({cwd: guard})); }
      catch { /* Rejecting a hostile archive is valid; skipping unsafe entries is also valid. */ }
    }
    assert.equal(fs.readFileSync(path.join(guard, 'control.txt'), 'utf8'), 'valid');
    assert.deepEqual(fs.readFileSync(path.join(destination, 'foreign.txt')), sentinel);
    assert.deepEqual(fs.readFileSync(path.join(foreign, 'file.txt')), sentinel);
    // Replay npm stage download's HTTP response through its real private
    // manifest reader, which depends on synchronous entry data/end events.
    const require = createRequire(process.argv[1]);
    const fetchId = require.resolve('npm-registry-fetch');
    require(fetchId);
    const originalFetch = require.cache[fetchId].exports;
    const stageId = '01234567-89ab-4cde-8fab-0123456789ab';
    let requests = 0;
    require.cache[fetchId].exports = async url => {
      assert.equal(url, '/-/stage/' + stageId + '/tarball'); requests++;
      return {arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength)};
    };
    try {
      const Download = require(path.join(npmRoot, 'lib/commands/stage/download.js'));
      const config = {validate() {}, get: key => key === 'workspace' ? [] : key === 'json'};
      await new Download({flatOptions: {ignoreScripts: true}, config}).exec([stageId]);
      assert.equal(requests, 1);
      const staged = path.join(process.cwd(), 'rf-tar-fixture-1.0.0-' + stageId + '.tgz');
      assert.deepEqual(fs.readFileSync(staged), archive);
    } finally { require.cache[fetchId].exports = originalFetch; }
    console.log('node-gyp extraction and error-stream consumers passed');
  })().catch(error => { console.error(error); process.exitCode = 1; });
`;

for (const version of ['12.2.1', '11.21.3']) {
  test(`preserves real npm ${version} pack, install, diff and stream consumers with reviewed tar 8`, {timeout: 180000}, async () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-npm-tar-'));
    try {
      fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({private: true, dependencies: {npm: version}}));
      execFileSync('npm', ['install', '--prefix', temporary, '--ignore-scripts', '--package-lock=false',
        '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], {timeout: 120000, stdio: 'pipe'});
      const directory = path.join(temporary, 'node_modules/npm');
      const packageFile = path.join(directory, 'package.json');
      const packageBytes = fs.readFileSync(packageFile);
      const cli = path.join(directory, 'bin/npm-cli.js');
      const source = fixture(temporary, '1.0.0', 1);
      const source2 = fixture(temporary, '1.0.1', 2);
      const baseline = pack(cli, temporary, source, 'baseline');
      install(cli, temporary, baseline, 'baseline-install');
      const bundledTar = path.join(directory, 'node_modules/tar');
      assert.equal(JSON.parse(fs.readFileSync(path.join(bundledTar, 'package.json'))).version, '7.5.22');
      await replaceTar(bundledTar, temporary);
      const redDirectory = path.join(temporary, 'direct-upgrade'); fs.mkdirSync(redDirectory);
      const direct = spawnSync(process.execPath, [cli, 'pack', source.directory, '--json', '--ignore-scripts',
        '--pack-destination', redDirectory], {cwd: temporary, encoding: 'utf8', timeout: 15000});
      assert.equal(direct.status, 1, direct.stdout || direct.stderr);
      assert.match(direct.stderr, /\.(?:once|on|pipe|concat) is not a function/,
        'the control must fail at npm\'s real Node-stream consumer');
      installCompatibility(bundledTar);
      assert.equal(npm(cli, temporary, ['--version']).trim(), version);
      const repaired = pack(cli, temporary, source, 'repaired');
      const repaired2 = pack(cli, temporary, source2, 'repaired2');
      const installed = install(cli, temporary, repaired, 'repaired-install');
      const diff = npm(cli, temporary, ['diff', '--diff', repaired, '--diff', repaired2, '--ignore-scripts', '--offline']);
      assert.match(diff, /-before/); assert.match(diff, /\+after/);
      assert.match(diff, /value: 1/); assert.match(diff, /value: 2/);
      // Force libnpmdiff's installed-folder tar.c(...).concat() path as well.
      const installedDiff = npm(cli, installed, ['diff', '--diff', './node_modules/rf-tar-fixture',
        '--diff', repaired2, '--ignore-scripts', '--offline']);
      assert.match(installedDiff, /-before/); assert.match(installedDiff, /\+after/);
      const check = spawnSync(process.execPath, ['-e', streamChecks, packageFile, repaired, path.join(temporary, 'stream-extract')],
        {cwd: temporary, encoding: 'utf8', timeout: 15000});
      assert.equal(check.error, undefined, check.error?.message);
      assert.equal(check.status, 0, check.stderr || check.stdout);
      assert.match(check.stdout, /error-stream consumers passed/);
      assert.deepEqual(fs.readFileSync(packageFile), packageBytes);
      assert.equal(JSON.parse(fs.readFileSync(path.join(bundledTar, 'package.json'))).version, tarVersion);
    } finally {
      fs.rmSync(temporary, {recursive: true});
    }
  });
}

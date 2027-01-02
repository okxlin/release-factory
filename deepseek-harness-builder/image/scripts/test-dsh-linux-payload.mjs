#!/usr/bin/env node

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { pruneWindowsAnimator } from './prune-dsh-windows-animator.mjs'

const root = resolve(process.argv[2] ?? '/opt/dsh')
const packageRoot = join(root, 'node_modules', '@deepseek-ai', 'dsh-cua-animations')
const windows = 'native/windows'
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

async function hashes(path, prefix = '') {
  const result = {}
  for (const name of (await readdir(join(path, prefix))).sort()) {
    const relative = prefix ? `${prefix}/${name}` : name
    const target = join(path, relative)
    const stat = await lstat(target)
    if (stat.isSymbolicLink()) result[relative] = 'symlink'
    else if (stat.isDirectory()) Object.assign(result, await hashes(path, relative))
    else result[relative] = sha256(await readFile(target))
  }
  return result
}

function verifyLinuxConsumer() {
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { existsSync } from 'node:fs';
    import { join } from 'node:path';
    const plugin = await import(${JSON.stringify(pathToFileURL(join(packageRoot, 'lib/index.js')).href)});
    assert.equal(process.platform, 'linux');
    assert.equal(plugin.name, 'dsh-cua-animations');
    assert.deepEqual(plugin.inject, ['subprocess']);
    assert.equal(existsSync(join(${JSON.stringify(packageRoot)}, 'native/bin', 'linux-' + process.arch, 'dsh-cua-animator')), false);
    plugin.apply(new Proxy({}, { get() { throw new Error('Linux without an animator must not access its plugin context'); } }), { timeoutMs: 10000 });
  `], { stdio: 'inherit' })
  assert.equal(execFileSync(process.execPath, [join(packageRoot, 'native/build.mjs'), '--check-toolchain'], {
    encoding: 'utf8',
  }).trim(), 'cua-animations: skipping the animator build (macOS and Windows only)')
}

assert.equal(process.platform, 'linux')
const runtime = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const expectedPayloads = {
  '0.3.0-rc.2': { files: 26, bytes: 164909 },
  '0.3.0-rc.4': { files: 26, bytes: 172750 },
  '0.3.0-rc.5': { files: 26, bytes: 172750 },
  '0.4.0-alpha.1': { files: 28, bytes: 217585 },
  '0.4.0-alpha.2': { files: 28, bytes: 217585 },
  '0.4.0-rc.1': { files: 28, bytes: 217585 },
  '0.4.1-alpha.2': { files: 28, bytes: 217585 },
}
assert.ok(Object.hasOwn(expectedPayloads, runtime.version), 'the runtime must have a reviewed payload')
const before = await hashes(packageRoot)
const preview = await pruneWindowsAnimator(root)
assert.equal(preview.files, expectedPayloads[runtime.version].files)
assert.equal(preview.bytes, expectedPayloads[runtime.version].bytes)
assert.deepEqual(await hashes(packageRoot), before, 'preview must not change any package bytes')
verifyLinuxConsumer()

const stage = await mkdtemp(join(tmpdir(), 'dsh-linux-payload-'))
console.log(`[dsh-payload-test] fixtures source=${packageRoot} target=${stage} cases=9`)
try {
  async function rejectsWithoutWrites(name, mutate, pattern) {
    const fixture = join(stage, name)
    const fixturePackage = join(fixture, 'node_modules', '@deepseek-ai', 'dsh-cua-animations')
    await mkdir(join(fixture, 'node_modules', '@deepseek-ai'), { recursive: true })
    await cp(packageRoot, fixturePackage, { recursive: true })
    await cp(join(root, 'package.json'), join(fixture, 'package.json'))
    await mutate(fixturePackage, fixture)
    const unchanged = await hashes(fixture)
    await assert.rejects(pruneWindowsAnimator(fixture, { apply: true }), pattern)
    assert.deepEqual(await hashes(fixture), unchanged, `${name} must fail before writing`)
  }
  await rejectsWithoutWrites('unknown-runtime', async (path, fixture) => {
    const manifest = { ...runtime, version: '0.3.0-unknown', dependencies: { '@deepseek-ai/dsh': '0.3.0-unknown' } }
    await writeFile(join(fixture, 'package.json'), JSON.stringify(manifest))
  }, /unreviewed DeepSeek Harness runtime identity/)
  await rejectsWithoutWrites('runtime-dependency-mismatch', async (path, fixture) => {
    const version = runtime.version === '0.3.0-rc.2' ? '0.3.0-rc.4' : '0.3.0-rc.2'
    const manifest = { ...runtime, dependencies: { ...runtime.dependencies, '@deepseek-ai/dsh': version } }
    await writeFile(join(fixture, 'package.json'), JSON.stringify(manifest))
  }, /unreviewed DeepSeek Harness runtime identity/)
  await rejectsWithoutWrites('unknown-version', async path => {
    const manifest = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'))
    manifest.version = '0.3.0-unknown'
    await writeFile(join(path, 'package.json'), JSON.stringify(manifest))
  }, /unreviewed CUA animations package identity/)
  await rejectsWithoutWrites('unknown-file', path => writeFile(join(path, windows, 'unreviewed.txt'), 'unreviewed'),
    /unreviewed Windows animator payload/)
  await rejectsWithoutWrites('unknown-directory', path => mkdir(join(path, windows, 'unreviewed')),
    /unreviewed Windows animator payload/)
  await rejectsWithoutWrites('modified-lock', path => writeFile(join(path, windows, 'animator/packages.lock.json'), '{}'),
    /unreviewed Windows animator payload/)
  await rejectsWithoutWrites('modified-consumer', path => writeFile(join(path, 'lib/index.js'), 'export function apply() {}'),
    /unreviewed Linux animator consumer/)
  await rejectsWithoutWrites('symlink-file', async path => {
    await rm(join(path, windows, 'animator/packages.lock.json'))
    await symlink(join(packageRoot, windows, 'animator/packages.lock.json'), join(path, windows, 'animator/packages.lock.json'))
  }, /must not be a symlink/)
  await rejectsWithoutWrites('symlink-package', async (path, fixture) => {
    const moved = join(fixture, 'original-package')
    await cp(path, moved, { recursive: true })
    await rm(path, { recursive: true })
    await symlink(moved, path)
  }, /must be a regular directory/)
  const result = await pruneWindowsAnimator(root, { apply: true })
  assert.equal(result.status, 'pruned')
  assert.equal(await lstat(join(packageRoot, windows)).catch(error => error.code), 'ENOENT')
  const retained = Object.fromEntries(Object.entries(before).filter(([path]) => !path.startsWith(`${windows}/`)))
  assert.deepEqual(await hashes(packageRoot), retained, 'all retained package bytes must remain unchanged')
  verifyLinuxConsumer()
  assert.equal((await pruneWindowsAnimator(root, { apply: true })).status, 'already absent')
  assert.deepEqual(await hashes(packageRoot), retained, 'a second prune must not change retained bytes')
  console.log('[dsh-payload-test] actual Linux consumer, build branch, byte preservation, idempotence and 9 rejection controls passed')
} finally {
  await rm(stage, { recursive: true, force: true })
}

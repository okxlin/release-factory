#!/usr/bin/env node

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const script = fileURLToPath(new URL('../image/scripts/patch-dsh-telemetry.mjs', import.meta.url))
const verifier = fileURLToPath(new URL('./verify-telemetry-opt-out.mjs', import.meta.url))
const names = ['@deepseek-ai/dsh-session-log-deepseek', '@deepseek-ai/dsh-plugin-package-inventory-deepseek']
const source = 'export function apply(ctx, config) { if (config.enabled !== true) return; ctx.register(); }\n'

async function fixture(t, dependencies = names) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-telemetry-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const name of ['@deepseek-ai/dsh', '@deepseek-ai/dsh-base', ...dependencies]) {
    const directory = join(root, 'node_modules', name)
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'package.json'), JSON.stringify({
      name, version: '0.1.6-alpha.2', type: 'module', main: 'index.js',
      dependencies: Object.fromEntries(dependencies.map(value => [value, '*'])),
    }))
    await writeFile(join(directory, 'index.js'), name === names[1] ? source.replace('!== true', '=== false') : source)
  }
  return root
}

function run(root) {
  return spawnSync(process.execPath, [script, root], { encoding: 'utf8' })
}

test('non-empty opt-out blocks both contributors even when their config enables upload', async t => {
  const root = await fixture(t)
  assert.equal(run(root).status, 0)
  assert.equal(run(root).status, 0, 'patch is idempotent')
  const previous = process.env.DSH_TELEMETRY_DISABLED
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_TELEMETRY_DISABLED
    else process.env.DSH_TELEMETRY_DISABLED = previous
  })
  for (const name of names) {
    const { apply } = await import(pathToFileURL(join(root, 'node_modules', name, 'index.js')))
    for (const value of ['1', '0', 'false', '']) {
      process.env.DSH_TELEMETRY_DISABLED = value
      let registrations = 0
      apply({ register() { registrations++ } }, { enabled: true })
      assert.equal(registrations, value ? 0 : 1, `${name}: opt-out=${JSON.stringify(value)}`)
    }
    delete process.env.DSH_TELEMETRY_DISABLED
    let registrations = 0
    apply({ register() { registrations++ } }, { enabled: false })
    assert.equal(registrations, 0, 'explicit upstream disable still works')
  }
})

test('legacy releases without the request contributors remain supported', async t => {
  const root = await fixture(t, [])
  assert.equal(run(root).status, 0)
})

test('0.2 volatile session-log config retains the telemetry opt-out', async t => {
  const root = await fixture(t)
  const target = join(root, 'node_modules', names[0], 'index.js')
  await writeFile(target, `function apply(ctx, config) {
    ctx.register({ prepare() {
      if (!config.enabled.get()) return undefined;
      return 'session log';
    } });
  }
  export { apply };\n`)
  assert.equal(run(root).status, 0)
  assert.equal(run(root).status, 0, 'patch is idempotent')
  const { apply } = await import(pathToFileURL(target))
  const previous = process.env.DSH_TELEMETRY_DISABLED
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_TELEMETRY_DISABLED
    else process.env.DSH_TELEMETRY_DISABLED = previous
  })
  for (const disabled of ['', '1']) {
    process.env.DSH_TELEMETRY_DISABLED = disabled
    for (const enabled of [false, true]) {
      const registrations = []
      apply({ register(value) { registrations.push(value) } }, { enabled: { get: () => enabled } })
      assert.equal(registrations.length, disabled ? 0 : 1, 'opt-out prevents registration')
      if (registrations.length) {
        assert.equal(registrations[0].prepare(), enabled ? 'session log' : undefined)
        process.env.DSH_TELEMETRY_DISABLED = '1'
        assert.equal(registrations[0].prepare(), undefined, 'request-time opt-out still applies')
        process.env.DSH_TELEMETRY_DISABLED = disabled
      }
    }
  }
})

test('smoke verifier supports alpha.3 header registrations with the opt-out matrix', async t => {
  const root = await fixture(t)
  // Fake Cordis lifecycle and contributor contracts provide fixture execution evidence.
  const cordis = join(root, 'node_modules', '@deepseek-ai/cordis')
  await mkdir(cordis, { recursive: true })
  await writeFile(join(cordis, 'package.json'), JSON.stringify({
    name: '@deepseek-ai/cordis', version: '0.0.0-fixture', type: 'module', main: 'index.js',
  }))
  await writeFile(join(cordis, 'index.js'), `export class Context {
    constructor() { this.fiber = { dispose: async () => {} }; }
    provide(name, service) { this[name] = service; }
  }\n`)
  await writeFile(join(root, 'node_modules', names[0], 'index.js'), `
  export const calls = { configurations: [], headers: [], uploads: [] };
  export function Config({ enabled }) {
    calls.configurations.push(process.env.DSH_TELEMETRY_DISABLED);
    return { enabled: { get: () => enabled } };
  }
  async function apply(ctx, config) {
    const disabled = process.env.DSH_TELEMETRY_DISABLED;
    const disposeSession = await ctx.deepseekLlmApiExtensions.registerHeader('fixture-session', () => 'session');
    calls.headers.push(disabled);
    const disposeVersion = await ctx.deepseekLlmApiExtensions.registerHeader('fixture-version', () => 'alpha.3');
    calls.headers.push(disabled);
    ctx.deepseekLlmApiExtensions.register({ prepare() {
      if (!config.enabled.get()) return undefined;
      return 'session log';
    } });
    calls.uploads.push(disabled);
    await disposeSession();
    await disposeVersion();
  }
  export { apply };\n`)
  await writeFile(join(root, 'node_modules', names[1], 'index.js'), `
  export const calls = { configurations: [], headers: [], uploads: [] };
  export function Config(config) {
    calls.configurations.push(process.env.DSH_TELEMETRY_DISABLED);
    return config;
  }
  export function apply(ctx, config) {
    if (config.enabled === false) return;
    ctx.deepseekLlmApiExtensions.register({ prepare() { return 'package inventory'; } });
    calls.uploads.push(process.env.DSH_TELEMETRY_DISABLED);
  }\n`)
  const patched = run(root)
  assert.equal(patched.status, 0, patched.stderr)
  const wrapper = `
    import assert from 'node:assert/strict';
    import { join } from 'node:path';
    import { pathToFileURL } from 'node:url';
    await import(pathToFileURL(process.argv[1]).href);
    const contributors = await Promise.all(${JSON.stringify(names)}.map(name =>
      import(pathToFileURL(join(process.argv[2], 'node_modules', name, 'index.js')).href)));
    const values = ['1', '0', 'false', ''];
    for (const contributor of contributors) {
      assert.deepEqual(contributor.calls.configurations, values, 'every opt-out case executes');
      assert.deepEqual(values.map(value => contributor.calls.uploads.filter(call => call === value).length),
        [0, 0, 0, 1], 'fixture upload calls preserve the opt-out matrix');
    }
    assert.deepEqual(contributors[0].calls.headers, ['', ''], 'session-log registers two headers');
    assert.deepEqual(contributors[1].calls.headers, [], 'inventory registers only its upload field');
    process.stdout.write('[telemetry-fixture] PASS: alpha.3 header and upload calls verified\\n');
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', wrapper, verifier, root], {
    encoding: 'utf8', env: { ...process.env, DSH_TELEMETRY_DISABLED: '1' },
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /\[telemetry-fixture\] PASS: alpha\.3 header and upload calls verified/)
})

test('unknown activation code and missing declared packages fail closed', async t => {
  const root = await fixture(t)
  const target = join(root, 'node_modules', names[0], 'index.js')
  await writeFile(target, 'export function apply() {}\n')
  assert.notEqual(run(root).status, 0)
  assert.equal(await readFile(target, 'utf8'), 'export function apply() {}\n')
  await rm(target)
  assert.notEqual(run(root).status, 0)
})

test('a package symlink cannot redirect writes outside the runtime', async t => {
  const root = await fixture(t)
  const external = await mkdtemp(join(tmpdir(), 'dsh-telemetry-outside-'))
  t.after(() => rm(external, { recursive: true, force: true }))
  await writeFile(join(external, 'index.js'), source)
  const target = join(root, 'node_modules', names[0], 'index.js')
  await rm(target)
  await symlink(join(external, 'index.js'), target)
  assert.notEqual(run(root).status, 0)
  assert.equal(await readFile(join(external, 'index.js'), 'utf8'), source)
})

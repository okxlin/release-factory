import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { chmod, link, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'

const npmRoot = resolve(process.argv[2] ?? '/opt/npm')
assert.equal(process.argv.length <= 3, true, 'usage: test-npm-tar.mjs [npm-root]')
const require = createRequire(join(npmRoot, 'package.json'))
const npmPackage = require('./package.json')
const nodeGypPackage = require('node-gyp/package.json')
const tarPackage = require('tar/package.json')
const tarEntry = require.resolve('tar')
for (const consumer of ['pacote', 'libnpmdiff', 'node-gyp']) {
  const consumerRequire = createRequire(require.resolve(`${consumer}/package.json`))
  assert.equal(consumerRequire.resolve('tar'), tarEntry, `${consumer} must use npm's selected tar module`)
  assert.equal(consumerRequire('tar/package.json').version, tarPackage.version)
}
const pacote = require('pacote')
const npmCLI = join(npmRoot, 'bin/npm-cli.js')
const nodeGypCLI = require.resolve('node-gyp/bin/node-gyp.js')
const root = await mkdtemp(join(tmpdir(), 'release-factory-npm-tar-'))
const cache = join(root, 'cache')
const home = join(root, 'home')
const emptyConfig = join(root, 'empty.npmrc')
const emptyGlobalConfig = join(root, 'empty-global.npmrc')
const env = {
  PATH: process.env.PATH,
  HOME: home,
  TMPDIR: root,
  LANG: 'C.UTF-8',
  npm_config_cache: cache,
  npm_config_userconfig: emptyConfig,
  npm_config_globalconfig: emptyGlobalConfig,
  npm_config_ignore_scripts: 'true',
  npm_config_audit: 'false',
  npm_config_fund: 'false',
  npm_config_update_notifier: 'false',
}
const servers = new Set()

const run = (command, args, cwd = root, overrides = {}) => new Promise((resolveRun, reject) => {
  const child = spawn(command, args, { cwd, env: { ...env, ...overrides }, stdio: ['ignore', 'pipe', 'pipe'] })
  const chunks = { stdout: [], stderr: [] }
  let bytes = 0
  let failure
  const timeout = setTimeout(() => {
    failure = new Error(`command timed out: ${basename(command)} ${args.join(' ')}`)
    child.kill('SIGKILL')
  }, 30_000)
  for (const stream of ['stdout', 'stderr']) {
    child[stream].on('data', chunk => {
      bytes += chunk.length
      if (bytes > 2 * 1024 * 1024) {
        failure = new Error('command output exceeded 2 MiB')
        child.kill('SIGKILL')
      } else {
        chunks[stream].push(chunk)
      }
    })
  }
  child.on('error', error => {
    clearTimeout(timeout)
    reject(error)
  })
  child.on('close', (code, signal) => {
    clearTimeout(timeout)
    const stdout = Buffer.concat(chunks.stdout).toString('utf8')
    const stderr = Buffer.concat(chunks.stderr).toString('utf8')
    if (failure || code !== 0) {
      reject(failure ?? new Error(`command failed (${code ?? signal}): ${basename(command)} ${args.join(' ')}\n${stdout}\n${stderr}`))
    } else {
      resolveRun({ stdout, stderr })
    }
  })
})
const npm = (args, cwd, overrides) => run(process.execPath, [npmCLI, ...args], cwd, overrides)
const pass = name => process.stdout.write(`[npm-tar-test] PASS: ${name}\n`)
const digest = (algorithm, bytes, encoding = 'hex') => createHash(algorithm).update(bytes).digest(encoding)
const name = 'release-factory-npm-tar-fixture'
const bin = 'release-factory-npm-tar-bin'

const createPackage = async (directory, version, content) => {
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), JSON.stringify({
    name,
    version,
    main: 'index.js',
    bin: { [bin]: 'cli.js' },
    files: ['index.js', 'cli.js'],
  }, null, 2) + '\n')
  await writeFile(join(directory, 'index.js'), `module.exports = '${content}'\n`)
  await writeFile(join(directory, 'cli.js'), `#!/usr/bin/env node\nconsole.log('${content}')\n`)
  await chmod(join(directory, 'cli.js'), 0o644)
}

const pack = async (directory, version, content) => {
  await createPackage(directory, version, content)
  const { stdout } = await npm(['pack', '--json', '--offline'], directory)
  const records = JSON.parse(stdout)
  assert.deepEqual(Object.keys(records), [name], 'npm 12 keys pack JSON by package name')
  const record = records[name]
  assert.equal(record.name, name)
  assert.equal(record.version, version)
  assert.deepEqual(record.files.map(file => file.path).sort(), ['cli.js', 'index.js', 'package.json'])
  assert.equal(record.entryCount, record.files.length)
  assert.equal(record.unpackedSize, record.files.reduce((total, file) => total + file.size, 0))
  assert.ok(record.files.find(file => file.path === 'cli.js').mode & 0o111, 'packed bin must be executable')
  assert.equal(record.files.find(file => file.path === 'index.js').size, Buffer.byteLength(`module.exports = '${content}'\n`))
  const archive = join(directory, record.filename)
  const bytes = await readFile(archive)
  assert.equal(record.size, bytes.length)
  assert.equal(record.shasum, digest('sha1', bytes))
  assert.equal(record.integrity, `sha512-${digest('sha512', bytes, 'base64')}`)
  return { archive, bytes }
}

const assertInstalled = async (project, content) => {
  const installed = join(project, 'node_modules', name)
  assert.equal(await readFile(join(installed, 'index.js'), 'utf8'), `module.exports = '${content}'\n`)
  assert.ok((await stat(join(installed, 'cli.js'))).mode & 0o111, 'installed bin must be executable')
  assert.equal((await npm(['exec', '--offline', '--no', '--', bin], project)).stdout.trim(), content)
}

const serve = async routes => {
  const requested = []
  const server = createServer((request, response) => {
    requested.push(`${request.method} ${request.url}`)
    const bytes = routes.get(request.url)
    if (request.method !== 'GET' || bytes === undefined) {
      response.writeHead(404)
      response.end('unexpected fixture request')
      return
    }
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': bytes.length })
    response.end(bytes)
  })
  servers.add(server)
  await new Promise((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  return { url: `http://127.0.0.1:${server.address().port}`, requested }
}

try {
  await mkdir(home)
  await writeFile(emptyConfig, '')
  await writeFile(emptyGlobalConfig, '')
  assert.equal((await npm(['--version'])).stdout.trim(), npmPackage.version)
  pass(`npm, pacote, libnpmdiff and node-gyp resolve the same tar ${tarPackage.version}`)
  const first = await pack(join(root, 'source-v1'), '1.0.0', 'npm-tar-v1-ok')
  const second = await pack(join(root, 'source-v2'), '1.0.1', 'npm-tar-v2-ok')
  pass('npm pack preserves manifest, contents, integrity, sizes and bin mode')

  const project = join(root, 'project')
  await mkdir(project)
  await writeFile(join(project, 'package.json'), JSON.stringify({ name: 'npm-tar-install-probe', version: '1.0.0', private: true }) + '\n')
  await npm(['install', first.archive, '--offline'], project)
  await assertInstalled(project, 'npm-tar-v1-ok')
  assert.equal((await run(process.execPath, [join(npmRoot, 'bin/npx-cli.js'), '--offline', '--no-install', bin], project)).stdout.trim(), 'npm-tar-v1-ok')
  pass('npm install extracts a valid tarball and npx executes its bin')

  await rm(first.archive)
  await rm(join(project, 'node_modules'), { recursive: true })
  await npm(['ci', '--offline'], project)
  await assertInstalled(project, 'npm-tar-v1-ok')
  pass('npm ci restores the package from offline cache with the source tarball absent')
  await writeFile(first.archive, first.bytes)

  const gitIgnore = 'git-only-rule\n'
  const npmIgnore = 'npm-preferred-rule\n'
  for (const ignores of [['.gitignore'], ['.gitignore', '.npmignore'], ['.npmignore', '.gitignore']]) {
    const scenario = ignores.join('-')
    const source = join(root, `ignore-source-${scenario}`)
    const packageDirectory = join(source, 'package')
    await createPackage(packageDirectory, '1.0.0', 'npm-tar-ignore-ok')
    await chmod(join(packageDirectory, 'index.js'), 0o400)
    await writeFile(join(packageDirectory, 'helper.sh'), '#!/bin/sh\nprintf "%s\\n" helper-ok\n')
    await chmod(join(packageDirectory, 'helper.sh'), 0o755)
    await writeFile(join(packageDirectory, '.gitignore'), gitIgnore)
    await writeFile(join(packageDirectory, '.npmignore'), npmIgnore)
    const archive = join(root, `ignore-${scenario}.tgz`)
    await run('tar', [
      '--format=ustar', '-czf', archive, '-C', source,
      'package/package.json', 'package/index.js', 'package/cli.js', 'package/helper.sh',
      ...ignores.map(ignore => `package/${ignore}`),
    ])
    const destination = join(root, `ignore-extracted-${scenario}`)
    await pacote.extract(archive, destination, { cache, offline: true, ignoreScripts: true, umask: 0o022 })
    assert.equal(await readFile(join(destination, '.npmignore'), 'utf8'), ignores.includes('.npmignore') ? npmIgnore : gitIgnore)
    await assert.rejects(stat(join(destination, '.gitignore')), { code: 'ENOENT' })
    assert.equal((await stat(join(destination, 'index.js'))).mode & 0o777, 0o644, 'regular files retain owner write and configured file mode')
    assert.equal((await stat(join(destination, 'cli.js'))).mode & 0o777, 0o755, 'package bins remain executable')
    assert.equal((await stat(join(destination, 'helper.sh'))).mode & 0o777, 0o755, 'ordinary executable file mode is retained')
  }
  pass('pacote renames gitignore, prefers npmignore in either archive order and preserves file modes')

  const assertDiff = output => {
    assert.match(output, /diff --git .*index\.js/)
    assert.match(output, /-module\.exports = 'npm-tar-v1-ok'/)
    assert.match(output, /\+module\.exports = 'npm-tar-v2-ok'/)
  }
  assertDiff((await npm(['diff', `--diff=${first.archive}`, `--diff=${second.archive}`, '--offline', '--diff-text', 'index.js'], project)).stdout)
  pass('npm diff reads tarball entry bodies and reports the expected content change')

  const firstInstalled = join(root, 'first', 'node_modules', name)
  const secondInstalled = join(root, 'second', 'node_modules', name)
  await createPackage(firstInstalled, '1.0.0', 'npm-tar-v1-ok')
  await createPackage(secondInstalled, '1.0.1', 'npm-tar-v2-ok')
  assertDiff((await npm(['diff', `--diff=file:${firstInstalled}`, `--diff=file:${secondInstalled}`, '--offline', '--diff-text', 'index.js'], project)).stdout)
  pass('npm diff creates tarballs directly from installed package directories')

  for (const newline of ['\n', '\r\n']) {
    for (const hardlink of [false, true]) {
      const scenario = `${newline.length}-${hardlink}`
      const directory = join(root, `patched-source-${scenario}`)
      await createPackage(directory, '1.0.0', 'npm-tar-patched-ok')
      const manifestPath = join(directory, 'package.json')
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
      manifest.description = 'ordinary UTF-8 manifest: 文字'
      manifest.files.push('a-copy.json', 'nested/package.json')
      manifest.patchedDependencies = { 'ordinary-fixture@1.0.0': 'patches/local.patch' }
      const original = (JSON.stringify(manifest, null, '\t') + '\n').replace(/\n/g, newline)
      await writeFile(manifestPath, original)
      if (hardlink) await link(manifestPath, join(directory, 'a-copy.json'))
      else await writeFile(join(directory, 'a-copy.json'), original)
      await mkdir(join(directory, 'nested'))
      await writeFile(join(directory, 'nested/package.json'), original)
      const bytes = await pacote.tarball(directory, {
        cache, offline: true, ignoreScripts: true, Arborist: require('@npmcli/arborist'),
      })
      const archive = join(root, `patched-${scenario}.tgz`)
      const destination = join(root, `patched-extracted-${scenario}`)
      await writeFile(archive, bytes)
      await mkdir(destination)
      await run('tar', ['-xzf', archive, '-C', destination])
      delete manifest.patchedDependencies
      const expected = (JSON.stringify(manifest, null, '\t') + '\n').replace(/\n/g, newline)
      assert.equal(await readFile(join(destination, 'package/package.json'), 'utf8'), expected)
      assert.equal(await readFile(join(destination, 'package/a-copy.json'), 'utf8'), original)
      assert.equal(await readFile(join(destination, 'package/nested/package.json'), 'utf8'), original)
      assert.equal(await readFile(manifestPath, 'utf8'), original, 'packing must not rewrite the source manifest')
    }
  }
  pass('pacote strips top-level patchedDependencies while preserving UTF-8, LF/CRLF, hardlinked and nested manifests')

  const stageID = '123e4567-e89b-42d3-a456-426614174000'
  const stagePath = `/-/stage/${stageID}/tarball`
  const stage = await serve(new Map([[stagePath, first.bytes]]))
  const stageDirectory = join(root, 'stage')
  await mkdir(stageDirectory)
  const stageResult = JSON.parse((await npm(['stage', 'download', stageID, `--registry=${stage.url}`, '--json'], stageDirectory)).stdout)
  const stageContents = stageResult[name]
  assert.equal(stageContents.name, name)
  assert.equal(stageContents.version, '1.0.0')
  assert.deepEqual(stageContents.files.map(file => file.path).sort(), ['cli.js', 'index.js', 'package.json'])
  assert.equal(digest('sha256', await readFile(join(stageDirectory, `${name}-1.0.0-${stageID}.tgz`))), digest('sha256', first.bytes))
  assert.deepEqual(stage.requested, [`GET ${stagePath}`])
  pass('npm stage download reads the manifest and writes the complete local fixture tarball')

  const nodeVersion = process.versions.node
  const headersName = `node-v${nodeVersion}-headers.tar.gz`
  const headersRoot = join(root, 'headers-source')
  const headersDirectory = join(headersRoot, `node-v${nodeVersion}`, 'include', 'node')
  await mkdir(headersDirectory, { recursive: true })
  const header = '#define RELEASE_FACTORY_HEADERS_OK 1\n'
  await writeFile(join(headersDirectory, 'node.h'), header)
  await writeFile(join(headersDirectory, 'common.gypi'), '{}\n')
  await writeFile(join(headersDirectory, 'ignored.txt'), 'regular non-header fixture\n')
  const headersArchive = join(root, headersName)
  await run('tar', ['--format=ustar', '-czf', headersArchive, '-C', headersRoot, `node-v${nodeVersion}`])
  const headersBytes = await readFile(headersArchive)
  const assertHeaders = async devdir => {
    const installed = join(devdir, nodeVersion)
    assert.equal(await readFile(join(installed, 'include/node/node.h'), 'utf8'), header)
    assert.equal(await readFile(join(installed, 'include/node/common.gypi'), 'utf8'), '{}\n')
    await assert.rejects(stat(join(installed, 'include/node/ignored.txt')), { code: 'ENOENT' })
    assert.equal((await readFile(join(installed, 'installVersion'), 'utf8')).trim(), String(nodeGypPackage.installVersion))
  }
  const localDevdir = join(root, 'gyp-local')
  await run(process.execPath, [nodeGypCLI, 'install', `--target=${nodeVersion}`, `--tarball=${headersArchive}`, `--devdir=${localDevdir}`])
  await assertHeaders(localDevdir)
  pass('node-gyp extracts local headers and retains its header filter and completion marker')

  const headersPath = `/v${nodeVersion}/${headersName}`
  const shasumsPath = `/v${nodeVersion}/SHASUMS256.txt`
  const headersServer = await serve(new Map([
    [headersPath, headersBytes],
    [shasumsPath, Buffer.from(`${digest('sha256', headersBytes)}  ${headersName}\n`)],
  ]))
  const networkDevdir = join(root, 'gyp-network')
  await run(process.execPath, [nodeGypCLI, 'install', `--target=${nodeVersion}`, `--dist-url=${headersServer.url}`, `--devdir=${networkDevdir}`])
  await assertHeaders(networkDevdir)
  assert.deepEqual(headersServer.requested, [`GET ${headersPath}`, `GET ${shasumsPath}`])
  pass('node-gyp streams local HTTP headers, verifies SHA256 and completes extraction')
  process.stdout.write(`[npm-tar-test] ALL TESTS PASSED: npm ${npmPackage.version}, tar ${tarPackage.version}, Node ${nodeVersion}\n`)
} finally {
  for (const server of servers) {
    server.closeAllConnections()
    await new Promise(resolveClose => server.close(resolveClose))
  }
  await rm(root, { recursive: true, force: true })
}

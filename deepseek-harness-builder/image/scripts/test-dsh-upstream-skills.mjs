#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

import { patchUpstreamSkills } from './patch-dsh-upstream-skills.mjs'

const packageRoot = resolve(process.argv[2])
const archivePath = join(packageRoot, 'src/archive.ts')
const { readArchive, digestFiles, downloadSkillSet, fetchArchive } = await import(pathToFileURL(archivePath))
const upstreamFixture = await import(pathToFileURL(join(packageRoot, 'tests/harness.ts')))
const require = createRequire(join(packageRoot, 'package.json'))
const tarManifest = JSON.parse(await readFile(require.resolve('tar/package.json'), 'utf8'))
assert.equal(tarManifest.version, '8.2.5', 'the actual upstream-skills consumer must resolve the reviewed tar')

const selection = { repository: 'vendor/skills', commit: 'a'.repeat(40), directory: 'skills', exclude: ['skills/excluded'], license: 'LICENSE' }
const kept = { LICENSE: 'MIT\n', 'skills/a.md': '# Skill\n多字节内容\n', 'skills/b/data': 'payload' }
const root = 'skills-repo-commit'

// Write ordinary ustar bytes independently of the parser under test.
function tarball(entries, gzip = true) {
  const blocks = []
  for (const { path, content = '', type = '0', linkpath = '', size } of entries) {
    const body = Buffer.from(content)
    const header = Buffer.alloc(512)
    const text = (offset, length, value) => header.write(value, offset, length, 'utf8')
    const octal = (offset, length, value) => text(offset, length, value.toString(8).padStart(length - 1, '0') + '\0')
    text(0, 100, path)
    octal(100, 8, 0o644)
    octal(108, 8, 0)
    octal(116, 8, 0)
    octal(124, 12, size ?? body.length)
    octal(136, 12, 0)
    header.fill(0x20, 148, 156)
    text(156, 1, type)
    text(157, 100, linkpath)
    text(257, 6, 'ustar\0')
    text(263, 2, '00')
    const sum = header.reduce((total, byte) => total + byte, 0)
    text(148, 8, sum.toString(8).padStart(6, '0') + '\0 ')
    blocks.push(header, body, Buffer.alloc((512 - body.length % 512) % 512))
  }
  const raw = Buffer.concat([...blocks, Buffer.alloc(1024)])
  return gzip ? gzipSync(raw) : raw
}
const records = () => [
  { path: `${root}/`, type: '5' },
  { path: `${root}/docs/unused`, content: 'unused' },
  { path: `${root}/docs/link`, type: '2', linkpath: '/etc/passwd' },
  { path: `${root}/skills/`, type: '5' },
  { path: `${root}/skills/excluded`, content: 'excluded' },
  ...Object.entries(kept).map(([path, content]) => ({ path: `${root}/${path}`, content })),
]
const withLicense = entries => [{ path: `${root}/LICENSE`, content: kept.LICENSE }, ...entries]
const read = (entries, limit = 100000) => readArchive(Readable.from([tarball(entries)]), selection, limit)
const text = files => Object.fromEntries([...files].map(([path, data]) => [path, data.toString()]))

test('executes the upstream Header fixture and preserves its archive bytes and kept content', async () => {
  const archive = upstreamFixture.repository()
  assert.equal(createHash('sha256').update(gunzipSync(archive)).digest('hex'),
    'e9a27463f1906c376e72f79aacb2a4a8b814a33e2606d14f52454a5b15b943f2')
  const files = await readArchive(Readable.from([archive]), upstreamFixture.SELECTION, 100000)
  assert.deepEqual(text(files), upstreamFixture.KEPT)
})

test('reads selected gzip and raw files, excludes other entries, and preserves the digest', async () => {
  for (const gzip of [true, false]) {
    const archive = tarball(records(), gzip)
    const chunks = Array.from({ length: Math.ceil(archive.length / 7) }, (_, i) => archive.subarray(i * 7, i * 7 + 7))
    const files = await readArchive(Readable.from(chunks), selection, 100000)
    assert.deepEqual(text(files), kept)
    const hash = createHash('sha256')
    for (const [path, content] of Object.entries(kept).sort(([a], [b]) => a.localeCompare(b))) {
      const data = Buffer.from(content)
      hash.update(`${path}\0${data.length}\0`).update(data)
    }
    assert.equal(digestFiles(files), hash.digest('hex'))
    assert.equal(digestFiles(new Map([...files].reverse())), digestFiles(files))
  }
})

test('rejects unsafe paths and multiple archive roots before reading kept content', async () => {
  for (const path of [`${root}/skills/../../etc/passwd`, `${root}/skills/./a`, `${root}//skills/a`, '/etc/passwd', `${root}/skills/back\\slash`]) {
    await assert.rejects(read(withLicense([{ path, content: 'x' }])), /unsafe path/)
  }
  await assert.rejects(read(withLicense([{ path: 'other/skills/a', content: 'x' }])), /outside its top-level directory/)
})

test('rejects kept symlinks, hard links and duplicate files while allowing unselected links', async () => {
  for (const type of ['1', '2']) {
    await assert.rejects(read(withLicense([{ path: `${root}/skills/a`, type, linkpath: '/etc/passwd' }])), /not a regular file/)
  }
  await assert.rejects(read(withLicense([{ path: `${root}/LICENSE`, content: 'duplicate' }])), /LICENSE twice/)
  assert.deepEqual(text(await read(withLicense([{ path: `${root}/docs/link`, type: '2', linkpath: '/etc/passwd' }]))), { LICENSE: kept.LICENSE })
})

test('enforces exact byte bounds and checks declared size before buffering an oversized body', async () => {
  const bytes = Object.values(kept).reduce((sum, content) => sum + Buffer.byteLength(content), 0)
  assert.deepEqual(text(await read(records(), bytes)), kept)
  await assert.rejects(read(records(), bytes - 1), /exceed/)
  const oversized = Readable.from([tarball(withLicense([{ path: `${root}/skills/big`, size: 10_000_000 }]), false).subarray(0, 1536)])
  await assert.rejects(readArchive(oversized, selection, 100), /exceed 100 bytes/)
  assert.equal(oversized.destroyed, true)
})

test('rejects missing licenses, malformed headers and truncated file bodies', async () => {
  await assert.rejects(read([{ path: `${root}/skills/a`, content: 'x' }]), /no LICENSE/)
  await assert.rejects(readArchive(Readable.from([Buffer.alloc(1024, 0x78)]), selection, 10000))
  const truncated = tarball(withLicense([{ path: `${root}/skills/a`, content: 'x'.repeat(2048) }]), false).subarray(0, 1700)
  await assert.rejects(readArchive(Readable.from([truncated]), selection, 10000))
})

test('stops the source after an unsafe entry and preserves an input error', async () => {
  let closed = false
  const archive = Readable.from((async function* () {
    try {
      yield tarball(withLicense([{ path: `${root}/skills/../unsafe`, content: 'x' }]), false)
      while (true) { await new Promise(resolve => setTimeout(resolve, 5)); yield Buffer.alloc(512) }
    } finally { closed = true }
  })())
  await assert.rejects(readArchive(archive, selection, 100000), /unsafe path/)
  assert.equal(archive.destroyed, true)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(closed, true)
  const failure = new Error('fixture transport failure')
  const broken = Readable.from((async function* () { yield Buffer.alloc(64); throw failure })())
  await assert.rejects(readArchive(broken, selection, 100000), error => error === failure)
})

test('keeps download digest fallback, HTTP errors and cancellation working with tar 8', async t => {
  const body = tarball(records())
  const files = await read(records())
  const set = { ...selection, bytes: Object.values(kept).reduce((sum, content) => sum + Buffer.byteLength(content), 0), sha256: digestFiles(files) }
  const requests = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    if (request.url.startsWith('/stall/')) return
    if (request.url.startsWith('/missing/')) return response.writeHead(404).end()
    response.writeHead(200, { 'content-type': 'application/gzip' })
    response.end(request.url.startsWith('/wrong/') ? tarball(withLicense([{ path: `${root}/skills/a`, content: 'wrong' }])) : body)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const base = `http://127.0.0.1:${server.address().port}`
  const warnings = []
  const result = await downloadSkillSet(set, [`${base}/wrong`, `${base}/valid`], 1000, new AbortController().signal, (message, error) => warnings.push(error))
  assert.deepEqual(text(result), kept)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0].message, /pinned digest/)
  await assert.rejects(fetchArchive(`${base}/missing/archive`, selection, 1000, new AbortController().signal), /HTTP 404/)
  await assert.rejects(downloadSkillSet(set, [`${base}/stall`, `${base}/valid`], 1000, AbortSignal.timeout(30), () => {}), /abort|timeout/i)
  assert.equal(requests.filter(path => path.startsWith('/valid/')).length, 1, 'an aborted download must not try another prefix')
})

test('patch is idempotent and rejects source, manifest and symlink drift without writing', async t => {
  const stage = await mkdtemp(join(tmpdir(), 'dsh-upstream-skills-patch-'))
  t.after(() => rm(stage, { recursive: true, force: true }))
  await mkdir(join(stage, 'src'))
  await mkdir(join(stage, 'tests'))
  const manifest = await readFile(join(packageRoot, 'package.json'), 'utf8')
  const source = await readFile(archivePath, 'utf8')
  const harness = await readFile(join(packageRoot, 'tests/harness.ts'), 'utf8')
  await writeFile(join(stage, 'package.json'), manifest)
  await writeFile(join(stage, 'src/archive.ts'), source)
  await writeFile(join(stage, 'tests/harness.ts'), harness)
  assert.equal(await patchUpstreamSkills(stage), 'already patched')
  const previousSource = source.replace('tree/v8.1.9#list-the-entries', 'tree/v8.1.5#list-the-entries')
  assert.notEqual(previousSource, source)
  await writeFile(join(stage, 'package.json'), manifest.replace('"tar": "8.2.5"', '"tar": "8.1.5"'))
  await writeFile(join(stage, 'src/archive.ts'), previousSource)
  assert.equal(await patchUpstreamSkills(stage), 'migrated to tar 8.2.5')
  assert.equal(await readFile(join(stage, 'src/archive.ts'), 'utf8'), source)
  assert.equal(await readFile(join(stage, 'tests/harness.ts'), 'utf8'), harness)
  assert.equal(JSON.parse(await readFile(join(stage, 'package.json'), 'utf8')).dependencies.tar, '8.2.5')
  assert.equal(await patchUpstreamSkills(stage), 'already patched')
  await writeFile(join(stage, 'package.json'), manifest.replace('"tar": "8.2.5"', '"tar": "8.1.9"'))
  assert.equal(await patchUpstreamSkills(stage), 'migrated to tar 8.2.5')
  assert.equal(await readFile(join(stage, 'src/archive.ts'), 'utf8'), source)
  assert.equal(await readFile(join(stage, 'tests/harness.ts'), 'utf8'), harness)
  assert.equal(JSON.parse(await readFile(join(stage, 'package.json'), 'utf8')).dependencies.tar, '8.2.5')
  assert.equal(await patchUpstreamSkills(stage), 'already patched')
  for (const version of ['8.1.5', '8.1.8', '8.2.4', '^8.2.5']) {
    const unreviewed = manifest.replace('"tar": "8.2.5"', `"tar": "${version}"`)
    await writeFile(join(stage, 'package.json'), unreviewed)
    await assert.rejects(patchUpstreamSkills(stage), /unreviewed/)
    assert.equal(await readFile(join(stage, 'package.json'), 'utf8'), unreviewed)
    assert.equal(await readFile(join(stage, 'src/archive.ts'), 'utf8'), source)
  }
  await writeFile(join(stage, 'package.json'), manifest)
  await writeFile(join(stage, 'src/archive.ts'), `${source}\n// unreviewed drift\n`)
  await assert.rejects(patchUpstreamSkills(stage), /unreviewed/)
  assert.equal(await readFile(join(stage, 'package.json'), 'utf8'), manifest)
  await writeFile(join(stage, 'src/archive.ts'), source)
  await writeFile(join(stage, 'tests/harness.ts'), `${harness}\n// unreviewed fixture drift\n`)
  await assert.rejects(patchUpstreamSkills(stage), /unreviewed/)
  assert.equal(await readFile(join(stage, 'src/archive.ts'), 'utf8'), source)
  assert.equal(await readFile(join(stage, 'package.json'), 'utf8'), manifest)
  await writeFile(join(stage, 'tests/harness.ts'), harness)
  await writeFile(join(stage, 'package.json'), manifest.replace('@deepseek-ai/dsh-upstream-skills', 'wrong-package'))
  await assert.rejects(patchUpstreamSkills(stage), /unexpected upstream-skills package/)
  assert.equal(await readFile(join(stage, 'src/archive.ts'), 'utf8'), source)
  await writeFile(join(stage, 'package.json'), manifest)
  await rm(join(stage, 'src/archive.ts'))
  await symlink(archivePath, join(stage, 'src/archive.ts'))
  await assert.rejects(patchUpstreamSkills(stage), /regular file inside its package/)
})

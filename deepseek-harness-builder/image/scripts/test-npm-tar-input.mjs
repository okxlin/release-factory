#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'

if (!process.argv[2]) throw new Error('usage: test-npm-tar-input.mjs <npm-root>')
const npmRoot = resolve(process.argv[2])
const require = createRequire(join(npmRoot, 'package.json'))
const tar = require('tar')
const { Minipass } = require('minipass')
const { withTarInput } = require('release-factory-tar-input.cjs')
const manifest = JSON.parse(await readFile(join(npmRoot, 'node_modules/tar/package.json'), 'utf8'))
assert.ok(['8.2.2', '8.2.5'].includes(manifest.version), 'the npm consumer must resolve the reviewed tar')

// Ordinary ustar bytes are independent of the parser under test.
const content = 'ordinary package contents\n'
const header = Buffer.alloc(512)
const text = (offset, length, value) => header.write(value, offset, length, 'utf8')
const octal = (offset, length, value) => text(offset, length, value.toString(8).padStart(length - 1, '0') + '\0')
text(0, 100, 'package/hello.txt')
octal(100, 8, 0o644)
octal(108, 8, 0)
octal(116, 8, 0)
octal(124, 12, Buffer.byteLength(content))
octal(136, 12, 0)
header.fill(0x20, 148, 156)
text(156, 1, '0')
text(257, 6, 'ustar\0')
text(263, 2, '00')
text(148, 8, header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ')
const archive = Buffer.concat([header, Buffer.from(content), Buffer.alloc(512 - Buffer.byteLength(content)), Buffer.alloc(1024)])

const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

const read = (source, seen, waitForEntry) => withTarInput(source, input => tar.list({
  input,
  onEntry: async entry => {
    assert.equal(entry.path, 'package/hello.txt')
    assert.equal(await entry.text(), content)
    seen.resolve()
    await waitForEntry
  },
}))

for (const compressed of [false, true]) {
  const label = compressed ? 'gzip' : 'raw'

  test(`${label} input waits for a late successful source end`, { timeout: 3000 }, async () => {
    const source = new Minipass()
    const seen = deferred()
    let ended = false
    let settled = false
    source.on('end', () => { ended = true })
    const result = read(source, seen)
    result.then(() => { settled = true }, () => { settled = true })
    source.write(compressed ? gzipSync(archive) : archive)
    try {
      // Small gzip input can stay in the codec until the source ends.
      if (!compressed) await seen.promise
      await delay(20)
      assert.equal(settled, false, 'archive EOF must not finish the source integrity check')
      assert.equal(ended, false)
      source.end()
      await result
      await seen.promise
      assert.equal(ended, true)
      assert.equal(source.listenerCount('error'), 0, 'the helper must remove its error listener')
    } finally {
      source.end()
      await result.catch(() => {})
    }
  })

  test(`${label} input rejects a late integrity failure`, { timeout: 3000 }, async () => {
    const source = new Minipass()
    const seen = deferred()
    const expected = Object.assign(new Error('simulated late integrity failure'), { code: 'EINTEGRITY' })
    const result = read(source, seen)
    const rejected = assert.rejects(result, error => error === expected)
    source.write(compressed ? gzipSync(archive) : archive)
    try {
      if (!compressed) await seen.promise
      await delay(20)
      source.emit('error', expected)
      await rejected
      assert.equal(source.listenerCount('error'), 0)
    } finally {
      source.end()
      await result.catch(() => {})
    }
  })
}

test('input errors during an entry callback remain observable', { timeout: 3000 }, async () => {
  const source = new Minipass()
  const seen = deferred()
  const resume = deferred()
  const expected = Object.assign(new Error('simulated input failure during processing'), { code: 'EINTEGRITY' })
  const result = read(source, seen, resume.promise)
  const rejected = assert.rejects(result, error => error === expected)
  source.write(archive)
  try {
    await seen.promise
    source.emit('error', expected)
    resume.resolve()
    await rejected
    assert.equal(source.listenerCount('error'), 0)
  } finally {
    resume.resolve()
    source.end()
    await result.catch(() => {})
  }
})

test('a failed consumer rejects promptly while its producer is stalled', { timeout: 3000 }, async () => {
  const source = new Minipass()
  const expected = new Error('ordinary entry callback failure')
  let ended = false
  source.on('end', () => { ended = true })
  const result = withTarInput(source, input => tar.list({
    input,
    onEntry: async entry => {
      assert.equal(await entry.text(), content)
      throw expected
    },
  }))
  source.write(archive)
  try {
    await assert.rejects(result, error => error === expected)
    assert.equal(ended, false, 'the producer never ended')
    assert.equal(source.destroyed, true, 'consumer failure must cancel its source')
    assert.equal(source.listenerCount('error'), 0)
  } finally {
    source.end()
    await result.catch(() => {})
  }
})

test('a pipeline consumes trailing input and finishes its checksum', { timeout: 3000 }, async () => {
  const seen = deferred()
  const resume = deferred()
  const suffix = Buffer.from('ordinary trailing bytes')
  const hash = createHash('sha256')
  let checksum
  let bytes = 0
  let settled = false
  const source = Readable.from((async function* () {
    yield archive
    await resume.promise
    yield suffix
  })())
  const digest = new Transform({
    transform (chunk, encoding, callback) {
      hash.update(chunk)
      bytes += chunk.length
      callback(null, chunk)
    },
    flush (callback) {
      checksum = hash.digest('hex')
      callback()
    },
  })
  const result = pipeline(source, digest, input => read(input, seen))
  result.then(() => { settled = true }, () => { settled = true })
  try {
    await seen.promise
    await delay(20)
    assert.equal(settled, false)
    assert.equal(checksum, undefined)
    resume.resolve()
    await result
    assert.equal(bytes, archive.length + suffix.length)
    assert.equal(checksum, createHash('sha256').update(archive).update(suffix).digest('hex'))
  } finally {
    resume.resolve()
    await result.catch(() => {})
  }
})

#!/usr/bin/env node

// npm 11's bundled consumers still use tar 7's Minipass API. Migrate the
// reviewed call sites to tar 8, leaving parsing and extraction to upstream.
// https://github.com/isaacs/node-tar/tree/v8.2.2#migration-from-version-7
import { createHash } from 'node:crypto'
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const sha256 = text => createHash('sha256').update(text).digest('hex')
const replace = (source, before, after) => {
  if (source.split(before).length !== 2) throw new Error('npm tar patch source shape changed')
  return source.replace(before, after)
}
const replaceBlock = (source, start, end, replacement) => {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  if (from < 0 || to < 0) throw new Error('npm tar patch block is missing')
  return source.slice(0, from) + replacement + source.slice(to)
}

const sources = [
  ['lib/utils/tar.js', '6d53ea7bf72553d9b96ab41eb2cbe7f2012ad786798f9f850dde9a1618e74fff', source =>
    replace(replace(source, 'const stream = tar.t({', 'await tar.list({\n    input: tarball,'),
      '  stream.end(tarball)\n', '')],
  ['lib/commands/stage/download.js', '2db24308b3221cb1a0260c654961727c648c4490d8910c0c10c1f4c24e0546c5', source =>
    replaceBlock(source, '    const stream = tar.t({', '    if (!manifestJson)', `    await tar.list({
      input: tarballData,
      async onEntry (entry) {
        if (entry.path === 'package/package.json') {
          manifestJson = JSON.parse(await entry.text())
        }
      },
    })
`)],
  ['node_modules/pacote/lib/dir.js', '185f5bc3ec548b1a6adfe963e4ed2275159e3654b6ca0d136a45671bf642c0df', source =>
    replace(replace(source, "const tar = require('tar')", "const tar = require('tar')\nconst { Readable } = require('node:stream')"),
      '.then(files => tar.c(tarCreateOptions(this.package), files)',
      '.then(files => Readable.fromWeb(tar.create(tarCreateOptions(this.package), files))')],
  ['node_modules/pacote/lib/fetcher.js', '97dbf9a402ad3329c517aa35928da4c115a2e3a77b51f513729a8e253ee1144a', source =>
    replaceBlock(replace(source, "const tar = require('tar')",
      "const tar = require('tar')\nconst { withTarInput } = require('release-factory-tar-input.cjs')"),
    '  #extract (dest, tarball) {', '  // always ensure that entries', `  async #extract (dest, tarball) {
    try {
      await withTarInput(tarball, input => tar.extract({ ...this.#tarxOptions({ cwd: dest }), input }))
      return {
        resolved: this.resolved,
        integrity: this.integrity && String(this.integrity),
        from: this.from,
      }
    } catch (er) {
      tarball.destroy()
      log.warn('tar', er.message)
      log.silly('tar', er)
      throw er
    }
  }

`)],
  ['node_modules/libnpmdiff/lib/tarball.js', 'ff15dbdd5bacdeff5500c6ef220808958e59a04af45e39d584c21743a53b9ea0', source =>
    replace(replace(source, "const tar = require('tar')", "const tar = require('tar')\nconst { buffer } = require('node:stream/consumers')"),
      'tar.c(tarCreateOptions(manifest), files).concat()',
      'buffer(tar.create(tarCreateOptions(manifest), files))')],
  ['node_modules/libnpmdiff/lib/untar.js', '945beeab5e36f3f0097570fb52767e51b1dd0fb5b214c32ac3028f71ea37a9f2', source => {
    source = replace(source, 'const untar = ({ files, refs }, { filterFiles, item, prefix }) => {\n  tar.list({',
      'const untar = async ({ files, refs }, { filterFiles, item, prefix }) => {\n  await tar.list({\n    input: item,')
    source = replace(source, "        const key = path.replace(/^[^/]+\\/?/, '')", `        return true
      }
      return false
    },
    onEntry: async entry => {
        const key = entry.path.replace(/^[^/]+\\/?/, '')`)
    source = replace(source, 'content = entry.concat()', 'content = Buffer.from(await entry.bytes())')
    source = replaceBlock(source, '        return true\n      }\n    },\n  })\n    .on(', '\n}\n\nconst readTarballs', `    },
  })`)
    return replace(source, '    untar({', '    await untar({')
  }],
  ['node_modules/node-gyp/lib/install.js', 'f0a0017fec48692a8eb8922b6eaff8d12f4a4eb1af4e42f23efa3e8797dff2c3', source =>
    replace(replace(source, "const tar = require('tar')",
      "const tar = require('tar')\nconst { withTarInput } = require('release-factory-tar-input.cjs')"),
    `              tar.extract({
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })`,
    `              source => withTarInput(source, input => tar.extract({
                input,
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              }))`)],
]

const manifests = [
  ['package.json', 'npm', '11.21.3', '^7.5.22'],
  ['node_modules/pacote/package.json', 'pacote', '21.5.2', '^7.4.3'],
  ['node_modules/libnpmdiff/package.json', 'libnpmdiff', '8.1.15', '^7.5.1'],
  ['node_modules/node-gyp/package.json', 'node-gyp', '12.4.0', '^7.5.4'],
]

export async function patchNpmTar(root, version) {
  if (!['8.2.2', '8.2.5'].includes(version)) throw new Error(`unreviewed npm tar version: ${version}`)
  const canonicalRoot = await realpath(root)
  const updates = []
  const readTarget = async path => {
    const target = join(canonicalRoot, path)
    const stat = await lstat(target)
    const within = relative(canonicalRoot, await realpath(target))
    if (!stat.isFile() || stat.isSymbolicLink() || isAbsolute(within)
        || within === '..' || within.startsWith(`..${sep}`)) {
      throw new Error(`npm tar target must be a regular file inside its bundle: ${path}`)
    }
    return [target, await readFile(target, 'utf8')]
  }
  for (const [path, hash, migrate] of sources) {
    const [target, source] = await readTarget(path)
    if (sha256(source) !== hash) throw new Error(`unreviewed npm tar consumer: ${path}`)
    updates.push([target, migrate(source)])
  }
  for (const [path, name, expectedVersion, tar] of manifests) {
    const [target, source] = await readTarget(path)
    const manifest = JSON.parse(source)
    if (manifest.name !== name || manifest.version !== expectedVersion || manifest.dependencies?.tar !== tar) {
      throw new Error(`unreviewed npm tar dependency: ${path}`)
    }
    // Keep the original manifest formatting and record the real dependency.
    updates.push([target, replace(source, `"tar": "${tar}"`, `"tar": "${version}"`)])
  }
  const [, installedSource] = await readTarget('node_modules/tar/package.json')
  const installed = JSON.parse(installedSource)
  if (installed.name !== 'tar' || installed.version !== version) throw new Error('npm tar bundle version mismatch')
  // Validate the entire pinned bundle before writing any of its consumers.
  for (const [target, source] of updates) await writeFile(target, source, 'utf8')
  return `migrated ${sources.length} npm tar consumers to ${version}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2] || !process.argv[3]) throw new Error('usage: patch-npm-tar.mjs <npm-root> <tar-version>')
  console.log(`[npm-tar-patch] ${await patchNpmTar(process.argv[2], process.argv[3])}`)
}

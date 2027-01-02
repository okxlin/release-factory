#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const packageName = '@deepseek-ai/dsh-cua-animations'
// Reviewed against the committed source archive and its official npm package.
// Linux skips the animator build and looks only for native/bin/linux-<arch>.
const reviewedPayloads = {
  '0.3.0-rc.2': {
    retainedHashes: {
      'src/index.ts': '891f623366c4ee8b97b82a016b06ffd7f513d3739bc10757d55c624775da3e7a',
      'src/animator.ts': 'e1f45da1313962115095c04cda7c6995210d8a79eeb33649cd46fc44bb858dd8',
      'lib/index.js': '3cf296392561a883bf0fc8436a689af13ec3462b1c64f0bcbd60473e18147cfe',
      'native/build.mjs': '149266c8ddb1e4c977f78a18d45af274b1c4aad64915ec4a2a751a8415ed78bf',
    },
    files: 26,
    bytes: 164909,
    windowsHash: 'fb2e63cf4946884cef179ef9b324835ca624ced69011a78a9141650e7c877866',
  },
  '0.3.0-rc.4': {
    retainedHashes: {
      'src/index.ts': '4c929521035ff00a804c00f9113f1ef537dfeeb759b0d5427c91147dade09f64',
      'src/animator.ts': 'f23a9335d835f70ef11f9249233fc71cecc149b8ac698d0876694116b7340e20',
      'lib/index.js': '15cd3a1177748bdd9516e3ff71eb49b703146dcabca48491f705a46d0ad8979d',
      'native/build.mjs': '25ce32a659a9041d9325ca156d8924565178b3d2171a4ca9afd86425253de1f3',
    },
    files: 26,
    bytes: 172750,
    windowsHash: '7e8c6dfad7a5df5b8686cb2539161701797230450868b9cf48c11efa108b26a5',
  },
  // rc.5's integrity-verified npm archive retains the rc.4 consumers and payload bytes.
  // https://github.com/deepseek-ai/deepseek-harness/tree/42235f1263a2e7bd2e07617d27f498dcbb77a261/packages/computer-use/cua-animations
  '0.3.0-rc.5': {
    retainedHashes: {
      'src/index.ts': '4c929521035ff00a804c00f9113f1ef537dfeeb759b0d5427c91147dade09f64',
      'src/animator.ts': 'f23a9335d835f70ef11f9249233fc71cecc149b8ac698d0876694116b7340e20',
      'lib/index.js': '15cd3a1177748bdd9516e3ff71eb49b703146dcabca48491f705a46d0ad8979d',
      'native/build.mjs': '25ce32a659a9041d9325ca156d8924565178b3d2171a4ca9afd86425253de1f3',
    },
    files: 26,
    bytes: 172750,
    windowsHash: '7e8c6dfad7a5df5b8686cb2539161701797230450868b9cf48c11efa108b26a5',
  },
  // alpha.1 retains the Linux skip branch and ships 28 reviewed Windows files.
  // https://github.com/deepseek-ai/deepseek-harness/tree/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/packages/computer-use/cua-animations
  '0.4.0-alpha.1': {
    retainedHashes: {
      'src/index.ts': 'cfa8750b68d2ada710b51b24ac3f52655ea608cbbe1be6ec91c76d4b3bf470f7',
      'src/animator.ts': '1aedebc6bd473bf11d2522b60f08f5a04397dc682e40cc647b04ae68dedbce72',
      'lib/index.js': '51255c9112201e07dc7a0a307214537971031d0899b05ef1eeea4a3de9ff355c',
      'native/build.mjs': '25ce32a659a9041d9325ca156d8924565178b3d2171a4ca9afd86425253de1f3',
    },
    files: 28,
    bytes: 217585,
    windowsHash: '3cc276c738cd908ce5b2ca33fde9ecf87336a444f19d5965dadbb3155adfd57d',
  },
  // alpha.2's verified source and npm archive retain the alpha.1 payload and consumers.
  // https://github.com/deepseek-ai/deepseek-harness/tree/22f5e5ba5fe4990824a6d5101e75d752763d9ac0/packages/computer-use/cua-animations
  '0.4.0-alpha.2': {
    retainedHashes: {
      'src/index.ts': 'cfa8750b68d2ada710b51b24ac3f52655ea608cbbe1be6ec91c76d4b3bf470f7',
      'src/animator.ts': '1aedebc6bd473bf11d2522b60f08f5a04397dc682e40cc647b04ae68dedbce72',
      'lib/index.js': '51255c9112201e07dc7a0a307214537971031d0899b05ef1eeea4a3de9ff355c',
      'native/build.mjs': '25ce32a659a9041d9325ca156d8924565178b3d2171a4ca9afd86425253de1f3',
    },
    files: 28,
    bytes: 217585,
    windowsHash: '3cc276c738cd908ce5b2ca33fde9ecf87336a444f19d5965dadbb3155adfd57d',
  },
  // rc.1's verified source and npm archive retain the alpha.2 payload and consumers.
  // https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/computer-use/cua-animations
  '0.4.0-rc.1': {
    retainedHashes: {
      'src/index.ts': 'cfa8750b68d2ada710b51b24ac3f52655ea608cbbe1be6ec91c76d4b3bf470f7',
      'src/animator.ts': '1aedebc6bd473bf11d2522b60f08f5a04397dc682e40cc647b04ae68dedbce72',
      'lib/index.js': '51255c9112201e07dc7a0a307214537971031d0899b05ef1eeea4a3de9ff355c',
      'native/build.mjs': '25ce32a659a9041d9325ca156d8924565178b3d2171a4ca9afd86425253de1f3',
    },
    files: 28,
    bytes: 217585,
    windowsHash: '3cc276c738cd908ce5b2ca33fde9ecf87336a444f19d5965dadbb3155adfd57d',
  },
  // alpha.2's integrity-verified npm archive retains rc.1's consumers and Windows bytes.
  // Its source retains the Linux build skip and native/bin/linux-<arch> lookup.
  // https://github.com/deepseek-ai/deepseek-harness/tree/361c7c02f1cdfd9afb63042cbbdf7f909d127754/packages/computer-use/cua-animations
  '0.4.1-alpha.2': {
    retainedHashes: {
      'src/index.ts': 'cfa8750b68d2ada710b51b24ac3f52655ea608cbbe1be6ec91c76d4b3bf470f7',
      'src/animator.ts': '1aedebc6bd473bf11d2522b60f08f5a04397dc682e40cc647b04ae68dedbce72',
      'lib/index.js': '51255c9112201e07dc7a0a307214537971031d0899b05ef1eeea4a3de9ff355c',
      'native/build.mjs': '25ce32a659a9041d9325ca156d8924565178b3d2171a4ca9afd86425253de1f3',
    },
    files: 28,
    bytes: 217585,
    windowsHash: '3cc276c738cd908ce5b2ca33fde9ecf87336a444f19d5965dadbb3155adfd57d',
  },
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

async function requirePath(path, directory) {
  const stat = await lstat(path)
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())
      || await realpath(path) !== path) {
    throw new Error(`animator payload path must be a regular ${directory ? 'directory' : 'file'}: ${path}`)
  }
  return stat
}

async function inspectWindows(root, prefix = '') {
  const files = []
  const directories = []
  for (const name of (await readdir(join(root, prefix))).sort()) {
    const relative = prefix ? `${prefix}/${name}` : name
    const path = join(root, relative)
    const stat = await lstat(path)
    if (stat.isSymbolicLink() || await realpath(path) !== path) {
      throw new Error(`animator payload path must not be a symlink: ${path}`)
    }
    if (stat.isDirectory()) {
      directories.push(relative)
      const nested = await inspectWindows(root, relative)
      directories.push(...nested.directories)
      files.push(...nested.files)
    } else if (stat.isFile()) {
      files.push({ path: relative, bytes: stat.size, sha256: sha256(await readFile(path)) })
    } else {
      throw new Error(`animator payload path must be a regular file: ${path}`)
    }
  }
  return { files: files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0), directories: directories.sort() }
}

export async function pruneWindowsAnimator(runtimeRoot, { apply = false } = {}) {
  if (process.platform !== 'linux') throw new Error('Windows animator pruning is only supported for Linux images')
  const root = resolve(runtimeRoot)
  await requirePath(root, true)
  await requirePath(join(root, 'package.json'), false)
  const runtime = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const payload = Object.hasOwn(reviewedPayloads, runtime.version) ? reviewedPayloads[runtime.version] : undefined
  if (runtime.name !== 'deepseek-harness-runtime' || !payload
      || runtime.dependencies?.['@deepseek-ai/dsh'] !== runtime.version) {
    throw new Error('unreviewed DeepSeek Harness runtime identity')
  }
  const { retainedHashes, files: expectedFiles, bytes, windowsHash } = payload
  const packageRoot = join(root, 'node_modules', '@deepseek-ai', 'dsh-cua-animations')
  for (const path of ['node_modules', 'node_modules/@deepseek-ai', 'node_modules/@deepseek-ai/dsh-cua-animations']) {
    await requirePath(join(root, path), true)
  }
  await requirePath(join(packageRoot, 'package.json'), false)
  const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'))
  if (manifest.name !== packageName || manifest.version !== runtime.version || manifest.main !== 'lib/index.js') {
    throw new Error('unreviewed CUA animations package identity')
  }
  for (const [path, hash] of Object.entries(retainedHashes)) {
    await requirePath(join(packageRoot, path), false)
    if (sha256(await readFile(join(packageRoot, path))) !== hash) {
      throw new Error(`unreviewed Linux animator consumer: ${path}`)
    }
  }
  await requirePath(join(packageRoot, 'native'), true)
  const target = join(packageRoot, 'native', 'windows')
  const stat = await lstat(target).catch(error => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (!stat) return { root, target, files: 0, bytes: 0, status: 'already absent' }
  await requirePath(target, true)
  const { files, directories } = await inspectWindows(target)
  if (JSON.stringify(directories) !== JSON.stringify(['animator', 'tests'])
      || files.length !== expectedFiles || files.reduce((total, file) => total + file.bytes, 0) !== bytes
      || sha256(`${JSON.stringify(files)}\n`) !== windowsHash) {
    throw new Error('unreviewed Windows animator payload layout or bytes')
  }
  const preview = { root, target, files: files.length, bytes, sha256: windowsHash, status: apply ? 'pruned' : 'preview' }
  console.log(`[dsh-payload] ${JSON.stringify({ ...preview, status: 'preview' })}`)
  if (apply) {
    // Delete only the inspected files; never follow or recursively remove paths.
    for (const file of files) await unlink(join(target, file.path))
    for (const directory of directories.reverse()) await rmdir(join(target, directory))
    await rmdir(target)
  }
  return preview
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [root, flag] = process.argv.slice(2)
  if (!root || (flag !== undefined && flag !== '--apply')) {
    throw new Error('usage: prune-dsh-windows-animator.mjs <runtime-root> [--apply]')
  }
  console.log(`[dsh-payload] ${JSON.stringify(await pruneWindowsAnimator(root, { apply: flag === '--apply' }))}`)
}

#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const packageName = '@deepseek-ai/dsh-upstream-skills'
const originalHash = 'de91ce00085093c27635e80dfd5b4be82a51714a0d1819fd9fd947ae6a41906f'
const previousMigratedHash = 'ac9c556108b93eb8a0a6db77cede4ec40e027c85fe628dcdd8bbefc6697b34b2'
const migratedHash = '35d61b379679f55ffae032f09c410a70037356085938fbb437aed9525b550e14'
const originalHarnessHash = 'bc3b96e2a605fb24595c757d137d1abcb26dbd38d5a24fc7edb20fa33d4f260e'
const migratedHarnessHash = 'd6e1ff7320cfddbbb86c044f3b721919da66506282871ab028128ce0ed8d3b42'
const sha256 = source => createHash('sha256').update(source).digest('hex')
const migratedFunction = `export async function readArchive(archive: Readable, selection: UpstreamSkillSelection, maxBytes: number): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>()
  const seen = new Set<string>()
  let root: string | undefined
  let bytes = 0
  // Loaded at the first download: the experimental Web preview's browser worker cannot evaluate node-tar, and the Service loads there.
  const { entries } = await import('tar')
  // tar 8 reads entry bodies through its async iterator, before advancing to the next entry.
  // https://github.com/isaacs/node-tar/tree/v8.1.9#list-the-entries
  try {
    for await (const entry of entries(archive, { strict: true })) {
      const segments = entry.path.replace(/\\/$/u, '').split('/')
      if (segments.some(segment => segment === '' || segment === '.' || segment === '..' || segment.includes('\\\\'))) {
        throw new Error(\`the archive holds the unsafe path \${entry.path}\`)
      }
      const [top, ...rest] = segments
      root ??= top
      if (top !== root) {
        throw new Error(\`the archive holds \${entry.path} outside its top-level directory \${String(root)}\`)
      }
      const path = rest.join('/')
      if (rest.length === 0 || !isKept(selection, path) || entry.type === 'Directory') continue
      if (!FILE_TYPES.has(entry.type)) {
        throw new Error(\`the archive holds \${path} as a \${entry.type}, not a regular file\`)
      }
      if (seen.has(path)) {
        throw new Error(\`the archive holds \${path} twice\`)
      }
      seen.add(path)
      bytes += entry.size
      if (bytes > maxBytes) {
        throw new Error(\`the kept files of the archive exceed \${String(maxBytes)} bytes\`)
      }
      files.set(path, Buffer.from(await entry.bytes()))
    }
  } catch (error) {
    archive.destroy()
    throw error
  }
  if (!files.has(selection.license)) throw new Error(\`the archive holds no \${selection.license}\`)
  return files
}`

export async function patchUpstreamSkills(root) {
  const canonicalRoot = await realpath(root)
  const targets = ['package.json', 'src/archive.ts', 'tests/harness.ts'].map(path => join(canonicalRoot, path))
  for (const target of targets) {
    const stat = await lstat(target)
    const within = relative(canonicalRoot, await realpath(target))
    if (!stat.isFile() || stat.isSymbolicLink() || isAbsolute(within) || within === '..' || within.startsWith(`..${sep}`)) {
      throw new Error(`upstream-skills patch target must be a regular file inside its package: ${target}`)
    }
  }
  const [manifestPath, archivePath, harnessPath] = targets
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const source = await readFile(archivePath, 'utf8')
  const harness = await readFile(harnessPath, 'utf8')
  if (manifest.name !== packageName) throw new Error(`unexpected upstream-skills package: ${manifest.name}`)
  const tarVersion = manifest.dependencies?.tar
  if (tarVersion === '8.2.5' && sha256(source) === migratedHash && sha256(harness) === migratedHarnessHash) {
    return 'already patched'
  }
  const originalSource = tarVersion === '^7.5.22' && sha256(source) === originalHash
  const previousSource = tarVersion === '8.1.5' && sha256(source) === previousMigratedHash
  const migratedSource = ['8.1.9', '8.2.5'].includes(tarVersion) && sha256(source) === migratedHash
  if ((!originalSource && !previousSource && !migratedSource)
      || ![originalHarnessHash, migratedHarnessHash].includes(sha256(harness))) {
    throw new Error(`unreviewed upstream-skills archive source or tar dependency: ${tarVersion}`)
  }
  const start = source.indexOf('export async function readArchive(')
  const end = source.indexOf('\n\n/**\n * Digest files', start)
  const patched = migratedSource ? source : (source.slice(0, start) + migratedFunction + source.slice(end))
    .replace("import { pipeline } from 'node:stream/promises'\n", '')
  const patchedHarness = harness.replace('blocks.push(header.block, content, Buffer.alloc(',
    'blocks.push(Buffer.from(header.block), content, Buffer.alloc(')
  if (sha256(patched) !== migratedHash) throw new Error('upstream-skills migration did not match the reviewed source')
  if (sha256(patchedHarness) !== migratedHarnessHash) throw new Error('upstream-skills fixture did not match the reviewed source')
  manifest.dependencies.tar = '8.2.5'
  await writeFile(archivePath, patched, 'utf8')
  await writeFile(harnessPath, patchedHarness, 'utf8')
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return 'migrated to tar 8.2.5'
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.argv[2]
  if (!root) throw new Error('usage: patch-dsh-upstream-skills.mjs <upstream-skills-package-root>')
  console.log(`[dsh-patch] upstream-skills ${await patchUpstreamSkills(root)}`)
}

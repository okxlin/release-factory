# OpenCode baseline

This image bundles the Linux runtime artifacts of OpenCode 1.19.6, released at
https://github.com/anomalyco/opencode/releases/tag/v1.19.6 from source commit
`f4e363c8295fa90a03dddc451882fffe8fbce357`.
This remains the stable V1 npm `latest` baseline as of 2026-12-21; GitHub's
latest release is V2, which has a different plugin contract.

The package lock pins the platform packages and their npm integrity values.
Only the current Linux architecture is installed, with lifecycle scripts disabled.
amd64 uses the baseline binary so first startup also works on CPUs without AVX2.
The included MIT license is from the integrity-verified `opencode-ai@1.19.6` npm
distribution, which selects these same platform artifacts in its postinstall.

`config.dcpPackage` pins the optional DCP bootstrap to 3.2.2, source commit
`4ceee97d8ad7dc1b776f13128a9e9a5fdd8d0d0a`. This release retains OpenCode V1
support with a minimum version of 1.18.29, as documented at
https://github.com/Tarquinen/opencode-dynamic-context-pruning/releases/tag/v3.2.2.
DCP is installed in the user's configuration/cache when enabled; its AGPL-3.0-or-later
license and source are available at
https://github.com/Tarquinen/opencode-dynamic-context-pruning.

The default DCP cache pins `seroval` to 1.9.14, `toml` to 5.0.1,
`zod` to 4.6.7, Babel core to 7.29.21, `cross-spawn` to 7.1.2 and
`parse5` to 8.1.1 (all MIT) through npm overrides.
These retain the reviewed serializer, TOML parser and Zod security policy for
the updated DCP release, and keep its TUI compiler on Babel 7.
Seroval 1.6.11 fixed typed-array constructor injection and RegExp-source
script injection while retaining the existing serializer API:
https://github.com/advisories/GHSA-f86p-h4j2-7qgj
https://github.com/advisories/GHSA-9wx9-5pv9-3349
The 2026-12-16 refresh advances the existing Seroval override to 1.9.4 (MIT,
Node >= 20, with no runtime dependencies). Its 1.9 migration changes typed-array
JSON nodes and removes the `v` validator export. DCP's distributed backend uses
`JSON.stringify` for persisted state and does not import Seroval; its five TSX
files compile through OpenTUI's universal renderer without the removed export.
The real default cache resolves only Seroval 1.9.4. Solid's `Serializer.write`
and its existing Headers plugin also pass a generated hydration round trip.
This does not establish compatibility for previously stored Seroval JSON or
custom plugins. The upgrade includes thenable rejection and binary-work limits.
https://github.com/lxsmnsyc/seroval/releases/tag/seroval%401.9.0
https://github.com/lxsmnsyc/seroval/releases/tag/seroval%401.9.4
Babel's sourceMappingURL arbitrary-file-read advisory is fixed without changing
the compiler major:
https://github.com/advisories/GHSA-4x5r-pxfx-6jf8
`prepare-dcp-dependencies.py` seeds the override before OpenCode installs the
plugin and refreshes existing default caches with lifecycle scripts disabled.
OpenCode also installs `@opencode-ai/plugin` in its configuration directories;
the script pins that consumer's Zod, Effect/TOML and SDK/cross-spawn dependencies separately,
preserving unrelated plugin overrides and dependency majors.
OpenCode SDK 1.19.6 still pins vulnerable cross-spawn 7.0.6 exactly. The default
cache override and the config override scoped to `@opencode-ai/plugin`'s SDK
replace it with the fixed release within major 7. Existing default installs
refresh stale lockfiles before plugin loading, with lifecycle scripts disabled:
https://github.com/advisories/GHSA-w3gc-668g-rf8f
https://github.com/advisories/GHSA-m6qr-m48x-3xhh
https://github.com/advisories/GHSA-ghv9-86vm-4v8m
https://registry.npmjs.org/cross-spawn/7.1.2
TOML 5 retains `parse(content)` and rejects unsafe integer values rather than
rounding them, as documented in
https://github.com/BinaryMuse/toml-node/blob/v5.0.1/CHANGELOG.md.
Explicit custom DCP package selections retain their own dependency policy.
OpenCode's package cache and Arborist install behavior are verified against
https://github.com/anomalyco/opencode/blob/f4e363c8295fa90a03dddc451882fffe8fbce357/packages/core/src/npm.ts.
CI scans the installed userland tree in addition to the image.

The default DCP installed tree was audited on 2026-12-09. Its seven moderate
dependency nodes propagate five remaining advisories; there are no high or
critical findings in the native npm audit or the unchanged Trivy workstation
policy. Registry signatures verify for all 135 cache packages and all 27 config
packages. Paths below are relative to
`${XDG_CACHE_HOME:-$HOME/.cache}/opencode/packages/@tarquinen/opencode-dcp@3.2.2`:

- `node_modules/effect` 4.0.0-beta.83 has cookie attribute injection
  <https://github.com/advisories/GHSA-chp3-j5qr-2vfr>, first fixed in
  4.0.0-beta.103. `@opencode-ai/plugin` 1.19.6 pins beta.83 exactly. The default
  config tree also installs this version at
  `${XDG_CONFIG_HOME:-$HOME/.config}/opencode/node_modules/effect`; its audit has
  two moderate nodes from the same advisory. The reviewed
  distributed DCP/plugin JavaScript has no cookie or `makeCookie` references;
  this does not establish the behavior of libraries inside OpenCode's executable.
- `node_modules/glob` 9.3.5 has AbortSignal cancellation bypass
  <https://github.com/advisories/GHSA-3g3m-2fjr-6pw4>, first fixed in 13.0.7,
  and absolute-ignore pattern bypass
  <https://github.com/advisories/GHSA-c6wh-w8c3-cv3g>, first fixed in 14.0.6.
  `babel-plugin-module-resolver` 5.0.2 requires Glob `^9.3.3`.
- `node_modules/minimatch` 8.0.7 has glob-parts amplification
  <https://github.com/advisories/GHSA-g3hv-75wg-m249>, first fixed in 11.0.1,
  and literal-escape mismatch
  <https://github.com/advisories/GHSA-c859-jr93-m5j4>, first fixed in 11.0.8.
  Glob 9.3.5 requires Minimatch `^8.0.2`.

The reviewed `@opentui/solid` 0.4.5 `scripts/solid-transform.js` only enables
module-resolver with a custom resolve callback, supplies no root glob patterns
or AbortSignal, and disables Babel config files. Module-resolver returns an
empty root list when `root` is absent, avoiding its `glob.sync` traversal on
this path. All five distributed DCP TSX files compile with Babel 7.29.13;
rendered TUI behavior and arbitrary custom compiler/plugin usage are outside
this evidence. Patched Effect beta and Glob/Minimatch majors need upstream
compatibility evidence before replacing the current consumer pins. Recheck
these advisories when updating OpenCode, DCP or OpenTUI.
The native amd64 baseline also passes authenticated serve health, rejects
unauthenticated `/config` with 401, and loads DCP 3.2.2's `compress` server and
permission hooks. Full image, persistence and native arm64 gates remain in CI.

The 2026-12-21 compatible refresh advances Babel core to
[7.29.21](https://registry.npmjs.org/@babel/core/7.29.21) (MIT) within major 7.
All five distributed DCP 3.2.2 TSX files compile through the real OpenTUI Solid
transformer with its universal renderer and module-resolution callback.
All 135 installed default-cache packages have verified registry signatures.
The production graph retains seven moderate audit nodes and zero high or
critical findings; the previously documented Effect, Glob and Minimatch
advisories remain visible. OpenCode V1 and DCP are already at their official
npm latest versions, and their native baseline and plugin contracts are unchanged.

Update the version and both optional dependencies together, then regenerate the
lock with `npm install --package-lock-only --ignore-scripts`. Verify both native
architectures, the default plugin path, and the image/userland vulnerability scans.

The 2027-01-02 refresh pins the default cache's HTML parser to
[parse5 8.1.1](https://registry.npmjs.org/parse5/8.1.1) (MIT).
The [2026-12-27 workflow](https://github.com/okxlin/release-factory/actions/runs/52098973971)
blocked both architectures on HIGH CVE-2026-133245 in parse5 7.3.0; no fixed 7.x
release is available. Version 8 is ESM-only, while the actual
`babel-plugin-jsx-dom-expressions` 0.40.14 consumer uses CommonJS `require`.
The real consumer loads the replacement on Node 24.21 and Bun 1.4.5, and its HTML,
table and SVG transforms produce the same output as the old parser.
`prepare-dcp-dependencies.py` seeds the reviewed major-8 override and refreshes
stale default-cache lockfiles before loading the plugin; custom selections keep
their policy. This checks the compiler's module/API boundary, not rendered TUI
behavior. Image and installed-userland scans retain their existing policy, and
the previously documented moderate advisories remain separate findings.

This refresh also advances the default-cache serializer to
[Seroval 1.9.14](https://registry.npmjs.org/seroval/1.9.14) (MIT) within major 1.
Node 24.21 and Bun 1.4.5 pass JSON roundtrips, the installed HeadersPlugin and
Solid's actual `Serializer.write` consumer, and invalid-input rejection. All
five distributed DCP TSX files compile through the installed OpenTUI universal
renderer. DCP's distributed persistence still uses `JSON.stringify`; these
checks do not establish rendered TUI behavior or the executable's embedded
dependency graph. Existing default caches are refreshed once, and a subsequent
prepare leaves the current dependency installation untouched.

The global npm bundle is independently pinned to
[npm 12.2.3](https://registry.npmjs.org/npm/12.2.3) (Artistic-2.0), the version
previously selected by the floating global npm installation. Its supported Node
range is `^22.22.2 || ^24.15.0 || >=26.0.0`; this image uses Node 24.
The npm archive SHA-256 is
`fa0711dd513fa1386bbad3962a292cb813461cb57dedf07d6eb7efe76dffe897`.
Its bundled [tar 8.2.5](https://registry.npmjs.org/tar/8.2.5) (BlueOak-1.0.0,
Node >=22) has archive SHA-256
`301a85bc55a478e0e215376c309f49230a88328414cf4d60879183376e92bed3`.
The old npm tree is removed before the checksum-verified replacement is copied.

The npm 12 bundle has seven tar consumers. Three match the earlier reviewed
npm 11 consumers; four have new, independently verified source hashes.
The migration uses tar 8's stream API and preserves late source-integrity
failures. Pacote 22's `patchedDependencies` stripping keeps the source manifest,
UTF-8, LF/CRLF and nested manifests intact; its tar 8 write callback also handles
hardlinked top-level manifests. Existing temporary-copy cleanup,
`--global=false` and libnpmdiff's `allowRemote` policy remain in the consumer code.
The [tar 8 write-entry contract](https://github.com/isaacs/node-tar/blob/v8.2.5/src/write-entry.ts)
defines the body, size and link fields used by this callback.

The independent npm-bundle stage exercises real pack, install, offline ci,
npx/exec, diff, stage download and node-gyp header consumers, plus all seven
late-integrity input tests. Pack JSON is checked using npm 12's package-name
keys while retaining content, checksum, size and permission assertions.
The earlier full-image scan reported 22 fixable HIGH findings in npm's tar
7.5.22. Full-image and installed-userland gates retain the existing policy and
must be rerun for this replacement; this does not claim a vulnerability-free
operating-system image.

Security evidence reviewed on 2026-11-14: the release has no standalone SBOM
asset. Trivy can inspect package metadata and installed DCP files, but cannot
enumerate the JavaScript dependencies compiled into OpenCode's Bun executable.
The published repository advisories are fixed before the selected baseline:

- <https://github.com/anomalyco/opencode/security/advisories/GHSA-c83v-7274-4vgp>
  affects versions before 1.1.10 (web UI XSS).
- <https://github.com/anomalyco/opencode/security/advisories/GHSA-vxw4-wv6m-9hhh>
  affects versions before 1.0.216 (unauthenticated HTTP server).
- <https://github.com/anomalyco/opencode/security/advisories/GHSA-632h-h47v-g4x4>
  is fixed in 1.18.22. The upgrade endpoint requires a JSON body and a semantic
  version target, preventing cross-site forms and alternate npm package sources.

The smoke test also verifies that `/config` rejects unauthenticated requests
when the documented server password is set. This evidence does not establish
that every embedded library is vulnerability-free; recheck upstream advisories
when updating the baseline.

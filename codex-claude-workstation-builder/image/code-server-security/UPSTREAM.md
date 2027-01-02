# code-server security dependencies

`package-lock.json` captures the complete production graphs installed with
`npm ci --install-strategy=nested --omit=dev --ignore-scripts`. Registry signatures
and the existing high-severity audit threshold are checked before replacement.

- [body-parser 2.4.0](https://www.npmjs.com/package/body-parser/v/2.4.0): MIT.
  Its nested dependencies travel with the replacement, including compatible
  qs, content-type and iconv-lite versions.
- [follow-redirects 1.16.3](https://www.npmjs.com/package/follow-redirects/v/1.16.3): MIT.
  Fixes [GHSA-mrwp-f3q8-3g9p](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p).
- [ws 8.23.4](https://registry.npmjs.org/ws/8.23.4): MIT, Node 10 or later,
  no production dependencies. Replaces VS Code's reviewed 8.21.0 package at
  `lib/vscode/node_modules/ws` and fixes the automatic-Pong memory exhaustion
  advisory [GHSA-37g9-w4hg-h9qr](https://github.com/websockets/ws/security/advisories/GHSA-37g9-w4hg-h9qr).
  The server-relative CommonJS resolution and ESM wrapper keep the same exports.
  Runtime checks exercise text echo and heartbeat, then withhold transport
  callbacks while sending 64 Ping frames to verify the default bounded Pong
  queue closes the abusive connection. The original 8.21.0 consumer fails
  this check; unknown versions stop replacement and rollback remains intact.
- [brace-expansion 5.1.6](https://www.npmjs.com/package/brace-expansion/v/5.1.6): MIT.
  Replaces EditorConfig's 5.0.5 with its complete nested balanced-match 4.0.4
  dependency. It fixes CVE-2026-13149, CVE-2026-14257, CVE-2026-69152,
  CVE-2026-102276 and CVE-2026-102278 within minimatch's declared `^5.0.5` range.
- [Zod 4.6.7](https://www.npmjs.com/package/zod/v/4.6.7): MIT.
  VS Code and Copilot keep the v4 entry point. Sandbox Runtime keeps the v3
  entry point, including CommonJS, ESM and types. The bundled v3 implementation
  receives the early bounded-container rejection from
  [upstream PR 6652](https://github.com/colinhacks/zod/pull/6652).

Upstream license files remain in each installed package. Patched Zod manifests
record the source version, entry API and backport. Behavioral checks cover
oversized and valid containers, both module entry modes, the real Sandbox Runtime
schemas, and Express JSON/form/error handling.

The integrity-verified code-server 4.145.2 distribution bundles follow-redirects
1.16.2. The replacement accepts this reviewed source and the earlier 1.16.0
layout, then verifies 1.16.3 at the installed path. Unknown versions still stop
the build before any dependency tree is replaced.

The 2026-12-09 review also verifies the official
[code-server 4.149.1 Linux amd64 artifact](https://github.com/coder/code-server/releases/download/v4.149.1/code-server-4.149.1-linux-amd64.tar.gz),
SHA-256 `28d330e82b77898d1340e8cc1cd9a811b5e6134e321120a93ae8f92e0241e2fe`.
It replaces `@github/copilot-sdk` with `@microsoft/copilot-sdk` 2.0.3,
which already bundles Zod 4.6.7. The replacement recognizes exactly one of
the reviewed SDK paths, validates Microsoft's SDK version, and preserves the
Zod v4 entry point plus the bounded v3 backport. Missing or duplicate SDKs,
unknown Microsoft SDK versions and unsafe paths fail before replacement.
Tests cover both layouts, rejected updates, rollback and repeated replacement;
the extracted dependency paths from this release also pass the Express,
redirect, Zod CJS/ESM and actual Sandbox Runtime checks after replacement.

The 2026-12-16 review verifies the official
[code-server 4.150.0 Linux amd64 artifact](https://github.com/coder/code-server/releases/download/v4.150.0/code-server-4.150.0-linux-amd64.tar.gz),
SHA-256 `d3f85e164e984c41c763fe15583a3c12644849fa353f10a04c48e96a5a4ff210`.
Its Microsoft Copilot SDK is exactly
`2.0.10-unstable.48192117278.g64d038d`, matching the
[pinned VS Code source](https://github.com/microsoft/vscode/blob/c1c08d4bc39acf595a956a93846b9cd257d466af/package.json).
The MIT-licensed SDK retains its nested Zod 4.6.7 and supports Node 24.
Both native builds had stopped at the old SDK version guard. The guard now
accepts this reviewed exact version alongside 2.0.3; stable 2.0.10, other SDK
versions and near-matching unstable builds still fail before replacement.
The extracted real release passes Express, redirects, WebSocket echo/heartbeat
and bounded-Pong protection, Zod CJS/ESM and Sandbox Runtime checks. Repeating
the replacement preserves the complete extracted dependency-tree hash.

Replacement runs after extension installation. The reviewed
[EditorConfig 0.18.2 VSIX](https://open-vsx.org/api/EditorConfig/EditorConfig/0.18.2/file/EditorConfig.EditorConfig-0.18.2.vsix)
has SHA-256 `cbc0370ff204bc16d84a3ee6830536fc04355856fa0e895ab064e1a03cfcb84a`.
Its actual chain is editorconfig 3.0.2 → minimatch 10.2.5 → brace-expansion 5.0.5.
The replacement preserves the named `expand` API and CommonJS/ESM entries.
Tests extract this exact VSIX and exercise real synchronous/asynchronous
EditorConfig parsing, brace sets and numeric ranges, nested config precedence,
unmatched files, and bounded expansion. Both the dependency tree and repeated
replacement are checked by content hashes. Unknown extension, consumer and
dependency versions or paths fail before replacement; a requested but missing
EditorConfig extension also fails. Custom extension lists that omit EditorConfig
may leave it absent.

The same maintenance refresh updates the code-server tar override to
[8.1.9](https://registry.npmjs.org/tar/8.1.9) (BlueOak-1.0.0), Undici to
[7.30.5](https://registry.npmjs.org/undici/7.30.5), basic-ftp to
[6.2.6](https://registry.npmjs.org/basic-ftp/6.2.6) and shell-quote to
[1.12.0](https://registry.npmjs.org/shell-quote/1.12.0) (all MIT).
Undici, FTP and shell-quote retain their dependency majors and Node 24 support.
tar 7 remains affected by high-severity archive parsing and containment
advisories. The reviewed VS Code agent SDK installer uses `tar.x({file, cwd})`,
which tar 8 retains; this consumer does not use npm's legacy Node-stream API.
The self-contained tar 8 artifact requires Node 22 or later and has no runtime
dependencies, so it works with this image's Node 24. Archive
extraction, loopback HTTP, FTP listing/download and hostile shell-comment
tests verify their runtime contracts; the nested brace-expansion graph retains
balanced-match 4.0.4 and the EditorConfig parser and bounded expansion checks.

The 2026-12-16 tar 8.1.9 and ws 8.23.2 refresh preserves their existing
entry points, Node requirements and dependency graphs. The upstream release
notes describe additional archive traversal rejection and WebSocket denial
of service fixes. The locked ws replacement also accepts the previously
reviewed 8.23.1 tree so an already-patched installation can be upgraded.

The 2026-12-21 refresh advances ws to 8.23.4, brace-expansion to 5.1.6 and
[tar to 8.1.12](https://registry.npmjs.org/tar/8.1.12) within their reviewed
majors. The exact npm-generated locks retain integrity values; brace-expansion
still resolves balanced-match 4.0.4. All 60 installed replacement packages have
verified registry signatures and the complete graph has zero audit findings.
The real EditorConfig parser, CJS/ESM bounded brace expansion, WebSocket
echo/heartbeat and bounded automatic-Pong protection, SDK archive extraction
containment and FTP listing/download regressions pass with these versions.

The official
[code-server 4.151.0 Linux amd64 artifact](https://github.com/coder/code-server/releases/download/v4.151.0/code-server-4.151.0-linux-amd64.tar.gz)
has SHA-256 `91df6a8166151ff511b353a9e6b55eb07ac510c72f22d1ec2b6283e97a3bdd1a`.
It ships the MIT-licensed Microsoft Copilot SDK exactly
`2.0.12-unstable.49385676310.g5d55d6d`, which declares Zod 4.6.7 and resolves
VS Code's shared `lib/vscode/node_modules/zod` rather than a nested SDK copy.
The guard accepts this exact version and declaration, requires the reviewed
shared resolution, and rejects an unexpected nested Zod tree. Other SDK
versions, including stable 2.0.12 and near-matching unstable builds, still fail
before mutation. Previous reviewed SDK releases retain their nested layout.
The extracted release passes Express, redirects, Zod CJS/ESM and Sandbox Runtime
checks after replacement; repeated replacement preserves the dependency-tree
hash. Both native image builds and image vulnerability scans remain CI gates.

The 2027-01-02 review also covers this release's separate root
`node_modules/ws` 8.23.0, declared as `^8.14.2` by code-server. Its
`out/node/wsRouter.js` creates a `WebSocket.Server({noServer: true})`, and the
health route uses `handleUpgrade`, `addEventListener` and JSON replies. Replace
this exact source version with the same locked MIT-licensed ws 8.23.4 used by
VS Code to fix CVE-2026-162250, CVE-2026-162251, CVE-2026-162252 and
CVE-2026-162253. Both consumer-relative module resolutions, CJS/ESM entry points,
echo, heartbeat and bounded automatic-Pong behavior are verified after
replacement. Unknown root versions and unsafe paths reject before mutation;
the existing rollback and idempotency checks cover both ws trees.

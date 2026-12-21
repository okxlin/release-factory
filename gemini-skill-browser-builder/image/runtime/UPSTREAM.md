# Browser runtime dependencies

Both browser variants use this production manifest and npm lock. The application
source is https://github.com/WJZ-P/gemini-skill, initially pinned to
`cde1835067660ad6748393127e56af4e683bfbe7` (gemini-skill 1.1.1, ISC).
Its existing dependencies are updated here without adding another runtime library.

- Puppeteer 25 requires Node >= 22.12 and uses ESM. The application already imports
  `puppeteer-core` as ESM and supplies the browser executable explicitly.
  `puppeteer-compat.mjs` updates its three deprecated `Browser.isConnected()`
  calls to the supported `Browser.connected` property. A changed source layout
  stops the build for review.
  https://github.com/puppeteer/puppeteer/releases/tag/puppeteer-v25.0.0
- Sharp 0.35 requires Node >= 20.9. Its native packages ship prebuilt binaries;
  lifecycle scripts remain disabled, and image build/smoke verify native loading
  and a PNG transformation.
  https://github.com/lovell/sharp/releases/tag/v0.35.0
- The 2026-10-12 security refresh pins MCP SDK 1.32.1 and sharp 0.35.5,
  and resolves proxy-addr 2.0.8. Sharp includes fixed librsvg 2.63.2. The SDK's
  OAuth client issuer-binding migration does not affect MCP servers or stdio clients.
  https://github.com/advisories/GHSA-6qxp-vccf-f47h
  https://github.com/advisories/GHSA-jqcg-44mw-7w3h
  https://github.com/advisories/GHSA-wq5f-xc86-pv6w
- The 2026-10-25 security refresh advances Puppeteer Core from 25.10.0 to
  25.16.0 and Chromium BiDi from 17.0.2 to 157.0.8090-0. Chromium BiDi now
  declares `zod ^4.6.5`, so the lock uses Zod 4.6.6 without a major-version
  override. The lock also refreshes body-parser to 2.4.0, fast-uri to 3.1.9,
  hono to 4.13.14, and ip-address to 10.7.5 within their declared ranges.
  https://registry.npmjs.org/puppeteer-core/25.16.0
  https://registry.npmjs.org/chromium-bidi/157.0.8090-0
- The 2026-11-15 refresh pins Puppeteer Core 25.17.0 and MCP SDK 1.32.2,
  and resolves Zod 4.6.7, Hono 4.13.18, node-server 2.1.8 and qs 6.17.1.
  These keep the existing API majors and fix the reviewed Hono middleware and
  node-server request-path/WebSocket advisories.
  https://github.com/puppeteer/puppeteer/releases/tag/puppeteer-v25.17.0
  https://registry.npmjs.org/@modelcontextprotocol/sdk/1.32.2
  https://registry.npmjs.org/hono/4.13.18
  https://registry.npmjs.org/@hono/node-server/2.1.8
- The 2026-12-02 security refresh resolves MCP SDK's cross-spawn dependency to
  7.1.2 within its existing `^7.0.5` range. It fixes Windows batch-file command
  injection and keeps the Node >= 8 requirement and MIT license. Linux spawn
  calls retain their API; Windows batch-file arguments now reject line breaks.
  https://github.com/advisories/GHSA-ghv9-86vm-4v8m
  https://github.com/moxystudio/node-cross-spawn/releases/tag/v7.1.2
- The 2026-12-09 refresh pins Puppeteer Core 25.19.0 and sharp 0.35.6 within
  their maintained API lines. Puppeteer retains its Node >= 22.12 requirement;
  sharp retains Node >= 20.9 and updates its native libvips packages. The source
  commit advances to `31ea00dd10ca624014cc910b2b19d3468222fdc7`, which preserves
  uploaded reference images when starting a new MCP chat. Its three reviewed
  `Browser.isConnected()` call sites retain the existing compatibility patch.
  https://github.com/puppeteer/puppeteer/releases/tag/puppeteer-v25.19.0
  https://github.com/lovell/sharp/releases/tag/v0.35.6
  https://github.com/WJZ-P/gemini-skill/commit/31ea00dd10ca624014cc910b2b19d3468222fdc7
  The lock also refreshes existing dependency ranges, including Hono 4.13.24,
  node-server 2.1.11, ws 8.23.1 and Express 5.3.0. Express's declared ranges
  now require content-disposition 2 and content-type 2; no overrides are added.
  graceful-fs 4.2.12 uses the permissive BlueOak-1.0.0 license already used by
  the reviewed tar bundle.
  https://registry.npmjs.org/express/5.3.0
  https://registry.npmjs.org/graceful-fs/4.2.12
- The 2026-12-16 refresh pins Puppeteer Core 26.2.0. The official 26.0
  changelog synchronizes package versions; 26.1 and 26.2 roll Chromium and the
  browser helper. Node >= 22.12, ESM, `connect`, `launch` and `Browser.connected`
  retain the application's existing contract. Stealth wrapping and native sharp
  PNG processing are checked with the locked production packages; CDP, desktop
  authentication and profile persistence remain required image smoke gates.
  https://github.com/puppeteer/puppeteer/releases/tag/puppeteer-v26.0.0
  https://github.com/puppeteer/puppeteer/releases/tag/puppeteer-v26.2.0
  The lock also refreshes Hono 4.13.27, node-server 2.1.13, qs 6.17.2,
  ws 8.23.2 and express-rate-limit 8.7.6 within their declared ranges. Their
  existing MIT/BSD licenses and supported Node requirements remain compatible.
  https://registry.npmjs.org/hono/4.13.27
  https://registry.npmjs.org/@hono/node-server/2.1.13
  https://registry.npmjs.org/express-rate-limit/8.7.6
  LinuxServer's existing pip pin advances to 26.3.1 with its verified PyPI wheel
  SHA-256, MIT license and Python >= 3.10 requirement.
  https://pypi.org/project/pip/26.3.1/
- Node 24 LTS is selected because Node 20 ended maintenance on 2026-04-30.
  https://github.com/nodejs/Release/blob/main/schedule.json

Update this manifest and regenerate `package-lock.json` with
`npm install --package-lock-only --ignore-scripts`. Both browser builds must pass
the production audit, daemon startup, Puppeteer/CDP, native image-processing, and
profile persistence checks before publication. Build inputs record the resolved
source commit and base image digest for each candidate.

The 2026-12-21 refresh pins MCP SDK 1.32.3 and Puppeteer Core 26.3.0.
Puppeteer's release adds WebSocket response-header handling and fixes BiDi and
locator behavior; the existing Node >= 22.12, ESM and CDP APIs remain supported.
The SDK keeps its MIT license and Puppeteer its Apache-2.0 license. Native sharp
loading, a PNG transform, and Puppeteer/stealth wrapping pass with the production
lock; desktop and persisted-profile behavior remain image smoke requirements.

- <https://registry.npmjs.org/@modelcontextprotocol/sdk/1.32.3>
- <https://github.com/puppeteer/puppeteer/releases/tag/puppeteer-core-v26.3.0>

The three mirrored workstation tool builders also pin GitHub CLI 2.108.0's
official source archive, SHA-256
`930990fcedc2df8f434a0552c84619465bae4934713c04a5dc8286e5027d7b99`.
Its MIT license is retained by the existing build. This release fixes filename
option injection in `codespace cp` and cross-extension manifest redirection in
`extension upgrade`; its Go 1.27.5 toolchain matches the pinned build toolchain.
The existing module overrides advance to x/net 0.65.0, x/crypto 0.62.0,
x/mod 0.44.0, x/sys 0.51.0 and gRPC 1.86.0 from official Go module metadata.
They require Go 1.26 and retain their existing BSD-3-Clause/Apache-2.0 licenses.
Exact build-information checks and forbidden-package checks remain required.

- <https://github.com/cli/cli/releases/tag/v2.108.0>
- <https://github.com/cli/cli/security/advisories/GHSA-jxhj-jfw3-9f2v>
- <https://github.com/cli/cli/security/advisories/GHSA-pm92-hqc9-6v6p>

The 2026-12-09 production audit passes the existing high threshold and reports
five moderate entries from glob through rimraf and the user-data-dir/preferences
plugin chain. The reviewed cleanup call supplies `maxBusyTries` but no `ignore`
patterns. npm proposes downgrading stealth to 2.10.4; that change is not applied.
https://github.com/advisories/GHSA-c6wh-w8c3-cv3g

An earlier audit reviewed the low-severity deepmerge 4.3.1 finding at
`node_modules/deepmerge`, reached through puppeteer-extra's launch-option merge
and the user-preferences plugin's preference merge. There is no patched deepmerge
release for <https://github.com/advisories/GHSA-gcqx-w48m-w2h4>; npm's suggested
remediation downgrades puppeteer-extra or stealth across a major version.
At reviewed application commit `31ea00dd10ca624014cc910b2b19d3468222fdc7`,
`src/daemon/engine.js` constructs launch options locally and both browser entry
points initialize stealth without caller-supplied preference objects. This does
not establish safety for arbitrary plugin preferences or future source changes.
The 2026-12-16 review confirms the same source and plugin call sites; the current
production audit reports no high, critical or low findings and the five existing
moderate nodes through Glob/rimraf. Recheck when the source or plugin configuration changes.
The production audit threshold remains unchanged.

LinuxServer's Nginx fallback is pinned in `configs/components.json`. Nginx
1.30.8 includes the TLS 1.3 CPU fix for CVE-2026-132779 and the resolver,
HTTP/2, and alias handling fixes shipped after 1.30.4. Debian's older ABI-specific
fancyindex module cannot be reused with it. The build compiles fancyindex 0.6.0
from its immutable source against the same Nginx release using `--with-compat`.
Both source archives are checksum-verified, and both BSD-2-Clause license texts
are retained under `/usr/share/doc/nginx-fancyindex` when this fallback is used.
Older bases keep their Nginx configuration and file routes.

LinuxServer Chrome `159.0.8154.58-1-ls144` uses Selkies 2.3.0's native HTTPS
server instead of Nginx. A missing Nginx package is accepted only with the
reviewed native binary path, version and service entry point. Native file
listing and downloads use `/api/files/`. Smoke checks require the test file's
listing and exact content, and reject both missing and wrong credentials at
the desktop and file endpoints before publication.

- <https://github.com/linuxserver/docker-baseimage-selkies/blob/8635003612f8d24fab6f627b684e96cd3a9880aa/Dockerfile>
- <https://github.com/selkies-project/selkies/blob/17d85ae9b882af28f238d512124eae129dd1697a/crates/selkies/src/files/mod.rs>
- <https://github.com/selkies-project/selkies/blob/17d85ae9b882af28f238d512124eae129dd1697a/crates/selkies/src/http/auth.rs>

Chrome `159.0.8154.112-1-ls147` now carries Selkies 2.3.1. Its official GNU
bundle retains `/opt/selkies/bin/selkies` and the `selkies session` service.
The reviewed authentication source is unchanged from 2.3.0, and the file listing
and download routes remain in place. Accept only the reviewed 2.3.0 and 2.3.1
versions; keep rejecting unknown patches, paths, service entries, missing files,
wrong download contents and unauthenticated or wrong-password requests.

- <https://github.com/linuxserver/docker-baseimage-selkies/blob/ac34b81782a20144f4053fae4bba8b7f6001b4d6/Dockerfile>
- <https://github.com/selkies-project/selkies/releases/tag/2.3.1>
- <https://github.com/selkies-project/selkies/blob/2.3.1/crates/selkies/src/files/mod.rs>
- <https://github.com/selkies-project/selkies/blob/2.3.1/crates/selkies/src/http/auth.rs>

- <https://nginx.org/en/security_advisories.html>
- <https://nginx.org/en/docs/configure.html>
- <https://github.com/aperezdc/ngx-fancyindex/tree/70311f239ec1e88ff79c669d126d08532ddb8554>

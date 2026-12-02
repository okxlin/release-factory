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
- Node 24 LTS is selected because Node 20 ended maintenance on 2026-04-30.
  https://github.com/nodejs/Release/blob/main/schedule.json

Update this manifest and regenerate `package-lock.json` with
`npm install --package-lock-only --ignore-scripts`. Both browser builds must pass
the production audit, daemon startup, Puppeteer/CDP, native image-processing, and
profile persistence checks before publication. Build inputs record the resolved
source commit and base image digest for each candidate.

The remaining low-severity finding is deepmerge 4.3.1 at
`node_modules/deepmerge`, reached through puppeteer-extra's launch-option merge
and the user-preferences plugin's preference merge. There is no patched deepmerge
release for <https://github.com/advisories/GHSA-gcqx-w48m-w2h4>; npm's suggested
remediation downgrades puppeteer-extra or stealth across a major version.
At reviewed application commit `31ea00dd10ca624014cc910b2b19d3468222fdc7`,
`src/daemon/engine.js` constructs launch options locally and both browser entry
points initialize stealth without caller-supplied preference objects. This does
not establish safety for arbitrary plugin preferences or future source changes.
Recheck the finding by 2026-12-15 or when the source ref/plugin configuration changes.
The production audit threshold remains unchanged.

LinuxServer's Nginx fallback is pinned in `configs/components.json`. Nginx
1.30.4 fixes CVE-2026-42533 and CVE-2026-60005; Debian's older ABI-specific
fancyindex module cannot be reused with it. The build compiles fancyindex 0.6.0
from its immutable source against the same Nginx release using `--with-compat`.
Both source archives are checksum-verified, and both BSD-2-Clause license texts
are retained under `/usr/share/doc/nginx-fancyindex`. Desktop and `/files/`
checks exercise the resulting Nginx configuration before publication.

- <https://nginx.org/en/security_advisories.html>
- <https://nginx.org/en/docs/configure.html>
- <https://github.com/aperezdc/ngx-fancyindex/tree/70311f239ec1e88ff79c669d126d08532ddb8554>

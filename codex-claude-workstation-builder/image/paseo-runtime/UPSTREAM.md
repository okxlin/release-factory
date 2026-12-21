# Paseo upstream source

This image redistributes the unmodified Paseo npm runtime pinned below.

- npm package: `@getpaseo/cli@0.3.1`
- npm package page: <https://www.npmjs.com/package/@getpaseo/cli/v/0.3.1>
- upstream repository: <https://github.com/getpaseo/paseo>
- upstream tag: `v0.3.1`
- tag commit: `bfec7ac3adc5e8835e873ee75c7b325af6c7a8c3`
- exact source: <https://github.com/getpaseo/paseo/tree/bfec7ac3adc5e8835e873ee75c7b325af6c7a8c3>
- license: AGPL-3.0-or-later
- bundled license SHA-256: `2d29a730f15470509f7a36e63a024c2f121958471474dfcd6b272c99586fc337`

The dependency graph is captured in `package-lock.json`. The image installs it with npm lifecycle scripts disabled and verifies registry signatures during the build.

Security overrides pin Zod to 4.6.7 and keep body-parser aligned with its
consumer: Paseo's Express 4 uses 1.20.9, while the MCP SDK's Express 5 uses
2.4.0. fast-uri 3.1.9 fixes URI normalization and scheme/host-confusion advisories.
The 2026-11-14 lock refresh updates compatible Hono, node-server, fast-copy,
ip-address, Express and qs dependencies. The high-severity audit gate
still applies to the complete installed production graph.

The 2026-12-09 security refresh pins cross-spawn to 7.1.2 and ws to 8.23.1
(both MIT), preserving the SDK's cross-spawn 7 API and Paseo's ws 8 API.
The complete installed graph passes the high-severity audit gate with
280 verified registry signatures; the node-pty, Parcel watcher and sherpa-onnx
native imports and the Paseo 0.3.1 CLI version also pass on Linux amd64.
These pins fix the cross-spawn Windows command/argument injection advisories
and the ws automatic-pong memory exhaustion advisory:

- <https://registry.npmjs.org/cross-spawn/7.1.2>
- <https://github.com/advisories/GHSA-ghv9-86vm-4v8m>
- <https://github.com/advisories/GHSA-m6qr-m48x-3xhh>
- <https://github.com/advisories/GHSA-w3gc-668g-rf8f>
- <https://registry.npmjs.org/ws/8.23.1>
- <https://github.com/advisories/GHSA-37g9-w4hg-h9qr>

The 2026-12-16 refresh updates ws to 8.23.2 (MIT) for the additional denial
of service fixes. Its Node requirement, CommonJS/ESM exports and dependency
graph remain unchanged, and the exact npm-generated lock records its integrity.

Paseo remains at 0.3.1 for this maintenance. The 2026-12-21 review of the
official latest release,
[0.22.1](https://github.com/getpaseo/paseo/releases/tag/v0.22.1), confirms it still removes the
daemon-start deployment options used by this image, including `--foreground`,
`--listen`, `--no-relay`, `--web-ui` and `--hostnames`. Its CLI reports
`REMOVED_LAUNCH_OPTION` and directs foreground deployments to `daemon run`
with environment/configuration overrides. Updating the daemon requires a
separate migration of the supervised startup, authentication and health contract.
The reviewed source is commit `81466668f3492d29ab4586eb1f91632fa9b889f5`.
The npm CLI artifact was verified against its registry integrity before review
(SHA-256 `314d41e7fe98d97c8a8855b5176dd85222cb8b4d5b1bd32ef02b8895fe7daa36`).
This release also changes the upstream license to Apache-2.0; the image keeps
the license matching its distributed 0.3.1 runtime.
The current locked production graph passes the high-severity audit gate with
zero high or critical findings; the existing three low and three moderate
dependency findings remain recorded below.

The 2026-12-21 compatible refresh updates ws to
[8.23.4](https://registry.npmjs.org/ws/8.23.4) (MIT) without changing the ws 8
API or its Node requirement. All 280 installed packages have verified registry
signatures, and the node-pty, Parcel watcher and sherpa-onnx native imports,
Paseo 0.3.1 CLI version and authentication/deployment contract checks pass.
The high-severity audit threshold and all native image smoke gates remain.

The remaining UUID buffer-boundary advisory
<https://github.com/advisories/GHSA-w5hq-g745-h8pq> affects v3/v5/v6 calls with an
output buffer. The locked package is `node_modules/uuid` (9.0.1); the first fixed
release is 11.1.1, outside Paseo's declared `^9.0.1` range. The integrity-verified
Paseo 0.3.1 server imports only UUID v4 and
calls it without a buffer. The AI SDK provider-utils resource-consumption advisory
<https://github.com/advisories/GHSA-866g-f22w-33x8> remains at
`node_modules/@ai-sdk/provider-utils` (3.0.12) in the pinned production dependency graph.
The first fixed provider-utils release is 3.0.28; AI SDK 5.0.78 and its gateway
pin 3.0.12 exactly, so npm has no automatic fix in the declared graph. The
distributed server JavaScript has no AI SDK import.
These observations cover the reviewed server artifact, not its precompiled web
bundle or future source changes. Recheck both findings by 2026-12-23 or at the
next Paseo update, and retain the audit gate.

- <https://registry.npmjs.org/fast-uri/3.1.9>
- <https://registry.npmjs.org/zod/4.6.7>

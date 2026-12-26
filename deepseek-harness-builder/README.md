# DeepSeek Harness image builder

**English** | [简体中文](README.zh-CN.md)

This builder packages [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) with a custom [Caddy](https://github.com/caddyserver/caddy) build, [caddy-security](https://github.com/greenpau/caddy-security), and [caddy-ratelimit](https://github.com/mholt/caddy-ratelimit). It provides a browser login form and origin-side brute-force protection in front of DSH while keeping the application itself bound to container loopback.

One Dockerfile produces two independently tested variants under one image repository:

| Floating tag | Fixed tag pattern | Docker target | Intended use |
| --- | --- | --- | --- |
| `latest` | `<DSH_VERSION>` | `runtime` | Lightweight 1Panel service with essential shell and repository tools. This remains the default final target. |
| `workstation` | `<DSH_VERSION>-workstation` | `workstation` | Full interactive development environment with compiler and language toolchains. |

Both workflows publish the same tags to `ghcr.io/okxlin/deepseek-harness` and to `docker.io/$DOCKERHUB_USERNAME/deepseek-harness`. Configure `DOCKERHUB_USERNAME` as a GitHub Actions repository variable or secret and configure `DOCKERHUB_TOKEN` as a repository secret. The Docker Hub token is used only for registry authentication and verified-image publication; it is never passed to the image build.

Manual release runs with an empty version select the highest non-draft `dsh-v*` source release from DeepSeek Harness GitHub Releases, verify its tag, commit, and source-archive SHA-256, then publish matching `<DSH_VERSION>` and `<DSH_VERSION>-workstation` tags. This supports upstream releases that are available from GitHub before they are published to npm. An explicit `dsh-v*` selects that source release. An input matching the checked-in source version uses the source build; other versions or dist-tags resolve through npm, and a resolved version matching the source pin also uses the source build. `image/dsh-source.json` remains the reproducible local/PR baseline, while future source releases no longer require a Dockerfile edit. Manual workflow runs can also override the published image tag. Use a floating tag for an AppStore `latest` channel and the matching version tag for a numbered AppStore version.

The committed source baseline is [0.4.0-alpha.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-alpha.1). This baseline includes the PTC package name `ptc-runtime` and workflow executor `workflow-ptc`; custom profiles using the old names need updating. DeepSeek now defaults to the Messages protocol. A manually configured old official API root should be removed or changed to `https://api.deepseek.com/anthropic`; custom provider URLs remain unchanged.

Build versions, base-image digests, and source/tool checksums live in [`image/components.lock.json`](image/components.lock.json). Python packages have a hash-locked [`image/python-requirements.lock`](image/python-requirements.lock); the legacy npm path retains its own [package manifest](image/package.json) and [pnpm lock](image/pnpm-lock.yaml). [`image/dsh-source.json`](image/dsh-source.json) pins the source release to a commit archive and checksum. Local builds and CI use `scripts/component-inputs.py` to resolve the same build arguments; ordinary component updates do not require editing Dockerfile instructions. Source builds currently install locally packed runtime tarballs with npm, and the dependency audit checks that installed tree.

Workstation npm independently pins tar 8.2.1 to address its bundled tar advisories. A source-hash check guards the npm 11 consumer migration to the [tar 8 API](https://github.com/isaacs/node-tar/tree/v8.2.1#migration-from-version-7); unknown npm sources or tar versions require review. The component check reports their newer releases, while automatic refresh preserves these two pins until that review is complete. Build and workstation smoke tests exercise pack, install, offline cache, diff, stage download, node-gyp, file permissions, and input/checksum completion before accepting the bundle.

Caddy is compiled from its checksum-locked source release. Its [official builder image](https://github.com/docker-library/official-images/blob/master/library/caddy) uses the same major/minor release line with a pinned digest, so a new source patch release can build before its versioned Docker image is published. The build still verifies the resulting Caddy version.

Pytest updates also regenerate the Python requirements lock using PyPI wheels on Linux with Python 3.12. The resolver preserves existing transitive pins and verifies their compatibility before writing the component pins and wheel hashes together.

Pull requests that affect DeepSeek Harness build inputs run a read-only component-pin contract check. It rejects floating base-image tags, malformed checksums, missing lock inputs, and source URLs that no longer match their versions. A separate PR workflow builds both variants on native `ubuntu-24.04` (amd64) and `ubuntu-24.04-arm` runners. Both architectures run the production dependency audit, full authentication and passthrough smoke, Caddy gate, and Trivy policy. Workstation also runs its compiler and host-kernel sandbox probes on both architectures. PR jobs do not receive registry credentials.

Release workflows resolve the selected source/npm release once, then use the same [verification action](../.github/actions/verify-deepseek-harness/action.yml). Successful jobs export their tested image with an archive checksum and a receipt containing its config ID, architecture, variant, DSH version, workflow revision, and run ID. The [publication job](../.github/workflows/release-deepseek-harness.yml) checks every archive and loaded image before pushing; it assembles multi-platform tags from the verified registry digests without rebuilding. Both registries must succeed. Version tags are verified in both registries before floating tags are updated; registry writes are not atomic across registries. Release jobs queue instead of cancelling an ongoing publication.

Build caches are scoped by variant and architecture and retain intermediate stages (`mode=max`). Component updates and PR verification refresh the `runtime-base` and, for Workstation, `workstation` APT stages. Manual releases expose `refresh_system_packages` (default: true); local builds provide `--refresh-system-packages`. Source compilation caches remain reusable. Image transfer artifacts expire after one day and raw Trivy reports after seven days. Docker save/load preserves the tested config and layers but does not retain BuildKit provenance attestations; the receipt is workflow evidence, not a signed provenance attestation.

A read-only check runs daily at 15:00 UTC (23:00 China Standard Time), comparing fixed component versions with authoritative GitHub, Go module proxy, Go, Node.js, npm, PyPI, and Python release sources. Daily and manual checks report candidates without triggering builds. [Update DeepSeek Harness Components](../.github/workflows/update-deepseek-harness-components.yml) runs independently every Friday at 15:00 UTC (23:00 China Standard Time), or on manual dispatch. It resolves the current candidates, refreshes archive checksums and both-architecture base-image digests, and maintains one `automation/deepseek-harness-components` PR. Unchanged pins skip new candidate builds. Unchanged versions are never downgraded; rebuilt base images are detected even when their version tag is unchanged. Node.js 24, Python 3.12 and npm 11 retain the release lines in the existing policy. A changed pinned license digest stops the update for review.

The update workflow directly runs the existing runtime and workstation build, dependency audit, authentication/passthrough smoke, sandbox and vulnerability checks on native amd64 and arm64 runners. It records a check on the exact candidate commit, squash-merges only after both runners succeed and main/head remain unchanged, then explicitly dispatches both existing release workflows. This avoids depending on automatically triggered PR workflows, which [may require approval for `GITHUB_TOKEN`-created PRs](https://docs.github.com/en/actions/how-tos/writing-workflows/choosing-when-your-workflow-runs/triggering-a-workflow). Publication still uses the tested-image release path; verification creates no registry tags. Failed candidates remain open, and the next update run refreshes the same PR without force-pushing. Human commits or changes outside the two JSON pin files and Python requirements lock stop automatic replacement/merge. The repository must allow GitHub Actions to create PRs; no additional personal access token is required.

Run the update workflow manually with `dry_run: true` to preview candidates without GitHub writes. For urgent security updates, run it with `dry_run: false` to use the same verification and release gates immediately. Source, license, checksum, platform or build failures are reported without weakening existing checks. The daily check's optional `fail_on_updates` mode only changes that check's exit status. The two image release workflows have no independent schedules, avoiding duplicate weekly rebuilds. APT packages refresh during releases; for an urgent APT-only fix with unchanged component pins, manually run both image workflows with `refresh_system_packages: true` and set `dsh_version` to the bare `version` from `image/dsh-source.json` (without the `dsh-v` prefix). This retains the pinned source commit; leaving the version empty would resolve the latest upstream source.

Both release dispatches receive the verified source version explicitly. If an API interruption occurs after merging, rerunning the failed job or the next weekly/manual update run reconciles correlated release runs and resumes missing dispatches, including when no new component version exists. Recovery requires the current pin files to match the merged PR; superseded pins are not republished. Actual release build or registry failures remain visible in the release workflows and retain their existing publication gates.

The source runtime updates MCP client 2.x releases before 2.4.0 to [2.4.0](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/v2.4.0) and pins sharp 0.35.5, which supplies fixed librsvg 2.63.2. Native CI checks the installed MCP client's issuer binding in CJS and ESM, schema preservation and normal tool calls, then verifies librsvg's version and SVG-to-PNG decoding. Existing OAuth credentials without an issuer binding still need the migration described in the [MCP advisory](https://github.com/advisories/GHSA-6qxp-vccf-f47h); upgrading the dependency does not rewrite persistent credentials. The [sharp advisory](https://github.com/advisories/GHSA-wq5f-xc86-pv6w) documents the native library fix.

The CUA adapter's MCP server 2.x releases before 2.4.0 are also overridden to 2.4.0, addressing [connection reuse](https://github.com/advisories/GHSA-jm63-cq47-j5jp), [tool input limits](https://github.com/advisories/GHSA-46jr-4wx8-v453), and [resource binding](https://github.com/advisories/GHSA-rvq5-wwqv-78pq). CUA uses stdio and creates a server for each connection. When the CLI declares this adapter, native CI checks the installed server's CJS/ESM stdio handshake, tool discovery, connection isolation, and rejection of a second connection on one server, then loads the compiled CUA profile with `--help`. Earlier source releases without this adapter skip these checks; a missing declared adapter fails verification. MCP 2.4.0 packages retain their complete transitional MIT/Apache-2.0 LICENSE files.

Source runtime installs also override affected undici 8.x releases to [8.12.3](https://github.com/nodejs/undici/releases/tag/v8.12.3) and Zod 4.x releases to [4.6.7](https://github.com/colinhacks/zod/releases/tag/v4.6.7), preserving their major APIs. Native source CI checks normal CJS/ESM schemas, bounded collection rejection before element validation, shared HTTP dispatchers, and response integrity with lowercase, uppercase and mixed-case digest algorithms.

Go is aligned with the official stable version endpoint at <https://go.dev/VERSION?m=text>. Its Docker Official Image index is digest-pinned for reproducible `amd64` and `arm64` selection. actionlint is rebuilt with that pinned Go toolchain from a checksum-pinned official source archive; the other standalone workstation tools are downloaded from their official GitHub releases with architecture-specific SHA-256 checksums.

The three workstation Docker client binaries are rebuilt from checksum-pinned official sources with the pinned Go release. Build and smoke checks inspect each binary's Go package manifest and reject daemon code; the legacy Docker module may contribute only `pkg/namesgenerator`. This avoids maintaining a local Buildx source fork for daemon-only scanner findings. Exact, expiring exceptions and their advisory evidence are recorded in [the image security policy](configs/trivy-policy.json).

The image is built and tested for `linux/amd64` and `linux/arm64`.

## Runtime layout

```text
browser
  -> HTTPS reverse proxy (1Panel/OpenResty)
  -> host loopback port, for example 127.0.0.1:56789
  -> Caddy + authentication rate limiting + caddy-security on container port 8080
  -> DeepSeek Harness on 127.0.0.1:3080 inside the container
```

Only Caddy listens on the container interface. The DSH port is not exposed to sibling containers or the host network. The lightweight image persists Caddy, authentication, JWT, and DSH state in `/data` and user work in `/workspace`. The workstation keeps authentication, Caddy, and DSH state in `/data`, keeps user-installed tools in one named HOME volume at `/home/node`, and uses a separate direct `/workspace` mount for projects. Neither workstation path is a symbolic link.

## Build

```bash
# Default/lightweight image. Builds the checked-in source release by default.
deepseek-harness-builder/scripts/build-local.sh \
  --target runtime \
  --tag deepseek-harness:local

# Full development workstation.
deepseek-harness-builder/scripts/build-local.sh \
  --target workstation \
  --tag deepseek-harness-workstation:local
```

The local helper uses the checked-in source release and all locked component arguments by default. Use `--version dsh-v<version>` to resolve another source release, or a published npm version/dist-tag for the legacy package path. It prepares source metadata, package-manager versions, and any npm lock changes in a temporary build context. Direct `docker build` calls must supply the arguments emitted by `scripts/component-inputs.py`; use `build-local.sh` to avoid maintaining a separate argument list.

To rebuild the same application version with refreshed system packages, add `--refresh-system-packages` to either local build command above. No Dockerfile edit is needed to invalidate those APT stages.

For the checked-in source release, Docker verifies the immutable GitHub archive, installs the upstream lockfile, builds the official client and Web UI, and packs the DSH and vendor workspaces. The runtime installer follows `@deepseek-ai/dsh` dependencies, optional dependencies, and required peers through the packed manifests, then installs only the selected local tarballs into a flat npm tree. Development dependencies and optional peers alone do not pull in extra plugins. Selected workspace packages keep their locally built bytes, including source patches, even before npm publication. External dependencies and platform-specific optional packages are resolved by npm. Install scripts stay disabled until the subprocess helper and reviewed native rebuilds are run explicitly: `koffi`/`node-pty` are rebuilt for every source release, while the legacy `fs-ext` path is used only when that dependency is present; releases providing `@deepseek-ai/node-addon-system` also undergo a real flock probe. The source path audits the actual npm tree with npm's production audit; the published-npm compatibility path continues to use the repository's frozen `pnpm-lock.yaml` and its pnpm audit fallback. Source-release external npm dependencies are not frozen by the upstream pnpm build lockfile.

### Optional Codex and Claude Code subagents

Both image variants include the default CLI runtime. DSH 0.1.5's Codex and Claude Code subagent plugins are optional Profile additions, so their large native runtimes are not preinstalled. The lightweight `dsh-hooks-codex` and `dsh-hooks-claude-code` packages remain because the CLI requires them. The Codex subagent uses `@openai/codex` (the CLI); the Claude Code subagent uses `@anthropic-ai/claude-agent-sdk` and its native payload.

Install either plugin into the container's `web` Profile as the application user, using the same version as the running DSH:

```bash
docker exec --user node <container> sh -c \
  'dsh plugin --profile web add --save-exact "@deepseek-ai/dsh-subagent-codex@$(dsh --version)"'

docker exec --user node <container> sh -c \
  'dsh plugin --profile web add --save-exact "@deepseek-ai/dsh-subagent-claude-code@$(dsh --version)"'
```

The image supplies pnpm for these commands. Profile packages live under `/data/dsh/profiles/web` and persist with `/data`. A source-only release needs its matching plugin packages published to npm before these registry commands can work; `dsh plugin` also accepts locally built plugin tarballs. Installation adds the Profile bundle; enable the corresponding Agent Preset tool row and configure the provider as described in the upstream [Codex](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.1.5-rc.2/packages/subagent/subagent-codex/README.md) and [Claude Code](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.1.5-rc.2/packages/subagent/subagent-claude-code/README.md) guides. Their default tool rows are disabled, and model credentials are still required for delegation.

The source path's final npm installation still resolves dependency ranges at build time; it is not a frozen production dependency closure across separate builds. Publishing the tested artifact prevents a second resolution during publication, but does not solve that cross-build limitation. The upstream build uses its own `packageManager` selection, which can differ from the pnpm version provided by the image.

The image build applies a narrowly scoped, source-shape-checked compatibility patch to the DSH browse directory picker so the web **Add workspace** dialog starts at `DSH_WORKSPACE` instead of the process `HOME`. If the upstream implementation changes, the build fails closed until the patch and smoke contract are reviewed. This does not change the workstation `HOME` value or its tool persistence path.

The custom Caddy build verifies the Caddy and go-authcrunch source archives, removes go-authcrunch's unused GPG public-key parser, and runs the upstream identity-package tests before linking. It applies the two-line Caddy upstream CEL compatibility fix to the pinned Caddy source, then raises the security-sensitive Go modules to their fixed releases. SSH public-key support remains available to caddy-security, while the generated `CADDY_GO_PACKAGES.txt` manifest must contain no `golang.org/x/crypto/openpgp` package. The rate-limit module and its license are pinned and verified during the same build.

Caddy overrides OpenTelemetry core/SDK/trace to 1.48.0, the [Logs SDK to 1.48.0](https://github.com/open-telemetry/opentelemetry-go/blob/v1.48.0/sdk/log/go.mod), and [go-smtp to 0.26.0](https://github.com/emersion/go-smtp/releases/tag/v0.26.0). These pins address [GO-2026-6974](https://pkg.go.dev/vuln/GO-2026-6974), [GO-2026-6975](https://pkg.go.dev/vuln/GO-2026-6975), and [GO-2026-7029](https://pkg.go.dev/vuln/GO-2026-7029). Build checks inspect the effective replacement versions in the compiled binary. Each candidate still requires native amd64/arm64 builds, authentication smoke, govulncheck, and Trivy evidence.

Both images include a checksum-pinned standalone pnpm bundle and remove Corepack, so the selected pnpm version cannot silently follow a package-manager channel. The lightweight runtime also removes npm and npx. The workstation replaces the older npm bundled with Node.js with a separately checksum-pinned npm 11 bundle, provides npm and npx for development compatibility, and verifies their versions during the image build and smoke tests.

## Development environments

The lightweight image adds these low-overhead basics to the existing Bash, Git, and curl runtime:

- OpenSSH client, jq, ripgrep, less, procps, file, and unzip
- standalone pnpm

It intentionally omits npm, Python, Go, Rust, GCC/G++, and Make.

The workstation image inherits the same DSH/authentication runtime and adds:

- Node.js, npm, npx, and pnpm
- Python 3.12.16 with pip, venv, pipx, pytest, and development headers
- Go
- Docker CLI, Compose, and Buildx (client tools only)
- GCC/G++, Clang, clang-format, GDB, CMake, Ninja, Autoconf/Automake, libtool, pkg-config, and common native-library headers
- actionlint, yq, uv/uvx, Ruff, ShellCheck, shfmt, yamllint, and pre-commit
- Git LFS, GitHub CLI, just, hyperfine, entr, fd, bat, fzf, tmux, Vim, SQLite, ncdu, and common network/debug/archive tools

It intentionally omits Rust and Cargo from the default workstation; projects that need them can install a project-specific toolchain under the persistent HOME volume. It also does not add code-server, Codex/Claude CLIs, proxy daemons, `sudo`, or a Docker daemon. Docker client tools are present, but no daemon socket is mounted by the image, so the default workstation has no host-container control path. User installs under `/home/node` persist in the workstation HOME volume, while projects persist through the direct `/workspace` mount.

## Run behind 1Panel/OpenResty

Copy `image/.env.example` to a private environment file and change at least `PUBLIC_URL` and `AUTH_PASSWORD`. Do not commit that file.

**Important for upgrades:** the persistence path has changed. Current images
store application state under `/data`, and `/data` must be a bind mount or named
volume. Mounting only the legacy
`/home/node/.local/share/deepseek-harness` path does not persist the new layout.
To prevent silent state loss, the entrypoint exits with a bilingual error when
`/data` is not mounted; recreate the container with a persistent `/data` mount.

```bash
sudo install -d -m 0750 /opt/deepseek-harness/data /opt/deepseek-harness/workspace

docker run -d \
  --name deepseek-harness \
  --restart unless-stopped \
  -p 127.0.0.1:56789:8080 \
  --env-file /opt/deepseek-harness/runtime.env \
  -v /opt/deepseek-harness/data:/data \
  -v /opt/deepseek-harness/workspace:/workspace \
  ghcr.io/okxlin/deepseek-harness:latest
```

The lightweight runtime is recommended with a host bind at `/data`. It keeps
authentication, Caddy, JWT, and DSH state in
`/opt/deepseek-harness/data`, where host backup and migration tools can access
it directly. The entrypoint normalizes the bind root and creates the required
subdirectories and files for the `node` user (UID/GID `1000:1000`); keep the
bind source a regular directory and preserve its ownership and permissions when
copying or restoring data.

The workstation uses the same ports and authentication variables. It persists application state through `/data`, HOME through one named volume, and mounts the project directory directly:

```bash
docker run -d \
  --name deepseek-harness-workstation \
  --restart unless-stopped \
  -p 127.0.0.1:56789:8080 \
  --env-file /opt/deepseek-harness/runtime.env \
  -v /opt/deepseek-harness/data:/data \
  -v dsh-home:/home/node \
  -v /opt/deepseek-harness/workspace:/workspace \
  ghcr.io/okxlin/deepseek-harness:workstation
```

The HOME volume contains user-installed pnpm, pipx, uv, Go, and other project-specific tools. Application state lives under `/data`. The image working directory and `DSH_WORKSPACE` both default to `/workspace`; the web **Add workspace** dialog also opens there, and its `Home` shortcut resolves to `/workspace`. `/home/node` is the user HOME and persistent tool volume, not the default project directory. The workspace bind is intended for project files and host-side backup or file access.

Docker CLI, Compose, and Buildx work against a remote `DOCKER_HOST` without additional mounts. To control the host Docker daemon, explicitly add:

```bash
-v /var/run/docker.sock:/var/run/docker.sock
```

The entrypoint maps the socket's numeric group to the unprivileged `node` user when possible. Mounting this socket grants tools and model-driven terminals effective control over the host Docker daemon; leave it disabled unless that authority is required.

Both Compose files apply the same opt-in Docker socket contract. Copy `image/.env.example` to `image/.env` and set at least `PUBLIC_URL` and `AUTH_PASSWORD` before starting either variant with Docker access disabled.

The checked-in Compose files use package-local binds for application state and
workspace data. The manual `docker run` example above uses the recommended
`/opt/deepseek-harness/data:/data` bind instead. If you deploy through Compose,
apply the same bind in a local Compose override or local copy; do not commit an
environment-specific host path to the repository:

```bash
docker compose -f deepseek-harness-builder/compose.yml up -d
```

The workstation persists application state under `./data/data`, HOME in the named `dsh-home` volume, and binds the project directory to `./data/workspace`:

```bash
docker compose -f deepseek-harness-builder/compose.workstation.yml up -d
```

The shared socket mount is:

```yaml
volumes:
  - ${DOCKER_SOCK_SRC:-/dev/null}:/var/run/docker.sock
```

An unset or empty field mounts `/dev/null`, which is not a Unix socket and therefore leaves daemon access disabled. Enable the high-risk host-control path only for a deployment that needs it:

```bash
DOCKER_SOCK_SRC=/var/run/docker.sock \
  docker compose -f deepseek-harness-builder/compose.yml up -d
```

Either variant accepts the same `DOCKER_SOCK_SRC`; substitute `compose.workstation.yml` for the workstation.

Both Compose files publish container port `8080` as `127.0.0.1:56789` by default. The 1Panel package exposes the same opt-in socket contract through `DOCKER_SOCK_PATH`, with `/dev/null` as the disabled default and `/var/run/docker.sock` as the explicit high-risk choice.

Create an HTTPS website in 1Panel and proxy it to `http://127.0.0.1:56789`. Keep the container port bound to host loopback; do not publish it as `0.0.0.0:56789`.

The proxy must preserve the public authority and scheme and must allow WebSocket upgrades:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

location / {
    proxy_pass http://127.0.0.1:56789;
    proxy_http_version 1.1;

    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
}
```

1Panel's normal reverse-proxy template can already provide most of these directives; verify WebSocket support and the three Host/scheme headers instead of creating duplicate locations. If a CDN terminates TLS before OpenResty, make sure `X-Forwarded-Proto` still represents the browser-facing HTTPS scheme. A wrong value causes login redirects and cookie handling to use the wrong scheme.

Set `PUBLIC_URL` to the exact browser origin, for example:

```dotenv
PUBLIC_URL=https://dsh.example.com
AUTH_COOKIE_INSECURE=false
CADDY_TRUSTED_PROXIES=private_ranges
```

Subpath deployments such as `https://example.com/dsh` are intentionally rejected. Use a dedicated domain or subdomain.

The image limits username-stage POSTs to 10 per minute and password-stage POSTs to 10 per 10 minutes for each resolved client IP. Rejected requests return HTTP 429 with `Retry-After`. Keep a matching limit in the 1Panel WAF or outer OpenResty layer as defense in depth.

These budgets are image defaults defined in [`image/Caddyfile`](image/Caddyfile); they are intentionally not read from the runtime environment. Changing them requires editing that file, rebuilding the image, and rerunning the smoke tests. `CADDY_TRUSTED_PROXIES` is independently configurable at runtime.

`CADDY_TRUSTED_PROXIES` defines the proxy hops Caddy may trust while parsing `X-Forwarded-For`. Caddy uses strict right-to-left parsing, as recommended for append-style proxy chains. The default `private_ranges` matches the documented loopback/private reverse-proxy deployment; set it to `none` if clients connect directly to Caddy. If Cloudflare or another CDN sits before OpenResty, either normalize the real client IP in that outer proxy or add every trusted CDN and immediate-proxy CIDR to this value. The entrypoint rejects unrestricted `/0` ranges because they would let arbitrary peers spoof the rate-limit key. See Caddy's [`trusted_proxies`](https://caddyserver.com/docs/caddyfile/options#trusted-proxies) and [`trusted_proxies_strict`](https://caddyserver.com/docs/caddyfile/options#trusted-proxies-strict) documentation.

`/healthz` is intentionally unauthenticated and returns only `ok`, so 1Panel and Docker can probe readiness without a session.

## Configuration reference

### Compose variables

Set these in the shell or a `.env` file next to the Compose file to customize a deployment without editing it.

| Variable | Default (lightweight / workstation) | Description |
| --- | --- | --- |
| `DSH_IMAGE` | `ghcr.io/okxlin/deepseek-harness:latest` / `:workstation` | Override the image tag, for example a pinned date or version tag. |
| `CONTAINER_NAME` | `deepseek-harness` / `deepseek-harness-workstation` | Container name. |
| `RUNTIME_ENV_FILE` | `./image/.env` | Path to the runtime environment file; copy `image/.env.example` here and edit it. |
| `BIND_ADDRESS` | `127.0.0.1` | Host interface to publish the HTTP port on. Keep loopback behind 1Panel/OpenResty. |
| `HOST_PORT` | `56789` | Host port mapped to container port `8080`. |
| `DOCKER_SOCK_SRC` | `/dev/null` | Docker socket source. `/dev/null` or empty disables daemon access; `/var/run/docker.sock` enables it. |
| `HOME_VOLUME_NAME` | `dsh-home` | Name of the Compose persistent HOME volume used by the workstation. |

### Runtime environment variables

Copy `image/.env.example` to `RUNTIME_ENV_FILE` (default `image/.env`) and set at least `PUBLIC_URL` and `AUTH_PASSWORD`. Set exactly one of `AUTH_PASSWORD`, `AUTH_PASSWORD_FILE`, or `AUTH_PASSWORD_HASH`.

| Variable | Default | Description |
| --- | --- | --- |
| `PUBLIC_URL` | *(required)* | Browser origin, e.g. `https://dsh.example.com`. Subpaths are rejected. |
| `AUTH_MODE` | `caddy-security` | Login layer; `none` disables it, `dsh` is reserved and fails closed. |
| `AUTH_USERNAME` | `admin` | Single DSH user. |
| `AUTH_PASSWORD` | *(required)* | Plaintext password, at least 12 characters. |
| `AUTH_PASSWORD_FILE` | *(unset)* | Path to a readable secret file, e.g. a Docker secret. |
| `AUTH_PASSWORD_HASH` | *(unset)* | `bcrypt:<cost>:<hash>` with cost `12-31`. |
| `AUTH_TOKEN_LIFETIME` | `3600` | Access token and cookie lifetime, `300`-`2592000` seconds. |
| `CADDY_TRUSTED_PROXIES` | `private_ranges` | Space-separated trusted proxy CIDRs, `private_ranges`, or `none` for direct client connections. |
| `AUTH_COOKIE_INSECURE` | `false` | `true` only for isolated HTTP tests; drops `Secure` and `HttpOnly`. |
| `DSH_TRUSTED_HOSTS` | *(empty)* | Comma-separated additional DSH Host authorities. |
| `PORT` | `8080` | Container port Caddy listens on; publish via loopback. |
| `DSH_INTERNAL_PORT` | `3080` | DSH loopback port inside the container. |
| `GOMEMLIMIT` | `128MiB` | Caddy Go runtime soft memory limit; does not cap DSH workload memory. |
| `GOMAXPROCS` | `2` | Caddy Go runtime CPU limit. |
| `DSH_TELEMETRY_DISABLED` | `1` | Disables OTel telemetry and the 0.1.6 session-log/package-inventory request contributors. Any non-empty value opts out; an empty value restores upstream defaults. |

## Access by IP address

An IP authority is accepted by `PUBLIC_URL`; the smoke suite verifies the HTTPS proxy contract with an IPv4 address and port. The transport still determines whether that deployment is safe:

- An HTTPS IP origin works when an outer proxy or another TLS endpoint presents a certificate valid for that IP and `PUBLIC_URL` uses the same origin.
- A plain HTTP IP origin requires `AUTH_COOKIE_INSECURE=true`. This has no transport confidentiality and, with the current caddy-security behavior, removes both `Secure` and `HttpOnly` from its cookies. Restrict it to an isolated test network.
- Caddy's `tls internal` can create a private certificate for an IP, but every browser must first trust the container's private CA; otherwise users receive a certificate warning. Caddy documents this local-CA behavior at <https://caddyserver.com/docs/automatic-https#local-https>.

Let's Encrypt made public IPv4/IPv6 certificates generally available in 2026, but they are 160-hour certificates and require the ACME `shortlived` profile: <https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability/>. The pinned Caddy release supports that profile, but successful issuance still requires public `http-01` or `tls-alpn-01` validation on the IP. This image does not enable direct ACME in its default mode because 1Panel/OpenResty already owns ports 80/443 and public TLS. A future direct-TLS mode should be a separate explicit deployment profile, not an automatic fallback.

## Authentication

The default `AUTH_MODE=caddy-security` creates one DSH user from `AUTH_USERNAME` and one of these mutually exclusive credential inputs:

- `AUTH_PASSWORD`: plaintext supplied by the deployment secret mechanism; at least 12 characters.
- `AUTH_PASSWORD_FILE`: readable file such as a Docker secret.
- `AUTH_PASSWORD_HASH`: exact `bcrypt:<cost>:<hash>` value with matching cost `12-31`.

Generate an accepted hash without installing Caddy on the host:

```bash
password_hash="$({ printf '%s\n' 'replace-this-password'; } | \
  docker run --rm -i --entrypoint caddy \
  ghcr.io/okxlin/deepseek-harness:latest \
  hash-password --algorithm bcrypt --bcrypt-cost 12)"
docker run ... -e "AUTH_PASSWORD_HASH=bcrypt:12:${password_hash}" ...
```

Avoid placing a bcrypt hash directly in a Compose `.env` file unless its dollar signs are escaped according to the Compose version in use. A secret file is less error-prone.

The login form marks the fields with `autocomplete="username"` and `autocomplete="current-password"`, so browser password managers can fill them. Access cookies use `Secure`, `HttpOnly`, and `SameSite=Strict` for normal HTTPS deployments.

After login, Caddy enables the browser settings UI and presents only the settings, credential, and model-discovery RPCs to DSH through its loopback trust boundary. It rejects mismatched browser origins before that normalization. Other APIs retain the public Host and Origin, so native path opening, the Host settings-document opener, and similar loopback-only operations remain unavailable to a remote browser. This compatibility layer is built into the image; upgrading does not require a Compose change.

`AUTH_TOKEN_LIFETIME` accepts `300` through `2592000` seconds (five minutes through 30 days). It controls both the signed access-token lifetime and the browser Cookie lifetime. In the pinned caddy-security implementation, the refresh Cookie does not automatically issue a replacement access token, so expiry requires the user to sign in again. Keep the default one-hour lifetime for short-lived sessions, or select a longer bounded lifetime for a personal workstation.

`AUTH_COOKIE_INSECURE=true` is only for explicitly trusted, isolated HTTP testing. With the current caddy-security behavior it removes both `Secure` and `HttpOnly`, not only `Secure`.

caddy-security also creates an internal `webadmin` record with a random password when the local identity database is initialized. The DSH authorization policy allows only `authp/user`; that internal admin role cannot access DSH.

Current Caddy and caddy-security dependencies are evaluated by the repository [security scan policy](../SECURITY_SCAN.md) and CI vulnerability gates. Consult the latest workflow run for advisory-specific results instead of relying on a static README snapshot.

Other modes:

- `AUTH_MODE=none` disables the login layer and should be used only behind another reviewed authentication boundary. Caddy normalizes the same limited settings, credential, and model-discovery RPC set so the Web UI can manage them; anyone able to reach Caddy can therefore reach those APIs. Other loopback-only operations remain blocked. Keep `PORT` private and enforce authentication before traffic reaches the container.
- `AUTH_MODE=dsh` is reserved for a future DSH native-password release and currently fails closed. This prevents two authentication systems from silently stacking when native auth is added later.

The generated JWT signing key is stored at `/data/auth/jwt-secret` in both images. Persist the corresponding bind path or volume; otherwise existing sessions are invalidated whenever the container is replaced.

## Backup and restore

The recommended lightweight deployment stores its state in the host bind
`/opt/deepseek-harness/data`, while the workstation stores application state in
the same bind and user-installed tools in the named `dsh-home` volume. These
paths are outside a 1Panel application's installation directory, so a normal
1Panel application backup does not include them. Stop the container before
creating a consistent archive, and back up the `/opt/deepseek-harness/workspace`
bind through 1Panel or the host filesystem separately.

The checked-in Compose files use the same layout with package-local
`./data/data`, `./data/workspace`, and `dsh-home` paths. Copy those directories
directly if you run the repository Compose files locally.

### Lightweight

The recommended host bind holds Caddy, authentication, JWT, and DSH state. Back
it up while the container is stopped:

```bash
docker stop deepseek-harness

sudo tar -C /opt/deepseek-harness/data \
  -czf /opt/deepseek-harness/deepseek-harness-data.tar.gz .

docker start deepseek-harness
```

Restore only into a stopped container, preferably into an empty data directory,
and preserve the existing `node` ownership and file modes:

```bash
docker stop deepseek-harness

sudo tar -C /opt/deepseek-harness/data \
  -xzf /opt/deepseek-harness/deepseek-harness-data.tar.gz

docker start deepseek-harness
```

### Workstation

```bash
docker stop deepseek-harness-workstation

docker run --rm --entrypoint tar \
  -v dsh-home:/source:ro \
  -v "$PWD":/backup \
  ghcr.io/okxlin/deepseek-harness:workstation \
  -C /source -czf /backup/dsh-home.tar.gz .

docker start deepseek-harness-workstation
```

Restore only into a stopped workstation and preferably into an empty HOME volume:

```bash
docker run --rm --entrypoint tar \
  -v dsh-home:/target \
  -v "$PWD":/backup:ro \
  ghcr.io/okxlin/deepseek-harness:workstation \
  -C /target -xzf /backup/dsh-home.tar.gz
```

Removing the container or running ordinary `docker compose down` preserves a
named volume. `docker compose down --volumes`, `docker volume rm`, and
`docker volume prune` can remove a named volume. A bind-mounted
`/opt/deepseek-harness/data` is not a Docker volume and remains after these
commands; remove or replace that host directory separately only when its data
is no longer needed.

## Resource use

The source release's authenticated amd64 smoke tests currently settle below about `540 MiB` and around `20-22` PIDs after startup warm-up; recent `0.1.5-rc.1` runs reached `409.1 MiB` in PR verification and `537.1 MiB` in the release workflow. The workstation toolchains are dormant, so they do not materially raise idle memory, but they do raise disk use. Debian and upstream rebuilds can move those figures.

The CI ceiling is `768 MiB` and `64` PIDs for the source-release idle flow. The smoke test waits for three consecutive samples after initialization before applying that ceiling. This is not a workload limit: terminals, repositories, language servers, compilers, and model tools can require substantially more memory.

`GOMEMLIMIT=128MiB` and `GOMAXPROCS=2` constrain Caddy's Go runtime only. If 1Panel requires a container memory limit, start at `768 MiB` for the lightweight image and at least `1 GiB` for the workstation, then adjust from observed workloads rather than treating the Caddy limit as the whole-container budget.

## Verification

Run the full amd64 contract:

```bash
deepseek-harness-builder/scripts/smoke-test.sh \
  --image deepseek-harness:local \
  --profile full \
  --variant runtime
```

The test uses a temporary host bind for `/data` and named test volumes for HOME and workspace. Both variants mount the test workspace directly at `/workspace`; the workstation also mounts HOME directly at `/home/node`. It simulates the 1Panel/OpenResty headers and checks login redirects, browser autofill attributes, wrong-password rejection, protected cookies, forged identity headers, authenticated settings access, cross-origin rejection, continued denial of unrelated loopback-only APIs, both DSH WebSockets, logout, loopback binding, secret isolation, persistent JWT state, container-recreation persistence, the `/workspace` directory-picker default, resource use, fail-closed configuration errors, the Node.js package-manager contract, and the selected image variant.

For deployments that place authentication in an outer reverse proxy, also run the passthrough contract:

```bash
deepseek-harness-builder/scripts/passthrough-smoke-test.sh \
  --image deepseek-harness:local \
  --public-url https://dsh.example.test
```

It starts the image with `AUTH_MODE=none` and sends browser-origin `Host` and `Origin` headers through Caddy, then verifies that the settings and credentials APIs reach DSH successfully and that a mismatched browser `Origin` is rejected before Caddy normalizes the upstream request. This test does not provide authentication; the outer proxy must enforce it before requests reach the container.

Run the lightweight Compose contract:

```bash
deepseek-harness-builder/scripts/check-compose.sh
```

It proves that the package-local state bind is mounted at `/data`, the package-local workspace is mounted at `/workspace`, the default socket source is `/dev/null`, the enabled source is `/var/run/docker.sock`, and the HTTP port remains loopback-bound.

Run both workstation contracts:

```bash
deepseek-harness-builder/scripts/check-workstation-compose.sh

deepseek-harness-builder/scripts/smoke-test.sh \
  --image deepseek-harness-workstation:local \
  --profile full \
  --variant workstation

deepseek-harness-builder/scripts/workstation-smoke-test.sh \
  --image deepseek-harness-workstation:local
```

The Compose contract check parses both socket-switch states and proves that the package-local state bind is mounted directly at `/data`, that one named volume is mounted directly at `/home/node`, that the package-local workspace is mounted directly at `/workspace`, the default socket source is `/dev/null`, the enabled source is `/var/run/docker.sock`, and the HTTP port remains loopback-bound. The workstation-specific image test compiles and runs C, C++, and Go probes, creates a Python virtual environment, verifies the checksum-pinned actionlint, yq, uv/uvx, and Ruff tools, checks normal and login-shell PATH behavior, verifies the CLI set, confirms Rust and Cargo remain absent, confirms all Docker client binaries use the pinned Go toolchain and their package manifests exclude daemon code, confirms Docker has no daemon access by default, characterizes optional socket-group mapping with an isolated Unix socket, verifies that the image declares only `/home/node`, and confirms that HOME, application state, and workspace are real writable directories rather than symbolic links. It also runs the installed DSH sandbox executor under `no-new-privileges`: `workspace-write` must permit a project write and deny a writable path outside the workspace, while an explicit `danger-full-access` retry must permit that outside write without adding container privileges.

Run the Caddy vulnerability gate after building the image:

```bash
deepseek-harness-builder/scripts/check-caddy-vulnerabilities.sh \
  --image deepseek-harness:local
```

Caddy's production binary is stripped. Go documents that binary scans without extractable symbols can fall back to all vulnerabilities in a required module: <https://pkg.go.dev/golang.org/x/vuln/cmd/govulncheck#hdr-Limitations>. The gate therefore accepts `GO-2026-5932` only when it is the sole finding, symbols are unavailable, and the build-produced package manifest proves that no OpenPGP package is linked. Any additional finding fails the gate.

Both architectures use native runners to verify `node-pty`, Caddy modules, authentication, architecture, and the loopback boundary before publication. Workstation runs its compiler and DSH sandbox enforcement probes on amd64 and arm64; CI does not pass `--skip-sandbox-probe`.

## Upgrade behavior

Image scanning uses the explicit Runtime and Workstation profiles in
[`configs/trivy-policy.json`](configs/trivy-policy.json). Both protect DSH and
Caddy HIGH/CRITICAL findings even when no fix is available. Runtime also blocks
other fixable HIGH findings; Workstation reports ordinary toolchain HIGH
findings and blocks fixable CRITICAL findings. Any reviewed exception must name
the exact vulnerability, package version, file path, and profile, with evidence
and an expiry date. See [the security policy](../SECURITY_SCAN.md) for details.

The `/data` mount is required for both image variants. When upgrading an older
workstation deployment, keep its legacy `/home/node` volume or direct
`/home/node/.local/share/deepseek-harness` mount attached for the first start and
add the new `/data` mount. If the new authentication state is empty, the
entrypoint copies the legacy workstation application state into `/data`. After
verifying the migrated data, subsequent containers still require `/data`; the
legacy path alone is not a replacement for it.

Caddy and caddy-security are compiled together and pinned. Updating Caddy alone is not assumed safe. The weekly component workflow selects and pins the highest non-draft GitHub source release, verifies its tag, commit, and archive checksum, and validates it before merging. It then passes the verified version to the release workflows, which publish the `runtime` target as `latest` plus `<DSH_VERSION>` and the `workstation` target as `workstation` plus `<DSH_VERSION>-workstation`. Manual runs may select an exact source release, a published DSH npm version/dist-tag, or the final image tag, while retaining the same validation and optional floating tag behavior. Each workflow pushes its verified multi-platform manifest to both GHCR and Docker Hub only after auditing the dependency tree, rebuilding and validating the plugin, running the Caddy dependency-graph/govulncheck gate, and executing its amd64 and arm64 smoke contracts. Runtime releases apply zero-fixable HIGH/CRITICAL Trivy gates. The broader workstation toolchain blocks fixable CRITICAL findings and reports fixable HIGH findings for deterministic review while the daily component check detects new upstream releases. If either registry login or publication fails, the workflow fails instead of reporting a complete release.

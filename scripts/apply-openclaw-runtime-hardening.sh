#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: apply-openclaw-runtime-hardening.sh [OPENCLAW_SOURCE_DIR]

Apply dependency and runtime hardening needed by the OpenClaw sandbox image.
The transformation is idempotent and follows Dockerfile stage/path semantics
instead of depending on upstream line numbers or package-manager versions.
EOF
}

if [[ "$#" -gt 1 ]]; then
  usage >&2
  exit 2
fi

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  usage
  exit 0
fi

source_dir="${1:-openclaw-src}"
dockerfile="${source_dir}/Dockerfile"
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
component_file="${script_dir}/../openclaw-builder/configs/components.json"
component_default() {
  python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["build_args"][sys.argv[2]])' "${component_file}" "$1"
}
npm_version="${OPENCLAW_NPM_VERSION:-$(component_default OPENCLAW_NPM_VERSION)}"
docker_toolchain_image="${OPENCLAW_DOCKER_TOOLCHAIN_IMAGE:-$(component_default OPENCLAW_DOCKER_TOOLCHAIN_IMAGE)}"
docker_cli_source_ref="${OPENCLAW_DOCKER_CLI_SOURCE_REF:-$(component_default OPENCLAW_DOCKER_CLI_SOURCE_REF)}"
docker_cli_version="${OPENCLAW_DOCKER_CLI_VERSION:-$(component_default OPENCLAW_DOCKER_CLI_VERSION)}"
docker_compose_source_ref="${OPENCLAW_DOCKER_COMPOSE_SOURCE_REF:-$(component_default OPENCLAW_DOCKER_COMPOSE_SOURCE_REF)}"
docker_compose_version="${OPENCLAW_DOCKER_COMPOSE_VERSION:-$(component_default OPENCLAW_DOCKER_COMPOSE_VERSION)}"
docker_grpc_version="${OPENCLAW_DOCKER_GRPC_VERSION:-$(component_default OPENCLAW_DOCKER_GRPC_VERSION)}"
docker_crypto_version="${OPENCLAW_DOCKER_CRYPTO_VERSION:-$(component_default OPENCLAW_DOCKER_CRYPTO_VERSION)}"
docker_mod_version="${OPENCLAW_DOCKER_MOD_VERSION:-$(component_default OPENCLAW_DOCKER_MOD_VERSION)}"
docker_net_version="${OPENCLAW_DOCKER_NET_VERSION:-$(component_default OPENCLAW_DOCKER_NET_VERSION)}"
docker_otel_version="${OPENCLAW_DOCKER_OTEL_VERSION:-$(component_default OPENCLAW_DOCKER_OTEL_VERSION)}"

if [[ -z "${source_dir}" || ! -d "${source_dir}" ]]; then
  echo "ERROR: OpenClaw source directory not found: ${source_dir}" >&2
  exit 1
fi

if [[ ! -f "${dockerfile}" ]]; then
  echo "ERROR: OpenClaw Dockerfile not found: ${dockerfile}" >&2
  exit 1
fi

if ! git -C "${source_dir}" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "ERROR: OpenClaw source directory is not a Git worktree: ${source_dir}" >&2
  exit 1
fi

if [[ ! "${npm_version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]]; then
  echo "ERROR: OPENCLAW_NPM_VERSION is not a valid npm version: ${npm_version}" >&2
  exit 1
fi

if [[ ! "${docker_toolchain_image}" =~ @sha256:[0-9a-f]{64}$ ]]; then
  echo "ERROR: OPENCLAW_DOCKER_TOOLCHAIN_IMAGE must be pinned by a SHA-256 digest" >&2
  exit 1
fi

for source_ref in "${docker_cli_source_ref}" "${docker_compose_source_ref}"; do
  if [[ ! "${source_ref}" =~ ^[0-9a-f]{40}$ ]]; then
    echo "ERROR: Docker tool source refs must be full lowercase commit ids: ${source_ref}" >&2
    exit 1
  fi
done

for tool_version in "${docker_cli_version}" "${docker_compose_version}" "${docker_grpc_version}" "${docker_crypto_version}" "${docker_mod_version}" "${docker_net_version}" "${docker_otel_version}"; do
  if [[ ! "${tool_version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "ERROR: Docker tool versions must be stable semver values: ${tool_version}" >&2
    exit 1
  fi
done

tmp_file="$(mktemp "${dockerfile}.runtime-hardening.XXXXXX")"

cleanup() {
  if [[ -n "${tmp_file}" ]]; then
    rm -f -- "${tmp_file}"
  fi
}
trap cleanup EXIT

awk \
  -v npm_version="${npm_version}" \
  -v docker_toolchain_image="${docker_toolchain_image}" \
  -v docker_cli_source_ref="${docker_cli_source_ref}" \
  -v docker_cli_version="${docker_cli_version}" \
  -v docker_compose_source_ref="${docker_compose_source_ref}" \
  -v docker_compose_version="${docker_compose_version}" \
  -v docker_grpc_version="${docker_grpc_version}" \
  -v docker_crypto_version="${docker_crypto_version}" \
  -v docker_mod_version="${docker_mod_version}" \
  -v docker_net_version="${docker_net_version}" \
  -v docker_otel_version="${docker_otel_version}" \
 '
function normalize_line(value) {
  sub(/^[[:space:]]+/, "", value)
  sub(/[[:space:]]+$/, "", value)
  return value
}

function has_continuation_path(value, path) {
  return normalize_line(value) == path " " "\\"
}

function is_vendored_patch_mount(value) {
  return value ~ /^RUN[[:space:]]+--mount=type=bind,source=\.release-factory-runtime,target=\/tmp\/release-factory-runtime[[:space:]]+\\$/
}

function is_build_source_copy(value) {
  return value ~ /^COPY[[:space:]]+\.[[:space:]]+\.[[:space:]]*$/
}

function fail(message) {
  print "ERROR: " message > "/dev/stderr"
  failed = 1
}

function emit_npm_upgrade(indent) {
  if (npm_arg_count == 0) {
    print indent "ARG OPENCLAW_NPM_VERSION=" npm_version
    print ""
  }
  print indent "# Keep the npm bundled tar dependency at a version with the current security fix."
  print indent "RUN npm install --global \"npm@${OPENCLAW_NPM_VERSION}\" " "\\"
  print indent "    && npm cache clean --force"
  print ""
}

function emit_docker_toolchain_stage() {
  print "ARG OPENCLAW_DOCKER_TOOLCHAIN_IMAGE=\"" docker_toolchain_image "\""
  print "ARG OPENCLAW_DOCKER_CLI_SOURCE_REF=\"" docker_cli_source_ref "\""
  print "ARG OPENCLAW_DOCKER_CLI_VERSION=\"" docker_cli_version "\""
  print "ARG OPENCLAW_DOCKER_COMPOSE_SOURCE_REF=\"" docker_compose_source_ref "\""
  print "ARG OPENCLAW_DOCKER_COMPOSE_VERSION=\"" docker_compose_version "\""
  print "ARG OPENCLAW_DOCKER_GRPC_VERSION=\"" docker_grpc_version "\""
  print "ARG OPENCLAW_DOCKER_CRYPTO_VERSION=\"" docker_crypto_version "\""
  print "ARG OPENCLAW_DOCKER_MOD_VERSION=\"" docker_mod_version "\""
  print "ARG OPENCLAW_DOCKER_NET_VERSION=\"" docker_net_version "\""
  print "ARG OPENCLAW_DOCKER_OTEL_VERSION=\"" docker_otel_version "\""
  print ""
  print "# Build the Docker tools with a patched Go toolchain instead of shipping stale upstream packages."
  print "FROM ${OPENCLAW_DOCKER_TOOLCHAIN_IMAGE} AS openclaw-runtime-docker-tools"
  print "ARG OPENCLAW_INSTALL_DOCKER_CLI"
  print "ARG OPENCLAW_DOCKER_CLI_SOURCE_REF"
  print "ARG OPENCLAW_DOCKER_CLI_VERSION"
  print "ARG OPENCLAW_DOCKER_COMPOSE_SOURCE_REF"
  print "ARG OPENCLAW_DOCKER_COMPOSE_VERSION"
  print "ARG OPENCLAW_DOCKER_GRPC_VERSION"
  print "ARG OPENCLAW_DOCKER_CRYPTO_VERSION"
  print "ARG OPENCLAW_DOCKER_MOD_VERSION"
  print "ARG OPENCLAW_DOCKER_NET_VERSION"
  print "ARG OPENCLAW_DOCKER_OTEL_VERSION"
  print "ARG TARGETOS"
  print "ARG TARGETARCH"
  print "ENV GOTOOLCHAIN=local"
  print "RUN set -eux; \\"
  print "    mkdir -p /out /go/src/github.com/docker && \\"
  print "    if [ -z \"${OPENCLAW_INSTALL_DOCKER_CLI}\" ]; then \\"
  print "      touch /out/disabled; \\"
  print "      exit 0; \\"
  print "    fi && \\"
  print "    for source_ref in \"${OPENCLAW_DOCKER_CLI_SOURCE_REF}\" \"${OPENCLAW_DOCKER_COMPOSE_SOURCE_REF}\"; do \\"
  print "      if ! printf \"%s\\n\" \"${source_ref}\" | grep -Eq \"^[0-9a-f]{40}\\$\"; then \\"
  print "        echo \"ERROR: Docker tool source ref is not a full lowercase commit id: ${source_ref}\" >&2; \\"
  print "        exit 1; \\"
  print "      fi; \\"
  print "    done && \\"
  print "    fetch_source() { \\"
  print "      repository=\"$1\"; \\"
  print "      source_ref=\"$2\"; \\"
  print "      destination=\"$3\"; \\"
  print "      git init --quiet \"${destination}\"; \\"
  print "      git -C \"${destination}\" remote add origin \"${repository}\"; \\"
  print "      git -C \"${destination}\" fetch --depth 1 --quiet origin \"${source_ref}\"; \\"
  print "      git -C \"${destination}\" checkout --detach --quiet FETCH_HEAD; \\"
  print "      test \"$(git -C \"${destination}\" rev-parse HEAD)\" = \"${source_ref}\"; \\"
  print "    }; \\"
  print "    patch_docker_modules() { \\"
  print "      go mod edit -require=golang.org/x/net@v${OPENCLAW_DOCKER_NET_VERSION} -require=golang.org/x/mod@v${OPENCLAW_DOCKER_MOD_VERSION} -require=google.golang.org/grpc@v${OPENCLAW_DOCKER_GRPC_VERSION} \\"
  print "        -require=go.opentelemetry.io/otel@v${OPENCLAW_DOCKER_OTEL_VERSION} -require=go.opentelemetry.io/otel/sdk@v${OPENCLAW_DOCKER_OTEL_VERSION} -require=go.opentelemetry.io/otel/trace@v${OPENCLAW_DOCKER_OTEL_VERSION}; \\"
  print "    }; \\"
  print "    fetch_source https://github.com/docker/cli.git \"${OPENCLAW_DOCKER_CLI_SOURCE_REF}\" /go/src/github.com/docker/cli && \\"
  print "    fetch_source https://github.com/docker/compose.git \"${OPENCLAW_DOCKER_COMPOSE_SOURCE_REF}\" /go/src/github.com/docker/compose && \\"
  print "    mkdir -p /out/licenses && \\"
  print "    install -m 0644 /go/src/github.com/docker/cli/LICENSE /out/licenses/DOCKER_CLI_LICENSE && \\"
  print "    install -m 0644 /go/src/github.com/docker/cli/NOTICE /out/licenses/DOCKER_CLI_NOTICE && \\"
  print "    install -m 0644 /go/src/github.com/docker/compose/LICENSE /out/licenses/DOCKER_COMPOSE_LICENSE && \\"
  print "    install -m 0644 /go/src/github.com/docker/compose/NOTICE /out/licenses/DOCKER_COMPOSE_NOTICE && \\"
  print "    cd /go/src/github.com/docker/cli && \\"
  print "    cp vendor.mod go.mod && cp vendor.sum go.sum && \\"
  print "    patch_docker_modules && \\"
  print "    GOFLAGS=-mod=mod GOOS=\"${TARGETOS}\" GOARCH=\"${TARGETARCH}\" CGO_ENABLED=0 GO111MODULE=auto \\"
  print "      GO_LINKMODE=static TARGET=/out VERSION=\"${OPENCLAW_DOCKER_CLI_VERSION}\" \\"
  print "      GITCOMMIT=\"${OPENCLAW_DOCKER_CLI_SOURCE_REF}\" BUILDTIME=1970-01-01T00:00:00Z \\"
  print "      ./scripts/build/binary && \\"
  print "    cli_binary=\"$(find /out -maxdepth 1 -type f -name \"docker-*\" -print -quit)\" && \\"
  print "    test -n \"${cli_binary}\" && \\"
  print "    rm -f /out/docker && install -m 0755 \"${cli_binary}\" /out/docker && \\"
  print "    cd /go/src/github.com/docker/compose && \\"
  print "    go mod edit -require=golang.org/x/crypto@v${OPENCLAW_DOCKER_CRYPTO_VERSION} && patch_docker_modules && \\"
  print "    CGO_ENABLED=0 GOOS=\"${TARGETOS}\" GOARCH=\"${TARGETARCH}\" \\"
  print "      go build -mod=mod -trimpath -tags e2e \\"
  print "      -ldflags \"-w -X github.com/docker/compose/v5/internal.Version=v${OPENCLAW_DOCKER_COMPOSE_VERSION}\" \\"
  print "      -o /out/docker-compose ./cmd && \\"
  print "    compiler_go_version=\"$(go version | awk \"{sub(/^go/, \\\"\\\", \\$3); print \\$3}\")\" && \\"
  print "    if [ \"$(printf \"%s\\n\" 1.26.6 \"${compiler_go_version}\" | sort -V | head -n1)\" != 1.26.6 ]; then \\"
  print "      echo \"ERROR: Docker toolchain Go version is too old: ${compiler_go_version}\" >&2; \\"
  print "      exit 1; \\"
  print "    fi && \\"
  print "    if ! go version -m /out/docker-compose | grep -Fq \"$(printf \"dep\\tgolang.org/x/crypto\\tv%s\\t\" \"${OPENCLAW_DOCKER_CRYPTO_VERSION}\")\"; then \\"
  print "      echo \"ERROR: rebuilt Compose binary does not contain golang.org/x/crypto v${OPENCLAW_DOCKER_CRYPTO_VERSION}\" >&2; \\"
  print "      exit 1; \\"
  print "    fi && \\"
  # Compose 5.8.1 no longer links x/mod. BuildInfo.Deps lists only contributing modules:
  # https://pkg.go.dev/runtime/debug#BuildInfo
  print "    compose_binary_modules=\"$(go version -m /out/docker-compose)\" && \\"
  print "    if printf \"%s\\n\" \"${compose_binary_modules}\" | grep -Fq \"$(printf \"dep\\tgolang.org/x/mod\\t\")\"; then \\"
  print "      if ! printf \"%s\\n\" \"${compose_binary_modules}\" | grep -Fq \"$(printf \"dep\\tgolang.org/x/mod\\tv%s\\t\" \"${OPENCLAW_DOCKER_MOD_VERSION}\")\"; then \\"
  print "        echo \"ERROR: rebuilt Compose binary does not contain golang.org/x/mod v${OPENCLAW_DOCKER_MOD_VERSION}\" >&2; \\"
  print "        exit 1; \\"
  print "      fi; \\"
  print "    fi && \\"
  print "    for tool_binary in /out/docker /out/docker-compose; do \\"
  print "      if ! go version -m \"${tool_binary}\" | grep -Fq \"$(printf \"dep\\tgolang.org/x/net\\tv%s\\t\" \"${OPENCLAW_DOCKER_NET_VERSION}\")\"; then \\"
  print "        echo \"ERROR: ${tool_binary} does not contain golang.org/x/net v${OPENCLAW_DOCKER_NET_VERSION}\" >&2; \\"
  print "        exit 1; \\"
  print "      fi; \\"
  print "      for otel_module in go.opentelemetry.io/otel/sdk go.opentelemetry.io/otel/trace; do \\"
  print "        if ! go version -m \"${tool_binary}\" | grep -Fq \"$(printf \"dep\\t%s\\tv%s\\t\" \"${otel_module}\" \"${OPENCLAW_DOCKER_OTEL_VERSION}\")\"; then \\"
  print "          echo \"ERROR: ${tool_binary} does not contain ${otel_module} v${OPENCLAW_DOCKER_OTEL_VERSION}\" >&2; \\"
  print "          exit 1; \\"
  print "        fi; \\"
  print "      done; \\"
  print "    done && \\"
  print "    touch /out/enabled"
  print ""
}

function emit_docker_toolchain_overlay(indent) {
  print indent "# Read build outputs without retaining temporary binaries in a COPY layer."
  print indent "RUN --mount=type=bind,from=openclaw-runtime-docker-tools,source=/out,target=/tmp/openclaw-runtime-docker-tools \\"
  print indent "    set -eux; \\"
  print indent "    if [ -f /tmp/openclaw-runtime-docker-tools/enabled ]; then \\"
  print indent "      if dpkg-query -W -f=\"\\${Status}\" docker-ce-cli 2>/dev/null | grep -q \"install ok installed\" || \\"
  print indent "         dpkg-query -W -f=\"\\${Status}\" docker-compose-plugin 2>/dev/null | grep -q \"install ok installed\"; then \\"
  print indent "        DEBIAN_FRONTEND=noninteractive apt-get purge -y docker-ce-cli docker-compose-plugin; \\"
  print indent "      fi; \\"
  print indent "      install -d -m 0755 /usr/libexec/docker/cli-plugins && \\"
  print indent "      install -m 0755 /tmp/openclaw-runtime-docker-tools/docker /usr/bin/docker && \\"
  print indent "      install -m 0755 /tmp/openclaw-runtime-docker-tools/docker-compose /usr/libexec/docker/cli-plugins/docker-compose && \\"
  print indent "      install -d -m 0755 /usr/share/doc/release-factory/docker-tools && \\"
  print indent "      install -m 0644 /tmp/openclaw-runtime-docker-tools/licenses/* /usr/share/doc/release-factory/docker-tools/; \\"
  print indent "    fi"
  print ""
}

{
  lines[NR] = $0
  total_lines = NR

  if ($0 ~ /^FROM[[:space:]]+/) {
    from_count++
  }

  if ($0 ~ /^FROM[[:space:]]+.*[[:space:]]+AS[[:space:]]+build[[:space:]]*$/) {
    in_build = 1
    build_stages++
  } else if ($0 ~ /^FROM[[:space:]]+/) {
    in_build = 0
  }

  if ($0 ~ /^FROM[[:space:]]+.*[[:space:]]+AS[[:space:]]+runtime-assets[[:space:]]*$/) {
    in_runtime_assets = 1
    runtime_assets_stages++
  } else if ($0 ~ /^FROM[[:space:]]+/) {
    in_runtime_assets = 0
  }

  if ($0 ~ /^FROM[[:space:]]+base-runtime([[:space:]]+AS[[:space:]]+[A-Za-z0-9_.-]+)?[[:space:]]*$/) {
    in_runtime = 1
    runtime_stages++
  } else if ($0 ~ /^FROM[[:space:]]+/) {
    in_runtime = 0
  }

  if (in_runtime_assets) {
    if (has_continuation_path($0, "/app/node_modules/@vitest")) {
      vitest_scope_count++
    }
    if (has_continuation_path($0, "/app/node_modules/vitest")) {
      vitest_package_count++
    }
    if (has_continuation_path($0, "/app/node_modules/openclaw")) {
      openclaw_anchor_count++
    }
  }

  if (in_build) {
    if (is_build_source_copy($0)) {
      build_source_copy_count++
      build_source_copy_line = NR
    }
    if (is_vendored_patch_mount($0)) {
      build_patch_mount_count++
      build_patch_mount_line = NR
    }
    if (normalize_line($0) == "node /tmp/release-factory-runtime/patch-vendored-deps.mjs --build " "\\") {
      build_patch_command_count++
      build_patch_command_line = NR
    }
    if (normalize_line($0) == "&& rm -f extensions/canvas/src/host/a2ui/.bundle.hash") {
      build_bundle_cache_count++
      build_bundle_cache_line = NR
    }
    if (!first_build_bundle_line && $0 !~ /^[[:space:]]*#/ &&
        $0 ~ /pnpm[[:space:]]+(canvas:a2ui:bundle|ui:build|build:docker)([[:space:];]|$)/) {
      first_build_bundle_line = NR
    }
  }

  if (in_runtime && $0 ~ /^ARG[[:space:]]+SECURITY_REFRESH=/) {
    security_refresh_count++
  }

  if (in_runtime) {
    if ($0 ~ /^ARG[[:space:]]+OPENCLAW_NPM_VERSION([=[:space:]]|$)/) {
      npm_arg_count++
    }
    if ($0 ~ /npm[[:space:]]+install[[:space:]]+(-g|--global)([[:space:]]|$)/) {
      npm_refresh_count++
    }
    if ($0 ~ /^USER[[:space:]]+/) {
      runtime_user_count++
    }
  }

  if ($0 ~ /^RUN[[:space:]]+ln[[:space:]]+-sf[[:space:]]+\/app\/openclaw\.mjs([[:space:]]|$)/) {
    docker_toolchain_overlay_anchor_count++
  }

  if ($0 ~ /^FROM[[:space:]]+\$\{OPENCLAW_DOCKER_TOOLCHAIN_IMAGE\}[[:space:]]+AS[[:space:]]+openclaw-runtime-docker-tools[[:space:]]*$/) {
    docker_toolchain_stage_count++
  }
  if ($0 ~ /^RUN[[:space:]]+--mount=type=bind,from=openclaw-runtime-docker-tools,source=\/out,target=\/tmp\/openclaw-runtime-docker-tools[[:space:]]/) {
    docker_toolchain_install_count++
  }
  if (in_runtime && is_vendored_patch_mount($0)) {
    vendored_patch_count++
  }
  if (in_runtime && normalize_line($0) == "node /tmp/release-factory-runtime/patch-vendored-deps.mjs") {
    vendored_patch_command_count++
  }
  if ($0 ~ /^RUN[[:space:]]+--mount=type=bind,source=\.release-factory-runtime\/prune-native-typescript\.mjs,/) {
    native_typescript_prune_count++
  }
}

END {
  if (build_stages != 1) {
    fail("expected exactly one FROM ... AS build stage")
  }
  if (build_source_copy_count != 1) {
    fail("expected exactly one full COPY . . anchor in the build stage")
  }
  if (first_build_bundle_line && first_build_bundle_line <= build_source_copy_line) {
    fail("build bundle command precedes the full source COPY anchor")
  }
  if (build_patch_mount_count > 1 || build_patch_command_count > 1 || build_bundle_cache_count > 1) {
    fail("OpenClaw build dependency hardening is duplicated")
  }
  if (build_patch_mount_count != build_patch_command_count || build_patch_mount_count != build_bundle_cache_count) {
    fail("OpenClaw build dependency hardening is only partially present")
  }
  if (build_patch_mount_count == 1 &&
      (build_patch_mount_line <= build_source_copy_line ||
       build_patch_command_line != build_patch_mount_line + 1 ||
       build_bundle_cache_line != build_patch_command_line + 1 ||
       (first_build_bundle_line && build_bundle_cache_line >= first_build_bundle_line))) {
    fail("OpenClaw build dependency hardening must follow source COPY and precede bundle commands")
  }
  if (runtime_assets_stages != 1) {
    fail("expected exactly one FROM ... AS runtime-assets stage")
  }
  if (openclaw_anchor_count != 1) {
    fail("expected exactly one OpenClaw runtime-assets removal anchor")
  }
  if (vitest_scope_count != vitest_package_count) {
    fail("Vitest runtime cleanup is only partially present")
  }
  if (runtime_stages != 1) {
    fail("expected exactly one FROM base-runtime stage")
  }
  if (runtime_user_count == 0 && npm_refresh_count == 0) {
    fail("runtime stage has no USER anchor for npm hardening")
  }
  if (docker_toolchain_overlay_anchor_count != 1) {
    fail("expected exactly one OpenClaw runtime binary anchor")
  }
  if (docker_toolchain_stage_count > 1 || docker_toolchain_install_count > 1) {
    fail("OpenClaw Docker toolchain hardening is duplicated")
  }
  if (docker_toolchain_stage_count != docker_toolchain_install_count) {
    fail("OpenClaw Docker toolchain hardening is only partially present")
  }
  if (vendored_patch_count > 1 || vendored_patch_command_count > 1) {
    fail("OpenClaw runtime dependency hardening is duplicated")
  }
  if (vendored_patch_count != vendored_patch_command_count) {
    fail("OpenClaw runtime dependency hardening is only partially present")
  }
  if (from_count == 0) {
    fail("OpenClaw Dockerfile has no FROM stage")
  }
  if (failed) {
    exit 1
  }

  in_build = 0
  in_runtime_assets = 0
  in_runtime = 0
  vitest_inserted = 0
  npm_inserted = 0
  for (line_number = 1; line_number <= total_lines; line_number++) {
    line = lines[line_number]

    if (!docker_toolchain_stage_emitted && line ~ /^FROM[[:space:]]+/) {
      if (docker_toolchain_stage_count == 0) {
        emit_docker_toolchain_stage()
      }
      docker_toolchain_stage_emitted = 1
    }

    if (line ~ /^FROM[[:space:]]+.*[[:space:]]+AS[[:space:]]+runtime-assets[[:space:]]*$/) {
      in_runtime_assets = 1
    } else if (line ~ /^FROM[[:space:]]+/) {
      in_runtime_assets = 0
    }

    if (line ~ /^FROM[[:space:]]+.*[[:space:]]+AS[[:space:]]+build[[:space:]]*$/) {
      in_build = 1
    } else if (line ~ /^FROM[[:space:]]+/) {
      in_build = 0
    }

    if (line ~ /^FROM[[:space:]]+base-runtime([[:space:]]+AS[[:space:]]+[A-Za-z0-9_.-]+)?[[:space:]]*$/) {
      in_runtime = 1
    } else if (line ~ /^FROM[[:space:]]+/) {
      in_runtime = 0
    }

    if (in_runtime_assets && has_continuation_path(line, "/app/node_modules/openclaw")) {
      if (vitest_scope_count == 0 && vitest_package_count == 0 && !vitest_inserted) {
        indent = line
        sub(/[^[:space:]].*$/, "", indent)
        print indent "/app/node_modules/@vitest" " " "\\"
        print indent "/app/node_modules/vitest" " " "\\"
        vitest_inserted = 1
      }
    }

    if (in_runtime && line ~ /^USER[[:space:]]+/) {
      if (npm_refresh_count == 0 && !npm_inserted) {
        indent = line
        sub(/[^[:space:]].*$/, "", indent)
        emit_npm_upgrade(indent)
        npm_inserted = 1
      }
    }

    if (in_runtime && docker_toolchain_install_count == 0 && line ~ /^RUN[[:space:]]+ln[[:space:]]+-sf[[:space:]]+\/app\/openclaw\.mjs([[:space:]]|$)/) {
      emit_docker_toolchain_overlay("")
    }
    if (in_runtime && vendored_patch_count == 0 && line ~ /^RUN[[:space:]]+ln[[:space:]]+-sf[[:space:]]+\/app\/openclaw\.mjs([[:space:]]|$)/) {
      print "RUN --mount=type=bind,source=.release-factory-runtime,target=/tmp/release-factory-runtime \\"
      print "    node /tmp/release-factory-runtime/patch-vendored-deps.mjs"
      print ""
    }
    if (in_runtime && line ~ /^RUN npm install --global npm@latest/) {
      print "ARG OPENCLAW_NPM_VERSION=" npm_version
      sub(/npm@latest/, "\"npm@${OPENCLAW_NPM_VERSION}\"", line)
    }

    print line
    if (in_build && is_build_source_copy(line) && build_patch_mount_count == 0) {
      print "# Patch dependencies before bundling their code into Canvas and the UI."
      print "RUN --mount=type=bind,source=.release-factory-runtime,target=/tmp/release-factory-runtime \\"
      print "    node /tmp/release-factory-runtime/patch-vendored-deps.mjs --build \\"
      print "    && rm -f extensions/canvas/src/host/a2ui/.bundle.hash"
      print ""
    }
    if (line ~ /^FROM[[:space:]]+.*[[:space:]]+AS[[:space:]]+runtime-assets[[:space:]]*$/ && native_typescript_prune_count == 0) {
      print "# Optional peers retain the development-only native compiler even in a production install."
      print "RUN --mount=type=bind,source=.release-factory-runtime/prune-native-typescript.mjs,target=/tmp/prune-native-typescript.mjs \\"
      print "    node /tmp/prune-native-typescript.mjs /app"
    }
    if (line ~ /^FROM[[:space:]]+base-runtime([[:space:]]+AS[[:space:]]+[A-Za-z0-9_.-]+)?[[:space:]]*$/ && security_refresh_count == 0) {
      print "# A release refresh invalidates runtime package layers without rebuilding the compiler stages."
      print "ARG SECURITY_REFRESH=manual"
    }
  }
}
' "${dockerfile}" > "${tmp_file}"

chmod --reference="${dockerfile}" "${tmp_file}"

python3 - "${source_dir}" "${script_dir}/../openclaw-builder" <<'PY'
import os
from pathlib import Path
import sys
source = Path(sys.argv[1]).resolve(strict=True)
inputs = Path(sys.argv[2]).resolve(strict=True)
target = source / '.release-factory-runtime'
if target.is_symlink() or (target.exists() and not target.is_dir()):
    raise SystemExit('invalid generated OpenClaw runtime directory')
target.mkdir(exist_ok=True)
for name, original in [('components.json', inputs / 'configs/components.json'),
                       ('npm-tar-compat.cjs', inputs / 'image/npm-tar-compat.cjs'),
                       ('prune-native-typescript.mjs', inputs / 'image/prune-native-typescript.mjs'),
                       ('verify-mcp-auth.mjs', inputs / 'image/verify-mcp-auth.mjs'),
                       ('patch-vendored-deps.mjs', inputs / 'image/patch-vendored-deps.mjs')]:
    destination = target / name
    if destination.is_symlink():
        raise SystemExit('generated runtime input cannot be a symlink')
    temporary = target / (name + '.tmp')
    with temporary.open('xb') as output:
        output.write(original.read_bytes())
    os.replace(temporary, destination)
print(f'Prepared generated runtime inputs: {inputs} -> {target} (5 files)')
PY

if cmp -s "${tmp_file}" "${dockerfile}"; then
  echo "OpenClaw runtime hardening already satisfied for ${source_dir}"
  exit 0
fi

mv -- "${tmp_file}" "${dockerfile}"
tmp_file=""

git -C "${source_dir}" diff --check
echo "Applied OpenClaw runtime hardening to ${dockerfile}"

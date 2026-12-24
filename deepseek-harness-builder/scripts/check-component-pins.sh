#!/usr/bin/env bash
set -Eeuo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
dockerfile="${script_dir}/../image/Dockerfile"
components_file="${script_dir}/../image/components.lock.json"
source_file="${script_dir}/../image/dsh-source.json"
python_requirements_file="${script_dir}/../image/python-requirements.lock"
failures=0

usage() {
    cat <<'EOF'
Usage: check-component-pins.sh [options]

Validate locked DeepSeek Harness inputs and their Dockerfile consumers.

Options:
  --dockerfile FILE  Dockerfile to validate
  --components-file FILE  Component lock file to validate
  --source-file FILE      Source release metadata to validate
  --python-requirements-file FILE  Hash-locked Python requirements to validate
  -h, --help         Show this help
EOF
}

require_value() {
    local option="$1"
    local count="$2"
    (( count >= 2 )) || {
        printf 'ERROR: %s requires a value\n' "${option}" >&2
        exit 2
    }
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --dockerfile)
            require_value "$1" "$#"
            dockerfile="$2"
            shift 2
            ;;
        --components-file)
            require_value "$1" "$#"
            components_file="$2"
            shift 2
            ;;
        --source-file)
            require_value "$1" "$#"
            source_file="$2"
            shift 2
            ;;
        --python-requirements-file)
            require_value "$1" "$#"
            python_requirements_file="$2"
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            printf 'ERROR: unsupported argument: %s\n' "$1" >&2
            usage >&2
            exit 2
            ;;
    esac
done

[[ -f "${dockerfile}" ]] || {
    printf 'ERROR: Dockerfile does not exist: %s\n' "${dockerfile}" >&2
    exit 2
}

dockerfile_dir="$(cd -- "$(dirname -- "${dockerfile}")" && pwd)"
dockerfile="${dockerfile_dir}/$(basename -- "${dockerfile}")"

fail() {
    printf 'ERROR: %s\n' "$*" >&2
    ((failures += 1))
}

logical_lines() {
    awk '
        {
            line = line (line == "" ? "" : " ") $0
            if ($0 ~ /\\[[:space:]]*$/) {
                sub(/\\[[:space:]]*$/, "", line)
                next
            }
            print line
            line = ""
        }
        END {
            if (line != "") {
                print line
            }
        }
    ' "${dockerfile}"
}

mapfile -t docker_lines < <(logical_lines)

instruction_remainder() {
    local line="$1"
    local expected_instruction="$2"
    local trimmed_line
    local instruction

    trimmed_line="${line#"${line%%[![:space:]]*}"}"
    instruction="${trimmed_line%%[[:space:]]*}"
    [[ -n "${instruction}" && "${instruction^^}" == "${expected_instruction}" ]] || return 1
    printf '%s\n' "${trimmed_line:${#instruction}}"
}

normalize_official_image_name() {
    local image_name="$1"
    local official_image

    for official_image in caddy python node golang rust; do
        case "${image_name}" in
            "${official_image}" \
            | "library/${official_image}" \
            | "docker.io/${official_image}" \
            | "docker.io/library/${official_image}" \
            | "index.docker.io/library/${official_image}" \
            | "registry-1.docker.io/library/${official_image}")
                printf '%s\n' "${official_image}"
                return
                ;;
        esac
    done

    printf '%s\n' "${image_name}"
}

declare -A arg_values=()
declare -A arg_counts=()
declare -A caddy_arg_counts=()
caddy_builder=0
component_inputs="$(python3 "${script_dir}/component-inputs.py" \
    --components-file "${components_file}" --source-file "${source_file}")"
while IFS='=' read -r arg_name arg_value; do
    arg_values["${arg_name}"]="${arg_value}"
done <<< "${component_inputs}"
if ! python3 - "${python_requirements_file}" "${arg_values[PYTEST_VERSION]:-}" <<'PYREQUIREMENTS'
import re
import sys
from pathlib import Path

versions = {}
for line in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines():
    match = re.fullmatch(r"([A-Za-z0-9_.-]+)==([A-Za-z0-9.!+]+) --hash=sha256:[a-f0-9]{64}", line)
    if not match:
        sys.exit("Python requirements must use exact versions and SHA-256 hashes")
    name = re.sub(r"[-_.]+", "-", match[1]).lower()
    if name in versions:
        sys.exit("Python requirements lock contains a duplicate package")
    versions[name] = match[2]
if versions.get("pytest") != sys.argv[2]:
    sys.exit(f"Python requirements lock must pin pytest=={sys.argv[2]}")
PYREQUIREMENTS
then
    fail 'Python requirements lock is inconsistent with the component inputs'
fi
for line in "${docker_lines[@]}"; do
    if from_remainder="$(instruction_remainder "${line}" FROM)"; then
        if [[ "${from_remainder}" =~ [[:space:]]+[aA][sS][[:space:]]+caddy-builder[[:space:]]*(#.*)?$ ]]; then
            caddy_builder=1
        else
            caddy_builder=0
        fi
    fi
    if arg_remainder="$(instruction_remainder "${line}" ARG)" \
        && [[ "${arg_remainder}" =~ ^[[:space:]]+([A-Za-z_][A-Za-z0-9_]*)(=([^[:space:]#]*))?[[:space:]]*(#.*)?$ ]]; then
        arg_name="${BASH_REMATCH[1]}"
        if [[ -n "${BASH_REMATCH[2]}" ]]; then
            fail "ARG ${arg_name} default belongs in the component lock, not the Dockerfile"
        fi
        if [[ "${arg_name}" != TARGETARCH && ! -v "arg_values[${arg_name}]" ]]; then
            fail "required locked ARG ${arg_name} is missing"
        fi
        arg_counts["${arg_name}"]=$(( ${arg_counts[${arg_name}]:-0} + 1 ))
        if (( caddy_builder )); then
            caddy_arg_counts["${arg_name}"]=$(( ${caddy_arg_counts[${arg_name}]:-0} + 1 ))
        fi
    fi
done

require_arg() {
    local name="$1"
    if [[ ! -v "arg_values[${name}]" || ! -v "arg_counts[${name}]" ]]; then
        fail "required ARG ${name} is missing"
        return
    fi
}

for name in "${!arg_values[@]}"; do
    require_arg "${name}"
done
for name in NPM_TAR_VERSION NPM_TAR_ARCHIVE_SHA256; do
    require_arg "${name}"
done
for name in GO_SMTP_VERSION OTEL_VERSION OTEL_SDK_LOG_VERSION; do
    [[ -v "caddy_arg_counts[${name}]" ]] \
        || fail "Caddy builder required ARG ${name} is missing"
done

resolve_pin_variables() {
    local value="$1" name needle
    for name in "${!arg_values[@]}"; do
        needle="\${${name}}"
        value="${value//"${needle}"/"${arg_values[${name}]}"}"
    done
    printf '%s\n' "${value}"
}

checksum_arg='CADDY_SOURCE_ARCHIVE_SHA256'
checksum_value="${arg_values[${checksum_arg}]:-}"
[[ "${checksum_value}" =~ ^[a-f0-9]{64}$ ]] \
    || fail "ARG ${checksum_arg} must be a lowercase SHA-256 digest"

for checksum_arg in \
    DSH_SOURCE_ARCHIVE_SHA256 \
    ACTIONLINT_SOURCE_SHA256 \
    RUFF_SHA256_AMD64 \
    RUFF_SHA256_ARM64 \
    UV_SHA256_AMD64 \
    UV_SHA256_ARM64 \
    YQ_SHA256_AMD64 \
    YQ_SHA256_ARM64; do
    checksum_value="${arg_values[${checksum_arg}]:-}"
    [[ "${checksum_value}" =~ ^[a-f0-9]{64}$ ]] \
        || fail "ARG ${checksum_arg} must be a lowercase SHA-256 digest"
done

[[ "${arg_values[CADDY_RATELIMIT_REF]:-}" =~ ^[a-f0-9]{40}$ ]] \
    || fail 'ARG CADDY_RATELIMIT_REF must be an immutable 40-character Git commit'

[[ "${arg_values[DSH_SOURCE_VERSION]:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] \
    || fail 'ARG DSH_SOURCE_VERSION must be an exact semantic version'
[[ "${arg_values[DSH_SOURCE_REF]:-}" == "dsh-v${arg_values[DSH_SOURCE_VERSION]:-}" ]] \
    || fail 'ARG DSH_SOURCE_REF must match dsh-vDSH_SOURCE_VERSION'
[[ "${arg_values[DSH_SOURCE_COMMIT]:-}" =~ ^[a-f0-9]{40}$ ]] \
    || fail 'ARG DSH_SOURCE_COMMIT must be an immutable 40-character Git commit'
[[ "${arg_values[DSH_VERSION]:-}" == "${arg_values[DSH_SOURCE_VERSION]:-}" ]] \
    || fail 'ARG DSH_VERSION must default to DSH_SOURCE_VERSION'

declare -A stage_names=()
declare -A image_counts=()
declare -A repeated_image_refs=()
node_tag=""

for line_number in "${!docker_lines[@]}"; do
    line="${docker_lines[${line_number}]}"
    from_remainder="$(instruction_remainder "${line}" FROM)" || continue
    if [[ ! "${from_remainder}" =~ ^[[:space:]]+(.+)$ ]]; then
        fail "Dockerfile logical line $((line_number + 1)): FROM must name an image or prior stage"
        continue
    fi

    read -r -a from_parts <<< "${BASH_REMATCH[1]}"
    from_index=0
    while (( from_index < ${#from_parts[@]} )) && [[ "${from_parts[${from_index}]}" == --* ]]; do
        from_flag="${from_parts[${from_index}]}"
        case "${from_flag}" in
            --platform=*)
                [[ -n "${from_flag#--platform=}" ]] \
                    || fail "Dockerfile logical line $((line_number + 1)): FROM --platform requires a value"
                ;;
            *)
                fail "Dockerfile logical line $((line_number + 1)): unsupported FROM flag: ${from_flag}"
                ;;
        esac
        ((from_index += 1))
    done

    if (( from_index >= ${#from_parts[@]} )); then
        fail "Dockerfile logical line $((line_number + 1)): FROM must name an image or prior stage"
        continue
    fi

    image_ref="$(resolve_pin_variables "${from_parts[${from_index}]}")"
    remaining_parts=$(( ${#from_parts[@]} - from_index - 1 ))
    stage_name=""
    if (( remaining_parts == 2 )); then
        if [[ "${from_parts[from_index + 1],,}" == 'as' \
            && "${from_parts[from_index + 2]}" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
            stage_name="${from_parts[from_index + 2]}"
        else
            fail "Dockerfile logical line $((line_number + 1)): invalid FROM stage alias"
            continue
        fi
    elif (( remaining_parts != 0 )); then
        fail "Dockerfile logical line $((line_number + 1)): invalid FROM instruction"
        continue
    fi
    source_line=$((line_number + 1))

    if [[ -v "stage_names[${image_ref}]" ]]; then
        :
    else
        if [[ ! "${image_ref}" =~ ^[^@[:space:]]+:[^@[:space:]]+@sha256:[a-f0-9]{64}$ ]]; then
            fail "Dockerfile logical line ${source_line}: external FROM must use tag@sha256:<64-lowercase-hex>: ${image_ref}"
        else
            tag_and_repo="${image_ref%@sha256:*}"
            image_name="$(normalize_official_image_name "${tag_and_repo%:*}")"
            image_tag="${tag_and_repo##*:}"
            image_digest="${image_ref##*@sha256:}"
            canonical_image_ref="${image_name}:${image_tag}@sha256:${image_digest}"
            case "${image_tag}" in
                latest|main|master|edge|stable)
                    fail "Dockerfile logical line ${source_line}: floating base-image tag is forbidden: ${image_ref}"
                    ;;
            esac

            image_counts["${image_name}"]=$(( ${image_counts[${image_name}]:-0} + 1 ))
            if [[ -v "repeated_image_refs[${image_name}]" \
                && "${repeated_image_refs[${image_name}]}" != "${canonical_image_ref}" ]]; then
                fail "Dockerfile logical line ${source_line}: repeated ${image_name} base images must use the same tag and digest"
            fi
            repeated_image_refs["${image_name}"]="${canonical_image_ref}"

            case "${image_name}" in
                caddy)
                    caddy_version="${arg_values[CADDY_VERSION]:-}"
                    [[ "${image_tag}" == "${caddy_version}-builder-alpine" \
                        || "${image_tag}" == "${caddy_version%.*}-builder-alpine" ]] \
                        || fail "Caddy base-image tag ${image_tag} does not match ARG CADDY_VERSION"
                    ;;
                python)
                    [[ "${image_tag}" == "${arg_values[PYTHON_VERSION]:-}-slim-trixie" ]] \
                        || fail "Python base-image tag ${image_tag} does not match ARG PYTHON_VERSION"
                    ;;
                golang)
                    [[ "${image_tag}" == "${arg_values[GO_VERSION]:-}-trixie" ]] \
                        || fail "Go base-image tag ${image_tag} does not match ARG GO_VERSION"
                    ;;
                rust)
                    fail 'Dockerfile must not use a Rust base image'
                    ;;
                node)
                    if [[ -z "${node_tag}" ]]; then
                        node_tag="${image_tag}"
                    elif [[ "${node_tag}" != "${image_tag}" ]]; then
                        fail "Node base-image tag ${image_tag} does not match the other Node stages (${node_tag})"
                    fi
                    ;;
            esac
        fi
    fi

    if [[ -n "${stage_name}" ]]; then
        stage_names["${stage_name}"]=1
    fi
done

for required_image in caddy python node golang; do
    (( ${image_counts[${required_image}]:-0} > 0 )) \
        || fail "Dockerfile must retain a pinned ${required_image} base image"
done

for removed_rust_literal in \
    'ARG RUST_VERSION=' \
    'CARGO_HOME=' \
    'RUSTUP_HOME=' \
    '/usr/local/cargo' \
    '/usr/local/rustup'; do
    if grep -Fq -- "${removed_rust_literal}" "${dockerfile}"; then
        fail "Dockerfile must not retain removed Rust workstation input: ${removed_rust_literal}"
    fi
done

[[ "${node_tag}" =~ ^[0-9]+\.[0-9]+\.[0-9]+-trixie-slim$ ]] \
    || fail "Node base-image tag must be an exact Trixie patch release, got: ${node_tag:-missing}"

declare -A expected_remote_adds=()
expected_remote_adds["https://registry.npmjs.org/pnpm/-/pnpm-${arg_values[PNPM_VERSION]:-}.tgz"]=1
expected_remote_adds["https://registry.npmjs.org/npm/-/npm-${arg_values[NPM_VERSION]:-}.tgz"]=1
expected_remote_adds["https://registry.npmjs.org/tar/-/tar-${arg_values[NPM_TAR_VERSION]:-}.tgz"]=1
expected_remote_adds["https://codeload.github.com/docker/cli/tar.gz/refs/tags/v${arg_values[DOCKER_VERSION]:-}"]=1
expected_remote_adds["https://codeload.github.com/docker/compose/tar.gz/refs/tags/v${arg_values[DOCKER_COMPOSE_VERSION]:-}"]=1
expected_remote_adds["https://codeload.github.com/docker/buildx/tar.gz/refs/tags/v${arg_values[DOCKER_BUILDX_VERSION]:-}"]=1
expected_remote_adds["https://codeload.github.com/deepseek-ai/deepseek-harness/tar.gz/${arg_values[DSH_SOURCE_COMMIT]}"]=1
declare -A seen_remote_adds=()

has_valid_add_checksum() {
    local line="$1"
    [[ "${line}" =~ --checksum=sha256:([a-f0-9]{64})([[:space:]]|$) ]]
}

for line_number in "${!docker_lines[@]}"; do
    line="${docker_lines[${line_number}]}"
    add_remainder="$(instruction_remainder "${line}" ADD)" || continue
    line="$(resolve_pin_variables "${line}")"
    source_line=$((line_number + 1))
    if [[ ! "${add_remainder}" =~ ^[[:space:]]+ ]]; then
        fail "Dockerfile logical line ${source_line}: ADD must include source and destination arguments"
        continue
    fi
    if [[ "${line}" == *'--checksum='* ]] && ! has_valid_add_checksum "${line}"; then
        fail "Dockerfile logical line ${source_line}: ADD checksum must be lowercase sha256:<64-hex>"
    fi
    if [[ "${line}" =~ (https?://[^[:space:]]+) ]]; then
        remote_url="${BASH_REMATCH[1]}"
        if ! has_valid_add_checksum "${line}"; then
            fail "Dockerfile logical line ${source_line}: remote ADD must use a lowercase SHA-256 checksum: ${remote_url}"
        fi
        if [[ ! -v "expected_remote_adds[${remote_url}]" ]]; then
            fail "Dockerfile logical line ${source_line}: unrecognized remote ADD URL: ${remote_url}"
        fi
        if [[ "${remote_url}" == "https://registry.npmjs.org/tar/-/tar-${arg_values[NPM_TAR_VERSION]:-}.tgz" \
            && "${line}" != *"--checksum=sha256:${arg_values[NPM_TAR_ARCHIVE_SHA256]:-} "* ]]; then
            fail "Dockerfile logical line ${source_line}: npm tar ADD checksum must match NPM_TAR_ARCHIVE_SHA256"
        fi
        seen_remote_adds["${remote_url}"]=1
    fi
done

for remote_url in "${!expected_remote_adds[@]}"; do
    [[ -v "seen_remote_adds[${remote_url}]" ]] \
        || fail "Dockerfile must checksum-pin remote ADD URL: ${remote_url}"
done

require_literal() {
    local literal="$1"
    local description="$2"
    grep -Fq -- "${literal}" "${dockerfile}" \
        || fail "Dockerfile must retain ${description}"
}

require_literal \
    'node /tmp/patch-npm-tar.mjs /opt/npm "${NPM_TAR_VERSION}"' \
    'the reviewed npm tar consumer migration'
require_literal \
    'node /tmp/test-npm-tar.mjs /opt/npm' \
    'the executed npm tar compatibility tests'
require_literal \
    'node /tmp/test-npm-tar-input.mjs /opt/npm' \
    'the executed npm tar stream completion tests'
require_literal \
    'COPY scripts/npm-tar-input.cjs /opt/npm/node_modules/release-factory-tar-input.cjs' \
    'the npm tar stream completion helper'

require_literal \
    "https://github.com/caddyserver/caddy/archive/refs/tags/v\${CADDY_VERSION}.tar.gz" \
    'the Caddy source URL tied to CADDY_VERSION'
require_literal \
    "https://github.com/greenpau/go-authcrunch/archive/refs/tags/v\${GO_AUTHCRUNCH_VERSION}.tar.gz" \
    'the go-authcrunch source URL tied to GO_AUTHCRUNCH_VERSION'
require_literal \
    'https://github.com/go-jose/go-jose/archive/refs/tags/v${GO_JOSE_V3_VERSION}.tar.gz' \
    'the go-jose v3 source URL tied to its version pin'
require_literal \
    '"${GO_JOSE_V3_SOURCE_SHA256}"' \
    'the go-jose v3 source checksum verification'
require_literal \
    'git apply --check --unidiff-zero /tmp/go-jose-v3-rsa-bounds.patch' \
    'the reviewed go-jose v3 backport check'
require_literal \
    "go test -count=1 -timeout=30s -run '^TestReleaseFactory' ." \
    'the go-jose RSA/JWK behavior regressions before linking'
require_literal \
    'github.com/go-jose/go-jose/v3@v${GO_JOSE_V3_VERSION}=/usr/src/go-jose-${GO_JOSE_V3_VERSION}' \
    'the patched go-jose v3 source replacement'
require_literal \
    'github.com/go-jose/go-jose/v4=github.com/go-jose/go-jose/v4@v${GO_JOSE_VERSION}' \
    'the Caddy go-jose v4 security override'
require_literal \
    'github.com/crewjam/saml=github.com/crewjam/saml@v${SAML_VERSION}' \
    'the Caddy SAML security override'
require_literal \
    "-count=1 -timeout=30s -run '^TestReleaseFactorySAML' ." \
    'the real SAML assertion regressions before accepting the image'
for saml_test in TestReleaseFactorySAMLRequiredElements TestReleaseFactorySAMLNameIDNamespace; do
    require_literal \
        "grep -Eq '^--- PASS: ${saml_test} ' /tmp/saml-security-tests.log" \
        "the executed ${saml_test} success assertion"
done
require_literal \
    'sha256sum saml-assertions_test.go >> /licenses/SAML_SECURITY_CHECK.txt' \
    'the SAML assertion regression receipt'
require_literal \
    'grep -Eq "github\.com/go-jose/go-jose/v4[[:space:]]+v${GO_JOSE_VERSION}"' \
    'the Caddy go-jose v4 module verification'
require_literal \
    "\"\${CADDY_SOURCE_ARCHIVE_SHA256}\"" \
    'the Caddy source checksum verification'
require_literal \
    "xcaddy build \"v\${CADDY_VERSION}\"" \
    'the Caddy build version assertion'
require_literal \
    "github.com/greenpau/caddy-security@v\${CADDY_SECURITY_VERSION}" \
    'the caddy-security version pin'
require_literal \
    "github.com/moby/go-archive@v\${MOBY_GO_ARCHIVE_VERSION}" \
    'the Buildx go-archive version pin'
require_literal \
    "golang.org/x/mod@v\${X_MOD_VERSION}" \
    'the Buildx and optional Compose x/mod version pin'
require_literal \
    '-require="cel.dev/cel-go@v${CEL_GO_VERSION}"' \
    'the Caddy CEL module relocation pin'
require_literal \
    "golang.org/x/crypto=golang.org/x/crypto@v\${X_CRYPTO_VERSION}" \
    'the Caddy x/crypto security override'
require_literal \
    'golang.org/x/net=golang.org/x/net@v${X_NET_VERSION}' \
    'the Caddy x/net security override'
require_literal \
    'grep -Eq "golang\.org/x/net[[:space:]]+v${X_NET_VERSION}"' \
    'the Caddy x/net module verification'
for module in go.opentelemetry.io/otel go.opentelemetry.io/otel/sdk go.opentelemetry.io/otel/trace; do
    require_literal \
        "${module}=${module}@v\${OTEL_VERSION}" \
        "the Caddy ${module} security override"
    require_literal \
        "\"${module}=v\${OTEL_VERSION}\"" \
        "the Caddy ${module} effective version assertion"
done
require_literal \
    'go.opentelemetry.io/otel/sdk/log=go.opentelemetry.io/otel/sdk/log@v${OTEL_SDK_LOG_VERSION}' \
    'the Caddy OpenTelemetry Logs SDK security override'
require_literal \
    '"go.opentelemetry.io/otel/sdk/log=v${OTEL_SDK_LOG_VERSION}"' \
    'the Caddy OpenTelemetry Logs SDK effective version assertion'
require_literal \
    'github.com/emersion/go-smtp=github.com/emersion/go-smtp@v${GO_SMTP_VERSION}' \
    'the Caddy go-smtp security override'
require_literal \
    '"github.com/emersion/go-smtp=v${GO_SMTP_VERSION}"' \
    'the Caddy go-smtp effective version assertion'
require_literal \
    "grep -A1 -F \"\$(printf 'dep\\t%s\\t' \"\${module}\")\"" \
    'the Caddy dependency row selection for effective version checks'
require_literal \
    "grep -F \"\$(printf '=>\\t%s\\t%s\\t' \"\${module}\" \"\${version}\")\" || exit 1;" \
    'the Caddy effective replacement version check and failure propagation'
require_literal \
    'golang.org/x/text=golang.org/x/text@v${X_TEXT_VERSION}' \
    'the Caddy x/text security override'
require_literal \
    'grep -Eq "golang\.org/x/text[[:space:]]+v${X_TEXT_VERSION}"' \
    'the Caddy x/text module verification'
require_literal \
    'https://codeload.github.com/deepseek-ai/deepseek-harness/tar.gz/${DSH_SOURCE_COMMIT}' \
    'the DeepSeek Harness source archive URL tied to DSH_SOURCE_COMMIT'
require_literal \
    '--checksum=sha256:${DSH_SOURCE_ARCHIVE_SHA256}' \
    'the DeepSeek Harness source archive checksum tied to DSH_SOURCE_ARCHIVE_SHA256'
require_literal \
    'npm_execpath="$(command -v pnpm)" DSH_CLIENT_COMMIT_HASH="${DSH_SOURCE_COMMIT}" CI=true pnpm exec tsx scripts/release/pack.ts --family dsh --out /tmp/dsh-pack/dsh' \
    'the DeepSeek Harness dsh release pack invocation with pnpm lifecycle metadata'
require_literal \
    'npm_execpath="$(command -v pnpm)" DSH_CLIENT_COMMIT_HASH="${DSH_SOURCE_COMMIT}" CI=true pnpm exec tsx scripts/release/pack.ts --family vendor --out /tmp/dsh-pack/vendor' \
    'the DeepSeek Harness vendor release pack invocation with pnpm lifecycle metadata'
require_literal \
    'node /tmp/install-dsh-runtime.mjs' \
    'the DeepSeek Harness local runtime dependency closure installer'
require_literal \
    'chmod 0755 /opt/pnpm/bin/pnpm.mjs /opt/pnpm/bin/pnpx.mjs' \
    'the executable pnpm entrypoints after bundle extraction'
require_literal \
    'npm install-scripts approve fs-ext' \
    'the explicit fs-ext native install-script approval'
require_literal \
    'npm rebuild --foreground-scripts koffi node-pty fs-ext' \
    'the native dependency rebuild including fs-ext'
require_literal \
    "if find node_modules -type d -path '*/fs-ext' -print -quit | grep -q .; then" \
    'the conditional fs-ext compatibility guard'
require_literal \
    "npm rebuild --foreground-scripts koffi node-pty;" \
    'the native dependency rebuild for releases without fs-ext'
require_literal \
    "@deepseek-ai/node-addon-system/flock" \
    'the node-addon-system native lock probe'
require_literal \
    '"${DSH_SOURCE_ARCHIVE_SHA256}" /tmp/dsh-source.tar.gz | sha256sum -c -' \
    'the DeepSeek Harness source archive checksum verification'
require_literal \
    'https://codeload.github.com/rhysd/actionlint/tar.gz/refs/tags/v${ACTIONLINT_VERSION}' \
    'the actionlint source URL tied to ACTIONLINT_VERSION'
require_literal \
    'CGO_ENABLED=0 go build' \
    'the actionlint source build'
require_literal \
    '"${ACTIONLINT_SOURCE_SHA256}" /tmp/actionlint-source.tar.gz | sha256sum -c -' \
    'the actionlint source checksum verification'
require_literal \
    'https://github.com/mikefarah/yq/releases/download/v${YQ_VERSION}/yq_linux_${yq_arch}' \
    'the yq release URL tied to YQ_VERSION'
require_literal \
    'ruff_sha256="${RUFF_SHA256_AMD64}"' \
    'the amd64 Ruff checksum selection'
require_literal \
    'ruff_sha256="${RUFF_SHA256_ARM64}"' \
    'the arm64 Ruff checksum selection'
require_literal \
    'uv_sha256="${UV_SHA256_AMD64}"' \
    'the amd64 uv checksum selection'
require_literal \
    'uv_sha256="${UV_SHA256_ARM64}"' \
    'the arm64 uv checksum selection'
require_literal \
    'yq_sha256="${YQ_SHA256_AMD64}"' \
    'the amd64 yq checksum selection'
require_literal \
    'yq_sha256="${YQ_SHA256_ARM64}"' \
    'the arm64 yq checksum selection'
require_literal \
    '"${yq_sha256}" /tmp/yq | sha256sum -c -' \
    'the yq release checksum verification'
require_literal \
    'https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-${astral_arch}-unknown-linux-gnu.tar.gz' \
    'the uv release URL tied to UV_VERSION'
require_literal \
    '"${uv_sha256}" /tmp/uv.tar.gz | sha256sum -c -' \
    'the uv release checksum verification'
require_literal \
    'https://github.com/astral-sh/ruff/releases/download/${RUFF_VERSION}/ruff-${astral_arch}-unknown-linux-gnu.tar.gz' \
    'the Ruff release URL tied to RUFF_VERSION'
require_literal \
    '"${ruff_sha256}" /tmp/ruff.tar.gz | sha256sum -c -' \
    'the Ruff release checksum verification'

if grep -nE -- '(:latest|refs/heads/(main|master)|@(main|master))' "${dockerfile}" >/dev/null; then
    fail 'Dockerfile contains a forbidden floating source reference'
fi

if (( failures > 0 )); then
    printf '[component-pins] FAIL: %d contract violation(s)\n' "${failures}" >&2
    exit 1
fi

printf '[component-pins] PASS: locked component versions, checksums, and Dockerfile consumers are consistent\n'

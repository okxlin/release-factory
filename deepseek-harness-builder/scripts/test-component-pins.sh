#!/usr/bin/env bash
set -Eeuo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
checker="${script_dir}/check-component-pins.sh"
source_dockerfile="${script_dir}/../image/Dockerfile"
source_components="${script_dir}/../image/components.lock.json"
source_metadata="${script_dir}/../image/dsh-source.json"
source_python_requirements="${script_dir}/../image/python-requirements.lock"
node_digest="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["build_args"]["NODE_IMAGE"].split("@sha256:")[1])' "${source_components}")"
tmp_dir="$(mktemp -d /tmp/deepseek-harness-component-pins.XXXXXX)"

cleanup() {
    rm -rf -- "${tmp_dir}"
}
trap cleanup EXIT

fail() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

expect_failure() {
    local name="$1"
    local dockerfile="$2"
    local expected_message="$3"
    local output="${tmp_dir}/${name}.output"

    if bash "${checker}" --dockerfile "${dockerfile}" \
        --components-file "${4:-${source_components}}" --source-file "${5:-${source_metadata}}" \
        --python-requirements-file "${6:-${source_python_requirements}}" >"${output}" 2>&1; then
        fail "${name}: checker unexpectedly passed"
    fi
    grep -Fq -- "${expected_message}" "${output}" \
        || fail "${name}: expected failure message was not emitted"
    printf '[component-pins-test] PASS: %s\n' "${name}"
}

baseline="${tmp_dir}/baseline.Dockerfile"
cp -- "${source_dockerfile}" "${baseline}"
bash "${checker}" --dockerfile "${baseline}"
printf '[component-pins-test] PASS: baseline Dockerfile\n'

caddy_release_line_components="${tmp_dir}/caddy-release-line.components.json"
caddy_wrong_line_components="${tmp_dir}/caddy-wrong-line.components.json"
python3 - "${source_components}" "${caddy_release_line_components}" "${caddy_wrong_line_components}" <<'PY'
import json
import sys
from pathlib import Path

components = json.loads(Path(sys.argv[1]).read_text())
pins = components["build_args"]
digest = pins["CADDY_IMAGE"].split("@sha256:")[1]
release_line = pins["CADDY_VERSION"].rsplit(".", 1)[0]
pins["CADDY_IMAGE"] = f"caddy:{release_line}-builder-alpine@sha256:{digest}"
Path(sys.argv[2]).write_text(json.dumps(components))
pins["CADDY_IMAGE"] = f"caddy:99.99-builder-alpine@sha256:{digest}"
Path(sys.argv[3]).write_text(json.dumps(components))
PY
bash "${checker}" --dockerfile "${baseline}" --components-file "${caddy_release_line_components}"
printf '[component-pins-test] PASS: digest-pinned Caddy release-line builder\n'
expect_failure 'caddy-wrong-release-line' "${baseline}" \
    'Caddy base-image tag 99.99-builder-alpine does not match ARG CADDY_VERSION' "${caddy_wrong_line_components}"

missing_x_mod_pin="${tmp_dir}/missing-x-mod-pin.Dockerfile"
cp -- "${source_dockerfile}" "${missing_x_mod_pin}"
sed -i '/^ARG X_MOD_VERSION$/d' "${missing_x_mod_pin}"
expect_failure 'missing-x-mod-pin' "${missing_x_mod_pin}" 'required ARG X_MOD_VERSION is missing'

missing_x_crypto_pin="${tmp_dir}/missing-x-crypto-pin.Dockerfile"
cp -- "${source_dockerfile}" "${missing_x_crypto_pin}"
sed -i '/^ARG X_CRYPTO_VERSION$/d' "${missing_x_crypto_pin}"
expect_failure 'missing-x-crypto-pin' "${missing_x_crypto_pin}" 'required ARG X_CRYPTO_VERSION is missing'

for pin in GO_SMTP_VERSION OTEL_VERSION OTEL_SDK_LOG_VERSION; do
    missing_pin="${tmp_dir}/missing-caddy-${pin}.Dockerfile"
    cp -- "${source_dockerfile}" "${missing_pin}"
    sed -i "0,/^ARG ${pin}\$/s/^ARG ${pin}\$/# removed Caddy ARG/" "${missing_pin}"
    expect_failure "missing-caddy-${pin}" "${missing_pin}" "Caddy builder required ARG ${pin} is missing"

    missing_lock="${tmp_dir}/missing-${pin}.json"
    python3 - "${source_components}" "${missing_lock}" "${pin}" <<'PYLOCK'
import json, sys
from pathlib import Path
lock = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
del lock['build_args'][sys.argv[3]]
Path(sys.argv[2]).write_text(json.dumps(lock), encoding='utf-8')
PYLOCK
    expect_failure "missing-locked-${pin}" "${baseline}" "required locked ARG ${pin} is missing" "${missing_lock}"
done

for module in go.opentelemetry.io/otel go.opentelemetry.io/otel/sdk go.opentelemetry.io/otel/trace \
    go.opentelemetry.io/otel/sdk/log github.com/emersion/go-smtp; do
    case "${module}" in
        go.opentelemetry.io/otel/sdk/log) description='OpenTelemetry Logs SDK' ;;
        github.com/emersion/go-smtp) description='go-smtp' ;;
        *) description="${module}" ;;
    esac
    for check in override assertion; do
        if [[ "${check}" == override ]]; then
            expected='security override'
        else
            expected='effective version assertion'
        fi
        missing_check="${tmp_dir}/missing-${module//\//-}-${check}.Dockerfile"
        python3 - "${source_dockerfile}" "${missing_check}" "${module}" "${check}" <<'PYMODULE'
import sys
from pathlib import Path
source, target, module, check = sys.argv[1:]
lines = Path(source).read_text(encoding='utf-8').splitlines(keepends=True)
needle = module + '=' + (module + '@' if check == 'override' else '') + 'v${'
selected = [line for line in lines if needle in line]
assert len(selected) == 1, (module, check, selected)
Path(target).write_text(''.join(line for line in lines if needle not in line), encoding='utf-8')
PYMODULE
        expect_failure "missing-${module//\//-}-${check}" "${missing_check}" "the Caddy ${description} ${expected}"
    done
done

missing_effective_check="${tmp_dir}/missing-effective-replacement-check.Dockerfile"
cp -- "${source_dockerfile}" "${missing_effective_check}"
sed -i '/grep -F.*=>/d' "${missing_effective_check}"
expect_failure 'missing-effective-replacement-check' "${missing_effective_check}" \
    'the Caddy effective replacement version check and failure propagation'

python3 - "${source_dockerfile}" "${source_components}" "${tmp_dir}" <<'PYGOINFO'
import json, os, subprocess, sys
from pathlib import Path
source, lock_path, directory = map(Path, sys.argv[1:])
content = source.read_text(encoding='utf-8')
start = content.index('    && for module_version in \\\n')
end = content.index('       done \\\n', start) + len('       done')
program = content[start:end].removeprefix('    && ')
command = 'PATH="/usr/local/go/bin:${PATH}" go version -m ./caddy'
assert program.count(command) == 1
program = program.replace(command, 'cat "${GO_MODULE_FIXTURE}"')
pins = json.loads(lock_path.read_text(encoding='utf-8'))['build_args']
modules = [('go.opentelemetry.io/otel', 'OTEL_VERSION', '1.46.0'),
           ('go.opentelemetry.io/otel/sdk', 'OTEL_VERSION', '1.46.0'),
           ('go.opentelemetry.io/otel/trace', 'OTEL_VERSION', '1.46.0'),
           ('go.opentelemetry.io/otel/sdk/log', 'OTEL_SDK_LOG_VERSION', '0.22.0'),
           ('github.com/emersion/go-smtp', 'GO_SMTP_VERSION', '0.25.0')]
fixture = directory / 'caddy-go-buildinfo.txt'
env = {**os.environ, **pins, 'GO_MODULE_FIXTURE': str(fixture)}
rows = []
for module, pin, old in modules:
    rows += [f'\tdep\t{module}\tv{old}\th1:nominal',
             f'\t=>\t{module}\tv{pins[pin]}\th1:linked', '']
def verify(data, expected, label):
    fixture.write_text('\n'.join(data) + '\n', encoding='utf-8')
    result = subprocess.run(['sh', '-c', program], env=env, text=True, capture_output=True)
    assert (result.returncode == 0) == expected, (label, result.returncode, result.stdout, result.stderr)
    print('[component-pins-test] PASS: Caddy effective version ' + label)
verify(rows, True, 'fixed replacements of stale nominal dependencies')
for index, (module, pin, old) in enumerate(modules):
    for case in ('stale-replacement', 'version-prefix', 'missing-module', 'wrong-target'):
        changed = list(rows)
        if case == 'stale-replacement':
            changed[3 * index] = f'\tdep\t{module}\tv{pins[pin]}\th1:nominal'
            changed[3 * index + 1] = f'\t=>\t{module}\tv{old}\th1:linked'
        elif case == 'version-prefix':
            changed[3 * index + 1] = f'\t=>\t{module}\tv{pins[pin]}.1\th1:linked'
        elif case == 'missing-module':
            changed[3 * index:3 * index + 2] = []
        else:
            changed[3 * index + 1] = f'\t=>\t{module}/wrong\tv{pins[pin]}\th1:linked'
        verify(changed, False, module + ' rejects ' + case)
PYGOINFO

missing_x_net_override="${tmp_dir}/missing-x-net-override.Dockerfile"
cp -- "${source_dockerfile}" "${missing_x_net_override}"
sed -i '/--replace.*golang.org\/x\/net=/d' "${missing_x_net_override}"
expect_failure 'missing-x-net-override' "${missing_x_net_override}" 'the Caddy x/net security override'

missing_x_net_verification="${tmp_dir}/missing-x-net-verification.Dockerfile"
cp -- "${source_dockerfile}" "${missing_x_net_verification}"
sed -i '/grep -Eq.*x\/net.*X_NET_VERSION/d' "${missing_x_net_verification}"
expect_failure 'missing-x-net-verification' "${missing_x_net_verification}" 'the Caddy x/net module verification'

missing_go_jose_source="${tmp_dir}/missing-go-jose-source.Dockerfile"
cp -- "${source_dockerfile}" "${missing_go_jose_source}"
sed -i '/--replace.*go-jose\/v3@/d' "${missing_go_jose_source}"
expect_failure 'missing-go-jose-source' "${missing_go_jose_source}" 'the patched go-jose v3 source replacement'

missing_go_jose_regression="${tmp_dir}/missing-go-jose-regression.Dockerfile"
cp -- "${source_dockerfile}" "${missing_go_jose_regression}"
sed -i '/go test.*TestReleaseFactory/d' "${missing_go_jose_regression}"
expect_failure 'missing-go-jose-regression' "${missing_go_jose_regression}" 'the go-jose RSA/JWK behavior regressions before linking'

missing_go_jose_v4_override="${tmp_dir}/missing-go-jose-v4-override.Dockerfile"
cp -- "${source_dockerfile}" "${missing_go_jose_v4_override}"
sed -i '/--replace.*go-jose\/v4=/d' "${missing_go_jose_v4_override}"
expect_failure 'missing-go-jose-v4-override' "${missing_go_jose_v4_override}" 'the Caddy go-jose v4 security override'

missing_go_jose_v4_verification="${tmp_dir}/missing-go-jose-v4-verification.Dockerfile"
cp -- "${source_dockerfile}" "${missing_go_jose_v4_verification}"
sed -i '/grep -Eq.*go-jose\/v4.*GO_JOSE_VERSION/d' "${missing_go_jose_v4_verification}"
expect_failure 'missing-go-jose-v4-verification' "${missing_go_jose_v4_verification}" 'the Caddy go-jose v4 module verification'

missing_npm_pin="${tmp_dir}/missing-npm-pin.Dockerfile"
cp -- "${source_dockerfile}" "${missing_npm_pin}"
sed -i '/^ARG NPM_VERSION$/d' "${missing_npm_pin}"
expect_failure 'missing-npm-pin' "${missing_npm_pin}" 'required ARG NPM_VERSION is missing'

for pin in NPM_TAR_VERSION NPM_TAR_ARCHIVE_SHA256; do
    missing_pin="${tmp_dir}/missing-${pin}.Dockerfile"
    cp -- "${source_dockerfile}" "${missing_pin}"
    sed -i "/^ARG ${pin}\$/d" "${missing_pin}"
    expect_failure "missing-${pin}" "${missing_pin}" "required ARG ${pin} is missing"

    missing_lock="${tmp_dir}/missing-${pin}.json"
    python3 - "${source_components}" "${missing_lock}" "${pin}" <<'PYLOCK'
import json, sys
from pathlib import Path
lock = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
del lock['build_args'][sys.argv[3]]
Path(sys.argv[2]).write_text(json.dumps(lock), encoding='utf-8')
PYLOCK
    expect_failure "missing-locked-${pin}" "${baseline}" "required locked ARG ${pin} is missing" "${missing_lock}"
done

bad_npm_tar_checksum="${tmp_dir}/bad-npm-tar-checksum.json"
python3 - "${source_components}" "${bad_npm_tar_checksum}" <<'PYLOCK'
import json, sys
from pathlib import Path
lock = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
lock['build_args']['NPM_TAR_ARCHIVE_SHA256'] = 'not-a-checksum'
Path(sys.argv[2]).write_text(json.dumps(lock), encoding='utf-8')
PYLOCK
expect_failure 'bad-npm-tar-checksum' "${baseline}" \
    'ARG NPM_TAR_ARCHIVE_SHA256 must be a lowercase SHA-256 digest' "${bad_npm_tar_checksum}"

wrong_npm_tar_checksum="${tmp_dir}/wrong-npm-tar-checksum.Dockerfile"
cp -- "${source_dockerfile}" "${wrong_npm_tar_checksum}"
sed -i 's#^ADD --checksum=sha256:${NPM_TAR_ARCHIVE_SHA256}#ADD --checksum=sha256:0000000000000000000000000000000000000000000000000000000000000000#' "${wrong_npm_tar_checksum}"
expect_failure 'wrong-npm-tar-checksum' "${wrong_npm_tar_checksum}" \
    'npm tar ADD checksum must match NPM_TAR_ARCHIVE_SHA256'

wrong_npm_tar_url="${tmp_dir}/wrong-npm-tar-url.Dockerfile"
cp -- "${source_dockerfile}" "${wrong_npm_tar_url}"
sed -i 's#https://registry.npmjs.org/tar/-/tar-${NPM_TAR_VERSION}.tgz#https://registry.npmjs.org/tar/-/tar-0.0.0.tgz#' "${wrong_npm_tar_url}"
expect_failure 'wrong-npm-tar-url' "${wrong_npm_tar_url}" 'unrecognized remote ADD URL'

for gate in patch-npm-tar test-npm-tar test-npm-tar-input; do
    missing_gate="${tmp_dir}/missing-${gate}.Dockerfile"
    cp -- "${source_dockerfile}" "${missing_gate}"
    sed -i "s#node /tmp/${gate}\.mjs /opt/npm#node /tmp/omitted-${gate}.mjs /opt/npm#" "${missing_gate}"
    case "${gate}" in
        patch-npm-tar) description='the reviewed npm tar consumer migration' ;;
        test-npm-tar) description='the executed npm tar compatibility tests' ;;
        test-npm-tar-input) description='the executed npm tar stream completion tests' ;;
    esac
    expect_failure "missing-${gate}" "${missing_gate}" "${description}"
done

missing_npm_tar_helper="${tmp_dir}/missing-npm-tar-helper.Dockerfile"
cp -- "${source_dockerfile}" "${missing_npm_tar_helper}"
sed -i 's#COPY scripts/npm-tar-input.cjs #COPY scripts/omitted-npm-tar-input.cjs #' "${missing_npm_tar_helper}"
expect_failure 'missing-npm-tar-helper' "${missing_npm_tar_helper}" 'the npm tar stream completion helper'

missing_actionlint_pin="${tmp_dir}/missing-actionlint-pin.Dockerfile"
cp -- "${source_dockerfile}" "${missing_actionlint_pin}"
sed -i '/^ARG ACTIONLINT_VERSION$/d' "${missing_actionlint_pin}"
expect_failure 'missing-actionlint-pin' "${missing_actionlint_pin}" 'required ARG ACTIONLINT_VERSION is missing'

bad_uv_arch_checksum="${tmp_dir}/bad-uv-arch-checksum.Dockerfile"
cp -- "${source_dockerfile}" "${bad_uv_arch_checksum}"
python3 - "${source_components}" "${bad_uv_arch_checksum}.json" <<'PYLOCK'
import json, sys
lock=json.load(open(sys.argv[1])); lock['build_args']['UV_SHA256_ARM64']='deadbeef'
open(sys.argv[2], 'w').write(json.dumps(lock))
PYLOCK
expect_failure 'bad-uv-arch-checksum' "${bad_uv_arch_checksum}" 'ARG UV_SHA256_ARM64 must be a lowercase SHA-256 digest' "${bad_uv_arch_checksum}.json"

bad_actionlint_source_checksum="${tmp_dir}/bad-actionlint-source-checksum.Dockerfile"
cp -- "${source_dockerfile}" "${bad_actionlint_source_checksum}"
python3 - "${source_components}" "${bad_actionlint_source_checksum}.json" <<'PYLOCK'
import json, sys
lock=json.load(open(sys.argv[1])); lock['build_args']['ACTIONLINT_SOURCE_SHA256']='deadbeef'
open(sys.argv[2], 'w').write(json.dumps(lock))
PYLOCK
expect_failure 'bad-actionlint-source-checksum' "${bad_actionlint_source_checksum}" 'ARG ACTIONLINT_SOURCE_SHA256 must be a lowercase SHA-256 digest' "${bad_actionlint_source_checksum}.json"

missing_actionlint_source_verification="${tmp_dir}/missing-actionlint-source-verification.Dockerfile"
cp -- "${source_dockerfile}" "${missing_actionlint_source_verification}"
sed -i '/ACTIONLINT_SOURCE_SHA256.*sha256sum -c/d' "${missing_actionlint_source_verification}"
expect_failure 'missing-actionlint-source-verification' "${missing_actionlint_source_verification}" 'the actionlint source checksum verification'

restored_rust_stage="${tmp_dir}/restored-rust-stage.Dockerfile"
cp -- "${source_dockerfile}" "${restored_rust_stage}"
printf '\nFROM rust:1.97.1-slim-trixie@sha256:%s AS compiler\n' "${node_digest:-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa}" >> "${restored_rust_stage}"
expect_failure 'restored-rust-stage' "${restored_rust_stage}" 'Dockerfile must not use a Rust base image'

floating_node="${tmp_dir}/floating-node.Dockerfile"
cp -- "${source_dockerfile}" "${floating_node}"
sed -i '0,/^FROM ${NODE_IMAGE}/s#${NODE_IMAGE}#node:latest@sha256:'"${node_digest}"'#' "${floating_node}"
expect_failure 'floating-node' "${floating_node}" 'floating base-image tag is forbidden'

inconsistent_pnpm="${tmp_dir}/inconsistent-pnpm.Dockerfile"
cp -- "${source_dockerfile}" "${inconsistent_pnpm}"
sed -i '0,/^ARG PNPM_VERSION$/s/^ARG PNPM_VERSION$/ARG PNPM_VERSION=99.99.99/' "${inconsistent_pnpm}"
expect_failure 'inconsistent-pnpm' "${inconsistent_pnpm}" 'ARG PNPM_VERSION default belongs in the component lock'

inconsistent_pytest="${tmp_dir}/inconsistent-pytest.json"
python3 - "${source_components}" "${inconsistent_pytest}" <<'PYLOCK'
import json, sys
lock = json.load(open(sys.argv[1], encoding='utf-8'))
lock['build_args']['PYTEST_VERSION'] = '99.0.0'
with open(sys.argv[2], 'w', encoding='utf-8') as output:
    json.dump(lock, output)
PYLOCK
expect_failure 'inconsistent-pytest' "${baseline}" 'Python requirements lock must pin pytest==99.0.0' "${inconsistent_pytest}"

unhashed_python="${tmp_dir}/unhashed-python.lock"
printf 'pytest==9.1.1\n' >"${unhashed_python}"
expect_failure 'unhashed-python' "${baseline}" 'Python requirements must use exact versions and SHA-256 hashes' \
    "${source_components}" "${source_metadata}" "${unhashed_python}"

mixed_case_arg="${tmp_dir}/mixed-case-arg.Dockerfile"
cp -- "${source_dockerfile}" "${mixed_case_arg}"
sed -i '0,/^ARG PNPM_VERSION$/s/^ARG PNPM_VERSION$/aRg PNPM_VERSION=99.99.99/' "${mixed_case_arg}"
expect_failure 'mixed-case-arg' "${mixed_case_arg}" 'ARG PNPM_VERSION default belongs in the component lock'

bad_checksum="${tmp_dir}/bad-checksum.Dockerfile"
cp -- "${source_dockerfile}" "${bad_checksum}"
sed -i 's#^ADD --checksum=sha256:${DSH_SOURCE_ARCHIVE_SHA256}#ADD --checksum=sha256:deadbeef#' "${bad_checksum}"
expect_failure 'bad-checksum' "${bad_checksum}" 'remote ADD must use a lowercase SHA-256 checksum'

mixed_case_add="${tmp_dir}/mixed-case-add.Dockerfile"
cp -- "${source_dockerfile}" "${mixed_case_add}"
sed -i 's#^ADD --checksum=sha256:${DSH_SOURCE_ARCHIVE_SHA256}#aDd --checksum=sha256:deadbeef#' "${mixed_case_add}"
expect_failure 'mixed-case-add' "${mixed_case_add}" 'remote ADD must use a lowercase SHA-256 checksum'

local_bad_checksum="${tmp_dir}/local-bad-checksum.Dockerfile"
cp -- "${source_dockerfile}" "${local_bad_checksum}"
sed -i '2iADD --checksum=sha256:deadbeef package.json /tmp/package.json' "${local_bad_checksum}"
expect_failure 'local-bad-checksum' "${local_bad_checksum}" 'ADD checksum must be lowercase sha256:<64-hex>'

dsh_default="${tmp_dir}/dsh-default.Dockerfile"
cp -- "${source_dockerfile}" "${dsh_default}"
sed -i '0,/^ARG DSH_VERSION$/s/^ARG DSH_VERSION$/ARG DSH_VERSION=unexpected-value/' "${dsh_default}"
expect_failure 'dsh-default' "${dsh_default}" 'ARG DSH_VERSION default belongs in the component lock'

platform_floating="${tmp_dir}/platform-floating.Dockerfile"
cp -- "${source_dockerfile}" "${platform_floating}"
[[ "${node_digest}" =~ ^[a-f0-9]{64}$ ]] || fail 'failed to find the pinned Node digest'
printf '\nFROM --platform=linux/amd64 node:main@sha256:%s AS unchecked-platform-stage\n' "${node_digest}" >> "${platform_floating}"
expect_failure 'platform-floating' "${platform_floating}" 'floating base-image tag is forbidden'

mixed_case_from="${tmp_dir}/mixed-case-from.Dockerfile"
cp -- "${source_dockerfile}" "${mixed_case_from}"
printf '\nfRoM --platform=linux/amd64 node:main@sha256:%s aS unchecked-mixed-case-stage\n' "${node_digest}" >> "${mixed_case_from}"
expect_failure 'mixed-case-from' "${mixed_case_from}" 'floating base-image tag is forbidden'

aliased_node="${tmp_dir}/aliased-node.Dockerfile"
cp -- "${source_dockerfile}" "${aliased_node}"
printf '\nFROM docker.io/library/node:99.99.99-trixie-slim@sha256:%s AS aliased-node-stage\n' "${node_digest}" >> "${aliased_node}"
expect_failure 'aliased-node' "${aliased_node}" 'Node base-image tag 99.99.99-trixie-slim does not match the other Node stages'

mismatched_source="${tmp_dir}/mismatched-source.Dockerfile"
cp -- "${source_dockerfile}" "${mismatched_source}"
sed -i 's#https://codeload.github.com/docker/cli/tar.gz/refs/tags/v[^[:space:]]*#https://codeload.github.com/docker/cli/tar.gz/refs/tags/v0.0.0#' "${mismatched_source}"
expect_failure 'mismatched-source' "${mismatched_source}" 'unrecognized remote ADD URL'

missing_dsh_pack_lifecycle="${tmp_dir}/missing-dsh-pack-lifecycle.Dockerfile"
cp -- "${source_dockerfile}" "${missing_dsh_pack_lifecycle}"
sed -i 's#npm_execpath="$(command -v pnpm)" DSH_CLIENT_COMMIT_HASH="${DSH_SOURCE_COMMIT}" CI=true pnpm exec tsx scripts/release/pack.ts --family dsh#DSH_CLIENT_COMMIT_HASH="${DSH_SOURCE_COMMIT}" CI=true pnpm exec tsx scripts/release/pack.ts --family dsh#' "${missing_dsh_pack_lifecycle}"
expect_failure 'missing-dsh-pack-lifecycle' "${missing_dsh_pack_lifecycle}" 'the DeepSeek Harness dsh release pack invocation with pnpm lifecycle metadata'

missing_vendor_pack_lifecycle="${tmp_dir}/missing-vendor-pack-lifecycle.Dockerfile"
cp -- "${source_dockerfile}" "${missing_vendor_pack_lifecycle}"
sed -i 's#npm_execpath="$(command -v pnpm)" DSH_CLIENT_COMMIT_HASH="${DSH_SOURCE_COMMIT}" CI=true pnpm exec tsx scripts/release/pack.ts --family vendor#DSH_CLIENT_COMMIT_HASH="${DSH_SOURCE_COMMIT}" CI=true pnpm exec tsx scripts/release/pack.ts --family vendor#' "${missing_vendor_pack_lifecycle}"
expect_failure 'missing-vendor-pack-lifecycle' "${missing_vendor_pack_lifecycle}" 'the DeepSeek Harness vendor release pack invocation with pnpm lifecycle metadata'

missing_runtime_closure="${tmp_dir}/missing-runtime-closure.Dockerfile"
cp -- "${source_dockerfile}" "${missing_runtime_closure}"
sed -i 's#node /tmp/install-dsh-runtime.mjs#npm install --ignore-scripts#' "${missing_runtime_closure}"
expect_failure 'missing-runtime-closure' "${missing_runtime_closure}" 'the DeepSeek Harness local runtime dependency closure installer'

missing_fs_ext_guard="${tmp_dir}/missing-fs-ext-guard.Dockerfile"
cp -- "${source_dockerfile}" "${missing_fs_ext_guard}"
sed -i "/if find node_modules -type d -path '\*\/fs-ext' -print -quit | grep -q .; then/d" "${missing_fs_ext_guard}"
expect_failure 'missing-fs-ext-guard' "${missing_fs_ext_guard}" 'the conditional fs-ext compatibility guard'

missing_node_addon_probe="${tmp_dir}/missing-node-addon-probe.Dockerfile"
cp -- "${source_dockerfile}" "${missing_node_addon_probe}"
sed -i '/@deepseek-ai\/node-addon-system\/flock/d' "${missing_node_addon_probe}"
expect_failure 'missing-node-addon-probe' "${missing_node_addon_probe}" 'the node-addon-system native lock probe'

missing_x_text_verification="${tmp_dir}/missing-x-text-verification.Dockerfile"
cp -- "${source_dockerfile}" "${missing_x_text_verification}"
sed -i '/grep -Eq.*x\/text.*X_TEXT_VERSION/d' "${missing_x_text_verification}"
expect_failure 'missing-x-text-verification' "${missing_x_text_verification}" 'the Caddy x/text module verification'

missing_saml_override="${tmp_dir}/missing-saml-override.Dockerfile"
cp -- "${source_dockerfile}" "${missing_saml_override}"
sed -i '/--replace.*github.com\/crewjam\/saml/d' "${missing_saml_override}"
expect_failure 'missing-saml-override' "${missing_saml_override}" 'the Caddy SAML security override'

missing_saml_regression="${tmp_dir}/missing-saml-regression.Dockerfile"
cp -- "${source_dockerfile}" "${missing_saml_regression}"
sed -i '/-count=1.*TestReleaseFactorySAML/d' "${missing_saml_regression}"
expect_failure 'missing-saml-regression' "${missing_saml_regression}" 'the real SAML assertion regressions'

missing_saml_receipt="${tmp_dir}/missing-saml-receipt.Dockerfile"
cp -- "${source_dockerfile}" "${missing_saml_receipt}"
sed -i '/sha256sum saml-assertions_test.go/d' "${missing_saml_receipt}"
expect_failure 'missing-saml-receipt' "${missing_saml_receipt}" 'the SAML assertion regression receipt'

for version in 0.1.5 0.1.5-rc.2; do
    metadata="${tmp_dir}/source-${version}.json"
    python3 - "${source_metadata}" "${metadata}" "${version}" <<'PYSOURCE'
import json, sys
source=json.load(open(sys.argv[1])); source['version']=sys.argv[3]; source['ref']='dsh-v'+sys.argv[3]
open(sys.argv[2], 'w').write(json.dumps(source))
PYSOURCE
    bash "${checker}" --source-file "${metadata}"
    printf '[component-pins-test] PASS: stable/prerelease source version %s needs no Dockerfile edit\n' "${version}"
done

python3 - "${source_components}" "${tmp_dir}/component-update.json" <<'PYLOCK'
import json, sys
lock=json.load(open(sys.argv[1])); args=lock['build_args']
args['PNPM_VERSION']='99.99.99'; args['PNPM_ARCHIVE_SHA256']='a'*64
args['NODE_IMAGE']=args['NODE_IMAGE'].split('@sha256:')[0]+'@sha256:'+'b'*64
open(sys.argv[2], 'w').write(json.dumps(lock))
PYLOCK
bash "${checker}" --components-file "${tmp_dir}/component-update.json"
printf '[component-pins-test] PASS: component version, archive hash, and image digest update only the lock file\n'

python3 "${script_dir}/component-inputs.py" --github-output "${tmp_dir}/github-output" > "${tmp_dir}/local-inputs"
sed -n '/^build_args<<COMPONENT_INPUTS$/,/^COMPONENT_INPUTS$/p' "${tmp_dir}/github-output" | sed '1d;$d' > "${tmp_dir}/ci-inputs"
cmp "${tmp_dir}/local-inputs" "${tmp_dir}/ci-inputs"
printf '[component-pins-test] PASS: local and CI resolve identical build arguments\n'

python3 - "${script_dir}/component-inputs.py" "${source_metadata}" "${tmp_dir}" <<'PYINVALID'
import json, pathlib, subprocess, sys
script, original, directory = sys.argv[1:]
source=json.load(open(original))
for field, value in [('version', '0.1'), ('version', '0.1.5-01'), ('repository', 'other/project'),
                     ('archiveUrl', 'https://codeload.github.com/deepseek-ai/deepseek-harness/tar.gz/refs/tags/'+source['ref']),
                     ('archiveSha256', 'deadbeef'), ('commit', 'main')]:
    invalid=pathlib.Path(directory)/'invalid-source.json'
    invalid.write_text(json.dumps({**source, field:value}))
    result=subprocess.run([sys.executable,script,'--source-file',str(invalid)],capture_output=True,text=True)
    assert result.returncode==2, (field, value, result.stdout)
    print('[component-pins-test] PASS: reject invalid source '+field+'='+value)
PYINVALID

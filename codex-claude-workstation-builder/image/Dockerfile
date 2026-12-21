# codex-claude-workstation Dockerfile v2
# Ubuntu 24.04 base, linux/amd64 and linux/arm64
ARG GO_TOOLS_IMAGE=docker.io/library/golang:1.27.5-bookworm@sha256:d545147393d9f53226bb60624f0f53a6173493c9d3eb456ec800e15b9152036e
FROM ${GO_TOOLS_IMAGE} AS workstation-go-tools
ARG ACTIONLINT_VERSION=1.7.12
ARG ACTIONLINT_SOURCE_SHA256=454800bd4f854592bcfe79b161f71d56e35940eb7016e48a26dd356adc9d400a
COPY build-workstation-go-tools.sh /tmp/build-workstation-go-tools.sh
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    ACTIONLINT_VERSION="${ACTIONLINT_VERSION}" ACTIONLINT_SOURCE_SHA256="${ACTIONLINT_SOURCE_SHA256}" \
    bash /tmp/build-workstation-go-tools.sh all

FROM ubuntu:24.04

COPY --from=workstation-go-tools /out/bin/ /usr/local/bin/
COPY --from=workstation-go-tools /out/cli-plugins/ /usr/libexec/docker/cli-plugins/
COPY --from=workstation-go-tools /out/licenses/ /usr/share/doc/release-factory-go-tools/

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ARG TARGETARCH
ARG DEBIAN_FRONTEND=noninteractive
ARG NODE_MAJOR=24
ARG NPM_VERSION=12.2.3
ARG GO_VERSION=1.27.5
ARG GO_SHA256_AMD64=174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91
ARG GO_SHA256_ARM64=6646f0fca41f88090aef3ebbfc2b93a80b33c329f16f8a140302809eea0ebbdb
ARG RUST_VERSION=stable
ARG BUN_VERSION=latest
ARG DENO_VERSION=latest
ARG ACTIONLINT_VERSION=1.7.12
ARG CODE_SERVER_TAR_VERSION=8.1.12
# CI overrides these proxy inputs from the upstream resolver; defaults keep
# standalone local builds reproducible when no build arguments are supplied.
ARG MIHOMO_VERSION=1.19.35
ARG MIHOMO_SOURCE_REF=af0c8cd6fe314e01cad8bb6bfbe3df717262a1a0
ARG MIHOMO_SOURCE_SHA256=d30a404516000f336457e2e06af3b810b9296795e8ec5ff108da38fbb18b5715
ARG SING_BOX_VERSION=1.14.10
ARG SING_BOX_SOURCE_REF=b6687472371b340a3eb800beeba34d899c5df659
ARG SING_BOX_SOURCE_SHA256=a086893117f8f1605a875ddbf881690ca49860bc3d836b106ae41d17ad86e43c
ARG XRAY_VERSION=26.11.9
ARG XRAY_SOURCE_REF=676eaf66f8f05d4d558ee7a74b4736623d3feeb9
ARG XRAY_SOURCE_SHA256=adccbbb35f9efccae0884bfd46b9d439daee60aa543efa19e775799c74589bab
ARG PROXY_X_CRYPTO_VERSION=0.62.0
ARG PROXY_X_NET_VERSION=0.65.0
ARG PROXY_X_TEXT_VERSION=0.45.0
ARG PROXY_X_MOD_VERSION=0.44.0
ARG PROXY_GRPC_VERSION=1.85.0
# All three proxy builds share this pin; retain the resolver's argument name.
ARG MIHOMO_COMPRESS_VERSION=1.20.4
ARG SING_BOX_GO_JOSE_VERSION=4.1.9
ARG SING_BOX_CHI_VERSION=5.5.0
# DHCP has no stable tags; pin the reviewed fix separately from the resolver.
# https://github.com/advisories/GHSA-jp3c-6v3g-mpxv
ARG PROXY_DHCP_VERSION=0.0.0-20260719225207-c76316d4aa82
# Pin the reviewed DTLS security release before resolving either proxy graph.
# https://github.com/pion/dtls/releases/tag/v3.1.14
ARG PROXY_DTLS_VERSION=3.1.14
ARG PNPM_VERSION=latest
ARG YARN_VERSION=stable
ARG RUFF_VERSION=latest
ARG BLACK_VERSION=latest
ARG MYPY_VERSION=latest
ARG CODE_SERVER_EXTENSIONS="anthropic.claude-code openai.chatgpt ms-python.python charliermarsh.ruff redhat.vscode-yaml tamasfe.even-better-toml editorconfig.editorconfig esbenp.prettier-vscode dbaeumer.vscode-eslint ms-azuretools.vscode-docker ms-ceintl.vscode-language-pack-zh-hans"

# ── Locale ──
ARG SECURITY_REFRESH=manual
RUN apt-get update && apt-get install -y locales \
    && locale-gen zh_CN.UTF-8 \
    && update-locale LANG=zh_CN.UTF-8 \
    && rm -rf /var/lib/apt/lists/*

# ── System packages ──
RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
    bat \
    bash \
    bind9-dnsutils \
    build-essential \
    bubblewrap \
    ca-certificates \
    clang \
    cmake \
    curl \
    diffutils \
    direnv \
    fd-find \
    file \
    fzf \
    gettext-base \
    git \
    git-lfs \
    gnupg \
    htop \
    httpie \
    iotop \
    iproute2 \
    iputils-ping \
    jq \
    less \
    libbz2-dev \
    libffi-dev \
    liblzma-dev \
    libreadline-dev \
    libsqlite3-dev \
    libssl-dev \
    lsof \
    mariadb-client \
    maven \
    mtr \
    ncdu \
    nethogs \
    net-tools \
    netcat-openbsd \
    openjdk-21-jdk-headless \
    openssh-client \
    openssl \
    patch \
    pigz \
    pipx \
    pkg-config \
    postgresql-client \
    pre-commit \
    procps \
    python3 \
    python3-dev \
    python3-pip \
    python3-pytest \
    python3-venv \
    redis-tools \
    ripgrep \
    rsync \
    shellcheck \
    shfmt \
    sqlite3 \
    strace \
    sudo \
    supervisor \
    tig \
    tini \
    tldr \
    tmux \
    tree \
    tzdata \
    uidmap \
    unzip \
    vim \
    wget \
    xz-utils \
    yamllint \
    zip \
    zstd \
    && rm -rf /var/lib/apt/lists/* \
    && ln -sf /usr/bin/fdfind /usr/local/bin/fd \
    && ln -sf /usr/bin/batcat /usr/local/bin/bat

# ── Node.js via NodeSource ──
RUN curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - \
    && apt-get install -y nodejs \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g "npm@${NPM_VERSION}"

# Backport Ubuntu's complete setuptools tree and wheel before pipx can seed it.
COPY setuptools-security/ /tmp/setuptools-security/
RUN setuptools_ubuntu_version=68.1.2-2ubuntu1.3 \
    && for setuptools_package in python3-setuptools python3-setuptools-whl python3-pkg-resources; do \
        test "$(dpkg-query -W -f='${Version}' "${setuptools_package}")" = "${setuptools_ubuntu_version}" || exit 1; \
    done \
    && python3 /tmp/setuptools-security/patch-setuptools-ubuntu68.py \
        --site-packages /usr/lib/python3/dist-packages \
        --wheel /usr/share/python-wheels/setuptools-68.1.2-py3-none-any.whl \
    && setuptools_checks="$(mktemp -d /tmp/release-factory-setuptools.XXXXXXXX)" \
    && python3 -B /tmp/setuptools-security/test-backports.py \
        --source-root /usr/lib/python3/dist-packages --work-root "${setuptools_checks}/system" --phase green \
    && python3 -B /tmp/setuptools-security/test-backports.py \
        --source-root /usr/share/python-wheels/setuptools-68.1.2-py3-none-any.whl \
        --work-root "${setuptools_checks}/wheel" --phase green \
    && rm -rf "${setuptools_checks}" /tmp/setuptools-security
COPY setuptools-security/UPSTREAM.md /usr/share/doc/setuptools-security/UPSTREAM.md

# ── Go ──
RUN dpkg_arch="$(dpkg --print-architecture)" \
    && case "${dpkg_arch}" in \
        amd64) go_arch="amd64"; go_sha256="${GO_SHA256_AMD64}" ;; \
        arm64) go_arch="arm64"; go_sha256="${GO_SHA256_ARM64}" ;; \
        *) echo "unsupported architecture for Go install: ${dpkg_arch}" >&2; exit 1 ;; \
    esac \
    && if [ "${GO_VERSION}" = "latest" ]; then \
        go_version="$(curl -fsSL 'https://go.dev/VERSION?m=text' | sed -n '1p')"; \
    else \
        go_version="go${GO_VERSION#go}"; \
    fi \
    && [[ "${go_version}" =~ ^go[0-9]+\.[0-9]+(\.[0-9]+)?$ ]] \
    && [[ "${go_sha256}" =~ ^[0-9a-fA-F]{64}$ ]] \
    && go_asset="${go_version}.linux-${go_arch}.tar.gz" \
    && curl -fsSL "https://go.dev/dl/${go_asset}" -o "/tmp/${go_asset}" \
    && printf '%s  %s\n' "${go_sha256}" "/tmp/${go_asset}" | sha256sum -c - \
    && tar -C /usr/local -xzf "/tmp/${go_asset}" \
    && rm "/tmp/${go_asset}" \
    && echo 'export PATH=/usr/local/go/bin:$PATH' > /etc/profile.d/go.sh

# ── Rust ──
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs -o /tmp/rustup-init.sh \
    && chmod +x /tmp/rustup-init.sh \
    && mkdir -p /opt/rust /home/dev \
    && CARGO_HOME=/opt/rust/cargo RUSTUP_HOME=/opt/rust/rustup /tmp/rustup-init.sh -y --default-toolchain "${RUST_VERSION}" \
    && rm /tmp/rustup-init.sh

# ── Bun ──
RUN curl --retry 3 --retry-all-errors --retry-delay 2 --connect-timeout 20 --max-time 120 \
        -fsSL https://bun.sh/install -o /tmp/release-factory-bun-install.sh \
    && if [ "${BUN_VERSION}" = "latest" ]; then set --; else set -- "bun-v${BUN_VERSION#v}"; fi \
    && for attempt in 1 2 3; do \
        if bash /tmp/release-factory-bun-install.sh "$@"; then break; fi; \
        if [ "${attempt}" -eq 3 ]; then exit 1; fi; \
        sleep "$((attempt * 5))"; \
       done \
    && rm /tmp/release-factory-bun-install.sh \
    && mv /root/.bun /opt/bun

# ── Deno ──
RUN if [ "${DENO_VERSION}" = "latest" ]; then \
        curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/opt/deno sh; \
    else \
        curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/opt/deno sh -s "v${DENO_VERSION#v}"; \
    fi

# ── uv / uvx ──
RUN curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh

# ── Python quality tools ──
RUN install_pipx_tool() { \
        local name="$1"; \
        local version="$2"; \
        if [ "${version}" = "latest" ]; then \
            PIPX_HOME=/opt/pipx PIPX_BIN_DIR=/usr/local/bin pipx install "${name}"; \
        else \
            PIPX_HOME=/opt/pipx PIPX_BIN_DIR=/usr/local/bin pipx install "${name}==${version}"; \
        fi; \
    }; \
    install_pipx_tool ruff "${RUFF_VERSION}" \
    && install_pipx_tool black "${BLACK_VERSION}" \
    && install_pipx_tool mypy "${MYPY_VERSION}"

# ── yq ──
RUN dpkg_arch="$(dpkg --print-architecture)" \
    && case "${dpkg_arch}" in \
        amd64) yq_arch="amd64" ;; \
        arm64) yq_arch="arm64" ;; \
        *) echo "unsupported architecture for yq install: ${dpkg_arch}" >&2; exit 1 ;; \
    esac \
    && curl --retry 3 --retry-all-errors --retry-delay 2 --connect-timeout 20 --max-time 120 \
        -fsSL "https://github.com/mikefarah/yq/releases/latest/download/yq_linux_${yq_arch}" -o /usr/local/bin/yq \
    && chmod +x /usr/local/bin/yq

# ── Proxy cores: Clash.Meta (mihomo), sing-box, Xray ──
# Build from immutable upstream source revisions so the Go security fixes are
# present in the binaries even when a release artifact lags behind its source.
RUN dpkg_arch="$(dpkg --print-architecture)" \
    && case "${dpkg_arch}" in \
        amd64) go_arch="amd64"; export GOAMD64=v1 ;; \
        arm64) go_arch="arm64"; unset GOAMD64 ;; \
        *) echo "unsupported architecture for proxy core build: ${dpkg_arch}" >&2; exit 1 ;; \
    esac \
    && export PATH="/usr/local/go/bin:${PATH}" CGO_ENABLED=0 GOOS=linux GOARCH="${go_arch}" GOTOOLCHAIN=local \
    && [[ "${MIHOMO_SOURCE_REF}" =~ ^[0-9a-fA-F]{40}$ ]] \
    && [[ "${SING_BOX_SOURCE_REF}" =~ ^[0-9a-fA-F]{40}$ ]] \
    && [[ "${XRAY_SOURCE_REF}" =~ ^[0-9a-fA-F]{40}$ ]] \
    && [[ "${MIHOMO_SOURCE_SHA256}" =~ ^[0-9a-fA-F]{64}$ ]] \
    && [[ "${SING_BOX_SOURCE_SHA256}" =~ ^[0-9a-fA-F]{64}$ ]] \
    && [[ "${XRAY_SOURCE_SHA256}" =~ ^[0-9a-fA-F]{64}$ ]] \
    && mihomo_version="${MIHOMO_VERSION#v}" \
    && sing_box_version="${SING_BOX_VERSION#v}" \
    && xray_version="${XRAY_VERSION#v}" \
    && mihomo_source_ref="${MIHOMO_SOURCE_REF#v}" \
    && sing_box_source_ref="${SING_BOX_SOURCE_REF#v}" \
    && xray_source_ref="${XRAY_SOURCE_REF#v}" \
    && mihomo_source_archive="/tmp/mihomo-${mihomo_source_ref}.tar.gz" \
    && sing_box_source_archive="/tmp/sing-box-${sing_box_source_ref}.tar.gz" \
    && xray_source_archive="/tmp/xray-${xray_source_ref}.tar.gz" \
    && mkdir -p /tmp/proxy-build/mihomo /tmp/proxy-build/sing-box /tmp/proxy-build/xray \
    && curl -fsSL "https://github.com/MetaCubeX/mihomo/archive/${mihomo_source_ref}.tar.gz" -o "${mihomo_source_archive}" \
    && printf '%s  %s\n' "${MIHOMO_SOURCE_SHA256}" "${mihomo_source_archive}" | sha256sum -c - \
    && curl -fsSL "https://github.com/SagerNet/sing-box/archive/${sing_box_source_ref}.tar.gz" -o "${sing_box_source_archive}" \
    && printf '%s  %s\n' "${SING_BOX_SOURCE_SHA256}" "${sing_box_source_archive}" | sha256sum -c - \
    && curl -fsSL "https://github.com/XTLS/Xray-core/archive/${xray_source_ref}.tar.gz" -o "${xray_source_archive}" \
    && printf '%s  %s\n' "${XRAY_SOURCE_SHA256}" "${xray_source_archive}" | sha256sum -c - \
    && tar -xzf "${mihomo_source_archive}" --strip-components=1 -C /tmp/proxy-build/mihomo \
    && tar -xzf "${sing_box_source_archive}" --strip-components=1 -C /tmp/proxy-build/sing-box \
    && tar -xzf "${xray_source_archive}" --strip-components=1 -C /tmp/proxy-build/xray \
    && export GOMODCACHE=/tmp/proxy-build/go-modcache GOCACHE=/tmp/proxy-build/go-cache \
    && build_time="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    && (cd /tmp/proxy-build/mihomo \
        && go mod edit \
            -require="github.com/klauspost/compress@v${MIHOMO_COMPRESS_VERSION}" \
            -require="github.com/insomniacslk/dhcp@v${PROXY_DHCP_VERSION}" \
            -require="golang.org/x/crypto@v${PROXY_X_CRYPTO_VERSION}" \
            -require="golang.org/x/net@v${PROXY_X_NET_VERSION}" \
            -require="golang.org/x/text@v${PROXY_X_TEXT_VERSION}" \
            -require="golang.org/x/mod@v${PROXY_X_MOD_VERSION}" \
            -require="google.golang.org/grpc@v${PROXY_GRPC_VERSION}" \
        && go mod tidy \
        && go build -tags with_gvisor -trimpath \
            -ldflags "-X github.com/metacubex/mihomo/constant.Version=${mihomo_version} -X github.com/metacubex/mihomo/constant.BuildTime=${build_time} -w -s -buildid=" \
            -o /tmp/proxy-build/mihomo-bin .) \
    && sing_box_tags="$(tr -d '\n' < /tmp/proxy-build/sing-box/release/DEFAULT_BUILD_TAGS_OTHERS)" \
    && sing_box_ldflags="$(cat /tmp/proxy-build/sing-box/release/LDFLAGS)" \
    && (cd /tmp/proxy-build/sing-box \
        && go mod edit \
            -require="github.com/klauspost/compress@v${MIHOMO_COMPRESS_VERSION}" \
            -require="github.com/pion/dtls/v3@v${PROXY_DTLS_VERSION}" \
            -require="github.com/go-jose/go-jose/v4@v${SING_BOX_GO_JOSE_VERSION}" \
            -require="github.com/go-chi/chi/v5@v${SING_BOX_CHI_VERSION}" \
            -require="github.com/insomniacslk/dhcp@v${PROXY_DHCP_VERSION}" \
            -require="golang.org/x/crypto@v${PROXY_X_CRYPTO_VERSION}" \
            -require="golang.org/x/net@v${PROXY_X_NET_VERSION}" \
            -require="golang.org/x/text@v${PROXY_X_TEXT_VERSION}" \
            -require="golang.org/x/mod@v${PROXY_X_MOD_VERSION}" \
            -require="google.golang.org/grpc@v${PROXY_GRPC_VERSION}" \
        && go mod tidy \
        && go build -trimpath -tags "${sing_box_tags}" \
            -ldflags "${sing_box_ldflags} -X github.com/sagernet/sing-box/constant.Version=${sing_box_version} -s -w -buildid=" \
            -o /tmp/proxy-build/sing-box-bin ./cmd/sing-box) \
    && (cd /tmp/proxy-build/xray \
        && go mod edit \
            -require="github.com/klauspost/compress@v${MIHOMO_COMPRESS_VERSION}" \
            -require="github.com/pion/dtls/v3@v${PROXY_DTLS_VERSION}" \
            -require="golang.org/x/crypto@v${PROXY_X_CRYPTO_VERSION}" \
            -require="golang.org/x/net@v${PROXY_X_NET_VERSION}" \
            -require="golang.org/x/text@v${PROXY_X_TEXT_VERSION}" \
            -require="golang.org/x/mod@v${PROXY_X_MOD_VERSION}" \
            -require="google.golang.org/grpc@v${PROXY_GRPC_VERSION}" \
        && go mod tidy \
        && go build -trimpath -buildvcs=false -ldflags '-s -w -buildid=' \
            -o /tmp/proxy-build/xray-bin ./main) \
    && install -m 0755 /tmp/proxy-build/mihomo-bin /usr/local/bin/mihomo \
    && install -m 0755 /tmp/proxy-build/sing-box-bin /usr/local/bin/sing-box \
    && install -Dm 0644 /tmp/proxy-build/sing-box/LICENSE /usr/share/doc/sing-box/LICENSE \
    && install -Dm 0644 "${GOMODCACHE}/github.com/go-chi/chi/v5@v${SING_BOX_CHI_VERSION}/LICENSE" /usr/share/doc/release-factory-go-tools/sing-box-chi.LICENSE \
    && test -s /usr/share/doc/release-factory-go-tools/sing-box-chi.LICENSE \
    && for module in "crypto@v${PROXY_X_CRYPTO_VERSION}" "net@v${PROXY_X_NET_VERSION}" \
        "text@v${PROXY_X_TEXT_VERSION}" "mod@v${PROXY_X_MOD_VERSION}"; do \
        install -Dm 0644 "${GOMODCACHE}/golang.org/x/${module}/LICENSE" \
            "/usr/share/doc/release-factory-go-tools/x-${module%@*}.LICENSE" \
            && test -s "/usr/share/doc/release-factory-go-tools/x-${module%@*}.LICENSE" || exit 1; \
    done \
    && install -Dm 0644 "${GOMODCACHE}/github.com/klauspost/compress@v${MIHOMO_COMPRESS_VERSION}/LICENSE" /usr/share/doc/release-factory-go-tools/compress.LICENSE \
    && test -s /usr/share/doc/release-factory-go-tools/compress.LICENSE \
    && install -Dm 0644 "${GOMODCACHE}/github.com/insomniacslk/dhcp@v${PROXY_DHCP_VERSION}/LICENSE" /usr/share/doc/release-factory-go-tools/dhcp.LICENSE \
    && test -s /usr/share/doc/release-factory-go-tools/dhcp.LICENSE \
    && install -Dm 0644 "${GOMODCACHE}/github.com/pion/dtls/v3@v${PROXY_DTLS_VERSION}/LICENSE" /usr/share/doc/release-factory-go-tools/dtls.LICENSE \
    && test -s /usr/share/doc/release-factory-go-tools/dtls.LICENSE \
    && install -Dm 0644 "${GOMODCACHE}/github.com/pion/transport/v5@v5.0.0/LICENSE" /usr/share/doc/release-factory-go-tools/dtls-transport.LICENSE \
    && test -s /usr/share/doc/release-factory-go-tools/dtls-transport.LICENSE \
    && install -m 0755 /tmp/proxy-build/xray-bin /usr/local/bin/xray \
    && ln -sf /usr/local/bin/mihomo /usr/local/bin/clash-meta \
    && for binary in mihomo sing-box xray; do \
        go version -m "/usr/local/bin/${binary}" | grep -Fq $'\tdep\tgithub.com/klauspost/compress\tv'"${MIHOMO_COMPRESS_VERSION}"$'\t' || { echo "${binary} has an unexpected compress version" >&2; exit 1; }; \
        go version -m "/usr/local/bin/${binary}" | grep -Fq $'\tdep\tgolang.org/x/crypto\tv'"${PROXY_X_CRYPTO_VERSION}" || { echo "${binary} has an unexpected x/crypto version" >&2; exit 1; }; \
        go version -m "/usr/local/bin/${binary}" | grep -Fq $'\tdep\tgolang.org/x/net\tv'"${PROXY_X_NET_VERSION}" || { echo "${binary} has an unexpected x/net version" >&2; exit 1; }; \
        go version -m "/usr/local/bin/${binary}" | grep -Fq $'\tdep\tgolang.org/x/text\tv'"${PROXY_X_TEXT_VERSION}" || { echo "${binary} has an unexpected x/text version" >&2; exit 1; }; \
    done \
    && for binary in sing-box xray; do \
        go version -m "/usr/local/bin/${binary}" | grep -Fq $'\tdep\tgoogle.golang.org/grpc\tv'"${PROXY_GRPC_VERSION}" || { echo "${binary} has an unexpected grpc version" >&2; exit 1; }; \
        go version -m "/usr/local/bin/${binary}" | grep -Fq $'\tdep\tgithub.com/pion/dtls/v3\tv'"${PROXY_DTLS_VERSION}"$'\t' || { echo "${binary} has an unexpected DTLS version" >&2; exit 1; }; \
        go version -m "/usr/local/bin/${binary}" | grep -Fq $'\tdep\tgithub.com/pion/transport/v5\tv5.0.0\t' || { echo "${binary} has an unexpected DTLS transport version" >&2; exit 1; }; \
    done \
    && for binary in mihomo sing-box; do \
        go version -m "/usr/local/bin/${binary}" | grep -Fq $'\tdep\tgithub.com/insomniacslk/dhcp\tv'"${PROXY_DHCP_VERSION}"$'\t' || { echo "${binary} has an unexpected DHCP version" >&2; exit 1; }; \
    done \
    && go version -m /usr/local/bin/sing-box | grep -Fq $'\tdep\tgolang.org/x/mod\tv'"${PROXY_X_MOD_VERSION}" \
    && go version -m /usr/local/bin/sing-box | grep -Fq $'\tdep\tgithub.com/go-jose/go-jose/v4\tv'"${SING_BOX_GO_JOSE_VERSION}"$'\t' \
    && { go version -m /usr/local/bin/sing-box | grep -Fq $'\tdep\tgithub.com/go-chi/chi/v5\tv'"${SING_BOX_CHI_VERSION}"$'\t' || { echo "sing-box has an unexpected Chi version" >&2; exit 1; }; } \
    && mihomo_output="$(/usr/local/bin/mihomo -v)" \
    && grep -Fq "Mihomo Meta ${mihomo_version}" <<<"${mihomo_output}" \
    && sing_box_output="$(/usr/local/bin/sing-box version)" \
    && grep -Fq "sing-box version ${sing_box_version}" <<<"${sing_box_output}" \
    && xray_output="$(/usr/local/bin/xray version)" \
    && grep -Fq "Xray ${xray_version}" <<<"${xray_output}" \
    && rm -rf /tmp/proxy-build
# ── code-server ──
RUN curl -fsSL https://code-server.dev/install.sh | sh \
    && rm -rf /root/.cache/code-server

# VS Code's reviewed agent SDK installer uses tar.x({file, cwd}), supported by
# tar 8. The self-contained bundle fixes advisories that still affect tar 7.
RUN [[ "${CODE_SERVER_TAR_VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] \
    && code_server_tar_dir="/usr/lib/code-server/lib/vscode/node_modules/tar" \
    && tarball="$(npm pack --ignore-scripts --silent --pack-destination /tmp "tar@${CODE_SERVER_TAR_VERSION}")" \
    && [[ "${tarball}" == "tar-${CODE_SERVER_TAR_VERSION}.tgz" ]] \
    && find "${code_server_tar_dir}" -mindepth 1 -delete \
    && tar -xzf "/tmp/${tarball}" --strip-components=1 -C "${code_server_tar_dir}" \
    && node -e 'const [path, expected] = process.argv.slice(1); const actual = require(path).version; if (actual !== expected) throw new Error(`expected tar ${expected}, got ${actual}`)' \
        "${code_server_tar_dir}/package.json" "${CODE_SERVER_TAR_VERSION}" \
    && find /tmp -maxdepth 1 -name "${tarball}" -delete

# Patch the HTTP client bundled by VS Code until code-server includes the fix.
ARG CODE_SERVER_UNDICI_VERSION=7.30.5
RUN [[ "${CODE_SERVER_UNDICI_VERSION}" =~ ^[0-9]+[.][0-9]+[.][0-9]+$ ]] \
    && undici_dir="/usr/lib/code-server/lib/vscode/node_modules/undici" \
    && test "$(realpath "${undici_dir}")" = "${undici_dir}" \
    && test "$(node -p "require('${undici_dir}/package.json').name")" = undici \
    && tarball="$(npm pack --ignore-scripts --silent --pack-destination /tmp "undici@${CODE_SERVER_UNDICI_VERSION}")" \
    && [[ "${tarball}" == "undici-${CODE_SERVER_UNDICI_VERSION}.tgz" ]] \
    && find "${undici_dir}" -mindepth 1 -delete \
    && tar -xzf "/tmp/${tarball}" --strip-components=1 -C "${undici_dir}" \
    && node -e 'const [directory, expected] = process.argv.slice(1); if (require(`${directory}/package.json`).version !== expected) throw new Error("unexpected code-server undici version"); require(directory)' \
        "${undici_dir}" "${CODE_SERVER_UNDICI_VERSION}" \
    && rm -f "/tmp/${tarball}"

# Fix FTP directory/PASV parser denial of service in code-server's proxy dependencies.
# https://github.com/patrickjuchli/basic-ftp/releases/tag/v6.2.6
ARG CODE_SERVER_BASIC_FTP_VERSION=6.2.6
RUN [[ "${CODE_SERVER_BASIC_FTP_VERSION}" =~ ^[0-9]+[.][0-9]+[.][0-9]+$ ]] \
    && ftp_dir="/usr/lib/code-server/node_modules/basic-ftp" \
    && test "$(realpath "${ftp_dir}")" = "${ftp_dir}" \
    && test "$(node -p "require('${ftp_dir}/package.json').name")" = basic-ftp \
    && tarball="$(npm pack --ignore-scripts --silent --pack-destination /tmp "basic-ftp@${CODE_SERVER_BASIC_FTP_VERSION}")" \
    && [[ "${tarball}" == "basic-ftp-${CODE_SERVER_BASIC_FTP_VERSION}.tgz" ]] \
    && find "${ftp_dir}" -mindepth 1 -delete \
    && tar -xzf "/tmp/${tarball}" --strip-components=1 -C "${ftp_dir}" \
    && node -e 'const [directory, expected] = process.argv.slice(1); if (require(`${directory}/package.json`).version !== expected) throw new Error("unexpected code-server basic-ftp version"); require(directory)' \
        "${ftp_dir}" "${CODE_SERVER_BASIC_FTP_VERSION}" \
    && rm -f "/tmp/${tarball}"

# Reject command injection via a line terminator following a comment token.
# https://github.com/ljharb/shell-quote/security/advisories/GHSA-pqg4-j6r4-53mv
ARG CODE_SERVER_SHELL_QUOTE_VERSION=1.12.0
RUN [[ "${CODE_SERVER_SHELL_QUOTE_VERSION}" =~ ^1[.][0-9]+[.][0-9]+$ ]] \
    && quote_dir="/usr/lib/code-server/lib/vscode/node_modules/shell-quote" \
    && test "$(realpath "${quote_dir}")" = "${quote_dir}" \
    && test "$(node -p "require('${quote_dir}/package.json').name")" = shell-quote \
    && tarball="$(npm pack --ignore-scripts --silent --pack-destination /tmp "shell-quote@${CODE_SERVER_SHELL_QUOTE_VERSION}")" \
    && [[ "${tarball}" == "shell-quote-${CODE_SERVER_SHELL_QUOTE_VERSION}.tgz" ]] \
    && find "${quote_dir}" -mindepth 1 -delete \
    && tar -xzf "/tmp/${tarball}" --strip-components=1 -C "${quote_dir}" \
    && node -e 'const assert = require("node:assert/strict"); const [directory, expected] = process.argv.slice(1); assert.equal(require(`${directory}/package.json`).version, expected); const {quote, parse} = require(directory); assert.deepEqual(parse(quote(["echo", "two words"])), ["echo", "two words"]); for (const newline of ["\n", "\r", "\u2028", "\u2029"]) assert.throws(() => quote(["echo", "ok", {comment: "x"}, `a${newline}id;#`]), TypeError)' \
        "${quote_dir}" "${CODE_SERVER_SHELL_QUOTE_VERSION}" \
    && rm -f "/tmp/${tarball}"

# ── npm globals and Corepack package managers ──
# Claude's audited postinstall links its platform-native optional dependency.
# Keep lifecycle scripts from all other global packages blocked by npm 12.
RUN npm install -g --allow-scripts=@anthropic-ai/claude-code typescript@5 @openai/codex @anthropic-ai/claude-code oh-my-codex \
    && codex --version \
    && claude --version \
    && omx --version \
    && mkdir -p /opt/corepack \
    && corepack enable \
    && COREPACK_HOME=/opt/corepack corepack prepare "pnpm@${PNPM_VERSION}" --activate \
    && COREPACK_HOME=/opt/corepack corepack prepare "yarn@${YARN_VERSION}" --activate

# ── Paseo mobile/web remote control ──
# The complete production dependency graph is pinned in package-lock.json.
# Lifecycle scripts stay disabled; the reviewed native packages ship usable
# prebuilt artifacts for supported architectures and are probed below.
COPY paseo-runtime/package.json paseo-runtime/package-lock.json /opt/paseo/
RUN cd /opt/paseo \
    && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm audit signatures \
    && npm audit --omit=dev --audit-level=high \
    && node -e "require('node-pty'); require('@parcel/watcher'); require('sherpa-onnx-node')" \
    && paseo_version="$(./node_modules/.bin/paseo --version)" \
    && [ "${paseo_version}" = "0.3.1" ] \
    && ln -s /opt/paseo/node_modules/.bin/paseo /usr/local/bin/paseo \
    && paseo --version
COPY paseo-runtime/LICENSE paseo-runtime/UPSTREAM.md /usr/share/doc/paseo/

# ── User, directories, root password, sudo ──
# check=skip=SecretsUsedInArgOrEnv
ARG ROOT_PASSWORD=codex2024
RUN useradd -m -s /bin/bash -u 1001 dev \
    && mkdir -p \
        /workspace \
        /run/codex \
        /etc/supervisor/conf.d \
        /home/dev/.bun/bin \
        /home/dev/.cache/npm \
        /home/dev/.cargo/bin \
        /home/dev/.claude \
        /home/dev/.codex \
        /home/dev/.config/code-server \
        /home/dev/.deno/bin \
        /home/dev/.local/bin \
        /home/dev/.local/share/code-server/extensions \
        /home/dev/.npm \
        /home/dev/.paseo \
        /home/dev/go/bin \
        /home/dev/proxy \
    && chown -R dev:dev /workspace /run/codex /home/dev /opt/corepack \
    && echo "root:${ROOT_PASSWORD}" | chpasswd \
    && echo "dev ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/dev \
    && chmod 0440 /etc/sudoers.d/dev

# ── Preinstall code-server extensions ──
RUN install -d -o dev -g dev /opt/code-server/extensions \
    && for extension in ${CODE_SERVER_EXTENSIONS}; do \
        sudo -u dev code-server --extensions-dir /opt/code-server/extensions --install-extension "${extension}"; \
    done \
    && rm -rf /home/dev/.local/share/code-server/CachedExtensionVSIXs

# Replace complete, locked trees after extensions exist, including EditorConfig.
# Sandbox Runtime keeps the bounded-container fix with Zod's v3 entry contract.
COPY code-server-security/ /tmp/code-server-security/
COPY patch-code-server-deps.mjs /tmp/patch-code-server-deps.mjs
RUN cd /tmp/code-server-security \
    && npm ci --install-strategy=nested --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm audit signatures \
    && npm audit --omit=dev --audit-level=high \
    && node /tmp/patch-code-server-deps.mjs /usr/lib/code-server /tmp/code-server-security \
        /opt/code-server/extensions "${CODE_SERVER_EXTENSIONS}" \
    && editorconfig_brace_dir=/opt/code-server/extensions/editorconfig.editorconfig-0.18.2-universal/node_modules/editorconfig/node_modules/brace-expansion \
    && if [ -d "${editorconfig_brace_dir}" ]; then \
        chown --from=root:root -R dev:dev "${editorconfig_brace_dir}"; \
    fi \
    && rm -rf /tmp/code-server-security /tmp/patch-code-server-deps.mjs
COPY code-server-security/UPSTREAM.md /usr/share/doc/code-server-security/UPSTREAM.md

# ── Supervisord config ──
COPY config/supervisord/supervisord.conf /etc/supervisor/supervisord.conf
COPY config/supervisord/conf.d/ /etc/supervisor/conf.d/

# ── Scripts ──
COPY scripts/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY scripts/healthcheck.sh /usr/local/bin/healthcheck.sh
COPY scripts/doctor.sh /usr/local/bin/doctor.sh
COPY scripts/smoke-test.sh /usr/local/bin/smoke-test.sh
COPY scripts/paseo-password.sh /usr/local/lib/codex-workstation/paseo-password.sh
RUN chmod 0644 /usr/local/lib/codex-workstation/paseo-password.sh \
    && chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/healthcheck.sh /usr/local/bin/doctor.sh /usr/local/bin/smoke-test.sh

USER dev

# ── Environment ──
ENV USER=dev
ENV HOME=/home/dev
ENV CONTAINER_WORKSPACE=/workspace
ENV LANG=zh_CN.UTF-8
ENV LC_ALL=zh_CN.UTF-8
ENV BUN_INSTALL=/home/dev/.bun
ENV CARGO_HOME=/home/dev/.cargo
ENV DENO_INSTALL=/home/dev/.deno
ENV COREPACK_HOME=/opt/corepack
ENV GOPATH=/home/dev/go
ENV JAVA_HOME=/usr/lib/jvm/java-21-openjdk-${TARGETARCH}
ENV NPM_CONFIG_CACHE=/home/dev/.cache/npm
ENV NPM_CONFIG_PREFIX=/home/dev/.local
ENV PASEO_HOME=/home/dev/.paseo
ENV PASEO_LISTEN=0.0.0.0:6767
ENV PASEO_HOSTNAMES=paseo.internal
ENV PASEO_RELAY_ENABLED=false
ENV PASEO_SERVICE_PROXY_ENABLED=false
ENV PASEO_TRUSTED_PROXIES=loopback
ENV PASEO_WEB_UI_ENABLED=true
ENV PASEO_VOICE_MODE_ENABLED=false
ENV PASEO_DICTATION_ENABLED=false
ENV PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD=false
ENV PASEO_VERSION=0.3.1
ENV PIPX_BIN_DIR=/home/dev/.local/bin
ENV RUSTUP_HOME=/opt/rust/rustup
ENV PATH=/home/dev/.local/bin:/home/dev/go/bin:/home/dev/.cargo/bin:/home/dev/.bun/bin:/home/dev/.deno/bin:/opt/bun/bin:/opt/deno/bin:/usr/local/go/bin:/opt/rust/cargo/bin:${PATH}

# ── Runtime ──
EXPOSE 8080 6767

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/usr/local/bin/entrypoint.sh"]

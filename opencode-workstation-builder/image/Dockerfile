# syntax=docker/dockerfile:1.7
ARG GO_TOOLS_IMAGE=docker.io/library/golang:1.27.5-bookworm@sha256:d545147393d9f53226bb60624f0f53a6173493c9d3eb456ec800e15b9152036e

FROM node:24-bookworm-slim AS npm-bundle
ARG NPM_VERSION=12.2.3
ARG NPM_ARCHIVE_SHA256=fa0711dd513fa1386bbad3962a292cb813461cb57dedf07d6eb7efe76dffe897
ARG NPM_TAR_VERSION=8.2.5
ARG NPM_TAR_ARCHIVE_SHA256=301a85bc55a478e0e215376c309f49230a88328414cf4d60879183376e92bed3
ADD --checksum=sha256:${NPM_ARCHIVE_SHA256} \
    https://registry.npmjs.org/npm/-/npm-${NPM_VERSION}.tgz /tmp/npm.tgz
ADD --checksum=sha256:${NPM_TAR_ARCHIVE_SHA256} \
    https://registry.npmjs.org/tar/-/tar-${NPM_TAR_VERSION}.tgz /tmp/npm-tar.tgz
COPY scripts/patch-npm-tar.mjs scripts/test-npm-tar.mjs scripts/test-npm-tar-input.mjs /tmp/
RUN mkdir -p /opt/npm \
    && tar -xzf /tmp/npm.tgz -C /opt/npm --strip-components=1 \
    && rm -rf /opt/npm/node_modules/tar \
    && mkdir /opt/npm/node_modules/tar \
    && tar -xzf /tmp/npm-tar.tgz -C /opt/npm/node_modules/tar --strip-components=1
COPY scripts/npm-tar-input.cjs /opt/npm/node_modules/release-factory-tar-input.cjs
RUN node /tmp/patch-npm-tar.mjs /opt/npm "${NPM_TAR_VERSION}" \
    && test "$(node /opt/npm/bin/npm-cli.js --version)" = "${NPM_VERSION}" \
    && test "$(node /opt/npm/bin/npx-cli.js --version)" = "${NPM_VERSION}" \
    && node /tmp/test-npm-tar.mjs /opt/npm \
    && node /tmp/test-npm-tar-input.mjs /opt/npm \
    && mkdir /opt/npm/release-factory \
    && cp /tmp/test-npm-tar.mjs /tmp/test-npm-tar-input.mjs /opt/npm/release-factory/ \
    && printf 'npm %s\nsource sha256 %s\ntar %s\nsource sha256 %s\n' \
        "${NPM_VERSION}" "${NPM_ARCHIVE_SHA256}" "${NPM_TAR_VERSION}" "${NPM_TAR_ARCHIVE_SHA256}" \
        > /opt/npm/release-factory/TAR_MIGRATION.txt \
    && sha256sum /tmp/patch-npm-tar.mjs /opt/npm/node_modules/release-factory-tar-input.cjs \
        >> /opt/npm/release-factory/TAR_MIGRATION.txt \
    && rm -f /tmp/npm.tgz /tmp/npm-tar.tgz /tmp/patch-npm-tar.mjs \
        /tmp/test-npm-tar.mjs /tmp/test-npm-tar-input.mjs

FROM ${GO_TOOLS_IMAGE} AS workstation-go-tools
ARG ACTIONLINT_VERSION=1.7.12
ARG ACTIONLINT_SOURCE_SHA256=454800bd4f854592bcfe79b161f71d56e35940eb7016e48a26dd356adc9d400a
COPY build-workstation-go-tools.sh /tmp/build-workstation-go-tools.sh
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    ACTIONLINT_VERSION="${ACTIONLINT_VERSION}" ACTIONLINT_SOURCE_SHA256="${ACTIONLINT_SOURCE_SHA256}" \
    bash /tmp/build-workstation-go-tools.sh all

FROM node:24-bookworm-slim

COPY --from=workstation-go-tools /out/bin/ /usr/local/bin/
COPY --from=workstation-go-tools /out/cli-plugins/ /usr/libexec/docker/cli-plugins/
COPY --from=workstation-go-tools /out/licenses/ /usr/share/doc/release-factory-go-tools/

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ARG BUN_VERSION=1.4.5
ARG ACTIONLINT_VERSION=1.7.12
ARG GO_VERSION=1.27.5
ARG GO_SHA256_AMD64=174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91
ARG GO_SHA256_ARM64=6646f0fca41f88090aef3ebbfc2b93a80b33c329f16f8a140302809eea0ebbdb
ARG USERNAME=opencode
ARG USER_UID=1000
ARG USER_GID=1000
ARG HOST_DOCKER_GID=997

ENV USER=${USERNAME}
ENV HOME=/home/${USERNAME}
ENV DEBIAN_FRONTEND=noninteractive \
    BUN_INSTALL=/opt/bun \
    CARGO_HOME=/home/${USERNAME}/.cargo \
    CONTAINER_CACHE=/cache \
    OPENCODE_HOME=/home/${USERNAME}/.local/share/opencode \
    OMO_HOME=/home/${USERNAME}/.local/share/oh-my-opencode \
    CONTAINER_WORKSPACE=/workspace \
    RUSTUP_HOME=/home/${USERNAME}/.rustup \
    XDG_DATA_HOME=/home/${USERNAME}/.local/share

ENV PATH=/opt/bun/bin:/usr/local/go/bin:/home/${USERNAME}/.cargo/bin:/home/${USERNAME}/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

ARG SECURITY_REFRESH=manual
RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
        bash \
        build-essential \
        ca-certificates \
        clang \
        cmake \
        curl \
        dumb-init \
        fd-find \
        g++ \
        gcc \
        git \
        gnupg \
        jq \
        make \
        openssh-client \
        pkg-config \
        procps \
        python3 \
        python3-pip \
        ripgrep \
        rsync \
        sqlite3 \
        sudo \
        tini \
        unzip \
        xz-utils \
        vim-tiny \
        wget \
        tree \
        zip \
        htop \
        net-tools \
        iproute2 \
        iputils-ping \
        git-lfs \
        postgresql-client \
        redis-tools \
        mariadb-client \
        tmux \
        gettext-base \
        diffutils \
        patch \
        shellcheck \
        shfmt \
        bat \
        fzf \
        ncdu \
        httpie \
        tig \
        zstd \
        mtr \
        iotop \
        nethogs \
        strace \
        pigz \
        yq \
        tldr \
    && npm install -g @code-yeongyu/comment-checker corepack pnpm yarn \
    && ln -sf /usr/local/lib/node_modules/@code-yeongyu/comment-checker/cli.js /usr/local/bin/comment-checker \
    && mkdir -p /usr/local/lib/docker/cli-plugins \
    && ln -sf /usr/libexec/docker/cli-plugins/docker-compose /usr/local/lib/docker/cli-plugins/docker-compose \
    && ln -sf /usr/libexec/docker/cli-plugins/docker-compose /usr/local/bin/docker-compose \
    && ln -sf /usr/libexec/docker/cli-plugins/docker-buildx /usr/local/lib/docker/cli-plugins/docker-buildx \
    && corepack enable \
    && corepack prepare pnpm@latest --activate \
    && corepack prepare yarn@stable --activate \
    && npm cache clean --force \
    && rm -rf /usr/local/lib/node_modules/npm \
    && rm -rf /var/lib/apt/lists/*

COPY --from=npm-bundle /opt/npm/ /usr/local/lib/node_modules/npm/

RUN if getent group "${USER_GID}" >/dev/null; then \
      existing_group="$(getent group "${USER_GID}" | cut -d: -f1)"; \
    else \
      groupadd --gid "${USER_GID}" "${USERNAME}"; \
      existing_group="${USERNAME}"; \
    fi \
    && if getent passwd "${USER_UID}" >/dev/null; then \
         existing_user="$(getent passwd "${USER_UID}" | cut -d: -f1)"; \
         if [ "${existing_user}" != "${USERNAME}" ]; then \
           usermod --login "${USERNAME}" --home "/home/${USERNAME}" --move-home "${existing_user}"; \
         else \
           usermod --home "/home/${USERNAME}" --move-home "${USERNAME}"; \
         fi; \
         usermod --gid "${existing_group}" --shell /bin/bash "${USERNAME}"; \
       else \
         useradd --uid "${USER_UID}" --gid "${existing_group}" --create-home --shell /bin/bash "${USERNAME}"; \
       fi \
    && if getent group "${HOST_DOCKER_GID}" >/dev/null; then \
         docker_group="$(getent group "${HOST_DOCKER_GID}" | cut -d: -f1)"; \
       else \
         docker_group="hostdocker"; \
         groupadd --gid "${HOST_DOCKER_GID}" "${docker_group}"; \
       fi \
    && usermod -aG "${docker_group}" "${USERNAME}" \
    && chown -R "${USER_UID}:${USER_GID}" "/home/${USERNAME}"

RUN curl --retry 3 --retry-all-errors --retry-delay 2 --connect-timeout 20 --max-time 120 \
        -fsSL https://bun.sh/install -o /tmp/release-factory-bun-install.sh \
    && for attempt in 1 2 3; do \
        if bash /tmp/release-factory-bun-install.sh "bun-v${BUN_VERSION}"; then break; fi; \
        if [ "${attempt}" -eq 3 ]; then exit 1; fi; \
        sleep "$((attempt * 5))"; \
       done \
    && rm /tmp/release-factory-bun-install.sh \
    && bun --version \
    && chown -R "${USER_UID}:${USER_GID}" /opt/bun

ENV BUN_VERSION=${BUN_VERSION}

RUN dpkg_arch="$(dpkg --print-architecture)" \
    && case "${dpkg_arch}" in \
         amd64) go_arch='amd64'; go_sha256="${GO_SHA256_AMD64}" ;; \
         arm64) go_arch='arm64'; go_sha256="${GO_SHA256_ARM64}" ;; \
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
    && rm -rf /usr/local/go \
    && tar -C /usr/local -xzf "/tmp/${go_asset}" \
    && rm "/tmp/${go_asset}" \
    && echo 'export PATH=/usr/local/go/bin:$PATH' >> /etc/profile.d/go.sh \
    && chown -R "${USER_UID}:${USER_GID}" /usr/local/go

ARG RUST_VERSION=stable
RUN curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs -o /tmp/rustup-init.sh \
    && chmod +x /tmp/rustup-init.sh \
    && sudo -u "${USERNAME}" env HOME="/home/${USERNAME}" CARGO_HOME="/home/${USERNAME}/.cargo" RUSTUP_HOME="/home/${USERNAME}/.rustup" /tmp/rustup-init.sh -y --default-toolchain "${RUST_VERSION}" \
    && rm /tmp/rustup-init.sh \
    && echo "export PATH=/home/${USERNAME}/.cargo/bin:\$PATH" >> /etc/profile.d/rust.sh

RUN npm install -g typescript@5 \
    && tsc --version \
    && npm cache clean --force

# Ship a locked, scanned baseline. User-installed versions remain in persistent HOME.
COPY opencode-runtime/ /opt/opencode/
RUN cd /opt/opencode \
    && npm ci --omit=dev --ignore-scripts --no-fund \
    && case "$(dpkg --print-architecture)" in \
         amd64) package=opencode-linux-x64-baseline ;; \
         arm64) package=opencode-linux-arm64 ;; \
         *) echo 'unsupported OpenCode architecture' >&2; exit 1 ;; \
       esac \
    && mkdir -p bin \
    && ln -s "../node_modules/${package}/bin/opencode" bin/opencode \
    && test "$(bin/opencode --version)" = "$(node -p 'require("./package.json").version')" \
    && npm cache clean --force

WORKDIR /app

COPY scripts /app/scripts
RUN chmod +x /app/scripts/*.sh /app/scripts/*.py

RUN ln -sf /usr/bin/fdfind /usr/local/bin/fd || true \
    && ln -sf /usr/bin/vim.tiny /usr/local/bin/vim || true \
    && ln -sf /usr/bin/batcat /usr/local/bin/bat || true

RUN mkdir -p \
      /workspace \
      /cache \
      /home/${USERNAME}/.config/opencode \
      /home/${USERNAME}/.agents \
      /home/${USERNAME}/.cache/npm \
      /home/${USERNAME}/.claude \
      /home/${USERNAME}/.cargo/bin \
      /home/${USERNAME}/.opencode \
      /home/${USERNAME}/.local/share/opencode \
      /home/${USERNAME}/.local/share/oh-my-opencode \
      /home/${USERNAME}/.local/bin \
      /home/${USERNAME}/.npm \
      /home/${USERNAME}/.rustup \
    && chown -R ${USER_UID}:${USER_GID} /app /workspace /cache /home/${USERNAME} \
    && echo "${USERNAME} ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/${USERNAME} \
    && chmod 0440 /etc/sudoers.d/${USERNAME}

ENV NPM_CONFIG_CACHE=/home/${USERNAME}/.cache/npm
ENV NPM_CONFIG_PREFIX=/home/${USERNAME}/.local

USER ${USERNAME}
WORKDIR /workspace

ENTRYPOINT ["/usr/bin/dumb-init", "--", "/app/scripts/entrypoint.sh"]
CMD ["shell"]

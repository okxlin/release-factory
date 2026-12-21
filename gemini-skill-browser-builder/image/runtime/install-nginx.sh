#!/usr/bin/env bash
set -euo pipefail

pin() { node -p "require('/tmp/browser-components.json').variants.linuxserver.nginx[process.argv[1]]" "$1"; }
if ! installed="$(dpkg-query -W -f='${Version}' nginx)"; then
  # Selkies 2.3 serves HTTPS and file downloads itself; there is no Nginx to patch.
  # https://github.com/linuxserver/docker-baseimage-selkies/blob/ac34b81782a20144f4053fae4bba8b7f6001b4d6/Dockerfile
  if command -v nginx >/dev/null 2>&1; then
    echo 'Nginx executable has no package metadata' >&2
    exit 1
  fi
  native="$(command -v selkies)"
  test "$(readlink -f "${native}")" = /opt/selkies/bin/selkies
  test -x /opt/selkies/bin/selkies
  native_version="$(selkies --version)"
  printf '%s\n' "${native_version}"
  grep -E '^selkies 2\.3\.[01] \(' <<< "${native_version}"
  grep -F '  selkies session \' /etc/s6-overlay/s6-rc.d/svc-selkies/run
  exit 0
fi
installed="${installed#*:}"
if dpkg --compare-versions "${installed%%-*}" ge "$(pin minimum_version)"; then
  exit 0
fi
test "$(dpkg --print-architecture)" = amd64
curl -fsSL "$(pin url)" -o /tmp/nginx.deb
printf '%s  %s\n' "$(pin sha256)" /tmp/nginx.deb | sha256sum -c -
# Preserve LinuxServer's configuration entry point (sites-enabled, PID and user).
cp -a /etc/nginx/nginx.conf /tmp/nginx.conf
had_default=false
if [[ -f /etc/nginx/conf.d/default.conf ]]; then had_default=true; fi
apt-get update
apt-get install -y --no-install-recommends /tmp/nginx.deb
cp -a /tmp/nginx.conf /etc/nginx/nginx.conf
if [[ "${had_default}" == false ]]; then rm -f /etc/nginx/conf.d/default.conf; fi
# Debian's dynamic module is tied to the old ABI and is removed on upgrade.
# Preserve LinuxServer's /files/ UI with the same module built for this version.
install -Dm644 /tmp/nginx-module/ngx_http_fancyindex_module.so /usr/lib/nginx/modules/ngx_http_fancyindex_module.so
mkdir -p /etc/nginx/modules-enabled /usr/share/doc/nginx-fancyindex
printf '%s\n' 'load_module /usr/lib/nginx/modules/ngx_http_fancyindex_module.so;' > /etc/nginx/modules-enabled/50-mod-http-fancyindex.conf
install -m644 /tmp/nginx-module/*-LICENSE /usr/share/doc/nginx-fancyindex/
cp /tmp/browser-components.json /usr/share/doc/nginx-fancyindex/components.json
nginx -v
rm -rf /tmp/nginx.deb /tmp/nginx.conf /var/lib/apt/lists/*

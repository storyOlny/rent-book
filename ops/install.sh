#!/usr/bin/env bash
# Run from a trusted checkout of this project in an interactive ECS terminal.
set -Eeuo pipefail
set +x
umask 022
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
die() { echo "$*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die '请使用 sudo bash ops/install.sh'
[[ -t 0 && -d /run/systemd/system ]] || die '请在运行 systemd 的服务器终端中安装。'
ops=$(cd "$(dirname "$0")" && pwd -P)
base=/opt/rent-book
version=v24.24.0
case "$(uname -m)" in
  x86_64)
    arch=x64
    checksum=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
    ;;
  aarch64)
    arch=arm64
    checksum=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31
    ;;
  *) die '暂仅支持 64 位 x86 和 ARM 服务器。' ;;
esac
for tool in git curl tar xz sha256sum runuser flock timeout useradd getent; do
  if ! command -v "$tool" >/dev/null; then
    dnf install -y git curl tar xz coreutils util-linux shadow-utils ca-certificates
    break
  fi
done
install -d -m 0755 "$base" "$base/releases" /etc/rent-book
install -d -m 0711 "$base/jobs"
for spec in 'rentapp:/var/lib/rent-book' 'rentbuild:/var/lib/rent-build'; do
  name=${spec%%:*}
  home=${spec#*:}
  if ! id -u "$name" >/dev/null 2>&1; then
    useradd -r -U -M -d "$home" -s /sbin/nologin "$name"
  fi
  [[ "$(getent passwd "$name" | cut -d: -f6)" == "$home" &&
     "$(id -gn "$name")" == "$name" && "$(id -u "$name")" != 0 ]] ||
     die "已有同名用户 $name，请核对后重试。"
  install -d -o "$name" -g "$name" -m 0700 "$home"
done

# Keep the Node distribution separate from the OS packages.
if [[ ! -x "$base/node/bin/node" ]]; then
  work=$(mktemp -d "$base/.node.XXXXXXXXXX")
  trap 'rm -rf -- "$work"' EXIT
  file="node-$version-linux-$arch.tar.xz"
  echo "准备 $file"
  if [[ -n "${NODE_ARCHIVE:-}" ]]; then
    cp -- "$NODE_ARCHIVE" "$work/$file"
  else
    curl -fLsS --proto '=https' --proto-redir '=https' --retry 3 --connect-timeout 15 \
      --max-time 300 "https://nodejs.org/dist/$version/$file" -o "$work/$file"
  fi
  (cd "$work" && printf '%s  %s\n' "$checksum" "$file" | sha256sum --check -)
  tar -xJf "$work/$file" -C "$work" --no-same-owner
  mv -T "$work/node-$version-linux-$arch" "$base/node"
fi
[[ "$("$base/node/bin/node" --version)" == "$version" ]] || die "请先检查 $base/node 的版本。"
(cd / && runuser -u rentapp -- "$base/node/bin/node" -e "require('node:sqlite')")
if [[ ! -e /etc/rent-book/settings.env ]]; then
  cat >/etc/rent-book/settings.env <<'ENV'
RENT_ORIGIN=http://localhost:8787
ICP_NUMBER=
POLICE_NUMBER=
ENV
  chmod 0600 /etc/rent-book/settings.env
fi
install -m 0755 "$ops/sync.sh" "$base/sync.sh"
install -m 0755 "$ops/mysql-migrate.sh" "$base/mysql-migrate.sh"
for unit in rent-book.service rent-book-{sync,backup}.{service,timer}; do
  install -m 0644 "$ops/$unit" "/etc/systemd/system/$unit"
done
if [[ ! -e "$base/current" && -f "$ops/prebuilt/rent.mjs" ]]; then
  (cd "$ops/prebuilt" && sha256sum --check SHA256SUMS)
  install -d -m 0755 "$base/initial"
  install -m 0644 "$ops/prebuilt/rent.mjs" "$ops/prebuilt/revision" "$base/initial/"
fi
systemctl daemon-reload
/bin/bash "$base/sync.sh" --first
systemctl enable rent-book.service
systemctl enable --now rent-book-sync.timer rent-book-backup.timer
systemctl start rent-book-backup.service
echo '安装完成，已生成首次备份。服务仅监听 127.0.0.1:8787。'
echo '执行 systemctl list-timers "rent-book-*" 确认自动发布和备份计划。'

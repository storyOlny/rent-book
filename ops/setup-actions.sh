#!/usr/bin/env bash
# Install a single-command SSH account for a systemd-managed Rent Book.
set -Eeuo pipefail
set +x
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
die() { echo "$*" >&2; exit 1; }
[[ $EUID -eq 0 && -t 0 ]] || die '请在 ECS 交互终端使用 root 运行。'
ops=$(cd "$(dirname "$0")" && pwd -P)
base=/opt/rent-book
home=/home/rentdeploy
auth="$home/.ssh/authorized_keys"
marker="$home/.rent-book-managed"
rule=/etc/sudoers.d/rent-book-deploy
hostkey=/etc/ssh/ssh_host_ed25519_key.pub
case "${1:-}" in
  ''|--rotate) ;;
  *) die '首次安装无需参数。更换公钥需要显式传入 --rotate。' ;;
esac
[[ -f "$hostkey" && -x /usr/bin/systemctl ]] || die '请先核对 SSH 主机公钥和 systemd。'
[[ -x /usr/bin/sudo && -x /usr/sbin/visudo ]] || dnf install -y sudo
command -v ssh-keygen >/dev/null || dnf install -y openssh-clients
ssh-keygen -lf "$hostkey" >/dev/null
host_pin=$(awk 'NR==1 {print $1" "$2}' "$hostkey")
[[ "$host_pin" =~ ^ssh-ed25519[[:blank:]][A-Za-z0-9+/]{68}$ ]] || die '无法读取服务器 Ed25519 主机公钥。'
managed() {
  [[ -f "$marker" && ! -L "$marker" && ! -L "$home" && ! -L "$home/.ssh" &&
     "$(stat -c '%u:%a' "$home")" == 0:755 && "$(stat -c '%u:%a' "$marker")" == 0:600 &&
     "$(cat "$marker")" == rent-book-v1 ]]
}
if id -u rentdeploy >/dev/null 2>&1; then
  managed && [[ "$(getent passwd rentdeploy | cut -d: -f6-7)" == "$home:/bin/sh" &&
    "$(id -Gn rentdeploy)" == rentdeploy && "$(id -u rentdeploy)" != 0 ]] ||
    die '已有其他用途的 rentdeploy 用户，未修改该账号。'
elif [[ -e "$home" || -L "$home" || -e "$rule" || -L "$rule" ]]; then
  die '目标目录或 sudo 规则已存在，请先核对。'
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
echo '请粘贴电脑上 rent-book-actions.pub 文件中的一整行公钥，按回车。输入不回显。'
IFS= read -rs line
echo
read -r type key _ <<< "$line"
unset line
[[ "$type" == ssh-ed25519 && "$key" =~ ^[A-Za-z0-9+/]{68}$ ]] || die '仅接受以 ssh-ed25519 开头的 .pub 公钥。'
printf 'ssh-ed25519 %s\n' "$key" > "$work/pub"
ssh-keygen -lf "$work/pub" || die '公钥格式错误。'
[[ "ssh-ed25519 $key" != "$host_pin" ]] || die '请使用电脑上单独生成的部署公钥。'
printf 'restrict,command="/opt/rent-book/actions-trigger.sh" ssh-ed25519 %s rent-book-actions\n' "$key" > "$work/auth"
if [[ -f "$auth" ]] && ! cmp -s "$auth" "$work/auth" && [[ "${1:-}" != --rotate ]]; then
  die '已配置其他公钥。需要换钥时，在命令末尾添加 --rotate。'
fi
cat > "$work/rule" <<'SUDOERS'
rentdeploy ALL=(root) NOPASSWD: /usr/bin/systemctl start rent-book-sync.service
SUDOERS
/usr/sbin/visudo -cf "$work/rule"
if [[ ! -x "$base/sync.sh" || ! -L "$base/current" || ! -f /etc/systemd/system/rent-book-sync.service ]]; then
  echo '首次安装收租手记。稍后请按提示设置独立的网页登录密码。'
  /bin/bash "$ops/install.sh"
fi
[[ -x "$base/sync.sh" && -L "$base/current" ]] || die '请先完成应用安装。'
if ! id -u rentdeploy >/dev/null 2>&1; then
  useradd -r -M -U -d "$home" -s /bin/sh rentdeploy
  install -d -o root -g root -m 0755 "$home"
  printf '%s\n' rent-book-v1 > "$marker"
  chmod 0600 "$marker"
fi
managed || die '账号目录校验失败。'
install -d -o root -g rentdeploy -m 0750 "$home/.ssh"
install -o root -g root -m 0755 "$ops/actions-trigger.sh" "$base/actions-trigger.sh"
install -o root -g root -m 0440 "$work/rule" "$rule"
/usr/sbin/visudo -c >/dev/null
/usr/bin/sudo -n -l -U rentdeploy /usr/bin/systemctl start rent-book-sync.service >/dev/null ||
  die '请核对 sudoers.d 是否启用。'
install -o root -g rentdeploy -m 0640 "$work/auth" "$home/.ssh/.new-key"
mv -Tf "$home/.ssh/.new-key" "$auth"
if command -v restorecon >/dev/null; then
  restorecon -R "$home"
  restorecon "$base/actions-trigger.sh" "$rule"
fi
echo '部署公钥已配置。原 root 登录设置未改动。'
echo '请把下一行完整内容填入 GitHub 的 SERVER_HOST_KEY。'
printf '%s\n' "$host_pin"
echo 'SERVER_USER 默认为 rentdeploy，SERVER_PORT 默认为 22。首次配置后请手动运行一次 GitHub Actions。'

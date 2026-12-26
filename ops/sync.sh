#!/usr/bin/env bash
# Installed by the operator. The automatic updater changes only the app bundle.
set -Eeuo pipefail
set +x
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
base=/opt/rent-book
data=/var/lib/rent-book
source_url=https://github.com/storyOlny/rent-book.git
ref=refs/heads/master
node="$base/node/bin/node"
job=''
next=''
previous=''
switching=0
mode="${1:-auto}"
cd /
die() { echo "$*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "需要使用 sudo 运行。"
case "$mode" in auto|--first|--retry) ;; *) die "参数应为 --first 或 --retry" ;; esac
exec 9>"$base/sync.lock"
flock -n 9 || die "已有一次发布正在执行。"

# An isolated build user has no access to the ledger or owner credentials.
builder() {
  runuser -u rentbuild -- env -i HOME=/var/lib/rent-build \
    PATH="$base/node/bin:/usr/bin:/bin" LANG=C.UTF-8 GIT_TERMINAL_PROMPT=0 \
    GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null "$@"
}
app() {
  runuser -u rentapp -- env -i HOME="$data" RENT_DATA="$data" \
    PATH="$base/node/bin:/usr/bin:/bin" "$node" "$@"
}
check_storage() {
  [[ ! -e "$data/mysql.pending" ]] || die "MySQL 迁移待确认，暂停发布。"
  if [[ -e "$data/mysql.active" ]]; then
    [[ -s "$data/mysql.active" && -s "$data/mysql.env" ]] || die "MySQL 配置不完整，停止发布。"
    [[ "$(app "$1" storage)" == mysql ]] || die "不能发布仅支持 SQLite 的程序。"
  else
    [[ -s "$data/ledger.sqlite" ]] || die "缺少 SQLite 账本，停止发布。"
  fi
  [[ -s "$data/owner.json" ]] || die "缺少房东配置，停止发布。"
}
activate() {
  ln -sfnT "$base/releases/$1" "$base/.current-next"
  mv -Tf "$base/.current-next" "$base/current"
}
check_live() {
  local attempt reply
  for attempt in {1..20}; do
    if reply=$(curl --noproxy '*' -fs --max-time 2 http://127.0.0.1:8787/healthz) &&
       [[ "$reply" == "{\"ok\":true,\"version\":\"$1\"}" ]]; then
      return 0
    fi
    sleep 1
  done
  return 1
}
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  set +e
  if [[ "$switching" == 1 ]]; then
    echo "新程序启动检查失败，停止发布。" >&2
    printf '%s\n' "$sha" > "$base/failed"
    if [[ -n "$previous" ]]; then
      if activate "$previous" && systemctl restart rent-book.service && check_live "$previous"; then
        echo "已恢复程序 $previous。数据库未回退。" >&2
      else
        echo "恢复失败。请检查 journalctl -u rent-book.service 和最近的数据库备份。" >&2
      fi
    else
      systemctl stop rent-book.service
      rm -f -- "$base/current"
      echo "首次启动失败。保留已有数据，修复后重新运行安装脚本。" >&2
    fi
    status=1
  fi
  if [[ -n "$job" ]]; then rm -rf -- "$job"; fi
  if [[ -n "$next" ]]; then rm -f -- "$next"; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

if [[ -L "$base/current" ]]; then
  target=$(readlink "$base/current")
  previous=${target##*/}
  [[ "$previous" =~ ^[a-f0-9]{40}$ && "$target" == "$base/releases/$previous" &&
     -f "$target/rent.mjs" ]] || die "当前程序路径异常，请先核对。"
elif [[ "$mode" != --first ]]; then
  die "尚未初始化，请先执行安装脚本。"
fi
if [[ -n "$previous" || "$mode" != --first ]]; then
  check_storage "$base/current/rent.mjs"
fi
if [[ "$mode" == --first && -z "$previous" && -s "$base/initial/rent.mjs" ]]; then
  sha=$(cat "$base/initial/revision")
  [[ "$sha" =~ ^[a-f0-9]{40}$ ]] || die "安装包版本无效。"
  release="$base/releases/$sha"
  install -d -m 0755 "$release"
  install -m 0644 "$base/initial/rent.mjs" "$release/rent.mjs"
  [[ "$(app "$release/rent.mjs" version)" == "$sha" ]] || die "安装包版本不匹配。"
else
  remote=$(builder timeout 50 git ls-remote --exit-code --refs "$source_url" "$ref")
  sha=${remote%%[[:space:]]*}
  [[ "$sha" =~ ^[a-f0-9]{40}$ && "$remote" == "$sha"$'\t'"$ref" ]] || die "无法验证发布分支。"
  if [[ "$sha" == "$previous" ]]; then
    if [[ "$mode" != auto ]]; then
      systemctl start rent-book.service
      check_live "$sha" || die "当前服务未通过检查。"
      echo "已运行最新版本 $sha"
    fi
    exit 0
  fi
  if [[ "$mode" == auto && -s "$base/failed" && "$(cat "$base/failed")" == "$sha" ]]; then
    echo "版本 $sha 上次未通过发布检查。请提交修复或使用 --retry。" >&2
    exit 1
  fi
  echo "准备发布 $sha"
  job=$(mktemp -d "$base/jobs/job.XXXXXXXXXX")
  chown rentbuild:rentbuild "$job"
  # Fetch the named branch and refuse to publish if it moved while downloading.
  builder /bin/bash -euc '
    cd "$1"
    git init -q
    timeout 120 git fetch -q --depth=1 --no-tags "$2" "$3"
    test "$(git rev-parse FETCH_HEAD)" = "$4"
    git checkout -q --detach "$4"
    npm ci --ignore-scripts --no-fund --no-audit --include=dev --include=optional
  ' bash "$job" "$source_url" "$ref" "$sha"
  if ! builder /bin/bash -euc '
    cd "$1"
    node build.mjs "$2"
    node --test tests/*.test.mjs
    test -s dist/rent.mjs
    test ! -L dist/rent.mjs
    test "$(node dist/rent.mjs version)" = "$2"
  ' bash "$job" "$sha"; then
    printf '%s\n' "$sha" > "$base/failed"
    die "构建或测试失败。现有程序未改动。"
  fi
  release="$base/releases/$sha"
  install -d -m 0755 "$release"
  next=$(mktemp "$release/.bundle.XXXXXXXXXX")
  builder cat "$job/dist/rent.mjs" > "$next"
  test -s "$next"
  chmod 0644 "$next"
  mv -fT "$next" "$release/rent.mjs"
  next=''
fi

if [[ ! -e "$data/ledger.sqlite" && ! -e "$data/owner.json" && ! -e "$data/mysql.active" &&
      ! -e "$data/mysql.pending" && -z "$previous" && "$mode" == --first ]]; then
  [[ -t 0 ]] || die "首次安装需要交互终端，请登录服务器后操作。"
  echo '请为《收租手记》设置独立的网页登录密码。输入时不会显示字符，按 Ctrl+C 可取消。'
  while true; do
    unset password confirmation
    IFS= read -rs -p '设置房东密码（16–128 位）  ' password || die '已取消设置，尚未创建账本。'
    echo
    # Match the server's JS string length even for non-ASCII input and non-UTF-8 locales.
    # Only the length is returned. The password stays out of argv and the logs.
    size=$(printf '%s' "$password" | app -p 'require("node:fs").readFileSync(0, "utf8").length')
    if (( size < 16 )); then
      echo '密码太短，请输入至少 16 位。可以直接重试。' >&2
      continue
    fi
    if (( size > 128 )); then
      echo '密码太长，请输入不超过 128 位。可以直接重试。' >&2
      continue
    fi
    IFS= read -rs -p '再次输入房东密码  ' confirmation || die '已取消设置，尚未创建账本。'
    echo
    [[ "$password" == "$confirmation" ]] && break
    echo '两次输入不一致，请重新输入两遍。' >&2
  done
  printf '%s\n' "$password" | app "$release/rent.mjs" init
  unset password confirmation
else
  check_storage "$release/rent.mjs"
  backup_program="${previous:-$sha}"
  app "$base/releases/$backup_program/rent.mjs" backup release
fi
app "$release/rent.mjs" inspect
switching=1
activate "$sha"
systemctl restart rent-book.service
check_live "$sha" || exit 1
switching=0
rm -f -- "$base/failed" "$base/initial/rent.mjs" "$base/initial/revision"
echo "已发布 $sha"

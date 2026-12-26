#!/usr/bin/env bash
# Run only from the ECS administrator's terminal, never from the deploy key.
set -Eeuo pipefail
set +x
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
base=/opt/rent-book
data=/var/lib/rent-book
cd /
die() { echo "$*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "请用 sudo 运行。"
[[ $# == 1 && ( "$1" == --dry-run || "$1" == --apply ) ]] || die '请选择 --dry-run 或 --apply。'
exec 9>"$base/sync.lock"
flock -n 9 || die '发布或迁移进行中，请稍后重试。'
run_app() {
  runuser -u rentapp -- env -i HOME="$data" RENT_DATA="$data" \
    PATH="$base/node/bin:/usr/bin:/bin" "$base/node/bin/node" "$base/current/rent.mjs" "$@"
}
[[ ! -e "$data/mysql.active" ]] || die "已经切换为 MySQL，请使用 inspect 核对状态。"
[[ -s "$data/mysql.env" && -s "$data/owner.json" && -s "$data/ledger.sqlite" ]] ||
  die '需要 mysql.env、房东配置和原始 SQLite 账本。'
if [[ "$1" == --dry-run ]]; then
  run_app migrate-mysql --dry-run
  echo '演练通过，目标库中的测试写入已回滚。'
  exit 0
fi
grep -q 'mysql.active' "$base/sync.sh" || die "请先更新服务器上的 sync.sh。"
# A prior interrupted commit must be confirmed against the exact same data.
if [[ ! -e "$data/mysql.pending" ]]; then
  run_app migrate-mysql --dry-run
fi
was_running=0
if systemctl is-active --quiet rent-book.service; then was_running=1; fi
systemctl stop rent-book.service
on_error() {
  local status=$?
  if [[ $status != 0 ]]; then
    if [[ -e "$data/mysql.active" || -e "$data/mysql.pending" ]]; then
      echo '请核对迁移状态。保留标识文件，不会自动回切 SQLite。' >&2
    elif [[ "$was_running" == 1 ]]; then
      echo '尚未提交切换，恢复 SQLite 服务。' >&2
      systemctl start rent-book.service || echo '请检查原服务。' >&2
    fi
  fi
}
trap on_error EXIT
run_app migrate-mysql --apply
run_app inspect
run_app backup manual
if [[ "$was_running" == 1 ]]; then
  systemctl start rent-book.service
  for attempt in {1..25}; do
    if curl --noproxy '*' -fs --max-time 2 http://127.0.0.1:8787/healthz >/dev/null; then
      echo 'MySQL 已启用，服务健康检查通过。'
      exit 0
    fi
    sleep 1
  done
  die '服务健康检查失败，保留 MySQL 账本，请检查服务日志。'
fi
echo 'MySQL 已启用。服务原先未运行，核对后可用 systemctl start rent-book.service 启动。'

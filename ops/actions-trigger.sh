#!/usr/bin/env bash
# The remote client cannot select a shell command, repository or branch.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ "${SSH_ORIGINAL_COMMAND:-}" == deploy ]] || exit 64
cd /
/usr/bin/sudo -n /usr/bin/systemctl start rent-book-sync.service
active=$(readlink /opt/rent-book/current)
sha=${active##*/}
[[ "$sha" =~ ^[a-f0-9]{40}$ && "$active" == "/opt/rent-book/releases/$sha" ]] || exit 1
reply=$(curl --noproxy '*' -fsS --max-time 4 http://127.0.0.1:8787/healthz)
[[ "$reply" == "{\"ok\":true,\"version\":\"$sha\"}" ]] || exit 1
printf '%s\n' "$sha"

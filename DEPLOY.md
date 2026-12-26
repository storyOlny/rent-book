# 收租手记 · ECS 部署

默认使用 SQLite。需要接入 MySQL 8.4 时，先完成初始安装，随后按 [MySQL 接入和迁移指南](MYSQL.md) 操作。已完成 SQLite 初始化的 ECS 可直接从该指南开始。

一台 Alibaba Cloud Linux 3 服务器即可运行。应用只监听本机 8787 端口，SQLite 数据库和程序分开存放。首次安装无需域名。脚本不会改动域名解析、安全组、Nginx 或现有网站。

## 1. 首次安装

希望推送后立即触发发布时，请直接按 [SSH 首次配置指南](SSH.md) 操作。下方提供仅依靠定时检查的安装方式。

使用阿里云 ECS 的交互终端，确认可以使用 sudo。选择下面一种安装方式即可。安装会创建 `rentapp`、`rentbuild` 两个系统用户和三个 systemd 服务。仅运行来源可信、已核对的安装脚本。

### 已拿到预编译包

将 `rent-book-ecs.tar.gz` 上传到服务器当前目录，在一个没有旧安装包的目录解压并执行。

```bash
tar -xzf rent-book-ecs.tar.gz
sudo bash rent-book-ecs/install.sh
```

首次安装使用包内已测试的程序，无需现场从 GitHub 或 npm 下载项目。系统工具和 Node.js 可能需要联网安装。自动更新需要能访问 GitHub 和 npm。

### 从仓库安装

```bash
sudo dnf install -y git
git clone https://github.com/storyOlny/rent-book.git
cd rent-book
sudo bash ops/install.sh
```

在终端输入两遍独立的房东密码，长度为 16 至 128 位。输入不回显。请保存在密码管理器中。脚本不会在命令参数或配置里保存明文密码。已初始化的机器重新执行安装不会重置密码或清空账本。

脚本单独安装 Node.js 24.24.0，校验 [官方 SHA256](https://nodejs.org/download/release/v24.24.0/SHASUMS256.txt)。如果下载失败，可在电脑上从 [官方目录](https://nodejs.org/download/release/v24.24.0/) 下载对应的 `node-v24.24.0-linux-x64.tar.xz` 或 `node-v24.24.0-linux-arm64.tar.xz`，上传后指定本地路径。例如在预编译包的解压目录外执行以下命令。

```bash
sudo env NODE_ARCHIVE="$PWD/node-v24.24.0-linux-x64.tar.xz" bash rent-book-ecs/install.sh
```

## 2. 查看运行状态

```bash
curl -fsS http://127.0.0.1:8787/healthz
sudo systemctl status rent-book.service --no-pager
sudo systemctl list-timers 'rent-book-*'
sudo journalctl -u rent-book-sync.service -n 40 --no-pager
```

健康检查应显示 `ok` 为 `true`，`version` 为已发布的 Git 提交号。初始数据库为空。首次登录后先用一份虚构租约验证流程。如果准备导入旧流水，请保持正式账本为空。

域名未就绪时，可在电脑终端用已有 SSH 账号建立本地转发。替换命令中的账号和主机名，窗口保持开启，在电脑浏览器打开 [本地账本](http://localhost:8787/)。请保留地址中的 `localhost`。浏览器需要允许 localhost 的安全 Cookie，建议使用最新版 Chrome 或 Edge。此时手机尚不能通过公网打开账本。

```bash
ssh -N -L 127.0.0.1:8787:127.0.0.1:8787 用户名@服务器地址
```

## 3. 配置手机和电脑共用的 HTTPS 地址

确认域名、备案及证书已就绪后再对外提供服务。将选用的主机名解析到这台服务器。对外只需为本应用放行 HTTPS 443。保留自己的管理通道，不对外开放 8787 或数据库端口。

1. 编辑 `/etc/rent-book/settings.env`。把 `RENT_ORIGIN` 设为实际 HTTPS 地址，无末尾斜线。`ICP_NUMBER` 和 `POLICE_NUMBER` 仅在已有对应编号时填写。若值含空格，请用双引号包住。
2. 将 `ops/nginx.conf.example` 中的域名和两个证书路径替换为自己的值。预编译包里该文件与 `install.sh` 同目录。把配置作为独立站点接入 Nginx，先检查已存在的站点和端口。
3. 执行 `sudo systemctl restart rent-book.service`，然后执行 `sudo nginx -t && sudo systemctl reload nginx`。若 Nginx 尚未启动，检查成功后改用 `sudo systemctl enable --now nginx`。
4. 用手机和电脑分别打开同一个 HTTPS 地址，使用房东密码登录。需要协作时点「共同记账」生成一次性邀请码，私下交给本人。每位成员能查看全部租约和收支，换设备可生成新设备码。撤销后旧设备不能再请求账本。

```ini
RENT_ORIGIN=https://rent.example.com
ICP_NUMBER=
POLICE_NUMBER=
```

## 4. 提交代码后自动发布

配置 [SSH 发布](SSH.md) 后，推送到 `storyOlny/rent-book` 的 `master` 会触发 GitHub Actions，请求 ECS 执行下面的发布过程。服务器默认还会独立地约每两分钟检查一次。执行器排队、网络和构建耗时另计。其他分支、外部拉取请求及他人的派生仓库均不会直接部署。请严格控制该分支的写入及合并权限，已发布的程序能读写账本。

- `rentbuild` 用户通过 HTTPS 拉取目标提交，安装锁定的依赖，构建并执行测试。构建用户无账本目录权限。
- 新程序切换前，用原程序在线备份当前数据库并做完整性检查。新程序检查账本后，通过软链接切换版本并重启，期间会有短暂中断。
- 新版本启动检查失败会尝试恢复旧程序，保留数据库现状。构建或启动失败的版本会暂停重试，直到出现新提交或手动重试。网络失败会在下一轮重试。
- 自动更新只替换应用包。更新 `ops` 下的系统脚本或服务配置时，管理员需核对新版本并重新运行安装脚本。升级数据库结构前还需准备向后兼容的迁移和恢复方案。
- 仅使用定时检查无需在 GitHub 添加部署密钥。仓库若改为私有，匿名拉取将失败，需要另配只读访问。已在运行的应用可以继续使用。

```bash
# 立即检查并重试
sudo bash /opt/rent-book/sync.sh --retry
# 暂停或恢复自动更新
sudo systemctl stop rent-book-sync.timer
sudo systemctl start rent-book-sync.timer
```

如果新版已启动但业务有误，先暂停自动更新，再在仓库中还原有问题的提交，核对代码后手动重试并恢复定时任务。

## 5. 账本与备份

| 位置 | 内容 |
| --- | --- |
| `/var/lib/rent-book/ledger.sqlite` | 租约、收款流水、成员和登录会话 |
| `/var/lib/rent-book/owner.json` | 房东密码校验信息 |
| `/var/lib/rent-book/backups/` | 校验后的数据库快照 |
| `/opt/rent-book/releases/` | 按 Git 提交号存放的程序 |

服务器按自身时区每天 03:15 备份。日备份至少保留最近 30 份，超出部分在超过 30 天后清理。手动、导入前和发布前的快照以及历史程序需定期核对磁盘空间并手动清理。房东也可以在网页点「备份」立即生成快照，或选择「导出账本」保存 JSON 流水。

**SQLite 同机备份无法应对整盘损坏。** 请定期将已完成的快照加密复制到其他设备或私有存储，另行妥善保管 `owner.json`。默认没有开通异地备份。不要在 GitHub 上传任何账本或凭证，也不要在运行期间只拷贝主数据库文件。

### 导入已有流水

旧站与新站相互独立。先停止旧站记账，准备由房东授权导出的完整 `rent-journal/1` JSON 流水。每条事件包含 `revision`、`author`、`recorded`、`change`，其中 `change` 为原始 JSON 字符串。仅有汇总表或网页截图时不能直接导入。导入前请在服务器上将该文件安全放入 `/var/lib/rent-book/import.json`，授权 `rentapp` 读取，权限设为 0600。

```bash
sudo systemctl stop rent-book-sync.timer rent-book-sync.service rent-book.service
sudo -u rentapp /opt/rent-book/node/bin/node /opt/rent-book/current/rent.mjs import /var/lib/rent-book/import.json
sudo -u rentapp /opt/rent-book/node/bin/node /opt/rent-book/current/rent.mjs inspect
sudo systemctl start rent-book.service rent-book-sync.timer
```

只允许导入空账本。核对租约数量、流水条数、累计到账、剩余租金和下一期日期后再正式切换。旧站的成员和登录状态不随流水导入，请重新邀请。确认无误后妥善移走导入文件。

### 从数据库快照恢复

以下文件替换步骤适用于 SQLite。已启用 MySQL 的实例应先看 [MySQL 故障处理](MYSQL.md)，替换旧 ledger.sqlite 不会恢复线上 MySQL 的内容。

先停止自动发布、备份定时器及对应服务和应用，确认没有进程在写入。将现有数据库及同名 `-wal`、`-shm` 文件整体移到单独受保护目录保留，再从完成校验的快照复制一份到原数据库路径，文件属主应为 `rentapp:rentapp`，权限 0600。保留正确的 `owner.json`。先执行上面的 `inspect`，确认结果再启动服务和两个定时器。快照包括历史成员与会话，在重新开放前复核权限，尤其要撤销快照创建后已被移除的成员。

### 忘记房东密码

在服务器的交互式 Bash 终端执行下列步骤。密码修改会注销所有房东设备。受邀成员的权限保持原状。

```bash
sudo -v
read -rs -p '新的房东密码（16–128 位）  ' pass
echo
printf '%s\n' "$pass" | sudo -n -u rentapp /opt/rent-book/node/bin/node /opt/rent-book/current/rent.mjs password && sudo systemctl restart rent-book.service
unset pass
```

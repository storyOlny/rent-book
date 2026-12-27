# 收租手记接入 MySQL 8.4

默认仍使用 SQLite。更新程序、添加配置文件、执行建表脚本和迁移演练都不会切换线上账本。只有管理员执行正式迁移才会切换。以下说明针对已有 ECS 版，旧版 chatgpt.site 不会与它自动合并。

## 只测连接，先不迁移

在当前能通过外网地址直连 RDS 的电脑上运行即可。网站域名、备案和 Nginx 不参与这次连接。RDS 看到的是这台电脑的公网出口 IP。若原客户端经 SSH 隧道或代理连接，请确认测试程序的网络路径和白名单与之前一致。无需给 GitHub 或 ChatGPT 开白名单。

在 RDS 实例的「数据安全性 → SSL」确认 SSL 覆盖要测试的连接地址。下载 CA 证书，解压取 PEM 文件。阿里云的[云端证书说明](https://help.aliyun.com/zh/rds/apsaradb-rds-for-mysql/configure-a-cloud-certificate-to-enable-ssl-encryption/)指出，云端证书一次只能保护一条链路，开关 SSL 会重启实例。若该地址没有启用 SSL，请先评估影响，勿直接更改生产实例或关闭客户端校验。

从仓库构建时，在项目根目录用 Node.js 24.12 或更高的 24.x 版本执行以下命令。若已有单文件检查包，直接进入解压目录执行 `node check-mysql.mjs` 即可。

```bash
npm ci
npm run build
node dist/check-mysql.mjs
```

按提示输入 RDS 外网连接地址（仅主机名）、端口、已存在的数据库名、数据库账号、CA 文件路径和数据库密码。端口默认 3306，库名和账号默认 rent_book 和 rent_user，请按实际值填写。可用仅限该库的 SELECT 账号。密码不回显、不保存。请勿将密码放在命令行、前端或仓库中。交互模式强制验证证书和主机名。仅在默认信任库已包含所需 CA 时留空证书路径。

- 出现「连接成功」和「SELECT 1 通过」表明当前机器上的项目驱动已登录目标库并执行查询。核对实际 MySQL 和 TLS 版本。
- 表计数仅反映可见且使用 InnoDB 的预期表名。空库出现 0/5 也可以通过连接检查。5/5 不保证表结构或写入权限正确。
- 检查不读取账本内容、不建表、不写入、不启动网站，也不会生成切换标记。遇到错误只分享「检查结果」下方的提示，避免截到上方的连接信息。
- 之后可以把同一个检查文件放在与 RDS 内网互通的 ECS 上，用 `/opt/rent-book/node/bin/node check-mysql.mjs` 重测。使用 ECS 私网 IP 配置白名单，核对内网地址和匹配的 CA。电脑测试成功不能代替这一步。

现有应用包也包含同一检查逻辑。构建后执行 `node dist/rent.mjs check-mysql --prompt` 可以临时输入参数。配置好下方的 mysql.env 后，使用 `node dist/rent.mjs check-mysql` 或 `node dist/check-mysql.mjs --config` 可直接复用该文件，路径默认是 `/var/lib/rent-book/mysql.env`，可通过 RENT_DATA 指定其所在目录。

到这里就可以结束连接测试。下面的建表、演练和正式迁移仅在确定切库时使用。迁移演练会把真实流水发往目标库。

## 1. 准备空数据库

在 RDS 中创建专用的空库 `rent_book`，字符集选 `utf8mb4`。允许应用服务器的私网 IP 访问数据库。按[结构版本管理与 SQL 留痕](database/README.md)配置独立迁移账号并执行 `npm run db:status -- rent_book`。空库使用 `npm run db:migrate -- rent_book`。原先已建好五张表的环境，核对一致后才执行 `npm run db:baseline -- rent_book`。上述两条写入命令按实际情况选用。用 `npm run db:history -- rent_book` 查看记录。

给应用账号 `rent_user` 授予该库的 SELECT、INSERT、UPDATE 和 DELETE 权限。迁移和日常运行都使用这个账号。账本使用流水、共同记账成员、授权设备、房东会话和账本标识五张业务表。另有一张独立的结构迁移历史表，不纳入业务快照。金额继续按分保存，租约、回收站和收支状态从流水重建。请勿直接在数据库工具中改流水。

## 2. 接入 ECS

确认支持 MySQL 的版本已经发布到 ECS。已有 ECS 的自动发布只会更新应用包，还需从同一版本的可信代码目录安装下列两个脚本。首次用新版安装脚本部署的机器已包含这一步。

```bash
sudo install -m 0755 ops/sync.sh /opt/rent-book/sync.sh
sudo install -m 0755 ops/mysql-migrate.sh /opt/rent-book/mysql-migrate.sh
sudo -u rentapp /opt/rent-book/node/bin/node /opt/rent-book/current/rent.mjs storage
```

迁移前应输出 `sqlite`。在服务器上用 `rentapp` 用户编辑受保护的配置。命令不会把密码放进命令行。

```bash
sudo -u rentapp sh -c 'umask 077; cd /var/lib/rent-book && exec vi -n mysql.env'
sudo chmod 0600 /var/lib/rent-book/mysql.env
```

示例中的主机名和密码需要替换。填写 RDS 内网连接地址，不加协议、端口或路径。密码中的空格和井号需要用引号保护。配置由 Node.js 解析，不要通过 shell 执行。

```ini
MYSQL_HOST=replace-me.mysql.rds.aliyuncs.com
MYSQL_PORT=3306
MYSQL_DATABASE=rent_book
MYSQL_USER=rent_user
MYSQL_PASSWORD='请在服务器上填写'
MYSQL_TLS=verify
MYSQL_CA=/etc/rent-book/rds-ca.pem
```

推荐在 RDS 为所用内网地址[启用 SSL](https://help.aliyun.com/zh/rds/apsaradb-rds-for-mysql/configure-a-cloud-certificate-to-enable-ssl-encryption/)，将对应 CA 文件放在上面的绝对路径，让 rentapp 可读。默认检查证书与主机名。使用系统信任的 CA 时可省略 MYSQL_CA。连接失败不会自动关闭校验重试。

若使用自管的隔离网络且明确接受账本数据明文传输，可以设置 `MYSQL_TLS=private` 并去掉 MYSQL_CA。此时必须用 `MYSQL_SERVER_PUBLIC_KEY` 指定经可信渠道核实的 MySQL 认证公钥文件路径。公钥仅用于密码认证。程序不会在线索取未经核实的公钥。

mysql.env 仅存放在 ECS 的账本目录。不要提交凭据、备份或真实数据，构建和 GitHub Actions 都无需数据库密码。

## 3. 先演练，再切换

先在原网页用房东账号做一次备份，另外保管一份可恢复的快照及 owner.json。执行演练会将原账本数据发到指定的 MySQL 库，在同一事务中逐行核对全部四张业务表，再重建账本进行比较，最后回滚。确认目标实例属于自己，避免将真实账本发给测试库。

```bash
sudo bash /opt/rent-book/mysql-migrate.sh --dry-run
```

核对返回的流水数、版本、成员数、租约数和收支数。演练通过后在低峰期执行下列命令。正式切换会短暂停止应用，期间不要手动启动服务、改密码或提交发布。

```bash
sudo bash /opt/rent-book/mysql-migrate.sh --apply
```

脚本使用与发布任务相同的锁，先演练，再停止应用，留存完整快照并重新迁移最新数据。目标账本已初始化或目标表非空时会拒绝写入。提交后写入本机标识，检查 MySQL，生成首份备份并恢复原先在运行的服务。若原先已停服，确认后手动启动。房东密码校验文件仍在 ECS 的 owner.json 中。

登录网页，在「备份」中确认显示 MySQL，核对租约、已收和待收金额、回收站、邀请权限。也可在 ECS 运行以下命令，只会显示统计与存储类型。

```bash
sudo -u rentapp /opt/rent-book/node/bin/node /opt/rent-book/current/rent.mjs inspect
```

## 4. 备份与故障处理

- 切换前快照位于 `/var/lib/rent-book/backups/migration-*.sqlite`。原 ledger.sqlite 保留在原处，切换后它不会再更新。
- 切换后的手动、每日、发布前快照在 `/var/lib/rent-book/backups/mysql/` 下。使用 InnoDB 一致性读，保存为经过校验的完整 SQLite 文件，包含成员和会话。请在异机加密保管。网页导出的 JSON 只有流水。
- 若本机出现 mysql.pending，说明提交结果待确认。保持停服，核对连接和错误后重新运行同一条 --apply 命令。只会继续未提交的迁移，或核对本次迁移的标识和全部数据完全相同后确认。请勿删除 pending 文件强制回到旧账本。
- 若已有 mysql.active，程序只会连接该标识对应的 MySQL 账本。配置缺失、断网或账本不符时停止操作，避免向旧账本写入。修复后执行 inspect 并重启服务。迁移后只回滚到支持 MySQL 的程序版本。
- 确需恢复到 SQLite 时，先停止发布、应用和定时备份，另存 MySQL 数据、配置和标识文件。在隔离目录中用最新完整快照及 owner.json 按 [恢复说明](DEPLOY.md) 验证，核对快照之后的变动和成员权限。确认无数据遗漏后再切换数据目录与启动服务。避免直接启用迁移前的旧文件。

## 本地集成测试

使用一次性的本机 MySQL 8.4 测试服务和具备建临时库及临时账号权限的本机测试账号。执行 `npm ci`、`npm run build` 后运行 `npm run test:mysql`。测试强制连接 localhost，使用环境变量 RENT_TEST_MYSQL_PASSWORD、可选的 RENT_TEST_MYSQL_PORT，以及 RENT_TEST_MYSQL_CA 或 RENT_TEST_MYSQL_PUBLIC_KEY。仅创建并清理随机命名的测试库与账号。常规 `npm test` 不访问外部数据库。

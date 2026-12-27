# 收租手记 · MySQL 8.4 结构版本与 SQL 记录

| 需要做什么 | 入口 | 对目标库的影响 |
| --- | --- | --- |
| 查看初始表结构 | [V001__init.sql](migrations/V001__init.sql) | 包含五条建表语句，无真实数据、库名、账号或授权 |
| 空库第一次安装 | `npm run db:migrate -- rent_book_test` | 建[历史表](history.sql)，应用尚未执行的版本 |
| 接管已有五表的环境 | `npm run db:baseline -- rent_book_test` | 先比对五表，匹配后创建历史表、登记 V001。保持业务数据原样 |
| 只读核查 | `npm run db:status -- rent_book_test` · [核对 SQL](verify.sql) | 不建表、不写数据 |
| 查看执行人、时间和逐条结果 | `npm run db:history -- rent_book_test` | 查询该库的迁移记录。没有历史表时返回空列表 |

## 新环境

使用含有本目录的源码，在项目根目录运行。准备 MySQL 8.4 的独立 `utf8mb4` 空库和对应环境的专用迁移账号。第一次安装需要目标库的 `CREATE`、`REFERENCES`、`SELECT`、`INSERT` 和 `UPDATE`。后续版本按脚本单独评估。迁移凭据和日常服务配置分开存放，只有受信任的迁移任务可读。业务账号无需建表权限。

在仓库外创建 `migration.env`。示例值均需替换，密码只在目标主机的私密编辑器内填写。Linux 文件权限设为 0600，Windows 使用仅限执行人读取的文件权限。

```dotenv
MYSQL_HOST=mysql.example.com
MYSQL_PORT=3306
MYSQL_DATABASE=rent_book_test
MYSQL_USER=rent_migrator
MYSQL_PASSWORD='<本环境专用凭据>'
MYSQL_TLS=verify
MYSQL_CA=/absolute/path/mysql-ca.pem
```

使用 Node.js 24.12 以上的 24.x。库名取自配置，命令里还需再指定一次。写入前校验实际选库、TLS、数据库版本和自动提交。不同环境使用不同配置文件。切勿把生产配置用于自动化测试。

```bash
npm ci
npm run db:check
export RENT_MIGRATION_CONFIG=/absolute/path/migration.env
npm run db:status -- rent_book_test
npm run db:migrate -- rent_book_test
npm run db:history -- rent_book_test
```

PowerShell 用 `$env:RENT_MIGRATION_CONFIG = 'C:\secure\migration.env'` 设置路径。若报告 `needsBaseline: true`，按下一节处理。空库成功应用 V001 后，共有五张业务表和一张版本表。重复运行不会重建已登记的表。此命令不会导入租约、创建设备或切换 SQLite。真实账本迁移另见 [MYSQL.md](../MYSQL.md)。

## 已有五张表

1. 先备份，再运行 `db:status`。工具会对照[隔离实例生成的结构快照](v001.structure.json)逐张比较 `SHOW CREATE TABLE`。缺表、多表、字段或约束不匹配时停止，保持原结构。不同 MySQL 输出格式也可能导致严格比对拒绝登记，须先人工检查。
2. 确认有权添加版本表后，运行 `npm run db:baseline -- rent_book_test`。只把 V001 标为 `baselined`，记录本次核验的执行人及时间，不补造早期执行时间。即使存在 V002 也不会自动执行。
3. 用 `db:history` 核对后再按需运行 `db:migrate`。已有记录时禁止再次登记。业务表 `rent_meta.schema_version` 仍表示账本数据格式，与迁移编号独立。

## 以后怎样提交 SQL

| 版本 | 变更 | 验收 |
| --- | --- | --- |
| V001 | `rent_journal`、`rent_members`、`rent_devices`、`owner_sessions`、`rent_meta` | 五表二十列，五个主键、一个唯一约束、一个外键、一个检查约束 |

- 在 `migrations/` 增加连续编号的文件，例如 `V002__add_lookup_index.sql`。每个新文件一条语句，文件头用 `--` 写明用途、影响、验证方法和恢复方案。提交时同步本表。已发布文件禁止修改、改名或删除。旧入口 [ops/mysql-schema.sql](../ops/mysql-schema.sql) 仅作为冻结的 V001 兼容副本。程序检查副本与版本文件的内容和摘要。
- 先运行 `npm run db:check` 检查文件名、版本及初始脚本，再在隔离库演练。后续允许评审过的建表、建索引、改表、插入和更新。禁止把密码、生产导出、真实用户记录或授权语句写入迁移。语句类型检查只用于防误操作，需使用受限数据库账号和代码评审。高风险变更需单独审批与记录。
- 执行任务使用同一连接取库级互斥锁。历史表按版本保存文件名、SHA-256、执行账号、UTC 时间、结果和每条语句的顺序、指纹及进度。部署目标与 Git 中的已执行记录不一致时停止。日常服务及 GitHub 发布流程不会自动运行 DDL。
- MySQL 建表可能隐式提交。失败或中断后先运行 `db:history`，核对 `running`、`failed`、`unknown` 对应的真实结构和备份。不要删记录或盲目重跑。恢复到已验证的变更前快照，或由管理员评审修复脚本并记录处理结果后再继续。

## 应用 SQL 记录

MySQL 连接池在查询、变更、事务开始、提交及回滚后输出 `mysql.statement` JSON 到标准错误。字段包含 UTC 时间、来源、调用范围标识、操作类型、SQL 模板摘要、耗时、成功标记和脱敏错误代码。不要输出 SQL 正文、参数、连接串、业务返回值或原始错误。服务由 systemd 托管时可使用以下命令查最近的记录。

```bash
sudo journalctl -u rent-book.service --since today -o cat | grep '"event":"mysql.statement"'
```

保留期取决于日志收集和轮转配置。请按磁盘容量配置，重要环境另行保存审计副本。数据库账号和调用标识无法唯一识别共用账号背后的自然人。迁移历史与服务日志覆盖本项目提供的 MySQL 执行路径。直接粘贴 SQL 到客户端、其他程序直连和云控制台操作需另行配置数据库审计。若日常账号具有整库写权限，也能改历史表，生产环境建议将其业务权限限制到五张业务表。

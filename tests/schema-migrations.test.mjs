import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, copyFileSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createConnection } from 'mysql2/promise'
import { catalog, root } from '../database/catalog.mjs'
import { migrate } from '../database/migrate.mjs'
import { auditedPool, fingerprint } from '../src/server/mysql-audit.mjs'

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rent-migrations-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function cli(mode, db, config) {
  return spawnSync(process.execPath, [join(root, 'cli.mjs'), mode, db], {
    encoding: 'utf8',
    timeout: 20000,
    env: { RENT_MIGRATION_CONFIG: config },
  })
}
function withV2(t, sql) {
  const dir = temporary(t)
  copyFileSync(join(root, 'migrations', 'V001__init.sql'), join(dir, 'V001__init.sql'))
  writeFileSync(join(dir, 'V002__test.sql'), sql)
  return catalog(dir)
}
test('V001 是已核对的五表 SQL。版本连续、不可重名，补数语句中的分号不会被切开', (t) => {
  const [first] = catalog()
  assert.equal(first.statements.length, 5)
  assert.deepEqual(
    first.statements.map((q) => /CREATE TABLE (\w+)/.exec(q)[1]),
    ['rent_journal', 'rent_members', 'rent_devices', 'owner_sessions', 'rent_meta']
  )
  const dir = temporary(t)
  const base = join(dir, first.name)
  copyFileSync(join(root, 'migrations', first.name), base)
  writeFileSync(join(dir, 'V003__gap.sql'), 'CREATE TABLE x (id INT)')
  assert.throws(() => catalog(dir), /连续/)
  writeFileSync(join(dir, 'V002__one.sql'), 'CREATE TABLE y (id INT)')
  writeFileSync(join(dir, 'V002__two.sql'), 'CREATE TABLE z (id INT)')
  assert.throws(() => catalog(dir), /连续/)
  writeFileSync(base, '-- edited')
  assert.throws(() => catalog(dir), /不可修改/)
  assert.throws(() => withV2(t, 'ALTER TABLE rent_meta DROP COLUMN book_id;'), /单独审批/)
  assert.equal(withV2(t, "UPDATE rent_meta SET book_id='a;b' WHERE id=1;")[1].statements.length, 1)
})
test('命令在访问网络前拒绝库名不符、权限过宽和关闭 TLS 的配置', (t) => {
  const f = join(temporary(t), 'config.env')
  writeFileSync(f, 'MYSQL_DATABASE=example\nMYSQL_TLS=private\nMYSQL_PASSWORD=sensitive-fixture\n', {
    mode: 0o600,
  })
  assert.match(cli('apply', 'other', f).stderr, /不一致/)
  const refused = cli('apply', 'example', f)
  assert.match(refused.stderr, /校验证书/)
  assert.doesNotMatch(refused.stderr, /sensitive-fixture/)
  if (process.platform !== 'win32') {
    chmodSync(f, 0o644)
    assert.match(cli('apply', 'example', f).stderr, /0600/)
  }
})
test('MySQL 语句级日志覆盖读、写、事务和失败，并过滤参数、返回值和错误原文', async () => {
  const events = []
  const failure = Object.assign(Error('fake-private-error'), { code: 'ER_DUP_ENTRY' })
  const c = {
    beginTransaction() {},
    async execute() {
      throw failure
    },
    rollback() {},
    commit() {},
  }
  const pool = auditedPool(
    { getConnection: async () => c, query: async () => [[{ value: 'fake-private-row' }]] },
    'unit',
    (x) => events.push(x)
  )
  await pool.query('SELECT ?', ['fake-private-query'])
  const conn = await pool.getConnection()
  await conn.beginTransaction()
  await assert.rejects(
    conn.execute({ sql: 'INSERT INTO fake_private VALUES (?)' }, ['fake-private-input']),
    /fake-private-error/
  )
  await conn.rollback()
  await conn.commit()
  assert.deepEqual(
    events.map((x) => x.operation),
    ['SELECT', 'START', 'INSERT', 'ROLLBACK', 'COMMIT']
  )
  assert.equal(events[2].error, 'ER_DUP_ENTRY')
  assert.equal(events[2].ok, false)
  assert.equal(events[1].session, events[3].session)
  assert.doesNotMatch(JSON.stringify(events), /fake.private|INSERT INTO|SELECT \?/i)
})
// Only run against an isolated localhost MySQL 8.4 with TLS, never an application config.
const local = { skip: process.env.RENT_TEST_MYSQL !== '1' || !process.env.RENT_TEST_MYSQL_CA }
async function fixture(t) {
  const dir = temporary(t),
    ca = process.env.RENT_TEST_MYSQL_CA
  const port = Number(process.env.RENT_TEST_MYSQL_PORT || 3306)
  const name = 'rent_schema_' + randomBytes(8).toString('hex')
  const key = randomBytes(28).toString('hex')
  const rootConn = await createConnection({
    host: 'localhost',
    user: 'root',
    port,
    password: process.env.RENT_TEST_MYSQL_PASSWORD,
    ssl: { ca: readFileSync(ca), verifyIdentity: true },
  })
  await rootConn.query('CREATE DATABASE ' + name + ' CHARACTER SET utf8mb4')
  t.after(async () => {
    try {
      await rootConn.query('DROP DATABASE ' + name)
      await rootConn.query("DROP USER IF EXISTS '" + name + "'@'localhost'")
    } finally {
      await rootConn.end()
    }
  })
  await rootConn.query('USE ' + name)
  await rootConn.query("CREATE USER '" + name + "'@'localhost' IDENTIFIED BY ?", [key])
  await rootConn.query(
    'GRANT CREATE,REFERENCES,SELECT,INSERT,UPDATE ON ' + name + ".* TO '" + name + "'@'localhost'"
  )
  const cfg = join(dir, 'migration.env')
  writeFileSync(
    cfg,
    [
      'MYSQL_HOST=localhost',
      'MYSQL_PORT=' + port,
      'MYSQL_USER=' + name,
      'MYSQL_PASSWORD=' + key,
      'MYSQL_CA=' + ca,
      'MYSQL_DATABASE=' + name,
    ].join('\n'),
    { mode: 0o600 }
  )
  return {
    db: rootConn,
    name,
    run(mode, success = true) {
      const r = cli(mode, name, cfg)
      assert.ok(!(r.stdout + r.stderr).includes(key))
      assert.equal(r.status, success ? 0 : 1, r.stderr.slice(-350))
      if (success) return JSON.parse(r.stdout)
      return r.stderr
    },
  }
}
test('空库初始化、重复执行、互斥、旧 SQL 漂移和后续补丁', local, async (t) => {
  const { db, name, run } = await fixture(t)
  assert.equal(run('status').recorded, 0)
  assert.deepEqual((await db.query('SHOW TABLES'))[0], [])
  const lock = 'rent-schema-' + fingerprint(name).slice(0, 48)
  await db.execute('SELECT GET_LOCK(?,0)', [lock])
  assert.match(run('apply', false), /已有迁移/)
  await db.execute('SELECT RELEASE_LOCK(?)', [lock])
  assert.deepEqual(run('apply').changed, ['V001__init.sql'])
  assert.equal((await db.query('SHOW TABLES'))[0].length, 6)
  assert.deepEqual(run('apply').changed, [])
  const [v] = run('history').history
  assert.equal(v.state, 'applied')
  assert.ok(v.executed_by.startsWith(name + '@') && v.finished_at)
  assert.deepEqual(
    v.steps.map((x) => x.state),
    Array(5).fill('applied')
  )
  assert.equal(v.checksum, catalog()[0].checksum)
  const bad = structuredClone(catalog())
  bad[0].checksum = '0'.repeat(64)
  await assert.rejects(migrate(db, 'apply', name, bad), /变化/)
  const files = withV2(t, 'CREATE TABLE test_patch (id INT PRIMARY KEY);')
  assert.deepEqual((await migrate(db, 'apply', name, files)).changed, ['V002__test.sql'])
  assert.deepEqual((await migrate(db, 'apply', name, files)).changed, [])
  assert.equal(run('history').history.length, 2)
  assert.match(run('apply', false), /变化/)
})
test('已有五表只允许严格基线登记，结构不符和缺表不产生变更，保留已有数据', local, async (t) => {
  const { db, run } = await fixture(t)
  assert.match(run('baseline', false), /仅允许/)
  const [v] = catalog()
  await db.query(v.statements[0])
  assert.match(run('apply', false), /数量不同/)
  for (const q of v.statements.slice(1)) await db.query(q)
  await db.query("INSERT INTO owner_sessions VALUES ('test-only',1)")
  await db.query('ALTER TABLE rent_members MODIFY label VARCHAR(80) NOT NULL')
  assert.match(run('baseline', false), /结构/)
  assert.equal((await db.query('SHOW TABLES'))[0].length, 5)
  await db.query('ALTER TABLE rent_members MODIFY label VARCHAR(64) NOT NULL')
  assert.equal(run('status').needsBaseline, true)
  assert.match(run('apply', false), /先运行 db:baseline/)
  assert.equal(run('baseline').recorded, 1)
  assert.equal(run('history').history[0].state, 'baselined')
  assert.match(run('baseline', false), /仅允许/)
  assert.deepEqual(run('apply').changed, [])
  assert.equal((await db.query('SELECT digest FROM owner_sessions'))[0][0].digest, 'test-only')
})
test('失败尝试有记录，中断与失败都会阻止静默重跑', local, async (t) => {
  const { db, name, run } = await fixture(t)
  run('apply')
  const two = withV2(t, 'CREATE TABLE owner_sessions (wrong int);')
  await assert.rejects(migrate(db, 'apply', name, two), /ER_TABLE_EXISTS_ERROR/)
  const h = run('history').history
  assert.equal(h[1].state, 'failed')
  assert.equal(h[1].steps[0].error, 'ER_TABLE_EXISTS_ERROR')
  await assert.rejects(migrate(db, 'apply', name, two), /失败或中断/)
  await db.query("UPDATE schema_migrations SET state='running' WHERE version=2")
  await assert.rejects(migrate(db, 'apply', name, two), /失败或中断/)
})

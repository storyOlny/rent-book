import test from 'node:test'
import { strict as assert } from 'node:assert'
import { randomBytes } from 'node:crypto'
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  renameSync,
  existsSync,
  chmodSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync, spawnSync } from 'node:child_process'
import { application, config, init, backend, migrateMySQL, importList } from '../dist/rent.mjs'
import { openLedger, integrity } from '../src/server/store.mjs'
import { origin, uid, pass, sample, post, harness } from './fixtures.mjs'

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'rent-84-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return config(root, origin)
}

test('未切换前只用 SQLite，缺少确认、凭据或迁移未完成时拒绝意外写入', async (t) => {
  const cfg = temporary(t)
  await init(cfg, pass)
  const cred = join(cfg.root, 'mysql.env')
  const active = join(cfg.root, 'mysql.active')
  writeFileSync(cred, 'MYSQL_HOST=localhost\n', { mode: 0o600 })
  assert.equal(backend(cfg), 'sqlite')
  await assert.rejects(() => migrateMySQL(cfg), /--dry-run/)
  await assert.rejects(() => migrateMySQL(cfg, '--apply'), /配置不完整/)
  assert.equal(existsSync(active), false)
  writeFileSync(join(cfg.root, 'mysql.pending'), uid())
  await assert.rejects(() => application(cfg), /迁移未确认/)
  renameSync(join(cfg.root, 'mysql.pending'), active)
  chmodSync(cred, 0o644)
  await assert.rejects(() => application(cfg), /0600/)
  rmSync(cred)
  await assert.rejects(() => application(cfg), { code: 'ENOENT' })
})

function runCheck(cfg, args = ['dist/rent.mjs', 'check-mysql']) {
  return spawnSync(process.execPath, args, {
    env: { RENT_DATA: cfg.root },
    encoding: 'utf8',
    timeout: 20000,
  })
}

test('只读检查拒绝不安全的配置和非交互密码，不建立本地账本', (t) => {
  const cfg = temporary(t)
  const cred = join(cfg.root, 'mysql.env')
  const secret = uid()
  const text = [
    'MYSQL_HOST=127.0.0.1',
    'MYSQL_USER=demo',
    'MYSQL_DATABASE=demo',
    'MYSQL_PASSWORD=' + secret,
  ].join('\n')
  writeFileSync(cred, text, { mode: 0o600 })
  for (const [args, reason] of [
    [undefined, /勿填 IP/],
    [['dist/check-mysql.mjs'], /交互式终端/],
    [['dist/rent.mjs', 'check-mysql', '--password', secret], /命令行/],
  ]) {
    const result = runCheck(cfg, args)
    assert.equal(result.status, 1)
    assert.match(result.stderr, reason)
    assert.ok(!(result.stdout + result.stderr).includes(secret))
  }
  chmodSync(cred, 0o644)
  assert.match(runCheck(cfg).stderr, /0600/)
  assert.deepEqual(readdirSync(cfg.root), ['mysql.env'])
})

// Never consume the production environment or an arbitrary network address.
// Use a randomly named database on a throwaway local MySQL server only.
const local = process.env.RENT_TEST_MYSQL === '1'
async function fixture(t, cfg, readOnly = false) {
  const { createConnection } = await import('mysql2/promise')
  const port = Number(process.env.RENT_TEST_MYSQL_PORT || 3306)
  const ca = process.env.RENT_TEST_MYSQL_CA
  const key = process.env.RENT_TEST_MYSQL_PUBLIC_KEY
  assert.ok(ca || key, '本地 MySQL 测试需要指定 CA 或可信服务器公钥')
  const root = await createConnection({
    host: 'localhost',
    port,
    user: 'root',
    password: process.env.RENT_TEST_MYSQL_PASSWORD,
    serverPublicKey: !ca && key ? readFileSync(key) : undefined,
    ssl: ca ? { ca: readFileSync(ca), verifyIdentity: true } : undefined,
  })
  const name = 'rent_test_' + randomBytes(7).toString('hex')
  const password = randomBytes(25).toString('hex')
  await root.query('CREATE DATABASE ' + name + ' CHARACTER SET utf8mb4')
  t.after(async () => {
    try {
      await root.query('DROP DATABASE ' + name)
      await root.query("DROP USER IF EXISTS '" + name + "'@'localhost'")
    } finally {
      await root.end()
    }
  })
  await root.query('USE ' + name)
  if (!readOnly) await installTables(root)
  await root.query("CREATE USER '" + name + "'@'localhost' IDENTIFIED BY ?", [password])
  const permissions = readOnly ? 'SELECT' : 'SELECT,INSERT,UPDATE,DELETE'
  await root.query('GRANT ' + permissions + ' ON ' + name + ".* TO '" + name + "'@'localhost'")
  const env = [
    'MYSQL_HOST=localhost',
    'MYSQL_PORT=' + port,
    'MYSQL_USER=' + name,
    'MYSQL_PASSWORD=' + password,
    'MYSQL_DATABASE=' + name,
    ca ? 'MYSQL_CA=' + ca : 'MYSQL_TLS=private\nMYSQL_SERVER_PUBLIC_KEY=' + key,
  ].join('\n')
  writeFileSync(join(cfg.root, 'mysql.env'), env, { mode: 0o600 })
  return root
}

async function installTables(root) {
  const ddl = readFileSync(new URL('../ops/mysql-schema.sql', import.meta.url), 'utf8')
  for (const q of ddl
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean))
    await root.query(q)
}

test(
  '仅有 SELECT 权限也能验证连接，空库和已有表均不变，失败时不输出连接信息',
  { skip: !local },
  async (t) => {
    const cfg = temporary(t)
    const root = await fixture(t, cfg, true)
    const path = join(cfg.root, 'mysql.env')
    const env = readFileSync(path, 'utf8')
    const user = env.match(/^MYSQL_USER=(.*)$/m)[1]
    const secret = env.match(/^MYSQL_PASSWORD=(.*)$/m)[1]
    const empty = runCheck(cfg)
    assert.equal(empty.status, 0, empty.stderr)
    assert.match(empty.stdout, /连接成功.*SELECT 1 通过/)
    assert.match(empty.stdout, process.env.RENT_TEST_MYSQL_CA ? /TLSv1\.[23]/ : /未使用 TLS/)
    assert.match(empty.stdout, /0\/5/)
    assert.deepEqual((await root.query('SHOW TABLES'))[0], [])
    await installTables(root)
    await root.query("INSERT INTO owner_sessions VALUES ('test-only-session', 1)")
    const existing = runCheck(cfg, ['dist/check-mysql.mjs', '--config'])
    assert.equal(existing.status, 0, existing.stderr)
    assert.match(existing.stdout, /5\/5/)
    assert.deepEqual((await root.query('SELECT digest FROM owner_sessions'))[0], [
      { digest: 'test-only-session' },
    ])
    writeFileSync(path, env.replace(secret, secret + 'x'))
    const denied = runCheck(cfg)
    assert.equal(denied.status, 1)
    assert.match(denied.stderr, /登录被拒绝/)
    for (const result of [empty, existing, denied]) {
      for (const value of [user, secret, 'localhost', 'test-only-session', cfg.root]) {
        assert.ok(!(result.stdout + result.stderr).includes(value))
      }
    }
    assert.deepEqual(readdirSync(cfg.root), ['mysql.env'])
    assert.equal(backend(cfg), 'sqlite')
  }
)

test('MySQL 8.4 完整迁移、双端写入、撤销、恢复、备份及重新打开', { skip: !local }, async (t) => {
  const cfg = temporary(t)
  const root = await fixture(t, cfg)
  await init(cfg, pass)
  let app = await application(cfg)
  t.after(() => app.close())
  let send = harness(app)
  const [, owner] = await send('/api/owner', { password: pass })
  const lease = { ...sample(), note: "测试🏡 O'Neil \\ 换行\n第二行" }
  const payment = {
    id: uid(),
    leaseId: lease.id,
    type: 'rent',
    method: '微信',
    date: lease.start,
    amount: 123456,
    note: '测试',
  }
  await send('/api/book', post(0, { op: 'new', lease, paid: [payment] }), owner)
  const [invite] = await send('/api/book', { task: 'invite', label: '一起记账' }, owner)
  const [, guest] = await send('/api/book', { task: 'join', nickname: '亲友', code: invite.code })
  const [next] = await send('/api/book', { task: 'invite', label: '另一位' }, owner)
  await send('/api/book', post(1, { op: 'deleteLease', id: lease.id }), owner)
  const [before] = await send('/api/book', null, owner)
  await app.close()
  // A nonempty last table fails after earlier copies. Nothing must be committed.
  await root.execute("INSERT INTO owner_sessions VALUES ('test', 1)")
  await assert.rejects(() => migrateMySQL(cfg, '--apply'), /非空/)
  await root.execute("DELETE FROM owner_sessions WHERE digest='test'")
  assert.equal(backend(cfg), 'sqlite')
  const dry = await migrateMySQL(cfg, '--dry-run')
  assert.equal(dry.dryRun, true)
  assert.equal(dry.events, 2)
  assert.equal(backend(cfg), 'sqlite')
  for (const table of ['rent_journal', 'rent_members', 'rent_devices', 'owner_sessions', 'rent_meta'])
    assert.deepEqual((await root.query('SELECT * FROM ' + table))[0], [])
  assert.deepEqual(await migrateMySQL(cfg, '--apply'), { ...dry, dryRun: false })
  assert.equal(backend(cfg), 'mysql')
  await assert.rejects(() => migrateMySQL(cfg, '--apply'), /重复/)
  // Recover a lost commit response with the exact same rows and ledger id.
  renameSync(join(cfg.root, 'mysql.active'), join(cfg.root, 'mysql.pending'))
  await migrateMySQL(cfg, '--apply')
  app = await application(cfg)
  send = harness(app)
  assert.deepEqual((await send('/api/book', null, owner))[0], before)
  assert.equal((await send('/api/manage', null, owner))[0].storage, 'mysql')
  await send('/api/book', post(2, { op: 'restoreLease', id: lease.id }), owner)
  async function race(data, ticket = '') {
    const statuses = await Promise.all(
      [1, 2].map(
        async () =>
          (
            await app.route(
              new Request(origin + '/api/book', {
                method: 'POST',
                headers: {
                  origin,
                  'x-rent-book': '1',
                  'content-type': 'application/json',
                  cookie: ticket,
                },
                body: JSON.stringify(data),
              })
            )
          ).status
      )
    )
    return statuses.sort()
  }
  assert.deepEqual(await race({ task: 'join', nickname: '测试三', code: next.code }), [200, 403])
  assert.deepEqual(
    await race(post(3, { op: 'collect', receipt: { ...payment, id: uid() } }), guest),
    [200, 409]
  )
  await send('/api/book', post(4, { op: 'void', id: payment.id }), guest)
  await send('/api/book', post(5, { op: 'restoreReceipt', id: payment.id }), owner)
  await send('/api/book', { task: 'revoke', id: invite.members[0].id }, owner)
  await send('/api/book', null, guest, 401)
  const [book] = await send('/api/book', null, owner)
  assert.equal(
    book.book.receipts.reduce((n, v) => n + v.amount, 0),
    2 * payment.amount
  )
  assert.equal(book.book.leases[0].note, lease.note)
  const [info] = await send('/api/manage', { task: 'backup' }, owner)
  assert.equal(info.revision, 6)
  const folder = join(cfg.backups, 'mysql')
  const file = join(folder, readdirSync(folder)[0])
  const copy = openLedger(file)
  assert.deepEqual(integrity(copy.sql), { rev: 6, events: 6, members: 1 })
  copy.sql.close()
  const [data] = await send('/api/manage', { task: 'export' }, owner)
  assert.equal(data.events.length, 6)
  await send('/api/logout', {}, owner)
  await send('/api/book', null, owner, 401)
  await app.close()
  const recovered = temporary(t)
  copyFileSync(file, recovered.file)
  copyFileSync(cfg.secrets, recovered.secrets)
  const restored = await application(recovered)
  try {
    const load = harness(restored)
    assert.deepEqual((await load('/api/book', null, owner))[0], book)
    await load('/api/book', null, guest, 401)
  } finally {
    await restored.close()
  }
  const original = openLedger(cfg.file)
  assert.equal(integrity(original.sql).rev, 2)
  original.sql.close()
  // Production only copies the bundle into a release directory, no node_modules.
  const bundle = join(cfg.root, 'rent.mjs')
  copyFileSync('dist/rent.mjs', bundle)
  const run = (cmd) =>
    execFileSync(process.execPath, [bundle, cmd], {
      env: { RENT_DATA: cfg.root },
      encoding: 'utf8',
    })
  assert.equal(run('storage').trim(), 'mysql')
  assert.match(run('inspect'), /mysql/)
  assert.match(run('backup'), /daily-.*sqlite/)
  app = await application(cfg)
  send = harness(app)
  const [, fresh] = await send('/api/owner', { password: pass })
  assert.deepEqual((await send('/api/book', null, fresh))[0], book)
  await send('/api/book', { task: 'invite', label: '新成员' }, fresh)
  await send('/api/book', post(6, { op: 'deleteLease', id: lease.id }), fresh)
  const [deleted] = await send('/api/book', null, fresh)
  assert.equal(deleted.book.removedLeases[0].receipts.length, 2)
  await send('/api/book', post(7, { op: 'restoreLease', id: lease.id }), fresh)
  const other = temporary(t)
  await fixture(t, other)
  await init(other, pass)
  await migrateMySQL(other, '--apply')
  const dest = join(other.root, 'transfer.json')
  writeFileSync(dest, JSON.stringify(data))
  const stats = await importList(other, dest)
  assert.equal(stats.rev, 6)
  await assert.rejects(() => importList(other, dest), /空账本/)
  writeFileSync(join(other.root, 'mysql.active'), uid())
  await assert.rejects(() => application(other), /标识/)
})

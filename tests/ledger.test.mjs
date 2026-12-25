import test from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtempSync, readdirSync, rmSync, writeFileSync, copyFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID, randomBytes } from 'node:crypto'
import { application, config, init, importList, version } from '../dist/rent.mjs'
import { openLedger, integrity } from '../src/server/store.mjs'
const tmp = () => mkdtempSync(join(tmpdir(), 'ledger-test-'))
const origin = 'https://local.invalid'
const uid = () => randomUUID()
const pass = randomBytes(24).toString('hex')
const sample = () => ({
  id: uid(),
  tenant: '测试用户甲',
  home: '模拟房源',
  phone: '',
  start: '2024-08-31',
  months: 12,
  cycle: '6',
  monthly: 260000,
  advance: 7,
  deposit: 200000,
  note: '',
  due: {},
})
const post = (rev, action) => ({ task: 'mutate', rev, action })
function harness(app) {
  return async function send(url, input = null, ticket = '', expected = 200, override = {}) {
    const req = new Request(origin + url, {
      method: input ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        'x-rent-book': '1',
        origin,
        cookie: ticket,
        ...override,
      },
      body: input ? JSON.stringify(input) : undefined,
    })
    const res = await app.route(req)
    const data = await res.json()
    assert.equal(res.status, expected, JSON.stringify(data).slice(0, 180))
    if (expected !== 200) {
      assert(!data.book)
      assert(!data.members)
      assert(!data.events)
    }
    return [data, res.headers.get('set-cookie')?.split(';')[0]]
  }
}
test('首次密码校验失败不落盘，重试可在同一目录完成初始化', async (t) => {
  const dir = tmp()
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const cfg = config(dir, origin)
  for (const n of [0, 15, 129]) {
    await assert.rejects(() => init(cfg, randomBytes(65).toString('hex').slice(0, n)), /16 到 128/)
    assert.deepEqual(readdirSync(dir), [])
  }
  await init(cfg, randomBytes(8).toString('hex'))
  assert.ok(existsSync(cfg.secrets) && existsSync(cfg.file))
  await assert.rejects(() => init(cfg, pass), /拒绝覆盖/)
})
test('发布前校验、权限、重开数据库、备份和恢复', async (t) => {
  const dir = tmp(),
    cfg = config(dir, origin)
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  assert.throws(() => openLedger(cfg.file))
  assert(!existsSync(cfg.file))
  await init(cfg, pass)
  await assert.rejects(() => init(cfg, pass))
  let app = application(cfg),
    send = harness(app)
  const page = await app.route(new Request(origin + '/'))
  assert((await page.text()).includes('收租手记'))
  assert.equal((await send('/healthz'))[0].version, version)
  await send('/api/book', null, '', 401, {
    'oai-authenticated-user-id': 'user',
    'oai-authenticated-user-email': 'a@example.invalid',
  })
  await send('/api/owner', { password: 'invalid' }, '', 401)
  await send('/api/owner', { password: pass }, '', 403, { origin: 'https://other.invalid' })
  const [, owner] = await send('/api/owner', { password: pass })
  const l = sample()
  const base = {
    id: uid(),
    type: 'rent',
    date: l.start,
    leaseId: l.id,
    amount: 555000,
    note: '',
    method: '转账',
  }
  const deposit = { ...base, id: uid(), type: 'deposit', amount: l.deposit }
  const create = post(0, { op: 'new', lease: l, paid: [base, deposit] })
  await send('/api/book', create, owner)
  await send('/api/book', create, owner, 409)
  const [r] = await send('/api/book', { task: 'invite', label: '测试邀请' }, owner)
  const joinData = { task: 'join', code: r.code, nickname: '测试乙' }
  const [, guest] = await send('/api/book', joinData)
  await send('/api/book', joinData, '', 403)
  await send('/api/manage', { task: 'export' }, guest, 403)
  await send('/api/book', { task: 'invite', label: '未许可' }, guest, 403)
  await send('/api/book', post(1, { op: 'archive', id: l.id, archived: true }), guest, 403)
  const extra = { ...base, id: uid(), amount: 1005000 }
  await send('/api/book', post(1, { op: 'collect', receipt: extra }), guest)
  const [view] = await send('/api/book', null, owner)
  assert.equal(view.book.receipts[0].author, '测试乙')
  assert.equal(
    view.book.receipts.filter((x) => x.type === 'rent').reduce((a, x) => a + x.amount, 0),
    1560000
  )
  await send(
    '/api/book',
    post(2, { op: 'collect', receipt: { ...extra, id: uid(), amount: 5000000 } }),
    owner,
    400
  )
  await send('/api/manage', { task: 'backup' }, owner)
  const [ledger] = await send('/api/manage', { task: 'export' }, owner)
  assert(!JSON.stringify(ledger).includes(r.code))
  assert(!JSON.stringify(ledger).includes(owner))
  const file = join(dir, 'export.json')
  writeFileSync(file, JSON.stringify(ledger))
  const backups = readdirSync(cfg.backups).filter((x) => x.endsWith('.sqlite'))
  assert.equal(backups.length, 1)
  app.close()
  app = application(cfg)
  send = harness(app)
  assert.deepEqual((await send('/api/book', null, owner))[0], view)
  assert.equal((await send('/api/book', null, guest))[0].person.owner, false)
  const saved = openLedger(join(cfg.backups, backups[0]))
  assert.deepEqual(integrity(saved.sql), { events: 2, rev: 2, members: 1 })
  assert.equal(
    saved.sql.prepare('SELECT change FROM rent_journal WHERE revision=1').get().change,
    ledger.events[0].change
  )
  saved.sql.close()
  await send('/api/book', { task: 'revoke', id: r.members[0].id }, owner)
  await send('/api/book', null, guest, 401)
  await send('/api/logout', {}, owner)
  await send('/api/book', null, owner, 401)
  app.close()
  const other = config(join(dir, 'new'), origin)
  await init(other, pass)
  await importList(other, file)
  await assert.rejects(() => importList(other, file))
  const restored = application(other),
    request = harness(restored)
  const [, ticket] = await request('/api/owner', { password: pass })
  assert.deepEqual((await request('/api/book', null, ticket))[0].book, view.book)
  await request('/api/book', null, guest, 401)
  restored.close()
})
test('只接受本地地址或 HTTPS 域名', () => {
  assert.throws(() => config('/tmp', 'http://mydomain.invalid'))
  assert.throws(() => config('/tmp', 'https://mydomain.invalid/user'))
})

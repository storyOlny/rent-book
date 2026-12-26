import { createHash, scrypt, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  realpathSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  readdirSync,
  statSync,
  existsSync,
} from 'node:fs'
import { openDatabase, audit, journal, backend, migrateMySQL } from './database.mjs'
import { runCheck } from './mysql-check.mjs'
export { migrateMySQL, backend }
import { handle, replay } from './release'
import { promisify } from 'node:util'
const digest = (s) => createHash('sha256').update(s).digest('hex')
const days = 86400000,
  cookieName = '__Host-rent-owner'
const derive = (secret, salt) =>
  promisify(scrypt)(secret, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 })
const json = (value, status = 200, cookie) =>
  Response.json(value, {
    status,
    headers: { 'cache-control': 'private, no-store', ...(cookie ? { 'set-cookie': cookie } : {}) },
  })
const fail = (error, status = 400) => json({ error }, status)
const cookie = (value = '') =>
  cookieName +
  '=' +
  value +
  '; Max-Age=' +
  (value ? 30 * 86400 : 0) +
  '; HttpOnly; Secure; SameSite=Strict; Path=/'
const getID = (req) => {
  const token = req.headers
    .get('cookie')
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1)
  return /^[a-f0-9]{64}$/.test(token) ? digest(token) : ''
}
function safeText(s = '') {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
function page(icp, police) {
  const registration = icp
    ? '<a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">' + safeText(icp) + '</a>'
    : ''
  const badge = police
    ? '<a target="_blank" rel="noreferrer" href="https://beian.mps.gov.cn/#/query/webSearch?code=' +
      police.replace(/\D/g, '') +
      '">' +
      safeText(police) +
      '</a>'
    : ''
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#f5f6f3"><meta name="apple-mobile-web-app-capable" content="yes"><link rel="icon" href="/favicon.svg"><title>收租手记</title><link rel="stylesheet" href="/app.css"></head><body><div id="app">正在打开收租手记…</div><footer class="noticeFooter">' +
    registration +
    badge +
    '</footer><script src="/app.js" defer></script></body></html>'
  )
}
export const version = RELEASE
export function config(root, origin) {
  if (
    origin !== 'http://localhost:8787' &&
    (!/^https:\/\//.test(origin) || new URL(origin).origin !== origin)
  )
    throw Error('请设置正确的 HTTPS 地址，不带结尾斜线')
  return {
    root,
    origin,
    file: join(root, 'ledger.sqlite'),
    secrets: join(root, 'owner.json'),
    backups: join(root, 'backups'),
  }
}
export async function init(cfg, secret, reset = false) {
  if (typeof secret !== 'string' || secret.length < 16 || secret.length > 128)
    throw Error('房东密码长度应在 16 到 128 之间')
  if (!reset && (existsSync(cfg.secrets) || existsSync(cfg.file)))
    throw Error('已经初始化，拒绝覆盖房东账号')
  const salt = randomBytes(32).toString('hex'),
    value = (await derive(secret, salt)).toString('hex')
  const db = await openDatabase(cfg, !reset)
  try {
    await db.prepare('DELETE FROM owner_sessions').run()
    writeFileSync(cfg.secrets + '.new', JSON.stringify({ salt, value }), { mode: 0o600 })
    renameSync(cfg.secrets + '.new', cfg.secrets)
    mkdirSync(cfg.backups, { recursive: true, mode: 0o700 })
  } finally {
    await db.close()
  }
}
function lastBackup(dir) {
  if (!existsSync(dir)) return null
  const dates = readdirSync(dir)
    .filter((f) => f.endsWith('.sqlite'))
    .map((f) => statSync(join(dir, f)).mtimeMs)
  return dates.length ? Math.max(...dates) : null
}
export async function importList(cfg, file) {
  const input = JSON.parse(readFileSync(file, 'utf8'))
  const list = Array.isArray(input) ? input : input.events
  if (!Array.isArray(list) || !list.length) throw Error('请选择含完整流水的账本文件')
  replay(list)
  const db = await openDatabase(cfg)
  try {
    if ((await db.stats()).events) throw Error('仅允许导入空账本')
    await db.backup('import')
    await db.importRows(list)
    return await audit(db)
  } finally {
    await db.close()
  }
}
export async function application(cfg) {
  const { salt, value } = JSON.parse(readFileSync(cfg.secrets, 'utf8'))
  if (!/^[a-f0-9]{64}$/.test(salt) || !/^[a-f0-9]{64}$/.test(value)) throw Error('登录配置异常')
  const storage = backend(cfg)
  const db = await openDatabase(cfg)
  try {
    await audit(db)
  } catch (error) {
    await db.close()
    throw error
  }
  const index = page(process.env.ICP_NUMBER, process.env.POLICE_NUMBER)
  const attempts = new Map()
  let computing = false,
    writing = false
  function allowed(address) {
    const now = Date.now()
    if (attempts.size > 3000) for (const [key, a] of attempts) if (a.at < now) attempts.delete(key)
    if (attempts.size > 4096 && !attempts.has(address)) return false
    let bucket = attempts.get(address)
    if (!bucket || bucket.at < now) {
      bucket = { at: now + 300000, count: 0 }
      attempts.set(address, bucket)
    }
    return ++bucket.count <= 12
  }
  async function state() {
    const dir = storage === 'mysql' ? join(cfg.backups, 'mysql') : cfg.backups
    return { version, storage, revision: (await db.stats()).rev, lastBackup: lastBackup(dir) }
  }
  async function route(req, client = 'test') {
    const path = new URL(req.url).pathname
    if (req.method === 'GET' && path === '/healthz') {
      await db.prepare('SELECT revision FROM rent_journal ORDER BY revision DESC LIMIT 1').first()
      return json({ ok: true, version })
    }
    if (req.method === 'GET' && path === '/')
      return new Response(index, {
        headers: { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'no-store' },
      })
    if (req.method === 'GET' && Object.hasOwn(BUNDLE_ASSETS, path)) {
      const type = {
        '/app.js': 'text/javascript',
        '/app.css': 'text/css',
        '/favicon.svg': 'image/svg+xml',
      }[path]
      return new Response(BUNDLE_ASSETS[path], {
        headers: { 'content-type': type + ';charset=utf-8', 'cache-control': 'no-cache' },
      })
    }
    if (!['/api/manage', '/api/owner', '/api/logout', '/api/book'].includes(path))
      return fail('未找到页面', 404)
    if (
      req.headers.get('x-rent-book') !== '1' ||
      (req.headers.get('origin') && req.headers.get('origin') !== cfg.origin)
    )
      return fail('请从账本登录页操作。', 403)
    if (
      req.method === 'POST' &&
      (req.headers.get('origin') !== cfg.origin ||
        req.headers.get('content-type')?.split(';')[0] !== 'application/json')
    )
      return fail('访问来源不正确', 403)
    const k = getID(req)
    const owner =
      !!k &&
      !!(await db
        .prepare('SELECT 1 FROM owner_sessions WHERE digest=? AND expires>?')
        .bind(k, Date.now())
        .first())
    if (path === '/api/book') {
      if (!owner && req.method === 'POST') {
        const attempt = await req
          .clone()
          .json()
          .catch(() => null)
        if (attempt?.task === 'join' && !allowed('invite:' + client))
          return fail('操作频繁，请稍后再试。', 429)
      }
      return handle({ db, authorizedOwner: owner }, req)
    }
    if (path === '/api/manage' && req.method === 'GET')
      return owner ? json(await state()) : fail('仅房东可操作。', 403)
    if (req.method !== 'POST') return fail('请求方法不支持', 405)
    const data = await req.json().catch(() => null)
    if (!data || typeof data !== 'object') return fail('数据不正确。')
    if (path === '/api/logout') {
      if (k) await db.prepare('DELETE FROM owner_sessions WHERE digest=?').bind(k).run()
      return json({ ok: true }, 200, cookie())
    }
    if (path === '/api/owner') {
      if (computing || !allowed('login:' + client)) return fail('操作频繁，请稍后再试。', 429)
      const pass = data.password
      if (typeof pass !== 'string' || pass.length > 128) return fail('密码不正确。', 401)
      computing = true
      try {
        if (!timingSafeEqual(await derive(pass, salt), Buffer.from(value, 'hex')))
          return fail('密码不正确。', 401)
        const id = randomBytes(32).toString('hex')
        await db.batch([
          db.prepare('DELETE FROM owner_sessions WHERE expires<? OR digest=?').bind(Date.now(), k),
          db
            .prepare('INSERT INTO owner_sessions VALUES (?,?)')
            .bind(digest(id), Date.now() + days * 30),
        ])
        attempts.delete('login:' + client)
        return json({ ok: true }, 200, cookie(id))
      } finally {
        computing = false
      }
    }
    if (!owner) return fail('仅房东可操作。', 403)
    if (data.task === 'export')
      return json({
        format: 'rent-journal/1',
        exported: new Date().toISOString(),
        events: await journal(db),
      })
    if (data.task === 'backup') {
      if (writing) return fail('正在备份，请稍候。', 409)
      writing = true
      try {
        await db.backup('manual')
        return json(await state())
      } finally {
        writing = false
      }
    }
    return fail('不支持这个操作。')
  }
  return { route, close: () => db.close() }
}
async function serve(cfg) {
  const app = await application(cfg)
  const server = createServer({ requestTimeout: 15000, headersTimeout: 12000 }, async (req, res) => {
    const respond = async (r) => {
      res.statusCode = r.status
      r.headers.forEach((v, k) => res.setHeader(k, v))
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'no-referrer')
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
      )
      res.end(Buffer.from(await r.arrayBuffer()))
    }
    try {
      if (!['GET', 'POST'].includes(req.method) || !req.url.startsWith('/') || req.url.startsWith('//'))
        return await respond(fail('无效请求', 400))
      const chunks = []
      let size = 0
      for await (const b of req) {
        size += b.length
        if (size > 22528) return await respond(fail('请求过长', 413))
        chunks.push(b)
      }
      const req2 = new Request(cfg.origin + req.url, {
        headers: req.headers,
        method: req.method,
        body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
      })
      await respond(await app.route(req2, String(req.headers['x-real-ip'] || 'local').slice(0, 48)))
    } catch (err) {
      console.error('request error', err.name)
      if (!res.headersSent) await respond(fail('请求未完成，请刷新后查看。', 500))
      else res.end()
    }
  })
  server.listen(8787, '127.0.0.1', () => console.log('Rent Book', version, 'ready on loopback'))
  for (const sig of ['SIGTERM', 'SIGINT'])
    process.once(sig, () =>
      server.close(async () => {
        await app.close()
        process.exit(0)
      })
    )
}
async function cli() {
  process.umask(0o077)
  const cmd = process.argv[2]
  if (cmd === 'check-mysql') return runCheck(process.argv.slice(3))
  if (cmd === 'version') {
    console.log(version)
    return
  }
  const cfg = config(
    resolve(process.env.RENT_DATA || '/var/lib/rent-book'),
    process.env.RENT_ORIGIN || 'http://localhost:8787'
  )
  if (cmd === 'init' || cmd === 'password') {
    if (process.stdin.isTTY) throw Error('请使用管理脚本从终端安全输入密码')
    const secret = readFileSync(0, 'utf8').replace(/\r?\n$/, '')
    await init(cfg, secret, cmd === 'password')
    console.log('房东密码已设置。')
  } else if (cmd === 'serve') await serve(cfg)
  else if (cmd === 'import') console.log(await importList(cfg, process.argv[3]))
  else if (cmd === 'storage') console.log(backend(cfg))
  else if (cmd === 'migrate-mysql') console.log(await migrateMySQL(cfg, process.argv[3]))
  else if (cmd === 'inspect' || cmd === 'backup') {
    const db = await openDatabase(cfg)
    try {
      console.log({ storage: backend(cfg), ...(await audit(db)) })
      if (cmd === 'backup') console.log(await db.backup(process.argv[3] || 'daily'))
    } finally {
      await db.close()
    }
  } else
    throw Error(
      '需要命令 version, init, serve, inspect, import, password, storage, check-mysql, migrate-mysql 或 backup'
    )
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  cli().catch((e) => {
    // Driver error text can contain connection details, SQL or tenant data.
    const code = /^[A-Z0-9_]+$/.test(e.code || '') ? e.code : null
    console.error('操作失败', code || (e.name === 'Error' ? e.message : '请检查配置和流水格式'))
    process.exitCode = 1
  })

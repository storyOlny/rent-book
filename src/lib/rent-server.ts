import {
  empty,
  check,
  reduce,
  Invalid,
  requestData,
  visibleBook,
  type Action,
  type Member,
  type View,
  type Book,
  type Command,
} from './rent'

const name = '__Host-rent-access'
const lifespan = 180 * 86400
const inviteDuration = 48 * 3600 * 1000
type Session = { account: string; owner: boolean; name: string; digest: string }
type Context = { db: any; authorizedOwner: boolean }
const hex = (arr: Uint8Array) => Array.from(arr, (n) => n.toString(16).padStart(2, '0')).join('')
const random = (bytes: number) => hex(crypto.getRandomValues(new Uint8Array(bytes)))
const digest = async (s: string) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
const setCookie = (value: string) =>
  name + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + (value ? lifespan : 0)
const respond = (obj: unknown, status = 200, cookie?: string) =>
  Response.json(obj, {
    status,
    headers: {
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Cookie',
      ...(cookie ? { 'Set-Cookie': cookie } : {}),
    },
  })
const failure = (error: string, status = 400) => respond({ error }, status)
const badCode = () => failure('邀请码无效、已过期或已使用，请让房东重新生成。', 403)
const denied = () => failure('请登录或使用有效邀请加入账本。', 401)
const clash = () => failure('另一台设备已更新账本，请刷新并核对后再提交。', 409)
function cookieOf(req: Request) {
  const token =
    (req.headers.get('cookie') || '')
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(name + '='))
      ?.slice(name.length + 1) ?? ''
  return /^[a-f0-9]{64}$/.test(token) ? token : ''
}
async function session(ctx: Context, req: Request): Promise<Session | null> {
  const { db } = ctx
  if (ctx.authorizedOwner === true) return { account: 'owner', owner: true, name: '房东', digest: '' }
  const device = cookieOf(req)
  if (!device) return null
  const hash = await digest('device:' + device)
  const m = await db
    .prepare(
      `SELECT m.id, m.nickname FROM rent_devices d
    JOIN rent_members m ON m.id=d.member_id
    WHERE d.digest=? AND d.expires>? AND m.revoked IS NULL`
    )
    .bind(hash, Date.now())
    .first<{ id: string; nickname: string }>()
  return m?.nickname
    ? { account: 'member:' + m.id, owner: false, name: m.nickname, digest: hash }
    : null
}

async function readBook(db: any): Promise<Book> {
  const rows = await db
    .prepare('SELECT revision,author,recorded,`change` FROM rent_journal ORDER BY revision')
    .all<{ revision: number; author: string; recorded: string; change: string }>()
  let b = empty
  for (const r of rows.results) {
    if (r.revision !== b.revision + 1) throw new Error('Missing revision')
    b = reduce(b, JSON.parse(r.change) as Action, r.author, r.recorded)
  }
  return b
}
async function view(db: any, who: Session, book?: Book): Promise<View> {
  const members = who.owner
    ? (
        await db
          .prepare(
            `SELECT id,label,nickname,
    CASE WHEN invite_hash IS NULL THEN NULL ELSE expires END AS pending
    FROM rent_members WHERE revoked IS NULL ORDER BY invited DESC`
          )
          .all<Member>()
      ).results
    : []
  return {
    book: visibleBook(book ?? (await readBook(db)), who.owner),
    person: { name: who.name, owner: who.owner, guest: !who.owner },
    members,
  }
}
async function join(db: any, a: Extract<Command, { task: 'join' }>) {
  const code = a.code.replace(/[\s-]/g, '').toLowerCase()
  if (!/^[a-f0-9]{32}$/.test(code)) return badCode()
  const hash = await digest('invite:' + code)
  const now = Date.now(),
    device = random(32),
    deviceHash = await digest('device:' + device)
  const m = await db
    .prepare(
      'SELECT id,nickname FROM rent_members WHERE invite_hash=? AND revoked IS NULL AND expires>?'
    )
    .bind(hash, now)
    .first<{ id: string; nickname: string | null }>()
  if (!m) return badCode()
  if (m.nickname && m.nickname !== a.nickname) return failure('请填写首次加入该账本时的昵称。')
  const nickname = m.nickname ?? a.nickname
  // The insert and consume run in one transaction. The guard is repeated
  // here so two concurrent redemptions cannot both register devices.
  const inserted = await db.batch([
    db
      .prepare(
        `INSERT INTO rent_devices(digest,member_id,expires)
      SELECT ?,id,? FROM rent_members WHERE id=? AND revoked IS NULL AND expires>? AND invite_hash=?
      AND NOT EXISTS (SELECT 1 FROM rent_members WHERE nickname=? AND id<>? AND revoked IS NULL)`
      )
      .bind(deviceHash, now + lifespan * 1000, m.id, now, hash, nickname, m.id),
    db
      .prepare(
        `UPDATE rent_members SET nickname=?,invite_hash=NULL WHERE id=? AND invite_hash=?
      AND EXISTS(SELECT 1 FROM rent_devices WHERE digest=?)`
      )
      .bind(nickname, m.id, hash, deviceHash),
  ])
  if (!inserted[0].meta.changes || !inserted[1].meta.changes)
    return failure('邀请码已失效或昵称已被使用，请核对后重试。', 403)
  return respond({ ok: true }, 200, setCookie(device))
}
async function admin(
  db: any,
  who: Session,
  a: Extract<Command, { task: 'invite' | 'refresh' | 'revoke' }>
) {
  if (!who.owner) return failure('仅房东可管理邀请。', 403)
  const now = Date.now()
  if (a.task === 'revoke') {
    await db.batch([
      db
        .prepare('UPDATE rent_members SET revoked=?,invite_hash=NULL WHERE id=? AND revoked IS NULL')
        .bind(now, a.id),
      db.prepare('DELETE FROM rent_devices WHERE member_id=?').bind(a.id),
    ])
    return respond(await view(db, who))
  }
  const raw = random(16),
    hash = await digest('invite:' + raw),
    expires = now + inviteDuration
  if (a.task === 'invite') {
    await db
      .prepare(`INSERT INTO rent_members (id,label,invited,invite_hash,expires) VALUES (?,?,?,?,?)`)
      .bind(crypto.randomUUID(), a.label, now, hash, expires)
      .run()
  } else {
    const update = await db
      .prepare('UPDATE rent_members SET invite_hash=?,expires=? WHERE id=? AND revoked IS NULL')
      .bind(hash, expires, a.id)
      .run()
    if (!update.meta.changes) return failure('这名成员已被移除。', 409)
  }
  return respond({
    ...(await view(db, who)),
    code: raw.match(/.{4}/g)!.join('-').toUpperCase(),
    expires,
  })
}

export async function handle(ctx: Context, req: Request) {
  try {
    const site = req.headers.get('sec-fetch-site')
    if (req.headers.get('x-rent-book') !== '1' || (site && site !== 'same-origin' && site !== 'none'))
      return failure('请从账本页面操作。', 403)
    const { db } = ctx,
      who = await session(ctx, req)
    if (req.method === 'GET') return who ? respond(await view(db, who)) : denied()
    if (req.method !== 'POST' || req.headers.get('content-type')?.split(';')[0] !== 'application/json')
      return failure('请求格式不正确。', 415)
    if (Number(req.headers.get('content-length')) > 20000) return failure('一次提交的内容过长。', 413)
    const body = await req.text()
    if (body.length > 20000) return failure('一次提交的内容过长。', 413)
    let input
    try {
      input = JSON.parse(body)
    } catch {
      return failure('请检查填写的内容。')
    }
    const parsed = requestData.safeParse(input)
    if (!parsed.success) return failure('请核对昵称、金额、日期和必填项。')
    const a = parsed.data
    if (a.task === 'leave') {
      const old = cookieOf(req)
      if (old)
        await db
          .prepare('DELETE FROM rent_devices WHERE digest=?')
          .bind(await digest('device:' + old))
          .run()
      return respond({ ok: true }, 200, setCookie(''))
    }
    if (a.task === 'join') {
      if (who) return failure('此设备已登录，请先退出当前身份。')
      return await join(db, a)
    }
    if (!who) return denied()
    if (a.task !== 'mutate') return await admin(db, who, a)
    if (!who.owner && !['collect', 'correct', 'void'].includes(a.action.op))
      return failure('只有房东可以管理租约和恢复记录。', 403)
    const book = await readBook(db)
    if (a.rev !== book.revision) return clash()
    check(book, a.action)
    const at = new Date().toISOString()
    const values = [book.revision + 1, who.account, who.name, at, JSON.stringify(a.action)]
    const guard = who.owner
      ? ''
      : ` WHERE EXISTS(SELECT 1 FROM rent_devices d JOIN rent_members m ON m.id=d.member_id
        WHERE d.digest=? AND d.expires>? AND m.revoked IS NULL)`
    // The primary key on revision is the final concurrency guard. Never use
    // INSERT IGNORE on MySQL: it can silently truncate data as well.
    try {
      const inserted = await db
        .prepare(
          'INSERT INTO rent_journal(revision,account,author,recorded,`change`) SELECT ?,?,?,?,?' + guard
        )
        .bind(...values, ...(who.owner ? [] : [who.digest, Date.now()]))
        .run()
      if (!inserted.meta.changes) return clash()
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY' || error?.errcode === 1555) return clash()
      throw error
    }
    return respond(await view(db, who, reduce(book, a.action, who.name, at)))
  } catch (e) {
    if (e instanceof Invalid) return failure(e.message)
    console.error('Rent ledger request failed', e instanceof Error ? e.name : 'unknown')
    return failure('暂时无法同步，请重新打开账本核对。', 503)
  }
}

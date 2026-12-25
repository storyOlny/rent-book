import { z } from 'zod'

export const cycles = { '1': '月付', '3': '季付', '6': '半年付', '12': '年付', '0': '一次付清' }
export const kinds = { rent: '租金', deposit: '收押金', refund: '退押金' }
export const methods = ['转账', '微信', '支付宝', '现金', '其他'] as const
export const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
const iso = (time: number) => new Date(time).toISOString().slice(0, 10)
export function day(date: string, offset: number) {
  return iso(Date.parse(date) + offset * 86400000)
}
export function validDate(date: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    date === day(date, 0) &&
    date >= '1900-01-01' &&
    date <= '2200-12-31'
  )
}
// The anniversary is anchored on the original day. If it is missing, cover
// through the last day of that month and start the next period on the 1st.
export function anniversary(date: string, n: number) {
  const [y, m, d] = date.split('-').map(Number)
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate()
  return iso(Date.UTC(y, m - 1 + n, Math.min(d, last + 1)))
}
export function currency(n: number) {
  return (
    '¥' +
    (n / 100).toLocaleString('zh-CN', {
      minimumFractionDigits: n % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    })
  )
}
export function cents(raw: string) {
  if (!/^\d{1,9}([.]\d{0,2})?$/.test(raw.trim())) return NaN
  const [int, frac = ''] = raw.trim().split('.')
  return Number(int) * 100 + Number(frac.padEnd(2, '0'))
}
export const pretty = (d: string) => d.replaceAll('-', '.')
export const formatDay = (d: string) =>
  d.slice(0, 4) + '年' + Number(d.slice(5, 7)) + '月' + Number(d.slice(-2)) + '日'
export function relative(d: string, now: string) {
  const diff = Math.round((Date.parse(d) - Date.parse(now)) / 86400000)
  return diff === 0 ? '今天应收' : diff < 0 ? '逾期 ' + -diff + ' 天' : diff + ' 天后'
}

const date = z.string().refine(validDate, '请填写有效的日期')
const money = z.number().int().min(0).max(99999999999)
const uuid = z.string().uuid()
const label = z.string().trim().min(1, '请填写名称').max(40, '名称请控制在 40 字以内')
export const contract = z
  .object({
    id: uuid,
    home: label,
    tenant: label,
    phone: z.string().trim().max(30),
    start: date,
    months: z.number().int().min(1).max(120),
    monthly: money.min(1),
    cycle: z.enum(['1', '3', '6', '12', '0']),
    advance: z.number().int().min(0).max(90),
    deposit: money,
    note: z.string().trim().max(300),
    due: z.record(z.string().regex(/^\d{1,3}$/), date),
  })
  .strict()
const payment = z
  .object({
    id: uuid,
    leaseId: uuid,
    type: z.enum(['rent', 'deposit', 'refund']),
    amount: money.min(1),
    date,
    method: z.enum(methods),
    note: z.string().trim().max(200),
  })
  .strict()
export const action = z.discriminatedUnion('op', [
  z.object({ op: z.literal('new'), lease: contract, paid: z.array(payment).max(2) }).strict(),
  z.object({ op: z.literal('edit'), lease: contract }).strict(),
  z.object({ op: z.literal('collect'), receipt: payment }).strict(),
  z.object({ op: z.literal('correct'), receipt: payment }).strict(),
  z.object({ op: z.literal('void'), id: uuid }).strict(),
  z.object({ op: z.literal('restoreReceipt'), id: uuid }).strict(),
  z.object({ op: z.literal('deleteLease'), id: uuid }).strict(),
  z.object({ op: z.literal('restoreLease'), id: uuid }).strict(),
  z.object({ op: z.literal('archive'), id: uuid, archived: z.boolean() }).strict(),
])
export type Lease = z.infer<typeof contract>
export type Receipt = z.infer<typeof payment>
export type Action = z.infer<typeof action>
export type Entry = Receipt & {
  author: string
  at: string
  updatedBy?: string
  updatedAt?: string
  voided?: boolean
  restored?: boolean
}
export type RecordLease = Lease & { archived?: boolean }
type RemovedLease = { lease: RecordLease; receipts: Entry[]; by: string; at: string }
export type Book = {
  revision: number
  leases: RecordLease[]
  receipts: Entry[]
  removedLeases?: RemovedLease[]
}
export function visibleBook(book: Book, owner: boolean): Book {
  if (owner) return book
  const { revision, leases, receipts } = book
  return { revision, leases, receipts: receipts.filter((r) => !r.voided) }
}
export type Person = { name: string; owner: boolean; guest: boolean }
export const empty: Book = { revision: 0, leases: [], receipts: [] }
export class Invalid extends Error {}
export function plan(l: Lease, paid = 0) {
  const rows = []
  const step = Number(l.cycle) || l.months
  for (let offset = 0; offset < l.months; offset += step) {
    const index: number = rows.length,
      months = Math.min(step, l.months - offset)
    const start = anniversary(l.start, offset),
      end = day(anniversary(l.start, offset + months), -1)
    const due: string = l.due[index] || day(start, index === 0 ? 0 : -l.advance)
    const sum = l.monthly * months,
      received = Math.min(paid, sum)
    rows.push({ index, months, start, end, due, sum, received, left: sum - received })
    paid -= received
  }
  return rows
}
export function summary(l: Lease, receipts: Entry[], now: string) {
  const history = receipts
    .filter((r) => r.leaseId === l.id && !r.voided)
    .sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at))
  let paid = 0,
    held = 0
  for (const p of history) {
    if (p.type === 'rent') paid += p.amount
    else held += p.type === 'deposit' ? p.amount : -p.amount
  }
  const total = l.months * l.monthly,
    rows = plan(l, paid),
    end = rows[rows.length - 1].end
  const next = rows.find((r) => r.left > 0)
  const past = rows.reduce((s, row) => s + (row.due < now ? row.left : 0), 0)
  const status = now < l.start ? '待起租' : now > end ? '已到期' : '出租中'
  return { history, paid, held, total, rows, end, next, past, status, remaining: total - paid }
}
export function terms(l: RecordLease): Lease {
  const { archived, ...c } = l
  return c
}
export function check(book: Book, a: Action) {
  const existing = (id: string) => book.leases.find((l) => l.id === id)
  const locate = (id: string) => book.receipts.find((r) => r.id === id)
  // IDs in the recycle bin stay reserved so that a new lease can never overwrite them.
  const removed = book.removedLeases ?? []
  const usedReceipt = (id: string) =>
    !!locate(id) || removed.some((x) => x.receipts.some((r) => r.id === id))
  if (a.op === 'new' || a.op === 'edit') {
    const l = a.lease
    if (a.op === 'new' ? !!existing(l.id) : !existing(l.id))
      throw new Invalid('租约已经变动，请刷新后重试')
    if (a.op === 'new') {
      if (removed.some((x) => x.lease.id === l.id))
        throw new Invalid('这份租约在回收站里，请重新创建。')
      const ids = new Set<string>()
      for (const r of a.paid) {
        if (r.leaseId !== l.id || r.type === 'refund' || ids.has(r.id) || usedReceipt(r.id))
          throw new Invalid('请核对首次收款记录')
        ids.add(r.id)
      }
    }
    const rows = plan(l)
    if (Object.keys(l.due).some((s) => String(Number(s)) !== s || Number(s) >= rows.length))
      throw new Invalid('请重新核对各期应收日')
    if (rows.some((r, i) => i > 0 && r.due < rows[i - 1].due))
      throw new Invalid('后一期的应收日不能早于前一期')
  } else if (a.op === 'collect' || a.op === 'correct') {
    const r = a.receipt,
      old = locate(r.id)
    if (
      !existing(r.leaseId) ||
      (a.op === 'collect' ? usedReceipt(r.id) : !old || old.voided || old.leaseId !== r.leaseId)
    )
      throw new Invalid('收款记录已变动，请刷新后再试')
  } else if (a.op === 'void') {
    if (!locate(a.id) || locate(a.id)?.voided) throw new Invalid('此记录已删除或不存在')
  } else if (a.op === 'restoreReceipt') {
    if (!locate(a.id)?.voided) throw new Invalid('回收站中没有这笔记录，请刷新后重试。')
  } else if (a.op === 'restoreLease') {
    if (existing(a.id) || !removed.some((x) => x.lease.id === a.id))
      throw new Invalid('回收站中没有这份租约，请刷新后重试。')
  } else if (!existing(a.id)) throw new Invalid('租约不存在')
  const entries = a.op === 'new' ? a.paid : 'receipt' in a ? [a.receipt] : []
  if (entries.some((r) => r.date > today()))
    throw new Invalid('到账日期不能晚于今天，未来的付款请填在应收日')
  const result = reduce(book, a, '', '')
  for (const l of result.leases) {
    const s = summary(l, result.receipts, today())
    if (s.remaining < 0) throw new Invalid('实收租金超过合同总额，请核对金额')
    if (s.held > l.deposit) throw new Invalid('押金超过约定金额，请核对租约或收款')
    if (s.held < 0)
      throw new Invalid(
        a.op === 'void'
          ? '这笔押金已有退款。请先核对对应退款记录，再删除押金。'
          : '可退押金不足，请核对押金记录'
      )
    let balance = 0
    const byDay = new Map<string, number>()
    for (const p of s.history)
      if (p.type !== 'rent')
        byDay.set(p.date, (byDay.get(p.date) || 0) + (p.type === 'refund' ? -p.amount : p.amount))
    for (const d of [...byDay.keys()].sort()) {
      balance += byDay.get(d)!
      if (balance < 0) throw new Invalid('退押金日期早于对应的收款日期')
    }
  }
}
export function reduce(b: Book, a: Action, author: string, at: string): Book {
  const entry = (p: Receipt): Entry => ({ ...p, author, at })
  const out = { ...b, revision: b.revision + 1 }
  switch (a.op) {
    case 'new':
      out.leases = [a.lease, ...b.leases]
      out.receipts = [...a.paid.map(entry), ...b.receipts]
      break
    case 'edit':
      out.leases = b.leases.map((l) => (l.id === a.lease.id ? { ...l, ...a.lease } : l))
      break
    case 'archive':
      out.leases = b.leases.map((l) => (l.id === a.id ? { ...l, archived: a.archived } : l))
      break
    case 'deleteLease': {
      const lease = b.leases.find((l) => l.id === a.id)
      if (!lease) throw new Invalid('租约不存在')
      const receipts = b.receipts.filter((r) => r.leaseId === a.id)
      out.removedLeases = [{ lease, receipts, at, by: author }, ...(b.removedLeases ?? [])]
      out.leases = b.leases.filter((l) => l.id !== a.id)
      out.receipts = b.receipts.filter((r) => r.leaseId !== a.id)
      break
    }
    case 'restoreLease': {
      const removed = b.removedLeases?.find((x) => x.lease.id === a.id)
      if (!removed) throw new Invalid('找不到已删除的租约')
      out.removedLeases = b.removedLeases!.filter((x) => x.lease.id !== a.id)
      out.leases = [removed.lease, ...b.leases]
      out.receipts = [...removed.receipts, ...b.receipts]
      break
    }
    case 'collect':
      out.receipts = [entry(a.receipt), ...b.receipts]
      break
    case 'correct':
      out.receipts = b.receipts.map((r) =>
        r.id === a.receipt.id
          ? { ...r, ...a.receipt, restored: false, updatedBy: author, updatedAt: at }
          : r
      )
      break
    case 'void':
    case 'restoreReceipt':
      out.receipts = b.receipts.map((r) =>
        r.id === a.id
          ? {
              ...r,
              voided: a.op === 'void',
              restored: a.op === 'restoreReceipt',
              updatedAt: at,
              updatedBy: author,
            }
          : r
      )
      break
  }
  return out
}
export type Member = { id: string; label: string; nickname: string | null; pending: number | null }
export type View = { book: Book; person: Person; members: Member[] }
export const nick = z
  .string()
  .trim()
  .min(1)
  .max(18)
  .regex(/^[\p{L}\p{N}· _-]+$/u)
  .refine((n) => !/(房东|账本主人|管理员|业主|owner|admin)/i.test(n.replaceAll(' ', '')))
export const requestData = z.discriminatedUnion('task', [
  z.object({ task: z.literal('mutate'), rev: z.number().int().nonnegative(), action }).strict(),
  z.object({ task: z.literal('invite'), label: z.string().trim().min(1).max(24) }).strict(),
  z.object({ task: z.literal('refresh'), id: uuid }).strict(),
  z.object({ task: z.literal('revoke'), id: uuid }).strict(),
  z.object({ task: z.literal('join'), code: z.string().max(64), nickname: nick }).strict(),
  z.object({ task: z.literal('leave') }).strict(),
])
export type Command = z.infer<typeof requestData>
export type Reply = View & { code?: string; expires?: number; error?: string }

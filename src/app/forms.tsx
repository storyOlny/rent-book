import { useRef, useEffect, useState, type ReactNode, type FormEvent } from 'react'
import { X, ChevronDown, ChevronRight, Check, Info, TriangleAlert, Mic } from 'lucide-react'
import { VoiceEntry } from './voice'
import type { PaymentDraft } from '@/lib/spoken-payment'
import {
  contract,
  cents,
  cycles,
  kinds,
  methods,
  plan,
  pretty,
  summary,
  terms,
  currency,
  today,
  type Entry,
  type Receipt,
  type Lease,
  type Action,
  type RecordLease,
  type Book,
} from '@/lib/rent'
export type Save = (a: Action) => Promise<void>
export function Sheet({
  title,
  close,
  children,
  sub = '',
  saving = false,
}: {
  title: string
  sub?: string
  close: () => void
  children: ReactNode
  saving?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
      d.close()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !saving) close()
      }}
    >
      <div className="panel">
        <div className="panelTitle">
          <div>
            <h2>{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
          <button className="icon" type="button" disabled={saving} onClick={close} aria-label="关闭">
            <X size={22} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
const price = (n: number) => (n ? String(n / 100) : '')
function Money({
  label,
  value,
  on,
  optional = false,
  hint = '0.00',
}: {
  label: string
  value: string
  on: (n: string) => void
  optional?: boolean
  hint?: string
}) {
  return (
    <label>
      {label}
      <div className="money">
        <span>¥</span>
        <input
          inputMode="decimal"
          value={value}
          maxLength={12}
          required={!optional}
          placeholder={hint}
          onChange={(e) => on(e.target.value)}
        />
      </div>
    </label>
  )
}
function PayMethod({ value, on }: { value: Receipt['method']; on: (s: Receipt['method']) => void }) {
  return (
    <label>
      收付方式
      <select value={value} onChange={(e) => on(e.target.value as Receipt['method'])}>
        {methods.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
    </label>
  )
}
function Bottom({ error, busy, label }: { error: string; busy: boolean; label: string }) {
  return (
    <div className="bottom">
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      <button disabled={busy} className="btn primary wide">
        <Check size={18} />
        {busy ? '保存中…' : label}
      </button>
    </div>
  )
}
export function LeaseForm({
  current,
  save,
  busy,
}: {
  current?: RecordLease
  save: Save
  busy: boolean
}) {
  const [l, setL] = useState<Lease>(() =>
    current
      ? terms(current)
      : {
          id: crypto.randomUUID(),
          home: '',
          tenant: '',
          phone: '',
          start: today(),
          months: 12,
          monthly: 0,
          deposit: 0,
          cycle: '6',
          advance: 0,
          due: {},
          note: '',
        }
  )
  const [monthly, setMonthly] = useState(price(l.monthly)),
    [deposit, setDeposit] = useState(price(l.deposit)),
    [paid, setPaid] = useState(''),
    [held, setHeld] = useState('')
  const [date, setDate] = useState(today()),
    [method, setMethod] = useState<Receipt['method']>('转账'),
    [error, setError] = useState('')
  const [duration, setDuration] = useState(String(l.months)),
    [ahead, setAhead] = useState(String(l.advance))
  const update = (p: Partial<Lease>, reset = false) =>
    setL((b) => ({ ...b, ...p, due: reset ? {} : (p.due ?? b.due) }))
  const data = {
    ...l,
    monthly: cents(monthly || '0'),
    months: Number(duration),
    deposit: cents(deposit || '0'),
    advance: Number(ahead || 0),
  }
  const termsOK = contract.safeParse({
    ...data,
    monthly: data.monthly || 1,
    home: '房源',
    tenant: '租客',
  })
  const rows = termsOK.success ? plan(termsOK.data) : []
  const overrides = Object.keys(l.due).length > 0
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!l.home.trim() || !l.tenant.trim()) {
      setError('请填写房源和租客称呼。')
      return
    }
    const test = contract.safeParse(data)
    if (!test.success) {
      setError('请核对日期和金额。月租须大于 0，金额最多保留两位小数。')
      return
    }
    const lease = test.data
    if (rows.some((r, i) => i > 0 && r.due < rows[i - 1].due)) {
      setError('后一期应收日不能早于前一期。')
      return
    }
    try {
      if (current) {
        await save({ op: 'edit', lease })
        return
      }
      const receipts: Receipt[] = []
      for (const type of ['rent', 'deposit'] as const) {
        const amt = cents((type === 'rent' ? paid : held) || '0')
        if (!Number.isFinite(amt)) {
          setError('请核对已收金额，最多保留两位小数。')
          return
        }
        if (amt)
          receipts.push({
            type,
            id: crypto.randomUUID(),
            amount: amt,
            date,
            method,
            leaseId: l.id,
            note: '建档时登记',
          })
      }
      await save({ op: 'new', lease, paid: receipts })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <form onSubmit={submit}>
      <div className="formBody">
        <div className="pair">
          <label>
            房源名称
            <input
              required
              maxLength={40}
              placeholder="如 示例小区 601"
              value={l.home}
              onChange={(e) => update({ home: e.target.value })}
            />
          </label>
          <label>
            租客称呼
            <input
              required
              maxLength={40}
              placeholder="姓名或昵称"
              value={l.tenant}
              onChange={(e) => update({ tenant: e.target.value })}
            />
          </label>
        </div>
        <div className="pair">
          <label>
            起租日
            <input
              required
              type="date"
              min="1900-01-01"
              max="2100-12-31"
              value={l.start}
              onChange={(e) => update({ start: e.target.value }, true)}
            />
          </label>
          <label>
            租期（月）
            <input
              required
              inputMode="numeric"
              type="number"
              min={1}
              max={120}
              value={duration}
              onChange={(e) => {
                setDuration(e.target.value)
                update({}, true)
              }}
            />
          </label>
        </div>
        <div className="pair">
          <Money label="每月租金" value={monthly} on={setMonthly} />
          <Money optional label="约定押金" value={deposit} on={setDeposit} />
        </div>
        <div className="pair">
          <label>
            付款周期
            <select
              value={l.cycle}
              onChange={(e) => update({ cycle: e.target.value as Lease['cycle'] }, true)}
            >
              {Object.entries(cycles).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            后续提前收租（天）
            <input
              type="number"
              min={0}
              max={90}
              disabled={l.cycle === '0'}
              inputMode="numeric"
              value={ahead}
              onChange={(e) => {
                setAhead(e.target.value)
                update({}, true)
              }}
            />
          </label>
        </div>
        {rows.length > 0 && (
          <div className="forecast">
            <div className="spread">
              <span>
                到期日 <b>{pretty(rows[rows.length - 1].end)}</b>
              </span>
              <b>共 {rows.length} 期</b>
            </div>
            <details>
              <summary>
                查看或修改各期应收日 <ChevronDown size={16} />
              </summary>
              <p className="help">
                首期默认起租日收款。修改起租日、租期、付款周期或提前天数会重新计算各期日期。
              </p>
              {rows.map((r) => (
                <label key={r.index} className="deadline">
                  <span>
                    第 {r.index + 1} 期 · {r.months} 个月
                    <small>{data.monthly ? currency(r.sum) : '待填租金'}</small>
                  </span>
                  <input
                    type="date"
                    required
                    aria-label={'第' + (r.index + 1) + '期应收日'}
                    value={r.due}
                    onChange={(e) => {
                      const due = { ...l.due }
                      if (e.target.value) due[r.index] = e.target.value
                      else delete due[r.index]
                      update({ due })
                    }}
                  />
                </label>
              ))}
              {overrides && (
                <button type="button" className="link" onClick={() => update({ due: {} })}>
                  恢复默认应收日
                </button>
              )}
            </details>
          </div>
        )}
        {!current && (
          <div className="formPart">
            <h3>
              已经收到的钱 <small>选填</small>
            </h3>
            <div className="pair">
              <Money optional label="已收租金" value={paid} on={setPaid} />
              <Money optional label="已收押金" value={held} on={setHeld} />
            </div>
            {data.monthly > 0 && rows.length > 0 && (
              <button
                type="button"
                className="link fillFirst"
                onClick={() => setPaid(price(rows[0].sum))}
              >
                填入首期租金 {currency(rows[0].sum)}
              </button>
            )}
            {(!!paid || !!held) && (
              <div className="pair">
                <label>
                  实际到账日
                  <input
                    type="date"
                    max={today()}
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
                <PayMethod value={method} on={setMethod} />
              </div>
            )}
            <p className="help">如果分多天到账，先填第一笔，保存后再逐笔补记。</p>
          </div>
        )}
        {current && <p className="help">已登记的收款会保留，按修改后的账期重新计算。</p>}
        <details open={!!(l.phone || l.note)} className="optional">
          <summary>
            联系电话和备注（选填）
            <ChevronDown size={17} />
          </summary>
          <label>
            租客电话
            <input
              type="tel"
              value={l.phone}
              maxLength={30}
              onChange={(e) => update({ phone: e.target.value })}
            />
          </label>
          <label>
            备注
            <textarea
              placeholder="如 合同另有约定"
              maxLength={300}
              value={l.note}
              onChange={(e) => update({ note: e.target.value })}
            />
          </label>
        </details>
        <p className="micro">
          <Info size={15} />
          账本成员可查看你填写的租约和收款信息。
        </p>
      </div>
      <Bottom error={error} busy={busy} label={current ? '保存修改' : '建立租约'} />
    </form>
  )
}

export function PaymentForm({
  l,
  book,
  current,
  save,
  busy,
}: {
  l: RecordLease
  book: Book
  current?: Entry
  save: Save
  busy: boolean
}) {
  const s = summary(l, book.receipts, today())
  const [type, setType] = useState<Receipt['type']>(
    current?.type ?? (s.remaining ? 'rent' : s.held < l.deposit ? 'deposit' : s.held ? 'refund' : 'rent')
  )
  const [amount, setAmount] = useState(current ? price(current.amount) : ''),
    [date, setDate] = useState(current?.date ?? today())
  const [method, setMethod] = useState<Receipt['method']>(current?.method ?? '转账'),
    [note, setNote] = useState(current?.note ?? '')
  const [error, setError] = useState(''),
    [confirm, setConfirm] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [filled, setFilled] = useState('')
  function fill(draft: PaymentDraft) {
    setAmount(price(draft.amount))
    if (draft.type) setType(draft.type)
    if (draft.date) setDate(draft.date)
    if (draft.method) setMethod(draft.method)
    if (draft.note) setNote(draft.note)
    const fields = [
      draft.type && '类型',
      '金额',
      draft.date && '日期',
      draft.method && '方式',
      draft.note && '备注',
    ]
    setFilled(fields.filter(Boolean).join('、'))
    setError('')
    setSpeaking(false)
  }
  const other = summary(
    l,
    book.receipts.filter((r) => r.id !== current?.id),
    today()
  )
  const due =
    type === 'rent' ? (other.next?.left ?? 0) : type === 'deposit' ? l.deposit - other.held : other.held
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    const value = cents(amount)
    if (!(value > 0)) {
      setError('请输入有效金额，最多保留两位小数。')
      return
    }
    const receipt = {
      id: current?.id ?? crypto.randomUUID(),
      type,
      date,
      amount: value,
      leaseId: l.id,
      method,
      note,
    }
    try {
      await save({ op: current ? 'correct' : 'collect', receipt })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  if (!current && speaking) {
    return (
      <VoiceEntry lease={l} book={book} type={type} back={() => setSpeaking(false)} fill={fill} />
    )
  }
  return (
    <form onSubmit={submit}>
      <div className="formBody">
        {!current && (
          <button
            type="button"
            className="voiceOpen"
            disabled={busy}
            onClick={() => setSpeaking(true)}
            aria-label={filled ? '重新语音填单' : '语音填单'}
          >
            <span className="voiceIcon">
              <Mic size={20} />
            </span>
            <span role="status">
              <b>{filled ? '已填入，请核对' : '语音填单'}</b>
              <small>{filled || '说出一笔收付，核对后再记账'}</small>
            </span>
            <span className="row">
              {filled && '重说'}
              <ChevronRight size={18} />
            </span>
          </button>
        )}
        <div className="switches">
          {(Object.keys(kinds) as Receipt['type'][]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={type === k}
              onClick={() => {
                setType(k)
                setAmount('')
                setError('')
                setFilled('')
              }}
            >
              {kinds[k]}
            </button>
          ))}
        </div>
        <Money
          label={type === 'refund' ? '实际退还金额' : '实际到账金额'}
          value={amount}
          on={setAmount}
        />
        <div className="spread hintLine">
          <span>
            {type === 'rent'
              ? other.next
                ? '第 ' + (other.next.index + 1) + ' 期待收'
                : '租金已结清'
              : type === 'deposit'
                ? '待收押金'
                : '可退押金'}{' '}
            <b>{currency(Math.max(0, due))}</b>
          </span>
          {due > 0 && (
            <button className="link" type="button" onClick={() => setAmount(price(due))}>
              填入金额
            </button>
          )}
        </div>
        {type === 'rent' && (
          <p className="help">可分次收款。租金从最早未结清的一期开始抵扣，超出部分计入后续账期。</p>
        )}
        <div className="pair">
          <label>
            {type === 'refund' ? '退还日' : '实际到账日'}
            <input
              required
              type="date"
              max={today()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <PayMethod value={method} on={setMethod} />
        </div>
        <label>
          备注（选填）
          <textarea
            value={note}
            maxLength={200}
            placeholder="如 补交首期余款"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {current &&
          (confirm ? (
            <div className="warning">
              <b>
                <TriangleAlert size={16} /> 确认作废这笔 {currency(current.amount)} 的记录？
              </b>
              <p>作废后保留原记录，金额不再计入账本。</p>
              <div className="spread">
                <button type="button" className="link" onClick={() => setConfirm(false)}>
                  取消
                </button>
                <button
                  className="link red"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    try {
                      await save({ op: 'void', id: current.id })
                    } catch (e) {
                      setError((e as Error).message)
                    }
                  }}
                >
                  确认作废
                </button>
              </div>
            </div>
          ) : (
            <button className="link red" type="button" onClick={() => setConfirm(true)}>
              作废这笔记录
            </button>
          ))}
      </div>
      {!confirm ? (
        <Bottom
          error={error}
          busy={busy}
          label={current ? '保存更正' : type === 'refund' ? '登记退款' : '确认收款'}
        />
      ) : (
        error && <p className="alert">{error}</p>
      )}
    </form>
  )
}

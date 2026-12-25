import { useState } from 'react'
import { ArchiveRestore, Trash2 } from 'lucide-react'
import {
  currency,
  kinds,
  pretty,
  type Action,
  type Book,
  type Entry,
  type RecordLease,
} from '@/lib/rent'
import type { Save } from './forms'

type Common = { save: Save; busy: boolean }
export function DeleteConfirm({
  lease,
  receipts,
  entry,
  save,
  busy,
  cancel,
}: Common & { lease: RecordLease; receipts: Entry[]; entry?: Entry; cancel: () => void }) {
  const [again, setAgain] = useState(false)
  const [error, setError] = useState('')
  const count = receipts.filter((r) => r.leaseId === lease.id && !r.voided).length
  async function remove() {
    if (busy) return
    setError('')
    try {
      await save(entry ? { op: 'void', id: entry.id } : { op: 'deleteLease', id: lease.id }, again)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <div className="formBody deletePanel">
      <div className="warning">
        <h3>{entry ? '删除这笔' + kinds[entry.type] + '记录？' : '删除这份租约？'}</h3>
        <p>
          {lease.home} · {lease.tenant}
        </p>
        <b>
          {entry
            ? pretty(entry.date) + ' · ' + entry.method + ' · ' + currency(entry.amount)
            : pretty(lease.start) + ' 起 · ' + lease.months + ' 个月 · 月租 ' + currency(lease.monthly)}
        </b>
      </div>
      <p>
        {entry
          ? '删除后会重新计算租金和押金，其他记录保留。'
          : '这份租约和关联的 ' + count + ' 笔有效收支将一起移出账本。'}
        房东可以在回收站恢复。
      </p>
      <label className="again">
        <input
          type="checkbox"
          checked={again}
          disabled={busy}
          onChange={(e) => setAgain(e.target.checked)}
        />
        {entry ? '删除后重新记一笔' : '删除后新建租约'}
      </label>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="pair">
        <button type="button" className="btn edge" disabled={busy} onClick={cancel}>
          取消
        </button>
        <button type="button" className="btn danger" disabled={busy} onClick={remove}>
          <Trash2 size={17} />
          {busy ? '删除中…' : '确认删除'}
        </button>
      </div>
    </div>
  )
}

export const recycleCount = (book: Book) =>
  (book.removedLeases?.length ?? 0) + book.receipts.filter((r) => r.voided).length
const deletedOn = (at: string) => pretty(new Date(Date.parse(at) + 28800000).toISOString().slice(0, 10))

type Recovery = Extract<Action, { op: 'restoreLease' | 'restoreReceipt' }>
export function RecycleBin({ book, save, busy }: Common & { book: Book }) {
  const [target, setTarget] = useState<Recovery>()
  const [error, setError] = useState('')
  const deleted = book.removedLeases ?? []
  const singles = book.receipts
    .filter((r) => r.voided)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
  function buttons(action: Recovery) {
    const confirming = target?.op === action.op && target.id === action.id
    if (!confirming)
      return (
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => {
            setError('')
            setTarget(action)
          }}
        >
          <ArchiveRestore size={16} />
          恢复
        </button>
      )
    return (
      <div className="restorePrompt">
        <p>恢复后将重新计入账本。请确认没有重复登记。</p>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="spread">
          <button
            type="button"
            className="link muted"
            disabled={busy}
            onClick={() => setTarget(undefined)}
          >
            取消
          </button>
          <button
            type="button"
            className="btn primary small"
            disabled={busy}
            onClick={() => save(action).catch((e) => setError(e.message))}
          >
            {busy ? '恢复中…' : '确认恢复'}
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="formBody recycle">
      {!deleted.length && !singles.length ? (
        <div className="noRecords">
          <Trash2 size={24} />
          回收站为空
        </div>
      ) : (
        <p className="help">
          这里的记录不参与统计。恢复租约时会带回原有收支，之前单独删除的记录仍留在回收站。
        </p>
      )}
      {!!deleted.length && <h3>已删除的租约</h3>}
      {deleted.map(({ lease, receipts, by, at }) => (
        <div key={lease.id} className="binItem">
          <div>
            <b>
              {lease.home} · {lease.tenant}
            </b>
            <small>
              {pretty(lease.start)} 起 · {lease.months} 个月
            </small>
            <small>
              月租 {currency(lease.monthly)} · {receipts.filter((r) => !r.voided).length} 笔收支
            </small>
            <small>
              {deletedOn(at)} · {by} 删除
            </small>
          </div>
          {buttons({ op: 'restoreLease', id: lease.id })}
        </div>
      ))}
      {!!singles.length && <h3>已删除的收支</h3>}
      {singles.map((r) => {
        const lease = book.leases.find((l) => l.id === r.leaseId)
        return (
          <div key={r.id} className="binItem">
            <div>
              <b>
                {kinds[r.type]} · {currency(r.amount)}
              </b>
              <small>
                {lease?.home} · {lease?.tenant}
              </small>
              <small>
                {pretty(r.date)} · {r.method}
                {r.note && ' · ' + r.note}
              </small>
              <small>
                {deletedOn(r.updatedAt || r.at)} · {r.updatedBy || r.author} 删除
              </small>
            </div>
            {buttons({ op: 'restoreReceipt', id: r.id })}
          </div>
        )
      })}
    </div>
  )
}

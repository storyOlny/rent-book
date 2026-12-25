import { useState, useEffect, type ReactNode } from 'react'
import {
  ArrowRight,
  Archive,
  Trash2,
  BookOpenCheck,
  CalendarDays,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CloudCheck,
  CloudOff,
  FilePenLine,
  FileText,
  History,
  House,
  Info,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
  Wallet,
  UserRound,
  ReceiptText,
  Clock3,
  LogOut,
} from 'lucide-react'
import {
  currency,
  cycles,
  formatDay,
  kinds,
  pretty,
  relative,
  summary,
  type View,
  type RecordLease,
  type Entry,
  type Action,
} from '@/lib/rent'
import { Sheet, LeaseForm, PaymentForm } from './forms'
import { DeleteConfirm, RecycleBin, recycleCount } from './trash'
import { Backups } from './manage'
import Members, { type Run } from './members'
import Neighborhood from './neighborhood'
import { Logo } from './logo'
type Props = {
  view: View
  run: Run
  stamp: string
  offline: boolean
  saving: boolean
  example: () => void
  demo: boolean
  refresh: () => void
}
type Panel =
  | 'members'
  | 'choose'
  | 'new'
  | 'edit'
  | 'pay'
  | 'correct'
  | 'archive'
  | 'deleteLease'
  | 'bin'
type Modal = { type: Panel; rev: number; current?: Entry; lease?: RecordLease }
type Totals = ReturnType<typeof summary>
export default function Ledger({
  view,
  run,
  stamp: now,
  offline,
  saving,
  example,
  demo,
  refresh,
}: Props) {
  const { person, book } = view
  const [active, setActive] = useState(''),
    [modal, setModal] = useState<Modal | null>(null),
    [toast, setToast] = useState(''),
    [error, setError] = useState('')
  const l =
    book.leases.find((l) => l.id === active) ?? book.leases.find((l) => !l.archived) ?? book.leases[0]
  const s = l ? summary(l, book.receipts, now) : null
  const open = (type: Panel, current?: Entry) => {
    setError('')
    setModal({ type, rev: book.revision, current, lease: l })
  }
  const close = () => {
    if (!saving) setModal(null)
  }
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(''), 3000)
    return () => clearTimeout(t)
  }, [toast])
  async function save(a: Action, again = false) {
    if (modal?.rev !== book.revision) throw new Error('账本有新记录，请关闭后核对再提交。')
    const result = await run({ task: 'mutate', action: a, rev: modal.rev })
    if (a.op === 'new') setActive(a.lease.id)
    if (a.op === 'archive')
      setActive(a.archived ? (result.book.leases.find((x) => !x.archived)?.id ?? a.id) : a.id)
    if (a.op === 'deleteLease') setActive('')
    if (a.op === 'restoreLease') setActive(a.id)
    if (a.op === 'restoreReceipt')
      setActive(result.book.receipts.find((r) => r.id === a.id)?.leaseId ?? '')
    setError('')
    if (again && a.op === 'deleteLease') setModal({ type: 'new', rev: result.book.revision })
    else if (again && a.op === 'void')
      setModal({ type: 'pay', rev: result.book.revision, lease: modal.lease })
    else setModal(null)
    setToast(
      {
        new: '租约已建立',
        edit: '租约已更新',
        collect: '已记入收支明细',
        correct: '记录已更正',
        void: '记录已移入回收站',
        restoreReceipt: '收支记录已恢复',
        deleteLease: '租约已移入回收站',
        restoreLease: '租约和收支已恢复',
        archive: a.op === 'archive' && a.archived ? '已移入历史租约' : '已恢复租约',
      }[a.op]
    )
  }
  const titles = {
    new: '新建租约',
    edit: '编辑租约',
    pay: '记一笔',
    correct: '更正记录',
    choose: '我的租约',
    members: person.owner ? '共同记账' : '我的账号',
    deleteLease: '删除租约',
    bin: '回收站',
    archive: l?.archived ? '恢复租约' : '归档租约',
  }
  const permitted = person.owner
  const binCount = permitted ? recycleCount(book) : 0
  return (
    <>
      {demo && (
        <aside className="demo">
          <span>示例账本 · 操作不会保存</span>
          <button onClick={refresh}>
            退出示例 <ArrowRight size={15} />
          </button>
        </aside>
      )}
      <header className="top">
        <div className="wrap spread">
          <Logo />
          <div className="row topActions">
            {!demo && permitted && <Backups />}
            {!demo && (
              <button
                className={'sync ' + (offline ? 'red' : '')}
                onClick={refresh}
                aria-label="刷新账本"
              >
                {saving ? (
                  <LoaderCircle size={16} className="spin" />
                ) : offline ? (
                  <CloudOff size={17} />
                ) : (
                  <CloudCheck size={17} />
                )}
                <span>{offline ? '重新连接' : saving ? '同步中' : '已同步'}</span>
              </button>
            )}
            {!demo && (
              <button className="btn edge small" onClick={() => open('members')}>
                <Users size={17} />
                {permitted ? '共同记账' : person.name}
              </button>
            )}
            {demo && (
              <button className="btn edge small" onClick={() => open('new')}>
                <Plus size={16} />
                新建租约
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="wrap main">
        {offline && (
          <p className="warning">
            连接中断，当前显示上次同步的数据。
            <button className="link" onClick={refresh}>
              重新连接
            </button>
          </p>
        )}
        {!s || !l ? (
          <div className="emptyScreen">
            <section className="first">
              <div className="firstText">
                <span className="eyebrow">
                  <House size={16} />
                  我的房源
                </span>
                <h1>{permitted ? (binCount ? '暂无租约' : '记下第一份租约') : '等房东添加租约'}</h1>
                <p>
                  {permitted
                    ? '填好租期和月租，自动排出每期应收日期。已经收到的钱也能一起补记。'
                    : '房东建好租约后，你就能在这里查看租期和登记收款。'}
                </p>
                <div className="row">
                  {permitted && (
                    <button className="btn primary" onClick={() => open('new')}>
                      <Plus size={19} />
                      新建租约
                    </button>
                  )}
                  <button className="link" onClick={example}>
                    先看示例 <ChevronRight size={16} />
                  </button>
                </div>
              </div>
              <Neighborhood />
            </section>
            <div className="emptyBottom">
              <Tip icon={<CalendarDays />} title="半年一付">
                按起租日排账期，可单独改应收日。
              </Tip>
              <Tip icon={<Wallet />} title="分次收款">
                每次到账后更新余款，押金单独记。
              </Tip>
              <Tip icon={<Users />} title="共同记账">
                {permitted
                  ? '生成专属邀请码，和家人共用一本账。'
                  : '每笔都能看到谁记的、什么时候到账。'}
              </Tip>
            </div>
          </div>
        ) : (
          <>
            <div className="property spread">
              <div className="propertyTitle">
                <button className="selectProperty" onClick={() => open('choose')}>
                  <h1>{l.home}</h1>
                  <ChevronDown size={20} />
                </button>
                <div className="row caption">
                  <span className={'tag ' + (l.archived || s.status === '已到期' ? 'sand' : 'green')}>
                    {l.archived ? '已归档' : s.status}
                  </span>
                  <span>{l.tenant}</span>
                  <i /> <span>{cycles[l.cycle]}</span>
                  <i />
                  <span>{l.months} 个月</span>
                </div>
              </div>
              <button className="btn edge small choose" onClick={() => open('choose')}>
                <FileText size={16} />
                {book.leases.length} 份租约
              </button>
            </div>
            <section className="hero">
              <div className="heroCopy">
                <div className="row">
                  <span className="eyebrow">
                    {s.next ? (s.next.due < now ? '最早未结清租金' : '下次应收租金') : '租金进度'}
                  </span>
                  {s.next ? (
                    <span className={'dueTag ' + (s.next.due < now ? 'hot' : '')}>
                      {relative(s.next.due, now)}
                    </span>
                  ) : (
                    <CircleCheck size={18} />
                  )}
                </div>
                <strong className="headline">{s.next ? currency(s.next.left) : '租金已收齐'}</strong>
                <p className="row">
                  <CalendarClock size={17} />
                  {s.next
                    ? formatDay(s.next.due) +
                      ' · 第 ' +
                      (s.next.index + 1) +
                      ' 期' +
                      (s.next.received ? '余款' : '')
                    : '租约到期日 ' + pretty(s.end)}
                </p>
                <button className="btn sun" onClick={() => open('pay')}>
                  <Plus size={19} />
                  记一笔
                </button>
              </div>
              <Neighborhood />
            </section>
            <div className="metrics">
              <div>
                <span>实收租金</span>
                <strong>{currency(s.paid)}</strong>
              </div>
              <div>
                <span>剩余租金</span>
                <strong>{currency(s.remaining)}</strong>
              </div>
              <div>
                <span>在手押金</span>
                <strong>{currency(s.held)}</strong>
              </div>
              <div className="meter">
                <div className="spread">
                  <span>合同租金 {currency(s.total)}</span>
                  <b>已收 {Math.floor((s.paid / s.total) * 100)}%</b>
                </div>
                <div className="bar">
                  <span style={{ width: (s.paid / s.total) * 100 + '%' }} />
                </div>
              </div>
            </div>
            <div className="columns">
              <div className="col">
                <section className="card">
                  <div className="cardHead">
                    <h2>收租计划</h2>
                    <span>共 {s.rows.length} 期</span>
                  </div>
                  {s.past > 0 && <p className="past">截至今天，已逾期租金共 {currency(s.past)}</p>}
                  <Plan key={l.id} s={s} now={now} pay={() => open('pay')} />
                </section>
                <section className="card history">
                  <div className="cardHead">
                    <h2>收支明细</h2>
                    <button className="link" onClick={() => open('pay')}>
                      <Plus size={16} />
                      记一笔
                    </button>
                  </div>
                  <HistoryList key={l.id} s={s} edit={(r) => open('correct', r)} />
                </section>
              </div>
              <div className="col">
                <section className="card lease">
                  <div className="cardHead">
                    <h2>租约详情</h2>
                    {permitted && (
                      <button className="link" onClick={() => open('edit')}>
                        <FilePenLine size={15} />
                        编辑
                      </button>
                    )}
                  </div>
                  <dl>
                    <dt>租客</dt>
                    <dd>{l.tenant}</dd>
                    {l.phone && (
                      <>
                        <dt>电话</dt>
                        <dd>{l.phone}</dd>
                      </>
                    )}
                    <dt>起租日</dt>
                    <dd>{pretty(l.start)}</dd>
                    <dt>到期日</dt>
                    <dd>{pretty(s.end)}</dd>
                    <dt>租期</dt>
                    <dd>
                      {l.months} 个月 · {cycles[l.cycle]}
                    </dd>
                    <dt>每月租金</dt>
                    <dd>{currency(l.monthly)}</dd>
                    <dt>租金总额</dt>
                    <dd>{currency(s.total)}</dd>
                    <dt>约定押金</dt>
                    <dd>{currency(l.deposit)}</dd>
                  </dl>
                  {l.note && <p className="notes">{l.note}</p>}
                  {permitted && (
                    <div className="leaseActions spread">
                      <button className="link red" onClick={() => open('deleteLease')}>
                        <Trash2 size={15} /> 删除租约
                      </button>
                      <button className="link muted" onClick={() => open('archive')}>
                        <Archive size={15} />
                        {l.archived ? '恢复租约' : '归档租约'}
                      </button>
                      <button className="link" onClick={() => open('new')}>
                        <Plus size={16} />
                        新建租约
                      </button>
                    </div>
                  )}
                </section>
                <p className="micro">
                  <Info size={15} />
                  剩余租金包含未到期的部分。押金单独记录，不计入已收租金。
                </p>
              </div>
            </div>
          </>
        )}
        <div className="ledgerTools">
          {permitted && (
            <button className="link" onClick={() => open('bin')}>
              <Trash2 size={16} /> 回收站{binCount > 0 && '（' + binCount + '）'}
            </button>
          )}
          {!demo && (
            <button className="link muted" onClick={() => window.location.reload()}>
              <RefreshCw size={14} /> 阿里云版 · 重新加载
            </button>
          )}
        </div>
      </main>
      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          {toast}
        </div>
      )}
      {modal && (
        <Sheet
          key={modal.type}
          title={titles[modal.type]}
          sub={
            ['pay', 'correct'].includes(modal.type)
              ? modal.lease?.home + ' · ' + modal.lease?.tenant
              : ''
          }
          close={close}
          saving={saving}
        >
          {permitted && modal.type === 'deleteLease' && modal.lease && (
            <DeleteConfirm
              lease={modal.lease}
              receipts={book.receipts}
              save={save}
              busy={saving}
              cancel={close}
            />
          )}
          {permitted && modal.type === 'bin' && <RecycleBin book={book} save={save} busy={saving} />}
          {modal.type === 'members' && <Members {...{ view, run, saving }} />}
          {(modal.type === 'edit' || modal.type === 'new') && (
            <LeaseForm
              save={save}
              current={modal.type === 'edit' ? modal.lease : undefined}
              busy={saving}
            />
          )}
          {modal.lease && (modal.type === 'pay' || modal.type === 'correct') && (
            <PaymentForm
              l={modal.lease}
              book={book}
              current={modal.current}
              save={save}
              busy={saving}
            />
          )}
          {modal.type === 'choose' && (
            <div className="formBody">
              {[...book.leases]
                .sort((a, b) => Number(!!a.archived) - Number(!!b.archived))
                .map((x) => (
                  <button
                    key={x.id}
                    className="choice spread"
                    onClick={() => {
                      setActive(x.id)
                      close()
                    }}
                  >
                    <div>
                      <b>
                        {x.home} · {x.tenant}
                      </b>
                      <small>
                        {pretty(x.start)} 起 · {x.months} 个月 · 月租 {currency(x.monthly)}
                        {x.archived ? ' · 已归档' : ''}
                      </small>
                    </div>
                    {x.id === l.id ? <Check size={18} /> : <ChevronRight size={18} />}
                  </button>
                ))}
              {permitted && (
                <button className="btn primary wide" onClick={() => open('new')}>
                  <Plus size={16} />
                  新建租约
                </button>
              )}
            </div>
          )}
          {modal.type === 'archive' && modal.lease && (
            <div className="formBody">
              <p>
                {modal.lease.archived
                  ? '恢复后这份租约将回到常用列表。'
                  : '归档后仍能在「我的租约」中查看和补记，记录会保留。'}
              </p>
              {error && <p className="alert">{error}</p>}
              <button
                className="btn primary wide"
                disabled={saving}
                onClick={() =>
                  save({ op: 'archive', id: modal.lease!.id, archived: !modal.lease!.archived }).catch(
                    (e) => setError(e.message)
                  )
                }
              >
                确认{modal.lease.archived ? '恢复' : '归档'}
              </button>
            </div>
          )}
        </Sheet>
      )}
    </>
  )
}
function Tip({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="tip">
      <div className="tipIcon">{icon}</div>
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
      </div>
    </div>
  )
}
function Plan({ s, now, pay }: { s: Totals; now: string; pay: () => void }) {
  const [all, setAll] = useState(false)
  const first = Math.max(0, Math.min((s.next?.index ?? s.rows.length) - 1, s.rows.length - 4))
  return (
    <>
      {(all ? s.rows : s.rows.slice(first, first + 4)).map((r) => {
        const late = r.due < now && r.left > 0,
          next = s.next?.index === r.index
        return (
          <article key={r.index} className="period">
            <div className={'indicator ' + (!r.left ? 'done' : late ? 'late' : next ? 'next' : '')}>
              {!r.left ? <Check size={14} /> : r.index + 1}
            </div>
            <div className="periodBody">
              <div className="spread">
                <b>
                  第 {r.index + 1} 期{' '}
                  <span
                    className={'tag ' + (!r.left ? 'green' : late ? 'salmon' : next ? 'sand' : 'gray')}
                  >
                    {!r.left
                      ? '已收齐'
                      : late
                        ? '已逾期'
                        : r.received
                          ? '部分收款'
                          : r.due === now
                            ? '今日应收'
                            : '待收'}
                  </span>
                </b>
                <strong>{currency(r.sum)}</strong>
              </div>
              <div className="coverage">
                {pretty(r.start)} 至 {pretty(r.end)}
              </div>
              <div className="spread deadlineText">
                <span>应收日　{pretty(r.due)}</span>
                {next && (
                  <button className="link" onClick={pay}>
                    登记收款 <ChevronRight size={14} />
                  </button>
                )}
              </div>
              {r.received > 0 && r.left > 0 && (
                <p className="partPaid">
                  已收 {currency(r.received)} · 还差 {currency(r.left)}
                </p>
              )}
            </div>
          </article>
        )
      })}
      {s.rows.length > 4 && (
        <button className="link more" onClick={() => setAll(!all)}>
          {all ? '收起' : '查看全部 ' + s.rows.length + ' 期'} <ChevronDown size={15} />
        </button>
      )}
    </>
  )
}
function HistoryList({ s, edit }: { s: Totals; edit: (r: Entry) => void }) {
  const [all, setAll] = useState(false)
  if (!s.history.length)
    return (
      <div className="noRecords">
        <ReceiptText size={26} />
        还没有收款记录
      </div>
    )
  return (
    <>
      {(all ? s.history : s.history.slice(0, 6)).map((r) => (
        <button key={r.id} className="record" onClick={() => edit(r)}>
          <span className={'circle ' + (r.type === 'rent' ? '' : 'depositIcon')}>
            {r.type === 'rent' ? <Wallet size={17} /> : <ShieldCheck size={17} />}
          </span>
          <span className="recordText">
            <span className="spread">
              <b>{kinds[r.type]}</b>
              <strong>
                {r.type === 'refund' ? '−' : '+'}
                {currency(r.amount)}
              </strong>
            </span>
            <small>
              {pretty(r.date)} · {r.method} · {r.author} 登记
            </small>
            {r.note && <small>{r.note}</small>}
            {r.updatedBy && (
              <small>
                {r.updatedBy} 于{' '}
                {pretty(new Date(Date.parse(r.updatedAt!) + 28800000).toISOString().slice(0, 10))}{' '}
                {r.restored ? '恢复' : '更正'}
              </small>
            )}
          </span>
          <ChevronRight size={15} />
        </button>
      ))}
      {s.history.length > 6 && (
        <button className="link more" onClick={() => setAll(!all)}>
          {all ? '收起' : '查看全部 ' + s.history.length + ' 笔'}
          <ChevronDown size={16} />
        </button>
      )}
    </>
  )
}

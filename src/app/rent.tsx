'use client'
import { useState, useEffect, useRef, useCallback } from 'react'
import {
  ArrowRight,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  UserRound,
  KeyRound,
  Eye,
  EyeOff,
} from 'lucide-react'
import {
  action,
  check,
  empty,
  reduce,
  today,
  anniversary,
  nick,
  type Command,
  type Reply,
  type View,
  type Lease,
} from '@/lib/rent'
import Neighborhood from './neighborhood'
import { OwnerLogin } from './manage'
import Ledger from './ledger'
import { Logo } from './logo'

const headers = { 'x-rent-book': '1', 'content-type': 'application/json' }
class RequestIssue extends Error {
  code: number
  constructor(message: string, status: number) {
    super(message)
    this.code = status
  }
}
async function request(a?: Command): Promise<Reply> {
  let res: Response
  try {
    res = await fetch('/api/book', {
      method: a ? 'POST' : 'GET',
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: a ? JSON.stringify(a) : undefined,
    })
  } catch {
    throw new RequestIssue('网络连接中断，请联网后刷新账本，核对记录再重试。', 0)
  }
  if (!res.headers.get('Content-Type')?.includes('application/json'))
    throw new RequestIssue('暂时无法连接账本，请刷新页面。', 503)
  const r = (await res.json()) as Reply
  if (!res.ok) throw new RequestIssue(r.error || '请稍后重试。', res.status)
  return r
}
function Login({
  open,
  example,
  notice,
}: {
  open: () => Promise<void>
  example: () => void
  notice: string
}) {
  const [code, setCode] = useState(''),
    [name, setName] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [show, setShow] = useState(false)
  return (
    <main className="entry">
      <div className="welcome">
        <section className="art">
          <Logo />
          <div className="artText">
            <h1>家里的租金账本</h1>
            <p>租期、到账和下次收租日，一起记清楚。</p>
          </div>
          <Neighborhood />
        </section>
        <section className="identity">
          <div className="formHead">
            <h2>进入账本</h2>
            <span className="tag green">
              <LockKeyhole size={13} />
              仅限受邀成员
            </span>
          </div>
          {notice && (
            <div role="status" className="notice">
              {notice}
            </div>
          )}
          <OwnerLogin enter={open} />
          <div className="separator">受邀成员免账号加入</div>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (busy) return
              if (!nick.safeParse(name).success) {
                setError('昵称请用 1 至 18 个字，避开房东、管理员等称呼。')
                return
              }
              if (!code.trim()) {
                setError('请粘贴房东发给你的邀请码。')
                return
              }
              setBusy(true)
              setError('')
              try {
                await request({ task: 'join', nickname: name.trim(), code: code.trim() })
                await open()
              } catch (e) {
                setError((e as Error).message)
              } finally {
                setBusy(false)
              }
            }}
          >
            <label>
              你的昵称
              <div className="withIcon">
                <UserRound size={17} />
                <input
                  autoComplete="off"
                  required
                  maxLength={18}
                  placeholder="用于标记每笔收款的登记人"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            </label>
            <label>
              专属邀请码
              <div className="withIcon">
                <KeyRound size={17} />
                <input
                  type={show ? 'text' : 'password'}
                  required
                  value={code}
                  maxLength={64}
                  autoComplete="one-time-code"
                  placeholder="粘贴一次性邀请码"
                  onChange={(e) => setCode(e.target.value)}
                />
                <button
                  className="icon"
                  type="button"
                  onClick={() => setShow(!show)}
                  aria-label={show ? '隐藏邀请码' : '显示邀请码'}
                >
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>
            {error && (
              <p className="alert" role="alert">
                {error}
              </p>
            )}
            <button className="btn soft wide" disabled={busy}>
              {busy ? <LoaderCircle className="spin" size={18} /> : null}加入账本
              <ArrowRight size={17} />
            </button>
          </form>
          <p className="micro">
            <ShieldCheck size={15} />
            加入后会记住这台设备。请在自己的设备上打开。
          </p>
          {process.env.NODE_ENV === 'development' && (
            <button className="link" onClick={example}>
              本地示例预览
            </button>
          )}
        </section>
      </div>
    </main>
  )
}
function sample(): View {
  const start = anniversary(today().slice(0, 8) + '01', -5)
  const l: Lease = {
    id: crypto.randomUUID(),
    home: '示例小区 · 601',
    tenant: '示例租客',
    phone: '',
    start,
    months: 12,
    monthly: 260000,
    cycle: '6',
    advance: 0,
    deposit: 260000,
    note: '示例数据，仅供体验',
    due: {},
  }
  const r = { leaseId: l.id, date: start, method: '微信' as const, note: '' }
  const book = reduce(
    empty,
    {
      op: 'new',
      lease: l,
      paid: [
        { id: crypto.randomUUID(), type: 'rent', ...r, amount: 1560000 },
        { id: crypto.randomUUID(), type: 'deposit', ...r, amount: l.deposit },
      ],
    },
    '房东',
    start + 'T03:00:00.000Z'
  )
  return { book, person: { name: '房东', owner: true, guest: false }, members: [] }
}
export default function Rent() {
  const [view, setView] = useState<View | null>(null),
    [mode, setMode] = useState<'load' | 'login' | 'ready' | 'error' | 'demo'>('load')
  const [notice, setNotice] = useState(''),
    [offline, setOffline] = useState(false),
    [stamp, setStamp] = useState(today())
  const seq = useRef(0),
    writing = useRef(false),
    [saving, setSaving] = useState(false)
  const refresh = useCallback(async (quiet = false) => {
    if (writing.current) return
    const id = ++seq.current
    if (!quiet) setMode('load')
    try {
      const v = await request()
      if (id !== seq.current) return
      setView(v)
      setNotice('')
      setOffline(false)
      setMode('ready')
    } catch (e) {
      if (id !== seq.current) return
      if ((e as RequestIssue).code === 401) {
        setView(null)
        setMode('login')
        if (quiet) setNotice('本设备的访问权限已失效，请联系房东。')
      } else if (quiet) {
        setOffline(true)
      } else {
        setMode('error')
        setNotice((e as Error).message)
      }
    }
  }, [])
  useEffect(() => {
    void refresh()
    return () => {
      seq.current++
    }
  }, [refresh])
  useEffect(() => {
    if (mode !== 'ready') return
    const reload = () => {
      if (document.visibilityState === 'visible') {
        void refresh(true)
        setStamp(today())
      }
    }
    const timer = window.setInterval(reload, 30000)
    document.addEventListener('visibilitychange', reload)
    window.addEventListener('focus', reload)
    window.addEventListener('pageshow', reload)
    window.addEventListener('online', reload)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', reload)
      window.removeEventListener('focus', reload)
      window.removeEventListener('pageshow', reload)
      window.removeEventListener('online', reload)
    }
  }, [mode, refresh])
  async function run(a: Command): Promise<Reply> {
    if (!view || writing.current) throw new Error('正在同步，请稍等。')
    if (mode === 'demo') {
      if (a.task !== 'mutate') throw new Error('示例中不能生成真实邀请。')
      const parsed = action.safeParse(a.action)
      if (!parsed.success) throw new Error('请核对金额和日期。')
      check(view.book, parsed.data)
      const out = { ...view, book: reduce(view.book, parsed.data, '房东', new Date().toISOString()) }
      setView(out)
      return out
    }
    ++seq.current
    writing.current = true
    setSaving(true)
    try {
      const v = await request(a)
      if (a.task === 'leave') {
        setView(null)
        setMode('login')
        setNotice('已退出此设备。下次加入需要新的邀请码。')
      } else setView({ book: v.book, members: v.members, person: v.person })
      setOffline(false)
      return v
    } catch (e) {
      const code = (e as RequestIssue).code
      if (code === 401) {
        setView(null)
        setMode('login')
        setNotice('权限已失效，请联系房东。')
      }
      if (!code || code >= 500) setOffline(true)
      if (code === 409) window.setTimeout(() => void refresh(true), 0)
      throw e
    } finally {
      writing.current = false
      setSaving(false)
    }
  }
  function example() {
    ++seq.current
    setView(sample())
    setMode('demo')
  }
  if (mode === 'login') return <Login open={() => refresh()} example={example} notice={notice} />
  if (mode === 'error')
    return (
      <main className="loading">
        <Logo />
        <p className="alert">{notice}</p>
        <button className="btn primary" onClick={() => void refresh()}>
          <RefreshCw size={17} />
          重新连接
        </button>
      </main>
    )
  if (!view || mode === 'load')
    return (
      <main className="loading">
        <Logo />
        <LoaderCircle size={22} className="spin" />
      </main>
    )
  return (
    <Ledger
      key={mode + view.person.name}
      {...{ view, run, stamp, offline, saving, example }}
      demo={mode === 'demo'}
      refresh={() => void refresh(mode === 'ready')}
    />
  )
}

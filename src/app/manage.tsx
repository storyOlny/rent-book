import { useState } from 'react'
import {
  KeyRound,
  Download,
  CheckCircle2,
  Archive,
  ShieldCheck,
  LockKeyhole,
  ArrowRight,
} from 'lucide-react'
import { Sheet } from './forms'

const hdr = { 'content-type': 'application/json', 'x-rent-book': '1' }
async function request(url: string, data?: Record<string, string>) {
  const r = await fetch(url, {
    headers: hdr,
    cache: 'no-store',
    method: data ? 'POST' : 'GET',
    body: data ? JSON.stringify(data) : undefined,
  })
  if (!r.headers.get('content-type')?.includes('json'))
    throw Error('操作结果未确认，请检查网络后刷新查看。')
  const o = await r.json()
  if (!r.ok) throw Error(o.error || '请求失败，请重试。')
  return o
}
export function OwnerLogin({ enter }: { enter: () => Promise<void> }) {
  const [key, setKey] = useState(''),
    [loading, setLoading] = useState(false),
    [error, setError] = useState('')
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (loading) return
        setLoading(true)
        setError('')
        try {
          await request('/api/owner', { password: key })
          setKey('')
          await enter()
        } catch (err) {
          setError((err as Error).message)
        } finally {
          setLoading(false)
        }
      }}
    >
      <input type="text" name="username" defaultValue="房东" autoComplete="username" hidden />
      <label>
        房东密码
        <div className="withIcon">
          <LockKeyhole size={17} />
          <input
            type="password"
            autoComplete="current-password"
            autoCapitalize="none"
            required
            placeholder="输入你的独立登录密码"
            value={key}
            maxLength={128}
            onChange={(e) => setKey(e.target.value)}
          />
        </div>
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <button className="btn primary wide" disabled={loading}>
        <KeyRound size={17} />
        {loading ? '正在验证…' : '房东登录'}
        <ArrowRight size={17} />
      </button>
    </form>
  )
}
export function SignOut() {
  const [error, setError] = useState('')
  return (
    <div>
      <button
        type="button"
        className="link logout"
        onClick={async () => {
          try {
            await request('/api/logout', {})
            location.replace('/')
          } catch {
            setError('退出未完成，请重新连接后再试。')
          }
        }}
      >
        退出房东账号
      </button>
      {error && <p className="alert">{error}</p>}
    </div>
  )
}
type Info = {
  storage?: 'mysql' | 'sqlite'
  version: string
  lastBackup: number | null
  revision: number
}
function when(ms: number | null) {
  return ms
    ? new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai',
        dateStyle: 'short',
        timeStyle: 'short',
        hour12: false,
      }).format(ms)
    : '暂无备份'
}
export function Backups() {
  const [panel, show] = useState(false),
    [info, set] = useState<Info>(),
    [busy, wait] = useState(false),
    [success, say] = useState(''),
    [error, fail] = useState('')
  async function apply(task: 'status' | 'backup' | 'export') {
    if (busy) return
    wait(true)
    fail('')
    say('')
    try {
      const res = await request('/api/manage', task === 'status' ? undefined : { task })
      if (task === 'export') {
        const a = document.createElement('a')
        a.download = 'rent-journal-' + new Date().toISOString().slice(0, 10) + '.json'
        const url = URL.createObjectURL(new Blob([JSON.stringify(res)], { type: 'application/json' }))
        a.href = url
        document.body.append(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 30000)
        say('已生成账本文件。请确认已保存到本机，并妥善保管。')
      } else {
        set(res)
        if (task === 'backup') say('已完成服务器本地备份和完整性检查。')
      }
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="btn edge small manageToggle"
        onClick={() => {
          show(true)
          void apply('status')
        }}
      >
        <Archive size={16} />
        备份
      </button>
      {panel && (
        <Sheet title="数据备份" sub="仅房东可用" saving={busy} close={() => show(false)}>
          <div className="formBody">
            {error && (
              <div className="alert" role="alert">
                {error}
                <br />
                <button className="link" disabled={busy} onClick={() => void apply('status')}>
                  刷新状态
                </button>
              </div>
            )}
            {success && (
              <div role="status" className="forecast">
                <CheckCircle2 size={16} /> {success}
              </div>
            )}
            {!info && busy && <p>正在读取状态…</p>}
            {info && (
              <>
                <section className="forecast">
                  <h3>{info.storage === 'mysql' ? 'MySQL' : 'SQLite'} · 最近本地备份</h3>
                  <p>{when(info.lastBackup)}</p>
                  <p>
                    当前账本版本 {info.revision} · 程序 {info.version.slice(0, 10)}
                  </p>
                </section>
                <p className="help">
                  服务器备份包含账本和成员权限。导出文件仅含租约与收支历史，不含登录凭证。请将文件另存到安全的设备。
                </p>
                <div className="pair">
                  <button
                    className="btn soft small"
                    disabled={busy}
                    onClick={() => void apply('backup')}
                  >
                    <Archive size={15} />
                    立即备份
                  </button>
                  <button
                    className="btn primary small"
                    disabled={busy}
                    onClick={() => void apply('export')}
                  >
                    <Download size={15} />
                    导出账本
                  </button>
                </div>
                <p className="micro">
                  <ShieldCheck size={16} />
                  {info.storage === 'mysql'
                    ? '账本存放在 MySQL，快照保存在应用服务器。请定期检查备份。'
                    : '本地备份和数据库在同一台服务器。建议定期检查异机备份。'}
                </p>
              </>
            )}
          </div>
        </Sheet>
      )}
    </>
  )
}

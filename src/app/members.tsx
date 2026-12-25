import { SignOut } from './manage'
import { useState } from 'react'
import {
  UserRoundPlus,
  KeyRound,
  Copy,
  Check,
  ShieldCheck,
  LogOut,
  UserRound,
  CheckCircle2,
} from 'lucide-react'
import type { View, Member, Command, Reply } from '@/lib/rent'

export type Run = (a: Command) => Promise<Reply>
export default function Members({ view, run, saving }: { view: View; run: Run; saving: boolean }) {
  const [label, setLabel] = useState(''),
    [generated, setGenerated] = useState<{ code: string; expires: number; name: string } | null>(null)
  const [error, setError] = useState(''),
    [confirm, setConfirm] = useState(''),
    [copied, setCopied] = useState('')
  const { person, members } = view
  async function manage(a: Command, name = '') {
    setGenerated(null)
    setCopied('')
    setError('')
    try {
      const r = await run(a)
      if (r.code && r.expires) {
        setGenerated({ code: r.code, expires: r.expires, name })
        setLabel('')
      }
      setConfirm('')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  async function copy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(key)
      setError('')
    } catch {
      setError('请长按选中并复制网址或邀请码。')
    }
  }
  return (
    <div className="formBody members">
      <div className="spread currentUser">
        <span className="row">
          <span className="circle">
            <UserRound size={18} />
          </span>
          <b>{person.name}</b>
        </span>
        <span className="tag green">{person.owner ? '账本主人' : '共同记账'}</span>
      </div>
      {person.owner ? (
        <>
          <p className="help">
            受邀成员可查看租约，登记、更正和删除收支。只有房东能管理租约和成员、恢复已删除的内容。
          </p>
          <form
            className="invite"
            onSubmit={(e) => {
              e.preventDefault()
              if (label.trim() && !saving)
                void manage({ task: 'invite', label: label.trim() }, label.trim())
            }}
          >
            <label>
              邀请谁一起记账
              <input
                required
                maxLength={24}
                placeholder="给对方起个备注，如 家人"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <button disabled={saving || !label.trim()} className="btn primary wide">
              <UserRoundPlus size={17} />
              生成一次性邀请码
            </button>
          </form>
          {generated && (
            <div className="newCode" role="status">
              <strong>给「{generated.name}」的邀请码</strong>
              <p>48 小时内有效，只能使用一次。请将网址和邀请码私发给本人，先使用的人会获得权限。</p>
              <div className="codeText">{generated.code}</div>
              <p className="copyUrl">{location.origin}/</p>
              <div className="row">
                <button
                  className="btn primary small"
                  onClick={() =>
                    void copy(
                      'all',
                      '收租手记，邀请你一起记账。请在自己的浏览器中打开 ' +
                        location.origin +
                        '/ ，填写昵称，粘贴以下一次性邀请码（48 小时内有效，请勿转发）\n' +
                        generated.code
                    )
                  }
                >
                  {copied === 'all' ? <Check size={15} /> : <Copy size={15} />}
                  {copied === 'all' ? '已复制邀请' : '复制邀请和网址'}
                </button>
                <button className="link" onClick={() => void copy('code', generated.code)}>
                  {copied === 'code' ? '已复制' : '仅复制邀请码'}
                </button>
              </div>
              <small>关闭后无法再次查看原码，可重新生成。</small>
            </div>
          )}
          {error && (
            <div role="alert" className="alert">
              {error}
            </div>
          )}
          <h3>
            成员与邀请 <small>{members.length}</small>
          </h3>
          {!members.length && <p className="help">目前只有你可以查看和记账。</p>}
          {members.map((m) => {
            const active = m.pending && m.pending > Date.now()
            return (
              <div key={m.id} className="memberItem">
                <div className="spread">
                  <b>{m.label}</b>
                  <span className={'tag ' + (m.nickname ? 'green' : 'sand')}>
                    {m.nickname ? '已加入' : active ? '等待加入' : '邀请已过期'}
                  </span>
                </div>
                {m.nickname && (
                  <p>
                    记账昵称 · {m.nickname}
                    {active ? ' · 新设备邀请待使用' : ''}
                  </p>
                )}
                {confirm === m.id ? (
                  <div className="warning">
                    <p>确认撤销「{m.label}」的权限？所有设备和未用的邀请码将失效，已记的账会保留。</p>
                    <div className="spread">
                      <button className="link" onClick={() => setConfirm('')}>
                        取消
                      </button>
                      <button
                        disabled={saving}
                        className="link red"
                        onClick={() => void manage({ task: 'revoke', id: m.id })}
                      >
                        确认撤销
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="spread">
                    <button
                      disabled={saving}
                      className="link"
                      onClick={() => void manage({ task: 'refresh', id: m.id }, m.label)}
                    >
                      <KeyRound size={14} />
                      {m.nickname ? '生成新设备码' : '重新生成邀请码'}
                    </button>
                    <button className="link red" onClick={() => setConfirm(m.id)}>
                      撤销权限
                    </button>
                  </div>
                )}
              </div>
            )
          })}
          <p className="micro">
            <ShieldCheck size={16} />
            已加入的成员换设备时，请为该成员生成新设备码，对方需填写原昵称。重新生成会让上一个未用的码失效。
          </p>
          <SignOut />
        </>
      ) : (
        <>
          <p className="help">
            你可以查看租约，登记、更正和删除收支。误删后请联系房东恢复。换设备或退出后，请让房东在你的成员记录下生成新设备码，并用现在的昵称加入。
          </p>
          {confirm === 'leave' ? (
            <div className="warning">
              <p>退出后不能重复使用原来的邀请码。</p>
              <div className="spread">
                <button className="link" onClick={() => setConfirm('')}>
                  取消
                </button>
                <button
                  disabled={saving}
                  className="link red"
                  onClick={() => void manage({ task: 'leave' })}
                >
                  确认退出
                </button>
              </div>
            </div>
          ) : (
            <button className="btn soft wide" onClick={() => setConfirm('leave')}>
              <LogOut size={17} />
              退出这台设备
            </button>
          )}
          {error && <p className="alert">{error}</p>}
        </>
      )}
    </div>
  )
}

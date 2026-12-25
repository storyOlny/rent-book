import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Mic, Square } from 'lucide-react'
import { today, type Book, type Lease, type Receipt } from '@/lib/rent'
import { spokenPayment, type PaymentDraft } from '@/lib/spoken-payment'

type Recognizer = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
  onresult: (event: { results: SpeechRecognitionResultList }) => void
  onerror: (event: { error: string }) => void
  onend: () => void
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognizer
  webkitSpeechRecognition?: new () => Recognizer
}
const messages: Record<string, string> = {
  'not-allowed': '麦克风或语音识别权限未开启。',
  'service-not-allowed': '此浏览器未允许语音识别。',
  'audio-capture': '无法使用麦克风，请检查设备和权限。',
  'no-speech': '没有听清，请再说一次。',
  network: '语音服务连接失败，请改用键盘听写。',
  'language-not-supported': '浏览器无法识别普通话，请改用键盘听写。',
}
const examples = {
  rent: '今天微信收到房租一万二',
  deposit: '昨天支付宝收到押金两千元',
  refund: '今天现金退押金五百元',
}
export function VoiceEntry({
  lease,
  book,
  type,
  back,
  fill,
}: {
  lease: Lease
  book: Book
  type: Receipt['type']
  back: () => void
  fill: (draft: PaymentDraft) => void
}) {
  const api = window as SpeechWindow
  const Speech = window.isSecureContext && (api.SpeechRecognition || api.webkitSpeechRecognition)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [phase, setPhase] = useState<'idle' | 'listening' | 'stopping'>('idle')
  const session = useRef<{ abort(): void; stop(): void } | null>(null)
  const listening = phase !== 'idle'
  useEffect(() => {
    const cancel = () => {
      if (!session.current) return
      session.current.abort()
      setPhase('idle')
      setError('已停止听写，请核对文字或重新说。')
    }
    const hide = () => {
      if (document.hidden) cancel()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', cancel)
    return () => {
      session.current?.abort()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', cancel)
    }
  }, [])

  function apply(words: string) {
    // Voice entry never selects a lease, creates a receipt or sends a transcript.
    const otherLease = book.leases.some(
      (l) =>
        l.id !== lease.id &&
        [l.tenant, l.home].some(
          (name) =>
            name.length >= 2 &&
            !/^\d+$/.test(name) &&
            !lease.home.includes(name) &&
            !lease.tenant.includes(name) &&
            words.includes(name)
        )
    )
    if (otherLease) return setError('听到了其他租约的名字。请核对上方租约，只说收付信息。')
    const result = spokenPayment(words, today())
    if ('error' in result) return setError(result.error)
    if (!result.draft.type && type === 'refund')
      return setError('请说清是收租金、收押金还是退押金。')
    fill(result.draft)
  }

  function start() {
    if (!Speech || session.current) return
    const fallback = '暂时无法使用语音识别，请改用键盘听写。'
    let mic: Recognizer
    try {
      mic = new Speech()
      mic.lang = 'zh-CN'
      mic.continuous = false
      mic.interimResults = true
    } catch {
      setError(fallback)
      return
    }
    let finalText = ''
    let timer: number
    function release() {
      session.current = null
      window.clearTimeout(timer)
    }
    function abort() {
      release()
      try {
        mic.abort()
      } catch {
        /* The browser may already have stopped. */
      }
    }
    function fail(message: string) {
      if (session.current !== active) return
      abort()
      setPhase('idle')
      setError(message)
    }
    function stop() {
      if (session.current !== active) return
      setPhase('stopping')
      window.clearTimeout(timer)
      timer = window.setTimeout(() => fail('未收到最终结果，请核对文字后再填入。'), 4500)
      try {
        mic.stop()
      } catch {
        fail(fallback)
      }
    }
    const active = { abort, stop }
    session.current = active
    mic.onresult = ({ results }) => {
      if (session.current !== active) return
      const parts = Array.from(results)
      const words = parts
        .map((r) => r[0]?.transcript || '')
        .join('')
        .trim()
      setText(words)
      finalText = parts.every((r) => r.isFinal) ? words : ''
    }
    mic.onerror = ({ error }) => fail(messages[error] || fallback)
    mic.onend = () => {
      if (session.current !== active) return
      release()
      setPhase('idle')
      if (finalText) apply(finalText)
      else setError('没有听清完整的一笔。请再说一次，或核对文字后填入。')
    }
    setError('')
    setText('')
    setPhase('listening')
    timer = window.setTimeout(stop, 20000)
    try {
      mic.start()
    } catch {
      fail(fallback)
    }
  }
  return (
    <section className="formBody voicePanel" aria-label="语音填单">
      <div className="spread">
        <h3>语音填单</h3>
        <button className="link" type="button" onClick={back}>
          <ArrowLeft size={15} /> 返回手填
        </button>
      </div>
      <div className="voiceGuide">
        <p>比如说「{examples[type]}」</p>
        <small>已选好租约，无需说姓名。说“备注”可补充说明。</small>
        {Speech ? (
          <button
            type="button"
            className={'btn voiceMic ' + (listening ? 'live' : 'primary')}
            disabled={phase === 'stopping'}
            onClick={listening ? () => session.current?.stop() : start}
          >
            {listening ? <Square size={16} fill="currentColor" /> : <Mic size={20} />}
            {phase === 'stopping' ? '正在识别…' : listening ? '结束说话' : '开始说话'}
          </button>
        ) : (
          <b>请点下方输入框，再点键盘上的麦克风。</b>
        )}
        <small>浏览器或系统可能联网识别语音。账本不保存录音。</small>
      </div>
      <label>
        {listening ? '正在听写…' : '听写文字'}
        <textarea
          value={text}
          readOnly={listening}
          maxLength={300}
          rows={3}
          placeholder={
            listening ? '请说出一笔金额、日期和收付方式…' : '也可以用键盘听写，或在这里修改文字'
          }
          onChange={(e) => {
            setText(e.target.value)
            setError('')
          }}
          autoComplete="off"
        />
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <p className="help">未提到的项沿用原值，核对并确认后才记账。</p>
      <button
        type="button"
        className="btn primary wide"
        disabled={listening || !text.trim()}
        onClick={() => apply(text)}
      >
        填入表单 <ArrowRight size={17} />
      </button>
    </section>
  )
}

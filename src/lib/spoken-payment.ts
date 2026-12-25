import { cents, day, validDate, type Receipt } from './rent'

// Speech and keyboard dictation both produce text. Only these draft fields may be filled.
export type PaymentDraft = Pick<Receipt, 'amount'> &
  Partial<Pick<Receipt, 'type' | 'method' | 'date' | 'note'>>
type Parsed = { draft: PaymentDraft } | { error: string }

const digits = '零一二三四五六七八九'
const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

// In ordinary speech “两千五” means 2500, but “两千零五” means 2005.
function whole(s: string): number {
  if (/^\d+$/.test(s)) return Number(s)
  if (s.includes('万')) {
    const [head, tail, extra] = s.split('万')
    if (!head || extra !== undefined) return NaN
    const high = whole(head)
    const low = /^\d$/.test(tail) ? Number(tail) * 1000 : whole(tail)
    return high && low < 10000 ? high * 10000 + low : NaN
  }
  let sum = 0,
    last = Infinity,
    buffer = ''
  for (const c of s) {
    if (/\d/.test(c)) {
      buffer += c
      continue
    }
    const unit = units[c]
    const n = buffer ? Number(buffer) : unit === 10 ? 1 : 0
    if (!unit || !n || n > 9 || n * unit >= last) return NaN
    sum += n * unit
    last = unit
    buffer = ''
  }
  const rest = Number(buffer)
  if (rest >= last) return NaN
  return sum + (buffer.length === 1 && last >= 100 ? rest * (last / 10) : rest)
}

function amountInCents(value: string) {
  const match =
    /^([\d十百千万]+)(?:[.点](\d{1,2})(万)?)?(?:[元块]钱?(?:(\d)分|(\d)(?:[毛角](?:(\d)分?)?)?)?)?$/.exec(
      value
    )
  if (!match) return NaN
  const [, integer, decimal, scale, justFen, jiao, fen] = match
  if (decimal && (jiao || justFen || (scale && !/^\d+$/.test(integer)))) return NaN
  const fraction = decimal || (justFen ? '0' + justFen : (jiao || '') + (fen || ''))
  return cents(String(whole(integer)) + '.' + fraction) * (scale ? 10000 : 1)
}

export function spokenPayment(input: string, now: string): Parsed {
  const raw = input.trim()
  if (!raw || raw.length > 300) return { error: '请用一句话说一笔收款或退押金。' }
  const noteAt = raw.indexOf('备注')
  const note =
    noteAt < 0
      ? ''
      : raw
          .slice(noteAt + 2)
          .replace(/^[为是，,：:\s]+/, '')
          .trim()
  if (note.length > 200) return { error: '备注请控制在 200 字以内。' }
  let text = (noteAt < 0 ? raw : raw.slice(0, noteAt))
    .replaceAll('，', '、')
    .normalize('NFKC')
    .trim()
    .replace(/一共|一笔|一下|一次性|一部分/g, '')
    .replace(/[〇○]/g, '零')
    .replace(/[两俩]/g, '二')
    .replace(/[零一二三四五六七八九]/g, (c) => String(digits.indexOf(c)))
    .replace(/(\d)\s+(?=\d)/g, '$1、')
    .replace(/\s/g, '')
    .replace(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g, '$1年$2月$3日')
  const unsettled =
    /没[有能]?收|未收|未到|还没|没有|没退|未退|没到|未付|没付|应收|待收|将要|预计|计划|欠|明[天早晚]|后天|下周|下个?月/
  const uncertain = /大约|大概|左右|负|[-−%]|[多几]少|[十百千万\d]多|[2-9]笔/
  if (unsettled.test(text) || uncertain.test(text)) {
    return { error: '请只说已经发生的一笔收付，写明实际金额。' }
  }
  if (/定金|订金|水费|电费|物业费|卡号|电话|手机号|微信号/.test(text)) {
    return { error: '只需说一笔租金或押金，不用说联系方式或账号。' }
  }

  const rent = /房租|租金|收租(?!客|户)|租费/.test(text)
  const deposit = /押金|保证金/.test(text)
  const refund = /退|返还|返给|归还|还给|还了?押金/.test(text)
  if (rent && deposit) return { error: '租金和押金要分开记，请每次只说一笔。' }
  if (refund && !deposit) return { error: '目前只能登记退押金，请明确说出“退押金”和金额。' }
  const type = refund ? 'refund' : deposit ? 'deposit' : rent ? 'rent' : undefined

  const methods: Receipt['method'][] = []
  if (/微信/.test(text)) methods.push('微信')
  if (/支付宝/.test(text)) methods.push('支付宝')
  if (/现金|现钞/.test(text)) methods.push('现金')
  if (/银行|汇款|网银/.test(text) || (!methods.length && /转账|转帐|转款|转了/.test(text)))
    methods.push('转账')
  if (methods.length > 1) return { error: '听到多种收付方式，请一次只说一种。' }

  const dates: string[] = []
  text = text
    .replace(/[\d十百千]+(?:室|号楼|楼|栋|单元|号?房(?!租))/g, ' ')
    .replace(/今[天日早晚]|昨[天日晚早]|前天|前晚/g, (word) => {
      dates.push(day(now, word.startsWith('今') ? 0 : word.startsWith('昨') ? -1 : -2))
      return ' '
    })
    .replace(/(?:(\d{4})年)?([\d十]{1,3})月([\d十]{1,3})[日号]/g, (_, year, month, date) => {
      const two = (n: string) => String(whole(n)).padStart(2, '0')
      dates.push((year || now.slice(0, 4)) + '-' + two(month) + '-' + two(date))
      return ' '
    })
  if (
    dates.length > 1 ||
    (dates.length && (!validDate(dates[0]) || dates[0] > now)) ||
    /星期|上周|上个?月|上年|去年|[\d十][日号]|[\d十]天前/.test(text)
  ) {
    return { error: '请说一个有效的到账或退还日期，如“昨天”或“12月5日”。跨年请带上年份。' }
  }

  // Never treat a period, duration or room number as the amount.
  text = text
    .replace(/第?[\d十百千]+(?:个?月|个?季度|年|期|笔)/g, ' ')
    .replace(
      /(^|[^\d])(\d{1,3}(?:,\d{3})+)(?!\d|,\d)/g,
      (_, prefix, n) => prefix + n.replaceAll(',', '')
    )
  if (/\d[,/]\d|(^|[^\d十百千])[.点]\d|[.点]\d{3}|[.点]\d+[千百十]/.test(text)) {
    return { error: '金额不够清楚，请说完整的元数，最多保留两位小数。' }
  }
  const pattern = /[\d十百千万]+(?:[.点]\d+万?)?(?:[元块]钱?(?:\d[角毛]?\d?分?)?)?/g
  const amounts = text.match(pattern) ?? []
  if (amounts.length > 1) return { error: '听到多个数字，请只保留一笔实际收付金额。' }
  const amount = /#[角毛分折亿成元块a-z]/i.test(text.replace(pattern, '#'))
    ? NaN
    : amountInCents(amounts[0] || '')
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 99999999999) {
    return { error: '没有识别到明确的正数金额，请试试“微信收到房租三千元”。' }
  }
  return { draft: { amount, type, method: methods[0], date: dates[0], note: note || undefined } }
}

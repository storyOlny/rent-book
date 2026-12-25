import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const output = await build({
  entryPoints: ['src/lib/spoken-payment.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
})
const { spokenPayment } = await import(
  'data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].contents).toString('base64')
)
const parse = (input, today = '2026-12-26') => spokenPayment(input, today)

test('听写只生成可编辑的字段，保留指定的备注，不附带原文或租约', () => {
  assert.deepEqual(parse('今天收到小王半年房租一万二，微信收的。备注：补交第一期').draft, {
    type: 'rent',
    date: '2026-12-26',
    amount: 1200000,
    method: '微信',
    note: '补交第一期',
  })
  assert.deepEqual(parse('昨天支付宝收到押金两千元').draft, {
    type: 'deposit',
    date: '2026-12-25',
    amount: 200000,
    method: '支付宝',
    note: undefined,
  })
  assert.deepEqual(parse('前天现金退还押金500.05元').draft, {
    type: 'refund',
    date: '2026-12-24',
    amount: 50005,
    method: '现金',
    note: undefined,
  })
  assert.deepEqual(parse('3000元').draft, {
    amount: 300000,
    date: undefined,
    method: undefined,
    note: undefined,
    type: undefined,
  })
  assert.equal(parse('银行转账房租六千').draft.method, '转账')
  assert.equal(parse('微信转账房租六千').draft.method, '微信')
  assert.equal(parse('今天收租客押金三千').draft.type, 'deposit')
  assert.equal(parse('昨天把押金一千块还给租客了').draft.type, 'refund')
})

test('人民币用分表示，区分口语省略、零、万和角分', () => {
  for (const [words, amount] of [
    ['一万二', 1200000],
    ['一万零二', 1000200],
    ['一万零五百', 1050000],
    ['两千五', 250000],
    ['两千零五', 200500],
    ['3千5', 350000],
    ['1万2千元', 1200000],
    ['一万二千三百四十五元六角七分', 1234567],
    ['十二万五', 12500000],
    ['两千块五', 200050],
    ['两千零五元五分', 200505],
    ['一百点零五元', 10005],
    ['１．２万', 1200000],
    ['3,500.50元', 350050],
    ['¥500.01', 50001],
    ['两千三百块钱', 230000],
    ['0.01元', 1],
  ])
    assert.equal(parse('收到租金' + words).draft?.amount, amount, words)
})

test('相对日期可跨年，绝对日期校验年月日，房号和期数不算金额', () => {
  assert.equal(parse('昨天收租3000', '2026-01-01').draft.date, '2025-12-31')
  assert.equal(parse('十二月二十五号退押金500元').draft.date, '2026-12-25')
  assert.equal(parse('二〇二四年二月二十九日收租5千元').draft.date, '2024-02-29')
  assert.equal(parse('2025-01-31 银行转账1200元').draft.date, '2025-01-31')
  assert.equal(parse('1号楼301室第2期6个月租金12,000元').draft.amount, 1200000)
})

test('拒绝不清楚的金额、混合类型、多笔交易、未来日期和不适用的退款', () => {
  for (const words of [
    '',
    '6个月房租',
    '301室租金',
    '第2期房租',
    '今天收到房租',
    '收租0元',
    '房租-3000元',
    '押金负100',
    '收租金1000000000元',
    '租金0.001',
    '金额.5元',
    '租金100.01.05',
    '租金壹仟元',
    '今天收到房租500，600',
    '微信500元和现金200元',
    '租金1000元押金300元',
    '租金和押金共1800',
    '单独退房租500元',
    '明天收3000',
    '还没收到300元',
    '部分欠款300元',
    '房租3000左右',
    '2026年2月29日收租1200元',
    '12月27日收租3000元',
    '昨天今天收租五千',
    '房租3k',
    '房租200元5元',
    '房号301室',
    '联系卡号12345',
    '收款三千，备注' + '很'.repeat(201),
  ])
    assert.ok(parse(words).error, words)
})

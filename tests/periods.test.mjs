import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { version } from '../dist/rent.mjs'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const result = await build({
  entryPoints: ['src/lib/rent.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
})
const { summary, plan, cents } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64')
)
const lease = {
  id: 'demo',
  start: '2024-08-31',
  cycle: '6',
  advance: 7,
  months: 14,
  monthly: 100001,
  due: {},
}

test('半年付按起租日计算，遇到月底和最后不足半年的租期', () => {
  const rows = plan(lease, 620006)
  assert.deepEqual(
    rows.map((r) => [r.start, r.end, r.due, r.received, r.left]),
    [
      ['2024-08-31', '2025-02-28', '2024-08-31', 600006, 0],
      ['2025-03-01', '2025-08-30', '2025-02-22', 20000, 580006],
      ['2025-08-31', '2025-10-30', '2025-08-24', 0, 200002],
    ]
  )
  assert.equal(plan({ ...lease, due: { 1: '2025-02-19' } })[1].due, '2025-02-19')
  assert.equal(plan({ ...lease, cycle: '0' }).length, 1)
})

test('只将租金抵扣到各期，押金、作废和部分付款分开处理', () => {
  const row = { leaseId: 'demo', date: '2024-08-31', at: '2024-08-31T04:00:00Z', type: 'rent' }
  const bills = [
    { ...row, amount: cents('5000.01') },
    { ...row, amount: 99999, voided: true },
    { ...row, type: 'deposit', amount: 100000 },
    { ...row, type: 'refund', amount: 1234 },
  ]
  const s = summary(lease, bills, '2025-01-01')
  assert.equal(s.paid, 500001)
  assert.equal(s.held, 98766)
  assert.equal(s.past, 100005)
  assert.equal(s.remaining, 900013)
  assert.equal(s.next.index, 0)
  assert.ok(Number.isNaN(cents('1.009')))
})

test('通过发布软链接运行 CLI 时也会执行入口', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rent-cli-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  symlinkSync(fileURLToPath(new URL('../dist', import.meta.url)), join(dir, 'current'), 'dir')
  const path = join(dir, 'current', 'rent.mjs')

  assert.ok(version)
  assert.equal(execFileSync(process.execPath, [path, 'version'], { encoding: 'utf8' }).trim(), version)
})

import { strict as assert } from 'node:assert'
import { randomUUID, randomBytes } from 'node:crypto'
const origin = 'https://local.invalid'
const uid = () => randomUUID()
const pass = randomBytes(24).toString('hex')
const sample = () => ({
  id: uid(),
  tenant: '测试用户甲',
  home: '模拟房源',
  phone: '',
  start: '2024-08-31',
  months: 12,
  cycle: '6',
  monthly: 260000,
  advance: 7,
  deposit: 200000,
  note: '',
  due: {},
})
const post = (rev, action) => ({ task: 'mutate', rev, action })
function harness(app) {
  return async function send(url, input = null, ticket = '', expected = 200, override = {}) {
    const req = new Request(origin + url, {
      method: input ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'same-origin',
        'x-rent-book': '1',
        origin,
        cookie: ticket,
        ...override,
      },
      body: input ? JSON.stringify(input) : undefined,
    })
    const res = await app.route(req)
    const data = await res.json()
    assert.equal(res.status, expected, JSON.stringify(data).slice(0, 180))
    if (expected !== 200) {
      assert(!data.book)
      assert(!data.members)
      assert(!data.events)
    }
    return [data, res.headers.get('set-cookie')?.split(';')[0]]
  }
}
export { origin, uid, pass, sample, post, harness }

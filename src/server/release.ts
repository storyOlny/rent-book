import { handle } from '../lib/rent-server'
import { action, check, reduce, empty } from '../lib/rent'
export { handle }
export function replay(list: any[]) {
  let book = empty
  for (const row of list) {
    if (
      row.revision !== book.revision + 1 ||
      typeof row.author !== 'string' ||
      row.author.length > 80 ||
      !row.author.trim() ||
      typeof row.recorded !== 'string' ||
      !Number.isFinite(Date.parse(row.recorded))
    )
      throw Error('流水序号或字段不完整')
    const a = action.parse(JSON.parse(row.change))
    check(book, a)
    book = reduce(book, a, row.author, row.recorded)
  }
  return book
}

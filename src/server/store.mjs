import { DatabaseSync, backup } from 'node:sqlite'
import {
  mkdirSync,
  renameSync,
  chmodSync,
  existsSync,
  unlinkSync,
  readdirSync,
  statSync,
} from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { schema } from './schema.mjs'

export function openLedger(file, { create = false } = {}) {
  file = resolve(file)
  if (!existsSync(file) && !create) throw Error('数据库不存在，已停止启动，防止误建空账本')
  if (create) mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const sql = new DatabaseSync(file, { timeout: 5000 })
  const revision = sql.prepare('PRAGMA user_version').get().user_version
  try {
    if (revision === 0 && create) {
      sql.exec('BEGIN IMMEDIATE')
      try {
        sql.exec(schema)
        sql.exec('PRAGMA user_version=1; COMMIT')
      } catch (e) {
        sql.exec('ROLLBACK')
        throw e
      }
    } else if (revision !== 1) throw Error('数据库版本不匹配')
    sql.exec(
      'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF'
    )
    sql.prepare('SELECT revision FROM rent_journal ORDER BY revision DESC LIMIT 1').get()
    const db = {
      prepare(q) {
        const stmt = sql.prepare(q)
        let params = []
        return {
          bind(...args) {
            params = args
            return this
          },
          first(col) {
            const row = stmt.get(...params)
            return col ? (row?.[col] ?? null) : (row ?? null)
          },
          all() {
            return { results: stmt.all(...params) }
          },
          run() {
            return { meta: stmt.run(...params) }
          },
        }
      },
      batch(list) {
        sql.exec('BEGIN IMMEDIATE')
        try {
          const results = list.map((q) => q.run())
          sql.exec('COMMIT')
          return results
        } catch (e) {
          sql.exec('ROLLBACK')
          throw e
        }
      },
    }
    return { db, sql }
  } catch (e) {
    sql.close()
    throw e
  }
}
export function integrity(db) {
  if (
    db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
    db.prepare('PRAGMA foreign_key_check').get()
  )
    throw Error('账本校验失败')
  const r = db
    .prepare('SELECT COUNT(*) AS events,COALESCE(MAX(revision),0) AS rev FROM rent_journal')
    .get()
  if (r.events !== r.rev) throw Error('账本版本不连续')
  return {
    ...r,
    members: db
      .prepare('SELECT count(*) AS n FROM rent_members WHERE revoked IS NULL AND nickname IS NOT NULL')
      .get().n,
  }
}
export async function snapshot(db, dir, tag = 'daily') {
  if (!['daily', 'release', 'import', 'manual', 'migration'].includes(tag)) throw Error('未知备份类型')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const end = join(
    dir,
    tag +
      '-' +
      new Date().toISOString().replaceAll(':', '-') +
      '-' +
      randomUUID().slice(0, 8) +
      '.sqlite'
  )
  const tmp = end + '.part'
  try {
    await backup(db, tmp)
    chmodSync(tmp, 0o600)
    const copy = new DatabaseSync(tmp)
    try {
      copy.exec('PRAGMA journal_mode=DELETE')
      integrity(copy)
    } finally {
      copy.close()
    }
    renameSync(tmp, end)
    if (tag === 'daily') {
      const files = readdirSync(dir)
        .filter((f) => /^daily-[\dTZ.-]+-[a-f0-9]{8}\.sqlite$/.test(f))
        .sort()
        .reverse()
      for (const f of files.slice(30)) {
        const path = join(dir, f)
        if (Date.now() - statSync(path).mtimeMs > 30 * 86400000) unlinkSync(path)
      }
    }
    return end
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { openLedger, integrity, snapshot } from './store.mjs'
import {
  checkTables,
  mysqlPool,
  openMySQL,
  readTables,
  tables,
  transaction,
  asSQLite,
} from './mysql.mjs'
import { replay } from './release'

const active = (cfg) => join(cfg.root, 'mysql.active')
const pending = (cfg) => join(cfg.root, 'mysql.pending')
function readId(file) {
  const value = readFileSync(file, 'utf8').trim()
  if (!/^[0-9a-f-]{36}$/.test(value)) throw Error('账本标识文件异常')
  return value
}

export function backend(cfg) {
  if (existsSync(pending(cfg))) throw Error('MySQL 迁移未确认，请停服后重新执行迁移核对')
  return existsSync(active(cfg)) ? 'mysql' : 'sqlite'
}

export async function openDatabase(cfg, create = false) {
  if (backend(cfg) === 'mysql') {
    if (create) throw Error('不能覆盖已接入的 MySQL 账本')
    return openMySQL({ ...cfg, backups: join(cfg.backups, 'mysql') }, readId(active(cfg)))
  }
  const { sql, db } = openLedger(cfg.file, { create })
  return Object.assign(db, {
    stats: () => integrity(sql),
    backup: (tag) => snapshot(sql, cfg.backups, tag),
    importRows(list) {
      sql.exec('BEGIN IMMEDIATE')
      try {
        if (integrity(sql).events) throw Error('目标账本已有数据，拒绝覆盖')
        const put = sql.prepare(tables[0].insert)
        for (const row of list) put.run(row.revision, 'import', row.author, row.recorded, row.change)
        if (integrity(sql).rev !== list.length) throw Error('核对失败')
        sql.exec('COMMIT')
      } catch (e) {
        sql.exec('ROLLBACK')
        throw e
      }
    },
    close: () => sql.close(),
  })
}

export const journal = async (db) =>
  (
    await db
      .prepare('SELECT revision,author,recorded,`change` FROM rent_journal ORDER BY revision')
      .all()
  ).results

export async function audit(db) {
  const basic = await db.stats()
  const book = replay(await journal(db))
  return { ...basic, leases: book.leases.length, receipts: book.receipts.length }
}

// Offline only. SQLite stays intact. All target writes happen in one
// transaction with no DDL (which would implicitly commit on MySQL).
export async function migrateMySQL(cfg, mode) {
  if (!['--dry-run', '--apply'].includes(mode)) throw Error('请选择 --dry-run 或 --apply')
  if (existsSync(active(cfg))) throw Error('已经使用 MySQL，拒绝重复迁移')
  if (!existsSync(cfg.secrets)) throw Error('请先核对房东配置')
  const dryRun = mode === '--dry-run'
  const resume = existsSync(pending(cfg))
  if (resume && dryRun) throw Error('存在待确认的迁移，请先核对上次操作')
  const id = resume ? readId(pending(cfg)) : randomUUID()
  const { sql } = openLedger(cfg.file)
  let pool
  try {
    pool = mysqlPool(cfg.root)
    await checkTables(pool)
    sql.exec(dryRun ? 'BEGIN' : 'BEGIN IMMEDIATE')
    const stats = integrity(sql)
    const source = {}
    for (const t of tables) {
      const query = sql.prepare(t.select)
      query.setReturnArrays(true)
      source[t.name] = query.all()
    }
    const book = replay(sql.prepare(tables[0].select).all())
    if (!dryRun) {
      const safe = asSQLite(source)
      try {
        await snapshot(safe, cfg.backups, 'migration')
      } finally {
        safe.close()
      }
    }
    await transaction(
      pool,
      async (c) => {
        const [meta] = await c.execute('SELECT id,schema_version,book_id FROM rent_meta FOR UPDATE')
        // After an interrupted COMMIT only accept the same id AND identical rows.
        if (meta.length) {
          if (
            !resume ||
            meta.length !== 1 ||
            meta[0].id !== 1 ||
            meta[0].book_id !== id ||
            meta[0].schema_version !== 1
          )
            throw Error('目标已初始化，拒绝覆盖')
        } else {
          await c.execute('INSERT INTO rent_meta(id,schema_version,book_id) VALUES(1,1,?)', [id])
          for (const t of tables) {
            const [rows] = await c.execute('SELECT 1 FROM ' + t.name + ' LIMIT 1 FOR UPDATE')
            if (rows.length) throw Error('目标表非空，拒绝覆盖')
            for (const row of source[t.name]) await c.execute(t.insert, row)
          }
        }
        const saved = await readTables(c)
        if (!isDeepStrictEqual(saved, source)) throw Error('逐行核对失败，已停止迁移')
        const [records] = await c.execute(tables[0].select)
        if (!isDeepStrictEqual(replay(records), book)) throw Error('账本重放核对失败')
        if (!dryRun && !resume)
          writeFileSync(pending(cfg), id + '\n', { mode: 0o600, flag: 'wx', flush: true })
      },
      dryRun
    )
    if (!dryRun) renameSync(pending(cfg), active(cfg))
    return { dryRun, ...stats, leases: book.leases.length, receipts: book.receipts.length }
  } finally {
    try {
      if (sql.isTransaction) sql.exec('ROLLBACK')
    } finally {
      sql.close()
      await pool?.end()
    }
  }
}

import { createPool } from 'mysql2/promise'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { schema } from './schema.mjs'
import { integrity, snapshot } from './store.mjs'
import { replay } from './release'

// Both the systemd units and the isolated release script use RENT_DATA.
// Read the same restricted file even when the deploy script clears the environment.
export function mysqlPool(root) {
  const file = join(root, 'mysql.env')
  if (statSync(file).mode & 0o077) throw Error('mysql.env 权限应为 0600')
  const env = parseEnv(readFileSync(file, 'utf8'))
  const { MYSQL_HOST: host, MYSQL_USER: user, MYSQL_PASSWORD: password, MYSQL_DATABASE: database } = env
  const port = Number(env.MYSQL_PORT || 3306)
  if (
    !/^[a-z0-9][a-z0-9.-]*$/i.test(host || '') ||
    !user ||
    !password ||
    !database ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw Error('mysql.env 配置不完整或端口无效')
  const tls = env.MYSQL_TLS || 'verify'
  if (!['verify', 'private'].includes(tls) || (tls === 'private' && env.MYSQL_CA))
    throw Error('请检查 MYSQL_TLS 和 MYSQL_CA')
  if (tls === 'private' && !env.MYSQL_SERVER_PUBLIC_KEY)
    throw Error('请启用 TLS 或提供经核实的 MySQL 服务器公钥文件')
  const ssl =
    tls === 'verify'
      ? {
          ...(env.MYSQL_CA ? { ca: readFileSync(env.MYSQL_CA) } : {}),
          rejectUnauthorized: true,
          verifyIdentity: true,
          minVersion: 'TLSv1.2',
        }
      : undefined
  return createPool({
    host,
    port,
    database,
    user,
    password,
    ssl,
    ...(tls === 'private' ? { serverPublicKey: readFileSync(env.MYSQL_SERVER_PUBLIC_KEY) } : {}),
    charset: 'utf8mb4',
    supportBigNumbers: true,
    multipleStatements: false,
    connectionLimit: 5,
    queueLimit: 30,
    connectTimeout: 8000,
    enableKeepAlive: true,
  })
}

export async function transaction(pool, fn, dryRun = false) {
  const c = await pool.getConnection()
  try {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
    await c.beginTransaction()
    const result = await fn(c)
    if (dryRun) await c.rollback()
    else await c.commit()
    return result
  } catch (error) {
    try {
      await c.rollback()
    } catch {
      c.destroy()
    }
    throw error
  } finally {
    c.release()
  }
}

// Explicit, stable projections make migration and MySQL -> SQLite backups
// independent of column order. No user input is used as an identifier.
export const tables = [
  ['rent_journal', 'revision,account,author,recorded,`change`', 'revision'],
  ['rent_members', 'id,label,nickname,invited,invite_hash,expires,revoked', 'id'],
  ['rent_devices', 'digest,member_id,expires', 'digest'],
  ['owner_sessions', 'digest,expires', 'digest'],
].map(([name, columns, key]) => ({
  name,
  select: 'SELECT ' + columns + ' FROM ' + name + ' ORDER BY ' + key,
  insert:
    'INSERT INTO ' +
    name +
    ' (' +
    columns +
    ') VALUES (' +
    columns
      .split(',')
      .map(() => '?')
      .join(',') +
    ')',
}))

export async function checkTables(pool) {
  const [rows] = await pool.execute(
    'SELECT TABLE_NAME AS n, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()'
  )
  for (const name of ['rent_meta', ...tables.map((t) => t.name)]) {
    if (!rows.some((r) => r.n === name && r.engine === 'InnoDB'))
      throw Error('需要空库中的 InnoDB 表，请先核对 ops/mysql-schema.sql')
  }
}
async function verifyBook(c, bookId, lock = false) {
  const [[row]] = await c.execute(
    'SELECT book_id, schema_version FROM rent_meta WHERE id=1' + (lock ? ' FOR UPDATE' : '')
  )
  if (!row || row.book_id !== bookId || row.schema_version !== 1)
    throw Error('MySQL 账本标识或版本不匹配，拒绝访问')
}

export async function readTables(c) {
  const data = {}
  for (const t of tables) {
    const [rows] = await c.execute({ sql: t.select, rowsAsArray: true })
    data[t.name] = rows
  }
  return data
}

export function asSQLite(data) {
  const sql = new DatabaseSync(':memory:')
  try {
    sql.exec('PRAGMA foreign_keys=ON; BEGIN;' + schema + 'PRAGMA user_version=1')
    for (const t of tables) {
      const stmt = sql.prepare(t.insert)
      for (const row of data[t.name]) stmt.run(...row)
    }
    sql.exec('COMMIT')
    integrity(sql)
    replay(sql.prepare(tables[0].select).all())
    return sql
  } catch (e) {
    sql.close()
    throw e
  }
}

export async function openMySQL(cfg, bookId) {
  const pool = mysqlPool(cfg.root)
  try {
    await checkTables(pool)
    await verifyBook(pool, bookId)
  } catch (error) {
    await pool.end()
    throw error
  }
  // Serialize mutations of this one household ledger, including invite
  // redemption, cancellation and importing. Reads use the unlocked pool.
  const write = (fn) =>
    transaction(pool, async (c) => {
      await verifyBook(c, bookId, true)
      return fn(c)
    })
  const db = {
    prepare(query) {
      let params = []
      async function execute(c) {
        const [result] = await c.execute(query, params)
        return { meta: { changes: result.affectedRows } }
      }
      return {
        bind(...args) {
          params = args
          return this
        },
        async first() {
          const [[row]] = await pool.execute(query, params)
          return row ?? null
        },
        async all() {
          const [results] = await pool.execute(query, params)
          return { results }
        },
        run() {
          return write(execute)
        },
        execute,
      }
    },
    batch(list) {
      return write(async (c) => {
        const results = []
        for (const stmt of list) results.push(await stmt.execute(c))
        return results
      })
    },
    async stats() {
      const [[row]] = await pool.execute(
        'SELECT COUNT(*) AS events,CAST(COALESCE(MAX(revision),0) AS UNSIGNED) AS rev,' +
          '(SELECT COUNT(*) FROM rent_members WHERE revoked IS NULL AND nickname IS NOT NULL) AS members FROM rent_journal'
      )
      if (row.events !== row.rev) throw Error('账本版本不连续')
      return row
    },
    async backup(tag) {
      // Read a single consistent InnoDB snapshot before doing local file I/O.
      const data = await transaction(pool, async (c) => {
        await verifyBook(c, bookId)
        return readTables(c)
      })
      const copy = asSQLite(data)
      try {
        return await snapshot(copy, cfg.backups, tag)
      } finally {
        copy.close()
      }
    },
    importRows(list) {
      return write(async (c) => {
        const [rows] = await c.execute('SELECT revision FROM rent_journal LIMIT 1')
        if (rows.length) throw Error('仅允许导入空账本')
        for (const row of list)
          await c.execute(tables[0].insert, [
            row.revision,
            'import',
            row.author,
            row.recorded,
            row.change,
          ])
        const [saved] = await c.execute(tables[0].select)
        if (replay(saved).revision !== list.length) throw Error('核对失败')
      })
    },
    close: () => pool.end(),
  }
  return db
}

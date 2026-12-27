import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'

export const fingerprint = (sql) => createHash('sha256').update(sql).digest('hex')
export function sqlCode(error) {
  return /^ER_[A-Z0-9_]{1,64}$/.test(error?.code) ||
    /^E(CONNRESET|CONNREFUSED|TIMEDOUT|PIPE)$/.test(error?.code)
    ? error.code
    : 'SQL_ERROR'
}

// Only emit identifiers derived from the SQL template. No parameters, rows,
// connection settings, exception messages or raw queries enter the log.
export function statementInfo(sql) {
  const clean = sql.replace(/^(?:\s*--[^\n]*\n)*\s*/, '')
  const verb =
    /^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|SHOW|SET|START|COMMIT|ROLLBACK|REPLACE|WITH|DROP|TRUNCATE|EXPLAIN)\b/i.exec(
      clean
    )
  return { operation: verb?.[1].toUpperCase() ?? 'OTHER', sqlHash: fingerprint(clean.trim()) }
}

const tx = new Map([
  ['beginTransaction', 'START TRANSACTION'],
  ['commit', 'COMMIT'],
  ['rollback', 'ROLLBACK'],
])
export function auditedPool(
  pool,
  source = 'application',
  emit = (event) => console.error(JSON.stringify(event))
) {
  function wrap(target) {
    const session = randomUUID()
    return new Proxy(target, {
      get(obj, key) {
        const fn = obj[key]
        if (typeof fn !== 'function') return fn
        if (key === 'getConnection') return async () => wrap(await obj.getConnection())
        if (key !== 'execute' && key !== 'query' && !tx.has(key)) return fn.bind(obj)
        return async (...args) => {
          const template = tx.get(key) ?? (typeof args[0] === 'string' ? args[0] : (args[0]?.sql ?? ''))
          const meta = {
            event: 'mysql.statement',
            source,
            session,
            at: new Date().toISOString(),
            ...statementInfo(template),
          }
          const start = performance.now()
          let failure
          try {
            return await fn.apply(obj, args)
          } catch (error) {
            failure = sqlCode(error)
            throw error
          } finally {
            // A log sink failure cannot change an already committed result.
            try {
              emit({ ...meta, ms: Math.round(performance.now() - start), ok: !failure, error: failure })
            } catch {
              process.emitWarning('MySQL audit sink unavailable')
            }
          }
        }
      },
    })
  }
  return wrap(pool)
}

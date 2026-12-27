import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { fingerprint } from '../src/server/mysql-audit.mjs'

export const root = fileURLToPath(new URL('.', import.meta.url))
export const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
export class MigrationError extends Error {}
export function requireState(ok, message) {
  if (!ok) throw new MigrationError(message)
}

export function catalog(directory = join(root, 'migrations')) {
  const entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name, 'en')
  )
  requireState(entries.length > 0, '缺少建表脚本')
  return entries.map(({ name }, i) => {
    const version = i + 1
    requireState(
      entries[i].isFile() &&
        /^V\d{3}__[a-z][a-z0-9_]{0,99}\.sql$/.test(name) &&
        Number(name.slice(1, 4)) === version,
      '版本号必须从 V001 起连续且不重复，文件名形如 V002__add_index.sql'
    )
    const script = read(join(directory, name))
    const checksum = fingerprint(script)
    if (version === 1) {
      requireState(
        name === 'V001__init.sql' &&
          checksum === '36ac31812bb58e40871606e1e18fca91f97c19c443e5b8b7d446723e329396ee' &&
          script === read(join(root, '../ops/mysql-schema.sql')),
        'V001 与已验收的五表 SQL 不一致，历史脚本不可修改'
      )
      // Only split the pinned V001. Later versions use a single server statement,
      // so semicolons in strings are preserved. mysql2 disables multi-statements.
      return {
        version,
        name,
        checksum,
        statements: script
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean),
      }
    }
    const statement = script.replace(/^(?:\s*--[^\n]*\n)*\s*/, '').trim()
    requireState(
      /^(?:CREATE\s+(?:TABLE|(?:UNIQUE\s+)?INDEX)|ALTER\s+TABLE|INSERT\s+INTO|UPDATE)\b/i.test(
        statement
      ) &&
        !/\b(?:DROP|TRUNCATE|DELETE|GRANT|REVOKE|RENAME|PASSWORD|schema_migrations)\b|\/\*!/i.test(
          statement
        ),
      '迁移只接收经审查的单条建表、建索引、改表或补数 SQL，高风险操作须单独审批'
    )
    return { version, name, checksum, statements: [statement] }
  })
}

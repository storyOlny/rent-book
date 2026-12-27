import { readFileSync, lstatSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { createMysqlPool } from '../src/server/mysql-connection.mjs'
import { sqlCode } from '../src/server/mysql-audit.mjs'
import { catalog, MigrationError, requireState } from './catalog.mjs'
import { migrate } from './migrate.mjs'

async function main([mode, target, ...other]) {
  const files = catalog()
  if (mode === 'check' && !target)
    return files.map(({ name, checksum, statements }) => ({ name, checksum, count: statements.length }))
  requireState(
    ['status', 'history', 'baseline', 'apply'].includes(mode) &&
      /^[a-zA-Z0-9_]{1,64}$/.test(target ?? '') &&
      other.length === 0,
    '命令后请明确指定唯一目标库名，例如 npm run db:status -- rent_book_test'
  )
  const path = process.env.RENT_MIGRATION_CONFIG
  requireState(path, '需显式设置 RENT_MIGRATION_CONFIG，不能使用网页或发布账号凭据')
  const stat = lstatSync(path)
  requireState(
    stat.isFile() && (process.platform === 'win32' || !(stat.mode & 0o077)),
    '配置必须是私有文件，Linux 权限为 0600'
  )
  const cfg = parseEnv(readFileSync(path, 'utf8'))
  requireState(
    target === cfg.MYSQL_DATABASE &&
      !/^(mysql|sys|information_schema|performance_schema)$/i.test(target),
    '目标库名与配置不一致，或选择了系统库'
  )
  requireState((cfg.MYSQL_TLS || 'verify') === 'verify', '必须校验证书和主机名')
  const pool = createMysqlPool(cfg, 'migration')
  try {
    const c = await pool.getConnection()
    try {
      return await migrate(c, mode, target, files)
    } finally {
      c.release()
    }
  } finally {
    await pool.end()
  }
}
try {
  console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2))
} catch (e) {
  console.error(
    e instanceof MigrationError
      ? e.message
      : '检查未通过，请核对配置、权限和目标库。错误代码 ' + sqlCode(e)
  )
  process.exitCode = 1
}

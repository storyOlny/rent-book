import { auditedPool } from './mysql-audit.mjs'
import { createPool } from 'mysql2/promise'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { isIP } from 'node:net'

export class MysqlConfigError extends Error {}

// Both the systemd units and the isolated release script use RENT_DATA.
// Read the same restricted file even when the deploy script clears the environment.
export function mysqlPool(root) {
  const file = join(root, 'mysql.env')
  if (statSync(file).mode & 0o077) throw new MysqlConfigError('mysql.env 权限应为 0600')
  return createMysqlPool(parseEnv(readFileSync(file, 'utf8')))
}

export function createMysqlPool(env, source = 'application') {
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
    throw new MysqlConfigError('配置不完整或端口无效。请填写连接主机名、端口、库名、账号和密码。')
  const tls = env.MYSQL_TLS || 'verify'
  if (!['verify', 'private'].includes(tls) || (tls === 'private' && env.MYSQL_CA))
    throw new MysqlConfigError('请检查 MYSQL_TLS 和 MYSQL_CA')
  if (tls === 'private' && !env.MYSQL_SERVER_PUBLIC_KEY)
    throw new MysqlConfigError('请启用 TLS 或提供经核实的 MySQL 服务器公钥文件')
  // mysql2 checks the certificate hostname for DNS names only.
  if (tls === 'verify' && isIP(host))
    throw new MysqlConfigError('请使用与证书匹配的 RDS 连接地址，勿填 IP')
  const ssl =
    tls === 'verify'
      ? {
          ...(env.MYSQL_CA ? { ca: readFileSync(env.MYSQL_CA) } : {}),
          rejectUnauthorized: true,
          verifyIdentity: true,
          minVersion: 'TLSv1.2',
        }
      : undefined
  const pool = createPool({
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
  return auditedPool(pool, source)
}

const required = ['rent_meta', 'rent_journal', 'rent_members', 'rent_devices', 'owner_sessions']

export async function tableStatus(db) {
  const [rows] = await db.execute(
    'SELECT TABLE_NAME AS n, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?,?,?,?,?)',
    required
  )
  const found = required.filter((name) =>
    rows.some((r) => r.n === name && r.engine === 'InnoDB')
  ).length
  return { found, total: required.length }
}

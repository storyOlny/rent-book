import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { resolve } from 'node:path'
import { createMysqlPool, mysqlPool, MysqlConfigError, tableStatus } from './mysql-connection.mjs'

async function promptPool() {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new MysqlConfigError('请在交互式终端运行，勿通过管道或命令行传入密码。')
  console.log('收租手记 · MySQL 只读连接检查')
  console.log('请核对 RDS 地址。仅连接该数据库，不保存密码，不读取租客或收款记录。')
  let hidden = false
  const output = new Writable({
    write(chunk, encoding, done) {
      if (hidden) done()
      else process.stdout.write(chunk, encoding, done)
    },
  })
  const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  const cancel = new AbortController()
  rl.once('SIGINT', () => cancel.abort())
  rl.once('close', () => cancel.abort())
  const ask = (q) => rl.question(q, { signal: cancel.signal })
  try {
    const MYSQL_HOST = (await ask('RDS 连接地址（不含端口）> ')).trim()
    const MYSQL_PORT = (await ask('端口 [3306] > ')).trim()
    const MYSQL_DATABASE = (await ask('数据库名 [rent_book] > ')).trim() || 'rent_book'
    const MYSQL_USER = (await ask('数据库账号 [rent_user] > ')).trim() || 'rent_user'
    const path = (await ask('CA 证书路径（留空使用默认信任库）> ')).trim()
    const MYSQL_CA = path.replace(/^(["'])(.*)\1$/, '$2')
    hidden = true
    process.stdout.write('数据库密码（输入时不显示）> ')
    const MYSQL_PASSWORD = await ask('')
    return createMysqlPool({
      MYSQL_HOST,
      MYSQL_PORT,
      MYSQL_DATABASE,
      MYSQL_USER,
      MYSQL_PASSWORD,
      MYSQL_CA,
    })
  } finally {
    rl.close()
    process.stdout.write('\n\n──── 检查结果 ────\n')
  }
}

// Print only predefined hints. Driver error messages can contain host, user and SQL.
function hint(error) {
  if (error instanceof MysqlConfigError) return error.message
  switch (error.code) {
    case 'ABORT_ERR':
      return '已取消。'
    case 'ENOENT':
    case 'EACCES':
    case 'EISDIR':
    case 'EPERM':
      return '找不到配置或证书文件，或当前用户无权读取。请检查文件路径和权限。'
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return '域名解析失败。请核对 RDS 连接地址，在本地电脑上使用外网连接地址。'
    case 'ER_ACCESS_DENIED_ERROR':
    case 'ER_ACCESS_DENIED_NO_PASSWORD_ERROR':
      return '登录被拒绝。请核对数据库账号、密码和允许登录的来源。'
    case 'ER_BAD_DB_ERROR':
    case 'ER_DBACCESS_DENIED_ERROR':
      return '目标库不存在或账号无权访问。请核对数据库名和授权。'
    case 'HANDSHAKE_NO_SSL_SUPPORT':
      return '当前连接地址不支持 TLS。请在 RDS 的 SSL 设置中核对已启用的地址。'
    case 'HANDSHAKE_SSL_ERROR':
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
    case 'CERT_HAS_EXPIRED':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      return 'TLS 校验失败。请核对 RDS 连接地址、SSL 配置和对应的 CA 证书。'
    case 'ECONNREFUSED':
    case 'ER_HOST_NOT_PRIVILEGED':
    case 'ENETUNREACH':
    case 'EHOSTUNREACH':
    case 'ECONNRESET':
    case 'ETIMEDOUT':
    case 'PROTOCOL_CONNECTION_LOST':
      return '网络连接未成功。请核对地址、端口和当前机器的来源 IP 白名单。'
    default:
      return '请核对 RDS 连接参数、TLS 和数据库权限。'
  }
}

async function inspect(pool) {
  const c = await pool.getConnection()
  try {
    const [[row]] = await c.query(
      'SELECT 1 AS ok, VERSION() AS ver, DATABASE() IS NOT NULL AS selected'
    )
    if (row?.ok !== 1 || row.selected !== 1) throw new MysqlConfigError('请确认已选中目标数据库。')
    const version = row.ver.match(/^\d+\.\d+\.\d+/)?.[0] || '版本未知'
    const [[tls]] = await c.query("SHOW SESSION STATUS LIKE 'Ssl_version'")
    const protocol = /^TLSv1\.[23]$/.test(tls?.Value) ? tls.Value : ''
    if (!protocol && c.config.ssl)
      throw new MysqlConfigError('无法确认会话 TLS 版本。请核对 RDS 的 SSL 设置。')
    const { found, total } = await tableStatus(c)
    return [
      '连接成功 · MySQL ' + version + ' · SELECT 1 通过 · ' + (protocol || '未使用 TLS'),
      '可见的收租手记 InnoDB 表 ' +
        found +
        '/' +
        total +
        (found === total ? '。' : '。可能尚未建表、缺少权限或存储引擎不符。'),
      '仅检查连接和表信息。未验证写权限，未迁移或切换账本。',
    ]
  } finally {
    c.release()
  }
}

// CLI only. Bound the entire handshake and check, including a stalled TLS negotiation.
export async function runCheck(args, mode = '--config') {
  let timer, pool
  try {
    if (args.length > 1 || !['--config', '--prompt'].includes(args[0] ?? mode))
      throw new MysqlConfigError('仅支持 --prompt 或 --config。请勿在命令行传入密码。')
    pool =
      (args[0] ?? mode) === '--prompt'
        ? await promptPool()
        : mysqlPool(resolve(process.env.RENT_DATA || '/var/lib/rent-book'))
    timer = setTimeout(() => {
      console.error('检查超时。请核对地址、端口、连接来源白名单和 SSL 设置。')
      process.exit(1)
    }, 15000).unref()
    const result = await inspect(pool)
    console.log(result.join('\n'))
  } catch (error) {
    console.error('检查未完成 · ' + hint(error))
    process.exitCode = 1
  } finally {
    if (pool) await pool.end().catch(() => {})
    clearTimeout(timer)
  }
}

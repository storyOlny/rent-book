import { join } from 'node:path'
import { read, root, catalog, MigrationError, requireState } from './catalog.mjs'
import { fingerprint, statementInfo, sqlCode } from '../src/server/mysql-audit.mjs'

const history = 'schema_migrations'
const v1 = JSON.parse(read(join(root, 'v001.structure.json')))
const historySql = read(join(root, 'history.sql'))
const normalize = (s = '') => s.replace(/\s+/g, ' ').trim()

async function compareV1(c, names) {
  requireState(names.length === Object.keys(v1).length, '已有表数量不同，不能登记 V001')
  for (const [name, expected] of Object.entries(v1)) {
    requireState(names.includes(name), '缺少 V001 的预期表 ' + name)
    // Only identifiers from the checked-in snapshot, never supplied by the caller.
    const [[actual]] = await c.query('SHOW CREATE TABLE `' + name + '`')
    requireState(
      normalize(actual['Create Table']) === normalize(expected),
      '表结构与 V001 不符，停止于 ' + name
    )
  }
}

async function applyOne(c, file, baseline) {
  const { version, name, checksum, statements } = file
  const steps = statements.map((sql, i) => ({
    ordinal: i + 1,
    ...statementInfo(sql),
    state: baseline ? 'verified' : 'pending',
  }))
  const store = () => JSON.stringify(steps)
  // MySQL DDL implicitly commits. Persist intent before the first statement,
  // and fail closed if a crash leaves the result of any step unknown.
  await c.execute(
    'INSERT INTO schema_migrations(version,filename,checksum,action,state,executed_by,started_at,steps) ' +
      "VALUES (?,?,?,?,'running',CURRENT_USER(),UTC_TIMESTAMP(6),?)",
    [version, name, checksum, baseline ? 'baseline' : 'apply', store()]
  )
  const saveStep = async () => {
    const [r] = await c.execute(
      "UPDATE schema_migrations SET steps=? WHERE version=? AND state='running'",
      [store(), version]
    )
    requireState(r.affectedRows === 1, '执行记录无法更新，请核对实际结构')
  }
  let step
  try {
    if (!baseline) {
      for (const [i, sql] of statements.entries()) {
        step = steps[i]
        step.state = 'running'
        step.startedAt = new Date().toISOString()
        await saveStep()
        await c.query(sql)
        step.state = 'applied'
        step.finishedAt = new Date().toISOString()
        await saveStep()
      }
      if (version === 1)
        await compareV1(
          c,
          (await tableNames(c)).filter((s) => s !== history)
        )
    }
    const [r] = await c.execute(
      "UPDATE schema_migrations SET state=?,finished_at=UTC_TIMESTAMP(6) WHERE version=? AND state='running'",
      [baseline ? 'baselined' : 'applied', version]
    )
    requireState(r.affectedRows === 1, '执行结果待核对')
  } catch (err) {
    // Connection loss can mean the server committed a statement without returning its result.
    const code = err instanceof MigrationError ? 'STRUCTURE_MISMATCH' : sqlCode(err)
    if (step?.state === 'running') {
      step.state = code.startsWith('ER_') ? 'failed' : 'unknown'
      step.finishedAt = new Date().toISOString()
      step.error = code
    }
    await c
      .execute(
        "UPDATE schema_migrations SET state='failed',finished_at=UTC_TIMESTAMP(6),steps=?,error_code=? WHERE version=? AND state='running'",
        [store(), code, version]
      )
      .catch(() => {})
    throw new MigrationError(name + ' 未完成，核对 db:history 与实际结构后再操作。错误代码 ' + code)
  }
}

async function tableNames(c) {
  const [tables] = await c.query(
    'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME'
  )
  return tables.map((t) => t.name)
}
async function rows(c) {
  return (
    await c.query(
      'SELECT version,filename,checksum,action,state,executed_by,' +
        "DATE_FORMAT(started_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS started_at," +
        "DATE_FORMAT(finished_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS finished_at,steps,error_code " +
        'FROM schema_migrations ORDER BY version'
    )
  )[0]
}

export async function migrate(c, mode, target, files = catalog()) {
  requireState(
    ['status', 'apply', 'baseline', 'history'].includes(mode),
    '请选择 status、apply、baseline 或 history'
  )
  const [[info]] = await c.query('SELECT DATABASE() AS db, VERSION() AS ver, @@autocommit AS ac')
  const [[tls]] = await c.query("SHOW SESSION STATUS LIKE 'Ssl_version'")
  requireState(
    info.db === target && /^8\.4\./.test(info.ver) && info.ac === 1 && /^TLSv1\.[23]$/.test(tls?.Value),
    '请核对数据库名称、MySQL 8.4、自动提交和 TLS 会话'
  )
  const write = mode === 'apply' || mode === 'baseline'
  const lock = 'rent-schema-' + fingerprint(target).slice(0, 48)
  if (write) {
    const [[r]] = await c.execute('SELECT GET_LOCK(?, 0) AS locked', [lock])
    requireState(r.locked === 1, '同库已有迁移任务，请稍后核对状态')
  }
  try {
    const all = await tableNames(c)
    const exists = all.includes(history)
    const names = all.filter((n) => n !== history)
    if (exists) {
      const [[marker]] = await c.query(
        "SELECT TABLE_COMMENT AS marker FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='schema_migrations'"
      )
      requireState(marker?.marker === 'rent-book migration history v1', '同名历史表不属于本项目')
    }
    const done = exists ? await rows(c) : []
    if (mode === 'history') return { database: target, history: done }
    for (const [i, item] of done.entries()) {
      const f = files[i]
      requireState(
        f && item.version === f.version && item.checksum === f.checksum && item.filename === f.name,
        '已执行的 SQL 版本、文件名或内容已变化，请恢复历史文件'
      )
      requireState(
        ['applied', 'baselined'].includes(item.state),
        '发现失败或中断记录，请先查 db:history，禁止自动重试'
      )
    }
    if (done.length === 1 || (!done.length && names.length)) await compareV1(c, names)
    const needsBaseline = !done.length && names.length > 0
    const pending = files.slice(done.length)
    if (mode === 'status')
      return {
        database: target,
        recorded: done.length,
        needsBaseline,
        pending: pending.filter((f) => !needsBaseline || f.version !== 1).map((f) => f.name),
      }
    if (mode === 'baseline') requireState(needsBaseline, '仅允许登记已匹配且未登记的 V001')
    else requireState(!needsBaseline, '检测到已有五张表，请先运行 db:baseline，仅核对与登记')
    if (!exists) await c.query(historySql)
    const todo = mode === 'baseline' ? [files[0]] : pending
    for (const f of todo) await applyOne(c, f, mode === 'baseline')
    return {
      database: target,
      action: mode,
      recorded: done.length + todo.length,
      changed: todo.map((f) => f.name),
    }
  } finally {
    if (write) await c.execute('SELECT RELEASE_LOCK(?)', [lock]).catch(() => c.destroy())
  }
}

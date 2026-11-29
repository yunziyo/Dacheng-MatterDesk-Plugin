/**
 * Host half of the case workbench prototype.
 *
 * It owns the workbench store and exposes it two ways: an HTTP API for the
 * plugin's own pages, and (see tools.js) agent tools. Both call the same
 * store operations.
 */
import { createStore, WorkbenchError } from './store.js'
import { registerTools } from './tools.js'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'case-workbench'
export const inject = ['webServer', 'connection', 'tools']

const API_PATH = '/case-workbench/api'
const MAX_BODY_BYTES = 28 * 1024 * 1024

const sendJson = (res, status, body) => {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

const readJsonBody = req =>
  new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new WorkbenchError('请求内容过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new WorkbenchError('请求内容不是合法的 JSON'))
      }
    })
    req.on('error', reject)
  })

/**
 * Answer one API request. Every request must pass the Host's own Host/Origin
 * checks and browser authentication before it reaches the store.
 */
async function handle(ctx, store, req, res) {
  const rejection = ctx.connection.requestRejection(req)
  if (rejection !== undefined) {
    sendJson(res, rejection, { ok: false, error: '未通过 Harness 的访问校验' })
    return
  }
  const url = new URL(req.url ?? '/', 'http://workbench.invalid')
  const route = url.pathname.slice(API_PATH.length)

  if (route === '/state' && req.method === 'GET') {
    const known = Number(url.searchParams.get('rev'))
    if (known === store.revision()) {
      sendJson(res, 200, { ok: true, rev: known, unchanged: true })
      return
    }
    sendJson(res, 200, { ok: true, ...store.snapshot() })
    return
  }

  if (route === '/backup' && req.method === 'GET') {
    try { sendJson(res, 200, { ok: true, backup: store.backup() }) }
    catch (error) { sendJson(res, 200, { ok: false, error: error.message || '无法导出备份' }) }
    return
  }

  if (route === '/folder' && req.method === 'POST') {
    try {
      const directory = store.folderFor(await readJsonBody(req))
      await promisify(execFile)('/usr/bin/open', [directory], { timeout: 6000 })
      sendJson(res, 200, { ok: true })
    } catch (error) { sendJson(res, 200, { ok: false, error: error.message }) }
    return
  }

  if (route === '/op' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const op = String(body.op ?? '')
      const result = op === 'undo' ? store.undo() : op === 'redo' ? store.redo() : store.run(op, body.args ?? {}, 'user', typeof body.requestId === 'string' ? body.requestId.slice(0,80) : '')
      // Bulk callers (folder intake) poll for state instead of receiving the
      // whole snapshot on every file; the browser refreshes on the next poll.
      sendJson(res, 200, body.lite ? { ok: true, result } : { ok: true, result, ...store.snapshot() })
    } catch (error) {
      if (error instanceof WorkbenchError) {
        sendJson(res, 200, { ok: false, error: error.message, ...store.snapshot() })
        return
      }
      ctx.logger?.('case-workbench')?.warn?.(error)
      sendJson(res, 500, { ok: false, error: '工作台内部错误，请查看 Harness 日志' })
    }
    return
  }

  if (route === '/restore' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const result = store.run('restoreBackup', { backup: body.backup }, 'user')
      sendJson(res, 200, { ok: true, result, ...store.snapshot() })
    } catch (error) {
      if (error instanceof WorkbenchError) {
        sendJson(res, 200, { ok: false, error: error.message, ...store.snapshot() })
        return
      }
      ctx.logger?.('case-workbench')?.warn?.(error)
      sendJson(res, 500, { ok: false, error: '恢复备份失败，请查看 Harness 日志' })
    }
    return
  }

  sendJson(res, 404, { ok: false, error: '没有这个接口' })
}

/**
 * Mount the workbench store and its HTTP API.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context with the web server and connection services.
 */
export function apply(ctx) {
  const runRoot = fileURLToPath(new URL('../.run/', import.meta.url))
  // Records each time the Host half loads, so a reload (or the next restart)
  // can be told apart from a stale bundle.
  try { appendFileSync(new URL('../.run/host-loaded.log', import.meta.url), `${new Date().toISOString()} pid=${process.pid}\n`) } catch {}
  const sampleRoot = join(runRoot, 'cases')
  const store = createStore({ persistPath: join(runRoot, 'workbench-state.json'), fileRoot: join(runRoot, 'files') })
  for (const item of store.snapshot().state.cases) {
    item.demoWorkspacePath ||= join(sampleRoot, item.id)
    mkdirSync(item.demoWorkspacePath, { recursive: true })
  }
  const summarizeMissedDay = () => {
    try {
      if (process.platform === 'darwin') store.deliverReminders(row => {
        const script = 'on run argv\n display notification (item 1 of argv) with title "案件工作台"\nend run'
        execFileSync('/usr/bin/osascript', ['-e', script, row.title + ' · ' + row.date], { timeout: 3000 })
      })
    } catch (error) { ctx.logger?.('case-workbench')?.warn?.(error) }
  }
  summarizeMissedDay()
  const summaryTimer = setInterval(summarizeMissedDay, 60_000)
  const backupRoot = join(runRoot, 'backups')
  const writeAutoBackup = () => {
    try {
      mkdirSync(backupRoot, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      writeFileSync(join(backupRoot, `auto-${stamp}.json`), JSON.stringify({ schemaVersion: 2, exportedAt: new Date().toISOString(), state: store.backup().state }, null, 2), { mode: 0o600 })
      const files = readdirSync(backupRoot).filter(name => name.startsWith('auto-')).sort()
      while (files.length > 14) rmSync(join(backupRoot, files.shift()), { force: true })
    } catch (error) { ctx.logger?.('case-workbench')?.warn?.(error) }
  }
  writeAutoBackup()
  const backupTimer = setInterval(writeAutoBackup, 6 * 60 * 60 * 1000)
  registerTools(ctx, store)
  ctx.effect(() => () => { clearInterval(summaryTimer); clearInterval(backupTimer); store.dispose?.() }, 'case-workbench.store')
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: API_PATH, handler: (req, res) => handle(ctx, store, req, res) }),
    'case-workbench.api',
  )
}

/**
 * Client-side mirror of the Host workbench state.
 *
 * The Host owns the data. This module fetches it, keeps one shared copy for
 * every mounted surface (the full page and the right-sidebar tab), and polls
 * for changes so edits made by agent tools show up without a reload.
 */
import { useSyncExternalStore } from 'react'
import { interpretFileNote } from '../../shared/interpret.js'

const API = '/case-workbench/api'
const POLL_MS = 1500

let snapshot = { rev: 0, state: null, error: null }
const listeners = new Set()
let pollTimer = null
let subscribers = 0
let adapterOverride = null

const publish = next => {
  if (next.rev !== undefined && next.rev < snapshot.rev) return
  snapshot = { ...snapshot, ...next }
  for (const listener of listeners) listener()
}

async function request(path, init) {
  const response = await fetch(`${API}${path}`, { credentials: 'same-origin', ...init })
  let body = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (body === null) throw new Error(`工作台服务没有返回数据（HTTP ${response.status}）`)
  if (!response.ok && !body.error) throw new Error(`工作台服务出错（HTTP ${response.status}）`)
  return body
}

async function refresh() {
  try {
    const body = await request(`/state?rev=${snapshot.rev}`)
    if (!body.ok) publish({ error: body.error ?? '读取工作台数据失败' })
    else if (!body.unchanged) publish({ rev: body.rev, state: body.state, error: null })
    else if (snapshot.error) publish({ error: null })
  } catch (error) {
    publish({ error: error.message })
  }
}

function subscribe(listener) {
  if (adapterOverride) {
    listeners.add(listener)
    const unsubscribe = adapterOverride.subscribe(() => publish(adapterOverride.getSnapshot()))
    publish(adapterOverride.getSnapshot())
    return () => { unsubscribe?.(); listeners.delete(listener) }
  }
  listeners.add(listener)
  subscribers += 1
  if (subscribers === 1) {
    refresh()
    pollTimer = setInterval(() => {
      if (!document.hidden) refresh()
    }, POLL_MS)
  }
  return () => {
    listeners.delete(listener)
    subscribers -= 1
    if (subscribers === 0) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }
}

/**
 * Subscribe a component to the workbench state.
 * @returns {{ rev: number, state: object | null, error: string | null }}
 */
export function useWorkbench() {
  return useSyncExternalStore(subscribe, () => snapshot)
}

/** Install the in-browser preview adapter before mounting the shared React pages. */
export function setWorkbenchAdapter(adapter = null) {
  adapterOverride = adapter
  if (adapter) {
    snapshot = { rev: 0, state: null, error: null }
    publish(adapter.getSnapshot())
  }
  else publish({ rev: 0, state: null, error: null })
}

export function isPreviewMode() { return adapterOverride?.mode === 'preview' }

export function resetPreviewData() {
  if (adapterOverride?.mode === 'preview') adapterOverride.reset?.()
}

/**
 * Run one workbench operation on the Host.
 * @param {string} op - operation name.
 * @param {object} [args] - operation arguments.
 * @returns {Promise<{ ok: true, result: any } | { ok: false, error: string }>} the outcome; expected failures carry a message to show.
 */
export async function runOp(op, args = {}, options = {}) {
  if (adapterOverride) {
    try {
      const outcome = await adapterOverride.runOp(op, args, globalThis.crypto?.randomUUID?.() ?? `request-${Date.now()}-${Math.random()}`)
      if (outcome.state) publish({ rev: outcome.rev, state: outcome.state, error: null })
      return outcome.ok ? { ok: true, result: outcome.result } : { ok: false, error: outcome.error ?? '操作失败' }
    } catch (error) { return { ok: false, error: error.message } }
  }
  try {
    const init = {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op, args, requestId: crypto.randomUUID(), ...(options.lite ? { lite: true } : {}) }),
    }
    let body
    try { body = await request('/op', init) }
    catch { body = await request('/op', init) }
    if (body.state) publish({ rev: body.rev, state: body.state, error: null })
    return body.ok ? { ok: true, result: body.result } : { ok: false, error: body.error ?? '操作失败' }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}

export async function openLocalFolder(reference, notify) {
  if (adapterOverride) { notify('本地文件夹需要在 Harness 中授权后打开', 'error'); return }
  try {
    const result = await request('/folder', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(reference),
    })
    if (!result.ok) notify(result.error, 'error')
  } catch (error) { notify(error.message, 'error') }
}

export async function exportBackup() {
  if (adapterOverride) throw new Error('浏览器预览不提供 Host 备份；请在 Harness 中操作')
  const body = await request('/backup')
  if (!body.ok) throw new Error(body.error ?? '导出备份失败')
  const blob = new Blob([JSON.stringify(body.backup, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `案件工作台备份-${new Date().toISOString().slice(0, 10)}.json`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function restoreBackup(backup) {
  if (adapterOverride) return { ok: false, error: '浏览器预览不提供 Host 备份恢复；请在 Harness 中操作' }
  try {
    const body = await request('/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ backup }),
    })
    if (body.state) publish({ rev: body.rev, state: body.state, error: null })
    return body.ok ? { ok: true, result: body.result } : { ok: false, error: body.error ?? '恢复失败' }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}

const fileDataUrl = file => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onerror = () => reject(new Error(`读取「${file.name}」失败`))
  reader.onload = () => resolve(String(reader.result))
  reader.readAsDataURL(file)
})

export async function uploadFiles(files, caseId = null, note = '', fileOptions = {}) {
  if (adapterOverride) return files.map(file => ({ ok: false, error: `浏览器预览不读取本地文件「${file.name}」；请在 Harness 中操作` }))
  const results = []
  const batchId = globalThis.crypto?.randomUUID?.() ?? `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  for (const attachment of files) {
    const file = attachment.blob || attachment
    const relativePath = attachment.relativePath || file.name || '文件'
    if (file.size > 20 * 1024 * 1024) {
      results.push({ ok: false, error: `「${file.name}」超过 20 MB` })
      continue
    }
    try {
      const parsedFile = fileOptions.targetCaseId
        ? { kind: 'file', caseId: fileOptions.targetCaseId, category: fileOptions.folderImportName ? '项目材料' : '', stage: '', documentType: '' }
        : interpretFileNote(note, { state: fileOptions.state, defaultCaseId: caseId, fileName: relativePath, incoming: true })
      if (parsedFile.kind === 'clarify' && /绑定|关联|归档|放到|放进|归到|整理到/.test(note)) {
        results.push({ ok: false, error: `${parsedFile.question}（可在描述中写明项目名称或案号）` })
        continue
      }
      const dataUrl = await fileDataUrl(file)
      results.push(await runOp('ingestFile', {
        name: file.name,
        relativePath,
        mime: file.type || 'application/octet-stream',
        contentBase64: dataUrl.slice(dataUrl.indexOf(',') + 1),
        caseId: parsedFile.kind === 'file' ? parsedFile.caseId : null,
        batchId,
        ...(fileOptions.folderImportName ? { folderImportName: fileOptions.folderImportName } : {}),
        ...(!attachment.fromDirectory && typeof file.path === 'string' && file.path.startsWith('/') ? { originalPath: file.path } : {}),
        ...(parsedFile.kind === 'file' && parsedFile.stage ? { stage: parsedFile.stage } : {}),
        ...(parsedFile.kind === 'file' && parsedFile.category ? { category: parsedFile.category } : {}),
        ...(parsedFile.kind === 'file' && parsedFile.documentType ? { documentType: parsedFile.documentType } : {}),
      }))
    } catch (error) {
      results.push({ ok: false, error: error.message })
    }
  }
  return results
}

/**
 * Bind a dropped folder to a real directory under the case root.
 * The Host creates the case when the folder name matches no existing one.
 * @param {{folderName: string, caseId?: string|null, rootPath?: string}} options
 */
export async function prepareFolderImport({ folderName, caseId = null, rootPath = '', folderPath = '', kind = '诉讼' }) {
  if (adapterOverride) return { ok: false, error: '浏览器预览不写本地文件夹；请在 Harness 中操作' }
  return runOp('prepareFolderImport', { folderName, caseId, rootPath, folderPath, kind })
}

/**
 * Copy every file of a dropped folder into its bound case directory, one
 * request per file so a large folder stays under the Host body limit.
 * @param {Array<{blob?: File, name?: string, relativePath?: string}>} files
 * @param {{caseId: string, folderName: string, onProgress?: (index: number, total: number, name: string) => void}} options
 * @returns {Promise<Array<{ok: boolean, name: string, path?: string, error?: string}>>}
 */
export async function importFolderFiles(files, { caseId, folderName, onProgress } = {}) {
  if (adapterOverride) return files.map(file => ({ ok: false, name: file.relativePath || file.name || '文件', error: '浏览器预览不写本地文件夹' }))
  const batchId = globalThis.crypto?.randomUUID?.() ?? `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const results = []
  let index = 0
  for (const attachment of files) {
    const file = attachment.blob || attachment
    const relativePath = attachment.relativePath || file.name || '文件'
    index += 1
    onProgress?.(index, files.length, file.name || relativePath)
    if (Number(file.size || 0) > 20 * 1024 * 1024) {
      results.push({ ok: false, name: relativePath, error: '超过 20 MB' })
      continue
    }
    try {
      const dataUrl = await fileDataUrl(file)
      const outcome = await runOp('importFolderFile', {
        caseId,
        folderName,
        batchId,
        name: file.name || relativePath.split('/').at(-1) || '文件',
        relativePath,
        mime: file.type || 'application/octet-stream',
        contentBase64: dataUrl.slice(dataUrl.indexOf(',') + 1),
      }, { lite: true })
      results.push(outcome.ok
        ? { ok: true, name: relativePath, path: outcome.result?.path, documentId: outcome.result?.documentId }
        : { ok: false, name: relativePath, error: outcome.error })
    } catch (error) {
      results.push({ ok: false, name: relativePath, error: error.message })
    }
  }
  await refresh()
  return results
}

/**
 * Register files that already live inside a bound project folder. No copy and
 * no content upload: the Host records each file's real path.
 * @param {Array<{blob?: File, name?: string, relativePath?: string}>} files
 * @param {{caseId: string, onProgress?: (index: number, total: number, name: string) => void}} options
 */
export async function registerFolderFiles(files, { caseId, onProgress } = {}) {
  if (adapterOverride) return files.map(file => ({ ok: false, name: file.relativePath || file.name || '文件', error: '浏览器预览不写本地文件夹' }))
  const batchId = globalThis.crypto?.randomUUID?.() ?? `batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const results = []
  let index = 0
  for (const attachment of files) {
    const file = attachment.blob || attachment
    const relativePath = attachment.relativePath || file.name || '文件'
    index += 1
    onProgress?.(index, files.length, file.name || relativePath)
    try {
      const outcome = await runOp('registerFolderFile', {
        caseId,
        relativePath,
        name: file.name || relativePath.split('/').at(-1) || '文件',
        mime: file.type || 'application/octet-stream',
        size: Number(file.size || 0),
        batchId,
      }, { lite: true })
      results.push(outcome.ok
        ? { ok: true, name: relativePath, path: outcome.result?.path, documentId: outcome.result?.documentId }
        : { ok: false, name: relativePath, error: outcome.error })
    } catch (error) {
      results.push({ ok: false, name: relativePath, error: error.message })
    }
  }
  await refresh()
  return results
}

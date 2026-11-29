/**
 * Durable case-workbench domain service. The Host owns one JSON snapshot and
 * every page/tool calls the operations below. Mutations are committed with an
 * atomic rename and recorded as bounded before/after snapshots for undo/redo.
 */
import {
  closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, realpathSync, rmSync, statSync, unlinkSync,
  readFileSync, renameSync, writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { caseDirectory, insideDirectory, invoiceDirectories, verifiedFolder } from './archive.js'
import { addDays, parseDay, today } from '../shared/dates.js'
import { remindersForDay } from '../shared/derive.js'
import { candidateAppealDeadline } from '../shared/deadlines.js'
import { createSampleState } from './sample-data.js'

export class WorkbenchError extends Error {}

const USER_ONLY = new Set(['confirmPreview', 'dismissPreview', 'setDeadlineStatus', 'restoreBackup', 'resetSample'])
const STAGES = ['仲裁', '一审', '二审', '再审', '执行', '非诉']
const CASE_LIFECYCLE_STATUSES = ['办理中', '已结案', '已归档']
const CASE_LIFECYCLE_MIGRATION_VERSION = 2
const CATEGORIES = ['项目材料', '授权委托材料', '法院文件', '立案材料', '庭前补充材料', '庭前准备材料', '庭后补充材料']
const DEFAULT_SETTINGS = {
  rootPath: '',
  caseFolders: {},
  stageMappings: {},
  categoryMappings: {},
  reminderDays: [5, 1],
  reminderTime: '10:00',
  autoIntake: true,
}
const clone = value => JSON.parse(JSON.stringify(value))
const pad = value => String(value).padStart(2, '0')
const shanghaiParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
  return Object.fromEntries(parts.map(part => [part.type, part.value]))
}
const dayShanghai = () => {
  const p = shanghaiParts()
  return `${p.year}-${p.month}-${p.day}`
}
const stamp = () => {
  const p = shanghaiParts()
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}
const validDay = (value, label = '日期') => {
  try { parseDay(value) } catch (error) { throw new WorkbenchError(`${label}：${error.message}`) }
  return value
}
const optionalDay = (value, label) => value === null || value === undefined || value === '' ? null : validDay(value, label)
const optionalDateTime = (value, label = '时间') => {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new WorkbenchError(`${label}格式应为 YYYY-MM-DDTHH:mm`)
  validDay(value.slice(0, 10), label)
  const [hour, minute] = value.slice(11).split(':').map(Number)
  if (hour > 23 || minute > 59) throw new WorkbenchError(`${label}不是有效时间`)
  return value
}
const normalizeContacts = value => Array.isArray(value) ? value.map(contact => ({
  name: typeof contact?.name === 'string' ? contact.name.trim() : '',
  role: typeof contact?.role === 'string' ? contact.role.trim() : '',
  phones: [...new Set((Array.isArray(contact?.phones) ? contact.phones : (contact?.phone ? [contact.phone] : [])).map(phone => typeof phone === 'string' ? phone.trim() : '').filter(Boolean))],
})).filter(contact => contact.name || contact.role || contact.phones.length) : []
const idOf = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const text = (value, label) => {
  const out = typeof value === 'string' ? value.trim() : ''
  if (!out) throw new WorkbenchError(`${label}不能为空`)
  return out
}
const safeSegment = value => text(value, '目录名称').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\.+$/g, '').slice(0, 100)
const safeRelativeParts = value => String(value || '').replace(/\\/g, '/').split('/').filter(part => part && part !== '.' && part !== '..').map(part => safeSegment(part)).filter(Boolean)

/** Run a local text-extraction binary and return stdout, or '' when unavailable. */
const runTool = (bin, args) => {
  try { return execFileSync(bin, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024 }).toString() }
  catch { return '' }
}

/** Rasterize a PDF and OCR each page with the bundled tesseract (simplified Chinese + English). */
const ocrPdfText = file => {
  const outDir = join(dirname(file), `.ocr-${process.pid}-${Date.now()}`)
  mkdirSync(outDir, { recursive: true })
  try {
    runTool('pdftoppm', ['-png', '-r', '200', file, join(outDir, 'page')])
    return readdirSync(outDir).filter(name => name.endsWith('.png')).sort()
      .map(page => runTool('tesseract', [join(outDir, page), '-', '-l', 'chi_sim+eng'])).join('\n\n')
  } finally { rmSync(outDir, { recursive: true, force: true }) }
}
const looksLikeFolderName = (item, folders) => {
  const folder = folders?.[item?.id] || ''
  if (!folder) return false
  const base = basename(folder)
  return (item.name === base || item.shortName === base) && !item.caseNo && !(item.client || []).length
}
const needsLifecycleMigration = state => state?.caseLifecycleStatusVersion !== CASE_LIFECYCLE_MIGRATION_VERSION
  || (Array.isArray(state?.cases) && state.cases.some(item => !CASE_LIFECYCLE_STATUSES.includes(item.lifecycleStatus)))
  || (Array.isArray(state?.cases) && state.cases.some(item => !item.intakeState && looksLikeFolderName(item, state?.settings?.caseFolders)))
  // Old saved states still carry the removed daily-summary previews.
  || (Array.isArray(state?.previews) && state.previews.some(row => row.kind === 'dailyFeishu'))

function normalizeState(input) {
  const state = input && typeof input === 'object' ? input : createSampleState()
  for (const key of ['cases', 'stages', 'hearings', 'deadlines', 'preservations', 'express', 'tasks', 'events', 'documents', 'worklog', 'previews', 'syncLog']) {
    if (!Array.isArray(state[key])) state[key] = []
  }
  state.prefs = { ...(state.prefs ?? {}), homeVariant: 'A' }
  state.settings = { ...DEFAULT_SETTINGS, ...(state.settings ?? {}) }
  state.sources = Array.isArray(state.sources) ? state.sources : []
  state.cases = state.cases.map(item => ({
    ...item,
    // Keep legacy cases visible in the default active filter. Do not infer
    // lifecycle from a case's current procedure or task state.
    lifecycleStatus: CASE_LIFECYCLE_STATUSES.includes(item.lifecycleStatus) ? item.lifecycleStatus : '办理中',
  }))
  // Projects that were created straight from a folder still carry the folder
  // name: mark them for identification by the agent.
  for (const item of state.cases) {
    if (!item.intakeState && looksLikeFolderName(item, state.settings.caseFolders)) item.intakeState = 'pending'
  }
  state.caseLifecycleStatusVersion = CASE_LIFECYCLE_MIGRATION_VERSION
  state.completions = Array.isArray(state.completions) ? state.completions : state.tasks.filter(task => task.status === '已完成' && task.completedAt).map(task => ({ id: `done-${task.id}`, taskId: task.id, caseId: task.caseId, day: task.completedAt }))
  state.events = [] // the old Outlook entries were fixtures, not connected calendar records
  state.tasks = state.tasks.map(task => {
    const schedule = task.schedule ?? (task.planDate ? { date: task.planDate } : null)
    return {
      ...task,
      level: task.level === 'step' ? 'step' : 'task',
      status: task.status === '已完成' ? '已完成' : (task.status === '已取消' ? '已取消' : task.status || '未完成'),
      schedule: schedule && typeof schedule === 'object' ? schedule : null,
      due: optionalDay(task.due, '截止日期'),
      progress: Array.isArray(task.progress) ? task.progress : [],
      pinned: Boolean(task.pinned),
      waitingOn: task.waitingOn || (task.status === '进行中·待对方反馈' ? (task.counterpart || '对方反馈') : task.status === '在途待接收' ? (task.counterpart || '材料签收') : ''),
    }
  })
  state.worklog = state.worklog.map(entry => {
    // Older folder-binding entries described the file mechanics; rewrite them
    // to the outcome (a case was registered) so the daily digest reads right.
    const text = String(entry.text || '')
    const folder = /^项目文件夹为 .*?，(\d+) 份材料已指向原文件$/.exec(text)
    const backfill = /^补档：从工作台收件区整理 (\d+) 个文件到 .*$/.exec(text)
    const rewritten = folder ? `整理 ${folder[1]} 份材料` : backfill ? `整理 ${backfill[1]} 份材料到本案` : text
    return { ...entry, source: '工作台', ...(rewritten !== text ? { text: rewritten } : {}) }
  })
  state.documents = state.documents.map(doc => ({ extractionStatus: '未识别', archiveStatus: '仅保存在工作台', ...doc, documentType: doc.documentType || doc.type || '', relativePath: doc.relativePath || doc.name || '' }))
  // The daily-summary previews are gone; drop any left in a saved state file.
  state.previews = state.previews.filter(preview => preview.kind !== 'dailyFeishu')
  delete state.storageError
  state.changeLog = []
  return state
}

function withoutViewState(state) {
  const copy = clone(state)
  delete copy.changeLog
  delete copy.canUndo
  delete copy.canRedo
  delete copy.storageError
  return copy
}

function summarize(op, args, result) {
  const task = args.id ? `「${args.title ?? args.text ?? args.id}」` : ''
  const map = {
    addTask: `新建任务「${args.title}」`, createCase: `新建项目「${args.name}」`, addHearing: `登记开庭日期「${args.date}」`, editTask: `修改任务${task}`, editCase: '修改案件资料', assignDocumentsToCase: `把 ${Array.isArray(args.documentIds) ? args.documentIds.length : 0} 份材料归入项目`,
    intakeDocument: `归入「${args.documentId}」并生成提取草稿`,
    completeCaseIntake: '完成案件识别',
    createCaseStage: `为案件「${args.caseId}」新增${args.stage || ''}阶段`, editCaseStage: `修改程序阶段「${args.stageId}」`,
    completeTask: `完成任务 ${task}`, reopenTask: `恢复任务 ${task}`,
    scheduleTask: `安排任务「${args.title ?? args.id}」`, moveTaskSchedule: `调整执行时间 ${task}`,
    resizeTaskSchedule: `调整执行时长 ${task}`, unscheduleTask: `取消时间安排 ${task}`,
    rescheduleTask: `修改日期 ${task}`, addProgress: `记录任务进展 ${task}`,
    recordProgress: `记录案件进展「${args.text}」`, updateSettings: '保存工作台设置',
    ingestFile: result?.duplicate ? '识别到重复文件，沿用已有归档' : `接收文件「${args.name}」`,
    prepareFolderImport: result?.createdCase ? `新建项目并绑定文件夹「${args.folderName}」` : `绑定文件夹「${args.folderName}」到项目`,
    importFolderFile: result?.duplicate ? '项目文件夹里已有同名同内容文件，沿用记录' : `把「${args.name}」写入项目文件夹`,
    registerFolderFile: `登记项目文件夹内的文件「${args.name}」`,
    ingestLocalFile: result?.duplicate ? '识别到重复文件，沿用已有记录' : `接收本地文件「${args.name}」`,
    extractDocumentText: `提取文字：${result?.name ?? args.documentId}`,
    backfillFolderIntake: `按文件夹补档：${result?.cases?.length ?? 0} 个项目、${result?.copied ?? 0} 个文件`,
    archiveDocument: `归档文件「${args.id}」`, retryArchiveDocument: `重试文件归档「${args.id}」`,
    startDocumentExtraction: `保存文书提取草稿`, confirmPreview: `确认并应用文书提取结果`,
    dismissPreview: '放弃文书提取草稿', setDeadlineStatus: '更新期限核对状态', completeDeadline: `结清期限「${args.id}」`, renewPreservation: `保全续封「${args.id}」`,
    setCaseLifecycleStatus: `案件状态：${result?.oldStatus || '未知'} → ${result?.newStatus || args.status || '未知'}`,
  }
  return map[op] ?? op
}

/** @param {{persistPath?:string,fileRoot?:string}} options */
export function createStore(options = {}) {
  const persistPath = options.persistPath ? resolve(options.persistPath) : null
  const fileRoot = resolve(options.fileRoot ?? (persistPath ? join(persistPath, '..', 'files') : join(process.cwd(), '.run', 'files')))
  let state = createSampleState()
  let requestReceipts = []
  let deliveredReminders = {}
  let history = []
  let cursor = 0
  let rev = Date.now()
  let recoveryError = null
  let persistMigratedState = false
  let pendingFileDeletes = []
  let pendingFileCreates = []
  let pendingOriginalMoves = []
  let pendingFileRestores = []

  if (persistPath && existsSync(persistPath)) {
    try {
      const saved = JSON.parse(readFileSync(persistPath, 'utf8'))
      if (saved.schemaVersion === 2 && saved.state) {
        persistMigratedState = needsLifecycleMigration(saved.state)
        state = normalizeState(saved.state)
        deliveredReminders = saved.deliveredReminders || {}
        requestReceipts = saved.requestReceipts || []
        history = Array.isArray(saved.history) ? saved.history : []
        cursor = Math.min(Math.max(0, Number(saved.cursor) || 0), history.length)
      } else if (saved.state) {
        persistMigratedState = needsLifecycleMigration(saved.state)
        state = normalizeState(saved.state)
      }
    } catch {
      // A malformed snapshot stays untouched for recovery; the app boots with
      // anonymous sample data, but locks writes until a backup is restored.
      state = createSampleState()
      recoveryError = '本地保存文件无法读取。已暂停普通写入，请在设置中恢复备份。'
    }
  }
  state = normalizeState(state)

  const get = (collection, id, label) => {
    const item = state[collection].find(entry => entry.id === id)
    if (!item) throw new WorkbenchError(`找不到${label}：${id}`)
    return item
  }
  const resolveStageLink = (caseId, stageId, stageName) => {
    if (stageId) {
      const stage = get('stages', stageId, '程序阶段')
      if (stage.caseId !== caseId) throw new WorkbenchError('所选程序阶段不属于当前项目')
      return stage
    }
    if (!caseId || !stageName) return null
    const matches = state.stages.filter(row => row.caseId === caseId && row.stage === stageName)
    return matches.length === 1 ? matches[0] : null
  }
  const caseLabel = caseId => state.cases.find(item => item.id === caseId)?.shortName ?? '未关联案件'
  const addLog = (caseId, message, source = '工作台', metadata = {}) => state.worklog.unshift({ id: idOf('w'), at: stamp(), caseId: caseId ?? null, text: message, source, ...metadata })

  /**
   * Re-point a case's archived materials at the same files inside a newly bound
   * directory, so binding a real folder does not leave rows pointing at an old
   * copy. Files that cannot be matched keep their current path.
   */
  const repointArchived = (caseId, fromDir, toDir) => {
    let repointed = 0
    let kept = 0
    if (!fromDir || !toDir || resolve(fromDir) === resolve(toDir)) return { repointed, kept }
    for (const doc of state.documents) {
      if (doc.caseId !== caseId || !doc.archivedPath) continue
      const rel = relative(resolve(fromDir), doc.archivedPath)
      const inside = rel && !rel.startsWith('..') && !isAbsolute(rel)
      if (!inside) { kept += 1; continue }
      const parts = rel.split('/')
      const candidates = [join(toDir, rel)]
      // Older copies sat under a dated intake folder, sometimes nested under a
      // folder named after the case; try the file's own structure without it.
      if (parts.length > 1 && /^\d{4}-\d{2}-\d{2}-收件-/.test(parts[0])) candidates.push(join(toDir, ...parts.slice(1)))
      if (parts.length > 2) candidates.push(join(toDir, ...parts.slice(2)))
      const hit = candidates.find(candidate => existsSync(candidate))
      if (!hit) { kept += 1; continue }
      doc.archivedPath = hit
      doc.archiveOwned = false
      doc.archiveStatus = '已绑定项目文件夹'
      repointed += 1
    }
    return { repointed, kept }
  }

  /**
   * When a folder is bound, adopt every material that was captured from that
   * folder earlier but is still unassigned (or parked on a wrong case). The
   * record is re-homed and, when the real file exists under the bound folder,
   * pointed at it without copying. Old-style drops kept the folder name as the
   * first path segment; new-style drops bind directly and are untouched here.
   */
  const adoptFolderMaterials = (caseId, folderName, caseDir) => {
    const prefix = safeSegment(folderName)
    let adopted = 0
    let pointed = 0
    let kept = 0
    for (const doc of state.documents) {
      const parts = safeRelativeParts(doc.relativePath || '')
      if (parts[0] !== prefix) continue
      if (doc.caseId !== caseId) { doc.caseId = caseId; adopted += 1 }
      const target = join(caseDir, ...parts.slice(1))
      if (existsSync(target) && statSync(target).isFile()) {
        doc.archivedPath = target
        doc.archiveOwned = false
        doc.archiveStatus = '已绑定项目文件夹'
        pointed += 1
      } else if (!doc.archivedPath) { kept += 1 }
    }
    return { adopted, pointed, kept }
  }

  const completionLogFor = taskId => state.worklog.find(entry => entry.taskId === taskId && entry.kind === 'task_completion')
  const completeLinkedDeadlines = taskId => {
    for (const deadline of state.deadlines) {
      if (deadline.taskId === taskId && deadline.status !== '已完成') {
        deadline.status = '已完成'; deadline.completedAt = stamp()
        if (deadline.caseId) addLog(deadline.caseId, `已结清期限：${deadline.title}`, '工作台', { kind: 'deadline_completed', deadlineId: deadline.id })
      }
    }
  }
  const setChangeLog = () => {
    state.canUndo = cursor > 0 && history[cursor - 1].op !== 'undoChange'
    state.canRedo = cursor < history.length && history[cursor].op !== 'undoChange'
    state.changeLog = history.map((entry, index) => ({
      id: entry.id, documentId: entry.documentId, at: entry.at, summary: entry.summary,
      source: entry.source, oldStatus: entry.oldStatus, newStatus: entry.newStatus,
      undone: Boolean(entry.undoneAt) || index >= cursor,
      canUndo: index === cursor - 1 && entry.op !== 'undoChange',
    })).reverse()
  }
  const persist = () => {
    state.lastSavedAt = stamp()
    if (!persistPath) return
    mkdirSync(resolve(persistPath, '..'), { recursive: true })
    const tempPath = `${persistPath}.${process.pid}.${Date.now()}.tmp`
    const body = JSON.stringify({ schemaVersion: 2, state: withoutViewState(state), history, cursor, deliveredReminders, requestReceipts })
    try {
      const fd = openSync(tempPath, 'w', 0o600)
      try { writeFileSync(fd, body); fsyncSync(fd) } finally { closeSync(fd) }
      renameSync(tempPath, persistPath)
    }
    catch (error) { rmSync(tempPath, { force: true }); throw error }
  }
  const commitPlannedFileMoves = moved => {
    for (const plan of pendingFileRestores) {
      if (!existsSync(plan.from) || existsSync(plan.to)) throw new WorkbenchError(`无法安全移动文件到「${plan.to}」：来源不存在或目标位置已被占用`)
      if (createHash('sha256').update(readFileSync(plan.from)).digest('hex') !== plan.sha256) throw new WorkbenchError(`文件「${basename(plan.from)}」已发生变化，未移动以保护内容`)
      renameSync(plan.from, plan.to)
      moved.push(plan)
    }
  }
  const rollbackPlannedFileMoves = moved => {
    for (const plan of [...moved].reverse()) {
      try { if (existsSync(plan.to) && !existsSync(plan.from)) renameSync(plan.to, plan.from) } catch { /* leave the only surviving copy untouched */ }
    }
  }
  const cleanupPlannedFileCopies = () => {
    const warnings = []
    for (const path of pendingFileDeletes) {
      try { unlinkSync(path) } catch (error) { if (error?.code !== 'ENOENT') warnings.push(basename(path)) }
    }
    return warnings
  }
  const clearPendingFilePlan = () => {
    pendingFileDeletes = []
    pendingFileCreates = []
    pendingOriginalMoves = []
    pendingFileRestores = []
  }
  const record = (op, args, result, before, source = 'user') => {
    const discarded = history.slice(cursor)
    history = history.slice(0, cursor)
    const entry = {
      id: idOf('change'), at: stamp(), op, source,
      ...(op === 'setCaseLifecycleStatus' ? { oldStatus: result.oldStatus, newStatus: result.newStatus } : {}),
      documentId: result.documentId || (op === 'archiveDocument' ? args.id : undefined),
      summary: summarize(op, args, result), before, after: withoutViewState(state),
    }
    history.push(entry)
    cursor = history.length
    let trimmed = []
    if (history.length > 40) { trimmed = history.slice(0, history.length - 40); history = history.slice(-40); cursor = Math.max(0, cursor - trimmed.length) }
    const candidates = new Map()
    for (const old of [...discarded, ...trimmed]) for (const snapshot of [old.before, old.after]) for (const doc of snapshot.documents || []) {
      if (doc.createdInboxCopy && doc.inboxPath) candidates.set(doc.inboxPath, doc.sha256)
      if (doc.archiveOwned && !doc.originalMoved && doc.archivedPath) candidates.set(doc.archivedPath, doc.sha256)
    }
    const stillReferenced = path => state.documents.some(doc => doc.inboxPath === path || doc.archivedPath === path)
      || history.some(old => [old.before, old.after].some(snapshot => (snapshot.documents || []).some(doc => doc.inboxPath === path || doc.archivedPath === path)))
    for (const [path, sha256] of candidates) {
      if (stillReferenced(path) || !existsSync(path) || pendingFileDeletes.includes(path)) continue
      if (createHash('sha256').update(readFileSync(path)).digest('hex') === sha256) pendingFileDeletes.push(path)
    }
    return entry
  }
  const durationMinutes = schedule => {
    if (!schedule?.start || !schedule?.end) return 30
    return Math.max(15, Math.round((new Date(schedule.end) - new Date(schedule.start)) / 60000))
  }
  const conflictFor = (candidate, exceptId) => {
    if (!candidate.start || !candidate.end) return []
    return state.tasks.filter(item => item.id !== exceptId && item.schedule?.start && item.schedule?.end
      && candidate.start < item.schedule.end && candidate.end > item.schedule.start)
      .map(item => ({ id: item.id, title: item.title, start: item.schedule.start, end: item.schedule.end }))
  }
  const makeSchedule = ({ date, start, duration = 30, period = '' }, existing = null) => {
    const startAt = optionalDateTime(start, '开始时间')
    if (startAt) {
      const day = startAt.slice(0, 10)
      const minutes = Number(duration) || 30
      if (!Number.isInteger(minutes) || minutes < 15 || minutes > 720) throw new WorkbenchError('执行时长应为 15 到 720 分钟的整数')
      const [year, month, dayNumber] = startAt.slice(0, 10).split('-').map(Number)
      const [hour, minute] = startAt.slice(11).split(':').map(Number)
      const endDate = new Date(Date.UTC(year, month - 1, dayNumber, hour, minute + minutes))
      const endAt = `${endDate.getUTCFullYear()}-${pad(endDate.getUTCMonth() + 1)}-${pad(endDate.getUTCDate())}T${pad(endDate.getUTCHours())}:${pad(endDate.getUTCMinutes())}`
      return { date: day, start: startAt, end: endAt, period: '' }
    }
    const day = optionalDay(date, '安排日期')
    if (!day) throw new WorkbenchError('请填写安排日期')
    return { date: day, start: null, end: null, period: ['上午', '下午', '晚上'].includes(period) ? period : '' }
  }

  const applyEntryDelta = (current, from, to, { preserveHistoryCopies = false } = {}) => {
    const next = clone(current)
    const collections = ['cases', 'stages', 'hearings', 'deadlines', 'preservations', 'express', 'tasks', 'documents', 'worklog', 'previews', 'syncLog', 'sources', 'completions']
    const changed = []
    for (const key of collections) {
      const fromRows = Array.isArray(from[key]) ? from[key] : []
      const toRows = Array.isArray(to[key]) ? to[key] : []
      const liveRows = Array.isArray(current[key]) ? current[key] : []
      const fromById = new Map(fromRows.map(row => [row.id, row]))
      const toById = new Map(toRows.map(row => [row.id, row]))
      const liveById = new Map(liveRows.map(row => [row.id, row]))
      const ids = new Set([...fromById.keys(), ...toById.keys()])
      for (const id of ids) {
        const beforeRow = fromById.get(id)
        const afterRow = toById.get(id)
        if (JSON.stringify(beforeRow) === JSON.stringify(afterRow)) continue
        if (JSON.stringify(liveById.get(id)) !== JSON.stringify(beforeRow)) {
          throw new WorkbenchError('这条操作涉及的记录后来又有变动，请先核对该条记录的最新内容。')
        }
        changed.push({ key, beforeRow, afterRow })
      }
    }
    for (const key of ['settings', 'prefs']) {
      if (JSON.stringify(from[key]) === JSON.stringify(to[key])) continue
      if (JSON.stringify(current[key]) !== JSON.stringify(from[key])) throw new WorkbenchError('设置后来又有变动，请先核对该条记录的最新内容。')
      changed.push({ key, beforeRow: from[key], afterRow: to[key], scalar: true })
    }
    if (!changed.length) throw new WorkbenchError('这条操作没有可安全撤回的数据变化')
    // Plan reversible file moves and owned-copy cleanup before replacing state.
    // The caller commits the snapshot first, then applies these filesystem changes.
    const targetDocuments = Array.isArray(to.documents) ? to.documents : []
    for (const { key, beforeRow: currentRow, afterRow: targetRow } of changed) {
      if (key !== 'documents') continue
      const currentMoved = Boolean(currentRow?.originalMoved)
      const targetMoved = Boolean(targetRow?.originalMoved)
      const movedPathChanged = currentMoved && targetMoved && currentRow.archivedPath !== targetRow.archivedPath
      if (currentMoved !== targetMoved || movedPathChanged) {
        const sha256 = currentRow?.sha256 || targetRow?.sha256
        const fromPath = currentMoved ? currentRow?.archivedPath : (currentRow?.originalPath || targetRow?.originalPath)
        const toPath = targetMoved
          ? targetRow?.archivedPath
          : (currentRow?.originalPath || targetRow?.originalPath || targetRow?.archivedPath)
        if (!fromPath || !toPath || resolve(fromPath) === resolve(toPath)) throw new WorkbenchError('无法确定原文件的安全恢复路径，文件记录未撤回')
        if (!existsSync(fromPath) || createHash('sha256').update(readFileSync(fromPath)).digest('hex') !== sha256) {
          throw new WorkbenchError(`文件「${basename(fromPath)}」已变化或不存在，未移动以保护原件`)
        }
        if (existsSync(toPath)) throw new WorkbenchError(`目标位置已有同名文件：${toPath}。请先处理后再撤回`)
        pendingFileRestores.push({ from: fromPath, to: toPath, sha256 })
      }

      if (targetRow?.archiveOwned && !targetMoved && targetRow.archivedPath && !existsSync(targetRow.archivedPath)) {
        const source = targetRow.inboxPath
        if (!source || !existsSync(source) || createHash('sha256').update(readFileSync(source)).digest('hex') !== targetRow.sha256) throw new WorkbenchError('无法从收件副本还原归档')
        writeFileSync(targetRow.archivedPath, readFileSync(source), { flag: 'wx', mode: 0o600 })
        pendingFileCreates.push(targetRow.archivedPath)
      } else if (targetRow?.archiveOwned && !targetMoved && targetRow.archivedPath !== currentRow?.archivedPath && targetRow.archivedPath && existsSync(targetRow.archivedPath) && (!preserveHistoryCopies || createHash('sha256').update(readFileSync(targetRow.archivedPath)).digest('hex') !== targetRow.sha256)) {
        throw new WorkbenchError('原位置已被另一份文件占用，请先移开同名文件')
      }
      const queueDelete = path => {
        if (preserveHistoryCopies || !path || pendingFileDeletes.includes(path)) return
        const isReferenced = row => row.id !== currentRow?.id && (row.inboxPath === path || row.archivedPath === path)
        const stillReferenced = targetDocuments.some(isReferenced)
          || (current.documents || []).some(isReferenced)
        if (stillReferenced || !existsSync(path)) return
        const sha256 = currentRow?.sha256 || targetRow?.sha256
        if (createHash('sha256').update(readFileSync(path)).digest('hex') !== sha256) throw new WorkbenchError(`文件「${basename(path)}」已变化，未删除以保护内容`)
        pendingFileDeletes.push(path)
      }
      if (currentRow?.archiveOwned && currentRow.archivedPath && !currentMoved && currentRow.archivedPath !== targetRow?.archivedPath) queueDelete(currentRow.archivedPath)
      if (currentRow?.createdInboxCopy && currentRow.inboxPath !== targetRow?.inboxPath) queueDelete(currentRow.inboxPath)
    }
    for (const key of collections) {
      const currentRows = Array.isArray(next[key]) ? next[key] : []
      const targetRows = Array.isArray(to[key]) ? to[key] : []
      const changedIds = new Set(changed.filter(entry => entry.key === key).map(entry => entry.afterRow?.id ?? entry.beforeRow?.id))
      const rows = currentRows.filter(row => !changedIds.has(row.id))
      for (let index = 0; index < targetRows.length; index++) {
        const row = targetRows[index]
        if (!changedIds.has(row.id)) continue
        const previous = targetRows.slice(0, index).reverse().find(item => rows.some(existing => existing.id === item.id))
        const following = targetRows.slice(index + 1).find(item => rows.some(existing => existing.id === item.id))
        const afterIndex = previous ? rows.findIndex(item => item.id === previous.id) + 1 : -1
        const beforeIndex = following ? rows.findIndex(item => item.id === following.id) : -1
        const insertAt = afterIndex >= 0 ? afterIndex : beforeIndex >= 0 ? beforeIndex : Math.min(index, rows.length)
        rows.splice(insertAt, 0, clone(row))
      }
      next[key] = rows
    }
    for (const entry of changed) if (entry.scalar) next[entry.key] = clone(entry.afterRow)
    return next
  }

  const archiveToCase = (document, chosenDirectory = null) => {
    const caseItem = get('cases', document.caseId, '案件')
    const caseRoot = caseDirectory(caseItem, state.settings)
    if (!caseRoot) {
      document.archiveStatus = '等待选择案件目录'
      return { archived: false, needsDirectory: true }
    }
    const folderImport = Boolean(document.folderImportName)
    if (!folderImport && !document.category && !document.documentType) {
      document.archiveStatus = '待确认材料类别'
      return { archived: false }
    }
    const rawStage = document.stage || caseItem.stage || '一审'
    const rawCategory = CATEGORIES.includes(document.category) ? document.category : '法院文件'
    const stage = safeSegment(state.settings.stageMappings?.[rawStage] || rawStage)
    const category = safeSegment(state.settings.categoryMappings?.[rawCategory] || rawCategory)
    const batchLabel = safeSegment(document.batchLabel || (category === '庭前准备材料' ? '庭审准备' : '材料'))
    const batch = `${document.receivedAt || dayShanghai()}-${batchLabel}-${String(document.batchId || document.id).slice(-8)}`
    let targetDir = folderImport
      ? join(caseRoot, '材料', safeSegment(document.folderImportName))
      : join(caseRoot, stage, category)
    if (!folderImport && document.documentType === 'invoice') {
      const preferred = chosenDirectory || caseItem.invoiceDirectory
      const choices = preferred && existsSync(preferred) && insideDirectory(caseRoot, preferred)
        ? [preferred] : invoiceDirectories(caseRoot, state.documents, caseItem.id)
      if (choices.length !== 1) {
        document.archiveStatus = choices.length ? '请确认要使用哪份委托合同' : '请指出本案委托合同所在文件夹'
        return { archived: false, folderChoices: choices }
      }
      targetDir = choices[0]
    } else if (!folderImport) {
      targetDir = join(targetDir, batch)
    }
    const importedFolders = safeRelativeParts(document.relativePath).slice(0, -1)
    if (importedFolders.length) targetDir = join(targetDir, ...importedFolders)
    if (!insideDirectory(caseRoot, targetDir)) throw new WorkbenchError('归档目录超出本案范围')
    mkdirSync(targetDir, { recursive: true })
    const sourcePath = document.inboxPath
    if (!sourcePath || !existsSync(sourcePath)) throw new WorkbenchError('工作台收件文件不存在，无法归档')
    const baseName = safeSegment(basename(document.name))
    let target = join(targetDir, baseName)
    const originalSourcePath = document.originalMoved && document.archivedPath && existsSync(document.archivedPath)
      ? document.archivedPath
      : document.originalPath && existsSync(document.originalPath) ? document.originalPath : null
    if (originalSourcePath && createHash('sha256').update(readFileSync(originalSourcePath)).digest('hex') !== document.sha256) throw new WorkbenchError(`原文件「${basename(originalSourcePath)}」内容已变化，未移动或覆盖`)
    let suffix = 1
    while (existsSync(target)) {
      const same = createHash('sha256').update(readFileSync(target)).digest('hex') === document.sha256
      const selectedOriginalIsTarget = originalSourcePath && resolve(originalSourcePath) === resolve(target)
      if (same && !originalSourcePath) { if (target !== document.archivedPath) document.archiveOwned = false; document.archivedPath = target; document.archiveStatus = '已归档（重复文件）'; return { archived: true, duplicate: true, path: target } }
      if (same && selectedOriginalIsTarget) { document.archivedPath = target; document.archiveStatus = '已在目标目录'; return { archived: true, duplicate: true, path: target } }
      const ext = extname(baseName)
      const name = baseName.slice(0, baseName.length - ext.length)
      target = join(targetDir, `${name}-${++suffix}${ext}`)
    }
    let movedOriginal = false
    if (originalSourcePath) {
      const selected = resolve(originalSourcePath)
      if (!isAbsolute(selected) || !statSync(selected).isFile()) throw new WorkbenchError('选择的原文件路径无效，已取消归档')
      try {
        renameSync(selected, target)
        pendingOriginalMoves.push({ from: selected, to: target })
        movedOriginal = true
      } catch (error) {
        if (error?.code !== 'EXDEV') throw error
        if (document.originalMoved) throw new WorkbenchError('跨磁盘移动未完成，原件仍在原归档位置')
        const tempTarget = `${target}.${process.pid}.${Date.now()}.tmp`
        try {
          const fd = openSync(tempTarget, 'wx', 0o600)
          try { writeFileSync(fd, readFileSync(sourcePath)); fsyncSync(fd) } finally { closeSync(fd) }
          renameSync(tempTarget, target)
          pendingFileCreates.push(target)
        } catch (copyError) { rmSync(tempTarget, { force: true }); throw copyError }
      }
    } else {
      const tempTarget = `${target}.${process.pid}.${Date.now()}.tmp`
      try {
        const fd = openSync(tempTarget, 'wx', 0o600)
        try { writeFileSync(fd, readFileSync(sourcePath)); fsyncSync(fd) } finally { closeSync(fd) }
        renameSync(tempTarget, target)
      } catch (error) { rmSync(tempTarget, { force: true }); throw error }
      pendingFileCreates.push(target)
    }
    document.archiveOwned = true
    document.archivedPath = target
    document.originalMoved = movedOriginal || document.originalMoved || false
    document.stage = stage
    document.category = category
    document.archiveStatus = movedOriginal ? '已移动原件' : '已归档副本'
    return { archived: true, movedOriginal, path: target }
  }

  const ops = {
    addTask({ level = 'task', title, caseId = null, parentId = null, due = null, date = null, start = null, period = '', duration = 30, waitingOn = '', note = '' }) {
      const taskTitle = text(title, '任务标题')
      if (level === 'followup') level = 'task'
      if (!['task', 'step'].includes(level)) throw new WorkbenchError('任务层级只能是任务或步骤')
      if (caseId) get('cases', caseId, '案件')
      if (parentId) {
        const parent = get('tasks', parentId, '上级任务')
        if (level !== 'step' || parent.level !== 'task') throw new WorkbenchError('步骤只能关联到一个任务')
        if (caseId && parent.caseId !== caseId) throw new WorkbenchError('所选任务不属于该案件')
        caseId = parent.caseId
      }
      const schedule = date || start ? makeSchedule({ date, start, period, duration }) : null
      const waiting = typeof waitingOn === 'string' ? waitingOn.trim() : ''
      const task = { id: idOf('t'), level, title: taskTitle, caseId, parentId, status: waiting ? '进行中' : '未完成', waitingOn: waiting, note: String(note || ''), due: optionalDay(due, '截止日期'), schedule, pinned: false, progress: [], createdAt: stamp(), completedAt: null }
      state.tasks.push(task)
      const conflicts = schedule ? conflictFor(schedule, task.id) : []
      return { created: true, taskId: task.id, conflicts }
    },

    editTask({ id, title, caseId, parentId, due, status, scheduleDate, scheduleStart, schedulePeriod, waitingOn, note, duration = 30 }) {
      const task = get('tasks', id, '任务')
      if (title !== undefined) task.title = text(title, '任务标题')
      if (waitingOn !== undefined) task.waitingOn = String(waitingOn || '').trim()
      if (note !== undefined) task.note = String(note || '')
      const nextCaseId = caseId === undefined ? task.caseId : (caseId || null)
      const nextParentId = parentId === undefined ? task.parentId : (parentId || null)
      if (nextParentId) {
        const parent = get('tasks', nextParentId, '上级任务')
        if (task.level !== 'step' || parent.level !== 'task') throw new WorkbenchError('步骤只能关联到一个任务')
        if (caseId !== undefined && nextCaseId && nextCaseId !== parent.caseId) throw new WorkbenchError('上级任务不属于所选案件')
        task.parentId = parent.id
        task.caseId = parent.caseId
      } else {
        if (nextCaseId) get('cases', nextCaseId, '案件')
        task.parentId = null
        task.caseId = nextCaseId
      }
      if (due !== undefined) task.due = optionalDay(due, '截止日期')
      if (status !== undefined) {
        if (!['未完成', '进行中', '已完成'].includes(status)) throw new WorkbenchError('任务状态只能是未完成、进行中或已完成')
        if (status === '已完成' && task.status !== '已完成') {
          task.status = '已完成'; task.completedAt = dayShanghai(); task.waitingOn = ''
          state.completions ??= []
          if (!state.completions.some(row => row.taskId === id && row.day === task.completedAt)) state.completions.push({ id: idOf('done'), taskId: id, caseId: task.caseId, day: task.completedAt })
          if (task.caseId) addLog(task.caseId, `完成任务：${task.title}`, '工作台', { taskId: task.id, kind: 'task_completion', notes: [] })
          completeLinkedDeadlines(id)
        } else if (status !== '已完成') {
          if (task.status === '已完成' && task.caseId) addLog(task.caseId, `撤回完成：${task.title}`, '工作台', { taskId: task.id, kind: 'task_reopened' })
          task.status = status; task.completedAt = null
          state.completions = (state.completions ?? []).filter(row => row.taskId !== id)
        }
      }
      if (scheduleDate !== undefined || scheduleStart !== undefined || schedulePeriod !== undefined) {
        const targetDate = scheduleDate !== undefined ? scheduleDate : (task.schedule?.date || '')
        task.schedule = targetDate
          ? makeSchedule({ date: targetDate, start: scheduleStart ?? null, period: scheduleStart ? '' : (schedulePeriod ?? task.schedule?.period), duration }, task.schedule)
          : null
      }
      return { updated: true, conflicts: task.schedule ? conflictFor(task.schedule, id) : [] }
    },

    completeTask({ id }) {
      const task = get('tasks', id, '任务')
      if (task.status === '已完成') throw new WorkbenchError('这条任务已经完成')
      task.status = '已完成'; task.completedAt = dayShanghai(); task.waitingOn = ''
      state.completions ??= []
      if (!state.completions.some(row => row.taskId === id && row.day === task.completedAt)) state.completions.push({ id: idOf('done'), taskId: id, caseId: task.caseId, day: task.completedAt })
      if (task.caseId) addLog(task.caseId, `完成任务：${task.title}`, '工作台', { taskId: task.id, kind: 'task_completion', notes: [] })
      completeLinkedDeadlines(id)
      return { completed: true }
    },

    reopenTask({ id }) {
      const task = get('tasks', id, '任务')
      if (task.status !== '已完成') throw new WorkbenchError('这条任务尚未完成')
      task.status = '未完成'; task.completedAt = null
      state.completions = (state.completions ?? []).filter(row => row.taskId !== id)
      if (task.caseId) addLog(task.caseId, `撤回完成：${task.title}`, '工作台', { taskId: task.id, kind: 'task_reopened' })
      return { reopened: true }
    },

    setTaskStatus({ id, status }) {
      if (status === '已完成') return ops.completeTask({ id })
      if (!['未完成', '进行中'].includes(status)) throw new WorkbenchError('任务状态只能是未完成、进行中或已完成')
      const task = get('tasks', id, '任务'); task.status = status; task.completedAt = null
      state.completions = (state.completions ?? []).filter(row => row.taskId !== id)
      return { updated: true }
    },

    rescheduleTask({ id, due, planDate, date }) {
      const task = get('tasks', id, '任务')
      if (due !== undefined) task.due = optionalDay(due, '截止日期')
      const targetDay = date !== undefined ? date : planDate
      if (targetDay !== undefined) task.schedule = targetDay ? makeSchedule({ date: targetDay, period: task.schedule?.period }, task.schedule) : null
      return { updated: true, conflicts: task.schedule ? conflictFor(task.schedule, id) : [] }
    },

    scheduleTask({ id, date, start = null, period = '', duration = 30 }) {
      const task = get('tasks', id, '任务')
      task.schedule = makeSchedule({ date, start, period, duration }, task.schedule)
      return { scheduled: true, schedule: task.schedule, conflicts: conflictFor(task.schedule, id) }
    },

    moveTaskSchedule({ id, date, start }) {
      const task = get('tasks', id, '任务')
      const minutes = durationMinutes(task.schedule)
      task.schedule = makeSchedule({ date, start, duration: minutes }, task.schedule)
      return { scheduled: true, schedule: task.schedule, conflicts: conflictFor(task.schedule, id) }
    },

    resizeTaskSchedule({ id, duration }) {
      const task = get('tasks', id, '任务')
      if (!task.schedule?.start) throw new WorkbenchError('只有明确安排了时间的任务才能调整时长')
      task.schedule = makeSchedule({ start: task.schedule.start, duration }, task.schedule)
      return { schedule: task.schedule, conflicts: conflictFor(task.schedule, id) }
    },

    unscheduleTask({ id }) {
      const task = get('tasks', id, '任务'); task.schedule = null
      return { unscheduled: true }
    },

    pinTask({ id, pinned }) { get('tasks', id, '任务').pinned = Boolean(pinned); return { pinned: Boolean(pinned) } },

    linkTask({ id, caseId = null, parentId = null }) {
      const task = get('tasks', id, '任务')
      if (caseId) get('cases', caseId, '案件')
      if (parentId) {
        const parent = get('tasks', parentId, '上级任务')
        if (task.level !== 'step' || parent.level !== 'task') throw new WorkbenchError('步骤只能关联到一个任务')
        if (caseId && caseId !== parent.caseId) throw new WorkbenchError('上级任务不属于所选案件')
        task.caseId = parent.caseId
      } else task.caseId = caseId
      task.parentId = parentId
      return { linked: true }
    },

    linkCaseSession({ caseId, workspaceId, sessionId }) {
      const target = get('cases', caseId, '案件')
      target.workspaceId = text(workspaceId, '工作区 ID')
      if (sessionId) target.recentSessionId = text(sessionId, '会话 ID')
      return { linked: true }
    },

    addProgress({ taskId, caseId, text: progressText }) {
      const body = text(progressText, '进展内容')
      const task = taskId ? get('tasks', taskId, '任务') : null
      const targetCase = caseId ?? task?.caseId ?? null
      if (targetCase) get('cases', targetCase, '案件')
      const entry = { at: stamp(), text: body }
      if (task) task.progress.push(entry)
      const completion = targetCase && task?.status === '已完成' ? completionLogFor(task.id) : null
      if (completion) {
        completion.notes = [...(completion.notes || []), entry]
      } else if (targetCase) {
        addLog(targetCase, body, '工作台', { ...(task ? { taskId: task.id, kind: 'task_progress' } : { kind: 'progress' }) })
      }
      return { applied: true }
    },

    recordProgress({ caseId, text: progressText }) {
      const body = text(progressText, '进展内容'); get('cases', caseId, '案件')
      addLog(caseId, body, '工作台', { kind: 'progress' })
      return { applied: true }
    },

    addHearing({ caseId, date, time = '', place = '', court = '', judge = '', judgePhones = [], contacts = [], stageId = null, sourceDocumentId = null }) {
      const item = get('cases', caseId, '项目')
      validDay(date, '开庭日期')
      const hearingTime = String(time || '').trim()
      if (hearingTime) optionalDateTime(`${date}T${hearingTime}`, '开庭时间')
      const linkedStage = resolveStageLink(caseId, stageId, '')
      const sourceDocument = sourceDocumentId ? get('documents', sourceDocumentId, '传票') : null
      if (sourceDocument && sourceDocument.caseId && sourceDocument.caseId !== caseId) throw new WorkbenchError('传票所属项目与开庭记录不一致')
      if (!Array.isArray(judgePhones) || !Array.isArray(contacts)) throw new WorkbenchError('法官联系电话和联系人必须使用列表')
      const phones = [...new Set(judgePhones.map(phone => typeof phone === 'string' ? phone.trim() : '').filter(Boolean))]
      const hearingContacts = normalizeContacts(contacts)
      if (!hearingContacts.length && (judge || phones.length)) hearingContacts.push({ name: String(judge || '').trim(), role: '承办法官', phones })
      const hearingPlace = String(place || '').trim()
      const duplicate = state.hearings.find(row => row.caseId === caseId && row.date === date && (row.time || '') === hearingTime && (row.place || '') === hearingPlace)
      if (duplicate) return { created: false, duplicate: true, hearingId: duplicate.id }
      const hearing = {
        id: idOf('hearing'), caseId, date, time: hearingTime, place: hearingPlace,
        court: String(court || item.court || '').trim(), judge: String(judge || '').trim(),
        contacts: hearingContacts, stageId: linkedStage?.id || null,
        summonsFile: sourceDocument?.name || '', sourceDocumentId: sourceDocument?.id || null,
        rescheduleHistory: [],
      }
      state.hearings.push(hearing)
      if (court && !item.court) item.court = String(court).trim()
      if (judge) item.judge = String(judge).trim()
      if (phones.length) item.judgePhones = [...new Set([...(item.judgePhones || []), ...phones])]
      addLog(caseId, `已登记开庭日期：${date}${hearingTime ? ` ${hearingTime}` : ''}${hearingPlace ? ` · ${hearingPlace}` : ''}`, '工作台', { kind: 'hearing', hearingId: hearing.id })
      return { created: true, hearingId: hearing.id, caseId }
    },

    createCase({ name, shortName = '', kind = '诉讼', stage = '', plaintiff = '', defendant = '', ourSide = '', caseNo = '', court = '', client = [], counterparties = [], serviceScope = [] }) {
      const caseName = text(name, '案件名称或当事人')
      const nonLitigation = kind === '非诉'
      const tags = (values, label) => {
        if (!Array.isArray(values)) throw new WorkbenchError(`${label}必须是列表`)
        return [...new Set(values.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
      }
      const item = {
        id: idOf('case'), name: caseName, shortName: text(shortName || caseName.slice(0, 18), '案件简称'),
        caseNo: nonLitigation ? '' : String(caseNo || '').trim(), plaintiff: nonLitigation ? '' : String(plaintiff || '').trim(), defendant: nonLitigation ? '' : String(defendant || '').trim(),
        ourSide: nonLitigation ? '' : String(ourSide || '').trim(), client: tags(client, '委托方'), counterparties: tags(counterparties, '相对方'), serviceScope: tags(serviceScope, '服务事项'),
        court: String(court || '').trim(), lawyer: '本人', stage: String(stage || (nonLitigation ? '非诉' : '立案准备')),
        kind: nonLitigation ? '非诉' : '诉讼', lifecycleStatus: '办理中', folders: [], createdAt: stamp(),
      }
      item.demoWorkspacePath = join(fileRoot, 'case-workspaces', item.id)
      mkdirSync(item.demoWorkspacePath, { recursive: true })
      state.cases.unshift(item)
      if (plaintiff || defendant) addLog(item.id, '接到委托，开始建案')
      return { created: true, caseId: item.id, name: item.name }
    },

    completeCaseIntake({ caseId }) {
      const item = get('cases', caseId, '案件')
      item.intakeState = 'identified'
      addLog(item.id, '完成案件识别：名称与当事人已核对', '工作台', { kind: 'progress' })
      return { caseId: item.id, intakeState: item.intakeState }
    },

    assignDocumentsToCase({ caseId, documentIds = [] }) {
      const item = get('cases', caseId, '案件')
      if (!Array.isArray(documentIds) || documentIds.length === 0) throw new WorkbenchError('请提供要归入本案的材料 ID')
      const assigned = []
      for (const id of documentIds) {
        const doc = state.documents.find(row => row.id === String(id))
        if (!doc) continue
        if (doc.caseId !== item.id) {
          doc.caseId = item.id
          if (doc.archiveStatus === '待确认案件') doc.archiveStatus = '待归档'
        }
        assigned.push(doc.id)
      }
      if (!assigned.length) throw new WorkbenchError('没有找到可归入的材料')
      addLog(item.id, `归入 ${assigned.length} 份材料`, '工作台', { kind: 'progress' })
      return { caseId: item.id, assigned: assigned.length }
    },

    editCase({ id, patch = {} }) {
      const item = get('cases', id, '案件')
      const nextKind = patch.kind === undefined ? item.kind : String(patch.kind || '诉讼').trim()
      if (nextKind === '非诉' && ['caseNo', 'plaintiff', 'defendant', 'ourSide'].some(field => patch[field] !== undefined && String(patch[field] || '').trim())) {
        throw new WorkbenchError('非诉项目不使用案号、原告、被告或诉讼地位；请用委托方、相对方和服务事项')
      }
      const fields = ['name', 'shortName', 'caseNo', 'plaintiff', 'defendant', 'ourSide', 'court', 'judge', 'judgePhone', 'stage', 'kind']
      for (const field of fields) {
        if (patch[field] === undefined) continue
        const value = String(patch[field] ?? '').trim()
        if (['name', 'shortName'].includes(field) && !value) throw new WorkbenchError(`${field === 'name' ? '案件名称' : '案件简称'}不能为空`)
        item[field] = value
      }
      if (nextKind === '非诉') { item.caseNo = ''; item.plaintiff = ''; item.defendant = ''; item.ourSide = '' }
      return { updated: true, caseId: item.id }
    },

    setCaseLifecycleStatus({ id, status }) {
      const item = get('cases', id, '案件')
      if (!CASE_LIFECYCLE_STATUSES.includes(status)) throw new WorkbenchError('案件状态只能是办理中、已结案或已归档')
      const oldStatus = item.lifecycleStatus || '办理中'
      item.lifecycleStatus = status
      return { updated: oldStatus !== status, caseId: item.id, oldStatus, newStatus: status }
    },

    createCaseStage({ caseId, stage, caseNo = '', court = '', filedAt = null, status = '办理中', judge = '', clientPosition = [], causeOfAction = [], contacts = [], current = false }) {
      get('cases', caseId, '项目')
      const stageName = text(stage, '程序阶段名称')
      const number = String(caseNo || '').trim()
      if (number && state.stages.some(row => row.caseId === caseId && row.caseNo === number)) throw new WorkbenchError('该项目已存在相同案号的程序阶段')
      const tags = (values, label) => {
        if (!Array.isArray(values)) throw new WorkbenchError(`${label}必须是列表`)
        return [...new Set(values.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
      }
      const item = {
        id: idOf('stage'), caseId, stage: stageName, caseNo: number,
        court: String(court || '').trim(), filedAt: optionalDay(filedAt, '立案日期'),
        status: String(status || '办理中').trim(), judge: String(judge || '').trim(),
        clientPosition: tags(clientPosition, '委托方地位'), causeOfAction: tags(causeOfAction, '案由或争议事项'),
        contacts: normalizeContacts(contacts), current: Boolean(current),
      }
      state.stages.push(item)
      return { created: true, stageId: item.id, caseId }
    },

    editCaseStage({ stageId, patch = {} }) {
      const stage = get('stages', stageId, '程序阶段')
      for (const field of ['stage', 'caseNo', 'court', 'status', 'judge']) {
        if (patch[field] === undefined) continue
        const value = String(patch[field] ?? '').trim()
        if (field === 'stage' && !value) throw new WorkbenchError('程序阶段名称不能为空')
        if (field === 'caseNo' && value && state.stages.some(row => row.id !== stage.id && row.caseId === stage.caseId && row.caseNo === value)) throw new WorkbenchError('该项目已存在相同案号的程序阶段')
        stage[field] = value
      }
      if (patch.filedAt !== undefined) stage.filedAt = optionalDay(patch.filedAt, '立案日期')
      if (patch.clientPosition !== undefined) {
        if (!Array.isArray(patch.clientPosition)) throw new WorkbenchError('委托方地位必须是列表')
        stage.clientPosition = [...new Set(patch.clientPosition.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
      }
      if (patch.causeOfAction !== undefined) {
        if (!Array.isArray(patch.causeOfAction)) throw new WorkbenchError('案由或争议事项必须是列表')
        stage.causeOfAction = [...new Set(patch.causeOfAction.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
      }
      if (patch.contacts !== undefined) {
        if (!Array.isArray(patch.contacts)) throw new WorkbenchError('联系人必须是列表')
        stage.contacts = normalizeContacts(patch.contacts)
      }
      if (patch.current !== undefined) stage.current = Boolean(patch.current)
      return { updated: true, stageId: stage.id }
    },

    editProjectTags({ id, field, values = [] }) {
      const item = get('cases', id, '项目')
      if (!['client', 'counterparties', 'serviceScope'].includes(field)) throw new WorkbenchError('项目参与方字段无效')
      if (!Array.isArray(values)) throw new WorkbenchError('项目标签必须是列表')
      item[field] = [...new Set(values.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
      return { updated: true, caseId: item.id, field }
    },

    editProjectStageTags({ stageId, field, values = [] }) {
      const stage = get('stages', stageId, '程序阶段')
      if (!['clientPosition', 'causeOfAction'].includes(field)) throw new WorkbenchError('阶段标签字段无效')
      if (!Array.isArray(values)) throw new WorkbenchError('阶段标签必须是列表')
      stage[field] = [...new Set(values.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
      return { updated: true, stageId: stage.id, field }
    },

    setDeadlineStatus({ id, status, note }) {
      const deadline = get('deadlines', id, '期限')
      const normalized = status === '已结清' ? '已完成' : status
      if (!['候选', '待核实', '已确认', '已调整', '已完成'].includes(normalized)) throw new WorkbenchError(`不支持的期限状态：${status}`)
      deadline.status = normalized; deadline.verifiedAt = stamp()
      if (typeof note === 'string') deadline.note = note.trim()
      return { updated: true }
    },

    completeDeadline({ id }) {
      const deadline = get('deadlines', id, '期限')
      deadline.status = '已完成'; deadline.completedAt = stamp()
      if (deadline.caseId) addLog(deadline.caseId, `已结清期限：${deadline.title}`, '工作台', { kind: 'deadline_completed', deadlineId: deadline.id })
      return { completed: true }
    },

    renewPreservation({ id, newEndDate, note = '' }) {
      const item = get('preservations', id, '保全记录')
      const end = optionalDay(newEndDate, '续封/续保到期日')
      item.renewalHistory = [...(item.renewalHistory || []), { from: item.endDate, to: end, at: stamp(), note: String(note || '').trim() }]
      item.endDate = end
      item.renewal = end
      item.status = '已续封'
      if (item.caseId) addLog(item.caseId, `保全续封：${item.target} 续至 ${end}`, '工作台', { kind: 'progress' })
      return { renewed: true, preservationId: item.id, endDate: end }
    },

    updateSettings({ patch = {} }) {
      const allowed = ['rootPath', 'caseFolders', 'stageMappings', 'categoryMappings', 'reminderDays', 'reminderTime', 'desktopReminders', 'feishuTarget', 'model', 'autoIntake']
      const clean = {}
      for (const key of allowed) if (patch[key] !== undefined) clean[key] = patch[key]
      const next = { ...state.settings, ...clean }
      if (next.rootPath && !isAbsolute(next.rootPath)) throw new WorkbenchError('案件根目录请填写绝对路径')
      for (const path of Object.values(next.caseFolders ?? {})) if (path && !isAbsolute(path)) throw new WorkbenchError('每案文件夹请填写绝对路径')
      if (!/^\d{2}:\d{2}$/.test(next.reminderTime)) throw new WorkbenchError('时间格式应为 HH:mm')
      if (!Array.isArray(next.reminderDays) || next.reminderDays.some(value => !Number.isInteger(value) || value < 0 || value > 90)) throw new WorkbenchError('提醒提前天数应在 0 到 90 天之间')
      state.settings = next
      return { saved: true }
    },

    queueSourceLink({ url, caseId = null }) {
      const sourceUrl = text(url, '法院链接')
      let parsed
      try { parsed = new URL(sourceUrl) } catch { throw new WorkbenchError('请输入完整的 http 或 https 链接') }
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new WorkbenchError('只支持 http 或 https 链接')
      if (caseId) get('cases', caseId, '案件')
      const existing = state.sources.find(item => item.url === parsed.href && item.caseId === caseId)
      if (existing) return { sourceId: existing.id, duplicate: true, status: existing.status }
      const item = { id: idOf('source'), url: parsed.href, caseId, status: '等待 Harness 技能下载', retryCount: 0, createdAt: stamp(), operationId: idOf('op') }
      state.sources.unshift(item)
      return { sourceId: item.id, status: item.status, operationId: item.operationId }
    },

    /**
     * Bind a dropped folder to a real case directory on disk.
     * Creates the case when the folder name matches no existing one, then points
     * the case's workspace and folder binding at `<root>/<folder name>` so the
     * folder is the single source of truth for the case.
     */
    prepareFolderImport({ folderName, caseName = '', caseId = null, rootPath = '', folderPath = '', kind = '诉讼' }) {
      const providedFolder = folderPath && isAbsolute(String(folderPath)) && existsSync(folderPath) && statSync(folderPath).isDirectory() ? realpathSync(folderPath) : ''
      const label = text(folderName || caseName || (providedFolder ? basename(providedFolder) : ''), '文件夹名称')
      const safeName = safeSegment(label)
      let root = state.settings.rootPath
      if (!root && !providedFolder) {
        if (!rootPath) throw new WorkbenchError('首次从文件夹收件需要先选择案卷根目录')
        root = resolve(String(rootPath))
        if (!isAbsolute(String(rootPath)) || !existsSync(root) || !statSync(root).isDirectory()) throw new WorkbenchError('案卷根目录不可用，请重新选择')
      }
      let item = caseId ? get('cases', caseId, '案件') : state.cases.find(row => row.name === label || row.shortName === label)
      let createdCase = false
      if (!item) {
        item = {
          id: idOf('case'), name: text(caseName || label, '项目名称'), shortName: (caseName || label).slice(0, 18),
          caseNo: '', plaintiff: '', defendant: '', ourSide: '', client: [], counterparties: [], serviceScope: [],
          court: '', lawyer: '本人', stage: kind === '非诉' ? '非诉' : '立案准备', kind: kind === '非诉' ? '非诉' : '诉讼', lifecycleStatus: '办理中',
          folders: [], createdAt: stamp(), demoWorkspacePath: '',
        }
        state.cases.unshift(item)
        createdCase = true
        item.intakeState = 'pending'
      }
      // A dropped folder whose path is known is bound in place, even when the
      // case used to point at a copy: the real folder wins.
      const resolvedProvided = providedFolder && basename(providedFolder) === safeName
        ? providedFolder
        : providedFolder && existsSync(join(providedFolder, safeName)) && statSync(join(providedFolder, safeName)).isDirectory()
          ? join(providedFolder, safeName)
          : providedFolder
      const previousDir = state.settings.caseFolders?.[item.id] || item.demoWorkspacePath || ''
      let caseDir = resolvedProvided || previousDir
      if (!caseDir) {
        const dirName = safeSegment(item.shortName || item.name || safeName)
        caseDir = basename(root) === dirName ? root : join(root, dirName)
        if (!insideDirectory(root, caseDir)) throw new WorkbenchError('案卷位置超出了所选根目录')
        mkdirSync(caseDir, { recursive: true })
      }
      if (!state.settings.rootPath && root) state.settings.rootPath = root
      state.settings.caseFolders = { ...(state.settings.caseFolders ?? {}), [item.id]: caseDir }
      item.demoWorkspacePath = caseDir
      item.folders = [{ path: caseDir, kind: 'local', primary: true }]
      const { repointed, kept } = repointArchived(item.id, previousDir, caseDir)
      const adoption = resolvedProvided ? adoptFolderMaterials(item.id, label, caseDir) : { adopted: 0, pointed: 0, kept: 0 }
      const moved = repointed + adoption.pointed
      const rebound = Boolean(previousDir && resolve(previousDir) !== resolve(caseDir))
      // Describe the outcome (a case was registered / rebound), not the file
      // mechanics behind it.
      const action = createdCase ? '登记新案件' : rebound ? '改绑项目文件夹' : ''
      const note = [action, moved ? `整理 ${moved} 份材料` : ''].filter(Boolean).join('，')
      if (note) addLog(item.id, note, '工作台', { kind: 'progress' })
      return {
        caseId: item.id, caseShortName: item.shortName, caseDir, createdCase,
        rootPath: root || '', boundExistingFolder: Boolean(resolvedProvided),
        previousDir, repointed, adopted: adoption.adopted, pointed: adoption.pointed, keptDocuments: kept + adoption.kept,
      }
    },

    /**
     * Copy one file from a dropped folder into the case's real directory,
     * keeping the folder's relative structure under a dated intake batch.
     */
    importFolderFile({ caseId, folderName = '', relativePath = '', name = '', mime = 'application/octet-stream', contentBase64 = '', batchId = '' }) {
      const item = get('cases', caseId, '案件')
      const caseDir = state.settings.caseFolders?.[item.id]
      if (!caseDir) throw new WorkbenchError('这个项目还没有绑定本地文件夹，请重新拖入文件夹并选择案卷根目录')
      const filename = safeSegment(basename(text(name, '文件名')))
      const parts = safeRelativeParts(relativePath || filename)
      const folder = folderName ? safeSegment(folderName) : ''
      const trimmed = folder && parts[0] === folder ? parts.slice(1) : parts
      const relative = [...trimmed.slice(0, -1), filename]
      const data = Buffer.from(String(contentBase64), 'base64')
      if (!data.length) throw new WorkbenchError('上传文件为空')
      if (data.length > 20 * 1024 * 1024) throw new WorkbenchError(`「${filename}」超过 20 MB`)
      const sha256 = createHash('sha256').update(data).digest('hex')
      const batch = String(batchId || idOf('batch'))
      const label = `${dayShanghai()}-收件-${batch.slice(-8)}`
      const targetDir = join(caseDir, label, ...relative.slice(0, -1))
      if (!insideDirectory(caseDir, targetDir)) throw new WorkbenchError('收件位置超出了项目文件夹')
      mkdirSync(targetDir, { recursive: true })
      const target = join(targetDir, filename)
      if (existsSync(target) && createHash('sha256').update(readFileSync(target)).digest('hex') !== sha256) {
        throw new WorkbenchError(`「${filename}」在项目文件夹里已存在且内容不同，未覆盖`)
      }
      if (!existsSync(target)) {
        const tempTarget = `${target}.${process.pid}.${Date.now()}.tmp`
        try {
          const fd = openSync(tempTarget, 'wx', 0o600)
          try { writeFileSync(fd, data); fsyncSync(fd) } finally { closeSync(fd) }
          renameSync(tempTarget, target)
          pendingFileCreates.push(target)
        } catch (error) { rmSync(tempTarget, { force: true }); throw error }
      }
      const existing = state.documents.find(doc => doc.caseId === item.id && doc.archivedPath === target)
      if (existing) return { documentId: existing.id, path: target, caseId: item.id, duplicate: true, archiveStatus: existing.archiveStatus }
      const document = {
        id: idOf('doc'), caseId: item.id, name: filename, mime: String(mime || 'application/octet-stream'), sha256,
        sourceUrl: '', receivedAt: dayShanghai(), stage: '', stageId: null, category: '', documentType: '',
        relativePath: relative.join('/'), inboxPath: null, archivedPath: target, archiveOwned: true,
        originalPath: null, originalMoved: false, createdInboxCopy: false,
        batchId: batch, batchLabel: label, archiveStatus: '已收件到项目文件夹', extractionStatus: '待处理', note: '',
      }
      state.documents.unshift(document)
      return { documentId: document.id, path: target, caseId: item.id, archiveStatus: document.archiveStatus }
    },

    /**
     * Register a file that already lives inside a bound project folder. No copy:
     * the record points at the original file so "打开所在文件夹" opens the real
     * location.
     */
    registerFolderFile({ caseId, relativePath = '', name = '', mime = 'application/octet-stream', size = 0, batchId = '' }) {
      const item = get('cases', caseId, '案件')
      const caseDir = state.settings.caseFolders?.[item.id]
      if (!caseDir) throw new WorkbenchError('这个项目还没有绑定本地文件夹')
      const filename = safeSegment(basename(text(name, '文件名')))
      const relative = safeRelativeParts(relativePath || filename)
      const target = join(caseDir, ...relative)
      if (!insideDirectory(caseDir, target)) throw new WorkbenchError('文件位置超出了项目文件夹')
      if (!existsSync(target) || !statSync(target).isFile()) throw new WorkbenchError(`在项目文件夹里没有找到「${filename}」`)
      const existing = state.documents.find(doc => doc.caseId === item.id && doc.archivedPath === target)
      if (existing) return { documentId: existing.id, path: target, caseId: item.id, duplicate: true }
      const document = {
        id: idOf('doc'), caseId: item.id, name: filename, mime: String(mime || 'application/octet-stream'), sha256: '',
        sourceUrl: '', receivedAt: dayShanghai(), stage: '', stageId: null, category: '项目材料', documentType: '',
        relativePath: relative.join('/'), inboxPath: null, archivedPath: target, archiveOwned: false,
        originalPath: null, originalMoved: false, createdInboxCopy: false,
        batchId: batchId || idOf('batch'), batchLabel: '绑定项目文件夹', archiveStatus: '已绑定项目文件夹', extractionStatus: '待处理', note: '',
      }
      state.documents.unshift(document)
      return { documentId: document.id, path: target, caseId: item.id, archiveStatus: document.archiveStatus }
    },

    /**
     * Register a local file (by absolute path) sent through the conversation,
     * copying it into the inbox like a normal upload.
     */
    ingestLocalFile({ path, caseId = null, name = '', category = '', documentType = '', stage = '', stageId = null, receivedAt = dayShanghai() }) {
      const sourcePath = resolve(text(path, '文件路径'))
      if (!isAbsolute(String(path)) || !existsSync(sourcePath) || !statSync(sourcePath).isFile()) throw new WorkbenchError('本机找不到这个文件，请确认路径')
      const filename = safeSegment(basename(text(name || basename(sourcePath), '文件名')))
      if (caseId) get('cases', caseId, '案件')
      const data = readFileSync(sourcePath)
      if (data.length > 20 * 1024 * 1024) throw new WorkbenchError('单个文件不能超过 20 MB')
      const sha256 = createHash('sha256').update(data).digest('hex')
      const duplicate = state.documents.find(doc => doc.sha256 === sha256 && doc.caseId === caseId && doc.name === filename)
      if (duplicate) return { duplicate: true, documentId: duplicate.id, caseId: duplicate.caseId, archiveStatus: duplicate.archiveStatus, path: duplicate.archivedPath }
      mkdirSync(fileRoot, { recursive: true })
      const ext = extname(filename).replace(/[^.a-zA-Z0-9]/g, '').slice(0, 12)
      const inboxPath = join(fileRoot, `${sha256}${ext}`)
      let createdInboxCopy = false
      if (!existsSync(inboxPath)) {
        const temp = `${inboxPath}.${process.pid}.tmp`
        try {
          const fd = openSync(temp, 'wx', 0o600)
          try { writeFileSync(fd, data); fsyncSync(fd) } finally { closeSync(fd) }
          renameSync(temp, inboxPath)
          pendingFileCreates.push(inboxPath)
          createdInboxCopy = true
        } catch (error) { rmSync(temp, { force: true }); throw error }
      }
      const document = {
        id: idOf('doc'), caseId, name: filename, mime: 'application/octet-stream', sha256,
        sourceUrl: '', receivedAt, stage: stage || '', stageId: stageId || null, category: category || '', documentType: documentType || '',
        relativePath: filename, inboxPath, archivedPath: null, originalPath: sourcePath, originalMoved: false, createdInboxCopy,
        batchId: idOf('batch'), batchLabel: '对话接收',
        archiveStatus: caseId ? '待归档' : '待确认案件', extractionStatus: '待处理', note: '',
      }
      state.documents.unshift(document)
      return { documentId: document.id, caseId, archiveStatus: document.archiveStatus, hasOriginalPath: true }
    },

    /**
     * Extract readable text from a received document locally: PDF via
     * pdftotext (OCR fallback via tesseract), Word via textutil, images via
     * tesseract. The text is stored on the document for the agent to turn into
     * a structured review draft.
     */
    extractDocumentText({ documentId }) {
      const document = get('documents', documentId, '文件')
      const file = document.archivedPath || document.inboxPath
      if (!file || !existsSync(file)) throw new WorkbenchError('这份材料目前没有可定位的原件')
      const ext = extname(file).toLowerCase()
      let text = ''
      if (ext === '.pdf') {
        text = runTool('pdftotext', ['-layout', file, '-'])
        if (!text.trim()) text = ocrPdfText(file)
      } else if (['.docx', '.doc', '.rtf', '.txt'].includes(ext)) {
        text = ext === '.txt' ? readFileSync(file, 'utf8') : runTool('textutil', ['-convert', 'txt', '-stdout', file])
      } else if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.tif', '.tiff'].includes(ext)) {
        text = runTool('tesseract', [file, '-', '-l', 'chi_sim+eng'])
      }
      const cleaned = String(text || '').replace(/\u0000/g, '').trim()
      if (!cleaned) throw new WorkbenchError('没有提取到可识别文字（可能是扫描件、图片，或本机缺少 OCR 组件）')
      document.extractedText = cleaned.slice(0, 200000)
      document.extractionStatus = '已提取文字'
      return { documentId: document.id, name: document.name, length: cleaned.length, text: cleaned.slice(0, 8000) }
    },

    /**
     * One-off migration: every existing material that still lives only in the
     * workbench inbox but carries a folder path is moved into a real case
     * directory named after its top-level folder. Idempotent; already copied
     * files are skipped.
     */
    backfillFolderIntake({ rootPath = '', dryRun = false } = {}, caller = 'user', hooks = {}) {
      let root = state.settings.rootPath
      if (!root) {
        if (!rootPath) throw new WorkbenchError('补档需要先选择案卷根目录')
        root = resolve(String(rootPath))
        if (!isAbsolute(String(rootPath)) || !existsSync(root) || !statSync(root).isDirectory()) throw new WorkbenchError('案卷根目录不可用，请重新选择')
      }
      const groups = new Map()
      for (const doc of state.documents) {
        const parts = safeRelativeParts(doc.relativePath || '')
        if (parts.length < 2) continue
        if (doc.archivedPath && existsSync(doc.archivedPath)) continue
        if (!groups.has(parts[0])) groups.set(parts[0], [])
        groups.get(parts[0]).push({ doc, parts })
      }
      const label = `${dayShanghai()}-收件-补档`
      const report = { root, dryRun: Boolean(dryRun), cases: [], copied: 0, skipped: 0, reassigned: 0, failures: [] }
      for (const [folder, rows] of groups) {
        const entry = { folder, caseId: null, createdCase: false, caseDir: '', documents: rows.length, copied: 0, skipped: 0, failures: [] }
        if (dryRun) { report.cases.push(entry); continue }
        let binding
        try { binding = ops.prepareFolderImport({ folderName: folder, rootPath: root }) }
        catch (error) { entry.failures.push(error.message); report.failures.push(`${folder}：${error.message}`); report.cases.push(entry); continue }
        entry.caseId = binding.caseId
        entry.createdCase = binding.createdCase
        entry.caseDir = binding.caseDir
        let position = 0
        for (const { doc, parts } of rows) {
          position += 1
          hooks?.onProgress?.({ folder, index: position, total: rows.length, name: doc.name, copied: entry.copied, skipped: entry.skipped })
          if (!doc.inboxPath || !existsSync(doc.inboxPath)) { entry.failures.push(`${doc.name}：工作台中没有可用的收件副本`); report.failures.push(`${folder}/${doc.name}：缺少收件副本`); continue }
          const targetDir = join(binding.caseDir, label, ...parts.slice(0, -1).slice(1))
          const target = join(targetDir, safeSegment(basename(doc.name)))
          try {
            if (!insideDirectory(binding.caseDir, targetDir)) throw new WorkbenchError('目标目录超出项目文件夹')
            mkdirSync(targetDir, { recursive: true })
            const sourceSha = createHash('sha256').update(readFileSync(doc.inboxPath)).digest('hex')
            if (existsSync(target)) {
              if (createHash('sha256').update(readFileSync(target)).digest('hex') !== sourceSha) throw new WorkbenchError('目标位置已有同名但内容不同的文件，未覆盖')
              entry.skipped += 1
              report.skipped += 1
            } else {
              const tempTarget = `${target}.${process.pid}.${Date.now()}.tmp`
              const fd = openSync(tempTarget, 'wx', 0o600)
              try { writeFileSync(fd, readFileSync(doc.inboxPath)); fsyncSync(fd) } finally { closeSync(fd) }
              renameSync(tempTarget, target)
              pendingFileCreates.push(target)
              entry.copied += 1
              report.copied += 1
            }
            if (doc.caseId && doc.caseId !== binding.caseId) report.reassigned += 1
            doc.caseId = binding.caseId
            doc.archivedPath = target
            doc.archiveOwned = true
            doc.archiveStatus = '已收件到项目文件夹'
            doc.batchLabel = label
          } catch (error) {
            entry.failures.push(`${doc.name}：${error.message}`)
            report.failures.push(`${folder}/${doc.name}：${error.message}`)
          }
        }
        addLog(binding.caseId, `整理 ${entry.copied} 份材料到本案`, '工作台', { kind: 'progress' })
        report.cases.push(entry)
      }
      return report
    },

    ingestFile({ name, relativePath = '', mime = 'application/octet-stream', contentBase64, caseId = null, sourceUrl = '', receivedAt = dayShanghai(), stage = '', stageId = null, category = '', batchId = '', documentType = '', originalPath = '', folderImportName = '' }) {
      const filename = safeSegment(basename(text(name, '文件名')))
      const importedParts = safeRelativeParts(relativePath || filename)
      const safeRelativePath = [...importedParts.slice(0, -1), filename].join('/') || filename
      const data = Buffer.from(String(contentBase64 ?? ''), 'base64')
      if (!data.length) throw new WorkbenchError('上传文件为空')
      if (data.length > 20 * 1024 * 1024) throw new WorkbenchError('单个文件不能超过 20 MB')
      const sha256 = createHash('sha256').update(data).digest('hex')
      const resolvedOriginalPath = originalPath ? resolve(String(originalPath)) : ''
      if (originalPath) {
        if (!isAbsolute(String(originalPath)) || !existsSync(resolvedOriginalPath) || !statSync(resolvedOriginalPath).isFile()) throw new WorkbenchError('选择的原文件路径不可用，文件仍保留在原位置')
        if (createHash('sha256').update(readFileSync(resolvedOriginalPath)).digest('hex') !== sha256) throw new WorkbenchError('原文件内容与上传内容不一致，未移动原文件')
      }
      const duplicate = state.documents.find(doc => doc.sha256 === sha256 && doc.caseId === caseId && doc.name === filename && (doc.relativePath || doc.name) === safeRelativePath && (!resolvedOriginalPath || resolve(doc.originalPath || '') === resolvedOriginalPath))
      if (duplicate) return { duplicate: true, documentId: duplicate.id, caseId: duplicate.caseId, archiveStatus: duplicate.archiveStatus, path: duplicate.archivedPath }
      if (caseId) get('cases', caseId, '案件')
      const linkedStage = resolveStageLink(caseId, stageId, stage)
      validDay(receivedAt, '接收日期')
      mkdirSync(fileRoot, { recursive: true })
      const ext = extname(filename).replace(/[^.a-zA-Z0-9]/g, '').slice(0, 12)
      const inboxPath = join(fileRoot, `${sha256}${ext}`)
      let createdInboxCopy = false
      if (!existsSync(inboxPath)) {
        const temp = `${inboxPath}.${process.pid}.tmp`
        try {
          const fd = openSync(temp, 'wx', 0o600)
          try { writeFileSync(fd, data); fsyncSync(fd) } finally { closeSync(fd) }
        renameSync(temp, inboxPath)
        pendingFileCreates.push(inboxPath)
        createdInboxCopy = true
        } catch (error) { rmSync(temp, { force: true }); throw error }
      }
      const document = {
        id: idOf('doc'), caseId, name: filename, mime, sha256, sourceUrl: String(sourceUrl || ''),
        receivedAt, stage: linkedStage?.stage || stage || '', stageId: linkedStage?.id || null, category: category || (documentType === 'invoice' ? '授权委托材料' : ''), documentType: documentType || '', relativePath: safeRelativePath, inboxPath, archivedPath: null,
        originalPath: resolvedOriginalPath || null, originalMoved: false, createdInboxCopy,
        batchId: batchId || idOf('batch'), batchLabel: '接收材料',
        archiveStatus: caseId ? '待归档' : '待确认案件', extractionStatus: '待处理', note: '',
        ...(folderImportName ? { folderImportName: safeSegment(folderImportName), category: '项目材料', batchLabel: safeSegment(folderImportName) } : {}),
      }
      state.documents.unshift(document)
      if (sourceUrl) {
        const source = state.sources.find(item => item.url === sourceUrl || item.id === sourceUrl || item.operationId === sourceUrl)
        if (source) { source.status = '文件已接收'; source.documentId = document.id; source.updatedAt = stamp() }
      }
      const hasCaseDirectory = Boolean(caseId && caseDirectory(get('cases', caseId, '案件'), state.settings))
      const archiveResult = caseId && hasCaseDirectory ? archiveToCase(document) : null
      return { documentId: document.id, archiveStatus: document.archiveStatus, extractionStatus: document.extractionStatus, needsDirectory: Boolean(caseId && !hasCaseDirectory), hasOriginalPath: Boolean(resolvedOriginalPath), movedOriginal: Boolean(document.originalMoved), ...(document.archivedPath ? { path: document.archivedPath } : {}), ...(archiveResult?.duplicate ? { duplicate: true } : {}) }
    },

    archiveDocument({ id, caseId, stage, stageId = null, category, documentType, contractDirectory, remember = false }) {
      const document = get('documents', id, '文件')
      if (caseId) get('cases', caseId, '案件')
      const previousCase = document.caseId
      const targetCaseId = caseId || document.caseId
      if (caseId) document.caseId = caseId
      if (!document.caseId) throw new WorkbenchError('请先确定文件所属案件')
      if (caseId && previousCase && previousCase !== caseId && !stage && !stageId && document.stageId) {
        const oldStage = state.stages.find(row => row.id === document.stageId)
        if (oldStage?.caseId !== caseId) document.stageId = null
      }
      if (stage || stageId) {
        const linkedStage = resolveStageLink(targetCaseId, stageId, stage)
        document.stage = linkedStage?.stage || (stage ? (STAGES.includes(stage) ? stage : text(stage, '办理阶段')) : document.stage)
        document.stageId = linkedStage?.id || null
      }
      if (category) document.category = CATEGORIES.includes(category) ? category : text(category, '材料类型')
      if (documentType) document.documentType = text(documentType, '文种')
      if (contractDirectory) {
        const item = get('cases', document.caseId, '案件')
        const root = caseDirectory(item, state.settings)
        if (!root || !insideDirectory(root, verifiedFolder(contractDirectory))) throw new WorkbenchError('请选择本案目录内的文件夹')
        
      }
      const oldPath = document.archivedPath
      const ownedCopy = oldPath && document.archiveOwned && !document.originalMoved
      const result = archiveToCase(document, contractDirectory)
      if (remember && result.archived && document.documentType === 'invoice') get('cases', document.caseId, '案件').invoiceDirectory = dirname(result.path)
      if (!result.archived && oldPath && previousCase !== document.caseId) throw new WorkbenchError('请先确定目标案件的合同位置，文件仍在原案')
      if (ownedCopy && oldPath !== document.archivedPath && !state.documents.some(other => other.id !== id && other.archivedPath === oldPath)) {
        if (!existsSync(oldPath) || createHash('sha256').update(readFileSync(oldPath)).digest('hex') !== document.sha256) throw new WorkbenchError('原归档副本已变化，请核实后再移动')
        pendingFileDeletes.push(oldPath)
      }
      return result
    },

    retryArchiveDocument({ id }) {
      const document = get('documents', id, '文件')
      if (document.archivedPath && existsSync(document.archivedPath)) return { archived: true, duplicate: true, path: document.archivedPath }
      return archiveToCase(document)
    },

    assignDocument({ id, caseId, stage, stageId, category }) {
      return ops.archiveDocument({ id, caseId, stage, stageId, category })
    },

    startDocumentExtraction({ documentId, caseId = null, kind, extracted = {}, sourceOperationId = '' }) {
      const document = get('documents', documentId, '文件')
      const existing = state.previews.find(row => row.documentId === documentId && row.documentKind === kind && row.status !== 'dismissed')
      if (existing) return { previewId: existing.id, duplicate: true, status: existing.status }
      const allowed = ['payment_notice', 'preservation_notice', 'preservation_result', 'summons', 'summons_change', 'judgment']
      if (!allowed.includes(kind)) throw new WorkbenchError('文书类型需为缴费通知、保全通知、保全结果、传票或判决书')
      const targetCaseId = caseId || document.caseId || null
      if (caseId && document.caseId && caseId !== document.caseId) throw new WorkbenchError('原件属于另一案件，请先更正文件归属')
      if (targetCaseId) get('cases', targetCaseId, '案件')
      document.extractionStatus = '待用户核对'
      const preview = {
        id: idOf('pv'), kind: 'documentExtraction', documentKind: kind, title: `核对提取结果：${document.name}`,
        documentId, fileName: document.name, caseId: targetCaseId, extracted: clone(extracted),
        isReschedule: Boolean(extracted.isReschedule || kind === 'summons_change'),
        sourceOperationId: sourceOperationId || null, status: 'pending', createdAt: stamp(),
      }
      state.previews.unshift(preview)
      return { previewId: preview.id, needsConfirmation: true }
    },

    /**
     * One call for a document the agent has already read: file it under the
     * case it belongs to and create the pending extraction draft. The draft
     * still needs the user's confirmation before hearings, deadlines or
     * preservation records are written.
     */
    intakeDocument({ documentId, caseId = null, kind, extracted = {}, sourceOperationId = '' }) {
      const document = get('documents', documentId, '文件')
      const targetCaseId = caseId || document.caseId || null
      if (!targetCaseId) throw new WorkbenchError('请先确定这份材料属于哪个项目')
      get('cases', targetCaseId, '案件')
      const moved = document.caseId === targetCaseId ? 0 : ops.assignDocumentsToCase({ caseId: targetCaseId, documentIds: [documentId] }).assigned
      const draft = ops.startDocumentExtraction({ documentId, caseId: targetCaseId, kind, extracted, sourceOperationId })
      return { caseId: targetCaseId, assigned: moved, previewId: draft.previewId, duplicate: Boolean(draft.duplicate), needsConfirmation: true }
    },

    updatePreview({ id, patch = {} }) {
      const preview = get('previews', id, '待确认结果')
      if (preview.status !== 'pending') throw new WorkbenchError('这条结果不可编辑')
      if (preview.kind !== 'documentExtraction') throw new WorkbenchError('这类结果不可编辑')
      if (patch.caseId !== undefined) { if (patch.caseId) get('cases', patch.caseId, '案件'); preview.caseId = patch.caseId || null }
      if (patch.hearingTargetId !== undefined) preview.hearingTargetId = patch.hearingTargetId || null
      if (patch.isReschedule !== undefined) preview.isReschedule = Boolean(patch.isReschedule)
      if (patch.extracted && typeof patch.extracted === 'object') preview.extracted = { ...preview.extracted, ...clone(patch.extracted) }
      return { updated: true }
    },

    confirmPreview({ id }) {
      const preview = get('previews', id, '待确认结果')
      if (preview.kind === 'documentExtraction' && preview.status === 'confirmed') return { confirmed: true, duplicate: true, documentId: preview.documentId, caseId: preview.caseId }
      if (preview.status !== 'pending' || preview.kind !== 'documentExtraction') throw new WorkbenchError('这条结果已处理或不属于文书提取')
      if (!preview.caseId) throw new WorkbenchError('请先选择唯一的所属案件')
      const caseItem = get('cases', preview.caseId, '案件')
      const document = get('documents', preview.documentId, '原始文件')
      if (document.caseId && document.caseId !== caseItem.id) throw new WorkbenchError('原件案件已变更，请核对来源及归属')
      const facts = preview.extracted ?? {}
      if (facts.caseNo && caseItem.caseNo && facts.caseNo.trim() !== caseItem.caseNo.trim()) throw new WorkbenchError('提取案号与案件案号不一致，请先核对')
      document.caseId = caseItem.id
      document.extractionStatus = '已确认'
      document.extracted = clone(facts)
      document.documentType = preview.documentKind
      if (facts.court && !caseItem.court) caseItem.court = facts.court
      if (preview.documentKind === 'preservation_notice' || preview.documentKind === 'preservation_result') {
        const items = Array.isArray(facts.properties) ? facts.properties : []
        if (!items.length) throw new WorkbenchError('保全文书至少需要一项具体财产或账户')
        for (const item of items) {
          const stageId = item.stageId || facts.stageId || null
          if (stageId) {
            const stage = get('stages', stageId, '程序阶段')
            if (stage.caseId !== caseItem.id) throw new WorkbenchError('保全记录所选程序阶段不属于当前项目')
          }
          const rawCaseNumbers = Array.isArray(item.caseNumbers) ? item.caseNumbers : (Array.isArray(facts.caseNumbers) ? facts.caseNumbers : [])
          const caseNumbers = rawCaseNumbers.map(row => ({
            type: typeof row?.type === 'string' ? row.type.trim() : '',
            number: typeof row?.number === 'string' ? row.number.trim() : '',
          })).filter(row => row.type && row.number)
          const rawContacts = Array.isArray(item.contacts) ? item.contacts : facts.contacts
          const contacts = normalizeContacts(rawContacts)
          const materials = [...new Set((Array.isArray(item.materials) ? item.materials : (Array.isArray(facts.materials) ? facts.materials : [])).map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
          state.preservations.push({
            id: idOf('preservation'), caseId: caseItem.id, stageId, target: text(item.property, '财产项目'),
            measure: item.measure || '', result: item.actualResult || '', amount: item.amount || null,
            startDate: optionalDay(item.executionStartDate, '实际执行日期'), endDate: optionalDay(item.expiryDate, '保全到期日'),
            docDate: optionalDay(facts.docDate, '文书落款日期'), executionDate: optionalDay(item.executionDate, '执行日期'),
            sourceDocumentId: document.id, sourceLocation: item.sourceLocation || '',
            direction: item.direction || facts.direction || '', caseNumbers, contacts, materials,
            status: preview.documentKind === 'preservation_notice' ? '保全中' : (item.actualResult ? '已执行' : '待核实'),
          })
        }
      } else if (preview.documentKind === 'summons' || preview.documentKind === 'summons_change') {
        if (!facts.hearingDate) throw new WorkbenchError('请根据传票补充开庭日期')
        if (facts.hearingTime) optionalDateTime(facts.hearingDate + 'T' + facts.hearingTime, '开庭时间')
        const judgePhones = [...new Set([...(Array.isArray(facts.judgePhones) ? facts.judgePhones : []), ...(facts.judgePhone ? [facts.judgePhone] : [])].map(phone => typeof phone === 'string' ? phone.trim() : '').filter(Boolean))]
        {
          const hearingDate = validDay(facts.hearingDate, '开庭日期')
          const hearingTime = facts.hearingTime || ''
          const contacts = normalizeContacts(facts.contacts)
          if (!contacts.length && (facts.judge || judgePhones.length)) contacts.push({ name: facts.judge || '', role: '承办法官', phones: judgePhones })
          const linkedStage = resolveStageLink(caseItem.id, facts.stageId || null, '')
          if (linkedStage && contacts.length) linkedStage.contacts = contacts
          const changed = preview.documentKind === 'summons_change' || preview.isReschedule
          if (changed) {
            if (!preview.hearingTargetId) throw new WorkbenchError('请先选定这份改期通知对应的已有庭审')
            const hearing = get('hearings', preview.hearingTargetId, '原庭审')
            if (hearing.caseId !== caseItem.id) throw new WorkbenchError('改期通知所选庭审不属于当前案件')
            const previous = { date: hearing.date, time: hearing.time || '', place: hearing.place || '', court: hearing.court || '', summonsFile: hearing.summonsFile || '', sourceDocumentId: hearing.sourceDocumentId || null, preservedAt: stamp() }
            hearing.rescheduleHistory = [...(hearing.rescheduleHistory || []), previous]
            hearing.date = hearingDate; hearing.time = hearingTime; hearing.place = facts.place || ''; hearing.court = facts.court || caseItem.court || ''; hearing.judge = facts.judge || hearing.judge || ''; hearing.contacts = contacts.length ? contacts : (hearing.contacts || []); hearing.summonsFile = document.name; hearing.sourceDocumentId = document.id
            hearing.lastChangeDocumentId = document.id
          } else {
            state.hearings.push({ id: idOf('hearing'), caseId: caseItem.id, date: hearingDate, time: hearingTime, place: facts.place || '', court: facts.court || caseItem.court || '', judge: facts.judge || '', contacts, stageId: linkedStage?.id || null, summonsFile: document.name, sourceDocumentId: document.id, rescheduleHistory: [] })
          }
        }
        if (facts.judge) caseItem.judge = facts.judge
        if (facts.judgePhone) caseItem.judgePhone = facts.judgePhone
        if (judgePhones.length) caseItem.judgePhones = judgePhones
      } else if (preview.documentKind === 'judgment') {
        if (facts.result) caseItem.judgmentSummary = facts.result
        const servedDate = optionalDay(facts.servedDate, '送达日期')
        let appealDate = null
        let appealRule = facts.rule || ''
        let appealCaveat = facts.caveat || ''
        if (facts.appealDeadline) {
          appealDate = validDay(facts.appealDeadline, '上诉期限')
          appealRule = facts.rule || appealRule
        } else if (servedDate) {
          const candidate = candidateAppealDeadline(servedDate)
          appealDate = candidate.date
          appealRule = `自送达日 ${servedDate} 次日起算十五日`
          appealCaveat = candidate.caveats.join('；')
        }
        if (appealDate) {
          state.deadlines.push({ id: idOf('dl'), caseId: caseItem.id, title: '上诉期届满', kind: '上诉期', date: appealDate, status: '待核实', sourceDocumentId: document.id, basis: { servedDate, docDate: optionalDay(facts.docDate, '文书落款日期'), rule: appealRule, evidence: facts.evidence || '' }, note: appealCaveat || '确认后仍需核实期限依据' })
        }
      } else if (preview.documentKind === 'payment_notice') {
        const due = optionalDay(facts.paymentDeadline, '缴费截止日期')
        const taskResult = ops.addTask({
          title: '跟进客户缴费', level: 'task', caseId: caseItem.id,
          due, waitingOn: '客户缴费',
        })
        const task = get('tasks', taskResult.taskId, '缴费跟进任务')
        if (due) state.deadlines.push({ id: idOf('dl'), caseId: caseItem.id, title: '缴费期限', kind: '缴费', date: due, status: '已确认', sourceDocumentId: document.id, taskId: task.id, basis: { rule: facts.startBasis || '文书载明', evidence: facts.evidence || '' } })
        task.paymentDocumentId = document.id
        task.paymentDeadlineEvidence = String(facts.evidence || '')
        task.paymentPeriod = String(facts.paymentPeriod || '')
        task.paymentStartBasis = String(facts.startBasis || '')
        addLog(caseItem.id, `收到缴费通知，已建立客户缴费跟进${due ? `（截止 ${due}）` : '（截止日待核对）'}`)
      }
      addLog(caseItem.id, `确认文书提取：${document.name}`)
      preview.status = 'confirmed'; preview.resolvedAt = stamp()
      return { confirmed: true, caseId: caseItem.id, documentId: document.id }
    },

    dismissPreview({ id }) {
      const preview = get('previews', id, '待确认结果')
      if (preview.status !== 'pending') throw new WorkbenchError('这条结果已处理')
      if (preview.kind !== 'documentExtraction') throw new WorkbenchError('这类结果不能在这里放弃')
      preview.status = 'dismissed'; preview.resolvedAt = stamp()
      const document = state.documents.find(row => row.id === preview.documentId)
      if (document) document.extractionStatus = '已放弃提取'
      return { dismissed: true }
    },

    restoreBackup({ backup }) {
      if (!backup?.state || !Array.isArray(backup.state.tasks) || !Array.isArray(backup.state.cases)) throw new WorkbenchError('备份格式无效')
      state = normalizeState(backup.state)
      history = []; cursor = 0
      requestReceipts = []; deliveredReminders = {}
      return { restored: true }
    },

    resetSample() {
      state = normalizeState(createSampleState()); history = []; cursor = 0
      requestReceipts = []; deliveredReminders = {}
      return { reset: true }
    },

    undoChange({ changeId }) {
      const entry = history.find(row => row.id === changeId)
      if (!entry) throw new WorkbenchError('这条操作记录已不在可撤回范围内，请打开对应记录核对')
      if (entry.op === 'undoChange') throw new WorkbenchError('这条记录已是撤回结果')
      const removedTasks = entry.after.tasks.filter(row => !entry.before.tasks.some(beforeRow => beforeRow.id === row.id))
      for (const task of removedTasks) {
        if (state.tasks.some(row => row.parentId === task.id && row.id !== task.id)) throw new WorkbenchError(`「${task.title}」下面已经有步骤，不能直接撤回`) 
      }
      state = normalizeState(applyEntryDelta(state, entry.after, entry.before))
      entry.undoneAt = stamp()
      return { undone: true, summary: entry.summary, changeId: entry.id }
    },
  }

  setChangeLog()
  const persistAtStartup = () => {
    if (!persistPath || !existsSync(persistPath) || (persistMigratedState && !recoveryError)) persist()
  }
  persistAtStartup()

  return {
    snapshot: () => ({ rev, state: recoveryError ? { ...state, storageError: recoveryError } : state }),
    revision: () => rev,
    folderFor({ documentId, caseId }) {
      if (documentId) {
        const doc = get('documents', documentId, '材料')
        const file = doc.archivedPath || doc.inboxPath
        if (!file || !existsSync(file)) throw new WorkbenchError('这份材料目前只有登记记录，尚无可定位的原件')
        return verifiedFolder(dirname(file))
      }
      const item = get('cases', caseId, '案件')
      return verifiedFolder(caseDirectory(item, state.settings) || item.demoWorkspacePath)
    },
    backup() {
      if (recoveryError) throw new WorkbenchError(recoveryError)
      return { schemaVersion: 2, exportedAt: stamp(), state: withoutViewState(state) }
    },
    deliverReminders(send, localStamp = stamp()) {
      if (recoveryError || !state.settings.desktopReminders || localStamp.slice(11) < state.settings.reminderTime) return
      const day = localStamp.slice(0, 10)
      for (const row of remindersForDay(state, day)) {
        const key = [day, row.id, row.date, row.title].join('|')
        if (deliveredReminders[key]) continue
        send(row)
        deliveredReminders[key] = localStamp
        for (const old of Object.keys(deliveredReminders)) if (old.slice(0,10) < addDays(day,-90)) delete deliveredReminders[old]
        persist()
      }
    },
    run(op, args = {}, caller = 'user', requestId = '', hooks = {}) {
      if (!Object.hasOwn(ops, op)) throw new WorkbenchError(`未知操作：${op}`)
      if (caller !== 'user' && USER_ONLY.has(op)) throw new WorkbenchError('这一步必须由用户在工作台中完成')
      if (recoveryError && !['restoreBackup', 'resetSample'].includes(op)) throw new WorkbenchError(recoveryError)
      const signature = requestId ? createHash('sha256').update(JSON.stringify([op,args])).digest('hex') : ''
      const previousReceipts = requestReceipts
      if (requestId) {
        const received = requestReceipts.find(row => row.id === requestId)
        if (received?.signature === signature) return clone(received.result)
        if (received) throw new WorkbenchError('同一请求的内容已改变，请重新提交')
      }
      const before = withoutViewState(state)
      const previousHistory = clone(history)
      const previousCursor = cursor
      const previousRecoveryError = recoveryError
      pendingFileDeletes = []
      pendingFileCreates = []
      pendingOriginalMoves = []
      pendingFileRestores = []
      const restoredFiles = []
      try {
        const result = ops[op](args, caller, hooks)
        if (op === 'restoreBackup' || op === 'resetSample') recoveryError = null
        const changed = JSON.stringify(before) !== JSON.stringify(withoutViewState(state))
        const change = op !== 'restoreBackup' && op !== 'resetSample' && changed ? record(op, args, result, before, caller) : null
        setChangeLog()
        commitPlannedFileMoves(restoredFiles)
        const response = change ? { ...result, changeId: change.id, changeSummary: change.summary } : result
        if (requestId) requestReceipts = [...requestReceipts.slice(-99), { id: requestId, signature, result: response }]
        persist()
        const cleanupWarnings = cleanupPlannedFileCopies()
        clearPendingFilePlan()
        rev += 1
        return change ? { ...result, changeId: change.id, changeSummary: change.summary, ...(cleanupWarnings.length ? { cleanupWarning: `记录已撤回，但文件副本无法清理：${cleanupWarnings.join('、')}` } : {}) } : result
      } catch (error) {
        requestReceipts = previousReceipts
        rollbackPlannedFileMoves(restoredFiles)
        for (const move of [...pendingOriginalMoves].reverse()) {
          try { if (existsSync(move.to) && !existsSync(move.from)) renameSync(move.to, move.from) } catch { /* preserve the user's file if the source volume is unavailable */ }
        }
        for (const path of pendingFileCreates) {
          try { if (existsSync(path)) unlinkSync(path) } catch { /* leave an untracked file for manual recovery */ }
        }
        state = normalizeState(before)
        history = previousHistory
        cursor = previousCursor
        recoveryError = previousRecoveryError
        clearPendingFilePlan()
        setChangeLog()
        if (error instanceof WorkbenchError) throw error
        throw new WorkbenchError(error?.message || '保存失败，请重试')
      }
    },
    undo() {
      if (recoveryError) throw new WorkbenchError(recoveryError)
      if (cursor <= 0 || history[cursor - 1]?.op === 'undoChange') throw new WorkbenchError('没有可安全撤回的操作；单条撤回记录不能再次通过全局撤回来重放文件')
      const entry = history[cursor - 1]
      const before = withoutViewState(state); const previousCursor = cursor
      clearPendingFilePlan()
      const movedFiles = []
      const removedTasks = entry.after.tasks.filter(row => !entry.before.tasks.some(beforeRow => beforeRow.id === row.id))
      for (const task of removedTasks) {
        if (state.tasks.some(row => row.parentId === task.id && row.id !== task.id)) throw new WorkbenchError(`「${task.title}」下面已经有步骤，不能直接撤回`)
      }
      try {
        state = normalizeState(applyEntryDelta(state, entry.after, entry.before, { preserveHistoryCopies: true })); cursor -= 1
        setChangeLog(); commitPlannedFileMoves(movedFiles); persist()
        const cleanupWarnings = cleanupPlannedFileCopies(); clearPendingFilePlan(); rev += 1
        return { undone: true, summary: entry.summary, changeId: entry.id, ...(cleanupWarnings.length ? { cleanupWarning: `记录已撤回，但文件副本无法清理：${cleanupWarnings.join('、')}` } : {}) }
      } catch (error) {
        rollbackPlannedFileMoves(movedFiles)
        for (const path of pendingFileCreates) rmSync(path, {force: true})
        state = normalizeState(before); cursor = previousCursor; clearPendingFilePlan(); setChangeLog()
        throw new WorkbenchError(error?.message || '撤回失败，原数据已保留')
      }
    },
    redo() {
      if (recoveryError) throw new WorkbenchError(recoveryError)
      if (cursor >= history.length || history[cursor]?.op === 'undoChange') throw new WorkbenchError('没有可安全恢复的操作；单条撤回记录不能通过全局恢复重放文件')
      const entry = history[cursor]
      const before = withoutViewState(state); const previousCursor = cursor
      clearPendingFilePlan()
      const movedFiles = []
      try {
        state = normalizeState(applyEntryDelta(state, entry.before, entry.after, { preserveHistoryCopies: true })); cursor += 1
        setChangeLog(); commitPlannedFileMoves(movedFiles); persist()
        const cleanupWarnings = cleanupPlannedFileCopies(); clearPendingFilePlan(); rev += 1
        return { restored: true, summary: entry.summary, changeId: entry.id, ...(cleanupWarnings.length ? { cleanupWarning: `记录已恢复，但文件副本无法清理：${cleanupWarnings.join('、')}` } : {}) }
      } catch (error) {
        rollbackPlannedFileMoves(movedFiles)
        for (const path of pendingFileCreates) rmSync(path, {force: true})
        state = normalizeState(before); cursor = previousCursor; clearPendingFilePlan(); setChangeLog()
        throw new WorkbenchError(error?.message || '恢复失败，原数据已保留')
      }
    },
  }
}


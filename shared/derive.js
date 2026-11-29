/**
 * Read-only views computed from the workbench state. Shared by the Host
 * (agent tools) and the Client (pages), so both show the same answer.
 */
import { addDays } from './dates.js'

export const OPEN_FOLLOWUP_STATUSES = ['未完成', '进行中', '待启动', '进行中·待我方处理', '进行中·待对方反馈', '在途待接收', '待归档', '已逾期']
export const FOLLOWUP_STATUSES = [...OPEN_FOLLOWUP_STATUSES, '已完成', '已取消']
export const DEADLINE_STATUSES = ['候选', '待核实', '已确认', '已调整']

/**
 * Whether a task still needs attention.
 * @param {object} task
 * @returns {boolean}
 */
export function isOpen(task) {
  return task.status !== '已完成' && task.status !== '已取消'
}

/**
 * Days from `from` to `to`; negative when `to` is in the past.
 * @param {string} from - YYYY-MM-DD
 * @param {string} to - YYYY-MM-DD
 * @returns {number}
 */
export function daysBetween(from, to) {
  const ms = new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)
  return Math.round(ms / 86400000)
}

/**
 * Case milestones only. Ordinary task deadlines remain on their task records.
 * @param {object} state
 * @param {string} todayDay - YYYY-MM-DD
 * @returns {Array<object>}
 */
export function keyDates(state, todayDay) {
  const caseOf = id => state.cases.find(item => item.id === id)
  const rows = []
  for (const hearing of state.hearings) {
    rows.push({
      id: `hearing:${hearing.id}`, type: '庭审', date: hearing.date, time: hearing.time,
      title: '开庭', caseId: hearing.caseId,
      place: hearing.place || '', source: '工作台', status: '已排期', ref: hearing.id,
    })
  }
  for (const deadline of state.deadlines) {
    // Unconfirmed extraction candidates stay in the review flow. Only verified
    // legal deadlines appear as actionable calendar and home milestones.
    if (!['已确认', '已调整'].includes(deadline.status)) continue
    rows.push({
      id: `deadline:${deadline.id}`, type: '法律期限', date: deadline.date, time: '',
      title: deadline.title, caseId: deadline.caseId,
      sourceDocumentId: deadline.sourceDocumentId, basis: deadline.basis, source: '工作台', status: deadline.status, ref: deadline.id,
    })
  }
  for (const item of state.preservations) {
    // A due date from OCR remains a review draft until the user has confirmed
    // the preservation record. Active and confirmed outcomes can be shown.
    if (!item.endDate || !['保全中', '已执行', '已确认', '已调整'].includes(item.status)) continue
    rows.push({
      id: `preservation:${item.id}`, type: '保全到期', date: item.endDate, time: '',
      title: item.target, caseId: item.caseId,
      source: '工作台', status: item.status || item.renewal || '待核实', ref: item.id,
    })
  }
  return rows
    .map(row => ({ ...row, caseName: caseOf(row.caseId)?.shortName ?? '', daysLeft: daysBetween(todayDay, row.date) }))
    .sort((a, b) => (a.date + (a.time || '99:99')).localeCompare(b.date + (b.time || '99:99')))
}

/**
 * Open follow-ups that have neither a due date nor a plan date.
 * @param {object} state
 * @returns {Array<object>}
 */
export function undatedFollowups(state) {
  return state.tasks.filter(task => task.level === 'task' && isOpen(task) && !task.due && !task.schedule)
}

/**
 * Tasks for today: scheduled today, pinned, or due today or earlier.
 * @param {object} state
 * @param {string} todayDay
 * @returns {Array<object>}
 */
export function todayTasks(state, todayDay) {
  return state.tasks
    .filter(task => isOpen(task))
    .map(task => {
      const reasons = []
      if (task.pinned) reasons.push('置顶')
      if (task.schedule?.date === todayDay) reasons.push(task.schedule.start ? `安排 ${task.schedule.start.slice(11)}` : '待安排')
      if (task.due && task.due < todayDay) reasons.push(`已逾期 ${daysBetween(task.due, todayDay)} 天`)
      else if (task.due === todayDay) reasons.push('今天截止')
      return { task, reasons }
    })
    .filter(entry => entry.reasons.length > 0)
    .sort((a, b) => Number(b.task.pinned) - Number(a.task.pinned) || (a.task.schedule?.start ?? a.task.due ?? '9999').localeCompare(b.task.schedule?.start ?? b.task.due ?? '9999'))
}

/**
 * Open items waiting on someone else.
 * @param {object} state
 * @returns {Array<object>}
 */
export function waitingTasks(state) {
  return state.tasks.filter(task => task.waitingOn && isOpen(task))
}

/** Unique completed-task counts used by the home heatmap. */
export function completionCounts(state) {
  const counts = new Map()
  const seen = new Set()
  const tasksById = new Map((state.tasks ?? []).map(task => [task.id, task]))
  const parentIds = new Set((state.tasks ?? []).filter(task => task.parentId).map(task => task.parentId))
  for (const row of state.completions ?? []) {
    const task = tasksById.get(row.taskId)
    // A parent with children represents their container, not an additional
    // completed unit. Its checked state must not inflate the daily heatmap.
    if (task && parentIds.has(task.id)) continue
    const key = `${row.taskId}:${row.day}`
    if (seen.has(key)) continue
    seen.add(key)
    counts.set(row.day, (counts.get(row.day) ?? 0) + 1)
  }
  return counts
}

/**
 * The next key date of one case on or after today.
 * @param {object} state
 * @param {string} caseId
 * @param {string} todayDay
 * @returns {object | undefined}
 */
export function nextKeyDate(state, caseId, todayDay) {
  return keyDates(state, todayDay).find(row => row.caseId === caseId && row.date >= todayDay)
}

/**
 * The seven days of the week containing `day`, Monday first.
 * @param {string} day
 * @returns {string[]}
 */
export function weekOf(day) {
  const dow = new Date(`${day}T00:00:00`).getDay()
  const monday = addDays(day, dow === 0 ? -6 : 1 - dow)
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index))
}

/** Reminders for the local operator on the selected Shanghai calendar day. */
export function remindersForDay(state, day) {
  const rows = []
  for (const task of waitingTasks(state)) {
    if (task.due && task.waitingOn.includes('客户缴费') && addDays(task.due, -3) === day)
      rows.push({ id: task.id, caseId: task.caseId, title: task.title + ' · 缴费截止前三天', date: task.due })
  }
  for (const item of state.preservations) {
    if (item.endDate && ['保全中', '已执行', '已确认', '已调整'].includes(item.status) && addDays(item.endDate, -45) === day)
      rows.push({ id: item.id, caseId: item.caseId, title: '保全到期前 45 天 · ' + item.target, date: item.endDate })
  }
  for (const hearing of state.hearings) {
    if (hearing.date && state.settings.reminderDays.includes(daysBetween(day, hearing.date)))
      rows.push({ id: hearing.id, caseId: hearing.caseId, title: ['开庭', hearing.time, hearing.place].filter(Boolean).join(' · '), date: hearing.date })
  }
  // Only the appeal expiry gets a three-day heads-up; other legal deadlines
  // (evidence, defence, execution, etc.) stay list-only for now.
  for (const deadline of state.deadlines) {
    if (deadline.kind !== '上诉期') continue
    if (!['已确认', '已调整'].includes(deadline.status)) continue
    if (deadline.date && addDays(deadline.date, -3) === day)
      rows.push({ id: deadline.id, caseId: deadline.caseId, title: `${deadline.title} · 到期前 3 天`, date: deadline.date })
  }
  return rows
}

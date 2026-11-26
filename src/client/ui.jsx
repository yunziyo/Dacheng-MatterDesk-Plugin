/** Shared building blocks for every workbench surface. */
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { parseDay } from '../../shared/dates.js'
import { daysBetween, isOpen } from '../../shared/derive.js'

/** State, today's date, navigation and the operation runner, shared by all pages. */
export const WorkbenchContext = createContext(null)
export const useWb = () => useContext(WorkbenchContext)

const THEME_MODE_KEY = 'case-workbench.theme-mode'
const THEME_MODE_EVENT = 'case-workbench:theme-mode-change'
const THEME_MODES = new Set(['light', 'dark'])

function systemTheme() {
  try { return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light' } catch { return 'light' }
}

function readThemeMode() {
  try {
    const saved = localStorage.getItem(THEME_MODE_KEY)
    if (THEME_MODES.has(saved)) return saved
  } catch {}
  return systemTheme()
}

export function useThemeMode() {
  const [mode, setMode] = useState(readThemeMode)
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    const onSystem = () => {
      // Follow the OS only while the user has not pinned a mode.
      try { if (!THEME_MODES.has(localStorage.getItem(THEME_MODE_KEY))) setMode(systemTheme()) } catch { setMode(systemTheme()) }
    }
    const sync = event => setMode(THEME_MODES.has(event?.detail) ? event.detail : readThemeMode())
    window.addEventListener(THEME_MODE_EVENT, sync)
    window.addEventListener('storage', sync)
    media?.addEventListener?.('change', onSystem)
    return () => {
      window.removeEventListener(THEME_MODE_EVENT, sync)
      window.removeEventListener('storage', sync)
      media?.removeEventListener?.('change', onSystem)
    }
  }, [])
  const changeMode = next => {
    if (!THEME_MODES.has(next)) return
    try { localStorage.setItem(THEME_MODE_KEY, next) } catch {}
    setMode(next)
    window.dispatchEvent(new CustomEvent(THEME_MODE_EVENT, { detail: next }))
  }
  return [mode, changeMode]
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** Split a YYYY-MM-DD day into the parts the date rail shows. */
export function dayParts(day) {
  const date = parseDay(day)
  return { month: date.getMonth() + 1, date: date.getDate(), weekday: WEEKDAYS[date.getDay()] }
}

/** "11 月 24 日 周二" */
export function longDay(day) {
  const parts = dayParts(day)
  return `${parts.month} 月 ${parts.date} 日 ${parts.weekday}`
}

/** "11/24" */
export function shortDay(day) {
  const parts = dayParts(day)
  return `${parts.month}/${parts.date}`
}

/** Urgency bucket used for the vermilion emphasis: overdue, within three days, or later. */
export function urgencyOf(daysLeft) {
  if (daysLeft < 0) return 'overdue'
  if (daysLeft <= 3) return 'soon'
  return 'later'
}

/** The workbench appearance is explicit and independent of the OS appearance. */
export function useScheme() {
  const [mode] = useThemeMode()
  return mode
}

/** Bordered status chip. Tone adds color, but the text always carries the meaning. */
export function Stamp({ tone, dashed, children }) {
  return <span className={`cwb-stamp${tone ? ` cwb-stamp--${tone}` : ''}${dashed ? ' cwb-stamp--dashed' : ''}`}>{children}</span>
}

const DEADLINE_TONES = { 候选: 'warn', 待核实: 'alert', 已确认: 'ok', 已调整: 'info' }

/** Stamp for a legal deadline's verification status. */
export function DeadlineStamp({ status }) {
  return <Stamp tone={DEADLINE_TONES[status]} dashed={status === '候选' || status === '待核实'}>{status}</Stamp>
}

const TASK_TONES = {
  '进行中·待我方处理': 'info', '进行中·待对方反馈': 'warn', 在途待接收: 'warn',
  已完成: 'ok', 已逾期: 'alert', 已取消: undefined, 待启动: undefined, 待归档: undefined,
}

/** Compact workbench task state. */
export function TaskStamp({ status }) {
  return <Stamp tone={status === '已完成' ? 'ok' : status === '进行中' ? 'info' : TASK_TONES[status]}>{status.replace('进行中·', '')}</Stamp>
}

const SOURCE_MARKS = { 飞书: '飞', 滴答: '✓', Outlook: 'O', 工作台: '案', 本地文件: '档' }

/** Where a record lives. */
export function Source({ name }) {
  return (
    <span className="cwb-source" data-source={name} title={`来源：${name}`}>
      <i aria-hidden="true">{SOURCE_MARKS[name] ?? '·'}</i>
      {name}
    </span>
  )
}

/** A data gap the user should fill in. */
export function Gap({ children }) {
  return <span className="cwb-gap">{children}</span>
}

/** Link to a project's detail page. */
export function CaseLink({ caseId }) {
  const { state, nav } = useWb()
  const item = state.cases.find(entry => entry.id === caseId)
  if (!item) return <span className="cwb-muted">未关联项目</span>
  return (
    <button type="button" className="cwb-case-link" onClick={event => { event.stopPropagation(); nav.go('cases', { caseId }) }}>
      {item.shortName}
    </button>
  )
}

/** Titled card. */
export function Section({ title, count, note, actions, children, className }) {
  return (
    <section className={`cwb-section${className ? ` ${className}` : ''}`}>
      <header className="cwb-section-head">
        <h2>{title}</h2>
        {count !== undefined && <span className="cwb-count">{count}</span>}
        {note && <span className="cwb-section-note">{note}</span>}
        <span className="cwb-spacer" />
        {actions}
      </header>
      {children}
    </section>
  )
}

/** "还有 5 天" / "今天" / "已过 2 天" */
export function Countdown({ daysLeft }) {
  if (daysLeft === 0) return <span className="cwb-countdown"><b>今天</b></span>
  if (daysLeft < 0) return <span className="cwb-countdown">已过<b>{-daysLeft}</b>天</span>
  return <span className="cwb-countdown">还有<b>{daysLeft}</b>天</span>
}

/** One key date on the docket: date rail, what it is, where it came from, and its status. */
export function DocketRow({ row, onOpen }) {
  const parts = dayParts(row.date)
  const stamp = row.type === '法律期限' ? <DeadlineStamp status={row.status} /> : <Stamp>{row.status.replace('进行中·', '')}</Stamp>
  return (
    <li className="cwb-docket-row" data-urgency={urgencyOf(row.daysLeft)} role="link" tabIndex={0} aria-label={`${row.date} · ${row.type} · ${row.title}`} onClick={() => onOpen?.(row)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen?.(row) } }}>
      <div className="cwb-rail">
        <span className="cwb-rail-day">{parts.date}</span>
        <span className="cwb-rail-month">{parts.month} 月</span>
        <span className="cwb-rail-weekday">{parts.weekday}</span>
      </div>
      <div className="cwb-docket-main">
        <div className="cwb-type" data-type={row.type}>{row.type}{row.time ? ` ${row.time}` : ''}</div>
        <div className="cwb-docket-title" title={row.title}>{row.title}</div>
        <div className="cwb-docket-meta">
          <CaseLink caseId={row.caseId} />
          <Source name={row.source} />
        </div>
      </div>
      <div className="cwb-docket-side">
        <Countdown daysLeft={row.daysLeft} />
        {stamp}
      </div>
    </li>
  )
}

/** Due date text for a task row. */
export function Due({ task }) {
  const { today, act } = useWb()
  const due = task.due || ''
  const left = due ? daysBetween(today, due) : null
  const overdue = left < 0 && isOpen(task)
  const text = due ? shortDay(due) : ''
  const pickerRef = useRef(null)
  const triggerRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(() => {
    const [year, number] = (due || today).split('-').map(Number)
    return new Date(year, number - 1, 1, 12)
  })
  const [position, setPosition] = useState({ top: 0, left: 0 })
  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1, 12)
  const offset = (firstDay.getDay() + 6) % 7
  const calendarDays = Array.from({ length: 42 }, (_, index) => new Date(month.getFullYear(), month.getMonth(), index - offset + 1, 12))
  const monthName = `${month.getFullYear()}年${month.getMonth() + 1}月`
  const formatDay = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const showPicker = () => {
    if (open) { setOpen(false); return }
    const [year, number] = (due || today).split('-').map(Number)
    setMonth(new Date(year, number - 1, 1, 12))
    const bounds = triggerRef.current?.getBoundingClientRect()
    if (bounds) {
      const width = 238
      const height = 278
      const left = Math.max(8, Math.min(bounds.right - width, window.innerWidth - width - 8))
      const top = bounds.bottom + height + 8 <= window.innerHeight ? bounds.bottom + 6 : Math.max(8, bounds.top - height - 6)
      setPosition({ top, left })
    }
    setOpen(true)
  }
  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = event => { if (!pickerRef.current?.contains(event.target)) setOpen(false) }
    const onKeyDown = event => { if (event.key === 'Escape') setOpen(false) }
    const onViewportChange = () => setOpen(false)
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [open])
  const choose = date => {
    void act('editTask', { id: task.id, due: date })
    setOpen(false)
  }
  const displayedText = text
  return <div className="cwb-due-picker" ref={pickerRef} data-overdue={overdue}>
    <button ref={triggerRef} type="button" className="cwb-due-trigger" aria-label={due ? `调整「${task.title}」的截止日期` : `为「${task.title}」设定截止日期`} aria-haspopup="dialog" aria-expanded={open} title="选择日期" onClick={showPicker}>
      <svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.2" y="3.4" width="11.6" height="10.2" rx="2" /><path d="M5 2v3M11 2v3M2.5 6.4h11" />
      </svg>
      <span className="cwb-due">{displayedText}</span>
    </button>
    {open && <div className="cwb-date-popover" role="dialog" aria-label={`选择「${task.title}」截止日期`} style={position}>
      <header className="cwb-date-popover-head">
        <button type="button" aria-label="上个月" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1, 12))}>‹</button>
        <strong>{monthName}</strong>
        <button type="button" aria-label="下个月" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1, 12))}>›</button>
      </header>
      <div className="cwb-date-weekdays" aria-hidden="true">{'一二三四五六日'.split('').map(day => <span key={day}>{day}</span>)}</div>
      <div className="cwb-date-grid">
        {calendarDays.map(date => {
          const dateValue = formatDay(date)
          const outsideMonth = date.getMonth() !== month.getMonth()
          return <button key={dateValue} type="button" aria-label={dateValue} aria-pressed={dateValue === due} data-outside={outsideMonth} data-today={dateValue === today} onClick={() => choose(dateValue)}>{date.getDate()}</button>
        })}
      </div>
      <footer className="cwb-date-popover-foot">
        {due && <button type="button" onClick={() => choose(null)}>清除日期</button>}
        <button type="button" onClick={() => choose(today)}>今天</button>
      </footer>
    </div>}
  </div>
}

/**
 * One task line with its completion control.
 * Tasks and steps share one local record. Completion is immediate and undoable.
 */
export function TaskRow({ task, reasons, selected, onOpen, compact = false, onCompleted }) {
  const { act, state } = useWb()
  const done = task.status === '已完成'
  const parent = task.parentId ? state.tasks.find(item => item.id === task.parentId) : null
  const toggle = async event => {
    event.stopPropagation()
    if (done) act('reopenTask', { id: task.id }, { success: `已恢复「${task.title}」` })
    else if (!done) {
      const result = await act('completeTask', { id: task.id }, { success: `已完成「${task.title}」` })
      if (result.ok) onCompleted?.(task)
    }
  }
  return (
    <li className="cwb-task" data-done={done} data-selected={Boolean(selected)}>
      <button
        type="button" className="cwb-check" role="checkbox" aria-checked={done} data-level={task.level}
        aria-label={done ? `恢复「${task.title}」为未完成` : `完成「${task.title}」`} onClick={toggle}
      >✓</button>
      <div style={{ minWidth: 0 }}>
        <button type="button" className="cwb-task-title" aria-label={`查看任务「${task.title}」`} onClick={() => onOpen?.(task)}>
          {task.pinned && <span className="cwb-pin" title="已置顶">◆ </span>}
          {task.title}
        </button>
        {!compact && <div className="cwb-task-meta">
          {task.caseId && <CaseLink caseId={task.caseId} />}
          {parent && <span title={`所属任务：${parent.title}`}>↳ {parent.title}</span>}
          {task.level !== 'step' && task.schedule?.start && <span>{task.schedule.start.replace('T', ' ')}</span>}
          {task.level !== 'step' && task.schedule?.date && !task.schedule.start && <span>{task.schedule.date} · {task.schedule.period ? `${task.schedule.period}待安排` : '待安排'}</span>}
          {task.waitingOn && <span>等{task.waitingOn}</span>}
          {reasons?.map(reason => <span key={reason}>{reason}</span>)}
        </div>}
      </div>
      <Due task={task} />
    </li>
  )
}

/** Sidebar-entry icon; also used inside the page. */
export function WorkbenchIcon({ size = 16 }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="3" width="12" height="11" rx="2" />
      <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3M5.5 10l1.6 1.6L10.5 8.4" />
    </svg>
  )
}

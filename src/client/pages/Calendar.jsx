import { useEffect, useMemo, useRef, useState } from 'react'
import { addDays, parseDay, toDay } from '../../../shared/dates.js'
import { isOpen, keyDates, weekOf } from '../../../shared/derive.js'
import { CaseLink, Section, dayParts, useWb } from '../ui.jsx'

const MINUTES_PER_DAY = 24 * 60
const pad = value => String(value).padStart(2, '0')
const timeLabel = minute => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`
const formatStart = (day, minute) => `${day}T${timeLabel(minute)}`
const formatEnd = (start, minutes) => {
  const startMinute = Number(start.slice(11, 13)) * 60 + Number(start.slice(14, 16))
  const total = startMinute + minutes
  return `${addDays(start.slice(0, 10), Math.floor(total / MINUTES_PER_DAY))}T${timeLabel(total % MINUTES_PER_DAY)}`
}
const eventMinutes = task => task.schedule?.start ? Number(task.schedule.start.slice(11, 13)) * 60 + Number(task.schedule.start.slice(14, 16)) : 0
const duration = task => task.schedule?.start && task.schedule?.end ? Math.max(1, Math.round((new Date(task.schedule.end) - new Date(task.schedule.start)) / 60000)) : 30
const colorFor = type => type === '庭审' ? 'var(--cwb-calendar-hearing)'
  : type === '法律期限' ? 'var(--cwb-calendar-deadline)'
    : type === '保全到期' ? 'var(--cwb-calendar-preservation)'
      : 'var(--cwb-calendar-task)'
const monthDays = day => {
  const first = `${day.slice(0, 7)}-01`
  const dow = new Date(`${first}T00:00:00`).getDay()
  const start = addDays(first, dow === 0 ? -6 : 1 - dow)
  return Array.from({ length: 42 }, (_, index) => addDays(start, index))
}

function laneStyle(task, tasks, dates) {
  const overlapping = tasks.filter(other => other.schedule.start < task.schedule.end && other.schedule.end > task.schedule.start).sort((a, b) => a.id.localeCompare(b.id))
  const hasHearing = dates.some(row => row.time && row.date + 'T' + row.time >= task.schedule.start && row.date + 'T' + row.time < task.schedule.end)
  const count = overlapping.length + Number(hasHearing)
  if (count <= 1) return {}
  return { left: ((overlapping.indexOf(task) + Number(hasHearing)) / count * 100) + '%', right: 'auto', width: 'calc(' + (100 / count) + '% - 2px)' }
}

export function Calendar() {
  const { state, today, act, route, nav } = useWb()
  const [anchor, setAnchor] = useState(route.params.day || history.state?.calendarDay || today)
  const [view, setView] = useState(history.state?.calendarView || 'week')
  const [queueOpen, setQueueOpen] = useState(true)
  const [selected, setSelected] = useState(null)
  const [resizePreview, setResizePreview] = useState(null)
  const [notice, setNotice] = useState(null)
  const resizeRef = useRef(null)
  const preventClick = useRef(0)
  useEffect(() => { history.replaceState({ ...history.state, calendarDay: anchor, calendarView: view }, '') }, [anchor, view])
  useEffect(() => {
    const escape = event => {
      if (event.key === 'Escape') { setSelected(null); setDragPreview(null); dragTaskRef.current = null; resizeRef.current?.cancel() }
    }
    window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('keydown', escape); resizeRef.current?.cancel() }
  }, [])
  const saveSchedule = async (op, args, day) => {
    const result = await act(op, args, { quiet: true })
    if (!result.ok) setNotice({ day, message: result.error, op, args })
    else if (result.result.conflicts?.length) {
      setNotice({ day, message: '时间重叠 · ' + result.result.conflicts.map(row => row.title + ' ' + row.start.slice(11) + '–' + row.end.slice(11)).join('、') })
    } else setNotice(null)
  }
  const noticeFor = day => notice?.day === day && <div className="cwb-calendar-feedback" role="status">{notice.message}{notice.op && <button onClick={() => saveSchedule(notice.op, notice.args, day)}>重试</button>}<button aria-label="关闭排期反馈" onClick={() => setNotice(null)}>×</button></div>
  const dragTaskRef = useRef(null)
  const dragOffsetRef = useRef(0)
  const [dragPreview, setDragPreview] = useState(null)
  const days = view === 'week' ? weekOf(anchor) : monthDays(anchor)
  const dates = useMemo(() => keyDates(state, today).filter(row => row.date && row.title !== '答辩期届满（对方）'), [state, today])
  const pending = useMemo(() => state.tasks.filter(task => isOpen(task) && !task.schedule?.date), [state.tasks])
  const selectedTask = selected?.kind === 'task' ? state.tasks.find(task => task.id === selected.id) : null
  const selectedDate = selected?.kind === 'date' ? dates.find(row => row.id === selected.id) : null
  const heading = view === 'week' ? `${days[0].slice(5).replace('-', '/')} – ${days[6].slice(5).replace('-', '/')}` : `${anchor.slice(0, 7).replace('-', ' 年 ')} 月`

  const changePeriod = delta => setAnchor(day => {
    if (view === 'week') return addDays(day, delta * 7)
    const date = parseDay(day)
    const lastDay = new Date(date.getFullYear(), date.getMonth() + delta + 1, 0)
    lastDay.setDate(Math.min(date.getDate(), lastDay.getDate()))
    return toDay(lastDay)
  })
  const dropTask = (event, day, minute = null) => {
    event.preventDefault()
    const id = event.dataTransfer.getData('application/x-case-task') || event.dataTransfer.getData('text/plain')
    const task = state.tasks.find(row => row.id === id)
    if (!task || dragTaskRef.current?.id !== id) return
    let op
    let args
    if (minute === null) {
      op = task.schedule?.start ? 'moveTaskSchedule' : 'scheduleTask'
      args = task.schedule?.start ? { id, date: day, start: `${day}T${task.schedule.start.slice(11)}` } : { id, date: day, period: task.schedule?.period || '' }
    } else {
      const adjustedMinute = minute - (task.schedule?.start ? dragOffsetRef.current : 0)
      const snapped = Math.min(1425, Math.max(0, Math.round(adjustedMinute / 15) * 15))
      const start = formatStart(day, snapped)
      op = task.schedule?.start ? 'moveTaskSchedule' : 'scheduleTask'
      args = op === 'moveTaskSchedule' ? { id, date: day, start } : { id, date: day, start, duration: 30 }
    }
    void saveSchedule(op, args, day)
    setDragPreview(null)
    dragTaskRef.current = null
    dragOffsetRef.current = 0
  }

  const onDropWeek = (event, day) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    dropTask(event, day, fraction * MINUTES_PER_DAY)
  }

  const onDragOverWeek = (event, day) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    const minute = Math.min(1425, Math.max(0, Math.round((fraction * MINUTES_PER_DAY - (dragTaskRef.current?.schedule?.start ? dragOffsetRef.current : 0)) / 15) * 15))
    if (dragTaskRef.current) setDragPreview({ day, minute, title: dragTaskRef.current.title, duration: dragTaskRef.current.schedule?.start ? duration(dragTaskRef.current) : 30 })
  }

  const startDrag = (event, task, segmentMinute = 0) => {
    if (resizeRef.current) { event.preventDefault(); return }
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-case-task', task.id)
    event.dataTransfer.setData('text/plain', task.id)
    dragTaskRef.current = task
    const rect = event.currentTarget.getBoundingClientRect()
    const column = event.currentTarget.closest('.cwb-time-column')
    dragOffsetRef.current = column ? segmentMinute + Math.max(0, event.clientY - rect.top) * MINUTES_PER_DAY / column.getBoundingClientRect().height : 0
    event.currentTarget.addEventListener('dragend', clearDrag, { once: true })
  }

  const clearDrag = () => { preventClick.current = Date.now() + 100; setDragPreview(null); dragTaskRef.current = null; dragOffsetRef.current = 0 }

  const startResize = (event, task) => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const column = event.currentTarget.closest('.cwb-time-column')
    const rect = column.getBoundingClientRect()
    const originalDuration = duration(task)
    const startY = event.clientY
    let nextDuration = originalDuration
    const previousUserSelect = document.body.style.userSelect
    const previousCursor = document.body.style.cursor
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'ns-resize'
    const move = e => {
      nextDuration = Math.max(15, Math.min(720, Math.round((originalDuration + (e.clientY - startY) * MINUTES_PER_DAY / rect.height) / 15) * 15))
      setResizePreview({ id: task.id, minutes: nextDuration })
    }
    const cancel = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      document.body.style.userSelect = previousUserSelect
      document.body.style.cursor = previousCursor
      resizeRef.current = null
      preventClick.current = Date.now() + 150
      setResizePreview(null)
    }
    const finish = () => {
      cancel()
      if (nextDuration !== originalDuration) void saveSchedule('resizeTaskSchedule', { id: task.id, duration: nextDuration }, task.schedule.date)
    }
    resizeRef.current = { cancel }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
  }

  const weekGrid = <div className="cwb-time-grid" style={{ '--day-height': `${MINUTES_PER_DAY}px` }}>
    <div className="cwb-time-header"><div className="cwb-time-head-spacer">时间</div>{days.map(day => { const parts = dayParts(day); return <div key={day} className="cwb-time-day-head" data-today={day === today}><strong>{parts.date}</strong><span>{parts.weekday}</span><small>{parts.month} 月</small></div> })}</div>
    <div className="cwb-week-milestones"><small>全天</small>{days.map(day => <div key={day} className="cwb-day-milestones" data-drop="true" onDragOver={event => { event.preventDefault(); if (dragTaskRef.current) setDragPreview({ day, title: dragTaskRef.current.title }) }} onDrop={event => dropTask(event, day)}>
      {dates.filter(row => row.date === day && !row.time).map(row => <button key={row.id} className="cwb-milestone" data-type={row.type} onClick={() => setSelected({ kind: 'date', id: row.id })}>{row.title}</button>)}
      {state.tasks.filter(task => task.schedule?.date === day && !task.schedule.start).map(task => <button key={task.id} type="button" draggable className="cwb-milestone cwb-milestone--task" onDragStart={event => startDrag(event, task)} onClick={() => setSelected({ kind: 'task', id: task.id })}>{task.title}</button>)}
      {noticeFor(day)}</div>)}</div>
    <div className="cwb-time-body">
      <div className="cwb-hour-rail" style={{ height: 'var(--day-height)' }}>{Array.from({ length: 25 }, (_, index) => index * 60).map(minute => <div key={minute} className="cwb-hour-label" style={{ top: `${minute / MINUTES_PER_DAY * 100}%` }}>{timeLabel(minute)}</div>)}</div>
      {days.map(day => {
        const dayStart = `${day}T00:00`
        const nextDayStart = `${addDays(day, 1)}T00:00`
        const scheduled = state.tasks.filter(task => task.schedule?.start && task.schedule.start < nextDayStart && task.schedule.end > dayStart)
        const dayDates = dates.filter(row => row.date === day)
        return <div key={day} className="cwb-week-day-column">
          <div className="cwb-time-column" data-day={day} data-today={day === today} style={{ height: 'var(--day-height)' }} onDragOver={event => onDragOverWeek(event, day)} onDragLeave={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setDragPreview(null) }} onDrop={event => onDropWeek(event, day)}>
            {Array.from({ length: 49 }, (_, index) => index * 30).map(minute => <i key={minute} className="cwb-time-rule" style={{ top: `${minute / MINUTES_PER_DAY * 100}%` }} />)}
            {dragPreview?.day === day && <div className="cwb-drop-preview" style={{ top: `${dragPreview.minute / MINUTES_PER_DAY * 100}%`, height: `max(28px,${dragPreview.duration / MINUTES_PER_DAY * 100}%)` }}><b>{timeLabel(dragPreview.minute)}–{timeLabel(dragPreview.minute + dragPreview.duration)}</b><span>{dragPreview.title}</span></div>}
            {dayDates.filter(row => row.time).map(row => <button key={row.id} className="cwb-scheduled-task cwb-court-time" data-type={row.type} style={{ top: ((Number(row.time.slice(0,2))*60 + Number(row.time.slice(3,5))) / MINUTES_PER_DAY * 100) + '%', '--event-color': colorFor(row.type) }} onClick={() => setSelected({ kind: 'date', id: row.id })}>{row.time} · {row.title}<small>{row.caseName}</small></button>)}
            {scheduled.map(task => {
              const startsThisDay = task.schedule.start.slice(0, 10) === day
              const offset = startsThisDay ? eventMinutes(task) : 0
              const displayDuration = resizePreview?.id === task.id ? resizePreview.minutes : duration(task)
              const displayEnd = resizePreview?.id === task.id ? formatEnd(task.schedule.start, displayDuration) : task.schedule.end
              if (displayEnd <= dayStart || task.schedule.start >= nextDayStart) return null
              const endMinute = Number(displayEnd.slice(11, 13)) * 60 + Number(displayEnd.slice(14, 16))
              const eventLength = startsThisDay ? Math.min(displayDuration, MINUTES_PER_DAY - offset) : Math.min(MINUTES_PER_DAY, endMinute)
              const color = colorFor('任务')
              return <button key={task.id} type="button" draggable className="cwb-scheduled-task" data-selected={selected?.id === task.id} data-task-card={task.id} style={{ top: `${offset / MINUTES_PER_DAY * 100}%`, height: `${eventLength / MINUTES_PER_DAY * 100}%`, '--event-color': color, ...laneStyle(task, scheduled, dayDates) }} onDragStart={event => startDrag(event, task, startsThisDay ? 0 : MINUTES_PER_DAY - eventMinutes(task))} onClick={() => { if (Date.now() > preventClick.current) setSelected({ kind: 'task', id: task.id }) }} title={`${task.title} · ${startsThisDay ? task.schedule.start.slice(11) : '次日延续'}–${displayEnd.slice(11)} · ${displayDuration} 分钟`}>
                <span>{startsThisDay ? task.schedule.start.slice(11) : '↳'}–{displayEnd.slice(11)} · {task.title}</span><small>{task.caseId ? state.cases.find(item => item.id === task.caseId)?.shortName : '通用任务'}{task.due ? ` · 截止 ${task.due}` : ''}</small>
                {(displayEnd.slice(0,10) === day || displayEnd === nextDayStart) && <i className="cwb-resize-grip" role="separator" aria-label={`调整${task.title}时长`} onPointerDown={event => startResize(event, task)} />}
              </button>
            })}
          </div>
        </div>
      })}
    </div>
  </div>

  const dayEntries = day => [
    ...dates.filter(row => row.date === day).map(row => ({ kind: 'date', id: row.id, title: row.title, time: row.time || '', caseId: row.caseId, type: row.type })),
    ...state.tasks.filter(task => task.schedule?.date === day).map(task => ({ kind: 'task', id: task.id, title: task.title, time: task.schedule.start?.slice(11) || '', caseId: task.caseId, task, type: '任务' })),
  ].sort((a,b) => a.time.localeCompare(b.time))
  const monthLimit = 3
  const monthEntry = entry => <button key={entry.id} type="button" draggable={Boolean(entry.task)} className="cwb-month-entry" data-type={entry.type || '任务'} data-milestone={entry.kind === 'date'} style={{ '--event-color': colorFor(entry.type) }} onDragStart={event => entry.task && startDrag(event, entry.task)} onClick={() => setSelected({ kind: entry.kind, id: entry.id })}>{entry.time && <time>{entry.time}</time>}<span>{entry.title}</span></button>
  const monthGrid = <>
    <div className="cwb-month-weekdays">{['一', '二', '三', '四', '五', '六', '日'].map(day => <span key={day}>{day}</span>)}</div>
    <div className="cwb-month-grid">{days.map(day => {
      const entries = dayEntries(day)
      return <div key={day} className="cwb-month-day" data-outside={day.slice(0, 7) !== anchor.slice(0, 7)} data-today={day === today} onDragOver={event => { event.preventDefault(); if (dragTaskRef.current) setDragPreview({ day, title: dragTaskRef.current.title }) }} onDragLeave={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setDragPreview(null) }} onDrop={event => dropTask(event, day)}>
        <div className="cwb-month-day-head"><button aria-label={day + ' 当日清单'} onClick={() => setSelected({ kind:'day', day })}>{Number(day.slice(-2))}</button><small>{entries.length ? `${entries.length} 项` : ''}</small></div>
        {dragPreview?.day === day && <div className="cwb-month-drop-preview">放入：{dragPreview.title}</div>}
        {entries.slice(0,monthLimit).map(monthEntry)}
          {entries.length > monthLimit && <button className="cwb-inline-link" onClick={() => setSelected({ kind:'day',day })}>+{entries.length - monthLimit}</button>}{noticeFor(day)}</div>
    })}</div>
  </>

  return <div className="cwb-content cwb-workspace-page cwb-calendar-page">
    <div className="cwb-page-title"><div><h1>日历</h1><p>庭审、期限和任务安排 · 调整执行时间不会改变截止日期</p></div></div>
    <div className="cwb-calendar-toolbar">
      <button className="cwb-btn cwb-btn--small" onClick={() => changePeriod(-1)}>{view === 'week' ? '上一周' : '上个月'}</button>
      <button className="cwb-btn cwb-btn--small" onClick={() => setAnchor(today)}>今天</button>
      <button className="cwb-btn cwb-btn--small" onClick={() => changePeriod(1)}>{view === 'week' ? '下一周' : '下个月'}</button>
      <strong className="cwb-calendar-heading">{heading}</strong>
      <span className="cwb-spacer" />
      <div className="cwb-view-switch"><button aria-pressed={view === 'week'} onClick={() => setView('week')}>周</button><button aria-pressed={view === 'month'} onClick={() => setView('month')}>月</button></div>
      <button className="cwb-btn cwb-btn--small" onClick={() => setQueueOpen(value => !value)} aria-expanded={queueOpen}>{queueOpen ? '收起待安排' : `待安排 ${pending.length}`}</button>
    </div>
    <div className="cwb-calendar-shell cwb-calendar-shell-v2" data-view={view} data-queue={queueOpen ? 'open' : 'closed'}>
      {queueOpen && <aside className="cwb-calendar-queue"><Section title="待安排" count={pending.length} note="拖到日历确定日期和时间">
        {pending.length ? <div className="cwb-calendar-queue-list">{pending.map(task => <button key={task.id} type="button" draggable onDragStart={event => startDrag(event, task)} className="cwb-calendar-queue-item" onClick={() => setSelected({ kind: 'task', id: task.id })}>
          <strong>{task.title}</strong><span>{task.schedule?.date ? `${task.schedule.date} · ${task.schedule.period ? `${task.schedule.period}待安排` : '当天待安排'}` : task.due ? `截止 ${task.due}` : '未定日期'}</span><small>{task.caseId ? state.cases.find(item => item.id === task.caseId)?.shortName : '通用任务'}</small>
        </button>)}</div> : <div className="cwb-empty">没有待安排任务。</div>}
      </Section></aside>}
      <div className="cwb-week-grid-wrap" onDragEnd={clearDrag}>{view === 'week' ? weekGrid : monthGrid}</div>
    </div>
    {selected?.kind === 'day' && <div className="cwb-calendar-selected"><section className="cwb-calendar-selected-card" role="dialog" aria-label="当日清单"><header className="cwb-case-drawer-head"><h2>{selected.day}</h2><button className="cwb-btn" onClick={() => setSelected(null)}>关闭</button></header>{dayEntries(selected.day).length ? dayEntries(selected.day).map(monthEntry) : <p>当天没有安排。</p>}</section></div>}
    {selectedTask && <div className="cwb-calendar-selected" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null) }}><section className="cwb-calendar-selected-card" role="dialog" aria-modal="true" aria-label={`任务 ${selectedTask.title}`}>
      <div className="cwb-case-drawer-head"><div><small>{selectedTask.caseId ? <CaseLink caseId={selectedTask.caseId} /> : '通用任务'}</small><h2>任务安排</h2></div><button type="button" className="cwb-btn cwb-btn--small" onClick={() => setSelected(null)}>关闭</button></div>
      <h2>{selectedTask.title}</h2><p>{selectedTask.schedule?.start ? `${selectedTask.schedule.start.replace('T', ' ')} – ${selectedTask.schedule.end.slice(11)} · ${duration(selectedTask)} 分钟` : selectedTask.schedule?.date ? `${selectedTask.schedule.date} · 待安排` : '未定日期'}</p><p>截止日期：{selectedTask.due || '未设置'}</p>
      <div className="cwb-detail-actions"><button className="cwb-btn" onClick={() => { setSelected(null); nav.go('tasks', { taskId: selectedTask.id }) }}>编辑任务</button>{selectedTask.schedule && <button className="cwb-btn" onClick={async () => { const result = await act('unscheduleTask', { id: selectedTask.id }, { success: `「${selectedTask.title}」已回到待安排` }); if (result.ok) setSelected(null) }}>取消排期</button>}</div>
    </section></div>}
    {selectedDate && <div className="cwb-calendar-selected" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null) }}><section className="cwb-calendar-selected-card" role="dialog" aria-modal="true" aria-label={`${selectedDate.type}详情`}><div className="cwb-case-drawer-head"><div><small>{selectedDate.type} · {selectedDate.date}</small><h2>{selectedDate.title}</h2></div><button className="cwb-btn cwb-btn--small" onClick={() => setSelected(null)}>关闭</button></div><p>{selectedDate.time || ''}</p>{selectedDate.caseId && <p><CaseLink caseId={selectedDate.caseId} /></p>}<div className="cwb-detail-actions"><button className="cwb-btn cwb-btn--primary" onClick={() => { setSelected(null); nav.go('cases', { caseId: selectedDate.caseId, focus: selectedDate.id }) }}>打开案件记录</button></div></section></div>}
  </div>
}

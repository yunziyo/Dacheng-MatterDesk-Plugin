import { useMemo, useState } from 'react'
import { addDays } from '../../../shared/dates.js'
import { completionCounts, keyDates, isOpen } from '../../../shared/derive.js'
import { CaptureComposer } from '../CaptureComposer.jsx'
import { CaseLink, Section, Stamp, useWb } from '../ui.jsx'
import { interpretFileNote } from '../../../shared/interpret.js'

function KeyDates({ rows }) {
  const { nav } = useWb()
  const visible = rows.slice(0, 3)
  return <Section title="近期项目期限" count={visible.length} note="已确认的庭审、期限与保全节点" className="cwb-home-dates" actions={<button className="cwb-btn cwb-btn--ghost cwb-btn--small" onClick={() => nav.go('calendar')}>日历</button>}>
    {visible.length ? <ul className="cwb-key-date-list">{visible.map(row => <li key={row.id} data-kind={row.type} role="link" tabIndex={0} aria-label={`${row.date} ${row.title}`} onClick={() => nav.go('cases', { caseId: row.caseId, focus: row.id })} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); nav.go('cases', { caseId: row.caseId, focus: row.id }) } }}>
      <div className="cwb-key-date-when"><strong>{Number(row.date.slice(5, 7))}月{Number(row.date.slice(8, 10))}日</strong>{row.time && <time>{row.time}</time>}</div>
      <div className="cwb-key-date-main"><b>{row.type === '庭审' ? '开庭' : row.title}</b><span><CaseLink caseId={row.caseId} /></span></div>
      <small>{row.daysLeft === 0 ? '今天' : `剩余 ${row.daysLeft} 天`}</small>
    </li>)}</ul> : <div className="cwb-empty">近期没有已确认的关键日期。</div>}
  </Section>
}

function HomeTask({ task }) {
  const { act, nav, state } = useWb()
  const [expanded, setExpanded] = useState(false)
  const [note, setNote] = useState(task.note || '')
  const [childTitle, setChildTitle] = useState('')
  const caseName = state.cases.find(row => row.id === task.caseId)?.shortName
  const children = task.level === 'step' ? [] : state.tasks.filter(row => row.parentId === task.id)
  const done = task.status === '已完成'
  const toggle = () => act(done ? 'reopenTask' : 'completeTask', { id: task.id }, { success: done ? `已恢复「${task.title}」` : `已完成「${task.title}」` })
  const addChild = async event => {
    event.preventDefault()
    const result = await act('addTask', { level: 'step', title: childTitle, caseId: task.caseId, parentId: task.id }, { success: `已添加步骤「${childTitle}」` })
    if (result.ok) setChildTitle('')
  }
  const saveNote = async () => { if (note !== (task.note || '')) await act('editTask', { id: task.id, note }, { success: `「${task.title}」的备注已保存` }) }
  const scheduleDate = task.schedule?.start ? task.schedule.start.replace('T', ' ') : task.schedule?.date
  const dateText = scheduleDate ? `${Number(scheduleDate.slice(5, 7))}月${Number(scheduleDate.slice(8, 10))}日${task.schedule?.start ? ` ${scheduleDate.slice(11, 16)}` : ''}` : task.due ? `${Number(task.due.slice(5, 7))}月${Number(task.due.slice(8, 10))}日` : ''
  return <li className="cwb-home-task" data-expanded={expanded}>
    <button type="button" className="cwb-home-check" aria-label={done ? `恢复「${task.title}」` : `完成「${task.title}」`} aria-checked={done} role="checkbox" onClick={toggle}>{done ? '✓' : ''}</button>
    <div className="cwb-home-task-main"><button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}><strong>{task.title}</strong></button><span>{caseName || '个人待办'}</span></div>
    {dateText && <time className="cwb-home-task-date">{dateText}</time>}
    {children.length > 0 && <button type="button" className="cwb-home-expand" aria-label={expanded ? '收起子任务' : '展开子任务'} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? '⌃' : '⌄'}</button>}
    {expanded && <div className="cwb-home-task-detail">
      {task.schedule?.start && <small className="cwb-home-parent-time">执行时间 {task.schedule.start.replace('T', ' ')} – {task.schedule.end?.slice(11)}</small>}
      {children.map(child => <div className="cwb-home-subtask" key={child.id}><button type="button" className="cwb-home-check" role="checkbox" aria-checked={child.status === '已完成'} aria-label={`完成步骤「${child.title}」`} onClick={() => act(child.status === '已完成' ? 'reopenTask' : 'completeTask', { id: child.id }, { success: child.status === '已完成' ? `已恢复「${child.title}」` : `已完成「${child.title}」` })}>{child.status === '已完成' ? '✓' : ''}</button><span>{child.title}</span></div>)}
      {task.level !== 'step' && <form className="cwb-home-subtask-add" onSubmit={addChild}><input aria-label={`给「${task.title}」添加步骤`} value={childTitle} onChange={event => setChildTitle(event.target.value)} placeholder="添加步骤" /><button className="cwb-btn cwb-btn--small" disabled={!childTitle.trim()}>添加</button></form>}
      <label className="cwb-home-note">备注<textarea value={note} onChange={event => setNote(event.target.value)} onBlur={saveNote} placeholder="添加备注" rows="2" /></label>
      <button type="button" className="cwb-inline-link" onClick={() => nav.go('tasks', { taskId: task.id })}>打开任务详情</button>
    </div>}
  </li>
}

function TodoList() {
  const { state, nav } = useWb()
  const roots = state.tasks.filter(task => isOpen(task) && !task.parentId)
  const ordered = [...roots].sort((left, right) => Number(right.pinned) - Number(left.pinned)
    || (left.schedule?.start || left.schedule?.date || left.due || '9999').localeCompare(right.schedule?.start || right.schedule?.date || right.due || '9999'))
  const shown = ordered.slice(0, 5)
  return <Section title="待办" count={roots.length} className="cwb-home-todos" actions={<button className="cwb-btn cwb-btn--ghost cwb-btn--small" onClick={() => nav.go('tasks')}>全部任务</button>}>
    {shown.length ? <ul className="cwb-home-todo-list">{shown.map(task => <HomeTask key={task.id} task={task} />)}</ul> : <div className="cwb-empty">当前没有未完成待办。</div>}
    {roots.length > shown.length && <button type="button" className="cwb-inline-link cwb-home-more" onClick={() => nav.go('tasks')}>查看其余 {roots.length - shown.length} 项</button>}
  </Section>
}

export function IntakeDocument({ doc, pickDirectory }) {
  const { state, act, notify } = useWb()
  const [note, setNote] = useState('')
  const [feedback, setFeedback] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [needsFolder, setNeedsFolder] = useState(false)
  const submit = async (event, contractDirectory) => {
    event?.preventDefault()
    const parsed = interpretFileNote(note, { state, defaultCaseId: doc.caseId, fileName: doc.name })
    if (parsed.kind === 'clarify') { setFeedback(parsed.question); return }
    if (!parsed.category && !doc.category) { setFeedback('还不能判断材料类别，请在这句话里补充“发票、传票、保全通知、立案材料”等类型。'); return }
    const caseId = parsed.caseId
    const existingCase = state.cases.find(item => item.id === caseId)
    const category = parsed.category || doc.category
    const stage = parsed.stage || doc.stage || existingCase?.stage || '一审'
    const remember = /以后|今后|总是/.test(note)
    const result = await act('archiveDocument', { id: doc.id, caseId, stage, category, documentType: parsed.documentType || doc.documentType, contractDirectory, remember }, {
      success: value => value.path ? `${doc.name} · ${value.movedOriginal ? '原件已移动到' : '上传副本已归档到'} ${value.path}` : value.needsDirectory ? `已归属「${existingCase?.shortName || '案件'}」；需在设置绑定案件目录后归档` : '文件归属已保存',
    })
    if ((!result.ok && result.error.includes('合同位置')) || (result.ok && result.result.folderChoices)) {
      setNeedsFolder(true); setFeedback('请选择存放本案委托合同的文件夹'); return
    }
    if (result.ok) {
      setNeedsFolder(false); setNote('')
      setFeedback(result.result?.path ? `已归档到：${result.result.path}${remember ? '。本案今后的发票也会放在这里。' : ''}` : result.result?.needsDirectory ? '已匹配案件。首次归档前需要在设置中选取本地案件根目录。' : '文件归属已保存。')
      if (result.result?.changeId) setReceipt({ changeId: result.result.changeId, summary: `归档文件「${doc.name}」` })
    }
  }
  return <div className="cwb-intake-source"><span className="cwb-intake-icon">▤</span><div className="cwb-intake-file"><b>{doc.name}</b><small>{doc.archiveStatus || '待归档'} · 提取：{doc.extractionStatus || '待处理'} · {doc.receivedAt}{doc.caseId ? ` · ${state.cases.find(item => item.id === doc.caseId)?.shortName || '已关联案件'}` : ' · 案件待识别'}</small>
    <form className="cwb-intake-note" onSubmit={submit}><input aria-label={`描述文件${doc.name}的案件与类型`} value={note} onChange={event => setNote(event.target.value)} placeholder={doc.caseId ? '有问题时用一句话说明怎么归类' : '补充它属于哪个案件'} /><button className="cwb-btn cwb-btn--small" type="submit">{doc.archivedPath ? '重新归类' : '确认归档'}</button></form>
    {needsFolder && pickDirectory && <button type="button" className="cwb-btn" onClick={async () => {
      try { const folder = await pickDirectory(); if (folder) await submit(null, folder) } catch (error) { notify(error.message, 'error') }
    }}>选择合同所在文件夹</button>}
    {feedback && <small className="cwb-intake-feedback cwb-archive-notice" role="status">{feedback}{receipt && <button type="button" className="cwb-inline-link" onClick={async () => { const undone = await act('undoChange', { changeId: receipt.changeId }); if (undone.ok) { setReceipt(null); setFeedback('已撤回本次归档') } }}>撤回这次归档</button>}</small>}
  </div><Stamp tone={doc.archivedPath ? 'ok' : 'warn'}>{doc.archivedPath ? (doc.originalMoved ? '已移动原件' : '已归档副本') : '待处理'}</Stamp></div>
}

function ActivityAndCalendar() {
  const { state, today, nav } = useWb()
  const [calendarMonth, setCalendarMonth] = useState(today.slice(0, 7))
  const [heatmapMonth, setHeatmapMonth] = useState(today.slice(0, 7))
  const [selectedCalendarDay, setSelectedCalendarDay] = useState('')
  const [selectedHeatDay, setSelectedHeatDay] = useState('')
  const monthLabel = month => `${Number(month.slice(5, 7))}月`
  const calendarFirst = `${calendarMonth}-01`
  const firstDow = new Date(`${calendarFirst}T00:00:00`).getDay()
  const firstGridDay = addDays(calendarFirst, firstDow === 0 ? -6 : 1 - firstDow)
  const calendarDays = Array.from({ length: 42 }, (_, index) => addDays(firstGridDay, index))
  const keyRows = useMemo(() => keyDates(state, today), [state, today])
  const monthKeyDates = keyRows.filter(row => row.date?.slice(0, 7) === calendarMonth)
  const datesByDay = new Map()
  for (const row of monthKeyDates) datesByDay.set(row.date, [...(datesByDay.get(row.date) || []), row])
  const counts = completionCounts(state)
  const [heatYear, heatMonthNumber] = heatmapMonth.split('-').map(Number)
  const heatDaysInMonth = new Date(heatYear, heatMonthNumber, 0).getDate()
  const heatFirstDow = new Date(`${heatmapMonth}-01T00:00:00`).getDay()
  const heatOffset = heatFirstDow === 0 ? 6 : heatFirstDow - 1
  const heatWeeks = Math.ceil((heatOffset + heatDaysInMonth) / 7)
  const completedThisMonth = Array.from(counts.entries()).filter(([day]) => day.slice(0, 7) === heatmapMonth).reduce((sum, [, count]) => sum + count, 0)
  const shiftMonth = (value, delta) => {
    const [year, month] = value.split('-').map(Number)
    const shifted = new Date(year, month - 1 + delta, 1)
    return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}`
  }
  const dayKeys = ['一', '二', '三', '四', '五', '六', '日']
  const heatSelection = selectedHeatDay ? (state.completions || []).filter(row => row.day === selectedHeatDay) : []
  const taskById = new Map(state.tasks.map(task => [task.id, task]))
  const parentsWithChildren = new Set(state.tasks.filter(task => task.parentId).map(task => task.parentId))
  const heatSelectionRows = [...new Map(heatSelection.filter(row => !parentsWithChildren.has(row.taskId)).map(row => [`${row.taskId}:${row.day}`, { ...row, task: taskById.get(row.taskId) }])).values()].filter(row => row.task)
  const calendarSelection = selectedCalendarDay ? datesByDay.get(selectedCalendarDay) || [] : []

  return <div className="cwb-home-bottom">
    <TodoList />
    <div className="cwb-home-calendar-stack">
    <Section title="小月历" note={`${calendarMonth.slice(0, 4)}年${monthLabel(calendarMonth)}`} className="cwb-home-minical" actions={<div className="cwb-month-controls"><button aria-label="上个月" onClick={() => { const next = shiftMonth(calendarMonth, -1); setCalendarMonth(next); setSelectedCalendarDay('') }}>‹</button><button aria-label="下个月" onClick={() => { const next = shiftMonth(calendarMonth, 1); setCalendarMonth(next); setSelectedCalendarDay('') }}>›</button></div>}>
      <div className="cwb-mini-month"><div className="cwb-mini-weekdays">{dayKeys.map(day => <span key={day}>{day}</span>)}</div><div className="cwb-mini-days">{calendarDays.map(day => {
        const milestones = datesByDay.get(day) || []
        const types = [...new Set(milestones.map(row => row.type))]
        return <button key={day} type="button" data-outside={day.slice(0, 7) !== calendarMonth} data-today={day === today} data-selected={day === selectedCalendarDay} data-marked={milestones.length > 0} title={`${day}${milestones.length ? ` · ${milestones.map(row => row.title).join('、')}` : ''}`} onClick={() => { setSelectedCalendarDay(day); if (day.slice(0, 7) !== calendarMonth) setCalendarMonth(day.slice(0, 7)) }}>
          {Number(day.slice(-2))}{types.length > 0 && <span className="cwb-minical-dots" aria-hidden="true">{types.slice(0, 3).map(type => <i key={type} data-type={type} />)}</span>}
        </button>
      })}</div></div>
      <div className="cwb-minical-legend"><span><i data-type="庭审" />开庭</span><span><i data-type="法律期限" />法律期限</span><span><i data-type="保全到期" />保全到期</span></div>
      {selectedCalendarDay && calendarSelection.length > 0 && <div className="cwb-minical-selection"><strong>{Number(selectedCalendarDay.slice(5, 7))}月{Number(selectedCalendarDay.slice(8, 10))}日</strong><ul>{calendarSelection.map(row => <li key={row.id}><button type="button" onClick={() => nav.go('cases', { caseId: row.caseId, focus: row.id })}><span data-type={row.type} />{row.type === '庭审' ? '开庭' : row.title}<small>{row.time || row.caseName}</small></button></li>)}</ul></div>}
    </Section>
    <Section title="工作热力图" note={`${completedThisMonth} 项完成`} className="cwb-home-heatmap" actions={<div className="cwb-month-controls"><button aria-label="上个月" onClick={() => { const next = shiftMonth(heatmapMonth, -1); setHeatmapMonth(next); setSelectedHeatDay('') }}>‹</button><b>{heatmapMonth.slice(0, 4)}年{monthLabel(heatmapMonth)}</b><button aria-label="下个月" onClick={() => { const next = shiftMonth(heatmapMonth, 1); setHeatmapMonth(next); setSelectedHeatDay('') }}>›</button></div>}>
      <div className="cwb-heatmap-grid" style={{ '--heat-weeks': heatWeeks }} role="grid" aria-label={`${heatmapMonth} 每日待办完成热力图`}>
        {dayKeys.map((weekday, row) => <div className="cwb-heatmap-row" role="row" key={weekday}><span className="cwb-heatmap-weekday" role="rowheader">周{weekday}</span>{Array.from({ length: heatWeeks }, (_, column) => {
          const dayNumber = column * 7 + row - heatOffset + 1
          const day = dayNumber > 0 && dayNumber <= heatDaysInMonth ? `${heatmapMonth}-${String(dayNumber).padStart(2, '0')}` : null
          const count = day ? counts.get(day) || 0 : 0
          const level = count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : 4
          return day ? <button type="button" role="gridcell" key={column} data-level={level} data-selected={day === selectedHeatDay} title={`${day} · 完成 ${count} 项`} aria-label={`${day}，完成 ${count} 项`} onClick={() => setSelectedHeatDay(day)} /> : <span className="cwb-heatmap-empty" role="gridcell" key={column} aria-hidden="true" />
        })}</div>)}
      </div>
      {selectedHeatDay && <div className="cwb-heatmap-detail"><strong>{selectedHeatDay} · 完成 {heatSelectionRows.length} 项</strong>{heatSelectionRows.length ? <ul>{heatSelectionRows.map(row => <li key={`${row.taskId}-${row.day}`}>{row.task.title}<CaseLink caseId={row.task.caseId} /></li>)}</ul> : <p>这一天没有已完成的待办。</p>}</div>}
    </Section>
    </div>
  </div>
}

function IntakeBanner() {
  const { state, onIntakeChat, notify } = useWb()
  const pending = state.cases.filter(item => item.intakeState === 'pending').length
  const unfiled = state.documents.filter(doc => !doc.caseId).length
  if (!onIntakeChat || (!pending && !unfiled)) return null
  const title = pending ? `${pending} 个项目还是文件夹名，等待识别` : `${unfiled} 份材料还没有归属案件`
  return <div className="cwb-material-box" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
    <div><strong>{title}</strong><p>让 AI 读起诉状、裁决、传票、委托合同等关键文书，识别正式案名和当事人；你确认后才写入。</p></div>
    <button type="button" className="cwb-btn cwb-btn--primary" onClick={async () => { try { await onIntakeChat() } catch (error) { notify(error.message, 'error') } }}>让 AI 识别</button>
  </div>
}

function DailyDigest() {
  const { state, today } = useWb()
  const days = useMemo(() => {
    const set = new Set()
    for (const entry of state.worklog) {
      const day = String(entry.at || '').slice(0, 10)
      if (day) set.add(day)
    }
    return [...set].sort().reverse()
  }, [state.worklog])
  const [picked, setPicked] = useState('')
  const active = picked || (days.includes(today) ? today : days[0] || today)
  const entries = state.worklog.filter(entry => String(entry.at || '').slice(0, 10) === active)
  const groups = new Map()
  for (const entry of entries) {
    const label = state.cases.find(item => item.id === entry.caseId)?.shortName || '个人 / 工作台'
    groups.set(label, [...(groups.get(label) || []), entry])
  }
  const index = days.indexOf(active)
  const prevDay = index >= 0 ? days[index + 1] : ''
  const nextDay = index > 0 ? days[index - 1] : ''
  return <Section title="每日纪要" count={groups.size} className="cwb-home-digest" note={`${active === today ? '今天' : active} · 按项目汇总当天记录`} actions={<div className="cwb-month-controls"><button type="button" aria-label="前一天" disabled={!prevDay} onClick={() => setPicked(prevDay)}>‹</button><button type="button" aria-label="后一天" disabled={!nextDay} onClick={() => setPicked(nextDay)}>›</button></div>}>
    {groups.size === 0
      ? <div className="cwb-empty">这一天还没有记录进展。在收件口写一句进展，就会出现在这里。</div>
      : <ul className="cwb-simple-list">{[...groups.entries()].map(([label, rows]) => <li key={label}><b>{label}</b><span>{rows.map(row => row.text).join('；')}</span><small>{rows.length} 条</small></li>)}</ul>}
  </Section>
}

export function Overview() {
  const { state, today } = useWb()
  const dates = useMemo(() => keyDates(state, today)
    .filter(row => row.date && row.daysLeft >= 0 && row.daysLeft <= 90)
    .filter(row => row.type !== '法律期限' || ['已确认', '已调整'].includes(row.status))
    .slice(0, 8), [state, today])
  return <div className="cwb-content cwb-home cwb-home-v2">
    <div className="cwb-home-heading"><h1>工作台</h1></div>
    <div className="cwb-home-top"><KeyDates rows={dates} /><CaptureComposer /></div>
    <IntakeBanner />
    <DailyDigest />
    <ActivityAndCalendar />
  </div>
}

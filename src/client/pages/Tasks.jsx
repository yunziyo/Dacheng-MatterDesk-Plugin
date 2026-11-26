import { useEffect, useMemo, useState } from 'react'
import { todayTasks } from '../../../shared/derive.js'
import { CaptureComposer } from '../CaptureComposer.jsx'
import { CaseLink, Due, Section, TaskRow, useWb } from '../ui.jsx'

const GROUPS = [['today', '今天'], ['completed', '已完成'], ['all', '全部任务']]

function TaskDetail({ task, onSelect }) {
  const { state, act } = useWb()
  const [title, setTitle] = useState(task.title)
  const [caseId, setCaseId] = useState(task.caseId || '')
  const [parentId, setParentId] = useState(task.parentId || '')
  const [due, setDue] = useState(task.due || '')
  const [status, setStatus] = useState(task.status)
  const [scheduleDate, setScheduleDate] = useState(task.schedule?.date || '')
  const [scheduleTime, setScheduleTime] = useState(task.schedule?.start?.slice(11) || '')
  const [duration, setDuration] = useState(task.schedule?.start && task.schedule?.end
    ? Math.round((new Date(task.schedule.end) - new Date(task.schedule.start)) / 60000) : 30)
  const [schedulePeriod, setSchedulePeriod] = useState(task.schedule?.period || '')
  const [waitingOn, setWaitingOn] = useState(task.waitingOn || '')
  const [note, setNote] = useState(task.note || '')
  const [childTitle, setChildTitle] = useState('')
  const [progress, setProgress] = useState('')
  useEffect(() => {
    setTitle(task.title); setCaseId(task.caseId || ''); setParentId(task.parentId || ''); setDue(task.due || '')
    setStatus(task.status); setScheduleDate(task.schedule?.date || ''); setScheduleTime(task.schedule?.start?.slice(11) || '')
    setDuration(task.schedule?.start && task.schedule?.end ? Math.round((new Date(task.schedule.end) - new Date(task.schedule.start)) / 60000) : 30)
    setSchedulePeriod(task.schedule?.period || ''); setWaitingOn(task.waitingOn || ''); setNote(task.note || ''); setChildTitle('')
    setProgress('')
  }, [task.id, task.title, task.caseId, task.parentId, task.due, task.status, task.schedule?.date, task.schedule?.start, task.schedule?.end, task.schedule?.period, task.waitingOn, task.note])
  const save = async () => {
    const start = scheduleDate && scheduleTime ? `${scheduleDate}T${scheduleTime}` : null
    await act('editTask', {
      id: task.id, title, caseId: caseId || null, parentId: task.level === 'step' ? (parentId || null) : null,
      due: due || null, status, scheduleDate: scheduleDate || null, scheduleStart: start, duration: Number(duration) || 30,
      schedulePeriod, waitingOn, note,
    }, { success: `任务「${title || task.title}」已保存` })
  }
  const addProgress = async () => {
    const result = await act('addProgress', { taskId: task.id, text: progress }, { success: `已为「${task.title}」记录进展` })
    if (result.ok) setProgress('')
  }
  const addChild = async event => {
    event.preventDefault()
    const result = await act('addTask', { level: 'step', title: childTitle, caseId: task.caseId, parentId: task.id }, { success: `已添加步骤「${childTitle}」` })
    if (result.ok) setChildTitle('')
  }
  const childTasks = state.tasks.filter(item => item.parentId === task.id)

  return <section className="cwb-task-detail">
    <div className="cwb-detail-kicker">{task.level === 'step' ? '步骤' : '任务'}{task.caseId && <> · <CaseLink caseId={task.caseId} /></>}</div>
    <h2>{task.title}</h2>
    <div className="cwb-detail-actions">
      <button className="cwb-btn" onClick={() => act('pinTask', { id: task.id, pinned: !task.pinned }, { success: task.pinned ? `已取消置顶「${task.title}」` : `已置顶「${task.title}」` })}>{task.pinned ? '取消置顶' : '置顶今天'}</button>
      {task.status === '已完成'
        ? <button className="cwb-btn" onClick={() => act('reopenTask', { id: task.id }, { success: `已恢复「${task.title}」` })}>撤回完成</button>
        : <button className="cwb-btn cwb-btn--primary" onClick={() => act('completeTask', { id: task.id }, { success: `已完成「${task.title}」` })}>完成</button>}
    </div>

    <p>{task.schedule?.start?.replace('T',' ') || task.schedule?.date || '待安排'} {task.schedule?.end && '– ' + task.schedule.end.slice(11)} {task.due && '　截止 ' + task.due}</p>
    <label className="cwb-field">备注<textarea rows="2" value={note} onChange={event => setNote(event.target.value)} onBlur={() => { if (note !== (task.note || '')) void act('editTask', { id: task.id, note }) }} placeholder="添加备注" /></label>

    {task.level === 'task' && <><h3>子步骤</h3>
      <form className="cwb-quick-create" onSubmit={addChild}><input aria-label="新建子步骤" value={childTitle} onChange={event => setChildTitle(event.target.value)} placeholder="例如：核对发票" /><button className="cwb-btn" disabled={!childTitle.trim()}>添加步骤</button></form>
      {childTasks.length ? <ul className="cwb-task-substeps">{childTasks.map(child => <TaskRow key={child.id} task={child} onOpen={() => onSelect(child.id)} />)}</ul> : <p className="cwb-calendar-hint">父任务和子步骤分别勾选完成。</p>}
    </>}

    <details className="cwb-edit-fields"><summary>编辑任务与执行安排</summary>
    <label className="cwb-field">任务名称<input value={title} onChange={event => setTitle(event.target.value)} /></label>
    <label className="cwb-field">所属项目<select value={caseId} onChange={event => { setCaseId(event.target.value); setParentId('') }}><option value="">无</option>{state.cases.map(item => <option key={item.id} value={item.id}>{item.shortName}</option>)}</select></label>
    {task.level === 'step' && <label className="cwb-field">上级任务<select value={parentId} onChange={event => { setParentId(event.target.value); if (event.target.value) setCaseId(state.tasks.find(item => item.id === event.target.value)?.caseId || '') }}><option value="">不关联</option>{state.tasks.filter(item => item.level === 'task' && (!caseId || item.caseId === caseId)).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
    <label className="cwb-field">状态<select value={status} onChange={event => setStatus(event.target.value)}><option>未完成</option><option>进行中</option><option>已完成</option></select></label>
    <label className="cwb-field">跟进对象或等待事项<input value={waitingOn} onChange={event => setWaitingOn(event.target.value)} placeholder="例如：客户缴费、法院回复；留空表示不在等待" /></label>


    <h3>执行时间</h3>
    <label className="cwb-field">日期<input type="date" value={scheduleDate} onChange={event => setScheduleDate(event.target.value)} /></label>
    <label className="cwb-field">开始时间（可留空，作为当天待安排）<input type="time" value={scheduleTime} onChange={event => setScheduleTime(event.target.value)} disabled={!scheduleDate} /></label>
    {!scheduleTime && <label className="cwb-field">半天范围<select value={schedulePeriod} onChange={event => setSchedulePeriod(event.target.value)} disabled={!scheduleDate}><option value="">不限定时段</option><option>上午</option><option>下午</option><option>晚上</option></select></label>}
    <label className="cwb-field">时长（分钟）<input type="number" min="15" max="720" step="15" value={duration} onChange={event => setDuration(event.target.value)} disabled={!scheduleTime} /></label>
    <label className="cwb-field">截止日期<input type="date" value={due} onChange={event => setDue(event.target.value)} /></label>
    <button className="cwb-btn cwb-btn--primary" onClick={save}>保存修改</button>
    <p className="cwb-calendar-hint">执行时间和截止日期分别保存；拖动日历只调整执行时间。</p>

    </details>
    <details><summary>进展记录</summary>
    <ol className="cwb-progress-list">{[...task.progress].reverse().map((entry, index) => <li key={entry.at + index}><small>{entry.at.replace('T', ' ')}</small><p>{entry.text}</p></li>)}</ol>
    <label className="cwb-field">追加进展<textarea rows="3" value={progress} onChange={event => setProgress(event.target.value)} placeholder="写下实际处理情况" /></label>
    <button className="cwb-btn cwb-btn--accent" disabled={!progress.trim()} onClick={addProgress}>记录进展</button></details>
  </section>
}

export function Tasks() {
  const { state, today, route } = useWb()
  const [group, setGroup] = useState(route.params.caseId || 'today')
  const [selected, setSelected] = useState(route.params.taskId || null)
  const [caseQuery, setCaseQuery] = useState('')
  useEffect(() => {
    if (route.params.taskId) setSelected(route.params.taskId)
    if (route.params.caseId) setGroup(route.params.caseId)
  }, [route.params.taskId, route.params.caseId])
  useEffect(() => {
    if (group === 'upcoming' || group === 'unscheduled') setGroup('today')
  }, [group])
  useEffect(() => {
    const close = event => { if (event.key === 'Escape') setSelected(null) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [])
  const activeId = selected
  const tasks = useMemo(() => state.tasks.filter(task => {
    if (group === 'today') return todayTasks(state, today).some(item => item.task.id === task.id)
    if (group === 'completed') return task.status === '已完成'
    if (group === 'all') return true
    return task.caseId === group
  }).sort((a, b) => Number(a.status === '已完成') - Number(b.status === '已完成') || (a.schedule?.start || a.due || '9999').localeCompare(b.schedule?.start || b.due || '9999')), [state, group, today])
  const task = state.tasks.find(item => item.id === activeId && (group === 'all' || group === 'today' || group === 'completed' || item.caseId === group))
  const captureCaseId = state.cases.some(item => item.id === group) ? group : null
  const visibleCases = state.cases.filter(item => item.shortName.toLocaleLowerCase().includes(caseQuery.trim().toLocaleLowerCase()))
  return <div className="cwb-content cwb-workspace-page">
    <div className="cwb-page-title"><div><h1>任务</h1><p>案件 → 任务 → 步骤 · 执行安排与截止日期分别记录</p></div></div>
    <div className="cwb-task-board">
      <aside className="cwb-task-groups">
        <div className="cwb-detail-kicker">视图</div>
        {GROUPS.map(([id, label]) => <button key={id} className="cwb-group" aria-current={group === id} onClick={() => { setGroup(id); setSelected(null) }}>{label}</button>)}
        <div className="cwb-case-nav-heading"><div className="cwb-detail-kicker">项目</div><span>{state.cases.length}</span></div>
        <label className="cwb-case-nav-search">
          <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="7" cy="7" r="4.6" /><path d="m10.5 10.5 3 3" /></svg>
          <input type="search" aria-label="搜索项目" placeholder="搜索项目" value={caseQuery} onChange={event => setCaseQuery(event.target.value)} />
        </label>
        <div className="cwb-case-nav-list" aria-label="项目列表">
          {visibleCases.map(item => <button key={item.id} className="cwb-group" aria-current={group === item.id} onClick={() => { setGroup(item.id); setSelected(null) }}>{item.shortName}</button>)}
          {!visibleCases.length && <p className="cwb-case-nav-empty">没有匹配的项目</p>}
        </div>
      </aside>
      <section className="cwb-task-middle">
        <header className="cwb-task-middle-head"><h2>{GROUPS.find(item => item[0] === group)?.[1] || state.cases.find(item => item.id === group)?.shortName}</h2><span>{tasks.length} 项</span></header>
        <CaptureComposer caseId={captureCaseId} compact />
        {tasks.length ? <ul className="cwb-tasklist">{tasks.map(item => <TaskRow key={item.id} task={item} selected={item.id === task?.id} onOpen={() => setSelected(item.id)} />)}</ul> : <div className="cwb-empty">这个视图暂无任务。</div>}
      </section>
      {task && <section className="cwb-task-detail-wrap"><button type="button" className="cwb-task-detail-close" onClick={() => setSelected(null)}>× <span>关闭详情</span></button><TaskDetail key={task.id} task={task} onSelect={setSelected} /></section>}
    </div>
  </div>
}


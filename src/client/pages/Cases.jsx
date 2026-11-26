import { useEffect, useMemo, useRef, useState } from 'react'
import { keyDates, nextKeyDate, isOpen } from '../../../shared/derive.js'
import { openLocalFolder } from '../api.js'
import { CaptureComposer } from '../CaptureComposer.jsx'
import { CaseLink, DeadlineStamp, TaskRow, useWb } from '../ui.jsx'

function TagEditor({ title, values = [], options = [], editable, onSave }) {
  const [adding, setAdding] = useState(false)
  const [value, setValue] = useState('')
  const commit = async next => { await onSave([...new Set(next.filter(Boolean))]); setValue('') }
  const add = async event => {
    event.preventDefault()
    const tag = value.trim()
    if (tag && !values.includes(tag)) await commit([...values, tag])
    setAdding(false)
  }
  const tags = values.filter(Boolean)
  return <section className="cwb-project-tag-field"><header><strong>{title}</strong>{editable && !adding && <button type="button" className="cwb-inline-link" onClick={() => setAdding(true)}>编辑</button>}</header>
    <div className="cwb-project-tags">{tags.length ? tags.map(tag => <span className="cwb-project-tag" key={tag}>{tag}{editable && <button type="button" aria-label={`移除${tag}`} onClick={() => commit(tags.filter(value => value !== tag))}>×</button>}</span>) : <span className="cwb-muted">尚未记录</span>}</div>
    {adding && <form className="cwb-tag-add" onSubmit={add}><input autoFocus list={`tag-options-${title}`} value={value} onChange={event => setValue(event.target.value)} placeholder="输入标签后回车" /><datalist id={`tag-options-${title}`}>{options.map(option => <option key={option} value={option} />)}</datalist><button className="cwb-btn cwb-btn--small" type="submit">添加</button><button className="cwb-btn cwb-btn--small" type="button" onClick={() => setAdding(false)}>取消</button></form>}
  </section>
}

function CaseDrawer({ item, section, data, onClose }) {
  const { state, act, notify, nav } = useWb()
  const closeRef = useRef(null)
  const title = { activity: '全部进展', project: '项目信息', basics: '项目信息', dates: '日期与期限', preservation: '项目信息', proceedings: '项目信息', hearing: '庭审记录' }[section] || '项目信息'
  useEffect(() => { closeRef.current?.focus() }, [])
  useEffect(() => {
    const closeOnEscape = event => {
      if (event.key === 'Escape') onClose()
      if (event.key !== 'Tab') return
      const buttons = Array.from(closeRef.current?.closest('aside')?.querySelectorAll('button:not(:disabled),input,textarea,select,a[href]') || []).filter(el => el.getClientRects().length)
      if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1)?.focus() }
      if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0]?.focus() }
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [section])
  const saveTags = (field, values) => act('editProjectTags', { id: item.id, field, values }, { success: '项目参与方已更新' })
  const saveStageTags = (stageId, field, values) => act('editProjectStageTags', { stageId, field, values }, { success: '阶段标签已更新' })
  const isDispute = item.projectType === '争议解决' || ['诉讼', '仲裁'].includes(item.kind)
  return <div className="cwb-case-drawer-layer" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <aside className="cwb-case-drawer" role="dialog" aria-modal="true" aria-label={`${item.shortName} · ${title}`}>
      <header className="cwb-case-drawer-head"><div><small>{item.shortName}</small><h2>{title}</h2></div><button ref={closeRef} type="button" className="cwb-btn cwb-btn--small" onClick={onClose}>关闭</button></header>
      <div className="cwb-case-drawer-body">
        {section === 'activity' && <>
          <ol className="cwb-case-activity">{data.logs.length ? data.logs.map(row => <li key={row.id}><time>{String(row.at || '').replace('T', ' ')}</time><p>{row.text}</p>{(row.notes || []).map((note, index) => <div className="cwb-case-activity-note" key={`${row.id}-note-${index}`}><time>补充说明 · {String(note.at || row.at || '').replace('T', ' ')}</time><p>{note.text}</p></div>)}{row.taskId && <button className="cwb-inline-link" onClick={() => nav.go('tasks', { taskId: row.taskId })}>查看对应任务 →</button>}</li>) : <li className="cwb-empty">还没有进展记录。</li>}</ol>
          {data.express.length > 0 && <><h3 className="cwb-case-drawer-subhead">寄送记录</h3><ul className="cwb-case-drawer-list">{data.express.map(row => <li key={row.id}><b>{row.direction} · {row.content}</b><p>{row.status}{row.trackingNo ? ` · ${row.trackingNo}` : ''}</p>{row.returnStatus && <small>{row.returnStatus}</small>}</li>)}</ul></>}
        </>}
        {['project','basics'].includes(section) && <>
          <p className="cwb-project-kind">{item.projectType || (isDispute ? '争议解决' : '非诉服务')}项目</p>
          <h3 className="cwb-case-drawer-subhead">项目基本信息</h3>
          <dl className="cwb-case-facts">
            <div><dt>项目名称</dt><dd>{item.name}</dd></div>
            <div><dt>项目简称</dt><dd>{item.shortName || '尚未记录'}</dd></div>
            <div><dt>项目类型</dt><dd>{item.kind || item.projectType || (isDispute ? '争议解决' : '非诉服务')}</dd></div>
            <div><dt>项目状态</dt><dd><select value={item.lifecycleStatus || '办理中'} onChange={event => act('setCaseLifecycleStatus', { id: item.id, status: event.target.value }, { success: `案件状态已改为「${event.target.value}」` })}>{['待开始', '办理中', '已结案', '已归档'].map(status => <option key={status} value={status}>{status}</option>)}</select></dd></div>
            {item.lawyer && <div><dt>负责人</dt><dd>{item.lawyer}</dd></div>}
            {item.createdAt && <div><dt>建档时间</dt><dd>{String(item.createdAt).slice(0, 10)}</dd></div>}
          </dl>
          <TagEditor title="委托方" values={item.client || (item.plaintiff ? [item.plaintiff] : [])} options={['林某','澄远科技有限公司','甲贸易公司']} editable onSave={values => saveTags('client', values)} />
          <TagEditor title="相对方" values={item.counterparties || (item.defendant ? [item.defendant] : [])} options={['澄远科技有限公司','甲贸易公司','乙建材公司']} editable onSave={values => saveTags('counterparties', values)} />
          {!isDispute && <TagEditor title="服务事项" values={item.serviceScope || []} options={['常年法律顾问','合同审查','专项尽职调查','合规咨询']} editable onSave={values => saveTags('serviceScope', values)} />}
          {isDispute && <>
            <h3 className="cwb-case-drawer-subhead">程序阶段与案号</h3>
            {data.stages.length ? <div className="cwb-proceeding-list">{data.stages.map(stage => <article className="cwb-proceeding-card" key={stage.id} data-current={stage.current}>
              <header><div><h3>{stage.stage}</h3><span>{stage.status}{stage.current ? ' · 当前阶段' : ''}</span></div>{stage.filedAt && <time>{stage.filedAt}</time>}</header>
              <p>{stage.court || '承办机构未记录'}</p>
              {stage.caseNo && <p className="cwb-stage-case-no"><b>{stage.stage}案号</b>　{stage.caseNo}</p>}
              <TagEditor title="委托方在本阶段的地位" values={stage.clientPosition || []} options={['申请人','被申请人','原告','被告','上诉人','被上诉人','申请执行人','被执行人','第三人']} editable onSave={values => saveStageTags(stage.id, 'clientPosition', values)} />
              {(stage.causeOfAction?.length || !stage.stage.includes('执行')) && <TagEditor title={stage.stage.includes('仲裁') ? '争议事项' : '案由'} values={stage.causeOfAction || []} options={['劳动争议','确认劳动关系','工资及加班费','违法解除劳动合同','经济补偿金']} editable onSave={values => saveStageTags(stage.id, 'causeOfAction', values)} />}
              {(stage.contacts || []).length > 0 && <div className="cwb-stage-contacts"><strong>法院 / 仲裁机构联系人</strong>{stage.contacts.map((contact, index) => <div key={`${contact.name}-${index}`}><span>{contact.role} · {contact.name}</span><div>{(contact.phones || []).map((phone, phoneIndex) => <span className="cwb-phone-placeholder" key={`${phone}-${phoneIndex}`}>{phone}</span>)}</div></div>)}</div>}
            </article>)}</div> : <p className="cwb-empty">项目暂未记录程序阶段或案号。</p>}
            <h3 className="cwb-case-drawer-subhead">保全</h3>
            {data.preservations.length ? <div className="cwb-proceeding-list">{data.preservations.map(row => <article className="cwb-proceeding-card cwb-preservation-card" key={row.id}>
              <header><div><h3>{row.measure || '财产保全'}</h3><span>{row.status}{row.direction ? ` · ${row.direction}` : ''}</span></div>{row.endDate && <time>到期 {row.endDate}</time>}</header>
              {row.stageId && <p>关联阶段：{data.stages.find(stage => stage.id === row.stageId)?.stage || '未关联'}</p>}
              {row.target && <p>保全对象：{row.target}</p>}
              {(row.caseNumbers || []).map(number => <p className="cwb-stage-case-no" key={`${number.type}-${number.number}`}><b>{number.type}</b>　{number.number}</p>)}
              {(row.contacts || []).map((contact, index) => <div className="cwb-stage-contacts" key={`${contact.name}-${index}`}><strong>{contact.role} · {contact.name}</strong><div>{(contact.phones || []).map((phone, phoneIndex) => <span className="cwb-phone-placeholder" key={`${phone}-${phoneIndex}`}>{phone}</span>)}</div></div>)}
              {row.materials?.length > 0 && <div className="cwb-project-tags">{row.materials.map(name => <span className="cwb-project-tag" key={name}>{name}</span>)}</div>}
            </article>)}</div> : <p className="cwb-empty">本项目尚未申请保全。</p>}
          </>}
          {!isDispute && <><h3 className="cwb-case-drawer-subhead">项目节点</h3><p className="cwb-empty">非诉项目记录委托事项、交付节点和相关文件，不显示诉讼案号、原被告或诉讼地位。</p></>}
        </>}
        {section === 'dates' && <ul className="cwb-case-drawer-list">{data.dates.length ? data.dates.map(row => <li key={row.id}><div className="cwb-case-info-row"><time>{row.date}{row.time ? ` · ${row.time}` : ''}</time><b>{row.type}</b><span>{row.title}</span>{row.type === '法律期限' && <DeadlineStamp status={row.status} />}</div>{row.sourceDocumentId && <small>关联材料：{state.documents.find(doc => doc.id === row.sourceDocumentId)?.name || '文书记录'}</small>}</li>) : <p className="cwb-empty">还没有已确认的日期节点。</p>}</ul>}
        {section === 'hearing' && <ul className="cwb-case-drawer-list">{data.hearings.length ? data.hearings.map(row => <li key={row.id}><article><h3>{row.date}{row.time ? ` · ${row.time}` : ''}</h3>{row.place && <p>{row.place}</p>}{row.court && <p>{row.court}</p>}{row.judge && <p>承办法官：{row.judge}</p>}{row.summonsFile && <p>{row.summonsFile}</p>}{(row.rescheduleHistory || []).length > 0 && <details className="cwb-reschedule"><summary>改期历史（{row.rescheduleHistory.length}）</summary>{row.rescheduleHistory.map((prev, index) => <p key={index}>{prev.date}{prev.time ? ` · ${prev.time}` : ''}{prev.place ? ` · ${prev.place}` : ''}{prev.court ? ` · ${prev.court}` : ''}</p>)}</details>}</article></li>) : <p className="cwb-empty">还没有已核对的庭审。</p>}</ul>}
      </div>
    </aside>
  </div>
}

function CaseDetail({ item, onBack, draft, onDraftChange, route }) {
  const { state, today, nav, act, onCaseChat, notify } = useWb()
  const [drawer, setDrawer] = useState(null)
  const [focusHandled, setFocusHandled] = useState('')
  const [record, setRecord] = useState(null)
  const [completionPrompt, setCompletionPrompt] = useState(null)
  const [completionNote, setCompletionNote] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const drawerTriggerRef = useRef(null)
  const openDrawer = (section, event) => { drawerTriggerRef.current = event?.currentTarget || null; setRecord(null); setDrawer(section) }
  const closeDrawer = () => {
    setDrawer(null)
    requestAnimationFrame(() => (drawerTriggerRef.current || document.querySelector('.cwb-case-capture-area textarea'))?.focus())
  }
  const dates = keyDates(state, today).filter(row => row.caseId === item.id)
  const tasks = state.tasks.filter(task => task.caseId === item.id)
  const openTasks = tasks.filter(task => task.level !== 'step' && isOpen(task))
  const logs = state.worklog.filter(row => row.caseId === item.id)
  const hearings = state.hearings.filter(row => row.caseId === item.id)
  const preservations = state.preservations.filter(row => row.caseId === item.id)
  const deadlines = state.deadlines.filter(row => row.caseId === item.id)
  const stages = state.stages.filter(row => row.caseId === item.id)
  const activeStage = stages.find(stage => stage.current)
  const express = state.express.filter(row => row.caseId === item.id)
  const data = { dates: record?.startsWith('deadline:') ? dates.filter(row => row.id === record) : dates, logs,
    hearings: record?.startsWith('hearing:') ? hearings.filter(row => 'hearing:' + row.id === record) : hearings,
    preservations: record?.startsWith('preservation:') ? preservations.filter(row => 'preservation:' + row.id === record) : preservations, deadlines, stages, express }
  useEffect(() => {
    const focus = route.params.focus
    if (!focus || focusHandled === focus) return
    const section = focus.startsWith('hearing:') ? 'hearing' : focus.startsWith('preservation:') ? 'project' : 'dates'
    drawerTriggerRef.current = null
    setDrawer(section)
    setRecord(focus); setFocusHandled(focus)
  }, [route.params.focus, focusHandled])
  const openChat = async fresh => {
    const context = [`项目：${item.name}`, activeStage?.caseNo ? `${activeStage.stage}案号：${activeStage.caseNo}` : '', activeStage?.court ? `承办机构：${activeStage.court}` : '', logs[0] ? `最近进展：${logs[0].text}` : '', openTasks[0] ? `待办：${openTasks[0].title}` : ''].filter(Boolean).join('\n')
    try { await onCaseChat?.(item, { fresh, context }) } catch (error) { notify(error.message, 'error') }
  }
  const latest = logs[0]
  const saveCompletionNote = async event => {
    event.preventDefault()
    if (!completionPrompt || !completionNote.trim()) return
    setSavingNote(true)
    const result = await act('addProgress', { taskId: completionPrompt.id, text: completionNote.trim() }, { success: '补充说明已记入全部进展' })
    setSavingNote(false)
    if (result.ok) { setCompletionPrompt(null); setCompletionNote('') }
  }
  return <div className="cwb-case-layout">
    <nav className="cwb-case-quick-links" aria-label="项目导航">
      <button type="button" className="cwb-case-nav-back" onClick={onBack}>← 项目列表</button>
      <button type="button" onClick={event => openDrawer('project', event)}>项目信息</button>
      <button type="button" onClick={event => openDrawer('activity', event)}>全部进展</button>
      <button type="button" className="cwb-case-folder-link" onClick={() => openLocalFolder({caseId: item.id}, notify)} title="在 Harness 中打开项目文件夹">打开项目文件夹</button>
    </nav>
    <div className="cwb-case-main-column">
      <div className="cwb-case-detail-head">
        <span>{item.projectType || (item.kind === '非诉' ? '非诉服务' : '争议解决')}{activeStage ? ` · ${activeStage.stage}` : item.stage && item.kind === '非诉' ? ` · ${item.stage}` : ''}</span>
        <h2>{item.name}</h2>
      </div>

      <div className="cwb-case-overview">
        <section className="cwb-case-last-touch"><small>最近进展{latest ? ` · ${latest.at.replace('T', ' ')}` : ''}</small><p>{latest?.text || item.judgmentSummary || '还没有进展记录'}</p>
          <div className="cwb-case-actions"><button type="button" className="cwb-btn cwb-btn--primary cwb-btn--small" onClick={() => openChat(false)}>{item.recentSessionId || item.workspaceId ? '继续项目会话' : '开始会话'}</button></div>
        </section>
      </div>

      <section className="cwb-case-capture-area"><div className="cwb-case-capture-title"><div><span>项目事项</span><h3>任务与进展</h3></div></div>
        <CaptureComposer key={item.id} caseId={item.id} compact value={draft || ''} onChange={onDraftChange} />
        {completionPrompt && <form className="cwb-completion-note" onSubmit={saveCompletionNote}>
          <div><strong>「{completionPrompt.title}」已完成</strong><span>要为这条历史记录补充说明吗？可以留空并跳过。</span></div>
          <textarea value={completionNote} onChange={event => setCompletionNote(event.target.value)} placeholder="可选：记录完成情况或结果" rows={2} />
          <div><button type="submit" className="cwb-btn cwb-btn--primary cwb-btn--small" disabled={!completionNote.trim() || savingNote}>{savingNote ? '保存中…' : '保存说明'}</button><button type="button" className="cwb-btn cwb-btn--small" onClick={() => { setCompletionPrompt(null); setCompletionNote('') }}>跳过</button></div>
        </form>}
        {openTasks.length > 0 && <ul className="cwb-case-checklist">{openTasks.slice(0, 4).map(task => <TaskRow key={task.id} task={task} compact onCompleted={setCompletionPrompt} onOpen={() => nav.go('tasks', { taskId: task.id })} />)}</ul>}
        {openTasks.length > 4 && <button type="button" className="cwb-inline-link" onClick={() => nav.go('tasks', { caseId: item.id })}>查看全部 {openTasks.length} 项任务</button>}
      </section>
    </div>
    {drawer && <CaseDrawer item={item} section={drawer} data={data} onClose={closeDrawer} />}
  </div>
}

function CaseSortMenu({ sort, onChange }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const options = [
    { value: 'deadline', label: '近期项目期限' },
    { value: 'activity', label: '最近进展' },
  ]
  const selected = options.find(option => option.value === sort) || options[0]
  useEffect(() => {
    if (!open) return undefined
    const close = event => {
      if (event.key === 'Escape') setOpen(false)
      if (event.type === 'pointerdown' && !rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => { document.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close) }
  }, [open])
  return <div className="cwb-case-sort"><span>排序</span><div className="cwb-sort-menu" ref={rootRef}>
    <button type="button" className="cwb-sort-trigger" aria-label={`项目排序：${selected.label}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {selected.label}<svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="m4 6 4 4 4-4" /></svg>
    </button>
    {open && <div className="cwb-sort-popover" role="menu" aria-label="项目排序方式">{options.map(option => <button type="button" key={option.value} role="menuitemradio" aria-checked={sort === option.value} onClick={() => { onChange(option.value); setOpen(false) }}><span>{option.label}</span>{sort === option.value && <span aria-hidden="true">✓</span>}</button>)}</div>}
  </div></div>
}

export function Cases() {
  const { state, today, route, nav, act } = useWb()
  const [selected, setSelected] = useState(route.params.caseId || null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('办理中')
  const [sort, setSort] = useState('deadline')
  const [lastCase, setLastCase] = useState(route.params.caseId || null)
  const [drafts, setDrafts] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('cwb.case.drafts') || '{}') } catch { return {} }
  })
  useEffect(() => { sessionStorage.setItem('cwb.case.drafts', JSON.stringify(drafts)) }, [drafts])
  const [showNewCase, setShowNewCase] = useState(false)
  const [newCaseName, setNewCaseName] = useState('')
  const searchRef = useRef(null)
  const bodyScrollRef = useRef(0)
  const returnFocusRef = useRef(false)
  const createdCaseRef = useRef(null)
  useEffect(() => { setSelected(route.params.caseId || null) }, [route.params.caseId])
  useEffect(() => {
    const body = document.querySelector('.cwb-body')
    if (selected) {
      body?.scrollTo(0, 0)
    } else if (body) {
      body.scrollTop = bodyScrollRef.current
      if (returnFocusRef.current) { searchRef.current?.focus(); returnFocusRef.current = false }
    }
  }, [selected])
  const searchMatches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return state.cases.filter(item => {
      const stageNumbers = state.stages.filter(stage => stage.caseId === item.id).map(stage => stage.caseNo)
      const searchable = [item.name, item.shortName, item.caseNo, item.plaintiff, item.defendant, ...(item.client || []), ...(item.counterparties || []), ...stageNumbers].join(' ').toLowerCase()
      return !needle || searchable.includes(needle)
    })
  }, [state.cases, state.stages, query])
  const statusCounts = useMemo(() => Object.fromEntries(['待开始', '办理中', '已结案', '已归档'].map(status => [status, searchMatches.filter(item => (item.lifecycleStatus || '办理中') === status).length])), [searchMatches])
  const filtered = useMemo(() => {
    const rows = searchMatches.filter(item => (item.lifecycleStatus || '办理中') === statusFilter)
    const nextByCase = new Map(rows.map(item => [item.id, nextKeyDate(state, item.id, today)]))
    const latestByCase = new Map(rows.map(item => [item.id, state.worklog.filter(log => log.caseId === item.id).reduce((latest, log) => !latest || log.at > latest ? log.at : latest, '')]))
    return rows.sort((left, right) => {
      if (sort === 'activity') return (latestByCase.get(right.id) || '').localeCompare(latestByCase.get(left.id) || '')
      const leftDate = nextByCase.get(left.id)
      const rightDate = nextByCase.get(right.id)
      if (leftDate && rightDate) return (leftDate.date + (leftDate.time || '99:99')).localeCompare(rightDate.date + (rightDate.time || '99:99'))
      if (leftDate) return -1
      if (rightDate) return 1
      return (latestByCase.get(right.id) || '').localeCompare(latestByCase.get(left.id) || '')
    })
  }, [searchMatches, state, statusFilter, sort, today])
  const current = state.cases.find(item => item.id === selected)
  const selectCase = id => { if (!createdCaseRef.current) bodyScrollRef.current = document.querySelector('.cwb-body')?.scrollTop || 0; setLastCase(id); setSelected(id); nav.go('cases', { caseId: id }) }
  const returnToList = () => {
    returnFocusRef.current = true
    if (createdCaseRef.current && current?.id === createdCaseRef.current) {
      setStatusFilter(current.lifecycleStatus || '待开始')
      setQuery('')
      setLastCase(current.id)
      createdCaseRef.current = null
    }
    setSelected(null)
    nav.go('cases')
  }
  const createCase = async event => {
    event.preventDefault()
    const result = await act('createCase', { name: newCaseName }, { success: `已建立项目档案：「${newCaseName}」` })
    if (result.ok) { setShowNewCase(false); setNewCaseName(''); createdCaseRef.current = result.result.caseId; bodyScrollRef.current = 0; selectCase(result.result.caseId) }
  }
  return <div className="cwb-content cwb-workspace-page cwb-cases-page">
    {!current ? <section className="cwb-case-picker">
      <label className="cwb-case-search"><span aria-hidden="true">⌕</span><input ref={searchRef} type="search" value={query} onChange={event => { bodyScrollRef.current = 0; document.querySelector('.cwb-body')?.scrollTo(0, 0); setQuery(event.target.value) }} placeholder="搜索委托方、相对方、项目名称或案号" aria-label="搜索项目" /></label>
      <div className="cwb-case-list-toolbar"><div className="cwb-case-status-tabs" role="tablist" aria-label="项目整体状态">{['待开始', '办理中', '已结案', '已归档'].map(status => <button key={status} type="button" role="tab" aria-selected={statusFilter === status} onClick={() => { setStatusFilter(status); bodyScrollRef.current = 0; document.querySelector('.cwb-body')?.scrollTo(0, 0) }}>{status}<span>{statusCounts[status]}</span></button>)}</div>
        <CaseSortMenu sort={sort} onChange={setSort} />
      </div>
      <div className="cwb-case-picker-list" aria-live="polite">{filtered.map(item => <button key={item.id} type="button" aria-current={item.id === lastCase ? 'true' : undefined} onClick={() => selectCase(item.id)}>
        <strong>{item.shortName || item.name}</strong>
        <span>{[(item.client || [item.plaintiff]).filter(Boolean).join(' / '), (item.counterparties || [item.defendant]).filter(Boolean).join(' / '), state.stages.find(stage => stage.caseId === item.id && stage.current)?.caseNo || item.caseNo].filter(Boolean).join(' · ')}</span>
        <small>{[item.stage, item.kind === '非诉' ? '非诉服务' : item.projectType || '争议解决'].filter(Boolean).join(' · ')}</small>
      </button>)}{!filtered.length && <div className="cwb-case-empty"><p>{query ? '此状态下没有匹配的项目。' : `没有「${statusFilter}」项目。`}</p>{query && <button type="button" className="cwb-inline-link" onClick={() => setQuery('')}>清空搜索</button>}</div>}</div>
      {!showNewCase ? <button type="button" className="cwb-new-case-link" onClick={() => setShowNewCase(true)}>＋ 新建项目档案</button> : <form className="cwb-case-create" onSubmit={createCase}><input autoFocus value={newCaseName} onChange={event => setNewCaseName(event.target.value)} placeholder="项目名称或委托方" aria-label="项目名称" /><button type="submit" className="cwb-btn cwb-btn--primary cwb-btn--small" disabled={!newCaseName.trim()}>建档</button><button type="button" className="cwb-btn cwb-btn--small" onClick={() => setShowNewCase(false)}>取消</button></form>}
    </section> : <main className="cwb-case-detail" key={current.id}><CaseDetail item={current} route={route} onBack={returnToList} draft={drafts[current.id]} onDraftChange={text => setDrafts(value => ({ ...value, [current.id]: text }))} /></main>}
  </div>
}

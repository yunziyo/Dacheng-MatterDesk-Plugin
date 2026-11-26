import { useState } from 'react'
import { CaseLink, Section, Stamp, useWb } from './ui.jsx'

const KIND_NAMES = {
  payment_notice: '缴费通知书',
  preservation_notice: '查封保全通知书', preservation_result: '查封结果告知书',
  summons: '传票', summons_change: '开庭改期通知', judgment: '判决书',
}

function editableField(preview, label, key, type = 'text', multiline = false) {
  const { act } = useWb()
  const value = preview.extracted?.[key] ?? ''
  const save = next => act('updatePreview', { id: preview.id, patch: { extracted: { [key]: next } } })
  return <label className="cwb-field" key={key}>{label}{multiline
    ? <textarea rows="3" value={value} onChange={event => save(event.target.value)} />
    : <input type={type} value={value} onChange={event => save(event.target.value)} />}</label>
}

function DocumentExtractionBody({ preview }) {
  const { state, act } = useWb()
  const props = preview.extracted?.properties ?? []
  const changeProperty = (index, patch) => {
    const next = props.map((item, row) => row === index ? { ...item, ...patch } : item)
    act('updatePreview', { id: preview.id, patch: { extracted: { properties: next } } })
  }
  const preservation = preview.documentKind.startsWith('preservation_')
  const payment = preview.documentKind === 'payment_notice'
  return <div className="cwb-preview-details">
    <p className="cwb-preview-lead">原文件：<b>{preview.fileName}</b> · {KIND_NAMES[preview.documentKind]} · 核对后才会更新案件和日历</p>
    <label className="cwb-field">所属案件<select value={preview.caseId || ''} onChange={event => act('updatePreview', { id: preview.id, patch: { caseId: event.target.value || null } })}><option value="">选择唯一案件</option>{state.cases.map(item => <option key={item.id} value={item.id}>{item.shortName} · {item.caseNo}</option>)}</select></label>
    {editableField(preview, '案号', 'caseNo')}
    {editableField(preview, '法院', 'court')}
    {payment ? <>
      <p className="cwb-preview-lead">核对文书上明确记载的截止日或期间及起算依据。确认后建立“跟进客户缴费”待办；截止前三天提醒你跟进。</p>
      {editableField(preview, '文书明确截止日期（如有）', 'paymentDeadline', 'date')}
      {editableField(preview, '文书记载的缴费期间', 'paymentPeriod')}
      {editableField(preview, '期间起算依据', 'startBasis')}
      {editableField(preview, '金额（如文书载明）', 'paymentAmount')}
      {editableField(preview, '原文页码或证据位置', 'evidence')}
    </> : preservation ? <>
      {editableField(preview, '被保全人', 'debtor')}
      {editableField(preview, '文书落款日期', 'docDate', 'date')}
      <h4>按财产项目核对措施、结果与期限</h4>
      {props.map((item, index) => <fieldset key={index} className="cwb-property-fieldset"><legend>财产项目 {index + 1}</legend>
        {['property', 'measure', 'actualResult', 'amount', 'executionStartDate', 'executionDate', 'expiryDate', 'sourceLocation'].map(key => <label key={key} className="cwb-field">{{ property: '具体财产／账户', measure: '采取措施', actualResult: '实际执行结果', amount: '金额', executionStartDate: '实际开始日期', executionDate: '执行日期', expiryDate: '到期日期', sourceLocation: '原文位置' }[key]}<input type={['executionStartDate', 'executionDate', 'expiryDate'].includes(key) ? 'date' : 'text'} value={item[key] || ''} onChange={event => changeProperty(index, { [key]: event.target.value })} /></label>)}
      </fieldset>)}
      {!props.length && <p className="cwb-calendar-hint">技能结果尚未提供逐项财产信息，必须补齐后才能应用。</p>}
    </> : ['summons', 'summons_change'].includes(preview.documentKind) ? <>
      <label className="cwb-preview-check"><input type="checkbox" checked={preview.isReschedule || preview.documentKind === 'summons_change'} disabled={preview.documentKind === 'summons_change'} onChange={event => act('updatePreview', { id: preview.id, patch: { isReschedule: event.target.checked, hearingTargetId: null } })} />这份通知是对已有庭审的改期</label>
      {(preview.isReschedule || preview.documentKind === 'summons_change') && <label className="cwb-field">对应的原庭审<select value={preview.hearingTargetId || ''} onChange={event => act('updatePreview', { id: preview.id, patch: { hearingTargetId: event.target.value || null } })}><option value="">请选择要更新的已有庭审</option>{state.hearings.filter(row => row.caseId === preview.caseId).map(row => <option key={row.id} value={row.id}>{row.date} {row.time || ''} · {row.place || '地点待补'} · {row.summonsFile || '传票未关联'}</option>)}</select><small>确认后只更新这条庭审的有效日期；原日期和原传票仍保留在案件记录中。</small></label>}
      {editableField(preview, '开庭日期', 'hearingDate', 'date')}
      {editableField(preview, '开庭时间', 'hearingTime', 'time')}
      {editableField(preview, '地点', 'place')}
      {editableField(preview, '审判人员', 'judge')}
      {editableField(preview, '法官联系方式', 'judgePhone')}
    </> : <>
      {editableField(preview, '文书落款日期', 'docDate', 'date')}
      {editableField(preview, '送达日期（需核对回证）', 'servedDate', 'date')}
      {editableField(preview, '裁判结果', 'result', 'text', true)}
      {editableField(preview, '明确提取到的上诉期届满日（选填）', 'appealDeadline', 'date')}
      {editableField(preview, '规则及来源位置', 'rule', 'text', true)}
      {editableField(preview, '核对说明', 'caveat', 'text', true)}
    </>}
    <p className="cwb-calendar-hint">提取来源和页码需由 Harness 技能提供。日期字段没有证据时请留空；系统不会自行推算确定法律期限。</p>
  </div>
}

function DailySummaryBody({ preview }) {
  const { act } = useWb()
  return <div className="cwb-preview-details">
    <p>日期：{preview.summaryDate} · 汇总文字仅包含案件进度，不附加文件或个人任务列表。</p>
    <label className="cwb-field">汇总内容<textarea rows="8" value={preview.summary} onChange={event => act('updatePreview', { id: preview.id, patch: { summary: event.target.value } })} /></label>
    <p className="cwb-calendar-hint">{preview.connectionStatus || '飞书尚未接入'}。确认后只会标记为已核对并保存在本机，不会发送到飞书。</p>
  </div>
}

const Body = { documentExtraction: DocumentExtractionBody, dailyFeishu: DailySummaryBody }

export function PreviewCard({ preview }) {
  const { state, act } = useWb()
  const [busy, setBusy] = useState(false)
  const CurrentBody = Body[preview.kind]
  const confirmOperation = preview.kind === 'dailyFeishu' ? 'confirmDailySummary' : 'confirmPreview'
  const settle = async op => {
    setBusy(true)
    const caseName = state.cases.find(item => item.id === preview.caseId)?.shortName
    const success = op !== confirmOperation
      ? `已放弃「${preview.fileName || preview.title}」的待核对草稿`
      : preview.kind === 'dailyFeishu'
        ? `「${preview.title}」已核对并留存在本机，未发送到飞书`
        : `已核对并应用「${preview.fileName}」${caseName ? ` · ${caseName}` : ''}`
    await act(op, { id: preview.id }, { success })
    setBusy(false)
  }
  return <article className="cwb-preview">
    <header className="cwb-preview-head"><Stamp tone="alert" dashed>待核对</Stamp><span className="cwb-preview-kind">{preview.kind === 'dailyFeishu' ? '每日进度汇总' : KIND_NAMES[preview.documentKind]}</span><h3>{preview.title}</h3></header>
    <div className="cwb-preview-meta">{preview.caseId && <CaseLink caseId={preview.caseId} />}<span>来源：{preview.fileName || '工作台进度记录'} · {preview.createdAt.replace('T', ' ')}</span></div>
    <div className="cwb-preview-body">{CurrentBody ? <CurrentBody preview={preview} /> : <p className="cwb-muted">没有可显示的核对内容。</p>}</div>
    <footer className="cwb-preview-foot"><button type="button" className="cwb-btn cwb-btn--ghost" disabled={busy} onClick={() => settle('dismissPreview')}>放弃草稿</button><button type="button" className="cwb-btn cwb-btn--accent" disabled={busy || !CurrentBody} onClick={() => settle(confirmOperation)}>{preview.kind === 'dailyFeishu' ? '确认并留存' : '确认并应用'}</button></footer>
  </article>
}

export function PendingList({ emptyText = '没有待核对事项。' }) {
  const { state } = useWb()
  const pending = state.previews.filter(item => item.status === 'pending' && ['documentExtraction', 'dailyFeishu'].includes(item.kind))
  if (pending.length === 0) return <div className="cwb-empty">{emptyText}</div>
  return <div className="cwb-preview-list">{pending.map(preview => <PreviewCard key={preview.id} preview={preview} />)}</div>
}


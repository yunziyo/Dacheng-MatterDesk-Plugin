import { useEffect, useState } from 'react'
import { SAMPLE_ASSIGNMENT_TEXT } from '../../../host/sample-data.js'
import { PendingList } from '../previews.jsx'
import { Section, useWb } from '../ui.jsx'

export function Materials() {
  const { state, route, act, onIntakeChat, notify } = useWb()
  const [text, setText] = useState(SAMPLE_ASSIGNMENT_TEXT)
  const [caseId, setCaseId] = useState('c1')
  const [section, setSection] = useState(route.params.start || 'upload')
  useEffect(() => { if (route.params.start) setSection(route.params.start) }, [route.params.start])
  const startAssignment = async event => { event.preventDefault(); await act('startAssignmentPreview', { text }) }
  const tabs = [['upload', '判决书核对'], ['assignment', '任务安排'], ['evidence', '证据目录'], ['wechat', '微信截图']]
  const unfiled = state.documents.filter(doc => !doc.caseId).length
  const pendingCases = state.cases.filter(item => item.intakeState === 'pending').length
  return <div className="cwb-content cwb-workspace-page">
    <div className="cwb-page-title"><div><h1>材料</h1><p>四种匿名样例流程 · 识别结果先核对，再由你确认</p></div></div>
    {onIntakeChat && (unfiled > 0 || pendingCases > 0) && <div className="cwb-material-box" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
      <div><strong>{pendingCases > 0 ? `有 ${pendingCases} 个项目还是文件夹名，等待识别` : `有 ${unfiled} 份材料还没有归属案件`}</strong><p>让 AI 读取材料正文：识别案件归属、案件名称与当事人；传票/保全/缴费等文书会提取开庭日期、保全到期日等关键日期，生成待核对草稿，确认后自动进入关键日期与提醒。</p></div>
      <button type="button" className="cwb-btn cwb-btn--primary" onClick={async () => { try { await onIntakeChat() } catch (error) { notify(error.message, 'error') } }}>让 AI 识别建档</button>
    </div>}
    <div className="cwb-material-tabs">{tabs.map(([id, label]) => <button key={id} aria-current={section === id} onClick={() => setSection(id)}>{label}</button>)}</div>
    <div className="cwb-material-layout"><div className="cwb-material-main">
      {section === 'upload' && <Section title="判决书识别" note="匿名样例，不读取或上传真实文件"><div className="cwb-material-box"><strong>民事判决书-癸餐饮.pdf</strong><p>样例含案号、裁判结果、文书落款日期及手写送达回证。生成后可核对送达日期，程序计算候选上诉期。</p><button className="cwb-btn cwb-btn--primary" onClick={() => act('startJudgmentPreview', {})}>演示识别并核对</button></div></Section>}
      {section === 'assignment' && <Section title="粘贴任务安排" note="原型内置这一段匿名样例"><form className="cwb-material-box" onSubmit={startAssignment}><label className="cwb-field">安排文字<textarea rows="7" value={text} onChange={event => setText(event.target.value)} /></label><p>有具体时间的安排形成 Outlook 日程；只有截止日期的形成任务。每项可在预览里调整或取消。</p><button className="cwb-btn cwb-btn--primary" disabled={!text.trim()}>拆解并预览</button></form></Section>}
      {(section === 'evidence' || section === 'wechat') && <Section title={section === 'evidence' ? '证据目录整理' : '微信截图过程记录'} note="匿名样例，不访问真实文件"><div className="cwb-material-box"><label className="cwb-field">所属案件 <select value={caseId} onChange={event => setCaseId(event.target.value)}>{state.cases.map(item => <option key={item.id} value={item.id}>{item.shortName}</option>)}</select></label><p>{section === 'evidence' ? '先检查拟分类、拟命名和共享文件索引；共享原件留在原处。' : '生成带截图文件名、时间和发言位置的 Markdown 过程记录；截图里的附件只标注文件名。'}</p><button className="cwb-btn cwb-btn--primary" onClick={() => act(section === 'evidence' ? 'startEvidencePreview' : 'startWechatPreview', { caseId })}>生成预览</button></div></Section>}
      <Section title="最近材料" count={state.documents.length}><ul className="cwb-simple-list">{state.documents.slice(0, 8).map(item => <li key={item.id}><b>{item.type}</b><span>{item.content ? <details><summary>{item.name}</summary><pre className="cwb-markdown-preview">{item.content}</pre></details> : item.name}</span><small>{item.receivedAt}</small></li>)}</ul></Section>
    </div><aside className="cwb-material-pending"><Section title="待确认预览" count={state.previews.filter(item => item.status === 'pending').length}><PendingList /></Section></aside></div>
  </div>
}

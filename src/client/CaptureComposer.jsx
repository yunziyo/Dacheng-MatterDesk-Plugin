import { useMemo, useRef, useState } from 'react'
import { interpretCapture } from '../../shared/interpret.js'
import { openLocalFolder, runOp, uploadFiles, importFolderFiles, registerFolderFiles } from './api.js'
import { readDroppedItems } from './file-drop.js'
import { useWb } from './ui.jsx'

const asAttachment = blob => ({
  blob, name: blob.name || '文件', size: Number(blob.size || 0), type: blob.type || '',
  path: typeof blob.path === 'string' ? blob.path : '', relativePath: blob.name || '文件',
})

/** One natural-language entry point used on the home page and inside a case. */
export function CaptureComposer({ caseId = null, compact = false, value, onChange }) {
  const { state, today, act, nav, notify, pickDirectory, ensureCaseWorkspace, onIntakeChat } = useWb()
  const [internalText, setInternalText] = useState('')
  const text = value === undefined ? internalText : value
  const setText = next => { setInternalText(next); onChange?.(next) }
  const [files, setFiles] = useState([])
  const [feedback, setFeedback] = useState('')
  const [choices, setChoices] = useState([])
  const [taskChoices, setTaskChoices] = useState([])
  const [busy, setBusy] = useState(false)
  const [readingDrop, setReadingDrop] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [folderProjectKind, setFolderProjectKind] = useState('诉讼')
  const [receipts, setReceipts] = useState([])
  const [folderReceipts, setFolderReceipts] = useState([])
  const fileRef = useRef(null)
  const attachmentGroups = useMemo(() => {
    const groups = []
    const groupIndex = new Map()
    files.forEach((file, index) => {
      if (!file.sourceGroupId) {
        groups.push({ key: `${file.relativePath || file.name}-${index}`, label: file.relativePath || file.name, remove: () => setFiles(current => current.filter((_, at) => at !== index)) })
        return
      }
      let group = groupIndex.get(file.sourceGroupId)
      if (!group) {
        group = { key: file.sourceGroupId, label: file.sourceGroupName || '文件夹', count: 0, sourceGroupId: file.sourceGroupId }
        groupIndex.set(file.sourceGroupId, group)
        groups.push(group)
      }
      group.count += 1
    })
    return groups.map(group => group.sourceGroupId ? { ...group, display: `${group.label} · ${group.count} 个文件`, remove: () => setFiles(current => current.filter(file => file.sourceGroupId !== group.sourceGroupId)) } : { ...group, display: group.label })
  }, [files])

  const undo = async receipt => {
    const result = await runOp('undoChange', { changeId: receipt.changeId })
    if (result.ok) {
      setReceipts(current => current.map(row => row.changeId === receipt.changeId ? { ...row, undone: true } : row))
      notify(`已撤回：${receipt.summary}`, result.result?.cleanupWarning ? 'error' : undefined)
    } else notify(result.error, 'error')
  }

  const keepReceipt = (result, summary, message = summary) => {
    const changeId = result?.result?.changeId
    if (result?.ok && changeId) setReceipts(current => [{ changeId, summary, message }, ...current].slice(0, 8))
  }

  const upload = async (selectedFiles, caseForFile, note, fileOptions) => {
    if (!selectedFiles.length) return
    const results = await uploadFiles(selectedFiles, caseForFile, note, { ...fileOptions, state })
    const added = results.map((row, index) => {
      const fileName = selectedFiles[index]?.relativePath || selectedFiles[index]?.name || '文件'
      if (!row.ok) return { summary: fileName, message: `未接收：${row.error}` }
      if (row.result?.duplicate && !row.result?.changeId) return { summary: fileName, message: '内容重复，沿用已有文件记录' }
      const path = row.result?.path
      const dest = path
        ? `${row.result?.duplicate ? '内容相同，沿用目标文件' : row.result?.movedOriginal ? '已移动原件到' : '已归档上传副本到'} ${path}`
        : row.result?.needsDirectory ? '已收件；案件目录未绑定，原文件仍在原处' : row.result?.hasOriginalPath ? '已收件，原件仍在原处' : row.result?.archiveStatus || '上传副本已放入工作台收件区'
      return { documentId: row.result?.documentId, changeId: row.result?.changeId, summary: `接收文件「${fileName}」`, message: `${fileName} · ${dest}` }
    })
    setReceipts(current => [...added.filter(row => row.changeId), ...current].slice(0, 8))
    const received = added.filter(row => !row.message.startsWith('未接收'))
    const rejected = added.filter(row => row.message.startsWith('未接收'))
    const details = [...received.slice(0, 3), ...rejected.slice(0, 3)].map(row => row.message)
    const more = Math.max(0, added.length - details.length)
    setFeedback(`${received.length} 个文件已接收${rejected.length ? `，${rejected.length} 个未接收` : ''}${more ? `，另有 ${more} 个结果` : ''}${details.length ? `：${details.join('；')}` : ''}`)
    if (results.some(row => !row.ok)) notify(added.filter(row => row.message.startsWith('未接收')).map(row => row.message).join('；'), 'error')
    return results
  }

  const isFolderRow = file => Boolean(file.fromDirectory && file.sourceGroupId)

  /**
   * Each dropped folder keeps its identity: the Host binds it to a real case
   * directory under the case root (creating the case when needed), then the
   * files are copied in one request at a time.
   */
  const importFolderGroups = async (rows, targetCaseId) => {
    const groups = new Map()
    rows.forEach(row => {
      const key = row.sourceGroupId
      if (!groups.has(key)) groups.set(key, { name: row.sourceGroupName || String(row.relativePath || '').split('/')[0] || '文件夹', rows: [] })
      groups.get(key).rows.push(row)
    })
    const outcome = []
    for (const group of groups.values()) {
      const knownCase = targetCaseId
        ? state.cases.find(item => item.id === targetCaseId)
        : state.cases.find(item => item.name === group.name || item.shortName === group.name)
      const boundDir = knownCase ? state.settings.caseFolders?.[knownCase.id] : ''
      const copyIntoCase = Boolean(targetCaseId && boundDir)
      let binding = boundDir && knownCase
        ? { caseId: knownCase.id, caseShortName: knownCase.shortName, caseDir: boundDir, createdCase: false, boundExistingFolder: !copyIntoCase, previousWorkspaceId: knownCase.workspaceId || '' }
        : null

      if (!binding) {
        // An unbound folder is bound where it lives: ask once, copy nothing.
        const folderPath = await askFolder(`「${group.name}」所在的文件夹`)
        if (!folderPath) { outcome.push({ ok: false, name: group.name, rows: group.rows, error: '没有选择文件夹，已跳过' }); continue }
        const prepared = await runOp('prepareFolderImport', { folderName: group.name, caseId: targetCaseId, kind: folderProjectKind, folderPath })
        if (!prepared.ok) { outcome.push({ ok: false, name: group.name, rows: group.rows, error: prepared.error }); continue }
        binding = prepared.result
      }

      const onProgress = (index, total) => setFeedback(`${copyIntoCase ? '正在复制' : '正在登记'}「${group.name}」${index}/${total}`)
      let written = copyIntoCase
        ? await importFolderFiles(group.rows, { caseId: binding.caseId, folderName: group.name, onProgress })
        : await registerFolderFiles(group.rows, { caseId: binding.caseId, onProgress })

      // The case may still point at a folder that has since moved or been
      // deleted; ask where it lives now and bind there before giving up.
      let rebound = false
      if (!copyIntoCase && written.every(row => !row.ok) && pickDirectory) {
        const folderPath = await askFolder(`「${group.name}」现在的位置`)
        if (folderPath) {
          const fixed = await runOp('prepareFolderImport', { folderName: group.name, caseId: binding.caseId, kind: folderProjectKind, folderPath })
          if (fixed.ok) {
            binding = { ...fixed.result, previousWorkspaceId: binding.previousWorkspaceId || '' }
            rebound = true
            written = await registerFolderFiles(group.rows, { caseId: binding.caseId, onProgress })
          }
        }
      }

      let workspaceNote = ''
      if (ensureCaseWorkspace) {
        try { await ensureCaseWorkspace(binding) }
        catch (error) { workspaceNote = friendlyWorkspaceError(error) }
      }
      const registered = written.filter(row => row.ok).length
      outcome.push({
        ok: registered > 0, name: group.name, rows: group.rows, caseId: binding.caseId, caseShortName: binding.caseShortName,
        caseDir: binding.caseDir, createdCase: binding.createdCase, boundExistingFolder: !copyIntoCase,
        copyIntoCase, rebound, repointed: binding.repointed || 0, workspaceNote,
        written: registered,
        failed: group.rows.filter((_, index) => !written[index]?.ok),
        failedErrors: written.filter(row => !row.ok).map(row => `${row.name}：${row.error}`),
        error: registered ? '' : `没有在「${binding.caseDir}」里找到这些文件`,
      })
    }
    return outcome
  }

  const friendlyWorkspaceError = error => {
    const message = String(error?.message || '')
    if (/ENOENT|invalid-path|no such file|not a directory/i.test(message)) return 'Harness 工作区没有建立：这个文件夹当前不可用'
    return 'Harness 工作区没有建立'
  }

  /** Ask for a folder on disk, reporting a cancelled or failed picker once. */
  const askFolder = async (label = '文件夹') => {
    if (!pickDirectory) return ''
    try { return await pickDirectory() } catch (error) { notify(error.message, 'error'); return '' }
  }

  const submit = async (event, overrideCaseId = caseId) => {
    event?.preventDefault?.()
    if (busy || readingDrop) return
    const message = text.trim()
    const chosenFiles = [...files]
    if (!message && !chosenFiles.length) return
    setBusy(true); setFeedback(''); setChoices([]); setTaskChoices([]); setFolderReceipts([])
    let failedFolders = []
    try {
      const folderRows = chosenFiles.filter(isFolderRow)
      const pending = chosenFiles.filter(file => !isFolderRow(file))
      if (folderRows.length) {
        const imported = await importFolderGroups(folderRows, overrideCaseId)
        const okRows = imported.filter(row => row.ok)
        const badRows = imported.filter(row => !row.ok)
        const failedFiles = okRows.flatMap(row => row.failed || [])
        failedFolders = badRows.flatMap(row => row.rows)
        setFolderReceipts(okRows)
        setFiles([...failedFolders, ...failedFiles, ...pending])
        const notes = okRows.map(row => {
          const action = row.createdCase ? `已新建项目「${row.name}」` : row.rebound ? `已改绑「${row.caseShortName || row.name}」` : `已使用「${row.caseShortName || row.name}」`
          const body = row.copyIntoCase ? `复制 ${row.written} 个文件到项目文件夹` : `登记 ${row.written} 个文件（未复制）`
          const extra = [row.repointed ? `${row.repointed} 份旧材料已指向原文件` : '', row.workspaceNote].filter(Boolean).join('；')
          return `${action}：${body}${extra ? `；${extra}` : ''}`
        })
        if (okRows.some(row => row.createdCase) && onIntakeChat) {
          // A folder just became a project with a temporary name; let the AI read
          // the materials and propose the real case name and parties.
          setTimeout(() => { Promise.resolve(onIntakeChat()).catch(() => {}) }, 900)
        }
        if (notes.length) {
          setFeedback(notes.join('｜'))
          if (okRows.some(row => row.createdCase)) notify(`已按文件夹建立项目：${okRows.map(row => `「${row.name}」`).join('、')}`)
        }
        if (badRows.length) {
          const first = badRows[0]
          setFeedback(current => `${current ? `${current}｜` : ''}「${first.name}」没有登记文件：${first.error}。把文件夹重新拖进来、选择它现在的位置即可改绑`)
          notify(`「${first.name}」没有登记文件：${first.error}`, 'error')
        }
        if (badRows.length) notify(badRows.map(row => `「${row.name}」未写入：${row.error}`).join('；'), 'error')
        if (!message) return
      }

      const parsed = message
        ? interpretCapture(message, { state, today, defaultCaseId: overrideCaseId, hasFiles: chosenFiles.length > 0 })
        : { kind: 'attachment', caseId: overrideCaseId }
      if (parsed.kind === 'clarify') {
        setFeedback(parsed.question)
        setChoices(parsed.choices || [])
        setTaskChoices(parsed.taskChoices || [])
        setBusy(false)
        return
      }

      if (parsed.kind === 'discuss') {
        setFeedback(parsed.question)
        setBusy(false)
        return
      }

      let boundCaseId = parsed.caseId ?? overrideCaseId ?? null
      if (parsed.kind === 'source') {
        const summary = `链接已登记${boundCaseId ? ` · ${state.cases.find(item => item.id === boundCaseId)?.shortName || ''}` : ''}，等待下载技能处理`
        const result = await act('queueSourceLink', { url: parsed.url, caseId: boundCaseId })
        keepReceipt(result, summary)
        if (result.ok) setText('')
      } else if (parsed.kind === 'task') {
        const summary = `${parsed.waitingOn ? '已加入跟进中' : '已添加'}：「${parsed.title}」${parsed.date ? ` · ${parsed.date}${parsed.start ? ` ${parsed.start.slice(11)}` : parsed.period ? ` ${parsed.period}待安排` : ' · 待安排'}` : ''}${parsed.due ? ` · 截止 ${parsed.due}` : ''}`
        const result = await act('addTask', {
          title: parsed.title, level: 'task', caseId: boundCaseId,
          due: parsed.due || null, date: parsed.date || null, start: parsed.start || null,
          period: parsed.period || '', waitingOn: parsed.waitingOn || '',
        })
        keepReceipt(result, summary)
        if (result.ok) setText('')
      } else if (parsed.kind === 'progress') {
        const summary = `已记入「${state.cases.find(item => item.id === parsed.caseId)?.shortName || '项目'}」：${parsed.text}`
        const result = await act('recordProgress', { caseId: parsed.caseId, text: parsed.text })
        keepReceipt(result, summary)
        if (result.ok) setText('')
      } else if (parsed.kind === 'complete') {
        const task = state.tasks.find(row => row.id === parsed.taskId)
        const summary = `已完成「${task?.title || '任务'}」`
        const result = await act('completeTask', { id: parsed.taskId })
        keepReceipt(result, summary)
        if (result.ok) setText('')
      } else if (parsed.kind === 'createCase') {
        const result = await act('createCase', { name: parsed.name }, { success: `已建立项目档案：「${parsed.name}」` })
        if (result.ok) { setText(''); nav.go('cases', { caseId: result.result.caseId }) }
      }

      if (pending.length) {
        const uploaded = await upload(pending, boundCaseId, message, parsed.kind === 'attachment' ? parsed : undefined)
        const failedPlain = pending.filter((file, index) => !uploaded[index]?.ok)
        setFiles([...failedFolders, ...failedPlain])
        if (!failedPlain.length && parsed.kind === 'attachment') setText('')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleDrop = async event => {
    event.preventDefault()
    setDragActive(false)
    setReadingDrop(true)
    try {
      const result = await readDroppedItems(event.dataTransfer)
      const pathByName = {}
      result.folders.forEach((name, index) => { if (result.folderPaths?.[index]) pathByName[name] = result.folderPaths[index] })
      const enriched = result.files.map(file => (file.sourceGroupName && pathByName[file.sourceGroupName]) ? { ...file, sourcePath: pathByName[file.sourceGroupName] } : file)
      setFiles(current => [...current, ...enriched])
      const folderCount = result.folders.length
      const fileCount = result.files.length
      const summary = folderCount
        ? `已从 ${result.folders.map(name => `「${name}」`).join('、')} 读取 ${fileCount} 个文件`
        : `已添加 ${fileCount} 个文件`
      const errors = result.errors.slice(0, 3).join('；')
      const willBind = folderCount ? `，点击“记录”会绑定这个文件夹（不复制文件）` : '，点击“记录”导入'
      setFeedback(`${summary}${result.errors.length ? `；${result.errors.length} 项未读取：${errors}` : willBind}`)
    } catch (error) {
      setFeedback(error.message || '读取拖入内容失败')
    } finally { setReadingDrop(false) }
  }

  return <section className={`cwb-chat-capture${compact ? ' cwb-chat-capture--compact' : ''}${dragActive ? ' is-dragging' : ''}`} onDragEnter={event => { if (event.dataTransfer?.types?.includes('Files')) setDragActive(true) }} onDragOver={event => event.preventDefault()} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragActive(false) }} onDrop={handleDrop}>
    {!compact && <div className="cwb-chat-label"><span>工作台收件口</span><small>任务、进展、待跟进、项目材料和法院链接，从一句话开始</small></div>}
    <form onSubmit={submit}>
      <label className="cwb-chat-box">
        <textarea rows={compact ? 2 : 2} value={text} onChange={event => setText(event.target.value)} onPaste={event => { const pasted = [...(event.clipboardData?.files || [])]; if (pasted.length) { event.preventDefault(); setFiles(current => [...current, ...pasted.map(asAttachment)]) } }} placeholder={caseId ? '在这个项目里安排任务、记录进展，或放入相关材料…' : '告诉我这件事要做什么，或把文件和法院链接放进来…'} aria-label="用自然语言记录工作" />
        <span className="cwb-chat-actions">
          <button type="button" className="cwb-chat-attach" onClick={() => fileRef.current?.click()} aria-label="添加文件">＋</button>
          <input ref={fileRef} type="file" multiple hidden onChange={event => { setFiles(current => [...current, ...Array.from(event.target.files || []).map(asAttachment)]); event.target.value = '' }} />
          <button className="cwb-btn cwb-btn--primary" disabled={busy || readingDrop || (!text.trim() && !files.length)}>{readingDrop ? '读取中…' : busy ? '保存中…' : '记录'}</button>
        </span>
      </label>
    </form>
    {files.length > 0 && <div className="cwb-chat-files" aria-label={`已添加 ${files.length} 个文件`}><small>已添加 {files.length} 个文件</small>{attachmentGroups.map(group => <span key={group.key} title={group.display}>{group.display}<button type="button" aria-label={`移除${group.label}`} onClick={group.remove}>×</button></span>)}</div>}
    {files.some(isFolderRow) && !caseId && <div className="cwb-folder-import-note"><span>按文件夹名称绑定本地项目文件夹，不复制文件；尚未绑定的项目会先让你选择这个文件夹在磁盘上的位置。</span><label>项目类型<select value={folderProjectKind} onChange={event => setFolderProjectKind(event.target.value)}><option value="诉讼">诉讼 / 仲裁</option><option value="非诉">非诉服务</option></select></label><small>原文件夹不会被移动或复制。需要异地副本时再单独归档。</small></div>}
    {feedback && <div className="cwb-chat-feedback" role="status">{feedback}
      {choices.length > 0 && <div className="cwb-chat-choices">{choices.map(item => <button type="button" key={item.id} onClick={() => { setChoices([]); submit(null, item.id) }}>{item.shortName} · {item.caseNo || item.stage}</button>)}</div>}
      {taskChoices.length > 0 && <div className="cwb-chat-choices">{taskChoices.map(item => <button type="button" key={item.id} onClick={async () => { const summary = `已完成「${item.title}」`; const result = await act('completeTask', { id: item.id }); keepReceipt(result, summary); if (result.ok) { setText(''); setTaskChoices([]); setFeedback('') } }}>{item.title}</button>)}</div>}
    </div>}
    {receipts.map(receipt => <div className="cwb-chat-receipt" key={receipt.changeId}><span>{receipt.message}</span>{receipt.documentId && !receipt.undone && <button type="button" onClick={() => openLocalFolder({documentId: receipt.documentId}, notify)}>打开所在文件夹</button>}{receipt.undone ? <small>已撤回</small> : <button type="button" onClick={() => undo(receipt)}>撤回这条</button>}</div>)}
    {folderReceipts.map((receipt, index) => <div className="cwb-chat-receipt" key={`folder-${receipt.caseId}-${index}`}><span title={receipt.caseDir}>{receipt.createdCase ? '新建项目' : '项目'}「{receipt.name}」· {receipt.boundExistingFolder ? `登记 ${receipt.written} 个文件，未复制` : `复制 ${receipt.written} 个文件`}{receipt.repointed ? ` · ${receipt.repointed} 份旧材料已指向原文件` : ''}{receipt.workspaceNote ? ` · ${receipt.workspaceNote}` : ''}</span><button type="button" onClick={() => openLocalFolder({ caseId: receipt.caseId }, notify)}>打开项目文件夹</button><button type="button" onClick={() => nav.go('cases', { caseId: receipt.caseId })}>查看项目</button></div>)}
    {!compact && <p className="cwb-chat-hint">支持明确的任务、日期/时段、等待跟进、项目进展和链接归档。复杂或含糊的表达会先问清；未接入的识别与下载能力不会冒充已完成。</p>}
  </section>
}

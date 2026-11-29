/** Acceptance checks for the local-first workbench workflow. */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDays, today } from '../shared/dates.js'
import { keyDates, remindersForDay } from '../shared/derive.js'
import { createStore } from '../host/store.js'

const temp = mkdtempSync(join(tmpdir(), 'case-workbench-check-'))
const persistPath = join(temp, 'workbench.json')
const files = join(temp, 'inbox')
const root = join(temp, 'cases')
mkdirSync(files, { recursive: true })
mkdirSync(join(root, '甲贸易诉乙建材', '委托袋', '材料'), { recursive: true })
const store = createStore({ persistPath, fileRoot: files })
const state = () => store.snapshot().state
const run = (op, args) => store.run(op, args, 'user')

try {
  // Legacy projects migrate once to the active status; new projects start in
  // the separate pre-work state and explicit changes retain source/history.
  const legacyPath = join(temp, 'legacy.json')
  writeFileSync(legacyPath, JSON.stringify({ schemaVersion: 2, state: { cases: [{ id: 'legacy-case', name: '旧项目' }], tasks: [] } }))
  const legacyStore = createStore({ persistPath: legacyPath, fileRoot: files })
  assert.equal(legacyStore.snapshot().state.cases[0].lifecycleStatus, '办理中')
  assert.equal(legacyStore.snapshot().state.caseLifecycleStatusVersion, 2)
  assert.equal(JSON.parse(readFileSync(legacyPath, 'utf8')).state.caseLifecycleStatusVersion, 2)

  run('updateSettings', { patch: { rootPath: root } })

  // Case progress, task checklist, notes, and case navigation share stable IDs.
  const createdCase = run('createCase', { name: '发票归档验收案', shortName: '验收案' })
  assert.equal(state().cases.find(row => row.id === createdCase.caseId).lifecycleStatus, '办理中')
  const lifecycle = run('setCaseLifecycleStatus', { id: createdCase.caseId, status: '已结案' })
  const lifecycleLog = state().changeLog[0]
  assert.equal(lifecycle.oldStatus, '办理中')
  assert.equal(lifecycle.newStatus, '已结案')
  assert.equal(lifecycleLog.source, 'user')
  assert.equal(lifecycleLog.oldStatus, '办理中')
  assert.equal(lifecycleLog.newStatus, '已结案')
  run('undoChange', { changeId: lifecycle.changeId })
  assert.equal(state().cases.find(row => row.id === createdCase.caseId).lifecycleStatus, '办理中')
  assert.throws(() => run('setCaseLifecycleStatus', { id: createdCase.caseId, status: '待开始' }), /案件状态只能是/)
  assert.throws(() => run('setCaseLifecycleStatus', { id: createdCase.caseId, status: '已判决' }), /案件状态只能是/)
  run('editProjectTags', { id: createdCase.caseId, field: 'client', values: ['客户甲', '客户甲', ''] })
  assert.deepEqual(state().cases.find(row => row.id === createdCase.caseId).client, ['客户甲'])
  run('editProjectStageTags', { stageId: 's2', field: 'clientPosition', values: ['申请人', '第三人', '申请人'] })
  assert.deepEqual(state().stages.find(row => row.id === 's2').clientPosition, ['申请人', '第三人'])
  const nonLitigation = run('createCase', { name: '非诉尽调验收项目', kind: '非诉', plaintiff: '误填委托方', defendant: '误填相对方', caseNo: '不应保存', client: ['客户公司'], counterparties: ['交易对方'], serviceScope: ['专项尽职调查'] })
  const nonLitigationItem = state().cases.find(row => row.id === nonLitigation.caseId)
  assert.equal(nonLitigationItem.stage, '非诉')
  assert.equal(nonLitigationItem.caseNo, '')
  assert.equal(nonLitigationItem.plaintiff, '')
  assert.equal(nonLitigationItem.defendant, '')
  assert.deepEqual(nonLitigationItem.client, ['客户公司'])
  assert.deepEqual(nonLitigationItem.counterparties, ['交易对方'])
  assert.throws(() => run('editCase', { id: nonLitigation.caseId, patch: { caseNo: '非诉案号' } }), /非诉项目不使用/)
  const stageDocument = run('ingestFile', { name: '阶段材料.pdf', caseId: 'c1', stageId: 's1', category: '庭前材料', contentBase64: Buffer.from('stage document').toString('base64') })
  assert.equal(state().documents.find(row => row.id === stageDocument.documentId).stageId, 's1')
  const folderDocument = run('ingestFile', { name: '仲裁证据.pdf', relativePath: '劳动仲裁/证据/仲裁证据.pdf', caseId: 'c1', stage: '仲裁', category: '法院文件', contentBase64: Buffer.from('folder document').toString('base64') })
  assert.equal(state().documents.find(row => row.id === folderDocument.documentId).relativePath, '劳动仲裁/证据/仲裁证据.pdf')
  assert.ok(folderDocument.path.endsWith(join('劳动仲裁', '证据', '仲裁证据.pdf')))
  run('recordProgress', { caseId: createdCase.caseId, text: '已联系法院确认材料清单。' })
  const parent = run('addTask', { title: '交发票', caseId: createdCase.caseId, note: '客户需要纸质原件' })
  const step = run('addTask', { level: 'step', parentId: parent.taskId, title: '核对发票' })
  run('completeTask', { id: step.taskId })
  run('editTask', { id: parent.taskId, note: '已核对，等待客户寄回原件' })
  assert.ok(state().worklog.some(row => row.text === '已联系法院确认材料清单。'))
  assert.equal(state().tasks.find(row => row.id === parent.taskId).note, '已核对，等待客户寄回原件')
  assert.equal(state().tasks.find(row => row.id === step.taskId).status, '已完成')
  assert.equal(state().tasks.find(row => row.id === step.taskId).caseId, createdCase.caseId)
  run('completeTask', { id: parent.taskId })
  run('addProgress', { taskId: parent.taskId, text: '客户已确认收到原件。' })
  const completion = state().worklog.find(row => row.taskId === parent.taskId && row.kind === 'task_completion')
  assert.equal(completion.text, '完成任务：交发票')
  assert.deepEqual(completion.notes.map(row => row.text), ['客户已确认收到原件。'])
  assert.equal(state().worklog.filter(row => row.taskId === parent.taskId).length, 1)

  // Moving and resizing scheduled work keeps the separately recorded deadline.
  const day = today()
  const schedule = run('addTask', { title: '日历拖动验收', caseId: createdCase.caseId, due: day, date: day, start: `${day}T02:15`, duration: 30 })
  assert.throws(() => run('addTask', { title: '低于最短时长', date: day, start: `${day}T03:00`, duration: 5 }), /15 到 720/)
  run('moveTaskSchedule', { id: schedule.taskId, date: day, start: `${day}T21:30` })
  run('resizeTaskSchedule', { id: schedule.taskId, duration: 45 })
  let scheduled = state().tasks.find(row => row.id === schedule.taskId)
  assert.equal(scheduled.schedule.start, `${day}T21:30`)
  assert.equal(scheduled.schedule.end, `${day}T22:15`)
  assert.equal(scheduled.due, day)
  run('moveTaskSchedule', { id: schedule.taskId, date: day, start: `${day}T23:45` })
  scheduled = state().tasks.find(row => row.id === schedule.taskId)
  assert.equal(scheduled.schedule.end, `${addDays(day, 1)}T00:30`)

  // Unconfirmed extraction candidates stay out of actionable date views.
  const dates = keyDates(state(), day)
  assert.ok(dates.some(row => row.id === 'hearing:h1' && row.time === '09:30'))
  assert.ok(dates.some(row => row.id === 'deadline:dl2'))
  assert.ok(!dates.some(row => row.id === 'deadline:dl1'))
  assert.ok(dates.every(row => !('gaps' in row)))
  const preservationDates = keyDates({ ...state(), preservations: [
    { id: 'pending-preservation', caseId: createdCase.caseId, target: '待核实财产', endDate: addDays(day, 2), status: '待核实' },
    { id: 'active-preservation', caseId: createdCase.caseId, target: '已核实财产', endDate: addDays(day, 3), status: '保全中' },
  ] }, day)
  assert.ok(!preservationDates.some(row => row.id === 'preservation:pending-preservation'))
  assert.ok(preservationDates.some(row => row.id === 'preservation:active-preservation'))
  const preservationReminders = remindersForDay({ ...state(), hearings: [], tasks: [], deadlines: [], settings: { ...state().settings, reminderDays: [] }, preservations: [
    { id: 'pending-reminder', caseId: createdCase.caseId, target: '待核实事项', endDate: addDays(day, 45), status: '待核实' },
    { id: 'active-reminder', caseId: createdCase.caseId, target: '已确认事项', endDate: addDays(day, 45), status: '保全中' },
  ] }, day)
  assert.deepEqual(preservationReminders.map(row => row.id), ['active-reminder'])

  // Invoice goes beside the existing mandate materials and can be undone alone.
  const invoice = run('ingestFile', {
    name: '已开发票.pdf', mime: 'application/pdf', contentBase64: Buffer.from('invoice fixture').toString('base64'),
    caseId: 'c1', documentType: 'invoice', category: '发票', receivedAt: day, batchId: 'invoice-test',
  })
  const expectedFolder = join(root, '甲贸易诉乙建材', '委托袋', '材料')
  assert.equal(invoice.archiveStatus, '已归档副本')
  assert.equal(invoice.path, join(expectedFolder, '已开发票.pdf'))
  assert.ok(existsSync(invoice.path))
  const undone = run('undoChange', { changeId: invoice.changeId })
  assert.equal(undone.undone, true)
  assert.ok(!existsSync(invoice.path))
  assert.ok(!state().documents.some(row => row.id === invoice.documentId))


  // Two real contract folders, one ambiguous receipt, cross-case correction,
  // unrelated later operation and scoped undo.
  const a = join(root, '甲贸易诉乙建材', '委托袋', '材料')
  const b = join(root, '发票归档验收案', '合同袋', '签约件')
  mkdirSync(b, { recursive: true })
  writeFileSync(join(a, '委托代理合同.pdf'), 'contract A')
  writeFileSync(join(b, '法律服务合同.pdf'), 'contract B')
  const unclear = run('ingestFile', { name:'散件.pdf', contentBase64:Buffer.from('unclear').toString('base64') })
  assert.equal(state().documents.find(row => row.id === unclear.documentId).caseId, null)
  const mixed = run('ingestFile', {
    name:'待归类发票.pdf', caseId:'c1', documentType:'invoice', category:'授权委托材料',
    contentBase64:Buffer.from('invoice from A').toString('base64'),
  })
  assert.equal(mixed.path, join(a,'待归类发票.pdf'))
  const correction = run('archiveDocument', { id:mixed.documentId, caseId:createdCase.caseId, category:'授权委托材料', documentType:'invoice' })
  assert.equal(correction.path, join(b,'待归类发票.pdf'))
  const other = run('addTask', { title:'乙案另外一件事', caseId:createdCase.caseId })
  run('undoChange', {changeId: correction.changeId})
  assert.ok(existsSync(mixed.path))
  assert.ok(!existsSync(correction.path))
  assert.equal(readFileSync(mixed.path,'utf8'),'invoice from A')
  assert.ok(state().tasks.some(row => row.id === other.taskId))

  // Identical user-owned target survives scoped undo and a second request is idempotent.
  writeFileSync(join(b,'已有发票.pdf'), 'user-owned')
  const existing = run('ingestFile', {
    name:'已有发票.pdf', caseId:createdCase.caseId, documentType:'invoice', category:'授权委托材料',
    contentBase64:Buffer.from('user-owned').toString('base64'),
  })
  assert.equal(existing.path,join(b,'已有发票.pdf'))
  run('undoChange',{changeId: existing.changeId})
  assert.equal(readFileSync(join(b,'已有发票.pdf'),'utf8'),'user-owned')
  const request = store.run('addTask',{ title:'一次提交' },'user','test-request')
  const repeated = store.run('addTask',{ title:'一次提交' },'user','test-request')
  assert.equal(request.taskId,repeated.taskId)
  assert.equal(state().tasks.filter(row => row.title === '一次提交').length,1)

  // Confirmed source documents drive dates and reminders. Repeats only return
  // the confirmed result, and completed payment follow-up stops its reminder.
  const paymentDay = addDays(day,3)
  const payment = run('ingestFile',{ name:'缴费通知书.pdf', caseId:createdCase.caseId,
    documentType:'payment_notice', category:'法院文件',
    contentBase64:Buffer.from('payment notice').toString('base64') })
  const paymentPreview = run('startDocumentExtraction',{documentId:payment.documentId,
    kind:'payment_notice', extracted:{paymentDeadline:paymentDay,startBasis:'通知书明示'}})
  assert.ok(!keyDates(state(),day).some(row => row.sourceDocumentId === payment.documentId))
  run('confirmPreview',{id:paymentPreview.previewId})
  run('confirmPreview',{id:paymentPreview.previewId})
  assert.equal(state().deadlines.filter(row => row.sourceDocumentId === payment.documentId).length,1)
  assert.equal(state().tasks.filter(row => row.paymentDocumentId === payment.documentId).length,1)
  const followup = state().tasks.find(row => row.paymentDocumentId === payment.documentId)
  assert.ok(remindersForDay(state(),day).some(row => row.id === followup.id))
  run('completeTask',{id:followup.id})
  assert.ok(!remindersForDay(state(),day).some(row => row.id === followup.id))

  const endDate = addDays(day,45)
  const preservation = run('ingestFile',{name:'查封结果.pdf',caseId:'c2',
    documentType:'preservation_result',category:'法院文件',
    contentBase64:Buffer.from('preservation notice').toString('base64')})
  const preservationPreview = run('startDocumentExtraction',{ documentId:preservation.documentId,
    kind:'preservation_notice', extracted:{stageId:'s3',properties:[{property:'测试账户',expiryDate:endDate,measure:'冻结银行存款',direction:'委托方申请',caseNumbers:[{type:'财保案号',number:'示例财保 001 号'},{type:'执保案号',number:'示例执保 002 号'}],contacts:[{name:'王法官',role:'保全联系人',phones:['示例电话 001','示例电话 002']}],materials:['保全裁定书','协助冻结通知书']}]}})
  run('confirmPreview',{id:preservationPreview.previewId})
  assert.ok(remindersForDay(state(),day).some(row => row.date === endDate))
  // A confirmed appeal deadline gets its own three-day heads-up.
  const judgment = run('ingestFile',{name:'判决书.pdf',caseId:'c2',documentType:'judgment',contentBase64:Buffer.from('judgment').toString('base64')})
  const judgmentPreview = run('startDocumentExtraction',{documentId:judgment.documentId,kind:'judgment',extracted:{servedDate:day,result:'驳回上诉，维持原判'}})
  run('confirmPreview',{id:judgmentPreview.previewId})
  const appeal = state().deadlines.find(row => row.sourceDocumentId === judgment.documentId)
  assert.equal(appeal.kind,'上诉期')
  assert.equal(appeal.status,'待核实')
  run('setDeadlineStatus',{id:appeal.id,status:'已确认'})
  assert.ok(remindersForDay(state(),addDays(appeal.date,-3)).some(row => row.id === appeal.id))
  assert.ok(!remindersForDay(state(),day).some(row => row.id === appeal.id))
  const extractedPreservation = state().preservations.find(row => row.sourceDocumentId === preservation.documentId)
  assert.equal(extractedPreservation.stageId, 's3')
  assert.deepEqual(extractedPreservation.caseNumbers.map(row => row.type), ['财保案号', '执保案号'])
  assert.deepEqual(extractedPreservation.contacts[0].phones, ['示例电话 001', '示例电话 002'])
  assert.deepEqual(extractedPreservation.materials, ['保全裁定书', '协助冻结通知书'])

  const summons = run('ingestFile',{name:'传票一.pdf',caseId:'c2',
    documentType:'summons',category:'法院文件',
    contentBase64:Buffer.from('summons first').toString('base64')})
  const firstPreview = run('startDocumentExtraction',{documentId:summons.documentId,
    kind:'summons',extracted:{hearingDate:addDays(day,7),hearingTime:'09:10',place:'第一法庭',stageId:'s3',judge:'吴法官',judgePhones:['示例法官电话 001','示例法官电话 002']}})
  run('confirmPreview',{id:firstPreview.previewId})
  const hearing = state().hearings.find(row => row.sourceDocumentId === summons.documentId)
  assert.deepEqual(hearing.contacts[0].phones, ['示例法官电话 001','示例法官电话 002'])
  assert.deepEqual(state().stages.find(row => row.id === 's3').contacts[0].phones, ['示例法官电话 001','示例法官电话 002'])
  const changeDoc = run('ingestFile',{name:'改期通知.pdf',caseId:'c2',
    documentType:'summons_change',category:'法院文件',
    contentBase64:Buffer.from('summons changed').toString('base64')})
  const changedPreview = run('startDocumentExtraction',{documentId:changeDoc.documentId,
    kind:'summons_change',extracted:{hearingDate:addDays(day,8),hearingTime:'14:00',place:'第二法庭'}})
  run('updatePreview',{id:changedPreview.previewId,patch:{hearingTargetId:hearing.id}})
  run('confirmPreview',{id:changedPreview.previewId})
  assert.equal(state().hearings.filter(row => row.id === hearing.id).length,1)
  assert.equal(state().hearings.find(row => row.id === hearing.id).rescheduleHistory[0].sourceDocumentId,summons.documentId)
  // A dropped folder becomes a case whose real directory under the case root
  // receives the files, keeping the folder's own structure.
  const folderImport = run('prepareFolderImport', { folderName: '柳工合同纠纷' })
  assert.equal(folderImport.createdCase, true)
  assert.equal(folderImport.caseDir, join(root, '柳工合同纠纷'))
  assert.ok(existsSync(folderImport.caseDir))
  const firstImport = run('importFolderFile', {
    caseId: folderImport.caseId, folderName: '柳工合同纠纷',
    relativePath: '柳工合同纠纷/起诉状.pdf', name: '起诉状.pdf',
    contentBase64: Buffer.from('complaint').toString('base64'), batchId: 'batch-check-0001',
  })
  assert.ok(existsSync(firstImport.path))
  assert.ok(firstImport.path.startsWith(folderImport.caseDir))
  assert.equal(readFileSync(firstImport.path, 'utf8'), 'complaint')
  const nestedImport = run('importFolderFile', {
    caseId: folderImport.caseId, folderName: '柳工合同纠纷',
    relativePath: '柳工合同纠纷/证据/合同.pdf', name: '合同.pdf',
    contentBase64: Buffer.from('contract').toString('base64'), batchId: 'batch-check-0001',
  })
  assert.ok(nestedImport.path.includes(join('证据', '合同.pdf')))
  assert.ok(existsSync(nestedImport.path))
  assert.equal(state().settings.caseFolders[folderImport.caseId], folderImport.caseDir)
  assert.equal(state().cases.find(row => row.id === folderImport.caseId).demoWorkspacePath, folderImport.caseDir)
  assert.equal(state().documents.filter(row => row.caseId === folderImport.caseId && row.archiveStatus === '已收件到项目文件夹').length, 2)
  const repeatedImport = run('importFolderFile', {
    caseId: folderImport.caseId, folderName: '柳工合同纠纷',
    relativePath: '柳工合同纠纷/起诉状.pdf', name: '起诉状.pdf',
    contentBase64: Buffer.from('complaint').toString('base64'), batchId: 'batch-check-0001',
  })
  assert.equal(repeatedImport.duplicate, true)
  assert.equal(state().documents.filter(row => row.caseId === folderImport.caseId).length, 2)
  const reusedBinding = run('prepareFolderImport', { folderName: '柳工合同纠纷' })
  assert.equal(reusedBinding.createdCase, false)
  assert.equal(reusedBinding.caseId, folderImport.caseId)

  // One-off backfill: materials still only in the inbox but carrying a folder
  // path are copied into a real case directory and re-homed to that case.
  const looseA = run('ingestFile', { name: '一.pdf', relativePath: '补档案A/材料/一.pdf', contentBase64: Buffer.from('one').toString('base64') })
  const looseB = run('ingestFile', { name: '二.pdf', relativePath: '补档案A/材料/二.pdf', caseId: 'c1', contentBase64: Buffer.from('two').toString('base64') })
  const single = run('ingestFile', { name: '散文件.pdf', contentBase64: Buffer.from('single').toString('base64') })
  const backfill = run('backfillFolderIntake', {})
  assert.equal(backfill.copied, 2)
  assert.equal(backfill.cases.length, 1)
  const backfillCase = backfill.cases[0]
  assert.equal(backfillCase.folder, '补档案A')
  assert.equal(backfillCase.createdCase, true)
  assert.ok(backfill.cases[0].caseDir.startsWith(root))
  const backfilledA = state().documents.find(row => row.id === looseA.documentId)
  const backfilledB = state().documents.find(row => row.id === looseB.documentId)
  assert.equal(backfilledA.caseId, backfillCase.caseId)
  assert.equal(backfilledB.caseId, backfillCase.caseId)
  assert.ok(existsSync(backfilledA.archivedPath))
  assert.ok(backfilledA.archivedPath.startsWith(backfillCase.caseDir))
  assert.ok(backfilledA.archivedPath.includes(join('收件-补档', '材料', '一.pdf')))
  assert.equal(readFileSync(backfilledA.archivedPath, 'utf8'), 'one')
  assert.equal(state().documents.find(row => row.id === single.documentId).caseId, null)
  assert.equal(state().documents.find(row => row.id === single.documentId).archivedPath, null)
  const secondBackfill = run('backfillFolderIntake', {})
  assert.equal(secondBackfill.copied, 0)
  assert.equal(secondBackfill.cases.length, 0)

  const restored = createStore({ persistPath, fileRoot: files })
  assert.equal(restored.snapshot().state.tasks.find(row => row.id === parent.taskId).note, '已核对，等待客户寄回原件')
  assert.equal(restored.snapshot().state.cases.find(row => row.id === createdCase.caseId).name, '发票归档验收案')
  console.log('store checks passed: task checklist, notes, scheduling, verified dates, archive placement, scoped undo, persistence')
} finally {
  rmSync(temp, { recursive: true, force: true })
}

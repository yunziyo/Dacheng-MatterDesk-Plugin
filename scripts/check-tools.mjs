/** Confirms that agent tools use the same safe Host operations as the UI. */
import assert from 'node:assert/strict'
import { createStore } from '../host/store.js'
import { registerTools } from '../host/tools.js'

import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const scratch = mkdtempSync(join(tmpdir(), 'case-workbench-tools-'))
process.on('exit', () => rmSync(scratch, { recursive:true,force:true }))
const store = createStore({ fileRoot:scratch })
const registered = new Map()
const ctx = { tools: { register(tool) { registered.set(tool.name, tool); return () => registered.delete(tool.name) } }, effect(fn) { fn() } }
registerTools(ctx, store)

for (const name of ['addTask', 'createCase', 'setCaseLifecycleStatus', 'createCaseStage', 'editCaseStage', 'editProjectTags', 'editProjectStageTags', 'editTask', 'recordProgress', 'scheduleTask', 'moveTaskSchedule', 'resizeTaskSchedule', 'startDocumentExtraction', 'listUnfiledDocuments', 'assignDocumentsToCase', 'intakeDocument', 'caseKeyDates', 'caseDocuments']) {
  assert.ok(registered.has(`case_workbench_${name}`), `missing case_workbench_${name}`)
}
assert.ok(!registered.has('case_workbench_confirmPreview'))
assert.ok(!registered.has('case_workbench_undoChange'))
const unfiled = JSON.parse(await registered.get('case_workbench_listUnfiledDocuments').execute({}))
assert.equal(typeof unfiled.count, 'number')
assert.ok(Array.isArray(unfiled.documents))

const createdCase = JSON.parse(await registered.get('case_workbench_createCase').execute({ name: '工具接口验收案', shortName: '工具验收' }))
assert.equal(createdCase.created, true)
assert.equal(store.snapshot().state.cases.find(row => row.id === createdCase.caseId).lifecycleStatus, '办理中')
const movedToActive = JSON.parse(await registered.get('case_workbench_setCaseLifecycleStatus').execute({ id: createdCase.caseId, status: '已结案' }))
assert.equal(movedToActive.oldStatus, '办理中')
assert.equal(store.snapshot().state.changeLog[0].source, 'agent')
const createdStage = JSON.parse(await registered.get('case_workbench_createCaseStage').execute({
  caseId: createdCase.caseId,
  stage: '劳动仲裁',
  caseNo: '(2026)劳人仲案字 001 号',
  court: '示例劳动人事争议仲裁委员会',
  clientPosition: ['申请人'],
  causeOfAction: ['劳动争议'],
  contacts: [{ name: '仲裁员', role: '承办仲裁员', phones: ['示例电话 001', '示例电话 002'] }],
  current: true,
}))
assert.equal(createdStage.created, true)
await registered.get('case_workbench_editCaseStage').execute({
  stageId: createdStage.stageId,
  patch: { causeOfAction: ['劳动争议', '违法解除劳动合同'] },
})
const persistedStage = store.snapshot().state.stages.find(row => row.id === createdStage.stageId)
assert.deepEqual(persistedStage.causeOfAction, ['劳动争议', '违法解除劳动合同'])
assert.deepEqual(persistedStage.contacts[0].phones, ['示例电话 001', '示例电话 002'])
await registered.get('case_workbench_editProjectTags').execute({ id: createdCase.caseId, field: 'counterparties', values: ['对方公司'] })
assert.deepEqual(store.snapshot().state.cases.find(row => row.id === createdCase.caseId).counterparties, ['对方公司'])
await registered.get('case_workbench_editProjectStageTags').execute({ stageId: 's2', field: 'causeOfAction', values: ['劳动争议'] })
assert.deepEqual(store.snapshot().state.stages.find(row => row.id === 's2').causeOfAction, ['劳动争议'])
const createdTask = JSON.parse(await registered.get('case_workbench_addTask').execute({ title: '核对开票记录', caseId: createdCase.caseId, note: '和委托代理合同放一起' }))
assert.equal(createdTask.created, true)
assert.equal(store.snapshot().state.tasks.find(row => row.id === createdTask.taskId).note, '和委托代理合同放一起')
const createdStep = JSON.parse(await registered.get('case_workbench_addTask').execute({ level: 'step', parentId: createdTask.taskId, title: '核对金额' }))
assert.equal(store.snapshot().state.tasks.find(row => row.id === createdStep.taskId).caseId, createdCase.caseId)
const progress = JSON.parse(await registered.get('case_workbench_recordProgress').execute({ caseId: createdCase.caseId, text: '已核实委托合同目录。' }))
assert.equal(progress.applied, true)
assert.ok(store.snapshot().state.worklog.some(row => row.caseId === createdCase.caseId && row.text === '已核实委托合同目录。'))
console.log(`tool checks passed: ${registered.size} registered; project lifecycle, case stages, task notes and progress share Host state`)

/** Acceptance checks for binding a folder that already exists on disk. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../host/store.js'

const temp = mkdtempSync(join(tmpdir(), 'case-workbench-bind-'))
try {
  const runRoot = join(temp, 'run')
  const caseRoot = join(temp, '案卷')
  mkdirSync(runRoot, { recursive: true })
  mkdirSync(join(caseRoot, '汤净', '2-立案材料'), { recursive: true })
  writeFileSync(join(caseRoot, '汤净', '2-立案材料', '起诉状.docx'), 'complaint')
  const real = realpathSync(join(caseRoot, '汤净'))

  // An earlier copy-based intake: the case points at a copy tree and its
  // document rows point at the copied files.
  const batchDir = join(caseRoot, '汤净副本', '2026-11-29-收件-f2f4e2e3')
  mkdirSync(join(batchDir, '2-立案材料'), { recursive: true })
  writeFileSync(join(batchDir, '2-立案材料', '起诉状.docx'), 'complaint')

  const store = createStore({ persistPath: join(runRoot, 'workbench-state.json'), fileRoot: join(runRoot, 'files') })
  const run = (op, args) => store.run(op, args, 'user')
  const state = () => store.snapshot().state

  const copied = run('prepareFolderImport', { folderName: '汤净', rootPath: temp })
  run('updateSettings', { patch: { caseFolders: { [copied.caseId]: join(caseRoot, '汤净副本') } } })
  run('registerFolderFile', { caseId: copied.caseId, relativePath: '2026-11-29-收件-f2f4e2e3/2-立案材料/起诉状.docx', name: '起诉状.docx' })

  // The old copy was deleted before the user rebound: the stale paths must not
  // block re-pointing at the real folder.
  rmSync(join(caseRoot, '汤净副本'), { recursive: true, force: true })

  const bound = run('prepareFolderImport', { folderName: '汤净', folderPath: real })
  assert.equal(bound.caseId, copied.caseId)
  assert.equal(bound.boundExistingFolder, true)
  assert.equal(bound.caseDir, real)
  assert.equal(bound.repointed, 1)
  assert.equal(state().settings.caseFolders[copied.caseId], real)
  assert.equal(state().cases.find(row => row.id === copied.caseId).demoWorkspacePath, real)

  const repointed = state().documents.find(row => row.caseId === copied.caseId && row.archivedPath === join(real, '2-立案材料', '起诉状.docx'))
  assert.ok(repointed, 'copied material is re-pointed at the real file')
  assert.equal(repointed.archiveOwned, false)

  // Picking the parent directory resolves to the folder itself.
  const parentBound = run('prepareFolderImport', { folderName: '汤净', folderPath: caseRoot })
  assert.equal(parentBound.caseDir, real)

  // Registering a file that already exists under the bound folder adds no copy.
  const registered = run('registerFolderFile', { caseId: copied.caseId, relativePath: '2-立案材料/起诉状.docx', name: '起诉状.docx' })
  assert.equal(registered.path, join(real, '2-立案材料', '起诉状.docx'))
  assert.equal(registered.duplicate, true)
  assert.equal(readFileSync(join(real, '2-立案材料', '起诉状.docx'), 'utf8'), 'complaint')

  // A missing path fails loudly instead of copying anything.
  assert.throws(() => run('registerFolderFile', { caseId: copied.caseId, relativePath: '缺失.pdf', name: '缺失.pdf' }), /没有找到/)

  // Old-style drops kept the folder name as the first path segment. Binding
  // that folder later adopts the still-unassigned materials and points them at
  // the real files instead of copying.
  const qiu = join(caseRoot, '邱霜飞')
  mkdirSync(join(qiu, '程序性材料'), { recursive: true })
  writeFileSync(join(qiu, '程序性材料', '起诉状.pdf'), 'qiu complaint')
  store.run('ingestFile', { name: '起诉状.pdf', relativePath: '邱霜飞/程序性材料/起诉状.pdf', contentBase64: Buffer.from('qiu complaint').toString('base64') }, 'user')
  store.run('ingestFile', { name: '传票.pdf', relativePath: '邱霜飞/程序性材料/传票.pdf', caseId: 'c1', contentBase64: Buffer.from('qiu summons').toString('base64') }, 'user')
  const qiuBind = run('prepareFolderImport', { folderName: '邱霜飞', folderPath: qiu })
  assert.equal(qiuBind.createdCase, true)
  assert.equal(qiuBind.adopted, 2, 'orphan materials are re-homed to the new case')
  assert.equal(qiuBind.pointed, 1, 'the file that exists is pointed at; the missing one stays in the inbox')
  const qiuDocs = state().documents.filter(d => d.caseId === qiuBind.caseId)
  const pointed = qiuDocs.find(d => d.name === '起诉状.pdf')
  assert.equal(pointed.archivedPath, realpathSync(join(qiu, '程序性材料', '起诉状.pdf')))
  assert.equal(pointed.archiveOwned, false)
  const orphan = qiuDocs.find(d => d.name === '传票.pdf')
  assert.equal(orphan.archivedPath, null, 'file absent from the real folder stays an inbox copy')
  assert.equal(orphan.caseId, qiuBind.caseId)

  console.log('bind checks passed: bind in place, parent resolution, repoint copies, no file writes')
} finally {
  rmSync(temp, { recursive: true, force: true })
}

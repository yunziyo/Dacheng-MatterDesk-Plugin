/** Acceptance checks for the one-off folder backfill. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../host/store.js'
import { renderBackfillReport, runFolderBackfill } from '../host/backfill.js'

const temp = mkdtempSync(join(tmpdir(), 'case-workbench-backfill-'))
try {
  const runRoot = join(temp, 'run')
  mkdirSync(runRoot, { recursive: true })
  const root = join(temp, '案卷')
  mkdirSync(root)
  const store = createStore({ persistPath: join(runRoot, 'workbench-state.json'), fileRoot: join(runRoot, 'files') })
  store.run('ingestFile', { name: 'a.pdf', relativePath: '测试案卷/材料/a.pdf', contentBase64: Buffer.from('a').toString('base64') }, 'user')
  store.run('ingestFile', { name: 'b.pdf', relativePath: '测试案卷/材料/b.pdf', caseId: 'c1', contentBase64: Buffer.from('b').toString('base64') }, 'user')
  store.run('ingestFile', { name: '散文件.pdf', contentBase64: Buffer.from('single').toString('base64') }, 'user')

  const progress = []
  const report = runFolderBackfill(store, runRoot, { rootPath: root, onProgress: row => progress.push(row) })
  assert.equal(report.copied, 2)
  assert.equal(report.reassigned, 1, 'a material already attached to another case is re-homed')
  assert.equal(report.cases.length, 1)
  assert.equal(report.cases[0].folder, '测试案卷')
  assert.ok(report.cases[0].createdCase)
  assert.ok(report.cases[0].caseDir.startsWith(root))
  assert.equal(progress.length, 2)
  assert.deepEqual(progress.map(row => row.index), [1, 2])
  assert.equal(progress[0].total, 2)

  const documents = store.snapshot().state.documents
  const copied = documents.filter(row => row.caseId === report.cases[0].caseId)
  assert.equal(copied.length, 2)
  assert.ok(copied.every(row => existsSync(row.archivedPath)))
  assert.ok(copied.every(row => row.archivedPath.startsWith(report.cases[0].caseDir)))
  assert.ok(copied.some(row => row.archivedPath.includes(join('收件-补档', '材料', 'a.pdf'))))
  const loose = documents.find(row => row.name === '散文件.pdf')
  assert.equal(loose.caseId, null)
  assert.equal(loose.archivedPath, null)

  const reportMarkdown = readFileSync(join(runRoot, 'folder-backfill-report.md'), 'utf8')
  assert.match(reportMarkdown, /测试案卷/)
  assert.match(reportMarkdown, /已复制：2 个文件/)

  const second = runFolderBackfill(store, runRoot, { rootPath: root })
  assert.equal(second.copied, 0)
  assert.equal(second.cases.length, 0)

  const failingRoot = join(temp, 'run-failing')
  mkdirSync(failingRoot)
  const failingStore = createStore({ persistPath: join(failingRoot, 'workbench-state.json'), fileRoot: join(failingRoot, 'files') })
  const failed = runFolderBackfill(failingStore, failingRoot, { rootPath: join(temp, '不存在的目录') })
  assert.ok(failed.error)
  assert.match(readFileSync(join(failingRoot, 'folder-backfill-report.md'), 'utf8'), /未执行/)

  assert.match(renderBackfillReport({ root: '/x', cases: [], copied: 0, skipped: 0, reassigned: 0, failures: [] }), /案卷根目录：\/x/)
  console.log('backfill checks passed: copy into case folders, progress, reassignment, report, idempotency, failure')
} finally {
  rmSync(temp, { recursive: true, force: true })
}

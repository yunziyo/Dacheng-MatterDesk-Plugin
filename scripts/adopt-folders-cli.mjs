#!/usr/bin/env node
/**
 * One-time data migration: bind the folders that already exist on disk.
 *
 * Run this with the Harness closed — it edits the workbench state file, and a
 * running Host would overwrite the change. It is idempotent: already-bound
 * folders are skipped, and materials are only ever pointed at real files.
 *
 * It does two things:
 *   1. Re-binds cases whose bound folder no longer exists.
 *   2. Binds folders captured earlier that still have no case (adopting the
 *      materials that came from them and pointing them at the real files).
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../host/store.js'

const pluginRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const runRoot = join(pluginRoot, '.run')

const argValue = name => {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : ''
}

const harnessRunning = () => {
  try { execFileSync('pgrep', ['-f', 'DeepSeek Harness.app'], { stdio: 'ignore' }); return true }
  catch { return false }
}

if (harnessRunning()) {
  console.error('检测到 DeepSeek Harness 正在运行。请先退出应用（⌘Q），再运行本脚本。')
  process.exit(1)
}

const parent = resolve(argValue('--root') || '/Users/mo/AAA麦当劳/A杨')
if (!existsSync(parent) || !statSync(parent).isDirectory()) {
  console.error(`父目录不存在或不是文件夹：${parent}`)
  process.exit(1)
}
const statePath = join(runRoot, 'workbench-state.json')
if (!existsSync(statePath)) { console.error('没有找到工作台数据文件。'); process.exit(1) }

const backupDir = join(runRoot, 'backups')
mkdirSync(backupDir, { recursive: true })
const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
const stamp = local.toISOString().replace(/[:.]/g, '-').slice(0, 19)
copyFileSync(statePath, join(backupDir, `workbench-state-before-adopt-${stamp}.json`))

const store = createStore({ persistPath: statePath, fileRoot: join(runRoot, 'files') })
const live = () => store.snapshot().state
const dirs = new Set(readdirSync(parent, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name))

console.log(`父目录：${parent}`)
console.log('开始补绑……\n')
const report = []

// 1. Re-bind cases whose bound folder no longer exists.
for (const item of live().cases) {
  const bound = live().settings.caseFolders?.[item.id] || item.demoWorkspacePath || ''
  if (bound && existsSync(bound)) continue
  const name = item.shortName || item.name
  if (!dirs.has(name)) continue
  const result = store.run('prepareFolderImport', { caseId: item.id, folderName: name, folderPath: join(parent, name) }, 'user')
  report.push({ kind: '改绑', name, ...result })
}

// 2. Bind folders captured earlier that still have no case.
const topGroups = new Map()
for (const doc of live().documents) {
  const rel = String(doc.relativePath || '')
  if (!rel.includes('/')) continue
  const top = rel.split('/')[0]
  if (dirs.has(top)) topGroups.set(top, (topGroups.get(top) || 0) + 1)
}
for (const [name, count] of topGroups) {
  const boundCase = live().cases.find(item => (item.name === name || item.shortName === name) && existsSync(live().settings.caseFolders?.[item.id] || item.demoWorkspacePath || ''))
  if (boundCase) continue
  const result = store.run('prepareFolderImport', { folderName: name, folderPath: join(parent, name) }, 'user')
  report.push({ kind: '新建并收养', name, count, ...result })
}

for (const row of report) {
  const pieces = [row.kind, `「${row.name}」`]
  if (row.count) pieces.push(`${row.count} 份材料`)
  if (row.repointed) pieces.push(`${row.repointed} 份已重指`)
  if (row.adopted) pieces.push(`${row.adopted} 份已收养`)
  if (row.pointed) pieces.push(`${row.pointed} 份指向原文件`)
  pieces.push(row.caseDir)
  console.log(`- ${pieces.join('，')}`)
}
console.log(report.length ? '\n完成。' : '\n没有需要补绑的项目（数据已经是最新的）。')

const md = [
  '# 文件夹补绑结果', '',
  `- 时间：${new Date().toISOString()}`,
  `- 父目录：${parent}`,
  `- 处理项目：${report.length} 个`,
  '',
]
for (const row of report) {
  md.push(`## ${row.name}`, '', `- 类型：${row.kind}`, `- 项目 ID：${row.caseId}`, `- 新建：${row.createdCase ? '是' : '否'}`, `- 已重指：${row.repointed}`, `- 已收养：${row.adopted}`, `- 指向原文件：${row.pointed}`, `- 案卷：${row.caseDir}`, '')
}
writeFileSync(join(runRoot, 'folder-adopt-report.md'), [...md, ''].join('\n'), 'utf8')
console.log(`报告：${join(runRoot, 'folder-adopt-report.md')}`)

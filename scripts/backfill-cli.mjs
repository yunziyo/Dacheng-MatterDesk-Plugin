#!/usr/bin/env node
/**
 * Backfill folder materials into real case directories.
 *
 * Run this while the Harness is closed: the Host keeps the workbench state in
 * memory and would overwrite changes written behind its back.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from '../host/store.js'
import { backfillReportPath, runFolderBackfill } from '../host/backfill.js'

const pluginRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const runRoot = join(pluginRoot, '.run')

const argValue = name => {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : ''
}

const harnessRunning = () => {
  try {
    execFileSync('pgrep', ['-f', 'DeepSeek Harness.app'], { stdio: 'ignore' })
    return true
  } catch { return false }
}

if (harnessRunning()) {
  console.error('检测到 DeepSeek Harness 正在运行。请先完全退出应用（⌘Q），再运行「补档.command」。')
  process.exit(1)
}

const rootPath = resolve(argValue('--root') || join(homedir(), 'Documents', '案件工作台案卷'))
mkdirSync(rootPath, { recursive: true })
const statePath = join(runRoot, 'workbench-state.json')
if (existsSync(statePath)) {
  const backupDir = join(runRoot, 'backups')
  mkdirSync(backupDir, { recursive: true })
  const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
  const stamp = local.toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const backupPath = join(backupDir, `workbench-state-before-backfill-${stamp}.json`)
  copyFileSync(statePath, backupPath)
  console.log(`已备份工作台状态：${backupPath}`)
}
const store = createStore({ persistPath: statePath, fileRoot: join(runRoot, 'files') })

console.log(`案卷根目录：${rootPath}`)
console.log('开始补档。材料较多时需要几分钟：期间请不要关闭这个窗口，也不要打开 DeepSeek Harness。\n')
const report = runFolderBackfill(store, runRoot, {
  rootPath,
  onProgress: ({ folder, index, total, name }) => {
    const line = `「${folder}」${index}/${total}  ${name}`
    process.stdout.write(`\r${line.slice(0, 86).padEnd(86)}`)
  },
})

if (report.error) {
  console.error(`\n补档没有执行：${report.error}`)
  console.error('修正后可用 --root 指定其它目录再运行一次。')
  process.exit(1)
}

console.log('\n')
for (const row of report.cases) {
  console.log(`- ${row.folder}：${row.documents} 份材料，复制 ${row.copied}，已存在跳过 ${row.skipped}，失败 ${row.failures.length}`)
  console.log(`  ${row.caseDir}`)
}
console.log(`\n合计：复制 ${report.copied}，跳过 ${report.skipped}，改归项目 ${report.reassigned}，失败 ${report.failures.length}`)
if (report.failures.length) report.failures.slice(0, 10).forEach(text => console.log(`  ! ${text}`))
console.log(`\n报告：${backfillReportPath(runRoot)}`)
console.log('现在可以重新打开 DeepSeek Harness 了。')

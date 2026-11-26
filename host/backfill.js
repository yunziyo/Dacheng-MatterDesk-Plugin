/**
 * One-off folder backfill.
 *
 * The dropped-folder flow predates real case directories, so existing folder
 * materials still sit in the workbench inbox. `scripts/backfill-cli.mjs` calls
 * this while the Harness is closed, then leaves a readable report next to the
 * store. Running it twice is safe: already copied files are skipped.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const backfillReportPath = runRoot => join(runRoot, 'folder-backfill-report.md')

/** Render the migration outcome as Markdown, including per-case failures. */
export function renderBackfillReport(report) {
  const lines = ['# 文件夹补档结果', '']
  if (report.error) return [...lines, `未执行：${report.error}`, '', '修正案卷根目录后重新运行“补档.command”即可重试。', ''].join('\n')
  lines.push(
    `- 时间：${new Date().toISOString()}`,
    `- 案卷根目录：${report.root}`,
    `- 已复制：${report.copied} 个文件`,
    `- 已存在跳过：${report.skipped} 个`,
    `- 改归项目：${report.reassigned} 个文件`,
    '',
    '| 文件夹 | 项目 ID | 新建项目 | 文件数 | 已复制 | 跳过 | 失败 | 案卷位置 |',
    '|---|---|---|---|---|---|---|---|',
  )
  for (const row of report.cases) {
    lines.push(`| ${row.folder} | ${row.caseId || '（未执行）'} | ${row.createdCase ? '是' : '否'} | ${row.documents} | ${row.copied} | ${row.skipped} | ${row.failures.length} | ${row.caseDir || ''} |`)
  }
  if (report.failures.length) lines.push('', '## 未处理', '', ...report.failures.map(text => `- ${text}`))
  return [...lines, ''].join('\n')
}

/**
 * Run the folder backfill and write its report.
 * @param {{run: Function}} store - workbench store.
 * @param {string} runRoot - the plugin's `.run` directory.
 * @param {{rootPath?: string, onProgress?: Function, logger?: {warn?: Function}}} [options]
 * @returns {object} the report; `{ error }` when the migration could not run.
 */
export function runFolderBackfill(store, runRoot, { rootPath = '', onProgress, logger = {} } = {}) {
  let report
  try {
    report = store.run('backfillFolderIntake', { rootPath }, 'user', '', { onProgress })
  } catch (error) {
    report = { error: error?.message || '补档失败' }
  }
  try {
    writeFileSync(backfillReportPath(runRoot), renderBackfillReport(report), 'utf8')
  } catch (error) { logger.warn?.(error) }
  return report
}

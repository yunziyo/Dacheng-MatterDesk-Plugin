import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { homedir } from 'node:os'

function within(root, candidate) {
  const rest = relative(root, candidate)
  return !isAbsolute(rest) && rest !== '..' && !rest.startsWith('../')
}

// Check existing ancestors too, so a symbolic link cannot redirect a new subfolder.
export function insideDirectory(root, candidate) {
  if (!within(resolve(root), resolve(candidate))) return false
  let ancestor = resolve(candidate)
  while (!existsSync(ancestor) && ancestor !== dirname(ancestor)) ancestor = dirname(ancestor)
  return !existsSync(root) || within(realpathSync(root), realpathSync(ancestor))
}

export function caseDirectory(item, settings) {
  const configured = settings.caseFolders?.[item.id]
  if (configured && isAbsolute(configured)) return resolve(configured)
  const root = settings.rootPath
  if (!root) return item.demoWorkspacePath && isAbsolute(item.demoWorkspacePath) ? resolve(item.demoWorkspacePath) : null
  const primary = item.folders?.find(folder => folder.primary && folder.kind === 'local')?.path?.replace(/^~\//, homedir() + '/')
  if (primary && existsSync(primary) && insideDirectory(root, primary)) return primary
  const name = (item.shortName || item.name).replace(/[\\/:*?"<>|]/g, '_').trim()
  if (!name || name === '.' || name === '..') throw new Error('请补充可用于案卷名称的案件简称')
  const direct = join(root, name)
  if (!insideDirectory(root, direct)) throw new Error('案卷位置超出了所选根目录')
  if (existsSync(direct) || !existsSync(root)) return direct
  const matches = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory() &&
    [name, item.caseNo, item.name].some(label => label && entry.name.includes(label)))
  if (matches.length > 1) throw new Error('找到了多个对应案卷，请核实本案目录')
  return matches.length ? join(root, matches[0].name) : direct
}

const isContract = name => /委托代理合同|代理委托合同|法律服务合同|委托合同/.test(name)
export function invoiceDirectories(root, documents, caseId) {
  const contract = new Set()
  const bags = new Set()
  if (!existsSync(root)) return []
  for (const doc of documents) {
    if (doc.caseId === caseId && isContract(doc.name) && doc.archivedPath && existsSync(doc.archivedPath) && insideDirectory(root, doc.archivedPath)) contract.add(dirname(doc.archivedPath))
  }
  const visit = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === '材料' && basename(directory).includes('委托袋')) bags.add(path)
        visit(path)
      } else if (entry.isFile() && isContract(entry.name)) contract.add(directory)
    }
  }
  visit(root)
  return [...(contract.size ? contract : bags)]
}

export function verifiedFolder(path) {
  if (!path || !isAbsolute(path) || !existsSync(path) || !statSync(path).isDirectory()) throw new Error('本机找不到这个文件夹，请检查案卷位置')
  return realpathSync(path)
}

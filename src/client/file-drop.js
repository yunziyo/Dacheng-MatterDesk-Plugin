/** Read files from a browser drop, including files nested under dropped folders. */
const MAX_FILES = 1000
const isMetadata = name => name === '.DS_Store' || name.startsWith('._') || name === '__MACOSX'
const token = () => globalThis.crypto?.randomUUID?.() ?? `drop-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

function attachment(blob, relativePath, extra = {}) {
  return {
    blob,
    name: blob.name || relativePath.split('/').at(-1) || '文件',
    size: Number(blob.size || 0),
    type: blob.type || '',
    path: typeof blob.path === 'string' ? blob.path : '',
    relativePath,
    ...extra,
  }
}

function readFileEntry(entry) {
  return new Promise((resolve, reject) => entry.file(resolve, () => reject(new Error(`无法读取「${entry.name}」`))))
}

function readDirectoryEntries(entry) {
  return new Promise((resolve, reject) => {
    const reader = entry.createReader()
    const rows = []
    const next = () => reader.readEntries(batch => {
      if (!batch.length) return resolve(rows)
      rows.push(...batch)
      next()
    }, () => reject(new Error(`无法读取文件夹「${entry.name}」`)))
    next()
  })
}

/**
 * Snapshot the DataTransfer synchronously, then enumerate dropped directories.
 * Paths are relative to the dropped folder and are metadata only; the original
 * files are copied into the workbench and never moved by a folder drop.
 */
export async function readDroppedItems(dataTransfer) {
  const items = Array.from(dataTransfer?.items || [])
  const dataFiles = Array.from(dataTransfer?.files || [])
  const rows = items.map(item => {
    let entry = null
    try { entry = item.webkitGetAsEntry?.() || null } catch {}
    let file = null
    if (!entry) { try { file = item.getAsFile?.() || null } catch {} }
    return { entry, file }
  })
  if (!rows.some(row => row.entry || row.file)) {
    for (const file of Array.from(dataTransfer?.files || [])) rows.push({ entry: null, file })
  }

  const files = []
  const errors = []
  const folders = []
  const folderPaths = []
  let truncated = false

  const walk = async (entry, parents, groupId, rootName, inDirectory) => {
    if (!entry || isMetadata(entry.name || '')) return
    if (entry.isDirectory) {
      // The dropped root is the import container, not a nested directory in
      // the project archive. Keep only paths beneath that root.
      const path = !inDirectory && parents.length === 0 ? parents : [...parents, entry.name]
      try {
        const children = await readDirectoryEntries(entry)
        for (const child of children) {
          if (files.length >= MAX_FILES) { truncated = true; return }
          await walk(child, path, groupId, rootName || entry.name, true)
        }
      } catch (error) { errors.push(error.message || `无法读取文件夹「${entry.name}」`) }
      return
    }
    if (!entry.isFile) return
    if (files.length >= MAX_FILES) { truncated = true; return }
    try {
      const blob = await readFileEntry(entry)
      const relativePath = [...parents, entry.name].filter(Boolean).join('/')
      files.push(attachment(blob, relativePath, inDirectory ? { fromDirectory: true, sourceGroupId: groupId, sourceGroupName: rootName } : {}))
    } catch (error) { errors.push(error.message || `无法读取文件「${entry.name}」`) }
  }

  for (let index = 0; index < rows.length; index += 1) {
    const { entry, file } = rows[index]
    if (entry?.isDirectory) {
      const groupId = token()
      const folderPath = (dataFiles[index] && typeof dataFiles[index].path === 'string')
        ? dataFiles[index].path
        : (dataFiles.find(f => f.name === entry.name && typeof f.path === 'string')?.path || '')
      folders.push(entry.name)
      folderPaths.push(folderPath)
      await walk(entry, [], groupId, entry.name, false)
    } else if (entry?.isFile) {
      try { files.push(attachment(await readFileEntry(entry), entry.name)) }
      catch (error) { errors.push(error.message || `无法读取文件「${entry.name}」`) }
    } else if (file && !isMetadata(file.name || '')) {
      files.push(attachment(file, file.name || '文件'))
    }
    if (files.length >= MAX_FILES && index < rows.length - 1) truncated = true
  }

  if (truncated) errors.push(`文件夹内容超过 ${MAX_FILES} 个文件，本次只读取前 ${MAX_FILES} 个`)
  return { files, errors, folders, folderPaths }
}

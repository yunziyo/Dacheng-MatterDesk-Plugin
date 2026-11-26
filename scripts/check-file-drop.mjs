import assert from 'node:assert/strict'
import { readDroppedItems } from '../src/client/file-drop.js'

const file = (name, bytes = name) => ({
  name, size: Buffer.byteLength(bytes), type: 'application/pdf',
  async text() { return bytes },
})
const fileEntry = value => ({ name: value.name, isFile: true, isDirectory: false, file(resolve) { resolve(value) } })
const directoryEntry = (name, entries) => ({
  name, isFile: false, isDirectory: true,
  createReader() {
    let cursor = 0
    return { readEntries(resolve) { const batch = entries.slice(cursor, cursor + 2); cursor += batch.length; resolve(batch) } }
  },
})

const folder = directoryEntry('劳动仲裁材料', [
  fileEntry(file('仲裁申请书.pdf')),
  directoryEntry('证据', [fileEntry(file('劳动合同.pdf')), fileEntry(file('.DS_Store'))]),
  directoryEntry('__MACOSX', [fileEntry(file('._劳动合同.pdf'))]),
])
const result = await readDroppedItems({ items: [{ webkitGetAsEntry: () => folder }] })
assert.deepEqual(result.folders, ['劳动仲裁材料'])
assert.deepEqual(result.files.map(item => item.relativePath), ['仲裁申请书.pdf', '证据/劳动合同.pdf'])
assert.ok(result.files.every(item => item.fromDirectory))
assert.ok(result.files.every(item => !item.path))
assert.equal(result.errors.length, 0)

const selected = file('单独选择.pdf')
const fallback = await readDroppedItems({ items: [{ getAsFile: () => selected }] })
assert.equal(fallback.files[0].name, '单独选择.pdf')
assert.equal(fallback.files[0].fromDirectory, undefined)

console.log('file-drop checks passed: recursive folder enumeration, relative paths, metadata filtering, individual file fallback')

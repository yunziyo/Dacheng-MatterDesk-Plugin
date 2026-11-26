/** Acceptance checks for natural-language capture. */
import assert from 'node:assert/strict'
import { addDays, today, weekday } from '../shared/dates.js'
import { interpretCapture } from '../shared/interpret.js'

const day = today()
const cases = [
  { id: 'c1', name: '甲贸易公司诉乙建材公司买卖合同纠纷', shortName: '甲贸易诉乙建材', caseNo: '(2026)粤01民初1号', plaintiff: '甲贸易公司', defendant: '乙建材公司' },
  { id: 'c2', name: '丙科技公司与丁某劳动争议', shortName: '丙科技劳动争议', caseNo: '', plaintiff: '丙科技公司', defendant: '丁某' },
]
const state = { cases, tasks: [], stages: [], documents: [] }
const capture = (raw, extra = {}) => interpretCapture(raw, { state, today: day, defaultCaseId: null, ...extra })

// Explicit date and time → 30-minute slot on that day.
const scheduled = capture('周三 15:00 给周法官打电话')
assert.equal(scheduled.kind, 'task')
assert.ok(scheduled.start?.endsWith('T15:00'))
assert.ok(scheduled.date)

// Date-only → unscheduled on that day.
const dated = capture('明天寄原件')
assert.equal(dated.kind, 'task')
assert.equal(dated.date, addDays(day, 1))
assert.equal(dated.start, null)

// No date → undated, no deadline.
const undated = capture('找机会寄原件')
assert.equal(undated.kind, 'task')
assert.equal(undated.date, null)
assert.equal(undated.due, null)

// "本周完成" → due end of week only.
const weekDue = capture('这周完成质证意见')
assert.equal(weekDue.kind, 'task')
assert.equal(weekDue.due, addDays(day, (7 - weekday(day)) % 7))

// Attached file + case name must bind to that case (regression for hasFiles).
const withFile = capture('甲贸易诉乙建材 传票', { hasFiles: true })
assert.equal(withFile.kind, 'attachment')
assert.equal(withFile.caseId, 'c1')
assert.equal(withFile.documentType, 'summons')

// Ambiguous 12-hour colon time must ask (regression).
assert.equal(capture('9:00 开会').kind, 'clarify')

// Bare "等" in a list is not a waiting task (regression).
const listing = capture('起诉状、证据等材料')
assert.equal(listing.kind, 'task')
assert.equal(listing.waitingOn, '')

// "等客户缴费" is a waiting task.
const waiting = capture('等客户缴费')
assert.equal(waiting.kind, 'task')
assert.equal(waiting.waitingOn, '客户缴费')

console.log('interpret checks passed: scheduling, due-only, undated, attached-file case binding, ambiguous time, bare 等')

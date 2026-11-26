/**
 * Candidate deadline rules. Results are candidates for a person to verify,
 * never confirmed legal deadlines: the prototype has no statutory holiday
 * table and does not distinguish document or procedure types.
 */
import { addDays, parseDay, weekday } from './dates.js'

/**
 * Candidate appeal deadline for a first-instance civil judgment.
 * Rule applied: fifteen days from service, the day of service not counted,
 * and a last day that falls on a weekend moves to the next Monday.
 * @param {string} servedDate - day the judgment was served, YYYY-MM-DD.
 * @returns {{ date: string, steps: string[], caveats: string[] }}
 */
export function candidateAppealDeadline(servedDate) {
  parseDay(servedDate)
  const raw = addDays(servedDate, 15)
  const steps = [`送达日 ${servedDate}，当日不计入`, `自次日起算十五日，届满日 ${raw}`]
  let date = raw
  const day = weekday(raw)
  if (day === 6 || day === 0) {
    date = addDays(raw, day === 6 ? 2 : 1)
    steps.push(`届满日是${day === 6 ? '星期六' : '星期日'}，顺延至 ${date}`)
  }
  return {
    date,
    steps,
    caveats: ['未核对法定节假日和调休', '未区分文书类型和程序（如裁定、小额诉讼、涉外）'],
  }
}

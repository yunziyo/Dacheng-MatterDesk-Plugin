/** Date helpers shared by sample data, the store, and deadline rules. Dates are calendar days as YYYY-MM-DD strings. */

const pad = value => String(value).padStart(2, '0')

/**
 * Format a Date as a local calendar day.
 * @param {Date} date
 * @returns {string} YYYY-MM-DD
 */
export function toDay(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * Parse a YYYY-MM-DD string, rejecting values that are not real calendar days.
 * @param {string} day
 * @returns {Date} local midnight of that day
 */
export function parseDay(day) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day))
  if (match === null) throw new Error(`日期格式应为 YYYY-MM-DD：${day}`)
  const [, year, month, date] = match.map(Number)
  const parsed = new Date(year, month - 1, date)
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== date) {
    throw new Error(`不是真实存在的日期：${day}`)
  }
  return parsed
}

/**
 * Add calendar days to a day string.
 * @param {string} day
 * @param {number} days
 * @returns {string}
 */
export function addDays(day, days) {
  const date = parseDay(day)
  date.setDate(date.getDate() + days)
  return toDay(date)
}

/** @returns {string} today's calendar day in Asia/Shanghai */
export function today() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

/**
 * Day of week for a day string.
 * @param {string} day
 * @returns {number} 0 (Sunday) to 6 (Saturday)
 */
export function weekday(day) {
  return parseDay(day).getDay()
}

import { addDays, weekday } from './dates.js'

const WEEKDAY = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 }
const NUMBERS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 }
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const weekDayDate = (base, target, nextWeek = false, thisWeek = false) => {
  let offset = thisWeek ? target - weekday(base) : (target - weekday(base) + 7) % 7
  if (nextWeek) offset += 7
  return addDays(base, offset)
}
const periodOf = text => text.includes('晚上') || text.includes('夜里') ? '晚上' : text.includes('下午') ? '下午' : text.includes('上午') || text.includes('早上') ? '上午' : ''

function resolveCase(text, cases, defaultCaseId) {
  if (defaultCaseId && cases.some(item => item.id === defaultCaseId)) return { caseId: defaultCaseId }
  const matches = []
  for (const item of cases) {
    const labels = [item.shortName, item.caseNo, item.name, item.plaintiff, item.defendant]
      .filter(value => typeof value === 'string' && value.trim().length >= 2)
      .flatMap(value => [value, value.replace(/(?:有限责任公司|股份有限公司|有限公司|公司|集团|中心|法院)$/g, '')])
      .filter(value => value.length >= 2)
    const score = Math.max(0, ...labels.filter(label => text.includes(label)).map(label => label.length))
    if (score) matches.push({ item, score })
  }
  if (!matches.length) {
    if (/(?:这个|那个|该|本)?(?:案件|案子|诉讼)/.test(text)) return { question: '我还没能唯一对应到案件。请补充当事人、案名或案号。' }
    return { caseId: null }
  }
  matches.sort((a, b) => b.score - a.score)
  if (matches.length > 1 && matches[0].score === matches[1].score) return { question: '这句话可能对应多个案件，请补充当事人或案号。', choices: matches.filter(row => row.score === matches[0].score).map(row => row.item) }
  return { caseId: matches[0].item.id }
}

function dateFrom(text, today) {
  const iso = text.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/) 
  if (iso) {
    const day = `${iso[1]}-${String(iso[2]).padStart(2, '0')}-${String(iso[3]).padStart(2, '0')}`
    return { date: day, token: iso[0] }
  }
  const relative = text.match(/大后天|后天|明天|今天|(?:下星期)[日天一二三四五六]|(?:本周|这周|下周)?(?:星期|周)[日天一二三四五六]|本周|这周|下周|下星期/)
  if (!relative) return { date: null, token: '' }
  const token = relative[0]
  if (token === '今天') return { date: today, token }
  if (token === '明天') return { date: addDays(today, 1), token }
  if (token === '后天') return { date: addDays(today, 2), token }
  if (token === '大后天') return { date: addDays(today, 3), token }
  if (token === '本周' || token === '这周' || token === '下周' || token === '下星期') return { date: null, token }
  const weekdayText = token.slice(-1)
  const target = WEEKDAY[weekdayText]
  const nextWeek = /^(?:下周|下星期)/.test(token)
  const thisWeek = /^(?:本周|这周)/.test(token)
  return { date: weekDayDate(today, target, nextWeek, thisWeek), token }
}

function timeFrom(text) {
  const arabic = text.match(/(?:上午|下午|晚上|早上)?\s*(\d{1,2})(?::|点)(\d{1,2})?分?/) 
  let hour, minute = 0, token = ''
  if (arabic) {
    hour = Number(arabic[1]); minute = Number(arabic[2] || 0); token = arabic[0]
    if (text.slice(text.indexOf(token) + token.length).trimStart().startsWith('半')) { minute = 30; token += '半' }
  } else {
    const chinese = text.match(/(上午|下午|晚上|早上)?\s*([零一二两三四五六七八九十]{1,3})(点)(半|[零一二两三四五六七八九十]{1,3}分?)?/) 
    if (!chinese) return { time: null, token: '' }
    const number = NUMBERS[chinese[2]]
    if (number === undefined) return { time: null, token: '' }
    hour = number
    if (chinese[4] === '半') minute = 30
    else if (chinese[4]) minute = NUMBERS[chinese[4].replace('分', '')] ?? 0
    token = chinese[0]
  }
  const marker = /下午|晚上/.test(token) ? '下午' : /上午|早上/.test(token) ? '上午' : periodOf(text)
  if (!marker && hour >= 1 && hour <= 12) return { time: null, token, ambiguous: true }
  if (marker === '下午' && hour < 12) hour += 12
  if (marker === '晚上' && hour < 12) hour += 12
  if (marker === '上午' && hour === 12) hour = 0
  if (hour > 23 || minute > 59) return { time: null, token: '' }
  return { time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, token }
}

function removeCaseLabels(text, item) {
  if (!item) return text
  return [item.name, item.caseNo, item.shortName, item.plaintiff, item.defendant]
    .filter(value => typeof value === 'string' && value.length >= 2)
    .sort((a, b) => b.length - a.length)
    .reduce((value, label) => value.replace(new RegExp(escape(label), 'g'), ' '), text)
}

function fileDetails(text) {
  const stage = text.match(/仲裁|一审|二审|再审|执行|非诉/)?.[0] || ''
  const invoice = /发票|票据/.test(text)
  const explicitCategory = text.match(/授权委托材料|委托代理材料|法院文件|立案材料|庭前补充材料|庭前准备材料|庭后补充材料/)?.[0]
  const category = explicitCategory === '委托代理材料' ? '授权委托材料' : explicitCategory || (invoice || /委托|合同/.test(text) ? '授权委托材料' : /传票|缴费通知|保全|判决|法院|通知书/.test(text) ? '法院文件' : '')
  const documentType = invoice ? 'invoice' : /传票/.test(text) ? 'summons' : /缴费通知/.test(text) ? 'payment_notice' : /保全/.test(text) ? 'preservation_notice' : /判决/.test(text) ? 'judgment' : ''
  return { category, stage, documentType }
}

/** Resolve an already received file from a short natural-language note. */
export function interpretFileNote(raw, { state, defaultCaseId = null, fileName = '', incoming = false } = {}) {
  const note = `${String(raw || '').trim()} ${String(fileName || '')}`.trim()
  const cases = state?.cases || []
  const named = resolveCase(raw || '', cases, null)
  const fileCase = resolveCase(fileName, cases, null)
  if (incoming && fileCase.caseId && (named.caseId || defaultCaseId) && fileCase.caseId !== (named.caseId || defaultCaseId)) return { kind: 'clarify', question: '文件名和当前案件不同，请确认这一份的归属' }
  if (incoming && fileCase.choices?.length) return { kind: 'clarify', question: fileCase.question, choices: fileCase.choices }
  const explicit = incoming && fileCase.caseId ? fileCase : named
  if (explicit.choices?.length) return { kind: 'clarify', question: explicit.question, choices: explicit.choices }
  const caseId = explicit.caseId || (incoming ? fileCase.caseId : null) || defaultCaseId
  if (!caseId) return { kind: 'clarify', question: '这份文件还不能唯一对应到案件。请补充当事人、案名或案号。' }
  const details = fileDetails(incoming ? fileName : note)
  if (incoming && raw) {
    const hint = fileDetails(raw)
    for (const key of Object.keys(details)) details[key] ||= hint[key]
  }
  return { kind: 'file', caseId, ...details }
}

/**
 * Deliberately conservative, rule-based capture for phrases that can be read
 * without guessing. The Harness agent remains the path for broader language
 * understanding; unsupported or ambiguous phrasing returns a question.
 */
export function interpretCapture(raw, { state, today, defaultCaseId = null, hasFiles = false } = {}) {
  const text = String(raw || '').trim()
  if (!text) return { kind: 'empty' }
  const explicitNewCase = text.match(/^(?:新建案件|建立案件档案|建案|(?:接到|接受|收到).{0,8}委托.{0,8}(?:单独立案|建立?案|建档))\s*[:：，,]?\s*(.+)$/)
  if (explicitNewCase) return { kind: 'createCase', name: explicitNewCase[1].trim(), summary: `新建案件「${explicitNewCase[1].trim()}」` }
  const caseResult = resolveCase(text, state?.cases || [], defaultCaseId)
  if (caseResult.question) return { kind: 'clarify', question: caseResult.question, choices: caseResult.choices || [] }
  const caseItem = (state?.cases || []).find(item => item.id === caseResult.caseId)
  const link = text.match(/https?:\/\/[^\s<>]+/i)?.[0]?.replace(/[，。；)）]+$/, '')
  if (link && /下载|链接|文书|通知|法院/.test(text)) return { kind: 'source', caseId: caseResult.caseId, url: link, summary: '登记法院链接' }

  const fileKind = text.match(/发票|票据|传票|缴费通知(?:书)?|保全(?:结果|裁定|告知)?(?:书|通知)?|判决(?:书)?|委托(?:代理)?合同|授权委托(?:书)?|文书|材料|附件|文件/)
  const fileIntent = /^(?:这是|这份|请归档|请整理)|(?:放到|放进|归到|归档|整理文件|收好)/.test(text)
  const taskIntent = /安排|任务|待办|完成|截止|最晚|提醒|处理|联系|准备|起草|写|提交|核对|校验|跟进|缴费|续封|寄出|邮寄|开庭|开会|预约/.test(text)
  if (hasFiles && !taskIntent && (fileIntent || fileKind)) {
    return { kind: 'attachment', caseId: caseResult.caseId, ...fileDetails(text), summary: `接收${fileKind?.[0] || '文件'}` }
  }

  const done = text.match(/^(?:帮我)?(?:完成|办完|标记完成)\s*[「“]?(.+?)[」”]?$/)
  if (done) {
    const needle = done[1].replace(/[。！!]+$/, '').trim()
    const matches = (state?.tasks || []).filter(task => task.caseId === caseResult.caseId && task.status !== '已完成' && (task.title.includes(needle) || needle.includes(task.title)))
    if (matches.length === 1) return { kind: 'complete', taskId: matches[0].id, summary: `完成「${matches[0].title}」` }
    return { kind: 'clarify', question: matches.length ? '有几条任务符合这句话，请点选要完成的那一条。' : `我没有找到「${needle}」这条未完成任务。请换一个名称，或先进入任务列表确认。`, taskChoices: matches }
  }

  // Treat clear past outcomes as progress even if the sentence also mentions
  // a future hearing/date. A date in a note must not turn the note into a todo.
  const explicitProgress = /^(?:记录进展|记一下进展|进展[:：]|刚刚|刚才|今天已|已经|收到|法院回复|法院通知|法院告知|对方反馈|客户表示|刚联系|刚和|刚与|已联系|已提交|已寄出|已送达|已完成|已确认)/.test(text)
    || /(?:已.{0,8}(?:收到|提交|联系|寄出|送达|完成|确认|核实|沟通|立案|缴费|签收|开庭|支付|收案|安排)|收到(?:了)?(?:客户|法院)|(?:刚|刚刚)收到|客户(?:刚)?(?:寄来|补充|提供)|法院.{0,12}(?:回复|通知|告知|已立案|已收案)|对方反馈|客户表示|联系了(?:法官|法院|客户|对方)|提交了(?:材料|证据|申请)|寄出了?|送达了|完成了|确认了|核实了|沟通了)/.test(text)
    || /^今天(?:上午|下午|晚上)?(?:我)?(?:联系|拨打|收到|提交|寄出|确认|询问|沟通|接到)/.test(text)
  const futureTaskInMixedNote = /(?:明天|后天|大后天|下周|本周|这周|周[日天一二三四五六]|星期[日天一二三四五六])[^，。；]{0,12}(?:需要|要|计划|准备|安排|联系|提交|核对|完成|跟进|起草|寄出|缴费|预约)/.test(text)
  const relativeDuration = text.match(/七天内|7天内|七日内|三天内|3天内|\d+天内/)
  if (explicitProgress && futureTaskInMixedNote) return { kind: 'clarify', question: '这句话同时包含已发生的进展和之后要做的任务。请分开记录，避免漏掉其中一部分。' }
  if (explicitProgress) {
    if (!caseResult.caseId) return { kind: 'clarify', question: '这条进展需要关联具体案件。请补充当事人或案号。' }
    return { kind: 'progress', caseId: caseResult.caseId, text: text.replace(/^(?:记录进展|记一下进展|进展)[:：]?\s*/, ''), summary: '记录案件进展' }
  }

  const explicitAction = /安排|新增|新建|待办|任务|完成|截止|最晚|提醒|处理|联系|准备|起草|写|提交|核对|校验|整理|归档|返回|跟进|等待|等客户|等法院|付款|缴费|续封|寄出|邮寄|开庭|去法院|开会|预约|做完|办完/.test(text)
  if (/[?？]$/.test(text) && !explicitAction || /^(?:我觉得|我希望|我想和你|我们再聊|为什么|什么意思|能不能|是不是|你觉得|有没有其他)/.test(text) && !explicitAction) {
    return { kind: 'discuss', caseId: caseResult.caseId, question: '这句话更像是在讨论或提问，我先没有把它保存成任务或案件进展。你可以继续讨论，或补一句明确要安排、跟进或记录的内容。' }
  }

  const waitingMatch = text.match(/(?:等待|等候|正在跟进|跟进中|在等|等(对方|客户|法院|法官|领导|同事|回复|通知|反馈|结果))(.*)$/)
  const waitingOn = waitingMatch ? ((waitingMatch[1] || '') + (waitingMatch[2] || '')).replace(/[。！!]+$/, '').trim() : ''
  const parsedDate = dateFrom(text, today)
  const parsedTime = timeFrom(text)
  if (parsedTime.ambiguous) return { kind: 'clarify', question: `「${parsedTime.token.trim()}」还不能确定上午还是下午，请补充时段；例如“下午三点”。` }
  if (relativeDuration && /法院|缴费|诉讼费|通知书|送达|法律期限|诉讼期限/.test(text) && !/截止(?:于)?|最晚(?:于)?/.test(text)) {
    return { kind: 'clarify', question: '这是法院期限，我不会按今天自行代算。请提供文书明确写出的截止日，或确认收件/送达日期及起算依据后再记录。' }
  }
  const period = parsedTime.time ? '' : periodOf(text)
  let due = null
  let dueToken = ''
  if (/本周|这周/.test(text) && /完成|截止|之前|内/.test(text)) {
    const weekdayNow = weekday(today)
    due = addDays(today, (7 - weekdayNow) % 7)
    dueToken = text.match(/本周|这周/)?.[0] || ''
  } else if (/七天内|7天内|七日内/.test(text)) {
    due = addDays(today, 7); dueToken = text.match(/七天内|7天内|七日内/)?.[0] || ''
  } else if (/三天内|3天内/.test(text)) {
    due = addDays(today, 3); dueToken = text.match(/三天内|3天内/)?.[0] || ''
  } else if (/前|截止|最晚|完成期限/.test(text) && parsedDate.date) {
    due = parsedDate.date; dueToken = parsedDate.token
  }

  let title = removeCaseLabels(text, caseItem)
  if (waitingMatch) title = title.replace(waitingMatch[0], ' ')
  for (const token of [parsedDate.token, parsedTime.token, dueToken, '本周', '这周', '今天', '明天', '后天', '大后天', '下周', '下星期', '下午', '上午', '早上', '晚上']) {
    if (token) title = title.replace(new RegExp(escape(token), 'g'), ' ')
  }
  title = title.replace(/https?:\/\/[^\s<>]+/ig, ' ')
    .replace(/^(?:请|麻烦|帮我|告诉我|提醒我|我想|我需要|这周要|本周要|安排|新增|新建任务|新建|待办|记一下|记下|跟进中|正在跟进|等|等待|要|处理)+\s*/g, '')
    .replace(/(?:前|内|截止|最晚完成|要完成|完成期限)/g, ' ')
    .replace(/[，,。；;：:\s]+/g, ' ').trim()
  if (!title && waitingOn) title = `等待${waitingOn}`
  if (!title) return { kind: 'clarify', question: '我没能从这句话里判断具体要办什么。你可以补充一句任务内容。' }
  const scheduleDate = parsedDate.date && !dueToken ? parsedDate.date : null
  const dueDate = due || (parsedDate.date && /截止|最晚/.test(text) ? parsedDate.date : null)
  const start = scheduleDate && parsedTime.time ? `${scheduleDate}T${parsedTime.time}` : null
  if (!dueDate && !scheduleDate && !waitingOn && !explicitAction && text.length > 50) {
    return { kind: 'discuss', caseId: caseResult.caseId, question: '我还不能可靠地从这段话判断要执行的操作，所以没有保存。请改写成一条具体任务或明确要求记录的进展。' }
  }
  return {
    kind: 'task', caseId: caseResult.caseId, title, due: dueDate,
    date: scheduleDate, start, period: scheduleDate && !start ? period : '', waitingOn,
    summary: waitingOn ? `添加跟进事项「${title}」` : `添加任务「${title}」`,
  }
}

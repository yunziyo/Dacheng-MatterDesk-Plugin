import { addDays, today } from '../../../shared/dates.js'
import { createSampleState } from '../../../host/sample-data.js'

const STORAGE_KEY = 'case-workbench.preview.v4'
const STATUSES = ['待开始', '办理中', '已结案', '已归档']
const clone = value => structuredClone(value)

const extraCases = [
  ['辛建设工程合同纠纷', '辛建设合同纠纷', '（2026）样0106民初0128号', '一审', '诉讼'],
  ['于医药股权转让纠纷', '于医药股权纠纷', '（2026）样0107民初0286号', '一审', '诉讼'],
  ['丑物业服务合同纠纷', '丑物业合同纠纷', '（2026）样0108民初0440号', '一审', '诉讼'],
  ['寅设备采购合同纠纷', '寅设备采购纠纷', '（2026）样0109民初0512号', '一审', '诉讼'],
  ['卯物流运输损害赔偿', '卯物流运输赔偿', '（2026）样0110民初0719号', '一审', '诉讼'],
  ['辰公司股东知情权纠纷', '辰股东知情权纠纷', '（2026）样0111民初0821号', '一审', '诉讼'],
  ['巳科技软件开发合同纠纷', '巳科技开发纠纷', '（2026）样0112民初0936号', '一审', '诉讼'],
  ['午餐饮品牌特许经营争议', '午餐饮特许经营', '（2026）样0113民初1075号', '一审', '诉讼'],
  ['未建筑工程价款争议', '未建筑工程价款', '（2026）样0114民初1108号', '一审', '诉讼'],
  ['申网络服务劳动争议', '申网络劳动争议', '（2026）样0115民初1256号', '一审', '诉讼'],
  ['酉商业租赁合同纠纷', '酉商业租赁纠纷', '（2026）样0116民初1390号', '一审', '诉讼'],
  ['戌制造业资产尽职调查', '戌制造业尽调', '', '尽职调查', '非诉'],
  ['亥数据服务合作争议', '亥数据合作争议', '（2026）样0117民初1504号', '待立案', '诉讼'],
  ['甲物流仓储合同纠纷', '甲物流仓储纠纷', '（2026）样0118民初1662号', '待立案', '诉讼'],
  ['乙商贸买卖合同纠纷', '乙商贸买卖纠纷', '（2025）样0101民终0458号', '二审', '诉讼'],
  ['丙制造劳动争议', '丙制造劳动争议', '（2025）样0102民初0871号', '一审', '诉讼'],
  ['丁公司债权执行案', '丁公司债权执行', '（2025）样0103执0320号', '执行', '诉讼'],
  ['戊物业服务合同纠纷', '戊物业合同纠纷', '（2025）样0104民初1017号', '一审', '诉讼'],
  ['己科技投资协议争议', '己科技投资争议', '（2025）样0105民初1148号', '一审', '诉讼'],
  ['庚食品经销合作纠纷', '庚食品经销纠纷', '（2025）样0106民初1276号', '一审', '诉讼'],
  ['辛文创项目法律顾问', '辛文创法律顾问', '', '常年顾问', '非诉'],
  ['壬能源股权合作尽调', '壬能源股权尽调', '', '尽职调查', '非诉'],
]

function buildDemoState() {
  const state = createSampleState()
  state.previewSeedVersion = 4
  state.cases.forEach((item, index) => {
    item.lifecycleStatus = index < 6 ? '办理中' : index < 9 ? '待开始' : '已结案'
  })
  extraCases.forEach(([name, shortName, caseNo, stage, kind], index) => {
    const rowIndex = index + 6
    const lifecycleStatus = rowIndex < 12 ? '办理中' : rowIndex < 15 ? '待开始' : rowIndex < 20 ? '已结案' : '已归档'
    const number = String(rowIndex + 1).padStart(2, '0')
    state.cases.push({
      id: `demo-case-${number}`, name, shortName, caseNo, stage, kind, lifecycleStatus,
      plaintiff: `${shortName.split(/[诉与争纠]/)[0]}公司`, defendant: '对方当事人',
      ourSide: rowIndex % 2 ? '原告' : '被告', court: rowIndex % 3 ? '样例市人民法院' : '',
      lawyer: '本人', folders: [], createdAt: addDays(today(), -rowIndex * 4),
    })
  })

  // A fully fictional labor-dispute project demonstrates how one engagement
  // can span arbitration, trial, appeal, enforcement, and related preservation.
  const labor = state.cases.find(item => item.id === 'c2')
  if (labor) {
    Object.assign(labor, {
      name: '林某与澄远科技有限公司劳动争议',
      shortName: '林某劳动争议',
      caseNo: '',
      plaintiff: '', defendant: '', ourSide: '', court: '',
      projectType: '争议解决',
      client: ['林某'], counterparties: ['澄远科技有限公司'],
      serviceScope: [], stage: '执行', kind: '诉讼',
    })
    labor.lifecycleStatus = '办理中'
    state.stages = (state.stages || []).filter(row => row.caseId !== labor.id)
    const laborStages = [
      {
        id: 'labor-arbitration', caseId: labor.id, stage: '劳动仲裁', status: '已裁决', filedAt: addDays(today(), -240),
        court: '示例市劳动人事争议仲裁委员会', caseNo: '示例劳人仲案字〔2026〕第 0211 号',
        clientPosition: ['申请人'], causeOfAction: ['劳动争议'], current: false,
        materials: ['仲裁申请书', '证据目录', '劳动合同及工资考勤材料', '开庭通知', '仲裁裁决书'],
        contacts: [{ name: '周某', role: '仲裁员', phones: ['演示号码 000-0000-0001', '演示号码 000-0000-0002'] }],
      },
      {
        id: 'labor-first-instance', caseId: labor.id, stage: '一审', status: '已判决', filedAt: addDays(today(), -180),
        court: '示例市第一人民法院', caseNo: '示例（2026）样0101民初 0318 号',
        clientPosition: ['原告'], causeOfAction: ['劳动争议'], current: false,
        materials: ['民事起诉状', '答辩状', '举证材料及证据交换记录', '庭审笔录', '一审判决书'],
        contacts: [
          { name: '吴某', role: '审判员', phones: ['演示号码 000-0000-0011'] },
          { name: '郑某', role: '书记员', phones: ['演示号码 000-0000-0012', '演示号码 000-0000-0013'] },
        ],
      },
      {
        id: 'labor-second-instance', caseId: labor.id, stage: '二审', status: '维持原判', filedAt: addDays(today(), -90),
        court: '示例市中级人民法院', caseNo: '示例（2026）样01民终 0457 号',
        clientPosition: ['被上诉人'], causeOfAction: ['劳动争议'], current: false,
        materials: ['上诉状', '二审答辩意见', '补充证据及质证记录', '二审裁判文书'],
        contacts: [
          { name: '陈某', role: '审判员', phones: ['演示号码 000-0000-0021', '演示号码 000-0000-0022'] },
          { name: '许某', role: '书记员', phones: ['演示号码 000-0000-0023'] },
        ],
      },
      {
        id: 'labor-enforcement', caseId: labor.id, stage: '执行', status: '执行中', filedAt: addDays(today(), -28),
        court: '示例市第一人民法院执行局', caseNo: '示例（2026）样0101执 0092 号',
        clientPosition: ['申请执行人'], causeOfAction: [], current: true,
        materials: ['强制执行申请书', '执行立案通知', '财产线索清单', '执行进度记录'],
        contacts: [{ name: '冯某', role: '执行法官', phones: ['演示号码 000-0000-0031', '演示号码 000-0000-0032'] }],
      },
    ]
    state.stages.push(...laborStages)
    const oldJudgment = state.documents.find(doc => doc.id === 'doc1')
    if (oldJudgment) { oldJudgment.stageId = 'labor-first-instance'; oldJudgment.documentType = '一审判决书' }
    const demoDocs = laborStages.flatMap(stage => stage.materials.map((name, index) => ({
      id: `doc-${stage.id}-${index + 1}`, caseId: labor.id, stageId: stage.id, name: `${name}.pdf`, documentType: name,
      receivedAt: addDays(today(), -Math.max(2, 24 - index * 2)), archiveStatus: '已归档', extractionStatus: '已核对',
    })))
    state.documents = [...(state.documents || []), ...demoDocs]
    state.preservations = (state.preservations || []).filter(row => row.caseId !== labor.id)
    state.preservations.push({
      id: 'labor-preservation', caseId: labor.id, stageId: 'labor-first-instance',
      target: '澄远科技有限公司名下银行存款', measure: '诉讼财产保全', direction: '委托方申请',
      startDate: addDays(today(), -172), endDate: addDays(today(), 18), status: '保全中', renewal: '关注期限',
      caseNumbers: [
        { type: '财保案号', number: '示例（2026）样01财保 0068 号' },
        { type: '执保案号', number: '示例（2026）样0101执保 0014 号' },
      ],
      contacts: [{ name: '冯某', role: '保全执行联系人', phones: ['演示号码 000-0000-0041', '演示号码 000-0000-0042'] }],
      materials: ['财产保全申请书', '保全裁定书', '协助冻结通知书'],
    })
    const appealTask = state.tasks.find(task => task.id === 't2')
    if (appealTask) {
      appealTask.title = '核对执行款到账并向客户反馈'
      appealTask.status = '未完成'
      appealTask.summary = '待核对执行款及法院反馈。'
      appealTask.counterpart = '委托方'
    }
    state.worklog = (state.worklog || []).filter(row => row.caseId !== labor.id)
    state.worklog.unshift(
      { id: 'labor-log-1', at: `${addDays(today(), -1)}T16:20`, caseId: labor.id, text: '法院反馈已查控到部分财产，正在核对执行款分配。', source: '工作台' },
      { id: 'labor-log-2', at: `${addDays(today(), -18)}T11:10`, caseId: labor.id, taskId: 't7', text: '完成任务：整理劳动仲裁阶段卷宗归档', source: '工作台' },
    )
  }

  state.settings ??= {
    reminderDays: [7, 3, 1], reminderTime: '09:00', dailySummaryTime: '18:00',
    caseFolders: {}, rootPath: '', homeVariant: 'A',
  }
  state.sources ??= []
  state.changeLog ??= []
  state.completions = (state.tasks || [])
    .filter(task => task.status === '已完成' && task.completedAt)
    .map(task => ({ id: `preview-done-${task.id}`, taskId: task.id, caseId: task.caseId, day: task.completedAt }))

  // Seed visible daily completion levels using completed demo tasks. The same
  // task rows drive both the heatmap and its click-through detail.
  const currentMonth = today().slice(0, 7)
  const [year, month] = currentMonth.split('-').map(Number)
  const daysInMonth = new Date(year, month, 0).getDate()
  const dayCount = Math.min(Number(today().slice(-2)), daysInMonth)
  const levels = [0, 1, 0, 2, 1, 0, 3, 0, 1, 2, 0, 4, 1, 0, 2, 0, 3, 1, 0, 2, 1, 4, 0, 1, 2, 0, 3, 1, 0, 2, 0]
  let generated = 0
  for (let day = 1; day <= dayCount; day++) {
    const date = `${currentMonth}-${String(day).padStart(2, '0')}`
    const amount = levels[(day - 1) % levels.length]
    for (let index = 0; index < amount; index++) {
      generated += 1
      const id = `preview-heat-${generated}`
      state.tasks.push({
        id, level: 'step', title: ['整理庭审材料', '核对证据目录', '补充案件记录', '整理往来函件'][index % 4],
        caseId: state.cases[(day + index) % 12].id, parentId: null, status: '已完成',
        due: null, schedule: null, pinned: false, waitingOn: '', note: '', progress: [], completedAt: date,
      })
      state.completions.push({ id: `preview-done-${generated}`, taskId: id, caseId: state.tasks.at(-1).caseId, day: date })
    }
  }
  return state
}

const makeChangeId = () => `preview-change-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ')
const localDay = () => today()

/** Browser-only adapter. It mirrors the Host contract but never touches files. */
export function createPreviewAdapter() {
  let state
  let revision = 1
  const subscribers = new Set()
  const undoSnapshots = new Map()
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    state = saved?.previewSeedVersion === 4 && saved?.cases?.length >= 28 ? saved : buildDemoState()
  } catch { state = buildDemoState() }

  const snapshot = () => ({ rev: revision, state, error: null })
  const recordId = prefix => `preview-${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  const notify = () => { revision += 1; try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)) } catch {}; for (const listener of subscribers) listener(snapshot()) }
  const get = (collection, id, label) => {
    const row = (state[collection] || []).find(item => item.id === id)
    if (!row) throw new Error(`找不到${label}记录`)
    return row
  }
  const addLog = (caseId, text, taskId = null) => {
    state.worklog.unshift({ id: recordId('log'), at: new Date().toISOString().slice(0, 16), caseId, taskId, text, source: '工作台' })
  }

  async function runOp(op, args = {}) {
    if (op === 'undoChange') {
      const previous = undoSnapshots.get(args.changeId)
      if (!previous) return { ok: false, error: '这条预览操作已过期，请重置预览后继续' }
      state = clone(previous)
      undoSnapshots.delete(args.changeId)
      notify()
      return { ok: true, result: { undone: true, changeId: args.changeId }, state, rev: revision }
    }

    const before = clone(state)
    let result = {}
    try {
      switch (op) {
        case 'createCase': {
          const name = String(args.name || '').trim()
          if (!name) throw new Error('请填写案件名称')
          const id = recordId('case')
          const item = { id, name, shortName: name.slice(0, 18), caseNo: '', plaintiff: '', defendant: '', ourSide: '', court: '', lawyer: '本人', stage: '立案准备', kind: '诉讼', lifecycleStatus: '待开始', folders: [], createdAt: `${localDay()}T${new Date().toTimeString().slice(0, 5)}` }
          state.cases.unshift(item)
          result = { created: true, caseId: id, name }
          break
        }
        case 'editCase': {
          const item = get('cases', args.id, '案件')
          Object.assign(item, args.patch || {})
          result = { updated: true, caseId: item.id }
          break
        }
        case 'editProjectTags': {
          const item = get('cases', args.id, '项目')
          const allowed = ['client', 'counterparties', 'serviceScope']
          if (!allowed.includes(args.field)) throw new Error('项目标签字段无效')
          item[args.field] = [...new Set((args.values || []).map(value => String(value).trim()).filter(Boolean))]
          result = { updated: true, caseId: item.id, field: args.field }
          break
        }
        case 'editProjectStageTags': {
          const stage = get('stages', args.stageId, '程序阶段')
          if (!['clientPosition', 'causeOfAction'].includes(args.field)) throw new Error('阶段标签字段无效')
          stage[args.field] = [...new Set((args.values || []).map(value => String(value).trim()).filter(Boolean))]
          result = { updated: true, stageId: stage.id, field: args.field }
          break
        }
        case 'setCaseLifecycleStatus': {
          if (!STATUSES.includes(args.status)) throw new Error('案件状态无效')
          const item = get('cases', args.id, '案件')
          const oldStatus = item.lifecycleStatus || '办理中'
          item.lifecycleStatus = args.status
          result = { updated: true, oldStatus, status: args.status }
          break
        }
        case 'addTask': {
          const title = String(args.title || '').trim()
          if (!title) throw new Error('请填写任务名称')
          const parent = args.parentId ? get('tasks', args.parentId, '上级任务') : null
          const id = recordId('task')
          const date = args.date || args.start?.slice(0, 10) || null
          const start = args.start || null
          const task = {
            id, level: args.level === 'step' ? 'step' : 'task', title,
            caseId: parent?.caseId || args.caseId || null, parentId: parent?.id || null,
            status: args.waitingOn ? '进行中' : '未完成', waitingOn: String(args.waitingOn || ''),
            due: args.due || null, schedule: date ? { date, start, end: start ? new Date(new Date(start).getTime() + Number(args.duration || 30) * 60000).toISOString().slice(0, 16) : null, period: args.period || '' } : null,
            pinned: false, note: '', progress: [], createdAt: `${localDay()}T${new Date().toTimeString().slice(0, 5)}`, completedAt: null,
          }
          state.tasks.unshift(task)
          result = { created: true, taskId: id }
          break
        }
        case 'completeTask': {
          const task = get('tasks', args.id, '任务')
          if (task.status === '已完成') throw new Error('这条任务已经完成')
          task.status = '已完成'; task.completedAt = localDay(); task.waitingOn = ''
          state.completions ??= []
          if (!state.completions.some(row => row.taskId === task.id && row.day === task.completedAt)) state.completions.push({ id: recordId('done'), taskId: task.id, caseId: task.caseId, day: task.completedAt })
          if (task.caseId) addLog(task.caseId, `完成任务：${task.title}`, task.id)
          result = { completed: true }
          break
        }
        case 'reopenTask': {
          const task = get('tasks', args.id, '任务')
          if (task.status !== '已完成') throw new Error('这条任务尚未完成')
          task.status = '未完成'; task.completedAt = null
          state.completions = (state.completions || []).filter(row => row.taskId !== task.id)
          result = { reopened: true }
          break
        }
        case 'editTask': {
          const task = get('tasks', args.id, '任务')
          for (const key of ['title', 'note', 'due', 'waitingOn', 'status']) if (args[key] !== undefined) task[key] = args[key]
          if (args.scheduleDate !== undefined) task.schedule = args.scheduleDate ? { date: args.scheduleDate, start: args.scheduleStart || null, period: args.schedulePeriod || '' } : null
          result = { updated: true }
          break
        }
        case 'pinTask': {
          const task = get('tasks', args.id, '任务'); task.pinned = Boolean(args.pinned); result = { pinned: task.pinned }; break
        }
        case 'scheduleTask':
        case 'moveTaskSchedule': {
          const task = get('tasks', args.id, '任务')
          const start = args.start || null
          const duration = Number(args.duration || 30)
          task.schedule = { date: args.date, start, end: start ? new Date(new Date(start).getTime() + duration * 60000).toISOString().slice(0, 16) : null, period: args.period || '' }
          result = { scheduled: true, schedule: task.schedule, conflicts: [] }
          break
        }
        case 'resizeTaskSchedule': {
          const task = get('tasks', args.id, '任务')
          if (!task.schedule?.start) throw new Error('只有具体安排了时间的任务才能调整时长')
          task.schedule.end = new Date(new Date(task.schedule.start).getTime() + Number(args.duration || 30) * 60000).toISOString().slice(0, 16)
          result = { schedule: task.schedule, conflicts: [] }
          break
        }
        case 'unscheduleTask': {
          get('tasks', args.id, '任务').schedule = null; result = { unscheduled: true }; break
        }
        case 'rescheduleTask': {
          const task = get('tasks', args.id, '任务')
          if (args.due !== undefined) task.due = args.due
          const date = args.date ?? args.planDate
          if (date !== undefined) task.schedule = date ? { ...(task.schedule || {}), date } : null
          result = { updated: true, conflicts: [] }
          break
        }
        case 'addProgress': {
          const task = get('tasks', args.taskId, '任务')
          const entry = { id: recordId('progress'), at: `${localDay()}T${new Date().toTimeString().slice(0, 5)}`, text: String(args.text || '').trim() }
          if (!entry.text) throw new Error('请填写进展内容')
          task.progress ??= []; task.progress.unshift(entry)
          if (task.caseId) addLog(task.caseId, entry.text, task.id)
          result = { applied: true }
          break
        }
        case 'recordProgress': {
          const text = String(args.text || '').trim()
          if (!text) throw new Error('请填写进展内容')
          get('cases', args.caseId, '案件'); addLog(args.caseId, text); result = { applied: true }; break
        }
        case 'updateSettings':
          state.settings = { ...(state.settings || {}), ...(args.patch || {}) }; result = { saved: true }; break
        case 'queueSourceLink': {
          let url
          try { url = new URL(String(args.url || '')).href } catch { throw new Error('请输入完整的 http 或 https 链接') }
          const source = { id: recordId('source'), url, caseId: args.caseId || null, status: '等待 Harness 技能下载', createdAt: stamp() }
          state.sources ??= []; state.sources.unshift(source); result = { sourceId: source.id, status: source.status }; break
        }
        case 'archiveDocument':
        case 'ingestFile':
        case 'openLocalFolder':
          throw new Error('浏览器预览不访问本地文件或文件夹；请在 Harness 中操作')
        case 'startAssignmentPreview':
        case 'startJudgmentPreview':
        case 'startEvidencePreview':
        case 'startWechatPreview':
          throw new Error('文书识别与材料处理需要 Host 能力；浏览器预览不会模拟识别结果')
        default:
          throw new Error('此操作暂未接入浏览器预览；可在 Harness 正式模式中使用')
      }
      const changeId = makeChangeId()
      undoSnapshots.clear()
      undoSnapshots.set(changeId, before)
      state.changeLog ??= []
      state.changeLog.unshift({ id: changeId, at: stamp(), operation: op, summary: op, undone: false })
      state.changeLog = state.changeLog.slice(0, 60)
      notify()
      return { ok: true, result: { ...result, changeId }, state, rev: revision }
    } catch (error) {
      return { ok: false, error: error.message, state, rev: revision }
    }
  }

  return {
    mode: 'preview',
    getSnapshot: snapshot,
    subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener) },
    runOp,
    reset() {
      undoSnapshots.clear()
      state = buildDemoState()
      notify()
    },
  }
}

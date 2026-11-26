/** Harness tools share the exact Host operations used by the workbench UI. */
import { createHash } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'

const str = (description, required = true) => ({ type: 'string', ...(required ? { required: true } : {}), description })
const number = description => ({ type: 'number', description })
const nullableStr = description => ({ oneOf: [{ type: 'string' }, { type: 'null' }], description })
const output = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }

function action(name, description, parameters, toArgs = value => value) {
  return store => defineTool({
    name: 'case_workbench_' + name,
    description: `${description} 普通任务、时间安排和进展会立即保存。文书提取只能创建待用户核对的草稿，不能调用确认操作。`,
    parameters,
    output,
    async execute(args) {
      const normalized = toArgs(args)
      // Idempotent across retries: identical op+args reuse the same receipt.
      const requestId = createHash('sha256').update(JSON.stringify([name, normalized])).digest('hex')
      const result = store.run(name, normalized, 'agent', requestId)
      return JSON.stringify(result)
    },
  })
}

const definitions = [
  action('addTask', '在案件工作台新建任务或步骤，可选执行日期、明确开始时间、半天范围、独立截止日期和等待对象。明确开始时间未给时长默认 30 分钟；只给日期或半天范围则进入待安排。', {
    title: str('任务标题'), level: str('task 或 step', false), caseId: str('案件 ID', false), parentId: str('上级任务 ID（步骤使用）', false), date: str('执行日期 YYYY-MM-DD', false), start: str('执行开始 YYYY-MM-DDTHH:mm', false), period: str('上午、下午或晚上；没有明确时刻时使用', false), duration: number('执行时长分钟数，默认 30；具体排期必须为 15–720 分钟'), due: str('最晚完成日期 YYYY-MM-DD', false), waitingOn: str('跟进中等待的对象或事项，例如客户缴费、法院回复', false), note: str('任务备注', false),
  }),
  action('createCase', '新建项目档案。诉讼案件可按阶段记录案号和委托方地位；非诉项目不使用案号、原告、被告或诉讼地位，使用委托方、相对方和服务事项。新项目状态默认为待开始。', { name: str('项目名或当事人'), shortName: str('项目简称', false), kind: str('诉讼或非诉', false), stage: str('当前办理阶段', false), plaintiff: str('原告；非诉项目忽略', false), defendant: str('被告；非诉项目忽略', false), ourSide: str('诉讼地位；非诉项目忽略', false), caseNo: str('案号；非诉项目忽略', false), court: str('法院或办理机构', false), client: { type: 'array', items: { type: 'string' }, description: '委托方多选标签' }, counterparties: { type: 'array', items: { type: 'string' }, description: '相对方多选标签' }, serviceScope: { type: 'array', items: { type: 'string' }, description: '非诉服务事项多选标签' } }),
  action('setCaseLifecycleStatus', '仅在用户明确要求调整案件整体状态时使用；状态只可为待开始、办理中、已结案或已归档，不能根据程序阶段或待办情况推断。变更会记录旧值、新值、时间、来源并可撤回。', { id: str('案件 ID'), status: str('待开始、办理中、已结案或已归档') }),
  action('createCaseStage', '按用户明确提供的案件程序节点新增仲裁、一审、二审、再审、执行或非诉阶段；保存阶段案号、案由、委托方地位、法院/机构及多位联系人和多个电话。', { caseId: str('所属项目 ID'), stage: str('程序阶段名称'), caseNo: str('该阶段案号；非诉阶段可留空', false), court: str('法院或仲裁机构', false), filedAt: str('立案日期 YYYY-MM-DD', false), status: str('阶段办理状态', false), judge: str('承办法官或仲裁员', false), clientPosition: { type: 'array', items: { type: 'string' }, description: '委托方本阶段地位，可包含第三人等' }, causeOfAction: { type: 'array', items: { type: 'string' }, description: '案由或争议事项' }, contacts: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '联系人列表；每项包含 name、role、phones 字符串数组' }, current: { type: 'boolean', description: '是否明确标记为当前阶段' } }),
  action('editCaseStage', '按用户明确要求修正阶段案号、案由、委托方地位、法院/机构、联系人及多个联系电话。', { stageId: str('程序阶段 ID'), patch: { type: 'object', additionalProperties: true, description: '只提供明确需要修改的阶段字段；联系人使用 phones 字符串数组' } }),
  action('editProjectTags', '按用户要求更新项目参与方或服务范围的多选标签。', { id: str('项目 ID'), field: str('client、counterparties 或 serviceScope'), values: { type: 'array', items: { type: 'string' }, description: '标签列表；完整替换该字段' } }),
  action('editProjectStageTags', '按用户要求更新一个程序阶段的委托方地位或案由多选标签。', { stageId: str('程序阶段 ID'), field: str('clientPosition 或 causeOfAction'), values: { type: 'array', items: { type: 'string' }, description: '标签列表；完整替换该字段' } }),
  action('editCase', '补充或修改一个案件的当事人、案号、法院、法官联系方式和办理阶段。', { id: str('案件 ID'), patch: { type: 'object', additionalProperties: true, description: '仅更新明确提供的案件字段' } }),
  action('editTask', '一次性修改一条任务的标题、案件关联、状态、执行安排、等待对象、备注和独立截止日期；所有字段一起校验并保存。', { id: str('任务 ID'), title: str('新标题', false), caseId: nullableStr('案件 ID；null 表示解除关联'), parentId: nullableStr('上级任务 ID；null 表示解除步骤关联'), due: nullableStr('最晚完成日期 YYYY-MM-DD；null 表示清除'), status: str('未完成、进行中或已完成', false), scheduleDate: nullableStr('执行日期 YYYY-MM-DD；null 表示取消安排'), scheduleStart: nullableStr('开始时间 YYYY-MM-DDTHH:mm；null 表示只进入当天待安排'), schedulePeriod: str('上午、下午或晚上；无具体开始时间时可用', false), duration: number('执行时长分钟数，默认 30；具体排期必须为 15–720 分钟'), waitingOn: str('等待跟进对象，留空可清除', false), note: str('任务备注', false) }),
  action('completeTask', '立即完成一条任务并写入唯一完成记录。', { id: str('任务 ID') }),
  action('reopenTask', '撤回一条任务的完成状态，并修正完成统计。', { id: str('任务 ID') }),
  action('addProgress', '为任务追加一条进展，并同步写入所属案件的工作记录。', { taskId: str('任务 ID'), text: str('进展内容') }),
  action('recordProgress', '为案件记录明确要求保存的进展或沟通情况。', { caseId: str('案件 ID'), text: str('进展内容') }),
  action('addHearing', '只在用户明确提供开庭日期并要求登记，或已确认传票提取结果后使用。登记后会立即写入案件庭审记录并同步工作台月历；没有明确日期、项目或改期对象时先询问，不要猜测。', {
    caseId: str('所属项目 ID'), date: str('开庭日期 YYYY-MM-DD'), time: str('开庭时间 HH:mm；未提供时留空', false), place: str('开庭地点', false), court: str('法院', false), judge: str('承办法官', false),
    judgePhones: { type: 'array', items: { type: 'string' }, description: '法官联系电话，可提供多个' },
    contacts: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '法院联系人；每项可包含 name、role、phones 字符串数组' },
    stageId: str('关联程序阶段 ID', false), sourceDocumentId: str('已接收传票的材料 ID', false),
  }),
  action('scheduleTask', '为已有任务添加执行时段；日期加具体时间默认 30 分钟，仅有日期时进入待安排列表。执行时长限制为 15–720 分钟，截止日期保持不变。', { id: str('任务 ID'), date: str('执行日期 YYYY-MM-DD', false), start: str('开始时间 YYYY-MM-DDTHH:mm', false), period: str('上午、下午或晚上；无具体时刻时可用', false), duration: number('执行时长分钟数，默认 30，范围 15–720') }),
  action('moveTaskSchedule', '移动任务执行时段到新的日期和开始时间，保留原执行时长和截止日期。冲突仍按指定时间保存并返回冲突信息。', { id: str('任务 ID'), date: str('新日期 YYYY-MM-DD'), start: str('开始时间 YYYY-MM-DDTHH:mm') }),
  action('resizeTaskSchedule', '调整任务执行时长，范围 15–720 分钟，不修改截止日期。', { id: str('任务 ID'), duration: number('新的执行时长分钟数，范围 15–720') }),
  action('unscheduleTask', '取消任务的执行时间安排，保留任务本身和截止日期。', { id: str('任务 ID') }),
  action('pinTask', '将任务置顶或取消置顶。', { id: str('任务 ID'), pinned: { type: 'boolean', required: true, description: '是否置顶' } }),
  action('queueSourceLink', '登记一个法院或材料链接，保留来源和案件上下文，等待 Harness 下载技能接手。当前 Host 不会伪称已经下载。', { url: str('完整的法院链接'), caseId: str('案件 ID；无法确定时留空', false) }),
  action('startDocumentExtraction', '技能已获取文件并完成 OCR/提取后，将结构化结果和来源位置交给工作台。此操作只保存待核对草稿；正式案件与日历需用户本人确认。缴费通知请提取明确截止日或期间及起算依据；传票提取日期、时间、地点；改期通知标记 summons_change；保全文书按财产项目逐项提供执行与期限字段。', { documentId: str('工作台已接收的文件 ID'), caseId: str('案件 ID；不确定时留空待用户选择', false), kind: str('payment_notice、preservation_notice、preservation_result、summons、summons_change 或 judgment'), sourceOperationId: str('本次处理唯一 ID，用于重试去重', false), extracted: { type: 'object', additionalProperties: true, description: 'OCR 提取字段及证据位置；缴费通知使用 paymentDeadline、paymentPeriod、startBasis、paymentAmount、evidence，保全字段用 properties 数组' } }),
  action('completeDeadline', '把一条期限标记为已完成/已结清（例如客户已缴费、上诉期已处理）。之后该期限不再作为有效关键日期提醒。', { id: str('期限 ID') }),
  action('renewPreservation', '记录一次保全续封/续冻：把保全到期日延长到新的日期，并保留续封历史。', { id: str('保全记录 ID'), newEndDate: str('新的到期日 YYYY-MM-DD'), note: str('续封说明', false) }),
  action('ingestLocalFile', '把本机的一个文件按绝对路径登记进工作台（会复制一份进收件区，原件保留）。文件需在同一台电脑上。', { path: str('文件绝对路径'), caseId: str('案件 ID；不确定时留空', false), name: str('文件名（可选，默认取路径最后一段）', false), category: str('材料类型', false), documentType: str('文种', false) }),
  action('extractDocumentText', '本地提取一份已接收文件的文字：PDF 用 pdftotext（扫描件回退 OCR）、Word 用 textutil、图片用 tesseract。结果写入该文件记录并返回文字。', { documentId: str('工作台已接收的文件 ID') }),
]

export function registerTools(ctx, store) {
  for (const create of definitions) {
    const tool = create(store)
    ctx.tools.register(tool)
  }
}


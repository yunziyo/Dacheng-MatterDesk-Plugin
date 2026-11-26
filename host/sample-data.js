/**
 * Anonymous sample data for the prototype. Every name, case number, court and
 * path is invented. Dates are offsets from the day the Host started, so the
 * sample always looks current.
 */
import { addDays, today } from '../shared/dates.js'

/**
 * Build a fresh sample state.
 * @returns {object} the full workbench state the store starts from.
 */
export function createSampleState() {
  const base = today()
  const d = offset => addDays(base, offset)
  const at = (offset, time) => `${d(offset)}T${time}`

  const cases = [
    {
      id: 'c1', name: '甲贸易公司诉乙建材公司买卖合同纠纷', shortName: '甲贸易诉乙建材',
      caseNo: '（2026）样0101民初1024号', plaintiff: '甲贸易公司', defendant: '乙建材公司', ourSide: '原告',
      court: '样例市第一区人民法院', lawyer: '本人', stage: '一审', kind: '诉讼',
      folders: [
        { id: 'f1', kind: 'local', primary: true, path: '~/案件/2026/甲贸易诉乙建材' },
        { id: 'f2', kind: 'shared', primary: false, path: '~/网盘/团队案件/甲贸易诉乙建材' },
      ],
    },
    {
      id: 'c2', name: '丙科技公司与丁某劳动争议', shortName: '丙科技劳动争议',
      caseNo: '（2026）样0102民初0318号', plaintiff: '丁某', defendant: '丙科技公司', ourSide: '被告',
      court: '样例市劳动人事争议仲裁委员会及样例市各级法院', lawyer: '本人', stage: '执行中', kind: '诉讼',
      client: ['丁某'], counterparties: ['丙科技公司'], projectType: '争议解决',
      folders: [{ id: 'f3', kind: 'shared', primary: true, path: '~/网盘/团队案件/丙科技劳动争议' }],
    },
    {
      id: 'c3', name: '戊实业公司诉己物流公司运输合同纠纷', shortName: '戊实业诉己物流',
      caseNo: '（2026）样01民终0457号', plaintiff: '戊实业公司', defendant: '己物流公司', ourSide: '上诉人',
      court: '样例市中级人民法院', lawyer: '本人', stage: '二审', kind: '诉讼',
      folders: [{ id: 'f4', kind: 'local', primary: true, path: '~/案件/2026/戊实业诉己物流' }],
    },
    {
      id: 'c4', name: '庚投资公司申请执行辛置业公司', shortName: '庚投资执行案',
      caseNo: '（2026）样0103执0092号', plaintiff: '庚投资公司', defendant: '辛置业公司', ourSide: '申请执行人',
      court: '样例市第三区人民法院', lawyer: '本人', stage: '执行', kind: '诉讼',
      folders: [],
    },
    {
      id: 'c5', name: '壬集团股权收购尽职调查', shortName: '壬集团尽调',
      caseNo: '', plaintiff: '', defendant: '', ourSide: '受托方',
      court: '', lawyer: '本人', stage: '进行中', kind: '非诉',
      folders: [{ id: 'f5', kind: 'local', primary: true, path: '~/项目/壬集团尽调' }],
    },
    {
      id: 'c6', name: '癸餐饮公司诉子某房屋租赁合同纠纷', shortName: '癸餐饮诉子某',
      caseNo: '（2026）样0105民初0777号', plaintiff: '癸餐饮公司', defendant: '子某', ourSide: '原告',
      court: '样例市第五区人民法院', lawyer: '本人', stage: '一审', kind: '诉讼',
      folders: [{ id: 'f6', kind: 'local', primary: true, path: '~/案件/2026/癸餐饮诉子某' }],
    },
  ]

  const stages = [
    { id: 's1', caseId: 'c1', stage: '一审', caseNo: '（2026）样0101民初1024号', court: '样例市第一区人民法院', filedAt: d(-62), status: '审理中', judge: '周法官' },
    { id: 's2', caseId: 'c2', stage: '劳动仲裁', caseNo: '样劳仲案字〔2026〕第211号', court: '样例市劳动人事争议仲裁委员会', filedAt: d(-260), status: '已裁决', judge: '仲裁员陈某', clientPosition: ['申请人'], causeOfAction: ['劳动争议', '违法解除劳动合同'], contacts: [{ name: '陈仲裁员', role: '仲裁员', phones: ['示例号码 000-0000-0211'] }] },
    { id: 's3', caseId: 'c2', stage: '一审', caseNo: '（2026）样0102民初0318号', court: '样例市第二区人民法院', filedAt: d(-190), status: '已判决', judge: '吴法官', clientPosition: ['原告'], causeOfAction: ['劳动争议', '违法解除劳动合同'], contacts: [{ name: '吴法官', role: '承办法官', phones: ['示例号码 000-0000-0318', '示例号码 000-0000-0319'] }] },
    { id: 'labor-second', caseId: 'c2', stage: '二审', caseNo: '（2026）样01民终0882号', court: '样例市中级人民法院', filedAt: d(-95), status: '已判决', judge: '周法官', clientPosition: ['被上诉人'], causeOfAction: ['劳动争议', '违法解除劳动合同'], contacts: [{ name: '周法官', role: '承办法官', phones: ['示例号码 000-0000-0882', '示例号码 000-0000-0883'] }] },
    { id: 'labor-enforcement', caseId: 'c2', stage: '执行', caseNo: '（2026）样0102执0146号', court: '样例市第二区人民法院执行局', filedAt: d(-34), status: '执行中', judge: '冯法官', clientPosition: ['申请执行人'], contacts: [{ name: '冯法官', role: '执行法官', phones: ['示例号码 000-0000-0146', '示例号码 000-0000-0147'] }] },
    { id: 's4', caseId: 'c3', stage: '一审', caseNo: '（2025）样0104民初2231号', court: '样例市第四区人民法院', filedAt: d(-330), status: '已判决', judge: '郑法官' },
    { id: 's5', caseId: 'c3', stage: '二审', caseNo: '（2026）样01民终0457号', court: '样例市中级人民法院', filedAt: d(-75), status: '审理中', judge: '王法官' },
    { id: 's6', caseId: 'c4', stage: '执行', caseNo: '（2026）样0103执0092号', court: '样例市第三区人民法院', filedAt: d(-140), status: '执行中', judge: '冯法官' },
    { id: 's7', caseId: 'c6', stage: '一审', caseNo: '（2026）样0105民初0777号', court: '样例市第五区人民法院', filedAt: d(-95), status: '已开庭待判决', judge: '陈法官' },
  ]

  const hearings = [
    { id: 'h1', caseId: 'c1', date: d(5), time: '09:30', place: '第七法庭', judge: '周法官', summonsFile: '传票-甲贸易.pdf' },
    { id: 'h2', caseId: 'c3', date: d(12), time: '14:00', place: '', judge: '王法官', summonsFile: '传票-戊实业.pdf' },
    { id: 'h3', caseId: 'c4', date: d(26), time: '10:00', place: '执行局第二谈话室', judge: '冯法官', summonsFile: '' },
  ]

  const deadlines = [
    {
      id: 'dl1', caseId: 'c2', title: '上诉期届满', kind: '上诉期', date: d(8), status: '待核实',
      basis: { servedDate: d(-7), docDate: d(-12), uploadDate: d(-6), rule: '送达之日起十五日，当日不计入', evidence: '送达回证扫描件第 1 页' },
      note: '送达日期取自送达回证，尚未与法院核对',
    },
    {
      id: 'dl2', caseId: 'c3', title: '补充证据提交期限', kind: '举证期限', date: d(3), status: '已确认',
      basis: { servedDate: d(-4), docDate: d(-5), uploadDate: d(-4), rule: '法庭指定期限', evidence: '庭前会议笔录第 3 页' },
      note: '',
    },
    {
      id: 'dl3', caseId: 'c1', title: '答辩期届满（对方）', kind: '答辩期', date: d(-2), status: '已调整',
      basis: { servedDate: d(-17), docDate: d(-20), uploadDate: d(-17), rule: '收到起诉状副本之日起十五日', evidence: '法院电话记录' },
      note: '法院口头告知对方已申请延期',
    },
  ]

  const preservations = [
    { id: 'p1', caseId: 'c1', target: '冻结乙建材公司银行存款 86 万元', direction: '我方申请', startDate: d(-340), endDate: d(25), nextFollowUp: null, renewal: '待申请续封', status: '保全中' },
    { id: 'p2', caseId: 'c4', target: '查封辛置业公司名下房产一处', direction: '我方申请', startDate: d(-400), endDate: d(330), nextFollowUp: d(240), renewal: '未到期', status: '保全中' },
    { id: 'p3', caseId: 'c3', target: '冻结戊实业公司账户 20 万元', direction: '对方申请', startDate: d(-200), endDate: d(48), nextFollowUp: null, renewal: '关注对方是否续封', status: '保全中' },
    { id: 'labor-preservation', caseId: 'c2', stageId: 's3', target: '冻结丙科技公司银行存款', measure: '诉讼财产保全', direction: '委托方申请', startDate: d(-112), endDate: d(68), status: '保全中', caseNumbers: [{ type: '财保案号', number: '（2026）样0102财保 0068 号' }, { type: '执保案号', number: '（2026）样0102执保 0014 号' }], contacts: [{ name: '冯某', role: '保全执行联系人', phones: ['示例号码 000-0000-0041', '示例号码 000-0000-0042'] }], materials: ['财产保全申请书', '保全裁定书', '协助冻结通知书'] },
  ]

  const express = [
    { id: 'e1', caseId: 'c1', direction: '寄出', content: '证据原件一套', trackingNo: 'SF样例0001', status: '运输中', returnStatus: '需寄回' },
    { id: 'e2', caseId: 'c2', direction: '收件', content: '一审判决书', trackingNo: 'EMS样例0002', status: '已签收', returnStatus: '' },
    { id: 'e3', caseId: 'c4', direction: '寄出', content: '续行查封申请书', trackingNo: '', status: '待寄出', returnStatus: '' },
  ]

  const tasks = [
    {
      id: 't1', level: 'followup', source: 'feishu', title: '准备一审开庭的质证意见', caseId: 'c1', parentId: null,
      status: '进行中·待我方处理', due: d(4), planDate: d(0), pinned: true, counterpart: '',
      summary: '证据目录已定稿，质证意见初稿完成一半。', completedAt: null,
      progress: [{ at: at(-3, '17:20'), text: '证据目录已发老板确认。' }, { at: at(-1, '11:05'), text: '质证意见写到第三组证据。' }],
    },
    {
      id: 't2', level: 'followup', source: 'feishu', title: '确认是否上诉并准备上诉状', caseId: 'c2', parentId: null,
      status: '进行中·待对方反馈', due: d(6), planDate: null, pinned: false, counterpart: '丙科技公司法务',
      summary: '已把判决要点和上诉利弊发给客户，等客户决定。', completedAt: null,
      progress: [{ at: at(-5, '10:00'), text: '判决分析邮件已发客户。' }],
    },
    {
      id: 't3', level: 'followup', source: 'feishu', title: '申请续行冻结乙建材公司存款', caseId: 'c1', parentId: null,
      status: '待启动', due: null, planDate: null, pinned: false, counterpart: '周法官',
      summary: '', completedAt: null, progress: [],
    },
    {
      id: 't4', level: 'followup', source: 'feishu', title: '提交二审补充证据', caseId: 'c3', parentId: null,
      status: '进行中·待我方处理', due: d(3), planDate: d(1), pinned: false, counterpart: '',
      summary: '运输单据原件已找到，待扫描编页。', completedAt: null,
      progress: [{ at: at(-2, '15:40'), text: '客户寄来的运输单据原件已收到。' }],
    },
    {
      id: 't5', level: 'followup', source: 'feishu', title: '跟进执行款发放', caseId: 'c4', parentId: null,
      status: '进行中·待对方反馈', due: null, planDate: null, pinned: false, counterpart: '冯法官',
      summary: '法院称拍卖款已到账，等待分配方案。', completedAt: null,
      progress: [{ at: at(-9, '09:30'), text: '电话联系执行法官，答复两周内出分配方案。' }],
    },
    {
      id: 't6', level: 'followup', source: 'feishu', title: '寄回证据原件给客户', caseId: 'c1', parentId: null,
      status: '在途待接收', due: null, planDate: null, pinned: false, counterpart: '甲贸易公司行政',
      summary: '已寄出，等待客户签收。', completedAt: null, progress: [],
    },
    {
      id: 't7', level: 'followup', source: 'feishu', title: '整理劳动仲裁阶段卷宗归档', caseId: 'c2', parentId: null,
      status: '已完成', due: d(-20), planDate: null, pinned: false, counterpart: '',
      summary: '已归档。', completedAt: d(-18), progress: [],
    },
    {
      id: 't8', level: 'followup', source: 'feishu', title: '尽调报告初稿', caseId: 'c5', parentId: null,
      status: '进行中·待我方处理', due: d(-1), planDate: null, pinned: false, counterpart: '壬集团项目组',
      summary: '工商和诉讼部分完成，资产部分待补。', completedAt: null,
      progress: [{ at: at(-4, '18:10'), text: '诉讼部分写完。' }],
    },
    { id: 't9', level: 'step', source: 'ticktick', title: '给周法官打电话确认开庭是否改期', caseId: 'c1', parentId: 't1', status: '未完成', due: d(0), planDate: d(0), pinned: false, counterpart: '', summary: '', completedAt: null, progress: [] },
    { id: 't10', level: 'step', source: 'ticktick', title: '扫描运输单据并编页码', caseId: 'c3', parentId: 't4', status: '未完成', due: d(1), planDate: d(0), pinned: false, counterpart: '', summary: '', completedAt: null, progress: [] },
    { id: 't11', level: 'step', source: 'ticktick', title: '去邮局寄续封申请书', caseId: null, parentId: null, status: '未完成', due: d(2), planDate: null, pinned: false, counterpart: '', summary: '', completedAt: null, progress: [] },
    { id: 't12', level: 'step', source: 'ticktick', title: '打印质证意见三份', caseId: null, parentId: null, status: '未完成', due: null, planDate: null, pinned: false, counterpart: '', summary: '', completedAt: null, progress: [] },
    { id: 't13', level: 'step', source: 'ticktick', title: '报销上月差旅', caseId: null, parentId: null, status: '未完成', due: d(-1), planDate: null, pinned: false, counterpart: '', summary: '', completedAt: null, progress: [] },
    { id: 't14', level: 'step', source: 'ticktick', title: '续订法律数据库账号', caseId: null, parentId: null, status: '已完成', due: d(-3), planDate: null, pinned: false, counterpart: '', summary: '', completedAt: d(-3), progress: [] },
  ]

  const events = [
    { id: 'ev1', title: '团队周例会', start: at(0, '10:00'), end: at(0, '11:00'), location: '会议室 A', sync: 'synced' },
    { id: 'ev2', title: '与甲贸易公司开庭前沟通', start: at(1, '15:00'), end: at(1, '16:00'), location: '线上会议', sync: 'synced' },
    { id: 'ev3', title: '壬集团尽调进度会', start: at(2, '09:30'), end: at(2, '10:30'), location: '壬集团', sync: 'synced' },
    { id: 'ev4', title: '律所内部培训（改期时会同步失败的样例）', start: at(3, '14:00'), end: at(3, '15:30'), location: '大会议室', sync: 'synced', failNextSync: true },
    { id: 'ev5', title: '客户来访：丙科技公司法务', start: at(4, '10:30'), end: at(4, '11:30'), location: '接待室', sync: 'synced' },
  ]

  const documents = [
    { id: 'doc1', caseId: 'c2', stageId: 's3', name: '一审判决书.pdf', type: '判决书', receivedAt: d(-7), note: '裁判结果：部分支持原告诉请' },
    { id: 'doc2', caseId: 'c1', name: '传票-甲贸易.pdf', type: '传票', receivedAt: d(-10), note: '' },
    { id: 'doc3', caseId: 'c3', name: '传票-戊实业.pdf', type: '传票', receivedAt: d(-6), note: '传票未写明法庭' },
    { id: 'doc4', caseId: 'c1', name: '财产保全裁定书.pdf', type: '保全裁定', receivedAt: d(-338), note: '' },
    { id: 'labor-doc-arb', caseId: 'c2', stageId: 's2', name: '劳动仲裁申请书.pdf', type: '仲裁申请书', receivedAt: d(-265), note: '申请工资、经济补偿及违法解除赔偿' },
    { id: 'labor-doc-first', caseId: 'c2', stageId: 's3', name: '一审起诉状与证据目录.pdf', type: '起诉材料', receivedAt: d(-190), note: '提交劳动合同、工资流水和解除通知' },
    { id: 'labor-doc-second', caseId: 'c2', stageId: 'labor-second', name: '二审上诉状与判决书.pdf', type: '上诉材料', receivedAt: d(-95), note: '维持主要裁判结果' },
    { id: 'labor-doc-execution', caseId: 'c2', stageId: 'labor-enforcement', name: '执行申请与到账回执.pdf', type: '执行材料', receivedAt: d(-34), note: '已申请执行，等待余款分配' },
  ]

  const worklog = [
    { id: 'w1', at: at(-1, '11:05'), caseId: 'c1', text: '质证意见写到第三组证据。', source: '飞书' },
    { id: 'w2', at: at(-2, '15:40'), caseId: 'c3', text: '收到客户寄来的运输单据原件。', source: '飞书' },
    { id: 'w3', at: at(-5, '10:00'), caseId: 'c2', text: '判决分析邮件已发客户。', source: '飞书' },
    { id: 'w4', at: at(-9, '09:30'), caseId: 'c4', text: '电话联系执行法官，答复两周内出分配方案。', source: '飞书' },
  ]

  return {
    generatedOn: base,
    prefs: { homeVariant: 'A' },
    cases, stages, hearings, deadlines, preservations, express, tasks, events, documents, worklog,
    previews: [],
    syncLog: [],
  }
}

/** Sample inputs the materials page offers, so the prototype needs no real files. */
export const SAMPLE_ASSIGNMENT_TEXT =
  '甲贸易那个案子，质证意见周四下班前发我看一下。另外明天下午三点跟客户开个线上会，把开庭要点过一遍。' +
  '丙科技要不要上诉这周内给我个结论。还有，续封申请尽快寄出去。'

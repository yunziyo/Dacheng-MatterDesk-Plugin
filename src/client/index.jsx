/**
 * Client entry. Registers the three places the workbench appears in Harness:
 * a left-sidebar launcher, the main-area page it opens, and a right-sidebar
 * tab shown beside conversations.
 */
import { MainPage } from './App.jsx'
import { RightTab } from './RightTab.jsx'
import { WorkbenchIcon } from './ui.jsx'
import { createPreviewAdapter } from './data/mock-adapter.js'
import { runOp, setWorkbenchAdapter } from './api.js'

const PANEL_ID = 'case-workbench'
const TAB_ID = '@local/case-workbench'
const TAB_KIND = 'case-workbench'

export const inject = ['slots', 'layout', 'sidebarRightTabs', 'sidebarRight', 'theme', 'workspaces', 'uiWorkspace', 'sessions']

export function apply(ctx) {
  // The preview is a route inside the same Harness loaded React client. It
  // swaps only the adapter; all page components and styles remain shared.
  const previewEntry = window.location.hash === '#case-workbench-preview'
  if (previewEntry) setWorkbenchAdapter(createPreviewAdapter())

  const openCaseChat = async (item, { fresh = false, context = '' } = {}) => {
    if (!item.demoWorkspacePath) throw new Error('这个案件还没有绑定文件夹')
    const workspace = await ctx.workspaces.create({ path: item.demoWorkspacePath })
    const displayTitle = `${item.shortName} · 案件工作区`
    if (workspace.title !== displayTitle) await ctx.workspaces.rename(workspace.workspaceId, displayTitle)
    if (!fresh) {
      const snapshot = ctx.sessions.list.getSnapshot()
      const linkedSession = item.recentSessionId ? snapshot.byId[item.recentSessionId] : null
      if (linkedSession && !linkedSession.blank) {
        ctx.uiWorkspace.openSession(linkedSession.id)
        const linked = await runOp('linkCaseSession', { caseId: item.id, workspaceId: item.workspaceId || workspace.workspaceId, sessionId: linkedSession.id })
        if (!linked.ok) throw new Error(linked.error || '无法保存案件与会话的关联')
        ctx.sidebarRight.openTab(TAB_KIND)
        return
      }
      const updatedAt = session => typeof session.updatedAt === 'number' ? session.updatedAt : Date.parse(session.updatedAt || '') || 0
      const latest = (workspace.sessionIds ?? []).map(id => snapshot.byId[id]).filter(session => session && !session.blank)
        .sort((left, right) => updatedAt(right) - updatedAt(left))[0]
      if (latest) {
        ctx.uiWorkspace.openSession(latest.id)
        const linked = await runOp('linkCaseSession', { caseId: item.id, workspaceId: workspace.workspaceId, sessionId: latest.id })
        if (!linked.ok) throw new Error(linked.error || '无法保存案件与会话的关联')
        ctx.sidebarRight.openTab(TAB_KIND)
        return
      }
    }
    ctx.uiWorkspace.startSession(workspace.workspaceId, {
      prompt: context ? `案件工作上下文（按需使用；讨论内容不会自动记入正式进展）：\n${context}` : '',
      whenDraftExists: 'append',
    })
    // startSession publishes the selected main-view Session asynchronously;
    // wait briefly for the authoritative catalog so the case link is durable.
    let sessionId
    for (let attempt = 0; attempt < 20 && !sessionId; attempt += 1) {
      sessionId = Object.values(ctx.sessions.list.getSnapshot().byId).find(session =>
        (session.retainedBy.mainView ?? 0) > 0 && session.cwd === item.demoWorkspacePath)?.id
      if (!sessionId) await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (!sessionId) throw new Error('案件会话已打开，但工作台尚未读取到会话编号，请重试关联')
    const linked = await runOp('linkCaseSession', { caseId: item.id, workspaceId: workspace.workspaceId, sessionId })
    if (!linked.ok) throw new Error(linked.error || '无法保存案件与会话的关联')
    ctx.sidebarRight.openTab(TAB_KIND)
  }
  const ensureCaseWorkspace = async ({ caseId, caseDir, caseShortName, previousWorkspaceId }) => {
    let workspace
    try {
      workspace = await ctx.workspaces.create({ path: caseDir })
    } catch (error) {
      // The Host refuses a workspace whose directory is missing; say so in the
      // user's words and keep the technical message in the console.
      console.warn('[case-workbench] workspace create failed', error)
      throw new Error(`文件夹当前不可用（${caseDir}）`)
    }
    const displayTitle = `${caseShortName || '项目'} · 项目工作区`
    if (workspace.title !== displayTitle) await ctx.workspaces.rename(workspace.workspaceId, displayTitle)
    const linked = await runOp('linkCaseSession', { caseId, workspaceId: workspace.workspaceId })
    if (!linked.ok) throw new Error(linked.error || '项目已建档，但没有关联到 Harness 工作区')
    // A rebind changes the folder; drop the stale registration so the sidebar
    // does not keep a workspace pointing at a folder that no longer applies.
    if (previousWorkspaceId && previousWorkspaceId !== workspace.workspaceId) {
      try { await ctx.workspaces.delete(previousWorkspaceId) }
      catch (error) { console.warn('[case-workbench] stale workspace cleanup failed', error) }
    }
    return workspace
  }
  // One click hands the unfiled materials to a conversation, where the agent can
  // read them and propose a case profile before anything is written.
  const INTAKE_PROMPT = [
    '请帮我整理工作台里还没有归属案件的材料，并顺带盘点相关案件的旧记录：',
    '0. 先调用 case_workbench_listPendingIntake：这些是从文件夹新建、名字还是文件名的项目。对每个这样的项目，用 case_workbench_caseDocuments 看它有哪些材料，挑起诉状、裁决/判决、传票、委托代理合同等关键文书，用 case_workbench_extractDocumentText 读正文，识别正式案名（「X诉Y纠纷」）、委托方、相对方、案号、法院、当前阶段；先给建议，不要直接改；我确认后用 case_workbench_editCase 改名称/案号/法院/阶段，用 case_workbench_editProjectTags 补委托方和相对方，再调用 case_workbench_completeCaseIntake 标记完成；',
    '1. 先调用 case_workbench_listUnfiledDocuments，看有哪些材料、按文件夹如何分组；',
    '2. 判断这些材料可能属于哪个已有项目或新建项目。凡是能对上已有项目（文件夹名、当事人、案号）的，先用 case_workbench_caseKeyDates 盘点它的庭审、期限、保全到期，标出已经过期或已经开过的庭；再用 case_workbench_caseDocuments 看已有传票和文书，检查有没有漏登记的关键日期；',
    '3. 逐份用 case_workbench_extractDocumentText 读取正文（扫描件走 OCR），不要凭文件名猜；',
    '4. 从正文里识别：案件名称（统一写成「X诉Y纠纷」或「X与Y……纠纷」）、委托方、相对方、当前程序阶段、案号、法院、开庭日期、保全到期日、缴费截止日；',
    '5. 先把识别结果按案件分组列成「建档建议」，每个字段注明来自哪份文件；已过期的日期单独列一段提醒我；识别不到的留空并说明，不要猜；',
    '6. 等我确认后，再用 case_workbench_createCase / editCase / createCaseStage / addHearing 建档，用 case_workbench_editProjectTags 补委托方和相对方，用 case_workbench_assignDocumentsToCase 把材料归到对应案件；',
    '7. 对每一份文书判断类型，调用 case_workbench_intakeDocument 生成待核对草稿（草稿经用户确认后才真正写入，不要替我确认）。字段如下：',
    '   - 传票/开庭通知（summons）：hearingDate、hearingTime、place、judge、judgePhones、court、caseNo；改期通知（summons_change）还要先在已有庭审里确定 hearingTargetId；',
    '   - 保全通知（preservation_notice）/保全结果（preservation_result）：properties 数组，每项 property、measure、actualResult、amount、expiryDate、executionStartDate、direction、caseNumbers（财保/执保案号）、contacts、materials；',
    '   - 判决书（judgment）：result（裁判结果）、servedDate（送达日期）、docDate（落款日期）、appealDeadline（文书明确的上诉期届满日，没有就留空，系统会按送达日推算）、rule、evidence；',
    '   - 缴费通知（payment_notice）：paymentDeadline、paymentPeriod、startBasis、paymentAmount、evidence；',
    '8. 用 case_workbench_listPendingSources 查看有没有仍在等待下载的法院链接；有就单独提醒我，不要在没有文件时假装已归档。',
    '先不要写入任何数据。',
  ].join('\n')

  // Intake lands in one dedicated conversation per month: continuity across the
  // month's work, but no single chat that grows for years.
  const INTAKE_SESSION_KEY = 'case-workbench:intake-session'
  const localMonthKey = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 7)
  const intakeTitle = () => {
    const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
    return `工作台总控 · ${now.getFullYear()}年${now.getMonth() + 1}月`
  }
  const readStoredIntake = () => {
    try {
      const raw = localStorage.getItem(INTAKE_SESSION_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : null
    } catch { return null }
  }
  const rememberIntake = (id, month) => { try { localStorage.setItem(INTAKE_SESSION_KEY, JSON.stringify({ id, month })) } catch { /* storage may be unavailable */ } }

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

  const promptSession = async (sessionId) => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const session = ctx.sessions.binding(sessionId)?.session
      if (session) {
        try {
          const result = await session.prompt([{ type: 'text', text: INTAKE_PROMPT }], 'queue')
          if (result?.ok) return true
        } catch { /* retry while the session materializes */ }
      }
      await sleep(250)
    }
    return false
  }

  const findIntakeSession = () => {
    const snapshot = ctx.sessions.list.getSnapshot()
    const month = localMonthKey()
    const stored = readStoredIntake()
    if (stored?.id && stored.month === month && snapshot.byId[stored.id]) return stored.id
    const titled = Object.values(snapshot.byId).find(row => row.title === intakeTitle() && row.blank !== true)
    if (titled) { rememberIntake(titled.id, month); return titled.id }
    return ''
  }

  const startIntakeChat = async () => {
    const existing = findIntakeSession()
    if (existing) {
      ctx.uiWorkspace.openSession(existing)
      if (await promptSession(existing)) return
    }
    const list = ctx.workspaces.list.getSnapshot()
    const target = list.recentWorkspaceId || list.items?.[0]?.workspaceId
    if (!target) throw new Error('还没有可用的工作区，请先打开一个会话')
    const before = new Set(Object.keys(ctx.sessions.list.getSnapshot().byId))
    ctx.uiWorkspace.startSession(target, { prompt: INTAKE_PROMPT, whenDraftExists: 'append' })
    // The session is created asynchronously; adopt it as the monthly control chat.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await sleep(250)
      const snapshot = ctx.sessions.list.getSnapshot()
      const created = Object.keys(snapshot.byId).find(id => !before.has(id))
      if (!created) continue
      rememberIntake(created, localMonthKey())
      const session = ctx.sessions.binding(created)?.session
      if (session) { try { await session.rename(intakeTitle()) } catch { /* cosmetic */ } }
      return
    }
  }

  function WorkbenchMain() {
    const previewChat = async () => { throw new Error('案件会话需要在 Harness 正式模式中使用') }
    return <MainPage onCaseChat={previewEntry ? previewChat : openCaseChat} pickDirectory={() => ctx.uiWorkspace.pickDirectory()} ensureCaseWorkspace={previewEntry ? undefined : ensureCaseWorkspace} onIntakeChat={previewEntry ? undefined : startIntakeChat} />
  }
  ctx.effect(() => ctx.theme.overrideTokens('case-workbench', {
    '--dsw-alias-brand-primary': { light: '#158f87', dark: '#70d8ca' },
  }), 'case-workbench.theme')
  ctx.effect(() => ctx.slots.inject('main', () => {
    const dispose = ctx.slots.register({ name: 'main', key: PANEL_ID }, WorkbenchMain)
    // A launcher link asks for the workbench. The normal Harness URL still
    // follows the user's own navigation choice.
    const launcherHash = window.location.hash
    const isLauncher = ['#case-workbench', '#case-workbench-cases', '#case-workbench-preview'].includes(launcherHash)
    const timer = setTimeout(() => {
      if (isLauncher && window.location.hash !== launcherHash) return
      if (isLauncher) {
        if (launcherHash.endsWith('-cases')) history.replaceState({ ...history.state, workbench: { tab: 'cases', params: {} } }, '')
        if (launcherHash.endsWith('-preview')) history.replaceState({ ...history.state, workbench: { tab: 'cases', params: {} } }, '')
      }
      // Return to the workbench panel on launch (not just for a launcher hash).
      try { ctx.layout.selectPanel(PANEL_ID) }
      catch (error) { console.warn('[case-workbench] auto-open failed', error) }
      if (isLauncher) {
        history.replaceState(history.state, '', window.location.pathname)
        if (launcherHash.endsWith('-cases') || launcherHash.endsWith('-preview')) window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
      }
    }, 250)
    return () => {
      if (timer !== null) clearTimeout(timer)
      dispose()
    }
  }), 'case-workbench.page')
  ctx.effect(
    () => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 5, label: '案件工作台' }, WorkbenchIcon)),
    'case-workbench.entry',
  )
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: TAB_KIND,
    title: () => '工作台',
    guide: [{ id: 'open', order: 5, title: () => '工作台', description: () => '待确认事项、今日待办和关键日期', icon: WorkbenchIcon }],
  }), 'case-workbench.tab-type')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, RightTab)), 'case-workbench.tab-body')
}

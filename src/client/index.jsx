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
  const ensureCaseWorkspace = async ({ caseId, caseDir, caseShortName }) => {
    const workspace = await ctx.workspaces.create({ path: caseDir })
    const displayTitle = `${caseShortName || '项目'} · 项目工作区`
    if (workspace.title !== displayTitle) await ctx.workspaces.rename(workspace.workspaceId, displayTitle)
    const linked = await runOp('linkCaseSession', { caseId, workspaceId: workspace.workspaceId })
    if (!linked.ok) throw new Error(linked.error || '项目已建档，但没有关联到 Harness 工作区')
    return workspace
  }
  function WorkbenchMain() {
    const previewChat = async () => { throw new Error('案件会话需要在 Harness 正式模式中使用') }
    return <MainPage onCaseChat={previewEntry ? previewChat : openCaseChat} pickDirectory={() => ctx.uiWorkspace.pickDirectory()} ensureCaseWorkspace={previewEntry ? undefined : ensureCaseWorkspace} />
  }
  ctx.effect(() => ctx.theme.overrideTokens('case-workbench', {
    '--dsw-alias-brand-primary': { light: '#158f87', dark: '#70d8ca' },
  }), 'case-workbench.theme')
  ctx.effect(() => ctx.slots.inject('main', () => {
    const dispose = ctx.slots.register({ name: 'main', key: PANEL_ID }, WorkbenchMain)
    // A launcher link asks for the workbench. The normal Harness URL still
    // follows the user's own navigation choice.
    const launcherHash = window.location.hash
    const timer = ['#case-workbench', '#case-workbench-cases', '#case-workbench-preview'].includes(launcherHash) ? setTimeout(() => {
      if (window.location.hash !== launcherHash) return
      if (launcherHash.endsWith('-cases')) history.replaceState({ ...history.state, workbench: { tab: 'cases', params: {} } }, '')
      if (launcherHash.endsWith('-preview')) history.replaceState({ ...history.state, workbench: { tab: 'cases', params: {} } }, '')
      ctx.layout.selectPanel(PANEL_ID)
      history.replaceState(history.state, '', window.location.pathname)
      if (launcherHash.endsWith('-cases') || launcherHash.endsWith('-preview')) window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
    }, 0) : null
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

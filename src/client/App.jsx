/** The full-page workbench: top bar, in-page tabs, and the pending-confirmation drawer. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { today as todayDay } from '../../shared/dates.js'
import { isPreviewMode, resetPreviewData, runOp, useWorkbench } from './api.js'
import { Overview } from './pages/Overview.jsx'
import { Tasks } from './pages/Tasks.jsx'
import { Cases } from './pages/Cases.jsx'
import { Calendar } from './pages/Calendar.jsx'
import { Settings } from './pages/Settings.jsx'
import { PendingList } from './previews.jsx'
import css from './styles.css'
import { WorkbenchContext, dayParts, useScheme, useThemeMode } from './ui.jsx'

const TABS = [
  { id: 'overview', label: '总览' },
  { id: 'calendar', label: '日历' },
  { id: 'cases', label: '项目' },
  { id: 'tasks', label: '任务' },
  { id: 'settings', label: '设置' },
]

function NavGlyph({ id }) {
  const paths = {
    overview: <><rect x="3" y="3" width="6" height="6" rx="1.3" /><rect x="11" y="3" width="6" height="6" rx="1.3" /><rect x="3" y="11" width="6" height="6" rx="1.3" /><rect x="11" y="11" width="6" height="6" rx="1.3" /></>,
    calendar: <><rect x="3" y="5" width="14" height="12" rx="2" /><path d="M3 9h14M7 3v4M13 3v4" /></>,
    cases: <><path d="M2.5 6.5h6l1.5 1.8h7.5v7.2a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" /><path d="M2.5 6.5V5a2 2 0 0 1 2-2h4l1.5 2" /></>,
    tasks: <><rect x="3" y="3" width="14" height="14" rx="3" /><path d="m6.5 10 2.3 2.4 4.8-5" /></>,
    settings: <><circle cx="10" cy="10" r="3" /><path d="m10 2 .8 1.7 1.9.5 1.7-.8 1.6 1.6-.8 1.7.5 1.9 1.7.8v2.2l-1.7.8-.5 1.9.8 1.7-1.6 1.6-1.7-.8-1.9.5L10 18l-2.2-.8-.8-1.7-1.9-.5-1.7.8-1.6-1.6.8-1.7-.5-1.9-1.7-.8V7.6l1.7-.8.5-1.9-.8-1.7 1.6-1.6 1.7.8 1.9-.5z" transform="translate(1 0) scale(.9)" /></>,
  }
  return <svg viewBox="0 0 20 20" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[id]}</svg>
}

function Placeholder({ label }) {
  return <div className="cwb-content"><div className="cwb-empty">「{label}」页在下一步实现。</div></div>
}

const PAGES = { overview: Overview, tasks: Tasks, cases: Cases, calendar: Calendar, settings: Settings }

/**
 * Shared provider: loads state, exposes navigation and the operation runner.
 * `act` reports failures and tells the user when a change is waiting for
 * confirmation instead of being applied.
 */
export function useWorkbenchController({ onNeedsConfirmation, onCaseChat, pickDirectory, ensureCaseWorkspace, onIntakeChat } = {}) {
  const wb = useWorkbench()
  const [route, setRoute] = useState(() => history.state?.workbench || { tab: 'overview', params: {} })
  const [toast, setToast] = useState(null)
  const toastTimer = useRef(null)

  const notify = useCallback((text, tone, action = null) => {
    clearTimeout(toastTimer.current)
    setToast({ text, tone, action })
    toastTimer.current = setTimeout(() => setToast(null), tone === 'error' ? 6000 : action ? 8500 : 2600)
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const act = useCallback(async (op, args, options = {}) => {
    const outcome = await runOp(op, args)
    if (options.quiet) return outcome
    if (!outcome.ok) notify(outcome.error, 'error')
    else if (outcome.result?.needsConfirmation) {
      notify('提取草稿已保存，核对后再应用')
      onNeedsConfirmation?.(outcome.result.previewId)
    } else if (outcome.result?.conflicts?.length) {
      notify(`已按指定时间安排，与「${outcome.result.conflicts.map(item => item.title).join('、')}」有时间冲突`)
    } else if (outcome.result?.duplicate) {
      notify('内容相同，已沿用已有记录')
    } else if (options.success) {
      const message = typeof options.success === 'function' ? options.success(outcome.result) : options.success
      notify(message, undefined, op !== 'undoChange' && outcome.result?.changeId ? { changeId: outcome.result.changeId, summary: message } : null)
    }
    return outcome
  }, [notify, onNeedsConfirmation])

  useEffect(() => {
    if (!onCaseChat) return
    const pop = () => setRoute(history.state?.workbench || { tab: 'overview', params: {} })
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [onCaseChat])
  const nav = useMemo(() => ({ go(tab, params = {}) {
    const next = { tab, params }
    if (onCaseChat) history.pushState({ ...history.state, workbench: next }, '')
    setRoute(next)
  } }), [onCaseChat])
  const context = useMemo(
    () => (wb.state ? { state: wb.state, today: todayDay(), nav, act, notify, route, onCaseChat, pickDirectory, ensureCaseWorkspace, onIntakeChat } : null),
    [wb.state, nav, act, notify, route, onCaseChat, pickDirectory, ensureCaseWorkspace, onIntakeChat],
  )
  return { wb, route, context, toast }
}

/** The main-area page registered in the Harness `main` slot. */
export function MainPage({ onCaseChat, pickDirectory, ensureCaseWorkspace, onIntakeChat }) {
  const scheme = useScheme()
  const [themeMode, setThemeMode] = useThemeMode()
  const previewMode = isPreviewMode()
  const bodyRef = useRef(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const openDrawer = useCallback(() => setDrawerOpen(true), [])
  const { wb, route, context, toast } = useWorkbenchController({ onNeedsConfirmation: openDrawer, onCaseChat, pickDirectory, ensureCaseWorkspace, onIntakeChat })
  // Auto-intake: when new unassigned materials appear and the user has not
  // turned it off, start the识别 conversation instead of waiting for a click.
  const unfiledCount = wb.state ? wb.state.documents.filter(doc => !doc.caseId).length : 0
  const pendingIntake = wb.state ? wb.state.cases.filter(item => item.intakeState === 'pending').length : 0
  const needsIntake = unfiledCount + pendingIntake
  const autoIntakeRef = useRef({ count: null, last: 0 })
  useEffect(() => {
    if (!wb.state || !onIntakeChat) return undefined
    const previous = autoIntakeRef.current.count
    autoIntakeRef.current.count = needsIntake
    if (previous === null || needsIntake <= previous) return undefined
    if (wb.state.settings?.autoIntake === false) return undefined
    const now = Date.now()
    if (now - autoIntakeRef.current.last < 60_000) return undefined
    autoIntakeRef.current.last = now
    const timer = setTimeout(() => { Promise.resolve(onIntakeChat()).catch(() => {}) }, 1500)
    return () => clearTimeout(timer)
  }, [needsIntake, onIntakeChat, wb.state?.settings?.autoIntake])
  useEffect(() => { bodyRef.current?.scrollTo(0, 0) }, [route.tab])

  useEffect(() => {
    if (!drawerOpen) return undefined
    const onKey = event => {
      if (event.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen])

  const parts = dayParts(todayDay())
  const pending = wb.state ? wb.state.previews.filter(item => item.status === 'pending' && item.kind === 'documentExtraction').length : 0
  const Page = PAGES[route.tab]

  return (
    <div className="cwb cwb-page" data-scheme={scheme} style={{ position: 'relative' }}>
      <style>{css}</style>
      <header className="cwb-topbar">
        <div className="cwb-brand">
          <span className="cwb-seal" aria-hidden="true">项</span>
          <span className="cwb-wordmark">项目工作台</span>
        </div>
        <nav className="cwb-tabs" role="tablist" aria-label="工作台页面">
          {TABS.map(tab => (
            <button key={tab.id} type="button" role="tab" className="cwb-tab" aria-selected={route.tab === tab.id}
              onClick={() => context?.nav.go(tab.id)}>
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="cwb-topbar-right">
          {previewMode && <><span className="cwb-preview-badge">匿名预览</span><button type="button" className="cwb-preview-reset" onClick={() => resetPreviewData()}>重置演示</button></>}
          <div className="cwb-appearance-control" role="group" aria-label="界面外观">
            <button type="button" aria-pressed={themeMode === 'light'} onClick={() => setThemeMode('light')}>浅色</button>
            <button type="button" aria-pressed={themeMode === 'dark'} onClick={() => setThemeMode('dark')}>深色</button>
          </div>
          {pending > 0 && <button type="button" className="cwb-btn cwb-btn--accent" onClick={() => setDrawerOpen(open => !open)} aria-expanded={drawerOpen}>待核对 {pending}</button>}
          <span className="cwb-today"><b>{parts.month}.{String(parts.date).padStart(2, '0')}</b>{parts.weekday}</span>
        </div>
      </header>

      <div className="cwb-main">
        {context && <nav className="cwb-app-rail" aria-label="工作台页面导航">
          {TABS.map(tab => <button key={tab.id} type="button" aria-label={tab.label} aria-current={route.tab === tab.id ? 'page' : undefined} title={tab.label}
            onClick={() => context.nav.go(tab.id)}><NavGlyph id={tab.id} /><span>{tab.label}</span></button>)}
        </nav>}
        {context ? (
          <WorkbenchContext.Provider value={context}>
            <div className="cwb-body" ref={bodyRef}>
              {wb.error && <div className="cwb-content" style={{ paddingBottom: 0 }}><div className="cwb-banner" role="alert">无法连接工作台服务：{wb.error}</div></div>}
              {wb.state?.storageError && <div className="cwb-content" style={{ paddingBottom: 0 }}><div className="cwb-banner" role="alert">{wb.state.storageError} <button type="button" className="cwb-btn cwb-btn--small" onClick={() => context.nav.go('settings')}>前往恢复备份</button></div></div>}
              {Page ? <Page pickDirectory={pickDirectory} /> : <Placeholder label={TABS.find(tab => tab.id === route.tab)?.label} />}
            </div>
            {drawerOpen && (
              <aside className="cwb-drawer" aria-label="待确认事项">
                <header className="cwb-drawer-head">
                  <h2>待确认</h2>
                  <span className="cwb-section-note">文书提取草稿由你核对</span>
                  <span className="cwb-spacer" />
                  <button type="button" className="cwb-btn cwb-btn--ghost cwb-btn--small" onClick={() => setDrawerOpen(false)} aria-label="关闭待确认面板">关闭</button>
                </header>
                <div className="cwb-drawer-body"><PendingList /></div>
              </aside>
            )}
          </WorkbenchContext.Provider>
        ) : wb.error
          ? <div className="cwb-content"><div className="cwb-banner" role="alert">无法连接工作台服务：{wb.error}</div></div>
          : <div className="cwb-loading">正在读取工作台数据…</div>}
      </div>

      {toast && <div className="cwb-toast" data-tone={toast.tone} role="status"><span>{toast.text}</span>{toast.action && <button type="button" onClick={async () => {
        const undone = await runOp('undoChange', { changeId: toast.action.changeId })
        if (undone.ok) notify(`已撤回：${toast.action.summary}`, undone.result?.cleanupWarning ? 'error' : undefined)
        else notify(undone.error, 'error')
      }}>撤回这条</button>}</div>}
    </div>
  )
}

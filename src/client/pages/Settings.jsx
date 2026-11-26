import { useEffect, useRef, useState } from 'react'
import { exportBackup, isPreviewMode, restoreBackup } from '../api.js'
import { useWb } from '../ui.jsx'

const PANES = [
  { id: 'general', label: '通用', description: '文件归档位置与工作台基础行为' },
  { id: 'notifications', label: '提醒与汇总', description: 'macOS 本机提醒和每日进度草稿' },
  { id: 'data', label: '数据与备份', description: '导出或恢复本机工作台数据' },
  { id: 'connections', label: '连接状态', description: '查看外部服务是否已接入' },
]

const PANE_KEY = 'case-workbench.settings-pane'
const TIME_DEFAULTS = { reminderTime: '10:00', dailySummaryTime: '18:00' }

function readPane() {
  try {
    const pane = localStorage.getItem(PANE_KEY)
    return PANES.some(item => item.id === pane) ? pane : 'general'
  } catch { return 'general' }
}

function SettingsIcon({ id }) {
  const paths = {
    general: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.3 2" /></>,
    notifications: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    data: <><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z" /><path d="m4.5 7.8 7.5 4.3 7.5-4.3M12 12v8.5" /></>,
    connections: <><path d="M9.5 14.5 14 10" /><path d="M7 16.5 5.5 18a4 4 0 0 1-5.5-5.8l4-4a4 4 0 0 1 5.7 0M17 7.5l1.5-1.5a4 4 0 0 1 5.5 5.8l-4 4a4 4 0 0 1-5.7 0" transform="translate(0 0) scale(.9) translate(1 1)" /></>,
  }
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[id]}</svg>
}

function SettingsRow({ title, description, control, children, className = '' }) {
  return <div className={`cwb-settings-row ${className}`}>
    <div className="cwb-settings-row-copy">
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {children}
    </div>
    {control && <div className="cwb-settings-row-control">{control}</div>}
  </div>
}

function isDirty(settings, saved) {
  return Object.keys({ ...saved, ...settings }).some(key => JSON.stringify(settings[key]) !== JSON.stringify(saved[key]))
}

export function Settings({ pickDirectory }) {
  const { state, act, notify } = useWb()
  const pageRef = useRef(null)
  const [settings, setSettings] = useState(state.settings)
  const [pane, setPane] = useState(readPane)
  const [busy, setBusy] = useState('')
  const [pendingBackup, setPendingBackup] = useState(null)
  const previewMode = isPreviewMode()
  const dirty = isDirty(settings, state.settings)
  const currentPane = PANES.find(item => item.id === pane) ?? PANES[0]

  useEffect(() => {
    if (!dirty) setSettings(state.settings)
  }, [state.settings])

  useEffect(() => {
    try { localStorage.setItem(PANE_KEY, pane) } catch {}
  }, [pane])

  const patch = (key, value) => setSettings(current => ({ ...current, [key]: value }))
  const selectPane = id => {
    setPane(id)
    pageRef.current?.closest('.cwb-body')?.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const save = async event => {
    event.preventDefault()
    if (!dirty || busy) return
    setBusy('save')
    const result = await act('updateSettings', { patch: settings }, { success: '设置已保存到本机' })
    if (result.ok) setSettings(result.state?.settings ?? settings)
    setBusy('')
  }

  const chooseFolder = async () => {
    try {
      const folder = await pickDirectory()
      if (folder) patch('rootPath', folder)
    } catch (error) { notify(error.message, 'error') }
  }

  const selectBackup = async event => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const backup = JSON.parse(await file.text())
      setPendingBackup({ name: file.name, backup })
    } catch (error) {
      notify(`无法读取备份：${error.message}`, 'error')
    } finally {
      event.target.value = ''
    }
  }

  const confirmRestore = async () => {
    if (!pendingBackup || busy || previewMode) return
    setBusy('restore')
    const result = await restoreBackup(pendingBackup.backup)
    if (!result.ok) notify(result.error, 'error')
    else {
      setPendingBackup(null)
      notify('备份已恢复到本机工作台')
    }
    setBusy('')
  }

  const toggleReminderDay = (day, checked) => {
    const current = settings.reminderDays || []
    patch('reminderDays', checked
      ? [...new Set([...current, day])].sort((a, b) => b - a)
      : current.filter(value => value !== day))
  }

  return <div ref={pageRef} className="cwb-content cwb-workspace-page cwb-settings-page">
    <div className="cwb-page-title cwb-settings-title">
      <div><h1>设置</h1><p>管理工作台的文件、提醒与数据。只有已接入的外部功能才会显示为可用。</p></div>
      <span className={`cwb-settings-save-state${dirty ? ' is-dirty' : ''}`} aria-live="polite">
        <i aria-hidden="true">{dirty ? '•' : '✓'}</i>{dirty ? '有未保存更改' : '设置已保存'}
      </span>
    </div>

    <div className="cwb-settings-layout">
      <nav className="cwb-settings-nav" aria-label="设置类别">
        <div className="cwb-settings-nav-heading">工作台</div>
        {PANES.map(item => <button
          key={item.id}
          type="button"
          className="cwb-settings-nav-item"
          aria-current={pane === item.id ? 'page' : undefined}
          onClick={() => selectPane(item.id)}
        >
          <span className="cwb-settings-nav-icon"><SettingsIcon id={item.id} /></span>
          <span>{item.label}</span>
        </button>)}
      </nav>

      <form onSubmit={save} className="cwb-settings-panel">
        <section className="cwb-settings-pane" aria-labelledby="cwb-settings-pane-title">
          <header className="cwb-settings-pane-head">
            <span className="cwb-settings-eyebrow">工作台设置</span>
            <h2 id="cwb-settings-pane-title">{currentPane.label}</h2>
            <p>{currentPane.description}</p>
          </header>

          {pane === 'general' && <div className="cwb-settings-group" aria-label="文件归档位置">
            <div className="cwb-settings-group-title">文件归档位置</div>
            <SettingsRow
              title="案卷根目录"
              description="只在需要读取本地案卷时设置。工作台会用它匹配案件文件夹，并在归档结果中显示具体位置。"
              control={<button type="button" className="cwb-btn" onClick={chooseFolder}>{settings.rootPath ? '更改…' : '选择文件夹…'}</button>}
            >
              <div className={`cwb-settings-path${settings.rootPath ? '' : ' is-empty'}`} title={settings.rootPath || '尚未选择文件夹'}>
                <span className="cwb-settings-path-icon" aria-hidden="true">⌁</span>
                <span>{settings.rootPath || '尚未选择文件夹'}</span>
              </div>
            </SettingsRow>
            <div className="cwb-settings-hint"><span aria-hidden="true">ⓘ</span> 案卷目录仅用于读取和归档；选择后点击“保存更改”才会写入工作台设置。</div>
          </div>}

          {pane === 'notifications' && <div className="cwb-settings-group" aria-label="提醒与汇总">
            <div className="cwb-settings-group-title">提醒</div>
            <SettingsRow
              title="macOS 本机提醒"
              description={previewMode
                ? '功能已写入 macOS Host；浏览器预览只保存开关，不会发出系统通知。请在 macOS 的正式工作台中验证。'
                : '开启并保存后，macOS Host 运行期间会检查已确认的开庭、客户缴费截止前三天和保全到期前 45 天，并通过通知中心提醒。'}
              control={<label className="cwb-settings-switch" aria-label="启用 macOS 本机提醒">
                <input type="checkbox" checked={Boolean(settings.desktopReminders)} onChange={event => patch('desktopReminders', event.target.checked)} />
                <span aria-hidden="true" />
              </label>}
            />
            <SettingsRow title="庭审提前提醒" description="选择在开庭日期前收到提醒。">
              <div className="cwb-settings-checks">
                {[5, 1].map(day => <label key={day}><input type="checkbox" checked={(settings.reminderDays || []).includes(day)} onChange={event => toggleReminderDay(day, event.target.checked)} />提前 {day} 天</label>)}
              </div>
            </SettingsRow>
            <SettingsRow title="提醒时间" description="当天提醒的发送时间。" control={<input className="cwb-settings-time" type="time" value={settings.reminderTime || TIME_DEFAULTS.reminderTime} onChange={event => patch('reminderTime', event.target.value)} aria-label="本机提醒时间" />} />

            <div className="cwb-settings-group-title cwb-settings-group-title--spaced">每日汇总</div>
            <SettingsRow title="汇总草稿生成时间" description="每天到这个时间，按当天已记录的案件进展生成一份草稿。" control={<input className="cwb-settings-time" type="time" value={settings.dailySummaryTime || TIME_DEFAULTS.dailySummaryTime} onChange={event => patch('dailySummaryTime', event.target.value)} aria-label="每日进度汇总时间" />} />
            <div className="cwb-settings-hint"><span aria-hidden="true">ⓘ</span> 草稿生成后，点页面右上角「待核对」打开；也可进入「材料」页查看「待确认预览」。飞书尚未接入，确认只会标记为已核对并留在本机，不会发送。</div>
          </div>}

          {pane === 'data' && <div className="cwb-settings-group" aria-label="数据与备份">
            <div className="cwb-settings-group-title">本机数据</div>
            <SettingsRow title="数据保存位置" description={previewMode ? '浏览器预览的数据仅保存在当前演示状态中。' : '案件、任务、进展、日历节点和待核对草稿保存在 Host 的本机状态文件中。'}>
              <span className="cwb-settings-status"><i aria-hidden="true" />{previewMode ? '浏览器预览' : '本机保存'}</span>
            </SettingsRow>

            <div className="cwb-settings-group-title cwb-settings-group-title--spaced">备份与恢复</div>
            <SettingsRow
              title="导出备份"
              description="将当前工作台数据导出为 JSON 文件，建议定期保存到安全位置。"
              control={<button type="button" className="cwb-btn" disabled={previewMode || Boolean(busy)} onClick={async () => {
                setBusy('export')
                try { await exportBackup(); notify('备份文件已导出') }
                catch (error) { notify(error.message, 'error') }
                finally { setBusy('') }
              }}>{busy === 'export' ? '正在导出…' : '导出备份…'}</button>}
            />
            <SettingsRow
              title="恢复备份"
              description="恢复会替换当前工作台全部数据。选择文件后，还需要再次确认才会执行。"
              control={<label className={`cwb-btn cwb-settings-file-button${previewMode || busy || dirty ? ' is-disabled' : ''}`}>
                选择备份文件…
                <input type="file" accept="application/json,.json" hidden disabled={previewMode || Boolean(busy) || dirty} onChange={selectBackup} />
              </label>}
            />
            {previewMode && <div className="cwb-settings-hint"><span aria-hidden="true">ⓘ</span> 备份与恢复仅在正式 Harness 工作台中可用。</div>}
            {dirty && <div className="cwb-settings-hint"><span aria-hidden="true">ⓘ</span> 请先保存或放弃设置更改，再恢复备份。</div>}
            {pendingBackup && <div className="cwb-settings-restore-confirm" role="alert">
              <div><strong>确认恢复「{pendingBackup.name}」？</strong><p>这会替换当前工作台数据，恢复操作会立即生效。</p></div>
              <div className="cwb-settings-confirm-actions">
                <button type="button" className="cwb-btn" disabled={Boolean(busy)} onClick={() => setPendingBackup(null)}>取消</button>
                <button type="button" className="cwb-btn cwb-btn--danger" disabled={Boolean(busy) || previewMode} onClick={confirmRestore}>{busy === 'restore' ? '正在恢复…' : '确认恢复'}</button>
              </div>
            </div>}
          </div>}

          {pane === 'connections' && <div className="cwb-settings-group" aria-label="外部服务连接状态">
            <div className="cwb-settings-group-title">连接状态</div>
            <SettingsRow
              title="飞书汇总发送"
              description="当前没有飞书连接。每日汇总会先作为本机草稿供你查看、编辑和核对；这里的确认不会发送消息。"
              control={<span className="cwb-settings-status is-muted">尚未连接</span>}
            />
            <SettingsRow title="AI 模型" description="模型由当前 Harness 会话选择和管理；工作台没有单独的模型设置，也不会覆盖当前会话的选择。" control={<span className="cwb-settings-status">由 Harness 管理</span>} />
            <div className="cwb-settings-hint"><span aria-hidden="true">ⓘ</span> 飞书接入完成后，才会提供接收目标和发送状态配置。</div>
          </div>}
        </section>

        <footer className="cwb-settings-footer">
          <span className="cwb-settings-footer-note" aria-live="polite">
            {dirty ? '保存后应用这些设置' : state.lastSavedAt ? `最近保存 ${state.lastSavedAt.replace('T', ' ')}` : previewMode ? '更改保存在当前浏览器预览中' : '当前没有待保存的更改'}
          </span>
          <div className="cwb-settings-footer-actions">
            {dirty && <button type="button" className="cwb-btn cwb-btn--quiet" disabled={Boolean(busy)} onClick={() => setSettings(state.settings)}>放弃更改</button>}
            <button type="submit" className="cwb-btn cwb-btn--primary" disabled={!dirty || Boolean(busy)}>{busy === 'save' ? '正在保存…' : '保存更改'}</button>
          </div>
        </footer>
      </form>
    </div>
  </div>
}

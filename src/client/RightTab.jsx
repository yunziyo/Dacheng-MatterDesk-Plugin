/**
 * The workbench tab in the right sidebar, shown beside a conversation.
 * It holds what the user needs while talking to the agent: confirmations the
 * agent has asked for, and today's list.
 */
import { keyDates, todayTasks } from '../../shared/derive.js'
import { useWorkbenchController } from './App.jsx'
import { PendingList } from './previews.jsx'
import css from './styles.css'
import { DocketRow, Section, TaskRow, WorkbenchContext, useScheme } from './ui.jsx'

function TabContent() {
  return (
    <WorkbenchContext.Consumer>
      {({ state, today }) => {
        const pending = state.previews.filter(item => item.status === 'pending' && ['documentExtraction', 'dailyFeishu'].includes(item.kind)).length
        const todayList = todayTasks(state, today)
        const soon = keyDates(state, today).filter(row => row.daysLeft >= 0 && row.daysLeft <= 7)
        return (
          <div className="cwb-stack" style={{ padding: 12 }}>
            <header className="cwb-side-intro">
              <span>CASE WORKBENCH · QUICK VIEW</span>
              <h1>对话时的案件速览</h1>
              <p>完整仪表盘在左侧「案件工作台」。这里集中查看待确认改动和今天要办的事。</p>
              <div><b>{todayList.length}<small>今日待办</small></b><b>{soon.length}<small>7 天内关键日期</small></b><b>{pending}<small>待确认</small></b></div>
            </header>
            <Section title="待确认" count={pending} note="仅文书提取与每日汇总需要你核对">
              <PendingList emptyText="没有待核对事项。文书提取草稿和每日进度汇总会出现在这里。" />
            </Section>
            <Section title="今日待办" count={todayList.length}>
              {todayList.length === 0
                ? <div className="cwb-empty">今天没有必须处理的事。</div>
                : <ul className="cwb-tasklist">{todayList.map(({ task, reasons }) => <TaskRow key={task.id} task={task} reasons={reasons} />)}</ul>}
            </Section>
            <Section title="7 天内关键日期" count={soon.length}>
              {soon.length === 0
                ? <div className="cwb-empty">7 天内没有关键日期。</div>
                : <ul className="cwb-docket">{soon.map(row => <DocketRow key={row.id} row={row} />)}</ul>}
            </Section>
          </div>
        )
      }}
    </WorkbenchContext.Consumer>
  )
}

/** Body of the right-sidebar tab registered under `sidebar.right.pane.tab`. */
export function RightTab() {
  const scheme = useScheme()
  const { wb, context, toast } = useWorkbenchController()
  return (
    <div className="cwb" data-scheme={scheme} style={{ height: '100%', overflow: 'auto', position: 'relative' }}>
      <style>{css}</style>
      {context
        ? <WorkbenchContext.Provider value={context}><TabContent /></WorkbenchContext.Provider>
        : <div className="cwb-loading" style={{ padding: 24 }}>{wb.error ? `无法连接工作台服务：${wb.error}` : '正在读取工作台数据…'}</div>}
      {toast && <div className="cwb-toast" data-tone={toast.tone} role="status">{toast.text}</div>}
    </div>
  )
}

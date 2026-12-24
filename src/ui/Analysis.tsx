import { useMemo, useState } from 'react'
import { BarChart3, CalendarDays, Clock3, FileText, Layers3 } from 'lucide-react'
import { daySchema, categoryLabel, type Job, type Project, type WorkRecord } from '../core/model'
import { closedPeriod, estimateRows, summarize, timeline } from '../core/stats'
import { addDays, dayAt, formatTime, monday, monthStart, startOfDay } from '../core/time'
import { Empty, GoogleLink, estimateText, Notice } from './common'

export function Jobs({ jobs, regenerate }: { jobs: Job[]; regenerate?: (task: 'weekly' | 'monthly', period: string) => void }) {
  const statuses = { queued: '処理待ち', running: '処理中', done: '完了', failed: '失敗' }
  return !jobs.length ? <Empty title="処理の履歴はまだありません"/> : <div className="jobs">
    {[...jobs].sort((a, b) => b.at - a.at).slice(0, 25).map(j => <div className="job" key={j.id}>
      <div><strong>{j.task === 'weekly' ? '週次レポート' : j.task === 'monthly' ? '月次レポート' : 'バックアップ'}</strong>
        <small>{j.period} · {statuses[j.status]}{j.message && ' · ' + j.message}</small></div>
      <GoogleLink url={j.url}>開く</GoogleLink>
      {regenerate && (j.task === 'weekly' || j.task === 'monthly') && (j.status === 'done' || j.status === 'failed') &&
        <button className="secondary" onClick={() => { if (j.task === 'weekly' || j.task === 'monthly') regenerate(j.task, j.period) }}>再生成</button>}
    </div>)}</div>
}
type Bar = { id: string; label: string; seconds: number }
function Bars({ rows, total }: { rows: Bar[]; total?: number }) {
  if (!rows.length) return <Empty title="対象期間に記録がありません"/>
  const max = total || Math.max(1, ...rows.map(row => row.seconds))
  return <div className="bars">{rows.map(row => <div className="bar-row" key={row.id}>
    <div><span>{row.label}</span><strong>{formatTime(row.seconds)}{total ? ' · ' + Math.round(100 * row.seconds / total) + '%' : ''}</strong></div>
    <progress value={row.seconds} max={max} aria-label={row.label + ' ' + formatTime(row.seconds)} className={row.id === 'digital' ? 'digital' : 'craft'}/>
  </div>)}</div>
}
function EstimateComparison({ label, estimate, actual, complete, remaining, tentative }: {
  label: string; estimate: Project['estimate']; actual: number; complete: boolean; remaining?: Project['estimate']; tentative?: boolean
}) {
  const max = Math.max(1, estimate?.max ?? 0, actual)
  const diff = !estimate ? '' : estimate.min === estimate.max ? difference(actual - estimate.max) :
    difference(actual - estimate.max) + ' 〜 ' + difference(actual - estimate.min)
  const rate = !estimate?.min ? '—' : estimate.min === estimate.max ?
    Math.round(100 * actual / estimate.max) + '%' :
    Math.round(100 * actual / estimate.max) + '〜' + Math.round(100 * actual / estimate.min) + '%'
  return <tr><td>{label}<small>{complete ? '完了' : '途中経過'}</small></td>
    <td>{remaining && '初回 '}{estimateText(estimate)}{!remaining && tentative && '（仮）'}
      {estimate && <progress max={max} value={estimate.max} aria-label={label + ' 見積もり上限'} className="craft"/>}
      {remaining && <small>残り {estimateText(remaining)}{tentative && '（仮）'}</small>}</td>
    <td>{formatTime(actual)}<progress max={max} value={actual} aria-label={label + ' 実績'} className="digital"/></td>
    <td>{diff || '—'}</td><td>{rate}</td></tr>
}
const difference = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '') + formatTime(Math.abs(n))

export function Analysis({ records, visibleRecords, catalog, jobs, queue }: {
  records: WorkRecord[]; visibleRecords: WorkRecord[]; catalog: Project[]; jobs: Job[];
  queue: (task: 'weekly' | 'monthly', period: string, regenerate: boolean) => void
}) {
  const today = dayAt()
  const [from, setFrom] = useState(monday(today))
  const [through, setThrough] = useState(today)
  const [unit, setUnit] = useState<'day' | 'week' | 'month' | 'year'>('day')
  const [task, setTask] = useState<'weekly' | 'monthly'>('weekly')
  const [report, setReport] = useState(closedPeriod('weekly').from)
  const valid = daySchema.safeParse(from).success && daySchema.safeParse(through).success && from <= through &&
    startOfDay(through) - startOfDay(from) <= 3653 * 86_400_000
  const period = useMemo(() => valid ? { from, through } : null, [valid, from, through])
  const metrics = useMemo(() => period ? summarize(records, period) : summarize([]), [records, period])
  const details = useMemo(() => period && visibleRecords.length !== records.length
    ? summarize(visibleRecords, period) : metrics, [visibleRecords, records.length, metrics, period])
  const points = useMemo(() => period ? timeline(records, period, unit) : [], [records, period, unit])
  const [completion, setCompletion] = useState('both')
  const estimates = useMemo(() => estimateRows(catalog.filter(p =>
    (p.state === 'active' || p.state === 'completed') && (completion === 'both' || completion === p.state)
  ), visibleRecords), [catalog, visibleRecords, completion])
  const reportDate = daySchema.safeParse(report).success ? (task === 'weekly' ? monday(report) : monthStart(report)) : ''
  const shortRange = (preset: 'week' | 'month' | 'year') => {
    setThrough(today)
    setFrom(preset === 'week' ? monday(today) : preset === 'month' ? monthStart(today) : today.slice(0, 4) + '-01-01')
    setUnit(preset === 'week' ? 'day' : preset === 'month' ? 'week' : 'month')
  }
  return <>
    <div className="page-head"><div><h1>制作時間の分析</h1><p>記録した制作時間と、見積もりとの差を確認します。</p></div></div>
    <section className="panel filters">
      <label>開始日<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label>終了日<input type="date" value={through} onChange={e => setThrough(e.target.value)}/></label>
      <label>集計単位<select value={unit} onChange={e => setUnit(e.target.value as typeof unit)}>
        <option value="day">日別</option><option value="week">週別</option><option value="month">月別</option><option value="year">年別</option></select></label>
      <div className="row presets"><button className="secondary" onClick={() => shortRange('week')}>今週</button><button className="secondary" onClick={() => shortRange('month')}>今月</button><button className="secondary" onClick={() => shortRange('year')}>今年</button></div>
    </section>
    {!valid && <Notice error>開始日から終了日までを10年以内で指定してください。</Notice>}
    {valid && <>
      <div className="stats-grid">
        <article className="panel metric"><Clock3 size={19}/><span>制作時間の合算</span><strong>{formatTime(metrics.total)}</strong></article>
        <article className="panel metric"><Layers3 size={19}/><span>作業回数</span><strong>{metrics.count}<small> 回</small></strong></article>
        <article className="panel metric"><CalendarDays size={19}/><span>平均作業時間</span><strong>{formatTime(Math.round(metrics.average))}</strong></article>
      </div>
      <div className="chart-grid">
        <section className="panel chart"><h2><BarChart3 size={19}/>制作時間の推移</h2><p>日本時間 · {points.length} 区間</p><Bars rows={points}/></section>
        <section className="panel chart"><h2>制作区分別の割合</h2><Bars rows={Object.keys(categoryLabel).map(id => ({
          id, label: categoryLabel[id as keyof typeof categoryLabel], seconds: metrics.categories.find(c => c.id === id)?.seconds ?? 0,
        }))} total={metrics.total}/></section>
      </div>
      <div className="chart-grid">
        {[{ heading: '案件別の実績', rows: details.projects }, { heading: '工程別の実績', rows: details.stages }].map(({ heading, rows }) =>
          <section className="panel chart" key={heading}><h2>{heading}</h2>
            {!rows.length ? <Empty title="対象期間に記録がありません"/> : <table><thead><tr><th>内訳</th><th>時間</th><th>回数</th></tr></thead><tbody>
              {rows.map(row => <tr key={row.id}><td>{row.label}</td><td>{formatTime(row.seconds)}</td><td>{row.count}</td></tr>)}</tbody></table>}
          </section>)}
      </div>
    </>}
    <section className="panel chart" aria-labelledby="estimate-title">
      <div className="section-head wrap">
        <h2 id="estimate-title">見積もりと累計実績 <span className="count">{estimates.length}件</span></h2>
        <label className="compact-label">受注案件
          <select value={completion} onChange={e => setCompletion(e.target.value)}>
            <option value="both">両方</option><option value="active">未完了</option><option value="completed">完了済み</option>
          </select>
        </label>
      </div>
      <p>受注済みの案件を全期間で集計します。幅のある見積もりは上限と比較して棒を表示します。</p>
      {!estimates.length ? <Empty title="条件に合う受注案件がありません"/> : <div className="table-overflow"><table><thead><tr>
        <th>案件・工程</th><th>見積もり</th><th>実績</th><th>差</th><th>消化率</th></tr></thead>
        <tbody>{estimates.flatMap(({ project: p, actual, stages }) => [
          <EstimateComparison key={p.id} label={p.name} estimate={p.estimate} remaining={p.remainingEstimate}
            tentative={p.tentative} actual={actual} complete={p.state === 'completed'}/>,
          ...stages.map(s => <EstimateComparison key={p.id + ':' + s.stage.id} label={'↳ ' + s.stage.name} estimate={s.stage.estimate}
            actual={s.actual} complete={p.state === 'completed'}/>),
        ])}</tbody></table></div>}</section>
    <section className="panel chart"><h2><FileText size={19}/>分析レポート</h2><p>同期済み・確定済みの記録から Google ドキュメントを生成します。</p>
      <form className="filters flat" onSubmit={e => { e.preventDefault(); queue(task, reportDate, false) }}>
        <label>種類<select value={task} onChange={e => {
          const value = e.target.value as typeof task
          setTask(value); setReport(closedPeriod(value).from)
        }}><option value="weekly">週次</option><option value="monthly">月次</option></select></label>
        <label>対象期間に含まれる日<input type="date" value={report} max={addDays(task === 'weekly' ? monday(today) : monthStart(today), -1)}
          onChange={e => setReport(e.target.value)} required/></label>
        <button className="primary" disabled={!reportDate}>生成を依頼</button>
      </form>
      <Jobs jobs={jobs.filter(job => job.task === 'weekly' || job.task === 'monthly')} regenerate={(kind, date) => queue(kind, date, true)}/>
    </section>
  </>
}

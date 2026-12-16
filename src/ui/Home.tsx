import { useState } from 'react'
import { ArrowRight, Check, ChevronRight, Clock3, ClockArrowDown, Layers3, Monitor, Pause, Play, Scissors, Square, TimerReset } from 'lucide-react'
import { categories, categoryLabel, subjectOf, type Category, type Project, type Timer, type WorkRecord } from '../core/model'
import { activeSegments, timerSeconds, type TimerCommand } from '../core/timer'
import { dayAt, formatTime, recordSeconds, sumSegments } from '../core/time'
import { Empty, CategoryMark, hrefFor } from './common'

export function TimerPicker({ catalog, category, action, labelled = '計測を開始' }: {
  catalog: Project[]; category: Category; action: (project: Project, stage: Project['stages'][number]) => void; labelled?: string
}) {
  const valid = catalog.filter(p => p.category === category && p.state === 'active' && p.stages.some(s => !s.archived))
  const [id, setId] = useState('')
  const [stageId, setStage] = useState('')
  const project = valid.find(p => p.id === id)
  const stages = project?.stages.filter(item => !item.archived) ?? []
  const stage = stages.find(s => s.id === stageId) ?? stages[0]
  if (!valid.length) return <p className="muted">計測できる案件がありません。<a className="text-link" href={hrefFor('projects')}>案件一覧 <ChevronRight size={14}/></a></p>
  return <div className="timer-picker">
    <label>案件<select aria-label={categoryLabel[category] + 'の案件'} value={project?.id ?? ''} onChange={e => { setId(e.target.value); setStage('') }}>
      <option value="">案件を選択</option>{valid.map(p => <option key={p.id} value={p.id}>{p.number} · {p.name}</option>)}</select></label>
    {project && <label>工程<select aria-label={categoryLabel[category] + 'の工程'} value={stage?.id ?? ''} onChange={e => setStage(e.target.value)}>
      {stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
    <button className="primary" disabled={!project || !stage} onClick={() => { if (project && stage) action(project, stage) }}><Play size={16}/>{labelled}</button>
  </div>
}
function TimerCard({ category, catalog, timers, records, now, clock, run, checkEnd }: {
  category: Category; catalog: Project[]; timers: Timer[]; records: WorkRecord[]; now: number;
  clock: 'clock' | 'units'; run: (command: TimerCommand) => void; checkEnd: (timer: Timer) => void
}) {
  const [choose, setChoose] = useState(false)
  const active = timers.find(timer => timer.startOfSegment !== null)
  const paused = timers.filter(timer => timer.startOfSegment === null)
  const Icon = category === 'craft' ? Scissors : Monitor
  const project = catalog.find(p => p.id === active?.subject.projectId)
  const stages = project?.state === 'active' ? project.stages.filter(stage => !stage.archived && stage.id !== active?.subject.stageId) : []
  const showPicker = !active || choose
  return <section className={'panel timer-card ' + category} aria-label={categoryLabel[category]}>
    <div className="timer-head"><div className="timer-label"><span className="category-icon"><Icon size={22}/></span><h3>{categoryLabel[category]}</h3></div>
      <span className={'badge ' + (active ? 'running' : '')}><i/>{active ? '計測中' : paused.length ? '一時停止中' : '待機中'}</span></div>
    <div className="timer-time" aria-label="計測時間">{formatTime(active ? timerSeconds(active, now) : 0, clock)}</div>
    {active && <div className="timer-project">
      <strong>{project?.name ?? active.subject.project}</strong><span>{active.subject.stage}</span>
      <small>案件累計 {formatTime(records.filter(r => r.subject.projectId === active.subject.projectId).reduce((s, r) => s + r.seconds, 0) + timerSeconds(active, now))}</small>
    </div>}
    {active && <div className="row timer-actions">
      <button className="secondary" onClick={() => run({ kind: 'pause', id: active.id })}><Pause size={17}/>一時停止</button>
      <button className="primary" onClick={() => run({ kind: 'finish', id: active.id })}><Square size={15}/>終了・保存</button>
    </div>}
    {active && <div className="row timer-switch">
      <button className="quiet" onClick={() => checkEnd(active)}><ClockArrowDown size={16}/>終了時刻を指定</button>
      {project && stages.length > 0 && <label className="compact-label"><Layers3 size={15}/><select aria-label="工程を切り替える" value="" onChange={e => {
        const stage = stages.find(x => x.id === e.target.value)
        if (stage) run({ kind: 'switch', id: active.id, subject: subjectOf(project, stage) })
      }}><option value="">工程を切り替える</option>{stages.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
      <button className="quiet" onClick={() => setChoose(!choose)}>{choose ? '閉じる' : '案件を切り替える'}<ChevronRight size={15}/></button>
    </div>}
    {showPicker && <TimerPicker catalog={catalog} category={category} action={(p, s) => {
      run({ kind: 'start', subject: subjectOf(p, s) }); setChoose(false)
    }}/>}
    {paused.length > 0 && <div className="paused"><h4>一時停止中 <span>{paused.length}</span></h4>
      {paused.map(timer => <div className="paused-item" key={timer.id}><div><strong>{timer.subject.project}</strong><small>{timer.subject.stage} · {formatTime(timerSeconds(timer, now))}</small></div>
        <button className="icon-button" aria-label={timer.subject.project + 'を再開'} title="再開" onClick={() => run({ kind: 'resume', id: timer.id })}><Play size={16}/></button>
        <button className="icon-button" aria-label={timer.subject.project + 'の終了時刻を指定'} title="終了時刻を指定" onClick={() => checkEnd(timer)}><ClockArrowDown size={17}/></button>
        <button className="icon-button" aria-label={timer.subject.project + 'を保存'} title="終了・保存" onClick={() => run({ kind: 'finish', id: timer.id })}><Check size={17}/></button>
      </div>)}</div>}
  </section>
}
export function Home({ catalog, timers, records, visibleRecords, now, clock, run, checkEnd, pending }: {
  catalog: Project[]; timers: Timer[]; records: WorkRecord[]; visibleRecords: WorkRecord[]; now: number;
  clock: 'clock' | 'units'; run: (command: TimerCommand) => void; checkEnd: (timer: Timer) => void; pending: number
}) {
  const today = dayAt(now)
  const date = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'long' }).format(now)
  const todayTotals = categories.map(category => {
    const committed = records.filter(r => r.subject.category === category).reduce((n, r) => n + recordSeconds(r, today, today), 0)
    const living = timers.filter(t => t.subject.category === category).reduce((n, t) => {
      const midnight = Date.parse(today + 'T00:00:00+09:00')
      return n + sumSegments(activeSegments(t, now).flatMap(([a, b]) => b > midnight ? [[Math.max(a, midnight), b]] : []))
    }, 0)
    return committed + living
  })
  const total = todayTotals[0] + todayTotals[1]
  const latest = [...visibleRecords].sort((a, b) => b.day.localeCompare(a.day) || b.updated - a.updated).slice(0, 5)
  return <>
    <div className="page-head"><div><p className="eyebrow">{date} <span>JST</span></p><h1>制作タイマー</h1><p>案件と工程を選んで、作業時間を記録できます。</p></div></div>
    <section className="today" aria-label="本日の制作時間">
      <div className="today-main"><div className="today-kicker"><Clock3 size={18}/>本日の制作時間</div><strong>{formatTime(total)}</strong><small>計測中を含む制作区分の合算</small></div>
      <div className="today-split">{categories.map((category, index) => <div key={category}>
        <CategoryMark value={category}/><strong>{formatTime(todayTotals[index])}</strong>
        <progress className={category} value={todayTotals[index]} max={total || 1} aria-label={categoryLabel[category] + 'の比率'}/>
      </div>)}</div>
    </section>
    <div className="section-head"><h2><TimerReset size={20}/>タイマー</h2><a href={hrefFor('projects')} className="text-link">案件一覧<ArrowRight size={16}/></a></div>
    <div className="timers-grid">{categories.map(category => <TimerCard key={category} category={category} catalog={catalog}
      timers={timers.filter(t => t.subject.category === category)} records={records} now={now} clock={clock} run={run} checkEnd={checkEnd}/>)}</div>
    <div className="section-head"><h2>最近の記録</h2><a className="text-link" href={hrefFor('history')}>作業履歴<ArrowRight size={16}/></a></div>
    <section className="panel recent" aria-label="最近の記録">
      {!latest.length ? <Empty title="表示できる作業履歴はありません"><span>タイマーを終了すると、ここに記録されます。</span></Empty> :
        latest.map(r => <div className="recent-item" key={r.id}><CategoryMark value={r.subject.category}/><div><strong>{r.subject.project}</strong><small>{r.subject.stage} · {r.day}</small></div><strong>{formatTime(r.seconds)}</strong></div>)}
    </section>
    {pending > 0 && <p className="muted">{pending} 件の変更を端末に保存しています。</p>}
  </>
}

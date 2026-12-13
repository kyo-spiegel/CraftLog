import { useMemo, useState } from 'react'
import { ArrowRight, Search } from 'lucide-react'
import { categories, categoryLabel, subjectOf, type Job, type Project, type Subject, type WorkRecord } from '../core/model'
import { estimateRows } from '../core/stats'
import { formatTime, localInput } from '../core/time'
import { CategoryMark, Empty, estimateText, GoogleLink, Notice } from './common'

export function Projects({ projects, records, start, refresh, jobs, connected, online, busy }: {
  projects: Project[]; records: WorkRecord[]; start: (subject: Subject) => void; refresh: () => void; jobs: Job[]
  connected: boolean; online: boolean; busy: boolean
}) {
  const [query, setQuery] = useState('')
  const [state, setState] = useState('')
  const [category, setCategory] = useState('')
  const [selectedStatus, setStatus] = useState('')
  const statuses = [...new Set(projects.map(p => p.status))].sort()
  const status = statuses.includes(selectedStatus) ? selectedStatus : ''
  const ordered = [...jobs].sort((a, b) => b.at - a.at)
  const pending = ordered.find(job => job.status === 'queued' || job.status === 'running')
  const last = pending ?? ordered[0]
  const partial = last?.status === 'done' && last.message?.startsWith('未取込')
  const stats = useMemo(() => estimateRows(projects, records), [projects, records])
  const rows = stats.filter(({ project: p }) => (!state || p.state === state) && (!category || p.category === category) &&
    (!status || p.status === status) && [p.name, p.number, ...p.stages.map(s => s.name)].some(value =>
      value.toLocaleLowerCase('ja').includes(query.trim().toLocaleLowerCase('ja'))))
  return <>
    <div className="page-head"><div><h1>案件一覧</h1><p>掲示板から取得した案件の工程・見積もり・実績を確認します。</p></div>
      <button className="secondary" onClick={refresh} disabled={busy}>
        {online && !connected ? 'Google に再接続して更新' : pending ? '更新状況を確認' : '案件を更新'}
      </button></div>
    {last && <Notice error={last.status === 'failed' || partial}>{
      last.status === 'done' ? '前回の手動取り込み（JST）' + localInput(last.at).replace('T', ' ') + (partial ? '　' + last.message : '') :
      last.status === 'failed' ? last.message ?? '案件の取得に失敗しました。' :
        !online ? 'オフラインです。接続が戻ったら同期してください。' :
          !connected ? 'Google に再接続して案件の更新を続けてください。' :
            last.message === '同期待ち' ? '案件の更新依頼を端末に保存しました。Google への送信待ちです。' :
              last.status === 'running' ? '掲示板を取り込み中です。' :
                '更新依頼を送信しました。掲示板の取り込みは15分ごとです。この画面を開いている間は完了を自動で確認します。'
    }</Notice>}
    <div className="filters panel">
      <label className="with-icon">検索<div><Search size={17}/><input placeholder="案件名、案件番号、工程" value={query} onChange={e => setQuery(e.target.value)}/></div></label>
      <label>作業状態<select value={state} onChange={e => setState(e.target.value)}><option value="">すべて</option>
        <option value="active">計測可能</option><option value="paused">休止・保留</option><option value="completed">完了</option></select></label>
      <label>掲示板の状態<select value={status} onChange={e => setStatus(e.target.value)}><option value="">すべて</option>{statuses.map(x => <option key={x}>{x}</option>)}</select></label>
      <label>制作区分<select value={category} onChange={e => setCategory(e.target.value)}><option value="">すべて</option>{categories.map(x => <option key={x} value={x}>{categoryLabel[x]}</option>)}</select></label>
    </div>
    <div className="section-head"><h2>案件 <span className="count">{rows.length}件</span></h2></div>
    {!rows.length && <section className="panel"><Empty title={projects.length ? '条件に合う案件がありません' : '表示できる案件がありません'}/></section>}
    <div className="stack">
      {rows.map(({ project, actual, stages }) => <article className="panel project-card" key={project.id}>
        <div className="project-top"><div><div className="row project-meta"><span>{project.number}</span><CategoryMark value={project.category}/><span className="badge">{project.status}</span></div>
          <h2>{project.name}</h2><GoogleLink url={project.brief}>制作依頼書</GoogleLink></div>
          <dl className="spec">
            <div><dt>{project.remainingEstimate ? '初回見積もり' : '見積もり'}</dt>
              <dd>{estimateText(project.estimate)}{!project.remainingEstimate && project.tentative && '（仮）'}</dd></div>
            {project.remainingEstimate && <div><dt>掲示板の残り時間</dt>
              <dd>{estimateText(project.remainingEstimate)}{project.tentative && '（仮）'}</dd></div>}
            <div><dt>実績</dt><dd>{formatTime(actual)}</dd></div>
          </dl></div>
        <details><summary>制作工程 <span>{stages.length}件</span></summary>
          <div className="stage-list">{stages.map(({ stage, actual: stageActual }) => <div className="stage-item" key={stage.id}>
            <div><strong>{stage.name}</strong><small>見積もり {estimateText(stage.estimate)} · 実績 {formatTime(stageActual)}</small></div>
            {project.state === 'active' && !stage.archived && <button className="secondary" onClick={() => start(subjectOf(project, stage))}>計測を開始<ArrowRight size={15}/></button>}
            {stage.archived && <span className="badge">終了済み工程</span>}
          </div>)}</div>
        </details>
      </article>)}
    </div>
  </>
}

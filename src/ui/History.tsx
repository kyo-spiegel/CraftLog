import { useState, type FormEvent } from 'react'
import { ClockArrowDown, PenLine, Plus, Trash2 } from 'lucide-react'
import { categories, categoryLabel, recordSchema, subjectOf, uuid, type Project, type RecordEvent, type WorkRecord } from '../core/model'
import { manualTime } from '../core/timer'
import { dayAt, formatTime, localInput, parseLocal, recordSeconds } from '../core/time'
import { overlaps } from '../core/ledger'
import { CategoryMark, Empty, Modal, Notice } from './common'
import { EndTimeDialog } from './EndTime'

export function RecordForm({ record, catalog, save, close }: {
  record?: WorkRecord; catalog: Project[]; save: (record: WorkRecord) => Promise<boolean>; close: () => void
}) {
  const [projectId, setProject] = useState(record?.subject.projectId ?? '')
  const [stageId, setStage] = useState(record?.subject.stageId ?? '')
  const [mode, setMode] = useState(record?.start != null ? 'timed' : 'duration')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const projects = record ? catalog : catalog.filter(item => item.state !== 'excluded')
  const project = projects.find(p => p.id === projectId)
  const stages = (project?.stages ?? []).filter(stage => record || !stage.archived)
  const orphanProject = record && !projects.some(p => p.id === record.subject.projectId)
  const orphanStage = record && projectId === record.subject.projectId && !stages.some(s => s.id === record.subject.stageId)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const field = (key: string) => String(form.get(key) ?? '')
    try {
      setError('')
      const stage = stages.find(s => s.id === (stageId || stages[0]?.id))
      const subject = record && projectId === record.subject.projectId && (stage?.id ?? stageId) === record.subject.stageId
        ? record.subject : project && stage ? subjectOf(project, stage) : null
      if (!subject) throw new Error('案件と工程を選んでください。')
      const start = mode === 'timed' ? parseLocal(field('start')) : null
      const end = mode === 'timed' ? parseLocal(field('end')) : null
      const pause = mode === 'timed' ? Number(field('pause')) : 0
      const unchanged = record && start === record.start && end === record.end && pause === record.pause &&
        (start !== null || field('day') === record.day && Number(field('duration')) === record.seconds)
      const timing = unchanged ? { day: record.day, start, end, pause, segments: record.segments, seconds: record.seconds } :
        manualTime(field('day'), Number(field('duration')), start, end, pause)
      const now = Date.now()
      const next = recordSchema.parse({ ...timing, subject, id: record?.id ?? uuid(), memo: field('memo'),
        version: record?.version ?? 1, method: unchanged ? record.method : 'manual', created: record?.created ?? now,
        updated: Math.max(record?.created ?? now, now), deleted: false })
      setSaving(true)
      if (await save(next)) close()
    } catch (cause) {
      setError(cause instanceof Error && cause.name !== 'ZodError' ? cause.message : '日時・実作業時間・メモの入力を確認してください。')
    } finally { setSaving(false) }
  }
  return <Modal title={record ? '作業記録を編集' : '作業時間を手動登録'} onClose={close}>
    <form className="form-stack" onSubmit={submit}>
      <div className="two-fields">
        <label>案件<select required value={projectId} onChange={e => { setProject(e.target.value); setStage('') }}>
          <option value="">案件を選択</option>{orphanProject && <option value={record.subject.projectId}>{record.subject.project}</option>}
          {projects.map(p => <option key={p.id} value={p.id}>{p.number} · {p.name}</option>)}</select></label>
        <label>工程<select required value={stageId || stages[0]?.id || ''} onChange={e => setStage(e.target.value)}>
          <option value="">工程を選択</option>{orphanStage && <option value={record.subject.stageId}>{record.subject.stage}</option>}
          {stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      </div>
      <label>入力方法<select value={mode} onChange={e => setMode(e.target.value)}><option value="duration">作業日と実作業時間</option><option value="timed">開始・終了時刻と休憩時間</option></select></label>
      {mode === 'duration' ? <div className="two-fields"><label>作業日（JST）<input name="day" type="date" required defaultValue={record?.day ?? dayAt()}/></label>
        <label>実作業時間（秒）<input name="duration" type="number" min="1" step="1" required defaultValue={record?.seconds ?? ''}/></label></div> :
        <><div className="two-fields"><label>開始（JST）<input name="start" required type="datetime-local" step="1" defaultValue={record?.start != null ? localInput(record.start) : ''}/></label>
          <label>終了（JST）<input name="end" required type="datetime-local" step="1" defaultValue={record?.end != null ? localInput(record.end) : ''}/></label></div>
          <label>休憩（秒）<input name="pause" type="number" min="0" step="1" required defaultValue={record?.pause ?? 0}/></label>
          <small className="muted">時刻を新規入力・変更したときは、終了直前に休憩をまとめて差し引きます。</small></>}
      <label>作業メモ（任意）<textarea name="memo" defaultValue={record?.memo} rows={3} maxLength={2000}/></label>
      {error && <Notice error>{error}</Notice>}
      <div className="dialog-actions"><button type="button" className="secondary" onClick={close}>キャンセル</button><button className="primary" disabled={saving}>保存</button></div>
    </form>
  </Modal>
}

export function History({ records, catalog, conflicts, save, remove, resolve }: {
  records: WorkRecord[]; catalog: Project[]; conflicts: RecordEvent[][];
  save: (r: WorkRecord) => Promise<boolean>; remove: (r: WorkRecord) => Promise<boolean>;
  resolve: (r: WorkRecord, choices: string[]) => void
}) {
  const [form, setForm] = useState<WorkRecord | 'new' | null>(null)
  const [deleting, setDeleting] = useState<WorkRecord | null>(null)
  const [trimming, setTrimming] = useState<WorkRecord | null>(null)
  const [selected, setFilter] = useState({ q: '', category: '', project: '', stage: '', from: '', through: '' })
  const field = (key: keyof typeof selected) => (value: string) => setFilter(old => ({ ...old, [key]: value }))
  const projects = [...new Map([...records.map(r => [r.subject.projectId, r.subject.project] as const),
    ...catalog.map(p => [p.id, p.name] as const)]).entries()]
  const project = projects.some(([id]) => id === selected.project) ? selected.project : ''
  const stages = [...new Map(records.filter(r => !project || r.subject.projectId === project)
    .map(r => [r.subject.projectId + ':' + r.subject.stageId, r.subject.stage] as const)).entries()]
  const filter = { ...selected, project, stage: stages.some(([id]) => id === selected.stage) ? selected.stage : '' }
  const visible = records.filter(r => (!filter.category || r.subject.category === filter.category) &&
    (!filter.project || r.subject.projectId === filter.project) && (!filter.stage || r.subject.projectId + ':' + r.subject.stageId === filter.stage) &&
    (!(filter.from || filter.through) || recordSeconds(r, filter.from || undefined, filter.through || undefined) > 0 ||
      (r.seconds === 0 && (!filter.from || r.day >= filter.from) && (!filter.through || r.day <= filter.through))) &&
    [r.subject.project, r.subject.number, r.subject.stage, r.memo].some(value => value.toLowerCase().includes(filter.q.trim().toLowerCase())))
    .sort((a, b) => b.day.localeCompare(a.day) || b.updated - a.updated)
  const duplicate = overlaps(records)
  return <>
    <div className="page-head"><div><h1>作業履歴</h1><p>計測した時間の確認、手動登録、修正ができます。</p></div>
      <button className="primary" onClick={() => setForm('new')}><Plus size={18}/>手動登録</button></div>
    {conflicts.length > 0 && <section className="panel review-list"><h2>同期の競合</h2><p>採用する版を選ぶまで、対象の記録は集計から保留されます。</p>
      {conflicts.map(options => <div key={options[0].record.id} className="review"><strong>{options[0].record.subject.project}</strong>
        {options.map(e => <div className="review-option" key={e.id}><span>{e.record.deleted ? '削除' : formatTime(e.record.seconds)}
          {' · '}{localInput(e.at).replace('T', ' ')} · {e.record.subject.stage}{e.record.memo && ' · ' + e.record.memo}</span>
          <button className="secondary" onClick={() => resolve(e.record, options.map(x => x.id))}>この版を採用</button></div>)}</div>)}
    </section>}
    {duplicate.length > 0 && <section className="panel review-list"><h2>重複した計測区間</h2><p>同じ制作区分の時間が重なっています。対象の記録を確認してください。</p>
      {duplicate.map(([a, b]) => <div className="review-option" key={[a.id, b.id].sort().join(':')}>
        {[a, b].map(r => <button className="secondary" key={r.id} onClick={() => setForm(r)}>{r.day} · {r.subject.project} · {r.subject.stage} を確認</button>)}</div>)}
    </section>}
    <div className="filters panel">
      <label>検索<input value={filter.q} onChange={e => field('q')(e.target.value)} placeholder="案件・工程・メモ"/></label>
      <label>制作区分<select value={filter.category} onChange={e => field('category')(e.target.value)}><option value="">すべて</option>
        {categories.map(x => <option key={x} value={x}>{categoryLabel[x]}</option>)}</select></label>
      <label>案件<select value={filter.project} onChange={e => setFilter({ ...filter, project: e.target.value, stage: '' })}><option value="">すべて</option>
        {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label>工程<select value={filter.stage} onChange={e => field('stage')(e.target.value)}><option value="">すべて</option>
        {stages.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label>開始日<input type="date" value={filter.from} onChange={e => field('from')(e.target.value)}/></label>
      <label>終了日<input type="date" value={filter.through} onChange={e => field('through')(e.target.value)}/></label>
    </div>
    <div className="section-head"><h2>記録 <span className="count">{visible.length}件</span></h2></div>
    <section className="panel">
      {!visible.length ? <Empty title="該当する作業履歴はありません"/> :
        <div className="table-overflow"><table><thead><tr><th>作業日</th><th>案件・工程</th><th>実作業時間</th><th>操作</th></tr></thead>
          <tbody>{visible.map(r => <tr key={r.id}><td>{r.day}<small>{r.method === 'timer' ? 'タイマー' : '手動'}</small></td>
            <td><strong>{r.subject.project}</strong><small>{r.subject.stage} <CategoryMark value={r.subject.category}/></small>
              {r.memo && <small className="memo">{r.memo}</small>}</td>
            <td>{formatTime(r.seconds)}</td><td><div className="row">
              {r.method === 'timer' && r.seconds > 0 && <button aria-label={r.subject.stage + 'の終了時刻を修正'} title="終了時刻を修正"
                className="icon-button" onClick={() => setTrimming(r)}><ClockArrowDown size={17}/></button>}
              <button aria-label={r.subject.stage + 'を編集'} title="編集" className="icon-button" onClick={() => setForm(r)}><PenLine size={17}/></button>
              <button aria-label={r.subject.stage + 'を削除'} title="削除" className="icon-button" onClick={() => setDeleting(r)}><Trash2 size={17}/></button></div></td>
          </tr>)}</tbody></table></div>}
    </section>
    {form && <RecordForm record={form === 'new' ? undefined : form} catalog={catalog} save={save} close={() => setForm(null)}/>}
    {trimming && trimming.start !== null && trimming.end !== null && <EndTimeDialog history
      subject={trimming.subject} start={trimming.start} limit={trimming.end} segments={trimming.segments}
      save={timing => save({ ...trimming, ...timing })} close={() => setTrimming(null)}/>}
    {deleting && <Modal title="作業記録を削除しますか" onClose={() => setDeleting(null)}>
      <p>{deleting.day} · {deleting.subject.project} · {deleting.subject.stage} · {formatTime(deleting.seconds)}</p>
      <div className="dialog-actions"><button className="secondary" onClick={() => setDeleting(null)}>キャンセル</button>
        <button className="danger" onClick={async () => { if (await remove(deleting)) setDeleting(null) }}>削除する</button></div></Modal>}
  </>
}

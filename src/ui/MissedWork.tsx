import { useState } from 'react'
import type { Timer } from '../core/model'
import { activeSegments, trimTime } from '../core/timer'
import { formatTime, localInput, parseLocal } from '../core/time'
import { Notice } from './common'

export function MissedWork({timer,now,confirm,save}:{
  timer: Timer; now:number; confirm:()=>void; save:(end:number,wake?:number)=>Promise<boolean>
}) {
  const [choice,choose] = useState<'sleep'|'forgot'>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const slept = choice === 'sleep'
  const limit = timer.stopped ?? now
  const [end,setEnd] = useState(localInput(timer.missedAt!))
  let preview = ''
  try {
    preview = formatTime(trimTime(timer.start,activeSegments(timer,now),limit,parseLocal(end)).seconds)
  } catch { /* Show validation below the input. */ }
  return <section className="panel form-stack">
    <h2>未回答の作業確認</h2>
    <div><strong>{timer.subject.project}</strong> · {timer.subject.stage}
      <p>確認予定　{localInput(timer.missedAt!).replace('T',' ')} JST</p>
      <small>通知を停止中です。{timer.stopped === null ? '計測は続いています。' : '計測は一時停止中です。'}</small>
    </div>
    <div className="row wrap">
      <button className="secondary" disabled={busy} onClick={confirm}>作業を続けていた</button>
      <button className={slept?'primary':'secondary'} onClick={()=>{choose('sleep');setError('')}}>寝落ちした</button>
      <button className={choice==='forgot'?'primary':'secondary'} onClick={()=>{choose('forgot');setError('')}}>止め忘れた</button>
    </div>
    {choice && <form className="form-stack" onSubmit={async e=>{
      e.preventDefault()
      if (busy) return
      const form = new FormData(e.currentTarget)
      try {
        const stop = parseLocal(end)
        const wake = slept ? parseLocal(String(form.get('wake'))) : undefined
        if (wake !== undefined && wake <= stop) throw new Error('起床日時は寝落ちした日時より後にしてください。')
        setBusy(true)
        if (!await save(stop,wake)) setError('保存できませんでした。画面上のエラーを確認してください。')
      } catch (err) { setError(err instanceof Error ? err.message : '日時を確認してください。') }
      finally {setBusy(false)}
    }}>
      <label>{slept?'寝落ちした日時（JST）':'実際の作業終了日時（JST）'}
        <input type="datetime-local" step="1" required value={end} onChange={e=>setEnd(e.target.value)} max={localInput(limit)}/></label>
      {slept && <label>起床日時（JST）<input type="datetime-local" name="wake" required step="1" defaultValue={localInput(now)} max={localInput(now)}/></label>}
      {preview ? <strong>保存する実作業時間　{preview}</strong> : <Notice error>作業開始から計測終了までの時刻を指定してください。</Notice>}
      {error && <Notice error>{error}</Notice>}
      <div className="row wrap">
        <button className="primary" disabled={busy || !preview}>{slept?'作業と睡眠を保存':'作業だけ保存'}</button>
        <button type="button" className="quiet" onClick={()=>choose(undefined)}>あとで確認</button>
      </div>
    </form>}
  </section>
}

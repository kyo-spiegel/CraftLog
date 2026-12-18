import { useEffect, useState } from 'react'
import { AlarmClock, Clock3 } from 'lucide-react'
import type { Segment, Subject, Timer } from '../core/model'
import { formatTime, localInput, parseLocal, sumSegments } from '../core/time'
import { trimTime } from '../core/timer'
import { Modal, Notice } from './common'

const stamp = (ms: number) => localInput(ms).replace('T', ' ')

export function EndTimeDialog({ subject, start, segments, limit, save, close, next, history = false }: {
  subject: Subject; start: number; segments: Segment[]; limit: number; next?: Subject; history?: boolean
  save: (timing: ReturnType<typeof trimTime>) => Promise<boolean>; close: () => void
}) {
  const [input, setInput] = useState(localInput(limit))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  let preview: ReturnType<typeof trimTime> | undefined
  let error = ''
  try { preview = trimTime(start, segments, limit, parseLocal(input)) }
  catch (cause) { error = cause instanceof Error ? cause.message : '終了時刻を確認してください。' }
  const original = sumSegments(segments)
  return <Modal title={history ? '終了時刻を修正' : '終了時刻を確認'} onClose={close}>
    <form className="form-stack end-time" onSubmit={async e => {
      e.preventDefault()
      if (!preview || saving) return
      setSaving(true)
      try {
        if (await save(preview)) close()
        else setFailed(true)
      } finally { setSaving(false) }
    }}>
      <div><strong>{subject.project}</strong> · {subject.stage}
        <small>開始　{stamp(start)} JST</small>
        <small>元の終了時刻　{stamp(limit)} JST</small>
      </div>
      <label>実際の終了日時（JST）
        <input type="datetime-local" step="1" required min={localInput(start + 1000)} max={localInput(limit)}
          value={input} onChange={e => setInput(e.target.value)}/>
      </label>
      <div className="row wrap" role="group" aria-label="元の終了時刻から戻す">
        {[15, 30, 60].map(minutes => <button type="button" className="secondary" key={minutes}
          disabled={limit - minutes * 60000 <= start} onClick={() => setInput(localInput(limit - minutes * 60000))}>
          {minutes === 60 ? '1時間' : minutes + '分'}前</button>)}
        <button type="button" className="quiet" onClick={() => setInput(localInput(limit))}>元に戻す</button>
      </div>
      {preview && <div className="time-preview" aria-live="polite">
        <div className="row wrap"><Clock3 size={18}/>保存する実作業時間 <strong>{formatTime(preview.seconds)}</strong></div>
        <small>休憩 {formatTime(preview.pause)}{original > preview.seconds && ' · 実作業時間を' + formatTime(original - preview.seconds) + '短縮'}</small>
      </div>}
      {error && <Notice error>{error}</Notice>}
      {failed && <Notice error>保存できませんでした。閉じて最新の計測状態を確認してください。</Notice>}
      {next && <small>保存後に「{next.stage}」の計測を開始します。</small>}
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={close} disabled={saving}>キャンセル</button>
        <button className="primary" disabled={!preview || saving || history && preview.end === limit}>
          {history ? '修正して保存' : next ? '保存して工程を切り替え' : 'この時刻で終了・保存'}</button>
      </div>
    </form>
  </Modal>
}

export const browserRemindersSupported = () => 'Notification' in window && 'serviceWorker' in navigator &&
  'ServiceWorkerRegistration' in window && 'showNotification' in ServiceWorkerRegistration.prototype &&
  'getNotifications' in ServiceWorkerRegistration.prototype

export function TimerReminder({ timer, hours, browser, review, confirm }: {
  timer: Timer; hours: number; browser: boolean; review: () => void; confirm: () => void
}) {
  useEffect(() => {
    if (!browser || !browserRemindersSupported() || Notification.permission !== 'granted') return
    let active = true
    const tag = 'craftlog-' + timer.id
    void navigator.serviceWorker.ready.then(async registration => {
      const existing = await registration.getNotifications({ tag })
      if (!active || existing.length) return
      await registration.showNotification('CraftLog · 計測中です', {
        body: '作業は続いていますか？ タップして継続または終了を選んでください。', tag, requireInteraction: true,
      })
    }).catch(() => { /* The in-app reminder remains available. */ })
    return () => {
      active = false
      void navigator.serviceWorker.getRegistration().then(async registration => {
        for (const item of await registration?.getNotifications({ tag }) ?? []) item.close()
      }).catch(() => {})
    }
  }, [browser, timer.id])
  return <section className="timer-reminder">
    <div className="row" role="status"><AlarmClock size={19}/><strong>作業は続いていますか？</strong></div>
    <p>{timer.subject.project} · {timer.subject.stage}（{stamp(timer.start)} 開始）</p>
    <p>5分間返答がない場合は通知を止め、あとから作業状況を確認します。</p>
    <div className="row wrap">
      <button className="secondary" onClick={review}>終了時刻を確認</button>
      <button className="quiet" onClick={confirm}>続ける（あと{formatTime(hours * 3600)}で再通知）</button>
    </div>
  </section>
}

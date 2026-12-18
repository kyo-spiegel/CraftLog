import { useEffect, useRef, useState } from 'react'
import { elapsed, transition, grace, markMissed, resolveMissed, type Missed, type Action, type Rest } from '../core/rest'
import { formatTime, localInput, parseLocal, secondsAt } from '../core/time'
import { browserRemindersSupported } from './EndTime'
import { hrefFor, Notice } from './common'

type Detector = EventTarget & { screenState: string; start(options: { signal: AbortSignal }): Promise<void> }
const Idle = (window as Window & { IdleDetector?: { new(): Detector; requestPermission(): Promise<string> } }).IdleDetector
const stamp = (ms: number) => localInput(ms).replace('T', ' ')
type Update = (fn: (state: Rest) => Rest) => Promise<boolean>

function MissedCheck({item,update,now}:{item:Missed;update:Update;now:number}) {
  const [choice,choose] = useState<'sleep'|'forgot'>()
  const [error,setError] = useState('')
  const slept = choice === 'sleep'
  const limit = item.limit ?? now
  return <section className="panel form-stack">
    <h2>未回答の休憩確認</h2>
    <div>確認予定　{stamp(item.due)} JST<br/>休憩開始　{stamp(item.start)} JST</div>
    <small>この休憩の通知は停止中です。実際の時刻を確認してから記録してください。</small>
    <div className="row wrap">
      <button className={slept?'primary':'secondary'} onClick={()=>choose('sleep')}>寝落ちした</button>
      <button className={choice==='forgot'?'primary':'secondary'} onClick={()=>choose('forgot')}>止め忘れた</button>
    </div>
    {choice && <form className="form-stack" onSubmit={async e=>{
      e.preventDefault()
      const data = new FormData(e.currentTarget)
      try {
        const end = parseLocal(String(data.get('end')))
        const wake = slept ? parseLocal(String(data.get('wake'))) : 0
        if (!await update(old=>resolveMissed(old,item.start,slept,end,wake,Date.now())))
          setError('休憩開始から次の計測開始または現在までの日時を確認してください。')
      } catch (err) { setError(err instanceof Error ? err.message : '時刻を確認してください。') }
    }}>
      <label>{slept?'寝落ちした日時（JST）':'実際の休憩終了日時（JST）'}
        <input type="datetime-local" step="1" name="end" required defaultValue={localInput(item.due)} max={localInput(limit)}/></label>
      {slept && <label>起床日時（JST）<input type="datetime-local" step="1" name="wake" required max={localInput(limit)} defaultValue={localInput(limit)}/></label>}
      {error && <Notice error>{error}</Notice>}
      <div className="row wrap"><button className="primary">{slept?'休憩と睡眠を保存':'休憩だけ保存'}</button>
        <button type="button" className="quiet" onClick={()=>choose(undefined)}>あとで確認</button></div>
    </form>}
  </section>
}

export function RestPanel({ state, open, now, working, browser, update }: {
  state: Rest; open: boolean; now: number; working: boolean; browser: boolean
  update: (fn: (state: Rest) => Rest) => Promise<boolean>
}) {
  const s = state.current
  const sleeping = s?.kind === 'sleep'
  const running = sleeping && s.since !== null
  const deadline = s?.kind === 'break' ? s.checked + state.interval * 60000 : Infinity
  const expired = now >= deadline + grace
  const due = s?.kind === 'break' && now >= deadline && !expired
  const updating = useRef(false)
  useEffect(() => {
    if (!expired || updating.current || !s) return
    updating.current = true
    void update(old => markMissed(old,Date.now())).finally(()=>{ updating.current=false })
    if (browser && browserRemindersSupported()) {
      void navigator.serviceWorker.ready.then(async reg=>{
        for (const n of await reg.getNotifications({tag:'craftlog-break-'+s.start})) n.close()
      }).catch(()=>{})
    }
  },[expired,s,now,update,browser])
  const [returned, setReturned] = useState(false)
  const [watching, setWatching] = useState(false)
  const [error, setError] = useState('')
  const act = (action: Action) => {
    const at = secondsAt(Date.now())
    void update(old => old.current?.start === s?.start && old.current?.since === s?.since
      ? transition(old, action, at) : old)
    setReturned(false)
  }
  const pause = useRef(() => act('pause'))
  pause.current = () => act('pause')
  const restored = useRef(running)
  useEffect(() => {
    setReturned(!!running && restored.current)
    restored.current = false
    if (!running) return
    const visibility = () => { if (!document.hidden) setReturned(true) }
    document.addEventListener('visibilitychange', visibility)
    return () => document.removeEventListener('visibilitychange', visibility)
  }, [running, s?.start])
  useEffect(() => {
    setWatching(false)
    if (!running || !Idle || !state.unlock) return
    const control = new AbortController()
    const detector = new Idle()
    let locked = false
    detector.addEventListener('change', () => {
      if (control.signal.aborted) return
      if (locked && detector.screenState === 'unlocked') pause.current()
      locked = detector.screenState === 'locked'
    })
    void detector.start({ signal: control.signal }).then(() => {
      if (!control.signal.aborted) setWatching(true)
    }).catch(() => {
      if (!control.signal.aborted) setError('ロック解除を検知できないため、画面復帰時に確認します。')
    })
    return () => control.abort()
  }, [running, state.unlock, s?.start])
  useEffect(() => {
    if (!due || !browser || !browserRemindersSupported() || Notification.permission !== 'granted') return
    const tag = 'craftlog-break-' + s.start
    let active = true
    void navigator.serviceWorker.ready.then(async reg => {
      const previous = await reg.getNotifications({ tag })
      if (active && !previous.length) await reg.showNotification('CraftLog · 起きていますか？', {
        body: 'タップして休憩の継続、睡眠開始、終了を選んでください。', tag, requireInteraction: true,
      })
    }).catch(() => {})
    return () => {
      active = false
      void navigator.serviceWorker.ready.then(async reg => {
        for (const n of await reg.getNotifications({ tag })) n.close()
      }).catch(() => {})
    }
  }, [due, browser, s?.start])
  const prompt = due || running && returned || sleeping && !running
  if (!open && !prompt) return state.missed?.length ? <a className="text-link" href={hrefFor('rest')}>未回答の休憩を確認（{state.missed.length}件）</a> : null
  return <>
    {open && <div className="page-head"><div><h1>休憩と睡眠</h1><p>端末に記録し、保存先を設定すると睡眠・休憩レポートをGoogle ドライブに保存します。</p></div></div>}
    <section className={prompt ? 'timer-reminder' : 'panel'}>
      <h2>{due ? '起きていますか？' : sleeping ? !running ? '睡眠を一時停止中' : returned ? '起きましたか？' : '睡眠中' : s ? '休憩中' : '休憩・睡眠タイマー'}</h2>
      {s && <><div className="timer-time">{formatTime(elapsed(s, now) / 1000, 'clock')}</div>
        <p>開始 {stamp(s.start)} JST</p></>}
      {working && <p>制作タイマーも動いています。必要なら<a href={hrefFor('home')}>ホーム</a>で一時停止してください。</p>}
      <div className="row wrap timer-actions">
        {!s && <button className="secondary" onClick={() => act('break')}>休憩開始</button>}
        {due && <button className="secondary" onClick={() => act('awake')}>起きている・休憩を続ける</button>}
        {!sleeping && <button className="primary" onClick={() => act('sleep')}>睡眠開始</button>}
        {sleeping && <button className="secondary" onClick={() => act(running ? 'pause' : 'resume')}>{running ? '睡眠を一時停止' : '睡眠を再開'}</button>}
        {running && returned && <button className="secondary" onClick={() => setReturned(false)}>計測を続ける</button>}
        {s && <button className="primary" onClick={() => act('end')}>{sleeping ? '起床・保存' : '休憩終了'}</button>}
      </div>
      {running && <p>{watching ? 'ロック解除を検知すると一時停止します。' : '画面に戻ったときに起床を確認します。'}</p>}
    </section>
    {open && <>
      {state.missed?.map(item=><MissedCheck key={item.start} item={item} update={update} now={now}/>)}
      <section className="panel form-stack">
        <label>休憩中の確認間隔<select value={state.interval} onChange={e => {
          const interval = e.target.value === '15' ? 15 : 30
          void update(old => ({ ...old, interval }))
        }}><option value="15">15分</option><option value="30">30分</option></select></label>
        <small>確認予定から5分間返答がないと通知を止めます。あとから寝落ちか止め忘れかを選んで記録できます。</small>
        {Idle && <button className="secondary" onClick={async () => {
          setError('')
          try {
            if (!state.unlock && await Idle.requestPermission() !== 'granted') throw new Error()
            await update(old => ({ ...old, unlock: !state.unlock }))
          } catch { setError('端末の使用状況の検知が許可されませんでした。') }
        }}>{state.unlock ? 'ロック解除での一時停止をオフにする' : 'ロック解除で睡眠を一時停止する'}</button>}
        {error && <Notice error>{error}</Notice>}
        <small>{!Idle && 'このブラウザはロック検知に非対応です。'}アプリの終了中や端末のスリープ中は検知や通知ができない場合があります。<a href={hrefFor('settings')}>通知設定を開く</a></small>
      </section>
      <section className="panel"><h2>この端末の履歴</h2>
        {!state.history.length && <p>まだ記録がありません。</p>}
        {state.history.map((item,i) => <div key={i} className="job"><div><strong>{item.kind === 'sleep' ? '睡眠' : '休憩'} · {formatTime(item.seconds)}</strong>
          <small>{stamp(item.start)} 〜 {stamp(item.end)} JST</small>
          {item.missedAt && <small>{item.reason} · 未回答の確認予定 {stamp(item.missedAt)} JST</small>}</div></div>)}
      </section>
    </>}
  </>
}

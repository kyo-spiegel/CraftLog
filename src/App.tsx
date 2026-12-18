import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, BarChart3, Cloud, FolderOpen, History as HistoryIcon, RefreshCw, Settings as SettingsIcon, TimerReset, WifiOff } from 'lucide-react'
import { Analysis } from './ui/Analysis'
import { Home } from './ui/Home'
import { Moon } from 'lucide-react'
import { RestPanel } from './ui/RestPanel'
import { MissedWork } from './ui/MissedWork'
import { missedWork, workNote } from './core/timer'
import { SleepDrive } from './ui/SleepDrive'
import { initialRest } from './core/rest'
import { EndTimeDialog, TimerReminder } from './ui/EndTime'
import { History } from './ui/History'
import { Login, Settings } from './ui/Settings'
import { Projects } from './ui/Projects'
import { Brand, Notice, hrefFor, pageFromHash, pages, titles, type Page } from './ui/common'
import { daySchema, uuid, type Job, type JobEvent, type Subject, type Timer, type WorkRecord } from './core/model'
import { addEvents, activateDevice, getProfile, loadDevice, lockDevice, updateProfile, type Connection, type LocalData, type Trust } from './core/store'
import { type Backup, exportJson, restoreEvents } from './core/backup'
import { materialize, mergeEvents } from './core/ledger'
import { activeSegments, needsReminder, recordChange, timerSeconds, timerTransition, type TimerCommand } from './core/timer'
import { dayAt, monday, monthStart, secondsAt } from './core/time'
import { GoogleError, loadLogin, requestSession, sync, validateConnection, verifyBook, type Session } from './google'
import { takeTransfer } from './transfer'

const icons = { home: TimerReset, projects: FolderOpen, history: HistoryIcon, analysis: BarChart3, rest: Moon, settings: SettingsIcon }
interface InstallEvent extends Event { prompt(): Promise<unknown> }
type View = { trust: Trust; connection: Connection; data: LocalData }
const safeError = (cause: unknown) => cause instanceof Error && cause.name !== 'ZodError' ? cause.message.slice(0, 350) : 'データを処理できませんでした。'
const channel = new BroadcastChannel('craftlog:' + import.meta.env.BASE_URL)

function requestCatalog(local: LocalData) {
  const completed = new Set(local.jobs.filter(job => job.status === 'done' || job.status === 'failed').map(job => job.id))
  if (local.events.some(e => e.kind === 'job' && e.task === 'catalog' && !completed.has(e.id))) return local
  return addEvents(local, [{ kind: 'job', id: uuid(), at: Date.now(), task: 'catalog', regenerate: false }])
}

export default function App() {
  const [transfer, setTransfer] = useState(takeTransfer)
  const [view, setView] = useState<View | null>(null)
  const [connection, setConnection] = useState<Connection | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [boot, setBoot] = useState(true)
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [page, setPage] = useState<Page>(pageFromHash)
  const [now, setNow] = useState(Date.now)
  const [review, setReview] = useState<{ timer: Timer; limit: number; next?: Subject } | null>(null)
  const [install, setInstall] = useState<InstallEvent | undefined>()
  const inSync = useRef(false)
  const syncOnLogin = useRef(false)
  const connecting = useRef(false)
  const data = view?.data
  const trust = view?.trust
  const projection = useMemo(() => materialize(data?.events ?? []), [data?.events])
  // Hide project details only. Totals, exports and unfinished timers still use the full ledger.
  const { visibleCatalog, visibleRecords } = useMemo(() => {
    const catalog = data?.catalog ?? []
    const excluded = new Set(catalog.filter(p => p.state === 'excluded').map(p => p.id))
    return {
      visibleCatalog: catalog.filter(p => !excluded.has(p.id)),
      visibleRecords: excluded.size ? projection.records.filter(r => !excluded.has(r.subject.projectId)) : projection.records,
    }
  }, [data?.catalog, projection.records])
  const connected = !!session && now < session.expires && session.user.sub === trust?.sub
  const due = data?.preferences.reminder ? data.timers.filter(t => needsReminder(t, now, data.preferences.reminderHours)) : []
  const reminders = due.filter(t => missedWork(t,now,data!.preferences.reminderHours) === t)
  const expired = reminders.length < due.length
  const marking = useRef(false)
  useEffect(() => {
    if (!expired || marking.current) return
    marking.current = true
    if (review && due.some(t=>t.id===review.timer.id && !reminders.includes(t))) setReview(null)
    void mutate(local => local.preferences.reminder ? {...local, timers:local.timers.map(t =>
      missedWork(t,Date.now(),local.preferences.reminderHours))} : local).finally(()=>{ marking.current=false })
  },[expired,now])
  const showReminder = reminders.length > 0
  useEffect(() => {
    if (!showReminder) return
    const title = document.title
    document.title = '計測を確認 · CraftLog'
    return () => { document.title = title }
  }, [showReminder])
  const syncLabel = !online ? 'オフライン' : syncing ? '同期中' : !connected ? 'Google に再接続' :
    data?.failed ? '同期を再試行中' : data?.pending.length ? '同期待ち' : data?.initialSync ? '同期済み' : '接続済み'

  useEffect(() => {
    let mounted = true
    const refresh = async () => {
      try {
        const state = await loadDevice()
        const stored = state.trust && state.connection ? { trust: state.trust, connection: state.connection, data: await getProfile(state.trust) } : null
        if (mounted) { setConnection(state.connection); setView(stored) }
      } catch (cause) { if (mounted) setError(safeError(cause)) }
      finally { if (mounted) setBoot(false) }
    }
    void refresh()
    const remoteChange = (event: MessageEvent) => {
      if (event.data === 'session') { setSession(null); setView(null); setError(''); setMessage('') }
      void refresh()
    }
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    const hash = () => { setTransfer(takeTransfer()); setPage(pageFromHash()); setMessage(''); setError('') }
    const network = () => { setOnline(navigator.onLine); setNow(Date.now()) }
    const installable = (event: Event) => { event.preventDefault(); setInstall(event as InstallEvent) }
    channel.addEventListener('message', remoteChange)
    window.addEventListener('hashchange', hash)
    window.addEventListener('visibilitychange', network)
    window.addEventListener('online', network)
    window.addEventListener('offline', network)
    window.addEventListener('beforeinstallprompt', installable)
    return () => {
      mounted = false
      clearInterval(tick)
      channel.removeEventListener('message', remoteChange)
      window.removeEventListener('hashchange', hash)
      window.removeEventListener('visibilitychange', network)
      window.removeEventListener('online', network)
      window.removeEventListener('offline', network)
      window.removeEventListener('beforeinstallprompt', installable)
    }
  }, [])
  useEffect(() => {
    if (view && transfer !== null) setTransfer(null)
  }, [view, transfer])
  useEffect(() => {
    if (online && !ready && (!view || !connected)) {
      void loadLogin().then(() => setReady(true)).catch(cause => { if (!view) setError(safeError(cause)) })
    }
  }, [online, ready, view, connected])
  useEffect(() => { document.documentElement.dataset.theme = data?.preferences.theme ?? 'system' }, [data?.preferences.theme])

  const replace = (known: Trust, value: LocalData) =>
    setView(old => old?.trust.nonce === known.nonce ? { ...old, data: value } : old)
  const signOut = async () => {
    try {
      await lockDevice()
      setSession(null); setView(null); setError(''); setMessage('')
      channel.postMessage('session')
    } catch (cause) { setError(safeError(cause)) }
  }
  async function connect(fields: Connection, updateCatalog = false) {
    if (connecting.current) return
    connecting.current = true
    setError(''); setMessage(''); setBusy(true)
    try {
      const next = validateConnection(fields)
      const oauth = await requestSession(next)
      await verifyBook(next, oauth)
      const active = await activateDevice(next, oauth.user.sub)
      const local = updateCatalog ? await updateProfile(active, requestCatalog) : await getProfile(active)
      syncOnLogin.current = true
      setSession(oauth); setConnection(next); setView({ trust: active, connection: next, data: local })
      channel.postMessage('session')
    } catch (cause) {
      const description = safeError(cause)
      if (view && description.startsWith('許可された Google')) await signOut()
      setError(description)
    } finally { connecting.current = false; setBusy(false) }
  }
  const refresh = useCallback(async (force = false) => {
    if (!trust || !connection || inSync.current || !navigator.onLine) return
    if (!session || session.user.sub !== trust.sub || Date.now() >= session.expires) {
      if (force) setError('「Google に再接続」からログインしてください。')
      return
    }
    inSync.current = true
    setSyncing(true)
    if (force) setError('')
    try {
      const synced = await sync(connection, session, trust)
      replace(trust, synced)
      channel.postMessage('data')
    } catch (cause) {
      const message = safeError(cause)
      if (cause instanceof GoogleError && cause.status === 401) setSession(null)
      try {
        const at = Date.now()
        const updated = await updateProfile(trust, previous => ({
          ...previous, failed: previous.failed + 1,
          retryAt: at + Math.min(15 * 60_000, 2000 * 2 ** Math.min(previous.failed, 9)) + Math.floor(Math.random() * 1000),
          errors: [...previous.errors.slice(-49), { at, message }],
        }))
        replace(trust, updated)
        setError(message)
      } catch { /* The terminal may have been locked while syncing. */ }
    } finally { inSync.current = false; setSyncing(false) }
  }, [connection, session, trust])
  useEffect(() => {
    if (!online || !connected || !data || document.visibilityState === 'hidden') return
    if (syncOnLogin.current && !inSync.current) {
      syncOnLogin.current = false
      void refresh(true)
      return
    }
    if (now < data.retryAt) return
    if (data.pending.length || !data.initialSync || data.failed || now >= data.synced + data.preferences.hours * 3_600_000 ||
      ((data.jobs.some(job => ['running', 'queued'].includes(job.status)) ||
      data.events.some(e => e.kind === 'job' && !data.jobs.some(j => j.id === e.id))) && now >= data.synced + 60_000)) void refresh()
  }, [online, connected, data, now, refresh])

  async function mutate(update: (local: LocalData) => LocalData, success?: string) {
    if (!trust) return false
    try {
      const result = await updateProfile(trust, update)
      replace(trust, result)
      channel.postMessage('data')
      setError('')
      if (success) setMessage(success)
      return true
    } catch (cause) { setError(safeError(cause)); return false }
  }
  function checkEnd(timer: Timer, next?: Subject) {
    if (timer.missedAt) {
      setError('先に「未回答の作業確認」で作業状況を選んでください。')
      window.scrollTo(0,0)
      return
    }
    setReview({ timer, limit: timer.stopped ?? secondsAt(Date.now()), next })
  }
  async function run(command: TimerCommand, expected?: Timer, answer?: {wake?:number}) {
    if ((command.kind === 'finish' || command.kind === 'switch') && command.end === undefined && data) {
      const timer = data.timers.find(t => t.id === command.id)
      if (timer && timerSeconds(timer, Date.now()) >= data.preferences.reminderHours * 3600) {
        checkEnd(timer, command.kind === 'switch' ? command.subject : undefined)
        return false
      }
    }
    return mutate(local => {
      if (expected) {
        const current = local.timers.find(t => t.id === expected.id)
        if (!current || current.startOfSegment !== expected.startOfSegment || current.stopped !== expected.stopped ||
          current.segments.length !== expected.segments.length) throw new Error('計測状態が変わりました。終了時刻を再確認してください。')
      }
      if (command.kind === 'start' || command.kind === 'switch') {
        const p = local.catalog.find(item => item.id === command.subject.projectId)
        if (p?.state !== 'active' || !p.stages.some(s => s.id === command.subject.stageId && !s.archived)) {
          throw new Error('現在は計測対象にできない案件・工程です。')
        }
        if (command.kind === 'switch' && local.timers.find(t => t.id === command.id)?.subject.category !== command.subject.category) {
          throw new Error('工程を切り替えられませんでした。')
        }
      }
      const timer = 'id' in command ? local.timers.find(t => t.id === command.id) : undefined
      if (timer?.missedAt && (command.kind === 'switch' || command.kind === 'finish') && !answer)
        throw new Error('先に未回答の作業確認に回答してください。')
      const next = timerTransition(local.timers, command, Date.now())
      const result = { ...local, timers: next.timers }
      if (answer && next.saved && timer && next.saved.end !== null) {
        if (!timer.missedAt || timer.missedAt !== expected?.missedAt) throw new Error('すでに回答済みです。')
        const start = next.saved.end
        const end = answer.wake
        next.saved.memo = workNote(timer,end === undefined ? '止め忘れ' : '寝落ち')
        if (end !== undefined) {
          if (end <= start || end > Date.now()) throw new Error('起床日時を確認してください。')
          const rest = local.rest ?? initialRest
          const duplicate = rest.history.some(r=>r.kind==='sleep' && r.start===start && r.end===end)
          if (!duplicate && (rest.history.some(r=>r.start<end && r.end>start) || rest.current && rest.current.start<end))
            throw new Error('休憩または睡眠と時間が重なっています。睡眠画面で確認してください。')
          if (!duplicate) result.rest = {...rest,history:[{kind:'sleep',start,end,seconds:(end-start)/1000,
            reason:'作業中の寝落ち',missedAt:timer.missedAt},...rest.history]}
        }
      }
      return next.saved ? addEvents(result, [recordChange(next.saved, [])]) : result
    }, command.kind === 'finish' || command.kind === 'switch' ? '作業時間を端末に保存しました。' : undefined)
  }
  const save = (record: WorkRecord, choices?: string[]) => mutate(local => {
    const heads = materialize(local.events).heads.get(record.id) ?? []
    if (choices ? heads.length !== choices.length || heads.some(e => !choices.includes(e.id)) :
      heads.length > 1 || heads.length === 1 && heads[0].record.version !== record.version) {
      throw new Error('記録が別の画面・端末で更新されました。最新の内容を開いてください。')
    }
    const operation = recordChange(record, heads)
    if (JSON.stringify(operation).length > 48_000) throw new Error('記録の長さが保存上限を超えました。')
    return addEvents(local, [operation])
  }, '作業記録を端末に保存しました。')
  const refreshCatalog = async () => {
    if (busy || inSync.current || !connection) return
    if (online && !connected) return connect(connection, true)
    setMessage('')
    if (await mutate(requestCatalog) && online) await refresh(true)
  }
  const queue = (task: Exclude<JobEvent['task'], 'catalog'>, period?: string, regenerate = false) => {
    const today = dayAt()
    if ((task === 'weekly' || task === 'monthly') && (!daySchema.safeParse(period).success || !period ||
      (task === 'weekly' ? period !== monday(period) || period >= monday(today) : period !== monthStart(period) || period >= monthStart(today)))) {
      setError('終了済みの週または月を指定してください。')
      return
    }
    return mutate(local => {
      return addEvents(local, [{ kind: 'job', id: uuid(), at: Date.now(), task, period, regenerate }])
    },
      '実行依頼を保存しました。同期後に Google Apps Script が処理します。')
  }
  const restore = (backup: Backup, mode: 'merge' | 'snapshot' | 'replace') => mutate(local => {
    if (!connection) throw new Error('保存先を確認してください。')
    if (backup.timers.length && local.timers.length) throw new Error('端末のタイマーをすべて保存してから復元してください。')
    const history = backup.events.filter(e => e.kind === 'record')
    const merged = mergeEvents(local.events, history)
    const restored = mode === 'merge' ? merged : mergeEvents(merged, restoreEvents(merged, backup, mode === 'replace'))
    const projection = materialize(restored)
    if (backup.timers.some(t => projection.heads.has(t.id))) throw new Error('すでに保存された計測をタイマーとして復元できません。')
    const seen = new Set(local.events.map(e => e.id))
    const additions = restored.filter(event => !seen.has(event.id))
    if (additions.some(event => JSON.stringify(event).length > 48_000)) throw new Error('同期可能な長さを超える記録があります。')
    exportJson(local, connection.book, 'CraftLog_復元前')
    return { ...local, events: restored, pending: [...local.pending, ...additions.map(event => event.id)],
      timers: backup.timers.length ? backup.timers : local.timers }
  })

  if (boot) return <main className="splash"><Brand/><p role="status">端末の設定を確認しています…</p></main>
  if (!view || !data) return <Login key={connection?.book ?? 'setup'} connection={connection} ready={ready}
    transfer={transfer} cancelTransfer={() => { setTransfer(null); setError('') }}
    busy={busy} error={error || (!online ? '初回接続にはインターネットが必要です。' : '')} connect={fields => { void connect(fields) }}/>;
  const { records, conflicts, cloud } = projection
  const jobs: Job[] = [...data.jobs, ...data.events.flatMap(event => event.kind === 'job' && !data.jobs.some(j => j.id === event.id) ?
    [{ id: event.id, task: event.task, period: event.period ?? dayAt(event.at), status: 'queued' as const, at: event.at,
      attempts: 0, message: data.pending.includes(event.id) ? '同期待ち' : undefined }] : [])]
  const reconnect = () => { if (connection) void connect(connection) }
  return <div className="shell">
    <aside className="sidebar">
      <a href={hrefFor('home')} className="brand-link" aria-label="CraftLog ホーム"><Brand/></a>
      <nav aria-label="メインメニュー">{pages.map(name => {
        const Icon = icons[name]
        return <a key={name} href={hrefFor(name)} aria-current={page === name ? 'page' : undefined}>
          <Icon size={20}/><span>{titles[name]}</span></a>
      })}</nav>
      <a className="sidebar-status" href={hrefFor('settings')}><span className="brand-icon">{online ? <Cloud size={18}/> : <WifiOff size={18}/>}</span>
        <div><strong>{syncLabel}</strong><small>{data.pending.length ? data.pending.length + ' 件の未同期' : '端末と Google の同期'}</small></div></a>
    </aside>
    <div className="shell-content">
      <header className="topbar">
        <div className="row">
          <div className="crumb"><span>CraftLog</span><span className="slash">/</span><strong>{titles[page]}</strong></div>
          <div className="mobile-brand"><Brand/></div></div>
        <div className="row top-status"><span className={'status-chip ' + (online && connected ? 'ok' : '')}><i/>{syncLabel}</span>
          <button className="icon-button" aria-label={connected ? '今すぐ同期' : 'Google に再接続'} title={connected ? '今すぐ同期' : 'Google に再接続'}
            disabled={!online || busy || syncing || !connected && !ready} onClick={connected ? () => { void refresh(true) } : reconnect}>
            {connected ? <RefreshCw size={17}/> : <ArrowUpRight size={18}/>}</button></div>
      </header>
      <main className="content" id="main">
        {error && <Notice error>{error}</Notice>}
        {message && <Notice>{message}</Notice>}
        {!connected && online && <Notice>端末での計測は続けられます。同期するには <button className="link-button" onClick={reconnect} disabled={busy || !ready}>Google に再接続</button> してください。</Notice>}
        {reminders.map(t => <TimerReminder key={t.id} timer={t} hours={data.preferences.reminderHours}
          browser={data.preferences.browserReminder} review={() => checkEnd(t)} confirm={() => run({ kind: 'confirm', id: t.id })}/>)}
        {data.timers.filter(t=>t.missedAt).map(t=><MissedWork key={t.id} timer={t} now={now}
          confirm={()=>{void run({kind:'confirm',id:t.id},t)}}
          save={(end,wake)=>run({kind:'finish',id:t.id,end},t,{wake})}/>)}
        {review && data.timers.some(t => t.id === review.timer.id && !t.missedAt) && <EndTimeDialog
          subject={review.timer.subject} start={review.timer.start} segments={activeSegments(review.timer, review.limit)}
          limit={review.limit} next={review.next} close={() => setReview(null)}
          save={({ end }) => run(review.next ? { kind: 'switch', id: review.timer.id, subject: review.next, end }
            : { kind: 'finish', id: review.timer.id, end }, review.timer)}/>}
        <RestPanel key={view.trust.key} open={page === 'rest'} now={now} state={data.rest ?? initialRest}
          update={fn => mutate(local => ({ ...local, rest: fn(local.rest ?? initialRest) }))}
          working={data.timers.some(t => t.startOfSegment !== null)} browser={!!data.preferences.browserReminder}/>
        <SleepDrive key={'sleep-'+view.trust.key} open={page === 'rest'} state={data.rest ?? initialRest}
          session={connected && online ? session : null} connection={view.connection} reconnect={reconnect}
          update={fn => mutate(local => ({ ...local, rest: fn(local.rest ?? initialRest) }))}/>
        {page === 'home' && <Home catalog={visibleCatalog} timers={data.timers} records={records} visibleRecords={visibleRecords}
          now={now} clock={data.preferences.clock} run={run} checkEnd={checkEnd} pending={data.pending.length}/>}
        {page === 'projects' && <Projects projects={visibleCatalog} records={visibleRecords} start={async subject => {
          if (await run({ kind: 'start', subject })) location.hash = hrefFor('home')
        }} refresh={refreshCatalog} jobs={jobs.filter(job => job.task === 'catalog')}
          connected={connected} online={online} busy={busy || syncing || (online && !connected && !ready)}/>}
        {page === 'history' && <History records={visibleRecords} catalog={visibleCatalog} conflicts={conflicts}
          save={save} remove={record => save({ ...record, deleted: true })} resolve={save}/>}
        {page === 'analysis' && <Analysis records={records} visibleRecords={visibleRecords} catalog={visibleCatalog} jobs={jobs} queue={queue}/>}
        {page === 'settings' && <Settings data={data} records={records} connection={view.connection} jobs={jobs} cloud={cloud}
          changePreferences={preferences => mutate(local => ({ ...local, preferences }))}
          saveCloud={config => mutate(local => addEvents(local, [{ kind: 'settings', id: uuid(), at: Date.now(), config }]))}
          requestBackup={() => { void queue('backup') }} restore={restore} logout={signOut} connect={reconnect}
          refresh={() => { void refresh(true) }} syncLabel={syncLabel} connected={connected}
          install={install && (() => { void install.prompt(); setInstall(undefined) })}/>}
      </main>
    </div>
  </div>
}

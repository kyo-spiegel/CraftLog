import { useState } from 'react'
import { ArrowUpRight, Database, Download, KeyRound, LogOut, RefreshCw, Shield, Upload } from 'lucide-react'
import { type Backup, csv, downloadFile, exportJson, parseBackup } from '../core/backup'
import { cloudSchema, preferencesSchema, type CloudSettings, type Job, type Preferences, type WorkRecord } from '../core/model'
import { type Connection, type LocalData } from '../core/store'
import { dayAt, localInput } from '../core/time'
import { Jobs } from './Analysis'
import { browserRemindersSupported } from './EndTime'
import { Brand, Modal, Notice } from './common'
import { TransferButton, TransferLogin } from './Transfer'

const blank: Connection = { client: '', email: '', book: '', project: '', pickerKey: '' }
export function Login({ connection, busy, error, ready, connect, transfer, cancelTransfer }: {
  connection: Connection | null; busy: boolean; error: string; ready: boolean; connect: (connection: Connection) => void
  transfer: string | null; cancelTransfer: () => void
}) {
  const [editing, setEditing] = useState(!connection)
  return <div className="login-layout">
    <main className="login-main">
      <Brand/>
      <div className="login-content">
        <span className="login-icon"><KeyRound size={25}/></span>
        <h1>CraftLog にログイン</h1>
        <p>本人の Google アカウントで、制作時間の計測と記録を始めます。</p>
        {error && <Notice error>{error}</Notice>}
        {transfer !== null ? <TransferLogin key={transfer} token={transfer} connect={connect}
          disabled={busy || !ready} busy={busy} cancel={cancelTransfer}/> : editing ? <form className="form-stack login-form" onSubmit={e => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          connect(Object.fromEntries(Object.keys(blank).map(key => [key, String(form.get(key) ?? '')])) as Connection)
        }}>
          <label>本人の Google メールアドレス<input name="email" type="email" autoComplete="email" required defaultValue={connection?.email}/></label>
          <label>CraftLog 専用スプレッドシートID<input name="book" required defaultValue={connection?.book} autoComplete="off" spellCheck={false}/></label>
          <label>OAuth ウェブクライアントID<input name="client" required defaultValue={connection?.client} autoComplete="off" spellCheck={false}/></label>
          <div className="two-fields"><label>Cloud プロジェクト番号<input name="project" required defaultValue={connection?.project} inputMode="numeric"/></label>
            <label>Picker のブラウザ API キー<input name="pickerKey" required defaultValue={connection?.pickerKey} autoComplete="off" spellCheck={false}/></label></div>
          <button className="primary google-button" disabled={busy || !ready}><span>G</span>{busy ? '接続しています…' : 'Google でログイン'}</button>
          {connection && <button type="button" className="quiet" onClick={() => setEditing(false)}>保存済みの接続設定を使用</button>}
        </form> : <>
          <button className="primary google-button" disabled={busy || !ready} onClick={() => connection && connect(connection)}>
            <span>G</span>{busy ? '接続しています…' : 'Google でログイン'}</button>
          <button className="quiet login-edit" onClick={() => setEditing(true)}>接続先の設定を開く <ArrowUpRight size={15}/></button>
        </>}
        <div className="login-note"><Shield size={16}/>初回接続後は、信頼済み端末でオフライン計測できます。</div>
      </div>
    </main>
    <aside className="login-art" aria-label="CraftLog の対象">
      <div className="login-grid"/><div className="login-orbit orbit-a"/><div className="login-orbit orbit-b"/>
      <div className="art-content">
        <span>制作記録</span>
        <strong>作業時間を、<br/>次の見積もりに。</strong>
        <div className="art-tags"><span><i/>手芸制作</span><span><i/>デジタルコンテンツ制作</span></div>
      </div>
    </aside>
  </div>
}

export function Settings({ data, records, cloud, connection, jobs, changePreferences, saveCloud, requestBackup,
  restore, logout, connect, refresh, syncLabel, connected, install }: {
  data: LocalData; records: WorkRecord[]; cloud: CloudSettings; connection: Connection; jobs: Job[];
  changePreferences: (config: Preferences) => Promise<boolean>; saveCloud: (config: CloudSettings) => Promise<boolean>;
  requestBackup: () => void; restore: (backup: Backup, mode: 'merge' | 'snapshot' | 'replace') => Promise<boolean>;
  logout: () => void; connect: () => void; refresh: () => void; syncLabel: string; connected: boolean; install?: () => void;
}) {
  const [backup, setBackup] = useState<Backup | null>(null)
  const [restoreMode, setRestoreMode] = useState<'merge' | 'snapshot' | 'replace'>('merge')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [askLogout, setAskLogout] = useState(false)
  const [remind, setRemind] = useState(data.preferences.reminder)
  const [notify, setNotify] = useState(!!data.preferences.browserReminder && browserRemindersSupported() && Notification.permission === 'granted')
  const shown = new Set<string>()
  const errors = [...data.errors, ...data.cloudErrors].sort((a, b) => b.at - a.at).filter(({ message }) => {
    if (!message.startsWith('掲示板取込　')) return true
    if (shown.has(message)) return false
    shown.add(message)
    return true
  })
  return <>
    <div className="page-head wrap"><div><h1>設定</h1><p>Google 接続、表示、レポート、バックアップを管理します。</p></div>
      <TransferButton connection={connection}/>
    </div>
    {message && <Notice>{message}</Notice>}{error && <Notice error>{error}</Notice>}
    <div className="settings-grid">
      <section className="panel chart"><h2><Shield size={19}/>Google と同期</h2>
        <dl className="settings-list">
          <div><dt>本人アカウント</dt><dd>{connection.email}</dd></div>
          <div><dt>接続状態</dt><dd>{syncLabel}</dd></div>
          <div><dt>最終同期（JST）</dt><dd>{data.synced ? localInput(data.synced).replace('T', ' ') : '未同期'}</dd></div>
          <div><dt>未同期</dt><dd>{data.pending.length} 件</dd></div>
        </dl>
        <div className="row wrap"><button className="secondary" onClick={connected ? refresh : connect}>
          <RefreshCw size={16}/>{connected ? '今すぐ同期' : 'Google に再接続'}</button>
          <button className="quiet" onClick={() => setAskLogout(true)}><LogOut size={16}/>ログアウト</button></div>
        <p>保存先を変更する場合はログアウトし、ログイン画面の接続設定を開きます。</p>
      </section>
      <section className="panel chart"><h2>端末の設定</h2>
        <form className="form-stack" onSubmit={async e => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          setMessage(''); setError('')
          let browserReminder = false
          if (remind && notify) {
            try { browserReminder = await Notification.requestPermission() === 'granted' } catch { /* Keep in-app reminders. */ }
            if (!browserReminder) {
              setNotify(false)
              setError('ブラウザの通知が許可されなかったため、アプリ内だけでお知らせします。')
            }
          }
          const result = preferencesSchema.safeParse({ theme: form.get('theme'), hours: Number(form.get('hours')),
            clock: form.get('clock'), reminder: remind, browserReminder, reminderHours: Number(form.get('minutes')) / 60 })
          if (result.success && await changePreferences(result.data)) setMessage('端末の設定を保存しました。')
        }}>
          <button type="button" className="secondary" onClick={e => {
            const minutes = e.currentTarget.form?.elements.namedItem('minutes')
            if (minutes instanceof HTMLInputElement) minutes.value = '30'
            setRemind(true)
            setNotify(browserRemindersSupported())
            setMessage('30分ごとの作業確認を選択しました。「端末設定を保存」を押してください。')
          }}>30分ごとの作業確認を設定</button>
          <div className="two-fields">
            <label>外観<select name="theme" defaultValue={data.preferences.theme}><option value="system">端末設定に連動</option><option value="light">ライト</option><option value="dark">ダーク</option></select></label>
            <label>自動同期間隔（時間）<input name="hours" type="number" min="1" max="72" required defaultValue={data.preferences.hours}/></label>
            <label>タイマー形式<select name="clock" defaultValue={data.preferences.clock}><option value="clock">00:00:00</option><option value="units">時・分・秒</option></select></label>
            <label>停止忘れの確認まで（分）<input name="minutes" type="number" min="15" max="1440" step="15" required defaultValue={data.preferences.reminderHours * 60}/></label>
          </div>
          <small className="muted">15分単位で設定できます。休憩を除いた計測時間がこの長さに達すると、保存前に終了時刻を確認します。自動停止はしません。</small>
          <label className="check"><input type="checkbox" checked={remind} onChange={e => setRemind(e.target.checked)}/>アプリ内の停止忘れ通知を表示</label>
          {remind && browserRemindersSupported() && <label className="check"><input type="checkbox" checked={notify}
            onChange={e => setNotify(e.target.checked)}/>ブラウザにも通知する（作業・休憩共通、案件名は非表示）</label>}
          <small className="muted">アプリを閉じている間や端末のスリープ中は通知が届かないことがあります。再び開いたときに計測時間を確認します。</small>
          <div className="row wrap"><button className="primary">端末設定を保存</button>{install && <button type="button" className="secondary" onClick={install}>アプリをインストール</button>}</div>
        </form>
      </section>
      <section className="panel chart"><h2>レポートと保存先</h2>
        <form key={JSON.stringify(cloud)} className="form-stack" onSubmit={async e => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          const value = cloudSchema.safeParse({ weekly: form.has('weekly'), monthly: form.has('monthly'),
            reportsFolder: String(form.get('reportsFolder') ?? '').trim(), backupsFolder: String(form.get('backupsFolder') ?? '').trim() })
          setError(value.success ? '' : '保存先にはフォルダIDを入力してください。')
          if (value.success && await saveCloud(value.data)) setMessage('レポート設定を端末に保存しました。同期後に反映されます。')
        }}>
          <label>レポート保存フォルダID<input name="reportsFolder" defaultValue={cloud.reportsFolder} spellCheck={false}/></label>
          <label>バックアップ保存フォルダID<input name="backupsFolder" defaultValue={cloud.backupsFolder} spellCheck={false}/></label>
          <div className="row wrap"><label className="check"><input type="checkbox" name="weekly" defaultChecked={cloud.weekly}/>週次を自動生成</label>
            <label className="check"><input type="checkbox" name="monthly" defaultChecked={cloud.monthly}/>月次を自動生成</label></div>
          <small className="muted">空欄の場合、初期設定時に作成した非公開フォルダを使用します。</small>
          <button className="primary">レポート設定を保存</button>
        </form>
      </section>
      <section className="panel chart"><h2><Database size={19}/>バックアップとデータ移行</h2>
        <p>Google ドライブのバックアップには、端末だけにある変更や計測中のタイマーが含まれません。</p>
        <div className="row wrap">
          <button className="secondary" onClick={() => exportJson(data, connection.book)}><Download size={16}/>JSON 出力</button>
          <button className="secondary" onClick={() => downloadFile('CraftLog_' + dayAt() + '.csv', csv(records), 'text/csv;charset=utf-8')}><Download size={16}/>CSV 出力</button>
          <label className="upload"><Upload size={16}/>JSON 取り込み<input type="file" accept=".json,application/json" aria-label="JSON 取り込み" onChange={async e => {
            const input = e.currentTarget
            const file = input.files?.[0]
            input.value = ''
            if (!file) return
            try {
              setError('')
              if (file.size > 50_000_000) throw new Error('ファイルは50 MBまで読み込めます。')
              setBackup(parseBackup(await file.text(), connection.book)); setRestoreMode('merge')
            } catch (cause) { setError(cause instanceof Error ? cause.message : '取り込めませんでした。') }
          }}/></label>
          <button className="secondary" onClick={requestBackup}>Drive にバックアップ</button>
        </div>
        <Jobs jobs={jobs.filter(j => j.task === 'backup')}/>
      </section>
    </div>
    <section className="panel chart"><h2>エラー履歴</h2>
      {!errors.length ? <p>記録されたエラーはありません。</p> : <ul className="error-list">
        {errors.slice(0, 30).map((item, i) =>
          <li key={i}><time>{localInput(item.at).replace('T', ' ')}</time> {item.message}</li>)}</ul>}
    </section>
    {askLogout && <Modal title="この端末からログアウトしますか" onClose={() => setAskLogout(false)}>
      <p>ログアウト後は本人の再認証までデータを表示できません。未同期の変更 {data.pending.length} 件と計測状態 {data.timers.length} 件はこの端末に保存されます。</p>
      <div className="dialog-actions"><button className="secondary" onClick={() => setAskLogout(false)}>キャンセル</button><button className="primary" onClick={logout}>ログアウト</button></div>
    </Modal>}
    {backup && <Modal title="JSON バックアップを復元" onClose={() => setBackup(null)}>
      <p>{localInput(backup.exported).replace('T', ' ')} に作成 · 操作 {backup.events.filter(e => e.kind === 'record').length} 件 · 計測状態 {backup.timers.length} 件</p>
      <p>現在の端末データを先に JSON で保存します。復元は制作実績と端末の計測状態に適用します。</p>
      <label>復元範囲<select value={restoreMode} onChange={e => setRestoreMode(e.target.value as typeof restoreMode)}>
        <option value="merge">履歴を統合</option><option value="snapshot">バックアップの内容に戻す（対象の記録のみ）</option>
        <option value="replace">バックアップの内容に戻す（対象外の記録は削除）</option>
      </select></label>
      <div className="dialog-actions"><button className="secondary" onClick={() => setBackup(null)}>キャンセル</button>
        <button className={restoreMode === 'replace' ? 'danger' : 'primary'} onClick={async () => {
          if (await restore(backup, restoreMode)) { setBackup(null); setMessage('復元内容を端末に保存しました。') }
        }}>復元する</button></div>
    </Modal>}
  </>
}

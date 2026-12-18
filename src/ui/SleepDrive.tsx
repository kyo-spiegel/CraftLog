import { useEffect, useState } from 'react'
import { authorizeFile, type Session } from '../google'
import type { Connection } from '../core/store'
import type { Rest } from '../core/rest'
import { checkFolder, uploadSleep } from '../sleepReports'
import { Notice } from './common'

export function SleepDrive({ open, session, connection, state, update, reconnect }: {
  open:boolean; session:Session|null; connection:Connection; state:Rest
  update:(fn:(old:Rest)=>Rest)=>Promise<boolean>; reconnect:()=>void
}) {
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const {drive, history} = state
  const count = history.length
  const pending = count - (drive?.synced ?? 0)
  async function choose() {
    if (!session) return
    setBusy(true)
    try {
      const folder = await authorizeFile(connection,session,true)
      await checkFolder(folder,session.token)
      const device = drive?.device ?? crypto.randomUUID()
      if (!await update(old => ({...old, drive:{ folder,device,synced:0 }}))) throw new Error('設定を保存できませんでした。')
      setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '保存先を確認してください。') }
    finally { setBusy(false) }
  }
  useEffect(() => {
    if (!session || !drive || !pending || busy || error) return
    setBusy(true)
    const send = async () => {
      await uploadSleep(history,drive,session.token)
      if (!await update(old => old.drive?.folder === drive.folder ? {...old,drive:{...drive,synced:count}} : old))
        throw new Error('端末への保存に失敗しました。')
    }
    const task = navigator.locks ? navigator.locks.request('craftlog-sleep-'+drive.device,send) : send()
    void task.catch(cause => setError(cause instanceof Error ? cause.message : '保存できませんでした。')).finally(()=>setBusy(false))
  },[session,drive,pending,busy,error,history,count,update])
  if (!open) return null
  return <section className="panel form-stack">
    <h2>睡眠・休憩レポート</h2>
    <small>終了日を基準に、この端末の睡眠と休憩を週次・月次のGoogleドキュメントにまとめます。レポート本文は自動更新されます。</small>
    {drive ? <a className="text-link" target="_blank" rel="noreferrer" href={'https://drive.google.com/drive/folders/'+drive.folder}>睡眠記録フォルダを開く</a>
      : <small>本人専用の「睡眠記録」フォルダを選ぶと、過去の履歴も自動保存します。</small>}
    {drive && <strong>{busy ? '保存中…' : pending ? '保存待ち '+pending+'件' : '保存済み '+count+'件'}</strong>}
    {error && <Notice error>{error}</Notice>}
    {!session ? <button className="secondary" onClick={reconnect}>Google に再接続</button> :
      <div className="row wrap">
        {error && drive && <button className="primary" disabled={busy} onClick={()=>setError('')}>再試行</button>}
        {(!drive || error) && <button className="secondary" disabled={busy} onClick={choose}>睡眠記録フォルダを選択</button>}
        {drive && <button className="quiet" disabled={busy} onClick={()=>{ void update(old=>({...old,drive:{...drive,synced:0}})); setError('') }}>全期間を再生成</button>}
      </div>}
  </section>
}

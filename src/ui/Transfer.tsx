import { useEffect, useState } from 'react'
import { QrCode } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { Connection } from '../core/store'
import { createTransfer, openTransfer } from '../transfer'
import { Modal, Notice } from './common'

export function TransferButton({ connection }: { connection: Connection }) {
  const [show, setShow] = useState(false)
  return <>
    <button className="primary transfer-button" onClick={() => setShow(true)}>
      <QrCode size={18}/>スマホ用QRコードを表示
    </button>
    {show && <Modal title="スマホに接続設定を引き継ぐ" onClose={() => setShow(false)}>
      <TransferCode connection={connection}/>
    </Modal>}
  </>
}

function TransferCode({ connection }: { connection: Connection }) {
  const [qr, setQr] = useState<Awaited<ReturnType<typeof createTransfer>> | null>()
  const [failed, setFailed] = useState(false)
  // Settings is re-rendered on every clock tick and sync. Generate only when the dialog opens.
  useEffect(() => {
    let active = true
    let timeout: number
    createTransfer(connection).then(value => {
      if (!active) return
      setQr(value)
      timeout = window.setTimeout(() => setQr(null), value.expires - Date.now())
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false; clearTimeout(timeout) }
  }, [connection.email, connection.book, connection.client, connection.project, connection.pickerKey])
  if (failed) return <Notice error>QRコードを作成できません。接続設定とブラウザを確認してください。</Notice>
  if (!qr) return <Notice>{qr === null ? '有効期限を過ぎました。閉じてからもう一度表示してください。' : 'QRコードを作成しています…'}</Notice>
  const url = new URL(import.meta.env.BASE_URL + 'connect.html', location.origin).href + qr.fragment
  return <div className="transfer-code">
    <p>スマホのカメラで読み取り、Chrome で開いてください。</p>
    <QRCodeSVG role="img" aria-label="接続設定のQRコード" value={url} size={360} level="M" marginSize={4}/>
    <div className="transfer-pin">スマホに入力する確認コード
      <strong>{qr.code.slice(0, 4)} {qr.code.slice(4)}</strong>
    </div>
    <p>有効期限は10分です。入力後にスマホで Google にログインしてください。</p>
    <small>QRコードと確認コードは共有せず、読み取り後は画面を閉じてください。</small>
  </div>
}

export function TransferLogin({ token, connect, disabled, busy, cancel }: {
  token: string; connect: (connection: Connection) => void; disabled: boolean; busy: boolean; cancel: () => void
}) {
  const [connection, setConnection] = useState<Connection>()
  const [decoding, setDecoding] = useState(false)
  const [error, setError] = useState('')
  return <div className="form-stack">
    {connection ? <>
      <Notice>接続設定を読み込みました。次のアカウントでログインしてください。</Notice>
      <strong className="transfer-account">{connection.email}</strong>
      <button className="primary google-button" disabled={disabled} onClick={() => connect(connection)}>
        <span>G</span>{busy ? '接続しています…' : 'Google でログイン'}
      </button>
    </> : <form className="form-stack" onSubmit={async event => {
      event.preventDefault()
      const input = event.currentTarget.elements.namedItem('pin') as HTMLInputElement
      setDecoding(true); setError('')
      try { setConnection(await openTransfer(token, input.value)) }
      catch (cause) {
        setError(cause instanceof Error && cause.name === 'Error' ? cause.message : 'QRコードを読み直してください。')
        input.value = ''
      } finally { setDecoding(false) }
    }}>
      <h2>接続設定の引き継ぎ</h2>
      <p>自分のPCで表示したQRコードを使い、その下にある8桁の数字を入力してください。</p>
      <label>確認コード<input name="pin" className="transfer-input" inputMode="numeric" pattern="[0-9]{8}"
        autoComplete="off" required maxLength={8} placeholder="8桁の数字" readOnly={decoding}/></label>
      {error && <Notice error>{error}</Notice>}
      <button className="primary" disabled={decoding}>{decoding ? '確認中…' : '接続設定を読み込む'}</button>
    </form>}
    <button className="quiet" disabled={busy} onClick={cancel}>通常のログインに戻る</button>
  </div>
}

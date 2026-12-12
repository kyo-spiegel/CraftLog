import { z } from 'zod'
import { eventSchema, projectSchema, jobSchema, errorSchema, type LedgerEvent, type Project } from './core/model'
import { signatures, tables } from './core/layout'
import { mergeEvents, materialize } from './core/ledger'
import { getProfile, updateProfile, type Connection, type Trust } from './core/store'

const scope = 'https://www.googleapis.com/auth/drive.file'
const identity = z.object({ sub: z.string().regex(/^\d{1,40}$/), email: z.email(), email_verified: z.literal(true) })
export type Session = { token: string; expires: number; user: z.infer<typeof identity> }
type Token = { access_token?: string; expires_in?: string | number; scope?: string; error?: string }
type BrowserGoogle = {
  google?: { accounts?: { oauth2: {
    initTokenClient(options: { client_id: string; scope: string; include_granted_scopes: boolean; login_hint: string;
      callback: (result: Token) => void; error_callback: () => void }): { requestAccessToken(options: { prompt: string }): void }
  } }; picker?: PickerApi };
  gapi?: { load(name: string, opt: { callback: () => void; onerror: () => void }): void }
}
interface PickerApi {
  DocsView: new (id: string) => { setMode(mode: string): object }
  ViewId: { SPREADSHEETS: string }; DocsViewMode: { LIST: string }
  PickerBuilder: new () => {
    addView(view: object): ReturnTypeBuilder; setOAuthToken(token: string): ReturnTypeBuilder;
    setDeveloperKey(key: string): ReturnTypeBuilder; setAppId(id: string): ReturnTypeBuilder;
    setOrigin(url: string): ReturnTypeBuilder; setLocale(locale: string): ReturnTypeBuilder;
    setCallback(callback: (data: { action: string; docs?: { id: string }[] }) => void): ReturnTypeBuilder;
    build(): { setVisible(value: boolean): void }
  }
}
type ReturnTypeBuilder = InstanceType<PickerApi['PickerBuilder']>
const globals = () => window as unknown as BrowserGoogle
const scripts = new Map<string, Promise<void>>()
function script(url: string) {
  const loaded = scripts.get(url)
  if (loaded) return loaded
  const loading = new Promise<void>((resolve, reject) => {
    const element = document.createElement('script')
    element.src = url
    element.async = true
    element.onload = () => resolve()
    element.onerror = () => {
      scripts.delete(url)
      element.remove()
      reject(new Error('Google の認証ライブラリを読み込めません。通信を確認してください。'))
    }
    document.head.append(element)
  })
  scripts.set(url, loading)
  return loading
}
export const loadLogin = () => script('https://accounts.google.com/gsi/client')
let pickerLoading: Promise<void> | undefined
function loadPicker() {
  pickerLoading ??= script('https://apis.google.com/js/api.js').then(() => new Promise<void>((resolve, reject) => {
    const gapi = globals().gapi
    if (!gapi) return reject(new Error('Google Picker を利用できません。'))
    gapi.load('picker', { callback: resolve, onerror: () => reject(new Error('Google Picker を読み込めません。')) })
  })).catch(error => { pickerLoading = undefined; throw error })
  return pickerLoading
}
export function validateConnection(form: Connection): Connection {
  const connection = { client: form.client.trim(), email: form.email.trim().toLowerCase(),
    book: form.book.trim(), project: form.project.trim(), pickerKey: form.pickerKey.trim() }
  if (!/^\d+[\w-]*\.apps\.googleusercontent\.com$/.test(connection.client) || !z.email().safeParse(connection.email).success ||
    !/^[\w-]{15,130}$/.test(connection.book) || !/^\d{5,20}$/.test(connection.project) ||
    !/^[\w-]{20,100}$/.test(connection.pickerKey)) {
    throw new Error('初期設定の値を確認してください。保存先にはスプレッドシートIDを入力します。')
  }
  return connection
}
export class GoogleError extends Error {
  constructor(amount: number) {
    super(amount === 401 ? 'Google への再接続が必要です。' :
      amount === 403 || amount === 404 ? 'CraftLog 専用表にアクセスできません。共有設定とファイル選択を確認してください。' :
        amount === 429 || amount >= 500 ? 'Google 側で一時的に同期できません。自動で再試行します。' :
          'Google との通信に失敗しました。')
    this.status = amount
  }
  status: number
}
async function api<T>(url: string, token: string, options: RequestInit = {}) {
  let response: Response
  try {
    response = await fetch(url, { ...options, cache: 'no-store', credentials: 'omit', redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: { Authorization: 'Bearer ' + token, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    })
  } catch { throw new GoogleError(0) }
  if (!response.ok) throw new GoogleError(response.status)
  return await response.json() as T
}
export function requestSession(connection: Connection): Promise<Session> {
  return new Promise<Token>((resolve, reject) => {
    const oauth = globals().google?.accounts?.oauth2
    if (!oauth) return reject(new Error('Google の読み込み中です。通信を確認して、もう一度お試しください。'))
    const client = oauth.initTokenClient({
      client_id: connection.client, scope: 'openid email ' + scope, include_granted_scopes: false,
      login_hint: connection.email, callback: resolve,
      error_callback: () => reject(new Error('Google のログイン画面を開けなかったか、閉じられました。')),
    })
    client.requestAccessToken({ prompt: 'select_account' })
  }).then(async response => {
    const lifetime = Number(response.expires_in)
    if (response.error || !response.access_token || !Number.isFinite(lifetime) || lifetime < 60 ||
      !response.scope?.split(/\s+/).includes(scope)) {
      throw new Error('Google から必要な権限が許可されませんでした。')
    }
    const user = identity.safeParse(await api('https://openidconnect.googleapis.com/v1/userinfo', response.access_token))
    if (!user.success || user.data.email.toLowerCase() !== connection.email) {
      throw new Error('許可された Google アカウントでログインしてください。')
    }
    return { token: response.access_token, expires: Date.now() + (lifetime - 30) * 1000, user: user.data }
  })
}
async function authorizeFile(connection: Connection, session: Session) {
  await loadPicker()
  const picker = globals().google?.picker
  if (!picker) throw new Error('Google Picker を利用できません。')
  await new Promise<void>((resolve, reject) => {
    const view = new picker.DocsView(picker.ViewId.SPREADSHEETS).setMode(picker.DocsViewMode.LIST)
    const dialog = new picker.PickerBuilder().addView(view).setOAuthToken(session.token)
      .setDeveloperKey(connection.pickerKey).setAppId(connection.project).setOrigin(location.origin).setLocale('ja')
      .setCallback(data => {
        if (data.action === 'cancel') reject(new Error('ファイルの選択が取り消されました。'))
        if (data.action === 'picked') {
          if (data.docs?.[0]?.id === connection.book) resolve()
          else reject(new Error('初期設定で指定した CraftLog 専用表を選んでください。'))
        }
      }).build()
    dialog.setVisible(true)
  })
}
const sheetsUrl = (book: string) => 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(book) + '/values'
type Cells = { values?: string[][] }
const values = (book: string, table: string, token: string) =>
  api<Cells>(sheetsUrl(book) + '/' + encodeURIComponent(table + '!A1:C2'), token)

export async function verifyBook(connection: Connection, session: Session) {
  let rows: Cells
  try { rows = await values(connection.book, tables.identity, session.token) }
  catch (error) {
    if (!(error instanceof GoogleError) || ![403, 404].includes(error.status)) throw error
    await authorizeFile(connection, session)
    rows = await values(connection.book, tables.identity, session.token)
  }
  if (rows.values?.[0]?.join('|') !== signatures.Identity.join('|') ||
    rows.values[1]?.[0] !== 'craftlog-1' || rows.values[1]?.[1]?.toLowerCase() !== session.user.email.toLowerCase() ||
    rows.values[1]?.[2] !== connection.book) throw new Error('本人が初期化した CraftLog 専用表を指定してください。')
  await verifyPrivate(connection.book, session.token)
}
async function verifyPrivate(book: string, token: string) {
  const { ownedByMe, shared, capabilities } = await api<{ ownedByMe?: boolean; shared?: boolean; capabilities?: { canEdit?: boolean } }>(
    'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(book) + '?fields=ownedByMe,shared,capabilities(canEdit)', token)
  if (ownedByMe !== true || shared !== false || capabilities?.canEdit !== true) {
    throw new Error('CraftLog 専用表は本人所有にし、Google ドライブの共有を「制限付き」にしてください。')
  }
}
function decode<T>(raw: Cells, schema: z.ZodType<T>, table: keyof typeof signatures) {
  if (raw.values?.[0]?.join('|') !== signatures[table].join('|')) throw new Error('専用表の構成を確認してください。')
  try {
    return raw.values.slice(1).filter(row => row.length > 0).map(([id, json]) => {
      const item = schema.parse(JSON.parse(json))
      if (table !== 'Errors' && (item as { id?: string }).id !== id) throw new Error()
      return item
    })
  } catch { throw new Error('専用表の保存データを読み込めません。表を直接編集した場合は構成を確認してください。') }
}
async function pull(book: string, token: string) {
  const query = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' })
  for (const table of [tables.log, tables.catalog, tables.jobs, tables.errors]) query.append('ranges', table + '!A:B')
  const { valueRanges: ranges } = await api<{ valueRanges: Cells[] }>(sheetsUrl(book) + ':batchGet?' + query, token)
  return { events: mergeEvents(decode(ranges[0], eventSchema, 'Events')), catalog: decode(ranges[1], projectSchema, 'Catalog'),
    jobs: decode(ranges[2], jobSchema, 'Jobs'), cloudErrors: decode(ranges[3], errorSchema, 'Errors') }
}
async function append(book: string, token: string, events: LedgerEvent[]) {
  const values = events.map(event => [event.id, JSON.stringify(event)])
  if (values.some(row => row[1].length > 48_000)) throw new Error('保存できる長さを超えた記録があります。履歴を確認してください。')
  await api(sheetsUrl(book) + '/Events!A:B:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
    token, { method: 'POST', body: JSON.stringify({ values }) })
}
export async function sync(connection: Connection, session: Session, trust: Trust) {
  const run = async () => {
    if (session.user.sub !== trust.sub || Date.now() >= session.expires) throw new GoogleError(401)
    const local = await getProfile(trust)
    await verifyPrivate(connection.book, session.token)
    let remote = await pull(connection.book, session.token)
    const remoteIds = new Set(remote.events.map(e => e.id))
    const pendingIds = new Set(local.pending)
    const all = mergeEvents(local.events, remote.events)
    materialize(all)
    const pending = all.filter(e => pendingIds.has(e.id) && !remoteIds.has(e.id))
    for (let i = 0; i < pending.length; i += 30) {
      await getProfile(trust)
      await append(connection.book, session.token, pending.slice(i, i + 30))
    }
    if (pending.length) remote = await pull(connection.book, session.token)
    const confirmed = new Set(remote.events.map(e => e.id))
    return updateProfile(trust, current => {
      const events = mergeEvents(current.events, remote.events)
      materialize(events)
      const catalog = new Map<string, Project>(current.catalog.map(project => [project.id, { ...project, state: 'excluded' }]))
      for (const project of remote.catalog) catalog.set(project.id, project)
      return { ...current, events, catalog: [...catalog.values()], jobs: remote.jobs, cloudErrors: remote.cloudErrors,
        pending: current.pending.filter(id => !confirmed.has(id)), synced: Date.now(), failed: 0, retryAt: 0, initialSync: true }
    })
  }
  return navigator.locks ? navigator.locks.request('craftlog-sync:' + trust.key, run) : run()
}

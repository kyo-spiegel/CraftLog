import { defaultPreferences, type AppError, type Job, type LedgerEvent, type Preferences, type Project, type Timer, uuid } from './model'

export type Connection = { client: string; email: string; book: string; project: string; pickerKey: string }
export type Trust = { key: string; sub: string; nonce: string }
export type LocalData = {
  rest?: import('./rest').Rest
  catalog: Project[]; timers: Timer[]; events: LedgerEvent[]; pending: string[];
  jobs: Job[]; errors: AppError[]; cloudErrors: AppError[]; preferences: Preferences;
  synced: number; failed: number; retryAt: number; initialSync: boolean
}
export const emptyData = (): LocalData => ({
  catalog: [], timers: [], events: [], pending: [], jobs: [], errors: [], cloudErrors: [],
  preferences: { ...defaultPreferences }, synced: 0, failed: 0, retryAt: 0, initialSync: false,
})
let opening: Promise<IDBDatabase> | undefined
const appPath = import.meta.env?.BASE_URL ?? '/'
function database() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('craftlog:' + appPath, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('data')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('この端末の保存領域を開けませんでした。'))
  })
  return opening
}
type Values = Map<IDBValidKey, unknown>
async function transaction<R>(keys: string[], write: boolean,
  apply: (values: Values, store: IDBObjectStore) => R) {
  const db = await database()
  return new Promise<R>((resolve, reject) => {
    const tx = db.transaction('data', write ? 'readwrite' : 'readonly')
    const store = tx.objectStore('data')
    const values: Values = new Map()
    let result: R
    let error: unknown
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(error ?? new Error('端末への保存に失敗しました。空き容量を確認してください。'))
    for (const key of keys) {
      const read = store.get(key)
      read.onsuccess = () => {
        values.set(key, read.result)
        if (values.size !== keys.length) return
        try { result = apply(values, store) }
        catch (cause) { error = cause; tx.abort() }
      }
    }
  })
}
const profileKey = (trust: Trust) => 'owner:' + trust.key
export const loadDevice = () => transaction(['connection', 'trust'], false, values => ({
  connection: (values.get('connection') ?? null) as Connection | null,
  trust: (values.get('trust') ?? null) as Trust | null,
}))
export const getProfile = (trust: Trust) => transaction(['trust', profileKey(trust)], false, values => {
  assertSession(values, trust)
  return (values.get(profileKey(trust)) ?? emptyData()) as LocalData
})
export const activateDevice = (connection: Connection, sub: string) => {
  const trust = { key: sub + ':' + connection.book, sub, nonce: uuid() }
  return transaction(['connection', 'trust', 'pins'], true, (values, store) => {
    const pins = (values.get('pins') ?? {}) as Record<string, string>
    if (pins[connection.book] && pins[connection.book] !== sub) throw new Error('この接続先に登録された Google アカウントと一致しません。')
    store.put({ ...pins, [connection.book]: sub }, 'pins')
    store.put(connection, 'connection')
    store.put(trust, 'trust')
    return trust
  })
}
export const lockDevice = () => transaction(['trust'], true, (_, store) => { store.delete('trust') })
function assertSession(values: Values, trust: Trust) {
  if ((values.get('trust') as Trust | undefined)?.nonce !== trust.nonce) throw new Error('この端末の接続状態が変更されました。')
}
export const updateProfile = (trust: Trust, update: (data: LocalData) => LocalData) =>
  transaction(['trust', profileKey(trust)], true, (values, store) => {
    assertSession(values, trust)
    const data = update((values.get(profileKey(trust)) ?? emptyData()) as LocalData)
    store.put(data, profileKey(trust))
    return data
  })

export function addEvents(data: LocalData, events: LedgerEvent[]): LocalData {
  return { ...data, events: [...data.events, ...events], pending: [...data.pending, ...events.map(e => e.id)] }
}

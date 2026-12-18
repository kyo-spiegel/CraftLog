import { api } from './google'
import type { Rest } from './core/rest'
import { dayAt, formatTime, localInput, monday, monthStart } from './core/time'

const files = 'https://www.googleapis.com/drive/v3/files'
const doc = 'application/vnd.google-apps.document'
export async function checkFolder(id: string, token: string) {
  if (!/^[\w-]+$/.test(id)) throw new Error('保存先を選び直してください。')
  const folder = await api<{name:string; mimeType:string; shared:boolean; ownedByMe:boolean; trashed:boolean}>(
    files + '/' + id + '?fields=name,mimeType,shared,ownedByMe,trashed', token)
  if (folder.mimeType !== 'application/vnd.google-apps.folder' || folder.name !== '睡眠記録' ||
    folder.shared !== false || !folder.ownedByMe || folder.trashed !== false)
    throw new Error('本人所有で共有していない「睡眠記録」フォルダを選んでください。')
}

export function reports(history: Rest['history'], synced: number) {
  const groups = new Map<string, Rest['history']>()
  for (const [i, item] of history.entries()) {
    const day = dayAt(item.end)
    for (const key of ['週次 ' + monday(day), '月次 ' + monthStart(day).slice(0, 7)]) {
      if (i < history.length - synced && !groups.has(key)) groups.set(key, [])
      groups.get(key)?.push(item)
    }
  }
  return [...groups].map(([key, rows]) => {
    const name = 'CraftLog ' + key + ' 睡眠・休憩レポート'
    const date = (ms: number) => localInput(ms).replace('T',' ')
    const section = (kind: 'sleep' | 'break', label: string) => {
      const entries = rows.filter(r => r.kind === kind)
      const total = entries.reduce((sum, row) => sum + row.seconds, 0)
      return ['', label + '　' + entries.length + '回　合計 ' + formatTime(total) +
        (entries.length ? '　1回平均 ' + formatTime(Math.round(total / entries.length)) : ''),
        ...entries.map(row => date(row.start) + ' 〜 ' + date(row.end) + '　' + formatTime(row.seconds) +
          (row.missedAt ? '　' + row.reason + '（未回答の確認予定 ' + date(row.missedAt) + '）' : ''))]
    }
    const body = [name, '終了日で集計（日本時間） · この端末の保存済み記録',
      ...section('sleep','睡眠'), ...section('break','休憩')].join('\n')
    return { key, name, body }
  })
}

export async function uploadSleep(history: Rest['history'], drive: NonNullable<Rest['drive']>, token: string) {
  const { folder, device, synced } = drive
  await checkFolder(folder, token)
  for (const report of reports(history, synced)) {
    const key = device + '-' + report.key
    const q = "'" + folder + "' in parents and trashed=false and appProperties has { key='craftSleep' and value='" + key + "' }"
    const result = await api<{files:{id:string; shared:boolean; ownedByMe:boolean; mimeType:string}[]}>(
      files + '?' + new URLSearchParams({ q, fields:'files(id,shared,ownedByMe,mimeType)' }), token)
    const old = result.files[0]
    if (result.files.length > 1 || old && (old.shared !== false || !old.ownedByMe || old.mimeType !== doc))
      throw new Error('睡眠レポートの重複または共有設定を確認してください。')
    const metadata = old ? { mimeType: doc } : { name: report.name, parents:[folder], mimeType:doc, appProperties:{craftSleep:key} }
    const boundary = 'craft' + crypto.randomUUID()
    const body = ['--' + boundary, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(metadata),
      '--' + boundary, 'Content-Type: text/plain; charset=UTF-8', '', report.body, '--' + boundary + '--', ''].join('\r\n')
    const path = 'https://www.googleapis.com/upload/drive/v3/files' + (old ? '/' + old.id : '')
    const saved = await api<{id:string; parents:string[]; mimeType:string}>(path + '?uploadType=multipart&fields=id,parents,mimeType',
      token, { method: old ? 'PATCH' : 'POST', body }, 'multipart/related; boundary=' + boundary)
    if (!saved.id || !saved.parents?.includes(folder) || saved.mimeType !== doc) throw new Error('保存結果を確認できませんでした。')
  }
}

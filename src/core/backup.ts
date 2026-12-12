import { z } from 'zod'
import { daySchema, eventSchema, projectSchema, timerSchema, type LedgerEvent, type WorkRecord } from './model'
import { materialize, mergeEvents } from './ledger'
import { recordChange } from './timer'
import { dayAt, localInput } from './time'
import { type LocalData } from './store'

const backupSchema = z.object({
  format: z.literal('craftlog-1'), dataset: z.string().regex(/^[\w-]+$/),
  exported: z.number().int(), source: z.enum(['device', 'cloud']),
  catalog: z.array(projectSchema), events: z.array(eventSchema), timers: z.array(timerSchema).default([]),
  pending: z.array(z.string()).default([]),
})
export type Backup = z.infer<typeof backupSchema>
export function parseBackup(raw: string, dataset: string): Backup {
  if (raw.length > 50_000_000) throw new Error('ファイルは50 MBまで読み込めます。')
  let backup: Backup
  try { backup = backupSchema.parse(JSON.parse(raw)) } catch { throw new Error('CraftLog の JSON バックアップを選んでください。') }
  if (backup.dataset !== dataset) throw new Error('現在の保存先と異なるバックアップです。')
  const events = mergeEvents(backup.events)
  materialize(events)
  if (new Set(backup.timers.map(x => x.id)).size !== backup.timers.length ||
      ['craft', 'digital'].some(category => backup.timers.filter(t =>
        t.subject.category === category && t.startOfSegment !== null).length > 1) ||
      backup.timers.some(t => events.some(e => e.kind === 'record' && e.record.id === t.id))) {
    throw new Error('バックアップの計測状態に矛盾があります。')
  }
  return { ...backup, events }
}
export function deviceBackup(data: LocalData, dataset: string): Backup {
  return { format: 'craftlog-1', dataset, exported: Date.now(), source: 'device',
    catalog: data.catalog, events: data.events, timers: data.timers, pending: data.pending }
}
export function restoreEvents(current: LedgerEvent[], backup: Backup, replace: boolean) {
  const prior = materialize(current)
  const stored = materialize(backup.events)
  if (stored.conflicts.length) throw new Error('バックアップに競合があります。「履歴を統合」を選んでください。')
  const changes = [...stored.heads].flatMap(([id, heads]) => {
    const old = prior.heads.get(id) ?? []
    const record = heads[0].record
    if (old.length === 1 && old[0].id === heads[0].id) return []
    return [recordChange(record, old)]
  })
  if (replace) for (const [id, heads] of prior.heads) {
    if (!stored.heads.has(id) && heads.some(head => !head.record.deleted)) {
      changes.push(recordChange({ ...heads.at(-1)!.record, deleted: true }, heads))
    }
  }
  return changes
}
export function downloadFile(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function exportJson(data: LocalData, dataset: string, prefix = 'CraftLog') {
  downloadFile(`${prefix}_${dayAt()}.json`, JSON.stringify(deviceBackup(data, dataset), null, 2), 'application/json')
}
export function csv(records: WorkRecord[]) {
  const field = (value: string | number) => {
    let text = String(value)
    if (/^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text)) text = "'" + text
    return '"' + text.replaceAll('"', '""') + '"'
  }
  const rows = [['記録ID', '案件内部ID', '案件番号', '案件名', '制作区分', '工程ID', '工程名', '作業日', '開始（JST）',
    '終了（JST）', '休憩秒', '実績秒', 'メモ', '記録方法', '作成（JST）', '更新（JST）', '版', '削除状態', '計測区間（JST）'],
  ...records.map(r => [r.id, r.subject.projectId, r.subject.number, r.subject.project, r.subject.category, r.subject.stageId,
    r.subject.stage, daySchema.parse(r.day), r.start === null ? '' : localInput(r.start), r.end === null ? '' : localInput(r.end),
    r.pause, r.seconds, r.memo, r.method, localInput(r.created), localInput(r.updated), r.version, r.deleted ? '削除' : '有効',
    JSON.stringify(r.segments.map(([a, b]) => [localInput(a), localInput(b)]))])]
  return '\uFEFF' + rows.map(row => row.map(field).join(',')).join('\r\n')
}

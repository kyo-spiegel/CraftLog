import { defaultCloud, type LedgerEvent, type RecordEvent, type WorkRecord } from './model'

export function orderEvents(a: LedgerEvent, b: LedgerEvent) {
  return a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_, member: unknown) => {
    if (member === null || typeof member !== 'object' || Array.isArray(member)) return member
    const object = member as Record<string, unknown>
    return Object.fromEntries(Object.keys(object).sort().map(key => [key, object[key]]))
  })
}

export function mergeEvents(...batches: LedgerEvent[][]): LedgerEvent[] {
  const unique = new Map<string, LedgerEvent>()
  for (const item of batches.flat()) {
    const previous = unique.get(item.id)
    if (previous && canonicalJson(previous) !== canonicalJson(item)) throw new Error('操作IDが重複しています。同期を中断しました。')
    unique.set(item.id, item)
  }
  return [...unique.values()].sort(orderEvents)
}

export function materialize(events: LedgerEvent[]) {
  const groups = new Map<string, RecordEvent[]>()
  for (const event of events) {
    if (event.kind !== 'record') continue
    const group = groups.get(event.record.id) ?? []
    group.push(event)
    groups.set(event.record.id, group)
  }
  const records: WorkRecord[] = []
  const heads = new Map<string, RecordEvent[]>()
  const conflicts: RecordEvent[][] = []
  for (const [id, group] of groups) {
    const peers = new Map(group.map(event => [event.id, event]))
    const superseded = new Set<string>()
    for (const event of group) {
      const parents = event.parents.map(parent => peers.get(parent))
      if (parents.some(parent => !parent || parent.record.version >= event.record.version)) {
        throw new Error('変更履歴の親またはバージョンが不正です。')
      }
      event.parents.forEach(parent => superseded.add(parent))
    }
    const tips = group.filter(event => !superseded.has(event.id)).sort(orderEvents)
    heads.set(id, tips)
    if (tips.length > 1) conflicts.push(tips)
    else if (!tips[0].record.deleted) records.push(tips[0].record)
  }
  const settings = events.filter(event => event.kind === 'settings').sort(orderEvents).at(-1)
  return { records, heads, conflicts, cloud: settings?.config ?? defaultCloud }
}

export function overlaps(records: WorkRecord[]) {
  const matches = new Map<string, [WorkRecord, WorkRecord]>()
  const segments = records.flatMap(record => record.segments.map(([start, end]) => ({ record, start, end }))).sort((a, b) => a.start - b.start)
  let active: typeof segments = []
  for (const next of segments) {
    active = active.filter(prior => prior.end > next.start)
    for (const prior of active) {
      if (prior.record.id === next.record.id || prior.record.subject.category !== next.record.subject.category) continue
      const ids = [prior.record.id, next.record.id].sort()
      matches.set(ids.join(':'), [prior.record, next.record])
    }
    active.push(next)
  }
  return [...matches.values()]
}

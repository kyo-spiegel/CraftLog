import { categoryLabel, type Project, type WorkRecord } from './model'
import { addDays, dayAt, monday, monthStart, nextMonth, recordSeconds } from './time'

export type Period = { from: string; through: string }
export function closedPeriod(task: 'weekly' | 'monthly', date = dayAt()): Period {
  const boundary = task === 'weekly' ? monday(date) : monthStart(date)
  return { from: task === 'weekly' ? addDays(boundary, -7) : nextMonth(boundary, -1), through: addDays(boundary, -1) }
}
export function periodFromStart(task: 'weekly' | 'monthly', from: string): Period {
  return { from, through: addDays(task === 'weekly' ? addDays(from, 7) : nextMonth(from), -1) }
}
type Group = { id: string; label: string; seconds: number; count: number }
function groupBy(rows: { record: WorkRecord; seconds: number }[], identify: (record: WorkRecord) => [string, string]) {
  const groups = new Map<string, Group>()
  for (const { record, seconds } of rows) {
    const [id, label] = identify(record)
    const group = groups.get(id) ?? { id, label, seconds: 0, count: 0 }
    group.seconds += seconds
    group.count++
    groups.set(id, group)
  }
  return [...groups.values()].sort((a, b) => b.seconds - a.seconds)
}
export function summarize(records: WorkRecord[], period?: Period) {
  const rows = records.flatMap(record => {
    const seconds = recordSeconds(record, period?.from, period?.through)
    return !record.deleted && seconds ? [{ record, seconds }] : []
  })
  const total = rows.reduce((s, row) => s + row.seconds, 0)
  return {
    total, count: rows.length, average: rows.length ? total / rows.length : 0,
    categories: groupBy(rows, r => [r.subject.category, categoryLabel[r.subject.category]]),
    projects: groupBy(rows, r => [r.subject.projectId, r.subject.project]),
    stages: groupBy(rows, r => [stageKey(r.subject.projectId, r.subject.stageId), `${r.subject.project} / ${r.subject.stage}`]),
  }
}
export const stageKey = (projectId: string, stageId: string) => projectId + ':' + stageId
export function estimateRows(catalog: Project[], all: WorkRecord[]) {
  const sum = summarize(all)
  return catalog.map(project => ({
    project, actual: sum.projects.find(x => x.id === project.id)?.seconds ?? 0,
    stages: project.stages.map(stage => ({
      stage, actual: sum.stages.find(x => x.id === stageKey(project.id, stage.id))?.seconds ?? 0,
    })),
  }))
}
export function timeline(records: WorkRecord[], period: Period, unit: 'day' | 'week' | 'month' | 'year') {
  const points: Group[] = []
  let date = period.from
  while (date <= period.through) {
    const boundary = unit === 'day' ? addDays(date, 1) : unit === 'week' ? addDays(monday(date), 7)
      : unit === 'month' ? nextMonth(date) : String(Number(date.slice(0, 4)) + 1) + '-01-01'
    const through = addDays(boundary, -1) < period.through ? addDays(boundary, -1) : period.through
    const { total, count } = summarize(records, { from: date, through })
    points.push({ id: date, label: date, seconds: total, count })
    date = boundary
  }
  return points
}

import { projectSchema, type Project } from '../../src/core/model'

type Unit = 'seconds' | 'hours' | 'days' | 'duration'
function parseTimeRange(text: string, numericUnit: Unit) {
  if (!text) return null
  const factor = { seconds: 1, hours: 3600, days: 86400, duration: 86400 }[numericUnit]
  let min: number, max: number
  const short = /^(\d+(?:\.\d+)?)(?:[〜～~–−-](\d+(?:\.\d+)?))?(時間|分|秒|日)?$/.exec(text)
  const duration = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(text)
  const mixed = /^(\d+)時間(\d+)分$/.exec(text)
  if (short) {
    const unit = short[3] as '時間' | '分' | '秒' | '日' | undefined
    const multiplier = unit ? { 時間: 3600, 分: 60, 秒: 1, 日: 86400 }[unit] : factor
    min = Number(short[1]) * multiplier
    max = Number(short[2] ?? short[1]) * multiplier
  } else if (duration && Number(duration[2]) < 60 && Number(duration[3] ?? 0) < 60) {
    min = max = Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3] ?? 0)
  } else if (mixed && Number(mixed[2]) < 60) min = max = Number(mixed[1]) * 3600 + Number(mixed[2]) * 60
  else return null
  return Number.isFinite(min) && Number.isFinite(max) && min <= max && max <= 8_640_000_000
    ? { min: Math.round(min), max: Math.round(max) } : null
}

// A remaining duration is a separate board snapshot, never the baseline for actuals.
export function parseBoardEstimate(value: string, unit: Unit, previous: Project['estimate'] = null) {
  const text = value.normalize('NFKC').replace(/\s/g, '')
  // A plan to measure a prototype is an intentional absence of a numeric estimate.
  if (/^(?:試作で)?実測(?:\(CraftLog\))?$/i.test(text)) return { estimate: null }
  const parts = /^(残り|残作業時間|残時間)?([^()]+)(?:\(([^()]+)\))?$/.exec(text)
  if (!parts) return null
  const initial = /^初回(?:の)?(?:目安|見積もり|見積り|見積)?[:=]?/
  const primary = parseTimeRange(parts[1] ? parts[2].replace(/^:/, '') : parts[2].replace(initial, ''), unit)
  if (!primary) return null
  let tentative = false
  let baseline = null
  for (const note of parts[3]?.split(/[、,]/) ?? []) {
    if (note === '仮' || note === '暫定' || note === '目安') tentative = true
    else if (/^[ぁ-んァ-ヶ一-龯・]+込み$/.test(note)) continue
    else if (parts[1] && initial.test(note) && !baseline) {
      baseline = parseTimeRange(note.replace(initial, ''), unit)
      if (!baseline) return null
    } else return null
  }
  return {
    estimate: parts[1] ? baseline ?? previous : primary,
    remainingEstimate: parts[1] ? primary : undefined,
    tentative: tentative || undefined,
  }
}

export function parseEstimate(value: string, unit: Unit) {
  return parseBoardEstimate(value, unit)?.estimate ?? null
}
export function briefAnchor(brief: string) {
  return /^https:\/\/(?:docs|drive)\.google\.com\/(?:[a-z]+\/)?d\/([\w-]+)(?:[/?#]|$)/.exec(brief)?.[1] ?? ''
}
export type BoardConfig = {
  tab: string; headerRow: number;
  fields: { number: string; name: string; status: string; estimate: string; brief: string; anchor?: string };
  statuses: Partial<Record<Project['state'], string[]>>;
  numericUnit: Unit;
}
type BoardSource = { number: string; name: string; status: string; estimate: string; brief: string; anchor: string }
export function catalogResult(issues: string[]) {
  const numbers = issues.filter(key => key.startsWith('id:')).map(key => key.slice(3))
  if (!numbers.length) return undefined
  const sample = numbers.slice(0, 5).map(number => number.slice(0, 40)).join('、')
  return '未取込 ' + numbers.length + '件（' + sample + (numbers.length > 5 ? ' ほか' : '') +
    '）。専用表の BoardRegistry で依頼書の照合キー・制作区分・工程を確認してください。'
}
export function matchBoard(config: BoardConfig, input: BoardSource[], registry: string[][], prior: Project[]) {
  const allNumbers = input.map(row => row.number)
  if (new Set(allNumbers).size !== allNumbers.length) throw new Error('掲示板に同じ案件番号が複数あります。')
  const activeRegistry = registry.filter(row => row[4] === '取込')
  const ids = activeRegistry.map(row => row[1])
  const anchors = activeRegistry.map(row => row[5])
  if (new Set(ids).size !== ids.length || new Set(anchors).size !== anchors.length || anchors.some(a => !a)) {
    throw new Error('固定案件IDまたは照合キーが空欄・重複しています。')
  }
  const previous = new Map(prior.map(p => [p.id, p]))
  const keys = new Set<string>()
  const output = new Map<string, Project>(prior.map(p => [p.id, { ...p, state: 'excluded' }]))
  const issues: string[] = []
  let unmatched = 0, estimateErrors = 0, unknownStatus = 0
  for (const row of input) {
    const mapping = activeRegistry.find(map => map[5] === row.anchor)
    if (!row.anchor || !mapping) { unmatched++; issues.push('id:' + row.number); continue }
    if (keys.has(mapping[1])) throw new Error('掲示板で複数行が同じ照合キーを使っています。')
    keys.add(mapping[1])
    const old = previous.get(mapping[1])
    if (old && old.category !== mapping[2]) throw new Error('登録済み案件の制作区分は変更できません。')
    const state = (['excluded', 'completed', 'paused', 'active'] as const).find(key => config.statuses[key]?.includes(row.status))
    if (!state) { unknownStatus++; issues.push('status:' + mapping[1] + ':' + row.status) }
    const parsed = parseBoardEstimate(row.estimate, config.numericUnit, old?.estimate)
    if (!parsed && row.estimate.trim()) { estimateErrors++; issues.push('estimate:' + mapping[1] + ':' + row.estimate) }
    const stages: Project['stages'] = JSON.parse(mapping[3])
    const stageIds = new Set(stages.map(stage => stage.id))
    const former = old?.stages.filter(stage => !stageIds.has(stage.id)).map(stage => ({ ...stage, archived: true })) ?? []
    output.set(mapping[1], projectSchema.parse({ id: mapping[1], number: row.number, name: row.name,
      category: mapping[2], status: row.status, state: state ?? 'paused', ...(parsed ?? { estimate: null }),
      brief: row.brief, stages: [...stages, ...former] }))
  }
  return { catalog: [...output.values()], unmatched, estimateErrors, unknownStatus, issues: issues.sort() }
}

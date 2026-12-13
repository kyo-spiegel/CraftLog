import { formatTime, addDays, nextMonth, localInput } from '../../src/core/time'
import { estimateRows, periodFromStart, summarize, timeline } from '../../src/core/stats'
import { categoryLabel, categories, type Project, type WorkRecord, type Job } from '../../src/core/model'
import { assertPrivate, docMime, driveFiles, managedFiles, markReady } from './files'

const format = (seconds: number) => formatTime(Math.round(seconds))
const delta = (seconds: number) => (seconds > 0 ? '+' : seconds < 0 ? '−' : '') + format(Math.abs(seconds))
const estimateLabel = (value: Project['estimate']) => !value ? '未設定' : value.min === value.max ? format(value.min) :
  format(value.min) + '〜' + format(value.max)

function render(id: string, task: 'weekly' | 'monthly', start: string, records: WorkRecord[], catalog: Project[], conflicts: number, now: number) {
  const previousStart = task === 'weekly' ? addDays(start, -7) : nextMonth(start, -1)
  const period = periodFromStart(task, start)
  const current = summarize(records, period)
  const prior = summarize(records, periodFromStart(task, previousStart))
  const title = task === 'weekly' ? '週次' : '月次'
  const doc = DocumentApp.openById(id)
  const body = doc.getBody()
  body.clear()
  body.appendParagraph('CraftLog ' + title + '制作時間レポート').setHeading(DocumentApp.ParagraphHeading.TITLE)
  body.appendParagraph(period.from + ' 〜 ' + period.through + '（日本時間）').setHeading(DocumentApp.ParagraphHeading.SUBTITLE)
  body.appendParagraph('生成日時・集計時点 ' + localInput(now).replace('T', ' ') + ' JST')
  body.appendParagraph('同期済みで確定した作業を集計しています。未同期データ、計測中の記録、競合で保留中の記録 ' + conflicts + ' 件は含まれません。')
  body.appendParagraph('制作区分の時間を合算しています。同時作業がある場合、この値は実経過時間より長くなります。')
  body.appendParagraph('期間の概要').setHeading(DocumentApp.ParagraphHeading.HEADING1)
  body.appendTable([
    ['指標', '今期間', '前期間', '差'],
    ['総制作時間', format(current.total), format(prior.total), delta(current.total - prior.total)],
    ['作業回数', String(current.count), String(prior.count), String(current.count - prior.count)],
    ['平均作業時間', format(current.average), format(prior.average), delta(current.average - prior.average)],
    ...categories.map(category => {
      const a = current.categories.find(group => group.id === category)?.seconds ?? 0
      const b = prior.categories.find(group => group.id === category)?.seconds ?? 0
      return [categoryLabel[category], format(a), format(b), delta(a - b)]
    }),
  ])
  const points = timeline(records, period, task === 'weekly' ? 'day' : 'week')
  if (current.total > 0) {
    const chartData = Charts.newDataTable().addColumn(Charts.ColumnType.STRING, '日付').addColumn(Charts.ColumnType.NUMBER, '制作時間（時）')
    points.forEach(point => chartData.addRow([point.label.slice(5), point.seconds / 3600]))
    const chart = Charts.newColumnChart().setDataTable(chartData).setDimensions(580, 230)
      .setColors(['#6246cc']).setTitle('制作時間の推移（時間）').setLegendPosition(Charts.Position.NONE).build()
    body.appendImage(chart.getAs('image/png')).setWidth(480).setHeight(190)
  }
  for (const [heading, rows] of [['案件別実績', current.projects], ['工程別実績', current.stages]] as const) {
    body.appendParagraph(heading).setHeading(DocumentApp.ParagraphHeading.HEADING1)
    if (!rows.length) body.appendParagraph('対象期間の実績なし')
    else body.appendTable([['内訳', '制作時間', '作業回数'], ...rows.map(row => [row.label, format(row.seconds), String(row.count)])])
  }
  body.appendParagraph('見積もりと累計実績').setHeading(DocumentApp.ParagraphHeading.HEADING1)
  body.appendParagraph('対象期間に実績のある案件を、期間末までの累計で比較します。完了区分はレポート生成時点の掲示板を使用します。')
  const compare = (name: string, estimate: Project['estimate'], actual: number, complete: boolean, project?: Project) => {
    const error = estimate ? estimate.min === estimate.max ? delta(actual - estimate.max) :
      delta(actual - estimate.max) + '〜' + delta(actual - estimate.min) : '—'
    const remaining = project?.remainingEstimate
    const label = remaining ? '初回 ' + estimateLabel(estimate) + '\n生成時の残り ' + estimateLabel(remaining) : estimateLabel(estimate)
    return [name, label + (project?.tentative ? '（仮）' : ''), format(actual), error, complete ? '完了' : '途中経過']
  }
  const reports = estimateRows(catalog, records.flatMap(record => {
    if (record.day > period.through) return []
    return [record]
  })).filter(({ project }) => current.projects.some(r => r.id === project.id))
  // Clip records that cross the period boundary when comparing the cumulative work.
  const beforeEnd = summarize(records, { from: '1970-01-01', through: period.through })
  if (reports.length) body.appendTable([['案件・工程', '見積もり', '実績', '見積もりとの差', '状態'],
    ...reports.flatMap(({ project: p, stages }) => {
      const complete = p.state === 'completed'
      return [
        compare(p.name, p.estimate, beforeEnd.projects.find(group => group.id === p.id)?.seconds ?? 0, complete, p),
        ...stages.map(({ stage }) => compare('↳ ' + stage.name, stage.estimate,
          beforeEnd.stages.find(group => group.id === p.id + ':' + stage.id)?.seconds ?? 0, complete)),
      ]
    })])
  else body.appendParagraph('比較できる見積もりなし')
  doc.saveAndClose()
}
export function createReport(dataset: string, folder: string, job: Job, regenerate: boolean, context: {
  records: WorkRecord[]; catalog: Project[]; conflicts: number; now: number;
}, saveId: (id: string) => void) {
  const task = job.task as 'weekly' | 'monthly'
  const period = periodFromStart(task, job.period)
  const key = task + ':' + period.from
  const existing = managedFiles(dataset, 'report', key)
  const ready = existing.find(file => file.appProperties?.ready === 'yes')
  const staged = existing.find(file => file.appProperties?.operation === job.id)
  const fromSameJob = staged?.appProperties?.ready === 'yes'
  const reused = fromSameJob ? staged : !regenerate ? ready : undefined
  if (reused?.id) {
    assertPrivate(reused.id, docMime)
    return reused.id
  }
  const name = task === 'weekly' ? 'CraftLog_週次レポート_' + period.from + '_' + period.through :
    'CraftLog_月次レポート_' + period.from.slice(0, 7)
  const props = { craftlog: dataset, kind: 'report', key, operation: job.id }
  const id = job.fileId ?? staged?.id ?? driveFiles().create({
    name, mimeType: docMime, parents: [folder], appProperties: { ...props, ready: 'no' },
  }, null, { fields: 'id' }).id
  if (!id) throw new Error('レポートのファイルを作成できませんでした。')
  saveId(id)
  assertPrivate(id, docMime)
  render(id, task, period.from, context.records, context.catalog, context.conflicts, context.now)
  markReady(id, props)
  for (const file of existing) {
    if (file.id && file.id !== id && file.ownedByMe && !file.shared && file.mimeType === docMime && file.appProperties?.ready === 'yes') {
      driveFiles().update({ trashed: true }, file.id, null, { fields: 'id' })
    }
  }
  return id
}

import { z } from 'zod'
import { boardTotalsHeader, tables, signatures } from '../../src/core/layout'
import { type Project, type WorkRecord } from '../../src/core/model'
import { estimateRows } from '../../src/core/stats'
import { briefAnchor, matchBoard, type BoardConfig } from './board-model'
import { assertPrivate } from './files'

const configSchema = z.object({
  tab: z.string().min(1), headerRow: z.number().int().min(1), numericUnit: z.enum(['seconds', 'hours', 'days', 'duration']),
  fields: z.object({ number: z.string(), name: z.string(), status: z.string(), estimate: z.string(), brief: z.string(), anchor: z.string().optional() }),
  statuses: z.object({ active: z.array(z.string()), paused: z.array(z.string()), completed: z.array(z.string()), excluded: z.array(z.string()) }),
})
export function readBoard(book: GoogleAppsScript.Spreadsheet.Spreadsheet, prior: Project[], props: GoogleAppsScript.Properties.Properties) {
  const boardId = props.getProperty('BOARD_ID')
  if (!boardId) return { catalog: prior, unmatched: 0, estimateErrors: 0, unknownStatus: 0, issues: [] }
  if (boardId === book.getId()) throw new Error('制作依頼掲示板と保存先には別のファイルを指定してください。')
  const config: BoardConfig = configSchema.parse(JSON.parse(props.getProperty('BOARD_MAPPING') ?? '{}'))
  const sheet = SpreadsheetApp.openById(boardId).getSheetByName(config.tab)
  if (!sheet) throw new Error('掲示板設定のタブを確認してください。')
  const last = sheet.getLastRow()
  const width = sheet.getLastColumn()
  if (last < config.headerRow || width < 1 || last * width > 250_000) throw new Error('掲示板の取込範囲を確認してください。')
  const header = sheet.getRange(config.headerRow, 1, 1, width).getDisplayValues()[0].map(item => item.trim())
  const at = (field: keyof BoardConfig['fields']) => {
    const name = config.fields[field]
    const matches = header.flatMap((heading, index) => heading === name ? [index] : [])
    if (matches.length !== 1) throw new Error('掲示板設定の見出しが変更または重複しています。')
    return matches[0]
  }
  const [id, name, status, estimate, brief] = [at('number'), at('name'), at('status'), at('estimate'), at('brief')]
  if (new Set([id, name, status, estimate, brief]).size !== 5) throw new Error('掲示板設定の見出しが重複しています。')
  const anchor = config.fields.anchor ? at('anchor') : null
  const count = last - config.headerRow
  const range = count ? sheet.getRange(config.headerRow + 1, 1, count, width) : null
  const rows = range?.getDisplayValues() ?? []
  const urlRange = count ? sheet.getRange(config.headerRow + 1, brief + 1, count, 1) : null
  const rich = urlRange?.getRichTextValues() ?? []
  const formulas = urlRange?.getFormulas() ?? []
  const source = rows.flatMap((row, index) => {
    if (!row[id].trim() || !row[name].trim()) return []
    const richText = rich[index]?.[0]
    const formulaUrl = /^=HYPERLINK\("([^"]+)"[,;]/i.exec(formulas[index]?.[0] ?? '')?.[1]
    const rawUrl = richText?.getLinkUrl() ?? formulaUrl ?? row[brief].trim()
    const url = /^https:\/\/(?:docs|drive)\.google\.com\/[^\s]{1,960}$/.test(rawUrl) ? rawUrl : ''
    return [{ number: row[id].trim(), name: row[name].trim(), status: row[status].trim() || '未設定',
      estimate: row[estimate].trim(), brief: url, anchor: anchor === null ? briefAnchor(url) : row[anchor].trim() }]
  })
  const registry = book.getSheetByName(tables.registry)!
  const values = registry.getDataRange().getDisplayValues()
  if (values[0].join('|') !== signatures.BoardRegistry.join('|')) throw new Error('固定ID対照表の列を確認してください。')
  return matchBoard(config, source, values.slice(1), prior)
}

export function totalRows(catalog: Project[], records: WorkRecord[]) {
  const known = new Map(catalog.map(p => [p.id, p]))
  for (const { subject: s } of records) {
    const old = known.get(s.projectId)
    if (!old) known.set(s.projectId, { id: s.projectId, number: s.number, name: s.project, category: s.category,
      status: '履歴のみ', state: 'excluded', estimate: null, stages: [{ id: s.stageId, name: s.stage, estimate: null, archived: true }] })
    else if (!old.stages.some(stage => stage.id === s.stageId)) known.set(s.projectId, { ...old,
      stages: [...old.stages, { id: s.stageId, name: s.stage, estimate: null, archived: true }] })
  }
  type TotalRow = [string, string, string, string, string, number]
  return estimateRows([...known.values()], records).flatMap<TotalRow>(({ project: p, actual, stages }) => [
    [p.id, p.number, p.name, '', '', actual],
    ...stages.map<TotalRow>(s => [p.id, p.number, p.name, s.stage.id, s.stage.name, s.actual]),
  ])
}

// Each cell is a literal string or a number. The bounded batch also clears stale rows.
export function replaceRows(sheet: GoogleAppsScript.Spreadsheet.Sheet, rows: (string | number)[][], width: number) {
  if (!rows.length && sheet.getLastRow() < 2) return
  const book = sheet.getParent()
  const count = Math.max(sheet.getLastRow(), rows.length + 1)
  const requests: GoogleAppsScript.Sheets.Schema.Request[] = []
  if (count > sheet.getMaxRows()) requests.push({ appendDimension: { sheetId: sheet.getSheetId(),
    dimension: 'ROWS', length: count - sheet.getMaxRows() } })
  requests.push({ updateCells: {
    range: { sheetId: sheet.getSheetId(), startRowIndex: 1, endRowIndex: count, startColumnIndex: 0, endColumnIndex: width },
    rows: rows.map(row => ({ values: row.map(value => ({ userEnteredValue: typeof value === 'number' ?
      { numberValue: value } : { stringValue: value } })) })), fields: 'userEnteredValue',
  } })
  Sheets!.Spreadsheets!.batchUpdate({ requests }, book.getId())
}
export function publishTotals(book: GoogleAppsScript.Spreadsheet.Spreadsheet, catalog: Project[], records: WorkRecord[],
  props: GoogleAppsScript.Properties.Properties) {
  const rows = totalRows(catalog, records)
  const local = book.getSheetByName(tables.totals)!
  replaceRows(local, rows, signatures.Actuals.length)
  if (props.getProperty('BOARD_WRITE_APPROVED') !== 'yes') return
  const id = props.getProperty('BOARD_ID')
  const gid = Number(props.getProperty('BOARD_TOTALS_GID'))
  const title = props.getProperty('BOARD_TOTALS_TAB')
  if (!id || !Number.isSafeInteger(gid) || gid < 0 || props.getProperty('BOARD_TOTALS_GID') == null || !title || id === book.getId()) {
    throw new Error('承認済み実績タブの設定を確認してください。')
  }
  assertPrivate(id, 'application/vnd.google-apps.spreadsheet')
  const board = SpreadsheetApp.openById(id)
  const sheet = board.getSheets().find(tab => tab.getSheetId() === gid)
  const sourceTab = configSchema.parse(JSON.parse(props.getProperty('BOARD_MAPPING') ?? '{}')).tab
  if (!sheet || sheet.getName() !== title || sheet.getName() === sourceTab || sheet.getLastColumn() !== boardTotalsHeader.length ||
    sheet.getRange(1, 1, 1, boardTotalsHeader.length).getDisplayValues()[0].join('|') !== boardTotalsHeader.join('|')) {
    throw new Error('実績タブのシートID・名前・見出しを確認してください。')
  }
  if (sheet.getLastRow() > 1 && sheet.getRange(2, 1, sheet.getLastRow() - 1, boardTotalsHeader.length).getFormulas().flat().some(Boolean)) {
    throw new Error('実績タブに数式があります。書き込みを中断しました。')
  }
  // Keep the full catalog in Actuals, but remove unworked projects and stages from the board.
  const worked = rows.filter(row => row[5] > 0)
    .map(([projectId, number, , stageId, , actual]) => [projectId, number, stageId, actual])
  replaceRows(sheet, worked, boardTotalsHeader.length)
}

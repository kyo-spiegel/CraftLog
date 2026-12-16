import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { csv, deviceBackup, parseBackup, restoreEvents } from '../src/core/backup'
import { defaultCloud, subjectOf, type Timer, type WorkRecord } from '../src/core/model'
import { materialize, mergeEvents, overlaps } from '../src/core/ledger'
import { needsReminder, recordChange, timerSeconds, timerTransition, manualTime, type TimerCommand } from '../src/core/timer'
import { closedPeriod, summarize, timeline } from '../src/core/stats'
import { recordSeconds, parseLocal } from '../src/core/time'
import { activateDevice, emptyData, getProfile, lockDevice, updateProfile } from '../src/core/store'
import { catalogResult, matchBoard, parseBoardEstimate, parseEstimate, type BoardConfig } from '../gas/src/board-model'
import { publishTotals, totalRows } from '../gas/src/board'
import { eligibleJobs, scheduledJobs } from '../gas/src/jobs'
import { boardTotalsHeader, signatures } from '../src/core/layout'
import { exampleProjects } from './fixtures'

const [first, second, digital] = exampleProjects
const subject = subjectOf(first, first.stages[0])
const start = parseLocal('2026-12-12T23:59:56')
const base: WorkRecord = {
  id: 'session-1', subject, day: '2026-12-12', start, end: start + 14_000,
  segments: [[start, start + 4000], [start + 8000, start + 14_000]],
  seconds: 10, pause: 4, method: 'timer', memo: '', created: start, updated: start, deleted: false, version: 1,
}

test('止め忘れを日付またぎ、休憩中、停止済みの時刻に戻しても実作業区間を保持する', () => {
  const timer: Timer = { id: base.id, start, segments: [base.segments[0]], startOfSegment: start + 8000, stopped: null, subject }
  const now = start + 3600_000
  const finish = (end: number, input = timer) => timerTransition([input], { kind: 'finish', id: timer.id, end }, now).saved!
  const corrected = finish(start + 14_000)
  assert.deepEqual(corrected.segments, base.segments)
  assert.equal(corrected.pause, 4)
  assert.equal(recordSeconds(corrected, base.day, base.day), 4)
  assert.equal(recordSeconds(corrected, '2026-12-13', '2026-12-13'), 6)
  assert.equal(finish(start + 6000).pause, 2)
  assert.equal(finish(start + 6000).seconds, 4)
  assert.equal(finish(start + 2000).seconds, 2)
  const stopped = timerTransition([timer], { kind: 'pause', id: timer.id }, start + 30_000).timers[0]
  assert.equal(finish(start + 14_000, stopped).seconds, 10)
  assert.throws(() => finish(start + 31_000, stopped))
  for (const invalid of [start, start - 1000, now + 1000, start + 1001, NaN]) assert.throws(() => finish(invalid))
  const switched = timerTransition([timer], { kind: 'switch', id: timer.id, end: start + 14_000,
    subject: subjectOf(first, first.stages[1]) }, now)
  assert.equal(switched.saved?.seconds, 10)
  assert.equal(switched.timers[0].start, now)
})

test('継続確認は実作業時間を基準に繰り返し、計測を止めず記録も増やさない', () => {
  const timer = timerTransition([], { kind: 'start', subject }, start).timers[0]
  const at = start + 900_000
  assert.equal(needsReminder(timer, at - 1, 0.25), false)
  assert.equal(needsReminder(timer, at, 0.25), true)
  const confirmed = timerTransition([timer], { kind: 'confirm', id: timer.id }, at)
  assert.equal(confirmed.saved, undefined)
  const paused = timerTransition(confirmed.timers, { kind: 'pause', id: timer.id }, at + 60_000)
  assert.equal(needsReminder(paused.timers[0], at + 3600_000, 0.25), false)
  const resumed = timerTransition(paused.timers, { kind: 'resume', id: timer.id }, at + 3600_000).timers[0]
  assert.equal(needsReminder(resumed, at + 4439_000, 0.25), false)
  assert.equal(needsReminder(resumed, at + 4440_000, 0.25), true)
  assert.equal(timerSeconds(resumed, at + 4440_000), 1800)
})

test('同一区分の自動一時停止・複数保留・別区分・工程切替', () => {
  let timers: Timer[] = []
  let count = 0
  const run = (command: TimerCommand, seconds: number) => {
    const next = timerTransition(timers, command, start + seconds * 1000, () => 'timer-' + ++count)
    timers = next.timers
    return next.saved
  }
  run({ kind: 'start', subject }, 0)
  run({ kind: 'start', subject: subjectOf(digital, digital.stages[0]) }, 2)
  run({ kind: 'start', subject: subjectOf(second, second.stages[0]) }, 4)
  run({ kind: 'pause', id: 'timer-3' }, 9)
  assert.equal(timers.filter(t => t.stopped !== null).length, 2)
  assert.equal(timerSeconds(timers[1], start + 9000), 7)
  run({ kind: 'resume', id: 'timer-1' }, 10)
  const saved = run({ kind: 'switch', id: 'timer-1', subject: subjectOf(first, first.stages[1]) }, 16)
  assert.equal(saved?.seconds, 10)
  assert.equal(saved?.pause, 6)
  assert.deepEqual(saved?.segments, [[start, start + 4000], [start + 10000, start + 16000]])
  assert.equal(timers.find(t => t.id === 'timer-4')?.startOfSegment, start + 16_000)
  assert.equal(run({ kind: 'finish', id: 'timer-3' }, 100)?.seconds, 5)
})
test('復元した開始時刻から経過を復元し、端末の時計を戻しても負の時間にならない', () => {
  const original = timerTransition([], { kind: 'start', subject }, start).timers[0]
  const restored = structuredClone(original)
  assert.equal(timerSeconds(restored, start + 80_025), 80)
  assert.equal(timerSeconds(restored, start - 1000), 0)
})
test('日付またぎと日時なしの手動登録、期間・見積もりの計算', () => {
  assert.equal(recordSeconds(base, '2026-12-12', '2026-12-12'), 4)
  assert.equal(recordSeconds(base, '2026-12-13', '2026-12-13'), 6)
  const manual = { ...base, id: 'manual-1', ...manualTime('2026-12-13', 3600, null, null, 0), method: 'manual' } satisfies WorkRecord
  assert.deepEqual(timeline([manual, base], { from: '2026-12-12', through: '2026-12-13' }, 'day').map(x => x.seconds), [4, 3606])
  assert.equal(summarize([manual, base]).average, 1805)
  assert.equal(manualTime('', 0, start, start + 8000, 3).seconds, 5)
  assert.throws(() => manualTime('', 0, start, start + 8000, 8))
  assert.throws(() => parseLocal('2026-02-31T12:00'))
  assert.deepEqual(closedPeriod('weekly', '2026-12-14'), {from:'2026-12-07', through:'2026-12-13'})
  assert.deepEqual(closedPeriod('monthly', '2027-01-01'), {from:'2026-12-01', through:'2026-12-31'})
})
test('同期の二重保存・競合・解決、および削除後の再集計', () => {
  const root = recordChange(base, [], start, 'root')
  const a = recordChange({ ...base, memo: '編集 A' }, [root], start + 1, 'edit-a')
  const b = recordChange({ ...base, memo: '編集 B' }, [root], start + 2, 'edit-b')
  const combined = mergeEvents([root, a], [root, b, b])
  assert.equal(combined.length, 3)
  const reordered = { at: root.at, kind: root.kind, record: Object.assign({ memo: '' }, root.record),
    id: root.id, parents: root.parents }
  assert.equal(mergeEvents([root], [reordered]).length, 1)
  const conflict = materialize(combined)
  assert.equal(conflict.records.length, 0)
  assert.deepEqual(conflict.conflicts[0].map(e => e.id), [a.id, b.id])
  const resolved = recordChange(b.record, [a, b], start + 3, 'resolved')
  assert.equal(materialize([...combined, resolved]).records[0].memo, '編集 B')
  const deleted = recordChange({ ...b.record, deleted: true }, [resolved], start + 4, 'deleted')
  assert.equal(totalRows([first], materialize([...combined, resolved, deleted]).records)[0][5], 0)
  assert.throws(() => mergeEvents([a, { ...b, id: a.id }]))
  assert.throws(() => materialize([b]))
})
test('同一区分の実作業区間だけを比較し、休憩と別区分を除外する', () => {
  const other = { ...base, id: 'other' }
  assert.equal(overlaps([base, other]).length, 1)
  assert.equal(overlaps([base, { ...other, subject: subjectOf(digital, digital.stages[0]) }]).length, 0)
  assert.equal(overlaps([base, { ...other, segments: [[start + 4000, start + 8000]] }]).length, 0)
})
test('仮の時間と初回の目安を区別し、残り時間を比較の基準に使わない', () => {
  const estimate = { min: 43200, max: 43200 }
  const remainingEstimate = { min: 14400, max: 21600 }
  assert.deepEqual(parseBoardEstimate('残り４〜６時間（仮、初回の目安１２時間）', 'hours'),
    { estimate, remainingEstimate, tentative: true })
  assert.deepEqual(parseBoardEstimate('4～6時間（仮）', 'hours'),
    { estimate: remainingEstimate, remainingEstimate: undefined, tentative: true })
  assert.deepEqual(parseBoardEstimate('残り ４～６時間', 'hours', estimate)?.estimate, estimate)
  assert.equal(parseBoardEstimate('残り4〜6時間', 'hours')?.estimate, null)
  assert.equal(parseBoardEstimate('残り6〜4時間（仮）', 'hours'), null)
  assert.equal(parseBoardEstimate('残り4時間（初回未定）', 'hours'), null)
  assert.equal(parseBoardEstimate('4時間（別途2時間）', 'hours'), null)
})
test('実測予定・作業範囲の注記に対応し、未取込の案件番号を通知する', () => {
  assert.deepEqual(parseBoardEstimate('試作で実測（CraftLog）', 'hours'), { estimate: null })
  assert.deepEqual(parseBoardEstimate('1〜2時間（調整・検査込み、目安）', 'hours')?.estimate, { min: 3600, max: 7200 })
  assert.equal(parseBoardEstimate('1時間（追加30分込み）', 'hours'), null)
  assert.equal(catalogResult(['estimate:test']), undefined)
  assert.match(catalogResult(['id:EX-1', 'id:EX-2', 'status:other'])!, /未取込 2件（EX-1、EX-2）/)
})
test('掲示板の番号変更・除外・工程の改名で実績が失われない', () => {
  assert.deepEqual(parseEstimate('初回３〜４時間', 'hours'), { min: 10800, max: 14400 })
  assert.deepEqual(parseEstimate('03:45:10', 'hours'), { min: 13510, max: 13510 })
  assert.equal(parseEstimate('作業後に決定', 'hours'), null)
  const config: BoardConfig = { tab: 'sample', headerRow: 2, numericUnit: 'hours',
    fields: { number: '番号', name: '名前', status: '状態', estimate: '見積', brief: '資料' }, statuses: { active: ['制作中'] } }
  const row = { number: 'NEW-12', name: '改名後', status: '制作中', estimate: '4時間', brief: '', anchor: 'sample-brief' }
  const stages = [{ ...first.stages[0], name: 'ラフスケッチ' }]
  const registry = [[first.number, first.id, first.category, JSON.stringify(stages), '取込', row.anchor]]
  const { catalog } = matchBoard(config, [row], registry, [first])
  assert.equal(catalog[0].id, first.id)
  assert.equal(catalog[0].number, 'NEW-12')
  assert.equal(catalog[0].stages[1].archived, true)
  assert.equal(totalRows(catalog, [base])[0][5], 10)
  const imported = matchBoard(config, [{ ...row, estimate: '残り2時間（仮、初回の目安4時間）' }], registry, catalog)
  assert.equal(imported.estimateErrors, 0)
  assert.deepEqual(imported.issues, [])
  assert.equal(imported.catalog[0].remainingEstimate?.min, 7200)
  assert.equal(imported.catalog[0].estimate?.max, 14400)
  assert.equal(imported.catalog[0].tentative, true)
  const invalid = (estimate: string) => matchBoard(config, [{ ...row, estimate }], registry, catalog)
  assert.equal(invalid('未確定').estimateErrors, 1)
  assert.notDeepEqual(invalid('未確定').issues, invalid('確認中').issues)
  assert.equal(matchBoard(config, [{ ...row, anchor: 'unrecognized' }], registry, catalog).catalog[0].state, 'excluded')
})
test('架空の実績を書き戻すのは承認された4列だけで、違うタブ・数式・共有先を拒否する', () => {
  type Update = { range: { sheetId: number; startRowIndex: number; endRowIndex: number; startColumnIndex: number; endColumnIndex: number };
    fields: string;
    rows: { values: { userEnteredValue: unknown }[] }[] }
  const written: { book: string; update: Update }[] = []
  const datasetId = 'fixture-private-dataset'
  const boardId = 'fixture-private-board'
  const fakeSheet = (book: string, id: number, name: string, header: readonly string[], formula = '') => ({
    getName: () => name, getSheetId: () => id, getParent: () => ({ getId: () => book }),
    getLastRow: () => 6, getMaxRows: () => 100, getLastColumn: () => header.length,
    getRange: () => ({ getDisplayValues: () => [header], getFormulas: () => [[formula]] }),
  })
  const local = fakeSheet(datasetId, 12, 'Actuals', signatures.Actuals)
  let external = fakeSheet(boardId, 42, 'TimeTotals', boardTotalsHeader)
  const fakeGlobals = globalThis as unknown as Record<string, unknown>
  let shared = false
  fakeGlobals.Drive = { Files: { get: () => ({ ownedByMe: true, shared, mimeType: 'application/vnd.google-apps.spreadsheet' }) } }
  fakeGlobals.SpreadsheetApp = { openById: () => ({ getSheets: () => [external] }) }
  fakeGlobals.Sheets = { Spreadsheets: { batchUpdate: (body: { requests: { updateCells: Update }[] }, book: string) => {
    written.push({ book, update: body.requests[0].updateCells })
  } } }
  const config: Record<string, string> = {
    BOARD_ID: boardId, BOARD_TOTALS_GID: '42', BOARD_TOTALS_TAB: 'TimeTotals',
    BOARD_MAPPING: JSON.stringify({ tab:'別の案件表', headerRow:1, numericUnit:'hours',
      fields:{ number:'番号',name:'件名',status:'状態',estimate:'見積',brief:'資料' },
      statuses:{ active:[], paused:[], completed:[], excluded:[] } }),
  }
  const props = { getProperty: (key: string) => config[key] ?? null } as GoogleAppsScript.Properties.Properties
  const sheetBook = { getId: () => datasetId, getSheetByName: () => local } as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet
  try {
    const catalog = [first, second]
    publishTotals(sheetBook, catalog, [base], props)
    assert.deepEqual(written.map(x => x.book), [datasetId])
    config.BOARD_WRITE_APPROVED = 'yes'
    publishTotals(sheetBook, catalog, [base], props)
    assert.equal(written.at(-2)?.update.rows.length, 5) // All projects and stages stay in Actuals.
    assert.equal(written.at(-1)?.book, boardId)
    const update = written.at(-1)!.update
    assert.equal(update.fields, 'userEnteredValue')
    assert.equal(update.range.sheetId, 42)
    assert.equal(update.range.startRowIndex, 1)
    assert.equal(update.range.endRowIndex, 6) // Clear stale rows below the two remaining totals.
    assert.equal(update.range.startColumnIndex, 0)
    assert.equal(update.range.endColumnIndex, 4)
    assert.equal(update.rows.length, 2)
    assert.ok(update.rows.every(row => row.values.length === 4))
    assert.deepEqual(update.rows[0].values.map(x => x.userEnteredValue),
      [{ stringValue: first.id }, { stringValue: first.number }, { stringValue: '' }, { numberValue: 10 }])
    assert.deepEqual(update.rows[1].values.map(x => x.userEnteredValue),
      [{ stringValue: first.id }, { stringValue: first.number }, { stringValue: 'draw' }, { numberValue: 10 }])
    publishTotals(sheetBook, catalog, [{ ...base, deleted: true }], props)
    assert.equal(written.at(-1)?.book, boardId)
    assert.deepEqual(written.at(-1)?.update.range, update.range)
    assert.deepEqual(written.at(-1)?.update.rows, [])
    config.BOARD_TOTALS_GID = '41'
    assert.throws(() => publishTotals(sheetBook, [first], [base], props), /シートID/)
    assert.equal(written.at(-1)?.book, datasetId)
    config.BOARD_TOTALS_GID = '42'
    external = fakeSheet(boardId, 42, 'TimeTotals', boardTotalsHeader, '=SUM(1,2)')
    assert.throws(() => publishTotals(sheetBook, [first], [base], props), /数式/)
    assert.equal(written.at(-1)?.book, datasetId)
    shared = true
    assert.throws(() => publishTotals(sheetBook, [first], [base], props), /共有設定/)
    assert.equal(written.filter(x => x.book === boardId).length, 2)
  } finally {
    delete fakeGlobals.SpreadsheetApp
    delete fakeGlobals.Sheets
    delete fakeGlobals.Drive
  }
})
test('同じブラウザから同時書き込みしても保存され、ログアウトと別アカウントを遮断する', async () => {
  const config = { book: 'sample-book-901', email: '', client: '', project: '', pickerKey: '' }
  const owner = await activateDevice(config, '100')
  await Promise.all([1, 2, 3].map(() => updateProfile(owner, local => ({ ...local, synced: local.synced + 1 }))))
  assert.equal((await getProfile(owner)).synced, 3)
  await lockDevice()
  await assert.rejects(getProfile(owner))
  await assert.rejects(activateDevice(config, '200'))
  const another = await activateDevice({ ...config, book: 'sample-book-902' }, '200')
  assert.equal((await getProfile(another)).synced, 0)
  assert.equal((await getProfile(await activateDevice(config, '100'))).synced, 3)
})
test('JSON 検証と復元で版を追加し、CSV の数式入力を無効にする', () => {
  const old = recordChange({ ...base, memo: '=1+1' }, [], start, 'root')
  const changed = recordChange({ ...base, memo: '修正済み' }, [old], start + 1000, 'new')
  const raw = JSON.stringify(deviceBackup({ ...emptyData(), events: [old], pending: [old.id] }, 'sample123'))
  const backup = parseBackup(raw, 'sample123')
  assert.throws(() => parseBackup(raw, 'different'))
  const reverted = restoreEvents([old, changed], backup, true)
  assert.equal(materialize([old, changed, ...reverted]).records[0].memo, '=1+1')
  assert.ok(csv([old.record]).includes('"\'=1+1"'))
})
test('週次・月次・バックアップを重複登録せず、失敗時の再試行を待つ', () => {
  const time = parseLocal('2026-12-07T00:30')
  const jobs = scheduledJobs(time, defaultCloud, new Set())
  assert.deepEqual(jobs.map(job => job.id), ['auto-weekly-2026-11-30', 'auto-monthly-2026-11-01', 'auto-backup-2026-12-07'])
  assert.deepEqual(scheduledJobs(time + 1000, defaultCloud, new Set(jobs.map(job => job.id))), [])
  const retry = { ...jobs[0], status: 'failed' as const, attempts: 2 }
  assert.equal(eligibleJobs([retry], time + 1_799_999).length, 0)
  assert.equal(eligibleJobs([retry], time + 1_800_000).length, 1)
  assert.equal(eligibleJobs([{ ...retry, attempts: 5 }], time + 99_999_999).length, 0)
})

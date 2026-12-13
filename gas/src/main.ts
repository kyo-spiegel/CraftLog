import { z } from 'zod'
import { tables, signatures } from '../../src/core/layout'
import { daySchema, eventSchema, projectSchema, jobSchema, type Job, type JobEvent } from '../../src/core/model'
import { materialize, mergeEvents, overlaps } from '../../src/core/ledger'
import { addDays, dayAt, monday, monthStart } from '../../src/core/time'
import { publishTotals, readBoard, replaceRows } from './board'
import { catalogResult } from './board-model'
import { assertPrivate, driveFiles, managedFiles, privateFolder, pruneBackups } from './files'
import { createReport } from './report'
import { eligibleJobs, scheduledJobs } from './jobs'

const props = () => PropertiesService.getScriptProperties()
const newId = () => Utilities.getUuid()
type Book = GoogleAppsScript.Spreadsheet.Spreadsheet
function owner() {
  const email = Session.getEffectiveUser().getEmail().trim().toLowerCase()
  if (!z.email().safeParse(email).success) throw new Error('本人の Google アカウントで実行してください。')
  return email
}
function sheet(book: Book, key: keyof typeof tables) {
  const name = tables[key]
  const result = book.getSheetByName(name)
  if (!result || result.getRange(1, 1, 1, signatures[name].length).getDisplayValues()[0].join('|') !== signatures[name].join('|')) {
    throw new Error('CraftLog 専用表のタブまたは見出しを確認してください。')
  }
  return result
}
function openBook() {
  const id = props().getProperty('DATASET_ID')
  if (!id || id === props().getProperty('BOARD_ID')) throw new Error('CraftLog の初期設定を実行してください。')
  assertPrivate(id, 'application/vnd.google-apps.spreadsheet')
  const book = SpreadsheetApp.openById(id)
  const row = sheet(book, 'identity').getRange(2, 1, 1, 3).getDisplayValues()[0]
  if (row.join('|') !== ['craftlog-1', owner(), id].join('|')) throw new Error('CraftLog の本人確認に失敗しました。')
  return book
}
function serial<T>(run: () => T) {
  const lock = LockService.getScriptLock()
  if (!lock.tryLock(1000)) return
  try { return run() } finally { lock.releaseLock() }
}
export function setup() {
  return serial(() => {
    const p = props()
    const email = owner()
    const old = p.getProperty('DATASET_ID')
    if (old) {
      const book = openBook()
      Logger.log('CraftLog 専用表 ' + book.getUrl())
      return
    }
    const prepared = p.getProperty('PREPARED_DATASET_ID')
    if (prepared) {
      if (prepared === p.getProperty('BOARD_ID')) throw new Error('専用表とは別のファイルを掲示板に指定してください。')
      assertPrivate(prepared, 'application/vnd.google-apps.spreadsheet')
      privateFolder(p.getProperty('REPORTS_FOLDER_ID') ?? '')
      privateFolder(p.getProperty('BACKUPS_FOLDER_ID') ?? '')
      const book = SpreadsheetApp.openById(prepared)
      for (const key of Object.keys(tables) as (keyof typeof tables)[]) sheet(book, key)
      const identity = sheet(book, 'identity').getRange(2, 1, 1, 3)
      const values = identity.getDisplayValues()[0]
      const expected = ['craftlog-1', email, prepared]
      if (values.some(Boolean) && values.join('|') !== expected.join('|')) throw new Error('専用表の既存の本人情報を確認してください。')
      identity.setValues([expected])
      book.setSpreadsheetTimeZone('Asia/Tokyo')
      book.setSpreadsheetLocale('ja_JP')
      SpreadsheetApp.flush()
      p.setProperty('DATASET_ID', prepared)
      Logger.log('CraftLog 専用表 ' + book.getUrl())
      return
    }
    const root = DriveApp.createFolder('CraftLog')
    privateFolder(root.getId())
    const reports = root.createFolder('レポート')
    const backups = root.createFolder('バックアップ')
    const book = SpreadsheetApp.create('CraftLog 制作実績')
    book.setSpreadsheetTimeZone('Asia/Tokyo')
    book.setSpreadsheetLocale('ja_JP')
    book.getSheets()[0].setName(tables.identity)
    for (const name of Object.values(tables)) {
      const tab = book.getSheetByName(name) ?? book.insertSheet(name)
      tab.getRange(1, 1, 1, signatures[name].length).setValues([[...signatures[name]]])
        .setFontWeight('bold').setBackground('#eee9ff')
      tab.setFrozenRows(1)
    }
    sheet(book, 'identity').getRange(2, 1, 1, 3).setValues([['craftlog-1', email, book.getId()]])
    sheet(book, 'registry').getRange('A:F').setNumberFormat('@')
    sheet(book, 'registry').setColumnWidth(4, 420)
    DriveApp.getFileById(book.getId()).moveTo(root)
    SpreadsheetApp.flush()
    assertPrivate(book.getId())
    p.setProperties({ DATASET_ID: book.getId(), REPORTS_FOLDER_ID: reports.getId(), BACKUPS_FOLDER_ID: backups.getId() })
    Logger.log('CraftLog 専用表 ' + book.getUrl())
  })
}
export function installTriggers() {
  openBook()
  const old = ScriptApp.getProjectTriggers().filter(trigger => trigger.getHandlerFunction() === 'runCraftLogWorker')
  ScriptApp.newTrigger('runCraftLogWorker').timeBased().everyMinutes(15).create()
  old.forEach(trigger => ScriptApp.deleteTrigger(trigger))
}
function readRows<T>(book: Book, key: 'log' | 'catalog' | 'jobs', schema: z.ZodType<T>) {
  const tab = sheet(book, key)
  const len = tab.getLastRow() - 1
  if (!len) return []
  return tab.getRange(2, 1, len, 2).getValues().filter(row => row[0] || row[1]).map(([id, json]) => {
    const item = schema.parse(JSON.parse(String(json)))
    if ((item as { id: string }).id !== id) throw new Error('保存データの ID が一致しません。')
    return item
  })
}
const logs = (book: Book) => mergeEvents(readRows(book, 'log', eventSchema))
function readCatalog(book: Book) { return readRows(book, 'catalog', projectSchema) }
function saveJob(book: Book, job: Job) {
  const tab = sheet(book, 'jobs')
  const last = tab.getLastRow()
  const found = last > 1 ? tab.getRange(2, 1, last - 1, 1).createTextFinder(job.id).matchEntireCell(true).findNext() : null
  const row = found?.getRow()
  if (row) tab.getRange(row, 1, 1, 2).setValues([[job.id, JSON.stringify(job)]])
  else tab.appendRow([job.id, JSON.stringify(job)])
  SpreadsheetApp.flush()
}
function errorLog(book: Book, message: string, dedupeRecent = true) {
  const tab = sheet(book, 'errors')
  const last = tab.getLastRow()
  if (dedupeRecent && last > 1) {
    const old = JSON.parse(String(tab.getRange(last, 2).getValue())) as { at: number; message: string }
    if (old.message === message && Date.now() - old.at < 3_600_000) return
  }
  tab.appendRow([newId(), JSON.stringify({ at: Date.now(), message })])
  if (tab.getLastRow() > 301) tab.deleteRows(2, tab.getLastRow() - 301)
}
const boardFormat = 'estimates-v3'
function updateCatalog(book: Book, catalog: ReturnType<typeof readCatalog>) {
  const p = props()
  const updated = readBoard(book, catalog, p)
  const { unmatched, estimateErrors, unknownStatus, issues } = updated
  const last = p.getProperty('BOARD_ISSUES_HASH')
  if (issues.length) {
    const hash = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(issues)))
    if (last !== hash) {
      errorLog(book, '掲示板取込　ID未照合 ' + unmatched + ' 件、見積もり形式未対応 ' + estimateErrors + ' 件、未定義の状態 ' + unknownStatus + ' 件。', false)
      p.setProperty('BOARD_ISSUES_HASH', hash)
    }
  } else if (last) p.deleteProperty('BOARD_ISSUES_HASH')
  if (JSON.stringify(updated.catalog) !== JSON.stringify(catalog)) {
    replaceRows(sheet(book, 'catalog'), updated.catalog.map(p => [p.id, JSON.stringify(p)]), 2)
  }
  if (p.getProperty('BOARD_FORMAT') !== boardFormat) p.setProperty('BOARD_FORMAT', boardFormat)
  return updated
}
export function refreshBoard() {
  return serial(() => {
    const book = openBook()
    updateCatalog(book, readCatalog(book))
    props().setProperty('BOARD_LAST_READ', String(Date.now()))
  })
}
function storeBackup(book: Book, folder: string, job: Job, ledger: ReturnType<typeof logs>, catalog: ReturnType<typeof readCatalog>, now: number) {
  const id = book.getId()
  const existing = managedFiles(id, 'backup', job.id).find(file => file.id && file.mimeType === 'application/json')
  if (existing?.id) { assertPrivate(existing.id, 'application/json'); return existing.id }
  const name = 'CraftLog_Backup_' + job.period + '_' + job.id + '.json'
  const json = JSON.stringify({ format: 'craftlog-1', dataset: id, exported: now, source: 'cloud',
    catalog, events: ledger, timers: [], pending: [] })
  const file = driveFiles().create({ name, mimeType: 'application/json', parents: [folder],
    appProperties: { craftlog: id, kind: 'backup', key: job.id } }, Utilities.newBlob(json, 'application/json', name), { fields: 'id' })
  if (!file.id) throw new Error('バックアップを作成できませんでした。')
  return file.id
}
function validPeriod(task: Job['task'], date: string) {
  const today = dayAt()
  return daySchema.safeParse(date).success && (task === 'backup' || task === 'catalog' ||
    task === 'weekly' && date === monday(date) && date < monday(today) ||
    task === 'monthly' && date === monthStart(date) && date < monthStart(today))
}
export function worker() {
  return serial(() => {
    const now = Date.now()
    const book = openBook()
    const p = props()
    const ledger = logs(book)
    const dataset = materialize(ledger)
    const { records, cloud } = dataset
    let catalog = readCatalog(book)
    if (p.getProperty('BOARD_ID') && (p.getProperty('BOARD_FORMAT') !== boardFormat ||
        now - Number(p.getProperty('BOARD_LAST_READ')) >= 3_600_000)) {
      try {
        catalog = updateCatalog(book, catalog).catalog
        p.setProperty('BOARD_LAST_READ', String(now))
      } catch { errorLog(book, '掲示板が取得できませんでした。接続設定、権限、見出し、固定ID対照表を確認してください。') }
    }
    if (!dataset.conflicts.length) {
      try {
        // Republish once after a layout change, even if no work has been logged since the last run.
        const hashInput = JSON.stringify(['totals-v2', catalog, records, p.getProperties().BOARD_WRITE_APPROVED, p.getProperty('BOARD_TOTALS_GID')])
        const hash = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, hashInput))
        if (hash !== p.getProperty('LAST_TOTALS_HASH')) {
          publishTotals(book, catalog, records, p)
          p.setProperty('LAST_TOTALS_HASH', hash)
        }
      } catch { errorLog(book, '累計実績を反映できませんでした。承認済みの実績タブ設定を確認してください。') }
    } else errorLog(book, '編集が競合しているため実績の掲示板反映を保留しました。作業履歴で採用する版を選んでください。')
    const jobs = new Map(readRows(book, 'jobs', jobSchema).map(job => [job.id, job]))
    const requests = new Map<string, JobEvent>()
    const today = dayAt(now)
    for (const job of scheduledJobs(now, cloud, new Set(jobs.keys()))) {
      saveJob(book, job)
      jobs.set(job.id, job)
    }
    for (const event of ledger) {
      if (event.kind !== 'job') continue
      requests.set(event.id, event)
      if (jobs.has(event.id)) continue
      const period = event.period ?? dayAt(event.at)
      const job: Job = { id: event.id, task: event.task, period, at: event.at, status: 'queued', attempts: 0 }
      saveJob(book, job)
      jobs.set(job.id, job)
    }
    for (const job of jobs.values()) if (job.status === 'running' && job.attempts >= 5) {
      saveJob(book, { ...job, status: 'failed', at: now, message: '実行が中断され、再試行回数の上限に達しました。' })
    }
    const work = eligibleJobs([...jobs.values()], now)
    for (const item of work) {
      if (Date.now() - now > 240_000) break
      let job: Job = { ...item, status: 'running', attempts: item.attempts + 1, at: Date.now(), message: undefined }
      saveJob(book, job)
      try {
        if (!validPeriod(job.task, job.period)) {
          saveJob(book, { ...job, status: 'failed', attempts: 5, message: '終了済みの正しい集計期間を指定してください。' })
          continue
        }
        if (job.task === 'catalog') {
          if (!p.getProperty('BOARD_ID')) {
            saveJob(book, { ...job, status: 'failed', attempts: 5, message: '掲示板が設定されていません。' })
          } else {
            const result = updateCatalog(book, catalog)
            catalog = result.catalog
            p.setProperty('BOARD_LAST_READ', String(Date.now()))
            saveJob(book, { ...job, status: 'done', at: Date.now(), message: catalogResult(result.issues) })
          }
          continue
        }
        const isBackup = job.task === 'backup'
        const folder = privateFolder((isBackup ? cloud.backupsFolder || p.getProperty('BACKUPS_FOLDER_ID') :
          cloud.reportsFolder || p.getProperty('REPORTS_FOLDER_ID')) ?? '')
        const id = isBackup ? storeBackup(book, folder, job, ledger, catalog, now) :
          createReport(book.getId(), folder, job, requests.get(job.id)?.regenerate ?? false,
            { records, catalog, conflicts: dataset.conflicts.length, now },
            fileId => { job = { ...job, fileId }; saveJob(book, job) })
        saveJob(book, { ...job, fileId: id, status: 'done', at: Date.now(),
          url: isBackup ? 'https://drive.google.com/open?id=' + id : 'https://docs.google.com/document/d/' + id + '/edit' })
        if (!isBackup && requests.get(job.id)?.regenerate) {
          for (const old of jobs.values()) if (old.id !== job.id && old.task === job.task && old.period === job.period && old.status === 'done') {
            saveJob(book, { ...old, url: 'https://docs.google.com/document/d/' + id + '/edit', fileId: id, message: '再生成済み' })
          }
        }
      } catch {
        const message = job.task === 'catalog' ? '掲示板を取得できません。接続設定と固定ID対照表を確認してください。' :
          job.task === 'backup' ? 'バックアップに失敗しました。保存先と Drive の空き容量を確認してください。' :
          'レポートの生成に失敗しました。保存先の権限と Apps Script の実行状況を確認してください。'
        saveJob(book, { ...job, status: 'failed', at: Date.now(), message })
        errorLog(book, message)
      }
    }
    if (p.getProperty('LAST_PRUNE_DAY') !== today) {
      try { pruneBackups(book.getId(), now); p.setProperty('LAST_PRUNE_DAY', today) }
      catch { errorLog(book, '90日を過ぎたバックアップの整理に失敗しました。') }
    }
    if (overlaps(records).length) errorLog(book, '同じ制作区分に重複した実作業区間があります。作業履歴で確認してください。')
  })
}

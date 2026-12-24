import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import jsQR from 'jsqr'
import { PNG } from 'pngjs'
import { exampleProjects } from '../fixtures'
import { signatures } from '../../src/core/layout'
import { type LedgerEvent } from '../../src/core/model'

const book = 'fixture-spreadsheet-account-01'
const email = 'owner@example.invalid'

async function mockGoogle(context: BrowserContext, identity = email, accepted = true, catalog = exampleProjects) {
  const saved: string[][] = []
  await context.route('https://accounts.google.com/gsi/client', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.google = {accounts: {oauth2: {initTokenClient: options => ({
      requestAccessToken: () => options.callback({access_token:'fixture-session', expires_in:3600, scope:'openid email https://www.googleapis.com/auth/drive.file'})
    })}}};`,
  }))
  await context.route('https://openidconnect.googleapis.com/v1/userinfo', route => route.fulfill({
    json: { sub: '555500001', email: identity, email_verified: true },
  }))
  await context.route('https://www.googleapis.com/drive/v3/files/**', route => route.fulfill({
    json: { ownedByMe:true, shared:!accepted, capabilities:{canEdit:true} },
  }))
  await context.route('https://sheets.googleapis.com/**', async route => {
    const url = decodeURIComponent(route.request().url())
    if (url.includes('Identity!A1:C2')) return route.fulfill({ json:{ values: [signatures.Identity, ['craftlog-1', email, book]] } })
    if (url.includes(':append')) {
      expect(url).toContain('valueInputOption=RAW')
      const rows = route.request().postDataJSON() as { values: string[][] }
      saved.push(...rows.values)
      return route.fulfill({ json:{} })
    }
    if (url.includes(':batchGet')) return route.fulfill({ json: { valueRanges: [
      { values:[signatures.Events, ...saved] },
      { values:[signatures.Catalog, ...catalog.map((project, i) => [project.id, JSON.stringify(i ? project : {
        ...project, estimate: { min: 43200, max: 43200 }, remainingEstimate: { min: 14400, max: 21600 }, tentative: true,
      })])] },
      { values:[signatures.Jobs] }, { values:[signatures.Errors, ...[1, 2].map(at => [String(at), JSON.stringify({
        at, message: '掲示板取込　ID未照合 0 件、見積もり形式未対応 1 件、未定義の状態 0 件。',
      })])] },
    ] } })
    return route.fulfill({ status:404 })
  })
  return saved
}
async function login(page: Page) {
  await page.goto('./')
  await page.getByLabel('本人の Google メールアドレス').fill(email)
  await page.getByLabel('CraftLog 専用スプレッドシートID').fill(book)
  await page.getByLabel('OAuth ウェブクライアントID').fill('900000000-fixture.apps.googleusercontent.com')
  await page.getByLabel('Cloud プロジェクト番号').fill('900000000')
  await page.getByLabel('Picker のブラウザ API キー').fill('fixture-picker-value-00000000')
  await page.getByRole('button', { name: 'Google でログイン' }).click()
}
const nav = (page: Page, target: string) => page.getByRole('navigation').getByRole('link', { name: target, exact: true })

test('見積もりと累計実績は受注した案件とその工程だけを完了状態で絞り込む', async ({page,context}) => {
  const catalog = structuredClone(exampleProjects)
  Object.assign(catalog[0], {state:'paused', status:'募集中'})
  Object.assign(catalog[2], {state:'completed', status:'検収済み'})
  await mockGoogle(context,email,true,catalog)
  await login(page)
  await nav(page,'分析').click()
  const panel = page.getByRole('region',{name:/見積もりと累計実績/})
  const filter = panel.getByRole('combobox',{name:'受注案件'})
  await expect(filter).toHaveValue('both')
  await expect(panel).toContainText('風のブローチ')
  await expect(panel).toContainText('月の壁紙')
  await expect(panel).not.toContainText(/青いしおり|刺繍/)
  await filter.selectOption({label:'未完了'})
  await expect(panel).toContainText('風のブローチ')
  await expect(panel).not.toContainText(/月の壁紙|ラフ|青いしおり/)
  await filter.selectOption({label:'完了済み'})
  await expect(panel).toContainText('月の壁紙')
  await expect(panel).not.toContainText(/風のブローチ|下描き|青いしおり/)
  await filter.selectOption({label:'両方'})
  await expect(panel.locator('tbody tr')).toHaveCount(4)
})

test('未回答の作業確認を継続・寝落ち・止め忘れとして記録する', async ({page,context})=>{
  await mockGoogle(context)
  const at = (m:number)=>page.clock.setFixedTime(new Date(Date.parse('2026-12-12T22:00:00+09:00')+m*60000))
  await at(0)
  await login(page)
  const craft = page.getByRole('region',{name:'手芸制作',exact:true})
  const click = (name:string)=>page.getByRole('button',{name,exact:true}).click()
  const begin = async ()=>{
    await craft.getByLabel('手芸制作の案件').selectOption('craft-alpha')
    await craft.getByRole('button',{name:'計測を開始'}).click()
    await expect(craft.getByText('計測中',{exact:true})).toBeVisible()
  }
  await begin()
  await at(35)
  await expect(page.getByText('未回答の作業確認')).toBeVisible()
  await page.reload()
  await expect(page.getByText(/確認予定.*22:30:00/)).toBeVisible()
  await click('作業を続けていた')
  await expect(page.getByText('未回答の作業確認')).toHaveCount(0)
  await at(65)
  await expect(page.getByText('作業は続いていますか？')).toBeVisible()
  await at(425)
  await click('寝落ちした')
  await click('作業と睡眠を保存')
  await expect(page.getByLabel('最近の記録')).toContainText('1時間 5分')
  await nav(page,'睡眠').click()
  await expect(page.getByText('睡眠 · 6時間')).toBeVisible()
  await nav(page,'ホーム').click()
  await begin()
  await at(465)
  await click('止め忘れた')
  await page.getByLabel('実際の作業終了日時（JST）').fill('2026-12-13T05:15')
  await click('作業だけ保存')
  await expect(page.getByLabel('最近の記録')).toContainText('10分')
  await nav(page,'作業履歴').click()
  await expect(page.getByRole('main')).toContainText(/作業継続.*寝落ち/s)
  await expect(page.getByRole('main')).toContainText('止め忘れ')
})

test('未回答の確認時刻を保持し、寝落ちと止め忘れを後から確定する', async ({page,context})=>{
  await mockGoogle(context)
  const at = (m:number)=>page.clock.setFixedTime(new Date(Date.parse('2026-12-12T23:00:00+09:00')+m*60000))
  await at(0)
  await login(page)
  await nav(page,'睡眠').click()
  const click = (name:string)=>page.getByRole('button',{name,exact:true}).click()
  await click('休憩開始')
  await expect(page.getByRole('heading',{name:'休憩中'})).toBeVisible()
  await at(30)
  await expect(page.getByText('起きていますか？')).toBeVisible()
  await at(35)
  await expect(page.getByText('未回答の休憩確認')).toBeVisible()
  await at(390)
  await page.reload()
  await expect(page.getByText(/確認予定.*23:30:00/)).toBeVisible()
  await click('寝落ちした')
  await click('休憩と睡眠を保存')
  await expect(page.getByText('睡眠 · 6時間')).toBeVisible()
  await expect(page.getByText('休憩 · 30分')).toBeVisible()
  await click('休憩開始')
  await expect(page.getByRole('heading',{name:'休憩中'})).toBeVisible()
  await at(450)
  await click('止め忘れた')
  await page.getByLabel('実際の休憩終了日時（JST）').fill('2026-12-13T05:40')
  await click('休憩だけ保存')
  await expect(page.getByText('休憩 · 10分')).toBeVisible()
  await expect(page.getByText('未回答の休憩確認')).toHaveCount(0)
})

test('睡眠記録の共有先を拒否し、過去の週次・月次を作成して次回は更新する', async ({page,context}) => {
  await mockGoogle(context)
  const writes:string[] = []
  let shared = true
  await context.route('https://apis.google.com/js/api.js', route => route.fulfill({contentType:'application/javascript',
    body:`window.gapi={load(n,o){o.callback()}}
    window.google.picker={ViewId:{FOLDERS:'folders'},DocsViewMode:{LIST:'list'},
      DocsView:class{setMode(){} setIncludeFolders(){} setSelectFolderEnabled(){}},
      PickerBuilder:class{addView(){return this} setOAuthToken(){return this} setDeveloperKey(){return this}
        setAppId(){return this} setOrigin(){return this} setLocale(){return this}
        setCallback(cb){this.cb=cb;return this} build(){return {setVisible:()=>this.cb({action:'picked',docs:[{id:'fixture-dir'}]})}}}}`}))
  const file = { id:'fake', mimeType:'application/vnd.google-apps.document', parents:['fixture-dir'], ownedByMe:true, shared:false }
  await context.route('https://www.googleapis.com/drive/v3/files/fixture-dir**', route=>route.fulfill({json:{
    name:'睡眠記録',mimeType:'application/vnd.google-apps.folder',shared,ownedByMe:true,trashed:false}}))
  await context.route('https://www.googleapis.com/drive/v3/files?**',route=>route.fulfill({json:{files:writes.length>=2?[file]:[]}}))
  await context.route('https://www.googleapis.com/upload/drive/v3/files**',route=>{
    writes.push(route.request().method()+' '+route.request().postData())
    return route.fulfill({json:file})
  })
  await login(page)
  await nav(page,'睡眠').click()
  const click = (name:string) => page.getByRole('button',{name,exact:true}).click()
  await click('睡眠開始')
  await click('起床・保存')
  await click('睡眠記録フォルダを選択')
  await expect(page.getByText(/本人所有で共有していない/)).toBeVisible()
  expect(writes).toHaveLength(0)
  shared=false
  await click('睡眠記録フォルダを選択')
  await expect(page.getByText('保存済み 1件')).toBeVisible()
  expect(writes[0]).toMatch(/^POST .*週次/s)
  expect(writes[1]).toMatch(/^POST .*月次/s)
  await click('休憩開始')
  await click('休憩終了')
  await expect(page.getByText('保存済み 2件')).toBeVisible()
  expect(writes.slice(2).map(w=>w.slice(0,5))).toEqual(['PATCH','PATCH'])
  expect(writes[3]).toMatch(/睡眠　1回.*休憩　1回/s)
})

test('休憩確認と日付をまたぐ睡眠、ロック解除での一時停止', async ({ page, context }) => {
  const saved = await mockGoogle(context)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'IdleDetector', { value: class extends EventTarget {
      static async requestPermission() { return 'granted' }
      screenState = 'unlocked'
      async start() {
        for (const name of ['locked', 'unlocked']) window.addEventListener(name, () => {
          this.screenState = name
          this.dispatchEvent(new Event('change'))
        })
      }
    } })
  })
  const at = (m: number) => page.clock.setFixedTime(new Date(Date.parse('2026-12-12T23:30:00+09:00') + m * 60000))
  await at(0)
  await login(page)
  await nav(page,'睡眠').click()
  const click = (name: string) => page.getByRole('button',{name,exact:true}).click()
  await click('ロック解除で睡眠を一時停止する')
  await page.getByLabel('休憩中の確認間隔').selectOption('15')
  await click('休憩開始')
  await expect(page.getByRole('heading',{name:'休憩中'})).toBeVisible()
  await at(15)
  await click('起きている・休憩を続ける')
  await expect(page.getByText('起きていますか？')).toHaveCount(0)
  await at(30)
  await expect(page.getByText('起きていますか？')).toBeVisible()
  await click('睡眠開始')
  await expect(page.getByText('ロック解除を検知すると一時停止します。')).toBeVisible()
  await at(390)
  await page.evaluate(() => { window.dispatchEvent(new Event('locked')); window.dispatchEvent(new Event('unlocked')) })
  await expect(page.getByText('睡眠を一時停止中')).toBeVisible()
  await at(415)
  await click('起床・保存')
  await expect(page.getByText('睡眠 · 6時間')).toBeVisible()
  await page.reload()
  await expect(page.getByText('休憩 · 30分')).toBeVisible()
  expect(saved).toHaveLength(0)
})

test('除外案件は同期後に非表示になり、解除すると過去の記録も戻る', async ({ page, context }) => {
  const catalog = structuredClone(exampleProjects)
  catalog[0].state = 'paused'
  catalog[1].state = 'completed'
  const saved = await mockGoogle(context, email, true, catalog)
  await login(page)
  await nav(page, '作業履歴').click()
  await page.getByRole('button', { name: '手動登録' }).click()
  const form = page.getByRole('dialog')
  await form.getByRole('combobox', { name: '案件', exact: true }).selectOption('digital-alpha')
  await form.getByLabel('実作業時間（秒）').fill('360')
  await form.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => saved.length).toBe(1)
  const sync = page.getByRole('banner').getByRole('button', { name: '今すぐ同期' })
  const main = page.getByRole('main')
  await expect(main.getByRole('row').filter({ hasText: '月の壁紙' })).toContainText('6分')
  catalog[2].state = 'excluded'
  catalog[2].status = '除外'
  await sync.click()
  await expect(main).not.toContainText('月の壁紙')
  await page.getByRole('button', { name: '手動登録' }).click()
  await expect(form.locator('select').first()).not.toContainText('月の壁紙')
  await form.press('Escape')
  await nav(page, '案件').click()
  await expect(main.locator('.project-card')).toHaveCount(2)
  await expect(main).not.toContainText(/月の壁紙|除外/)
  await page.getByPlaceholder('案件名、案件番号、工程').fill('CL-201')
  await expect(main.locator('.project-card')).toHaveCount(0)
  await nav(page, 'ホーム').click()
  await expect(page.getByLabel('本日の制作時間')).toContainText('6分')
  await expect(main).not.toContainText('月の壁紙')
  await nav(page, '分析').click()
  await expect(main.locator('.metric').first()).toContainText('6分')
  await expect(main).not.toContainText(/月の壁紙|ラフ/)
  catalog[2] = exampleProjects[2]
  await sync.click()
  await expect(main).toContainText('月の壁紙')
  await nav(page, '作業履歴').click()
  await expect(main.getByRole('row').filter({ hasText: '月の壁紙' })).toContainText('6分')
  expect(saved).toHaveLength(1)
})

test('案件更新の再接続、結果の即時確認、未取込の通知と依頼の重複防止', async ({ page, context }) => {
  const saved = await mockGoogle(context)
  await login(page)
  await nav(page, '案件').click()
  await expect(page.getByText('青いしおり', { exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Google に再接続して更新' }).click()
  await expect(page.getByText(/更新依頼を送信しました/)).toBeVisible()
  expect(saved).toHaveLength(1)
  const [id, json] = saved[0]
  expect(JSON.parse(json).task).toBe('catalog')
  await context.route('https://sheets.googleapis.com/**', async route => {
    if (!route.request().url().includes(':batchGet')) return route.fallback()
    const project = { ...exampleProjects[0], name: '更新後のしおり' }
    const job = { id, task: 'catalog', status: 'done', at: Date.now(), attempts: 1,
      period: '2026-12-14', message: '未取込 1件（EX-4）。照合キーを確認してください。' }
    await route.fulfill({ json: { valueRanges: [
      { values: [signatures.Events, ...saved] },
      { values: [signatures.Catalog, [project.id, JSON.stringify(project)]] },
      { values: [signatures.Jobs, [id, JSON.stringify(job)]] }, { values: [signatures.Errors] },
    ] } })
  })
  await page.getByRole('button', { name: '更新状況を確認' }).click()
  await expect(page.getByText('更新後のしおり', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('未取込 1件（EX-4）')
  await expect(page.getByRole('button', { name: '案件を更新' })).toBeEnabled()
  expect(saved).toHaveLength(1)
})

test('古い画面がキャッシュに残っていても設定リンクを再読み込みするとQRボタンが使える', async ({ page, context }) => {
  await mockGoogle(context)
  await login(page)
  await expect(nav(page, '設定')).toBeVisible()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBeTruthy()
  // Stand in for an earlier installed shell that has no QR feature.
  await page.evaluate(async () => {
    const key = (await caches.keys()).find(key => key.startsWith('craftlog-shell:/CraftLog/:'))!
    const cache = await caches.open(key)
    await cache.put('./index.html', new Response('<h1>旧バージョン</h1>', { headers: { 'Content-Type': 'text/html;charset=utf-8' } }))
  })
  const settings = await context.newPage()
  await settings.goto(new URL('connect.html', page.url()).href)
  const button = settings.getByRole('button', { name: 'スマホ用QRコードを表示' })
  await expect(button).toBeInViewport()
  await settings.reload()
  await expect(button).toBeInViewport()
  await expect(settings).toHaveURL(/\/connect\.html#\/settings$/)
  await button.click()
  await expect(settings.getByRole('img', { name: '接続設定のQRコード' })).toBeVisible()
  await page.goto('./#/settings')
  await page.reload()
  await expect(page.getByRole('button', { name: 'スマホ用QRコードを表示' })).toBeInViewport()
})

test('QR画像から別端末で設定を引き継ぎ、本人認証して初めて案件を表示する', async ({ page, context, browser }, info) => {
  await mockGoogle(context)
  await login(page)
  await nav(page, '案件').click()
  await expect(page.getByText('初回見積もり')).toBeVisible()
  await expect(page.getByText('4時間 〜 6時間（仮）')).toBeVisible()
  await nav(page, '分析').click()
  const comparison = page.getByRole('row', { name: /青いしおり/ })
  await expect(comparison.getByRole('cell', { name: /初回 12時間.*残り 4時間 〜 6時間（仮）/ })).toBeVisible()
  await expect(comparison.getByRole('cell', { name: '−12時間', exact: true })).toBeVisible()
  await page.goto('./connect.html')
  await expect(page.locator('.error-list li')).toHaveCount(1)
  const button = page.getByRole('button', { name: 'スマホ用QRコードを表示' })
  await expect(button).toBeInViewport()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  await expect(button).toBeInViewport()
  await context.setOffline(false)
  await page.screenshot({ path: info.outputPath('settings.png') })
  await button.click()
  const dialog = page.getByRole('dialog')
  const image = dialog.getByRole('img', { name: '接続設定のQRコード' })
  await expect(image).toBeVisible()
  const { data, width, height } = PNG.sync.read(await image.screenshot())
  const url = jsQR(new Uint8ClampedArray(data), width, height)?.data
  expect(url).toBeTruthy()
  const link = new URL(url!)
  expect(link.origin + link.pathname).toBe(new URL('./connect.html', page.url()).href)
  expect(link.search).toBe('')
  expect(link.hash).toMatch(/^#\/setup\/1\/[\w-]+$/)
  const pin = (await dialog.locator('strong').innerText()).replace(/\s/g, '')
  expect(pin).toMatch(/^\d{8}$/)
  await page.screenshot({ path: info.outputPath('transfer.png') })
  await dialog.getByRole('button', { name: '閉じる' }).click()
  await expect(dialog).toHaveCount(0)
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    await mockGoogle(phone)
    const mobile = await phone.newPage()
    await mobile.goto(link.href)
    const input = mobile.getByLabel('確認コード')
    await expect(input).toBeVisible()
    expect(new URL(mobile.url()).hash).toBe('')
    await mobile.screenshot({ path: info.outputPath('receive.png') })
    await input.fill(pin === '00000000' ? '00000001' : '00000000')
    await mobile.getByRole('button', { name: '接続設定を読み込む' }).click()
    await expect(mobile.getByRole('alert')).toContainText('確認コードが違う')
    await input.fill(pin)
    await mobile.getByRole('button', { name: '接続設定を読み込む' }).click()
    await expect(mobile.getByText(email, { exact: true })).toBeVisible()
    await expect(mobile.getByRole('navigation')).toHaveCount(0)
    await mobile.getByRole('button', { name: 'Google でログイン' }).click()
    await expect(mobile.getByRole('heading', { name: '制作タイマー' })).toBeVisible()
    await nav(mobile, '案件').click()
    await expect(mobile.getByText('青いしおり', { exact: true })).toBeVisible()
  } finally {
    await phone.close()
  }
})

test('第三者と共有済み保存先を拒否し、画面に制作データを表示しない', async ({ page, context }) => {
  await mockGoogle(context, 'other@example.invalid')
  await login(page)
  await expect(page.getByRole('alert')).toContainText('許可された')
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await context.unrouteAll()
  await mockGoogle(context, email, false)
  await login(page)
  await expect(page.getByRole('alert')).toContainText('制限付き')
  await expect(page.getByText('青いしおり')).toHaveCount(0)
})

test('Picker で専用表を選んだ直後に権限が伝わるまで再試行する', async ({ page, context }) => {
  await mockGoogle(context)
  let metadataRequests = 0
  await context.route('https://www.googleapis.com/drive/v3/files/**', route => {
    metadataRequests++
    if (metadataRequests <= 2) {
      return route.fulfill({ status:403, json:{ error:{ errors:[{ reason:'appNotAuthorizedToFile' }] } } })
    }
    return route.fulfill({ json:{ ownedByMe:true, shared:false, capabilities:{ canEdit:true } } })
  })
  await context.route('https://apis.google.com/js/api.js', route => route.fulfill({
    contentType:'application/javascript',
    body:`
      window.gapi = { load(name, options) { options.callback() } }
      window.google.picker = {
        ViewId:{ SPREADSHEETS:'spreadsheets' }, DocsViewMode:{ LIST:'list' },
        DocsView:class { setMode() { return this } },
        PickerBuilder:class {
          addView() { return this }
          setOAuthToken() { return this }
          setDeveloperKey() { return this }
          setAppId() { return this }
          setOrigin() { return this }
          setLocale() { return this }
          setCallback(callback) { this.callback = callback; return this }
          build() { return { setVisible:() => this.callback({action:'picked',docs:[{id:${JSON.stringify(book)}}]}) } }
        }
      }
    `,
  }))
  await login(page)
  await expect(page.getByRole('heading', { name: '制作タイマー' })).toBeVisible()
  expect(metadataRequests).toBeGreaterThanOrEqual(3)
})

test('API が無効な場合は対象を表示し、Picker の再選択を求めない', async ({ page, context }) => {
  await mockGoogle(context)
  await context.route('https://sheets.googleapis.com/**', route => route.fulfill({
    status:403, json:{ error:{ details:[{ reason:'SERVICE_DISABLED' }] } },
  }))
  await login(page)
  await expect(page.getByRole('alert')).toContainText('Google Sheets API が有効になっていません')
  await expect(page.getByRole('navigation')).toHaveCount(0)
})

test('止め忘れ通知から継続し、終了確認と履歴から時刻を戻せる', async ({ page, context }, info) => {
  const saved = await mockGoogle(context)
  const start = Date.parse('2026-12-12T23:50:00+09:00')
  const advance = (minutes: number) => page.clock.setFixedTime(new Date(start + minutes * 60000))
  await advance(0)
  await login(page)
  await nav(page, '設定').click()
  await page.getByLabel('停止忘れの確認まで（分）').fill('15')
  await page.getByLabel('アプリ内の停止忘れ通知を表示').check()
  await page.getByRole('button', { name: '端末設定を保存' }).click()
  await expect(page.getByText('端末の設定を保存しました。')).toBeVisible()
  await nav(page, 'ホーム').click()
  const craft = page.getByRole('region', { name: '手芸制作', exact: true })
  await craft.getByLabel('手芸制作の案件').selectOption('craft-alpha')
  await craft.getByRole('button', { name: '計測を開始' }).click()
  await expect(craft.getByText('計測中', { exact: true })).toBeVisible()
  await advance(16)
  await expect(page.getByText('作業は続いていますか？')).toBeVisible()
  await page.getByRole('button', { name: /続ける（あと15分/ }).click()
  await expect(page.getByText('作業は続いていますか？')).toHaveCount(0)
  await advance(32)
  await page.getByRole('button', { name: '終了時刻を確認' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'キャンセル' }).click()
  await craft.getByRole('button', { name: '終了・保存' }).click()
  await expect(dialog).toBeVisible()
  expect(saved).toHaveLength(0)
  await dialog.getByRole('button', { name: '15分前' }).click()
  await expect(dialog.locator('.time-preview strong')).toHaveText('17分')
  await page.screenshot({ path: info.outputPath('end-time.png') })
  await dialog.getByRole('button', { name: 'この時刻で終了・保存' }).click()
  await expect.poll(() => saved.length).toBe(1)
  expect(JSON.parse(saved[0][1]).record.seconds).toBe(1020)
  await expect(page.getByLabel('本日の制作時間')).toContainText('7分')
  await nav(page, '作業履歴').click()
  await page.getByRole('button', { name: '下描きの終了時刻を修正' }).click()
  await dialog.getByLabel('実際の終了日時（JST）').fill('2026-12-12T23:55')
  await expect(dialog.locator('.time-preview strong')).toHaveText('5分')
  await dialog.getByRole('button', { name: '修正して保存' }).click()
  await expect.poll(() => saved.length).toBe(2)
  const corrected = JSON.parse(saved[1][1])
  expect(corrected.record.seconds).toBe(300)
  expect(corrected.parents).toEqual([saved[0][0]])
})

test('ブラウザ通知は案件名を含まず、再読込後も一時停止中の時刻を戻せる', async ({ page, context }) => {
  await mockGoogle(context)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'Notification', { value: {
      permission: 'granted', requestPermission: async () => 'granted',
    } })
    ServiceWorkerRegistration.prototype.getNotifications = async () => []
    ServiceWorkerRegistration.prototype.showNotification = async (title, options) => {
      document.documentElement.dataset.notice = JSON.stringify([title, options?.body])
    }
  })
  const start = Date.parse('2026-12-12T12:00:00+09:00')
  await page.clock.setFixedTime(new Date(start))
  await login(page)
  await nav(page, '設定').click()
  await page.getByLabel('停止忘れの確認まで（分）').fill('15')
  await page.getByLabel('ブラウザにも通知する').check()
  await page.getByRole('button', { name: '端末設定を保存' }).click()
  await expect(page.getByText('端末の設定を保存しました。')).toBeVisible()
  await nav(page, 'ホーム').click()
  const craft = page.getByRole('region', { name: '手芸制作', exact: true })
  await craft.getByLabel('手芸制作の案件').selectOption('craft-alpha')
  await craft.getByRole('button', { name: '計測を開始' }).click()
  await expect(craft.getByText('計測中', { exact: true })).toBeVisible()
  await page.clock.setFixedTime(new Date(start + 1140000))
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-notice', /計測中です/)
  expect(await page.locator('html').getAttribute('data-notice')).not.toMatch(/青いしおり|下描き/)
  await craft.getByRole('button', { name: '終了時刻を指定' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'キャンセル' }).click()
  await craft.getByRole('button', { name: '一時停止', exact: true }).click()
  await expect(page.getByText('作業は続いていますか？')).toHaveCount(0)
  await page.clock.setFixedTime(new Date(start + 7200000))
  await craft.getByRole('button', { name: '青いしおりの終了時刻を指定' }).click()
  await dialog.getByRole('button', { name: '15分前' }).click()
  await expect(dialog.locator('.time-preview strong')).toHaveText('4分')
  await dialog.getByRole('button', { name: 'この時刻で終了・保存' }).click()
  await expect(page.getByLabel('最近の記録')).toContainText('4分')
})

test('端末内の計測を再読込で復元し、再接続で同期する', async ({ page, context }, info) => {
  const saved = await mockGoogle(context)
  await login(page)
  await expect(page.getByRole('heading', { name: '制作タイマー' })).toBeVisible()
  const craft = page.getByRole('region', { name: '手芸制作', exact: true })
  const digital = page.getByRole('region', { name: 'デジタルコンテンツ制作', exact: true })
  await craft.getByLabel('手芸制作の案件').selectOption('craft-alpha')
  await craft.getByRole('button', { name: '計測を開始' }).click()
  await digital.getByLabel('デジタルコンテンツ制作の案件').selectOption('digital-alpha')
  await digital.getByRole('button', { name: '計測を開始' }).click()
  await craft.getByRole('button', { name: '案件を切り替える' }).click()
  await craft.getByLabel('手芸制作の案件').selectOption('craft-beta')
  await craft.getByRole('button', { name: '計測を開始' }).click()
  await expect(craft.getByRole('button', { name: '青いしおりを再開' })).toBeVisible()
  await expect(digital.getByText('計測中', { exact: true })).toBeVisible()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBeTruthy()
  await context.setOffline(true)
  await page.reload()
  await expect(craft.getByText('風のブローチ', { exact: true })).toBeVisible()
  await expect(digital.getByText('月の壁紙', { exact: true })).toBeVisible()
  await craft.getByRole('button', { name: '終了・保存' }).click()
  await craft.getByRole('button', { name: '青いしおりを再開' }).click()
  await craft.getByLabel('工程を切り替える').selectOption('sew')
  await expect(craft.getByText('刺繍', { exact: true })).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: info.outputPath('timer.png') })
  await nav(page, '作業履歴').click()
  await page.getByRole('button', { name: '手動登録' }).click()
  const form = page.getByRole('dialog')
  await form.getByRole('combobox', { name: '案件', exact:true }).selectOption('digital-alpha')
  await form.getByLabel('実作業時間（秒）').fill('360')
  await form.getByLabel('作業メモ（任意）').fill('<b>テスト記録</b>')
  await form.getByRole('button', { name: '保存', exact:true }).click()
  await expect(page.getByText('<b>テスト記録</b>', { exact: true })).toBeVisible()
  await context.setOffline(false)
  await page.getByRole('banner').getByRole('button', { name: 'Google に再接続' }).click()
  await expect.poll(() => saved.length).toBe(3)
  expect(new Set(saved.map(([id]) => id)).size).toBe(3)
  const manual = saved.map(([, json]) => JSON.parse(json) as LedgerEvent).find(e => e.kind === 'record' && e.record.memo.includes('テスト'))
  expect(manual?.kind === 'record' && manual.record.seconds).toBe(360)
  await page.getByRole('button', { name: 'ラフを編集' }).click()
  await form.getByLabel('実作業時間（秒）').fill('480')
  await form.getByRole('button', { name: '保存', exact:true }).click()
  await expect.poll(() => saved.length).toBe(4)
  await page.getByRole('button', { name: 'ラフを削除' }).click()
  await form.getByRole('button', { name: '削除する' }).click()
  await expect.poll(() => saved.length).toBe(5)
  await nav(page, '分析').click()
  await expect(page.getByRole('heading', { name:'見積もりと累計実績' })).toBeVisible()
  await page.getByRole('button', { name: '生成を依頼' }).click()
  await expect.poll(() => saved.length).toBe(6)
  await nav(page, '設定').click()
  await page.getByRole('combobox', { name: '外観' }).selectOption('dark')
  await page.getByRole('button', { name: '端末設定を保存' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name:'ログアウト', exact:true }).click()
  await form.getByRole('button', { name:'ログアウト', exact:true }).click()
  await expect(page.getByRole('heading', { name:'CraftLog にログイン' })).toBeVisible()
  await page.goto('./#/history')
  await expect(page.getByRole('navigation')).toHaveCount(0)
})

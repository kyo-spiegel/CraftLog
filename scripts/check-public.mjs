import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'

const git = (...args) => execFileSync('git', args, { encoding:'utf8', maxBuffer:32 * 1024 * 1024 })
const checks = [
  ['秘密鍵', /-----BEGIN (?:ENCRYPTED |OPENSSH |EC |RSA )?PRIVATE KEY-----/],
  ['Google のアクセストークン・リフレッシュトークン', /\b(?:ya29\.[\w-]{20,}|1\/\/[\w-]{30,})\b/],
  ['Google のクライアントシークレット', /\bGOCSPX-[\w-]{18,}\b/],
  ['Google API キー', /\bAIza[\w-]{30,}\b/],
  ['GitHub トークン', /\b(?:gh[pousr]_[A-Za-z0-9]{25,}|github_pat_[\w]{25,})\b/],
  ['非公開ファイルの可能性がある Google URL', /https?:\/\/(?:docs|drive)\.google\.com\/(?:spreadsheets\/d\/|document\/d\/|file\/d\/|drive\/(?:u\/\d+\/)?folders\/)[\w-]{20,}/],
  ['個人用メールアドレス', /\b[A-Z0-9._%+-]+@(?:gmail|googlemail|outlook|hotmail|icloud|yahoo|protonmail)\.[a-z.]{2,}/i],
]
const forbiddenFile = /(?:^|\/)(?:\.env[^/]*|\.clasp(?:rc)?\.json|client_secret[^/]*\.json|credentials[^/]*\.json|[^/]+\.(?:pem|key|csv)|private\/)/i
const verified = new Set()
const flagged = []
function inspect(name, contents) {
  if (forbiddenFile.test(name)) flagged.push([name, '公開対象外のファイル名'])
  for (const [type, pattern] of checks) if (pattern.test(contents)) flagged.push([name, type])
}
const publicFiles = git('ls-files','--cached','--others','--exclude-standard','-z').split('\0').filter(Boolean)
for (const file of new Set(publicFiles)) {
  if (existsSync(file) && statSync(file).isFile()) inspect(file, readFileSync(file, 'utf8'))
}
for (const folder of ['dist','dist-gas']) {
  if (!existsSync(folder)) throw new Error('先に npm run build を実行してください。')
  for (const file of readdirSync(folder, { recursive:true })) {
    const name = folder + '/' + file.replaceAll('\\','/')
    if (statSync(name).isFile()) inspect(name, readFileSync(name, 'utf8'))
  }
}
for (const commit of git('log','--all','--format=%H').trim().split('\n').filter(Boolean)) {
  inspect('Git ' + commit.slice(0, 8), git('show','-s','--format=%an%n%ae%n%cn%n%ce%n%B',commit))
  for (const entry of git('ls-tree','-r','-z',commit).split('\0').filter(Boolean)) {
    const [meta, path] = entry.split('\t')
    const [, kind, oid] = meta.split(' ')
    if (forbiddenFile.test(path)) flagged.push([commit.slice(0, 8) + ':' + path, '公開対象外のファイル名'])
    if (kind !== 'blob' || verified.has(oid)) continue
    verified.add(oid)
    inspect(commit.slice(0, 8) + ':' + path, git('cat-file','blob',oid))
  }
}
if (flagged.length) {
  for (const [name, type] of flagged) console.error(name, type)
  process.exitCode = 1
} else console.log('ソース、Git 履歴、ビルド成果物から既知の機密情報パターンは検出されませんでした。')

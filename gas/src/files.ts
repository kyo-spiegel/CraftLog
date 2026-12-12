const folderMime = 'application/vnd.google-apps.folder'
export const docMime = 'application/vnd.google-apps.document'
type File = {
  id?: string; createdTime?: string; appProperties?: Record<string, string>;
  shared?: boolean; ownedByMe?: boolean; trashed?: boolean; parents?: string[]; mimeType?: string; name?: string
}
type DriveFilesV3 = {
  get(id: string, options: { fields: string }): File
  list(options: { q: string; pageToken?: string; fields: string; orderBy: string; pageSize: number }): { files?: File[]; nextPageToken?: string }
  create(data: File, media: GoogleAppsScript.Base.Blob | null, options: { fields: string }): File
  update(data: File, id: string, media: null, options: { fields: string }): File
}
// The Apps Script declaration package exposes the Drive v2 shapes. The manifest enables v3.
export const driveFiles = () => Drive!.Files as unknown as DriveFilesV3

export function assertPrivate(id: string, mime?: string) {
  if (!/^[\w-]{10,130}$/.test(id)) throw new Error('Drive の設定を確認してください。')
  const value = driveFiles().get(id, { fields: 'ownedByMe,shared,trashed,mimeType' })
  if (value.ownedByMe !== true || value.shared !== false || value.trashed || mime && value.mimeType !== mime) {
    throw new Error('対象ファイル・フォルダの本人所有と「制限付き」の共有設定を確認してください。')
  }
}
export function privateFolder(id: string) {
  assertPrivate(id, folderMime)
  return id
}
export function managedFiles(dataset: string, kind: 'report' | 'backup', key?: string) {
  if (!/^[\w-]+$/.test(dataset) || key && !/^[\w:-]+$/.test(key)) throw new Error('Drive の管理キーが不正です。')
  const prop = (field: string, value: string) => "appProperties has { key='" + field + "' and value='" + value + "' }"
  const q = [ "'me' in owners", 'trashed=false', prop('craftlog', dataset), prop('kind', kind),
    ...(key ? [prop('key', key)] : [])].join(' and ')
  const files: File[] = []
  let pageToken: string | undefined
  do {
    const page = driveFiles().list({ q, pageToken, fields: 'nextPageToken,files(id,createdTime,appProperties,shared,ownedByMe,parents,mimeType)',
      orderBy: 'createdTime desc', pageSize: 100 })
    files.push(...page.files ?? [])
    pageToken = page.nextPageToken
  } while (pageToken)
  return files
}
export function markReady(id: string, props: Record<string, string>) {
  driveFiles().update({ appProperties: { ...props, ready: 'yes' } }, id, null, { fields: 'id' })
}
export function pruneBackups(dataset: string, now: number) {
  const cutoff = now - 90 * 86_400_000
  for (const file of managedFiles(dataset, 'backup')) {
    if (file.id && file.mimeType === 'application/json' && file.ownedByMe && !file.shared &&
      file.createdTime && Date.parse(file.createdTime) < cutoff) {
      driveFiles().update({ trashed: true }, file.id, null, { fields: 'id' })
    }
  }
}

import { validateConnection } from './google'
import type { Connection } from './core/store'

const prefix = '#/setup/1/'
const lifetime = 10 * 60_000
const encoder = new TextEncoder()
const invalid = 'QRコードを読み取れません。PCで再表示して読み直してください。'

// Consume before the login provider loads. Neither the passcode nor plaintext goes in the URL.
export function takeTransfer() {
  const hash = location.hash
  if (!hash.startsWith('#/setup/')) return null
  history.replaceState(null, '', location.pathname)
  return hash.startsWith(prefix) ? hash.slice(prefix.length) : ''
}

async function derive(code: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600_000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function createTransfer(connection: Connection) {
  const { email, book, client, project, pickerKey } = validateConnection(connection)
  const random = new Uint32Array(1)
  do { crypto.getRandomValues(random) } while (random[0] >= 4_200_000_000)
  const code = String(random[0] % 100_000_000).padStart(8, '0')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await derive(code, salt)
  const expires = Date.now() + lifetime
  const body = JSON.stringify([expires, email, book, client, project, pickerKey])
  if (body.length > 720) throw new Error(invalid)
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(body))
  const token = btoa(String.fromCharCode(...salt, ...iv, ...new Uint8Array(ciphertext)))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  return { fragment: prefix + token, code, expires }
}

export async function openTransfer(token: string, code: string): Promise<Connection> {
  if (!/^[\w-]{60,1100}$/.test(token) || token.length % 4 === 1 || !/^\d{8}$/.test(code)) throw new Error(invalid)
  const bytes = Uint8Array.from(atob(token.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
  const key = await derive(code, bytes.slice(0, 16))
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(16, 28) }, key, bytes.slice(28))
    .catch(() => { throw new Error('確認コードが違うか、QRコードが無効です。PCの表示を確認してください。') })
  const [expires, email, book, client, project, pickerKey] = JSON.parse(new TextDecoder().decode(clear))
  if (!Number.isSafeInteger(expires) || expires <= Date.now()) {
    throw new Error('有効期限を過ぎました。PCで新しいQRコードを表示してください。')
  }
  if (![email, book, client, project, pickerKey].every(value => typeof value === 'string')) throw new Error(invalid)
  return validateConnection({ email, book, client, project, pickerKey })
}

import { daySchema, type Segment, type WorkRecord } from './model'

const ONE_DAY = 86_400_000
const JST = 32_400_000
export const secondsAt = (ms: number) => Math.floor(ms / 1000) * 1000
export const dayAt = (ms = Date.now()) => new Date(ms + JST).toISOString().slice(0, 10)
export const startOfDay = (day: string) => Date.parse(daySchema.parse(day)) - JST
export const addDays = (day: string, count: number) => dayAt(startOfDay(day) + count * ONE_DAY)
export const monday = (day: string) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7))
export const monthStart = (day: string) => day.slice(0, 7) + '-01'
export function nextMonth(day: string, offset = 1) {
  const d = new Date(monthStart(day))
  d.setUTCMonth(d.getUTCMonth() + offset)
  return d.toISOString().slice(0, 10)
}
export const sumSegments = (segments: Segment[]) => segments.reduce((s, [a, b]) => s + (b - a) / 1000, 0)
export function recordSeconds(record: WorkRecord, from?: string, through?: string) {
  if (!from && !through) return record.seconds
  if (record.start === null) return (!from || record.day >= from) && (!through || record.day <= through) ? record.seconds : 0
  const lower = from ? startOfDay(from) : 0
  const upper = through ? startOfDay(addDays(through, 1)) : Infinity
  return record.segments.reduce((total, [a, b]) => total + Math.max(0, Math.min(b, upper) - Math.max(a, lower)) / 1000, 0)
}
export function formatTime(total: number, style: 'clock' | 'units' = 'units') {
  const n = Math.max(0, Math.floor(total))
  const [h, m, s] = [Math.floor(n / 3600), Math.floor(n % 3600 / 60), n % 60]
  if (style === 'clock') return [h, m, s].map(x => String(x).padStart(2, '0')).join(':')
  return [h ? h + '時間' : '', m ? m + '分' : '', s || !h && !m ? s + '秒' : ''].filter(Boolean).join(' ')
}
export const localInput = (ms: number) => new Date(ms + JST).toISOString().slice(0, 19)
export function parseLocal(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) throw new Error('日時を入力してください。')
  const ms = Date.parse(value + '+09:00')
  if (!Number.isFinite(ms) || !localInput(ms).startsWith(value)) throw new Error('日時を確認してください。')
  return ms
}

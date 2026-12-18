export type Session = { kind: 'break' | 'sleep'; start: number; since: number | null; elapsed: number; checked: number }
export type Rest = {
  missed?: Missed[]
  drive?: { folder: string; device: string; synced: number }
  interval: 15 | 30; unlock: boolean; current?: Session
  history: { kind: Session['kind']; start: number; end: number; seconds: number; reason?: string; missedAt?: number }[]
}
export type Missed = { start: number; due: number; limit?: number }
export const grace = 5 * 60000
export function markMissed(state: Rest, now: number): Rest {
  const s = state.current
  if (s?.kind !== 'break') return state
  const due = s.checked + state.interval * 60000
  if (now < due + grace) return state
  return { ...state, current: undefined, missed: [{ start:s.start, due }, ...state.missed ?? []] }
}
export function resolveMissed(state: Rest, id: number, slept: boolean, end: number, wake: number, now: number): Rest {
  const item = state.missed?.find(m => m.start === id)
  if (!item) return state
  const limit = Math.min(now, item.limit ?? now)
  if (!Number.isFinite(end) || end < item.start || end > limit || (!slept && end === item.start) ||
    (slept && (!Number.isFinite(wake) || wake <= end || wake > limit))) throw new Error('休憩開始から次の計測開始または現在までの日時を指定してください。')
  const rows: Rest['history'] = []
  const detail = { reason: slept ? '寝落ち' : '止め忘れ', missedAt:item.due }
  if (slept) rows.push({kind:'sleep', start:end, end:wake, seconds:Math.floor((wake-end)/1000), ...detail})
  if (end > item.start) rows.push({kind:'break', start:item.start, end, seconds:Math.floor((end-item.start)/1000), ...detail})
  return {...state, missed:state.missed?.filter(m=>m.start!==id), history:[...rows,...state.history]}
}
export const initialRest: Rest = { interval: 30, unlock: false, history: [] }
export const elapsed = (s: Session, now: number) => s.elapsed + (s.since === null ? 0 : Math.max(0, now - s.since))
export type Action = 'break' | 'sleep' | 'pause' | 'resume' | 'awake' | 'end'
export function transition(state: Rest, action: Action, now: number): Rest {
  const s = state.current
  const finish = () => s ? [{ kind: s.kind, start: s.start, end: s.since === null ? s.checked : now, seconds: Math.floor(elapsed(s, now) / 1000) }, ...state.history] : state.history
  if (action === 'break' || action === 'sleep') {
    if (s && !(s.kind === 'break' && action === 'sleep')) return state
    return { ...state, missed: state.missed?.map(m => m.limit ? m : {...m,limit:now}), history: finish(), current: { kind: action, start: now, since: now, elapsed: 0, checked: now } }
  }
  if (!s) return state
  if (action === 'end') return { ...state, current: undefined, history: finish() }
  if (action === 'awake') return { ...state, current: { ...s, checked: now } }
  if (action === 'pause' && s.since !== null) return { ...state, current: { ...s, elapsed: elapsed(s, now), since: null, checked: now } }
  if (action === 'resume' && s.since === null) return { ...state, current: { ...s, since: now } }
  return state
}

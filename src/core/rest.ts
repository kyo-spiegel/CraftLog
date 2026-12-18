export type Session = { kind: 'break' | 'sleep'; start: number; since: number | null; elapsed: number; checked: number }
export type Rest = {
  drive?: { folder: string; device: string; synced: number }
  interval: 15 | 30; unlock: boolean; current?: Session
  history: { kind: Session['kind']; start: number; end: number; seconds: number }[]
}
export const initialRest: Rest = { interval: 30, unlock: false, history: [] }
export const elapsed = (s: Session, now: number) => s.elapsed + (s.since === null ? 0 : Math.max(0, now - s.since))
export type Action = 'break' | 'sleep' | 'pause' | 'resume' | 'awake' | 'end'
export function transition(state: Rest, action: Action, now: number): Rest {
  const s = state.current
  const finish = () => s ? [{ kind: s.kind, start: s.start, end: s.since === null ? s.checked : now, seconds: Math.floor(elapsed(s, now) / 1000) }, ...state.history] : state.history
  if (action === 'break' || action === 'sleep') {
    if (s && !(s.kind === 'break' && action === 'sleep')) return state
    return { ...state, history: finish(), current: { kind: action, start: now, since: now, elapsed: 0, checked: now } }
  }
  if (!s) return state
  if (action === 'end') return { ...state, current: undefined, history: finish() }
  if (action === 'awake') return { ...state, current: { ...s, checked: now } }
  if (action === 'pause' && s.since !== null) return { ...state, current: { ...s, elapsed: elapsed(s, now), since: null, checked: now } }
  if (action === 'resume' && s.since === null) return { ...state, current: { ...s, since: now } }
  return state
}

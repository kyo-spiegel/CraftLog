import { recordSchema, type RecordEvent, type Segment, type Subject, type Timer, type WorkRecord, uuid } from './model'
import { dayAt, localInput, secondsAt, sumSegments } from './time'
import { grace } from './rest'

type Command =
  | { kind: 'start'; subject: Subject }
  | { kind: 'switch'; id: string; subject: Subject; end?: number }
  | { kind: 'finish'; id: string; end?: number }
  | { kind: 'pause' | 'resume' | 'confirm'; id: string }

const timerTime = (timer: Timer, now: number) => Math.max(secondsAt(now), timer.startOfSegment ?? timer.stopped ?? timer.start)
export function activeSegments(timer: Timer, now: number): Segment[] {
  const end = timerTime(timer, now)
  return timer.startOfSegment !== null && end > timer.startOfSegment
    ? [...timer.segments, [timer.startOfSegment, end]] : timer.segments
}
export const timerSeconds = (timer: Timer, now: number) => sumSegments(activeSegments(timer, now))
export const needsReminder = (timer: Timer, now: number, hours: number) =>
  timer.missedAt === undefined && timer.startOfSegment !== null && timerSeconds(timer, now) - (timer.confirmedSeconds ?? 0) >= hours * 3600

export function missedWork(timer: Timer, now: number, hours: number) {
  if (timer.startOfSegment === null || !needsReminder(timer,now,hours)) return timer
  const due = timer.startOfSegment + Math.max(0, (timer.confirmedSeconds ?? 0) + hours * 3600 - sumSegments(timer.segments)) * 1000
  return now >= due + grace ? { ...timer, missedAt:due } : timer
}
export function workNote(timer:Timer, answer:string) {
  return [timer.checkNote, answer + '（未回答の確認予定 ' + localInput(timer.missedAt!).replace('T',' ') + ' JST）']
    .filter(Boolean).join('\n').slice(-1500)
}

// Clip actual working intervals so breaks and time on either side of midnight stay in place.
export function trimTime(start: number, original: Segment[], limit: number, end: number) {
  if (!Number.isSafeInteger(end) || end % 1000 || end <= start) throw new Error('開始時刻より後を指定してください。')
  if (end > limit) throw new Error('元の終了時刻より後には設定できません。')
  const segments = original.filter(([a]) => a < end).map(([a, b]): Segment => [a, Math.min(b, end)])
  const seconds = sumSegments(segments)
  if (!seconds) throw new Error('実作業時間が1秒以上になるように指定してください。')
  return { end, segments, seconds, pause: (end - start) / 1000 - seconds }
}
function pause(timer: Timer, time: number): Timer {
  if (timer.startOfSegment === null) return timer
  return { ...timer, startOfSegment: null, stopped: timerTime(timer, time), segments: activeSegments(timer, time) }
}
export function timerTransition(current: Timer[], command: Command, now: number, makeId = uuid) {
  const time = secondsAt(now)
  let timers = [...current]
  let saved: WorkRecord | undefined
  const create = (subject: Subject, start = time): Timer => ({
    id: makeId(), subject, start, startOfSegment: start, stopped: null, segments: [],
  })
  const pauseCategory = (subject: Subject, except?: string) => {
    timers = timers.map(timer => timer.subject.category === subject.category && timer.id !== except ? pause(timer, time) : timer)
  }
  if (command.kind === 'start') {
    const existing = timers.find(timer => timer.subject.projectId === command.subject.projectId &&
      timer.subject.stageId === command.subject.stageId && timer.subject.category === command.subject.category)
    if (existing) return timerTransition(timers, { kind: 'resume', id: existing.id }, now, makeId)
    pauseCategory(command.subject)
    timers.push(create(command.subject))
    return { timers, saved }
  }
  const timer = timers.find(item => item.id === command.id)
  if (!timer) throw new Error('別の画面で計測状態が変更されました。')
  if (command.kind === 'confirm') {
    if (timer.startOfSegment === null && !timer.missedAt) throw new Error('この計測は一時停止中です。')
    timers = timers.map(item => item.id === timer.id ? { ...timer, confirmedSeconds: timerSeconds(timer, time),
      checkNote:timer.missedAt ? workNote(timer,'作業継続') : timer.checkNote, missedAt:undefined } : item)
  } else if (command.kind === 'pause') {
    timers = timers.map(item => item.id === timer.id ? pause(item, time) : item)
  } else if (command.kind === 'resume') {
    pauseCategory(timer.subject, timer.id)
    if (timer.startOfSegment === null) timers = timers.map(item => item.id === timer.id
      ? { ...item, startOfSegment: timerTime(item, time), stopped: null } : item)
  } else if (command.kind === 'finish' || command.kind === 'switch') {
    const segments = activeSegments(timer, time)
    const end = timer.stopped ?? timerTime(timer, time)
    const seconds = sumSegments(segments)
    const timing = command.end === undefined ? { end, segments, seconds, pause: (end - timer.start) / 1000 - seconds }
      : trimTime(timer.start, segments, Math.min(end, time), command.end)
    saved = recordSchema.parse({
      id: timer.id, subject: timer.subject, day: dayAt(timer.start), start: timer.start,
      ...timing, memo: timer.checkNote ?? '', method: 'timer',
      created: end, updated: end, version: 1, deleted: false,
    })
    timers = timers.filter(item => item.id !== timer.id)
    if (command.kind === 'switch') {
      const next = timerTransition(timers, { kind: 'start', subject: command.subject }, Math.max(end, time), makeId)
      timers = next.timers
    }
  }
  return { timers, saved }
}
export type TimerCommand = Command

export function recordChange(record: WorkRecord, parents: RecordEvent[], now = Date.now(), id = uuid()): RecordEvent {
  const at = Math.max(now, record.created, ...parents.map(p => p.at + 1))
  return { kind: 'record', id, parents: parents.map(p => p.id), at,
    record: recordSchema.parse({ ...record, updated: at, version: Math.max(0, ...parents.map(p => p.record.version)) + 1 }) }
}

export function manualTime(day: string, duration: number, start: number | null, end: number | null, pause: number) {
  if (start === null && end === null && Number.isSafeInteger(duration) && duration > 0) {
    return { day, seconds: duration, start: null, end: null, pause: 0, segments: [] as Segment[] }
  }
  if (start !== null && end !== null && Number.isSafeInteger(pause) && pause >= 0 && end - start > pause * 1000) {
    const workEnd = end - pause * 1000
    return { day: dayAt(start), seconds: (workEnd - start) / 1000, start, end, pause, segments: [[start, workEnd]] as Segment[] }
  }
  throw new Error('作業時間を正しく入力してください。終了は開始より後、休憩は作業枠より短くしてください。')
}

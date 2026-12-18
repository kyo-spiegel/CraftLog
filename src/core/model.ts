import { z } from 'zod'

export const categories = ['craft', 'digital'] as const
export const categoryLabel = { craft: '手芸制作', digital: 'デジタルコンテンツ制作' }
export const categorySchema = z.enum(categories)
export type Category = z.infer<typeof categorySchema>
const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)
const epoch = z.number().int().min(0).max(8_640_000_000_000)
const seconds = z.number().int().nonnegative().max(8_640_000_000)
export const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const time = Date.parse(value)
  return value >= '1970-01-01' && value <= '9998-12-31' && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
})
const text = z.string().trim().min(1).max(300)
const estimate = z.object({ min: seconds, max: seconds }).refine(e => e.min <= e.max).nullable()
const stageSchema = z.object({ id: identifier, name: text, estimate, archived: z.boolean().default(false) })
export const projectSchema = z.object({
  id: identifier, number: text, name: text, category: categorySchema, status: text,
  state: z.enum(['active', 'paused', 'completed', 'excluded']), estimate,
  remainingEstimate: estimate.optional(), tentative: z.boolean().optional(),
  brief: z.string().max(1000).optional(), stages: z.array(stageSchema).max(100),
}).refine(p => new Set(p.stages.map(s => s.id)).size === p.stages.length)
export type Project = z.infer<typeof projectSchema>
export type Stage = Project['stages'][number]

export const subjectSchema = z.object({
  projectId: identifier, number: text, project: text, category: categorySchema,
  stageId: identifier, stage: text,
})
export type Subject = z.infer<typeof subjectSchema>
export function subjectOf(project: Project, stage: Stage): Subject {
  return { projectId: project.id, number: project.number, project: project.name,
    category: project.category, stageId: stage.id, stage: stage.name }
}

export const segmentSchema = z.tuple([epoch, epoch]).refine(([start, end]) => start < end &&
  start % 1000 === 0 && end % 1000 === 0)
export type Segment = z.infer<typeof segmentSchema>
export const recordSchema = z.object({
  id: identifier, subject: subjectSchema, day: daySchema, start: epoch.nullable(), end: epoch.nullable(),
  segments: z.array(segmentSchema).max(1500), pause: seconds, seconds,
  memo: z.string().max(2000), method: z.enum(['timer', 'manual']),
  created: epoch, updated: epoch, version: z.number().int().positive(), deleted: z.boolean(),
}).superRefine((record, context) => {
  const { start, end, segments } = record
  const timed = start !== null && end !== null && end >= start && start % 1000 === 0 && end % 1000 === 0
  const untimed = start === null && end === null && !segments.length && record.pause === 0
  const validTimed = timed && segments.every(([a, b], i) =>
    a >= start && b <= end && (!i || a >= segments[i - 1][1])) &&
    segments.reduce((total, [a, b]) => total + (b - a) / 1000, 0) === record.seconds &&
    (end - start) / 1000 === record.seconds + record.pause &&
    new Date(start + 32_400_000).toISOString().slice(0, 10) === record.day
  if ((!untimed && !validTimed) || (record.method === 'timer' && untimed) || record.created > record.updated) {
    context.addIssue({ code: 'custom', message: '記録の日時または時間に矛盾があります。' })
  }
})
export type WorkRecord = z.infer<typeof recordSchema>
export const timerSchema = z.object({
  id: identifier, subject: subjectSchema, start: epoch, startOfSegment: epoch.nullable(),
  stopped: epoch.nullable(), segments: z.array(segmentSchema).max(1500), confirmedSeconds: seconds.optional(),
  missedAt: epoch.optional(), checkNote: z.string().max(1500).optional(),
}).refine(t => t.start % 1000 === 0 &&
  ((t.startOfSegment !== null && t.stopped === null && t.startOfSegment % 1000 === 0 && t.startOfSegment >= t.start) ||
    (t.startOfSegment === null && t.stopped !== null && t.stopped % 1000 === 0 && t.stopped >= t.start)) &&
  t.segments.every(([a, b], i) => a >= t.start && b <= (t.startOfSegment ?? t.stopped!) &&
    (!i || a >= t.segments[i - 1][1])))
export type Timer = z.infer<typeof timerSchema>
export const cloudSchema = z.object({
  weekly: z.boolean(), monthly: z.boolean(), reportsFolder: z.string().regex(/^[\w-]*$/).max(130),
  backupsFolder: z.string().regex(/^[\w-]*$/).max(130),
})
export const defaultCloud = { weekly: true, monthly: true, reportsFolder: '', backupsFolder: '' }
export type CloudSettings = z.infer<typeof cloudSchema>
export const preferencesSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']), hours: z.number().int().min(1).max(72),
  clock: z.enum(['clock', 'units']), reminder: z.boolean(), reminderHours: z.number().min(0.25).max(24).multipleOf(0.25),
  browserReminder: z.boolean().default(false),
})
export type Preferences = z.infer<typeof preferencesSchema>
export const defaultPreferences: Preferences = {
  theme: 'system', hours: 6, clock: 'clock', reminder: true, reminderHours: 0.5, browserReminder: false,
}
const eventBase = { id: identifier, at: epoch }
export const eventSchema = z.discriminatedUnion('kind', [
  z.object({ ...eventBase, kind: z.literal('record'), parents: z.array(identifier).max(200), record: recordSchema }),
  z.object({ ...eventBase, kind: z.literal('settings'), config: cloudSchema }),
  z.object({ ...eventBase, kind: z.literal('job'), task: z.enum(['weekly', 'monthly', 'backup', 'catalog']),
    period: daySchema.optional(), regenerate: z.boolean() }),
])
export type LedgerEvent = z.infer<typeof eventSchema>
export type RecordEvent = Extract<LedgerEvent, { kind: 'record' }>
export type JobEvent = Extract<LedgerEvent, { kind: 'job' }>
export const jobSchema = z.object({
  id: identifier, task: z.enum(['weekly', 'monthly', 'backup', 'catalog']), period: z.string(),
  status: z.enum(['queued', 'running', 'done', 'failed']), at: epoch, attempts: z.number().int().nonnegative(),
  message: z.string().optional(), url: z.string().optional(), fileId: z.string().optional(),
})
export type Job = z.infer<typeof jobSchema>
export const errorSchema = z.object({ at: epoch, message: z.string().max(350) })
export type AppError = z.infer<typeof errorSchema>
export const uuid = (): string => globalThis.crypto.randomUUID()

export function googleLink(value: string | undefined, allowed: string[]) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && allowed.includes(url.hostname) && !url.username &&
      !url.password && !url.port) return url.href
  } catch { /* Invalid links stay hidden. */ }
}

import type { CloudSettings, Job } from '../../src/core/model'
import { closedPeriod } from '../../src/core/stats'
import { dayAt, monday } from '../../src/core/time'

export function scheduledJobs(now: number, cloud: CloudSettings, priorIds: Set<string>): Job[] {
  const date = dayAt(now)
  const tasks = [['weekly', cloud.weekly], ['monthly', cloud.monthly], ['backup', true]] as const
  return tasks.flatMap(([task, enabled]) => {
    if (!enabled) return []
    const period = task === 'backup' ? monday(date) : closedPeriod(task, date).from
    const id = 'auto-' + task + '-' + period
    return priorIds.has(id) ? [] : [{ id, task, period, at: now, status: 'queued', attempts: 0 }]
  })
}
export function eligibleJobs(jobs: Job[], now: number) {
  return jobs.filter(job => job.status === 'queued' ||
    job.status === 'running' && job.attempts < 5 ||
    job.status === 'failed' && job.attempts < 5 && now >= job.at + 900_000 * 2 ** Math.max(0, job.attempts - 1))
    .sort((a, b) => a.at - b.at).slice(0, 4)
}

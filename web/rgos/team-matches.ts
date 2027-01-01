import { projectKey } from '../../rgos/server/project-key.mjs'
import type { Task } from './work-board'

// Suggestions only. Exact matching and claiming always go through the
// scoped board service. Keep distinguishing numbers such as "take 1".
const filler = new Set([
  'a',
  'an',
  'and',
  'at',
  'by',
  'for',
  'from',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
])
function words(title: string) {
  return new Set(
    projectKey(title)
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter((word) => !filler.has(word)),
  )
}
function similarity(a: Set<string>, b: Set<string>) {
  let common = 0
  for (const word of a) if (b.has(word)) common++
  if (!common || (common < 2 && (a.size > 1 || b.size > 1))) return 0
  return (2 * common) / (a.size + b.size)
}

export function relatedTasks(title: string, tasks: Task[]) {
  const key = words(title)
  return tasks
    .map((item) => ({ item, score: similarity(key, words(item.title)) }))
    .filter((match) => match.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((match) => match.item)
}

// Index at most 200 recent rows once per refresh, independently of search.
// Keep completed work visible before starting another assignment.
export function findOverlaps(tasks: Task[]) {
  const result = new Set<string>()
  const projects = new Map<string, { id: string; key: Set<string> }[]>()
  for (const task of tasks) {
    if (task.stage === 'released') continue
    const project = projectKey(task.project)
    const group = projects.get(project) ?? []
    const key = words(task.title)
    for (const other of group) {
      if (similarity(key, other.key) >= 0.5) {
        result.add(other.id)
        result.add(task.id)
      }
    }
    group.push({ id: task.id, key })
    projects.set(project, group)
  }
  return result
}

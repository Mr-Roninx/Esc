import * as fs from 'fs'
import * as path from 'path'

export function safeTaskFileName(taskId: string): string {
  return `${taskId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`
}

export function getTaskAgentId(task: any): string | undefined {
  const id = task?.agent?.id ?? task?.agent?.model
  if (typeof id === 'string' && id.trim() && id !== 'unknown') {
    return id.trim()
  }
  return undefined
}

export function findOpenTask(tasksDir: string, agentId?: string): string | null {
  if (!fs.existsSync(tasksDir)) return null
  const files = fs.readdirSync(tasksDir).filter((f) => f.endsWith('.json')).sort()
  const normalizedAgent = agentId && agentId !== 'unknown' ? agentId.trim() : undefined
  let firstOpen: string | null = null

  for (const f of files) {
    try {
      const full = path.join(tasksDir, f)
      const task = JSON.parse(fs.readFileSync(full, 'utf-8'))
      if (task && typeof task === 'object' && task.status !== 'done') {
        if (!firstOpen) firstOpen = full
        if (normalizedAgent) {
          if (getTaskAgentId(task) === normalizedAgent) return full
        } else {
          return full
        }
      }
    } catch {
      // ignore corrupt task files
    }
  }
  return normalizedAgent ? null : firstOpen
}

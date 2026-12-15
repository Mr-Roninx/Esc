import * as fs from 'fs'
import * as path from 'path'
import { workspacePath } from '../workspace-boundary'
import { atomicWritePrivateFile } from '../atomic-file'

const MAX_PROCESSED_WEBHOOKS = 10_000

function getProcessedWebhooksPath(projectRoot: string): string {
  return workspacePath(projectRoot, '.esc/processed-webhooks.json')
}

export function isWebhookProcessed(eventId: string, projectRoot: string = process.cwd()): boolean {
  if (!eventId) return false
  const p = getProcessedWebhooksPath(projectRoot)
  if (!fs.existsSync(p)) return false
  try {
    const list = JSON.parse(fs.readFileSync(p, 'utf-8'))
    return Array.isArray(list) && list.includes(eventId)
  } catch {
    return false
  }
}

export function markWebhookProcessed(eventId: string, projectRoot: string = process.cwd()): void {
  if (!eventId) return
  const p = getProcessedWebhooksPath(projectRoot)
  try {
    const dir = path.dirname(p)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    let list: string[] = []
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'))
      if (Array.isArray(parsed)) list = parsed.filter((item) => typeof item === 'string')
    }
    if (!list.includes(eventId)) {
      list.push(eventId)
      if (list.length > MAX_PROCESSED_WEBHOOKS) {
        list = list.slice(-MAX_PROCESSED_WEBHOOKS)
      }
      atomicWritePrivateFile(p, JSON.stringify(list, null, 2))
    }
  } catch {
    // ignore storage write failures for webhook deduplication marker
  }
}

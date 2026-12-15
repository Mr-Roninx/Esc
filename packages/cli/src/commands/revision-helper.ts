import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { GraphTransactionService, JsonlStore } from '@esc/dictionary'
import { findOpenTask } from './task-utils'

export interface PublishRevisionResult {
  revision: number
  manifestPath: string
}

/**
 * Publishes an atomic canonical revision snapshot to .esc/HEAD and records it in JSONL history.
 */
export async function commitProjectRevision(
  projectRoot: string,
  actorId: string,
  principalType: 'cli' | 'agent' | 'service' = 'cli',
  sourceCommit?: string,
  scope: string = 'main'
): Promise<PublishRevisionResult> {
  const store = new JsonlStore(projectRoot)
  const tx = new GraphTransactionService(projectRoot, store)
  const currentRev = tx.getCurrentRevision()
  const opId = `${actorId.replace(/[^a-zA-Z0-9_-]/g, '_')}:${Date.now()}:${crypto.randomBytes(2).toString('hex')}`
  const commit = await tx.commit({
    expectedRevision: currentRev,
    operationId: opId,
    actor: { id: actorId, principalType },
    delta: {
      upsertNodes: store.getNodes(),
      upsertEdges: store.getEdges(),
    },
    sourceCommit,
    scope,
  })
  return { revision: commit.revision, manifestPath: commit.manifestPath }
}

/**
 * Resolves explicit CLI/MCP update paths into either scoped directories or targetFiles.
 */
export function resolveUpdateTargets(
  projectRoot: string,
  validatedPaths: string[]
): { scope?: string; targetFiles?: string[] } {
  if (validatedPaths.length === 0) return {}
  if (validatedPaths.length === 1) {
    const target = validatedPaths[0]
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      const relDir = path.relative(projectRoot, target).replace(/\\/g, '/')
      return { scope: relDir && !relDir.startsWith('..') ? relDir : '.' }
    }
    const relFile = path.relative(projectRoot, target).replace(/\\/g, '/')
    if (relFile && !relFile.startsWith('..')) {
      return { targetFiles: [relFile] }
    }
    return {}
  }

  const targetFiles: string[] = []
  for (const p of validatedPaths) {
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
      // Directory mixed with files: fall back to full incremental scan
      return {}
    }
    const rel = path.relative(projectRoot, p).replace(/\\/g, '/')
    if (rel && !rel.startsWith('..')) {
      targetFiles.push(rel)
    }
  }
  return targetFiles.length > 0 ? { targetFiles } : {}
}

/**
 * Records touched relative paths onto the currently open task in .esc/tasks, if any.
 */
export function recordOpenTaskTouchedFiles(projectRoot: string, validatedPaths: string[], agentId?: string): void {
  if (validatedPaths.length === 0) return
  const tasksDir = path.join(projectRoot, '.esc', 'tasks')
  const explicitAgent = agentId?.trim() || process.env.ESC_AGENT_ID?.trim() || process.env.ESC_AGENT_MODEL?.trim()
  const taskFile = findOpenTask(tasksDir, explicitAgent) ?? findOpenTask(tasksDir)
  if (!taskFile) return
  try {
    const task = JSON.parse(fs.readFileSync(taskFile, 'utf-8'))
    const touchedFiles: string[] = Array.isArray(task.touchedFiles)
      ? task.touchedFiles
      : Array.isArray(task.touched)
        ? [...task.touched]
        : []
    for (const vp of validatedPaths) {
      const rel = path.relative(projectRoot, vp).replace(/\\/g, '/')
      if (rel && !rel.startsWith('..') && !touchedFiles.includes(rel)) {
        touchedFiles.push(rel)
      }
    }
    task.touchedFiles = touchedFiles
    task.touched = touchedFiles
    fs.writeFileSync(taskFile, JSON.stringify(task, null, 2), 'utf-8')
  } catch {
    // ignore malformed task state
  }
}

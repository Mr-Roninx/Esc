import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { GraphTransactionService, JsonlStore } from '@esc/dictionary'
import { listOpenTasks, pickOpenTask, resolveAgentId, updateTaskFile } from '../memory'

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
  const currentRev = await tx.recoverInterruptedCommit()
  const opId = `${actorId.replace(/[^a-zA-Z0-9_-]/g, '_')}:${Date.now()}:${crypto.randomBytes(2).toString('hex')}`
  const commit = await tx.commit({
    expectedRevision: currentRev,
    operationId: opId,
    actor: { id: actorId, principalType },
    delta: {
      upsertNodes: store.getNodes(),
      upsertEdges: store.getEdges(),
    },
    alreadyStored: true,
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
 * Records touched relative paths on the agent's open task. Returns false when several agents have
 * tasks open and the caller didn't say which one this is.
 */
export function recordOpenTaskTouchedFiles(projectRoot: string, validatedPaths: string[], agentId?: string): boolean {
  if (validatedPaths.length === 0) return true
  const agent = resolveAgentId(agentId)
  const target = pickOpenTask(projectRoot, agent)
  if (!target) return Boolean(agent) || listOpenTasks(projectRoot).length === 0

  updateTaskFile(target.file, (task) => {
    const touchedFiles = [...(task.touchedFiles ?? task.touched ?? [])]
    for (const vp of validatedPaths) {
      const rel = path.relative(projectRoot, vp).replace(/\\/g, '/')
      if (rel && !rel.startsWith('..') && !touchedFiles.includes(rel)) touchedFiles.push(rel)
    }
    task.touchedFiles = touchedFiles
    task.touched = touchedFiles
  })
  return true
}

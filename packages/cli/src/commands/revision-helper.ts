import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { EscError, GraphTransactionService, JsonlStore, Pipeline, type PipelineResult } from '@esc/dictionary'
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
  const opId = `${actorId.replace(/[^a-zA-Z0-9_-]/g, '_')}:${Date.now()}:${crypto.randomBytes(2).toString('hex')}`
  const commitOnce = async () => {
    const store = new JsonlStore(projectRoot)
    const tx = new GraphTransactionService(projectRoot, store)
    return tx.commit({
      expectedRevision: await tx.recoverInterruptedCommit(),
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
  }
  // The map is saved already. When another update recorded a revision first, this one comes after it
  let commit: Awaited<ReturnType<typeof commitOnce>> | undefined
  for (let attempt = 1; !commit; attempt++) {
    try {
      commit = await commitOnce()
    } catch (err) {
      if (!(err instanceof EscError) || err.code !== 'REVISION_CONFLICT' || attempt === 10) throw err
    }
  }
  return { revision: commit.revision, manifestPath: commit.manifestPath }
}

export interface UpdateMapOptions {
  noLlm?: boolean
  agentId?: string
  scope?: string
  targetFiles?: string[]
}

/** Reads what changed since the last update into the map and saves it as a new revision. */
export async function updateMap(
  projectRoot: string,
  { noLlm, agentId, scope, targetFiles }: UpdateMapOptions = {}
): Promise<PipelineResult & { revision: number }> {
  const pipeline = new Pipeline({ projectRoot, fullScan: false, noLlm, scope, targetFiles, skipRevisionAppend: true })
  let result: PipelineResult
  try {
    result = await pipeline.run()
  } finally {
    pipeline.close()
  }
  const { revision } = await commitProjectRevision(
    projectRoot,
    agentId ? `esc:agent:${agentId}` : 'esc:cli:update',
    agentId ? 'agent' : 'cli',
    result.revisionId,
    scope ?? 'main'
  )
  return { ...result, revision }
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

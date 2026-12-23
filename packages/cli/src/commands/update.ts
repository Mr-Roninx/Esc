import * as fs from 'fs'
import * as path from 'path'
import { Pipeline } from '@esc/dictionary'
import { loadConfig } from '../config'
import { workspacePath } from '../workspace-boundary'
import {
  commitProjectRevision,
  recordOpenTaskTouchedFiles,
  resolveUpdateTargets,
} from './revision-helper'

interface UpdateOptions {
  paths?: string[]
  'no-llm'?: boolean
  agent?: string
}

export async function cmdUpdate(options: UpdateOptions = {}): Promise<void> {
  const projectRoot = process.cwd()

  if (!fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  const config = loadConfig({}, projectRoot)
  const noLlm = options['no-llm'] ?? Boolean(config.noLlm)
  const agentId = options.agent?.trim() || process.env.ESC_AGENT_ID?.trim()
  const rawPaths = options.paths ?? []
  const validatedPaths = rawPaths.map((p) => workspacePath(projectRoot, p))
  const { scope, targetFiles } = resolveUpdateTargets(projectRoot, validatedPaths)

  if (validatedPaths.length === 0) {
    console.log('[esc update] No paths specified. Running incremental scan...')
  } else {
    console.log(`[esc update] Updating ${validatedPaths.length} path(s)...`)
  }

  const pipeline = new Pipeline({
    projectRoot,
    fullScan: false,
    noLlm,
    scope,
    targetFiles,
    skipRevisionAppend: true,
  })
  let result
  try {
    result = await pipeline.run()
  } finally {
    pipeline.close()
  }

  const commit = await commitProjectRevision(
    projectRoot,
    agentId ? `esc:agent:${agentId}` : 'esc:cli:update',
    agentId ? 'agent' : 'cli',
    result.revisionId,
    scope ?? 'main',
  )
  if (!recordOpenTaskTouchedFiles(projectRoot, validatedPaths, agentId)) {
    console.error('[esc update] Several tasks are open. Add --agent <id> to record these files on yours.')
  }

  console.log(`[esc update] Revision: rev-${commit.revision}`)
  console.log(
    `[esc update] Files: ${result.stats.filesIndexed}, symbols: ${result.stats.symbolsExtracted}, routes: ${result.stats.routesFound}, edges: ${result.stats.edgesCreated}`,
  )
}

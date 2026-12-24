import { loadConfig, requireProject } from '../config'
import { workspacePath } from '../workspace-boundary'
import {
  recordOpenTaskTouchedFiles,
  resolveUpdateTargets,
  updateMap,
} from './revision-helper'

interface UpdateOptions {
  paths?: string[]
  'no-llm'?: boolean
  agent?: string
}

export async function cmdUpdate(options: UpdateOptions = {}): Promise<void> {
  const projectRoot = process.cwd()

  requireProject(projectRoot)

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

  const result = await updateMap(projectRoot, { noLlm, agentId, scope, targetFiles })
  if (!recordOpenTaskTouchedFiles(projectRoot, validatedPaths, agentId)) {
    console.error('[esc update] Several tasks are open. Add --agent <id> to record these files on yours.')
  }

  console.log(`[esc update] Revision: rev-${result.revision}`)
  console.log(
    `[esc update] Files: ${result.stats.filesIndexed}, symbols: ${result.stats.symbolsExtracted}, routes: ${result.stats.routesFound}, edges: ${result.stats.edgesCreated}`,
  )
}

import * as fs from 'fs'
import * as path from 'path'
import { Pipeline } from '@esc/dictionary'
import { commitProjectRevision } from './revision-helper'

interface ScanOptions {
  full?: boolean
  'no-llm'?: boolean
}

export async function cmdScan(options: ScanOptions): Promise<void> {
  const projectRoot = process.cwd()

  if (!fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  console.log(`[esc scan] Scanning project at: ${projectRoot}`)

  const pipeline = new Pipeline({
    projectRoot,
    fullScan: options.full ?? false,
    noLlm: options['no-llm'] ?? false,
    skipRevisionAppend: true,
  })

  let result
  try {
    result = await pipeline.run()
  } finally {
    pipeline.close()
  }

  console.log(`[esc scan] Revision: ${result.revisionId}`)
  console.log(
    `[esc scan] Files indexed: ${result.stats.filesIndexed}, symbols: ${result.stats.symbolsExtracted}, routes: ${result.stats.routesFound}, edges: ${result.stats.edgesCreated}`,
  )
  for (const stage of result.stages) {
    console.log(
      `[esc scan] Stage ${stage.stage}: processed=${stage.processed}, changed=${stage.changed}, errors=${stage.errors.length}`,
    )
    for (const err of stage.errors) {
      console.log(`  ! ${err}`)
    }
  }

  // Publish atomic CAS revision via GraphTransactionService to update .esc/HEAD
  try {
    const commitResult = await commitProjectRevision(
      projectRoot,
      'esc:cli:scan',
      'cli',
      result.revisionId,
      'main',
    )
    console.log(`[esc scan] Published canonical atomic revision v${commitResult.revision} to .esc/HEAD`)
  } catch (err: any) {
    console.warn(`[esc scan] Warning: Failed to commit revision manifest: ${err.message}`)
  }
}

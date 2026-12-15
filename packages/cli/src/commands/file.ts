import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore, isFileNode } from '@esc/dictionary'

export function cmdFile(filePath: string): void {
  const projectRoot = process.cwd()

  if (!fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  const store = new JsonlStore(projectRoot)
  const normalizedPath = filePath.replace(/\\/g, '/')
  const node = store.getNode(`file:${normalizedPath}`)

  if (!node || !isFileNode(node)) {
    console.error(`No file card found for: ${filePath}`)
    console.log('Run `esc scan` to index the project first.')
    process.exit(1)
  }

  const lines: string[] = []
  lines.push(`# File: ${node.path}`)
  lines.push(`Language: ${node.language}`)
  lines.push(`Hash: ${node.hash}`)
  lines.push(`Size: ${node.size} bytes`)
  lines.push(`Last analyzed: ${node.lastAnalyzed}`)
  lines.push('')
  lines.push(`## Purpose`)
  lines.push(node.purpose.text || '(not yet enriched)')
  lines.push('')
  lines.push(`## Exports (${node.exports.length})`)
  for (const exp of node.exports) {
    lines.push(`- ${exp.name} (${exp.kind}): ${exp.signature} [${exp.source}]`)
  }
  lines.push('')
  lines.push(`## Imports (${node.imports.length})`)
  for (const imp of node.imports) {
    lines.push(`- ${imp}`)
  }
  lines.push('')
  lines.push(`## Imported by (${node.importedBy.length})`)
  for (const imp of node.importedBy) {
    lines.push(`- ${imp.replace('file:', '')}`)
  }
  lines.push('')
  lines.push(`## Reads (${node.reads.length})`)
  for (const r of node.reads) lines.push(`- ${r}`)
  lines.push('')
  lines.push(`## Writes (${node.writes.length})`)
  for (const w of node.writes) lines.push(`- ${w}`)
  lines.push('')
  lines.push(`## Invariants (${node.invariants.length})`)
  for (const inv of node.invariants) lines.push(`- ${inv}`)
  lines.push('')
  lines.push(`## Change Risk`)
  lines.push(node.changeRisk || '(none)')
  lines.push('')
  lines.push(`## Use Cases`)
  for (const uc of node.usecases) lines.push(`- ${uc}`)

  console.log(lines.join('\n'))
}

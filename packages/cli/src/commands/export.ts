import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '@esc/dictionary'

export interface ExportOptions {
  format?: 'json' | 'markdown'
  output?: string
}

export function cmdExport(options: ExportOptions = {}): void {
  const projectRoot = process.cwd()

  if (!fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  const store = new JsonlStore(projectRoot)
  const format = options.format ?? 'markdown'
  const nodes = store.getNodes()
  const edges = store.getEdges()

  if (format === 'json') {
    const bundle = {
      project: nodes.find((n) => n.kind === 'project'),
      nodes,
      edges,
      exportedAt: new Date().toISOString(),
    }
    const jsonStr = JSON.stringify(bundle, null, 2)
    if (options.output) {
      fs.writeFileSync(path.resolve(options.output), jsonStr, 'utf-8')
      console.log(`Knowledge bundle exported to ${options.output}`)
    } else {
      console.log(jsonStr)
    }
    return
  }

  // Markdown format
  const lines: string[] = []
  const projectNode = nodes.find((n) => n.kind === 'project')
  const projectName = (projectNode as any)?.name ?? path.basename(projectRoot)

  lines.push(`# ${projectName} - Knowledge Graph Bundle`)
  lines.push('')
  lines.push(`> Exported by Esc on ${new Date().toISOString()}`)
  lines.push('')

  // 1. Files & Purposes
  const files = nodes.filter((n) => n.kind === 'file')
  lines.push('## Files & Purposes')
  lines.push('')
  for (const f of files) {
    const file = f as any
    const purpose = file.purpose?.text || 'No purpose recorded'
    lines.push(`- **\`${file.path}\`** (${file.language}, risk: ${file.changeRisk || 'LOW'})`)
    lines.push(`  - Purpose: ${purpose}`)
    if (file.invariants && file.invariants.length > 0) {
      lines.push(`  - Invariants: ${file.invariants.join(', ')}`)
    }
    if (file.exports && file.exports.length > 0) {
      lines.push(`  - Exports: ${file.exports.map((e: any) => e.name).join(', ')}`)
    }
  }
  lines.push('')

  // 2. API Routes
  const routes = nodes.filter((n) => n.kind === 'route')
  if (routes.length > 0) {
    lines.push('## API Routes')
    lines.push('')
    lines.push('| Method | Path | Handler |')
    lines.push('|---|---|---|')
    for (const r of routes) {
      const route = r as any
      lines.push(`| \`${route.method}\` | \`${route.path}\` | \`${route.handler || '-'}\` |`)
    }
    lines.push('')
  }

  // 3. Datastores & Data Models
  const datastores = nodes.filter((n) => n.kind === 'datastore')
  if (datastores.length > 0) {
    lines.push('## Datastores')
    lines.push('')
    for (const d of datastores) {
      const ds = d as any
      lines.push(`- **${ds.name}** (${ds.datastoreKind}) — Schema: \`${ds.schemaReference || '-'}\``)
    }
    lines.push('')
  }

  // 4. Logic Flows & Workflows
  const flows = nodes.filter((n) => n.kind === 'flow')
  if (flows.length > 0) {
    lines.push('## Logic Flows')
    lines.push('')
    for (const fl of flows) {
      const flow = fl as any
      lines.push(`### Flow: ${flow.name}`)
      lines.push(`- Trigger: ${flow.trigger || 'Manual'}`)
      if (flow.steps && flow.steps.length > 0) {
        lines.push('- Steps:')
        flow.steps.forEach((s: string, idx: number) => {
          lines.push(`  ${idx + 1}. ${s}`)
        })
      }
      lines.push('')
    }
  }

  // 5. External Dependencies
  const externals = nodes.filter((n) => n.kind === 'external')
  if (externals.length > 0) {
    lines.push('## External Dependencies')
    lines.push('')
    for (const ext of externals) {
      const e = ext as any
      lines.push(`- \`${e.name}\` (${e.version || '*'})`)
    }
    lines.push('')
  }

  const md = lines.join('\n')
  if (options.output) {
    fs.writeFileSync(path.resolve(options.output), md, 'utf-8')
    console.log(`Knowledge markdown exported to ${options.output}`)
  } else {
    console.log(md)
  }
}

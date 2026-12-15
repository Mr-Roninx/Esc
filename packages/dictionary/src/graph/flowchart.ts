import { ExtractedFlow } from '../extract/flow'

export function renderMermaidFlowchart(flow: ExtractedFlow): string {
  const lines: string[] = []
  lines.push('```mermaid')
  lines.push('flowchart TD')
  lines.push(`    %% Flowchart for ${flow.name} (${flow.file}:${flow.line})`)

  // Define nodes
  for (const step of flow.steps) {
    const cleanLabel = sanitizeLabel(step.label)
    const nodeId = sanitizeId(step.id)

    switch (step.type) {
      case 'trigger':
        lines.push(`    ${nodeId}(["${cleanLabel}"])`)
        break
      case 'decision':
      case 'guard':
        lines.push(`    ${nodeId}{"${cleanLabel}"}`)
        break
      case 'mutation':
        lines.push(`    ${nodeId}[("${cleanLabel}")]`)
        break
      case 'outcome':
        lines.push(`    ${nodeId}(["${cleanLabel}"])`)
        break
      case 'action':
      default:
        lines.push(`    ${nodeId}["${cleanLabel}"]`)
        break
    }
  }

  lines.push('')
  lines.push('    %% Connect execution edges')

  // Connect edges
  for (const step of flow.steps) {
    const fromId = sanitizeId(step.id)

    if (step.type === 'decision' || step.type === 'guard') {
      if (step.trueBranchId) {
        lines.push(`    ${fromId} -- "Yes / Match" --> ${sanitizeId(step.trueBranchId)}`)
      }
      if (step.falseBranchId) {
        lines.push(`    ${fromId} -- "No / Fail" --> ${sanitizeId(step.falseBranchId)}`)
      }
    } else if (step.nextStepId) {
      lines.push(`    ${fromId} --> ${sanitizeId(step.nextStepId)}`)
    }
  }

  lines.push('```')
  return lines.join('\n')
}

export function renderCrossLayerFlowchart(
  chain: Array<{
    layer: 'frontend' | 'api' | 'backend'
    label: string
    type: string
    detail?: string
  }>
): string {
  const lines: string[] = []
  lines.push('```mermaid')
  lines.push('flowchart TD')
  lines.push('    %% 3D Cross-Layer Logic Flowchart')

  for (let i = 0; i < chain.length; i++) {
    const node = chain[i]
    const id = `node_${i}`
    const label = sanitizeLabel(`[${node.layer.toUpperCase()}] ${node.label}`)

    if (node.type === 'element' || node.type === 'button') {
      lines.push(`    ${id}(["${label}"])`)
    } else if (node.type === 'decision' || node.type === 'guard') {
      lines.push(`    ${id}{"${label}"}`)
    } else if (node.type === 'model' || node.type === 'mutation') {
      lines.push(`    ${id}[("${label}")]`)
    } else {
      lines.push(`    ${id}["${label}"]`)
    }

    if (i > 0) {
      lines.push(`    node_${i - 1} --> node_${i}`)
    }
  }

  lines.push('```')
  return lines.join('\n')
}

function sanitizeLabel(text: string): string {
  return text
    .replace(/["\n\r]/g, "'")
    .replace(/[[\](){};]/g, ' ')
    .replace(/-->/g, '->')
    .replace(/\s+/g, ' ')
    .trim()
}

function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_]/g, '_')
}

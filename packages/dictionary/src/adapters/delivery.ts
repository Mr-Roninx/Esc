import * as fs from 'fs'
import * as path from 'path'
import {
  EscAdapter,
  FileDescriptor,
  SupportDecision,
  AdapterContext,
  ExtractionResult,
  CapabilityLevel,
  ValidationResult,
  ValidationIssue,
  RuntimeEvidenceInput,
} from './types'
import { PipelineNode, ContainerImageNode, WorkloadNode, DeploymentNode } from '../model/node-types'
import { Edge } from '../model/edge-types'
import { createStaticEvidence, createObservedEvidence } from '../model/evidence'
import { SecurityAuthorizer } from '../security/authorizer'

function extractYamlSectionKeys(content: string, sectionName: string): string[] {
  const keys: string[] = []
  const lines = content.split(/\r?\n/)
  let sectionIndent = -1
  let childIndent = -1

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue
    const indent = rawLine.match(/^(\s*)/)?.[1].length ?? 0
    const keyMatch = rawLine.trim().match(/^([a-zA-Z0-9_-]+):(?:\s|$)/)
    if (!keyMatch) continue

    if (sectionIndent === -1) {
      if (keyMatch[1] === sectionName) {
        sectionIndent = indent
      }
      continue
    }

    if (indent <= sectionIndent) {
      sectionIndent = keyMatch[1] === sectionName ? indent : -1
      childIndent = -1
      continue
    }

    if (childIndent === -1) {
      childIndent = indent
    }
    if (indent === childIndent) {
      keys.push(keyMatch[1])
    }
  }

  return keys
}

export class DeliveryAdapter implements EscAdapter {
  id = 'adapter:delivery'
  version = '1.3.0'
  domain = 'delivery'
  private _diagnostics: string[] = []

  capabilities(): CapabilityLevel[] {
    return ['L0_Discover', 'L1_Parse', 'L2_Resolve', 'L3_Validate', 'L4_Observe']
  }

  diagnostics(): string[] {
    return this._diagnostics
  }

  supports(input: FileDescriptor): SupportDecision {
    const p = input.filePath.toLowerCase().replace(/\\/g, '/')
    if (
      p.endsWith('dockerfile') ||
      p.includes('docker-compose') ||
      p.includes('.github/workflows')
    ) {
      return { supported: true, confidence: 1.0 }
    }
    return { supported: false, confidence: 0 }
  }

  async extract(input: FileDescriptor, context: AdapterContext): Promise<ExtractionResult> {
    this._diagnostics = []
    const nodes: (PipelineNode | ContainerImageNode | WorkloadNode)[] = []
    const edges: Edge[] = []
    const relPath = input.filePath.replace(/\\/g, '/')
    const fullPath = SecurityAuthorizer.assertPathContained(context.projectRoot, input.filePath)

    let content = input.content
    if (!content && fs.existsSync(fullPath)) {
      content = fs.readFileSync(fullPath, 'utf-8')
    }
    if (!content) return { nodes: [], edges: [] }

    // 1. Dockerfile
    if (relPath.toLowerCase().endsWith('dockerfile')) {
      const fromMatch = content.match(/^\s*FROM\s+([^\s\r\n]+)/im)
      const baseImage = fromMatch ? fromMatch[1] : 'scratch'
      const imageNode: ContainerImageNode = {
        id: `container_image:${path.basename(relPath)}#${baseImage}`,
        kind: 'container_image',
        imageTag: baseImage,
        dockerfile: relPath,
        source: 'parsed',
      }
      nodes.push(imageNode)

      edges.push({
        from: `file:${relPath}`,
        to: imageNode.id,
        kind: 'built_by',
        source: 'parsed',
        resolved: true,
        evidence: [createStaticEvidence({ file: relPath, method: 'docker_parser' })],
      })
    }

    // 2. Docker Compose
    if (relPath.includes('docker-compose')) {
      for (const sName of extractYamlSectionKeys(content, 'services')) {
        nodes.push({
          id: `workload:docker-compose#${sName}`,
          kind: 'workload',
          workloadKind: 'container',
          name: sName,
          source: 'parsed',
        })
      }
    }

    // 3. GitHub Actions Workflows
    if (relPath.includes('.github/workflows')) {
      const nameMatch = content.match(/^name:\s*['"]?(.*?)['"]?$/m)
      const workflowName = nameMatch ? nameMatch[1].trim() : path.basename(relPath, path.extname(relPath))
      const jobs = extractYamlSectionKeys(content, 'jobs')

      const pipelineNode: PipelineNode = {
        id: `pipeline:${relPath}#${workflowName}`,
        kind: 'pipeline',
        name: workflowName,
        file: relPath,
        provider: 'github-actions',
        stages: jobs,
        source: 'parsed',
      }
      nodes.push(pipelineNode)

      edges.push({
        from: `file:${relPath}`,
        to: pipelineNode.id,
        kind: 'configured_by',
        source: 'parsed',
        resolved: true,
        evidence: [createStaticEvidence({ file: relPath, method: 'yaml_parser' })],
      })
    }

    return { nodes, edges, diagnostics: this._diagnostics }
  }

  async validate(context: AdapterContext): Promise<ValidationResult> {
    const issues: ValidationIssue[] = []
    const root = context.projectRoot

    // Check Dockerfile for unpinned :latest tag or missing tag
    const dockerfilePath = path.join(root, 'Dockerfile')
    if (fs.existsSync(dockerfilePath)) {
      const content = fs.readFileSync(dockerfilePath, 'utf-8')
      const fromMatch = content.match(/^\s*FROM\s+([^\s\r\n]+)/im)
      if (fromMatch) {
        const image = fromMatch[1]
        if (image.endsWith(':latest') || (!image.includes(':') && !image.includes('@'))) {
          issues.push({
            severity: 'warning',
            code: 'DELIVERY_UNPINNED_IMAGE',
            message: `Dockerfile uses unpinned base image "${image}". Prefer pinning with an explicit version tag or digest sha256.`,
            file: 'Dockerfile',
          })
        }
      }
    }

    return {
      valid: issues.filter((i) => i.severity === 'error').length === 0,
      domain: 'delivery',
      issues,
      checkedAt: new Date().toISOString(),
    }
  }

  async observe(evidence: RuntimeEvidenceInput, _context: AdapterContext): Promise<ExtractionResult> {
    const nodes: DeploymentNode[] = []
    const edges: Edge[] = []

    const serviceName = String(evidence.payload.service || evidence.payload.workload || 'app')
    const releaseId = String(evidence.payload.releaseId || evidence.payload.commit || 'active')
    const status = String(evidence.payload.status || 'running')
    const deploymentId = `deployment:${evidence.environment}#${serviceName}`

    const deployNode: DeploymentNode = {
      id: deploymentId,
      kind: 'deployment',
      environment: evidence.environment,
      releaseId,
      deployedAt: evidence.timestamp,
      status,
      source: 'runtime',
    }
    nodes.push(deployNode)

    edges.push({
      from: deploymentId,
      to: `workload:docker-compose#${serviceName}`,
      kind: 'deployed_to',
      source: 'runtime',
      resolved: true,
      evidence: [createObservedEvidence({ environment: evidence.environment, file: `service:${serviceName}` })],
    })

    return { nodes, edges }
  }
}


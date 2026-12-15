import { EscAdapter, FileDescriptor, AdapterContext, ExtractionResult, ValidationResult, RuntimeEvidenceInput } from './types'
import { FrontendAdapter } from './frontend'
import { ContractAdapter } from './contracts'
import { DatabaseAdapter } from './database'
import { DeliveryAdapter } from './delivery'
import { JavaAdapter } from './java'
import { KotlinAdapter } from './kotlin'
import { GoAdapter } from './go'
import { FlutterAdapter } from './flutter'

export class AdapterRegistry {
  private adapters: EscAdapter[] = []

  constructor() {
    this.register(new FrontendAdapter())
    this.register(new ContractAdapter())
    this.register(new DatabaseAdapter())
    this.register(new DeliveryAdapter())
    this.register(new JavaAdapter())
    this.register(new KotlinAdapter())
    this.register(new GoAdapter())
    this.register(new FlutterAdapter())
  }

  public register(adapter: EscAdapter): void {
    this.adapters.push(adapter)
  }

  public getRegisteredAdapters(): EscAdapter[] {
    return [...this.adapters]
  }

  public selectAdapter(input: FileDescriptor): EscAdapter | null {
    let bestAdapter: EscAdapter | null = null
    let highestConfidence = 0

    for (const adapter of this.adapters) {
      const decision = adapter.supports(input)
      if (decision.supported && decision.confidence > highestConfidence) {
        highestConfidence = decision.confidence
        bestAdapter = adapter
      }
    }

    return bestAdapter
  }

  public async extract(input: FileDescriptor, context: AdapterContext): Promise<ExtractionResult> {
    const matching = this.adapters
      .map((adapter) => ({ adapter, decision: adapter.supports(input) }))
      .filter((item) => item.decision.supported)
      .sort((a, b) => b.decision.confidence - a.decision.confidence)

    if (matching.length === 0) {
      return { nodes: [], edges: [] }
    }
    if (matching.length === 1) {
      return matching[0].adapter.extract(input, context)
    }

    const nodes: ExtractionResult['nodes'] = []
    const edges: ExtractionResult['edges'] = []
    const diagnostics: string[] = []
    const fileImports: string[] = []
    const fileExports: NonNullable<ExtractionResult['fileExports']> = []
    const authSignals: NonNullable<ExtractionResult['authSignals']> = []
    const uiComponents: any[] = []
    const seenNodeIds = new Set<string>()
    const seenEdgeKeys = new Set<string>()

    for (const { adapter } of matching) {
      const res = await adapter.extract(input, context)
      for (const n of res.nodes) {
        if (!seenNodeIds.has(n.id)) {
          seenNodeIds.add(n.id)
          nodes.push(n)
        }
      }
      for (const e of res.edges) {
        const key = `${e.from}\0${e.to}\0${e.kind}`
        if (!seenEdgeKeys.has(key)) {
          seenEdgeKeys.add(key)
          edges.push(e)
        }
      }
      if (res.diagnostics) diagnostics.push(...res.diagnostics)
      if (res.fileImports) fileImports.push(...res.fileImports)
      if (res.fileExports) fileExports.push(...res.fileExports)
      if (res.authSignals) authSignals.push(...res.authSignals)
      if (res.uiComponents) uiComponents.push(...res.uiComponents)
    }

    return {
      nodes,
      edges,
      diagnostics: diagnostics.length > 0 ? diagnostics : undefined,
      fileImports: fileImports.length > 0 ? [...new Set(fileImports)] : undefined,
      fileExports: fileExports.length > 0 ? fileExports : undefined,
      authSignals: authSignals.length > 0 ? authSignals : undefined,
      uiComponents: uiComponents.length > 0 ? uiComponents : undefined,
    }
  }

  public async validateAll(context: AdapterContext): Promise<ValidationResult[]> {
    const results: ValidationResult[] = []
    for (const adapter of this.adapters) {
      if (adapter.validate) {
        try {
          const res = await adapter.validate(context)
          results.push(res)
        } catch (err) {
          results.push({
            valid: false,
            domain: adapter.domain,
            issues: [{ severity: 'error', code: 'ADAPTER_VALIDATE_FAILED', message: String(err) }],
            checkedAt: new Date().toISOString(),
          })
        }
      }
    }
    return results
  }

  public async observeRuntime(evidence: RuntimeEvidenceInput, context: AdapterContext): Promise<ExtractionResult> {
    const matching = this.adapters.find((a) => a.domain.toLowerCase() === evidence.domain.toLowerCase())
    if (matching && matching.observe) {
      return matching.observe(evidence, context)
    }
    for (const adapter of this.adapters) {
      if (adapter.observe) {
        const res = await adapter.observe(evidence, context)
        if (res.nodes.length > 0) return res
      }
    }
    return { nodes: [], edges: [] }
  }
}


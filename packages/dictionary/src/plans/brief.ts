import { PlanProjection } from './projection'
import { Graph } from '../graph'

export interface Brief {
  goal: string
  budgetTokens: number
  availableTokens: number
  classification: 'L0' | 'L1' | 'L2' | 'L3'
  omitted: string
  files: string[]
  routes: string[]
  tables: string[]
  actions: string[]
}

export class BriefBuilder {
  constructor(private projection: PlanProjection, private graph: Graph) {}

  build(goal: string, budget: number): Brief {
    const availableTokens = this.estimateAvailableTokens(budget)
    const classification = this.classifyTask(goal)
    const files = this.findRelatedFiles(goal)
    const routes = this.findRelatedRoutes(goal)
    const tables = this.findRelatedTables(goal)
    const actions = this.suggestActions(goal)

    const omitted = this.computeOmitted(goal, availableTokens, files, routes, tables)

    return {
      goal,
      budgetTokens: budget,
      availableTokens,
      classification,
      omitted,
      files,
      routes,
      tables,
      actions,
    }
  }

  private estimateAvailableTokens(budget: number): number {
    // Cheap default model: ~80% of budget for context, 20% for response
    return Math.floor(budget * 0.8)
  }

  private classifyTask(goal: string): 'L0' | 'L1' | 'L2' | 'L3' {
    const lower = goal.toLowerCase()
    if (lower.includes('fix') || lower.includes('bug')) return 'L3'
    if (lower.includes('add') || lower.includes('create')) return 'L2'
    if (lower.includes('refactor') || lower.includes('improve')) return 'L1'
    return 'L0'
  }

  private matchKeywords(goal: string): string[] {
    return goal
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9_-]/g, ''))
      .filter((w) => w.length > 2)
  }

  private findRelatedFiles(goal: string): string[] {
    const kws = this.matchKeywords(goal)
    const nodes = this.graph.getAllNodes()
    const matched = nodes
      .filter((n) => n.filePath && (kws.length === 0 || kws.some((k) => n.filePath.toLowerCase().includes(k) || n.label.toLowerCase().includes(k))))
      .map((n) => n.filePath)
    return Array.from(new Set(matched)).slice(0, 15)
  }

  private findRelatedRoutes(goal: string): string[] {
    const kws = this.matchKeywords(goal)
    return this.graph
      .getNodesByLayer('api')
      .filter((n) => kws.length === 0 || kws.some((k) => n.label.toLowerCase().includes(k) || n.id.toLowerCase().includes(k)))
      .map((n) => n.label)
      .slice(0, 10)
  }

  private findRelatedTables(goal: string): string[] {
    const kws = this.matchKeywords(goal)
    return this.graph
      .getNodesByLayer('backend')
      .filter((n) => kws.length === 0 || kws.some((k) => n.label.toLowerCase().includes(k) || n.id.toLowerCase().includes(k)))
      .map((n) => n.label)
      .slice(0, 10)
  }

  private computeOmitted(_goal: string, available: number, files: string[], routes: string[], tables: string[]): string {
    const estTokens = Math.ceil((files.join(' ').length + routes.join(' ').length + tables.join(' ').length) / 4)
    if (estTokens > available) {
      const totalItems = files.length + routes.length + tables.length
      return `Estimated ${estTokens} tokens exceeds available ${available} tokens across ${totalItems} related items`
    }
    return ''
  }

  private suggestActions(goal: string): string[] {
    const lower = goal.toLowerCase()
    const actions: string[] = []
    if (lower.includes('fix') || lower.includes('bug')) {
      actions.push('Debug the issue')
      actions.push('Write test case')
    }
    if (lower.includes('add') || lower.includes('create')) {
      actions.push('Implement the feature')
      actions.push('Add documentation')
    }
    if (lower.includes('refactor') || lower.includes('improve')) {
      actions.push('Restructure code')
      actions.push('Improve performance')
    }
    return actions
  }
}
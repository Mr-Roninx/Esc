import * as fs from 'fs'
import * as path from 'path'
import { Graph } from '../graph'
import { DB } from '../store/db'
import { JsonlStore } from '../store/jsonl'
import { GraphSearch } from '../retrieval/search'
import { SecurityAuthorizer } from '../security/authorizer'
import { redactor } from '../llm/redactor'

export interface Card {
  id: string
  type: 'file' | 'symbol' | 'route' | 'model' | 'feature' | 'digest' | 'context'
  title: string
  content: string
  confidence: number
  metadata: Record<string, unknown>
}

export class Packer {
  constructor(private graph: Graph, private db?: DB, private projectRoot?: string) {}

  private matchesFile(storedPath: string | undefined, targetPath: string): boolean {
    if (!storedPath) return false
    const a = storedPath.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
    const b = targetPath.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
    if (a === b) return true
    if (this.projectRoot && path.isAbsolute(a)) {
      const relA = path.relative(this.projectRoot, a).replace(/\\/g, '/')
      if (relA === b) return true
    }
    return a.endsWith(`/${b}`) || b.endsWith(`/${a}`)
  }

  packFileCard(filePath: string): Card {
    const title = path.basename(filePath)
    const symbols = this.db ? this.db.getSymbols().filter((s) => this.matchesFile(s.file, filePath)) : []
    const routes = this.db ? this.db.getRoutes().filter((r) => this.matchesFile(r.file, filePath)) : []
    const models = this.db ? this.db.getModels().filter((m) => this.matchesFile(m.file, filePath)) : []
    const auth = this.db ? this.db.getAuthSignals().filter((a) => this.matchesFile(a.file, filePath)) : []

    const lines: string[] = []
    lines.push(`[FILE] ${filePath}`)
    if (routes.length > 0) {
      lines.push(`Routes: ${routes.map((r) => `${r.method} ${r.path} (${r.auth})`).join(', ')}`)
    }
    if (models.length > 0) {
      lines.push(`Models: ${models.map((m) => m.name).join(', ')}`)
    }
    if (symbols.length > 0) {
      lines.push(`Key Symbols: ${symbols.slice(0, 5).map((s) => s.signature || s.name).join('; ')}`)
    }
    if (auth.length > 0) {
      lines.push(`Auth: ${auth.map((a) => `${a.type}:${a.auth_level}`).join(', ')}`)
    }

    const containedRoot = this.projectRoot ?? (!path.isAbsolute(filePath) ? process.cwd() : undefined)
    const safePath = containedRoot
      ? SecurityAuthorizer.assertPathContained(containedRoot, filePath)
      : filePath

    if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
      const raw = fs.readFileSync(safePath, 'utf-8')
      const sanitized = SecurityAuthorizer.redactSecrets(
        redactor.redact(SecurityAuthorizer.sanitizeUntrustedText(raw.substring(0, 300).trim()))
      )
      lines.push(`Snippet:\n${sanitized}...`)
    }

    const content = lines.join('\n')

    return {
      id: filePath,
      type: 'file',
      title,
      content,
      confidence: 1.0,
      metadata: { path: filePath, symbolCount: symbols.length },
    }
  }

  packTaskContext(taskGoal: string, budgetTokens: number = 500, related: string[] = []): Card {
    const hits = this.projectRoot ? new GraphSearch(this.projectRoot).search(taskGoal, 40, related) : []
    const found = new Set(hits.map((hit) => hit.item.id))
    const allRoutes = this.db ? this.db.getRoutes() : []
    const allModels = this.db ? this.db.getModels() : []
    const allEnv = this.db ? this.db.getEnvVars() : []

    const matchedRoutes = allRoutes.filter((r) => found.has(`route:${r.method}:${r.path}`))
    const matchedModels = allModels.filter((m) => found.has(`datastore:${m.name}`))
    const matchedEnv = allEnv.filter((e) => found.has(`config:${e.name}`))
    const files = hits.flatMap(({ item }) => (item.kind === 'file' ? [item.path.replace(/\\/g, '/')] : [])).slice(0, 5)
    const notes = hits.flatMap(({ item }) => (item.kind === 'decision' || item.kind === 'claim' ? [item.text] : [])).slice(0, 3)

    const lines: string[] = []
    lines.push(`=== ESC TASK CONTEXT: "${taskGoal}" ===`)
    lines.push(`Budget: ${budgetTokens} tokens | Precision: Micro-Level Facts`)
    lines.push('')

    if (files.length > 0) {
      lines.push('[START HERE]')
      for (const file of files) {
        const places = hits.flatMap(({ item }) =>
          item.kind === 'symbol' && item.file === file ? [`${item.name}:${item.startLine}`] : []
        )
        lines.push(`- ${file}${places.length > 0 ? ` (${places.join(', ')})` : ''}`)
      }
      lines.push('')
    }

    if (notes.length > 0) {
      lines.push('[PAST DECISIONS & NOTES]')
      for (const note of notes) lines.push(`- ${note.slice(0, 160)}`)
      lines.push('')
    }

    if (matchedRoutes.length > 0) {
      lines.push('[MATCHED ROUTES]')
      for (const r of matchedRoutes.slice(0, 3)) {
        lines.push(`- ${r.method} ${r.path} -> ${r.file}:${r.line} (Auth: ${r.auth})`)
      }
      lines.push('')
    }

    if (matchedModels.length > 0) {
      lines.push('[MATCHED DATA MODELS]')
      for (const m of matchedModels.slice(0, 3)) {
        lines.push(`- Model ${m.name} in ${m.file}${m.tenant_key ? ` (TenantKey: ${m.tenant_key})` : ''}`)
      }
      lines.push('')
    }

    if (matchedEnv.length > 0) {
      lines.push('[ENVIRONMENT VARIABLES]')
      for (const e of matchedEnv.slice(0, 4)) {
        lines.push(`- ${e.name} (${e.usage} in ${e.file})`)
      }
      lines.push('')
    }

    lines.push(`[RECOMMENDED ACTIONS & BOUNDARIES]`)
    if (files.length === 0) lines.push('- No matching code found. Try other words, or run esc sync.')
    lines.push(`- Preflight Gate: Run esc_preflight before modifying schema or protected routes.`)

    const maxChars = Math.max(120, Math.floor(budgetTokens * 4))
    let content = SecurityAuthorizer.redactSecrets(
      redactor.redact(SecurityAuthorizer.sanitizeUntrustedText(lines.join('\n')))
    )
    if (content.length > maxChars) {
      content = content.slice(0, maxChars - 24).trimEnd() + '\n...[budget truncated]'
    }

    return {
      id: `task-${Date.now()}`,
      type: 'context',
      title: `Task Context: ${taskGoal}`,
      content,
      confidence: 0.95,
      metadata: {
        taskGoal,
        budgetTokens,
        estimatedTokens: Math.ceil(content.length / 4),
      },
    }
  }

  packDigest(): string {
    const routes = this.db ? this.db.getRoutes().length : 0
    const models = this.db ? this.db.getModels().length : 0
    const symbols = this.db ? this.db.getSymbols().length : 0
    const files = this.db ? this.db.getFiles().size : 0

    let edgeCount = this.graph.getAllEdges().length
    if (edgeCount === 0 && this.db) {
      const edges3D = this.db.getEdges3D().length
      const edgesTable = this.db.getEdges().length
      edgeCount = Math.max(edges3D, edgesTable)
    }
    if (edgeCount === 0) {
      try {
        const store = new JsonlStore(this.projectRoot ?? process.cwd())
        edgeCount = store.getEdges().length
      } catch {}
    }

    const lines: string[] = []
    lines.push('=== ESC PROJECT DIGEST ===')
    lines.push(`- Indexed Files: ${files}`)
    lines.push(`- Symbols Extracted: ${symbols}`)
    lines.push(`- API Routes: ${routes}`)
    lines.push(`- Data Models: ${models}`)
    lines.push(`- Dependency Graph Edges: ${edgeCount}`)
    lines.push('')
    lines.push('(Note: This digest summarizes the living architecture of the repository.')
    lines.push('For micro-level detail on symbols, routes, or models, use esc_context or esc_lookup.)')

    return lines.join('\n')
  }
}
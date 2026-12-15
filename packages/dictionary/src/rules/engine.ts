import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '../store/jsonl'
import { isCodeDependency } from '../model/edge-types'
import { FileNode, RouteNode, isRouteNode, isFileNode } from '../model/node-types'

export interface RuleException {
  target: string
  reason: string
  expires?: string
}

export interface DeclarativeRule {
  id: string
  description?: string
  severity?: 'error' | 'warn' | 'info' | 'critical'
  type?: 'layer_matrix' | 'forbidden_import' | 'cycle' | 'naming' | 'route_auth' | 'custom'
  from?: string
  forbid?: string
  method?: string
  pathPattern?: string
  requireAuth?: boolean
  scope?: 'package' | 'file' | 'module'
  exceptions?: RuleException[]
}

export interface LayerConfig {
  patterns?: string[]
  allowed: string[]
}

export interface ArchitectureConfig {
  layers?: Record<string, LayerConfig>
  rules?: DeclarativeRule[]
}

export interface ArchitectureViolation {
  ruleId: string
  severity: 'error' | 'warn' | 'info' | 'critical'
  message: string
  violatingEdge?: { from: string; to: string; kind: string }
  file?: string
  evidence: string
  fixHint?: string
  exceptionStatus?: 'none' | 'active' | 'expired'
}

export class ArchitectureRuleEngine {
  private readonly projectRoot: string
  private readonly store: JsonlStore
  private config: ArchitectureConfig = {}

  constructor(projectRoot: string = process.cwd(), store?: JsonlStore) {
    this.projectRoot = path.resolve(projectRoot)
    this.store = store ?? new JsonlStore(this.projectRoot)
    this.loadConfiguration()
  }

  private loadConfiguration(): void {
    // 1. Try .esc/rules.json
    const jsonPath = path.join(this.projectRoot, '.esc', 'rules.json')
    if (fs.existsSync(jsonPath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8').replace(/^\uFEFF/, ''))
        this.config = {
          layers: raw.layers ?? {},
          rules: raw.rules ?? [],
        }
        return
      } catch {
        // ignore malformed json
      }
    }

    // 2. Try .esc/rules.yml / yaml (simplified parsing)
    const ymlPath = path.join(this.projectRoot, '.esc', 'rules.yml')
    if (fs.existsSync(ymlPath)) {
      this.config = this.parseSimpleYaml(fs.readFileSync(ymlPath, 'utf-8'))
      return
    }

    // Default configuration if no custom rules file
    this.config = {
      layers: {
        presentation: {
          patterns: ['ui', 'views', 'components', 'pages', 'frontend', 'screens', 'widgets', 'composables'],
          allowed: ['application'],
        },
        application: {
          patterns: ['services', 'usecases', 'handlers', 'handler', 'api', 'routes', 'router', 'commands', 'controllers', 'controller'],
          allowed: ['domain', 'infrastructure'],
        },
        domain: {
          patterns: ['domain', 'entities', 'entity', 'models', 'core'],
          allowed: [],
        },
        infrastructure: {
          patterns: ['db', 'database', 'infra', 'repositories', 'repository', 'dao', 'persistence', 'clients'],
          allowed: ['domain'],
        },
      },
      rules: [
        {
          id: 'no-circular-dependencies',
          type: 'cycle',
          severity: 'error',
          description: 'Prohibit circular import dependencies across files',
        },
        {
          id: 'no-ui-database-access',
          from: 'presentation',
          forbid: 'infrastructure',
          severity: 'error',
          description: 'UI/Presentation layer cannot directly import Infrastructure or DB components',
        },
      ],
    }
  }

  private parseSimpleYaml(content: string): ArchitectureConfig {
    const config: ArchitectureConfig = { layers: {}, rules: [] }
    const lines = content.replace(/^\uFEFF/, '').split('\n')
    let section: 'layers' | 'rules' | null = null
    let currentLayer: string | null = null
    let currentRule: Partial<DeclarativeRule> | null = null

    for (const rawLine of lines) {
      const line = rawLine.replace(/#.*$/, '').trimEnd()
      if (!line) continue

      if (line.startsWith('layers:')) {
        section = 'layers'
        continue
      } else if (line.startsWith('rules:')) {
        section = 'rules'
        if (currentRule && currentRule.id) {
          config.rules?.push(currentRule as DeclarativeRule)
          currentRule = null
        }
        continue
      }

      if (section === 'layers') {
        const indent = rawLine.search(/\S/)
        if (indent === 2 && line.endsWith(':')) {
          currentLayer = line.slice(2, -1).trim()
          if (!config.layers) config.layers = {}
          config.layers[currentLayer] = { allowed: [], patterns: [currentLayer] }
        } else if (currentLayer && line.includes('allowed:')) {
          const match = line.match(/allowed:\s*\[(.*?)\]/)
          if (match && config.layers) {
            config.layers[currentLayer].allowed = match[1]
              .split(',')
              .map((s) => s.trim().replace(/['"]/g, ''))
              .filter(Boolean)
          }
        }
      } else if (section === 'rules') {
        const trimmed = line.trim()
        if (trimmed.startsWith('- id:')) {
          if (currentRule && currentRule.id) {
            config.rules?.push(currentRule as DeclarativeRule)
          }
          currentRule = { id: trimmed.replace('- id:', '').trim() }
        } else if (currentRule) {
          if (trimmed.startsWith('from:')) currentRule.from = trimmed.replace('from:', '').trim()
          else if (trimmed.startsWith('forbid:')) currentRule.forbid = trimmed.replace('forbid:', '').trim()
          else if (trimmed.startsWith('method:')) currentRule.method = trimmed.replace('method:', '').trim().toUpperCase()
          else if (trimmed.startsWith('pathPattern:')) currentRule.pathPattern = trimmed.replace('pathPattern:', '').trim()
          else if (trimmed.startsWith('path:')) currentRule.pathPattern = trimmed.replace('path:', '').trim()
          else if (trimmed.startsWith('requireAuth:')) currentRule.requireAuth = trimmed.replace('requireAuth:', '').trim() === 'true'
          else if (trimmed.startsWith('severity:')) currentRule.severity = trimmed.replace('severity:', '').trim() as any
          else if (trimmed.startsWith('type:')) currentRule.type = trimmed.replace('type:', '').trim() as any
          else if (trimmed.startsWith('description:')) currentRule.description = trimmed.replace('description:', '').trim()
        }
      }
    }

    if (currentRule && currentRule.id) {
      config.rules?.push(currentRule as DeclarativeRule)
    }

    return config
  }

  public getConfiguredRules(): DeclarativeRule[] {
    return this.config.rules ?? []
  }

  public check(): ArchitectureViolation[] {
    const violations: ArchitectureViolation[] = []

    // 1. Check Cycles
    const cycleRules = (this.config.rules ?? []).filter((r) => r.type === 'cycle' || r.id.includes('cycle'))
    if (cycleRules.length > 0) {
      for (const rule of cycleRules) {
        const cycleViolations = this.detectCycles(rule)
        violations.push(...cycleViolations)
      }
    }

    // 2. Check Layer Matrix & Forbidden Imports
    const layerRules = (this.config.rules ?? []).filter(
      (r) => r.type === 'layer_matrix' || (r.from && r.forbid) || r.id === 'no-ui-database-access'
    )
    violations.push(...this.checkLayerConstraints(layerRules))

    // 3. Check Custom Route Auth rules from config
    violations.push(...this.checkCustomRouteAuthRules())

    // 4. Check Auth Required and Hardcoded Secrets
    violations.push(...this.checkSecurityAndStandards())

    return violations
  }

  private checkCustomRouteAuthRules(): ArchitectureViolation[] {
    const violations: ArchitectureViolation[] = []
    const routes = this.store.getNodes<RouteNode>('route').filter(isRouteNode)

    for (const rule of this.config.rules ?? []) {
      const desc = rule.description ?? ''
      const isAuthRule =
        rule.type === 'route_auth' ||
        Boolean(rule.requireAuth) ||
        (/auth/i.test(rule.id) && /auth|session|role/i.test(desc))
      if (!isAuthRule) continue

      const pathMatch = rule.pathPattern || desc.match(/(\/[a-zA-Z0-9_\-\/:[\]]+)/)?.[1]
      if (!pathMatch) continue

      const methodMatch = rule.method || desc.match(/\b(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\b/)?.[1]
      for (const route of routes) {
        const routeMatchesPath = route.path === pathMatch || route.path.startsWith(pathMatch)
        const routeMatchesMethod = !methodMatch || route.method.toUpperCase() === methodMatch.toUpperCase()
        if (!routeMatchesPath || !routeMatchesMethod) continue

        const hasAuth =
          Boolean(route.auth) &&
          !['none', 'unknown', 'public'].includes(String(route.auth).toLowerCase())
        if (!hasAuth) {
          const isExempt = this.checkException(rule, route.id)
          if (isExempt.status !== 'active') {
            violations.push({
              ruleId: rule.id,
              severity: rule.severity ?? 'error',
              message: rule.description || `Route "${route.method} ${route.path}" requires authentication`,
              file: route.handler,
              evidence: route.id,
              fixHint: 'Add authentication guard (e.g. requireSession) to the route handler',
              exceptionStatus: isExempt.status,
            })
          }
        }
      }
    }

    return violations
  }

  private detectCycles(rule: DeclarativeRule): ArchitectureViolation[] {
    const violations: ArchitectureViolation[] = []
    const edges = this.store.getEdges().filter((e) => e.kind === 'imports')
    const adj = new Map<string, string[]>()

    for (const edge of edges) {
      if (!adj.has(edge.from)) adj.set(edge.from, [])
      adj.get(edge.from)!.push(edge.to)
    }

    const visited = new Set<string>()
    const recStack = new Set<string>()
    const pathStack: string[] = []
    const reportedCycles = new Set<string>()

    const dfs = (node: string) => {
      visited.add(node)
      recStack.add(node)
      pathStack.push(node)

      const neighbors = adj.get(node) ?? []
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor)) {
          dfs(neighbor)
        } else if (recStack.has(neighbor)) {
          // Cycle found
          const cycleStartIdx = pathStack.indexOf(neighbor)
          const cyclePath = pathStack.slice(cycleStartIdx)
          cyclePath.push(neighbor)
          const cycleKey = [...cyclePath].sort().join('->')

          if (!reportedCycles.has(cycleKey)) {
            reportedCycles.add(cycleKey)
            const cleanFrom = node.replace(/^file:/, '')
            const cleanTo = neighbor.replace(/^file:/, '')
            const isExempt = this.checkException(rule, `${cleanFrom}->${cleanTo}`)

            if (isExempt.status !== 'active') {
              violations.push({
                ruleId: rule.id,
                severity: rule.severity ?? 'error',
                message: `Circular dependency detected: ${cyclePath.map((p) => p.replace(/^file:/, '')).join(' -> ')}`,
                violatingEdge: { from: node, to: neighbor, kind: 'imports' },
                file: cleanFrom,
                evidence: `${cleanFrom} imports ${cleanTo}`,
                fixHint: 'Break import cycle by extracting shared interfaces or applying dependency inversion',
                exceptionStatus: isExempt.status,
              })
            }
          }
        }
      }

      pathStack.pop()
      recStack.delete(node)
    }

    for (const node of adj.keys()) {
      if (!visited.has(node)) {
        dfs(node)
      }
    }

    return violations
  }

  private checkLayerConstraints(rules: DeclarativeRule[]): ArchitectureViolation[] {
    const violations: ArchitectureViolation[] = []
    const edges = this.store.getEdges().filter((e) => isCodeDependency(e.kind))
    const layers = this.config.layers ?? {}

    for (const edge of edges) {
      const fromPath = edge.from.replace(/^file:/, '')
      const toPath = edge.to.replace(/^file:/, '')

      const fromLayer = this.resolveLayer(fromPath)
      const toLayer = this.resolveLayer(toPath)

      if (!fromLayer || !toLayer || fromLayer === toLayer) continue

      // Check against explicit forbidden rules
      for (const rule of rules) {
        if (rule.from === fromLayer && rule.forbid === toLayer) {
          const isExempt = this.checkException(rule, `${fromPath}->${toPath}`)
          if (isExempt.status !== 'active') {
            violations.push({
              ruleId: rule.id,
              severity: rule.severity ?? 'error',
              message: `Layer boundary violation: ${fromLayer} layer (${fromPath}) is forbidden from depending on ${toLayer} layer (${toPath})`,
              violatingEdge: { from: edge.from, to: edge.to, kind: edge.kind },
              file: fromPath,
              evidence: `${fromPath} -> ${toPath}`,
              fixHint: `Route interaction through an allowed intermediate layer or interface`,
              exceptionStatus: isExempt.status,
            })
          }
        }
      }

      // Check against layer allowed matrix
      const layerDef = layers[fromLayer]
      const alreadyCoveredByExplicit = rules.some((r) => r.from === fromLayer && r.forbid === toLayer)
      if (!alreadyCoveredByExplicit && layerDef && layerDef.allowed && !layerDef.allowed.includes(toLayer)) {
        const ruleId = `layer-matrix-${fromLayer}-to-${toLayer}`
        const isExempt = this.checkException({ id: ruleId }, `${fromPath}->${toPath}`)
        if (isExempt.status !== 'active') {
          violations.push({
            ruleId,
            severity: 'error',
            message: `Undeclared cross-layer dependency: ${fromLayer} layer (${fromPath}) cannot import ${toLayer} layer (${toPath}). Allowed: [${layerDef.allowed.join(', ')}]`,
            violatingEdge: { from: edge.from, to: edge.to, kind: edge.kind },
            file: fromPath,
            evidence: `${fromPath} -> ${toPath}`,
            fixHint: `Refactor dependencies so ${fromLayer} only calls allowed layers: [${layerDef.allowed.join(', ')}]`,
            exceptionStatus: isExempt.status,
          })
        }
      }
    }

    return violations
  }

  private resolveLayer(filePath: string): string | null {
    const norm = filePath.replace(/\\/g, '/').toLowerCase()
    const layers = this.config.layers ?? {}

    for (const [layerName, config] of Object.entries(layers)) {
      const patterns = config.patterns ?? [layerName]
      for (const p of patterns) {
        if (norm.includes(`/${p.toLowerCase()}/`) || norm.startsWith(`${p.toLowerCase()}/`)) {
          return layerName
        }
      }
    }

    return null
  }

  private checkException(
    rule: { id: string; exceptions?: RuleException[] },
    target: string
  ): { status: 'none' | 'active' | 'expired'; reason?: string } {
    if (!rule.exceptions || rule.exceptions.length === 0) {
      return { status: 'none' }
    }

    const cleanTarget = target.replace(/^file:/, '').replace(/\\/g, '/')
    for (const exc of rule.exceptions) {
      const cleanExc = exc.target.replace(/^file:/, '').replace(/\\/g, '/')
      const matches =
        cleanExc === cleanTarget ||
        cleanTarget.startsWith(`${cleanExc}->`) ||
        cleanTarget.endsWith(`->${cleanExc}`) ||
        cleanTarget.startsWith(`${cleanExc} -> `) ||
        cleanTarget.endsWith(` -> ${cleanExc}`) ||
        (cleanExc.endsWith('/*') && cleanTarget.startsWith(cleanExc.slice(0, -1))) ||
        (cleanExc.endsWith('/**') && cleanTarget.startsWith(cleanExc.slice(0, -2)))
      if (matches) {
        if (exc.expires) {
          const expTime = new Date(exc.expires).getTime()
          if (!isNaN(expTime) && expTime < Date.now()) {
            return { status: 'expired', reason: exc.reason }
          }
        }
        return { status: 'active', reason: exc.reason }
      }
    }

    return { status: 'none' }
  }

  private checkSecurityAndStandards(): ArchitectureViolation[] {
    const violations: ArchitectureViolation[] = []

    // 1. Auth required on admin routes (only flag if auth is missing/public/unknown)
    const routes = this.store.getNodes<RouteNode>('route')
    for (const route of routes) {
      if (!isRouteNode(route)) continue
      const isHealth = route.path.includes('health') || route.path.includes('ping')
      const hasAuth =
        Boolean(route.auth) &&
        !['none', 'unknown', 'public'].includes(String(route.auth).toLowerCase())
      if (!isHealth && !hasAuth) {
        if (route.path.includes('/admin') || route.path.includes('/api/admin')) {
          violations.push({
            ruleId: 'auth-required',
            severity: 'error',
            message: `Admin route "${route.method} ${route.path}" requires role-checked or session authentication`,
            evidence: `${route.id}`,
            fixHint: 'Add authentication middleware or requireSession() check to the handler',
            exceptionStatus: 'none',
          })
        }
      }
    }

    // 2. Secret scan
    const secretPatterns = [
      { name: 'API Key', regex: /(?:api[_-]?key|apikey|secret)\s*[:=]\s*['"]([A-Za-z0-9_-]{16,})['"]/i },
      { name: 'Private Key', regex: /-----BEGIN\s+(?:RSA\s+)?PRIVATE\s+KEY-----/ },
      { name: 'Bearer Token', regex: /['"]Bearer\s+([A-Za-z0-9_.-]{20,})['"]/i },
      { name: 'AWS Access Key', regex: /AKIA[0-9A-Z]{16}/ },
      { name: 'Password in code', regex: /(?:password|passwd|pwd)\s*[:=]\s*['"][^'"]{6,}['"]/i },
    ]

    const files = this.store.getNodes<FileNode>('file')
    for (const file of files) {
      if (!isFileNode(file)) continue
      const normPath = file.path.replace(/\\/g, '/')
      if (
        /(?:^|\/)(?:node_modules|dist|ui-dist|test|tests|__tests__|fixtures|bench|docs|esc-audit-[^/]+)(?:\/|$)|\.(?:test|spec|md|mdx|txt|rst|svg|lock)\b/i.test(normPath)
      ) {
        continue
      }
      const fullPath = path.join(this.projectRoot, file.path)
      if (!fs.existsSync(fullPath)) continue
      try {
        const content = fs.readFileSync(fullPath, 'utf-8')
        const lines = content.split('\n')
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]
          if (line.trim().startsWith('//') || line.trim().startsWith('#')) continue

          for (const pattern of secretPatterns) {
            if (pattern.regex.test(line)) {
              violations.push({
                ruleId: 'no-hardcoded-secrets',
                severity: 'critical',
                message: `Possible hardcoded ${pattern.name} detected in source code`,
                evidence: `${file.path}:${i + 1}`,
                file: file.path,
                fixHint: 'Move the secret into an environment variable and load it via process.env',
                exceptionStatus: 'none',
              })
              break
            }
          }
        }
      } catch {
        // skip unreadable
      }
    }

    return violations
  }
}

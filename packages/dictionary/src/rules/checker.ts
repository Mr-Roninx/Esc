import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '../store/jsonl'
import { RouteNode, FileNode, isRouteNode, isFileNode } from '../model/node-types'
import { ArchitectureRuleEngine } from './engine'

export interface Violation {
  rule: string
  severity: 'error' | 'warn' | 'info' | 'critical'
  message: string
  evidence: string // file:line or commit
  fixHint?: string
}

export interface RuleDefinition {
  id: string
  description?: string
  severity?: 'error' | 'warn' | 'info' | 'critical'
}

export class RulesChecker {
  private readonly projectRoot: string
  private readonly store: JsonlStore

  constructor(projectRoot: string = process.cwd(), store?: JsonlStore) {
    this.projectRoot = path.resolve(projectRoot)
    this.store = store ?? new JsonlStore(this.projectRoot)
  }

  check(): Violation[] {
    const violations: Violation[] = []
    const rules = this.loadRules()

    const hasRule = (id: string) => rules.some((r) => r.id === id)

    // Rule 1: auth-required
    if (hasRule('auth-required') || rules.length === 0) {
      const routes = this.store.getNodes<RouteNode>('route')
      for (const route of routes) {
        if (!isRouteNode(route)) continue
        const isHealth = route.path.includes('health') || route.path.includes('ping')
        if (!isHealth) {
          if (route.path.includes('/admin') || route.path.includes('/api/admin')) {
            if (route.auth === 'session' || route.auth === 'role-checked') continue
            violations.push({
              rule: 'auth-required',
              severity: 'error',
              message: `Admin route "${route.method} ${route.path}" requires role-checked or session authentication`,
              evidence: `${route.id}`,
              fixHint: 'Add authentication middleware or requireSession() check to the handler',
            })
          }
        }
      }
    }

    // Rule 2: Hardcoded secrets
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
      const content = fs.readFileSync(fullPath, 'utf-8')
      const lines = content.split('\n')

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (line.trim().startsWith('//') || line.trim().startsWith('#')) continue

        for (const pattern of secretPatterns) {
          if (pattern.regex.test(line)) {
            violations.push({
              rule: 'no-hardcoded-secrets',
              severity: 'critical',
              message: `Possible hardcoded ${pattern.name} detected in source code`,
              evidence: `${file.path}:${i + 1}`,
              fixHint: 'Move the secret into an environment variable and load it via process.env',
            })
            break
          }
        }
      }
    }

    // 3. Architecture Rules (Layers, Cycles, Forbidden Imports)
    const engine = new ArchitectureRuleEngine(this.projectRoot, this.store)
    const archViolations = engine.check()
    for (const av of archViolations) {
      if (av.ruleId !== 'auth-required' && av.ruleId !== 'no-hardcoded-secrets') {
        violations.push({
          rule: av.ruleId,
          severity: av.severity,
          message: av.message,
          evidence: av.evidence,
          fixHint: av.fixHint,
        })
      }
    }

    return violations
  }

  private loadRules(): RuleDefinition[] {
    const rules: RuleDefinition[] = []

    // 1. Try .esc/rules.yml
    const ymlPath = path.join(this.projectRoot, '.esc', 'rules.yml')
    if (fs.existsSync(ymlPath)) {
      const content = fs.readFileSync(ymlPath, 'utf-8').replace(/^\uFEFF/, '')
      const lines = content.split('\n')
      let currentRule: Partial<RuleDefinition> | null = null

      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed.startsWith('- id:')) {
          if (currentRule && currentRule.id) rules.push(currentRule as RuleDefinition)
          currentRule = { id: trimmed.replace('- id:', '').trim() }
        } else if (currentRule && trimmed.startsWith('description:')) {
          currentRule.description = trimmed.replace('description:', '').trim()
        } else if (currentRule && trimmed.startsWith('severity:')) {
          currentRule.severity = trimmed.replace('severity:', '').trim() as any
        }
      }
      if (currentRule && currentRule.id) rules.push(currentRule as RuleDefinition)
    }

    // 2. Try .esc/rules.json
    const jsonPath = path.join(this.projectRoot, '.esc', 'rules.json')
    if (fs.existsSync(jsonPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(jsonPath, 'utf-8').replace(/^\uFEFF/, ''))
        if (Array.isArray(data.rules)) {
          rules.push(...data.rules)
        }
      } catch {
        // ignore
      }
    }

    return rules
  }
}

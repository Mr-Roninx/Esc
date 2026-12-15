import { lineNumberAt, maskCommentsAndStrings, findMatchingBrace, normalizeEndpointPath } from './polyglot-utils'

export interface GoFuncInfo {
  name: string
  receiver?: string
  signature: string
  line: number
  endLine: number
  exported: boolean
}

export interface GoTableInfo {
  name: string
  tableName: string
  line: number
  columns: Array<{ name: string; dataType: string }>
}

export interface GoRouteInfo {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'ANY'
  path: string
  handler: string
  auth: 'public' | 'session' | 'role-checked' | 'unknown'
  line: number
}

export interface GoParseResult {
  packageName?: string
  imports: string[]
  exports: Array<{ name: string; kind: 'function' | 'class' | 'interface' | 'variable'; signature: string }>
  structs: Array<{ name: string; kind: 'class' | 'interface'; line: number; endLine: number; exported: boolean }>
  functions: GoFuncInfo[]
  routes: GoRouteInfo[]
  tables: GoTableInfo[]
  readsTables: string[]
  envVars: string[]
  calls: string[]
  authSignals: Array<{ type: string; name: string; line: number; authLevel: string }>
  flows: Array<{ name: string; line: number; steps: Array<{ id: string; type: string; label: string }> }>
}

function joinGoPath(prefix: string, sub: string): string {
  const p = prefix.trim().replace(/\/+$/, '')
  const s = sub.trim().replace(/^\/+/, '')
  return normalizeEndpointPath([p, s].filter(Boolean).join('/') || '/')
}

export function parseGoFile(content: string): GoParseResult {
  const masked = maskCommentsAndStrings(content, { allowBacktickStrings: true })
  const pkgMatch = content.match(/^\s*package\s+([a-zA-Z0-9_]+)/m)
  const packageName = pkgMatch?.[1]

  const imports: string[] = []
  const singleImp = /^\s*import\s+(?:[a-zA-Z0-9_.]+\s+)?["`]([^"`]+)["`]/gm
  for (const m of content.matchAll(singleImp)) {
    imports.push(m[1])
  }
  for (const blk of content.matchAll(/import\s*\(([\s\S]*?)\)/g)) {
    for (const line of blk[1].split('\n')) {
      const cleaned = line.replace(/\/\/.*$/, '').trim()
      const im = cleaned.match(/^(?:[a-zA-Z0-9_.]+\s+)?["`]([^"`]+)["`]/)
      if (im) imports.push(im[1])
    }
  }

  const exports: GoParseResult['exports'] = []
  const structs: GoParseResult['structs'] = []
  const functions: GoFuncInfo[] = []
  const routes: GoRouteInfo[] = []
  const tables: GoTableInfo[] = []
  const readsTables = new Set<string>()
  const envVars = new Set<string>()
  const calls = new Set<string>()
  const authSignals: GoParseResult['authSignals'] = []
  const flows: GoParseResult['flows'] = []

  // Auth middleware / signals
  for (const am of content.matchAll(/\b(?:Use|With)\s*\(\s*([A-Za-z0-9_.]*(?:Auth|JWT|Session|RBAC|Role)[A-Za-z0-9_]*(?:\(\))?)/g)) {
    authSignals.push({
      type: 'middleware_guard',
      name: am[1],
      line: lineNumberAt(content, am.index!),
      authLevel: /rbac|role/i.test(am[1]) ? 'role-checked' : 'session',
    })
  }
  const defaultAuth: GoRouteInfo['auth'] =
    authSignals.length > 0
      ? authSignals.some((a) => a.authLevel === 'role-checked')
        ? 'role-checked'
        : 'session'
      : 'unknown'

  // Env vars
  for (const ev of content.matchAll(/\b(?:os\.Getenv|os\.LookupEnv|viper\.GetString|viper\.Get)\s*\(\s*"([A-Z0-9_]+)"\s*\)/g)) {
    envVars.add(ev[1])
  }

  // Structs & Interfaces (with GORM table extraction)
  const typeRegex = /\btype\s+([A-Za-z_][a-zA-Z0-9_]*)\s+(struct|interface)\s*\{/g
  let tm: RegExpExecArray | null
  while ((tm = typeRegex.exec(masked)) !== null) {
    const name = tm[1]
    const kind = tm[2] === 'interface' ? 'interface' : 'class'
    const exported = /^[A-Z]/.test(name)
    const openIdx = tm.index + tm[0].lastIndexOf('{')
    const closeIdx = findMatchingBrace(masked, openIdx)
    const startLine = lineNumberAt(content, tm.index)
    const endLine = lineNumberAt(content, closeIdx)

    structs.push({ name, kind, line: startLine, endLine, exported })
    if (exported) exports.push({ name, kind, signature: `type ${name} ${tm[2]}` })

    if (tm[2] === 'struct') {
      const bodyRaw = content.slice(openIdx + 1, closeIdx)
      const isGormModel = /\bgorm\.Model\b|`gorm:"/.test(bodyRaw)
      if (isGormModel) {
        const tableOverride = content.match(new RegExp(`func\\s*\\([^)]*\\*?${name}\\)\\s*TableName\\s*\\(\\)\\s*string\\s*\\{[^}]*return\\s*["'\`]([^"'\`]+)["'\`]`))
        const tableName = tableOverride?.[1] || `${name.toLowerCase()}s`
        const cols: Array<{ name: string; dataType: string }> = []
        for (const fl of bodyRaw.split('\n')) {
          const fm = fl.trim().match(/^([A-Z][a-zA-Z0-9_]*)\s+([a-zA-Z0-9_.*\[\]]+)/)
          if (fm && fm[1] !== 'gorm') {
            cols.push({ name: fm[1], dataType: fm[2] })
          }
        }
        tables.push({ name, tableName, line: startLine, columns: cols })
      }
    }
  }

  // Functions & Receiver methods
  const fnRegex = /(?:^|\n)\s*func\s+(?:\(([^)]+)\)\s*)?([A-Za-z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)([^{]*)\{/g
  let fm: RegExpExecArray | null
  while ((fm = fnRegex.exec(masked)) !== null) {
    const receiver = fm[1]?.trim()
    const name = fm[2]
    const params = fm[3].trim()
    const exported = /^[A-Z]/.test(name)
    const openIdx = fm.index + fm[0].lastIndexOf('{')
    const closeIdx = findMatchingBrace(masked, openIdx)
    const startLine = lineNumberAt(content, fm.index)
    const endLine = lineNumberAt(content, closeIdx)
    const sig = receiver ? `func (${receiver}) ${name}(${params})` : `func ${name}(${params})`

    functions.push({ name, receiver, signature: sig, line: startLine, endLine, exported })
    if (exported && !receiver) {
      exports.push({ name, kind: 'function', signature: sig })
    }

    // Flow extraction (goroutines, error checks, DB/HTTP steps)
    const bodyRaw = content.slice(openIdx, closeIdx)
    const steps: Array<{ id: string; type: string; label: string }> = [
      { id: `${name}-s0`, type: 'trigger', label: `Trigger: ${name}()` },
    ]
    let stepIdx = 1
    if (/\bif\s+err\s*!=\s*nil\b/.test(bodyRaw)) {
      steps.push({ id: `${name}-s${stepIdx++}`, type: 'branch', label: 'Handle error branch (err != nil)' })
    }
    for (const gm of bodyRaw.matchAll(/\bgo\s+([a-zA-Z0-9_.]+)\s*\(/g)) {
      steps.push({ id: `${name}-s${stepIdx++}`, type: 'action', label: `Spawn goroutine ${gm[1]}()` })
    }
    if (/\b(?:db|gorm|tx)\.(?:Create|Save|Update|Delete|Exec)\b/.test(bodyRaw)) {
      steps.push({ id: `${name}-s${stepIdx++}`, type: 'mutation', label: 'Persist database mutation' })
    }
    if (steps.length > 1) {
      flows.push({ name, line: startLine, steps })
    }
  }

  // HTTP Routes: Group prefixes (`r.Group("/api/v1")`) + Gin/Echo/Fiber/Chi + http.HandleFunc
  const groupPrefix = content.match(/\.(?:Group|Route)\s*\(\s*["']([^"']+)["']/)?.[1] || ''
  const seenRoutes = new Set<string>()
  const addRoute = (method: GoRouteInfo['method'], rawPath: string, handler: string, line: number) => {
    const fullPath = rawPath.startsWith('/api') || !groupPrefix ? normalizeEndpointPath(rawPath) : joinGoPath(groupPrefix, rawPath)
    const key = `${method}:${fullPath}`
    if (seenRoutes.has(key)) return
    seenRoutes.add(key)
    routes.push({ method, path: fullPath, handler, auth: defaultAuth, line })
  }

  // Gin / Echo / Fiber / Chi: r.GET("/users/:id", h.GetUser) or app.Post(...)
  for (const rm of content.matchAll(/\b[a-zA-Z0-9_]+\.(GET|POST|PUT|DELETE|PATCH|Get|Post|Put|Delete|Patch)\s*\(\s*["']([^"']+)["']\s*,\s*([a-zA-Z0-9_.*()]+)/g)) {
    addRoute(rm[1].toUpperCase() as GoRouteInfo['method'], rm[2], rm[3].trim(), lineNumberAt(content, rm.index!))
  }

  // net/http HandleFunc("/api/...", handler) or Go 1.22 "POST /api/..."
  for (const hm of content.matchAll(/\.(?:HandleFunc|Handle)\s*\(\s*["'](?:(GET|POST|PUT|DELETE|PATCH)\s+)?([^"']+)["']\s*,\s*([a-zA-Z0-9_.]+)/g)) {
    const method = (hm[1]?.toUpperCase() || 'ANY') as GoRouteInfo['method']
    addRoute(method, hm[2], hm[3].trim(), lineNumberAt(content, hm.index!))
  }

  // SQL queries -> reads/writes table hints
  for (const sm of content.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/gi)) {
    const tbl = sm[1]
    if (!['select', 'where', 'set', 'values', 'the'].includes(tbl.toLowerCase())) {
      readsTables.add(tbl)
    }
  }

  // Outgoing calls
  for (const cm of masked.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g)) {
    const c = cm[1]
    if (!['if', 'for', 'switch', 'select', 'func', 'return', 'make', 'len', 'cap', 'append', 'new', 'panic', 'recover'].includes(c)) {
      calls.add(c)
    }
  }

  return {
    packageName,
    imports: [...new Set(imports)],
    exports,
    structs,
    functions,
    routes,
    tables,
    readsTables: [...readsTables],
    envVars: [...envVars],
    calls: [...calls],
    authSignals,
    flows,
  }
}

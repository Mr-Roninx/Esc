import { lineNumberAt, maskCommentsAndStrings, findMatchingBrace, normalizeEndpointPath } from './polyglot-utils'

export interface JvmMethodInfo {
  name: string
  className?: string
  signature: string
  line: number
  endLine: number
  annotations: string[]
  isComposable: boolean
  isTransactional: boolean
}

export interface JvmRouteInfo {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
  path: string
  handler: string
  auth: 'public' | 'session' | 'role-checked' | 'unknown'
  line: number
}

export interface JvmTableInfo {
  name: string
  tableName: string
  line: number
  columns: Array<{ name: string; dataType: string }>
}

export interface JvmParseResult {
  packageName?: string
  imports: string[]
  exports: Array<{ name: string; kind: 'class' | 'interface' | 'function' | 'variable'; signature: string }>
  types: Array<{ name: string; kind: 'class' | 'interface'; annotations: string[]; line: number; endLine: number; isComposable?: boolean }>
  methods: JvmMethodInfo[]
  routes: JvmRouteInfo[]
  retrofitCalls: Array<{ method: string; path: string; line: number }>
  tables: JvmTableInfo[]
  repoReadsTables: string[]
  envVars: string[]
  calls: string[]
  authSignals: Array<{ type: string; name: string; line: number; authLevel: string }>
  composeComponents: Array<{ name: string; line: number; children: string[]; buttons: Array<{ tag: string; label: string; line: number }> }>
  flows: Array<{ name: string; line: number; steps: Array<{ id: string; type: string; label: string }> }>
}

function joinHttpPaths(basePath: string, subPath: string): string {
  const b = basePath.trim().replace(/\/+$/, '')
  const s = subPath.trim().replace(/^\/+/, '')
  const combined = [b, s].filter(Boolean).join('/')
  return normalizeEndpointPath(combined || '/')
}

function detectJvmAuth(snippet: string): 'public' | 'session' | 'role-checked' | 'unknown' {
  if (/@PreAuthorize|@Secured|@RolesAllowed|hasRole|hasAuthority|role\s*==/i.test(snippet)) {
    return 'role-checked'
  }
  if (/authenticate\s*\(|SecurityContextHolder|Principal\b|Authentication\b|requireAuth|requireSession|\.authenticated\(\)/i.test(snippet)) {
    return 'session'
  }
  if (/permitAll|@PermitAll|@AnonymousAllowed/i.test(snippet)) {
    return 'public'
  }
  return 'unknown'
}

export function parseJvmFile(content: string, language: 'java' | 'kotlin'): JvmParseResult {
  const masked = maskCommentsAndStrings(content, { allowTripleQuotes: language === 'kotlin' })
  const pkgMatch = content.match(/^\s*package\s+([a-zA-Z0-9_.]+)\s*;?/m)
  const packageName = pkgMatch?.[1]

  const imports: string[] = []
  for (const m of content.matchAll(/^\s*import\s+(?:static\s+)?([a-zA-Z0-9_.*]+)\s*;?/gm)) {
    const imp = m[1].trim()
    if (!imp.startsWith('java.') && !imp.startsWith('javax.') && !imp.startsWith('kotlin.') && !imp.startsWith('kotlinx.')) {
      imports.push(imp)
    }
  }

  const types: JvmParseResult['types'] = []
  const exports: JvmParseResult['exports'] = []
  const methods: JvmMethodInfo[] = []
  const routes: JvmRouteInfo[] = []
  const retrofitCalls: JvmParseResult['retrofitCalls'] = []
  const tables: JvmTableInfo[] = []
  const repoReadsTables = new Set<string>()
  const envVars = new Set<string>()
  const calls = new Set<string>()
  const authSignals: JvmParseResult['authSignals'] = []
  const composeComponents: JvmParseResult['composeComponents'] = []
  const flows: JvmParseResult['flows'] = []

  // Auth signals across file
  for (const am of content.matchAll(/@(PreAuthorize|Secured|RolesAllowed)\s*(?:\(\s*['"]?([^)'"\n]+))?/g)) {
    authSignals.push({
      type: 'annotation_guard',
      name: `@${am[1]}${am[2] ? `(${am[2].trim()})` : ''}`,
      line: lineNumberAt(content, am.index!),
      authLevel: 'role-checked',
    })
  }
  if (/SecurityFilterChain|\.authenticated\(\)/.test(content)) {
    authSignals.push({ type: 'security_filter', name: 'SecurityFilterChain', line: 1, authLevel: 'session' })
  }
  for (const km of content.matchAll(/\bauthenticate\s*\(\s*['"]([^'"]+)['"]/g)) {
    authSignals.push({ type: 'ktor_auth', name: km[1], line: lineNumberAt(content, km.index!), authLevel: 'session' })
  }

  // Env vars
  for (const ev of content.matchAll(/@Value\s*\(\s*['"]\$\{([A-Z0-9_.-]+)(?::[^}]*)?\}['"]\s*\)|System\.getenv\s*\(\s*['"]([A-Z0-9_]+)['"]\s*\)/g)) {
    const name = ev[1] || ev[2]
    if (name) envVars.add(name)
  }

  // Classes / Interfaces / Records / Objects / Kotlin Table DSL
  const typeRegex = /\b(?:(?:public|private|protected|internal|abstract|final|open|data|sealed)\s+)*(class|interface|record|enum|object)\s+([A-Z][a-zA-Z0-9_]*)(?:<[^>]*>)?([^{;]*)\{/g
  let tm: RegExpExecArray | null
  while ((tm = typeRegex.exec(masked)) !== null) {
    const kindWord = tm[1]
    const name = tm[2]
    const heritage = content.slice(tm.index + tm[0].indexOf(name) + name.length, tm.index + tm[0].length - 1)
    const openIdx = tm.index + tm[0].lastIndexOf('{')
    const closeIdx = findMatchingBrace(masked, openIdx)
    const startLine = lineNumberAt(content, tm.index)
    const endLine = lineNumberAt(content, closeIdx)
    const headerRaw = content.slice(Math.max(0, tm.index - 220), tm.index + tm[0].length)
    const annotations = [...headerRaw.matchAll(/@([A-Za-z0-9_]+)/g)].map((a) => a[1])

    const symKind = kindWord === 'interface' ? 'interface' : 'class'
    types.push({ name, kind: symKind, annotations, line: startLine, endLine })
    exports.push({ name, kind: symKind, signature: `${kindWord} ${name}` })

    const baseReqMap = headerRaw.match(/@(?:RequestMapping|Path)\s*\(\s*(?:value\s*=\s*|path\s*=\s*)?['"]([^'"]+)['"]/)?.[1] || ''

    // JPA / Hibernate / Room Entity
    if (annotations.includes('Entity')) {
      const explicitTable = headerRaw.match(/@Table\s*\(\s*(?:name\s*=\s*)?['"]([^'"]+)['"]/)?.[1]
      const tableName = explicitTable || name
      const bodyRaw = content.slice(openIdx, closeIdx)
      const cols: Array<{ name: string; dataType: string }> = []
      if (language === 'java') {
        for (const fm of bodyRaw.matchAll(/\b(?:private|protected|public)\s+([A-Z][A-Za-z0-9_<>]*)\s+([a-z][a-zA-Z0-9_]*)\s*(?:=|;)/g)) {
          cols.push({ name: fm[2], dataType: fm[1] })
        }
      } else {
        for (const fm of headerRaw.matchAll(/\b(?:val|var)\s+([a-z][a-zA-Z0-9_]*)\s*:\s*([A-Z][A-Za-z0-9_<>?]*)/g)) {
          cols.push({ name: fm[1], dataType: fm[2] })
        }
        for (const fm of bodyRaw.matchAll(/\b(?:val|var)\s+([a-z][a-zA-Z0-9_]*)\s*:\s*([A-Z][A-Za-z0-9_<>?]*)/g)) {
          cols.push({ name: fm[1], dataType: fm[2] })
        }
      }
      tables.push({ name, tableName, line: startLine, columns: cols })
    }

    // JetBrains Exposed Table DSL (`object Users : Table("users")`)
    if (language === 'kotlin' && /\b(?:Table|IntIdTable|LongIdTable|UUIDTable)\b/.test(heritage)) {
      const exposedName = heritage.match(/Table\s*\(\s*['"]([^'"]+)['"]\s*\)/)?.[1] || name.toLowerCase()
      const bodyRaw = content.slice(openIdx, closeIdx)
      const cols: Array<{ name: string; dataType: string }> = []
      for (const cm of bodyRaw.matchAll(/\bval\s+([a-zA-Z0-9_]+)\s*=\s*(integer|long|varchar|text|bool|datetime|uuid)\s*\(/g)) {
        cols.push({ name: cm[1], dataType: cm[2] })
      }
      tables.push({ name, tableName: exposedName, line: startLine, columns: cols })
    }

    // Spring Data JPA Repository -> Entity table reference
    const jpaMatch = heritage.match(/\b(?:JpaRepository|CrudRepository|PagingAndSortingRepository|ReactiveCrudRepository)\s*<\s*([A-Z][a-zA-Z0-9_]*)/)
    if (jpaMatch) {
      repoReadsTables.add(jpaMatch[1])
    }

    // Parse methods inside class/interface body
    const bodyRaw = content.slice(openIdx + 1, closeIdx)
    const bodyMasked = masked.slice(openIdx + 1, closeIdx)

    if (language === 'java') {
      const mRegex = /([a-zA-Z0-9_<>\[\],\s?]+?)\s+([a-z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*(?:throws\s+[^{;]+)?(\{|;)/g
      let mm: RegExpExecArray | null
      while ((mm = mRegex.exec(bodyMasked)) !== null) {
        const mName = mm[2]
        if (['if', 'for', 'while', 'switch', 'catch', 'return', 'new'].includes(mName)) continue
        const absIdx = openIdx + 1 + mm.index
        const preAnns = content.slice(Math.max(openIdx, absIdx - 220), absIdx)
        const mAnns = [...preAnns.matchAll(/@([A-Za-z0-9_]+)/g)].map((a) => a[1])
        const mLine = lineNumberAt(content, absIdx)
        const mEndLine = mm[4] === '{' ? lineNumberAt(content, findMatchingBrace(masked, absIdx + mm[0].lastIndexOf('{'))) : mLine
        methods.push({
          name: mName,
          className: name,
          signature: `${mName}(${mm[3].trim()})`,
          line: mLine,
          endLine: mEndLine,
          annotations: mAnns,
          isComposable: false,
          isTransactional: mAnns.includes('Transactional'),
        })

        // Spring Boot / JAX-RS route annotations
        const mapMatch = preAnns.match(/@(Get|Post|Put|Delete|Patch)Mapping\s*(?:\(\s*(?:(?:value|path)\s*=\s*)?['"]([^'"]*)['"]\s*\))?/)
        const jaxMatch = preAnns.match(/@(GET|POST|PUT|DELETE|PATCH)\b[\s\S]*?(?:@Path\s*\(\s*['"]([^'"]+)['"]\s*\))?/)
        const reqMapMatch = preAnns.match(/@RequestMapping\s*\(\s*(?:(?:value|path)\s*=\s*)?['"]([^'"]+)['"][^)]*RequestMethod\.(GET|POST|PUT|DELETE|PATCH)/)
        const mCloseIdx = mm[4] === '{' ? findMatchingBrace(masked, absIdx + mm[0].lastIndexOf('{')) : absIdx + mm[0].length
        const methodSnippet = content.slice(Math.max(openIdx, absIdx - 220), mCloseIdx)

        if (mapMatch) {
          routes.push({
            method: mapMatch[1].toUpperCase() as JvmRouteInfo['method'],
            path: joinHttpPaths(baseReqMap, mapMatch[2] || ''),
            handler: `${name}.${mName}`,
            auth: detectJvmAuth(headerRaw + '\n' + methodSnippet),
            line: mLine,
          })
        } else if (jaxMatch) {
          const pMatch = preAnns.match(/@Path\s*\(\s*['"]([^'"]+)['"]\s*\)/)?.[1] || ''
          routes.push({
            method: jaxMatch[1] as JvmRouteInfo['method'],
            path: joinHttpPaths(baseReqMap, pMatch),
            handler: `${name}.${mName}`,
            auth: detectJvmAuth(headerRaw + '\n' + methodSnippet),
            line: mLine,
          })
        } else if (reqMapMatch) {
          routes.push({
            method: reqMapMatch[2] as JvmRouteInfo['method'],
            path: joinHttpPaths(baseReqMap, reqMapMatch[1]),
            handler: `${name}.${mName}`,
            auth: detectJvmAuth(headerRaw + '\n' + methodSnippet),
            line: mLine,
          })
        }
      }
    } else {
      // Kotlin methods (inside classes/interfaces)
      const kRegex = /\b(?:suspend\s+)?fun\s+(?:<[^>]+>\s*)?([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)(?:\s*:\s*([^\n{=]+))?\s*(\{|;|$)/g
      let km: RegExpExecArray | null
      while ((km = kRegex.exec(bodyMasked)) !== null) {
        const mName = km[1]
        const absIdx = openIdx + 1 + km.index
        const preAnns = content.slice(Math.max(openIdx, absIdx - 220), absIdx)
        const mAnns = [...preAnns.matchAll(/@([A-Za-z0-9_]+)/g)].map((a) => a[1])
        const mLine = lineNumberAt(content, absIdx)
        const hasBrace = km[4] === '{'
        const mCloseIdx = hasBrace ? findMatchingBrace(masked, absIdx + km[0].lastIndexOf('{')) : absIdx + km[0].length
        const mEndLine = lineNumberAt(content, mCloseIdx)
        methods.push({
          name: mName,
          className: name,
          signature: `fun ${mName}(${km[2].trim()})`,
          line: mLine,
          endLine: mEndLine,
          annotations: mAnns,
          isComposable: mAnns.includes('Composable'),
          isTransactional: mAnns.includes('Transactional'),
        })

        // Spring Mapping in Kotlin
        const springMatch = preAnns.match(/@(Get|Post|Put|Delete|Patch)Mapping\s*(?:\(\s*(?:(?:value|path)\s*=\s*)?['"]([^'"]*)['"]\s*\))?/)
        if (springMatch) {
          routes.push({
            method: springMatch[1].toUpperCase() as JvmRouteInfo['method'],
            path: joinHttpPaths(baseReqMap, springMatch[2] || ''),
            handler: `${name}.${mName}`,
            auth: detectJvmAuth(headerRaw + '\n' + preAnns + '\n' + content.slice(absIdx, mCloseIdx)),
            line: mLine,
          })
        }
        // Retrofit interface method (`@GET("/api/orders")`)
        if (kindWord === 'interface') {
          const retroMatch = preAnns.match(/@(GET|POST|PUT|DELETE|PATCH)\s*\(\s*['"]([^'"]+)['"]\s*\)/)
          if (retroMatch) {
            retrofitCalls.push({ method: retroMatch[1], path: normalizeEndpointPath(retroMatch[2]), line: mLine })
          }
        }
      }
    }

    // Transactional / Controller flow extraction
    for (const m of methods.filter((x) => x.className === name && (x.isTransactional || x.annotations.some((a) => a.endsWith('Mapping'))))) {
      flows.push({
        name: `${name}.${m.name}`,
        line: m.line,
        steps: [
          { id: `${m.name}-s0`, type: 'trigger', label: `Entry: ${name}.${m.name}()` },
          { id: `${m.name}-s1`, type: 'action', label: m.isTransactional ? 'Transactional Service Execution' : 'Handle HTTP Request' },
        ],
      })
    }

    // Room @Dao query entities
    if (annotations.includes('Dao')) {
      for (const qm of bodyRaw.matchAll(/\b(?:FROM|INTO|UPDATE)\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/gi)) {
        repoReadsTables.add(qm[1])
      }
    }
  }

  // Kotlin top-level functions (Compose UI Screens, Ktor modules)
  if (language === 'kotlin') {
    const topKRegex = /(?:^|\n)[ \t]*(?:(?:public|internal|private|suspend|inline)\s+)*fun\s+([A-Za-z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)(?:\s*:\s*([^\n{=]+))?\s*\{/g
    let tkm: RegExpExecArray | null
    while ((tkm = topKRegex.exec(masked)) !== null) {
      const fnName = tkm[1]
      const fLine = lineNumberAt(content, tkm.index)
      if (methods.some((m) => m.name === fnName && m.line === fLine)) continue
      const preAnns = content.slice(Math.max(0, tkm.index - 160), tkm.index + 20)
      const isComposable = /@Composable\b/.test(preAnns)
      const openIdx = tkm.index + tkm[0].lastIndexOf('{')
      const closeIdx = findMatchingBrace(masked, openIdx)
      const endLine = lineNumberAt(content, closeIdx)
      const mAnns = [...preAnns.matchAll(/@([A-Za-z0-9_]+)/g)].map((a) => a[1])

      methods.push({
        name: fnName,
        signature: `fun ${fnName}(${tkm[2].trim()})`,
        line: fLine,
        endLine,
        annotations: mAnns,
        isComposable,
        isTransactional: false,
      })
      exports.push({ name: fnName, kind: 'function', signature: `fun ${fnName}(${tkm[2].trim()})` })

      if (isComposable) {
        const compBodyMasked = masked.slice(openIdx, closeIdx)
        const children = new Set<string>()
        const skipCompose = new Set(['Text', 'Column', 'Row', 'Box', 'Scaffold', 'Surface', 'Spacer', 'Modifier', 'LazyColumn', 'Icon', 'Remember'])
        for (const ch of compBodyMasked.matchAll(/\b([A-Z][a-zA-Z0-9_]*)\s*\(/g)) {
          if (ch[1] !== fnName && !skipCompose.has(ch[1])) children.add(ch[1])
        }
        const buttons: Array<{ tag: string; label: string; line: number }> = []
        const bodyRaw = content.slice(openIdx, closeIdx)
        for (const bm of bodyRaw.matchAll(/\b(Button|OutlinedButton|TextButton|IconButton|FloatingActionButton)\s*\(/g)) {
          const bLine = lineNumberAt(content, openIdx + bm.index!)
          const lbl = bodyRaw.slice(bm.index!, bm.index! + 220).match(/Text\s*\(\s*['"]([^'"]+)['"]/)?.[1] || bm[1]
          buttons.push({ tag: bm[1], label: lbl, line: bLine })
        }
        composeComponents.push({ name: fnName, line: fLine, children: [...children], buttons })
      }
    }

    // Ktor routing DSL (`routing { route("/api/x") { get("/y") { ... } } }` or direct `get("/api/x") { ... }`)
    const ktorRouteGroup = content.match(/\broute\s*\(\s*['"]([^'"]+)['"]\s*\)/)?.[1] || ''
    const ktorAuthContext = /\bauthenticate\s*\(/.test(content) ? 'session' : 'unknown'
    for (const km of content.matchAll(/\b(get|post|put|delete|patch)\s*\(\s*['"]([^'"]+)['"]\s*\)\s*\{/g)) {
      const mLine = lineNumberAt(content, km.index!)
      const rawP = km[2]
      const fullPath = rawP.startsWith('/api') || !ktorRouteGroup ? normalizeEndpointPath(rawP) : joinHttpPaths(ktorRouteGroup, rawP)
      routes.push({
        method: km[1].toUpperCase() as JvmRouteInfo['method'],
        path: fullPath,
        handler: `ktor:${km[1]}`,
        auth: ktorAuthContext,
        line: mLine,
      })
    }
  }

  // Extract outgoing method calls for L2 resolution (`service.doThing(...)`)
  for (const cm of masked.matchAll(/\b([a-z_][a-zA-Z0-9_]*)\s*\(/g)) {
    const callee = cm[1]
    if (!['if', 'for', 'while', 'switch', 'when', 'catch', 'return', 'super', 'this', 'fun'].includes(callee)) {
      calls.add(callee)
    }
  }

  return {
    packageName,
    imports: [...new Set(imports)],
    exports,
    types,
    methods,
    routes,
    retrofitCalls,
    tables,
    repoReadsTables: [...repoReadsTables],
    envVars: [...envVars],
    calls: [...calls],
    authSignals,
    composeComponents,
    flows,
  }
}

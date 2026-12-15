import * as fs from 'fs'

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD' | 'OPTIONS'

export interface RouteInfo {
  method: HttpMethod
  path: string
  file: string
  handler: string
  auth: 'public' | 'session' | 'role-checked' | 'unknown'
  line: number
}

const HTTP_METHODS: Set<string> = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'])

export async function extractRoutes(filePath: string): Promise<RouteInfo[]> {
  if (!fs.existsSync(filePath)) return []
  const content = fs.readFileSync(filePath, 'utf-8')
  const lines = content.split('\n')
  const routes: RouteInfo[] = []

  // Check 1: Next.js App Router (app/**/route.ts)
  if (filePath.replace(/\\/g, '/').includes('/app/') && filePath.endsWith('route.ts')) {
    const routePathMatch = filePath.replace(/\\/g, '/').match(/\/app\/(.+?)\/route\.ts$/)
    const apiPath = routePathMatch ? '/' + routePathMatch[1].replace(/\/route$/, '') : '/api'

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i]
      const exportMatch = lineText.match(/export\s+async\s+function\s+(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\b/)
      if (exportMatch) {
        const method = exportMatch[1] as HttpMethod
        const auth = determineAuth(content, i + 1)
        routes.push({
          method,
          path: apiPath,
          file: filePath,
          handler: method,
          auth,
          line: i + 1,
        })
      }
    }
  }

  // Check 2: Express / Fastify / Router routes
  // e.g. app.get('/api/users', handler) or router.post('/users', authMiddleware, handler)
  const routeRegex = /(app|router)\.(get|post|put|delete|patch|options|head)\s*\(\s*['"`]([^'"`]+)['"`]/gi
  let match: RegExpExecArray | null

  while ((match = routeRegex.exec(content)) !== null) {
    const rawMethod = match[2].toUpperCase()
    if (HTTP_METHODS.has(rawMethod)) {
      const method = rawMethod as HttpMethod
      const routePath = match[3]
      const lineNum = content.substring(0, match.index).split('\n').length
      const auth = determineAuth(content, lineNum)

      routes.push({
        method,
        path: routePath,
        file: filePath,
        handler: 'handler',
        auth,
        line: lineNum,
      })
    }
  }

  // Check 3: Native Node HTTP pathname + method dispatchers (e.g. if (pathname === '/api/jobs' && method === 'GET'))
  const seenRoutes = new Set(routes.map((r) => `${r.method}:${r.path}`))
  const nativeHttpRegex =
    /pathname\s*===\s*['"`](\/api\/[^'"`]+)['"`]\s*&&\s*method\s*===\s*['"`](GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)['"`]/gi
  while ((match = nativeHttpRegex.exec(content)) !== null) {
    const routePath = match[1]
    const method = match[2].toUpperCase() as HttpMethod
    const key = `${method}:${routePath}`
    if (!HTTP_METHODS.has(method) || seenRoutes.has(key)) continue
    seenRoutes.add(key)
    const lineNum = content.substring(0, match.index).split('\n').length
    const auth = determineAuth(content, lineNum)
    routes.push({
      method,
      path: routePath,
      file: filePath,
      handler: 'handler',
      auth,
      line: lineNum,
    })
  }

  return routes
}

function determineAuth(content: string, line: number): 'public' | 'session' | 'role-checked' | 'unknown' {
  const lines = content.split('\n')
  const start = Math.max(0, line - 15)
  const end = Math.min(lines.length, line + 15)
  const snippet = lines.slice(start, end).join('\n')

  if (/withRole|hasRole|requireRole|adminOnly|role\s*(?:===|!==)/i.test(snippet)) {
    return 'role-checked'
  }
  if (/withAuth|getSession|auth\(\)|getServerSession|requireAuth|requireSession|verifySession|checkSession|checkAuth|authenticate|req\.session/i.test(snippet)) {
    return 'session'
  }
  if (/publicRoute|allowAnonymous|isPublic/i.test(snippet)) {
    return 'public'
  }

  return 'unknown'
}
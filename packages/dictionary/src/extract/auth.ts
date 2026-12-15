import * as fs from 'fs'

export interface AuthSignal {
  type: 'middleware' | 'getSession' | 'auth' | 'getServerSession' | 'withAuth' | 'jwt' | 'clerk'
  name: string
  file: string
  line: number
  authLevel: 'public' | 'session' | 'role-checked' | 'unknown'
}

export async function extractAuthSignals(filePath: string): Promise<AuthSignal[]> {
  if (!fs.existsSync(filePath)) return []
  const content = fs.readFileSync(filePath, 'utf-8')
  const signals: AuthSignal[] = []

  const patterns: Array<{
    type: AuthSignal['type']
    regex: RegExp
    defaultAuthLevel: AuthSignal['authLevel']
  }> = [
    { type: 'middleware', regex: /\b(middleware|authMiddleware)\s*\([^)]*\)/g, defaultAuthLevel: 'role-checked' },
    { type: 'getSession', regex: /\bgetSession\s*\(/g, defaultAuthLevel: 'session' },
    { type: 'auth', regex: /\bauth\s*\(\s*\)/g, defaultAuthLevel: 'role-checked' },
    { type: 'getServerSession', regex: /\bgetServerSession\s*\(/g, defaultAuthLevel: 'session' },
    { type: 'withAuth', regex: /\bwithAuth\s*\(/g, defaultAuthLevel: 'role-checked' },
    { type: 'jwt', regex: /\b(jwt\.verify|verifyToken)\s*\(/g, defaultAuthLevel: 'session' },
    { type: 'clerk', regex: /\bclerk\.(signIn|signUp|auth)\b/g, defaultAuthLevel: 'session' },
  ]

  for (const { type, regex, defaultAuthLevel } of patterns) {
    let match: RegExpExecArray | null
    while ((match = regex.exec(content)) !== null) {
      const lineNum = content.substring(0, match.index).split('\n').length
      signals.push({
        type,
        name: match[0],
        file: filePath,
        line: lineNum,
        authLevel: defaultAuthLevel,
      })
    }
  }

  return signals
}
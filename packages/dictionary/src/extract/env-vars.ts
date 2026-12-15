import * as fs from 'fs'

export interface EnvVarUsage {
  name: string
  file: string
  usage: 'code' | '.env.example' | 'both'
  line: number
}

export async function extractEnvVars(filePath: string): Promise<EnvVarUsage[]> {
  if (!fs.existsSync(filePath)) return []
  const content = fs.readFileSync(filePath, 'utf-8')
  const usages: EnvVarUsage[] = []
  const seen = new Set<string>()

  // If this is a .env or .env.example file
  if (filePath.endsWith('.env') || filePath.endsWith('.env.example') || filePath.includes('.env.')) {
    const lines = content.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim()
      if (!line || line.startsWith('#')) continue
      const eqIdx = line.indexOf('=')
      if (eqIdx > 0) {
        const varName = line.substring(0, eqIdx).trim()
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName) && !seen.has(varName)) {
          seen.add(varName)
          usages.push({
            name: varName,
            file: filePath,
            usage: '.env.example',
            line: i + 1,
          })
        }
      }
    }
    return usages
  }

  // Look for process.env.VAR_NAME or process.env['VAR_NAME'] in code
  const codeRegex = /process\.env(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]\])/g
  let match: RegExpExecArray | null

  while ((match = codeRegex.exec(content)) !== null) {
    const varName = match[1] || match[2]
    if (varName && !seen.has(varName)) {
      seen.add(varName)
      const lineNum = content.substring(0, match.index).split('\n').length
      usages.push({
        name: varName,
        file: filePath,
        usage: 'code',
        line: lineNum,
      })
    }
  }

  return usages
}
import * as fs from 'fs'

export interface ColumnInfo {
  name: string
  type: string
  optional: boolean
  isId?: boolean
}

export interface ModelInfo {
  name: string
  file: string
  tables: string[]
  columns: Map<string, ColumnInfo>
  tenantKey: string | null
  source: string
}

export async function extractModels(filePath: string): Promise<ModelInfo[]> {
  if (!fs.existsSync(filePath)) return []
  const content = fs.readFileSync(filePath, 'utf-8')
  const models: ModelInfo[] = []

  // Check 1: Prisma Schema (model Name { ... })
  const prismaModelRegex = /model\s+([A-Za-z0-9_]+)\s*\{([^}]+)\}/g
  let match: RegExpExecArray | null

  while ((match = prismaModelRegex.exec(content)) !== null) {
    const modelName = match[1]
    const body = match[2]
    const columns = new Map<string, ColumnInfo>()
    let tenantKey: string | null = null

    const lines = body.split('\n')
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line || line.startsWith('//') || line.startsWith('@@')) continue

      const parts = line.split(/\s+/)
      if (parts.length >= 2) {
        const colName = parts[0]
        const colType = parts[1].replace('?', '')
        const optional = parts[1].includes('?')
        const isId = line.includes('@id')

        columns.set(colName, { name: colName, type: colType, optional, isId })

        if (
          colName.toLowerCase() === 'tenantid' ||
          colName.toLowerCase() === 'organizationid' ||
          colName.toLowerCase() === 'orgid' ||
          line.includes('@tenant')
        ) {
          tenantKey = colName
        }
      }
    }

    models.push({
      name: modelName,
      file: filePath,
      tables: [modelName],
      columns,
      tenantKey,
      source: 'parser',
    })
  }

  // Check 2: Drizzle ORM (export const users = pgTable('users', { ... }))
  const drizzleRegex = /(?:export\s+const\s+)?(\w+)\s*=\s*(?:pgTable|mysqlTable|sqliteTable)\s*\(\s*['"`](\w+)['"`]\s*,\s*\{([^}]+)\}/g
  while ((match = drizzleRegex.exec(content)) !== null) {
    const varName = match[1]
    const tableName = match[2]
    const body = match[3]
    const columns = new Map<string, ColumnInfo>()
    let tenantKey: string | null = null

    const colRegex = /(\w+)\s*:\s*(\w+)\s*\(/g
    let colMatch: RegExpExecArray | null
    while ((colMatch = colRegex.exec(body)) !== null) {
      const colName = colMatch[1]
      const colType = colMatch[2]
      columns.set(colName, { name: colName, type: colType, optional: false })

      if (
        colName.toLowerCase() === 'tenantid' ||
        colName.toLowerCase() === 'organizationid' ||
        colName.toLowerCase() === 'orgid'
      ) {
        tenantKey = colName
      }
    }

    models.push({
      name: varName,
      file: filePath,
      tables: [tableName],
      columns,
      tenantKey,
      source: 'parser',
    })
  }

  return models
}
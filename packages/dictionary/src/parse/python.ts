import * as fs from 'fs'
import type { SymbolInfo, ImportInfo, ExportInfo, ParsedFileResult } from './index'
import { RouteInfo, HttpMethod } from '../extract/routes'
import { ModelInfo, ColumnInfo } from '../extract/models'

export interface ParsedPythonResult extends ParsedFileResult {
  routes: RouteInfo[]
  models: ModelInfo[]
  calls: Array<{ caller: string; callee: string; line: number }>
}

export async function parsePythonFile(filePath: string): Promise<ParsedPythonResult | null> {
  if (!fs.existsSync(filePath)) return null
  const content = fs.readFileSync(filePath, 'utf-8')
  const lines = content.split('\n')

  const symbols: SymbolInfo[] = []
  const imports: ImportInfo[] = []
  const exports: ExportInfo[] = []
  const routes: RouteInfo[] = []
  const models: ModelInfo[] = []
  const calls: Array<{ caller: string; callee: string; line: number }> = []

  let currentClass: string | null = null
  let currentClassIndent = -1
  let currentFunction: string | null = null
  let currentFunctionIndent = -1

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]
    const indentMatch = rawLine.match(/^(\s*)/)
    const indent = indentMatch ? indentMatch[1].length : 0
    const line = rawLine.trim()
    const lineNum = i + 1

    if (!line || line.startsWith('#')) continue

    if (currentClass !== null && indent <= currentClassIndent && !line.startsWith('@')) {
      currentClass = null
      currentClassIndent = -1
    }
    if (currentFunction !== null && indent <= currentFunctionIndent && !line.startsWith('@')) {
      currentFunction = null
      currentFunctionIndent = -1
    }

    // 1. Imports
    // e.g. import os, sys
    const simpleImportMatch = line.match(/^import\s+([A-Za-z0-9_.,\s]+)/)
    if (simpleImportMatch) {
      const parts = simpleImportMatch[1].split(',').map((p) => p.trim())
      for (const p of parts) {
        const modName = p.split(/\s+as\s+/)[0]
        imports.push({
          source: modName,
          importedNames: [p.split(/\s+as\s+/)[1] || modName],
          startLine: lineNum,
          endLine: lineNum,
        })
      }
      continue
    }

    // e.g. from flask import Flask, request
    const fromImportMatch = line.match(/^from\s+([A-Za-z0-9_.]+)\s+import\s+([A-Za-z0-9_.,*\s]+)/)
    if (fromImportMatch) {
      const source = fromImportMatch[1]
      const names = fromImportMatch[2].split(',').map((n) => n.trim().split(/\s+as\s+/)[0])
      imports.push({
        source,
        importedNames: names,
        startLine: lineNum,
        endLine: lineNum,
      })
      continue
    }

    // 2. Route decorators (FastAPI, Flask, Django Ninja)
    // @app.get("/items") or @router.post('/login') or @app.route('/api', methods=['POST'])
    const routeDecoratorMatch = line.match(/@(?:app|router|blueprint)\.(get|post|put|delete|patch|route)\s*\(\s*['"`]([^'"`]+)['"`]/i)
    if (routeDecoratorMatch) {
      let method: HttpMethod = 'GET'
      const verb = routeDecoratorMatch[1].toUpperCase()
      if (verb === 'ROUTE') {
        const methodMatch = line.match(/methods\s*=\s*\[\s*['"`]([A-Z]+)['"`]/)
        if (methodMatch) method = methodMatch[1] as HttpMethod
      } else if (['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'].includes(verb)) {
        method = verb as HttpMethod
      }

      const routePath = routeDecoratorMatch[2]
      // The function immediately following this decorator
      let handlerName = 'handler'
      for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
        const nextDef = lines[j].trim().match(/^(?:async\s+)?def\s+([A-Za-z0-9_]+)/)
        if (nextDef) {
          handlerName = nextDef[1]
          break
        }
      }

      routes.push({
        method,
        path: routePath,
        file: filePath,
        handler: handlerName,
        auth: line.includes('Depends') || line.includes('auth') || line.includes('login_required') ? 'session' : 'public',
        line: lineNum,
      })
    }

    // 3. Class declarations
    // class User(BaseModel):
    const classMatch = line.match(/^class\s+([A-Za-z0-9_]+)(?:\(([^)]*)\))?:/)
    if (classMatch) {
      const className = classMatch[1]
      const baseClasses = classMatch[2] || ''
      currentClass = className
      currentClassIndent = indent
      currentFunction = null
      currentFunctionIndent = -1

      symbols.push({
        kind: 'class',
        name: className,
        signature: `class ${className}(${baseClasses})`,
        startLine: lineNum,
        endLine: lineNum,
        startColumn: 1,
        endColumn: line.length,
        filePath,
      })

      exports.push({
        exportedName: className,
        localName: className,
        startLine: lineNum,
        endLine: lineNum,
      })

      // Check if this class is an ORM Model
      if (/BaseModel|Model|Base|db\.Model|Entity/i.test(baseClasses)) {
        const columns = new Map<string, ColumnInfo>()
        let tenantKey: string | null = null

        // Scan subsequent indented lines for fields
        for (let j = i + 1; j < lines.length; j++) {
          const fieldLine = lines[j]
          if (fieldLine.trim() && !fieldLine.startsWith(' ') && !fieldLine.startsWith('\t')) break
          const colMatch = fieldLine.trim().match(/^([A-Za-z0-9_]+)\s*:\s*([A-Za-z0-9_[\]]+)/)
          if (colMatch) {
            const colName = colMatch[1]
            const colType = colMatch[2]
            columns.set(colName, { name: colName, type: colType, optional: colType.includes('Optional') })
            if (/tenant|organization|org_id/i.test(colName)) tenantKey = colName
          }
        }

        models.push({
          name: className,
          file: filePath,
          tables: [className.toLowerCase()],
          columns,
          tenantKey,
          source: 'parser',
        })
      }
      continue
    }

    // 4. Function & Method definitions
    // def my_func(...) or async def my_func(...):
    const defMatch = line.match(/^(?:async\s+)?def\s+([A-Za-z0-9_]+)\s*\((.*)\)(?:\s*->\s*([A-Za-z0-9_[\]]+))?:/)
    if (defMatch) {
      const funcName = defMatch[1]
      const params = defMatch[2].trim()
      const returnType = defMatch[3] ? `: ${defMatch[3]}` : ''
      const isMethod = indent > currentClassIndent && currentClass !== null

      const signature = `def ${funcName}(${params})${returnType}`
      const fullName = isMethod ? `${currentClass}.${funcName}` : funcName

      currentFunction = fullName
      currentFunctionIndent = indent

      symbols.push({
        kind: isMethod ? 'method' : 'function',
        name: fullName,
        signature,
        startLine: lineNum,
        endLine: lineNum,
        startColumn: indent + 1,
        endColumn: line.length,
        filePath,
      })

      if (!isMethod && !funcName.startsWith('_')) {
        exports.push({
          exportedName: funcName,
          localName: funcName,
          startLine: lineNum,
          endLine: lineNum,
        })
      }
      continue
    }

    // 5. Calls
    if (currentFunction) {
      const callMatches = line.matchAll(/([A-Za-z0-9_.]+)\s*\(/g)
      for (const callMatch of callMatches) {
        if (!['if', 'for', 'while', 'def', 'class', 'return', 'print', 'elif', 'with', 'except'].includes(callMatch[1])) {
          calls.push({
            caller: currentFunction,
            callee: callMatch[1],
            line: lineNum,
          })
        }
      }
    }
  }

  return {
    symbols,
    imports,
    exports,
    routes,
    models,
    calls,
  }
}

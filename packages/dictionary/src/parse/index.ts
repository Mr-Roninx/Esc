import * as fs from 'fs'
import ts from 'typescript'

export type SymbolKind =
  | 'function'
  | 'variable'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'method'
  | 'import'
  | 'export'

export interface SymbolInfo {
  kind: SymbolKind
  name: string
  signature: string
  startLine: number
  endLine: number
  startColumn: number
  endColumn: number
  filePath: string
}

export interface ImportInfo {
  source: string
  importedNames: string[]
  startLine: number
  endLine: number
}

export interface ExportInfo {
  exportedName: string
  localName: string
  startLine: number
  endLine: number
}

export interface CallInfo {
  caller: string
  callee: string
  line: number
}

export interface ParsedFileResult {
  symbols: SymbolInfo[]
  imports: ImportInfo[]
  exports: ExportInfo[]
  calls?: CallInfo[]
}

export * from './python'

export async function parseTypescriptFile(filePath: string): Promise<ParsedFileResult | null> {
  try {
    if (!fs.existsSync(filePath)) return null
    const content = fs.readFileSync(filePath, 'utf-8')

    const scriptKind = filePath.endsWith('.tsx')
      ? ts.ScriptKind.TSX
      : filePath.endsWith('.jsx')
        ? ts.ScriptKind.JSX
        : filePath.endsWith('.js') || filePath.endsWith('.mjs') || filePath.endsWith('.cjs')
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS

    const sourceFile = ts.createSourceFile(
      filePath,
      content,
      ts.ScriptTarget.Latest,
      true,
      scriptKind
    )

    const symbols: SymbolInfo[] = []
    const imports: ImportInfo[] = []
    const exports: ExportInfo[] = []
    const calls: CallInfo[] = []
    let currentScope: string | null = null

    function getLineCol(pos: number) {
      const { line, character } = sourceFile.getLineAndCharacterOfPosition(pos)
      return { line: line + 1, column: character + 1 }
    }

    function visit(node: ts.Node) {
      // Import declarations (skip erased type-only imports to prevent false circular dependencies)
      if (ts.isImportDeclaration(node)) {
        const clause = node.importClause
        const namedElems =
          clause?.namedBindings && ts.isNamedImports(clause.namedBindings)
            ? clause.namedBindings.elements
            : null
        const allNamedTypeOnly =
          Boolean(namedElems && namedElems.length > 0 && namedElems.every((e) => e.isTypeOnly)) &&
          !clause?.name
        if (clause?.isTypeOnly || allNamedTypeOnly) {
          return
        }

        const source = node.moduleSpecifier.getText(sourceFile).replace(/['"]/g, '')
        const importedNames: string[] = []

        if (clause) {
          if (clause.name) {
            importedNames.push(clause.name.text)
          }
          if (clause.namedBindings) {
            if (ts.isNamedImports(clause.namedBindings)) {
              for (const elem of clause.namedBindings.elements) {
                if (!elem.isTypeOnly) importedNames.push(elem.name.text)
              }
            } else if (ts.isNamespaceImport(clause.namedBindings)) {
              importedNames.push(clause.namedBindings.name.text)
            }
          }
        }

        const start = getLineCol(node.getStart(sourceFile))
        const end = getLineCol(node.getEnd())
        imports.push({
          source,
          importedNames,
          startLine: start.line,
          endLine: end.line,
        })
      }

      // Export declarations
      if (ts.isExportDeclaration(node)) {
        // Handle re-exports as module dependencies (e.g. export * from './foo' or export { bar } from './foo')
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          const source = node.moduleSpecifier.text
          const importedNames: string[] = []
          if (node.exportClause && ts.isNamedExports(node.exportClause)) {
            for (const elem of node.exportClause.elements) {
              importedNames.push(elem.name.text)
            }
          } else {
            importedNames.push('*')
          }
          const start = getLineCol(node.getStart(sourceFile))
          const end = getLineCol(node.getEnd())
          imports.push({
            source,
            importedNames,
            startLine: start.line,
            endLine: end.line,
          })
        }

        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          for (const elem of node.exportClause.elements) {
            const start = getLineCol(elem.getStart(sourceFile))
            const end = getLineCol(elem.getEnd())
            exports.push({
              exportedName: elem.name.text,
              localName: elem.propertyName ? elem.propertyName.text : elem.name.text,
              startLine: start.line,
              endLine: end.line,
            })
          }
        }
      }

      // Function declaration
      if (ts.isFunctionDeclaration(node) && node.name) {
        const start = getLineCol(node.getStart(sourceFile))
        const end = getLineCol(node.getEnd())
        const params = node.parameters.map((p) => p.getText(sourceFile)).join(', ')
        const returnType = node.type ? `: ${node.type.getText(sourceFile)}` : ''
        const signature = `function ${node.name.text}(${params})${returnType}`

        const isExported = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
        if (isExported) {
          exports.push({
            exportedName: node.name.text,
            localName: node.name.text,
            startLine: start.line,
            endLine: end.line,
          })
        }

        symbols.push({
          kind: 'function',
          name: node.name.text,
          signature,
          startLine: start.line,
          endLine: end.line,
          startColumn: start.column,
          endColumn: end.column,
          filePath,
        })

        const prevScope = currentScope
        currentScope = node.name.text
        ts.forEachChild(node, visit)
        currentScope = prevScope
        return
      }

      // Method declaration in class or interface
      if (
        ts.isMethodDeclaration(node) &&
        node.name &&
        ts.isIdentifier(node.name) &&
        node.parent &&
        (ts.isClassDeclaration(node.parent) ||
          ts.isClassExpression(node.parent) ||
          ts.isInterfaceDeclaration(node.parent))
      ) {
        const start = getLineCol(node.getStart(sourceFile))
        const end = getLineCol(node.getEnd())
        const params = node.parameters.map((p) => p.getText(sourceFile)).join(', ')
        const returnType = node.type ? `: ${node.type.getText(sourceFile)}` : ''
        const signature = `${node.name.text}(${params})${returnType}`

        symbols.push({
          kind: 'method',
          name: node.name.text,
          signature,
          startLine: start.line,
          endLine: end.line,
          startColumn: start.column,
          endColumn: end.column,
          filePath,
        })

        const prevScope = currentScope
        currentScope = node.name.text
        ts.forEachChild(node, visit)
        currentScope = prevScope
        return
      }

      // Call expressions & dynamic imports
      if (ts.isCallExpression(node)) {
        if (
          node.expression.kind === ts.SyntaxKind.ImportKeyword &&
          node.arguments.length > 0 &&
          ts.isStringLiteralLike(node.arguments[0])
        ) {
          const start = getLineCol(node.getStart(sourceFile))
          const end = getLineCol(node.getEnd())
          imports.push({
            source: node.arguments[0].text,
            importedNames: ['*'],
            startLine: start.line,
            endLine: end.line,
          })
        }

        let calleeName = ''
        if (ts.isIdentifier(node.expression)) {
          calleeName = node.expression.text
        } else if (ts.isPropertyAccessExpression(node.expression)) {
          calleeName = `${node.expression.expression.getText(sourceFile)}.${node.expression.name.text}`
        }
        if (calleeName && currentScope) {
          calls.push({
            caller: currentScope,
            callee: calleeName,
            line: getLineCol(node.getStart(sourceFile)).line,
          })
        }
      }

      // Export assignment (export default ...)
      if (ts.isExportAssignment(node)) {
        const start = getLineCol(node.getStart(sourceFile))
        const end = getLineCol(node.getEnd())
        const localName = ts.isIdentifier(node.expression) ? node.expression.text : 'default'
        exports.push({
          exportedName: 'default',
          localName,
          startLine: start.line,
          endLine: end.line,
        })
      }

      // Class declaration
      if (ts.isClassDeclaration(node) && node.name) {
        const start = getLineCol(node.getStart(sourceFile))
        const end = getLineCol(node.getEnd())
        const signature = `class ${node.name.text}`
        if (node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
          exports.push({
            exportedName: node.name.text,
            localName: node.name.text,
            startLine: start.line,
            endLine: end.line,
          })
        }

        symbols.push({
          kind: 'class',
          name: node.name.text,
          signature,
          startLine: start.line,
          endLine: end.line,
          startColumn: start.column,
          endColumn: end.column,
          filePath,
        })
      }

      // Interface declaration
      if (ts.isInterfaceDeclaration(node)) {
        const start = getLineCol(node.getStart(sourceFile))
        const end = getLineCol(node.getEnd())
        const signature = `interface ${node.name.text}`
        if (node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
          exports.push({
            exportedName: node.name.text,
            localName: node.name.text,
            startLine: start.line,
            endLine: end.line,
          })
        }

        symbols.push({
          kind: 'interface',
          name: node.name.text,
          signature,
          startLine: start.line,
          endLine: end.line,
          startColumn: start.column,
          endColumn: end.column,
          filePath,
        })
      }

      // Type alias declaration
      if (ts.isTypeAliasDeclaration(node)) {
        const start = getLineCol(node.getStart(sourceFile))
        const end = getLineCol(node.getEnd())
        const signature = `type ${node.name.text} = ${node.type.getText(sourceFile).substring(0, 60)}`
        if (node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
          exports.push({
            exportedName: node.name.text,
            localName: node.name.text,
            startLine: start.line,
            endLine: end.line,
          })
        }

        symbols.push({
          kind: 'type',
          name: node.name.text,
          signature,
          startLine: start.line,
          endLine: end.line,
          startColumn: start.column,
          endColumn: end.column,
          filePath,
        })
      }

      // Enum declaration
      if (ts.isEnumDeclaration(node)) {
        const start = getLineCol(node.getStart(sourceFile))
        const end = getLineCol(node.getEnd())
        if (node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
          exports.push({
            exportedName: node.name.text,
            localName: node.name.text,
            startLine: start.line,
            endLine: end.line,
          })
        }
        symbols.push({
          kind: 'enum',
          name: node.name.text,
          signature: `enum ${node.name.text}`,
          startLine: start.line,
          endLine: end.line,
          startColumn: start.column,
          endColumn: end.column,
          filePath,
        })
      }

      // Variable declaration (const foo = () => ...)
      if (ts.isVariableStatement(node)) {
        const isExported = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            const name = decl.name.text
            const start = getLineCol(decl.getStart(sourceFile))
            const end = getLineCol(decl.getEnd())
            let kind: SymbolKind = 'variable'
            let signature = `const ${name}`

            if (isExported) {
              exports.push({
                exportedName: name,
                localName: name,
                startLine: start.line,
                endLine: end.line,
              })
            }

            const isFuncInit =
              decl.initializer &&
              (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
            if (isFuncInit && decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) {
              kind = 'function'
              const params = decl.initializer.parameters.map((p) => p.getText(sourceFile)).join(', ')
              const returnType = decl.initializer.type ? `: ${decl.initializer.type.getText(sourceFile)}` : ''
              signature = `const ${name} = (${params})${returnType} => ...`
            } else if (decl.type) {
              signature = `const ${name}: ${decl.type.getText(sourceFile)}`
            }

            symbols.push({
              kind,
              name,
              signature,
              startLine: start.line,
              endLine: end.line,
              startColumn: start.column,
              endColumn: end.column,
              filePath,
            })

            if (isFuncInit && decl.initializer) {
              const prevScope = currentScope
              currentScope = name
              ts.forEachChild(decl.initializer, visit)
              currentScope = prevScope
            }
          }
        }
        return
      }

      ts.forEachChild(node, visit)
    }

    visit(sourceFile)
    return { symbols, imports, exports, calls }
  } catch (err) {
    console.error(`Parse error for ${filePath}:`, err)
    return null
  }
}
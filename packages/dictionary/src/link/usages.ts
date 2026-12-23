import ts from 'typescript'

/** One place where code uses a name declared at the top of this file or imported from another. */
export interface Usage {
  /** The top-level function, method, class or constant the use is in. Null for loose top-level code. */
  by: string | null
  /** The import it came from, or null when it is declared in this file. */
  from: string | null
  /** The name in the file that declares it. */
  name: string
  /** For a method: the class it belongs to. '?' when the class could not be told from the code. */
  owner?: string
  call: boolean
  line: number
}

export interface ReExport {
  /** The exported name, or '*' for everything in the module. */
  name: string
  from: string | null
  imported: string
}

export interface FileUsages {
  usages: Usage[]
  reExports: ReExport[]
  /** Every module this file names, including type-only imports. */
  modules: string[]
  methods: Record<string, string[]>
}

/** Where a name visible in some scope comes from. A plain local variable has neither. */
interface Binding {
  module?: string
  imported?: string
  topLevel?: boolean
  /** The class of the value, when the code says so. */
  type?: string
}
type Scope = Map<string, Binding>

export const USAGE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/

const scriptKinds = (): Record<string, ts.ScriptKind> => ({
  tsx: ts.ScriptKind.TSX,
  jsx: ts.ScriptKind.JSX,
  js: ts.ScriptKind.JS,
  mjs: ts.ScriptKind.JS,
  cjs: ts.ScriptKind.JS,
})

/** Methods of built-in values. `items.map()` says nothing about a project class with a `map` method. */
const BUILT_IN_METHODS = new Set(
  [Array, Map, Set, String, Promise, Object, Function, Number, RegExp, Date, Buffer, Error]
    .flatMap((type) => [
      ...Object.getOwnPropertyNames(type.prototype),
      ...Object.getOwnPropertyNames(Object.getPrototypeOf(type.prototype) ?? {}),
    ])
    .concat(['close', 'write', 'end', 'on', 'once', 'emit', 'send', 'json', 'text', 'run', 'all', 'log', 'error'])
)

/** Reads which names a TypeScript or JavaScript file uses, following scopes so a local variable never counts. */
export function readUsages(filePath: string, content: string): FileUsages {
  const extension = filePath.split('.').pop() ?? ''
  const source = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    scriptKinds()[extension] ?? ts.ScriptKind.TS
  )
  const usages = new Map<string, Usage>()
  const reExports: ReExport[] = []
  const modules = new Set<string>()
  const methods: Record<string, string[]> = {}
  const scopes = new Map<ts.Node, Scope>()
  const top: Scope = new Map()
  scopes.set(source, top)

  const moduleOf = (node: ts.Expression | undefined): string | undefined =>
    node && ts.isStringLiteralLike(node) ? node.text : undefined

  /** `await import('x')` or `require('x')` */
  const loadedModule = (node: ts.Expression | undefined): string | undefined => {
    let value = node
    while (value && (ts.isAwaitExpression(value) || ts.isParenthesizedExpression(value) || ts.isAsExpression(value))) {
      value = value.expression
    }
    if (!value || !ts.isCallExpression(value)) return undefined
    const loads =
      value.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(value.expression) && value.expression.text === 'require')
    return loads ? moduleOf(value.arguments[0]) : undefined
  }

  const typeName = (type: ts.TypeNode | undefined, value?: ts.Expression): string | undefined => {
    if (type && ts.isUnionTypeNode(type)) {
      const named = type.types.filter((t) => ts.isTypeReferenceNode(t))
      if (named.length === 1) return typeName(named[0])
    }
    if (type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) return type.typeName.text
    let made = value
    if (made && ts.isBinaryExpression(made) && made.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      made = made.right
    }
    return made && ts.isNewExpression(made) && ts.isIdentifier(made.expression) ? made.expression.text : undefined
  }

  const declare = (scope: Scope, name: ts.BindingName, binding: Binding, module?: string) => {
    if (ts.isIdentifier(name)) {
      scope.set(name.text, module ? { module, imported: '*' } : binding)
      return
    }
    for (const element of name.elements) {
      if (!ts.isBindingElement(element)) continue
      if (module && ts.isIdentifier(element.name)) {
        const property = element.propertyName ?? element.name
        scope.set(element.name.text, { module, imported: ts.isIdentifier(property) ? property.text : element.name.text })
      } else {
        declare(scope, element.name, binding.topLevel ? { topLevel: true } : {})
      }
    }
  }

  const declareVariables = (scope: Scope, list: ts.VariableDeclarationList, topLevel: boolean) => {
    for (const item of list.declarations) {
      declare(scope, item.name, { topLevel, type: typeName(item.type, item.initializer) }, loadedModule(item.initializer))
    }
  }

  const declareStatements = (scope: Scope, statements: readonly ts.Statement[], topLevel: boolean) => {
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) {
        declareVariables(scope, statement.declarationList, topLevel)
      } else if (
        (ts.isFunctionDeclaration(statement) ||
          ts.isClassDeclaration(statement) ||
          ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement) ||
          ts.isEnumDeclaration(statement)) &&
        statement.name
      ) {
        scope.set(statement.name.text, { topLevel })
      }
    }
  }

  const readImport = (node: ts.ImportDeclaration) => {
    const module = moduleOf(node.moduleSpecifier)
    if (!module) return
    modules.add(module)
    const clause = node.importClause
    if (clause?.name) top.set(clause.name.text, { module, imported: 'default' })
    const named = clause?.namedBindings
    if (named && ts.isNamespaceImport(named)) top.set(named.name.text, { module, imported: '*' })
    if (named && ts.isNamedImports(named)) {
      for (const element of named.elements) {
        top.set(element.name.text, { module, imported: (element.propertyName ?? element.name).text })
      }
    }
  }

  const readExports = () => {
    for (const statement of source.statements) {
      if (ts.isExportDeclaration(statement)) {
        const module = moduleOf(statement.moduleSpecifier)
        if (module) modules.add(module)
        if (!statement.exportClause) {
          if (module) reExports.push({ name: '*', from: module, imported: '*' })
        } else if (ts.isNamedExports(statement.exportClause)) {
          for (const element of statement.exportClause.elements) {
            const local = (element.propertyName ?? element.name).text
            const binding = module ? { module, imported: local } : top.get(local)
            if (binding?.module || local !== element.name.text) {
              reExports.push({ name: element.name.text, from: binding?.module ?? null, imported: binding?.imported ?? local })
            }
          }
        }
      } else if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) {
        const local = statement.expression.text
        const binding = top.get(local)
        reExports.push({ name: 'default', from: binding?.module ?? null, imported: binding?.imported ?? local })
      } else if (
        (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
        statement.name &&
        statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)
      ) {
        reExports.push({ name: 'default', from: null, imported: statement.name.text })
      }
    }
  }

  /** The names a node declares for the code inside it. */
  const scopeOf = (node: ts.Node): Scope | undefined => {
    const known = scopes.get(node)
    if (known) return known
    const scope: Scope = new Map()
    if (ts.isFunctionLike(node)) {
      for (const parameter of node.parameters) {
        declare(scope, parameter.name, { type: typeName(parameter.type, parameter.initializer) })
      }
      for (const parameter of node.typeParameters ?? []) scope.set(parameter.name.text, {})
      if (ts.isFunctionExpression(node) && node.name) scope.set(node.name.text, {})
    } else if (ts.isClassLike(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      for (const parameter of node.typeParameters ?? []) scope.set(parameter.name.text, {})
    } else if (ts.isBlock(node) || ts.isModuleBlock(node)) {
      declareStatements(scope, node.statements, false)
    } else if (ts.isCaseBlock(node)) {
      for (const clause of node.clauses) declareStatements(scope, clause.statements, false)
    } else if (ts.isCatchClause(node) && node.variableDeclaration) {
      declare(scope, node.variableDeclaration.name, {})
    } else if (
      (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
      node.initializer &&
      ts.isVariableDeclarationList(node.initializer)
    ) {
      declareVariables(scope, node.initializer, false)
    } else {
      return undefined
    }
    scopes.set(node, scope)
    return scope
  }

  const lookUp = (name: string, at: ts.Node): Binding | undefined => {
    for (let node: ts.Node | undefined = at; node; node = node.parent) {
      const binding = scopeOf(node)?.get(name)
      if (binding) return binding
    }
    return undefined
  }

  const enclosingClass = (at: ts.Node): ts.ClassLikeDeclaration | undefined => {
    for (let node: ts.Node | undefined = at; node; node = node.parent) if (ts.isClassLike(node)) return node
    return undefined
  }

  const fieldType = (owner: ts.ClassLikeDeclaration, field: string): string | undefined => {
    for (const member of owner.members) {
      if (ts.isPropertyDeclaration(member) && ts.isIdentifier(member.name) && member.name.text === field) {
        return typeName(member.type, member.initializer)
      }
      if (ts.isConstructorDeclaration(member)) {
        for (const parameter of member.parameters) {
          if (parameter.modifiers?.length && ts.isIdentifier(parameter.name) && parameter.name.text === field) {
            return typeName(parameter.type, parameter.initializer)
          }
        }
      }
    }
    return undefined
  }

  const add = (at: ts.Node, by: string | null, target: Omit<Usage, 'by' | 'call' | 'line'>, call: boolean) => {
    if (target.from === null && target.name === by) return // Recursion
    const key = [by, target.from, target.owner, target.name].join('\0')
    const known = usages.get(key)
    if (known) {
      known.call ||= call
    } else {
      const line = source.getLineAndCharacterOfPosition(at.getStart(source)).line + 1
      usages.set(key, { by, ...target, call, line })
    }
  }

  const useMethod = (node: ts.PropertyAccessExpression, by: string | null) => {
    const name = node.name.text
    const receiver = node.expression
    let owner: string | undefined
    if (receiver.kind === ts.SyntaxKind.ThisKeyword) {
      const inside = enclosingClass(node)?.name?.text
      if (inside) add(node, by, { from: null, name, owner: inside }, true)
      return
    }
    if (ts.isIdentifier(receiver)) {
      const binding = lookUp(receiver.text, receiver)
      if (!binding) return // A built-in, such as JSON
      if (binding.imported === '*') return // Handled as a use of the module's own name
      // `Thing.create()` on the class itself, or a value whose class is written down
      owner = binding.type ?? (binding.module || binding.topLevel ? receiver.text : undefined)
    } else if (ts.isPropertyAccessExpression(receiver) && receiver.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const inside = enclosingClass(node)
      owner = inside && fieldType(inside, receiver.name.text)
    } else {
      owner = typeName(undefined, ts.isParenthesizedExpression(receiver) ? receiver.expression : receiver)
    }
    const type = owner ? lookUp(owner, node) : undefined
    if (owner && type && (type.module || type.topLevel)) {
      add(node, by, { from: type.module ?? null, name, owner: type.imported ?? owner }, true)
    } else if (!BUILT_IN_METHODS.has(name)) {
      add(node, by, { from: null, name, owner: '?' }, true)
    }
  }

  /** True for an identifier that names something here instead of referring to it. */
  const isOnlyAName = (node: ts.Identifier): boolean => {
    const parent = node.parent
    if (ts.isPropertyAccessExpression(parent)) return parent.name === node
    if (ts.isQualifiedName(parent)) return parent.right === node
    if (ts.isShorthandPropertyAssignment(parent)) return false
    if (ts.isBindingElement(parent)) return parent.initializer !== node
    if (ts.isJsxAttribute(parent) || ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return true
    if (ts.isExportSpecifier(parent) || ts.isImportSpecifier(parent) || ts.isMetaProperty(parent)) return true
    return (parent as ts.NamedDeclaration).name === node
  }

  const visit = (node: ts.Node, by: string | null): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return
    if (ts.isCallExpression(node)) {
      const module = loadedModule(node)
      if (module) modules.add(module)
      if (ts.isPropertyAccessExpression(node.expression)) useMethod(node.expression, by)
    }
    if (ts.isIdentifier(node) && !isOnlyAName(node)) {
      const binding = lookUp(node.text, node)
      const parent = node.parent
      const called = (ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === node
      if (binding?.imported === '*') {
        const member =
          ts.isPropertyAccessExpression(parent) && parent.expression === node
            ? parent.name.text
            : ts.isQualifiedName(parent) && parent.left === node
              ? parent.right.text
              : undefined
        if (member) {
          const memberCalled = ts.isCallExpression(parent.parent) && parent.parent.expression === parent
          add(node, by, { from: binding.module!, name: member }, memberCalled)
        }
      } else if (binding?.module) {
        add(node, by, { from: binding.module, name: binding.imported! }, called)
      } else if (binding?.topLevel) {
        add(node, by, { from: null, name: node.text }, called)
      }
    }
    ts.forEachChild(node, (child) => visit(child, by))
  }

  for (const statement of source.statements) if (ts.isImportDeclaration(statement)) readImport(statement)
  declareStatements(top, source.statements, true)
  readExports()

  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const item of statement.declarationList.declarations) {
        visit(item, ts.isIdentifier(item.name) ? item.name.text : null)
      }
    } else if (ts.isClassDeclaration(statement) && statement.name) {
      const owner = statement.name.text
      methods[owner] = []
      for (const child of [...(statement.modifiers ?? []), ...(statement.heritageClauses ?? [])]) visit(child, owner)
      for (const member of statement.members) {
        const method = ts.isMethodDeclaration(member) && ts.isIdentifier(member.name) ? member.name.text : undefined
        if (method) methods[owner].push(method)
        visit(member, method ?? owner)
      }
    } else {
      const name = (statement as ts.DeclarationStatement).name
      visit(statement, name && ts.isIdentifier(name) ? name.text : null)
    }
  }
  return { usages: [...usages.values()], reExports, modules: [...modules], methods }
}

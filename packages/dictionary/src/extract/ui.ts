import * as fs from 'fs'
import ts from 'typescript'

export interface UIElementInfo {
  id: string
  tag: string
  label: string
  file: string
  line: number
  parentComponent?: string
  eventHandlers: Array<{ event: string; handlerName?: string; apiCalls: string[] }>
  valuesBound: string[]
}

export interface UIComponentInfo {
  id: string
  name: string
  file: string
  line: number
  isPage: boolean
  routePath?: string
  elements: UIElementInfo[]
  stateValues: Array<{ name: string; initialValue: string; line: number }>
  outgoingApiCalls: string[]
}

export async function extractUIElements(filePath: string): Promise<UIComponentInfo[]> {
  if (!fs.existsSync(filePath)) return []
  if (!/\.(tsx|jsx)$/.test(filePath)) return []

  const content = fs.readFileSync(filePath, 'utf-8')
  const normPath = filePath.replace(/\\/g, '/')

  let isPage = false
  let pageRoutePath: string | undefined

  if (normPath.includes('/app/') && (normPath.endsWith('/page.tsx') || normPath.endsWith('/page.jsx'))) {
    isPage = true
    const match = normPath.match(/\/app\/(.+?)\/page\.[tj]sx$/)
    pageRoutePath = match ? '/' + match[1] : '/'
  } else if (normPath.includes('/pages/') && !normPath.includes('/api/')) {
    isPage = true
    const match = normPath.match(/\/pages\/(.+?)\.[tj]sx$/)
    pageRoutePath = match ? '/' + match[1].replace(/\/index$/, '') : '/'
  } else if (normPath.includes('/screens/')) {
    isPage = true
    const match = normPath.match(/\/screens\/(.+?)(?:\.(?:native|ios|android))?\.[tj]sx$/)
    pageRoutePath = match ? '/' + match[1].replace(/\/index$/, '') : '/'
  }

  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.JSX
  )

  const components: UIComponentInfo[] = []

  function getLine(pos: number): number {
    return sourceFile.getLineAndCharacterOfPosition(pos).line + 1
  }

  function findFetchCallsInNode(node: ts.Node): string[] {
    const urls: string[] = []
    function findFetch(n: ts.Node) {
      if (ts.isCallExpression(n)) {
        const text = n.expression.getText(sourceFile)
        if (
          text === 'fetch' ||
          text === 'apiFetch' ||
          text.endsWith('.get') ||
          text.endsWith('.post') ||
          text.endsWith('.put') ||
          text.endsWith('.delete') ||
          text.endsWith('.patch')
        ) {
          if (n.arguments.length > 0) {
            const firstArg = n.arguments[0]
            if (ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)) {
              urls.push(firstArg.text)
            } else {
              const raw = firstArg.getText(sourceFile).replace(/['"`]/g, '')
              if (raw.startsWith('/') || raw.startsWith('http')) {
                urls.push(raw)
              }
            }
          }
        }
      }
      ts.forEachChild(n, findFetch)
    }
    findFetch(node)
    return Array.from(new Set(urls))
  }

  function visit(node: ts.Node) {
    if (
      (ts.isFunctionDeclaration(node) && node.name) ||
      (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)))
    ) {
      const componentName = ts.isFunctionDeclaration(node)
        ? node.name!.text
        : (node as ts.VariableDeclaration).name.getText(sourceFile)

      const line = getLine(node.getStart(sourceFile))
      const elements: UIElementInfo[] = []
      const stateValues: Array<{ name: string; initialValue: string; line: number }> = []
      const outgoingApiCalls: string[] = []
      const handlerApiMap = new Map<string, string[]>()

      function collectLocalHandlers(n: ts.Node) {
        if (n !== node) {
          if (ts.isFunctionDeclaration(n) && n.name && n.body) {
            const calls = findFetchCallsInNode(n.body)
            if (calls.length > 0) handlerApiMap.set(n.name.text, calls)
          } else if (
            ts.isVariableDeclaration(n) &&
            ts.isIdentifier(n.name) &&
            n.initializer &&
            (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))
          ) {
            const calls = findFetchCallsInNode(n.initializer)
            if (calls.length > 0) handlerApiMap.set(n.name.text, calls)
          }
        }
        ts.forEachChild(n, collectLocalHandlers)
      }
      collectLocalHandlers(node)

      function walkComponentBody(n: ts.Node) {
        // Extract useState hooks
        if (ts.isVariableStatement(n)) {
          for (const decl of n.declarationList.declarations) {
            if (decl.initializer && ts.isCallExpression(decl.initializer)) {
              const callName = decl.initializer.expression.getText(sourceFile)
              if (callName === 'useState' || callName.endsWith('.useState')) {
                if (ts.isArrayBindingPattern(decl.name) && decl.name.elements.length > 0) {
                  const valName = decl.name.elements[0].getText(sourceFile)
                  const initVal = decl.initializer.arguments[0] ? decl.initializer.arguments[0].getText(sourceFile) : 'undefined'
                  stateValues.push({
                    name: valName,
                    initialValue: initVal,
                    line: getLine(decl.getStart(sourceFile)),
                  })
                }
              }
            }
          }
        }

        // Extract JSX Elements (buttons, cards, links, forms, inputs)
        if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
          const opening = ts.isJsxElement(n) ? n.openingElement : n
          const tagName = opening.tagName.getText(sourceFile)
          const elementLine = getLine(opening.getStart(sourceFile))

          const interestingTags = new Set([
            'button', 'Button', 'Card', 'card', 'form', 'input', 'a', 'Link',
            'Pressable', 'TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback',
            'TextInput', 'FlatList', 'Modal', 'Switch',
          ])
          if (interestingTags.has(tagName) || /^[A-Z]/.test(tagName)) {
            let label = ''
            const eventHandlers: UIElementInfo['eventHandlers'] = []
            const valuesBound: string[] = []

            // Extract text children as label
            if (ts.isJsxElement(n)) {
              for (const child of n.children) {
                if (ts.isJsxText(child)) {
                  const text = child.getText(sourceFile).trim()
                  if (text) label = text
                }
              }
            }

            // Extract attributes (props, onClick, title, etc.)
            for (const prop of opening.attributes.properties) {
              if (ts.isJsxAttribute(prop)) {
                const attrName = prop.name.getText(sourceFile)

                if (attrName === 'title' || attrName === 'label' || attrName === 'description' || attrName === 'accessibilityLabel') {
                  if (prop.initializer && ts.isStringLiteral(prop.initializer)) {
                    label = (label ? `${label} - ` : '') + prop.initializer.text
                  }
                }

                if (attrName.startsWith('on')) {
                  const handlerText = prop.initializer ? prop.initializer.getText(sourceFile) : ''
                  const inlineCalls = findFetchCallsInNode(prop)
                  const referencedCalls: string[] = []
                  if (prop.initializer && ts.isJsxExpression(prop.initializer) && prop.initializer.expression) {
                    const expr = prop.initializer.expression
                    if (ts.isIdentifier(expr)) {
                      referencedCalls.push(...(handlerApiMap.get(expr.text) ?? []))
                    } else {
                      // Walk arrow expressions like `() => void handleCheckout()`
                      const walkExpr = (en: ts.Node) => {
                        if (ts.isCallExpression(en) && ts.isIdentifier(en.expression)) {
                          referencedCalls.push(...(handlerApiMap.get(en.expression.text) ?? []))
                        }
                        ts.forEachChild(en, walkExpr)
                      }
                      walkExpr(expr)
                    }
                  }
                  const apiCalls = Array.from(new Set([...inlineCalls, ...referencedCalls]))
                  apiCalls.forEach((u) => outgoingApiCalls.push(u))

                  eventHandlers.push({
                    event: attrName,
                    handlerName: handlerText.substring(0, 40),
                    apiCalls,
                  })
                }

                if (attrName === 'value' || attrName === 'checked') {
                  if (prop.initializer) {
                    valuesBound.push(prop.initializer.getText(sourceFile).replace(/[{}]/g, ''))
                  }
                }
              }
            }

            elements.push({
              id: `${normPath}:${elementLine}:${tagName}`,
              tag: tagName,
              label: label || tagName,
              file: normPath,
              line: elementLine,
              parentComponent: componentName,
              eventHandlers,
              valuesBound,
            })
          }
        }

        // Direct fetch/apiFetch calls in component
        if (ts.isCallExpression(n)) {
          const callText = n.expression.getText(sourceFile)
          if (callText === 'fetch' || callText === 'apiFetch' || callText.endsWith('.get') || callText.endsWith('.post')) {
            if (n.arguments.length > 0) {
              const firstArg = n.arguments[0]
              const url =
                ts.isStringLiteral(firstArg) || ts.isNoSubstitutionTemplateLiteral(firstArg)
                  ? firstArg.text
                  : firstArg.getText(sourceFile).replace(/['"`]/g, '')
              if (url.startsWith('/') || url.startsWith('http')) {
                outgoingApiCalls.push(url)
              }
            }
          }
        }

        ts.forEachChild(n, walkComponentBody)
      }

      walkComponentBody(node)

      const isUiComponent = /^[A-Z]/.test(componentName) || elements.length > 0 || stateValues.length > 0
      if (isUiComponent) {
        components.push({
          id: `${normPath}:${componentName}`,
          name: componentName,
          file: normPath,
          line,
          isPage,
          routePath: pageRoutePath,
          elements,
          stateValues,
          outgoingApiCalls: Array.from(new Set(outgoingApiCalls)),
        })
        return
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return components
}

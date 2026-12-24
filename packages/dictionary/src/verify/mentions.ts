import ts from 'typescript'
import { USAGE_FILE } from '../link/usages'

/**
 * Every name a file uses, for telling whether a function is used where it is declared, as in
 * `onClick={handleSave}`. Declaring, exporting or labelling a name (`Menu.displayName = 'Menu'`)
 * is not using it, and neither is a function calling itself.
 */
export function namesUsedIn(file: string, content: string): Set<string> {
  const used = new Set<string>()
  if (!USAGE_FILE.test(file)) {
    const seen = new Set<string>()
    for (const [name] of content.matchAll(/[A-Za-z_]\w*/g)) (seen.has(name) ? used : seen).add(name)
    return used
  }

  const visit = (node: ts.Node, inside: readonly string[]): void => {
    if (ts.isExportSpecifier(node) || ts.isImportDeclaration(node)) return
    if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) return
    if (ts.isIdentifier(node)) {
      const { parent } = node
      const declares = (parent as ts.NamedDeclaration).name === node && !ts.isPropertyAccessExpression(parent) && !ts.isShorthandPropertyAssignment(parent)
      const isKey = ts.isPropertyAccessExpression(parent) && parent.name === node
      const isLabelled =
        ts.isPropertyAccessExpression(parent) &&
        ts.isBinaryExpression(parent.parent) &&
        parent.parent.left === parent &&
        parent.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
      if (!declares && !isKey && !isLabelled && !inside.includes(node.text)) used.add(node.text)
      return
    }
    const name = (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && node.name
    const within = name && ts.isIdentifier(name) ? [...inside, name.text] : inside
    ts.forEachChild(node, (child) => visit(child, within))
  }
  const kind = /x$/.test(file) ? ts.ScriptKind.TSX : /[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS
  visit(ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, kind), [])
  return used
}

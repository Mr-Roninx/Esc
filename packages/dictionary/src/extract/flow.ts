import * as fs from 'fs'
import ts from 'typescript'

export type FlowNodeType =
  | 'trigger'
  | 'guard'
  | 'decision'
  | 'action'
  | 'mutation'
  | 'outcome'

export interface FlowStep {
  id: string
  type: FlowNodeType
  label: string
  condition?: string
  trueBranchId?: string
  falseBranchId?: string
  nextStepId?: string
  file: string
  line: number
}

export interface ExtractedFlow {
  id: string
  name: string
  trigger: string
  file: string
  line: number
  steps: FlowStep[]
}

export async function extractLogicFlows(filePath: string): Promise<ExtractedFlow[]> {
  if (!fs.existsSync(filePath)) return []
  if (!/\.(ts|tsx|js|jsx)$/.test(filePath)) return []

  const content = fs.readFileSync(filePath, 'utf-8')
  const normPath = filePath.replace(/\\/g, '/')

  const scriptKind = filePath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : filePath.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.TS

  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    scriptKind
  )

  const flows: ExtractedFlow[] = []

  function getLine(pos: number): number {
    return sourceFile.getLineAndCharacterOfPosition(pos).line + 1
  }

  function analyzeFunctionBody(funcName: string, body: ts.Block, funcLine: number): ExtractedFlow | null {
    const steps: FlowStep[] = []
    let stepCount = 1

    const triggerId = `${funcName}-step-0`
    steps.push({
      id: triggerId,
      type: 'trigger',
      label: `Trigger: ${funcName}()`,
      file: normPath,
      line: funcLine,
    })

    let previousStepId = triggerId

    function walkStatement(stmt: ts.Statement): void {
      const line = getLine(stmt.getStart(sourceFile))

      if (ts.isBlock(stmt)) {
        walkStatements(stmt.statements)
        return
      }

      // 1. If statement (Guard or Decision)
      if (ts.isIfStatement(stmt)) {
        const condText = stmt.expression.getText(sourceFile)
        const isGuard =
          /!session|!auth|!user|role|unauthorized|forbidden|!token/i.test(condText)

        const decisionId = `${funcName}-step-${stepCount++}`
        const step: FlowStep = {
          id: decisionId,
          type: isGuard ? 'guard' : 'decision',
          label: isGuard ? `Guard: ${condText}` : `Check: ${condText}?`,
          condition: condText,
          file: normPath,
          line,
        }

        if (previousStepId) {
          const prev = steps.find((s) => s.id === previousStepId)
          if (prev && !prev.nextStepId) {
            prev.nextStepId = decisionId
          }
        }

        steps.push(step)

        // Then branch
        if (stmt.thenStatement) {
          if (ts.isBlock(stmt.thenStatement)) {
            const beforeCount = steps.length
            previousStepId = decisionId
            walkStatements(stmt.thenStatement.statements)
            if (steps.length > beforeCount) {
              step.trueBranchId = steps[beforeCount].id
            } else {
              const thenId = `${funcName}-step-${stepCount++}`
              const thenText = stmt.thenStatement.getText(sourceFile).replace(/[\r\n\s]+/g, ' ').substring(0, 60)
              steps.push({
                id: thenId,
                type: isGuard ? 'outcome' : 'action',
                label: `${isGuard ? 'Reject' : 'Branch True'}: ${thenText}`,
                file: normPath,
                line: getLine(stmt.thenStatement.getStart(sourceFile)),
              })
              step.trueBranchId = thenId
            }
          } else {
            const thenId = `${funcName}-step-${stepCount++}`
            const thenText = stmt.thenStatement.getText(sourceFile).replace(/[\r\n\s]+/g, ' ').substring(0, 60)
            const isReturnOrThrow =
              ts.isReturnStatement(stmt.thenStatement) ||
              ts.isThrowStatement(stmt.thenStatement) ||
              stmt.thenStatement.getText(sourceFile).includes('return')

            steps.push({
              id: thenId,
              type: isReturnOrThrow ? 'outcome' : 'action',
              label: `${isGuard ? 'Reject' : 'Branch True'}: ${thenText}`,
              file: normPath,
              line: getLine(stmt.thenStatement.getStart(sourceFile)),
            })
            step.trueBranchId = thenId
          }
        }

        // Else branch
        if (stmt.elseStatement) {
          if (ts.isBlock(stmt.elseStatement) || ts.isIfStatement(stmt.elseStatement)) {
            const beforeCount = steps.length
            previousStepId = decisionId
            walkStatement(stmt.elseStatement)
            if (steps.length > beforeCount) {
              step.falseBranchId = steps[beforeCount].id
            } else {
              const elseId = `${funcName}-step-${stepCount++}`
              const elseText = stmt.elseStatement.getText(sourceFile).replace(/[\r\n\s]+/g, ' ').substring(0, 60)
              steps.push({
                id: elseId,
                type: 'action',
                label: `Branch False: ${elseText}`,
                file: normPath,
                line: getLine(stmt.elseStatement.getStart(sourceFile)),
              })
              step.falseBranchId = elseId
            }
          } else {
            const elseId = `${funcName}-step-${stepCount++}`
            const elseText = stmt.elseStatement.getText(sourceFile).replace(/[\r\n\s]+/g, ' ').substring(0, 60)
            steps.push({
              id: elseId,
              type: 'action',
              label: `Branch False: ${elseText}`,
              file: normPath,
              line: getLine(stmt.elseStatement.getStart(sourceFile)),
            })
            step.falseBranchId = elseId
          }
        }

        previousStepId = decisionId
        return
      }

      // Try / Catch / Finally recursion
      if (ts.isTryStatement(stmt)) {
        walkStatements(stmt.tryBlock.statements)
        if (stmt.catchClause) {
          walkStatements(stmt.catchClause.block.statements)
        }
        if (stmt.finallyBlock) {
          walkStatements(stmt.finallyBlock.statements)
        }
        return
      }

      // Loop & Switch recursion
      if (ts.isForStatement(stmt) || ts.isForOfStatement(stmt) || ts.isForInStatement(stmt) || ts.isWhileStatement(stmt)) {
        walkStatement(stmt.statement)
        return
      }
      if (ts.isSwitchStatement(stmt)) {
        for (const clause of stmt.caseBlock.clauses) {
          walkStatements(clause.statements)
        }
        return
      }

      // 2. Return statements (Outcome)
      if (ts.isReturnStatement(stmt)) {
        const retText = stmt.expression ? stmt.expression.getText(sourceFile).replace(/[\r\n\s]+/g, ' ').substring(0, 60) : 'void'
        const outcomeId = `${funcName}-step-${stepCount++}`

        const outcomeStep: FlowStep = {
          id: outcomeId,
          type: 'outcome',
          label: `Return Outcome: ${retText}`,
          file: normPath,
          line,
        }

        if (previousStepId) {
          const prev = steps.find((s) => s.id === previousStepId)
          if (prev && !prev.nextStepId) {
            prev.nextStepId = outcomeId
          }
        }

        steps.push(outcomeStep)
        previousStepId = outcomeId
        return
      }

      // 3. Database mutations or state writes
      const text = stmt.getText(sourceFile)
      const isMutation = /db\.(prepare|run|exec|insert|update)|prisma\.\w+\.(create|update|delete)|set[A-Z]\w*\(/i.test(text)
      const isAction = /fetch\(|\.charge\(|\.send\(|\.dispatch\(|console\./i.test(text)

      if (isMutation || isAction) {
        const actionId = `${funcName}-step-${stepCount++}`
        const shortText = text.replace(/[\r\n\s]+/g, ' ').substring(0, 60)

        const step: FlowStep = {
          id: actionId,
          type: isMutation ? 'mutation' : 'action',
          label: isMutation ? `Data Mutation: ${shortText}` : `Action: ${shortText}`,
          file: normPath,
          line,
        }

        if (previousStepId) {
          const prev = steps.find((s) => s.id === previousStepId)
          if (prev && !prev.nextStepId) {
            prev.nextStepId = actionId
          }
        }

        steps.push(step)
        previousStepId = actionId
      }
    }

    function walkStatements(statements: ts.NodeArray<ts.Statement>) {
      for (const stmt of statements) {
        walkStatement(stmt)
      }
    }

    walkStatements(body.statements)

    if (steps.length > 1) {
      return {
        id: `flow-${normPath}:${funcName}`,
        name: funcName,
        trigger: funcName,
        file: normPath,
        line: funcLine,
        steps,
      }
    }

    return null
  }

  const seenFlowNames = new Set<string>()

  function recordFlow(flow: ExtractedFlow | null, className?: string): void {
    if (!flow) return
    if (seenFlowNames.has(flow.name) && className) {
      flow.name = `${className}.${flow.name}`
      flow.id = `flow-${normPath}:${flow.name}`
    }
    seenFlowNames.add(flow.name)
    flows.push(flow)
  }

  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      recordFlow(analyzeFunctionBody(node.name.text, node.body, getLine(node.getStart(sourceFile))))
    } else if (ts.isMethodDeclaration(node) && node.name && node.body) {
      const methodName = ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name)
        ? node.name.text
        : node.name.getText(sourceFile)
      const enclosingClass =
        ts.isClassLike(node.parent) && node.parent.name ? node.parent.name.text : undefined
      recordFlow(analyzeFunctionBody(methodName, node.body, getLine(node.getStart(sourceFile))), enclosingClass)
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
      ts.isBlock(node.initializer.body)
    ) {
      recordFlow(analyzeFunctionBody(node.name.text, node.initializer.body as ts.Block, getLine(node.getStart(sourceFile))))
    }

    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return flows
}

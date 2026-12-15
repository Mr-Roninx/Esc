import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  extractUIElements,
  extractLogicFlows,
  Graph,
  Pipeline,
  DB,
  JsonlStore,
  Verifier,
} from '@esc/dictionary'
import { computeBlastRadius } from '../packages/cli/src/commands/blast'

describe('Code Analysis & 3D Graph Mapping Verification', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-map-test-'))
  })

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore locked Windows handles
    }
  })

  it('extracts API calls from referenced JSX event handler functions (onClick={handleCheckout})', async () => {
    const compFile = path.join(tmpDir, 'PaymentCard.tsx')
    fs.writeFileSync(
      compFile,
      [
        'import React, { useState } from "react"',
        'export function PaymentCard() {',
        '  const [amount] = useState(49)',
        '  const handleCheckout = async () => {',
        '    await apiFetch("/api/billing/checkout", { method: "POST" })',
        '  }',
        '  return <button onClick={handleCheckout}>Pay Now {amount}</button>',
        '}',
      ].join('\n'),
      'utf-8'
    )

    const extracted = await extractUIElements(compFile)
    expect(extracted).toHaveLength(1)
    expect(extracted[0].outgoingApiCalls).toContain('/api/billing/checkout')
    const button = extracted[0].elements.find((el) => el.tag === 'button')
    expect(button).toBeDefined()
    expect(button?.eventHandlers[0].apiCalls).toContain('/api/billing/checkout')
  })

  it('avoids duplicate wrapper branch steps in extractLogicFlows block conditionals', async () => {
    const tsFile = path.join(tmpDir, 'checkout.ts')
    fs.writeFileSync(
      tsFile,
      [
        'export async function handleCheckout(amount: number) {',
        '  if (amount > 0) {',
        '    await fetch("/api/billing/checkout", { method: "POST" })',
        '  }',
        '}',
      ].join('\n'),
      'utf-8'
    )

    const flows = await extractLogicFlows(tsFile)
    expect(flows).toHaveLength(1)
    const labels = flows[0].steps.map((s) => s.label)
    expect(labels.filter((l) => l.includes('/api/billing/checkout'))).toHaveLength(1)
    expect(flows[0].steps[1].trueBranchId).toBe(flows[0].steps[2].id)
  })

  it('prioritizes component nodes and cross-layer triggers in Graph.traceEndToEnd', () => {
    const graph = new Graph()
    graph.addNode3D({
      id: 'app/page.tsx:20:Widget',
      layer: 'frontend',
      type: 'element',
      label: 'Widget',
      coordinates: { x: 10, y: 10, z: 0 },
      filePath: 'app/page.tsx',
      line: 20,
      metadata: {},
    })
    graph.addNode3D({
      id: 'components/Widget.tsx:Widget',
      layer: 'frontend',
      type: 'component',
      label: 'Widget',
      coordinates: { x: 20, y: 10, z: 0 },
      filePath: 'components/Widget.tsx',
      line: 1,
      metadata: {},
    })
    graph.addNode3D({
      id: 'components/Widget.tsx:5:button',
      layer: 'frontend',
      type: 'element',
      label: 'button: Submit',
      coordinates: { x: 30, y: 10, z: 0 },
      filePath: 'components/Widget.tsx',
      line: 5,
      metadata: {},
    })
    graph.addNode3D({
      id: 'route:POST:/api/widgets',
      layer: 'api',
      type: 'route',
      label: 'POST /api/widgets',
      coordinates: { x: 40, y: 40, z: 1 },
      filePath: 'app/api/widgets/route.ts',
      line: 1,
      metadata: {},
    })
    graph.addEdge3D({
      from: 'components/Widget.tsx:Widget',
      to: 'components/Widget.tsx:5:button',
      kind: 'renders',
    })
    graph.addEdge3D({
      from: 'components/Widget.tsx:5:button',
      to: 'route:POST:/api/widgets',
      kind: 'triggers',
    })

    const chain = graph.traceEndToEnd('Widget')
    expect(chain.length).toBeGreaterThanOrEqual(3)
    expect(chain[0].type).toBe('component')
    expect(chain.some((step) => step.layer === 'api' && step.label.includes('/api/widgets'))).toBe(true)
  })

  it('classifies UI, API, and DB planes accurately in computeBlastRadius without duplicates', async () => {
    fs.cpSync(path.resolve('fixtures/nextjs-saas'), tmpDir, { recursive: true })
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, '.esc', 'config.json'),
      JSON.stringify({ projectId: 'blast-plane-test', noLlm: true })
    )

    const pipeline = new Pipeline({ projectRoot: tmpDir, fullScan: true, noLlm: true })
    await pipeline.run()

    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      const store = new JsonlStore(tmpDir)
      const verifier = new Verifier(tmpDir, store)
      const verifyErrors = verifier.verify().filter((v) => v.severity === 'error')
      expect(verifyErrors).toHaveLength(0)

      const result = computeBlastRadius('PaymentCard', db, tmpDir)
      expect(result).not.toBeNull()
      expect(result!.rootNode.z).toBe(0)
      for (const apiItem of result!.impactedApi) {
        expect(apiItem.z).toBe(1)
      }
      for (const backendItem of result!.impactedBackend) {
        expect(backendItem.z).toBe(2)
        expect(backendItem.label).not.toContain('route:')
      }
    } finally {
      db.close()
    }
  })
})

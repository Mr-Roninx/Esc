import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { cmdInit } from '../packages/cli/src/commands/init'
import { cmdScan } from '../packages/cli/src/commands/scan'
import { cmdSync } from '../packages/cli/src/commands/sync'
import { createEscServer } from '../packages/cli/src/commands/serve'
import { DB, JsonlStore, Verifier, ViewRenderer } from '@esc/dictionary'

describe('Full Project Mapping & Layer Classification', () => {
  let tmpDir: string
  let origCwd: string

  beforeEach(() => {
    origCwd = process.cwd()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-project-map-'))
    process.chdir(tmpDir)
  })

  afterEach(() => {
    process.chdir(origCwd)
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore transient Windows file locks
    }
  })

  it('maps multi-layer files, resolves canonical revision, classifies layers, and ignores type-only cycles', async () => {
    fs.mkdirSync(path.join(tmpDir, 'app', 'api', 'orders'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'app', 'orders'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'src', 'services'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'prisma'), { recursive: true })

    // Type-only circular reference must NOT produce a circular runtime dependency error
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'orderTypes.ts'),
      `import type { OrderSummary } from './orderService'\nexport interface OrderInput { total: number }\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'services', 'orderService.ts'),
      `import { OrderInput } from './orderTypes'\nexport interface OrderSummary { id: string; total: number }\nexport function createOrder(input: OrderInput): OrderSummary {\n  return { id: 'ord_1', total: input.total }\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'prisma', 'schema.prisma'),
      `model Order {\n  id String @id\n  total Int\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'api', 'orders', 'route.ts'),
      `import { createOrder } from '../../../src/services/orderService'\nexport async function POST() {\n  const order = createOrder({ total: 100 })\n  return Response.json(order)\n}\n`
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'orders', 'page.tsx'),
      `export default function OrdersPage() {\n  async function submitOrder() {\n    await fetch('/api/orders', { method: 'POST' })\n  }\n  return <button onClick={submitOrder}>Create Order</button>\n}\n`
    )

    await cmdInit({ yes: true, 'no-llm': true })
    await cmdScan({ 'no-llm': true })
    await cmdSync({ 'no-llm': true })

    const verifyErrors = new Verifier(tmpDir).verify().filter((v) => v.severity === 'error')
    expect(verifyErrors).toEqual([])

    const store = new JsonlStore(tmpDir)
    const renderer = new ViewRenderer(store)

    const structureView = renderer.render({ store, viewKind: 'structure', detailLevel: 1, outputFormat: 'json' })
    const layersView = renderer.render({ store, viewKind: 'layers', detailLevel: 1, outputFormat: 'json' })
    const routesView = renderer.render({ store, viewKind: 'routes', detailLevel: 1, outputFormat: 'json' })
    const dataView = renderer.render({ store, viewKind: 'data', detailLevel: 1, outputFormat: 'json' })

    expect(structureView.elements.length).toBeGreaterThanOrEqual(5)
    expect(layersView.elements.length).toBeGreaterThanOrEqual(5)
    expect(routesView.elements.some((e) => e.label.includes('/api/orders'))).toBe(true)
    expect(dataView.elements.some((e) => e.label.includes('Order'))).toBe(true)

    const srv = await createEscServer({ projectRoot: tmpDir, port: 0, host: '127.0.0.1' })
    try {
      const res = await fetch(`http://127.0.0.1:${srv.port}/api/projects`)
      expect(res.status).toBe(200)
      const data = (await res.json()) as {
        activeProject: { revision: string; metrics: { filesCount: number; routesCount: number } }
        files: Array<{ path: string; layer: string; symbolsCount: number }>
      }

      expect(data.activeProject.revision).toBe('rev-1')
      expect(data.activeProject.metrics.filesCount).toBeGreaterThanOrEqual(5)
      expect(data.activeProject.metrics.routesCount).toBeGreaterThanOrEqual(1)

      const byPath = new Map(data.files.map((f) => [f.path, f]))
      expect(byPath.get('app/api/orders/route.ts')?.layer).toBe('api')
      expect(byPath.get('app/orders/page.tsx')?.layer).toBe('frontend')
      expect(byPath.get('src/services/orderService.ts')?.layer).toBe('backend')
      expect(byPath.get('src/services/orderService.ts')?.symbolsCount).toBeGreaterThan(0)
    } finally {
      await srv.close()
    }
  })

  it('tracks incremental additions and cleans up deleted routes from JSONL and SQLite', async () => {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, 'src', 'index.ts'), 'export const appReady = true\n')

    await cmdInit({ yes: true, 'no-llm': true })
    await cmdScan({ 'no-llm': true })
    await cmdSync({ 'no-llm': true })

    const routeDir = path.join(tmpDir, 'app', 'api', 'invoices')
    fs.mkdirSync(routeDir, { recursive: true })
    fs.writeFileSync(
      path.join(routeDir, 'route.ts'),
      'export async function GET() { return new Response("ok") }\n'
    )

    await cmdScan({ 'no-llm': true })
    await cmdSync({ 'no-llm': true })

    const storeAfterAdd = new JsonlStore(tmpDir)
    expect(storeAfterAdd.getNode('route:GET:/api/invoices')).toBeDefined()
    expect(storeAfterAdd.getRevisions().at(-1)?.id).toBe('rev-2')

    fs.rmSync(routeDir, { recursive: true, force: true })
    await cmdScan({ 'no-llm': true })
    await cmdSync({ 'no-llm': true })

    const storeAfterDel = new JsonlStore(tmpDir)
    expect(storeAfterDel.getNode('route:GET:/api/invoices')).toBeUndefined()

    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      expect(db.getRoutes().some((r) => r.path === '/api/invoices')).toBe(false)
    } finally {
      db.close()
    }
  })
})

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { DB, JsonlStore, scanManifests } from '@esc/dictionary'
import { cmdInit } from '../packages/cli/src/commands/init'
import { cmdScan } from '../packages/cli/src/commands/scan'

describe('Go Adapter (go.mod, Gin/net-http, GORM, Env, Flows)', () => {
  let tmpDir: string
  let origCwd: string

  beforeEach(() => {
    origCwd = process.cwd()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-go-adapter-'))
    process.chdir(tmpDir)
  })

  afterEach(() => {
    process.chdir(origCwd)
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore transient Windows locks
    }
  })

  it('indexes go.mod module imports, Gin route groups, auth middleware, GORM models, env vars, and goroutine flows', async () => {
    fs.mkdirSync(path.join(tmpDir, 'internal', 'model'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'internal', 'handler'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'go.mod'),
      `module github.com/acme/billing\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n\tgorm.io/gorm v1.25.0\n)\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'internal', 'model', 'invoice.go'),
      `package model\nimport "gorm.io/gorm"\ntype Invoice struct {\n  gorm.Model\n  Amount int64 \`gorm:"column:amount"\`\n  Status string \`gorm:"column:status"\`\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'internal', 'handler', 'invoice_handler.go'),
      `package handler\nimport (\n\t"os"\n\t"github.com/gin-gonic/gin"\n\t"github.com/acme/billing/internal/model"\n)\n\nfunc RegisterRoutes(r *gin.Engine) {\n  api := r.Group("/api/v1")\n  api.Use(AuthMiddleware())\n  api.POST("/invoices", CreateInvoice)\n}\n\nfunc CreateInvoice(c *gin.Context) {\n  secret := os.Getenv("BILLING_API_KEY")\n  _ = secret\n  go notifyWebhook()\n  if err != nil {\n    return\n  }\n}\n`,
    )

    const manifest = scanManifests(tmpDir)
    expect(manifest.project.languages).toContain('go')
    expect(manifest.externals.some((e) => e.name === 'github.com/gin-gonic/gin')).toBe(true)

    await cmdInit({ yes: true, 'no-llm': true })
    await cmdScan({ 'no-llm': true })

    const store = new JsonlStore(tmpDir)
    const route = store.getNode('route:POST:/api/v1/invoices') as any
    expect(route).toBeDefined()
    expect(route.auth).toBe('session')

    expect(store.getNode('table:invoices')).toBeDefined()
    expect(store.getNode('config:BILLING_API_KEY')).toBeDefined()
    expect(store.getNode('flow:internal/handler/invoice_handler.go:CreateInvoice')).toBeDefined()

    // Go module package import resolution -> internal/model/invoice.go
    expect(
      store.getEdges('imports').some(
        (e) =>
          e.from === 'file:internal/handler/invoice_handler.go' &&
          e.to === 'file:internal/model/invoice.go',
      ),
    ).toBe(true)

    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      expect(db.getAuthSignals().some((a) => a.name.includes('AuthMiddleware'))).toBe(true)
      expect(db.getEnvVars().some((e) => e.name === 'BILLING_API_KEY')).toBe(true)
    } finally {
      db.close()
    }
  })
})

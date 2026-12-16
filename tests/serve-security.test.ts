import * as fs from 'fs'
import * as path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createEscServer,
  resolveConfiguredOrigins,
  ServeHandle,
} from '../packages/cli/src/commands/serve'
import { generateKey } from '../packages/cli/src/commands/key'
import { cleanup, makeTempProject } from './helpers'

describe('HTTP daemon security', () => {
  let root: string | undefined
  let handle: ServeHandle | undefined

  afterEach(async () => {
    await handle?.close()
    if (root) cleanup(root)
    root = undefined
    handle = undefined
  })

  async function start(options: Parameters<typeof createEscServer>[0] = {}) {
    root = makeTempProject()
    handle = await createEscServer({ port: 0, projectRoot: root, ...options })
    return { root, handle, baseUrl: `http://127.0.0.1:${handle.port}` }
  }

  it('serves health and local-only CORS without wildcard', async () => {
    const { baseUrl } = await start()

    const health = await fetch(`${baseUrl}/api/health`)
    expect(health.status).toBe(200)
    const body = await health.json()
    expect(body.status).toBe('ok')
    expect(body.security.localOnly).toBe(true)
    expect(body.security.allowWrite).toBe(false)

    const evil = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    })
    expect(evil.headers.get('access-control-allow-origin')).toBeNull()

    const local = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    })
    expect(local.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
  })

  it('rejects write endpoints unless --allow-write is set', async () => {
    const { baseUrl } = await start()
    const response = await fetch(`${baseUrl}/api/jobs/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'agent-1' }),
    })
    expect(response.status).toBe(403)
    const body = await response.json()
    expect(body.error).toContain('--allow-write')
  })

  it('requires a bearer key for MCP once keys exist', async () => {
    root = makeTempProject()
    const generated = generateKey('test', undefined, root)
    handle = await createEscServer({ port: 0, projectRoot: root })
    const baseUrl = `http://127.0.0.1:${handle.port}`

    const unauthorized = await fetch(`${baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0.0' },
        },
      }),
    })
    expect(unauthorized.status).toBe(401)

    const authorized = await fetch(`${baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${generated.key}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0.0' },
        },
      }),
    })
    expect(authorized.status).toBe(200)
    const text = await authorized.text()
    expect(text).toContain('protocolVersion')
  })

  it('enforces a static token on non-health endpoints', async () => {
    const { baseUrl } = await start({ token: 'secret-token' })

    const unauthorized = await fetch(`${baseUrl}/api/projects`)
    expect(unauthorized.status).toBe(401)

    const authorized = await fetch(`${baseUrl}/api/projects`, {
      headers: { Authorization: 'Bearer secret-token' },
    })
    expect(authorized.status).toBe(200)

    const health = await fetch(`${baseUrl}/api/health`)
    expect(health.status).toBe(200)
  })

  it('refuses to bind to a non-local interface without auth', async () => {
    root = makeTempProject()
    await expect(
      createEscServer({ port: 0, host: '0.0.0.0', projectRoot: root })
    ).rejects.toThrow(/authentication/)
  })

  it('rate limits requests', async () => {
    const { baseUrl } = await start({ rateLimitPerMinute: 2 })

    expect((await fetch(`${baseUrl}/api/health`)).status).toBe(200)
    expect((await fetch(`${baseUrl}/api/health`)).status).toBe(200)
    expect((await fetch(`${baseUrl}/api/health`)).status).toBe(429)
  })

  it('writes an audit log for API requests', async () => {
    const { baseUrl, root } = await start()
    await fetch(`${baseUrl}/api/health`)
    await fetch(`${baseUrl}/api/projects`)

    const auditFile = path.join(root, '.esc', 'audit.log')
    expect(fs.existsSync(auditFile)).toBe(true)
    const entries = fs
      .readFileSync(auditFile, 'utf-8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))

    expect(entries.length).toBeGreaterThanOrEqual(2)
    expect(entries.map((entry) => entry.path)).toEqual(
      expect.arrayContaining(['/api/health', '/api/projects'])
    )
    expect(entries.every((entry) => typeof entry.status === 'number')).toBe(true)
  })

  it('parses comma-separated ESC_PUBLIC_ORIGIN and ESC_ALLOWED_ORIGINS safely', () => {
    const resolved = resolveConfiguredOrigins(
      ' https://esc-engine.vercel.app/ , https://user:pass@bad.example , ftp://nope.example , https://esc-bice.vercel.app ',
      'https://ESC-ENGINE.vercel.app, https://esc-my-projects-4246.vercel.app',
    )
    expect(resolved.primaryOrigin).toBe('https://esc-engine.vercel.app')
    expect(resolved.allowedOrigins).toEqual([
      'https://esc-engine.vercel.app',
      'https://esc-bice.vercel.app',
      'https://esc-my-projects-4246.vercel.app',
    ])
  })

  it('allows multiple configured public origins while blocking unlisted origins', async () => {
    const prevPublic = process.env.ESC_PUBLIC_ORIGIN
    const prevAllowed = process.env.ESC_ALLOWED_ORIGINS
    process.env.ESC_PUBLIC_ORIGIN = 'https://esc-engine.vercel.app, https://esc-bice.vercel.app'
    process.env.ESC_ALLOWED_ORIGINS = 'https://esc-custom.example.com'

    try {
      const { baseUrl } = await start()

      const allowedOne = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://esc-engine.vercel.app' },
      })
      expect(allowedOne.status).toBe(204)
      expect(allowedOne.headers.get('access-control-allow-origin')).toBe(
        'https://esc-engine.vercel.app',
      )

      const allowedTwo = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://esc-bice.vercel.app' },
      })
      expect(allowedTwo.status).toBe(204)
      expect(allowedTwo.headers.get('access-control-allow-origin')).toBe(
        'https://esc-bice.vercel.app',
      )

      const allowedExtra = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://esc-custom.example.com' },
      })
      expect(allowedExtra.status).toBe(204)
      expect(allowedExtra.headers.get('access-control-allow-origin')).toBe(
        'https://esc-custom.example.com',
      )

      const blocked = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      })
      expect(blocked.status).toBe(403)
      expect(blocked.headers.get('access-control-allow-origin')).toBeNull()
    } finally {
      if (prevPublic === undefined) delete process.env.ESC_PUBLIC_ORIGIN
      else process.env.ESC_PUBLIC_ORIGIN = prevPublic
      if (prevAllowed === undefined) delete process.env.ESC_ALLOWED_ORIGINS
      else process.env.ESC_ALLOWED_ORIGINS = prevAllowed
    }
  })
})

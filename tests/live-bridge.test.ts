import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as http from 'http'
import * as crypto from 'crypto'
import { createEscServer, type ServeHandle } from '../packages/cli/src/commands/serve'
import { DB } from '@esc/dictionary'

describe('Phase 5: Live WebSocket/SSE Event Bridge & Real Project Telemetry', () => {
  let tmpDir: string
  let server: ServeHandle | null = null

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-phase5-'))
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, '.esc', 'config.json'), JSON.stringify({ projectId: 'live-test' }))
    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    db.insertFile('hash1', path.join(tmpDir, 'src', 'App.tsx'), 120, Date.now(), 'unchanged')
    db.insertSymbol(path.join(tmpDir, 'src', 'App.tsx'), 'App', 'function', 'function App()', 1, 10)
    db.insertNode3D('ui:App', 'frontend', 'component', 'App', 100, 70, 0, path.join(tmpDir, 'src', 'App.tsx'), 1)
    db.close()
  })

  afterEach(async () => {
    await server?.close()
    server = null
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore locked Windows cleanup
    }
  })

  it('serves indexed files and canonical revision in /api/projects', async () => {
    server = await createEscServer({ projectRoot: tmpDir, port: 0, host: '127.0.0.1' })
    const res = await fetch(`http://127.0.0.1:${server.port}/api/projects`)
    expect(res.status).toBe(200)
    const data = (await res.json()) as any
    expect(data.activeProject.id).toBe('live-test')
    expect(data.activeProject.metrics.filesCount).toBe(1)
    expect(Array.isArray(data.files)).toBe(true)
    expect(data.files[0].path).toBe('src/App.tsx')
    expect(data.files[0].layer).toBe('frontend')
    expect(data.files[0].symbolsCount).toBe(1)
  })

  it('streams SSE events and broadcasts live key changes', async () => {
    const adminToken = 'esc_live_sse_admin_token_123456'
    server = await createEscServer({
      projectRoot: tmpDir,
      port: 0,
      host: '127.0.0.1',
      allowWrite: true,
      token: adminToken,
    })

    const received = await new Promise<string>((resolve, reject) => {
      const chunks: string[] = []
      let triggered = false
      const req = http.get(
        `http://127.0.0.1:${server!.port}/api/events?token=${encodeURIComponent(adminToken)}`,
        (res) => {
          expect(res.statusCode).toBe(200)
          expect(res.headers['content-type']).toContain('text/event-stream')
          res.on('data', async (buf) => {
            chunks.push(buf.toString('utf-8'))
            const joined = chunks.join('')
            if (joined.includes('event: connected') && !triggered) {
              triggered = true
              const genRes = await fetch(`http://127.0.0.1:${server!.port}/api/keys/generate`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${adminToken}`,
                },
                body: JSON.stringify({ name: 'SSE Trigger Key' }),
              })
              expect(genRes.status).toBe(200)
            }
            if (joined.includes('event: keys_updated')) {
              req.destroy()
              resolve(joined)
            }
          })
        }
      )
      req.on('error', reject)
      setTimeout(() => {
        req.destroy()
        reject(new Error(`Timed out waiting for SSE event; got: ${chunks.join('')}`))
      }, 4000)
    })

    expect(received).toContain('event: connected')
    expect(received).toContain('event: keys_updated')
  })

  it('enforces auth on WebSocket /ws upgrade and emits RFC 6455 JSON frames when authorized', async () => {
    const token = 'esc_live_test_ws_token_1234567890'
    server = await createEscServer({
      projectRoot: tmpDir,
      port: 0,
      host: '127.0.0.1',
      token,
    })

    const unauthStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port: server!.port,
        path: '/ws',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
          'Sec-WebSocket-Version': '13',
        },
      })
      req.on('response', (res) => resolve(res.statusCode ?? 0))
      req.on('error', reject)
      req.end()
    })
    expect(unauthStatus).toBe(401)

    const wsFrameText = await new Promise<string>((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port: server!.port,
        path: `/ws?token=${encodeURIComponent(token)}`,
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
          'Sec-WebSocket-Version': '13',
        },
      })
      req.on('upgrade', (_res, socket, head) => {
        const parseFrame = (buf: Buffer) => {
          const payloadLen = buf[1] & 0x7f
          const payload = buf.subarray(2, 2 + payloadLen).toString('utf-8')
          socket.destroy()
          resolve(payload)
        }
        if (head && head.length > 0) {
          parseFrame(head)
        } else {
          socket.once('data', parseFrame)
        }
      })
      req.on('error', reject)
      req.end()
    })

    const parsed = JSON.parse(wsFrameText)
    expect(parsed.event).toBe('connected')
    expect(parsed.data.nodesCount).toBe(1)
  })
})

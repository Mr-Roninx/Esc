import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DB, JsonlStore } from '@esc/dictionary'
import { cmdApi } from '../../packages/cli/src/commands/api'
import { computeBlastRadius } from '../../packages/cli/src/commands/blast'
import { generateKey, loadKeys, revokeKey, saveKeys, validateKey } from '../../packages/cli/src/commands/key'
import {
  createEscServer,
  resolveClientIp,
  resolveTrustedProxyCount,
  type ServeHandle,
} from '../../packages/cli/src/commands/serve'
import { saveConfig } from '../../packages/cli/src/config'
import { CliDispatcher } from '../../packages/cli/src/interface/dispatcher'
import { evaluateCliGates } from '../../packages/cli/src/interface/gates'
import { cleanup, makeTempProject } from '../helpers'

let root: string
let server: ServeHandle | undefined
beforeEach(() => {
  root = makeTempProject()
})
afterEach(async () => {
  await server?.close()
  server = undefined
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  cleanup(root)
})

const allowed = (commandName: string, args: string[] = [], options: Record<string, unknown> = {}) =>
  evaluateCliGates({ commandName, args, options, projectRoot: root }).allowed

describe('API key access', () => {
  beforeEach(() => vi.stubEnv('ESC_API_KEY', ''))

  it('does not reactivate a revoked key', async () => {
    const { key, metadata } = generateKey('k', undefined, root)
    revokeKey(metadata.id, root)
    await expect(cmdApi(['set', key], {}, root)).rejects.toThrow(/revoked or has expired/)
    expect(validateKey(key, root)).toBe(false)
  })

  it('applies key roles to esc api once a usable key exists', () => {
    saveConfig({ requireApiKey: true }, root)
    const unknown = `esc_live_${'0'.repeat(48)}`
    expect(allowed('api', ['generate'])).toBe(true) // first key

    const operator = generateKey('op', undefined, root)
    const admin = generateKey('admin', undefined, root, 'admin')
    const as = (key: string) => ({ 'api-key': key })
    expect(allowed('api', ['generate'])).toBe(false)
    expect(allowed('api', ['set', unknown])).toBe(false)
    expect(allowed('api', ['set', operator.key])).toBe(true) // already holds a valid key
    expect(allowed('api', ['get'])).toBe(true)
    expect(allowed('api', ['generate'], as(operator.key))).toBe(true)
    expect(allowed('api', ['generate'], { ...as(operator.key), role: 'admin' })).toBe(false)
    expect(allowed('api', ['revoke', 'x'], as(operator.key))).toBe(false)
    expect(allowed('api', ['generate'], { ...as(admin.key), role: 'admin' })).toBe(true)

    for (const k of [operator, admin]) revokeKey(k.metadata.id, root)
    expect(allowed('api', ['generate'])).toBe(true) // recovery
  })
})

describe('--dry-run', () => {
  it('is free only for commands that implement it', () => {
    const { key } = generateKey('k', undefined, root)
    const keys = loadKeys(root)
    keys[0].billing!.creditsRemaining = 0
    saveKeys(keys, root)
    saveConfig({ requireApiKey: true, apiKey: key }, root)
    vi.stubEnv('ESC_API_KEY', '')
    expect(allowed('sync', [], { 'dry-run': true })).toBe(false)
    expect(allowed('repair', [], { 'dry-run': true })).toBe(true)
  })

  it('stops a command that cannot preview instead of running it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const handler = vi.fn(async () => {})
    const dispatcher = new CliDispatcher()
    for (const name of ['sync', 'repair']) {
      dispatcher.register({ name, category: 'core', summary: '', usage: '', handler })
    }
    const run = (name: string) => dispatcher.dispatch([name, '--dry-run'], { projectRoot: root, throwOnExit: true })
    await expect(run('sync')).rejects.toThrow(/does not support --dry-run/)
    expect(handler).not.toHaveBeenCalled()
    await run('repair')
    expect(handler).toHaveBeenCalledOnce()
  })
})

describe('Blast radius target', () => {
  const symbol = (name: string) => `symbol:src/${name}.ts#${name}`
  const seed = (caller: string, target: string) => {
    const store = new JsonlStore(root)
    for (const name of [caller, target]) {
      store.upsertNode({ kind: 'symbol', id: symbol(name), name, file: `src/${name}.ts` } as any)
    }
    store.upsertEdge({ from: symbol(caller), to: symbol(target), kind: 'calls' } as any)
  }

  it('prefers the exact symbol and still accepts part of a name', () => {
    seed('AUserList', 'User')
    const db = new DB(path.join(root, '.esc/blast.sqlite'))
    try {
      const target = (query: string) => computeBlastRadius(query, db, root)?.rootNode.id
      expect(target('User')).toBe(symbol('User'))
      expect(target('user')).toBe(symbol('User'))
      expect(target('UserLi')).toBe(symbol('AUserList'))
    } finally {
      db.close()
    }
  })

  it('reads the served project over HTTP, not the working directory', async () => {
    seed('zzCaller', 'zzOnlyHere')
    server = await createEscServer({ port: 0, projectRoot: root })
    const res = await fetch(`http://127.0.0.1:${server.port}/api/blast?query=zzOnlyHere`)
    expect(res.status).toBe(200)
    expect((await res.json()).rootNode.id).toBe(symbol('zzOnlyHere'))
  })
})

describe('Client address behind proxies', () => {
  const statusesFor = async (visitors: string[]) => {
    server = await createEscServer({ port: 0, projectRoot: root, rateLimitPerMinute: 2 })
    const statuses: number[] = []
    for (const ip of visitors) {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/health`, { headers: { 'X-Forwarded-For': ip } })
      statuses.push(res.status)
    }
    return statuses
  }
  const visitors = ['203.0.113.1', '203.0.113.1', '203.0.113.1', '198.51.100.7']

  it('limits each visitor separately behind a trusted proxy', async () => {
    vi.stubEnv('ESC_TRUST_PROXY', '1')
    expect(await statusesFor(visitors)).toEqual([200, 200, 429, 200])
  })

  it('ignores the header when no proxy is trusted', async () => {
    vi.stubEnv('ESC_TRUST_PROXY', '')
    expect(await statusesFor(visitors)).toEqual([200, 200, 429, 429])
  })

  it('cannot be fooled by addresses the caller adds', () => {
    expect(resolveClientIp('10.0.0.1', '1.1.1.1, 203.0.113.9', 1)).toBe('203.0.113.9')
    expect(resolveClientIp('10.0.0.1', '203.0.113.9, 10.0.0.2', 2)).toBe('203.0.113.9')
    expect(resolveClientIp('10.0.0.1', 'not-an-ip', 1)).toBe('10.0.0.1')
    expect(resolveClientIp('10.0.0.1', '203.0.113.9', 2)).toBe('10.0.0.1')
  })

  it('rejects an invalid setting', () => {
    expect(() => resolveTrustedProxyCount('true')).toThrow(/ESC_TRUST_PROXY/)
    expect(() => resolveTrustedProxyCount('99')).toThrow(/ESC_TRUST_PROXY/)
  })
})

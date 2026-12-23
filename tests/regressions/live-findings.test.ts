import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphSearch } from '@esc/dictionary'
import { BILLING_PLANS } from '../../packages/cli/src/billing/types'
import { cmdQuery } from '../../packages/cli/src/commands/query'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { cmdUpdate } from '../../packages/cli/src/commands/update'
import { cleanup, makeTempProject } from '../helpers'

let root: string
let output: string[]
beforeEach(() => {
  root = makeTempProject()
  output = []
  vi.spyOn(process, 'cwd').mockReturnValue(root)
  vi.spyOn(console, 'log').mockImplementation((line) => void output.push(String(line)))
  vi.spyOn(console, 'error').mockImplementation((line) => void output.push(String(line)))
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`exit ${code}`)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup(root)
})
const write = (file: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), content)
}

describe('a project that was synced without esc init', () => {
  beforeEach(() => {
    fs.rmSync(path.join(root, '.esc'), { recursive: true, force: true })
    write('src/keys.ts', 'export function loadKeys() { return 1 }')
  })

  it('can be searched and updated', async () => {
    await cmdSync({ 'no-llm': true })
    expect(fs.existsSync(path.join(root, '.esc', 'config.json'))).toBe(false)
    output = []
    cmdQuery('load keys', {})
    await cmdUpdate({ 'no-llm': true })
    expect(output.join('\n')).toContain('src/keys.ts')
    expect(output.join('\n')).not.toContain('not initialized')
  })

  it('still says what to do when there is no map at all', async () => {
    expect(() => cmdQuery('load keys', {})).toThrow('exit 1')
    await expect(cmdUpdate({})).rejects.toThrow('exit 1')
    expect(output.join('\n')).toContain('esc init')
  })
})

it('understands everyday words for code', async () => {
  write('src/telemetry.ts', 'export function recordEvent(name: string) { return name }')
  write('src/device-list.ts', 'export function listDevices() { return [] }')
  write('src/cart.ts', 'export function total(prices: number[]) { return prices.length }')
  await cmdSync({ 'no-llm': true })
  const first = (question: string) => new GraphSearch(root).search(question)[0]?.item.id
  expect(first('statistics')).toContain('src/telemetry.ts')
  expect(first('which phones are there')).toContain('src/device-list.ts')
})

it('promises no speed in the plans people pay for', () => {
  const features = Object.values(BILLING_PLANS).flatMap((plan) => plan.features)
  expect(features.length).toBeGreaterThan(0)
  expect(features.filter((feature) => /\d\s*ms\b|millisecond/i.test(feature))).toEqual([])
})

it('does not let other sites show our pages inside theirs', () => {
  const { headers } = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../vercel.json'), 'utf8'))
  expect(headers).toHaveLength(1)
  const pages = new RegExp(`^${headers[0].source}$`)
  for (const page of ['/', '/signin', '/payment', '/apiary']) expect(pages.test(page), page).toBe(true)
  // The server sets its own headers for these
  for (const served of ['/api/health', '/mcp']) expect(pages.test(served), served).toBe(false)
  const values = Object.fromEntries(headers[0].headers.map((h: { key: string; value: string }) => [h.key, h.value]))
  expect(values['Content-Security-Policy']).toContain("frame-ancestors 'none'")
  expect(values['X-Frame-Options']).toBe('DENY')
  expect(values['X-Content-Type-Options']).toBe('nosniff')
})

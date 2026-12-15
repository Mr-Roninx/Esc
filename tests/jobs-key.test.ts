import * as fs from 'fs'
import * as path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { DB, JobManager, Ledger } from '@esc/dictionary'
import {
  findKeyByToken,
  generateKey,
  loadKeys,
  revokeKey,
  validateKey,
} from '../packages/cli/src/commands/key'
import { cleanup, dbPath, makeTempProject } from './helpers'

describe('jobs and API keys', () => {
  let root: string | undefined
  let db: DB | undefined

  afterEach(() => {
    db?.close()
    if (root) cleanup(root)
    db = undefined
    root = undefined
  })

  it('generates, validates, expires, and revokes API keys', () => {
    root = makeTempProject()
    const generated = generateKey('Claude', undefined, root)

    expect(generated.key.startsWith('esc_live_')).toBe(true)
    expect(validateKey(generated.key, root)).toBe(true)
    expect(findKeyByToken(generated.key, root)?.id).toBe(generated.metadata.id)
    expect(validateKey('esc_live_wrong', root)).toBe(false)
    expect(loadKeys(root)).toHaveLength(1)

    const expiring = generateKey('Temporary', 1, root)
    const keysFile = path.join(root, '.esc', 'keys.json')
    const stored = JSON.parse(fs.readFileSync(keysFile, 'utf-8')) as Array<{
      id: string
      expiresAt: string | null
    }>
    const target = stored.find((key) => key.id === expiring.metadata.id)
    if (target) target.expiresAt = new Date(Date.now() - 1000).toISOString()
    fs.writeFileSync(keysFile, JSON.stringify(stored, null, 2), 'utf-8')
    expect(validateKey(expiring.key, root)).toBe(false)

    expect(revokeKey(generated.metadata.id, root)).toBe(true)
    expect(validateKey(generated.key, root)).toBe(false)
    expect(revokeKey('missing-key', root)).toBe(false)
  })

  it('decomposes, claims, completes, and hands off job tasks', () => {
    root = makeTempProject()
    db = new DB(dbPath(root))
    const ledger = new Ledger(path.join(root, '.esc', 'ledger'))
    const manager = new JobManager(db, ledger, root)

    const created = manager.createJob('Add billing')
    expect(created.tasks).toHaveLength(3)
    expect(created.tasks.map((task) => task.status)).toEqual([
      'pending',
      'pending',
      'pending',
    ])

    const builder = { id: 'builder-1', name: 'Builder One', role: 'builder' as const }
    const first = manager.claimNextTask(builder)
    expect(first.success).toBe(true)
    expect(first.task?.id).toBe(created.tasks[0].id)

    const blocked = manager.claimNextTask(builder)
    expect(blocked.success).toBe(false)

    const completed = manager.completeTask(first.claim!.id)
    expect(completed.success).toBe(true)
    expect(completed.handoffFile).toBeDefined()
    expect(fs.existsSync(completed.handoffFile!)).toBe(true)
    expect(completed.handoffFile!.replace(/\\/g, '/')).toContain(
      '/.esc/ledger/handoffs/'
    )

    const second = manager.claimNextTask(builder)
    expect(second.success).toBe(true)
    expect(second.task?.id).toBe(created.tasks[1].id)
    manager.completeTask(second.claim!.id)

    const reviewer = {
      id: 'reviewer-1',
      name: 'Reviewer One',
      role: 'reviewer' as const,
    }
    const third = manager.claimNextTask(reviewer)
    expect(third.success).toBe(true)
    expect(third.task?.id).toBe(created.tasks[2].id)

    const status = manager.getJobStatus(created.job.id)
    expect(status.job?.goal).toBe('Add billing')
    expect(status.tasks).toHaveLength(3)
    expect(ledger.replay().length).toBeGreaterThanOrEqual(4)
  })
})

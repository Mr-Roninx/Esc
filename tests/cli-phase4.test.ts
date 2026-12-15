import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { createDefaultDispatcher } from '../packages/cli/src/interface/index'
import { CliDispatcher, CliExitError } from '../packages/cli/src/interface/dispatcher'
import { splitShellArgs } from '../packages/cli/src/interface/interactive'
import { box, table, stripAnsi } from '../packages/cli/src/interface/terminal'
import { JsonlStore, DB } from '@esc/dictionary'
import { cmdQuery } from '../packages/cli/src/commands/query'
import { cmdDoctor } from '../packages/cli/src/commands/doctor'
import { cmdHooks } from '../packages/cli/src/commands/hooks'
import { cmdTaskDone } from '../packages/cli/src/commands/task'
import { cmdSync } from '../packages/cli/src/commands/sync'
import { cmdConfig } from '../packages/cli/src/commands/config-cmd'
import { cmdBackup } from '../packages/cli/src/commands/backup'
import { evaluateSecurityRobustness } from '../packages/cli/src/commands/quality'

describe('Phase 4: CLI Dispatcher, Shell, Terminal, Commands & MCP', () => {
  let tmpDir: string
  let origCwd: string

  beforeEach(() => {
    origCwd = process.cwd()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-phase4-'))
  })

  afterEach(() => {
    process.chdir(origCwd)
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore on locked Windows handles
    }
  })

  it('parses schema-typed boolean flags without swallowing positional args', () => {
    const dispatcher = createDefaultDispatcher()
    const parsed = dispatcher.parseArgs(['update', '--no-llm', 'packages/cli/src/index.ts'])
    expect(parsed.command).toBe('update')
    expect(parsed.options['no-llm']).toBe(true)
    expect(parsed.args).toEqual(['packages/cli/src/index.ts'])

    const withSep = dispatcher.parseArgs(['query', 'hello', '--', '--literal-flag'])
    expect(withSep.command).toBe('query')
    expect(withSep.args).toEqual(['hello', '--literal-flag'])
  })

  it('splits shell arguments preserving quotes and escapes', () => {
    expect(splitShellArgs('task start "Fix login bug" --no-llm')).toEqual([
      'task',
      'start',
      'Fix login bug',
      '--no-llm',
    ])
    expect(splitShellArgs("blast 'RepositoryWatcher' --json")).toEqual([
      'blast',
      'RepositoryWatcher',
      '--json',
    ])
  })

  it('throws CliExitError instead of exiting when throwOnExit is enabled', async () => {
    const dispatcher = new CliDispatcher()
    await expect(
      dispatcher.dispatch(['nonexistent-cmd'], { throwOnExit: true })
    ).rejects.toBeInstanceOf(CliExitError)
  })

  it('enforces API key authentication for billing topup and quality when requireApiKey is enabled', async () => {
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, '.esc', 'config.json'),
      JSON.stringify({ projectId: 'test', requireApiKey: true }, null, 2)
    )
    const dispatcher = createDefaultDispatcher()
    await expect(
      dispatcher.dispatch(['billing', 'topup', '10'], {
        projectRoot: tmpDir,
        throwOnExit: true,
      })
    ).rejects.toBeInstanceOf(CliExitError)

    await expect(
      dispatcher.dispatch(['quality', '--quick'], {
        projectRoot: tmpDir,
        throwOnExit: true,
      })
    ).rejects.toBeInstanceOf(CliExitError)
  })

  it('renders box cleanly on narrow terminals and handles short table rows', () => {
    const origCols = process.stdout.columns
    Object.defineProperty(process.stdout, 'columns', { value: 16, configurable: true })
    try {
      const renderedBox = stripAnsi(box('Hello World', { title: 'Narrow' }))
      expect(renderedBox).toContain('Narrow')
    } finally {
      Object.defineProperty(process.stdout, 'columns', { value: origCols, configurable: true })
    }

    const renderedTable = stripAnsi(table(['ColA', 'ColB', 'ColC'], [['only-one']]))
    expect(renderedTable).toContain('only-one')
    expect(renderedTable).not.toContain('undefined')
  })

  it('collects BFS graph neighbors up to requested depth in cmdQuery', () => {
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, '.esc', 'config.json'), JSON.stringify({ projectId: 'qtest' }))
    const store = new JsonlStore(tmpDir)
    store.upsertNode({
      id: 'node:root',
      kind: 'file',
      path: 'src/authservice.ts',
      hash: 'h1',
      language: 'typescript',
      size: 100,
      purpose: { text: 'auth service', source: 'parsed' },
      exports: [],
      imports: [],
      importedBy: [],
      reads: [],
      writes: [],
      usecases: [],
      invariants: [],
      changeRisk: 'LOW',
      lastAnalyzed: new Date().toISOString(),
      source: 'parsed',
    })
    store.upsertNode({
      id: 'node:hop1',
      kind: 'symbol',
      name: 'HopOne',
      symbolKind: 'function',
      signature: 'function HopOne()',
      file: 'src/hop1.ts',
      startLine: 1,
      endLine: 2,
      source: 'parsed',
    })
    store.upsertNode({
      id: 'node:hop2',
      kind: 'symbol',
      name: 'HopTwo',
      symbolKind: 'function',
      signature: 'function HopTwo()',
      file: 'src/hop2.ts',
      startLine: 1,
      endLine: 2,
      source: 'parsed',
    })
    store.upsertEdge({
      from: 'node:root',
      to: 'node:hop1',
      kind: 'calls',
      source: 'parsed',
      resolved: true,
    })
    store.upsertEdge({
      from: 'node:hop1',
      to: 'node:hop2',
      kind: 'calls',
      source: 'parsed',
      resolved: true,
    })

    const logs: string[] = []
    const origLog = console.log
    console.log = (...a: unknown[]) => logs.push(a.join(' '))
    process.chdir(tmpDir)
    try {
      cmdQuery('authservice', { budget: 2000, depth: 1 })
      const d1 = logs.join('\n')
      expect(d1).toContain('node:root')
      expect(d1).toContain('node:hop1')
      expect(d1).not.toContain('node:hop2')

      logs.length = 0
      cmdQuery('authservice', { budget: 2000, depth: 2 })
      const d2 = logs.join('\n')
      expect(d2).toContain('node:root')
      expect(d2).toContain('node:hop1')
      expect(d2).toContain('node:hop2')
    } finally {
      console.log = origLog
    }
  })

  it('does not create a database file in uninitialized workspaces during cmdDoctor', async () => {
    process.chdir(tmpDir)
    const origExit = process.exit
    let exitCode: number | undefined
    process.exit = ((code?: number) => {
      exitCode = code
      throw new Error('exit')
    }) as any
    try {
      await cmdDoctor()
    } catch {
      // expected exit(1)
    } finally {
      process.exit = origExit
    }
    expect(exitCode).toBe(1)
    expect(fs.existsSync(path.join(tmpDir, '.esc', 'database.sqlite'))).toBe(false)
  })

  it('preserves existing Git post-commit hook sections on install and uninstall', async () => {
    const hooksDir = path.join(tmpDir, '.git', 'hooks')
    fs.mkdirSync(hooksDir, { recursive: true })
    const hookFile = path.join(hooksDir, 'post-commit')
    fs.writeFileSync(hookFile, '#!/bin/sh\necho "custom hook"\n')

    await cmdHooks('install', { projectRoot: tmpDir })
    const installed = fs.readFileSync(hookFile, 'utf-8')
    expect(installed).toContain('echo "custom hook"')
    expect(installed).toContain('# >>> esc-auto-sync')

    await cmdHooks('uninstall', { projectRoot: tmpDir })
    const uninstalled = fs.readFileSync(hookFile, 'utf-8')
    expect(uninstalled).toContain('echo "custom hook"')
    expect(uninstalled).not.toContain('# >>> esc-auto-sync')
  })

  it('rejects empty taskId in cmdTaskDone instead of matching arbitrary open tasks', () => {
    fs.mkdirSync(path.join(tmpDir, '.esc', 'tasks'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, '.esc', 'tasks', 'task_abc.json'),
      JSON.stringify({ id: 'task:abc', status: 'in_progress', request: 'keep open' })
    )
    process.chdir(tmpDir)
    const origExit = process.exit
    let exitCode: number | undefined
    process.exit = ((code?: number) => {
      exitCode = code
      throw new Error('exit')
    }) as any
    try {
      cmdTaskDone('', 'should fail')
    } catch {
      // expected
    } finally {
      process.exit = origExit
    }
    expect(exitCode).toBe(1)
    const stillOpen = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.esc', 'tasks', 'task_abc.json'), 'utf-8')
    )
    expect(stillOpen.status).toBe('in_progress')
  })

  it('produces deterministic 3D node coordinates across repeated cmdSync runs', async () => {
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, '.esc', 'config.json'), JSON.stringify({ projectId: 'det' }))
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'service.ts'),
      'export function fetchWidget() { return 42 }\n'
    )

    process.chdir(tmpDir)
    await cmdSync({ 'no-llm': true })
    const db1 = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    const nodes1 = db1.getNodes3D().map((n) => ({ id: n.id, x: n.x, y: n.y }))
    db1.close()

    fs.rmSync(path.join(tmpDir, '.esc', 'database.sqlite'))
    await cmdSync({ 'no-llm': true })
    const db2 = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    const nodes2 = db2.getNodes3D().map((n) => ({ id: n.id, x: n.x, y: n.y }))
    db2.close()

    expect(nodes1.length).toBeGreaterThan(0)
    expect(nodes2).toEqual(nodes1)
  })

  it('verifies SecurityAuthorizer and sibling traversal blocking in evaluateSecurityRobustness', () => {
    const sec = evaluateSecurityRobustness(tmpDir)
    expect(sec.entropyBits).toBeGreaterThanOrEqual(192)
    expect(sec.timingSafe).toBe(true)
    expect(sec.pathBreaches).toBe(0)
  })

  it('supports esc config get/set and esc backup', async () => {
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, '.esc', 'config.json'), JSON.stringify({ projectId: 'cfg-test', noLlm: false }))

    await cmdConfig(['set', 'noLlm', 'true'], { projectRoot: tmpDir })
    await cmdConfig(['set', 'projectId', 'cfg-updated'], { projectRoot: tmpDir })
    const saved = JSON.parse(fs.readFileSync(path.join(tmpDir, '.esc', 'config.json'), 'utf-8'))
    expect(saved.noLlm).toBe(true)
    expect(saved.projectId).toBe('cfg-updated')

    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    db.insertFile('h1', path.join(tmpDir, 'src', 'a.ts'), 10, Date.now(), 'unchanged')
    db.close()

    await cmdBackup({ projectRoot: tmpDir, output: '.esc/manual-snap.sqlite.bak' })
    expect(fs.existsSync(path.join(tmpDir, '.esc', 'manual-snap.sqlite.bak'))).toBe(true)
  })
})

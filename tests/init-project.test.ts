import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execFileSync } from 'child_process'
import { cmdInit } from '../packages/cli/src/commands/init'
import { cmdDoctor } from '../packages/cli/src/commands/doctor'
import { cmdStatus } from '../packages/cli/src/commands/status'

describe('Esc Project Folder Initialization (esc init)', () => {
  let tmpDir: string
  let origCwd: string

  beforeEach(() => {
    origCwd = process.cwd()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-init-test-'))
    process.chdir(tmpDir)
  })

  afterEach(() => {
    process.chdir(origCwd)
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore locked Windows handles
    }
  })

  it('initializes v4 schema, SQLite DB, ledger, graph dir, and agent markers in an empty folder', async () => {
    await cmdInit({ yes: true, 'no-llm': true })

    expect(fs.existsSync(path.join(tmpDir, '.esc', 'config.json'))).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, '.esc', 'project.json'))).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, '.esc', 'database.sqlite'))).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, '.esc', 'graph'))).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, '.esc', 'ledger'))).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, '.esc', 'AGENTS.esc.md'))).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, 'AGENTS.md'))).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, 'CLAUDE.md'))).toBe(true)

    const projectJson = JSON.parse(fs.readFileSync(path.join(tmpDir, '.esc', 'project.json'), 'utf-8'))
    expect(projectJson.schemaVersion).toBe(4)

    const configJson = JSON.parse(fs.readFileSync(path.join(tmpDir, '.esc', 'config.json'), 'utf-8'))
    expect(configJson.projectId).toMatch(/^proj-[a-f0-9]{10}$/)
    expect(configJson.noLlm).toBe(true)

    // Doctor and status must succeed immediately after esc init without requiring sync first
    await cmdDoctor()
    await cmdStatus()
  })

  it('is idempotent without --yes and preserves custom AGENTS.md / CLAUDE.md on --yes', async () => {
    await cmdInit({ yes: false, 'no-llm': false })
    const initialCfg = JSON.parse(fs.readFileSync(path.join(tmpDir, '.esc', 'config.json'), 'utf-8'))

    fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Custom Agents Instructions\n')
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '# Custom Claude Instructions\n')

    await cmdInit({ yes: false, 'no-llm': true })
    const unchangedCfg = JSON.parse(fs.readFileSync(path.join(tmpDir, '.esc', 'config.json'), 'utf-8'))
    expect(unchangedCfg.projectId).toBe(initialCfg.projectId)
    expect(unchangedCfg.noLlm).toBe(false)

    await cmdInit({ yes: true, 'no-llm': true })
    const reinitCfg = JSON.parse(fs.readFileSync(path.join(tmpDir, '.esc', 'config.json'), 'utf-8'))
    expect(reinitCfg.noLlm).toBe(true)
    expect(fs.readFileSync(path.join(tmpDir, 'AGENTS.md'), 'utf-8')).toBe('# Custom Agents Instructions\n')
    expect(fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf-8')).toBe('# Custom Claude Instructions\n')
  })

  it('supports full built CLI bootstrap: esc init -> doctor -> status -> sync -> verify', () => {
    const cli = path.resolve(origCwd, 'packages/cli/dist/index.mjs')
    fs.cpSync(path.resolve(origCwd, 'fixtures/nextjs-saas'), tmpDir, { recursive: true })

    const run = (args: string[]) =>
      execFileSync(process.execPath, [cli, ...args], { cwd: tmpDir, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] })

    const initOut = run(['init', '--yes', '--no-llm'])
    expect(initOut).toContain('Esc initialized successfully!')
    expect(run(['status'])).toContain('Schema Version: v4')
    expect(run(['doctor'])).toContain('All Esc doctor checks passed successfully!')
    run(['scan', '--full', '--no-llm'])
    run(['sync', '--no-llm'])
    const verifyOut = run(['verify'])
    expect(verifyOut).toContain('Errors: 0')
  })
})

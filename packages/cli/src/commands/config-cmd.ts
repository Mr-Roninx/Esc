import * as fs from 'fs'
import * as path from 'path'
import { loadConfig, saveConfig, Config } from '../config'

const ALLOWED_KEYS: Array<keyof Pick<Config, 'projectId' | 'noLlm' | 'requireApiKey' | 'concurrency'>> = [
  'projectId',
  'noLlm',
  'requireApiKey',
  'concurrency',
]

function redactConfigForDisplay(config: Config): Record<string, unknown> {
  return {
    projectId: config.projectId,
    noLlm: config.noLlm,
    requireApiKey: config.requireApiKey,
    concurrency: config.concurrency,
    databasePath: config.databasePath,
    ledgerPath: config.ledgerPath,
    rulesPath: config.rulesPath,
    apiKey: config.apiKey ? `${config.apiKey.slice(0, 12)}...` : undefined,
  }
}

export async function cmdConfig(
  args: string[] = [],
  options: { json?: boolean; projectRoot?: string } = {}
): Promise<void> {
  const root = options.projectRoot ? path.resolve(options.projectRoot) : process.cwd()
  const sub = args[0] || 'show'

  if (!fs.existsSync(path.join(root, '.esc', 'config.json')) && sub !== 'set') {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  const config = loadConfig({}, root)

  if (sub === 'show' || sub === 'list') {
    const view = redactConfigForDisplay(config)
    if (options.json) {
      console.log(JSON.stringify(view, null, 2))
    } else {
      console.log('=== Esc Configuration ===')
      for (const [k, v] of Object.entries(view)) {
        if (v !== undefined) console.log(`  ${k}: ${String(v)}`)
      }
    }
    return
  }

  if (sub === 'get') {
    const key = args[1]
    if (!key) {
      console.error('Usage: esc config get <key>')
      process.exit(1)
    }
    const view = redactConfigForDisplay(config)
    if (!(key in view)) {
      console.error(`Unknown or unexposed config key: ${key}`)
      process.exit(1)
    }
    console.log(options.json ? JSON.stringify({ [key]: view[key] }) : String(view[key] ?? ''))
    return
  }

  if (sub === 'set') {
    const key = args[1] as keyof Config | undefined
    const rawVal = args[2]
    if (!key || rawVal === undefined) {
      console.error('Usage: esc config set <projectId|noLlm|requireApiKey|concurrency> <value>')
      process.exit(1)
    }
    if (!ALLOWED_KEYS.includes(key as any)) {
      console.error(`Key '${key}' cannot be modified via esc config set. Allowed: ${ALLOWED_KEYS.join(', ')}`)
      process.exit(1)
    }

    const patch: Partial<Config> = {}
    if (key === 'noLlm' || key === 'requireApiKey') {
      if (rawVal !== 'true' && rawVal !== 'false') {
        console.error(`Invalid boolean value '${rawVal}' for ${key}; use 'true' or 'false'.`)
        process.exit(1)
      }
      patch[key] = rawVal === 'true'
    } else if (key === 'concurrency') {
      const n = Number(rawVal)
      if (!Number.isSafeInteger(n) || n < 1 || n > 64) {
        console.error(`Invalid concurrency '${rawVal}'; expected integer between 1 and 64.`)
        process.exit(1)
      }
      patch.concurrency = n
    } else {
      patch.projectId = rawVal.trim()
    }

    const updated = saveConfig(patch, root)
    console.log(`[esc config] Updated ${key}=${String(updated[key])}`)
    return
  }

  console.error(`Unknown config subcommand: ${sub}. Use: show, get, set`)
  process.exit(1)
}

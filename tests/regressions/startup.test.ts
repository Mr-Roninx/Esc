import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { pathToFileURL } from 'url'
import { describe, expect, it } from 'vitest'

const DIST = path.resolve('packages/cli/dist')
const ENTRY = path.join(DIST, 'index.mjs')

/** Every file and package that is loaded before a command is known. */
function loadedAtStart(file = ENTRY, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen
  seen.add(file)
  for (const [, name] of fs.readFileSync(file, 'utf8').matchAll(/^(?:import|export)\b[^'"]*["']([^"'\n]+)["'];?$/gm)) {
    if (name.startsWith('.')) loadedAtStart(path.resolve(path.dirname(file), name), seen)
    else seen.add(name)
  }
  return seen
}

describe('starting Esc', () => {
  it('leaves the servers and login libraries until a command needs them', () => {
    const loaded = [...loadedAtStart()]
    expect(loaded).toContain('better-sqlite3')
    // Not on npm, so an installed copy could not find it
    expect(loaded).not.toContain('@esc/dictionary')
    expect(loaded.filter((name) => /modelcontextprotocol|^jose$|^pino$|^zod/.test(name))).toEqual([])
  })

  it('still gives other programs the servers when they import it', () => {
    const script = `const esc = await import(${JSON.stringify(pathToFileURL(ENTRY).href)})
      console.log(['createMcpServer', 'stdioHandler', 'createEscServer', 'cmdServe', 'cmdQuality', 'CliDispatcher'].map((name) => typeof esc[name]).join())`
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
    expect(output.trim()).toBe(Array(6).fill('function').join())
  })

  it('has a file for every command', () => {
    const missing = fs.readdirSync(DIST).filter((file) => file.endsWith('.mjs')).flatMap((file) =>
      [...fs.readFileSync(path.join(DIST, file), 'utf8').matchAll(/import\("(\.\/[^"]+)"\)/g)]
        .map(([, name]) => name)
        .filter((name) => !fs.existsSync(path.join(DIST, name)))
    )
    expect(missing).toEqual([])
  })
})

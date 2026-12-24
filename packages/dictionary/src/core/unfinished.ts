import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { isRunning } from './file-lock'

const folder = (root: string) => path.join(root, '.esc', 'cache', 'unfinished')

/** Updates that started and did not finish: stopped halfway, or still running. */
export function unfinishedUpdates(root: string): string[] {
  try {
    return fs.readdirSync(folder(root))
  } catch (err: any) {
    if (err?.code === 'ENOENT') return []
    throw err
  }
}

/**
 * Notes that an update started. Call the result once everything is saved: it removes the note, and
 * the ones in `repaired` that no other running program still needs.
 */
export function startUpdate(root: string, repaired: string[]): () => void {
  const note = `${process.pid}-${crypto.randomUUID()}`
  fs.mkdirSync(folder(root), { recursive: true })
  fs.writeFileSync(path.join(folder(root), note), '')
  return () => {
    const ended = repaired.filter((name) => {
      const pid = Number.parseInt(name, 10)
      return pid === process.pid || !isRunning(pid)
    })
    for (const name of [note, ...ended]) fs.rmSync(path.join(folder(root), name), { force: true })
  }
}

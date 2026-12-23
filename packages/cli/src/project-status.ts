import * as fs from 'fs'
import * as path from 'path'
import { currentBranch, fileHash, JsonlStore, Scanner, type FileNode } from '@esc/dictionary'
import type { Config } from './config'

export interface ProjectStatus {
  status: 'synchronized' | 'out_of_date' | 'not_synced'
  /** Null when the project is not in Git. */
  branch: string | null
  /** Null when the project was never synced. */
  lastSync: string | null
}

/** Compares the map with the files on disk. Only files changed since the last sync are read. */
function isUpToDate(projectRoot: string, store: JsonlStore, lastSync: string, ignore?: string[]): boolean {
  const syncedAt = Date.parse(lastSync)
  const mapped = new Map(store.getNodes<FileNode>('file').map((file) => [file.path, file.hash]))
  const onDisk = new Scanner(projectRoot, 1, undefined, ignore).listFiles()
  if (onDisk.length !== mapped.size) return false
  return onDisk.every((file) => {
    const hash = mapped.get(file)
    if (hash === undefined) return false
    const full = path.join(projectRoot, file)
    return fs.statSync(full).mtimeMs <= syncedAt || fileHash(full) === hash
  })
}

export function readProjectStatus(projectRoot: string, config: Config): ProjectStatus {
  const store = new JsonlStore(projectRoot)
  const lastSync = store.getRevisions().at(-1)?.timestamp ?? null
  return {
    status: !lastSync
      ? 'not_synced'
      : isUpToDate(projectRoot, store, lastSync, config.ignore)
        ? 'synchronized'
        : 'out_of_date',
    branch: currentBranch(projectRoot),
    lastSync,
  }
}

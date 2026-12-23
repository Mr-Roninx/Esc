#!/usr/bin/env node
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import { createDefaultDispatcher, startInteractiveShell } from './interface'
import type * as Library from './library'

export * from './interface'

function safeRealpath(targetPath: string): string {
  try {
    return fs.realpathSync(targetPath)
  } catch {
    return path.resolve(targetPath)
  }
}

export const isDirectExecution = (): boolean => {
  if (!process.argv[1]) return false
  try {
    const currentFile = safeRealpath(fileURLToPath(import.meta.url))
    const invokedFile = safeRealpath(process.argv[1])
    if (process.platform === 'win32') {
      if (currentFile.toLowerCase() === invokedFile.toLowerCase()) return true
    } else if (currentFile === invokedFile) {
      return true
    }
    const base = path.basename(invokedFile).toLowerCase()
    return base === 'esc' || base === 'esc.mjs' || base === 'esc.js' || base === 'esc.cmd' || base === 'esc.ps1'
  } catch {
    return false
  }
}

// The servers are large, so they load here only when Esc is imported. As a command, each one loads what it needs.
const library = (isDirectExecution() ? {} : await import('./library')) as typeof Library
export const { createMcpServer, stdioHandler, createEscServer, cmdServe, cmdQuality } = library

async function main() {
  const dispatcher = createDefaultDispatcher()
  const rawArgs = process.argv.slice(2)

  try {
    if (rawArgs.length === 0 && process.stdin.isTTY) {
      await startInteractiveShell(dispatcher)
    } else {
      await dispatcher.dispatch(rawArgs)
    }
  } catch (err) {
    console.error('Fatal CLI Error:', (err as Error).message)
    process.exit(1)
  }
}

export { main }

if (isDirectExecution()) {
  main()
}

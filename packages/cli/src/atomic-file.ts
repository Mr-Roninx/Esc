import * as fs from 'fs'
import { randomUUID } from 'crypto'

function renameWithRetry(src: string, dest: string): void {
  const maxAttempts = 5
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      fs.renameSync(src, dest)
      return
    } catch (err: any) {
      const code = err?.code
      if ((code === 'EPERM' || code === 'EBUSY') && attempt < maxAttempts - 1) {
        const until = Date.now() + 10 * (attempt + 1)
        while (Date.now() < until) { /* brief backoff for Windows AV/indexer handles */ }
        continue
      }
      throw err
    }
  }
}

/** Durable contents and atomic replacement; callers provide a validated destination. */
export function atomicWritePrivateFile(file: string, contents: string): void {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600)
    try {
      fs.writeFileSync(fd, contents, 'utf8')
      fs.fsyncSync(fd)
    } finally { fs.closeSync(fd) }
    renameWithRetry(temporary, file)
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary)
  }
}

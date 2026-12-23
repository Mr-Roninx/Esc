import * as fs from 'fs'

const sleeper = new Int32Array(new SharedArrayBuffer(4))

/**
 * Runs fn while holding a lock file. Waits up to waitMs for another holder; a lock older than
 * staleMs is treated as abandoned. fn must not take the same lock again.
 */
export function withFileLock<T>(
  lockPath: string,
  fn: () => T,
  { waitMs = 2000, staleMs = 10_000 }: { waitMs?: number; staleMs?: number } = {}
): T {
  const deadline = Date.now() + waitMs
  let acquired = false
  while (Date.now() < deadline) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600)
      fs.writeSync(fd, `${process.pid}:${Date.now()}`)
      fs.closeSync(fd)
      acquired = true
      break
    } catch (err: any) {
      // Windows reports EPERM while another process is still deleting the lock
      if (err?.code !== 'EEXIST' && err?.code !== 'EPERM') throw err
      try {
        if (Date.now() - fs.statSync(lockPath).mtimeMs > staleMs) {
          fs.unlinkSync(lockPath)
          continue
        }
      } catch {
        // The holder released it between the two calls
      }
      Atomics.wait(sleeper, 0, 0, 5)
    }
  }
  if (!acquired) throw new Error(`Timed out waiting for ${lockPath}`)
  try {
    return fn()
  } finally {
    try {
      fs.unlinkSync(lockPath)
    } catch {
      // Already removed as abandoned
    }
  }
}

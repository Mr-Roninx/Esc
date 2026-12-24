import * as fs from 'fs'
import * as os from 'os'

const sleeper = new Int32Array(new SharedArrayBuffer(4))

/** True when a program on this computer is still running. */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err: any) {
    // It runs, but belongs to someone else
    return err?.code === 'EPERM'
  }
}

/** What a lock file says about who holds it. */
export const lockOwner = () => `${process.pid}:${Date.now()}:${os.hostname()}`

/** True when the program that took the lock has ended. Another computer's programs can't be checked. */
export function isAbandoned(lockPath: string): boolean {
  const [pid, , host] = fs.readFileSync(lockPath, 'utf-8').split(':')
  return host === os.hostname() && !isRunning(Number(pid))
}

/**
 * Runs fn while holding a lock file. Waits up to waitMs for another holder; a lock older than
 * staleMs, or left by a program that has ended, is treated as abandoned. fn must not take the same lock again.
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
      fs.writeSync(fd, lockOwner())
      fs.closeSync(fd)
      acquired = true
      break
    } catch (err: any) {
      // Windows reports EPERM while another process is still deleting the lock
      if (err?.code !== 'EEXIST' && err?.code !== 'EPERM') throw err
      try {
        if (Date.now() - fs.statSync(lockPath).mtimeMs > staleMs || isAbandoned(lockPath)) {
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

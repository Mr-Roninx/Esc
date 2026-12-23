import * as fs from 'fs'
import * as path from 'path'

/** Finds the .git directory for a folder. A worktree or submodule has a .git file that points to it. */
function findGitDir(startDir: string): string | null {
  for (let dir = path.resolve(startDir); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, '.git')
    if (fs.existsSync(candidate)) {
      if (fs.statSync(candidate).isDirectory()) return candidate
      const target = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(candidate, 'utf-8'))?.[1]
      return target ? path.resolve(dir, target.trim()) : null
    }
    if (path.dirname(dir) === dir) return null
  }
}

/** The checked-out Git branch, a "detached at" label, or null when the folder is not in Git. */
export function currentBranch(projectRoot: string): string | null {
  try {
    const gitDir = findGitDir(projectRoot)
    if (!gitDir) return null
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf-8').trim()
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head)
    if (ref) return ref[1]
    return /^[0-9a-f]{40,64}$/i.test(head) ? `detached at ${head.slice(0, 7)}` : null
  } catch {
    return null // An unreadable .git folder is reported as unknown, never guessed
  }
}

import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'

export interface ScanResult {
  added: string[]
  modified: string[]
  deleted: string[]
  unchanged: string[]
  all: string[]
}

const DEFAULT_IGNORED = new Set([
  'node_modules',
  '.git',
  '.esc',
  'dist',
  'build',
  'ui-dist',
  'out',
  'target',
  'coverage',
  '.next',
  '.svelte-kit',
  '.astro',
  '.turbo',
  '.cache',
  'venv',
  '.venv',
  'env',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  '.dart_tool',
  '.fvm',
  '.gradle',
  '.kotlin',
  '.idea',
  'Pods',
  '.expo',
  'uploads',
  'backups',
])

const IGNORED_FILE_NAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'cargo.lock',
  'poetry.lock',
])

const IGNORED_EXTENSIONS = new Set([
  '.pdf', '.ai', '.eps', '.psd', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico',
  '.woff', '.woff2', '.ttf', '.otf', '.eot', '.zip', '.tar', '.gz', '.7z', '.rar',
  '.sqlite', '.sqlite3', '.db', '.bak', '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm',
  '.pyc', '.pyo', '.map',
])

export class Scanner {
  public concurrency: number
  public projectRoot: string
  public scope?: string
  public customIgnore: Set<string>

  constructor(
    projectRoot: string = process.cwd(),
    concurrency: number = 4,
    scope?: string,
    customIgnore?: string[]
  ) {
    this.projectRoot = path.resolve(projectRoot)
    this.concurrency = concurrency
    this.scope = scope
    this.customIgnore = new Set([...DEFAULT_IGNORED, ...(customIgnore || [])])
  }

  private normalizeScope(scope?: string): string | null {
    if (!scope || scope === '.' || scope === './') return null
    const norm = scope.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '')
    return norm && norm !== '.' ? norm : null
  }

  scan(existingFiles?: Map<string, { hash: string }>, targetFiles?: string[]): ScanResult {
    const added: string[] = []
    const modified: string[] = []
    const deleted: string[] = []
    const unchanged: string[] = []
    let all = this.findFiles(this.projectRoot)
    const normScope = this.normalizeScope(this.scope)

    if (normScope) {
      all = all.filter((f) => f.startsWith(normScope + '/') || f === normScope)
    }

    const targetSet =
      targetFiles && targetFiles.length > 0
        ? new Set(
            targetFiles
              .map((tf) => {
                const abs = path.isAbsolute(tf) ? tf : path.resolve(this.projectRoot, tf)
                return path.relative(this.projectRoot, abs).replace(/\\/g, '/')
              })
              .filter((rel) => Boolean(rel) && !rel.startsWith('..'))
          )
        : null

    const diskFileSet = new Set(all)

    if (existingFiles && existingFiles.size > 0) {
      for (const relPath of all) {
        if (targetSet && !targetSet.has(relPath)) {
          if (existingFiles.has(relPath)) unchanged.push(relPath)
          continue
        }
        const fullPath = path.join(this.projectRoot, relPath)
        const normFullPath = fullPath.replace(/\\/g, '/')
        const currentHash = this.computeHash(fullPath)
        const existing =
          existingFiles.get(relPath) ||
          existingFiles.get(fullPath) ||
          existingFiles.get(normFullPath)

        if (!existing) {
          added.push(relPath)
        } else if (existing.hash !== currentHash) {
          modified.push(relPath)
        } else {
          unchanged.push(relPath)
        }
      }

      // Check for deletions (scoped scans only check deletions within their scope)
      for (const [recordedPath] of existingFiles) {
        const rawRel = path.isAbsolute(recordedPath)
          ? path.relative(this.projectRoot, recordedPath)
          : recordedPath
        const rel = rawRel.replace(/\\/g, '/')

        if (normScope && rel !== normScope && !rel.startsWith(`${normScope}/`)) {
          continue
        }
        if (targetSet && !targetSet.has(rel)) {
          continue
        }

        if (!diskFileSet.has(rel)) {
          deleted.push(rel)
        }
      }
    } else {
      // First scan: everything on disk (within optional targetSet) is considered added
      added.push(...(targetSet ? all.filter((f) => targetSet.has(f)) : all))
    }

    return { added, modified, deleted, unchanged, all }
  }

  /** Relative paths of every file a scan would index, without reading their contents. */
  public listFiles(): string[] {
    return this.findFiles(this.projectRoot)
  }

  private findFiles(dir: string, baseDir: string = dir): string[] {
    const results: string[] = []
    if (!fs.existsSync(dir)) return results

    const entries = fs.readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (this.customIgnore.has(entry.name) || entry.name.startsWith('.')) {
        if (entry.name !== '.env' && entry.name !== '.env.example' && entry.name !== '.github') {
          continue
        }
      }

      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        results.push(...this.findFiles(fullPath, baseDir))
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase()
        if (
          IGNORED_FILE_NAMES.has(lower) ||
          lower.endsWith('.min.js') ||
          lower.endsWith('.min.css') ||
          IGNORED_EXTENSIONS.has(path.extname(lower))
        ) {
          continue
        }
        const rel = path.relative(baseDir, fullPath).replace(/\\/g, '/')
        results.push(rel)
      }
    }

    return results
  }

  public computeHash(filePath: string): string {
    try {
      const content = fs.readFileSync(filePath)
      return crypto.createHash('sha256').update(content).digest('hex')
    } catch {
      return ''
    }
  }
}
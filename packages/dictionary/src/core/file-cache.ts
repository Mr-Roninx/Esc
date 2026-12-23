import * as fs from 'fs'
import * as path from 'path'
import type { FileNode } from '../model/node-types'

interface Saved<T> {
  version: number
  files: Record<string, { hash: string; value: T }>
}

/** Something saved for each file in `.esc/cache`. It can be deleted at any time. */
export class SavedByFile<T> {
  private readonly file: string

  /** Raise `version` when the saved values change shape or meaning. */
  constructor(
    protected readonly root: string,
    name: string,
    private readonly version: number
  ) {
    this.file = path.join(root, '.esc', 'cache', `${name}.json`)
  }

  /** What is remembered, or null when it is missing, damaged or from another version. */
  load(): Saved<T>['files'] | null {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf-8')) as Saved<T>
      return saved.version === this.version ? saved.files : null
    } catch {
      return null
    }
  }

  save(files: Saved<T>['files']): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const temporary = `${this.file}.${process.pid}.tmp`
    fs.writeFileSync(temporary, JSON.stringify({ version: this.version, files } satisfies Saved<T>))
    fs.renameSync(temporary, this.file)
  }
}

/** Remembers what was read from each file, so only changed files are read again. */
export class FileCache<T> extends SavedByFile<T> {
  /** Raise `version` when `read` changes, so every file is read again. */
  constructor(
    root: string,
    name: string,
    version: number,
    private readonly read: (file: string, content: string) => T
  ) {
    super(root, name, version)
  }

  /** Reads the files that changed and returns the result for all of them. */
  refresh(nodes: FileNode[]): Map<string, T> {
    const saved = this.load()
    const files: Saved<T>['files'] = {}
    let fresh = 0
    for (const { path: file, hash } of nodes) {
      const known = saved?.[file]
      if (known?.hash === hash) {
        files[file] = known
        continue
      }
      const fullPath = path.join(this.root, file)
      if (!fs.existsSync(fullPath)) continue
      files[file] = { hash, value: this.read(file, fs.readFileSync(fullPath, 'utf-8')) }
      fresh++
    }
    if (!saved || fresh > 0 || Object.keys(saved).length !== Object.keys(files).length) this.save(files)
    return new Map(Object.entries(files).map(([file, { value }]) => [file, value]))
  }
}

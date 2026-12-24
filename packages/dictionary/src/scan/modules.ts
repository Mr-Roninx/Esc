import * as fs from 'fs'
import * as path from 'path'
import ts from 'typescript'

interface Alias {
  pattern: string
  /** From the root of the project. */
  targets: string[]
}

type FindFile = (candidate: string) => string | null

const CONFIGS = ['tsconfig.json', 'jsconfig.json']
const BUILT = /^(?:dist|lib|build|out|es|esm|cjs)\//

/** Finds what a name such as `@/lib/db` or `@acme/ui` means, from the project's own settings. */
export class ModuleNames {
  private readonly aliases = new Map<string, Alias[]>()
  private packages: Map<string, { dir: string; json: Record<string, unknown> }> | undefined

  constructor(
    private readonly root: string,
    private readonly files: Set<string>,
    private readonly findFile: FindFile
  ) {}

  find(source: string, fromFile: string): string | null {
    for (const { pattern, targets } of this.aliasesFor(path.posix.dirname(fromFile))) {
      const rest = matchPattern(pattern, source)
      if (rest === undefined) continue
      for (const target of targets) {
        const found = this.findFile(path.posix.normalize(target.replace('*', () => rest)))
        if (found) return found
      }
    }
    return this.findInPackages(source)
  }

  /** The names set in the nearest settings file, with the most exact first. */
  private aliasesFor(dir: string): Alias[] {
    const known = this.aliases.get(dir)
    if (known) return known
    const config = CONFIGS.map((name) => path.join(this.root, dir, name)).find((file) => fs.existsSync(file))
    let found = config ? this.readAliases(config) : []
    if (found.length === 0 && dir !== '.') found = this.aliasesFor(path.posix.dirname(dir))
    this.aliases.set(dir, found)
    return found
  }

  private readAliases(config: string, seen = new Set<string>()): Alias[] {
    if (seen.has(config) || !fs.existsSync(config)) return []
    seen.add(config)
    const { config: json } = ts.readConfigFile(config, (file) => fs.readFileSync(file, 'utf-8'))
    if (!json) return []
    // Only the settings are needed, so it is not asked to look for files
    const host: ts.ParseConfigHost = { ...ts.sys, readDirectory: () => [] }
    const { options, projectReferences } = ts.parseJsonConfigFileContent(json, host, path.dirname(config), undefined, config)
    const base = options.baseUrl ?? (options.pathsBasePath as string | undefined) ?? path.dirname(config)
    const inProject = (target: string) => path.relative(this.root, path.resolve(base, target)).replace(/\\/g, '/')

    const aliases = Object.entries(options.paths ?? {}).map(([pattern, targets]) => ({ pattern, targets: targets.map(inProject) }))
    if (options.baseUrl) aliases.push({ pattern: '*', targets: [inProject('*')] })
    if (aliases.length === 0) {
      // A new Vite project keeps its settings in tsconfig.app.json
      return (projectReferences ?? []).flatMap((reference) => {
        const file = ts.resolveProjectReferencePath(reference)
        return path.resolve(file, '..') === path.resolve(config, '..') ? this.readAliases(path.resolve(file), seen) : []
      })
    }
    const exactness = ({ pattern }: Alias) => (pattern.includes('*') ? pattern.indexOf('*') : Infinity)
    return aliases.sort((a, b) => (exactness(a) === exactness(b) ? 0 : exactness(b) - exactness(a)))
  }

  /** `@acme/ui` or `@acme/ui/button`, when the project has a package with that name. */
  private findInPackages(source: string): string | null {
    this.packages ??= this.readPackages()
    const name = source.split('/').slice(0, source.startsWith('@') ? 2 : 1).join('/')
    const found = this.packages.get(name)
    if (!found) return null
    const { dir, json } = found
    const inside = source.slice(name.length + 1)
    const given = exportedAs(json.exports, inside ? `./${inside}` : '.')
    const entries = inside
      ? [...given, `src/${inside}`, inside]
      : [json.source, 'src/index', ...given, json.types, json.module, json.main, 'index']

    for (const entry of entries) {
      if (typeof entry !== 'string') continue
      const file = entry.replace(/^\.\//, '')
      const written = file.replace(/(\.d)?\.[cm]?[jt]sx?$/, '')
      // What is built from `src/button.ts` is named in place of it
      for (const candidate of [file, written, written.replace(BUILT, 'src/'), written.replace(BUILT, '')]) {
        const match = this.findFile(path.posix.join(dir, candidate))
        if (match) return match
      }
    }
    return null
  }

  private readPackages(): Map<string, { dir: string; json: Record<string, unknown> }> {
    const dirs = new Set<string>()
    for (const file of this.files) {
      for (let dir = path.posix.dirname(file); !dirs.has(dir); dir = path.posix.dirname(dir)) dirs.add(dir)
    }
    const packages = new Map<string, { dir: string; json: Record<string, unknown> }>()
    for (const dir of [...dirs].sort()) {
      const file = path.join(this.root, dir, 'package.json')
      if (!fs.existsSync(file)) continue
      const { config: json } = ts.readConfigFile(file, (name) => fs.readFileSync(name, 'utf-8'))
      if (typeof json?.name === 'string' && !packages.has(json.name)) packages.set(json.name, { dir, json })
    }
    return packages
  }
}

/** What `*` stands for, an empty text for an exact match, or undefined when it does not match. */
function matchPattern(pattern: string, source: string): string | undefined {
  const star = pattern.indexOf('*')
  if (star < 0) return pattern === source ? '' : undefined
  const [before, after] = [pattern.slice(0, star), pattern.slice(star + 1)]
  const fits = source.length >= before.length + after.length && source.startsWith(before) && source.endsWith(after)
  return fits ? source.slice(before.length, source.length - after.length) : undefined
}

/** The files `exports` in a package.json gives for a path, whatever the condition. */
function exportedAs(given: unknown, wanted: string): string[] {
  const files = (value: unknown): string[] =>
    typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(files) : []
  if (!given || typeof given !== 'object' || !Object.keys(given).some((key) => key.startsWith('.'))) {
    return wanted === '.' ? files(given) : []
  }
  return Object.entries(given).flatMap(([pattern, value]) => {
    const rest = matchPattern(pattern, wanted)
    return rest === undefined ? [] : files(value).map((file) => file.replace('*', () => rest))
  })
}

import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import ts from 'typescript'
import { SavedByFile } from '../core/file-cache'
import { eachPart, scriptKindOf, type FileUsages } from './usages'

/** One place that uses something the types lead to, such as a method of a class in another file. */
export interface MemberUse {
  by: string | null
  file: string
  name: string
  call: boolean
  line: number
}

export interface FileMembers {
  uses: MemberUse[]
  /** The names, by the part of the file that reads them, for which the types gave every answer. */
  settled: string[]
  /** What the file shows to the files that import it. Absent when nothing does. */
  shape?: string
}

type ModuleFile = (source: string, fromFile: string) => string | null

/** The compiler keeps about fifteen times the size of the code in memory. */
const MOST_CODE = 40_000_000

export const settledKey = (by: string | null, name: string) => `${by ?? ''}\0${name}`

const memberCache = (root: string) => new SavedByFile<FileMembers>(root, 'members', 1)

export const hasMembers = (root: string): boolean => memberCache(root).load() !== null

/**
 * Asks the TypeScript compiler what a method or property belongs to. In
 * `app.get('/', (c) => c.req.param())` nothing in the text says what `c` is, but its type does.
 * An answer is kept until the file changes, or the types of anything it imports do. Packages are
 * not read, so the answers are the same with or without `node_modules`.
 */
export function readMembers(
  root: string,
  files: Map<string, FileUsages>,
  hashes: Map<string, string>,
  moduleFile: ModuleFile
): Map<string, FileMembers> {
  const cache = memberCache(root)
  const saved = cache.load()
  // These change types in files that never import them
  const everywhere = [...files].filter(([file, { global }]) => global || file.endsWith('.d.ts')).map(([file]) => file)
  const imports = new Map<string, string[]>()
  const imported = new Set(everywhere)
  for (const [file, { modules }] of files) {
    const targets = modules.map((source) => moduleFile(source, file)).filter((target) => target !== null && files.has(target))
    imports.set(file, targets as string[])
    for (const target of targets) imported.add(target!)
  }

  const all = hashOf(everywhere)
  const hash = new Map([...files.keys()].map((file) => [file, hashOf([hashes.get(file) ?? '', all, ...imports.get(file)!])]))
  const current = new Map<string, FileMembers>()
  const changed: string[] = []
  for (const [file, value] of hash) {
    const old = saved?.[file]
    if (old?.hash === value && (old.value.shape !== undefined || !imported.has(file))) current.set(file, old.value)
    else changed.push(file)
  }

  if (changed.length > 0) {
    const compiler = new Compiler(root, files, everywhere, moduleFile)
    const read = (list: string[]) => {
      for (const [file, value] of compiler.read(list, imported, hashes)) current.set(file, value)
    }
    read(changed)
    // A file that shows the same types as before changes nothing for the files that import it
    const shown = new Set(changed.filter((file) => imported.has(file) && current.get(file)?.shape !== saved?.[file]?.value.shape))
    const again = everywhere.some((file) => shown.has(file)) ? [...files.keys()] : importersOf(shown, imports)
    const done = new Set(changed)
    read(again.filter((file) => !done.has(file)))
  }
  if (!saved || changed.length > 0 || Object.keys(saved).length !== current.size) {
    cache.save(Object.fromEntries([...current].map(([file, value]) => [file, { hash: hash.get(file)!, value }])))
  }
  return current
}

const hashOf = (parts: string[]): string => crypto.createHash('sha1').update(parts.join('\0')).digest('hex')

/** Every file that reaches one of these through its imports. */
function importersOf(files: Set<string>, imports: Map<string, string[]>): string[] {
  const importers = new Map<string, string[]>()
  for (const [file, targets] of imports) {
    for (const target of targets) importers.set(target, [...(importers.get(target) ?? []), file])
  }
  const reached = new Set(files)
  for (const file of reached) for (const importer of importers.get(file) ?? []) reached.add(importer)
  return [...reached]
}

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.Preserve,
  allowJs: true,
  strict: true,
  experimentalDecorators: true,
  declaration: true,
  emitDeclarationOnly: true,
  removeComments: true,
  noErrorTruncation: true,
  types: [],
}

class Compiler {
  private readonly base: string
  private readonly host: ts.CompilerHost
  private readonly sources = new Map<string, ts.SourceFile>()
  private size = 0

  constructor(
    root: string,
    files: Map<string, FileUsages>,
    private readonly everywhere: string[],
    moduleFile: ModuleFile
  ) {
    this.base = `${path.resolve(root).replace(/\\/g, '/')}/`
    this.host = {
      fileExists: (name) => fs.existsSync(name),
      readFile: (name) => (fs.existsSync(name) ? fs.readFileSync(name, 'utf-8') : undefined),
      getSourceFile: (name, language) => this.source(name, language),
      getDefaultLibFileName: (given) => ts.getDefaultLibFilePath(given),
      getCurrentDirectory: () => this.base,
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
      writeFile: () => {},
      resolveModuleNameLiterals: (literals, containing) =>
        literals.map(({ text }) => {
          const from = this.inProject(containing)
          const file = from && moduleFile(text, from)
          if (!file || !files.has(file)) return { resolvedModule: undefined }
          const extension = /\.d\.[cm]?ts$/.exec(file)?.[0] ?? path.posix.extname(file)
          return { resolvedModule: { resolvedFileName: this.base + file, extension, isExternalLibraryImport: false } }
        }),
    }
  }

  /** What each file uses, and what the imported ones show. */
  read(list: string[], imported: Set<string>, hashes: Map<string, string>): Map<string, FileMembers> {
    // Without an answer from the compiler, any change to the file counts
    const unread = (file: string): FileMembers => ({ uses: [], settled: [], shape: hashes.get(file) ?? '' })
    const read = new Map(list.map((file) => [file, unread(file)]))
    if (list.length === 0) return read

    let program: ts.Program
    try {
      program = ts.createProgram([...new Set([...list, ...this.everywhere])].map((file) => this.base + file), OPTIONS, this.host)
    } catch (err) {
      if (!(err instanceof TooMuchCode)) throw err
      console.warn('[esc] This project is too large to read its types. Some links to methods can be missing.')
      return read
    }

    const checker = program.getTypeChecker()
    const failed: string[] = []
    for (const file of list) {
      const source = program.getSourceFile(this.base + file)
      if (!source) continue
      try {
        const found = readFile(source, checker, (name) => this.inProject(name))
        read.set(file, { ...found, shape: imported.has(file) ? (shapeOf(program, source) ?? hashes.get(file) ?? '') : undefined })
      } catch {
        // The compiler can stop on code it does not understand. The links found by name remain
        failed.push(file)
      }
    }
    if (failed.length > 0) console.warn(`[esc] Could not read the types in ${failed.join(', ')}. Some links to methods can be missing.`)
    return read
  }

  private inProject(name: string): string | undefined {
    return name.startsWith(this.base) ? name.slice(this.base.length) : undefined
  }

  private source(name: string, language: ts.ScriptTarget | ts.CreateSourceFileOptions): ts.SourceFile | undefined {
    const known = this.sources.get(name)
    if (known) return known
    if (!fs.existsSync(name)) return undefined
    const content = fs.readFileSync(name, 'utf-8')
    this.size += content.length
    if (this.size > MOST_CODE) throw new TooMuchCode()
    const file = this.inProject(name)
    const source = ts.createSourceFile(name, content, language, true, file ? scriptKindOf(file) : undefined)
    this.sources.set(name, source)
    return source
  }
}

/** The types a file shows, as its declaration file would say them. Undefined when they cannot be written down. */
function shapeOf(program: ts.Program, source: ts.SourceFile): string | undefined {
  if (source.isDeclarationFile) return undefined
  let text: string | undefined
  const { diagnostics } = program.emit(source, (_, content) => (text = content), undefined, true)
  return text === undefined || diagnostics.length > 0 ? undefined : hashOf([text])
}

class TooMuchCode extends Error {}

function readFile(
  source: ts.SourceFile,
  checker: ts.TypeChecker,
  inProject: (name: string) => string | undefined
): FileMembers {
  const uses = new Map<string, MemberUse>()
  const settled = new Map<string, boolean>()

  const use = (at: ts.Identifier, symbol: ts.Symbol | undefined, by: string | null, call: boolean) => {
    const target = symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    const declarations = target?.declarations ?? []
    const key = settledKey(by, at.text)
    settled.set(key, (settled.get(key) ?? true) && declarations.length > 0)
    for (const declaration of declarations) {
      const file = inProject(declaration.getSourceFile().fileName)
      const name = file && mappedName(declaration)
      if (!file || !name) continue
      const id = `${by ?? ''}\0${file}\0${name}`
      const known = uses.get(id)
      if (known) known.call ||= call
      else uses.set(id, { by, file, name, call, line: source.getLineAndCharacterOfPosition(at.getStart(source)).line + 1 })
    }
  }

  eachPart(source, (part, by) => {
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
        use(node.name, checker.getSymbolAtLocation(node.name), by, ts.isCallExpression(node.parent) && node.parent.expression === node)
      } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && !node.dotDotDotToken) {
        const name = node.propertyName ?? node.name
        if (ts.isIdentifier(name)) {
          use(name, checker.getPropertyOfType(checker.getTypeAtLocation(node.parent), name.text), by, false)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(part)
  })
  return { uses: [...uses.values()], settled: [...settled].filter(([, all]) => all).map(([key]) => key) }
}

/** The name something has on the map: a method of a class, or whatever stands at the top of a file. */
function mappedName(declaration: ts.Declaration): string | undefined {
  const name = (declaration as ts.NamedDeclaration).name
  if (!name || !ts.isIdentifier(name)) return undefined
  const { parent } = declaration
  const isMethod = ts.isMethodDeclaration(declaration) && ts.isClassDeclaration(parent) && ts.isSourceFile(parent.parent)
  const isTop =
    ((ts.isFunctionDeclaration(declaration) || ts.isClassDeclaration(declaration) || ts.isEnumDeclaration(declaration)) &&
      ts.isSourceFile(parent)) ||
    (ts.isVariableDeclaration(declaration) && ts.isSourceFile(parent.parent.parent))
  return isMethod || isTop ? name.text : undefined
}

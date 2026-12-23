import * as path from 'path'
import type { CodeFacts, Declaration, Import, TypeRef } from './facts'
import { languageOf } from './index'

/** A declaration and the file it is in. */
export interface Declared {
  file: string
  item: Declaration
}

/** A type with its names worked out. `class` is missing for one that is not part of the project. */
interface Type {
  name: string
  class?: Declared
  args: Type[]
  /** `super.x` looks past the class itself. */
  fromSuper?: boolean
}
type Bindings = Map<string, Type>

type Value =
  | { is: 'unknown' }
  | { is: 'instance'; type: Type }
  | { is: 'class'; class: Declared }
  | { is: 'function'; declared: Declared; bindings?: Bindings }
  | { is: 'module'; file: string; path: string }

interface Result {
  value: Value
  target?: Declared
}

/** How a name is used. A field, a method and a class can share one. */
type Role = 'value' | 'call' | 'type'

/** Files that belong together, and the names each of them can use without an import. */
type Group = Map<string, Declared[]>

const UNKNOWN: Type = { name: '?', args: [] }
const EXTERNAL: Result = { value: { is: 'instance', type: { name: 'external', args: [] } } }
const NOTHING: Result = { value: { is: 'unknown' } }

/** Functions of lists and the like that give back one of the items, or the same kind of list. */
const GIVES_ITEM = new Set(
  ('first last single get getValue firstOrNull lastOrNull singleOrNull getOrNull find next poll peek pop remove removeLast removeFirst ' +
    'elementAt orElse orElseThrow orElseGet firstWhere lastWhere getFirst getLast element take put join result value').split(' ')
)
const GIVES_SAME = new Set(
  ('filter where sorted sortedBy sortedWith toList toSet toMutableList stream iterator values reversed distinct skip limit filterNot ' +
    'copy asSequence asIterable collect subList takeWhile dropLast drop take asReversed of whenComplete then').split(' ')
)
/** Names so common that finding one method called this says nothing. */
const COMMON = new Set(
  ('get set add put remove clear close open read write run start stop call apply accept test size length isEmpty contains equals hashCode ' +
    'toString compareTo iterator next append insert pop push update keys values items join split strip format index count sort copy send ' +
    'find first last map filter forEach reduce then listen cancel complete wait notify of name value type key data init build create execute ' +
    'encode decode flush print log debug info warn warning error lower upper replace startswith endswith match group sub search submit ' +
    'cause message path exists mkdir delete load save dispose lock unlock acquire release done result exception stream list setState').split(' ')
)

/** Works out what the names in Python, Go, Java, Kotlin and Dart files stand for. */
export class CodeResolver {
  private readonly groups = new Map<string, Group>()
  private readonly groupOf = new Map<string, string>()
  private readonly members = new Map<string, Group>()
  private readonly classes = new Map<string, Declared>()
  private readonly libraryOf = new Map<string, string>()
  private readonly results = new Map<string, Array<Result | undefined>>()
  private readonly methodOwners = new Map<string, Declared[]>()
  private readonly extensions = new Map<string, Declared[]>()
  private readonly goFolders = new Map<string, string>()
  private readonly found = new Map<string, string | null>()

  constructor(
    private readonly files: Map<string, CodeFacts>,
    private readonly resolveImport: (source: string, fromFile: string) => string[]
  ) {
    for (const [file, facts] of files) {
      if (languageOf(file) !== 'dart') continue
      for (const part of facts.parts) {
        const target = path.posix.join(path.posix.dirname(file), part)
        if (files.has(target)) this.libraryOf.set(target, file)
      }
    }
    for (const [file, facts] of files) {
      const key = this.keyOf(file, facts)
      this.groupOf.set(file, key)
      const group = this.groups.get(key) ?? new Map<string, Declared[]>()
      this.groups.set(key, group)
      for (const item of facts.declarations) {
        const declared = { file, item }
        if (item.owner) {
          const owner = this.memberKey(file, item.owner)
          const members = this.members.get(owner) ?? new Map<string, Declared[]>()
          this.members.set(owner, members)
          push(members, item.name, declared)
          if (item.kind === 'method') push(this.methodOwners, item.name, declared)
        } else if (!item.outer) push(group, item.name, declared)
        if (isClass(item) && !this.classes.has(`${file}#${item.name}`)) this.classes.set(`${file}#${item.name}`, declared)
        if (item.outer) {
          const owner = this.memberKey(file, item.outer)
          const members = this.members.get(owner) ?? new Map<string, Declared[]>()
          this.members.set(owner, members)
          push(members, item.name, declared)
        }
        if (item.extends && !isClass(item)) push(this.extensions, item.name, declared)
      }
      // Dart: what `extension on Type` adds
      for (const item of facts.declarations) {
        if (!item.extends || !isClass(item)) continue
        for (const member of facts.declarations) if (member.owner === item.name) push(this.extensions, member.name, { file, item: member })
      }
    }
  }

  /** What the value at this place in a file refers to, if it is part of the project. */
  target(file: string, value: number, called: boolean): Declared | undefined {
    return this.evaluate(file, value, called ? 'call' : 'value').target
  }

  private keyOf(file: string, facts: CodeFacts): string {
    const language = languageOf(file)
    if (language === 'go') {
      const folder = path.posix.dirname(file)
      if (!facts.package.endsWith('_test')) this.goFolders.set(folder, facts.package)
      return `go:${folder}:${facts.package}`
    }
    if (language === 'java' || language === 'kotlin') return `jvm:${facts.package}`
    return this.libraryOf.get(file) ?? file
  }
  private memberKey(file: string, owner: string): string {
    return `${languageOf(file) === 'go' ? this.groupOf.get(file) : file}#${owner}`
  }

  // Values

  private evaluate(file: string, id: number, role: Role): Result {
    let results = this.results.get(file)
    if (!results) this.results.set(file, (results = []))
    const at = id * 2 + (role === 'call' ? 1 : 0)
    const known = results[at]
    if (known) return known
    results[at] = NOTHING // A value that depends on itself
    return (results[at] = this.work(file, id, role))
  }

  private work(file: string, id: number, role: Role): Result {
    const expr = this.files.get(file)!.exprs[id]
    switch (expr.k) {
      case 'unknown':
        return NOTHING
      case 'type':
        return instance(this.type(file, expr.t))
      case 'self':
      case 'super': {
        const owner = this.classNamed(file, expr.owner)
        return owner ? instance({ ...own(owner), fromSuper: expr.k === 'super' }) : NOTHING
      }
      case 'name': {
        for (const place of expr.inside ?? []) {
          const type = typeof place === 'number' ? this.typeOf(this.evaluate(file, place, 'value').value) : this.ownType(file, place)
          const member = type && this.member(type, expr.n, role)
          if (member) return this.use(member.declared, member.bindings)
          const getter = type && this.javaGetter(file, type, expr.n)
          if (getter) return getter
          const added = typeof place === 'number' && type ? this.extension(file, type, expr.n, role) : undefined
          if (added) return added
        }
        return this.named(file, expr.n, role) ?? EXTERNAL
      }
      case 'member':
        return this.memberOf(file, this.evaluate(file, expr.of, 'value').value, expr.n, role)
      case 'call':
        return { value: this.call(this.evaluate(file, expr.of, 'call').value) }
      case 'awaited': {
        const type = this.typeOf(this.evaluate(file, expr.of, 'value').value)
        return type ? instance(/^(?:Future|FutureOr|Stream)$/.test(type.name) ? (type.args[0] ?? UNKNOWN) : type) : NOTHING
      }
      case 'item': {
        const { value } = this.evaluate(file, expr.of, 'value')
        if (value.is === 'class') return { value }
        const type = this.typeOf(value)
        if (!type) return NOTHING
        if (type.class) return this.itemOf(type)
        return type.name === 'external' || type.name === 'String' || type.name === 'number' ? EXTERNAL : instance(type.args[type.args.length - 1] ?? UNKNOWN)
      }
      case 'nth': {
        const type = this.typeOf(this.evaluate(file, expr.of, 'value').value)
        if (!type) return NOTHING
        return type.name === '()' ? instance(type.args[expr.i] ?? UNKNOWN) : expr.i === 0 ? instance(type) : EXTERNAL
      }
    }
  }

  private itemOf(type: Type): Result {
    for (const name of ['__iter__', '__getitem__', 'iterator', 'get', '[]']) {
      const member = this.member(type, name, 'call')
      if (!member) continue
      const result = this.typeOf(this.call(this.use(member.declared, member.bindings).value))
      if (result && !result.class && result.args.length > 0) return instance(result.args[0])
      if (result && name !== '__iter__' && name !== 'iterator') return instance(result)
    }
    return NOTHING
  }

  /** The value of a declaration that a name refers to. */
  private use(target: Declared, bindings?: Bindings): Result {
    const { item, file } = target
    if (isClass(item)) return { value: { is: 'class', class: target }, target }
    if (item.kind === 'type') {
      const type = item.type && this.type(file, item.type)
      return { value: type?.class && type.args.length === 0 ? { is: 'class', class: type.class } : { is: 'class', class: target }, target }
    }
    if ((item.kind === 'method' || item.kind === 'function') && !item.getter) return { value: { is: 'function', declared: target, bindings }, target }
    return { value: this.given(target, bindings), target }
  }

  /** What a variable holds, or what a function gives back. */
  private given({ file, item }: Declared, bindings?: Bindings): Value {
    if (item.type) return { is: 'instance', type: this.type(file, item.type, bindings, item.owner) }
    if (!item.value) return { is: 'unknown' }
    return this.evaluate(file, item.value, 'value').value
  }

  private call(value: Value): Value {
    if (value.is === 'function') return this.given(value.declared, value.bindings)
    if (value.is === 'class') {
      const { item, file } = value.class
      if (item.kind === 'type' && item.type) return { is: 'instance', type: this.type(file, item.type) }
      return { is: 'instance', type: { name: item.name, class: value.class, args: [] } }
    }
    if (value.is === 'instance' && value.type.name === 'Function' && !value.type.class) {
      return value.type.args[0] ? { is: 'instance', type: value.type.args[0] } : { is: 'unknown' }
    }
    return value
  }

  private typeOf(value: Value): Type | undefined {
    if (value.is === 'instance') return value.type.name === '?' ? undefined : value.type
    if (value.is === 'class') return own(value.class)
    // Kotlin and Dart read a property without brackets; elsewhere this is the function itself
    return undefined
  }

  // Members

  private memberOf(file: string, base: Value, name: string, role: Role): Result {
    if (base.is === 'module') return this.inModule(base, name, role) ?? EXTERNAL
    if (base.is === 'function') return EXTERNAL
    if (base.is === 'unknown') return this.onlyOne(file, name, role)
    const type = this.typeOf(base)
    if (!type) return this.onlyOne(file, name, role)
    if (type.class) {
      const member = this.member(type, name, role)
      if (member) return this.use(member.declared, member.bindings)
    }
    const added = this.extension(file, type, name, role)
    if (added) return added
    const getter = this.javaGetter(file, type, name)
    if (getter) return getter
    if (base.is === 'class' && type.class?.item.kind === 'enum' && name === 'values') return instance({ name: 'List', args: [type] })
    if (!type.class && type.args.length > 0) {
      if (GIVES_ITEM.has(name)) return instance(type.args[type.args.length - 1])
      if (GIVES_SAME.has(name)) return instance(type)
      return NOTHING
    }
    return EXTERNAL
  }

  /** `user.name` in Kotlin calls getName() of a Java class. */
  private javaGetter(file: string, type: Type, name: string): Result | undefined {
    if (!type.class || languageOf(file) !== 'kotlin') return undefined
    const upper = name[0].toUpperCase() + name.slice(1)
    const getter = this.member(type, `get${upper}`, 'call') ?? (name.startsWith('is') ? this.member(type, name, 'call') : undefined)
    if (!getter?.declared.file.endsWith('.java')) return undefined
    return { value: this.given(getter.declared, getter.bindings), target: getter.declared }
  }

  /** Looks for a member in a class, and then in the ones it is built on. */
  private member(type: Type, name: string, role: Role, seen = new Set<string>()): { declared: Declared; bindings: Bindings } | undefined {
    const owner = type.class
    if (!owner) return undefined
    const key = this.memberKey(owner.file, owner.item.name)
    if (seen.has(key)) return undefined
    seen.add(key)
    const bindings: Bindings = new Map((owner.item.generics ?? []).map((generic, i) => [generic, type.args[i] ?? UNKNOWN]))
    const own = type.fromSuper ? undefined : pick(this.members.get(key)?.get(name), role)
    if (own) return { declared: own, bindings }
    if (owner.item.kind === 'type' && owner.item.type) {
      return this.member(this.type(owner.file, owner.item.type, bindings), name, role, seen)
    }
    for (const ref of owner.item.supers ?? []) {
      const found = this.member(this.type(owner.file, ref, bindings, owner.item.outer), name, role, seen)
      if (found) return found
    }
    return undefined
  }

  private extension(file: string, type: Type, name: string, role: Role): Result | undefined {
    const candidates = (this.extensions.get(name) ?? []).filter((declared) => {
      const added = declared.item.extends ?? this.classNamed(declared.file, declared.item.owner!)?.item.extends
      if (!added || !this.isVisible(file, declared)) return false
      if (added.n === '?' || added.n.startsWith("'")) return true
      const target = this.type(declared.file, added)
      return target.class ? type.class !== undefined && this.isA(type, target.class) : !type.class && (sameName(type.name, target.name) || (type.name === 'external' && languageOf(file) === 'kotlin' && !COMMON.has(name)))
    })
    const found = pick(candidates, role)
    return found && this.use(found)
  }

  private isA(type: Type, wanted: Declared, seen = new Set<Declared>()): boolean {
    if (!type.class || seen.has(type.class)) return false
    seen.add(type.class)
    if (type.class.item === wanted.item) return true
    return (type.class.item.supers ?? []).some((ref) => this.isA(this.type(type.class!.file, ref), wanted, seen))
  }

  /** Without a type, a method is only certain when a single class this file can see has it. */
  private onlyOne(file: string, name: string, role: Role): Result {
    if (COMMON.has(name) || role !== 'call') return NOTHING
    const candidates = (this.methodOwners.get(name) ?? []).filter((declared) => this.isVisible(file, declared))
    const owners = new Set(candidates.map(({ file, item }) => this.memberKey(file, item.owner!)))
    return owners.size === 1 ? this.use(candidates[0]) : NOTHING
  }

  private isVisible(file: string, declared: Declared): boolean {
    return this.groupOf.get(file) === this.groupOf.get(declared.file) || this.near(file).has(declared.file)
  }
  private readonly nearby = new Map<string, Set<string>>()
  /** The project files a file imports. */
  private near(file: string): Set<string> {
    const known = this.nearby.get(file)
    if (known) return known
    const near = new Set<string>()
    this.nearby.set(file, near)
    const language = languageOf(file)
    for (const item of this.importsOf(file)) {
      if (language === 'java' || language === 'kotlin') {
        const group = this.groups.get(`jvm:${item.from}`)
        const found = item.name === '*' ? [...(group?.values() ?? [])].flat() : [...(group?.get(item.name!) ?? [])]
        for (const declared of found) near.add(declared.file)
        const owner = this.qualified(item.from)
        if (owner) near.add(owner.file)
      } else if (language === 'go') {
        const folder = this.goFolder(item.from, file)
        if (folder) for (const [other, key] of this.groupOf) if (key === `go:${folder}:${this.goFolders.get(folder)}`) near.add(other)
      } else {
        const target = this.moduleFile(item.from, file)
        const inner = language === 'python' && item.name ? this.moduleFile(joinModule(item.from, item.name), file) : null
        for (const each of [target, inner]) if (each) for (const other of this.passedOn(each)) near.add(other)
      }
    }
    return near
  }
  private passedOn(file: string, seen = new Set<string>()): Set<string> {
    if (seen.has(file)) return seen
    seen.add(file)
    const isPackage = file.endsWith('/__init__.py')
    for (const [part, library] of this.libraryOf) if (library === file) seen.add(part)
    for (const item of this.files.get(file)?.imports ?? []) {
      const target = item.exported || isPackage ? this.moduleFile(item.from, file) : null
      if (target) this.passedOn(target, seen)
    }
    return seen
  }

  // Names

  private importsOf(file: string): Import[] {
    return this.files.get(this.libraryOf.get(file) ?? file)?.imports ?? []
  }

  private classNamed(file: string, name: string): Declared | undefined {
    return this.classes.get(`${file}#${name}`) ?? this.groups.get(this.groupOf.get(file)!)?.get(name)?.find(({ item }) => isClass(item) || item.kind === 'type')
  }
  private ownType(file: string, name: string): Type | undefined {
    const owner = this.classNamed(file, name)
    return owner && own(owner)
  }

  /** What a name means in a file, when it is not a local variable or a member. */
  private named(file: string, name: string, role: Role): Result | undefined {
    if (name.startsWith('import ')) return this.module(name.slice(7), file)
    const language = languageOf(file)
    const imports = this.importsOf(file)
    const own = pick(this.groups.get(this.groupOf.get(file)!)?.get(name), role, file)
    const inFile = this.classes.get(`${file}#${name}`)

    if (language === 'java' || language === 'kotlin') {
      if (inFile) return this.use(inFile)
      const direct = imports.filter((item) => item.name !== '*' && (item.as ?? item.name) === name)
      for (const item of direct) {
        const found = this.inPackage(item.from, item.name!, role)
        if (found) return this.use(found)
      }
      if (direct.length > 0) return EXTERNAL
      if (own) return this.use(own)
      for (const item of imports) {
        const found = item.name === '*' && this.inPackage(item.from, name, role)
        if (found) return this.use(found)
      }
      return undefined
    }
    if (own) return this.use(own)
    if (inFile && language !== 'python') return this.use(inFile)

    if (language === 'go') {
      for (const item of imports) {
        const folder = this.goFolder(item.from, file)
        if (item.name === '*') {
          const found = folder && pick(this.goGroup(folder)?.get(name), role)
          if (found) return this.use(found)
        } else if ((item.as ?? (folder && this.goFolders.get(folder)) ?? goPackageName(item.from)) === name) {
          return folder ? { value: { is: 'module', file: `${folder}/`, path: item.from } } : EXTERNAL
        }
      }
      return undefined
    }
    if (language === 'dart') {
      const prefixed = imports.filter((item) => item.as === name)
      if (prefixed.length > 0) {
        const target = prefixed.map((item) => this.moduleFile(item.from, file)).find(Boolean)
        return target ? { value: { is: 'module', file: target, path: '' } } : EXTERNAL
      }
      const found = this.dartImport(file, imports, name, role)
      return found && this.use(found)
    }
    // Python: the last import of a name wins
    for (let i = imports.length - 1; i >= 0; i--) {
      const item = imports[i]
      if (item.name === '*') {
        const target = this.moduleFile(item.from, file)
        const found = target && target !== file && !name.startsWith('_') ? this.named(target, name, role) : undefined
        if (found) return found
      } else if (item.name) {
        if ((item.as ?? item.name) === name) return this.pythonImport(item, file, role)
      } else if (item.as ? item.as === name : item.from.split('.')[0] === name) {
        return this.module(item.as ? item.from : name, file)
      }
    }
    return undefined
  }

  private readonly dartNames = new Map<string, Declared | undefined>()
  /** Files in one library import the same, and most names are looked up many times. */
  private dartImport(file: string, imports: Import[], name: string, role: Role): Declared | undefined {
    const key = `${this.libraryOf.get(file) ?? file}\0${name}\0${role}`
    if (this.dartNames.has(key)) return this.dartNames.get(key)
    let found: Declared | undefined
    for (const item of imports) {
      if (item.as || item.exported || !shows(item, name)) continue
      const target = this.moduleFile(item.from, file)
      found = (target && this.exportedBy(target, name, role)) || undefined
      if (found) break
    }
    this.dartNames.set(key, found)
    return found
  }

  private pythonImport(item: Import, file: string, role: Role): Result {
    const target = this.moduleFile(item.from, file)
    const found = target && target !== file ? this.guarded(target, item.name!, () => this.named(target, item.name!, role)) : undefined
    if (found && found !== EXTERNAL) return found
    const inner = this.moduleFile(joinModule(item.from, item.name!), file)
    return inner ? { value: { is: 'module', file: inner, path: joinModule(item.from, item.name!) } } : EXTERNAL
  }
  private readonly busy = new Set<string>()
  /** Two files can import a name from each other. */
  private guarded(file: string, name: string, read: () => Result | undefined): Result | undefined {
    const key = `${file}#${name}`
    if (this.busy.has(key)) return undefined
    this.busy.add(key)
    try {
      return read()
    } finally {
      this.busy.delete(key)
    }
  }

  private inModule(base: { file: string; path: string }, name: string, role: Role): Result | undefined {
    if (base.file.endsWith('/')) {
      const found = pick(this.goGroup(base.file.slice(0, -1))?.get(name), role)
      return found && this.use(found)
    }
    if (languageOf(base.file) === 'dart') {
      const found = this.exportedBy(base.file, name, role)
      return found && this.use(found)
    }
    const found = this.files.has(base.file) ? this.guarded(base.file, name, () => this.named(base.file, name, role)) : undefined
    return found && found !== EXTERNAL ? found : (this.module(joinModule(base.path, name), base.file) ?? undefined)
  }

  private exportedBy(file: string, name: string, role: Role, seen = new Set<string>()): Declared | undefined {
    if (seen.has(file) || name.startsWith('_')) return undefined
    seen.add(file)
    const own = pick(this.groups.get(this.groupOf.get(file) ?? '')?.get(name), role)
    if (own) return own
    for (const item of this.importsOf(file)) {
      const target = item.exported && shows(item, name) ? this.moduleFile(item.from, file) : null
      const found = target && this.exportedBy(target, name, role, seen)
      if (found) return found
    }
    return undefined
  }

  /** `com.shop.Order`, or `com.shop.Order.Line` */
  private qualified(name: string): Declared | undefined {
    const cut = name.lastIndexOf('.')
    if (cut < 0) return undefined
    return this.inPackage(name.slice(0, cut), name.slice(cut + 1), 'type')
  }
  private inPackage(from: string, name: string, role: Role): Declared | undefined {
    const group = this.groups.get(`jvm:${from}`)
    if (group) return pick(group.get(name), role)
    const owner = this.qualified(from)
    return owner && this.member(own(owner), name, role)?.declared
  }

  // Types

  private type(file: string, ref: TypeRef, bindings?: Bindings, owner?: string): Type {
    if (ref.n === '?') return UNKNOWN
    if (ref.n.startsWith("'")) return bindings?.get(ref.n.slice(1)) ?? UNKNOWN
    const args = (ref.a ?? []).map((arg) => this.type(file, arg, bindings, owner))
    const [first, ...rest] = ref.n.split('.')
    let result = (owner ? this.nested(file, owner, first) : undefined) ?? this.typeNamed(file, first)
    for (const name of rest) {
      if (!result) break
      result = this.memberOf(file, result.value, name, 'type')
    }
    // `com.shop.Order` written out in full
    if (!result && rest.length > 0) {
      const found = this.qualified(ref.n)
      if (found) result = this.use(found)
    }
    if (result?.value.is !== 'class') return { name: ref.n, args }
    const found = result.value.class
    if (found.item.kind === 'type' && found.item.type) {
      const generics: Bindings = new Map((found.item.generics ?? []).map((generic, i) => [generic, args[i] ?? UNKNOWN]))
      const key = `type ${found.file}#${found.item.name}`
      const real = this.busy.has(key) ? undefined : this.typeOnce(key, () => this.type(found.file, found.item.type!, generics))
      // Go can add methods to `type Names []string`
      return languageOf(file) === 'go' && !real?.class ? { name: found.item.name, class: found, args: real?.args ?? [] } : (real ?? UNKNOWN)
    }
    return { name: found.item.name, class: found, args }
  }
  /** The class with this name, and not a variable that is called the same. */
  private typeNamed(file: string, name: string): Result | undefined {
    if (languageOf(file) !== 'python') return this.named(file, name, 'type')
    // In Python a variable can hold a class
    return this.guarded(file, `type ${name}`, () => this.named(file, name, 'type'))
  }
  private typeOnce(key: string, read: () => Type): Type {
    this.busy.add(key)
    try {
      return read()
    } finally {
      this.busy.delete(key)
    }
  }
  private nested(file: string, owner: string, name: string): Result | undefined {
    const found = this.members.get(this.memberKey(file, owner))?.get(name)?.find(({ item }) => isClass(item))
    return found && this.use(found)
  }

  // Files

  private module(name: string, file: string): Result {
    const target = this.moduleFile(name, file)
    // `import a.b` also makes `a` a name, even without a file of its own
    return target
      ? { value: { is: 'module', file: target, path: name } }
      : this.folderExists(name, file)
        ? { value: { is: 'module', file: `${name}?.py`, path: name } }
        : EXTERNAL
  }
  private folderExists(name: string, file: string): boolean {
    return !name.startsWith('.') && this.pythonPlaces(name, file).some((place) => this.folders().has(place))
  }
  private allFolders?: Set<string>
  private folders(): Set<string> {
    if (!this.allFolders) {
      this.allFolders = new Set()
      for (const file of this.files.keys()) {
        for (let folder = path.posix.dirname(file); folder !== '.' && !this.allFolders.has(folder); folder = path.posix.dirname(folder)) {
          this.allFolders.add(folder)
        }
      }
    }
    return this.allFolders
  }

  /** Where a Python module can be: next to the importing file, or below any folder above it. */
  private pythonPlaces(name: string, file: string): string[] {
    const relative = name.replace(/\./g, '/')
    const places: string[] = []
    let folder = path.posix.dirname(file)
    for (;;) {
      places.push(path.posix.join(folder, relative), path.posix.join(folder, 'src', relative))
      if (folder === '.' || folder === '/') return places
      folder = path.posix.dirname(folder)
    }
  }

  private moduleFile(source: string, file: string): string | null {
    const key = `${path.posix.dirname(file)}\0${source}`
    let found = this.found.get(key)
    if (found === undefined) {
      found = this.findModule(source, file)
      this.found.set(key, found)
    }
    return found
  }
  private findModule(source: string, file: string): string | null {
    if (languageOf(file) === 'dart') {
      if (source.startsWith('dart:')) return null
      if (!source.includes(':')) {
        const near = path.posix.join(path.posix.dirname(file), source)
        return this.files.has(near) ? near : null
      }
      return this.resolveImport(source, file).find((target) => this.files.has(target)) ?? null
    }
    const dots = /^\.*/.exec(source)![0].length
    let places: string[]
    if (dots > 0) {
      let folder = path.posix.dirname(file)
      for (let i = 1; i < dots; i++) folder = path.posix.dirname(folder)
      places = [path.posix.join(folder, source.slice(dots).replace(/\./g, '/'))]
    } else places = this.pythonPlaces(source, file)
    for (const place of places) {
      for (const candidate of [`${place}.py`, `${place}/__init__.py`]) if (this.files.has(candidate)) return candidate
    }
    return null
  }

  private goFolder(source: string, file: string): string | null {
    const key = `go\0${source}`
    let folder = this.found.get(key)
    if (folder === undefined) {
      const target = this.resolveImport(source, file)[0]
      folder = target ? path.posix.dirname(target) : null
      this.found.set(key, folder)
    }
    return folder
  }
  private goGroup(folder: string): Group | undefined {
    return this.groups.get(`go:${folder}:${this.goFolders.get(folder)}`)
  }
}

function push(map: Map<string, Declared[]>, name: string, declared: Declared): void {
  const list = map.get(name)
  if (list) list.push(declared)
  else map.set(name, [declared])
}
function isClass(item: Declaration): boolean {
  return item.kind === 'class' || item.kind === 'interface' || item.kind === 'enum'
}
function own(owner: Declared): Type {
  return { name: owner.item.name, class: owner, args: [] }
}
function instance(type: Type): Result {
  return type.name === '?' ? NOTHING : { value: { is: 'instance', type } }
}
function shows(item: Import, name: string): boolean {
  return item.name === '*' && (!item.show || item.show.includes(name)) && !item.hide?.includes(name)
}
function joinModule(from: string, name: string): string {
  return from.endsWith('.') || from === '' ? from + name : `${from}.${name}`
}
function sameName(a: string, b: string): boolean {
  return a === b || (/List$/.test(a) && /List$|^Iterable$|^Collection$/.test(b))
}
/** `github.com/shop/orders/v2` is used as `orders`. */
function goPackageName(from: string): string {
  const parts = from.split('/')
  const last = parts.pop()!
  return (/^v\d+$/.test(last) && parts.length > 0 ? parts.pop()! : last).replace(/^go-|\.go$|\.v\d+$/g, '')
}
/** A class can have a field and a method with the same name. A call means the method. */
function pick(list: Declared[] | undefined, role: Role, file?: string): Declared | undefined {
  if (role === 'type' && list?.length && languageOf(list[0].file) !== 'python') list = list.filter(({ item }) => isClass(item) || item.kind === 'type')
  const isFunction = ({ item }: Declared) => item.kind === 'method' || item.kind === 'function'
  // Java keeps the two apart: `total` is never the method, and `total()` never the field
  if (role !== 'type' && list?.length && languageOf(list[0].file) === 'java') {
    list = list.filter((declared) => isClass(declared.item) || isFunction(declared) === (role === 'call'))
  }
  if (!list || list.length < 2) return list?.[0]
  // A property that can also be set: `self.name = x` is not a second one
  const getter = list.find(({ item }) => item.getter)
  if (getter && role === 'value') return getter
  const fitting = list.filter((declared) => isFunction(declared) === (role === 'call'))
  const best = fitting.length > 0 ? fitting : list
  return best.find((declared) => declared.file === file) ?? best[0]
}

import type { CodeFacts, Declaration, Expr, Import, TypeRef } from './facts'
import { matchBrackets, tokenize, type Language, type Token } from './tokens'

interface Scope {
  end: number
  names: Map<string, number>
  /** Kotlin: the value that `this` is inside `x.apply { }`. */
  receiver?: number
}

export interface ParsedType {
  ref: TypeRef
  next: number
}

export interface Chain {
  value: number
  next: number
}

interface DeclareOptions extends Partial<Omit<Declaration, 'name' | 'kind' | 'line' | 'endLine' | 'signature'>> {
  /** Where the header ends, for the signature. */
  header?: number
}

const END: Token = { kind: 'punct', text: '', line: 0, start: 0, end: 0 }

/**
 * What the readers of all languages share: scopes, types and chains such as `this.store.find(x).save()`.
 * Each language adds how it declares things. A name that belongs to a local variable never counts as
 * a use of something with the same name elsewhere.
 */
export abstract class CodeReader {
  protected readonly tokens: Token[]
  protected readonly match: Int32Array
  protected readonly imports: Import[] = []
  protected readonly parts: string[] = []
  protected package = ''
  private readonly declarations: Declaration[] = []
  private readonly exprs: Expr[] = [{ k: 'unknown' }]
  private readonly uses: CodeFacts['uses'] = []
  private readonly useOf = new Map<number, number>()
  private readonly chains = new Map<number, Chain>()
  private readonly scopes: Scope[] = []
  /** The classes around the current place, the innermost last. */
  protected readonly owners: string[] = []
  private readonly generics: Array<Map<string, string>> = []
  /** The use recorded for the type name at each place. */
  private readonly usedTypes = new Map<number, number>()
  protected by: string | null = null
  /** What an untyped lambda parameter most likely is: an item of the list the lambda is given to. */
  protected lambdaItem = 0

  protected abstract readonly keywords: Set<string>
  /** Handles a declaration at this place, and returns where to go on. */
  protected abstract statement(at: number, end: number): number | undefined
  protected abstract readFile(): void

  constructor(
    protected readonly code: string,
    protected readonly language: Language
  ) {
    this.tokens = tokenize(code, language)
    this.match = matchBrackets(this.tokens)
  }

  read(): CodeFacts {
    this.readFile()
    return {
      package: this.package,
      imports: this.imports,
      parts: this.parts,
      declarations: this.declarations,
      exprs: this.exprs,
      uses: this.uses,
    }
  }

  // Looking at the text

  protected at(i: number): Token {
    return this.tokens[i] ?? END
  }
  protected is(i: number, ...texts: string[]): boolean {
    const token = this.at(i)
    return token.kind !== 'string' && texts.includes(token.text)
  }
  /** A name that is not a word of the language. */
  protected isName(i: number): boolean {
    const token = this.at(i)
    return token.kind === 'name' && !this.keywords.has(token.text)
  }
  protected close(i: number): number {
    const at = this.match[i]
    return at < 0 ? this.tokens.length : at
  }
  /** The first of these signs that is not inside brackets. */
  protected find(i: number, end: number, ...texts: string[]): number {
    while (i < end) {
      if (this.is(i, ...texts)) return i
      i = this.is(i, '(', '[', '{', '${') ? this.close(i) + 1 : i + 1
    }
    return end
  }
  /** Where an expression without brackets around it stops. */
  protected expressionEnd(i: number, end: number): number {
    return this.find(i, end, ',', ')', ']', '}', ';', '$}')
  }

  // Values

  protected expr(expr: Expr): number {
    return this.exprs.push(expr) - 1
  }
  protected typed(ref: TypeRef | undefined): number {
    return ref ? this.expr({ k: 'type', t: ref }) : 0
  }
  private use(value: number, i: number): number {
    this.useOf.set(value, this.uses.length)
    this.uses.push({ by: this.by, value, call: false, line: this.at(i).line })
    return value
  }

  // Scopes

  protected inScope<T>(end: number, read: () => T, receiver?: number): T {
    this.scopes.push({ end, names: new Map(), receiver })
    const depth = this.scopes.length
    try {
      return read()
    } finally {
      this.scopes.length = depth - 1
    }
  }
  protected pushScope(end: number): void {
    this.scopes.push({ end, names: new Map() })
  }
  protected popScope(): void {
    this.scopes.pop()
  }
  protected declareLocal(name: string, value = 0): void {
    this.scopes[this.scopes.length - 1]?.names.set(name, value)
  }
  protected local(name: string): number | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const value = this.scopes[i].names.get(name)
      if (value !== undefined) return value
    }
    return undefined
  }
  /** Like `local`, but only in the scope being read. */
  protected innermost(name: string): number | undefined {
    return this.scopes[this.scopes.length - 1]?.names.get(name)
  }
  protected withGenerics<T>(names: string[], ofClass: boolean, read: () => T): T {
    this.generics.push(new Map(names.map((name) => [name, ofClass ? `'${name}` : '?'])))
    try {
      return read()
    } finally {
      this.generics.pop()
    }
  }
  protected within<T>(by: string | null, read: () => T): T {
    const before = this.by
    this.by = by
    try {
      return read()
    } finally {
      this.by = before
    }
  }

  // Declarations

  protected declare(name: string, kind: Declaration['kind'], from: number, end: number, options: DeclareOptions = {}): Declaration {
    const { header, ...rest } = options
    const last = this.at(Math.max(from, Math.min(header ?? end, this.tokens.length) - 1))
    const declaration: Declaration = {
      name,
      kind,
      line: this.at(from).line,
      endLine: this.at(Math.max(from, Math.min(end, this.tokens.length) - 1)).line,
      signature: this.code.slice(this.at(from).start, last.end).replace(/\s+/g, ' ').trim().slice(0, 200),
      ...rest,
    }
    this.declarations.push(declaration)
    return declaration
  }

  /** The name uses are filed under, as in `Class.method`. */
  protected label(name: string): string {
    const owner = this.owners[this.owners.length - 1]
    return owner ? `${owner}.${name}` : name
  }

  // Types

  /** Reads a type without counting it as a use, because it may turn out to be something else. */
  protected type(i: number): ParsedType | null {
    if (!this.isName(i)) return null
    let n = this.at(i).text
    i++
    while (this.is(i, '.') && this.isName(i + 1)) {
      n += `.${this.at(i + 1).text}`
      i += 2
    }
    const args = this.typeArguments(i)
    if (args) i = args.next
    return { ref: this.typeRef(n, args?.refs), next: i }
  }

  protected typeRef(n: string, a?: TypeRef[]): TypeRef {
    for (let i = this.generics.length - 1; i >= 0; i--) {
      const generic = this.generics[i].get(n)
      if (generic) return { n: generic }
    }
    return a?.length ? { n, a } : { n }
  }

  protected typeArguments(i: number): { refs: TypeRef[]; next: number } | null {
    if (!this.is(i, '<')) return null
    const refs: TypeRef[] = []
    i++
    while (!this.is(i, '>')) {
      const parsed = this.type(i)
      if (!parsed) return null
      refs.push(parsed.ref)
      i = parsed.next
      if (this.is(i, ',')) i++
      else if (!this.is(i, '>')) return null
    }
    return { refs, next: i + 1 }
  }

  /** `<T extends Shape, R>` */
  protected genericNames(i: number): { names: string[]; next: number } {
    if (!this.is(i, '<')) return { names: [], next: i }
    const names: string[] = []
    let depth = 0
    const from = i
    do {
      if (this.is(i, '<')) depth++
      else if (this.is(i, '>')) depth--
      else if (depth === 1 && this.at(i).kind === 'name' && (this.is(i - 1, '<', ',') || this.is(i - 1, 'reified', 'in', 'out'))) {
        if (!this.is(i, 'reified', 'in', 'out')) names.push(this.at(i).text)
      }
      i++
    } while (depth > 0 && i < this.tokens.length)
    this.useTypes(from, i, names)
    return { names, next: i }
  }

  /** Counts every type named between two places as used. */
  protected useTypes(i: number, end: number, except: string[] = []): void {
    const start = i
    for (; i < end; i++) {
      if (!this.isName(i) || this.is(i - 1, '.', '?.') || this.usedTypes.has(i)) continue
      const first = i
      const name = this.at(i).text
      if (except.includes(name) || this.generics.some((names) => names.has(name))) continue
      // The name of a parameter in a function type
      if (this.is(i + 1, ':') || (this.language === 'dart' && i > start && this.isName(i - 1))) continue
      let value = this.use(this.expr({ k: 'name', n: name, inside: this.inside() }), i)
      while (this.is(i + 1, '.') && this.isName(i + 2)) {
        value = this.use(this.expr({ k: 'member', of: value, n: this.at(i + 2).text }), i + 2)
        i += 2
      }
      this.usedTypes.set(first, value)
    }
  }
  /** `new Thing()` calls the type instead of only naming it. */
  protected markTypeCalled(i: number): void {
    const value = this.usedTypes.get(i)
    if (value !== undefined) this.markCalled(value)
  }

  /** Reads a type and counts it as used. */
  protected takeType(i: number): ParsedType | null {
    const parsed = this.type(i)
    if (parsed) this.useTypes(i, parsed.next)
    return parsed
  }

  private inside(): Array<string | number> | undefined {
    if (this.language === 'python') return undefined // Always written as self.name
    const inside: Array<string | number> = []
    for (const scope of this.scopes) if (scope.receiver) inside.unshift(scope.receiver)
    for (let i = this.owners.length - 1; i >= 0; i--) inside.push(this.owners[i])
    return inside.length > 0 ? inside : undefined
  }

  // Reading code

  /** Reads everything between two places. */
  protected walk(i: number, end: number): void {
    const depth = this.scopes.length
    while (i < end) {
      while (this.scopes.length > depth && this.scopes[this.scopes.length - 1].end <= i) this.scopes.pop()
      const known = this.chains.get(i)
      const next = known ? known.next : (this.statement(i, end) ?? this.chain(i)?.next)
      if (next !== undefined && next > i) {
        i = next
        continue
      }
      if (this.is(i, '{') && this.language !== 'python') this.pushScope(this.close(i))
      i++
    }
    this.scopes.length = depth
  }

  /** Reads the chain that starts here once, however often it is asked for. */
  protected chain(i: number): Chain | null {
    const known = this.chains.get(i)
    if (known) return known
    const first = this.primary(i)
    if (!first) return null
    const chain = this.follow(first.value, first.next)
    this.chains.set(i, chain)
    return chain
  }

  /** The value of an expression, when it is a single chain. The rest is read when `walk` gets there. */
  protected valueOf(i: number, end: number): number {
    if (this.is(i, 'await')) {
      const value = this.valueOf(i + 1, end)
      return value && this.expr({ k: 'awaited', of: value })
    }
    if (this.is(i, 'const', '&', '*', 'throw')) return this.valueOf(i + 1, end)
    const chain = this.chain(i)
    if (!chain) return 0
    if (chain.next >= end || this.is(chain.next, ';', ',', ')', ']', '}', '$}', ':=', '=')) return chain.value
    if (this.is(chain.next, 'as') && this.language !== 'python') {
      const type = this.type(this.is(chain.next + 1, '?') ? chain.next + 2 : chain.next + 1)
      return type && type.next >= end ? this.typed(type.ref) : 0
    }
    // `value ?: other` and `value ?? other` have the type of the first
    if (this.is(chain.next, '?:', '??')) return chain.value
    return this.language === 'python' && this.is(chain.next, 'or', 'if') ? chain.value : 0
  }

  protected primary(i: number): Chain | null {
    const token = this.at(i)
    if (token.kind === 'string') {
      while (this.at(i + 1).kind === 'string') i++
      // The code inside the string comes right after it
      if (this.is(i + 1, '${')) {
        while (this.is(i + 1, '${')) {
          const close = this.close(i + 1)
          this.walk(i + 2, close)
          i = close
        }
      }
      return { value: this.typed({ n: 'String' }), next: i + 1 }
    }
    if (token.kind === 'number') return { value: this.typed({ n: 'number' }), next: i + 1 }
    if (this.is(i, 'this', 'super')) {
      const owner = this.owners[this.owners.length - 1]
      const receiver = this.is(i, 'this') ? [...this.scopes].reverse().find((scope) => scope.receiver)?.receiver : undefined
      return { value: receiver ?? (owner ? this.expr({ k: this.is(i, 'this') ? 'self' : 'super', owner }) : 0), next: i + 1 }
    }
    if (this.is(i, '(')) {
      const close = this.close(i)
      const lambda = this.lambda(i, close)
      if (lambda !== undefined) return { value: 0, next: lambda }
      const value = this.valueOf(i + 1, close)
      this.walk(i + 1, close)
      return { value, next: close + 1 }
    }
    if (this.is(i, '[')) {
      const close = this.close(i)
      this.walk(i + 1, close)
      return { value: this.typed({ n: 'List', a: [{ n: '?' }] }), next: close + 1 }
    }
    if (this.isName(i)) {
      const lambda = this.lambda(i, i)
      if (lambda !== undefined) return { value: 0, next: lambda }
      return { value: this.name(i), next: i + 1 }
    }
    return null
  }

  /** The value a name stands for. Counts it as used, unless it is a local variable. */
  protected name(i: number): number {
    const name = this.at(i).text
    const local = this.local(name)
    if (local !== undefined && !(this.language === 'java' && this.is(i + 1, '('))) return local
    if (this.generics.some((names) => names.has(name))) return 0
    return this.use(this.expr({ k: 'name', n: name, inside: this.inside() }), i)
  }

  protected useName(name: string, at: number): number {
    return this.use(this.expr({ k: 'name', n: name, inside: this.inside() }), at)
  }
  protected useMember(of: number, name: string, at: number): number {
    return this.use(this.expr({ k: 'member', of, n: name }), at)
  }

  protected markCalled(value: number): void {
    const use = this.useOf.get(value)
    if (use !== undefined) this.uses[use].call = true
  }

  /** Reads arguments. A lambda among them gets items of what the function was called on. */
  protected readArguments(i: number, close: number, receiver: number): void {
    const before = this.lambdaItem
    this.lambdaItem = receiver ? this.expr({ k: 'item', of: receiver }) : 0
    this.walk(i + 1, close)
    this.lambdaItem = before
  }

  private receiverOf(value: number): number {
    const expr = this.exprs[value]
    return expr.k === 'member' ? expr.of : 0
  }

  /** Reads what comes after a value: `.name`, `(...)`, `[...]`. */
  protected follow(value: number, i: number): Chain {
    let cascade: number | undefined
    for (;;) {
      if (this.is(i, '..', '?..') && this.language === 'dart') {
        cascade ??= value
        value = cascade
        if (!this.isName(i + 1)) {
          if (this.is(i + 1, '[')) this.walk(i + 2, this.close(i + 1))
          i = this.is(i + 1, '[') ? this.close(i + 1) + 1 : i + 1
          continue
        }
        value = this.use(this.expr({ k: 'member', of: value, n: this.at(i + 1).text }), i + 1)
        i += 2
      } else if (this.is(i, '.', '?.', '::')) {
        let name = i + 1
        if (this.is(name, '(') && this.language === 'go') {
          const type = this.takeType(name + 1) // value.(Type)
          value = this.typed(type?.ref)
          i = this.close(name) + 1
          continue
        }
        if (this.is(name, '<')) name = this.genericNames(name).next
        if (this.at(name).kind !== 'name') return { value, next: name }
        if (this.is(name, 'this', 'class', 'new')) {
          value = this.is(name, 'this') ? value : 0
        } else {
          value = this.use(this.expr({ k: 'member', of: value, n: this.at(name).text }), name)
          // `this::save` names the method, even when there is a field called the same
          if (this.is(i, '::')) this.markCalled(value)
        }
        i = name + 1
      } else if (this.is(i, '(')) {
        const close = this.close(i)
        this.markCalled(value)
        this.readArguments(i, close, this.receiverOf(value))
        const called = value
        value = this.expr({ k: 'call', of: value })
        i = close + 1
        if (this.language === 'kotlin' && this.is(i, '{')) i = this.trailingLambda(called, i)
      } else if (this.is(i, '{') && this.language === 'kotlin' && this.takesLambda(value, i)) {
        const called = value
        this.markCalled(value)
        value = this.expr({ k: 'call', of: value })
        i = this.trailingLambda(called, i)
      } else if (this.is(i, '[')) {
        const close = this.close(i)
        this.walk(i + 1, close)
        value = this.expr({ k: 'item', of: value })
        i = close + 1
      } else if (this.is(i, '<') && value) {
        const args = this.typeArguments(i)
        if (!args || !this.is(args.next, '(', '.', '::', '{')) break
        this.useTypes(i, args.next)
        i = args.next
      } else if (this.is(i, '!!') || (this.is(i, '!') && this.language === 'dart')) {
        i++
      } else break
    }
    return { value: cascade ?? value, next: i }
  }

  /** Kotlin: whether `{` after this value is a lambda given to it. */
  protected takesLambda(_value: number, _i: number): boolean {
    return false
  }
  protected trailingLambda(_called: number, i: number): number {
    return i
  }

  /** `(a, b) => ...` or `a -> ...`. Returns the place after it, or undefined when it is something else. */
  protected lambda(_i: number, _close: number): number | undefined {
    return undefined
  }

  /** The kind of value behind a number, for readers that need to look. */
  protected exprAt(value: number): Expr {
    return this.exprs[value]
  }
  protected receiver(value: number): number {
    return this.receiverOf(value)
  }
}

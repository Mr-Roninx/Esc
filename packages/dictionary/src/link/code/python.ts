import type { TypeRef } from './facts'
import { CodeReader } from './reader'

const KEYWORDS = new Set(
  ('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or ' +
    'pass raise return try while with yield None True False').split(' ')
)

export class PythonReader extends CodeReader {
  protected readonly keywords = KEYWORDS
  private depth = 0

  protected readFile(): void {
    this.inScope(this.tokens.length, () => this.block(0, this.tokens.length))
  }

  /** Reads statements of a file or class. Names declared here are visible from other files. */
  private block(i: number, end: number): void {
    while (i < end) i = this.member(i, end)
  }

  private member(i: number, end: number): number {
    const owner = this.owners[this.owners.length - 1]
    if (this.is(i, ';', '{', '}')) return i + 1
    if (this.is(i, 'import', 'from')) return this.importStatement(i, end, (item) => this.imports.push(item))
    if (this.is(i, '@') || this.is(i, 'def', 'class') || (this.is(i, 'async') && this.is(i + 1, 'def'))) return this.declaration(i, end)
    // The body of `if TYPE_CHECKING:` or `try:` is read by the next rounds
    const isHeader = this.is(i, 'if', 'elif', 'else', 'try', 'except', 'finally', 'with', 'for', 'while')
    const stop = this.find(i, end, ';', ...(isHeader ? [':'] : []))
    if (isHeader) {
      this.within(owner ?? null, () => {
        this.walk(i + 1, stop)
      })
      return stop + 1
    }
    const isSingle = this.isName(i) && this.is(i + 1, ':', '=')
    this.within(owner ?? (isSingle ? this.at(i).text : null), () => {
      if (!isSingle) {
        this.assignedNames(i, stop).forEach((name) => this.addVariable(name, stop, owner))
        this.walk(i, stop)
        return
      }
      const equals = this.find(i + 1, stop, '=')
      const type = this.is(i + 1, ':') ? this.type(i + 2) : null
      if (type) this.useTypes(i + 2, equals)
      const value = type || equals === stop ? 0 : this.valueOf(equals + 1, stop)
      this.walk(equals + 1, stop)
      this.addVariable(i, stop, owner, type?.ref, value)
    })
    return stop + 1
  }
  private readonly variables = new Set<string>()
  private addVariable(i: number, end: number, owner?: string, type?: TypeRef, value?: number): void {
    const key = `${owner ?? ''}.${this.at(i).text}`
    if (this.variables.has(key)) return
    this.variables.add(key)
    this.declare(this.at(i).text, owner ? 'field' : 'variable', i, end, { owner, type, value: value || undefined })
  }

  private importStatement(i: number, end: number, add: (item: { from: string; name?: string; as?: string }) => void): number {
    const stop = this.find(i, end, ';')
    const read = (at: number, to: number) => this.tokens.slice(at, to).map((token) => token.text).join('')
    if (this.is(i, 'import')) {
      for (let at = i + 1; at < stop; ) {
        const comma = this.find(at, stop, ',')
        const as = this.find(at, comma, 'as')
        add({ from: read(at, as), ...(as < comma ? { as: this.at(as + 1).text } : {}) })
        at = comma + 1
      }
      return stop + 1
    }
    const word = this.find(i, stop, 'import')
    const from = read(i + 1, word)
    const open = this.is(word + 1, '(')
    const last = open ? this.close(word + 1) : stop
    for (let at = open ? word + 2 : word + 1; at < last; ) {
      const comma = this.find(at, last, ',')
      const as = this.find(at, comma, 'as')
      if (comma > at) add({ from, name: this.at(at).text, ...(as < comma ? { as: this.at(as + 1).text } : {}) })
      at = comma + 1
    }
    return stop + 1
  }

  protected type(i: number): { ref: TypeRef; next: number } | null {
    if (this.is(i, 'None')) return { ref: { n: 'None' }, next: i + 1 }
    if (this.is(i, '[')) return { ref: { n: '?' }, next: this.close(i) + 1 } // Callable[[A], B]
    if (this.is(i, '...')) return { ref: { n: '?' }, next: i + 1 }
    let parsed: { ref: TypeRef; next: number } | null
    if (this.at(i).kind === 'string') {
      // A type in quotes, because it is declared further down
      const text = this.at(i).text.trim()
      const name = /^(?:Optional\[)?([\w.]+)\]?(?:\s*\|\s*None)?$/.exec(text)?.[1]
      parsed = { ref: name ? this.typeRef(name) : { n: '?' }, next: i + 1 }
      if (name) this.quoted.set(i, name)
    } else parsed = super.type(i)
    if (!parsed) return null
    if (this.is(parsed.next, '|')) {
      const other = this.type(parsed.next + 1)
      if (!other) return parsed
      if (parsed.ref.n === 'None') parsed = other
      else parsed = { ref: other.ref.n === 'None' ? parsed.ref : { n: '?' }, next: other.next }
    }
    const { n, a } = parsed.ref
    const plain = n.split('.').pop()
    if ((plain === 'Optional' || plain === 'Annotated' || plain === 'Final' || plain === 'ClassVar') && a) return { ref: a[0], next: parsed.next }
    if (plain === 'Callable' && a) return { ref: { n: 'Function', a: a.slice(-1) }, next: parsed.next }
    if (plain === 'Union' && a) {
      const rest = a.filter((ref) => ref.n !== 'None')
      return { ref: rest.length === 1 ? rest[0] : { n: '?' }, next: parsed.next }
    }
    return parsed
  }
  private readonly quoted = new Map<number, string>()

  protected typeArguments(i: number): { refs: TypeRef[]; next: number } | null {
    if (!this.is(i, '[')) return null
    const close = this.close(i)
    const refs: TypeRef[] = []
    for (let at = i + 1; at < close; at = this.find(at, close, ',') + 1) refs.push(this.type(at)?.ref ?? { n: '?' })
    return { refs, next: close + 1 }
  }

  protected useTypes(i: number, end: number, except: string[] = []): void {
    super.useTypes(i, end, except)
    for (const [at, text] of this.quoted) {
      if (at < i || at >= end) continue
      this.quoted.delete(at)
      this.useQuoted(at, text)
    }
  }
  private useQuoted(at: number, text: string): void {
    const [first, ...rest] = text.split('.')
    if (this.local(first) !== undefined) return
    let value = this.useName(first, at)
    for (const name of rest) value = this.useMember(value, name, at)
  }

  private declaration(from: number, end: number): number {
    const owner = this.owners[this.owners.length - 1]
    let i = from
    const decorators: string[] = []
    const starts: Array<[number, number]> = []
    while (this.is(i, '@')) {
      const stop = this.find(i, end, ';')
      decorators.push(this.tokens.slice(i + 1, stop).map((token) => token.text).join(''))
      starts.push([i + 1, stop])
      i = stop + 1
    }
    const isAsync = this.is(i, 'async')
    if (isAsync) i++
    const name = this.at(i + 1).text
    const label = this.depth > 0 ? this.by : this.is(i, 'class') ? name : this.label(name)
    this.within(label, () => starts.forEach(([at, stop]) => this.walk(at, stop)))
    if (this.depth > 0) this.declareLocal(name, 0)
    if (this.is(i, 'class')) return this.classDeclaration(from, i, end, label)

    const generic = this.genericNames(i + 2)
    const open = generic.next
    const close = this.close(open)
    return this.within(label, () => {
      const colon = this.find(close, end, ':')
      const result = this.is(close + 1, '->') ? this.takeType(close + 2) : null
      if (result) this.useTypes(close + 2, colon)
      const [body, stop] = this.bodyOf(colon, end)
      const isMethod = owner !== undefined && this.depth === 0
      let value: number | undefined
      this.inScope(stop, () => {
        const isStatic = decorators.includes('staticmethod')
        this.parameters(open + 1, close, isMethod && !isStatic ? owner : undefined, decorators.includes('classmethod'))
        this.depth++
        this.hoist(body, stop)
        this.walk(body, stop)
        value = this.returned.pop()
        this.depth--
      })
      if (this.depth === 0) {
        this.declare(name, isMethod ? 'method' : 'function', from, stop, {
          owner,
          type: result?.ref,
          value: result ? undefined : value,
          header: colon,
          ...(decorators.some((text) => /(?:^|\.)(?:cached_)?property$/.test(text)) ? { getter: true } : {}),
        })
      }
      return stop
    })
  }
  private returned: number[] = []

  /** The block after a `:`, or what is on the same line. */
  private bodyOf(colon: number, end: number): [number, number] {
    if (this.is(colon + 1, ';') && this.is(colon + 2, '{')) return [colon + 3, this.close(colon + 2)]
    return [colon + 1, this.find(colon + 1, end, ';')]
  }

  private classDeclaration(from: number, i: number, end: number, label: string | null): number {
    const name = this.at(i + 1).text
    const generic = this.genericNames(i + 2)
    const supers: TypeRef[] = []
    const generics = [...generic.names]
    const colon = this.find(generic.next, end, ':')
    const [body, stop] = this.bodyOf(colon, end)
    this.within(label, () => {
      if (this.is(generic.next, '(')) {
        const close = this.close(generic.next)
        for (let at = generic.next + 1; at < close; at = this.find(at, close, ',') + 1) {
          if (this.isName(at) && this.is(at + 1, '=')) continue
          const type = this.type(at)
          if (type && /^(?:typing\.)?(?:Generic|Protocol)$/.test(type.ref.n)) generics.push(...(type.ref.a ?? []).map((ref) => ref.n))
          else if (type) supers.push(type.ref)
        }
        this.walk(generic.next + 1, close)
      }
    })
    if (this.depth > 0) {
      // A class inside a function: nothing outside can name it
      this.inScope(stop, () => this.walk(body, stop))
      return stop
    }
    this.declare(name, 'class', from, stop, { outer: this.owners[this.owners.length - 1], supers, generics, header: colon })
    this.owners.push(name)
    this.withGenerics(generics, true, () => this.within(name, () => this.block(body, stop)))
    this.owners.pop()
    return stop
  }

  private parameters(i: number, end: number, self: string | undefined, ofClass: boolean): void {
    let first = true
    while (i < end) {
      const comma = this.find(i, end, ',')
      let at = i
      const many = this.is(at, '*', '**') ? this.at(at++).text : ''
      if (this.at(at).kind === 'name') {
        const name = this.at(at).text
        const type = this.is(at + 1, ':') ? this.takeType(at + 2) : null
        const equals = this.find(at, comma, '=')
        if (type) this.useTypes(at + 2, equals)
        this.walk(equals + 1, comma)
        if (first && self && !many) this.declareLocal(name, ofClass ? this.expr({ k: 'name', n: self }) : this.expr({ k: 'self', owner: self }))
        else if (many) this.declareLocal(name, this.typed({ n: 'list', a: [type?.ref ?? { n: '?' }] }))
        else this.declareLocal(name, this.typed(type?.ref))
      }
      first = false
      i = comma + 1
    }
  }

  /** In Python a name that is set anywhere in a function is local in all of it. */
  private hoist(i: number, end: number): void {
    const shared = new Set<string>()
    const names = new Set<string>()
    for (let at = i; at < end; at++) {
      if (this.is(at, 'global', 'nonlocal')) {
        for (at++; !this.is(at, ';'); at++) shared.add(this.at(at).text)
      } else if (this.is(at, 'def', 'class')) {
        names.add(this.at(at + 1).text)
        const [, stop] = this.bodyOf(this.find(at, end, ':'), end)
        at = stop - 1
      } else if (this.is(at, 'import', 'from') && this.is(at - 1, ';', '{', ':')) {
        at = this.importStatement(at, end, () => {}) - 1
      } else if (this.is(at, '[', '(') && this.find(at + 1, this.close(at), 'for') < this.close(at)) {
        // The names of a comprehension stay inside it
        at = this.close(at)
      } else if (this.is(at - 1, ';', '{', ':', 'for', 'as') && !this.is(at, 'for', 'with')) {
        const stop = this.is(at - 1, 'for') ? this.find(at, end, 'in') : this.is(at - 1, 'as') ? this.find(at, end, ',', ':', ';', ')') : this.find(at, end, ';')
        const found = this.is(at - 1, 'for', 'as') ? this.targets(at, stop) : this.assignedNames(at, stop)
        for (const name of found) names.add(this.at(name).text)
      } else if (this.is(at + 1, ':=') && this.isName(at)) names.add(this.at(at).text)
    }
    for (const name of names) if (!shared.has(name) && this.localHere(name) === undefined) this.declareLocal(name, 0)
  }
  private localHere(name: string): number | undefined {
    return this.innermost(name)
  }

  /** The names set by `a, (b, c) = ...`. */
  private assignedNames(i: number, stop: number): number[] {
    const found: number[] = []
    let from = i
    for (let equals = this.find(i, stop, '=', '+=', ':'); equals < stop; equals = this.find(from, stop, '=')) {
      if (this.is(equals, ':')) {
        if (this.isName(from) && equals === from + 1) found.push(from)
        break
      }
      found.push(...this.targets(from, equals))
      from = equals + 1
    }
    return found
  }
  private targets(i: number, end: number): number[] {
    const found: number[] = []
    for (; i < end; i = this.find(i, end, ',') + 1) {
      const at = this.is(i, '*') ? i + 1 : i
      if (this.is(at, '(', '[')) found.push(...this.targets(at + 1, this.close(at)))
      else if (this.isName(at) && (at + 1 >= end || this.is(at + 1, ',', '='))) found.push(at)
    }
    return found
  }

  protected statement(i: number, end: number): number | undefined {
    const starts = this.is(i - 1, ';', '{', '}', ':', 'else') || i === 0
    if (this.is(i, 'def', 'class', '@') && starts) return this.declaration(i, end)
    if (this.is(i, 'async') && this.is(i + 1, 'def')) return this.declaration(i, end)
    if (this.is(i, 'import', 'from') && starts) {
      return this.importStatement(i, end, (item) => {
        const module = this.expr({ k: 'name', n: `import ${item.from}` })
        if (!item.name) {
          this.declareLocal(item.as ?? item.from.split('.')[0], item.as || !item.from.includes('.') ? module : 0)
        } else if (item.name !== '*') {
          const value = this.expr({ k: 'member', of: module, n: item.name })
          this.importedHere.set(value, [module, item.name])
          this.declareLocal(item.as ?? item.name, value)
        }
      })
    }
    if (this.is(i, 'global', 'nonlocal')) return this.find(i, end, ';')
    if (this.is(i, 'lambda')) {
      const colon = this.find(i, end, ':')
      this.pushScope(this.expressionEnd(colon + 1, end))
      const single = this.find(i, colon, ',') === colon
      for (let at = i + 1; at < colon; at = this.find(at, colon, ',') + 1) {
        const name = this.is(at, '*', '**') ? at + 1 : at
        this.declareLocal(this.at(name).text, single ? this.lambdaItem : 0)
        this.walk(name + 1, this.find(at, colon, ','))
      }
      return colon + 1
    }
    if (this.is(i, 'return') && this.depth === 1) {
      const stop = this.find(i, end, ';')
      const value = this.valueOf(i + 1, stop)
      if (value && this.returned.length < 1) this.returned.push(value)
      return i + 1
    }
    if (this.is(i, 'if', 'elif', 'while', 'assert') && starts) {
      // After `isinstance(x, Thing)`, x is a Thing
      const colon = this.find(i, end, ':', ';')
      const stop = this.is(i, 'assert') ? 0 : this.bodyOf(colon, end)[1]
      if (stop) this.pushScope(stop)
      const either = this.find(i, colon, 'or') < colon
      for (let at = i + 1; at < colon && !either; at++) {
        if (!this.is(at, 'isinstance') || !this.is(at + 1, '(') || !this.isName(at + 2) || !this.is(at + 3, ',') || this.is(at - 1, 'not')) continue
        const type = this.type(at + 4)
        if (type && this.is(type.next, ')') && this.local(this.at(at + 2).text) !== undefined) {
          this.chain(at)
          this.declareLocal(this.at(at + 2).text, this.typed(type.ref))
        }
      }
      return i + 1
    }
    if (this.is(i, 'for')) {
      const at = this.find(i, end, 'in')
      const list = this.valueOf(at + 1, this.find(at, end, ':', ';', 'if', 'for'))
      this.setNames(i + 1, at, this.expr({ k: 'item', of: list }))
      return at + 1
    }
    if (this.is(i, 'with')) {
      const colon = this.find(i, end, ':')
      const open = this.is(i + 1, '(') && this.close(i + 1) === colon - 1
      const last = open ? colon - 1 : colon
      for (let at = open ? i + 2 : i + 1; at < last; at = this.find(at, last, ',') + 1) {
        const as = this.find(at, this.find(at, last, ','), 'as')
        const value = this.valueOf(at, as)
        this.walk(at, as)
        if (this.is(as, 'as')) this.setNames(as + 1, this.find(as, last, ','), value && this.expr({ k: 'call', of: this.expr({ k: 'member', of: value, n: '__enter__' }) }))
      }
      return colon
    }
    if (this.is(i, 'except')) {
      const colon = this.find(i, end, ':')
      const as = this.find(i, colon, 'as')
      const type = this.is(as, 'as') && !this.is(i + 1, '(') ? this.type(i + 1) : null
      this.walk(i + 1, as)
      if (this.is(as, 'as')) this.declareLocal(this.at(as + 1).text, this.typed(type?.ref))
      return colon
    }
    // A named argument
    if (this.isName(i) && this.is(i + 1, '=') && this.is(i - 1, '(', ',') && !starts) return i + 2
    if (this.isName(i) && this.is(i + 1, ':=')) {
      const value = this.valueOf(i + 2, this.expressionEnd(i + 2, end))
      this.declareLocal(this.at(i).text, value)
      return i + 2
    }
    if (starts) return this.assignment(i, end)
    return undefined
  }

  private setNames(i: number, end: number, value: number): void {
    const names = this.targets(i, end)
    if (names.length === 1 && names[0] === i) this.declareLocal(this.at(i).text, value)
    else for (const name of names) this.declareLocal(this.at(name).text, 0)
    if (names.length === 0) this.walk(i, end)
  }

  private assignment(i: number, end: number): number | undefined {
    const stop = this.find(i, end, ';')
    if (this.isName(i) && this.is(i + 1, ':', '=')) {
      const equals = this.find(i + 1, stop, '=')
      const type = this.is(i + 1, ':') ? this.takeType(i + 2) : null
      if (type) this.useTypes(i + 2, equals)
      let from = equals + 1
      const names = [i]
      while (this.isName(from) && this.is(from + 1, '=')) {
        names.push(from)
        from += 2
      }
      const value = type ? this.typed(type.ref) : this.valueOf(from, stop)
      this.walk(from, stop)
      for (const name of names) this.declareLocal(this.at(name).text, value)
      return stop
    }
    // self.name = value
    const owner = this.owners[this.owners.length - 1]
    if (owner && this.isName(i) && this.is(i + 1, '.') && this.isName(i + 2) && this.is(i + 3, '=', ':')) {
      const self = this.local(this.at(i).text)
      if (!self || this.exprAt(self).k !== 'self') return undefined
      const equals = this.find(i + 3, stop, '=')
      const type = this.is(i + 3, ':') ? this.takeType(i + 4) : null
      if (type) this.useTypes(i + 4, equals)
      const value = this.valueOf(equals + 1, stop)
      this.walk(equals + 1, stop)
      if (type || value || this.at(equals + 1).text !== 'None') this.addVariable(i + 2, stop, owner, type?.ref, value)
      return stop
    }
    return undefined
  }

  /** What a function imports for itself. Each place that names it counts as a use. */
  private readonly importedHere = new Map<number, [number, string]>()
  protected name(i: number): number {
    const value = super.name(i)
    const imported = this.importedHere.get(value)
    return imported ? this.useMember(imported[0], imported[1], i) : value
  }

  protected primary(i: number) {
    if (this.is(i, 'super') && this.is(i + 1, '(')) {
      const owner = this.owners[this.owners.length - 1]
      return { value: owner ? this.expr({ k: 'super', owner }) : 0, next: this.close(i + 1) + 1 }
    }
    if (this.is(i, '[', '(', '{') && this.at(i).end > this.at(i).start) {
      const close = this.close(i)
      const loop = this.find(i + 1, close, 'for')
      if (loop < close) {
        // [x.name for x in list]: the names come after they are used
        this.inScope(close, () => {
          const from = this.is(loop - 1, 'async') ? loop - 1 : loop
          this.walk(loop, close)
          this.walk(i + 1, from)
        })
        return { value: 0, next: close + 1 }
      }
      if (this.is(i, '{')) {
        this.walk(i + 1, close)
        return { value: this.typed({ n: 'dict' }), next: close + 1 }
      }
    }
    if (this.is(i, 'this')) return { value: this.name(i), next: i + 1 }
    return super.primary(i)
  }
}

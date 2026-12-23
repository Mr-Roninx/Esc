import type { TypeRef } from './facts'
import { CodeReader } from './reader'

const KEYWORDS = new Set(
  ('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select ' +
    'struct switch type var').split(' ')
)
export class GoReader extends CodeReader {
  protected readonly keywords = KEYWORDS

  protected readFile(): void {
    let i = 0
    while (i < this.tokens.length) {
      if (this.is(i, 'package')) this.package = this.at(i + 1).text
      if (this.is(i, 'import')) this.each(i + 1, (from) => this.readImport(from))
      else if (this.is(i, 'type')) this.each(i + 1, (from, end) => this.typeDeclaration(from, end))
      else if (this.is(i, 'var', 'const')) this.each(i + 1, (from, end) => this.values(from, end, true))
      else if (this.is(i, 'func')) {
        i = this.functionDeclaration(i)
        continue
      }
      i = this.find(i, this.tokens.length, ';') + 1
    }
  }

  /** `import "a"` as well as `import ( "a"; "b" )` */
  private each(i: number, read: (from: number, end: number) => void): number {
    if (!this.is(i, '(')) {
      const end = this.find(i, this.tokens.length, ';')
      read(i, end)
      return end
    }
    const close = this.close(i)
    for (let at = i + 1; at < close; ) {
      const end = this.find(at, close, ';')
      if (end > at) read(at, end)
      at = end + 1
    }
    return close + 1
  }

  private readImport(i: number): void {
    const named = this.at(i).kind !== 'string'
    const from = this.at(named ? i + 1 : i).text
    if (named && this.is(i, '.')) this.imports.push({ from, name: '*' })
    else if (named) this.imports.push({ from, as: this.at(i).text })
    else this.imports.push({ from })
  }

  protected type(i: number): { ref: TypeRef; next: number } | null {
    if (this.is(i, '*', '...')) return this.type(i + 1)
    if (this.is(i, '(')) {
      const inner = this.type(i + 1)
      return inner && inner.next === this.close(i) ? { ref: inner.ref, next: inner.next + 1 } : null
    }
    if (this.is(i, '[')) {
      const item = this.type(this.close(i) + 1)
      return item && { ref: { n: '[]', a: [item.ref] }, next: item.next }
    }
    if (this.is(i, 'map') && this.is(i + 1, '[')) {
      const key = this.type(i + 2)
      const value = this.type(this.close(i + 1) + 1)
      return key && value && { ref: { n: 'map', a: [key.ref, value.ref] }, next: value.next }
    }
    if (this.is(i, '<-') && this.is(i + 1, 'chan')) i++
    if (this.is(i, 'chan')) {
      const item = this.type(this.is(i + 1, '<-') ? i + 2 : i + 1)
      return item && { ref: { n: 'chan', a: [item.ref] }, next: item.next }
    }
    if (this.is(i, 'func') && this.is(i + 1, '(')) {
      const result = this.results(this.close(i + 1) + 1)
      return { ref: { n: 'Function', a: result.type ? [result.type] : [] }, next: result.next }
    }
    if (this.is(i, 'struct', 'interface') && this.is(i + 1, '{')) return { ref: { n: '?' }, next: this.close(i + 1) + 1 }
    return super.type(i)
  }

  protected typeArguments(i: number): { refs: TypeRef[]; next: number } | null {
    if (!this.is(i, '[') || this.is(i + 1, ']')) return null
    const close = this.close(i)
    const refs: TypeRef[] = []
    for (let at = i + 1; at < close; at++) {
      const parsed = this.type(at)
      if (!parsed || (parsed.next !== close && !this.is(parsed.next, ','))) return null
      refs.push(parsed.ref)
      at = parsed.next
    }
    return { refs, next: close + 1 }
  }

  /** What a function gives back: nothing, one type, or several in brackets. */
  private results(i: number): { type?: TypeRef; next: number } {
    if (!this.is(i, '(')) {
      const single = this.is(i, '{', ';', ',', ')') ? null : this.type(i)
      return { type: single?.ref, next: single?.next ?? i }
    }
    const close = this.close(i)
    const types = this.names(i + 1, close).flatMap(({ names, type }) => (names.length > 0 ? names : [0]).map(() => type?.ref ?? { n: '?' }))
    return { type: types.length === 1 ? types[0] : { n: '()', a: types }, next: close + 1 }
  }

  /** Reads `a, b Type, c Other`, or only types. */
  private names(i: number, end: number): Array<{ names: number[]; type: { ref: TypeRef; next: number; from: number } | null }> {
    const parts: Array<[number, number]> = []
    while (i < end) {
      const comma = this.find(i, end, ',')
      parts.push([i, comma])
      i = comma + 1
    }
    const isNamed = parts.some(([from, to]) => this.at(from).kind === 'name' && from + 1 < to && this.type(from + 1)?.next === to && !this.is(from, 'func', 'map', 'chan'))
    if (!isNamed) return parts.map(([from]) => ({ names: [], type: this.placed(from) }))
    const found: Array<{ names: number[]; type: { ref: TypeRef; next: number; from: number } | null }> = []
    let waiting: number[] = []
    for (const [from, to] of parts) {
      waiting.push(from)
      if (from + 1 < to) {
        found.push({ names: waiting, type: this.placed(from + 1) })
        waiting = []
      }
    }
    return found
  }
  private placed(from: number) {
    const type = this.type(from)
    return type && { ...type, from }
  }

  private parameters(i: number, end: number): void {
    for (const { names, type } of this.names(i, end)) {
      if (type) this.useTypes(type.from, type.next)
      const isList = type && this.is(type.from, '...')
      for (const name of names) this.declareLocal(this.at(name).text, this.typed(type ? (isList ? { n: '[]', a: [type.ref] } : type.ref) : undefined))
    }
  }

  /** `[T any, K comparable]` */
  protected genericNames(i: number): { names: string[]; next: number } {
    if (!this.is(i, '[')) return { names: [], next: i }
    const close = this.close(i)
    const names: string[] = []
    for (let at = i + 1; at < close; at = this.find(at, close, ',') + 1) if (this.isName(at)) names.push(this.at(at).text)
    this.useTypes(i + 1, close, names)
    return { names, next: close + 1 }
  }

  private functionDeclaration(i: number): number {
    let at = i + 1
    let owner: string | undefined
    let receiver: { name?: string; generics: string[] } = { generics: [] }
    if (this.is(at, '(')) {
      const close = this.close(at)
      const open = this.find(at + 1, close, '[')
      const type = open < close ? open - 1 : close - 1
      owner = this.at(type).text
      receiver = {
        name: this.isName(at + 1) && at + 1 < type ? this.at(at + 1).text : undefined,
        generics: open < close ? this.tokens.slice(open + 1, this.close(open)).filter((t) => t.kind === 'name').map((t) => t.text) : [],
      }
      at = close + 1
    }
    const name = this.at(at).text
    return this.within(owner ? `${owner}.${name}` : name, () => {
      const generic = this.genericNames(at + 1)
      return this.withGenerics(receiver.generics, true, () =>
        this.withGenerics(generic.names, false, () => {
          const close = this.close(generic.next)
          const result = this.results(close + 1)
          const hasBody = this.is(result.next, '{')
          const stop = hasBody ? this.close(result.next) : result.next
          this.inScope(stop, () => {
            if (receiver.name && owner) {
              this.declareLocal(receiver.name, this.typed({ n: owner, a: receiver.generics.map((n) => ({ n: `'${n}` })) }))
            }
            this.parameters(generic.next + 1, close)
            this.resultNames(close + 1, result.next)
            if (hasBody) this.walk(result.next + 1, stop)
          })
          this.declare(name, owner ? 'method' : 'function', i, stop + 1, { owner, type: result.type ?? { n: 'void' }, header: result.next })
          return stop + 1
        })
      )
    })
  }
  private resultNames(i: number, end: number): void {
    if (this.is(i, '(')) this.parameters(i + 1, end - 1)
    else this.useTypes(i, end)
  }

  private typeDeclaration(i: number, end: number): void {
    const name = this.at(i).text
    // `type List[T any] struct`, but not `type Row [4]int`
    const isGeneric = this.is(i + 1, '[') && this.isName(i + 2) && !this.is(i + 3, ']')
    const generic = this.within(name, () => (isGeneric ? this.genericNames(i + 1) : { names: [], next: i + 1 }))
    let at = generic.next
    if (this.is(at, '=')) at++
    this.withGenerics(generic.names, true, () =>
      this.within(name, () => {
        if (!this.is(at, 'struct', 'interface')) {
          const type = this.takeType(at)
          this.useTypes(at, end)
          this.declare(name, 'type', i, end, { type: type?.ref, generics: generic.names })
          return
        }
        const isInterface = this.is(at, 'interface')
        const close = this.close(at + 1)
        const supers: TypeRef[] = []
        this.declare(name, isInterface ? 'interface' : 'class', i, close + 1, { supers, generics: generic.names, header: at + 1 })
        for (let field = at + 2; field < close; ) {
          const stop = this.find(field, close, ';')
          this.field(field, stop, name, isInterface, supers)
          field = stop + 1
        }
      })
    )
  }

  private field(i: number, end: number, owner: string, isInterface: boolean, supers: TypeRef[]): void {
    if (isInterface && this.isName(i) && this.is(i + 1, '(')) {
      const close = this.close(i + 1)
      this.inScope(end, () => {
        this.parameters(i + 2, close)
        const result = this.results(close + 1)
        this.resultNames(close + 1, result.next)
        this.declare(this.at(i).text, 'method', i, end, { owner, type: result.type ?? { n: 'void' } })
      })
      return
    }
    const stop = this.at(end - 1).kind === 'string' ? end - 1 : end // `json:"name"`
    const embedded = this.type(i)
    if (embedded && embedded.next === stop) {
      supers.push(embedded.ref)
      this.useTypes(i, stop)
      // An embedded type is also a field with its own name
      this.declare(embedded.ref.n.split('.').pop()!, 'field', i, end, { owner, type: embedded.ref })
      return
    }
    let at = i
    while (this.is(at + 1, ',')) at += 2
    const type = this.takeType(at + 1)
    for (let name = i; name <= at; name += 2) this.declare(this.at(name).text, 'field', name, end, { owner, type: type?.ref })
    if (type && this.is(at + 1, 'struct')) this.useTypes(at + 2, stop)
  }

  /** `a, b Type = 1, 2` */
  private values(i: number, end: number, topLevel: boolean): void {
    const names = [i]
    while (this.is(names[names.length - 1] + 1, ',')) names.push(names[names.length - 1] + 2)
    const from = names[names.length - 1] + 1
    this.within(topLevel ? this.at(i).text : this.by, () => {
      const type = this.is(from, '=') || from >= end ? null : this.takeType(from)
      const equals = this.find(from, end, '=')
      const values = type ? names.map(() => 0) : this.valuesOf(equals + 1, end, names.length)
      if (equals < end) this.walk(equals + 1, end)
      names.forEach((name, n) => {
        const text = this.at(name).text
        if (!topLevel) this.declareLocal(text, type ? this.typed(type.ref) : values[n])
        else if (text !== '_') this.declare(text, 'variable', name, end, { type: type?.ref, value: values[n] || undefined })
      })
    })
  }
  private valuesOf(i: number, end: number, count: number): number[] {
    const found: number[] = []
    const comma = this.find(i, end, ',')
    if (count > 1 && comma >= end) {
      const single = this.valueOf(i, end)
      return Array.from({ length: count }, (_, n) => (single ? this.expr({ k: 'nth', of: single, i: n }) : 0))
    }
    while (i < end && found.length < count) {
      const next = this.find(i, end, ',')
      found.push(this.valueOf(i, next))
      i = next + 1
    }
    return found.concat(Array(Math.max(0, count - found.length)).fill(0))
  }

  protected statement(i: number, end: number): number | undefined {
    if (this.is(i, 'var', 'const')) return this.each(i + 1, (from, to) => this.values(from, to, false))
    if (this.is(i, 'type')) {
      return this.each(i + 1, (from, to) => {
        this.declareLocal(this.at(from).text, 0)
        this.useTypes(from + 1, to, [this.at(from).text])
      })
    }
    if (this.is(i, 'if', 'for', 'switch', 'select')) {
      const body = this.blockStart(i + 1, end)
      this.pushScope(this.blockEnd(body))
      return i + 1
    }
    if (this.is(i, 'range')) return i + 1
    // A field name in `Thing{Name: value}`
    if (this.isName(i) && this.is(i + 1, ':') && this.is(i - 1, '{', ',', ';')) return i + 2
    if (this.isName(i) && !this.is(i - 1, '.')) {
      let last = i
      while (this.is(last + 1, ',') && this.isName(last + 2)) last += 2
      if (this.is(last + 1, ':=')) return this.assign(i, last, end)
    }
    return undefined
  }

  /** `if`, `for` and `switch` cannot have `Thing{}` in them, so the first `{` starts the block. */
  private blockStart(i: number, end: number): number {
    while (i < end && !this.is(i, '{')) {
      if (this.is(i, 'func')) {
        const open = this.find(i, end, '{')
        i = this.close(open) + 1
        continue
      }
      // `range []Thing{a, b} {`: a list written in place is allowed
      const isList = this.is(i, 'map') || (this.is(i, '[') && !this.is(i - 1, ')', ']') && !this.isName(i - 1))
      const type = isList ? this.type(i) : null
      if (type && this.is(type.next, '{')) i = this.close(type.next) + 1
      else i = this.is(i, '(', '[') ? this.close(i) + 1 : this.is(i, 'struct', 'interface') ? this.close(i + 1) + 1 : i + 1
    }
    this.blocks.add(i)
    return i
  }
  private readonly blocks = new Set<number>()
  /** An `else` can use what the `if` before it declared. */
  private blockEnd(body: number): number {
    let close = this.close(body)
    while (this.is(close + 1, 'else')) {
      const next = this.is(close + 2, '{') ? close + 2 : this.blockStart(close + 3, this.tokens.length)
      close = this.close(next)
    }
    return close
  }

  private assign(first: number, last: number, end: number): number {
    const from = last + 2
    const count = (last - first) / 2 + 1
    if (this.is(from, 'range')) {
      const list = this.valueOf(from + 1, this.blockStartAfter(from))
      this.declareLocal(this.at(first).text, 0)
      if (count > 1) this.declareLocal(this.at(first + 2).text, this.expr({ k: 'item', of: list }))
      return from + 1
    }
    let stop = this.find(from, end, ';')
    const block = [...this.blocks].find((at) => at > from && at < stop)
    if (block !== undefined) stop = block
    const values = this.valuesOf(from, stop, count)
    this.walk(from, stop)
    // switch v := x.(type)
    const isSwitch = this.is(stop - 2, 'type') && this.is(stop - 1, ')')
    for (let n = 0; n < count; n++) this.declareLocal(this.at(first + n * 2).text, isSwitch ? 0 : values[n])
    return stop
  }
  private blockStartAfter(i: number): number {
    return Math.min(...[...this.blocks].filter((at) => at > i), this.tokens.length)
  }

  protected primary(i: number) {
    if (this.is(i, 'func') && this.is(i + 1, '(')) {
      const close = this.close(i + 1)
      const result = this.results(close + 1)
      if (!this.is(result.next, '{')) {
        this.useTypes(i + 1, result.next)
        return { value: 0, next: result.next }
      }
      const stop = this.close(result.next)
      this.inScope(stop, () => {
        this.parameters(i + 2, close)
        this.resultNames(close + 1, result.next)
        this.walk(result.next + 1, stop)
      })
      return { value: this.typed({ n: 'Function', a: result.type ? [result.type] : [] }), next: stop + 1 }
    }
    // []Type{...}, map[K]V{...}, []byte(text)
    if (this.is(i, '[', 'map', 'chan', 'struct', 'interface')) {
      const type = this.type(i)
      if (!type) return null
      this.useTypes(i, type.next)
      if (!this.is(type.next, '{') || this.blocks.has(type.next)) return { value: this.typed(type.ref), next: type.next }
      this.items(type.next)
      return { value: this.typed(type.ref), next: this.close(type.next) + 1 }
    }
    if ((this.is(i, 'new') || this.is(i, 'make')) && this.is(i + 1, '(') && this.local(this.at(i).text) === undefined) {
      const close = this.close(i + 1)
      const type = this.takeType(i + 2)
      if (type) {
        this.walk(type.next, close)
        return { value: this.typed(type.ref), next: close + 1 }
      }
    }
    return super.primary(i)
  }

  /** The inside of `Thing{...}`. */
  private items(open: number): void {
    this.walk(open + 1, this.close(open))
  }

  protected follow(value: number, i: number) {
    let chain = super.follow(value, i)
    // Thing{...}: only after a type, and not where a block starts
    while (this.is(chain.next, '{') && !this.blocks.has(chain.next) && (this.at(chain.next - 1).kind === 'name' || this.is(chain.next - 1, ']'))) {
      const expr = this.exprAt(chain.value)
      if (expr.k !== 'name' && expr.k !== 'member' && expr.k !== 'item') break
      this.markCalled(chain.value)
      this.items(chain.next)
      chain = super.follow(this.expr({ k: 'call', of: chain.value }), this.close(chain.next) + 1)
    }
    return chain
  }
}

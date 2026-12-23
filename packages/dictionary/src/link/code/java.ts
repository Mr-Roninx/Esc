import type { Declaration, TypeRef } from './facts'
import { CodeReader } from './reader'

const KEYWORDS = new Set(
  ('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for ' +
    'goto if implements import instanceof int interface long native new package private protected public return short static strictfp ' +
    'super switch synchronized this throw throws transient try void volatile while true false null').split(' ')
)
const PRIMITIVES = ['boolean', 'byte', 'char', 'double', 'float', 'int', 'long', 'short', 'void']
const MODIFIERS = [
  'public', 'protected', 'private', 'static', 'final', 'abstract', 'native', 'synchronized', 'transient', 'volatile', 'strictfp', 'default', 'sealed',
]

export class JavaReader extends CodeReader {
  protected readonly keywords = KEYWORDS

  protected readFile(): void {
    let i = 0
    while (i < this.tokens.length) {
      if (this.is(i, 'package') || this.is(i, 'import')) {
        const end = this.find(i, this.tokens.length, ';')
        const isStatic = this.is(i + 1, 'static')
        const names = this.tokens.slice(i + (isStatic ? 2 : 1), end).map((token) => token.text).join('')
        if (this.is(i, 'package')) this.package = names
        else {
          const cut = names.lastIndexOf('.')
          this.imports.push({ from: names.slice(0, cut), name: names.slice(cut + 1) })
        }
        i = end + 1
      } else i = this.member(i, this.tokens.length)
    }
  }

  protected type(i: number): { ref: TypeRef; next: number } | null {
    while (this.is(i, '@') && !this.is(i + 1, 'interface')) i = this.skipAnnotation(i)
    let parsed: { ref: TypeRef; next: number } | null
    if (this.is(i, '?')) {
      parsed = this.is(i + 1, 'extends') ? this.type(i + 2) : { ref: { n: '?' }, next: i + 1 }
      if (this.is(i + 1, 'super')) parsed = { ref: { n: '?' }, next: this.type(i + 2)?.next ?? i + 2 }
    } else if (this.is(i, ...PRIMITIVES)) parsed = { ref: { n: 'number' }, next: i + 1 }
    else {
      parsed = super.type(i)
      // Outer<T>.Inner
      while (parsed && this.is(parsed.next, '.') && this.isName(parsed.next + 1) && this.is(parsed.next - 1, '>')) parsed = super.type(parsed.next + 1)
    }
    while (parsed && this.is(parsed.next, '&')) parsed = { ref: parsed.ref, next: this.type(parsed.next + 1)?.next ?? parsed.next + 1 }
    while (parsed && ((this.is(parsed.next, '[') && this.is(parsed.next + 1, ']')) || (this.is(parsed.next, '...') && !this.is(parsed.next + 1, '.')))) {
      parsed = { ref: { n: '[]', a: [parsed.ref] }, next: parsed.next + (this.is(parsed.next, '[') ? 2 : 1) }
    }
    return parsed
  }

  private skipAnnotation(i: number): number {
    i += 2
    while (this.is(i, '.')) i += 2
    return this.is(i, '(') ? this.close(i) + 1 : i
  }

  /** Reads annotations and words such as `public static`. */
  private modifiers(i: number): number {
    for (;;) {
      if (this.is(i, '@') && !this.is(i + 1, 'interface')) {
        const next = this.skipAnnotation(i)
        const open = this.find(i, next, '(')
        this.useTypes(i + 1, open)
        if (open < next) this.walk(open + 1, next - 1)
        i = next
      } else if (this.is(i, 'non') && this.is(i + 1, '-')) i += 3
      else if (this.is(i, ...MODIFIERS) && !this.is(i + 1, ':', '->')) i++
      else return i
    }
  }

  private classAt(i: number): boolean {
    if (this.is(i, 'class', 'interface', 'enum')) return this.isName(i + 1)
    if (this.is(i, '@')) return this.is(i + 1, 'interface')
    return this.is(i, 'record') && this.isName(i + 1) && this.is(i + 2, '(', '<')
  }

  /** Reads one member of a class, or one class of a file. */
  private member(from: number, end: number): number {
    const owner = this.owners[this.owners.length - 1]
    const start = this.within(owner ?? null, () => this.modifiers(from))
    let i = start
    if (this.classAt(i)) return this.classDeclaration(i)
    if (this.is(i, '{')) {
      const close = this.close(i)
      this.within(owner ?? null, () => this.inScope(close, () => this.walk(i + 1, close)))
      return close + 1
    }
    if (!owner) return Math.max(i, from + 1)

    const generic = this.within(owner, () => this.genericNames(i))
    i = generic.next
    return this.withGenerics(generic.names, false, () => {
      // A constructor: Name(...) {
      if (this.isName(i) && this.is(i + 1, '(', '{') && this.at(i).text === owner.split('.').pop()) {
        return this.within(owner, () => (this.is(i + 1, '{') ? this.body(i + 1, end) : this.callable(i + 1, end)))
      }
      const type = this.type(i)
      if (!type || !this.isName(type.next)) return from + 1 > i ? from + 1 : i + 1
      const name = this.at(type.next).text
      const after = type.next + 1
      if (this.is(after, '(')) {
        const label = this.label(name)
        return this.within(label, () => {
          this.useTypes(i, type.next)
          const header = this.find(this.close(after) + 1, end, '{', ';')
          const next = this.callable(after, end)
          this.declare(name, 'method', start, next, { owner, type: type.ref, header: Math.min(header, end) })
          return next
        })
      }
      this.within(owner, () => this.useTypes(i, type.next))
      return this.within(owner, () => this.fields(after - 1, end, type.ref, owner))
    })
  }

  private fields(i: number, end: number, type: TypeRef, owner: string): number {
    const stop = this.find(i, end, ';')
    while (i < stop) {
      const name = this.at(i).text
      let ref = type
      let next = i + 1
      while (this.is(next, '[')) {
        ref = { n: '[]', a: [ref] }
        next = this.close(next) + 1
      }
      const comma = this.fieldEnd(next, stop)
      this.declare(name, 'field', i, comma, { owner, type: ref })
      this.walk(next, comma)
      i = comma + 1
    }
    return stop + 1
  }

  /** The comma before the next field. One inside `Map<A, B>` does not count. */
  private fieldEnd(i: number, stop: number): number {
    for (let at = this.find(i, stop, ','); at < stop; at = this.find(at + 1, stop, ',')) {
      if (this.isName(at + 1) && (this.is(at + 2, '=', ',', '[') || at + 2 === stop)) return at
    }
    return stop
  }

  /** Reads parameters and the body after them. */
  private callable(open: number, end: number): number {
    const close = this.close(open)
    let i = close + 1
    if (this.is(i, 'throws')) {
      const to = this.find(i, end, '{', ';')
      this.useTypes(i + 1, to)
      i = to
    }
    i = this.find(i, end, '{', ';')
    const stop = this.is(i, '{') ? this.close(i) : i
    this.inScope(stop, () => {
      this.parameters(open + 1, close)
      if (this.is(i, '{')) this.walk(i + 1, stop)
    })
    return stop + 1
  }

  private body(open: number, _end: number): number {
    const close = this.close(open)
    this.inScope(close, () => this.walk(open + 1, close))
    return close + 1
  }

  private parameters(i: number, end: number, onEach?: (name: string, type: TypeRef, at: number) => void): void {
    while (i < end) {
      i = this.modifiers(i)
      const type = this.takeType(i)
      if (!type) {
        i++
        continue
      }
      if (this.at(type.next).kind === 'name') {
        this.declareLocal(this.at(type.next).text, this.typed(type.ref))
        onEach?.(this.at(type.next).text, type.ref, type.next)
      }
      i = this.find(type.next, end, ',') + 1
    }
  }

  private classDeclaration(i: number): number {
    const word = this.is(i, '@') ? i + 1 : i
    const name = this.at(word + 1).text
    const outer = this.owners[this.owners.length - 1]
    const generic = this.within(name, () => this.genericNames(word + 2))
    const open = this.find(generic.next, this.tokens.length, '{')
    const close = this.close(open)
    const supers: TypeRef[] = []
    this.withGenerics(generic.names, true, () => {
      this.within(name, () => {
        let at = this.is(generic.next, '(') ? this.close(generic.next) + 1 : generic.next
        while (at < open) {
          if (this.is(at, 'permits')) {
            this.useTypes(at + 1, open)
            break
          }
          const type = this.takeType(at)
          if (type) supers.push(type.ref)
          at = type ? type.next : at + 1
        }
      })
      const kind: Declaration['kind'] = this.is(word, 'interface') ? 'interface' : this.is(word, 'enum') ? 'enum' : 'class'
      this.declare(name, kind, i, close + 1, { outer, supers, generics: generic.names, header: open })
      this.owners.push(name)
      this.within(name, () => {
        if (this.is(generic.next, '(')) {
          this.inScope(open, () =>
            this.parameters(generic.next + 1, this.close(generic.next), (field, type, at) => {
              this.declare(field, 'field', at, at + 1, { owner: name, type })
            })
          )
        }
        this.members(this.is(word, 'enum') ? this.constants(open + 1, close, name) : open + 1, close)
      })
      this.owners.pop()
    })
    return close + 1
  }

  private members(i: number, end: number): void {
    while (i < end) i = this.is(i, ';') ? i + 1 : this.member(i, end)
  }

  /** `RED("r"), BLUE { ... };` */
  private constants(i: number, end: number, owner: string): number {
    while (i < end && !this.is(i, ';')) {
      i = this.modifiers(i)
      if (!this.isName(i)) return i
      this.declare(this.at(i).text, 'field', i, i + 1, { owner, type: { n: owner } })
      i++
      if (this.is(i, '(')) {
        this.walk(i + 1, this.close(i))
        i = this.close(i) + 1
      }
      if (this.is(i, '{')) {
        this.anonymous(i, { n: owner })
        i = this.close(i) + 1
      }
      if (this.is(i, ',')) i++
    }
    return i + 1
  }

  /** The members of `new Thing() { ... }`. They have no name of their own, so their uses count for the code around them. */
  private anonymous(open: number, type: TypeRef): void {
    const close = this.close(open)
    const receiver = this.typed(type)
    this.inScope(close, () => {
      let i = open + 1
      while (i < close) {
        i = this.modifiers(i)
        if (this.classAt(i)) {
          i = this.classDeclaration(i)
          continue
        }
        const generic = this.genericNames(i)
        i = generic.next
        i = this.withGenerics(generic.names, false, () => {
          const type = this.type(i)
          if (!type || !this.isName(type.next)) return this.is(i, '{') ? this.body(i, close) : i + 1
          this.useTypes(i, type.next)
          this.declareLocalMember(this.at(type.next).text, type.ref)
          if (this.is(type.next + 1, '(')) return this.callable(type.next + 1, close)
          const stop = this.find(type.next, close, ';')
          this.walk(type.next + 1, stop)
          return stop + 1
        })
      }
    }, receiver)
  }
  private declareLocalMember(name: string, type: TypeRef): void {
    this.declareLocal(name, this.typed(type))
  }

  protected statement(i: number, end: number): number | undefined {
    if (this.is(i, '@') && !this.is(i + 1, 'interface')) return this.modifiers(i)
    if (this.classAt(i) && this.is(i - 1, ';', '{', '}', 'final', 'abstract', 'static')) return this.classDeclaration(i)
    if (this.is(i, 'new')) return this.chain(i)?.next
    if (this.is(i, 'catch') && this.is(i + 1, '(')) {
      const close = this.close(i + 1)
      const body = this.close(close + 1)
      this.pushScope(body)
      let at = this.modifiers(i + 2)
      let type = this.takeType(at)
      while (type && this.is(type.next, '|')) {
        at = type.next + 1
        type = this.takeType(at)
      }
      if (type) this.declareLocal(this.at(type.next).text, this.typed(type.ref))
      return close + 1
    }
    if (this.is(i, 'instanceof', 'case')) {
      const type = this.type(this.is(i + 1, 'final') ? i + 2 : i + 1)
      if (!type) return undefined
      if (this.isName(type.next)) {
        this.useTypes(i + 1, type.next)
        this.declareLocal(this.at(type.next).text, this.typed(type.ref))
        return type.next + 1
      }
      if (this.is(type.next, '(')) return this.pattern(i + 1)
      // `case RED` names a constant of the enum, not something visible here
      if (this.is(i, 'case') && this.is(type.next, ':', '->', ',')) {
        const stop = this.find(i, end, ':', '->')
        for (let at = i + 1; at < stop; at++) if (this.is(at + 1, '.')) at = this.chain(at)!.next
        return stop
      }
      if (this.is(i, 'instanceof')) {
        this.useTypes(i + 1, type.next)
        return type.next
      }
      return undefined
    }
    if (this.is(i, 'for', 'try') && this.is(i + 1, '(')) {
      const close = this.close(i + 1)
      this.pushScope(this.is(close + 1, '{') ? this.close(close + 1) : this.find(close, end, ';'))
      return i + 2
    }
    if (this.is(i - 1, ';', '{', '}', '(', ':', '->', 'final', ')', 'else', 'do')) return this.localVariable(i, end)
    return undefined
  }

  /** `Point(int x, var y)` */
  private pattern(i: number): number {
    const type = this.takeType(i)
    if (!type) return i + 1
    if (!this.is(type.next, '(')) {
      if (this.isName(type.next)) this.declareLocal(this.at(type.next).text, this.typed(type.ref))
      return this.isName(type.next) ? type.next + 1 : type.next
    }
    const close = this.close(type.next)
    for (let at = type.next + 1; at < close; at++) at = this.pattern(at)
    return close + 1
  }

  private localVariable(i: number, end: number): number | undefined {
    if (!this.isName(i) && !this.is(i, ...PRIMITIVES)) return undefined
    const type = this.type(i)
    if (!type || !this.isName(type.next) || !this.is(type.next + 1, '=', ';', ':', ',', '[', ')')) return undefined
    const isVar = this.is(i, 'var')
    if (!isVar) this.useTypes(i, type.next)
    const name = this.at(type.next).text
    if (this.is(type.next + 1, ':')) {
      const list = this.valueOf(type.next + 2, this.find(type.next + 2, end, ')', ';'))
      this.declareLocal(name, isVar ? this.expr({ k: 'item', of: list }) : this.typed(type.ref))
      return type.next + 2
    }
    const stop = this.find(type.next, end, ';')
    let at = type.next
    while (at < stop) {
      const comma = this.fieldEnd(at + 1, stop)
      const local = this.at(at).text
      if (isVar) this.declareLocal(local, this.is(at + 1, '=') ? this.valueOf(at + 2, comma) : 0)
      else this.declareLocal(local, this.typed(this.is(at + 1, '[') ? { n: '[]', a: [type.ref] } : type.ref))
      if (this.is(at + 1, '=')) this.walk(at + 2, comma)
      at = comma + 1
    }
    return stop
  }

  protected primary(i: number) {
    if (this.is(i, 'new')) {
      const type = this.takeType(i + 1)
      let next = type?.next ?? i + 2
      // `new Thing<>()`
      if (this.is(next, '<') && this.is(next + 1, '>')) next += 2
      if (!type) return { value: 0, next }
      if (this.is(next, '[')) {
        while (this.is(next, '[')) {
          this.walk(next + 1, this.close(next))
          next = this.close(next) + 1
        }
        return { value: this.typed({ n: '[]', a: [type.ref] }), next }
      }
      if (this.is(next, '{')) return { value: this.typed(type.ref), next } // An array with values
      this.markTypeCalled(i + 1)
      if (this.is(next, '(')) {
        this.readArguments(next, this.close(next), 0)
        next = this.close(next) + 1
      }
      if (this.is(next, '{')) {
        this.anonymous(next, type.ref)
        next = this.close(next) + 1
      }
      return { value: this.typed(type.ref), next }
    }
    if (this.is(i, '(') && this.isCast(i)) {
      const close = this.close(i)
      const type = this.takeType(i + 1)!
      const inner = this.chain(close + 1)
      return { value: this.typed(type.ref), next: inner?.next ?? close + 1 }
    }
    if (this.is(i, 'switch') && this.is(i + 1, '(')) return null
    return super.primary(i)
  }

  private isCast(i: number): boolean {
    const close = this.close(i)
    const type = this.type(i + 1)
    if (!type || type.next !== close) return false
    if (this.is(close + 1, '->')) return false
    return this.is(i + 1, ...PRIMITIVES) || this.isName(close + 1) || this.is(close + 1, '(', 'this', 'super', 'new', '!') || this.at(close + 1).kind === 'string'
  }

  protected lambda(i: number, close: number): number | undefined {
    if (!this.is(close + 1, '->') || this.is(i - 1, 'case')) return undefined
    const names: Array<[string, number]> = []
    if (close === i) names.push([this.at(i).text, this.lambdaItem])
    else {
      const typed = this.type(i + 1)
      if (typed && this.isName(typed.next)) {
        const end = this.lambdaEnd(close + 2)
        this.pushScope(end)
        this.parameters(i + 1, close)
        return this.lambdaBody(close + 2, end)
      }
      for (let at = i + 1; at < close; at++) if (this.isName(at)) names.push([this.at(at).text, 0])
      if (names.length === 1) names[0][1] = this.lambdaItem
    }
    const end = this.lambdaEnd(close + 2)
    this.pushScope(end)
    for (const [name, value] of names) this.declareLocal(name, value)
    return this.lambdaBody(close + 2, end)
  }
  private lambdaEnd(body: number): number {
    return this.is(body, '{') ? this.close(body) : this.expressionEnd(body, this.tokens.length)
  }
  private lambdaBody(body: number, end: number): number {
    this.walk(this.is(body, '{') ? body + 1 : body, end)
    this.popScope()
    return this.is(body, '{') ? end + 1 : end
  }
}

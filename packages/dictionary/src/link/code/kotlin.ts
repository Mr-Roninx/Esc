import type { Declaration, TypeRef } from './facts'
import { CodeReader } from './reader'

const KEYWORDS = new Set(
  'as break class continue do else false for fun if in interface is null object package return super this throw true try typealias val var when while'.split(' ')
)
const MODIFIERS = new Set(
  ('public private protected internal open abstract final sealed data enum annotation inner value inline override suspend operator infix ' +
    'tailrec external const lateinit vararg noinline crossinline reified expect actual companion').split(' ')
)
/** Functions that run a lambda with the value itself: as `this`, or as its only parameter. */
const AS_THIS = ['apply', 'run', 'with']

export class KotlinReader extends CodeReader {
  protected readonly keywords = KEYWORDS

  protected readFile(): void {
    let i = 0
    while (i < this.tokens.length) {
      if (this.is(i, 'package') || this.is(i, 'import')) {
        const end = this.find(i, this.tokens.length, ';')
        const as = this.find(i, end, 'as')
        const names = this.tokens.slice(i + 1, as).map((token) => token.text)
        if (this.is(i, 'package')) this.package = names.join('')
        else {
          const name = names.pop()!
          this.imports.push({ from: names.slice(0, -1).join(''), name, ...(as < end ? { as: this.at(as + 1).text } : {}) })
        }
        i = end + 1
      } else i = this.member(i, this.tokens.length)
    }
  }

  protected type(i: number): { ref: TypeRef; next: number } | null {
    while (this.is(i, '@')) i = this.skipAnnotation(i)
    while (this.is(i, 'in', 'out', 'suspend', 'vararg') && !this.is(i + 1, ',', '>', ')', '.')) i++
    let parsed: { ref: TypeRef; next: number } | null
    if (this.is(i, '*')) return { ref: { n: '?' }, next: i + 1 }
    if (this.is(i, '(')) {
      const close = this.close(i)
      if (this.is(close + 1, '->')) {
        const result = this.type(close + 2)
        return result && { ref: { n: 'Function', a: [result.ref] }, next: result.next }
      }
      const inner = this.type(i + 1)
      parsed = inner && { ref: inner.ref, next: close + 1 }
    } else parsed = super.type(i)
    if (!parsed) return null
    while (this.is(parsed.next, '?')) parsed = { ref: parsed.ref, next: parsed.next + 1 }
    if (this.is(parsed.next, '.') && this.is(parsed.next + 1, '(')) {
      const result = this.type(parsed.next + 1) // Receiver.(A) -> B
      if (result) return result
    }
    return parsed
  }

  private skipAnnotation(i: number): number {
    i++
    if (this.is(i + 1, ':')) i += 2 // @field:Name
    if (this.is(i, '[')) return this.close(i) + 1
    i++
    while (this.is(i, '.')) i += 2
    return this.is(i, '(') && this.at(i).start === this.at(i - 1).end ? this.close(i) + 1 : i
  }

  private modifiers(i: number): number {
    for (;;) {
      if (this.is(i, '@')) {
        const next = this.skipAnnotation(i)
        const open = this.find(i, next, '(')
        this.useTypes(this.is(i + 2, ':') ? i + 3 : i + 1, open)
        if (open < next) this.walk(open + 1, next - 1)
        i = next
      } else if (this.is(i, ';')) i++
      else if (MODIFIERS.has(this.at(i).text) && this.at(i).kind === 'name' && (this.at(i + 1).kind === 'name' || this.is(i + 1, '@'))) i++
      else if (this.is(i, 'fun') && this.is(i + 1, 'interface')) i++
      else return i
    }
  }

  private member(from: number, end: number): number {
    const owner = this.owners[this.owners.length - 1]
    let start = from
    while (this.is(start, ';')) start++
    const i = this.within(owner ?? null, () => this.modifiers(start))
    if (this.is(i, 'class', 'interface', 'object')) return this.classDeclaration(start, i)
    if (this.is(i, 'fun')) return this.functionDeclaration(start, i, end)
    if (this.is(i, 'val', 'var')) return this.property(start, i, end)
    if (this.is(i, 'typealias')) {
      const stop = this.find(i, end, ';')
      const type = this.type(this.find(i, stop, '=') + 1)
      this.within(this.at(i + 1).text, () => this.useTypes(i + 3, stop))
      this.declare(this.at(i + 1).text, 'type', start, stop, { type: type?.ref })
      return stop + 1
    }
    return this.within(owner ?? null, () => {
      if (this.is(i, 'init') && this.is(i + 1, '{')) return this.block(i + 1)
      if (this.is(i, 'constructor') && this.is(i + 1, '(')) {
        const close = this.close(i + 1)
        const open = this.find(close, end, '{', ';')
        const stop = this.is(open, '{') ? this.close(open) : open
        this.inScope(stop, () => {
          this.parameters(i + 2, close)
          this.walk(close + 1, open)
          this.walk(open + 1, stop)
        })
        return stop + 1
      }
      const next = Math.max(this.find(i, end, ';'), i + 1)
      if (this.scopesEmpty()) this.inScope(next, () => this.walk(i, next))
      return next
    })
  }
  private scopesEmpty(): boolean {
    return this.owners.length === 0
  }

  private block(open: number, receiver?: number): number {
    const close = this.close(open)
    this.inScope(close, () => this.walk(open + 1, close), receiver)
    return close + 1
  }

  private classDeclaration(start: number, i: number): number {
    const companion = this.is(i, 'object') && this.is(i - 1, 'companion')
    const outer = this.owners[this.owners.length - 1]
    let at = i + 1
    // The members of a companion are used as if they belong to the class around it
    const own = this.isName(at) && !(companion && this.is(at, 'constructor')) ? this.at(at++).text : undefined
    const name = companion && outer ? outer : (own ?? 'Companion')
    const generic = this.within(name, () => this.genericNames(at))
    at = generic.next
    const kind: Declaration['kind'] = this.is(i, 'interface') ? 'interface' : this.is(i - 1, 'enum') ? 'enum' : 'class'
    return this.withGenerics(generic.names, true, () => {
      let supers: TypeRef[] = []
      const fields: Array<() => void> = []
      const result = this.within(name, () => {
        at = this.modifiers(at)
        if (this.is(at, 'constructor')) at++
        const primary = this.is(at, '(') ? at : -1
        if (primary >= 0) at = this.close(primary) + 1
        const stop = this.classEnd(at)
        const body = this.find(at, stop, '{')
        const end = this.is(body, '{') ? this.close(body) + 1 : stop
        return this.inScope(end, () => {
          if (primary >= 0) {
            this.parameters(primary + 1, this.close(primary), (field, type, place) => {
              fields.push(() => this.declare(field, 'field', place, place + 1, { owner: name, type }))
            })
          }
          if (this.is(at, ':')) supers = this.superTypes(at + 1, body)
          if (!companion || !outer) {
            this.declare(name, kind, start, end, { outer, supers, generics: generic.names, header: Math.min(body, end) })
          }
          for (const add of fields) add()
          this.owners.push(name)
          if (this.is(body, '{')) {
            const close = this.close(body)
            let member = kind === 'enum' ? this.constants(body + 1, close, name) : body + 1
            while (member < close) member = this.member(member, close)
          }
          this.owners.pop()
          return end
        })
      })
      return result
    })
  }
  /** Where a class ends when it has no body. */
  private classEnd(i: number): number {
    const end = this.find(i, this.tokens.length, ';', ')', '}', ',')
    const body = this.find(i, this.tokens.length, '{')
    return body < end ? body + 1 : this.is(i, ':') ? this.superEnd(i + 1) : end
  }
  private superEnd(i: number): number {
    return this.find(i, this.tokens.length, ';', '{', ')', '}')
  }

  private superTypes(i: number, end: number): TypeRef[] {
    const supers: TypeRef[] = []
    while (i < end) {
      const type = this.takeType(i)
      if (!type) {
        i++
        continue
      }
      supers.push(type.ref)
      const comma = this.find(type.next, end, ',')
      this.walk(type.next, comma) // Arguments, or `by something`
      i = comma + 1
    }
    return supers
  }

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
      if (this.is(i, '{')) i = this.objectBody(i, [{ n: owner }])
      if (this.is(i, ',')) i++
    }
    return i + 1
  }

  private parameters(i: number, end: number, onField?: (name: string, type: TypeRef, at: number) => void): void {
    while (i < end) {
      const comma = this.find(i, end, ',')
      const at = this.modifiers(i)
      const isField = this.is(at, 'val', 'var')
      const name = isField ? at + 1 : at
      const type = this.is(name + 1, ':') ? this.takeType(name + 2) : null
      if (this.at(name).kind === 'name') {
        if (isField && type) onField?.(this.at(name).text, type.ref, name)
        this.walk(type?.next ?? name + 1, comma)
        this.declareLocal(this.at(name).text, this.typed(type?.ref))
      }
      i = comma + 1
    }
  }

  private functionDeclaration(start: number, i: number, end: number, isLocal = false): number {
    const owner = this.owners[this.owners.length - 1]
    const generic = this.genericNames(i + 1)
    return this.withGenerics(generic.names, false, () => {
      let at = generic.next
      // `fun Receiver<T>.name(`
      let extended: TypeRef | undefined
      let nameAt = at
      const open = this.find(at, end, '(')
      if (this.is(at, '(')) nameAt = this.close(at) + 2
      else nameAt = this.find(at, end, '(') - 1
      if (this.is(nameAt - 1, '.', '?.')) {
        extended = this.receiverType(at, nameAt - 1)
      }
      const params = this.is(at, '(') ? nameAt + 1 : open
      const name = this.at(nameAt).text
      const label = isLocal ? this.by : this.label(name)
      if (!this.is(params, '(') || this.at(nameAt).kind !== 'name') return this.anonymousFunction(at, end)
      return this.within(label, () => {
        if (extended) this.useTypes(at, nameAt - 1)
        const close = this.close(params)
        at = close + 1
        let type: TypeRef | undefined
        if (this.is(at, ':')) {
          const result = this.takeType(at + 1)
          type = result?.ref
          at = result?.next ?? at + 1
        }
        if (this.is(at, 'where')) at = this.find(at, end, '{', '=', ';')
        const stop = this.is(at, '{') ? this.close(at) + 1 : this.find(at, end, ';', '}', ')')
        let value: number | undefined
        if (isLocal) this.declareLocal(name, 0)
        this.inScope(
          stop,
          () => {
            this.parameters(params + 1, close)
            if (this.is(at, '=')) {
              value = type ? undefined : this.valueOf(at + 1, stop)
              this.walk(at + 1, stop)
            } else if (this.is(at, '{')) this.walk(at + 1, stop - 1)
          },
          extended && this.typed(extended)
        )
        if (!isLocal) {
          this.declare(name, owner ? 'method' : 'function', start, stop, {
            owner,
            type: type ?? (value ? undefined : { n: 'Unit' }),
            value,
            extends: extended,
            header: Math.min(at, stop),
          })
        }
        return stop
      })
    })
  }
  private receiverType(i: number, end: number): TypeRef | undefined {
    // The type reader takes the function's name along: `String.shorten` has to stop before the dot
    const whole = this.type(i)
    if (!whole) return undefined
    if (whole.next <= end) return whole.ref
    const names = this.tokens.slice(i, end).map((token) => token.text)
    return this.typeRef(names.filter((name) => name !== '?').join(''))
  }
  /** `fun(x: Int) = x + 1` as a value. */
  private anonymousFunction(open: number, end: number): number {
    const close = this.close(open)
    const body = this.find(close, end, '{', '=', ';')
    const stop = this.is(body, '{') ? this.close(body) : this.expressionEnd(body, end)
    this.inScope(stop, () => {
      this.parameters(open + 1, close)
      this.useTypes(close + 1, body)
      this.walk(body + 1, stop)
    })
    return this.is(body, '{') ? stop + 1 : stop
  }

  private property(start: number, i: number, end: number): number {
    const owner = this.owners[this.owners.length - 1]
    const generic = this.genericNames(i + 1)
    let at = generic.next
    const stop = this.find(at, end, ';')
    if (this.is(at, '(')) {
      this.within(owner ?? null, () => this.inScope(stop, () => this.walk(at, stop)))
      return stop + 1
    }
    let extended: TypeRef | undefined
    const typed = this.find(at, stop, ':', '=', 'by')
    if (this.is(typed - 2, '.')) extended = this.receiverType(at, typed - 2)
    at = typed - 1
    const name = this.at(at).text
    return this.within(owner ?? name, () => {
      let type: TypeRef | undefined
      at++
      if (this.is(at, ':')) {
        const parsed = this.takeType(at + 1)
        type = parsed?.ref
        at = parsed?.next ?? at + 1
      }
      let value: number | undefined
      let next = stop + 1
      this.inScope(stop, () => {
        if (this.is(at, '=')) value = this.valueOf(at + 1, stop)
        else if (this.is(at, 'by') && this.is(at + 1, 'lazy')) {
          const open = this.find(at + 1, stop, '{')
          const close = this.is(open, '{') ? this.close(open) : open
          this.inScope(close, () => {
            const first = this.valueOf(open + 1, this.is(close - 1, ';') ? close - 1 : close)
            value = first
          })
        }
        this.walk(at, stop)
      }, extended && this.typed(extended))
      // `get() = ...` and `set(value) { ... }` on the next lines
      for (;;) {
        let accessor = next
        while (this.is(accessor, ';')) accessor++
        accessor = this.modifiers(accessor)
        if (!this.is(accessor, 'get', 'set')) break
        if (!this.is(accessor + 1, '(')) {
          if (!this.is(accessor + 1, ';')) break
          next = accessor + 2
          continue
        }
        const close = this.close(accessor + 1)
        const body = this.find(close, end, '{', '=', ';')
        const bodyEnd = this.is(body, '{') ? this.close(body) : this.find(body, end, ';')
        this.inScope(bodyEnd, () => {
          if (this.is(accessor, 'set') && this.isName(accessor + 2)) this.declareLocal(this.at(accessor + 2).text, this.typed(type))
          this.declareLocal('field', this.typed(type))
          if (this.is(accessor, 'get') && this.is(body, '=')) value ??= this.valueOf(body + 1, bodyEnd)
          this.walk(body + 1, bodyEnd)
        }, extended && this.typed(extended))
        next = bodyEnd + 1
      }
      this.declare(name, owner ? 'field' : 'variable', start, stop, { owner, type, value: type ? undefined : value, extends: extended, header: Math.min(at, stop) })
      return next
    })
  }

  /** The body of `object : Type { ... }`. */
  private objectBody(open: number, supers: TypeRef[]): number {
    const close = this.close(open)
    this.inScope(close, () => {
      let i = open + 1
      while (i < close) {
        while (this.is(i, ';')) i++
        i = this.modifiers(i)
        if (this.is(i, 'fun')) i = this.functionDeclaration(i, i, close, true)
        else if (this.is(i, 'val', 'var')) i = this.localVariable(i, close)
        else if (i < close) i = this.is(i, '{') ? this.block(i) : i + 1
      }
    }, supers[0] && this.typed(supers[0]))
    return close + 1
  }

  protected statement(i: number, end: number): number | undefined {
    if (this.is(i, '@') && !this.is(i - 1, 'return', 'this', 'break', 'continue')) return this.modifiers(i)
    if (this.is(i, 'val', 'var')) return this.localVariable(i, end)
    if (this.is(i, 'fun')) return this.functionDeclaration(i, i, end, true)
    if (this.is(i, 'class', 'interface') && this.isName(i + 1)) return this.classDeclaration(i, i)
    if (this.is(i, 'for') && this.is(i + 1, '(')) {
      const close = this.close(i + 1)
      const at = this.find(i + 2, close, 'in')
      const list = this.valueOf(at + 1, close)
      this.walk(at + 1, close)
      const body = close + 1
      this.pushScope(this.is(body, '{') ? this.close(body) : this.find(body, end, ';'))
      this.names(i + 2, at, this.expr({ k: 'item', of: list }))
      return body
    }
    if (this.is(i, 'when') && this.is(i + 1, '(')) {
      const close = this.close(i + 1)
      this.pushScope(this.close(close + 1))
      this.walk(i + 2, close)
      return close + 1
    }
    if (this.is(i, 'catch') && this.is(i + 1, '(')) {
      const close = this.close(i + 1)
      this.pushScope(this.close(close + 1))
      this.parameters(i + 2, close)
      return close + 1
    }
    if (this.is(i, 'is', 'as')) {
      const type = this.takeType(this.is(i + 1, '?') ? i + 2 : i + 1)
      return type?.next
    }
    // A named argument
    if (this.isName(i) && this.is(i + 1, '=') && this.is(i - 1, '(', ',')) return i + 2
    if (this.is(i, 'return', 'break', 'continue') && this.is(i + 1, '@')) return i + 3
    return undefined
  }

  private names(i: number, end: number, value: number): void {
    if (this.is(i, '(')) {
      for (let at = i + 1; at < this.close(i); at++) {
        if (this.isName(at)) this.declareLocal(this.at(at).text, 0)
        at = this.find(at, this.close(i), ',')
      }
    } else if (this.is(i + 1, ':')) this.declareLocal(this.at(i).text, this.typed(this.takeType(i + 2)?.ref))
    else if (i < end) this.declareLocal(this.at(i).text, value)
  }

  private localVariable(i: number, end: number): number {
    const at = i + 1
    const nameEnd = this.is(at, '(') ? this.close(at) + 1 : at + 1
    let type: TypeRef | undefined
    let next = nameEnd
    if (this.is(next, ':')) {
      const parsed = this.takeType(next + 1)
      type = parsed?.ref
      next = parsed?.next ?? next + 1
    }
    const stop = this.find(next, end, ';')
    let value = this.typed(type)
    if (this.is(next, '=', 'by')) {
      if (!type && this.is(next, '=')) value = this.valueOf(next + 1, stop)
      this.walk(next + 1, stop)
    }
    if (this.is(at, '(')) this.names(at, nameEnd, 0)
    else this.declareLocal(this.at(at).text, value)
    return stop
  }

  protected primary(i: number) {
    if (this.is(i, 'object') && this.is(i + 1, ':', '{')) {
      const open = this.find(i, this.tokens.length, '{')
      const supers = this.is(i + 1, ':') ? this.superTypes(i + 2, open) : []
      return { value: this.typed(supers[0]), next: this.objectBody(open, supers) }
    }
    if (this.is(i, 'this', 'super') && (this.is(i + 1, '@') || this.is(i + 1, '<'))) {
      if (this.is(i + 1, '@')) return { value: this.expr({ k: this.is(i, 'this') ? 'self' : 'super', owner: this.at(i + 2).text }), next: i + 3 }
      return { value: super.primary(i)!.value, next: this.genericNames(i + 1).next }
    }
    if (this.is(i, '{')) return this.isLambda(i) ? { value: 0, next: this.readLambda(i) } : null
    return super.primary(i)
  }

  /** A `{` that is a value, and not the body of `if` or `while`. */
  private isLambda(i: number): boolean {
    return this.is(i - 1, '=', '(', ',', 'return', '?:', ':', '->') && !(this.is(i - 1, '->') && this.isWhenBranch(i))
  }
  private isWhenBranch(i: number): boolean {
    const close = this.close(i)
    return this.is(close + 1, ';', '}') && this.find(i + 1, close, '->') === close
  }

  protected takesLambda(value: number, i: number): boolean {
    const expr = this.exprAt(value)
    return (expr.k === 'name' || expr.k === 'member') && this.at(i - 1).kind === 'name' && !this.inHeader(i)
  }
  /** `class A : B {` and `for (x in y) {` are read elsewhere; what is left is `if (...) x {`, which is not valid. */
  private inHeader(i: number): boolean {
    return this.is(i - 2, 'is', 'as')
  }

  protected trailingLambda(called: number, i: number): number {
    const expr = this.exprAt(called)
    const name = expr.k === 'member' || expr.k === 'name' ? expr.n : ''
    const receiver = this.receiver(called)
    const before = this.lambdaItem
    this.lambdaItem = !receiver ? 0 : ['let', 'also', 'takeIf', 'takeUnless', 'use'].includes(name) ? receiver : this.expr({ k: 'item', of: receiver })
    const next = this.readLambda(i, AS_THIS.includes(name) && receiver ? receiver : undefined)
    this.lambdaItem = before
    return next
  }

  private readLambda(open: number, receiver?: number): number {
    const close = this.close(open)
    const item = this.lambdaItem
    this.inScope(
      close,
      () => {
        let i = open + 1
        const arrow = this.find(i, close, '->', ';', '{')
        if (this.is(arrow, '->')) {
          const single = this.find(i, arrow, ',') === arrow
          while (i < arrow) {
            const comma = this.find(i, arrow, ',')
            this.names(i, comma, single ? item : 0)
            i = comma + 1
          }
          i = arrow + 1
        } else if (!receiver) this.declareLocal('it', item)
        this.lambdaItem = 0
        this.walk(i, close)
        this.lambdaItem = item
      },
      receiver
    )
    return close + 1
  }
}

import type { Declaration, Import, TypeRef } from './facts'
import { CodeReader } from './reader'

const KEYWORDS = new Set(
  ('assert await break case catch class const continue default do else enum extends false final finally for if in is new null rethrow ' +
    'return super switch this throw true try var void when while with yield').split(' ')
)
const MODIFIERS = ['external', 'abstract', 'base', 'sealed', 'static', 'late', 'final', 'const', 'covariant', 'augment', 'required', 'var']

export class DartReader extends CodeReader {
  protected readonly keywords = KEYWORDS

  protected readFile(): void {
    let i = 0
    while (i < this.tokens.length) {
      if (this.is(i, 'import', 'export', 'part', 'library') && !this.is(i + 1, '(', '=')) {
        const end = this.find(i, this.tokens.length, ';')
        this.directive(i, end)
        i = end + 1
      } else i = this.member(i, this.tokens.length)
    }
  }

  private directive(i: number, end: number): void {
    const from = this.at(i + 1).text
    if (this.is(i, 'library') || this.is(i + 1, 'of')) return
    if (this.is(i, 'part')) {
      this.parts.push(from)
      return
    }
    const item: Import = { from, name: '*' }
    if (this.is(i, 'export')) item.exported = true
    for (let at = i + 2; at < end; at++) {
      if (this.is(at, 'as')) {
        item.as = this.at(at + 1).text
        delete item.name
      } else if (this.is(at, 'show', 'hide')) {
        const names: string[] = []
        const list = this.at(at).text as 'show' | 'hide'
        while (at + 1 < end && !this.is(at + 1, 'show', 'hide')) if (!this.is(++at, ',')) names.push(this.at(at).text)
        item[list] = names
      }
    }
    this.imports.push(item)
  }

  protected type(i: number): { ref: TypeRef; next: number } | null {
    let parsed: { ref: TypeRef; next: number } | null
    if (this.is(i, 'void')) parsed = { ref: { n: 'void' }, next: i + 1 }
    else if (this.is(i, '(')) {
      const close = this.close(i)
      const isArgument = this.is(i - 1, '<', ',') && this.is(close + 1, '>', ',')
      if (!isArgument && !this.isName(close + 1) && !this.is(close + 1, '?')) return null
      parsed = { ref: { n: '?' }, next: close + 1 } // A record
    } else if (this.is(i, 'Function') && this.is(i + 1, '(', '<')) parsed = { ref: { n: 'Function' }, next: i }
    else parsed = super.type(i)
    if (!parsed) return null
    if (this.is(parsed.next, '?') && !this.isValueStart(parsed.next + 1)) parsed = { ref: parsed.ref, next: parsed.next + 1 }
    // `void Function(int) callback`
    while (this.is(parsed.next, 'Function') && this.is(parsed.next + 1, '(', '<')) {
      const open: number = this.genericNames(parsed.next + 1).next
      const next: number = this.close(open) + 1
      parsed = { ref: { n: 'Function', a: [parsed.ref] }, next: this.is(next, '?') ? next + 1 : next }
    }
    return parsed
  }
  /** Tells `Type? name` from `test ? a : b`. */
  private isValueStart(i: number): boolean {
    if (!this.isName(i)) return !this.is(i, ')', ',', '>', '}', 'Function', '(', 'get', '=', ']', ';', '{', 'in')
    return !this.is(i + 1, '=', ';', ',', ')', '(', '{', '}', '=>', 'in', '<', ']') && !this.is(i, 'get', 'Function', 'operator')
  }

  private modifiers(i: number): number {
    for (;;) {
      if (this.is(i, '@')) {
        i++
        const name = i
        i++
        while (this.is(i, '.')) i += 2
        this.useTypes(name, i)
        if (this.is(i, '(') && this.at(i).start === this.at(i - 1).end) {
          this.walk(i + 1, this.close(i))
          i = this.close(i) + 1
        }
      } else if (this.is(i, ...MODIFIERS) && !this.is(i + 1, '=', ';', ',', '(', '.')) i++
      else if (this.is(i, 'interface', 'mixin') && this.is(i + 1, 'class')) i++
      else return i
    }
  }

  private classAt(i: number): boolean {
    return (
      (this.is(i, 'class', 'enum', 'mixin') && this.isName(i + 1)) ||
      (this.is(i, 'extension') && (this.isName(i + 1) || this.is(i + 1, '<')) && !this.is(i + 1, '('))
    )
  }

  private member(from: number, end: number): number {
    const owner = this.owners[this.owners.length - 1]
    if (this.is(from, ';')) return from + 1
    const start = this.within(owner ?? null, () => this.modifiers(from))
    let i = start
    if (this.classAt(i)) return this.classDeclaration(from, i)
    if (this.is(i, 'typedef')) {
      const stop = this.find(i, end, ';')
      const equals = this.find(i, stop, '=')
      const name = equals < stop ? this.at(i + 1).text : this.at(this.find(i, stop, '(') - 1).text
      const type = equals < stop ? this.type(equals + 1) : null
      this.within(name, () => this.useTypes(equals < stop ? equals + 1 : i + 1, stop, [name]))
      this.declare(name, 'type', from, stop, { type: type?.ref })
      return stop + 1
    }
    if (owner) {
      const isFactory = this.is(i, 'factory') && this.isName(i + 1)
      const at = isFactory ? i + 1 : i
      // Name(...), Name.other(...)
      if (this.at(at).text === owner && this.is(at + 1, '(', '.')) {
        const open = this.is(at + 1, '(') ? at + 1 : at + 3
        if (this.is(open, '(')) {
          if (open > at + 1) this.declare(this.at(at + 2).text, 'field', at, open, { owner, type: { n: owner } })
          return this.within(owner, () => this.callable(open, end))
        }
      }
    }

    let type = this.type(i)
    // Without a type: `name(...)`, `get name`, `final name = `
    if (type && !this.isName(type.next) && !this.is(type.next, 'operator')) type = null
    if (type && this.is(i, 'get', 'set', 'operator') && !this.is(i + 1, 'get', 'set')) type = null
    if (type && this.is(type.next, 'async', 'sync')) type = null
    const types = type ? [i, type.next] : [i, i]
    if (type) i = type.next
    if (this.is(i, 'get') && this.isName(i + 1) && !this.is(i + 1, '=', ';')) {
      const name = this.at(i + 1).text
      return this.within(this.label(name), () => {
        this.useTypes(types[0], types[1])
        const body = this.find(i, end, '{', '=>', ';')
        let value: number | undefined
        const next = this.functionBody(body, end, undefined, (found) => (value = type ? undefined : found))
        this.declare(name, owner ? 'method' : 'function', from, next, { owner, type: type?.ref, value, header: body, getter: true })
        return next
      })
    }
    if (this.is(i, 'set') && this.isName(i + 1) && this.is(i + 2, '(')) return this.within(this.label(this.at(i + 1).text), () => this.callable(i + 2, end))
    if (this.is(i, 'operator')) {
      const open = this.find(this.is(i + 1, '[') || this.is(i + 1, '(') ? this.close(i + 1) + 1 : i + 2, end, '(')
      return this.within(owner ?? null, () => {
        this.useTypes(types[0], types[1])
        return this.callable(open, end)
      })
    }
    if (!this.isName(i)) return from + 1 > i ? from + 1 : i + 1
    const name = this.at(i).text
    const generic = this.genericNames(i + 1)
    if (this.is(generic.next, '(')) {
      return this.withGenerics(generic.names, false, () =>
        this.within(this.label(name), () => {
          this.useTypes(types[0], types[1], generic.names)
          const again = type && generic.names.length > 0 ? this.type(types[0]) : type
          let value: number | undefined
          const next = this.callable(generic.next, end, (found) => (value = again ? undefined : found))
          const header = this.find(this.close(generic.next), end, '{', '=>', ';')
          this.declare(name, owner ? 'method' : 'function', from, next, { owner, type: again?.ref, value, header })
          return next
        })
      )
    }
    return this.within(owner ?? name, () => {
      this.useTypes(types[0], types[1])
      const stop = this.find(i, end, ';')
      let at = i
      while (at < stop) {
        const comma = this.find(at, stop, ',')
        const value = this.is(at + 1, '=') ? this.valueOf(at + 2, comma) : 0
        this.walk(at + 1, comma)
        if (this.isName(at)) {
          this.declare(this.at(at).text, owner ? 'field' : 'variable', at === i ? from : at, comma, {
            owner,
            type: type?.ref,
            value: type ? undefined : value,
          })
        }
        at = comma + 1
      }
      return stop + 1
    })
  }

  private classDeclaration(start: number, i: number): number {
    const outer = this.owners[this.owners.length - 1]
    const isExtension = this.is(i, 'extension')
    let at = i + 1
    if (isExtension && this.is(at, 'type') && this.isName(at + 1)) at++
    if (this.is(at, 'const')) at++
    const name = this.is(at, 'on', '<') ? `extension@${this.at(i).line}` : this.at(at++).text
    const generic = this.within(name, () => this.genericNames(at))
    const open = this.find(generic.next, this.tokens.length, '{', ';')
    const close = this.is(open, '{') ? this.close(open) : open
    this.withGenerics(generic.names, true, () => {
      const supers: TypeRef[] = []
      let extended: TypeRef | undefined
      this.within(name, () => {
        for (let place = generic.next; place < open; ) {
          if (this.is(place, 'on', 'extends', 'with', 'implements', ',', '=')) {
            const type = this.takeType(place + 1)
            if (type && isExtension && this.is(place, 'on')) extended = type.ref
            else if (type) supers.push(type.ref)
            place = type?.next ?? place + 1
          } else if (this.is(place, '(')) {
            this.inScope(open, () => this.parameters(place + 1, this.close(place)))
            place = this.close(place) + 1
          } else place++
        }
        // What a mixin adds comes before what the parent has
        supers.reverse()
        const kind: Declaration['kind'] = this.is(i, 'enum') ? 'enum' : 'class'
        this.declare(name, kind, start, close + 1, { outer, supers, generics: generic.names, extends: extended, header: open })
        this.owners.push(name)
        if (this.is(open, '{')) {
          let member = this.is(i, 'enum') ? this.constants(open + 1, close, name) : open + 1
          while (member < close) member = this.member(member, close)
        }
        this.owners.pop()
      })
    })
    return close + 1
  }

  private constants(i: number, end: number, owner: string): number {
    while (i < end && !this.is(i, ';')) {
      i = this.modifiers(i)
      if (!this.isName(i)) return i + 1
      this.declare(this.at(i).text, 'field', i, i + 1, { owner, type: { n: owner } })
      const comma = this.find(i, end, ',', ';')
      this.inScope(comma, () => this.walk(i + 1, comma))
      i = this.is(comma, ',') ? comma + 1 : comma
    }
    return i + 1
  }

  private parameters(i: number, end: number): void {
    while (i < end) {
      if (this.is(i, '{', '[')) {
        this.parameters(i + 1, this.close(i))
        i = this.close(i) + 1
        continue
      }
      const comma = this.find(i, end, ',')
      let at = this.modifiers(i)
      if (this.is(at, 'this', 'super') && this.is(at + 1, '.')) {
        const owner = this.owners[this.owners.length - 1]
        const name = this.at(at + 2).text
        this.declareLocal(name, owner ? this.expr({ k: 'member', of: this.expr({ k: this.is(at, 'this') ? 'self' : 'super', owner }), n: name }) : 0)
        this.walk(at + 3, comma)
        i = comma + 1
        continue
      }
      const type = this.type(at)
      if (type && (this.isName(type.next) || this.is(type.next, 'this', 'super'))) {
        this.useTypes(at, type.next)
        at = type.next
        if (this.is(at, 'this', 'super')) at += 2
        this.declareLocal(this.at(at).text, this.is(at + 1, '(') ? 0 : this.typed(type.ref))
      } else if (this.isName(at)) this.declareLocal(this.at(at).text, 0)
      this.walk(at + 1, comma)
      i = comma + 1
    }
  }

  /** Reads parameters, what a constructor sets, and the body. */
  private callable(open: number, end: number, onValue?: (value: number) => void): number {
    const close = this.close(open)
    const starts = this.is(close + 1, ':')
    const redirects = this.is(close + 1, '=')
    const body = starts ? this.initializersEnd(close + 2, end) : redirects ? close + 1 : this.find(close + 1, end, '{', '=>', ';')
    return this.functionBody(body, end, () => {
      this.parameters(open + 1, close)
      if (starts) this.initializers(close + 2, body)
      else if (redirects) this.useTypes(body + 1, this.find(body, end, ';'))
    }, onValue)
  }
  private initializers(i: number, stop: number): void {
    while (i < stop) {
      const comma = this.find(i, stop, ',')
      this.walk(this.isName(i) && this.is(i + 1, '=') ? i + 2 : i, comma)
      i = comma + 1
    }
  }
  private initializersEnd(i: number, end: number): number {
    let at = this.find(i, end, '{', ';')
    // `: items = {}` is a value, not the body
    while (this.is(at, '{') && this.is(at - 1, '=', '>', '??', ':', '?', '=>', 'const', '==', '&&', '||')) at = this.find(this.close(at) + 1, end, '{', ';')
    return at
  }

  private functionBody(body: number, end: number, before?: () => void, onValue?: (value: number) => void): number {
    const isBlock = this.is(body, '{')
    const stop = isBlock ? this.close(body) : this.is(body, '=>') ? this.expressionEnd(body + 1, end) : this.find(body, end, ';')
    this.inScope(stop, () => {
      before?.()
      if (this.is(body, '=>')) onValue?.(this.valueOf(body + 1, stop))
      if (isBlock || this.is(body, '=>')) this.walk(body + 1, stop)
    })
    return isBlock ? stop + 1 : this.is(stop, ';') ? stop + 1 : stop
  }

  protected statement(i: number, end: number): number | undefined {
    if (this.is(i, '@')) return this.modifiers(i)
    if (this.is(i, 'await') && this.is(i + 1, 'for')) return i + 1
    if (this.is(i, 'for') && this.is(i + 1, '(')) return this.forLoop(i, end)
    if (this.is(i, 'catch') && this.is(i + 1, '(')) {
      const close = this.close(i + 1)
      const caught = this.is(i - 1, '}') ? null : this.typeBefore(i)
      this.pushScope(this.close(close + 1))
      if (this.isName(i + 2)) this.declareLocal(this.at(i + 2).text, this.typed(caught ?? undefined))
      if (this.isName(i + 4)) this.declareLocal(this.at(i + 4).text, this.typed({ n: 'StackTrace' }))
      return close + 1
    }
    if (this.is(i, 'on') && this.is(i - 1, '}')) return this.takeType(i + 1)?.next
    if (this.is(i, 'is', 'as')) return this.takeType(this.is(i + 1, '!') ? i + 2 : i + 1)?.next
    if (this.is(i, 'case') && !this.is(i + 1, '(')) {
      const type = this.type(i + 1)
      if (type && this.isName(type.next)) {
        this.useTypes(i + 1, type.next)
        this.declareLocal(this.at(type.next).text, this.typed(type.ref))
        return type.next + 1
      }
      return undefined
    }
    // A named argument, and a label
    if ((this.isName(i) || this.is(i, 'default')) && this.is(i + 1, ':') && this.is(i - 1, '(', ',', '{', ';', '}') && !this.is(i - 1, 'case')) {
      if (this.is(i - 1, '(', ',') || this.is(i + 2, 'for', 'while', 'do')) return i + 2
    }
    // `:final name` and `:var name` in a pattern
    if (this.is(i, 'final', 'var') && this.is(i - 1, ':', '(', ',') && this.isName(i + 1)) {
      const type = this.type(i + 1)
      const at = type && this.isName(type.next) ? type.next : i + 1
      if (at > i + 1) this.useTypes(i + 1, at)
      this.declareLocal(this.at(at).text, at > i + 1 ? this.typed(type!.ref) : 0)
      return at + 1
    }
    if (this.is(i - 1, ';', '{', '}', '(', ':', ')', 'else', 'do') || this.is(i, 'final', 'late', 'const', 'var')) return this.localDeclaration(i, end)
    return undefined
  }
  private typeBefore(i: number): TypeRef | null {
    for (let at = i - 1; at > i - 12 && at > 0; at--) if (this.is(at, 'on')) return this.type(at + 1)?.ref ?? null
    return null
  }

  private forLoop(i: number, end: number): number {
    const close = this.close(i + 1)
    const body = close + 1
    this.pushScope(this.is(body, '{') ? this.close(body) : this.is(body, ';') ? body : this.expressionEnd(body, end))
    const at = this.find(i + 2, close, 'in')
    if (at === close) return i + 2
    let item = this.expr({ k: 'item', of: this.valueOf(at + 1, close) })
    let name = this.modifiers(i + 2)
    const type = this.type(name)
    if (type && this.isName(type.next)) {
      this.useTypes(name, type.next)
      item = this.typed(type.ref)
      name = type.next
    }
    this.walk(at + 1, close)
    if (this.is(name, '(')) {
      for (let part = name + 1; part < this.close(name); part++) if (this.isName(part)) this.declareLocal(this.at(part).text, 0)
    } else this.declareLocal(this.at(name).text, item)
    return body
  }

  private localDeclaration(i: number, end: number): number | undefined {
    const at = this.modifiers(i)
    const modified = at > i && !this.is(i, '@')
    if (modified && this.is(at, '(', '[')) {
      const close = this.close(at)
      if (this.is(close + 1, '=')) {
        const stop = this.expressionEnd(close + 2, end)
        this.walk(close + 2, stop)
        for (let name = at + 1; name < close; name++) if (this.isName(name) && !this.is(name + 1, ':')) this.declareLocal(this.at(name).text, 0)
        return stop
      }
      return undefined
    }
    const type = this.type(at)
    if (type && this.isName(type.next)) {
      const after = this.genericNamesEnd(type.next + 1)
      if (this.is(after, '(') && this.startsBody(this.close(after) + 1)) return this.localFunction(type.next, after, end, at)
      if (this.is(type.next + 1, '=', ';', ',', 'in', ')')) {
        this.useTypes(at, type.next)
        return this.variables(type.next, end, type.ref)
      }
    }
    if (modified && this.isName(at) && this.is(at + 1, '=', ';', ',')) return this.variables(at, end)
    if (this.isName(at)) {
      const after = this.genericNamesEnd(at + 1)
      if (this.is(after, '(') && this.startsBody(this.close(after) + 1) && this.is(at - 1, ';', '{', '}')) return this.localFunction(at, after, end)
    }
    return undefined
  }
  private genericNamesEnd(i: number): number {
    if (!this.is(i, '<')) return i
    const args = this.typeArguments(i)
    return args ? args.next : i
  }
  private startsBody(i: number): boolean {
    if (this.is(i, 'async', 'sync')) i++
    if (this.is(i, '*')) i++
    return this.is(i, '{', '=>')
  }

  private localFunction(name: number, open: number, end: number, type?: number): number {
    if (type !== undefined) this.useTypes(type, name)
    this.declareLocal(this.at(name).text, 0)
    return this.callable(open, end)
  }

  private variables(i: number, end: number, type?: TypeRef): number {
    const stop = this.find(i, end, ';')
    while (i < stop) {
      const comma = this.find(i, stop, ',')
      const value = type ? this.typed(type) : this.is(i + 1, '=') ? this.valueOf(i + 2, comma) : 0
      this.walk(i + 1, comma)
      this.declareLocal(this.at(i).text, value)
      i = comma + 1
    }
    return stop
  }

  protected primary(i: number) {
    if (this.is(i, 'const', 'new') && this.at(i + 1).text !== '(') {
      if (this.is(i + 1, '[', '{', '<')) return null
      return this.chain(i + 1)
    }
    if (this.is(i, '<')) {
      // <Type>[...]
      const args = this.typeArguments(i)
      if (args && this.is(args.next, '[', '{')) {
        this.useTypes(i, args.next)
        const close = this.close(args.next)
        this.walk(args.next + 1, close)
        return { value: this.typed({ n: 'List', a: args.refs }), next: close + 1 }
      }
      return null
    }
    return super.primary(i)
  }

  protected lambda(i: number, close: number): number | undefined {
    if (!this.is(i, '(') || !this.startsBody(close + 1)) return undefined
    // `if (x) {` and `switch (x) {` have a body too
    if (this.is(i - 1, 'if', 'while', 'switch', 'for', 'catch')) return undefined
    let body = close + 1
    while (this.is(body, 'async', 'sync', '*')) body++
    const item = this.lambdaItem
    return this.functionBody(body, this.tokens.length, () => {
      const untyped = this.isName(i + 1) && close === i + 2
      if (untyped) this.declareLocal(this.at(i + 1).text, item)
      else this.parameters(i + 1, close)
      this.lambdaItem = 0
    })
  }
}

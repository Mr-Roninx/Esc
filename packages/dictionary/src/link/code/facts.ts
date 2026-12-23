/** A type as written in the code. `T` of a generic class is written `'T`, and `?` means it is not known. */
export interface TypeRef {
  n: string
  a?: TypeRef[]
}

/** Something that has a value. `of` points to another entry in the same file's list. */
export type Expr =
  /** A name that is not a local variable. `inside` lists where to look first: classes, or values by number. */
  | { k: 'name'; n: string; inside?: Array<string | number> }
  | { k: 'member'; of: number; n: string }
  | { k: 'call'; of: number }
  | { k: 'type'; t: TypeRef }
  | { k: 'self' | 'super'; owner: string }
  /** One item of a list, or what a future gives. */
  | { k: 'item'; of: number }
  | { k: 'awaited'; of: number }
  | { k: 'nth'; of: number; i: number }
  | { k: 'unknown' }

export interface Declaration {
  name: string
  /** The class it belongs to. */
  owner?: string
  /** For a class inside another class. */
  outer?: string
  kind: 'class' | 'interface' | 'enum' | 'type' | 'function' | 'method' | 'variable' | 'field'
  line: number
  endLine: number
  signature: string
  /** What it holds, or gives back when called. */
  type?: TypeRef
  value?: number
  /** Generic names of a class. */
  generics?: string[]
  supers?: TypeRef[]
  /** Read like a value, without calling it. */
  getter?: boolean
  /** Kotlin and Dart: the type this function was added to. */
  extends?: TypeRef
}

export interface Import {
  /** Where it comes from, as written. */
  from: string
  /** The name inside it. Missing when the module itself is imported, `*` for everything. */
  name?: string
  /** What it is called here. */
  as?: string
  show?: string[]
  hide?: string[]
  /** Passed on to whoever imports this file. */
  exported?: boolean
}

export interface CodeUse {
  /** The function, method or class it is in, as in `Class.method`. Null for loose code. */
  by: string | null
  value: number
  call: boolean
  line: number
}

/** What one file declares and uses. Working out what the names mean needs the other files too. */
export interface CodeFacts {
  /** The package the file says it belongs to. */
  package: string
  imports: Import[]
  /** Dart: files that are part of the same library. */
  parts: string[]
  declarations: Declaration[]
  exprs: Expr[]
  uses: CodeUse[]
}

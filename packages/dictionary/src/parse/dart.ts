import { lineNumberAt, maskCommentsAndStrings, findMatchingBrace, normalizeEndpointPath } from './polyglot-utils'

export interface DartClassInfo {
  name: string
  superClass?: string
  isWidget: boolean
  isStateNotifierOrBloc: boolean
  isDriftTable: boolean
  isEntityModel: boolean
  line: number
  endLine: number
  columns: Array<{ name: string; dataType: string }>
}

export interface DartFunctionInfo {
  name: string
  className?: string
  signature: string
  line: number
  endLine: number
  isAsync: boolean
}

export interface DartParseResult {
  imports: string[]
  exports: string[]
  classes: DartClassInfo[]
  functions: DartFunctionInfo[]
  renderedWidgets: string[]
  pageRoutes: Array<{ path: string; componentName?: string; line: number }>
  apiCalls: Array<{ method: string; path: string; line: number }>
  calls: string[]
  authSignals: Array<{ type: string; name: string; line: number; authLevel: string }>
  uiElements: Array<{ tag: string; label: string; line: number; apiCalls: string[] }>
  flows: Array<{ name: string; line: number; steps: Array<{ id: string; type: string; label: string }> }>
}

const FLUTTER_CORE_WIDGETS = new Set([
  'Widget', 'BuildContext', 'Scaffold', 'Container', 'Column', 'Row', 'Text', 'Center',
  'Padding', 'SizedBox', 'Expanded', 'Flexible', 'ListView', 'MaterialApp', 'AppBar',
  'SafeArea', 'SingleChildScrollView', 'Form', 'Key', 'EdgeInsets', 'BoxDecoration',
  'Icon', 'Icons', 'Colors', 'Theme', 'FutureBuilder', 'StreamBuilder', 'State',
  'String', 'Future', 'Stream', 'List', 'Map', 'Set', 'Object', 'Dynamic', 'AsyncValue',
])

export function parseDartFile(content: string): DartParseResult {
  const masked = maskCommentsAndStrings(content, { allowTripleQuotes: true })
  const imports: string[] = []
  const exports: string[] = []
  const classes: DartClassInfo[] = []
  const functions: DartFunctionInfo[] = []
  const renderedWidgets = new Set<string>()
  const pageRoutes: Array<{ path: string; componentName?: string; line: number }> = []
  const apiCalls: Array<{ method: string; path: string; line: number }> = []
  const calls = new Set<string>()
  const authSignals: Array<{ type: string; name: string; line: number; authLevel: string }> = []
  const uiElements: Array<{ tag: string; label: string; line: number; apiCalls: string[] }> = []
  const flows: Array<{ name: string; line: number; steps: Array<{ id: string; type: string; label: string }> }> = []

  // 1. Imports / Exports (ignore dart: core libs)
  for (const m of content.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) {
    const target = m[1].trim()
    if (!target.startsWith('dart:')) imports.push(target)
  }
  for (const m of content.matchAll(/^\s*export\s+['"]([^'"]+)['"]/gm)) {
    exports.push(m[1].trim())
  }

  // 2. Classes, Widgets, State Notifiers/Blocs, and Drift/Hive/Isar Tables
  const classRegex = /\b(?:abstract\s+)?class\s+([A-Z][a-zA-Z0-9_]*)(?:<[^>]*>)?(?:\s+extends\s+([A-Z][a-zA-Z0-9_<>]*))?(?:\s+with\s+([^{]+))?(?:\s+implements\s+([^{]+))?\s*\{/g
  let cm: RegExpExecArray | null
  while ((cm = classRegex.exec(masked)) !== null) {
    const name = cm[1]
    const rawSuper = cm[2]?.replace(/<.*>/, '').trim()
    const openIdx = cm.index + cm[0].lastIndexOf('{')
    const closeIdx = findMatchingBrace(masked, openIdx)
    const startLine = lineNumberAt(content, cm.index)
    const endLine = lineNumberAt(content, closeIdx)
    const headerBefore = content.slice(Math.max(0, cm.index - 80), cm.index)

    const isWidget =
      rawSuper === 'StatelessWidget' ||
      rawSuper === 'StatefulWidget' ||
      rawSuper === 'ConsumerWidget' ||
      rawSuper === 'ConsumerStatefulWidget' ||
      rawSuper === 'HookWidget' ||
      rawSuper === 'HookConsumerWidget' ||
      rawSuper === 'State'
    const isStateNotifierOrBloc =
      rawSuper === 'ChangeNotifier' ||
      rawSuper === 'StateNotifier' ||
      rawSuper === 'Notifier' ||
      rawSuper === 'AsyncNotifier' ||
      rawSuper === 'Cubit' ||
      rawSuper === 'Bloc'
    const isDriftTable = rawSuper === 'Table'
    const isEntityModel =
      isDriftTable || /@(?:collection|HiveType|freezed|JsonSerializable)\b/i.test(headerBefore)

    const columns: Array<{ name: string; dataType: string }> = []
    if (isDriftTable) {
      const bodyRaw = content.slice(openIdx, closeIdx)
      for (const col of bodyRaw.matchAll(/\b(IntColumn|TextColumn|BoolColumn|DateTimeColumn|RealColumn|BlobColumn)\s+get\s+([a-zA-Z0-9_]+)\b/g)) {
        columns.push({ name: col[2], dataType: col[1].replace(/Column$/, '').toLowerCase() })
      }
    }

    classes.push({
      name,
      superClass: rawSuper,
      isWidget,
      isStateNotifierOrBloc,
      isDriftTable,
      isEntityModel,
      line: startLine,
      endLine,
      columns,
    })

    // Methods inside class
    const bodyMasked = masked.slice(openIdx + 1, closeIdx)
    const methodRegex = /(?:^|\n)\s*(?:@override\s+)?(?:(?:Future|Stream)<[^>]+>|[A-Za-z_][A-Za-z0-9_<>?]*)\s+([a-z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*(async\s*)?\{/g
    let mm: RegExpExecArray | null
    while ((mm = methodRegex.exec(bodyMasked)) !== null) {
      const fnName = mm[1]
      if (['if', 'for', 'while', 'switch', 'catch'].includes(fnName)) continue
      const absIdx = openIdx + 1 + mm.index
      const mOpen = absIdx + mm[0].lastIndexOf('{')
      const mClose = findMatchingBrace(masked, mOpen)
      const fnLine = lineNumberAt(content, absIdx)
      const fnEndLine = lineNumberAt(content, mClose)
      functions.push({
        name: fnName,
        className: name,
        signature: `${fnName}(${mm[2].trim()})`,
        line: fnLine,
        endLine: fnEndLine,
        isAsync: Boolean(mm[3]),
      })

      // Extract flow steps for non-trivial async or build methods
      const fnBodyRaw = content.slice(mOpen, mClose)
      const steps: Array<{ id: string; type: string; label: string }> = [
        { id: `${fnName}-s0`, type: 'trigger', label: `Trigger: ${name}.${fnName}()` },
      ]
      let stepIdx = 1
      for (const nav of fnBodyRaw.matchAll(/\b(?:context\.go|context\.push|Navigator\.pushNamed)\s*\(\s*['"]([^'"]+)['"]/g)) {
        steps.push({ id: `${fnName}-s${stepIdx++}`, type: 'action', label: `Navigate to ${nav[1]}` })
      }
      for (const net of fnBodyRaw.matchAll(/\b(?:dio|_dio|http|client)\.(get|post|put|patch|delete)\s*\(\s*(?:Uri\.parse\s*\(\s*)?['"`]([^'"`]+)['"`]/gi)) {
        steps.push({ id: `${fnName}-s${stepIdx++}`, type: 'mutation', label: `${net[1].toUpperCase()} ${normalizeEndpointPath(net[2])}` })
      }
      if (steps.length > 1) {
        flows.push({ name: `${name}.${fnName}`, line: fnLine, steps })
      }
    }
  }

  // 3. Top-level functions
  const topFnRegex = /(?:^|\n)\s*(?:(?:Future|Stream)<[^>]+>|void|bool|int|double|String|Widget|dynamic)\s+([a-z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*(async\s*)?\{/g
  let tfm: RegExpExecArray | null
  while ((tfm = topFnRegex.exec(masked)) !== null) {
    const fnName = tfm[1]
    if (['if', 'for', 'while', 'switch', 'catch'].includes(fnName)) continue
    const line = lineNumberAt(content, tfm.index)
    if (functions.some((f) => f.name === fnName && f.line === line)) continue
    const fOpen = tfm.index + tfm[0].lastIndexOf('{')
    const fClose = findMatchingBrace(masked, fOpen)
    functions.push({
      name: fnName,
      signature: `${fnName}(${tfm[2].trim()})`,
      line,
      endLine: lineNumberAt(content, fClose),
      isAsync: Boolean(tfm[3]),
    })
  }

  // 4. Child widgets & Interactive buttons inside Widget classes
  const classNameSet = new Set(classes.map((c) => c.name))
  if (classes.some((c) => c.isWidget)) {
    for (const wMatch of masked.matchAll(/\b([A-Z][a-zA-Z0-9_]*)\s*\(/g)) {
      const widget = wMatch[1]
      if (!FLUTTER_CORE_WIDGETS.has(widget) && !classNameSet.has(widget) && !/^[A-Z0-9_]+$/.test(widget)) {
        renderedWidgets.add(widget)
      }
    }
    const btnRegex = /\b(ElevatedButton|TextButton|OutlinedButton|IconButton|FloatingActionButton|InkWell|GestureDetector)\s*\(/g
    let bm: RegExpExecArray | null
    while ((bm = btnRegex.exec(masked)) !== null) {
      const tag = bm[1]
      const bLine = lineNumberAt(content, bm.index)
      const snippet = content.slice(bm.index, Math.min(content.length, bm.index + 320))
      const labelMatch = snippet.match(/Text\s*\(\s*['"]([^'"]+)['"]/)
      const localApis: string[] = []
      for (const apiM of snippet.matchAll(/\b(?:dio|_dio|http|client)\.(get|post|put|patch|delete)\s*\(\s*(?:Uri\.parse\s*\(\s*)?['"`]([^'"`]+)['"`]/gi)) {
        localApis.push(normalizeEndpointPath(apiM[2]))
      }
      uiElements.push({
        tag,
        label: labelMatch?.[1] || tag,
        line: bLine,
        apiCalls: localApis,
      })
    }
  }

  // 5. GoRouter / GoRoute navigation routes
  for (const rm of content.matchAll(/\bGoRoute\s*\([\s\S]{0,180}?path\s*:\s*['"]([^'"]+)['"]/g)) {
    const routePath = normalizeEndpointPath(rm[1])
    const compMatch = rm[0].match(/=>\s*(?:const\s+)?([A-Z][a-zA-Z0-9_]*)\s*\(/)
    pageRoutes.push({ path: routePath, componentName: compMatch?.[1], line: lineNumberAt(content, rm.index!) })
  }

  // 6. Outgoing HTTP / Dio API calls
  const apiSeen = new Set<string>()
  for (const am of content.matchAll(/\b(?:dio|_dio|http|client)\.(get|post|put|patch|delete)\s*(?:<[^>]+>)?\s*\(\s*(?:Uri\.parse\s*\(\s*)?['"`]([^'"`]+)['"`]/gi)) {
    const method = am[1].toUpperCase()
    const ep = normalizeEndpointPath(am[2])
    if (!ep.startsWith('/api') && !ep.includes('/')) continue
    const key = `${method}:${ep}`
    if (!apiSeen.has(key)) {
      apiSeen.add(key)
      apiCalls.push({ method, path: ep, line: lineNumberAt(content, am.index!) })
    }
  }

  // 7. Secure storage / Firebase auth signals
  if (/\bFlutterSecureStorage\b/.test(content)) {
    authSignals.push({ type: 'token_check', name: 'FlutterSecureStorage', line: 1, authLevel: 'session' })
  }
  if (/\bFirebaseAuth\b/.test(content)) {
    authSignals.push({ type: 'session_check', name: 'FirebaseAuth', line: 1, authLevel: 'session' })
  }

  // 8. Function call identifiers
  for (const cm2 of masked.matchAll(/\b([a-z_][a-zA-Z0-9_]*)\s*\(/g)) {
    const fn = cm2[1]
    if (!['if', 'for', 'while', 'switch', 'catch', 'return', 'print', 'setState'].includes(fn)) {
      calls.add(fn)
    }
  }

  return {
    imports: [...new Set(imports)],
    exports: [...new Set(exports)],
    classes,
    functions,
    renderedWidgets: [...renderedWidgets],
    pageRoutes,
    apiCalls,
    calls: [...calls],
    authSignals,
    uiElements,
    flows,
  }
}

import * as fs from 'fs'
import * as path from 'path'
import {
  EscAdapter,
  FileDescriptor,
  SupportDecision,
  AdapterContext,
  ExtractionResult,
  CapabilityLevel,
  ValidationResult,
  ValidationIssue,
  RuntimeEvidenceInput,
} from './types'
import { ComponentNode, PageNode, HookNode, RuntimeObservationNode } from '../model/node-types'
import { Edge } from '../model/edge-types'
import { createStaticEvidence, createObservedEvidence } from '../model/evidence'
import { SecurityAuthorizer } from '../security/authorizer'

export class FrontendAdapter implements EscAdapter {
  id = 'adapter:frontend'
  version = '1.3.0'
  domain = 'frontend'
  private _diagnostics: string[] = []

  capabilities(): CapabilityLevel[] {
    return ['L0_Discover', 'L1_Parse', 'L2_Resolve', 'L3_Validate', 'L4_Observe']
  }

  diagnostics(): string[] {
    return this._diagnostics
  }

  supports(input: FileDescriptor): SupportDecision {
    const ext = input.extension.toLowerCase()
    const isUIExt = ['.tsx', '.jsx', '.vue', '.svelte'].includes(ext)
    if (isUIExt) {
      return { supported: true, confidence: 1.0 }
    }
    return { supported: false, confidence: 0 }
  }

  async extract(input: FileDescriptor, context: AdapterContext): Promise<ExtractionResult> {
    this._diagnostics = []
    const nodes: (ComponentNode | PageNode | HookNode)[] = []
    const edges: Edge[] = []
    const relPath = input.filePath.replace(/\\/g, '/')
    const fullPath = SecurityAuthorizer.assertPathContained(context.projectRoot, input.filePath)

    let content = input.content
    if (!content && fs.existsSync(fullPath)) {
      content = fs.readFileSync(fullPath, 'utf-8')
    }
    if (!content) {
      return { nodes: [], edges: [] }
    }

    const isReactNative =
      /['"](?:react-native|expo(?:\/[^'"]*)?|expo-router|@react-navigation\/[^'"]+)['"]/.test(content) ||
      /\.(?:native|ios|android)\.[jt]sx?$/.test(relPath)

    const framework = isReactNative
      ? 'react-native'
      : relPath.includes('next') || content.includes('next/')
        ? 'nextjs'
        : content.includes('vue')
          ? 'vue'
          : 'react'

    // 1. Identify Component Names
    const componentRegex = /(?:export\s+(?:default\s+)?(?:function|const)\s+([A-Z][a-zA-Z0-9_]*)|function\s+([A-Z][a-zA-Z0-9_]*))/g
    let match: RegExpExecArray | null
    const componentNames: string[] = []

    while ((match = componentRegex.exec(content)) !== null) {
      const name = match[1] || match[2]
      if (name && !componentNames.includes(name)) {
        componentNames.push(name)
      }
    }

    if (componentNames.length === 0 && /\.(tsx|jsx)$/.test(relPath)) {
      // Fallback: derive component name from file basename
      const base = path.basename(relPath, path.extname(relPath))
      if (/^[A-Z]/.test(base)) {
        componentNames.push(base)
      }
    }

    // 2. Identify Hooks used
    const hooks: string[] = []
    const hookRegex = /\b(use[A-Z][a-zA-Z0-9_]*)\b/g
    while ((match = hookRegex.exec(content)) !== null) {
      const h = match[1]
      if (!hooks.includes(h)) {
        hooks.push(h)
      }
    }

    // 3. Identify Child JSX Components rendered (ignoring TS generic type parameters)
    const TS_UTILITY_TYPES = new Set([
      'Array', 'ReadonlyArray', 'Promise', 'Set', 'Map', 'WeakMap', 'WeakSet',
      'Record', 'Partial', 'Required', 'Readonly', 'Pick', 'Omit', 'Exclude',
      'Extract', 'NonNullable', 'ReturnType', 'Parameters', 'ConstructorParameters',
      'InstanceType', 'Awaited', 'JSX', 'ReactNode', 'ReactElement', 'FC',
      'FunctionComponent', 'ComponentType', 'RefObject', 'MutableRefObject',
      'Dispatch', 'SetStateAction', 'ChangeEvent', 'FormEvent', 'MouseEvent',
      'KeyboardEvent', 'FocusEvent', 'SyntheticEvent', 'CSSProperties',
      'HTMLAttributes', 'ButtonHTMLAttributes', 'InputHTMLAttributes', 'SVGProps',
    ])
    const childComponents: string[] = []
    // Strip string literals so placeholder strings like '<YOUR_ESC_API_KEY>' are never read as JSX tags
    const markupContent = content.replace(/(?:'[^'\n]*'|"[^"\n]*")/g, '""')
    const jsxTagRegex = /<([A-Z][a-zA-Z0-9_]*)(?=\s|\/?>)/g
    while ((match = jsxTagRegex.exec(markupContent)) !== null) {
      const tag = match[1]
      // Reject TS utilities and ALL_CAPS placeholders (e.g. YOUR_ESC_API_KEY)
      if (
        TS_UTILITY_TYPES.has(tag) ||
        /^[A-Z][A-Z0-9_]+$/.test(tag) ||
        componentNames.includes(tag) ||
        childComponents.includes(tag)
      ) {
        continue
      }
      // Reject TS generic type argument contexts (e.g. foo<Bar>, useState<Plan | null>, extends Bar<T>)
      const prevChar = match.index > 0 ? markupContent[match.index - 1] : ''
      if (/[a-zA-Z0-9_$)\]]/.test(prevChar)) {
        continue
      }
      const before = markupContent.slice(Math.max(0, match.index - 24), match.index)
      if (/\b(?:extends|implements|type|interface)\s+$/.test(before)) {
        continue
      }
      const afterSlice = markupContent.slice(match.index + match[0].length, Math.min(markupContent.length, match.index + match[0].length + 60))
      if (/^\s*(?:\||&|,|>?\s*\(|>?\s*[;=])/.test(afterSlice)) {
        continue
      }
      childComponents.push(tag)
    }

    // 4. Identify Endpoints called via fetch/axios (capturing explicit HTTP method when available)
    const endpointsCalled: string[] = []
    const endpointMethodByPath = new Map<string, string>()
    const apiCallRegex = /['"](\/(?:api\/[a-zA-Z0-9_\-\/]+|[a-zA-Z0-9_\-\/]+))['"]/g
    while ((match = apiCallRegex.exec(content)) !== null) {
      const endpoint = match[1]
      if (!endpoint.startsWith('/api')) continue
      if (!endpointsCalled.includes(endpoint)) {
        endpointsCalled.push(endpoint)
      }
      const surrounding = content.slice(Math.max(0, match.index - 40), Math.min(content.length, match.index + match[0].length + 140))
      const methodOptMatch = surrounding.match(/method\s*:\s*['"](GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)['"]/i)
      const axiosMethodMatch = surrounding.match(/\b(?:axios|ky|http)\.(get|post|put|delete|patch)\s*\(/i)
      const explicitMethod = (methodOptMatch?.[1] || axiosMethodMatch?.[1])?.toUpperCase()
      if (explicitMethod) {
        endpointMethodByPath.set(endpoint, explicitMethod)
      } else if (!endpointMethodByPath.has(endpoint) && /\bfetch\s*\(/.test(surrounding)) {
        // Explicit fetch('/api/...') with no options defaults to GET if not overridden
        if (!/method\s*:/.test(surrounding)) {
          endpointMethodByPath.set(endpoint, 'ANY')
        }
      }
    }

    // 5. Create Component Nodes & Edges
    for (const compName of componentNames) {
      const compId = `component:${relPath}#${compName}`
      const compNode: ComponentNode = {
        id: compId,
        kind: 'component',
        name: compName,
        file: relPath,
        framework,
        stateHooks: hooks,
        renderedComponents: childComponents,
        endpointsCalled,
        source: 'parsed',
      }
      nodes.push(compNode)

      // Connect file to component
      edges.push({
        from: `file:${relPath}`,
        to: compId,
        kind: 'exposes',
        source: 'parsed',
        resolved: true,
        evidence: [createStaticEvidence({ file: relPath, method: 'framework_adapter' })],
      })

      // Child component rendering edges
      for (const child of childComponents) {
        edges.push({
          from: compId,
          to: `component:${child}`,
          kind: 'renders',
          source: 'parsed',
          resolved: false,
          evidence: [createStaticEvidence({ file: relPath, method: 'framework_adapter' })],
        })
      }

      // Endpoint invocation edges
      for (const ep of endpointsCalled) {
        const methodTag = endpointMethodByPath.get(ep) ?? 'ANY'
        edges.push({
          from: compId,
          to: `route:${methodTag}:${ep}`,
          kind: 'invokes',
          source: 'parsed',
          resolved: false,
          evidence: [createStaticEvidence({ file: relPath, method: 'framework_adapter' })],
        })
      }
    }

    // 5b. React Native navigation targets & NativeModules / storage signals
    const rnAuthSignals: Array<{ type: string; name: string; line: number; authLevel: string }> = []
    if (isReactNative) {
      const screenRegReg = /<(?:Stack|Tab|Drawer|NativeStack)\.Screen\b[^>]*name\s*=\s*['"]([^'"]+)['"][^>]*component\s*=\s*\{([A-Z][a-zA-Z0-9_]*)\}/g
      while ((match = screenRegReg.exec(content)) !== null) {
        const screenRoute = match[1].startsWith('/') ? match[1] : `/${match[1]}`
        const compTarget = match[2]
        nodes.push({
          id: `page:${screenRoute}`,
          kind: 'page',
          routePath: screenRoute,
          file: relPath,
          componentName: compTarget,
          source: 'parsed',
        })
        edges.push({
          from: `page:${screenRoute}`,
          to: `component:${compTarget}`,
          kind: 'renders',
          source: 'parsed',
          resolved: false,
          evidence: [createStaticEvidence({ file: relPath, method: 'react_native_adapter' })],
        })
      }
      for (const nmMatch of content.matchAll(/\bNativeModules\.([A-Za-z0-9_]+)/g)) {
        edges.push({
          from: `file:${relPath}`,
          to: `symbol:${nmMatch[1]}`,
          kind: 'calls',
          source: 'parsed',
          resolved: false,
          evidence: [createStaticEvidence({ file: relPath, method: 'react_native_bridge' })],
        })
      }
      if (/\bSecureStore\b/.test(content)) {
        rnAuthSignals.push({ type: 'token_check', name: 'ExpoSecureStore', line: 1, authLevel: 'session' })
      }
    }

    // 6. Next.js / React Router / React Native Page Node
    if (relPath.includes('/pages/') || relPath.includes('/app/') || relPath.includes('/screens/')) {
      let routePath = '/' + relPath
        .replace(/^.*?\/(?:pages|app|screens)\//, '')
        .replace(/\.(native|ios|android)\.(tsx|jsx|js|ts)$/, '')
        .replace(/\.(tsx|jsx|js|ts)$/, '')
        .replace(/\/page$/, '')
        .replace(/\/index$/, '')

      if (routePath === '') routePath = '/'
      const pageId = `page:${routePath}`

      const pageNode: PageNode = {
        id: pageId,
        kind: 'page',
        routePath,
        file: relPath,
        componentName: componentNames[0],
        source: 'parsed',
      }
      nodes.push(pageNode)

      if (componentNames.length > 0) {
        edges.push({
          from: pageId,
          to: `component:${relPath}#${componentNames[0]}`,
          kind: 'renders',
          source: 'parsed',
          resolved: true,
          evidence: [createStaticEvidence({ file: relPath, method: 'framework_adapter' })],
        })
      }
    }

    return {
      nodes,
      edges,
      diagnostics: this._diagnostics,
      authSignals: rnAuthSignals.length > 0 ? rnAuthSignals : undefined,
    }
  }

  async validate(context: AdapterContext): Promise<ValidationResult> {
    const issues: ValidationIssue[] = []
    if (context.store?.getNodes && context.store?.getEdges) {
      const nodes = context.store.getNodes()
      const routePaths = new Set(
        nodes.filter((n: any) => n.kind === 'route' || n.kind === 'endpoint').map((n: any) => n.path)
      )
      for (const n of nodes) {
        if (n.kind === 'component' && Array.isArray((n as ComponentNode).endpointsCalled)) {
          for (const ep of (n as ComponentNode).endpointsCalled!) {
            if (routePaths.size > 0 && !routePaths.has(ep)) {
              issues.push({
                severity: 'warning',
                code: 'FRONTEND_UNMATCHED_ENDPOINT',
                message: `Component "${n.name}" invokes "${ep}" which has no matching indexed backend route.`,
                file: (n as ComponentNode).file,
              })
            }
          }
        }
      }
    }
    return {
      valid: issues.filter((i) => i.severity === 'error').length === 0,
      domain: 'frontend',
      issues,
      checkedAt: new Date().toISOString(),
    }
  }

  async observe(evidence: RuntimeEvidenceInput, _context: AdapterContext): Promise<ExtractionResult> {
    const nodes: RuntimeObservationNode[] = []
    const edges: Edge[] = []

    const compName = String(evidence.payload.component || 'RootApp')
    const obsId = `observation:fe:${compName}#${evidence.timestamp}`

    const obsNode: RuntimeObservationNode = {
      id: obsId,
      kind: 'observation',
      traceId: String(evidence.payload.traceId || `obs-fe-${Date.now()}`),
      caller: 'browser',
      callee: `component:${compName}`,
      latencyMs: evidence.metrics?.lcpMs ?? evidence.metrics?.renderMs ?? 50,
      errorRate: evidence.payload.hasError ? 1 : 0,
      observedAt: evidence.timestamp,
      environment: evidence.environment,
      source: 'runtime',
    }
    nodes.push(obsNode)

    edges.push({
      from: obsId,
      to: `component:${compName}`,
      kind: 'observed_by',
      source: 'runtime',
      resolved: true,
      evidence: [createObservedEvidence({ environment: evidence.environment, traceId: String(evidence.payload.traceId || 'trace'), file: `component:${compName}` })],
    })

    return { nodes, edges }
  }
}

export type ViewKind =
  | 'graph'
  | 'flow'
  | 'dataflow'
  | 'structure'
  | 'file'
  | 'usecases'
  | 'matrix'
  | 'sequence'
  | 'layers'
  | 'routes'
  | 'data'
  | 'risk'
  | 'coverage'
  | 'externals'
  | 'config'
  | 'timeline'
  | 'decisions'
  | 'ownership'

export type DetailLevel = 0 | 1 | 2

export type OutputFormat = 'mermaid' | 'json' | 'html'

export interface ViewContext {
  store: import('../store/jsonl').JsonlStore
  viewKind: ViewKind
  detailLevel: DetailLevel
  outputFormat: OutputFormat
  target?: string // file path, flow name, usecase name, etc.
}

export interface ViewElement {
  id: string
  label: string
  kind: string
  source: 'parsed' | 'inferred' | 'declared' | 'runtime' | 'test' | 'derived'
  verified: boolean
  x?: number
  y?: number
  metadata?: Record<string, unknown>
}

export interface ViewEdge {
  from: string
  to: string
  kind: string
  label?: string
  violation?: boolean
}

export interface ViewResult {
  viewKind: ViewKind
  detailLevel: DetailLevel
  outputFormat: OutputFormat
  elements: ViewElement[]
  edges: ViewEdge[]
  mermaid?: string
  json?: unknown
  html?: string
}

export const CORE_VIEWS: ViewKind[] = ['graph', 'flow', 'dataflow', 'structure', 'file', 'usecases']

export const EXTENDED_VIEWS: ViewKind[] = [
  'matrix',
  'sequence',
  'layers',
  'routes',
  'data',
  'risk',
  'coverage',
  'externals',
  'config',
  'timeline',
  'decisions',
  'ownership',
]

export const ALL_VIEWS: ViewKind[] = [...CORE_VIEWS, ...EXTENDED_VIEWS]

export function isCoreView(kind: ViewKind): boolean {
  return CORE_VIEWS.includes(kind)
}

export function isExtendedView(kind: ViewKind): boolean {
  return EXTENDED_VIEWS.includes(kind)
}

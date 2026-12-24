import { EvidenceItem } from './evidence'

export type EdgeKind =
  // Structural
  | 'imports'
  | 'calls'
  | 'extends'
  | 'implements'
  | 'part_of'
  | 'exports'
  // Application flow
  | 'renders'
  | 'routes_to'
  | 'invokes'
  | 'handles'
  | 'publishes_to'
  | 'publishes'
  | 'subscribes_to'
  // Data
  | 'reads'
  | 'writes'
  | 'queries'
  | 'migrates'
  | 'maps_to'
  | 'serializes_to'
  | 'reads_config'
  // API / Network
  | 'exposes'
  | 'proxies_to'
  | 'authenticates_with'
  | 'resolves_to'
  | 'connects_to'
  // Infrastructure
  | 'deployed_as'
  | 'runs_on'
  | 'configured_by'
  | 'provisions'
  | 'mounts'
  | 'scales_with'
  // Delivery
  | 'built_by'
  | 'packaged_as'
  | 'released_as'
  | 'deployed_to'
  | 'promoted_to'
  | 'rolled_back_to'
  // Verification
  | 'tested_by'
  | 'covers'
  | 'validates'
  | 'observed_by'
  | 'monitored_by'
  | 'tests'
  // Security / Governance
  | 'owned_by'
  | 'permitted_by'
  | 'constrained_by'
  | 'violates'
  | 'crosses_boundary'
  // Task / History
  | 'touches'
  | 'introduced_by'
  | 'changed_by'
  | 'supersedes'
  | 'blocks'
  | 'depends_on'
  | 'realizes'
  | 'explains'

export interface Edge {
  from: string
  to: string
  kind: EdgeKind
  source: 'parsed' | 'inferred' | 'declared' | 'runtime' | 'test' | 'derived'
  resolved: boolean
  evidence?: EvidenceItem[]
  confidence?: number | null
  verification?: 'source_verified' | 'unverified' | 'stale' | 'failed'
  observed_at_revision?: number | string
  environment?: string
  /** What the code says, for a link Esc worked out. Every update works it out again from this. */
  written?: string
}

export interface EdgeRecord extends Edge {
  id: string
}

export function edgeId(from: string, to: string, kind: EdgeKind): string {
  return `${from}->${to}->${kind}`
}

export function isCodeDependency(kind: EdgeKind): boolean {
  return ['imports', 'calls', 'extends', 'implements', 'invokes', 'renders'].includes(kind)
}

export function isDataFlow(kind: EdgeKind): boolean {
  return ['reads', 'writes', 'queries', 'migrates', 'maps_to', 'serializes_to', 'reads_config', 'exposes', 'depends_on'].includes(kind)
}

export function isHierarchy(kind: EdgeKind): boolean {
  return ['part_of', 'owned_by'].includes(kind)
}

export function isTesting(kind: EdgeKind): boolean {
  return ['tests', 'covers', 'validates', 'tested_by'].includes(kind)
}

export function isArchitecture(kind: EdgeKind): boolean {
  return ['constrained_by', 'violates', 'permitted_by', 'crosses_boundary'].includes(kind)
}

export function isEventDriven(kind: EdgeKind): boolean {
  return ['publishes', 'publishes_to', 'subscribes_to', 'handles'].includes(kind)
}

export function isTemporal(kind: EdgeKind): boolean {
  return ['introduced_by', 'changed_by', 'supersedes'].includes(kind)
}

export function isApplicationFlow(kind: EdgeKind): boolean {
  return ['renders', 'routes_to', 'invokes', 'handles', 'publishes', 'publishes_to', 'subscribes_to'].includes(kind)
}

export function isNetwork(kind: EdgeKind): boolean {
  return ['exposes', 'proxies_to', 'authenticates_with', 'resolves_to', 'connects_to'].includes(kind)
}

export function isInfrastructure(kind: EdgeKind): boolean {
  return ['deployed_as', 'runs_on', 'configured_by', 'provisions', 'mounts', 'scales_with'].includes(kind)
}

export function isDelivery(kind: EdgeKind): boolean {
  return ['built_by', 'packaged_as', 'released_as', 'deployed_to', 'promoted_to', 'rolled_back_to'].includes(kind)
}

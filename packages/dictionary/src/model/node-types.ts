import { EvidenceItem } from './evidence'

export type NodeKind =
  // Core repository
  | 'project'
  | 'repository'
  | 'workspace'
  | 'module'
  | 'package'
  | 'file'
  | 'symbol'
  // Frontend
  | 'page'
  | 'route_view'
  | 'component'
  | 'hook'
  | 'state_store'
  | 'design_token'
  | 'asset'
  // Backend
  | 'service'
  | 'controller'
  | 'handler'
  | 'middleware'
  | 'worker'
  | 'queue'
  | 'domain_entity'
  // Database / Data
  | 'database'
  | 'schema'
  | 'table'
  | 'view'
  | 'column'
  | 'index'
  | 'constraint'
  | 'migration'
  | 'query'
  | 'datastore'
  // API / Contracts
  | 'api'
  | 'endpoint'
  | 'operation'
  | 'request_schema'
  | 'response_schema'
  | 'event_contract'
  | 'route'
  // Gateway / Network
  | 'gateway'
  | 'proxy_route'
  | 'load_balancer'
  | 'ingress'
  | 'dns_record'
  | 'network'
  | 'subnet'
  // Infrastructure
  | 'cloud_resource'
  | 'iac_resource'
  | 'storage'
  | 'secret_reference'
  | 'identity'
  | 'permission'
  | 'config'
  | 'external'
  // Delivery
  | 'pipeline'
  | 'pipeline_stage'
  | 'build'
  | 'artifact'
  | 'release'
  | 'deployment'
  | 'environment'
  // Containers / Platform
  | 'container_image'
  | 'container'
  | 'cluster'
  | 'namespace'
  | 'workload'
  | 'service_mesh'
  // Security
  | 'vulnerability'
  | 'finding'
  | 'trust_boundary'
  | 'policy'
  | 'control'
  | 'threat'
  // Production / Observability
  | 'service_instance'
  | 'incident'
  | 'log_source'
  | 'metric'
  | 'trace'
  | 'alert'
  | 'slo'
  | 'observation'
  // Verification
  | 'test'
  | 'test_suite'
  | 'test_run'
  | 'coverage_record'
  | 'validation_result'
  // Continuity / Governance
  | 'flow'
  | 'usecase'
  | 'decision'
  | 'rule'
  | 'owner'
  | 'task'
  | 'session'
  | 'agent'

export interface NodeBase {
  id: string
  kind: NodeKind
  source: 'parsed' | 'inferred' | 'declared' | 'runtime' | 'test' | 'derived'
  environment?: string
}

export interface ProjectNode extends NodeBase {
  kind: 'project'
  name: string
  languages: string[]
  entryPoints: string[]
  escVersion: string
}

export interface ModuleNode extends NodeBase {
  kind: 'module'
  path: string
  purpose: string
}

export interface FileNode extends NodeBase {
  kind: 'file'
  path: string
  language: string
  hash: string
  size: number
  purpose: { text: string; source: 'parsed' | 'inferred' | 'declared' }
  exports: SymbolExport[]
  imports: string[]
  importedBy: string[]
  reads: string[]
  writes: string[]
  usecases: string[]
  invariants: string[]
  changeRisk: string
  lastAnalyzed: string
}

export interface SymbolNode extends NodeBase {
  kind: 'symbol'
  name: string
  symbolKind: 'function' | 'class' | 'type' | 'constant' | 'interface' | 'method' | 'variable' | 'enum'
  signature: string
  file: string
  startLine: number
  endLine: number
}

export interface RouteNode extends NodeBase {
  kind: 'route'
  method: string
  path: string
  handler: string
  auth?: 'public' | 'session' | 'role-checked' | 'unknown'
}

export interface DatastoreNode extends NodeBase {
  kind: 'datastore'
  name: string
  datastoreKind: 'table' | 'collection' | 'queue' | 'cache'
  schemaReference: string
}

export interface ExternalNode extends NodeBase {
  kind: 'external'
  name: string
  version: string
}

export interface ConfigNode extends NodeBase {
  kind: 'config'
  name: string
  parsedDefault: string
  sourceFile: string
}

export interface OwnerNode extends NodeBase {
  kind: 'owner'
  name: string
  handle: string
  pathPatterns: string[]
}

export interface FlowNode extends NodeBase {
  kind: 'flow'
  name: string
  trigger: string
  steps: string[]
  description: string
  file?: string
  line?: number
  detailedSteps?: Array<{ id: string; type: string; label: string }>
}

export interface UsecaseNode extends NodeBase {
  kind: 'usecase'
  actor: string
  flows: string[]
  files: string[]
}

export interface DecisionNode extends NodeBase {
  kind: 'decision'
  text: string
  date: string
  status: string
  linkedNodes: string[]
  agentId?: string
}

export interface TaskNode extends NodeBase {
  kind: 'task'
  request: string
  status: 'open' | 'in_progress' | 'done' | 'blocked'
  touchedFiles: string[]
  handoffNote: string
}

export interface TestNode extends NodeBase {
  kind: 'test'
  file: string
  testFramework: 'vitest' | 'jest' | 'pytest' | 'mocha' | 'unknown'
  suiteName?: string
  testName: string
  status: 'discovered' | 'selected' | 'executed' | 'passed' | 'failed' | 'stale'
  targetSymbols?: string[]
  targetRoutes?: string[]
  durationMs?: number
  evidence?: EvidenceItem[]
}

export interface ArchitectureRuleNode extends NodeBase {
  kind: 'rule'
  ruleId: string
  severity: 'error' | 'warn' | 'info'
  title: string
  description: string
  patternType: 'layer_matrix' | 'forbidden_imports' | 'cycle_ban' | 'naming_convention' | 'custom'
  spec: Record<string, any>
  exceptions?: Array<{ target: string; reason: string; expires?: string }>
}

export interface RuntimeObservationNode extends NodeBase {
  kind: 'observation'
  traceId: string
  caller: string
  callee: string
  latencyMs?: number
  statusCode?: number
  errorRate?: number
  observedAt: string
  environment: string
}

// v1.2 Full-Stack Domain Nodes
export interface ComponentNode extends NodeBase {
  kind: 'component'
  name: string
  file: string
  framework: string
  props?: string[]
  stateHooks?: string[]
  renderedComponents?: string[]
  endpointsCalled?: string[]
}

export interface PageNode extends NodeBase {
  kind: 'page'
  routePath: string
  file: string
  componentName?: string
}

export interface HookNode extends NodeBase {
  kind: 'hook'
  name: string
  file: string
}

export interface ServiceNode extends NodeBase {
  kind: 'service'
  name: string
  runtime?: string
  entryPoint?: string
}

export interface HandlerNode extends NodeBase {
  kind: 'handler'
  name: string
  file: string
  routePath?: string
  httpMethod?: string
}

export interface EndpointNode extends NodeBase {
  kind: 'endpoint'
  protocol: 'rest' | 'graphql' | 'grpc' | 'websocket' | 'async'
  method: string
  path: string
  authScheme?: string
  requestSchema?: string
  responseSchema?: string
}

export interface ApiNode extends NodeBase {
  kind: 'api'
  name: string
  version?: string
}

export interface SchemaContractNode extends NodeBase {
  kind: 'request_schema' | 'response_schema' | 'schema'
  name: string
  schemaType: 'openapi' | 'graphql' | 'json_schema' | 'protobuf'
  rawDefinition?: string
}

export interface TableNode extends NodeBase {
  kind: 'table'
  database?: string
  name: string
  columns?: string[]
  primaryKey?: string
}

export interface ColumnNode extends NodeBase {
  kind: 'column'
  table: string
  name: string
  dataType: string
  nullable?: boolean
}

export interface MigrationNode extends NodeBase {
  kind: 'migration'
  name: string
  version: string
  appliedAt?: string
}

export interface PipelineNode extends NodeBase {
  kind: 'pipeline'
  name: string
  file: string
  provider: 'github-actions' | 'gitlab-ci' | 'jenkins' | 'other'
  stages?: string[]
}

export interface DeploymentNode extends NodeBase {
  kind: 'deployment'
  environment: string
  releaseId?: string
  deployedAt: string
  status?: string
}

export interface ContainerImageNode extends NodeBase {
  kind: 'container_image'
  imageTag: string
  digest?: string
  dockerfile?: string
}

export interface WorkloadNode extends NodeBase {
  kind: 'workload'
  workloadKind: 'deployment' | 'daemonset' | 'statefulset' | 'pod' | 'container'
  name: string
  namespace?: string
  image?: string
}

export interface VulnerabilityNode extends NodeBase {
  kind: 'vulnerability'
  severity: 'critical' | 'high' | 'medium' | 'low'
  cveId?: string
  affectedPackage: string
  fixVersion?: string
}

export interface IncidentNode extends NodeBase {
  kind: 'incident'
  title: string
  severity: string
  status: 'open' | 'mitigated' | 'resolved'
  detectedAt: string
  affectedServices?: string[]
  rootCauseCommit?: string
}

export interface SLONode extends NodeBase {
  kind: 'slo'
  name: string
  targetRatio: number
  service: string
  window: string
}

export type Node =
  | ProjectNode
  | ModuleNode
  | FileNode
  | SymbolNode
  | RouteNode
  | DatastoreNode
  | ExternalNode
  | ConfigNode
  | OwnerNode
  | FlowNode
  | UsecaseNode
  | DecisionNode
  | TaskNode
  | TestNode
  | ArchitectureRuleNode
  | RuntimeObservationNode
  // v1.2 Full-stack extensions:
  | ComponentNode
  | PageNode
  | HookNode
  | ServiceNode
  | HandlerNode
  | ApiNode
  | EndpointNode
  | SchemaContractNode
  | TableNode
  | ColumnNode
  | MigrationNode
  | PipelineNode
  | DeploymentNode
  | ContainerImageNode
  | WorkloadNode
  | VulnerabilityNode
  | IncidentNode
  | SLONode

export interface SymbolExport {
  name: string
  kind: 'function' | 'class' | 'type' | 'constant' | 'interface' | 'method' | 'variable'
  signature: string
  source: 'parsed' | 'inferred' | 'declared'
}

export function isFileNode(node: Node): node is FileNode {
  return node.kind === 'file'
}

export function isSymbolNode(node: Node): node is SymbolNode {
  return node.kind === 'symbol'
}

export function isRouteNode(node: Node): node is RouteNode {
  return node.kind === 'route'
}

export function isFlowNode(node: Node): node is FlowNode {
  return node.kind === 'flow'
}

export function isUsecaseNode(node: Node): node is UsecaseNode {
  return node.kind === 'usecase'
}

export function isTaskNode(node: Node): node is TaskNode {
  return node.kind === 'task'
}

export function isProjectNode(node: Node): node is ProjectNode {
  return node.kind === 'project'
}

export function isModuleNode(node: Node): node is ModuleNode {
  return node.kind === 'module'
}

export function isDatastoreNode(node: Node): node is DatastoreNode {
  return node.kind === 'datastore'
}

export function isExternalNode(node: Node): node is ExternalNode {
  return node.kind === 'external'
}

export function isConfigNode(node: Node): node is ConfigNode {
  return node.kind === 'config'
}

export function isOwnerNode(node: Node): node is OwnerNode {
  return node.kind === 'owner'
}

export function isDecisionNode(node: Node): node is DecisionNode {
  return node.kind === 'decision'
}

export function isTestNode(node: Node): node is TestNode {
  return node.kind === 'test'
}

export function isArchitectureRuleNode(node: Node): node is ArchitectureRuleNode {
  return node.kind === 'rule'
}

export function isRuntimeObservationNode(node: Node): node is RuntimeObservationNode {
  return node.kind === 'observation'
}

export function isComponentNode(node: Node): node is ComponentNode {
  return node.kind === 'component'
}

export function isServiceNode(node: Node): node is ServiceNode {
  return node.kind === 'service'
}

export function isEndpointNode(node: Node): node is EndpointNode {
  return node.kind === 'endpoint'
}

export function isTableNode(node: Node): node is TableNode {
  return node.kind === 'table'
}

export function isPipelineNode(node: Node): node is PipelineNode {
  return node.kind === 'pipeline'
}

export function isIncidentNode(node: Node): node is IncidentNode {
  return node.kind === 'incident'
}

export function nodeId(kind: NodeKind, path: string): string {
  return `${kind}:${path}`
}

export function symbolId(filePath: string, name: string): string {
  return `symbol:${filePath}#${name}`
}

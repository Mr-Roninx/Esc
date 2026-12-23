// Core foundational types and systems
export { Source, Confidence, SourceInfo } from './core/types'
export { contentHash, fileHash, symbolHash } from './core/hashing'
export { UserError, ConfigError, ParseError, StoreError, ProviderError, PermissionError } from './core/types'
export { ErrorTaxonomy, EscError, type ErrorCode, type StandardErrorResponse } from './core/errorTaxonomy'
export { Ledger, LedgerEvent } from './core/ledger'
export { withFileLock } from './core/file-lock'
export { currentBranch } from './core/git'
export { isMapCurrent } from './pipeline/pipeline'
export { GraphSearch, type SearchHit, type SearchItem } from './retrieval/search'
export {
  WorkHistoryService,
  WORK_HISTORY_KINDS,
  readHistoryFilter,
  type WorkHistoryKind,
  type WorkHistoryEntry,
  type WorkHistoryFilter,
  type WorkHistoryReport,
} from './history/work-history'

// Data model (typed property graph)
export type {
  NodeKind,
  NodeBase,
  ProjectNode,
  ModuleNode,
  FileNode,
  SymbolNode,
  RouteNode,
  DatastoreNode,
  ExternalNode,
  ConfigNode,
  OwnerNode,
  FlowNode,
  UsecaseNode,
  DecisionNode,
  TaskNode,
  TestNode,
  ArchitectureRuleNode,
  RuntimeObservationNode,
  ComponentNode,
  PageNode,
  HookNode,
  ServiceNode,
  HandlerNode,
  ApiNode,
  EndpointNode,
  SchemaContractNode,
  TableNode,
  ColumnNode,
  MigrationNode,
  PipelineNode,
  DeploymentNode,
  ContainerImageNode,
  WorkloadNode,
  VulnerabilityNode,
  IncidentNode,
  SLONode,
  Node,
  SymbolExport,
} from './model/node-types'
export type { EdgeKind, Edge, EdgeRecord } from './model/edge-types'
export {
  edgeId,
  isCodeDependency,
  isDataFlow,
  isHierarchy,
  isTesting,
  isArchitecture,
  isEventDriven,
  isTemporal,
  isApplicationFlow,
  isNetwork,
  isInfrastructure,
  isDelivery,
} from './model/edge-types'
export type {
  EvidenceItem,
  EvidenceKind,
  ProvenanceClass,
  VerificationStatus,
  RealityLayer,
  EdgeEvidenceEnvelope,
} from './model/evidence'
export {
  createStaticEvidence,
  createTestEvidence,
  createRuntimeEvidence,
  createInferredEvidence,
  createDeclaredEvidence,
  createDeployedEvidence,
  createObservedEvidence,
  validateEvidenceItem,
} from './model/evidence'
export type {
  Freshness,
  ClaimVerification,
  ClaimRecord,
} from './model/claim'
export {
  createParsedClaim,
  createDeclaredClaim,
  createInferredClaim,
  validateClaimRecord,
} from './model/claim'
export type {
  FileCard,
  SymbolExportCard,
  CardProvenance,
  FieldWithProvenance,
  Provenance,
} from './model/card'
export {
  createFileCard,
  isFresh,
  validateCard,
  MAX_PURPOSE_CHARS,
  MAX_INVARIANT_CHARS,
  MAX_INVARIANTS,
  MAX_CHANGE_RISK_CHARS,
} from './model/card'
export {
  nodeId,
  symbolId,
  isFileNode,
  isSymbolNode,
  isRouteNode,
  isFlowNode,
  isUsecaseNode,
  isTaskNode,
  isProjectNode,
  isTestNode,
  isArchitectureRuleNode,
  isRuntimeObservationNode,
  isComponentNode,
  isServiceNode,
  isEndpointNode,
  isTableNode,
  isPipelineNode,
  isIncidentNode,
} from './model/node-types'

// Schema and store
export { Schema, migrations } from './schema'
export { SchemaMigrator, type MigrationResult } from './schema/migrate'
export { DB } from './store/db'
export { JsonlStore, type Revision, type ChangeRecord, type StoreStats, SCHEMA_VERSION } from './store/jsonl'

// Scanner and parser
export { Scanner, ScanResult } from './scan/scanner'
export { scanManifests, type ManifestScanResult } from './scan/manifest'
export { parseTypescriptFile, SymbolInfo, ImportInfo, ExportInfo, ParsedFileResult } from './parse/index'
export { parsePythonFile, type ParsedPythonResult } from './parse/python'

// 3D Graph and analysis
export {
  Graph,
  GraphNode,
  GraphEdge,
  GraphNode3D,
  GraphEdge3D,
  GraphLayer,
  NodeKind3D,
  EdgeKind3D,
} from './graph/index'
export { renderMermaidFlowchart, renderCrossLayerFlowchart } from './graph/flowchart'
export { RulesChecker, Violation } from './rules/checker'
export {
  ArchitectureRuleEngine,
  type ArchitectureViolation,
  type ArchitectureConfig,
  type DeclarativeRule,
  type LayerConfig,
  type RuleException,
} from './rules/engine'

// Verification and preflight
export { Verifier } from './verify/verifier'
export { Preflight, PreflightResult } from './preflight/preflight'

// Packer and cards
export { Packer, Card } from './packer/packer'

// Multi-Agent Jobs Engine
export { JobManager } from './jobs/manager'
export { Agent, AgentRole, Job, JobTask, ClaimLease, TaskStatus } from './jobs/types'

// LLM layer (optional, provider-agnostic)
export { Provider, LLMConfig, LLMOutput, ProviderInterface, LLMClient } from './llm/provider'
export { redactor } from './llm/redactor'
export { Enricher, EnrichmentSchema, type EnrichmentData } from './llm/enricher'

// Plans and decision engine
export { PlanStatus, PlanEvent, PlanEvents, generateUuid } from './plans/events'
export { Brief, BriefBuilder } from './plans/brief'
export { PlanSubmit, PlanSubmitInput } from './plans/submit'
export { PlanNext, PlanDone } from './plans/next'

// Pipeline
export { Pipeline, type PipelineOptions, type PipelineResult, type StageResult } from './pipeline'
export { extractRoutes, RouteInfo, HttpMethod } from './extract/routes'

// Views
export {
  ViewRenderer,
  type ViewContext,
  type ViewResult,
  type ViewElement,
  type ViewEdge,
  type ViewKind,
  type DetailLevel,
  type OutputFormat,
  CORE_VIEWS,
  EXTENDED_VIEWS,
  ALL_VIEWS,
  isCoreView,
  isExtendedView,
} from './views'

// Agent protocol
export {
  AgentProtocol,
  createAgentProtocol,
  type Phase,
  type TaskRecord,
  type PhaseResult,
  type CompletionGateCheck,
  type CompletionGateResult,
} from './protocol'

// Test intelligence
export {
  TestIntelligenceEngine,
  type TestImpactReport,
  type TestStatus,
  type TestFramework,
} from './test/intelligence'

// Token economy
export { TokenEconomy, createTokenEconomy, type TokenTier, type TokenBudget, TIER_BUDGETS } from './token'

// Task-aware retrieval
export {
  classifyTask,
  type TaskFamily,
  type TaskClassificationResult,
} from './retrieval/classifier'
export {
  TaskAwareRetriever,
  type ContextResponseEnvelope,
  type ContextItemEnvelope,
  type RetrievalOptions,
} from './retrieval/retriever'
// Concurrency and Multi-Agent leases
export {
  ConcurrencyManager,
  resourcesOverlap,
  type AdvisoryLease,
  type LeaseResult,
  type SessionRecord,
  type FencingVerificationResult,
} from './concurrency/manager'

// Self-healing graph repair
export {
  GraphRepairService,
  type RepairIssue,
  type RepairReport,
  type RepairState,
} from './repair/service'

// Temporal graph diffing
export {
  GraphDiffEngine,
  type GraphDiffResult,
} from './diff/graph-diff'

export { extractModels, ModelInfo, ColumnInfo } from './extract/models'
export { extractEnvVars, EnvVarUsage } from './extract/env-vars'
export { extractAuthSignals, AuthSignal } from './extract/auth'
export { extractUIElements, UIComponentInfo, UIElementInfo } from './extract/ui'
export { extractLogicFlows, ExtractedFlow, FlowStep, FlowNodeType } from './extract/flow'

// Full-Stack Adapters (v1.2)
export * from './adapters'

// Architecture Correlation and Drift Engine (v1.2)
export * from './correlation'

// Cross-Stack Impact Engine (v1.2)
export * from './impact'
export { CrossStackImpactAnalyzer, CrossStackImpactEngine } from './impact/cross-stack'

// Incident Tracking & Continuity Engine (v1.2)
export * from './incident'

// Durable Core & Transaction Service (v1.3)
export * from './transaction'

// Hybrid Live Sync & Repository Watcher (v1.3)
export * from './sync'

// Task Orchestration, State Machine & Completion Gates (v1.3)
export * from './protocol'

// Security & Authorization Engine (v1.3)
export * from './security'





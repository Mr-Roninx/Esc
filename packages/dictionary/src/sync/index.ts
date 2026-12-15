export * from './types'
export { ChangeJournal, type JournalOptions } from './journal'
export {
  RepositoryWatcher,
  type WatcherOptions,
  DEFAULT_IGNORED_DIRS,
  IGNORED_FILE_PATTERNS,
} from './watcher'
export { SyncOrchestrator, type OrchestratorOptions } from './orchestrator'
export {
  AgentBridge,
  type AgentBridgeOptions,
  type AgentCapabilityHandshake,
  type SemanticAssessmentRequest,
  type SemanticAssessment,
  type AgentBridgeSubmitResult,
  type AssessmentState,
} from './agent-bridge'

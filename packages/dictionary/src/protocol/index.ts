export {
  AgentProtocol,
  createAgentProtocol,
  type Phase,
  type TaskRecord,
  type PhaseResult,
  type CompletionGateCheck,
  type CompletionGateResult,
} from './agent'

// v1.3 Task State Machine & Completion Gates (§ 12.5, § 13.1)
export {
  type TaskRecord as DurableTaskRecord,
  type TaskStatus,
  type TaskAction,
  type TaskEvent,
  type TaskActor,
  isValidTaskTransition,
  assertValidTaskTransition,
} from './task-state'

export {
  CompletionGateValidator,
  type CompletionGatePolicy,
  type CompletionGateEvaluation,
  type CompletionGateInput,
  type GateCheckResult,
} from './completion-gate'

export {
  TaskCoordinator,
  type TaskCoordinatorOptions,
} from './task-coordinator'

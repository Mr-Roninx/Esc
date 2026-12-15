export type SyncMode = 'manual' | 'hybrid' | 'automatic'

export interface SourceFingerprintProvider {
  calculateSourceFingerprint(): { fingerprint: string }
}

export interface SourceIdentity {
  path: string
  fileHash: string
  mtimeMs: number
  sizeBytes: number
}

export type ChangeType = 'create' | 'modify' | 'delete' | 'rename'
export type JournalEventStatus = 'pending' | 'coalesced' | 'committed' | 'ignored'

export interface ChangeJournalRecord {
  eventId: string
  timestamp: string
  path: string
  type: ChangeType
  oldPath?: string
  fileHash?: string
  status: JournalEventStatus
  committedRevision?: number
}

export interface ChangeSet {
  changeSetId: string
  repoId: string
  worktreeId: string
  branch?: string
  baseRevision: number
  beforeFingerprint: string
  afterFingerprint: string
  policyFingerprint: string
  timestamp: string
  paths: string[]
  records: ChangeJournalRecord[]
}

export interface WatcherStatus {
  enabled: boolean
  running: boolean
  mode: SyncMode
  scope: string
  repoId: string
  worktreeId: string
  pendingCount: number
  lastReconciledAt?: string
  lastCommittedRevision?: number
  sourceFingerprint?: string
  eventsSeen: number
  eventsCoalesced: number
  eventsDropped: number
  pid?: number
}

export interface SyncConfig {
  enabled: boolean
  mode: SyncMode
  scope: string
  repoId?: string
  worktreeId?: string
  debounceMs?: number
  maxCoalesceWindowMs?: number
  reconcileIntervalMs?: number
}

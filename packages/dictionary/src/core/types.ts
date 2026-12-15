export enum Source {
  Parser = 'parser',
  Typechecker = 'typechecker',
  LLM = 'llm',
  Agent = 'agent',
  Human = 'human',
}

export enum Confidence {
  High = 'high',
  Medium = 'medium',
  Low = 'low',
  Speculative = 'speculative',
}

export interface SourceInfo {
  source: Source
  confidence: Confidence
  evidence: string // file:line or commit
  sourceHash: string
}

// Error types with stable codes and actionable messages.
export class UserError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UserError'
  }
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export class ParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ParseError'
  }
}

export class StoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StoreError'
  }
}

export class ProviderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProviderError'
  }
}

export class PermissionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PermissionError'
  }
}
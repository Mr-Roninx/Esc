export type TaskFamily =
  | 'bug_fix'
  | 'api_change'
  | 'ui_change'
  | 'database_change'
  | 'refactor'
  | 'test_work'
  | 'documentation'
  | 'unknown'

export interface TaskClassificationResult {
  family: TaskFamily
  confidence: number
  matchedKeywords: string[]
}

const FAMILY_PATTERNS: Record<TaskFamily, string[]> = {
  bug_fix: [
    'fix',
    'bug',
    'error',
    'crash',
    'issue',
    'resolve',
    'defect',
    'broken',
    'failing',
    'problem',
    'exception',
    'patch',
    'remedy',
  ],
  api_change: [
    'route',
    'endpoint',
    'api',
    'controller',
    'post',
    'get',
    'put',
    'delete',
    'request',
    'response',
    'rest',
    'handler',
    'graphql',
    'webhook',
    'http',
  ],
  ui_change: [
    'component',
    'ui',
    'page',
    'button',
    'css',
    'view',
    'frontend',
    'style',
    'render',
    'modal',
    'screen',
    'layout',
    'tailwind',
    'form',
    'input',
  ],
  database_change: [
    'migration',
    'schema',
    'model',
    'table',
    'prisma',
    'column',
    'query',
    'database',
    'sql',
    'datastore',
    'postgres',
    'sqlite',
    'entity',
  ],
  refactor: [
    'refactor',
    'clean',
    'extract',
    'modularize',
    'reorganize',
    'deprecate',
    'rename',
    'restructure',
    'simplify',
    'decouple',
  ],
  test_work: [
    'test',
    'coverage',
    'mock',
    'fixture',
    'spec',
    'assert',
    'vitest',
    'jest',
    'pytest',
    'unit',
    'e2e',
    'integration test',
  ],
  documentation: [
    'doc',
    'docs',
    'readme',
    'comment',
    'guide',
    'specification',
    'spec',
    'explain',
    'markdown',
  ],
  unknown: [],
}

export function classifyTask(request: string): TaskClassificationResult {
  const normalized = request.toLowerCase()
  const scores: Record<TaskFamily, { score: number; keywords: string[] }> = {
    bug_fix: { score: 0, keywords: [] },
    api_change: { score: 0, keywords: [] },
    ui_change: { score: 0, keywords: [] },
    database_change: { score: 0, keywords: [] },
    refactor: { score: 0, keywords: [] },
    test_work: { score: 0, keywords: [] },
    documentation: { score: 0, keywords: [] },
    unknown: { score: 0, keywords: [] },
  }

  for (const [family, keywords] of Object.entries(FAMILY_PATTERNS) as [TaskFamily, string[]][]) {
    for (const kw of keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const regex = new RegExp(`\\b${escaped}\\b`, 'i')
      if (regex.test(normalized)) {
        scores[family].score += 1
        scores[family].keywords.push(kw)
      }
    }
  }

  // Deterministic tie-breaking preferring domain-specific tasks over generic bug_fix
  const tiePriority: TaskFamily[] = [
    'database_change',
    'api_change',
    'ui_change',
    'test_work',
    'refactor',
    'documentation',
    'bug_fix',
    'unknown',
  ]

  let bestFamily: TaskFamily = 'unknown'
  let highestScore = 0

  for (const family of tiePriority) {
    const result = scores[family]
    if (result.score > highestScore) {
      highestScore = result.score
      bestFamily = family
    }
  }

  if (highestScore === 0) {
    return {
      family: 'unknown',
      confidence: 0.1,
      matchedKeywords: [],
    }
  }

  const confidence = Math.min(1.0, 0.4 + highestScore * 0.2)
  return {
    family: bestFamily,
    confidence,
    matchedKeywords: scores[bestFamily].keywords,
  }
}

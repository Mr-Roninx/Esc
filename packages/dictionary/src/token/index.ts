export type TokenTier = 'T0' | 'T1' | 'T2' | 'T3'

export interface TierBudget {
  tier: TokenTier
  content: string
  defaultBudget: number
  whenLoaded: string
}

const TIER_BUDGETS: TierBudget[] = [
  {
    tier: 'T0',
    content: 'Project card: purpose, stack, modules, entry points, top flows',
    defaultBudget: 800,
    whenLoaded: 'Start of every task',
  },
  {
    tier: 'T1',
    content: 'Relevant use cases, flows, one-line file purposes, impact list',
    defaultBudget: 2000,
    whenLoaded: 'After the request is known',
  },
  {
    tier: 'T2',
    content: 'Cards for files likely to change, with callers and callees',
    defaultBudget: 3000,
    whenLoaded: 'Before planning edits',
  },
  {
    tier: 'T3',
    content: 'Code of files to edit, plus signatures of direct callers',
    defaultBudget: 0,
    whenLoaded: 'During implementation',
  },
]

export interface TokenBudget {
  total: number
  used: number
  remaining: number
  tier: TokenTier
}

export interface SeenSet {
  ids: Set<string>
}

export class TokenEconomy {
  private readonly budget: number
  private used: number
  private readonly seen: Set<string>
  private readonly tier: TokenTier

  constructor(tier: TokenTier = 'T0', budget?: number) {
    this.tier = tier
    this.budget = budget ?? this.defaultBudgetFor(tier)
    this.used = 0
    this.seen = new Set()
  }

  private defaultBudgetFor(tier: TokenTier): number {
    const entry = TIER_BUDGETS.find((t) => t.tier === tier)
    return entry?.defaultBudget ?? 500
  }

  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4)
  }

  canAfford(text: string): boolean {
    return this.used + this.estimateTokens(text) <= this.budget
  }

  consume(text: string): boolean {
    const tokens = this.estimateTokens(text)
    if (this.used + tokens > this.budget) return false
    this.used += tokens
    return true
  }

  isSeen(id: string): boolean {
    return this.seen.has(id)
  }

  markSeen(id: string): void {
    this.seen.add(id)
  }

  getBudget(): TokenBudget {
    return {
      total: this.budget,
      used: this.used,
      remaining: this.budget - this.used,
      tier: this.tier,
    }
  }

  reset(): void {
    this.used = 0
    this.seen.clear()
  }

  // Delta read: return only changes since a revision
  deltaSince(revisionId: string, addedIds: string[], removedIds: string[]): {
    added: string[]
    removed: string[]
    tokenEstimate: number
  } {
    const newAdded = addedIds.filter((id) => !this.seen.has(id))
    const tokenEstimate = newAdded.reduce((sum, id) => sum + this.estimateTokens(id), 0)
    return {
      added: newAdded,
      removed: removedIds,
      tokenEstimate,
    }
  }

  // Compact encoding: shorten IDs for machine responses
  compactId(id: string): string {
    return id.replace(/^(file|symbol|route|flow|usecase|task|decision):/, '')
  }

  // Trim results to fit within budget
  trimToBudget(items: { id: string; text: string }[]): { items: { id: string; text: string }[]; omitted: number } {
    const kept: { id: string; text: string }[] = []
    let omitted = 0
    for (const item of items) {
      if (this.isSeen(item.id)) {
        omitted++
        continue
      }
      if (!this.consume(item.text)) {
        omitted++
        continue
      }
      this.markSeen(item.id)
      kept.push(item)
    }
    return { items: kept, omitted }
  }
}

export function createTokenEconomy(tier: TokenTier = 'T0', budget?: number): TokenEconomy {
  return new TokenEconomy(tier, budget)
}

export { TIER_BUDGETS }

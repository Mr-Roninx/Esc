import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore } from '../store/jsonl'
import { DB } from '../store/db'
import { TokenEconomy } from '../token'
import { fileHash } from '../core/hashing'
import { ProvenanceClass, VerificationStatus } from '../model/evidence'
import { classifyTask, TaskFamily } from './classifier'
import { GraphSearch } from './search'
import { queryWords } from './words'
import { Node, isFileNode } from '../model/node-types'

export interface ContextItemEnvelope {
  node_id: string
  rank: number
  reason: string[]
  evidence_refs: string[]
  provenance: ProvenanceClass
  verification: VerificationStatus
  card?: any
}

export interface ContextResponseEnvelope {
  schema_version?: string
  revision: number | string
  task_type: TaskFamily
  budget: {
    requested: number
    used: number
    truncated: boolean
  }
  scope?: {
    domains: string[]
    root?: string
  }
  freshness: {
    fresh: number
    stale: number
    unverified: number
  }
  items: ContextItemEnvelope[]
  omitted_count: number
  warnings?: string[]
  next_queries?: string[]
  next_action: 'inspect_source' | 'execute_tests' | 'review_rules' | 'implement_edits'
}

export interface RetrievalOptions {
  budget?: number
  maxDepth?: number
  seenIds?: string[]
  domains?: string[]
  /** Other words for what is asked, see `GraphSearch.search`. */
  related?: string[]
}

export class TaskAwareRetriever {
  private readonly projectRoot: string
  private readonly store: JsonlStore
  private readonly db?: DB

  constructor(projectRoot: string = process.cwd(), store?: JsonlStore, db?: DB) {
    this.projectRoot = path.resolve(projectRoot)
    this.store = store ?? new JsonlStore(this.projectRoot)
    this.db = db
  }

  public retrieve(
    requestOrOptions: string | (RetrievalOptions & { request: string }),
    options: RetrievalOptions = {}
  ): ContextResponseEnvelope {
    let request: string
    let opts: RetrievalOptions
    if (typeof requestOrOptions === 'object' && requestOrOptions !== null) {
      request = requestOrOptions.request ?? ''
      opts = { ...requestOrOptions, ...options }
    } else {
      request = String(requestOrOptions ?? '')
      opts = options
    }
    const budgetLimit = opts.budget ?? 2000
    const tokenEconomy = new TokenEconomy('T1', budgetLimit)
    const seenSet = new Set<string>(opts.seenIds ?? [])

    // 1. Task Classification
    const classification = classifyTask(request)
    const taskType = classification.family

    // 2. Candidate Retrieval
    const keywords = queryWords(request)
    const allNodes = this.store.getNodes()
    const allEdges = this.store.getEdges()
    const nodeById = new Map<string, Node>(allNodes.map((n) => [n.id, n]))
    const adjByNode = new Map<string, typeof allEdges>()
    const outgoingEdges = new Map<string, typeof allEdges>()
    for (const edge of allEdges) {
      const fromList = adjByNode.get(edge.from) ?? []
      fromList.push(edge)
      adjByNode.set(edge.from, fromList)

      const toList = adjByNode.get(edge.to) ?? []
      toList.push(edge)
      adjByNode.set(edge.to, toList)

      const outList = outgoingEdges.get(edge.from) ?? []
      outList.push(edge)
      outgoingEdges.set(edge.from, outList)
    }

    interface ScoredCandidate {
      node: Node
      score: number
      reasons: string[]
    }

    const candidateMap = new Map<string, ScoredCandidate>()

    const byDomain = opts.domains && opts.domains.length > 0
    for (const { item, score, matched } of new GraphSearch(this.projectRoot, this.store).search(request, byDomain ? 400 : 60, opts.related)) {
      if (item.kind === 'claim') continue // Added after the code they are about
      const reasons = matched.map((word) => `match:${word}`)
      const boost = this.taskBoost(item, taskType, reasons)
      candidateMap.set(item.id, { node: item, score: score * boost, reasons })
    }

    // 3. Multi-hop Graph Neighborhood Expansion (§ 7.2)
    const maxDepth = Math.max(1, Math.min(3, opts.maxDepth ?? 2))
    let frontier = Array.from(candidateMap.values())
    for (let hop = 1; hop <= maxDepth; hop++) {
      const nextFrontier: ScoredCandidate[] = []
      for (const candidate of frontier) {
        const relatedEdges = adjByNode.get(candidate.node.id) ?? []

        for (const edge of relatedEdges) {
          const otherId = edge.from === candidate.node.id ? edge.to : edge.from
          if (!candidateMap.has(otherId)) {
            const otherNode = nodeById.get(otherId)
            if (otherNode) {
              const expanded: ScoredCandidate = {
                node: otherNode,
                score: candidate.score * Math.pow(0.4, hop),
                reasons: [`graph_expansion:${edge.kind}:hop${hop}`],
              }
              candidateMap.set(otherId, expanded)
              nextFrontier.push(expanded)
            }
          }
        }
      }
      frontier = nextFrontier
      if (frontier.length === 0) break
    }

    // If query was empty or generic, include top entrypoints and project card
    if (candidateMap.size === 0) {
      for (const node of allNodes.slice(0, 10)) {
        candidateMap.set(node.id, { node, score: 5, reasons: ['fallback_entrypoint'] })
      }
    }

    // 4. Rank Candidates
    let rankedCandidates = Array.from(candidateMap.values()).sort((a, b) => b.score - a.score)

    // Domain filtering if opts.domains is provided
    if (opts.domains && opts.domains.length > 0) {
      const allowedDomains = new Set(opts.domains.map((d) => d.toLowerCase()))
      rankedCandidates = rankedCandidates.filter((c) => {
        const dom = this.mapKindToDomain(c.node.kind)
        return allowedDomains.has(dom)
      })
    }

    // 5. Freshness Check & 6. Budget Packing
    const items: ContextItemEnvelope[] = []
    let omittedCount = 0
    let freshCount = 0
    let staleCount = 0
    let unverifiedCount = 0
    let rank = 1

    for (const candidate of rankedCandidates) {
      if (seenSet.has(candidate.node.id)) {
        continue
      }

      const itemCard = {
        id: candidate.node.id,
        kind: candidate.node.kind,
        details: candidate.node,
      }

      const itemJson = JSON.stringify(itemCard)
      if (!tokenEconomy.consume(itemJson)) {
        omittedCount++
        continue
      }

      // Check freshness if file node
      let verification: VerificationStatus = 'source_verified'
      let freshnessBucket: 'fresh' | 'stale' | 'unverified' = 'fresh'
      if (isFileNode(candidate.node)) {
        const fullPath = path.join(this.projectRoot, candidate.node.path)
        if (fs.existsSync(fullPath)) {
          const diskHash = fileHash(fullPath)
          if (candidate.node.hash && diskHash !== candidate.node.hash) {
            verification = 'stale'
            freshnessBucket = 'stale'
          }
        } else {
          verification = 'unverified'
          freshnessBucket = 'unverified'
        }
      }

      // Real evidence references from Edge.evidence (file:lineStart-lineEnd)
      const evidenceRefs: string[] = []
      const nodeEdges = adjByNode.get(candidate.node.id) ?? []
      for (const e of nodeEdges) {
        if (e.evidence && e.evidence.length > 0) {
          for (const ev of e.evidence) {
            if (ev.file) {
              const loc =
                ev.line_start !== undefined
                  ? `${ev.file}:${ev.line_start}${ev.line_end ? `-${ev.line_end}` : ''}`
                  : ev.file
              if (!evidenceRefs.includes(loc)) evidenceRefs.push(loc)
            }
          }
        }
        if (evidenceRefs.length >= 4) break
      }
      if (evidenceRefs.length === 0) {
        evidenceRefs.push(`evidence:ast:${candidate.node.id}`)
      }

      if (freshnessBucket === 'stale') staleCount++
      else if (freshnessBucket === 'unverified') unverifiedCount++
      else freshCount++

      items.push({
        node_id: candidate.node.id,
        rank: rank++,
        reason: candidate.reasons,
        evidence_refs: evidenceRefs,
        provenance: (candidate.node.source as ProvenanceClass) || 'parsed',
        verification,
        card: itemCard,
      })
      seenSet.add(candidate.node.id)
    }

    // Surface matching AgentBridge inferred claims within remaining budget
    const claims = this.store.getClaims()
    if (claims.length > 0 && keywords.length > 0) {
      for (const claim of claims) {
        if (seenSet.has(claim.id)) continue
        const claimStr = `${claim.id} ${claim.subject_id} ${claim.predicate} ${typeof claim.value === 'string' ? claim.value : JSON.stringify(claim.value ?? '')}`.toLowerCase()
        const matched = keywords.filter((kw) => claimStr.includes(kw))
        if (matched.length === 0) continue

        const itemCard = {
          id: claim.id,
          kind: 'claim',
          details: claim,
        }
        if (tokenEconomy.consume(JSON.stringify(itemCard))) {
          if (claim.freshness === 'stale') staleCount++
          else unverifiedCount++
          items.push({
            node_id: claim.id,
            rank: rank++,
            reason: matched.map((k) => `claim_match:${k}`),
            evidence_refs: claim.evidence_ids.length > 0 ? claim.evidence_ids : [`claim:${claim.subject_id}`],
            provenance: claim.provenance,
            verification: 'unverified',
            card: itemCard,
          })
          seenSet.add(claim.id)
        } else {
          omittedCount++
        }
      }
    }

    // 7. Generate Appendix B Response Envelope
    const lastRev = this.store.getStats().lastRevision ?? '1'
    const revisionNumber = parseInt(lastRev.replace(/[^0-9]/g, '')) || 1

    let nextAction: 'inspect_source' | 'execute_tests' | 'review_rules' | 'implement_edits' = 'inspect_source'
    if (taskType === 'test_work') {
      nextAction = 'execute_tests'
    } else if (items.length > 0 && staleCount === 0) {
      nextAction = 'inspect_source'
    }

    const detectedDomains = Array.from(
      new Set(items.map((it) => this.mapKindToDomain(it.card?.details?.kind ?? 'unknown')))
    )

    const warnings: string[] = []
    if (staleCount > 0) {
      warnings.push(
        `${staleCount} retrieved file node(s) are stale relative to disk; run esc update to refresh.`
      )
    }
    if (unverifiedCount > 0) {
      warnings.push(
        `${unverifiedCount} retrieved node(s) reference missing files on disk and are marked unverified.`
      )
    }

    return {
      schema_version: '1.2',
      revision: revisionNumber,
      task_type: taskType,
      budget: {
        requested: budgetLimit,
        used: tokenEconomy.getBudget().used,
        truncated: omittedCount > 0,
      },
      scope: {
        domains: detectedDomains,
        root: items[0]?.node_id,
      },
      freshness: {
        fresh: freshCount,
        stale: staleCount,
        unverified: unverifiedCount,
      },
      items,
      omitted_count: omittedCount,
      warnings,
      next_queries: [
        ...(staleCount > 0 ? [`esc update`] : []),
        `esc impact ${items[0]?.node_id ?? request}`,
        `esc tests --impact ${items[0]?.node_id ?? request}`,
      ],
      next_action: nextAction,
    }
  }

  /** Small preferences by kind of task. They settle close calls and never outrank a better match. */
  private taskBoost(node: Node, task: TaskFamily, reasons: string[]): number {
    const prefer = (reason: string, boost: number) => {
      reasons.push(reason)
      return boost
    }
    if (node.kind === 'decision') return prefer('memory:decision', 1.3)
    if (task === 'api_change' && node.kind === 'route') return prefer('profile:api_target', 1.3)
    if (task === 'database_change' && node.kind === 'datastore') return prefer('profile:db_target', 1.3)
    if (task === 'ui_change' && node.kind === 'component') return prefer('profile:ui_target', 1.3)
    if (task === 'test_work' && node.kind === 'test') return prefer('profile:test_target', 1.3)
    return 1
  }

  private mapKindToDomain(kind: string): string {
    switch (kind) {
      case 'component':
      case 'page':
      case 'hook':
      case 'state_store':
      case 'design_token':
      case 'asset':
        return 'frontend'
      case 'service':
      case 'controller':
      case 'handler':
      case 'middleware':
      case 'worker':
      case 'queue':
        return 'backend'
      case 'table':
      case 'column':
      case 'migration':
      case 'database':
      case 'datastore':
        return 'database'
      case 'api':
      case 'endpoint':
      case 'route':
      case 'request_schema':
      case 'response_schema':
        return 'api'
      case 'gateway':
      case 'proxy_route':
      case 'ingress':
        return 'gateway'
      case 'workload':
      case 'container_image':
      case 'pipeline':
      case 'deployment':
      case 'cloud_resource':
        return 'infrastructure'
      case 'test':
        return 'verification'
      case 'incident':
      case 'slo':
      case 'alert':
      case 'observation':
        return 'operational'
      default:
        return 'code'
    }
  }
}

import * as fs from 'fs'
import * as path from 'path'
import { ConcurrencyManager } from '../concurrency/manager'
import { JsonlStore } from '../store/jsonl'
import { isFileNode } from '../model/node-types'

export interface PreflightResult {
  allowed: boolean
  risks: string[]
  filesToTouch: string[]
  filesToAvoid: string[]
  conflicts: string[]
  taskClassification: 'L0' | 'L1' | 'L2' | 'L3'
}

export interface PreflightContext {
  projectRoot?: string
  agentId?: string
  store?: JsonlStore
}

export class Preflight {
  analyze(files?: string[], context: PreflightContext = {}): PreflightResult {
    const risks: string[] = []
    const filesToTouch: string[] = []
    const filesToAvoid: string[] = []
    const conflicts: string[] = []

    if (files) {
      filesToTouch.push(...files)
    }

    // Check active lease conflicts & high-risk graph nodes when projectRoot/store exists
    const root = context.projectRoot
    const hasEsc = root ? fs.existsSync(path.join(root, '.esc')) : false
    if (root && hasEsc && filesToTouch.length > 0) {
      try {
        const concurrency = new ConcurrencyManager(root)
        const leaseConflicts = concurrency.checkConflicts(context.agentId ?? 'preflight-check', filesToTouch)
        for (const c of leaseConflicts) {
          conflicts.push(`${c.resourcePath} (locked by ${c.agentId} until ${c.expiresAt})`)
          if (!filesToAvoid.includes(c.resourcePath)) filesToAvoid.push(c.resourcePath)
          risks.push(`Active multi-agent lease conflict on "${c.resourcePath}" held by "${c.agentId}".`)
        }
      } catch {
        // Non-fatal if locks dir inaccessible
      }

      try {
        const store = context.store ?? new JsonlStore(root)
        for (const f of filesToTouch) {
          const norm = f.replace(/\\/g, '/').replace(/^\.\//, '')
          const node = store.getNode(`file:${norm}`)
          if (node && isFileNode(node) && node.changeRisk === 'HIGH') {
            risks.push(`High blast-radius file "${norm}" (${node.importedBy.length} direct dependents).`)
          }
        }
      } catch {
        // Non-fatal if store unavailable
      }
    }

    // Task classification based on number of files
    let classification: 'L0' | 'L1' | 'L2' | 'L3' = 'L0'
    if (filesToTouch.length > 5) classification = 'L3'
    else if (filesToTouch.length > 3) classification = 'L2'
    else if (filesToTouch.length > 1) classification = 'L1'

    return {
      allowed: conflicts.length === 0,
      risks,
      filesToTouch,
      filesToAvoid,
      conflicts,
      taskClassification: classification,
    }
  }
}
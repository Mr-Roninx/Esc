import { z } from 'zod'
import { PlanEvents, PlanStatus, Source } from './events'
import { Graph } from '../graph'
import { currentBranch } from '../core/git'
import { generateUuid } from './uuid-utils'

export const PlanSubmitSchema = z.object({
  goal: z.string().min(1),
  budget: z.number().int().positive(),
  planId: z.string().optional(),
})

export type PlanSubmitInput = z.infer<typeof PlanSubmitSchema>

export class PlanSubmit {
  constructor(private projection: any, private graph: Graph, private projectRoot: string = process.cwd()) {}

  submit(input: PlanSubmitInput): { event: any; projection: any } {
    const validated = PlanSubmitSchema.parse(input)

    let planId = validated.planId
    if (!planId) {
      planId = generateUuid().substring(0, 8)
    }

    const branch = currentBranch(this.projectRoot) ?? 'unknown'

    // Create or update projection
    const projection = {
      planId,
      status: PlanStatus.Proposed,
      createdAt: Date.now(),
      lastUpdated: Date.now(),
      branch,
      commit: '',
      tasks: new Map(),
    }

    // Create proposal event
    const event = PlanEvents.propose(planId, branch, '', Source.Agent)

    // Update projection (and merge into existing store/projection if provided)
    const updatedProjection = {
      ...(typeof this.projection === 'object' && this.projection !== null ? this.projection : {}),
      ...projection,
    }
    this.projection = updatedProjection

    return { event, projection: updatedProjection }
  }

  getProjection(): any {
    return this.projection
  }
}
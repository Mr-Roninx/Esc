import { recordDecision, resolveAgentId } from '../memory'

interface DecideOptions {
  on?: string
  agent?: string
}

export function cmdDecide(text: string, options: DecideOptions = {}): void {
  const { decisionId, file } = recordDecision(process.cwd(), {
    text,
    on: options.on,
    agentId: resolveAgentId(options.agent),
  })

  console.log(`Decision recorded: ${decisionId}`)
  console.log(`File: ${file}`)
}

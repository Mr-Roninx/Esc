import { ConcurrencyManager } from '@esc/dictionary'

export async function cmdLocks(subcommand: string = 'list', target?: string): Promise<void> {
  const manager = new ConcurrencyManager()

  if (subcommand === 'release') {
    if (!target) {
      console.error('Usage: esc locks release <resource-path>')
      process.exit(1)
    }
    const agentId = process.env.ESC_AGENT_ID ?? 'default-agent'
    const released = manager.releaseLease(agentId, target)
    if (released) {
      console.log(`[RELEASED] Lock on "${target}" released by agent "${agentId}".`)
    } else {
      console.log(`[NOT FOUND] No active lock on "${target}" owned by agent "${agentId}".`)
    }
    return
  }

  // List active locks
  console.log('=== Esc Multi-Agent Advisory Locks ===')
  const locks = manager.listActiveLeases()
  if (locks.length === 0) {
    console.log('Zero active resource locks. All repository files are unreserved.')
    return
  }

  console.log(`Active Reservations (${locks.length}):\n`)
  for (const lock of locks) {
    console.log(`  - Resource:  ${lock.resourcePath}`)
    console.log(`    Agent:     ${lock.agentId} (Session: ${lock.sessionId})`)
    console.log(`    Acquired:  ${lock.acquiredAt}`)
    console.log(`    Expires:   ${lock.expiresAt} (${lock.ttlSeconds}s TTL)\n`)
  }
}

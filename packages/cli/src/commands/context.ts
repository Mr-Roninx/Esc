import { loadConfig } from '../config'
import { DB, Graph, Packer, TaskAwareRetriever, JsonlStore } from '@esc/dictionary'

export interface ContextOptions {
  'no-llm'?: boolean
  task?: string
  budget?: number
  json?: boolean
  related?: string[]
}

export async function cmdContext(options: ContextOptions = {}) {
  const root = process.cwd()
  const config = loadConfig({}, root)
  const db = new DB(config.databasePath)
  const store = new JsonlStore(root)

  if (options.task) {
    const retriever = new TaskAwareRetriever(root, store, db)
    const envelope = retriever.retrieve(options.task, {
      budget: options.budget ?? 2000,
      related: options.related,
    })

    if (options.json) {
      console.log(JSON.stringify(envelope, null, 2))
    } else {
      console.log(`=== Esc Task-Aware Context Envelope [Revision ${envelope.revision}] ===`)
      console.log(`Task Type: ${envelope.task_type}`)
      console.log(`Budget:    ${envelope.budget.used} / ${envelope.budget.requested} tokens (${envelope.budget.truncated ? 'truncated' : 'full'})`)
      console.log(`Freshness: ${envelope.freshness.fresh} fresh, ${envelope.freshness.stale} stale, ${envelope.freshness.unverified} unverified`)
      console.log(`Items:     ${envelope.items.length} (omitted: ${envelope.omitted_count})`)
      console.log(`Next Step: ${envelope.next_action}\n`)

      console.log('--- Context Candidates ---')
      for (const item of envelope.items) {
        console.log(`[Rank ${item.rank}] ${item.node_id}`)
        if (item.card?.kind === 'decision') console.log(`  Says:         ${item.card.details.text}`)
        console.log(`  Provenance:   ${item.provenance} (${item.verification})`)
        console.log(`  Match Reason: ${item.reason.join(', ')}`)
        console.log(`  Evidence:     ${item.evidence_refs.join(', ')}`)
      }
    }
  } else {
    const graph = new Graph()
    const packer = new Packer(graph, db)
    const digest = packer.packDigest()
    const cards = db.getCards('file')
    if (options.json) {
      console.log(JSON.stringify({ digest, cards: cards.slice(0, 10) }, null, 2))
    } else {
      console.log(digest)

      if (cards.length > 0) {
        console.log('\n--- Sample Indexed File Cards ---')
        for (const card of cards.slice(0, 3)) {
          console.log(`\n[${card.id}]\n${card.content.substring(0, 200)}...`)
        }
      }
    }
  }

  db.close()
}

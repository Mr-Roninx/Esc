import * as fs from 'fs'
import * as path from 'path'
import { JsonlStore, UsecaseNode, isUsecaseNode } from '@esc/dictionary'

export function cmdUsecase(name?: string): void {
  const projectRoot = process.cwd()

  if (!fs.existsSync(path.join(projectRoot, '.esc', 'config.json'))) {
    console.error('Esc is not initialized in this project. Run `esc init` first.')
    process.exit(1)
  }

  const store = new JsonlStore(projectRoot)
  const usecases = store.getNodes<UsecaseNode>('usecase')

  if (usecases.length === 0) {
    console.log('No use cases found in the knowledge graph. Run `esc sync` or `esc scan` first.')
    return
  }

  if (!name) {
    console.log(`\n=== Esc Extracted Use Cases (${usecases.length}) ===\n`)
    for (const uc of usecases) {
      if (!isUsecaseNode(uc)) continue
      console.log(`- ${uc.id}`)
      console.log(`  Actor: ${uc.actor}`)
      console.log(`  Flows: ${uc.flows.join(', ') || 'none'}`)
      console.log(`  Files: ${uc.files.length} related files`)
    }
    console.log(`\nView details with: esc usecase <id>\n`)
    return
  }

  // Find target usecase
  const search = name.toLowerCase()
  const match = usecases.find(
    (uc) =>
      isUsecaseNode(uc) &&
      (uc.id.toLowerCase() === search ||
        uc.id.toLowerCase().includes(search) ||
        uc.actor.toLowerCase().includes(search) ||
        uc.flows.some((f) => f.toLowerCase().includes(search)))
  )

  if (!match || !isUsecaseNode(match)) {
    console.error(`Usecase matching "${name}" not found.`)
    console.log(`Available use cases: ${usecases.map((u) => u.id).join(', ')}`)
    process.exit(1)
  }

  console.log(`\n=== Use Case: ${match.id} ===`)
  console.log(`Actor:           ${match.actor}`)
  console.log(`Associated Flows:`)
  for (const f of match.flows) {
    console.log(`  - ${f}`)
  }
  console.log(`Related Files:`)
  for (const f of match.files) {
    console.log(`  - ${f}`)
  }
  console.log('')
}

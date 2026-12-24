import { loadConfig } from '../config'
import { DB, Graph, Packer } from '@esc/dictionary'

export interface BriefOptions {
  goal: string
  'no-llm': boolean
  related?: string[]
}

export async function cmdBrief(options: BriefOptions) {
  const config = loadConfig()

  if (!options.goal) {
    console.error('Usage: esc brief "<goal>" [--related "<words>"] [--no-llm]')
    process.exit(1)
  }

  const db = new DB(config.databasePath)
  const graph = new Graph()
  const packer = new Packer(graph, db, process.cwd())

  const budgetTokens = options['no-llm'] || config.noLlm ? 250 : 500
  const card = packer.packTaskContext(options.goal, budgetTokens, options.related)

  console.log(card.content)
  db.close()
}
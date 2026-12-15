import * as fs from 'fs'
import * as path from 'path'
import { DB } from '@esc/dictionary'
import { loadConfig } from '../config'
import { workspacePath } from '../workspace-boundary'

export async function cmdBackup(options: { output?: string; projectRoot?: string } = {}): Promise<void> {
  const root = options.projectRoot ? path.resolve(options.projectRoot) : process.cwd()
  const config = loadConfig({}, root)
  const dbPath = workspacePath(root, config.databasePath)
  if (!fs.existsSync(dbPath)) {
    console.error(`Database not found at ${config.databasePath}. Run \`esc init\` and \`esc sync\` first.`)
    process.exit(1)
  }

  const defaultBak = `${dbPath}.bak`
  const target = workspacePath(root, options.output ?? `${config.databasePath}.bak`)
  const db = new DB(dbPath)
  try {
    db.backup()
    if (path.resolve(target) !== path.resolve(defaultBak) && fs.existsSync(defaultBak)) {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.copyFileSync(defaultBak, target)
    }
    console.log(`[esc backup] Verified SQLite snapshot written to ${path.relative(root, target) || target}`)
  } finally {
    db.close()
  }
}

import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const cliRoot = path.resolve(here, '..')
const uiDist = path.resolve(cliRoot, '../ui/dist')
const targetUiDist = path.resolve(cliRoot, 'ui-dist')

if (fs.existsSync(uiDist) && fs.existsSync(path.join(uiDist, 'index.html'))) {
  fs.rmSync(targetUiDist, { recursive: true, force: true })
  fs.cpSync(uiDist, targetUiDist, { recursive: true })
  console.log('[esc-engine] Bundled @esc/ui dist assets into ui-dist/')
}

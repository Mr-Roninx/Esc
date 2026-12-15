import { parseTypescriptFile } from './src/parse'
import { extractRoutes } from './src/extract/routes'
import { extractAuthSignals } from './src/extract/auth'
import { extractModels } from './src/extract/models'
import { extractEnvVars } from './src/extract/env-vars'

const testFiles = [
  'packages/cli/src/index.ts',
  'packages/dictionary/src/index.ts',
]

async function test(file: string) {
  console.log('\n=== ' + file + ' ===')
  try {
    const result = await parseTypescriptFile(file)
    console.log('  PARSE: symbols=' + (result?.symbols?.length || 0) + ' imports=' + (result?.imports ? result.imports.map(i => i.source).join(', ') : 'none'))
  } catch(e) {
    console.log('  PARSE ERROR: ' + (e as Error)?.message)
  }

  try {
    const routes = await extractRoutes(file)
    console.log('  ROUTES: ' + routes.length)
  } catch(e) {
    console.log('  ROUTES ERROR: ' + (e as Error)?.message)
  }

  try {
    const auth = await extractAuthSignals(file)
    console.log('  AUTH: ' + auth.length + ' signals')
  } catch(e) {
    console.log('  AUTH ERROR: ' + (e as Error)?.message)
  }

  try {
    const models = await extractModels(file)
    console.log('  MODELS: ' + models.length + ' models')
  } catch(e) {
    console.log('  MODELS ERROR: ' + (e as Error)?.message)
  }

  try {
    const env = await extractEnvVars(file)
    console.log('  ENV: ' + env.length + ' env vars')
  } catch(e) {
    console.log('  ENV ERROR: ' + (e as Error)?.message)
  }
}

;(async () => {
  for (const f of testFiles) {
    await test(f)
  }
  console.log('\n=== M1 Extractor Test Complete ===')
})()
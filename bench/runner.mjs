import * as fs from 'node:fs'
import * as path from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

const root = process.cwd()
const distPath = path.join(root, 'packages', 'dictionary', 'dist', 'index.mjs')

if (!fs.existsSync(distPath)) {
  console.error('[esc bench] Missing packages/dictionary/dist/index.mjs. Run `npm run build` first.')
  process.exit(1)
}

const dict = await import(pathToFileURL(distPath).href)
const tasks = JSON.parse(
  fs.readFileSync(path.join(root, 'bench', 'tasks.json'), 'utf-8')
).tasks

const IGNORED = new Set(['node_modules', '.next', 'dist', '.git', '.esc', 'coverage', 'build'])
const SOURCE_RE = /\.(ts|tsx|js|jsx|prisma)$/

function collectFiles(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectFiles(full))
    } else if (SOURCE_RE.test(entry.name) || entry.name === '.env.example') {
      out.push(full)
    }
  }
  return out
}

function relative(file) {
  return path.relative(root, file).replace(/\\/g, '/')
}

function scoreSets(escSet, baselineSet) {
  const esc = [...escSet]
  const baseline = [...baselineSet]
  const intersection = esc.filter((item) => baselineSet.has(item)).length
  return {
    precision: esc.length === 0 ? 1 : intersection / esc.length,
    recall: baseline.length === 0 ? 1 : intersection / baseline.length,
    escCount: esc.length,
    baselineCount: baseline.length,
  }
}

function approximateTokens(text) {
  return Math.ceil(text.length / 4)
}

async function runRoutes(files) {
  const esc = new Set()
  const baseline = new Set()
  let escText = ''
  let baselineText = ''

  for (const file of files) {
    const rel = relative(file)
    const content = fs.readFileSync(file, 'utf-8')

    for (const match of content.matchAll(
      /(?:[A-Za-z_$][\w$]*[Rr]outer|app|router)\.(get|post|put|delete|patch)\s*\(\s*['"`]([^'"`]+)/g
    )) {
      baseline.add(`${match[1].toUpperCase()} ${match[2]}`)
      baselineText += `${match[1].toUpperCase()} ${match[2]}\n`
    }

    const nextMatch = rel.match(/\/app\/(.+?)\/route\.ts$/)
    if (nextMatch) {
      const apiPath = '/' + nextMatch[1]
      for (const match of content.matchAll(
        /export\s+async\s+function\s+(GET|POST|PUT|DELETE|PATCH)\b/g
      )) {
        baseline.add(`${match[1]} ${apiPath}`)
        baselineText += `${match[1]} ${apiPath}\n`
      }
    }

    for (const route of await dict.extractRoutes(file)) {
      esc.add(`${route.method} ${route.path}`)
      escText += `${route.method} ${route.path} auth=${route.auth}\n`
    }
  }

  return { esc, baseline, escText, baselineText, extra: {} }
}

async function runSymbols(files) {
  const esc = new Set()
  const baseline = new Set()
  let escText = ''
  let baselineText = ''
  let minSignatureLength = Infinity

  for (const file of files) {
    if (!/\.(ts|tsx|js|jsx)$/.test(file)) continue
    const content = fs.readFileSync(file, 'utf-8')

    for (const match of content.matchAll(
      /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g
    )) {
      baseline.add(match[1])
      baselineText += `function ${match[1]}\n`
    }
    for (const match of content.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)/g)) {
      baseline.add(match[1])
      baselineText += `class ${match[1]}\n`
    }
    for (const match of content.matchAll(/\b(?:interface|type)\s+([A-Za-z_$][\w$]*)/g)) {
      baseline.add(match[1])
      baselineText += `type ${match[1]}\n`
    }

    const parsed = await dict.parseTypescriptFile(file)
    if (!parsed) continue
    for (const symbol of parsed.symbols) {
      if (symbol.kind === 'variable' || symbol.kind === 'import' || symbol.kind === 'export') {
        continue
      }
      esc.add(symbol.name)
      escText += `${symbol.signature}\n`
      minSignatureLength = Math.min(minSignatureLength, symbol.signature.length)
    }
  }

  return {
    esc,
    baseline,
    escText,
    baselineText,
    extra: {
      minSignatureLength: Number.isFinite(minSignatureLength) ? minSignatureLength : 0,
    },
  }
}

async function runEnv(files) {
  const esc = new Map()
  const baseline = new Map()
  let escText = ''
  let baselineText = ''

  const addBaseline = (name, usage) => {
    if (!baseline.has(name)) baseline.set(name, new Set())
    baseline.get(name).add(usage)
    baselineText += `${name} (${usage})\n`
  }

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf-8')
    if (file.endsWith('.env.example')) {
      for (const match of content.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)) {
        addBaseline(match[1], '.env.example')
      }
    } else {
      for (const match of content.matchAll(
        /process\.env(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]\])/g
      )) {
        addBaseline(match[1] || match[2], 'code')
      }
    }

    for (const usage of await dict.extractEnvVars(file)) {
      esc.set(usage.name, usage)
      escText += `${usage.name} (${usage.usage})\n`
    }
  }

  let codeTotal = 0
  let codeCorrect = 0
  let exampleTotal = 0
  let exampleCorrect = 0
  for (const [name, usage] of esc) {
    const expected = baseline.get(name)
    if (usage.usage === 'code') {
      codeTotal++
      if (expected?.has('code')) codeCorrect++
    } else if (usage.usage === '.env.example') {
      exampleTotal++
      if (expected?.has('.env.example')) exampleCorrect++
    }
  }

  return {
    esc: new Set(esc.keys()),
    baseline: new Set(baseline.keys()),
    escText,
    baselineText,
    extra: {
      codeAccuracy: codeTotal === 0 ? 1 : codeCorrect / codeTotal,
      exampleAccuracy: exampleTotal === 0 ? 1 : exampleCorrect / exampleTotal,
    },
  }
}

async function runAuth(files) {
  const esc = new Set()
  const baseline = new Set()
  let escText = ''
  let baselineText = ''
  let total = 0
  let known = 0

  for (const file of files) {
    if (!/\.(ts|tsx|js|jsx)$/.test(file)) continue
    const rel = relative(file)
    const content = fs.readFileSync(file, 'utf-8')

    for (const match of content.matchAll(
      /\b(getSession|auth|withAuth|getServerSession)\s*\(/g
    )) {
      const line = content.slice(0, match.index).split('\n').length
      baseline.add(`${rel}:${line}:${match[1]}`)
      baselineText += `${rel}:${line}:${match[1]}\n`
    }

    for (const signal of await dict.extractAuthSignals(file)) {
      esc.add(`${rel}:${signal.line}:${signal.type}`)
      escText += `${signal.type} level=${signal.authLevel}\n`
      total++
      if (signal.authLevel !== 'unknown') known++
    }
  }

  return {
    esc,
    baseline,
    escText,
    baselineText,
    extra: { authLevelAccuracy: total === 0 ? 1 : known / total },
  }
}

async function runModels(files) {
  const esc = new Map()
  const baseline = new Map()
  let escText = ''
  let baselineText = ''

  for (const file of files) {
    if (!file.endsWith('.prisma')) continue
    const content = fs.readFileSync(file, 'utf-8')

    for (const match of content.matchAll(/model\s+([A-Za-z0-9_]+)\s*\{([^}]*)\}/g)) {
      const expected = /(tenantId|organizationId|orgId)/i.exec(match[2])?.[1] ?? null
      baseline.set(match[1], expected)
      baselineText += `${match[1]} tenant=${expected ?? 'none'}\n`
    }

    for (const model of await dict.extractModels(file)) {
      esc.set(model.name, model)
      escText += `${model.name} tenant=${model.tenantKey ?? 'none'}\n`
    }
  }

  let tenantExpected = 0
  let tenantCorrect = 0
  for (const [name, expected] of baseline) {
    if (!expected) continue
    tenantExpected++
    const actual = esc.get(name)?.tenantKey
    if (actual && actual.toLowerCase() === expected.toLowerCase()) tenantCorrect++
  }

  return {
    esc: new Set(esc.keys()),
    baseline: new Set(baseline.keys()),
    escText,
    baselineText,
    extra: {
      tenantKeyAccuracy: tenantExpected === 0 ? 1 : tenantCorrect / tenantExpected,
    },
  }
}

async function runDependencyEdges(files) {
  const esc = new Set()
  const baseline = new Set()
  let escText = ''
  let baselineText = ''

  for (const file of files) {
    if (!/\.(ts|tsx|js|jsx)$/.test(file)) continue
    const rel = relative(file)
    const content = fs.readFileSync(file, 'utf-8')
    for (const match of content.matchAll(/(?:import\s+[^;]*?\s+from|export\s+[^;]*?\s+from)\s+['"]([^'"]+)['"]/g)) {
      baseline.add(`${rel}->${match[1]}`)
      baselineText += `${rel} -> ${match[1]}\n`
    }

    const parsed = await dict.parseTypescriptFile(file)
    if (!parsed) continue
    for (const imp of parsed.imports) {
      esc.add(`${rel}->${imp.source}`)
      escText += `${rel} -> ${imp.source}\n`
    }
  }

  return { esc, baseline, escText, baselineText, extra: {} }
}

async function runTokenBudget(files) {
  const os = await import('node:os')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-bench-budget-'))
  try {
    const db = new dict.DB(path.join(tmpDir, 'bench.sqlite'))
    try {
      const graph = new dict.Graph()
      for (let i = 0; i < Math.min(files.length, 10); i++) {
        const rel = relative(files[i])
        const content = fs.readFileSync(files[i], 'utf-8')
        db.insertFile(`h${i}`, rel, content.length, Date.now(), 'unchanged')
        db.insertCard(`file:${rel}`, 'file', rel, content.slice(0, 1200), `h${i}`, 1.0)
      }
      const packer = new dict.Packer(graph, db)
      const requestedBudget = 450
      const card = packer.packTaskContext('billing checkout users', requestedBudget)
      const measuredTokens = Number(card.metadata?.estimatedTokens ?? Math.ceil(card.content.length / 4))
      const compliant = measuredTokens <= requestedBudget ? 1 : 0
      return {
        esc: new Set(['budget']),
        baseline: new Set(['budget']),
        escText: card.content,
        baselineText: card.content,
        extra: { budgetCompliance: compliant },
      }
    } finally {
      db.close()
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
  }
}

async function runIdempotency(files) {
  const os = await import('node:os')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-bench-idemp-'))
  try {
    fs.mkdirSync(path.join(tmpDir, '.esc'), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, '.esc', 'config.json'), JSON.stringify({ projectId: 'bench-idemp', noLlm: true }))
    for (const file of files) {
      const subRel = relative(file)
      const dest = path.join(tmpDir, subRel)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(file, dest)
    }
    const p1 = new dict.Pipeline({ projectRoot: tmpDir, fullScan: true, noLlm: true })
    const r1 = await p1.run()
    const p2 = new dict.Pipeline({ projectRoot: tmpDir, fullScan: false, noLlm: true })
    const r2 = await p2.run()
    const stageScan2 = r2.stages?.find((s) => s.stage === 'scan')
    const unchangedCount = stageScan2 ? stageScan2.changed : 0
    const idemp = r1.stats.filesIndexed > 0 && unchangedCount === 0 ? 1 : 0
    return {
      esc: new Set(['idempotent']),
      baseline: new Set(['idempotent']),
      escText: r2.revisionId || 'rev',
      baselineText: r2.revisionId || 'rev',
      extra: { idempotencyRate: idemp },
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
  }
}

const runners = {
  'm1-task-1': runRoutes,
  'm1-task-2': runSymbols,
  'm1-task-3': runEnv,
  'm1-task-4': runAuth,
  'm1-task-5': runModels,
  'm1-task-6': runDependencyEdges,
  'm1-task-7': runRoutes,
  'm1-task-8': runTokenBudget,
  'm1-task-9': runIdempotency,
}

const THRESHOLD_METRIC_MAP = {
  code_accuracy: 'codeAccuracy',
  example_accuracy: 'exampleAccuracy',
  auth_level_accuracy: 'authLevelAccuracy',
  tenant_key_accuracy: 'tenantKeyAccuracy',
  min_signature_length: 'minSignatureLength',
  budget_compliance: 'budgetCompliance',
  idempotency_rate: 'idempotencyRate',
}

function checkThresholds(task, metrics) {
  const failures = []
  const thresholds = task.thresholds ?? {}

  for (const [key, threshold] of Object.entries(thresholds)) {
    if (key === 'max_tokens') {
      if (metrics.tokens > threshold) failures.push(`tokens ${metrics.tokens} > ${threshold}`)
    } else if (key === 'max_latency_ms') {
      if (metrics.latencyMs > threshold) {
        failures.push(`latency ${metrics.latencyMs.toFixed(1)}ms > ${threshold}ms`)
      }
    } else {
      const metricKey = THRESHOLD_METRIC_MAP[key] ?? key
      if (typeof metrics[metricKey] !== 'number') {
        failures.push(`missing metric '${metricKey}' for threshold '${key}'`)
      } else if (metrics[metricKey] < threshold) {
        failures.push(`${metricKey} ${metrics[metricKey].toFixed(3)} < ${threshold}`)
      }
    }
  }

  return failures
}

const results = []

for (const task of tasks) {
  const fixtureDir = path.resolve(root, task.fixture)
  const files = collectFiles(fixtureDir)
  const runner = runners[task.id]
  if (!runner) {
    results.push({ id: task.id, name: task.name, error: 'No runner registered' })
    continue
  }

  const started = performance.now()
  const output = await runner(files)
  const latencyMs = performance.now() - started
  const scores = scoreSets(output.esc, output.baseline)

  const metrics = {
    ...scores,
    tokens: approximateTokens(output.escText),
    baselineTokens: approximateTokens(output.baselineText),
    latencyMs,
    ...output.extra,
  }

  const failures = checkThresholds(task, metrics)
  const result = {
    id: task.id,
    name: task.name,
    fixture: task.fixture,
    files: files.length,
    metrics,
    thresholds: task.thresholds,
    passed: failures.length === 0,
    failures,
  }
  results.push(result)

  console.log(
    `[esc bench] ${task.id} ${task.name}: precision=${metrics.precision.toFixed(2)} recall=${metrics.recall.toFixed(2)} tokens=${metrics.tokens} latency=${latencyMs.toFixed(1)}ms ${result.passed ? 'PASS' : 'FAIL'}`
  )
  for (const failure of failures) console.log(`  - ${failure}`)
}

const resultsDir = path.join(root, 'bench', 'results')
fs.mkdirSync(resultsDir, { recursive: true })
fs.writeFileSync(
  path.join(resultsDir, 'latest.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2),
  'utf-8'
)

console.log(`[esc bench] Wrote bench/results/latest.json`)

if (process.argv.includes('--strict') && results.some((result) => result.passed === false)) {
  process.exitCode = 1
}

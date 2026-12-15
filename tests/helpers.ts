import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { DB } from '@esc/dictionary'

export function makeTempProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-test-'))
  fs.mkdirSync(path.join(root, '.esc'), { recursive: true })
  fs.writeFileSync(
    path.join(root, '.esc', 'config.json'),
    JSON.stringify(
      {
        projectId: 'proj-test',
        noLlm: true,
        concurrency: 1,
        scanDebounceMs: 10,
        ledgerPath: '.esc/ledger',
        databasePath: '.esc/test.sqlite',
        rulesPath: '.esc/rules.yml',
      },
      null,
      2
    ),
    'utf-8'
  )
  fs.writeFileSync(
    path.join(root, '.esc', 'rules.yml'),
    'rules:\n  - id: auth-required\n    description: API routes must require authentication\n',
    'utf-8'
  )
  return root
}

export function cleanup(root: string): void {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

export function dbPath(root: string): string {
  return path.join(root, '.esc', 'test.sqlite')
}

export function fixturePath(...parts: string[]): string {
  return path.resolve('fixtures', ...parts)
}

export function seedProject(root: string): void {
  const db = new DB(dbPath(root))
  try {
    db.insertFile('hash-dashboard', 'src/app/dashboard/page.tsx', 100, Date.now(), 'added')
    db.insertFile('hash-users-route', 'src/app/api/users/route.ts', 100, Date.now(), 'added')
    db.insertFile('hash-prisma', 'prisma/schema.prisma', 100, Date.now(), 'added')
    db.insertFile('hash-auth', 'lib/auth.ts', 100, Date.now(), 'added')
    db.insertFile('hash-users-service', 'src/services/users.ts', 100, Date.now(), 'added')
    db.insertFile('hash-server', 'src/server.ts', 100, Date.now(), 'added')
    db.insertSymbol(
      'src/app/dashboard/page.tsx',
      'DashboardPage',
      'function',
      'function DashboardPage()',
      1,
      10,
      'symbol-dashboard'
    )
    db.insertRoute(
      'GET',
      '/api/users',
      'src/app/api/users/route.ts',
      'GET',
      'session',
      5
    )
    db.insertModel(
      'User',
      'prisma/schema.prisma',
      '["User"]',
      '["id","tenantId","email"]',
      'tenantId'
    )
    db.upsertEnvVar('DATABASE_URL', 'src/server.ts', 'code', 5)
    db.insertAuthSignal(
      'getServerSession',
      'getServerSession(authOptions)',
      'lib/auth.ts',
      10,
      'session'
    )
    db.insertNode3D(
      'ui-dashboard',
      'frontend',
      'component',
      'DashboardPage',
      0,
      0,
      0,
      'src/app/dashboard/page.tsx',
      1,
      { route: '/dashboard' }
    )
    db.insertNode3D(
      'api-users',
      'api',
      'route',
      'GET /api/users',
      0,
      0,
      1,
      'src/app/api/users/route.ts',
      5,
      {}
    )
    db.insertNode3D(
      'db-user',
      'backend',
      'model',
      'User',
      0,
      0,
      2,
      'prisma/schema.prisma',
      10,
      {}
    )
    db.insertEdge3D('ui-dashboard', 'api-users', 'calls', 'fetch')
    db.insertEdge3D('api-users', 'db-user', 'reads', 'query')
    db.saveFlow(
      'flow-create-user',
      'createUser',
      'POST /api/users',
      'src/services/users.ts',
      10,
      '```mermaid\nflowchart TD\n  A --> B\n```',
      [{ id: 'step-0', type: 'trigger', label: 'Trigger: createUser()' }]
    )
    db.insertCard(
      'card-digest',
      'digest',
      'ESC PROJECT DIGEST',
      'digest content',
      'hash-digest',
      1
    )
  } finally {
    db.close()
  }
}

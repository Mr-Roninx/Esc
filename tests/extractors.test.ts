import { describe, expect, it } from 'vitest'
import {
  extractAuthSignals,
  extractEnvVars,
  extractLogicFlows,
  extractModels,
  extractRoutes,
  extractUIElements,
} from '@esc/dictionary'
import { fixturePath } from './helpers'

describe('parser extractors', () => {
  it('extracts Express routes with auth levels', async () => {
    const users = await extractRoutes(
      fixturePath('express-api', 'src', 'routes', 'users.ts')
    )
    expect(users.map((route) => `${route.method} ${route.path} ${route.auth}`)).toEqual(
      expect.arrayContaining([
        'GET /api/users session',
        'DELETE /api/users/:id session',
        'POST /api/users session',
      ])
    )

    const admin = await extractRoutes(
      fixturePath('express-api', 'src', 'routes', 'admin.ts')
    )
    expect(admin).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: 'POST',
          path: '/api/admin/users',
          auth: 'role-checked',
        }),
      ])
    )

    const health = await extractRoutes(
      fixturePath('express-api', 'src', 'routes', 'health.ts')
    )
    expect(health).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'GET', path: '/api/health', auth: 'unknown' }),
      ])
    )
  })

  it('extracts Next.js App Router routes', async () => {
    const users = await extractRoutes(
      fixturePath('nextjs-saas', 'app', 'api', 'users', 'route.ts')
    )
    expect(users).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'GET', path: '/api/users', auth: 'session' }),
      ])
    )

    const admin = await extractRoutes(
      fixturePath('nextjs-saas', 'app', 'api', 'admin', 'users', 'route.ts')
    )
    expect(admin).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: 'POST',
          path: '/api/admin/users',
          auth: 'role-checked',
        }),
      ])
    )
  })

  it('extracts Prisma models and tenant keys', async () => {
    const expressModels = await extractModels(
      fixturePath('express-api', 'prisma', 'schema.prisma')
    )
    const user = expressModels.find((model) => model.name === 'User')
    expect(user).toBeDefined()
    expect(user?.tenantKey).toBe('tenantId')
    expect(user?.columns.get('email')?.type).toBe('String')
    expect(expressModels.map((model) => model.name)).toEqual(
      expect.arrayContaining(['User', 'Post'])
    )

    const nextModels = await extractModels(
      fixturePath('nextjs-saas', 'prisma', 'schema.prisma')
    )
    const nextUser = nextModels.find((model) => model.name === 'User')
    expect(nextUser?.tenantKey).toBe('organizationId')
    expect(nextModels.map((model) => model.name)).toEqual(
      expect.arrayContaining(['Organization', 'User', 'Subscription'])
    )
  })

  it('extracts env vars from code and .env.example', async () => {
    const code = await extractEnvVars(
      fixturePath('express-api', 'src', 'server.ts')
    )
    expect(code.map((usage) => usage.name)).toEqual(
      expect.arrayContaining(['PORT', 'DATABASE_URL', 'JWT_SECRET'])
    )
    expect(code.every((usage) => usage.usage === 'code')).toBe(true)

    const example = await extractEnvVars(fixturePath('nextjs-saas', '.env.example'))
    expect(example.map((usage) => usage.name)).toEqual(
      expect.arrayContaining(['DATABASE_URL', 'NEXTAUTH_SECRET', 'NEXT_PUBLIC_APP_URL'])
    )
    expect(example.every((usage) => usage.usage === '.env.example')).toBe(true)
  })

  it('extracts auth signals', async () => {
    const session = await extractAuthSignals(
      fixturePath('express-api', 'src', 'session.ts')
    )
    expect(session.map((signal) => signal.type)).toEqual(
      expect.arrayContaining(['getSession', 'jwt'])
    )

    const nextAuth = await extractAuthSignals(
      fixturePath('nextjs-saas', 'lib', 'auth.ts')
    )
    expect(nextAuth.map((signal) => signal.type)).toContain('getServerSession')
  })

  it('extracts logic flows with decisions and mutations', async () => {
    const flows = await extractLogicFlows(
      fixturePath('express-api', 'src', 'services', 'users.ts')
    )
    const createUser = flows.find((flow) => flow.name === 'createUser')
    expect(createUser).toBeDefined()
    const types = createUser?.steps.map((step) => step.type) ?? []
    expect(types).toContain('trigger')
    expect(types).toContain('decision')
    expect(types).toContain('mutation')
    expect(types).toContain('outcome')
  })

  it('extracts UI components, state, buttons, and API calls', async () => {
    const dashboard = await extractUIElements(
      fixturePath('nextjs-saas', 'app', 'dashboard', 'page.tsx')
    )
    const page = dashboard.find((component) => component.name === 'DashboardPage')
    expect(page).toBeDefined()
    expect(page?.isPage).toBe(true)
    expect(page?.routePath).toBe('/dashboard')
    expect(page?.stateValues.map((state) => state.name)).toEqual(
      expect.arrayContaining(['users', 'loading'])
    )
    expect(page?.elements.map((element) => element.tag)).toEqual(
      expect.arrayContaining(['button', 'PaymentCard'])
    )
    expect(page?.outgoingApiCalls).toContain('/api/users')

    const card = await extractUIElements(
      fixturePath('nextjs-saas', 'components', 'PaymentCard.tsx')
    )
    const payment = card.find((component) => component.name === 'PaymentCard')
    expect(payment?.elements.some((element) => element.tag === 'button')).toBe(true)
    expect(payment?.outgoingApiCalls).toContain('/api/billing/checkout')
  })
})

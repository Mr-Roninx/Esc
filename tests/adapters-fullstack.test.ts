import { describe, it, expect } from 'vitest'
import {
  FrontendAdapter,
  ContractAdapter,
  DatabaseAdapter,
  DeliveryAdapter,
  AdapterRegistry,
} from '../packages/dictionary/src/adapters'

describe('Full-Stack Adapter Engine (v1.2)', () => {
  const context = { projectRoot: '.' }

  describe('FrontendAdapter', () => {
    const adapter = new FrontendAdapter()

    it('identifies React/Next.js components, hooks, child components, and API calls', async () => {
      const code = `
        import React, { useState, useEffect } from 'react'
        import Header from './Header'

        export function UserProfile() {
          const [user, setUser] = useState(null)
          useEffect(() => {
            fetch('/api/users/me').then(r => r.json()).then(setUser)
          }, [])

          return (
            <div>
              <Header title="Profile" />
              <p>{user?.name}</p>
            </div>
          )
        }
      `

      const decision = adapter.supports({ filePath: 'src/components/UserProfile.tsx', extension: '.tsx' })
      expect(decision.supported).toBe(true)
      expect(decision.confidence).toBe(1.0)

      const result = await adapter.extract(
        { filePath: 'src/components/UserProfile.tsx', extension: '.tsx', content: code },
        context
      )

      expect(result.nodes.length).toBeGreaterThanOrEqual(1)
      const comp = result.nodes.find((n) => n.kind === 'component')
      expect(comp).toBeDefined()
      expect((comp as any).name).toBe('UserProfile')
      expect((comp as any).stateHooks).toContain('useState')
      expect((comp as any).renderedComponents).toContain('Header')
      expect((comp as any).endpointsCalled).toContain('/api/users/me')

      // Renders edge
      const rendersEdge = result.edges.find((e) => e.kind === 'renders')
      expect(rendersEdge).toBeDefined()
      expect(rendersEdge?.to).toBe('component:Header')

      // Invokes edge
      const invokesEdge = result.edges.find((e) => e.kind === 'invokes')
      expect(invokesEdge).toBeDefined()
      expect(invokesEdge?.to).toBe('route:ANY:/api/users/me')
    })

    it('extracts PageNode for Next.js app router files', async () => {
      const code = `
        export default function DashboardPage() {
          return <div>Dashboard</div>
        }
      `
      const result = await adapter.extract(
        { filePath: 'src/app/dashboard/page.tsx', extension: '.tsx', content: code },
        context
      )

      const page = result.nodes.find((n) => n.kind === 'page')
      expect(page).toBeDefined()
      expect((page as any).routePath).toBe('/dashboard')
    })
  })

  describe('ContractAdapter', () => {
    const adapter = new ContractAdapter()

    it('extracts endpoints and schema contracts from OpenAPI JSON', async () => {
      const openapiJson = JSON.stringify({
        openapi: '3.0.0',
        info: { title: 'User Service API', version: '2.1.0' },
        paths: {
          '/api/v1/users': {
            get: {
              summary: 'List users',
              responses: { '200': { description: 'OK' } },
            },
            post: {
              summary: 'Create user',
              security: [{ BearerAuth: [] }],
              responses: { '201': { description: 'Created' } },
            },
          },
        },
        components: {
          schemas: {
            UserDto: {
              type: 'object',
              properties: { id: { type: 'string' }, email: { type: 'string' } },
            },
          },
        },
      })

      const decision = adapter.supports({ filePath: 'contracts/openapi.json', extension: '.json' })
      expect(decision.supported).toBe(true)

      const result = await adapter.extract(
        { filePath: 'contracts/openapi.json', extension: '.json', content: openapiJson },
        context
      )

      const apiNode = result.nodes.find((n) => n.kind === 'api')
      expect(apiNode).toBeDefined()

      const getEp = result.nodes.find((n) => n.kind === 'endpoint' && (n as any).method === 'GET')
      expect(getEp).toBeDefined()
      expect((getEp as any).path).toBe('/api/v1/users')

      const postEp = result.nodes.find((n) => n.kind === 'endpoint' && (n as any).method === 'POST')
      expect(postEp).toBeDefined()
      expect((postEp as any).authScheme).toBe('bearer')

      const schemaNode = result.nodes.find((n) => n.id === 'schema_contract:UserDto')
      expect(schemaNode).toBeDefined()
    })

    it('extracts GraphQL schemas and operations', async () => {
      const schemaGql = `
        type User {
          id: ID!
          name: String!
        }

        type Query {
          getUser(id: ID!): User
        }
      `
      const decision = adapter.supports({ filePath: 'schema.graphql', extension: '.graphql' })
      expect(decision.supported).toBe(true)

      const result = await adapter.extract(
        { filePath: 'schema.graphql', extension: '.graphql', content: schemaGql },
        context
      )

      const userType = result.nodes.find((n) => n.id === 'schema_contract:User')
      expect(userType).toBeDefined()

      const queryEp = result.nodes.find((n) => n.id === 'endpoint:GRAPHQL:query/getUser')
      expect(queryEp).toBeDefined()
    })
  })

  describe('DatabaseAdapter', () => {
    const adapter = new DatabaseAdapter()

    it('extracts SQL tables, columns, and migration nodes', async () => {
      const sql = `
        CREATE TABLE users (
          id INT PRIMARY KEY,
          email VARCHAR(255) NOT NULL,
          created_at TIMESTAMP
        );
      `
      const decision = adapter.supports({ filePath: 'migrations/001_create_users.sql', extension: '.sql' })
      expect(decision.supported).toBe(true)

      const result = await adapter.extract(
        { filePath: 'migrations/001_create_users.sql', extension: '.sql', content: sql },
        context
      )

      const migNode = result.nodes.find((n) => n.kind === 'migration')
      expect(migNode).toBeDefined()
      expect((migNode as any).version).toBe('001')

      const tableNode = result.nodes.find((n) => n.kind === 'table')
      expect(tableNode).toBeDefined()
      expect((tableNode as any).name).toBe('users')
      expect((tableNode as any).columns).toContain('email')

      const colNode = result.nodes.find((n) => n.id === 'column:users.email')
      expect(colNode).toBeDefined()
      expect((colNode as any).nullable).toBe(false)
    })

    it('extracts Prisma models and columns', async () => {
      const prisma = `
        model Order {
          id        String   @id @default(uuid())
          amount    Float
          userId    String
        }
      `
      const result = await adapter.extract(
        { filePath: 'prisma/schema.prisma', extension: '.prisma', content: prisma },
        context
      )

      const table = result.nodes.find((n) => n.kind === 'table' && (n as any).name === 'Order')
      expect(table).toBeDefined()
      expect((table as any).columns).toContain('amount')
    })
  })

  describe('DeliveryAdapter', () => {
    const adapter = new DeliveryAdapter()

    it('extracts Dockerfile container images', async () => {
      const dockerfile = `
        FROM node:18-alpine
        WORKDIR /app
        COPY . .
        CMD ["node", "server.js"]
      `
      const decision = adapter.supports({ filePath: 'Dockerfile', extension: '' })
      expect(decision.supported).toBe(true)

      const result = await adapter.extract(
        { filePath: 'Dockerfile', extension: '', content: dockerfile },
        context
      )

      const img = result.nodes.find((n) => n.kind === 'container_image')
      expect(img).toBeDefined()
      expect((img as any).imageTag).toBe('node:18-alpine')
    })

    it('extracts Docker Compose workloads', async () => {
      const compose = `
version: '3.8'
services:
  web:
    image: my-web:latest
  redis:
    image: redis:alpine
      `
      const result = await adapter.extract(
        { filePath: 'docker-compose.yml', extension: '.yml', content: compose },
        context
      )

      const webWorkload = result.nodes.find((n) => n.id === 'workload:docker-compose#web')
      expect(webWorkload).toBeDefined()
      const redisWorkload = result.nodes.find((n) => n.id === 'workload:docker-compose#redis')
      expect(redisWorkload).toBeDefined()
    })

    it('extracts GitHub Actions pipeline nodes and stages', async () => {
      const workflow = `
name: CI Build
on: [push]
jobs:
  lint:
    runs-on: ubuntu-latest
  test:
    runs-on: ubuntu-latest
  deploy:
    runs-on: ubuntu-latest
      `
      const result = await adapter.extract(
        { filePath: '.github/workflows/ci.yml', extension: '.yml', content: workflow },
        context
      )

      const pipeline = result.nodes.find((n) => n.kind === 'pipeline')
      expect(pipeline).toBeDefined()
      expect((pipeline as any).name).toBe('CI Build')
      expect((pipeline as any).stages).toEqual(expect.arrayContaining(['lint', 'test', 'deploy']))
    })
  })

  describe('AdapterRegistry', () => {
    it('dispatches to appropriate adapter automatically', async () => {
      const registry = new AdapterRegistry()
      const adapters = registry.getRegisteredAdapters()
      expect(adapters.length).toBeGreaterThanOrEqual(8)

      const feResult = await registry.extract(
        {
          filePath: 'src/App.tsx',
          extension: '.tsx',
          content: 'export function App() { return <h1>Hello</h1>; }',
        },
        context
      )
      expect(feResult.nodes.length).toBeGreaterThan(0)

      const dbResult = await registry.extract(
        {
          filePath: 'schema.sql',
          extension: '.sql',
          content: 'CREATE TABLE items (id INT);',
        },
        context
      )
      expect(dbResult.nodes.length).toBeGreaterThan(0)
    })
  })
})

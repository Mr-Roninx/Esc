import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  JsonlStore,
  createDeclaredEvidence,
  createDeployedEvidence,
  createObservedEvidence,
  isComponentNode,
  isEndpointNode,
  isTableNode,
  isPipelineNode,
  isIncidentNode,
  isApplicationFlow,
  isNetwork,
  isInfrastructure,
  isDelivery,
  ComponentNode,
  EndpointNode,
  TableNode,
  PipelineNode,
  IncidentNode,
} from '@esc/dictionary'

const TEST_ROOT = path.resolve(__dirname, '../.tmp-v12-model-test')

function cleanup(dir: string): void {
  if (fs.existsSync(dir)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

describe('Phase 1: Canonical Data Model v1.2 & Full-Stack Taxonomy', () => {
  beforeEach(() => {
    cleanup(TEST_ROOT)
    fs.mkdirSync(path.join(TEST_ROOT, '.esc', 'graph'), { recursive: true })
  })

  afterEach(() => {
    cleanup(TEST_ROOT)
  })

  it('validates reality layers and evidence builders (§ 7.1)', () => {
    const declared = createDeclaredEvidence({
      file: 'config/routes.yaml',
      author: 'architect@esc.local',
      environment: 'production',
    })
    expect(declared.realityLayer).toBe('declared')
    expect(declared.environment).toBe('production')

    const deployed = createDeployedEvidence({
      environment: 'staging',
      artifactDigest: 'sha256:digest991',
      releaseId: 'rel-v1.2.0',
    })
    expect(deployed.realityLayer).toBe('deployed')
    expect(deployed.content_hash).toBe('sha256:digest991')

    const observed = createObservedEvidence({
      environment: 'production',
      traceId: 'tr-abc-441',
    })
    expect(observed.realityLayer).toBe('observed')
    expect(observed.id).toBe('tr-abc-441')
  })

  it('verifies full-stack node instantiation, type guards, and store persistence', () => {
    const store = new JsonlStore(TEST_ROOT)

    const component: ComponentNode = {
      id: 'component:web/src/LoginForm.tsx#LoginForm',
      kind: 'component',
      name: 'LoginForm',
      file: 'web/src/LoginForm.tsx',
      framework: 'react',
      props: ['onSuccess', 'redirectTo'],
      endpointsCalled: ['POST:/api/auth/login'],
      source: 'parsed',
    }
    expect(isComponentNode(component)).toBe(true)
    store.upsertNode(component)

    const endpoint: EndpointNode = {
      id: 'endpoint:POST:/api/auth/login',
      kind: 'endpoint',
      protocol: 'rest',
      method: 'POST',
      path: '/api/auth/login',
      authScheme: 'bearer',
      source: 'parsed',
    }
    expect(isEndpointNode(endpoint)).toBe(true)
    store.upsertNode(endpoint)

    const table: TableNode = {
      id: 'table:public.users',
      kind: 'table',
      name: 'users',
      columns: ['id', 'email', 'password_hash'],
      primaryKey: 'id',
      source: 'parsed',
    }
    expect(isTableNode(table)).toBe(true)
    store.upsertNode(table)

    const pipeline: PipelineNode = {
      id: 'pipeline:.github/workflows/deploy.yml#deploy',
      kind: 'pipeline',
      name: 'deploy',
      file: '.github/workflows/deploy.yml',
      provider: 'github-actions',
      stages: ['test', 'build', 'deploy'],
      source: 'parsed',
    }
    expect(isPipelineNode(pipeline)).toBe(true)
    store.upsertNode(pipeline)

    const incident: IncidentNode = {
      id: 'incident:INC-1092',
      kind: 'incident',
      title: 'Login 504 Gateway Timeout',
      severity: 'critical',
      status: 'resolved',
      detectedAt: '2026-11-23T12:00:00Z',
      affectedServices: ['service:auth-api'],
      source: 'runtime',
    }
    expect(isIncidentNode(incident)).toBe(true)
    store.upsertNode(incident)

    // Retrieve from store
    const retrievedComponent = store.getNode<ComponentNode>(component.id)
    expect(retrievedComponent).toBeDefined()
    expect(retrievedComponent?.name).toBe('LoginForm')

    const retrievedEndpoint = store.getNode<EndpointNode>(endpoint.id)
    expect(retrievedEndpoint).toBeDefined()
    expect(retrievedEndpoint?.method).toBe('POST')
  })

  it('classifies full-stack edge families (§ 5.2)', () => {
    expect(isApplicationFlow('renders')).toBe(true)
    expect(isApplicationFlow('routes_to')).toBe(true)
    expect(isApplicationFlow('invokes')).toBe(true)
    expect(isApplicationFlow('publishes_to')).toBe(true)

    expect(isNetwork('exposes')).toBe(true)
    expect(isNetwork('proxies_to')).toBe(true)
    expect(isNetwork('connects_to')).toBe(true)

    expect(isInfrastructure('deployed_as')).toBe(true)
    expect(isInfrastructure('runs_on')).toBe(true)
    expect(isInfrastructure('provisions')).toBe(true)

    expect(isDelivery('built_by')).toBe(true)
    expect(isDelivery('packaged_as')).toBe(true)
    expect(isDelivery('deployed_to')).toBe(true)
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  parseTypescriptFile,
  parsePythonFile,
  extractRoutes,
} from '../../packages/dictionary/src'
import { extractModels } from '../../packages/dictionary/src/extract/models'
import { cleanup, makeTempProject } from '../helpers'

describe('Suite 3: Polyglot AST Edge-Case Extraction Suite', () => {
  let root: string

  beforeEach(() => {
    root = makeTempProject()
  })

  afterEach(() => {
    try {
      cleanup(root)
    } catch {}
  })

  describe('TypeScript 5.x & Modern Syntax Edge Cases', () => {
    it('correctly extracts symbols using TS 5.x satisfies expressions', async () => {
      const code = `
        export interface AppConfig {
          endpoint: string;
          timeout: number;
          retries: number;
        }

        export const primaryConfig = {
          endpoint: 'https://api.esc.internal',
          timeout: 5000,
          retries: 3,
        } satisfies AppConfig;

        export function getConfig(): AppConfig {
          return primaryConfig;
        }
      `
      const filePath = path.join(root, 'config.ts')
      fs.writeFileSync(filePath, code, 'utf-8')

      const result = await parseTypescriptFile(filePath)
      expect(result).not.toBeNull()

      const symbolNames = result?.symbols.map((s) => s.name) || []
      expect(symbolNames).toContain('AppConfig')
      expect(symbolNames).toContain('primaryConfig')
      expect(symbolNames).toContain('getConfig')

      const iface = result?.symbols.find((s) => s.name === 'AppConfig')
      expect(iface?.kind).toBe('interface')

      const fn = result?.symbols.find((s) => s.name === 'getConfig')
      expect(fn?.kind).toBe('function')
    })

    it('extracts class declarations and decorated methods cleanly', async () => {
      const code = `
        export class MicroserviceGateway {
          private active: boolean = true;

          public async routeIncomingRequest(payload: unknown): Promise<boolean> {
            return this.active;
          }

          public static createInstance(): MicroserviceGateway {
            return new MicroserviceGateway();
          }
        }
      `
      const filePath = path.join(root, 'gateway.ts')
      fs.writeFileSync(filePath, code, 'utf-8')

      const result = await parseTypescriptFile(filePath)
      expect(result).not.toBeNull()

      const classSym = result?.symbols.find((s) => s.name === 'MicroserviceGateway')
      expect(classSym).toBeDefined()
      expect(classSym?.kind).toBe('class')

      const methodSym = result?.symbols.find((s) => s.name === 'routeIncomingRequest')
      expect(methodSym).toBeDefined()
      expect(methodSym?.kind).toBe('method')
    })

    it('extracts dynamic imports and re-exported modules', async () => {
      const code = `
        import { logger } from './logger';
        import type { Session } from './types';

        export async function lazyLoadWorker() {
          const { WorkerPool } = await import('./workers/pool');
          return new WorkerPool();
        }

        export { helperA, helperB } from './helpers';
      `
      const filePath = path.join(root, 'importer.ts')
      fs.writeFileSync(filePath, code, 'utf-8')

      const result = await parseTypescriptFile(filePath)
      expect(result).not.toBeNull()

      expect(result?.imports.some((i) => i.source === './logger')).toBe(true)
      expect(result?.symbols.some((s) => s.name === 'lazyLoadWorker')).toBe(true)
      expect(result?.exports.some((e) => e.exportedName === 'helperA')).toBe(true)
    })
  })

  describe('Python Micro-Architecture Extraction', () => {
    it('extracts FastAPI async routes and dependency injection parameters', async () => {
      const pyCode = `
import os
from fastapi import FastAPI, Depends, HTTPException
from pydantic import BaseModel

app = FastAPI()

class UserCreate(BaseModel):
    email: str
    tenant_id: str

@app.get("/api/v1/health")
async def health_check():
    return {"status": "ok"}

@app.post("/api/v1/users")
async def create_user(payload: UserCreate, auth: str = Depends(get_current_user)):
    return {"created": True, "email": payload.email}
      `
      const pyPath = path.join(root, 'server.py')
      fs.writeFileSync(pyPath, pyCode, 'utf-8')

      const result = await parsePythonFile(pyPath)
      expect(result).not.toBeNull()

      // Verify routes extracted
      expect(result?.routes.length).toBe(2)
      const healthRoute = result?.routes.find((r) => r.path === '/api/v1/health')
      expect(healthRoute).toBeDefined()
      expect(healthRoute?.method).toBe('GET')

      const usersRoute = result?.routes.find((r) => r.path === '/api/v1/users')
      expect(usersRoute).toBeDefined()
      expect(usersRoute?.method).toBe('POST')

      // Verify models extracted
      const userModel = result?.models.find((m) => m.name === 'UserCreate')
      expect(userModel).toBeDefined()

      // Verify function symbols
      expect(result?.symbols.some((s) => s.name === 'health_check')).toBe(true)
      expect(result?.symbols.some((s) => s.name === 'create_user')).toBe(true)
    })
  })

  describe('Prisma & Relational Schema Edge Cases', () => {
    it('extracts models with tenant isolation keys and optional relation columns', async () => {
      const prismaCode = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Organization {
  id        String   @id @default(uuid())
  name      String
  slug      String   @unique
  createdAt DateTime @default(now())
  users     User[]
}

model User {
  id             String       @id @default(uuid())
  email          String       @unique
  organizationId String
  organization   Organization @relation(fields: [organizationId], references: [id])
  avatarUrl      String?
  bio            String?
}
      `
      const prismaPath = path.join(root, 'schema.prisma')
      fs.writeFileSync(prismaPath, prismaCode, 'utf-8')

      const models = await extractModels(prismaPath)
      expect(models.length).toBe(2)

      const orgModel = models.find((m) => m.name === 'Organization')
      expect(orgModel).toBeDefined()
      expect(orgModel?.columns.get('id')?.isId).toBe(true)

      const userModel = models.find((m) => m.name === 'User')
      expect(userModel).toBeDefined()
      // OrganizationId detected as tenant key
      expect(userModel?.tenantKey).toBe('organizationId')

      const avatarCol = userModel?.columns.get('avatarUrl')
      expect(avatarCol?.optional).toBe(true)
    })
  })

  describe('Next.js App Router Dynamic Nested Route Path Extraction', () => {
    it('extracts multi-segment dynamic routes with parameterized slug paths', async () => {
      const routeDir = path.join(root, 'app', 'api', 'organizations', '[orgId]', 'members', '[memberId]')
      fs.mkdirSync(routeDir, { recursive: true })
      const routeFile = path.join(routeDir, 'route.ts')

      const code = `
        import { NextResponse } from 'next/server';
        import { getServerSession } from 'next-auth';

        export async function GET(req: Request, { params }: { params: { orgId: string, memberId: string } }) {
          const session = await getServerSession();
          if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
          return NextResponse.json({ orgId: params.orgId, memberId: params.memberId });
        }

        export async function DELETE(req: Request) {
          return NextResponse.json({ success: true });
        }
      `
      fs.writeFileSync(routeFile, code, 'utf-8')

      const extracted = await extractRoutes(routeFile)
      expect(extracted.length).toBe(2)

      const getRoute = extracted.find((r) => r.method === 'GET')
      expect(getRoute).toBeDefined()
      expect(getRoute?.path).toBe('/api/organizations/[orgId]/members/[memberId]')
      expect(getRoute?.auth).toBe('session')

      const delRoute = extracted.find((r) => r.method === 'DELETE')
      expect(delRoute).toBeDefined()
      expect(delRoute?.method).toBe('DELETE')
    })
  })
})

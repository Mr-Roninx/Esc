import * as fs from 'fs';
import * as path from 'path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet } from 'jose';
import { createIdentityVerifier } from '../packages/cli/src/identity';
import { workspacePath } from '../packages/cli/src/workspace-boundary';
import {
  createEscServer,
  type ServeHandle,
} from '../packages/cli/src/commands/serve';
import { generateKey } from '../packages/cli/src/commands/key';
import { cleanup, makeTempProject } from './helpers';

describe('Federated identity and workspace boundaries', () => {
  const roots: string[] = [];
  const servers: ServeHandle[] = [];
  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const server of servers.splice(0)) await server.close();
    for (const root of roots.splice(0)) cleanup(root);
  });
  it('accepts federated tokens through HTTP and rejects another tenant', async () => {
    const root = makeTempProject();
    roots.push(root);
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const oidc = {
      issuer: 'https://sso.example',
      audience: 'esc-api',
      jwksUri: 'https://sso.example/keys',
      tenantId: 'talent',
      tenantClaim: 'tenant_id',
      subjects: { alice: 'reader' },
    };
    fs.writeFileSync(
      path.join(root, '.esc/config.json'),
      JSON.stringify({ oidc }),
    );
    const originalFetch = globalThis.fetch;
    const jwk = await exportJWK(publicKey);
    vi.stubGlobal('fetch', (input: any, init: any) =>
      String(input) === oidc.jwksUri
        ? Promise.resolve(
            new Response(JSON.stringify({ keys: [jwk] }), {
              headers: { 'Content-Type': 'application/json' },
            }),
          )
        : originalFetch(input, init),
    );
    const server = await createEscServer({ projectRoot: root, port: 0 });
    servers.push(server);
    const base = `http://127.0.0.1:${server.port}`;
    expect((await fetch(`${base}/api/projects`)).status).toBe(401);
    for (const tenant of ['talent', 'other']) {
      const token = await new SignJWT({ tenant_id: tenant })
        .setProtectedHeader({ alg: 'RS256' })
        .setIssuedAt()
        .setIssuer(oidc.issuer)
        .setAudience(oidc.audience)
        .setSubject('alice')
        .setExpirationTime('5m')
        .sign(privateKey);
      const headers = { Authorization: `Bearer ${token}` };
      expect((await fetch(`${base}/api/projects`, { headers })).status).toBe(
        tenant === 'talent' ? 200 : 401,
      );
      if (tenant === 'talent')
        expect((await fetch(`${base}/api/keys`, { headers })).status).toBe(403);
    }
  });
  it('verifies signatures, audience, issuer, expiry, tenant and explicit subject assignment', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const config = {
      issuer: 'https://identity.example',
      audience: 'esc-api',
      jwksUri: 'https://identity.example/keys',
      tenantId: 'talent',
      tenantClaim: 'tenant_id',
      subjects: { alice: 'reader' as const },
    };
    const verify = createIdentityVerifier(
      config,
      createLocalJWKSet({ keys: [await exportJWK(publicKey)] }),
    );
    const sign = (claims: Record<string, unknown> = {}) =>
      new SignJWT({ tenant_id: 'talent', ...claims })
        .setProtectedHeader({ alg: 'RS256' })
        .setIssuedAt()
        .setIssuer(config.issuer)
        .setAudience(config.audience)
        .setSubject('alice')
        .setExpirationTime('5m')
        .sign(privateKey);
    const token = await sign();
    expect(await verify(token)).toMatchObject({ ok: true, role: 'reader' });
    expect((await verify(await sign({ tenant_id: 'other' }))).ok).toBe(false);
    for (const overrides of [
      { audience: 'other' },
      { issuer: 'https://other.example' },
      { subjects: {} },
    ]) {
      expect(
        (
          await createIdentityVerifier(
            { ...config, ...overrides },
            createLocalJWKSet({ keys: [await exportJWK(publicKey)] }),
          )(token)
        ).ok,
      ).toBe(false);
    }
    const expired = await new SignJWT({ tenant_id: 'talent' })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setSubject('alice')
      .setIssuedAt()
      .setExpirationTime(1)
      .sign(privateKey);
    expect((await verify(expired)).ok).toBe(false);
    expect((await verify(token.slice(0, -12) + 'invalidtoken')).ok).toBe(false);
    expect(() =>
      createIdentityVerifier({
        ...config,
        jwksUri: 'http://identity.example/keys',
      }),
    ).toThrow('HTTPS');
  });
  it('rejects traversal and symlink storage escape', () => {
    const root = makeTempProject();
    const outside = makeTempProject();
    roots.push(root, outside);
    expect(() => workspacePath(root, '../escape.sqlite')).toThrow(
      'escapes workspace',
    );
    fs.symlinkSync(outside, path.join(root, 'linked'), 'junction');
    expect(() => workspacePath(root, 'linked/new.sqlite')).toThrow(
      'escapes workspace',
    );
    fs.unlinkSync(path.join(root, 'linked'));
  });
  it('rejects credentials from another workspace on HTTP', async () => {
    const a = makeTempProject();
    const b = makeTempProject();
    roots.push(a, b);
    const key = generateKey('a', undefined, a);
    generateKey('b', undefined, b);
    const server = await createEscServer({ projectRoot: b, port: 0 });
    servers.push(server);
    const response = await fetch(
      `http://127.0.0.1:${server.port}/api/graph/3d`,
      { headers: { Authorization: `Bearer ${key.key}` } },
    );
    expect(response.status).toBe(401);
  });
});

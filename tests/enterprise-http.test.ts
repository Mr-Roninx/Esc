import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEscServer,
  RateLimiter,
  requiresAuth,
  type ServeHandle,
} from '../packages/cli/src/commands/serve';
import { generateKey } from '../packages/cli/src/commands/key';
import { cleanup, makeTempProject } from './helpers';

describe('HTTP operational controls', () => {
  let root: string | undefined;
  let handle: ServeHandle | undefined;
  afterEach(async () => {
    vi.useRealTimers();
    await handle?.close();
    handle = undefined;
    if (root) cleanup(root);
    root = undefined;
  });

  it('bounds client tracking without resetting active quotas and reclaims expired clients', () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(1, 1000, 2);
    expect(limiter.allow('a')).toBe(true);
    expect(limiter.allow('b')).toBe(true);
    expect(limiter.allow('c')).toBe(false);
    expect(limiter.allow('a')).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(limiter.allow('c')).toBe(true);
    expect(limiter.allow('a')).toBe(true);
    expect(limiter.allow('a')).toBe(false);
  });

  it.each([0, -1, NaN, Infinity, 1.5])(
    'rejects invalid rate limit %s',
    (limit) => {
      expect(() => new RateLimiter(limit)).toThrow(RangeError);
    },
  );

  it.each([
    '/api/keys',
    '/api/keys/generate',
    '/api/keys/revoke',
    '/api/billing/status',
    '/api/graph/3d',
  ])('protects %s in strict and provisioned modes', (route) => {
    expect(
      requiresAuth(route, 'GET', {
        localBinding: true,
        keysCount: 0,
        requireApiKey: true,
      }),
    ).toBe(true);
    expect(
      requiresAuth(route, 'GET', { localBinding: true, keysCount: 1 }),
    ).toBe(true);
  });

  it('protects key creation and emits one correlated audit record for a denial', async () => {
    root = makeTempProject();
    generateKey('existing', undefined, root);
    handle = await createEscServer({
      port: 0,
      projectRoot: root,
      allowWrite: true,
    });
    const response = await fetch(
      `http://127.0.0.1:${handle.port}/api/keys/generate`,
      { method: 'POST' },
    );
    expect(response.status).toBe(401);
    const entries = fs
      .readFileSync(path.join(root, '.esc', 'audit.log'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(entries).toHaveLength(1);
    expect(entries[0].requestId).toBe(response.headers.get('x-request-id'));
    expect(response.headers.get('x-frame-options')).toBe('DENY');
  });

  it('rejects hostile origins and DNS rebinding hostnames', async () => {
    root = makeTempProject();
    handle = await createEscServer({ port: 0, projectRoot: root });
    const url = `http://127.0.0.1:${handle.port}/api/health`;
    for (const origin of ['https://evil.example', 'file://localhost']) {
      expect((await fetch(url, { headers: { Origin: origin } })).status).toBe(
        403,
      );
    }
    const status = await new Promise<number | undefined>((resolve, reject) => {
      http
        .get(url, { headers: { Host: 'evil.example' } }, (response) => {
          response.resume();
          resolve(response.statusCode);
        })
        .on('error', reject);
    });
    expect(status).toBe(403);
  });

  it('keeps authentication enabled when the credential store is damaged or removed', async () => {
    root = makeTempProject();
    generateKey('existing', undefined, root);
    handle = await createEscServer({ port: 0, projectRoot: root });
    const url = `http://127.0.0.1:${handle.port}/api/graph/3d`;
    const keysFile = path.join(root, '.esc', 'keys.json');
    fs.writeFileSync(keysFile, '{broken');
    expect((await fetch(url)).status).toBe(401);
    fs.unlinkSync(keysFile);
    expect((await fetch(url)).status).toBe(401);
  });

  it('validates JSON shape and provides retry guidance', async () => {
    root = makeTempProject();
    handle = await createEscServer({
      port: 0,
      projectRoot: root,
      allowWrite: true,
      rateLimitPerMinute: 3,
      token: 'test-admin',
    });
    const url = `http://127.0.0.1:${handle.port}/api/keys/generate`;
    for (const body of ['null', '[]', '"string"']) {
      expect(
        (
          await fetch(url, {
            method: 'POST',
            body,
            headers: { Authorization: 'Bearer test-admin' },
          })
        ).status,
      ).toBe(400);
    }
    const limited = await fetch(url, { method: 'POST' });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
  });
});

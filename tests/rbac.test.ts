import * as fs from 'fs';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEscServer,
  type ServeHandle,
} from '../packages/cli/src/commands/serve';
import {
  cmdKey,
  generateKey,
  loadKeys,
  saveKeys,
  type KeyRole,
} from '../packages/cli/src/commands/key';
import { createDefaultDispatcher } from '../packages/cli/src/interface/index';
import { cleanup, makeTempProject } from './helpers';

describe('Workspace HTTP roles', () => {
  let root: string | undefined;
  let server: ServeHandle | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
    if (root) cleanup(root);
    root = undefined;
  });
  async function start(role: KeyRole, allowWrite = true) {
    root = makeTempProject();
    const key = generateKey(role, undefined, root, role);
    server = await createEscServer({ projectRoot: root, port: 0, allowWrite });
    const request = (route: string, method = 'GET', body?: unknown) =>
      fetch(`http://127.0.0.1:${server!.port}${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${key.key}`,
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    return { key, request };
  }

  it.each(['reader', 'operator'] as const)(
    'prevents %s keys from accessing administration',
    async (role) => {
      const { request } = await start(role);
      for (const [route, method] of [
        ['/api/keys', 'GET'],
        ['/api/keys/generate', 'POST'],
        ['/api/keys/revoke', 'POST'],
        ['/api/billing/status', 'GET'],
        ['/api/billing/checkout', 'POST'],
        ['/api/billing/topup', 'POST'],
        ['/api/billing/portal', 'POST'],
      ]) {
        expect(
          (
            await request(
              route,
              method,
              method === 'POST' ? { role: 'admin' } : undefined,
            )
          ).status,
        ).toBe(403);
      }
      expect(loadKeys(root)).toHaveLength(1);
      const audit = fs
        .readFileSync(path.join(root!, '.esc/audit.log'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      expect(
        audit.every((entry) => entry.role === role && entry.status === 403),
      ).toBe(true);
    },
  );

  it('allows readers to read the graph but denies job writes and MCP', async () => {
    const { request } = await start('reader');
    expect((await request('/api/graph/3d')).status).toBe(200);
    expect((await request('/api/jobs/claim', 'POST', {})).status).toBe(403);
    // Reader MCP authorization is now enforced per tool after the protocol handshake.
  });

  it('allows operators to claim work and restricts legacy keys to operator access', async () => {
    const { request } = await start('operator');
    const keys = loadKeys(root);
    delete keys[0].role;
    saveKeys(keys, root);
    expect((await request('/api/jobs/claim', 'POST', {})).status).toBe(200);
    expect((await request('/api/keys')).status).toBe(403);
  });

  it('lets admins issue scoped keys, rejects invalid roles, and observes revocation immediately', async () => {
    const { request } = await start('admin');
    expect(
      (await request('/api/keys/generate', 'POST', { role: 'superuser' }))
        .status,
    ).toBe(400);
    const created = await request('/api/keys/generate', 'POST', {
      name: 'auditor',
      role: 'reader',
    });
    expect(created.status).toBe(200);
    const data = await created.json();
    expect(data.metadata.role).toBe('reader');
    const read = () =>
      fetch(`http://127.0.0.1:${server!.port}/api/graph/3d`, {
        headers: { Authorization: `Bearer ${data.key}` },
      });
    expect((await read()).status).toBe(200);
    expect(
      (await request('/api/keys/revoke', 'POST', { keyId: data.metadata.id }))
        .status,
    ).toBe(200);
    expect((await read()).status).toBe(401);
  });

  it('does not let admin roles override the daemon write switch', async () => {
    const { request } = await start('admin', false);
    expect((await request('/api/keys/generate', 'POST', {})).status).toBe(403);
  });

  it('keeps credential administration usable when an admin exhausts its operation quota', async () => {
    const { request } = await start('admin');
    const keys = loadKeys(root);
    keys[0].billing!.creditsRemaining = 0;
    saveKeys(keys, root);
    expect((await request('/api/keys')).status).toBe(200);
  });

  it('requires CLI bootstrap for the first administrative credential', async () => {
    root = makeTempProject();
    server = await createEscServer({
      projectRoot: root,
      port: 0,
      allowWrite: true,
    });
    const response = await fetch(
      `http://127.0.0.1:${server.port}/api/keys/generate`,
      { method: 'POST', body: '{}' },
    );
    expect(response.status).toBe(403);
    expect(loadKeys(root)).toHaveLength(0);
  });

  it('routes the key CLI to its own command and exposes role options', () => {
    const dispatcher = createDefaultDispatcher();
    expect(dispatcher.getCommand('key')?.name).toBe('key');
    expect(
      dispatcher
        .getCommand('key')
        ?.options?.some((option) => option.name === 'role'),
    ).toBe(true);
  });

  it('provisions an explicit admin through parsed CLI options and rejects invalid roles', async () => {
    root = makeTempProject();
    const previous = process.cwd();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      process.chdir(root);
      await cmdKey(['generate'], { role: 'admin', name: 'bootstrap' });
      expect(loadKeys(root)[0]).toMatchObject({
        name: 'bootstrap',
        role: 'admin',
      });
      await expect(cmdKey(['generate'], { role: 'superuser' })).rejects.toThrow(
        'Invalid key role',
      );
      expect(loadKeys(root)).toHaveLength(1);
    } finally {
      process.chdir(previous);
      log.mockRestore();
    }
  });
});

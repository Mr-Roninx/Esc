import { afterEach, describe, expect, it } from 'vitest';
import { createEscServer, type ServeHandle } from '../packages/cli/src/commands/serve';
import { clearAuthLockoutsForTest } from '../packages/cli/src/auth/users';
import { generateKey } from '../packages/cli/src/commands/key';
import { cleanup, makeTempProject } from './helpers';

describe('Commercial account auth, scoped billing, and launch hardening', () => {
  let root: string | undefined;
  let server: ServeHandle | undefined;
  const origEnv = { ...process.env };

  afterEach(async () => {
    clearAuthLockoutsForTest();
    process.env = { ...origEnv };
    await server?.close();
    server = undefined;
    if (root) cleanup(root);
    root = undefined;
  });

  async function start() {
    root = makeTempProject();
    server = await createEscServer({ port: 0, projectRoot: root });
    return { root, baseUrl: `http://127.0.0.1:${server.port}` };
  }

  it('registers, authenticates, checks /api/auth/me, and logs out cleanly', async () => {
    const { baseUrl } = await start();

    // Anonymous /api/auth/me rejected even in loopback mode
    const anonMe = await fetch(`${baseUrl}/api/auth/me`);
    expect(anonMe.status).toBe(401);
    expect(anonMe.headers.get('x-frame-options')).toBe('DENY');
    expect(anonMe.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(anonMe.headers.get('permissions-policy')).toContain('camera=()');

    // Sign up
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ada Lovelace',
        email: 'Ada@Example.com',
        password: 'correct-horse-battery',
      }),
    });
    expect(signupRes.status).toBe(201);
    const signupJson = await signupRes.json();
    expect(signupJson.user.email).toBe('ada@example.com');
    expect(signupJson.user.passwordHash).toBeUndefined();
    expect(signupJson.token).toMatch(/^esc_sess_/);

    // Duplicate email rejected
    const dupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ada Two',
        email: 'ada@example.com',
        password: 'another-valid-password',
      }),
    });
    expect(dupRes.status).toBe(409);

    // Profile fetch succeeds with session token
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${signupJson.token}` },
    });
    expect(meRes.status).toBe(200);
    const meJson = await meRes.json();
    expect(meJson.user.email).toBe('ada@example.com');
    expect(meJson.billingKeyId).toBe(signupJson.user.billingKeyId);

    // Logout revokes token and sends Clear-Site-Data
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupJson.token}` },
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('clear-site-data')).toContain('"storage"');

    const meAfterLogout = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${signupJson.token}` },
    });
    expect(meAfterLogout.status).toBe(401);

    // Login succeeds
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ada@example.com',
        password: 'correct-horse-battery',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson = await loginRes.json();
    expect(loginJson.token).toMatch(/^esc_sess_/);
  });

  it('enforces failed-login lockout with 429 Retry-After', async () => {
    const { baseUrl } = await start();
    await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Grace Hopper',
        email: 'grace@example.com',
        password: 'valid-password-123',
      }),
    });

    for (let i = 0; i < 5; i++) {
      const fail = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'grace@example.com',
          password: 'wrong-password',
        }),
      });
      expect(fail.status).toBe(401);
      const errBody = await fail.json();
      expect(errBody.error).toBe('Invalid email or password');
    }

    const locked = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'grace@example.com',
        password: 'valid-password-123',
      }),
    });
    expect(locked.status).toBe(429);
    expect(locked.headers.get('retry-after')).toBe('900');
  });

  it('scopes user billing sessions to own keyId and blocks workspace admin/agent routes', async () => {
    const { root: tmpRoot, baseUrl } = await start();
    const otherKey = generateKey('Other Workspace Key', undefined, tmpRoot, 'admin');

    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Linus',
        email: 'linus@example.com',
        password: 'strong-password-99',
      }),
    });
    const { token, user } = await signupRes.json();

    // Own billing status and checkout succeed
    const statusRes = await fetch(`${baseUrl}/api/billing/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(statusRes.status).toBe(200);
    const statusJson = await statusRes.json();
    expect(statusJson.keyId).toBe(user.billingKeyId);

    const checkoutRes = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ tier: 'launch' }),
    });
    expect(checkoutRes.status).toBe(200);

    // IDOR attempt targeting another keyId is blocked
    const idorRes = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ tier: 'launch', keyId: otherKey.metadata.id }),
    });
    expect(idorRes.status).toBe(403);

    // Workspace key management & graph routes are forbidden to account sessions
    for (const [route, method] of [
      ['/api/keys', 'GET'],
      ['/api/projects', 'GET'],
      ['/api/graph/3d', 'GET'],
      ['/api/billing/topup', 'POST'],
    ]) {
      const res = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        ...(method === 'POST' ? { body: JSON.stringify({ amountUsd: 10 }) } : {}),
      });
      expect(res.status).toBe(403);
    }
  });

  it('supports ESC_PUBLIC_ORIGIN and fails closed when ESC_REQUIRE_LIVE_BILLING=true', async () => {
    process.env.ESC_PUBLIC_ORIGIN = 'https://esc.example.com';
    process.env.ESC_REQUIRE_LIVE_BILLING = 'true';

    const { baseUrl } = await start();

    const plansRes = await fetch(`${baseUrl}/api/billing/plans`, {
      headers: { Origin: 'https://esc.example.com' },
    });
    expect(plansRes.status).toBe(200);
    expect(plansRes.headers.get('access-control-allow-origin')).toBe('https://esc.example.com');
    const plansJson = await plansRes.json();
    expect(plansJson.billingProvider).toBe('simulated');
    expect(plansJson.liveBillingReady).toBe(false);

    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Launch User',
        email: 'launch@example.com',
        password: 'launch-password-1',
      }),
    });
    const { token } = await signupRes.json();

    const checkoutRes = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        tier: 'launch',
        successUrl: 'https://esc.example.com/payment?checkout=success',
      }),
    });
    expect(checkoutRes.status).toBe(503);
  });
});

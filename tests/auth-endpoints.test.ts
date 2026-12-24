import * as crypto from 'crypto';
import * as http from 'http';
import { afterEach, describe, expect, it } from 'vitest';
import { createEscServer, type ServeHandle } from '../packages/cli/src/commands/serve';
import { clearAuthLockoutsForTest, issuePasswordResetForCli } from '../packages/cli/src/auth/users';
import { getBillingProvider } from '../packages/cli/src/billing/provider';
import { upgradeKeyTier } from '../packages/cli/src/billing/quota';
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
      body: JSON.stringify({ tier: 'standard' }),
    });
    expect(checkoutRes.status).toBe(200);

    // IDOR attempt targeting another keyId is blocked
    const idorRes = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ tier: 'standard', keyId: otherKey.metadata.id }),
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
        tier: 'standard',
        successUrl: 'https://esc.example.com/payment?checkout=success',
      }),
    });
    expect(checkoutRes.status).toBe(503);
  });

  it('issues scoped operator CLI keys preserving paid tier and routes checkout via Razorpay only', async () => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_123';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_123';

    const { root: tmpRoot, baseUrl } = await start();
    expect(getBillingProvider(tmpRoot).name).toBe('razorpay');

    const plansRes = await fetch(`${baseUrl}/api/billing/plans`);
    const plansJson = await plansRes.json();
    expect(plansJson.availableProviders).toEqual({ razorpay: true });
    expect(plansJson.plans).toHaveLength(3);

    // Anonymous call fails with 401
    expect((await fetch(`${baseUrl}/api/auth/cli-token`, { method: 'POST' })).status).toBe(401);

    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'CLI Buyer',
        email: 'clibuyer@example.com',
        password: 'cli-password-123',
      }),
    });
    const { token, user } = await signupRes.json();

    // Upgrade billing tier and issue personal CLI token
    upgradeKeyTier(user.billingKeyId, 'standard', {}, tmpRoot);
    const cliRes = await fetch(`${baseUrl}/api/auth/cli-token`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(cliRes.status).toBe(200);
    const cliJson = await cliRes.json();
    expect(cliJson.token).toMatch(/^esc_live_/);
    expect(cliJson.role).toBe('operator');
    expect(cliJson.cliCommand).toBe(`esc api set ${cliJson.token}`);

    // Tier, credits, and scoped billing ledger activity preserved after token issuance
    const statusRes = await fetch(`${baseUrl}/api/billing/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const statusJson = await statusRes.json();
    expect(statusJson.billing.tier).toBe('standard');
    expect(statusJson.billing.creditsRemaining).toBe(25000);
    expect(Array.isArray(statusJson.recentActivity)).toBe(true);
    expect(statusJson.recentActivity[0]?.op).toBe('upgrade_to_standard');

    // Issued CLI key reaches only its own plan: not the server's projects, and not admin /api/keys
    expect(
      (await fetch(`${baseUrl}/api/projects`, {
        headers: { Authorization: `Bearer ${cliJson.token}` },
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/keys`, {
        headers: { Authorization: `Bearer ${cliJson.token}` },
      })).status,
    ).toBe(403);
  });

  it('supports single-use password reset webhook delivery, CLI reset tokens, session revocation, and password changes', async () => {
    const receivedPayloads: Array<{ email: string; resetUrl: string }> = [];
    const signatures: unknown[][] = [];
    const webhookServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        receivedPayloads.push(JSON.parse(body));
        signatures.push([
          req.headers['x-esc-signature'],
          crypto.createHmac('sha256', 'test-reset-secret').update(body).digest('hex'),
        ]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((resolve) => webhookServer.listen(0, '127.0.0.1', () => resolve()));
    const webhookPort = (webhookServer.address() as any).port;
    process.env.ESC_AUTH_RESET_WEBHOOK_URL = `http://127.0.0.1:${webhookPort}/reset-hook`;
    process.env.ESC_AUTH_RESET_WEBHOOK_SECRET = 'test-reset-secret';

    try {
      const { root: tmpRoot, baseUrl } = await start();

      // Sign up and hold initial session
      const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Grace Hopper',
          email: 'grace@example.com',
          password: 'initial-password-1',
        }),
      });
      expect(signupRes.status).toBe(201);
      const { token: initialSession } = await signupRes.json();

      // Unknown email returns same generic 200 without webhook call (anti-enumeration)
      const missingRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@example.com' }),
      });
      expect(missingRes.status).toBe(200);
      expect(receivedPayloads).toHaveLength(0);

      // Known user sends reset URL via configured webhook, raw token never returned over HTTP
      const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'grace@example.com' }),
      });
      expect(forgotRes.status).toBe(200);
      const forgotBodyText = await forgotRes.text();
      expect(forgotBodyText).not.toContain('esc_rst_');
      expect(receivedPayloads).toHaveLength(1);

      expect(signatures[0][0]).toBe(signatures[0][1]);

      const deliveredUrl = new URL(receivedPayloads[0].resetUrl);
      const resetToken = deliveredUrl.searchParams.get('token')!;
      expect(resetToken).toMatch(/^esc_rst_/);

      // Reset password using delivered token
      const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, newPassword: 'rotated-password-2' }),
      });
      expect(resetRes.status).toBe(200);

      // Replay of same token fails
      const replayRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, newPassword: 'third-password-3' }),
      });
      expect(replayRes.status).toBe(400);

      // Prior session was revoked immediately upon password reset
      expect(
        (await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: `Bearer ${initialSession}` },
        })).status,
      ).toBe(401);

      // Sign in with new password succeeds
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'grace@example.com', password: 'rotated-password-2' }),
      });
      expect(loginRes.status).toBe(200);
      const { token: freshSession } = await loginRes.json();

      // Authenticated change-password validates current password & works
      const badChange = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshSession}`,
        },
        body: JSON.stringify({ currentPassword: 'wrong-password', newPassword: 'final-password-3' }),
      });
      expect(badChange.status).toBe(401);

      const goodChange = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshSession}`,
        },
        body: JSON.stringify({ currentPassword: 'rotated-password-2', newPassword: 'final-password-3' }),
      });
      expect(goodChange.status).toBe(200);

      // CLI helper mints valid reset link and resets password cleanly
      const cliIssued = issuePasswordResetForCli('grace@example.com', baseUrl, tmpRoot);
      expect(cliIssued.token).toMatch(/^esc_rst_/);
      const cliComplete = await fetch(`${baseUrl}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: cliIssued.token, newPassword: 'cli-reset-password-4' }),
      });
      expect(cliComplete.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => webhookServer.close(() => resolve()));
    }
  });

  it('supports container PORT and ESC_API_KEY fallback when binding non-local interfaces without pre-seeded keys', async () => {
    process.env.PORT = '0';
    process.env.ESC_API_KEY = 'esc_env_container_boot_token';
    root = makeTempProject();
    server = await createEscServer({ host: '0.0.0.0', projectRoot: root });
    expect(server.port).toBeGreaterThan(0);

    const health = await fetch(`http://127.0.0.1:${server.port}/api/health`);
    expect(health.status).toBe(200);

    const unauthProj = await fetch(`http://127.0.0.1:${server.port}/api/projects`);
    expect(unauthProj.status).toBe(401);

    const authProj = await fetch(`http://127.0.0.1:${server.port}/api/projects`, {
      headers: { Authorization: 'Bearer esc_env_container_boot_token' },
    });
    expect(authProj.status).toBe(200);
  });
});

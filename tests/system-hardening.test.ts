import * as fs from 'fs';
import * as path from 'path';
import { createHmac } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEscServer,
  appendAudit,
  type ServeHandle,
} from '../packages/cli/src/commands/serve';
import {
  generateKey,
  loadKeys,
  saveKeys,
  validateKey,
} from '../packages/cli/src/commands/key';
import { RazorpayBillingProvider } from '../packages/cli/src/billing/razorpay';
import { StripeBillingProvider } from '../packages/cli/src/billing/provider';
import { verifyStripeWebhook } from '../packages/cli/src/billing/webhook-signature';
import { cleanup, makeTempProject } from './helpers';
import { saveConfig, loadConfig } from '../packages/cli/src/config';

describe('System hardening regression tests', () => {
  let root: string;
  let server: ServeHandle | undefined;
  it('rotates audit files and retains the new correlated entry', () => {
    const file = path.join(root, '.esc/audit.log');
    fs.writeFileSync(file, 'x'.repeat(5 * 1024 * 1024));
    fs.writeFileSync(file + '.3', 'expired');
    appendAudit(root, { requestId: 'rotation-test', ts: new Date().toISOString(), ip: '127.0.0.1', method: 'GET', path: '/api/health', status: 200, durationMs: 1 });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).requestId).toBe('rotation-test');
    expect(fs.statSync(file + '.1').size).toBe(5 * 1024 * 1024);
    expect(fs.existsSync(file + '.3')).toBe(false);
  });
  it('atomically saves private configuration and refuses corrupted configuration', () => {
    saveConfig({ requireApiKey: true }, root);
    expect(loadConfig({}, root).requireApiKey).toBe(true);
    expect(fs.readdirSync(path.join(root, '.esc')).some(name => name.endsWith('.tmp'))).toBe(false);
    fs.writeFileSync(path.join(root, '.esc/config.json'), '{invalid');
    expect(() => loadConfig({}, root)).toThrow('Invalid Esc configuration');
  });
  beforeEach(() => {
    root = makeTempProject();
    for (const name of [
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
    ])
      vi.stubEnv(name, '');
  });
  afterEach(async () => {
    await server?.close();
    server = undefined;
    cleanup(root);
    vi.unstubAllEnvs();
  });

  it('disables simulated billing changes over unauthenticated HTTP', async () => {
    const key = generateKey('target', undefined, root);
    server = await createEscServer({ port: 0, projectRoot: root });
    const response = await fetch(
      `http://127.0.0.1:${server.port}/api/billing/webhook`,
      {
        method: 'POST',
        body: JSON.stringify({ keyId: key.metadata.id, tier: 'enterprise' }),
      },
    );
    expect(response.status).toBe(403);
    expect(loadKeys(root)[0].billing?.tier).toBe('free');
  });

  it('verifies Stripe raw bytes and rejects missing, modified and stale signatures over HTTP', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_local');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'test-secret');
    const key = generateKey('target', undefined, root);
    server = await createEscServer({ port: 0, projectRoot: root });
    const raw = JSON.stringify(
      { id: 'evt_raw', type: 'invoice.payment_failed', keyId: key.metadata.id },
      null,
      2,
    );
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = (time: number) =>
      `t=${time},v1=${createHmac('sha256', 'test-secret').update(`${time}.${raw}`).digest('hex')}`;
    const send = (body: string, sig?: string) =>
      fetch(`http://127.0.0.1:${server!.port}/api/billing/webhook`, {
        method: 'POST',
        body,
        headers: sig ? { 'stripe-signature': sig } : {},
      });
    expect((await send(raw)).status).toBe(400);
    expect((await send(raw + ' ', signature(timestamp))).status).toBe(400);
    expect((await send(raw, signature(timestamp - 600))).status).toBe(400);
    expect(loadKeys(root)[0].billing?.status).toBe('active');
    expect((await send(raw, signature(timestamp))).status).toBe(200);
    expect(loadKeys(root)[0].billing?.status).toBe('past_due');
    expect((await send(raw)).status).toBe(400); // Verify even duplicate event deliveries.
    expect(
      verifyStripeWebhook(
        raw,
        `t=${timestamp},v1=bad,${signature(timestamp).split(',')[1]}`,
        'test-secret',
      ),
    ).toBe(true);
  });

  it('fails closed for Razorpay without a signature, secret or original body', async () => {
    const provider = new RazorpayBillingProvider(
      { webhookSecret: 'test-secret' },
      root,
    );
    expect(
      (await provider.handleWebhook({ event: 'order.paid' })).handled,
    ).toBe(false);
    expect(
      (
        await new RazorpayBillingProvider({}, root).handleWebhook(
          {},
          'a'.repeat(64),
          '{}',
        )
      ).handled,
    ).toBe(false);
    expect(provider.verifyWebhookSignature('{}', 'a'.repeat(64) + 'junk')).toBe(
      false,
    );
  });

  it('does not substitute simulated checkout sessions after live provider failures', async () => {
    const stripe = new StripeBillingProvider(
      'sk_test_local',
      'test-secret',
      root,
    );
    vi.spyOn(stripe as any, 'makeStripeRequest').mockRejectedValue(
      new Error('network failure'),
    );
    await expect(stripe.createCheckoutSession('key', 'pro')).rejects.toThrow(
      'unavailable',
    );
    await expect(stripe.createPortalSession('customer')).rejects.toThrow(
      'unavailable',
    );
    const razorpay = new RazorpayBillingProvider(
      { keyId: 'test', keySecret: 'test' },
      root,
    );
    vi.spyOn(razorpay as any, 'makeRazorpayRequest').mockRejectedValue(
      new Error('network failure'),
    );
    await expect(
      razorpay.createCheckoutSession('key', 'launch'),
    ).rejects.toThrow('unavailable');
  });

  it('rejects direct live credit top-ups without changing balances', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_local');
    const key = generateKey('admin', undefined, root, 'admin');
    server = await createEscServer({ port: 0, projectRoot: root });
    const response = await fetch(
      `http://127.0.0.1:${server.port}/api/billing/topup`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${key.key}` },
        body: '{"amountUsd":100}',
      },
    );
    expect(response.status).toBe(409);
    expect(loadKeys(root)[0].billing?.creditsRemaining).toBe(
      key.metadata.billing?.creditsRemaining,
    );
  });

  it('rejects corrupt credential records without authenticating or crashing', () => {
    const key = generateKey('target', undefined, root);
    const file = path.join(root, '.esc/keys.json');
    for (const override of [
      { expiresAt: 'invalid-date' },
      { role: 'superadmin' },
      { hash: 42 },
      { revoked: undefined },
    ]) {
      fs.writeFileSync(
        file,
        JSON.stringify([null, 42, { ...key.metadata, ...override }]),
      );
      expect(validateKey(key.key, root)).toBe(false);
    }
  });

  it('keeps the target intact and removes temporary files when atomic rename fails', () => {
    const destination = path.join(root, '.esc/keys.json');
    fs.mkdirSync(destination);
    expect(() => saveKeys([], root)).toThrow();
    expect(fs.statSync(destination).isDirectory()).toBe(true);
    expect(
      fs
        .readdirSync(path.join(root, '.esc'))
        .some((name) => name.endsWith('.tmp')),
    ).toBe(false);
  });

  it('blocks static-file symlink escapes', async () => {
    const assets = path.join(root, 'packages/ui/dist');
    const privateDir = path.join(root, 'private');
    fs.mkdirSync(assets, { recursive: true });
    fs.mkdirSync(privateDir);
    fs.writeFileSync(path.join(assets, 'index.html'), '<html>Esc</html>');
    fs.writeFileSync(path.join(privateDir, 'secret.txt'), 'private-content');
    const link = path.join(assets, 'outside');
    fs.symlinkSync(privateDir, link, 'junction');
    try {
      server = await createEscServer({ port: 0, projectRoot: root });
      const response = await fetch(
        `http://127.0.0.1:${server.port}/outside/secret.txt`,
      );
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain('private-content');
    } finally {
      fs.unlinkSync(link);
    }
  });
});

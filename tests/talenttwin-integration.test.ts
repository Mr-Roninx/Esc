import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { describe, it, expect } from 'vitest';
import { createEscServer } from '../packages/cli/src/commands/serve';
import { generateKey } from '../packages/cli/src/commands/key';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const source = process.env.ESC_TALENTTWIN_ROOT;
describe.skipIf(!source)('Talent Twin real-source integration', () => {
  it('indexes real source and exercises REST, MCP, role denial and tenant rejection', async () => {
    const workspace = process.cwd();
    const snapshot = path.join(
      workspace,
      'fixtures',
      `talenttwin-runtime-${process.pid}`,
    );
    fs.mkdirSync(snapshot, { recursive: true });
    const files: { source: string; hash: string }[] = [];
    const digest = (file: string) =>
      createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    function copy(relative: string) {
      const from = path.join(source!, relative);
      if (!fs.existsSync(from) || fs.lstatSync(from).isSymbolicLink()) return;
      if (fs.statSync(from).isDirectory()) {
        if (
          [
            'node_modules',
            '__pycache__',
            'venv',
            '.venv',
            'credentials',
            'generated',
          ].includes(path.basename(from))
        )
          return;
        for (const entry of fs.readdirSync(from))
          copy(path.join(relative, entry));
      } else if (/\.(ts|tsx|js|jsx|py|dart)$/.test(from)) {
        const destination = path.join(snapshot, relative);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        files.push({ source: from, hash: digest(from) });
        fs.copyFileSync(from, destination);
      }
    }
    for (const directory of [
      'web/src',
      'backend/app',
      'mobile/lib',
      'mobile/src',
    ])
      copy(directory);
    expect(files.length).toBeGreaterThan(10);
    fs.mkdirSync(path.join(snapshot, '.esc'), { recursive: true });
    fs.writeFileSync(
      path.join(snapshot, '.esc/config.json'),
      JSON.stringify({ projectId: 'talenttwin-integration', noLlm: true }),
    );
    execFileSync(
      process.execPath,
      [path.join(workspace, 'packages/cli/dist/index.mjs'), 'sync'],
      { cwd: snapshot, timeout: 180000, stdio: 'pipe' },
    );
    const reader = generateKey(
      'integration-reader',
      undefined,
      snapshot,
      'reader',
    );
    const server = await createEscServer({
      projectRoot: snapshot,
      port: 0,
      allowWrite: true,
    });
    const base = `http://127.0.0.1:${server.port}`;
    const headers = { Authorization: `Bearer ${reader.key}` };
    const client = new Client({ name: 'talenttwin-validation', version: '1' });
    try {
      const projects = await fetch(`${base}/api/projects`, { headers });
      expect(projects.status).toBe(200);
      const metrics = (await projects.json()).activeProject.metrics;
      expect(metrics.filesCount).toBeGreaterThan(10);
      expect(metrics.symbolsCount).toBeGreaterThan(0);
      expect(metrics.routesCount).toBeGreaterThan(0);
      expect(metrics.modelsCount).toBeGreaterThan(0);
      expect((await fetch(`${base}/api/keys`, { headers })).status).toBe(403);
      expect(
        (
          await fetch(`${base}/api/jobs/claim`, {
            method: 'POST',
            headers,
            body: '{}',
          })
        ).status,
      ).toBe(403);
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`), {
          requestInit: { headers },
        }),
      );
      const lookup = await client.callTool({
        name: 'esc_lookup',
        arguments: { term: 'user' },
      });
      expect(lookup.isError).not.toBe(true);
      const denied = await client.callTool({
        name: 'esc_repair',
        arguments: { auto: true },
      });
      expect(denied.isError).toBe(true);
      const otherRoot = path.join(snapshot, 'other-tenant');
      fs.mkdirSync(otherRoot);
      const otherKey = generateKey('other', undefined, otherRoot);
      expect(
        (
          await fetch(`${base}/api/projects`, {
            headers: { Authorization: `Bearer ${otherKey.key}` },
          })
        ).status,
      ).toBe(401);
      expect(files.every((file) => digest(file.source) === file.hash)).toBe(
        true,
      );
      const evidence = {
        source,
        snapshot,
        copiedSourceFiles: files.length,
        metrics,
        verified: [
          'REST graph access',
          'reader administration denial',
          'reader job mutation denial',
          'MCP lookup',
          'MCP repair denial',
          'cross-workspace credential rejection',
          'original source hashes unchanged',
        ],
        liveOidcProvider: 'not configured',
      };
      fs.mkdirSync(path.join(workspace, 'artifacts'), { recursive: true });
      fs.writeFileSync(
        path.join(workspace, 'artifacts/talenttwin-integration.json'),
        JSON.stringify(evidence, null, 2),
      );
    } finally {
      await client.close();
      await server.close();
      try {
        fs.rmSync(snapshot, { recursive: true, force: true });
      } catch {
        // ignore locked handles on Windows
      }
    }
  }, 240000);
});

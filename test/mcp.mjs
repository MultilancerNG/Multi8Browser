import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { handleMcp } from '../server/mcp.js';

async function listen(server, t, scheme) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  });
  return new URL(scheme + '://127.0.0.1:' + server.address().port + '/mcp');
}

test('Streamable HTTP over verified TLS lists authorized inventory and respects access changes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'multi8-mcp-tls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const keyPath = join(dir, 'key.pem');
  const certPath = join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-sha256',
      '-days',
      '1',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: 'ignore' }
  );
  const cert = readFileSync(certPath, 'utf8');
  const trusted = tls.getCACertificates('default');
  tls.setDefaultCACertificates([...trusted, cert]);
  t.after(() => tls.setDefaultCACertificates(trusted));

  let authenticated = true;
  let granted = true;
  const secret = 'field-must-never-cross-mcp-boundary';
  const authorizedState = () => ({
    profiles: granted
      ? [{ id: 'p1', name: 'Studio', permission: 'use', privateField: secret }]
      : [],
    sessions: granted
      ? [
          {
            id: 's1',
            profileId: 'p1',
            startedAt: '2026-01-01',
            privateField: secret,
          },
        ]
      : [],
    user: { privateField: secret },
  });
  const server = https.createServer(
    { key: readFileSync(keyPath), cert },
    (req, res) => {
      void handleMcp(req, res, {
        state: () =>
          authenticated && req.headers.cookie === 'session=test-fixture'
            ? authorizedState()
            : null,
      });
    }
  );
  const url = await listen(server, t, 'https');
  const headers = { Cookie: 'session=test-fixture' };
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  assert.equal(
    (
      await fetch(url, {
        method: 'POST',
        headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' },
      })
    ).status,
    403
  );
  assert.equal((await fetch(url, { method: 'GET', headers })).status, 405);
  assert.equal(
    (await fetch(url, { method: 'POST', headers, body: 'text' })).status,
    415
  );
  assert.equal(
    (
      await fetch(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: ' '.repeat(40000),
      })
    ).status,
    413
  );
  const client = new Client({
    name: 'Multi8Browser integration test',
    version: '1.0.0',
  });
  t.after(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(url, { requestInit: { headers } })
  );
  assert.deepEqual(
    (await client.listTools()).tools.map((tool) => tool.name).sort(),
    ['list_profiles', 'list_sessions']
  );
  for (const name of ['list_profiles', 'list_sessions']) {
    const resource = await client.callTool({ name, arguments: {} });
    assert.equal(JSON.parse(resource.content[0].text).length, 1);
    assert.equal(JSON.stringify(resource).includes(secret), false);
  }
  granted = false;
  assert.deepEqual(
    JSON.parse(
      (await client.callTool({ name: 'list_profiles' })).content[0].text
    ),
    []
  );
  authenticated = false;
  await assert.rejects(client.listTools(), (error) => error.code === 401);
});

test('unencrypted MCP is denied without explicit loopback demo mode', async (t) => {
  const url = await listen(
    http.createServer((req, res) => {
      void handleMcp(req, res, {
        state: () => ({ profiles: [], sessions: [] }),
      });
    }),
    t,
    'http'
  );
  assert.equal((await fetch(url, { method: 'POST' })).status, 403);
});

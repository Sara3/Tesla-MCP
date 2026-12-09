// Security regression tests against the built HTTP server (no Tesla calls are made).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const TWILIO_TOKEN = 'test-twilio-token';
let proc;

before(async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tesla-mcp-http-'));
  proc = spawn(process.execPath, [join(root, 'build/httpServer.js')], {
    cwd,
    env: {
      PATH: process.env.PATH, PORT: String(PORT), HOST: '127.0.0.1', BASE_URL: BASE,
      TESLA_CLIENT_ID: 'test-client', TESLA_CLIENT_SECRET: 'test-secret',
      TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: TWILIO_TOKEN, TWILIO_PHONE_NUMBER: '+15550000000',
      ENABLE_SMS_TOOLS: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});

after(() => proc?.kill());

async function registerClient(redirect = 'https://client.example/callback') {
  const r = await fetch(`${BASE}/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [redirect], client_name: 'Test <b>Client</b>' }),
  });
  return { status: r.status, body: await r.json() };
}

function authorizeUrl(clientId, { challenge = true } = {}) {
  const u = new URL(`${BASE}/oauth/authorize`);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', 'https://client.example/callback');
  u.searchParams.set('state', 'xyz');
  if (challenge) {
    u.searchParams.set('code_challenge', createHash('sha256').update(randomBytes(32)).digest('base64url'));
    u.searchParams.set('code_challenge_method', 'S256');
  }
  return u;
}

test('callback error parameter is HTML-escaped (no reflected XSS)', async () => {
  const r = await fetch(`${BASE}/auth/callback?error=${encodeURIComponent('<script>alert(1)</script>')}`);
  const html = await r.text();
  assert.equal(r.status, 400);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('client registration rejects non-https redirect URIs', async () => {
  assert.equal((await registerClient('javascript:alert(1)')).status, 400);
  assert.equal((await registerClient('http://evil.example/cb')).status, 400);
  assert.equal((await registerClient('http://localhost:9999/cb')).status, 201);
});

test('authorize requires PKCE S256', async () => {
  const { body } = await registerClient();
  const r = await fetch(authorizeUrl(body.client_id, { challenge: false }), { redirect: 'manual' });
  assert.equal(r.status, 400);
});

test('authorize shows a consent screen, sets a binding cookie, and escapes the client name', async () => {
  const { body } = await registerClient();
  const r = await fetch(authorizeUrl(body.client_id), { redirect: 'manual' });
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Allow access to your Tesla\?/);
  assert.ok(html.includes('client.example'));
  assert.ok(!html.includes('<b>Client</b>'));
  assert.match(r.headers.get('set-cookie') || '', /tmcp_consent=.+HttpOnly/i);
});

test('login link from a consent screen is refused in a browser without the consent cookie', async () => {
  const { body } = await registerClient();
  const r = await fetch(authorizeUrl(body.client_id), { redirect: 'manual' });
  const html = await r.text();
  const loginUrl = html.match(/href="([^"]*\/auth\/login\?session=[^"]+)"/)[1].replace(/&amp;/g, '&');
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];

  // Victim's browser (no cookie): refused.
  const victim = await fetch(loginUrl, { redirect: 'manual' });
  assert.equal(victim.status, 403);

  // Same browser that saw consent: proceeds to Tesla sign-in.
  const owner = await fetch(loginUrl, { redirect: 'manual', headers: { cookie } });
  assert.equal(owner.status, 302);
  const loc = new URL(owner.headers.get('location'));
  assert.equal(loc.host, 'auth.tesla.com');
  assert.ok(!loc.searchParams.get('scope').includes('vehicle_charging_cmds'));
});

test('/auth/session no longer hands out a reusable SSE session URL', async () => {
  const r = await fetch(`${BASE}/auth/session`, { method: 'POST' });
  const body = await r.json();
  assert.equal(body.sseUrl, undefined);
});

test('Twilio webhook rejects unsigned requests and accepts correctly signed ones', async () => {
  const params = { From: '+15551112222', To: '+15550000000', Body: 'hello' };
  const form = new URLSearchParams(params).toString();
  const unsigned = await fetch(`${BASE}/webhooks/twilio/sms`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form,
  });
  assert.equal(unsigned.status, 403);

  const url = `${BASE}/webhooks/twilio/sms`;
  const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], url);
  const sig = createHmac('sha1', TWILIO_TOKEN).update(data).digest('base64');
  const signed = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': sig }, body: form,
  });
  assert.equal(signed.status, 200);
});

test('/mcp requires a bearer token', async () => {
  const r = await fetch(`${BASE}/mcp`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate') || '', /resource_metadata/);
  const del = await fetch(`${BASE}/mcp`, { method: 'DELETE', headers: { 'mcp-session-id': 'whatever' } });
  assert.equal(del.status, 401);
});

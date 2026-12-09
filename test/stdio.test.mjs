// End-to-end MCP handshake against the built stdio server, with no Tesla credentials.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXPECTED = [
  'list_vehicles', 'wake_up', 'refresh_vehicles', 'debug_vehicles', 'get_vehicle_location',
  'get_battery_status', 'get_climate_status', 'get_vehicle_status', 'nearby_charging',
];

async function connect() {
  // Empty cwd so no developer .env is picked up; credentials deliberately absent.
  const cwd = mkdtempSync(join(tmpdir(), 'tesla-mcp-test-'));
  const env = { PATH: process.env.PATH, HOME: cwd };
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, 'build/index.js')], cwd, env, stderr: 'pipe' });
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(transport);
  return client;
}

test('lists every tool even without credentials', async () => {
  const client = await connect();
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), [...EXPECTED].sort());
  } finally {
    await client.close();
  }
});

test('every tool has a title and complete annotations', async () => {
  const client = await connect();
  try {
    const { tools } = await client.listTools();
    for (const t of tools) {
      assert.ok(t.title, `${t.name} missing title`);
      const a = t.annotations;
      assert.ok(a, `${t.name} missing annotations`);
      for (const k of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) {
        assert.equal(typeof a[k], 'boolean', `${t.name}.${k}`);
      }
      assert.ok(t.description && t.description.length > 20, `${t.name} description too short`);
    }
    const byName = Object.fromEntries(tools.map(t => [t.name, t]));
    assert.equal(byName.get_vehicle_location.annotations.readOnlyHint, true);
    assert.equal(byName.wake_up.annotations.readOnlyHint, false);
    assert.equal(byName.wake_up.annotations.destructiveHint, false);
  } finally {
    await client.close();
  }
});

test('a tool call without credentials returns an isError result, not a protocol error', async () => {
  const client = await connect();
  try {
    const r = await client.callTool({ name: 'get_battery_status', arguments: { vehicle_id: '123' } });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /^Error:/);
    const unknown = await client.callTool({ name: 'no_such_tool', arguments: {} });
    assert.equal(unknown.isError, true);
  } finally {
    await client.close();
  }
});

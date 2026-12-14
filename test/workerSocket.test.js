import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workerServer, connectWorker } from '../lib/workerSocket.js';

test('only valid, single-owner launches reach the worker; RPC streams drain before replacement', { timeout: 5000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'worker-test-'));
  const path = join(dir, 'worker.sock');
  const options = { modelId: 'claude-sonnet-4-6', sessionFile: '/home/agent/sessions/test.jsonl' };
  const starts = [];
  const server = workerServer(request => {
    starts.push(request);
    const child = spawn(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)']);
    const closed = once(child, 'close');
    child.terminate = () => { child.stdin.end(); return closed; };
    return child;
  });
  t.after(async () => {
    server.emit('shutdown');
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  server.listen(path);
  await once(server, 'listening');
  for (const extra of [{ chatId: '2' }, { image: 'other' }, { modelId: '--help' },
    { sessionFile: '/home/agent/sessions/../other' }, { sessionFile: 'x'.repeat(5000) }]) {
    const client = createConnection(path);
    client.resume();
    client.end(JSON.stringify({ ...options, ...extra }) + '\n');
    await once(client, 'close');
  }
  assert.deepEqual(starts, []);
  for (let i = 0; i < 2; i++) {
    const client = connectWorker(path, options);
    client.stdin.write('request\n');
    const [response] = await once(client.stdout, 'data');
    assert.equal(response.toString(), 'request\n');
    const other = createConnection(path);
    other.resume();
    await once(other, 'close');
    await client.terminate();
  }
  assert.deepEqual(starts, [options, options]);
});

'use strict';
// Runs a copy of the server (so its data directory is disposable) with a fake CLI.
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');

const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
async function until(fn, what) {
  for (const end = Date.now() + 10000; Date.now() < end;) { try { const v = await fn(); if (v) return v; } catch {} await new Promise(r => setTimeout(r, 50)); }
  throw new Error(`timed out waiting for ${what}`);
}

test('a finished run can be rated, the rating survives a restart, and it can be cleared', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feedback-test-'));
  let srv; t.after(() => { if (srv) srv.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
  for (const d of ['website', 'scripts/lib', 'x']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'website/server.js'), path.join(dir, 'website/server.js'));
  fs.copyFileSync(path.join(ROOT, 'scripts/lib/agent-parser.js'), path.join(dir, 'scripts/lib/agent-parser.js'));
  fs.writeFileSync(path.join(dir, 'x/a.md'), '# A\n\nTest agent');
  const gate = path.join(dir, 'go'), cli = path.join(dir, 'claude');
  fs.writeFileSync(cli, `#!/bin/sh\nwhile [ ! -f '${gate}' ]; do sleep 0.05; done\necho '{"type":"result","result":"hi","total_cost_usd":0}'\n`, { mode: 0o755 });
  const port = await freePort(), url = `http://127.0.0.1:${port}/api`;
  const start = async () => { srv = spawn(process.execPath, [path.join(dir, 'website/server.js')], { env: { PATH: process.env.PATH, PORT: port, CLAUDE_BIN: cli }, stdio: 'ignore' }); await until(async () => (await fetch(url + '/health')).ok, 'server'); };
  const post = (p, b) => fetch(url + p, { method: 'POST', body: JSON.stringify(b) });
  const get = async id => (await fetch(`${url}/runs/${id}`)).json();

  await start();
  const { id } = await (await post('/runs', { agent: 'a', task: 't' })).json();
  assert.equal((await post(`/runs/${id}/feedback`, { rating: 'up' })).status, 409);
  fs.writeFileSync(gate, '');
  await until(async () => (await get(id)).status === 'done', 'run');
  assert.equal((await post(`/runs/${id}/feedback`, { rating: 'great' })).status, 400);
  assert.equal((await post('/runs/nope/feedback', { rating: 'up' })).status, 404);
  assert.equal((await post(`/runs/${id}/feedback`, { rating: 'down', note: ' inventou um número ' })).status, 200);
  await until(() => fs.readFileSync(path.join(dir, 'website/data/runs.json'), 'utf8').includes('inventou'), 'save');
  const gone = new Promise(r => srv.once('exit', r)); srv.kill('SIGKILL'); await gone; await start();
  const { feedback } = await get(id);
  assert.equal(feedback.rating, 'down'); assert.equal(feedback.note, 'inventou um número');
  await post(`/runs/${id}/feedback`, { rating: null });
  assert.equal((await get(id)).feedback, undefined);
});

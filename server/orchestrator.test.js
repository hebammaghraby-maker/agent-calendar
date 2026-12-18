import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.AGENT_CAL_DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agentcal-')), 'db.json');
const store = await import('./store.js');
const orch = await import('./orchestrator.js');
const { buildArgs } = await import('./executors.js');

test('buildArgs substitutes placeholders per-argument without shell splitting', () => {
  const args = buildArgs(['exec', '{prompt}', '--sys={system}'], { prompt: 'a "quoted" $(rm -rf) prompt', system: 'github' });
  assert.deepEqual(args, ['exec', 'a "quoted" $(rm -rf) prompt', '--sys=github']);
});

test('runDay executes local commands per system lane and records status/logs', async () => {
  const db = store.load();
  db.settings.dryRun = false;
  db.skills = [
    { id: 'ok', name: 'ok', system: 'desktop', command: 'echo hello-$AGENT_CAL_SYSTEM', prompt: '' },
    { id: 'bad', name: 'bad', system: 'github', command: 'echo boom >&2; exit 3', prompt: '' },
  ];
  db.tasks = [
    { id: 'a', date: '2030-01-01', skillId: 'ok', executor: 'local', order: 0, status: 'pending', lastRun: null },
    { id: 'b', date: '2030-01-01', skillId: 'bad', executor: 'local', order: 1, status: 'pending', lastRun: null },
  ];
  await orch.runDay('2030-01-01');
  const [a, b] = db.tasks;
  assert.equal(a.status, 'success');
  assert.match(a.lastRun.log, /hello-desktop/);
  assert.equal(b.status, 'failed');
  assert.equal(b.lastRun.exitCode, 3);
  assert.match(b.lastRun.log, /boom/);
});

test('dry run simulates without executing commands', async () => {
  const db = store.get();
  db.settings.dryRun = true;
  db.tasks = [{ id: 'c', date: '2030-01-02', skillId: 'bad', executor: 'codex', order: 0, status: 'pending', lastRun: null }];
  const p = orch.runDay('2030-01-02');
  setTimeout(() => orch.cancelDay('2030-01-02'), 300);
  await p;
  assert.equal(db.tasks[0].status, 'cancelled');
  assert.equal(db.tasks[0].lastRun.simulated, true);
  assert.doesNotMatch(db.tasks[0].lastRun.log, /boom/);
});

test('local executor refuses skills without a command instead of running markdown as shell', async () => {
  const db = store.get();
  db.settings.dryRun = false;
  db.skills.push({ id: 'md', name: 'md', system: 'desktop', command: '', prompt: '# Steps\n1. rm -rf /tmp/x' });
  db.tasks = [{ id: 'd', date: '2030-01-03', skillId: 'md', executor: 'local', order: 0, status: 'pending', lastRun: null }];
  await orch.runDay('2030-01-03');
  assert.equal(db.tasks[0].status, 'failed');
  assert.match(db.tasks[0].lastRun.log, /no shell command/);
});

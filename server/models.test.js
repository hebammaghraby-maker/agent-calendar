import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateExecutors, normalizeExecutors, defaultExecutors, BUILTIN_IDS } from './models.js';

const asList = (obj) => Object.entries(obj).map(([id, m]) => ({ id, ...m }));

test('migration adds starter models once and keeps user edits; removed starters stay removed', () => {
  const s = migrateExecutors({ executors: { codex: { label: 'OpenAI Codex CLI', bin: '/opt/codex', args: ['exec', '{prompt}'] } } });
  assert.equal(s.executors.codex.bin, '/opt/codex');
  assert.equal(s.executors.codex.kind, 'cli');
  assert.ok(s.executors['gemini-api'] && s.executors.muse);
  assert.deepEqual(Object.keys(s.executors).slice(0, BUILTIN_IDS.length), BUILTIN_IDS);
  delete s.executors.muse;
  assert.equal(migrateExecutors(s).executors.muse, undefined);
});

test('a new model gets an id from its name; built-ins cannot be removed or change kind', () => {
  const base = asList(defaultExecutors());
  const out = normalizeExecutors([...base, { label: 'My Agent', kind: 'agent', args: ['--provider', 'openai'], env: [{ name: 'MY_AGENT_API_KEY' }] }]);
  assert.equal(out['my-agent'].kind, 'agent');
  assert.equal(out['my-agent'].env[0].secret, true);
  assert.equal(normalizeExecutors(base.map((m) => (m.id === 'codex' ? { ...m, kind: 'agent' } : m))).codex.kind, 'cli');
  assert.throws(() => normalizeExecutors(base.filter((m) => m.id !== 'local')), /can't be removed: Local shell/);
  assert.throws(() => normalizeExecutors([...base, { label: 'X', kind: 'cli', bin: 'x; rm', args: [] }]), /not in the binary/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoSystem, normalizeSystems } from './systems.js';

test('normalizeSystems derives ids for new rows, cleans keywords, and rejects bad lists', () => {
  const out = normalizeSystems([
    { id: 'github', label: 'GitHub', icon: '🐙', color: '#2D333B', defaultExecutor: 'githubcopilot', keywords: ['gh'] },
    { label: 'Power BI', icon: '', color: 'red', defaultExecutor: 'codex', keywords: ' Report, DAX ,,report ' },
  ]);
  assert.equal(out[0].color, '#2d333b');
  assert.deepEqual(out[1], {
    id: 'power-bi', label: 'Power BI', icon: '🧩', color: out[1].color, defaultExecutor: 'codex', keywords: ['report', 'dax'], env: [],
  });
  assert.match(out[1].color, /^#[0-9a-f]{6}$/);
  assert.throws(() => normalizeSystems([]), /at least one/);
  assert.throws(() => normalizeSystems([{ label: 'A' }, { label: 'a' }]), /two systems/);
  assert.throws(() => normalizeSystems([{ label: '!!!' }]), /letter or digit/);
  assert.throws(() => normalizeSystems([{ label: 'X', defaultExecutor: 'gpt' }]), /Unknown execution model/);
});

test('autoSystem title-cases lowercase names and falls back to a known model', () => {
  const s = autoSystem('jira', [], 'nope');
  assert.equal(s.id, 'jira');
  assert.equal(s.label, 'Jira');
  assert.equal(s.defaultExecutor, 'githubcopilot');
  assert.deepEqual(s.env.map((x) => x.name), ['JIRA_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN']);
  assert.deepEqual(autoSystem('Acme Portal', []).env, []);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { ensureKeys, envStatus, normalizeEnvVars, suggestEnv, writeValues } from './systemEnv.js';

const tmpFile = (text) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agentcal-env-')), '.env');
  fs.writeFileSync(f, text);
  return f;
};

test('suggestEnv uses templates and aliases, else a generic URL + token pair', () => {
  assert.equal(suggestEnv('Power BI').known, true);
  assert.deepEqual(suggestEnv('powerbi').vars.map((x) => x.name), suggestEnv('Power BI').vars.map((x) => x.name));
  const generic = suggestEnv('Acme Portal 2');
  assert.equal(generic.known, false);
  assert.deepEqual(generic.vars.map((x) => [x.name, x.secret]), [['ACME_PORTAL_2_URL', false], ['ACME_PORTAL_2_TOKEN', true]]);
});

test('normalizeEnvVars upper-cases names and rejects reserved, invalid and duplicate names', () => {
  assert.deepEqual(normalizeEnvVars([{ name: 'jira_api_token' }], 'Jira'), [{ name: 'JIRA_API_TOKEN', hint: '', secret: true, required: true }]);
  assert.throws(() => normalizeEnvVars([{ name: 'PATH' }], 'X'), /reserved/);
  assert.throws(() => normalizeEnvVars([{ name: 'NODE_OPTIONS' }], 'X'), /reserved/);
  assert.throws(() => normalizeEnvVars([{ name: '1ABC' }], 'X'), /valid variable name/);
  assert.throws(() => normalizeEnvVars([{ name: 'A' }, { name: 'a' }], 'X'), /twice/);
});

test('ensureKeys adds missing placeholders inside an existing section or a new one', () => {
  const f = tmpFile('# ---- Tableau (tabcmd) ----\nTABLEAU_SITE=prod\n\n# ---- Other ----\nX=1\n');
  assert.deepEqual(ensureKeys(f, 'Tableau', [{ name: 'TABLEAU_SITE' }, { name: 'TABLEAU_PAT_SECRET', hint: 'PAT', required: true }], { hints: true }), ['TABLEAU_PAT_SECRET']);
  assert.deepEqual(ensureKeys(f, 'Jira', [{ name: 'JIRA_URL' }]), ['JIRA_URL']);
  assert.equal(fs.readFileSync(f, 'utf8'), '# ---- Tableau (tabcmd) ----\nTABLEAU_SITE=prod\n# PAT\nTABLEAU_PAT_SECRET=\n\n# ---- Other ----\nX=1\n\n# ---- Jira ----\nJIRA_URL=\n');
  assert.deepEqual(ensureKeys(f, 'Jira', [{ name: 'JIRA_URL' }]), []);
});

test('writeValues replaces in place, appends under the system section, and keeps other keys intact', () => {
  const f = tmpFile('# ---- Jira ----\nJIRA_URL=\nexport JIRA_EMAIL=old@x.com\nOTHER="a b"\n');
  writeValues(f, { JIRA_URL: 'https://x.atlassian.net', JIRA_EMAIL: 'me@x.com', JIRA_API_TOKEN: `t#k "q" 'z'` }, () => 'Jira');
  const text = fs.readFileSync(f, 'utf8');
  assert.deepEqual({ ...parseEnv(text) }, { JIRA_URL: 'https://x.atlassian.net', JIRA_EMAIL: 'me@x.com', OTHER: 'a b', JIRA_API_TOKEN: `t#k "q" 'z'` });
  assert.match(text, /^JIRA_EMAIL=me@x.com\nOTHER="a b"\nJIRA_API_TOKEN=`/m);
  assert.throws(() => writeValues(f, { JIRA_URL: 'a\nB=1' }), /single line/);
  assert.throws(() => writeValues(f, { PATH: '/tmp' }), /reserved/);
  writeValues(f, { JIRA_URL: '' });
  assert.equal(parseEnv(fs.readFileSync(f, 'utf8')).JIRA_URL, '');
});

test('envStatus reports set, environment-only and missing', () => {
  const f = tmpFile('A_FROM_FILE=1\nA_BLANK=\n');
  process.env.A_SHELL_ONLY = 'x';
  try {
    assert.deepEqual(envStatus(['A_FROM_FILE', 'A_BLANK', 'A_SHELL_ONLY', 'A_NONE'], f), { A_FROM_FILE: 'set', A_BLANK: 'missing', A_SHELL_ONLY: 'environment', A_NONE: 'missing' });
  } finally {
    delete process.env.A_SHELL_ONLY;
  }
});

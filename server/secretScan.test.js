import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { sweep, expandEnvRefs } from './secretScan.js';
import { parseSkillMarkdown } from './skillFiles.js';
import { composePrompt } from './executors.js';

const GH = `ghp_${'a1B2'.repeat(9)}`;

function setup(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentcal-secrets-'));
  const skillsDir = path.join(root, 'skills');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(skillsDir, rel)), { recursive: true });
    fs.writeFileSync(path.join(skillsDir, rel), text);
  }
  const opts = { skillsDir, envFile: path.join(root, '.env'), exampleFile: path.join(root, '.env.example'), backupDir: path.join(root, 'backups') };
  fs.writeFileSync(opts.envFile, 'PORT=5174\n');
  return { root, opts, read: (rel) => fs.readFileSync(path.join(skillsDir, rel), 'utf8') };
}

test('moves secrets and identifiers to .env, rewrites each file type and backs up originals', () => {
  const skillMd = [
    '---',
    'name: Nightly load',
    'executor_args:',
    '  coco: [-c, ACME-PROD, --allowed, "Read,SQL"]',
    'run_instructions: Use connection ACME-PROD only.',
    '---',
    'Connect with `ACME-PROD`; questions go to ops.lead@acme-corp.com.',
    '',
  ].join('\n');
  const py = [
    '#!/usr/bin/env python3',
    'import json',
    'PASSWORD = "hunter2-Secret"',
    `URL = f"https://api.github.com?t=${GH}"`,
    'print(json.dumps({"conn": "ACME-PROD"}), "x ACME-PROD y")',
    '',
  ].join('\n');
  const sh = `#!/bin/sh\ncurl -H 'Authorization: token ${GH}' https://api.github.com\n`;
  const { root, opts, read } = setup({ 'nightly-load/SKILL.md': skillMd, 'nightly-load/load.py': py, 'nightly-load/run.sh': sh });
  try {
    const [report] = sweep({ ...opts, mode: 'identifiers' });
    const env = parseEnv(fs.readFileSync(opts.envFile, 'utf8'));
    const byVar = Object.fromEntries(report.moved.map((m) => [m.var, m]));
    assert.equal(env.NIGHTLY_LOAD_CONNECTION, 'ACME-PROD');
    assert.equal(env.NIGHTLY_LOAD_PASSWORD, 'hunter2-Secret');
    assert.equal(env.NIGHTLY_LOAD_GITHUB_TOKEN, GH);
    assert.equal(env.NIGHTLY_LOAD_EMAIL, 'ops.lead@acme-corp.com');
    assert.equal(env.PORT, '5174');
    assert.equal(byVar.NIGHTLY_LOAD_PASSWORD.secret, true);
    assert.match(fs.readFileSync(opts.exampleFile, 'utf8'), /^NIGHTLY_LOAD_PASSWORD=$/m);

    const md = read('nightly-load/SKILL.md');
    assert.doesNotMatch(md, /ACME-PROD|acme-corp/);
    const parsed = parseSkillMarkdown(md);
    assert.deepEqual(parsed.executorArgs.coco, ['-c', '${NIGHTLY_LOAD_CONNECTION}', '--allowed', 'Read,SQL']);
    assert.equal(parsed.runInstructions, 'Use connection ${NIGHTLY_LOAD_CONNECTION} only.');

    const newPy = read('nightly-load/load.py');
    assert.match(newPy, /^import os$/m);
    assert.match(newPy, /PASSWORD = os\.environ\["NIGHTLY_LOAD_PASSWORD"\]/);
    assert.match(newPy, /f"https:\/\/api\.github\.com\?t=\{os\.environ\['NIGHTLY_LOAD_GITHUB_TOKEN'\]\}"/);
    assert.match(newPy, /\("x " \+ os\.environ\["NIGHTLY_LOAD_CONNECTION"\] \+ " y"\)/);
    const out = execFileSync('python3', ['-c', newPy.replace(/^#!.*\n/, '')], { env: { ...process.env, ...env } }).toString();
    assert.equal(out.trim(), '{"conn": "ACME-PROD"} x ACME-PROD y');

    assert.equal(read('nightly-load/run.sh'), `#!/bin/sh\ncurl -H 'Authorization: token '"\${NIGHTLY_LOAD_GITHUB_TOKEN}"'' https://api.github.com\n`);
    assert.equal(fs.readFileSync(path.join(report.backup, 'nightly-load/load.py'), 'utf8'), py);

    assert.deepEqual(sweep({ ...opts, mode: 'identifiers' }), [], 'second sweep is a no-op');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('secrets mode leaves identifiers; placeholders and env references are ignored; existing .env values are reused', () => {
  const md = [
    '---',
    'name: Placeholders',
    '---',
    '```sh',
    'export SNOWFLAKE_PASSWORD=$PW',
    'api_key: your-api-key',
    'token = "already-in-env-123"',
    '```',
    'connection: ACME-PROD',
    '',
  ].join('\n');
  const { root, opts, read } = setup({ 'placeholders/SKILL.md': md });
  fs.appendFileSync(opts.envFile, 'SHARED_TOKEN=already-in-env-123\n');
  try {
    const [report] = sweep({ ...opts, mode: 'secrets' });
    assert.deepEqual(report.moved.map((m) => m.var), ['SHARED_TOKEN']);
    const text = read('placeholders/SKILL.md');
    assert.match(text, /token = "\$\{SHARED_TOKEN\}"/);
    assert.match(text, /\$PW/);
    assert.match(text, /your-api-key/);
    assert.match(text, /connection: ACME-PROD/);
    assert.deepEqual(sweep({ ...opts, mode: 'off' }), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('prompts get identifier values but keep secret references', () => {
  process.env.T_CONN = 'ACME-PROD';
  process.env.T_API_KEY = 'sk-should-not-leak';
  const keys = new Set(['T_CONN', 'T_API_KEY']);
  assert.equal(expandEnvRefs('-c ${T_CONN} ${HOME}', { keys }), '-c ACME-PROD ${HOME}');
  const prompt = composePrompt({ name: 'x', system: 'snowflake', prompt: 'Use ${T_CONN} with ${T_API_KEY}.' }, { date: '2026-01-01' }, { keys });
  assert.match(prompt, /Use ACME-PROD with \$\{T_API_KEY\}\./);
  assert.doesNotMatch(prompt, /sk-should-not-leak/);
  assert.match(prompt, /\$\{T_API_KEY\} are secrets/);
});

test('private skills under local/ move secrets to .env without listing them in .env.example', () => {
  const { root, opts, read } = setup({ 'local/rates/SKILL.md': '---\nname: Rates\nexecutor_args:\n  coco: [-c, ACME-PROD]\n---\nRefresh\n' });
  try {
    sweep({ ...opts, mode: 'identifiers' });
    assert.equal(parseEnv(fs.readFileSync(opts.envFile, 'utf8')).RATES_CONNECTION, 'ACME-PROD');
    assert.match(read('local/rates/SKILL.md'), /\$\{RATES_CONNECTION\}/);
    assert.equal(fs.existsSync(opts.exampleFile), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

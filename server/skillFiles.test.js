import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSkillMarkdown, scan, writeSkillFile } from './skillFiles.js';

test('parses frontmatter, metadata block, and uses the body as the prompt', () => {
  const s = parseSkillMarkdown('---\nname: DQ\ndescription: checks\nmetadata:\n  system: snowflake\n  executor: codex\n---\n\nDo the checks.\n');
  assert.deepEqual(s, { name: 'DQ', description: 'checks', system: 'snowflake', defaultExecutor: 'codex', command: '', prompt: 'Do the checks.' });
});

test('infers name from heading and system from keywords when frontmatter is missing', () => {
  const s = parseSkillMarkdown('# Refresh extracts\nRefresh the Tableau workbook extracts.');
  assert.equal(s.name, 'Refresh extracts');
  assert.equal(s.system, 'tableau');
});

test('unknown systems come back as a new id plus label; known ones match by name, case-insensitively', () => {
  const s = parseSkillMarkdown('---\nname: x\nsystem: Jira Cloud\n---\nTriage tickets.');
  assert.equal(s.system, 'jira-cloud');
  assert.equal(s.systemLabel, 'Jira Cloud');
  assert.equal(s.defaultExecutor, 'githubcopilot');
  const known = parseSkillMarkdown('---\nname: x\nsystem: SnowFlake\n---\nRun it.');
  assert.equal(known.system, 'snowflake');
  assert.equal(known.systemLabel, undefined);
  assert.equal(known.defaultExecutor, 'coco');
  assert.throws(() => parseSkillMarkdown('---\nname: x\nsystem: [a]\n---\n'), /system must be a name/);
});

test('infers custom systems from their keywords and uses their default model', () => {
  const systems = [
    { id: 'desktop', label: 'Desktop', defaultExecutor: 'codex', keywords: ['file'] },
    { id: 'jira', label: 'Jira', defaultExecutor: 'localai', keywords: ['ticket', 'sprint board'] },
  ];
  const s = parseSkillMarkdown('# Groom\nClose stale tickets on the sprint board and tidy one file.', '', systems);
  assert.equal(s.system, 'jira');
  assert.equal(s.defaultExecutor, 'localai');
  assert.equal(parseSkillMarkdown('# Nothing relevant', '', systems).system, 'desktop');
});

test('scan finds nested SKILL.md and loose md files, skips README, reports bad files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  fs.mkdirSync(path.join(dir, 'team', 'triage'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'team', 'triage', 'SKILL.md'), '---\nname: Triage\nsystem: github\n---\nTriage PRs');
  fs.writeFileSync(path.join(dir, 'cleanup.md'), '# Cleanup\nClean the Downloads folder');
  fs.writeFileSync(path.join(dir, 'README.md'), '# Not a skill');
  fs.writeFileSync(path.join(dir, 'broken.md'), '---\nname: [unclosed\n---\n');
  const { skills, errors } = scan(dir);
  assert.deepEqual(skills.map((s) => s.id).sort(), ['md-cleanup', 'md-team-triage']);
  assert.equal(errors.length, 1);
  assert.match(errors[0].file, /broken\.md$/);
});

test('skills under local/ keep the same id as at the top level; clashes are reported', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  const add = (rel) => {
    fs.mkdirSync(path.join(dir, rel), { recursive: true });
    fs.writeFileSync(path.join(dir, rel, 'SKILL.md'), '---\nname: Rates\n---\nRefresh');
  };
  add('local/rates');
  assert.deepEqual(scan(dir).skills.map((s) => s.id), ['md-rates']);
  add('rates');
  const { skills, errors } = scan(dir);
  assert.equal(skills.length, 1);
  assert.match(errors[0].error, /Same skill id/);
});

test('writeSkillFile saves to <slug>/SKILL.md and refuses to overwrite without the flag', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  const content = '---\nname: Cost Report\n---\nSummarise credits';
  const file = writeSkillFile({ filename: 'whatever.md', content }, dir);
  assert.equal(file, path.join(dir, 'cost-report', 'SKILL.md'));
  assert.throws(() => writeSkillFile({ filename: 'x.md', content }, dir), (e) => e.status === 409);
  assert.doesNotThrow(() => writeSkillFile({ filename: 'x.md', content, overwrite: true }, dir));
});

test('executor_args and run_instructions are parsed, validated and appended for that executor only', async () => {
  const { execute } = await import('./executors.js');
  const { defaultExecutors } = await import('./models.js');
  const s = parseSkillMarkdown('---\nname: x\ncommand: echo "arg=$0"\nexecutor_args:\n  local: [hello]\nrun_instructions: Auto-apply.\n---\n');
  assert.deepEqual(s.executorArgs, { local: ['hello'] });
  assert.equal(s.runInstructions, 'Auto-apply.');
  assert.throws(() => parseSkillMarkdown('---\nname: x\nexecutor_args:\n  jira: [a]\n---\n'), /unknown executor/);

  let log = '';
  const settings = { dryRun: false, executors: defaultExecutors(), timeoutSec: 10 };
  const run = execute({ skill: { ...s, system: 'desktop' }, task: { executor: 'local', date: 'd' }, settings, onLog: (c) => (log += c) });
  assert.equal((await run.promise).exitCode, 0);
  assert.match(log, /arg=hello/);
});

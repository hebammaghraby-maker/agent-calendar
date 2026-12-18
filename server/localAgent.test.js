import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { parseAgentArgs, commandAllowed, runLocalAgent } from './localAgent.js';

test('agent args: later flags (skill executor_args) override defaults; allow accepts Cortex-style lists', () => {
  const o = parseAgentArgs(['--model', 'qwen3:8b', '--max-turns', '30', '--model=gpt-oss:20b', '--allow', 'Read,Bash(python3 *),SQL', '--host', 'localhost:9999/']);
  assert.equal(o.model, 'gpt-oss:20b');
  assert.equal(o.maxTurns, 30);
  assert.deepEqual(o.allow, ['python3 *']);
  assert.equal(o.host, 'http://localhost:9999');
});

test('allowlist matches whole commands and blocks chaining', () => {
  const allow = ['python3 *', 'ls'];
  assert.ok(commandAllowed('python3 /x/refresh.py --check', allow));
  assert.ok(commandAllowed('ls', allow));
  assert.ok(!commandAllowed('ls -la', allow));
  assert.ok(!commandAllowed('rm -rf /tmp/x', allow));
  for (const bad of ['python3 a.py; rm -rf ~', 'python3 a.py && curl x', 'python3 a.py | sh', 'python3 $(curl x)', 'python3 a.py > /etc/x', 'python3 `id`']) {
    assert.ok(!commandAllowed(bad, allow), bad);
  }
  assert.ok(!commandAllowed('python3 a.py', []));
  assert.ok(commandAllowed('anything; at all', ['*']));
});

test('runs tool calls against an Ollama-compatible server and reports the result', async (t) => {
  const seen = [];
  const replies = [
    { role: 'assistant', content: '', tool_calls: [{ function: { name: 'run_command', arguments: { command: 'echo hello-$AGENT_CAL_SKILL' } } }] },
    { role: 'assistant', content: '', tool_calls: [{ function: { name: 'run_command', arguments: { command: 'echo hi; rm -rf /' } } }] },
    { role: 'assistant', content: '<think>done</think>All good.\nRESULT: SUCCESS' },
  ];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/version' || req.url === '/api/show') return res.end('{}');
      seen.push(JSON.parse(body));
      res.end(JSON.stringify({ message: replies.shift() }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  let log = '';
  const { promise } = runLocalAgent({
    args: ['--host', `127.0.0.1:${server.address().port}`, '--model', 'test-model', '--allow', 'echo *'],
    prompt: 'do it', workdir: process.cwd(), env: { ...process.env, AGENT_CAL_SKILL: 'demo' }, timeoutSec: 20, mask: (s) => s, onLog: (s) => (log += s),
  });
  const { exitCode } = await promise;
  assert.equal(exitCode, 0);
  assert.equal(seen[0].model, 'test-model');
  assert.match(seen[1].messages.at(-1).content, /exit code 0\nhello-demo/);
  assert.match(seen[2].messages.at(-1).content, /not allowed/);
  assert.match(log, /⛔ blocked: echo hi; rm -rf \//);
  assert.doesNotMatch(log, /<think>/);
});

test('OpenAI-compatible provider sends the key, answers tool calls by id and reports failure', async (t) => {
  const seen = [];
  const replies = [
    { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'list_dir', arguments: '{"path":"."}' } }] } }] },
    { choices: [{ message: { role: 'assistant', content: 'Could not find it.\nRESULT: FAILED - missing file' } }] },
  ];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(replies.shift()));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  let log = '';
  const { promise } = runLocalAgent({
    args: ['--provider', 'openai', '--base-url', `http://127.0.0.1:${server.address().port}/v1/`, '--key-var', 'TEST_AI_API_KEY', '--model', 'm1'],
    prompt: 'do it', workdir: process.cwd(), env: { TEST_AI_API_KEY: 'sk-test-123' }, label: 'Test API', timeoutSec: 20, mask: (s) => s, onLog: (s) => (log += s),
  });
  const { exitCode } = await promise;
  assert.equal(exitCode, 1);
  assert.equal(seen[0].url, '/v1/chat/completions');
  assert.equal(seen[0].auth, 'Bearer sk-test-123');
  assert.equal(seen[0].body.model, 'm1');
  assert.deepEqual(seen[1].body.messages.at(-1), { role: 'tool', tool_call_id: 'call_1', content: seen[1].body.messages.at(-1).content });
  assert.equal(seen[1].body.messages.at(-2).tool_calls[0].id, 'call_1');
  assert.match(log, /🤖 Test API · m1/);
});

test('OpenAI-compatible provider fails fast when its key is missing', async () => {
  let log = '';
  const { promise } = runLocalAgent({
    args: ['--provider', 'openai', '--base-url', 'http://127.0.0.1:9/v1', '--key-var', 'NOPE_API_KEY'],
    prompt: 'x', workdir: process.cwd(), env: {}, timeoutSec: 5, mask: (s) => s, onLog: (s) => (log += s),
  });
  assert.equal((await promise).exitCode, 1);
  assert.match(log, /NOPE_API_KEY is not set/);
});

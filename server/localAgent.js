import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Built-in tool-calling agent loop, against a local Ollama server (default) or any OpenAI-compatible
// /chat/completions API (--provider openai: OpenAI, Gemini, Anthropic, Meta, OpenRouter, LM Studio…).
// Shell commands are only run when they match an --allow pattern, so the model can't wander outside
// what the skill needs.

const OUTPUT_LIMIT = 8000;
const SHELL_CONTROL = /[;&|<>`\n\r]|\$\(/;

export function parseAgentArgs(args) {
  const opts = { provider: 'ollama', model: 'qwen3:8b', allow: [], maxTurns: 30, ctx: 32768, host: process.env.OLLAMA_HOST || 'http://127.0.0.1:11434', baseUrl: '', keyVar: '', unknown: [] };
  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = args[i].split(/=(.*)/s, 2);
    const val = () => inline ?? args[++i] ?? '';
    if (flag === '--model' || flag === '-m') opts.model = val();
    else if (flag === '--allow' || flag === '--allowed') opts.allow.push(...splitAllow(val()));
    else if (flag === '--max-turns') opts.maxTurns = Number(val()) || opts.maxTurns;
    else if (flag === '--ctx') opts.ctx = Number(val()) || opts.ctx;
    else if (flag === '--host') opts.host = val();
    else if (flag === '--provider') opts.provider = val().toLowerCase();
    else if (flag === '--base-url') opts.baseUrl = val();
    else if (flag === '--key-var') opts.keyVar = val();
    else opts.unknown.push(args[i]);
  }
  if (!/^https?:\/\//.test(opts.host)) opts.host = `http://${opts.host}`;
  opts.host = opts.host.replace(/\/+$/, '');
  opts.baseUrl = opts.baseUrl.replace(/\/+$/, '');
  if (!['ollama', 'openai'].includes(opts.provider)) {
    opts.unknown.push(`--provider ${opts.provider}`);
    opts.provider = 'ollama';
  }
  return opts;
}

// Accepts `python3 *`, `Bash(python3 *)` and comma lists like Cortex/Copilot allowlists
function splitAllow(v) {
  return (v.match(/(?:[^,(]|\([^)]*\))+/g) ?? [])
    .map((p) => p.trim().replace(/^Bash\((.*)\)$/s, '$1').trim())
    .filter((p) => p && !/^(Read|Write|Edit|SQL)$/i.test(p));
}

export function commandAllowed(command, allow) {
  const cmd = command.trim();
  if (allow.includes('*')) return true;
  if (SHELL_CONTROL.test(cmd)) return false;
  return allow.some((p) => new RegExp(`^${p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's').test(cmd));
}

const TOOLS = [
  { type: 'function', function: { name: 'run_command', description: 'Run a shell command and return its exit code and output.',
    parameters: { type: 'object', properties: { command: { type: 'string', description: 'The full shell command' } }, required: ['command'] } } },
  { type: 'function', function: { name: 'read_file', description: 'Read a UTF-8 text file.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'list_dir', description: 'List the entries of a directory.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
];

const clip = (s, n = OUTPUT_LIMIT) => (s.length > n ? `…[${s.length - n} chars truncated]…\n${s.slice(-n)}` : s);
const stripThink = (s = '') => s.replace(/<think>[\s\S]*?<\/think>/g, '').trim();

async function http(url, body, signal, timeoutMs, headers = {}) {
  const sig = timeoutMs ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : signal;
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: sig } : { headers, signal: sig });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`${res.status} ${text.slice(0, 300)}`), { status: res.status });
  return JSON.parse(text);
}

async function ensureServer(host, signal, onLog) {
  const up = () => http(`${host}/api/version`, null, signal, 2000).then(() => true, () => false);
  if (await up()) return;
  if (!/\/\/(127\.0\.0\.1|localhost)(:|$)/.test(host)) throw new Error(`Ollama is not reachable at ${host}`);
  onLog('… Ollama is not running, starting `ollama serve`\n');
  spawn('ollama', ['serve'], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (signal.aborted) throw new Error('cancelled');
    if (await up()) return;
  }
  throw new Error('Ollama did not start within 20s. Start the Ollama app and try again.');
}

const parseArgs = (a) => {
  if (typeof a !== 'string') return a ?? {};
  try { return JSON.parse(a); } catch { return {}; }
};

/** Each backend turns the chat history into the next assistant message and knows how to reply to a tool call. */
function ollamaBackend(opts) {
  return {
    describe: `${opts.model} via ${opts.host}`,
    async prepare(signal, onLog) {
      await ensureServer(opts.host, signal, onLog);
      try {
        await http(`${opts.host}/api/show`, { model: opts.model }, signal, 10000);
      } catch (e) {
        if (e.status === 404) throw new Error(`Model "${opts.model}" is not installed. Run: ollama pull ${opts.model}`);
        throw e;
      }
    },
    async chat(messages, signal) {
      const { message } = await http(`${opts.host}/api/chat`, { model: opts.model, messages, tools: TOOLS, stream: false, keep_alive: '10m', options: { num_ctx: opts.ctx } }, signal);
      return { message, text: message.content, calls: (message.tool_calls ?? []).map((c) => ({ name: c.function?.name, args: parseArgs(c.function?.arguments) })) };
    },
    toolReply: (call, content) => ({ role: 'tool', tool_name: call.name, content }),
  };
}

function openaiBackend(opts, env) {
  const key = opts.keyVar ? env[opts.keyVar] : '';
  const headers = key ? { Authorization: `Bearer ${key}` } : {};
  return {
    describe: `${opts.model} via ${opts.baseUrl.replace(/^https?:\/\//, '')}`,
    async prepare() {
      if (!opts.baseUrl) throw new Error('--base-url is required with --provider openai');
      if (opts.keyVar && !key) throw new Error(`${opts.keyVar} is not set in .env`);
    },
    async chat(messages, signal) {
      let data;
      try {
        data = await http(`${opts.baseUrl}/chat/completions`, { model: opts.model, messages, tools: TOOLS, tool_choice: 'auto' }, signal, 0, headers);
      } catch (e) {
        if (e.status === 401 || e.status === 403) throw new Error(`The API rejected the key in ${opts.keyVar || '(no key)'}: ${e.message}`);
        if (e.status === 404) throw new Error(`Not found: check --base-url and --model "${opts.model}" (${e.message})`);
        throw e;
      }
      const m = data.choices?.[0]?.message;
      if (!m) throw new Error(`Unexpected API response: ${JSON.stringify(data).slice(0, 300)}`);
      const message = { role: 'assistant', content: m.content ?? '', ...(m.tool_calls?.length && { tool_calls: m.tool_calls }) };
      return { message, text: m.content ?? '', calls: (m.tool_calls ?? []).map((c) => ({ id: c.id, name: c.function?.name, args: parseArgs(c.function?.arguments) })) };
    },
    toolReply: (call, content) => ({ role: 'tool', tool_call_id: call.id, content }),
  };
}

export function runLocalAgent({ args, prompt, workdir, env, label = 'Local AI', timeoutSec, mask, onLog }) {
  const opts = parseAgentArgs(args);
  const ctrl = new AbortController();
  let child = null;
  let timedOut = false;
  const deadline = Date.now() + (timeoutSec || 900) * 1000;
  const killChild = () => { try { if (child) process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ } };
  const timer = setTimeout(() => { timedOut = true; onLog(`\n⏱ Timed out after ${timeoutSec}s\n`); ctrl.abort(); killChild(); }, deadline - Date.now());
  const resolvePath = (p) => path.resolve(workdir, String(p ?? '.').replace(/^~(?=$|\/)/, os.homedir()));

  function runCommand(command) {
    return new Promise((resolve) => {
      let out = '';
      child = spawn('/bin/sh', ['-c', command], { cwd: workdir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      const onData = (d) => { const s = d.toString(); out += s; onLog(mask(s)); };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', (e) => { child = null; resolve(`failed to start: ${e.message}`); });
      child.on('close', (code, signal) => { child = null; resolve(`exit code ${code ?? signal}\n${clip(mask(out))}`); });
    });
  }

  async function callTool(name, a = {}) {
    if (name === 'run_command') {
      const command = String(a.command ?? '').trim();
      if (!command) return 'error: command is empty';
      if (!commandAllowed(command, opts.allow)) {
        onLog(`⛔ blocked: ${mask(command)}\n`);
        return opts.allow.length
          ? `error: command not allowed. Allowed patterns: ${opts.allow.join(' | ')} (no ; && | > < or $( ) chaining)`
          : 'error: this skill does not allow shell commands';
      }
      onLog(`$ ${mask(command)}\n`);
      return runCommand(command);
    }
    if (name === 'read_file') {
      const p = resolvePath(a.path);
      onLog(`📄 read ${p}\n`);
      const st = fs.statSync(p, { throwIfNoEntry: false });
      if (!st?.isFile()) return `error: not a file: ${p}`;
      if (st.size > 512 * 1024) return `error: file too large (${st.size} bytes)`;
      return clip(mask(fs.readFileSync(p, 'utf8')), 20000);
    }
    if (name === 'list_dir') {
      const p = resolvePath(a.path);
      onLog(`📁 list ${p}\n`);
      if (!fs.statSync(p, { throwIfNoEntry: false })?.isDirectory()) return `error: not a directory: ${p}`;
      return fs.readdirSync(p, { withFileTypes: true }).slice(0, 500).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join('\n');
    }
    return `error: unknown tool ${name}`;
  }

  const system = [
    'You are an autonomous agent running one scheduled skill on the user\'s computer. Nobody is watching: never ask questions.',
    'Use the tools to do the work. Call run_command once per command; do not chain commands with ; && | or redirect output.',
    opts.allow.length ? `Shell commands must match one of these patterns: ${opts.allow.join(' | ')}. Anything else is blocked.` : 'Shell commands are not allowed for this skill; use read_file and list_dir only.',
    `The working directory is ${workdir}.`,
    'When finished, reply with a short summary and a last line of exactly "RESULT: SUCCESS" or "RESULT: FAILED - <reason>".',
  ].join('\n');

  const promise = (async () => {
    try {
      const backend = opts.provider === 'openai' ? openaiBackend(opts, env) : ollamaBackend(opts);
      if (opts.unknown.length) onLog(`⚠ ignoring unknown agent args: ${opts.unknown.join(' ')}\n`);
      onLog(`${opts.provider === 'openai' ? '🤖' : '🦙'} ${label} · ${backend.describe} · allow: ${opts.allow.join(' | ') || '(no shell)'}\n`);
      await backend.prepare(ctrl.signal, onLog);
      const messages = [{ role: 'system', content: system }, { role: 'user', content: prompt }];
      for (let turn = 1; turn <= opts.maxTurns; turn++) {
        const { message, text: raw, calls } = await backend.chat(messages, ctrl.signal);
        messages.push(message);
        const text = stripThink(raw);
        if (text) onLog(`${mask(text)}\n`);
        if (!calls.length) {
          const failed = /RESULT:\s*FAIL/i.test(text);
          onLog(failed ? '✖ agent reported failure\n' : '✔ agent finished\n');
          return { exitCode: failed ? 1 : 0 };
        }
        for (const c of calls) {
          let result;
          try { result = await callTool(c.name, c.args); } catch (e) { result = `error: ${e.message}`; }
          if (ctrl.signal.aborted) throw new Error('cancelled');
          messages.push(backend.toolReply(c, String(result)));
        }
      }
      onLog(`✖ stopped after ${opts.maxTurns} turns without finishing (raise --max-turns)\n`);
      return { exitCode: 1 };
    } catch (e) {
      if (ctrl.signal.aborted) return { exitCode: timedOut ? 124 : 130 };
      onLog(`✖ ${mask(e.message)}\n`);
      return { exitCode: 1 };
    } finally {
      clearTimeout(timer);
    }
  })();
  return { promise, cancel() { onLog('⏹ cancelled\n'); ctrl.abort(); killChild(); } };
}

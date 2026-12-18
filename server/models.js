import { normalizeEnvVars } from './systemEnv.js';

// Execution models ("executors"). `cli` models spawn a binary with templated args; `agent` models run the
// built-in tool-calling agent (localAgent.js) against Ollama or any OpenAI-compatible chat API.

export const BUILTIN_IDS = ['githubcopilot', 'codex', 'coco', 'localai', 'local'];
export const KINDS = ['cli', 'agent'];
export const PALETTE = ['#4285f4', '#10a37f', '#0866ff', '#d97757', '#be123c', '#7c3aed', '#0369a1', '#4d7c0f'];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

const key = (name, hint, required = true) => ({ name, hint, secret: true, required });
const apiAgent = (baseUrl, keyVar, model) => ['--provider', 'openai', '--base-url', baseUrl, '--key-var', keyVar, '--model', model, '--max-turns', '30'];

export function defaultExecutors() {
  return {
    githubcopilot: { label: 'GitHub Copilot CLI', short: 'Copilot', kind: 'cli', bin: 'gh', args: ['copilot', '--', '-p', '{prompt}', '--allow-all-tools'], color: '#8957e5' },
    codex: { label: 'OpenAI Codex CLI', short: 'Codex', kind: 'cli', bin: 'codex', args: ['exec', '--skip-git-repo-check', '{prompt}'], color: '#10a37f' },
    coco: { label: 'Snowflake Cortex Code (CoCo)', short: 'CoCo', kind: 'cli', bin: 'cortex', args: ['exec', '{prompt}'], color: '#29b5e8' },
    localai: { label: 'Local AI (Ollama)', short: 'Local AI', kind: 'agent', bin: 'ollama', args: ['--model', 'qwen3:8b', '--max-turns', '30', '--ctx', '32768'], color: '#f97316' },
    local: { label: 'Local shell', short: 'Local', kind: 'cli', bin: 'sh', args: ['-c', '{command}'], color: '#6b7280' },
  };
}

/** Starting points offered by "＋ Add model". `id` becomes the model id unless it's taken. */
export const TEMPLATES = [
  { id: 'gemini-cli', label: 'Gemini CLI', short: 'Gemini', kind: 'cli', bin: 'gemini', args: ['-p', '{prompt}', '--yolo'], color: '#4285f4',
    env: [key('GEMINI_API_KEY', 'aistudio.google.com/apikey — or leave blank and sign in with `gemini` once', false)],
    note: 'Install with `npm i -g @google/gemini-cli`. --yolo auto-approves its tool calls; remove it to stay read-only.' },
  { id: 'gemini-api', label: 'Gemini API (built-in agent)', short: 'Gemini API', kind: 'agent', bin: '', color: '#1a73e8',
    args: apiAgent('https://generativelanguage.googleapis.com/v1beta/openai', 'GEMINI_API_KEY', 'gemini-2.5-flash'),
    env: [key('GEMINI_API_KEY', 'aistudio.google.com/apikey')],
    note: "Google's OpenAI-compatible endpoint; runs with the built-in agent's tools and --allow safety." },
  { id: 'openai-api', label: 'OpenAI API (built-in agent)', short: 'OpenAI', kind: 'agent', bin: '', color: '#0f766e',
    args: apiAgent('https://api.openai.com/v1', 'OPENAI_API_KEY', 'gpt-4.1-mini'),
    env: [key('OPENAI_API_KEY', 'platform.openai.com/api-keys')] },
  { id: 'anthropic-api', label: 'Anthropic API (built-in agent)', short: 'Claude API', kind: 'agent', bin: '', color: '#d97757',
    args: apiAgent('https://api.anthropic.com/v1', 'ANTHROPIC_API_KEY', 'claude-sonnet-4-5'),
    env: [key('ANTHROPIC_API_KEY', 'console.anthropic.com/settings/keys')], note: "Anthropic's OpenAI-compatible endpoint." },
  { id: 'claude-code', label: 'Claude Code CLI', short: 'Claude', kind: 'cli', bin: 'claude', args: ['-p', '{prompt}'], color: '#c2410c',
    env: [key('ANTHROPIC_API_KEY', 'Optional if you signed in with `claude`', false)],
    note: 'Add --allowedTools (e.g. "Bash(python3 *)") so it can act without prompting.' },
  { id: 'muse', label: 'Meta Muse (OpenAI-compatible API)', short: 'Muse', kind: 'agent', bin: '', color: '#0866ff',
    args: apiAgent('https://api.llama.com/compat/v1', 'META_API_KEY', 'Llama-4-Maverick-17B-128E-Instruct-FP8'),
    env: [key('META_API_KEY', 'llama.developer.meta.com — check the endpoint and model name for Muse')],
    note: "Points at Meta's OpenAI-compatible Llama API. Meta hasn't published a Muse-specific endpoint we could verify: adjust --base-url and --model to match your access." },
  { id: 'ollama-agent', label: 'Another Ollama model (built-in agent)', short: 'Ollama', kind: 'agent', bin: 'ollama', color: '#ea580c',
    args: ['--model', 'qwen3-coder:30b', '--max-turns', '30', '--ctx', '32768'], env: [] },
  { id: 'custom-api', label: 'Custom OpenAI-compatible API', short: 'Custom API', kind: 'agent', bin: '', color: '#7c3aed',
    args: apiAgent('https://example.com/v1', 'CUSTOM_AI_API_KEY', 'model-name'), env: [key('CUSTOM_AI_API_KEY', 'API key for your provider')],
    note: 'Works with OpenRouter, Groq, Mistral, Together, Azure OpenAI, LM Studio, vLLM… anything that speaks /chat/completions with tools.' },
  { id: 'custom-cli', label: 'Custom CLI agent', short: 'Custom', kind: 'cli', bin: 'my-agent', args: ['{prompt}'], color: '#475569', env: [] },
];

// Template models shipped as defaults for new installs and added once to existing ones
const STARTER = ['gemini-cli', 'gemini-api', 'openai-api', 'muse'];

export function starterModels() {
  return Object.fromEntries(STARTER.map((id) => {
    const { id: _, note, ...t } = TEMPLATES.find((x) => x.id === id);
    return [id, structuredClone(t)];
  }));
}

/** Adds missing built-ins and fields from older versions; starter models are added once (they can be removed). */
export function migrateExecutors(settings) {
  const defs = defaultExecutors();
  const current = settings.executors ?? {};
  const next = {};
  for (const id of BUILTIN_IDS) next[id] = { ...defs[id], ...current[id], kind: defs[id].kind, builtin: true };
  if (!settings.modelsVersion) Object.assign(next, Object.fromEntries(Object.entries(starterModels()).filter(([id]) => !current[id])));
  for (const [id, cfg] of Object.entries(current)) if (!next[id]) next[id] = cfg;
  for (const [id, cfg] of Object.entries(next)) {
    cfg.short ??= cfg.label ?? id;
    cfg.kind ??= 'cli';
    cfg.env ??= [];
    cfg.color ??= '#64748b';
  }
  settings.executors = next;
  settings.modelsVersion = 1;
  return settings;
}

// The registry other modules validate against; kept in sync by store.load() and PUT /api/settings
let ids = [...BUILTIN_IDS];
export const setExecutorIds = (list) => { ids = [...list]; };
export const executorIds = () => ids;
export const isExecutor = (id) => ids.includes(id);

export const modelId = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

/** Validates the full ordered model list from the UI. Built-ins can be edited but not removed. */
export function normalizeExecutors(input, current = {}) {
  if (!Array.isArray(input)) throw fail('executors must be a list');
  const defs = defaultExecutors();
  const out = {};
  const labels = new Set();
  input.forEach((m, i) => {
    const label = String(m?.label ?? '').trim();
    if (!label) throw fail(`Model #${i + 1} needs a name`);
    if (label.length > 60) throw fail(`Model name "${label.slice(0, 20)}…" is too long (max 60)`);
    const id = m.id ? String(m.id) : modelId(label);
    if (!ID_RE.test(id)) throw fail(`"${label}" needs at least one letter or digit in its name`);
    if (out[id] || labels.has(label.toLowerCase())) throw fail(`There are two models called "${label}"`);
    labels.add(label.toLowerCase());
    const builtin = BUILTIN_IDS.includes(id);
    const kind = builtin ? defs[id].kind : m.kind ?? 'cli';
    if (!KINDS.includes(kind)) throw fail(`${label}: type must be cli or agent`);
    const bin = String(m.bin ?? '').trim();
    if (kind === 'cli' && !bin) throw fail(`${label} needs a binary (the command to run)`);
    if (/[\s;&|<>`$]/.test(bin)) throw fail(`${label}: put arguments under Arguments, not in the binary`);
    if (!Array.isArray(m.args) || !m.args.every((a) => typeof a === 'string')) throw fail(`${label}: arguments must be a list of strings`);
    out[id] = {
      label,
      short: String(m.short ?? '').trim().slice(0, 16) || label.slice(0, 16),
      kind,
      bin,
      args: m.args,
      color: /^#[0-9a-f]{6}$/i.test(m.color) ? m.color.toLowerCase() : PALETTE[i % PALETTE.length],
      env: normalizeEnvVars(m.env === undefined ? current[id]?.env : m.env, label),
      ...(builtin && { builtin: true }),
    };
  });
  const removed = BUILTIN_IDS.filter((id) => !out[id]);
  if (removed.length) throw fail(`Built-in models can't be removed: ${removed.map((id) => defs[id].label).join(', ')}`);
  return out;
}

import { isExecutor } from './models.js';
import { builtinEnv, normalizeEnvVars, suggestEnv } from './systemEnv.js';

export const PALETTE = ['#0f766e', '#be123c', '#7c3aed', '#b45309', '#0369a1', '#4d7c0f', '#c026d3', '#475569'];
const FALLBACK_EXECUTOR = 'githubcopilot';
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const systemId = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export function defaultSystems() {
  return [
    { id: 'github', label: 'GitHub', icon: '🐙', color: '#2d333b', defaultExecutor: 'githubcopilot',
      keywords: ['github', 'gh', 'pull request', 'pr', 'issue', 'repo', 'repository', 'actions'] },
    { id: 'tableau', label: 'Tableau', icon: '📊', color: '#e97627', defaultExecutor: 'githubcopilot',
      keywords: ['tableau', 'tabcmd', 'workbook', 'dashboard', 'extract'] },
    { id: 'snowflake', label: 'Snowflake', icon: '❄️', color: '#29b5e8', defaultExecutor: 'coco',
      keywords: ['snowflake', 'cortex', 'warehouse', 'sql', 'snowpark', 'schema'] },
    { id: 'desktop', label: 'Desktop', icon: '🖥️', color: '#6366f1', defaultExecutor: 'codex',
      keywords: ['desktop', 'file', 'folder', 'downloads', 'finder', 'local'] },
  ].map((s) => ({ ...s, env: builtinEnv(s.id) }));
}

const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

/** Matches a free-text system name (as written in SKILL.md) by id or label; null if unknown. */
export function findSystem(value, systems) {
  const v = String(value).trim().toLowerCase();
  return systems.find((s) => s.id === v || s.label.toLowerCase() === v || s.id === systemId(v)) ?? null;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/** Picks the system whose keywords (plus its id and name) appear most often; plurals match too. */
export function inferSystem(text, systems) {
  let best = systems.find((s) => s.id === 'desktop') ?? systems[0];
  let bestCount = 0;
  for (const s of systems) {
    const words = [...new Set([s.id, s.label, ...(s.keywords ?? [])].map((w) => w.trim().toLowerCase()).filter(Boolean))];
    const n = text.match(new RegExp(`\\b(?:${words.map(escapeRe).join('|')})s?\\b`, 'gi'))?.length ?? 0;
    if (n > bestCount) [best, bestCount] = [s, n];
  }
  return best?.id;
}

/** A new system for a name first seen in a SKILL.md; well-known systems get their usual variables. */
export function autoSystem(label, systems, defaultExecutor = FALLBACK_EXECUTOR) {
  const name = String(label).trim();
  const suggested = suggestEnv(name);
  return {
    id: systemId(name),
    label: /[A-Z]/.test(name) ? name : name.replace(/(^|[\s_-])([a-z])/g, (_, p, c) => p + c.toUpperCase()),
    icon: '🧩',
    color: PALETTE[systems.length % PALETTE.length],
    defaultExecutor: isExecutor(defaultExecutor) ? defaultExecutor : FALLBACK_EXECUTOR,
    keywords: [],
    env: suggested.known ? suggested.vars : [],
  };
}

const splitKeywords = (k) => (Array.isArray(k) ? k : String(k ?? '').split(','))
  .map((w) => String(w).trim().toLowerCase()).filter(Boolean);

/** Validates a full, ordered system list from the UI. New rows may omit `id`; it's derived from the name. */
export function normalizeSystems(input) {
  if (!Array.isArray(input) || !input.length) throw fail('Keep at least one system');
  const ids = new Set();
  const labels = new Set();
  return input.map((s, i) => {
    const label = String(s?.label ?? '').trim();
    if (!label) throw fail(`System #${i + 1} needs a name`);
    if (label.length > 40) throw fail(`System name "${label.slice(0, 20)}…" is too long (max 40)`);
    const id = s.id ? String(s.id) : systemId(label);
    if (!ID_RE.test(id)) throw fail(`"${label}" needs at least one letter or digit in its name`);
    if (ids.has(id) || labels.has(label.toLowerCase())) throw fail(`There are two systems called "${label}"`);
    ids.add(id);
    labels.add(label.toLowerCase());
    if (s.defaultExecutor !== undefined && !isExecutor(s.defaultExecutor)) throw fail(`Unknown execution model for ${label}`);
    return {
      id,
      label,
      icon: [...String(s.icon ?? '').trim()].slice(0, 4).join('') || '🧩',
      color: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color.toLowerCase() : PALETTE[i % PALETTE.length],
      defaultExecutor: s.defaultExecutor ?? FALLBACK_EXECUTOR,
      keywords: [...new Set(splitKeywords(s.keywords))].slice(0, 40),
      env: normalizeEnvVars(s.env, label),
    };
  });
}

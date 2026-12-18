import { createContext, useContext } from 'react';

/** Mixes a #rrggbb colour with white; used for desk lamps, monitors and chip accents. */
export function lighten(hex, amount = 0.45) {
  const n = parseInt(String(hex).slice(1), 16);
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return '#cbd5e1';
  const mix = (c) => Math.round(c + (255 - c) * amount).toString(16).padStart(2, '0');
  return `#${mix(n >> 16)}${mix((n >> 8) & 255)}${mix(n & 255)}`;
}

/** Wraps the server's ordered system list in a lookup that never returns undefined. `missing` = required .env variables with no value. */
export function buildSystems(list = [], envStatus = {}) {
  const all = list.map((s) => ({
    ...s,
    accent: s.accent ?? lighten(s.color),
    missing: (s.env ?? []).filter((v) => v.required && (envStatus[v.name] ?? 'missing') === 'missing').map((v) => v.name),
  }));
  const byId = Object.fromEntries(all.map((s) => [s.id, s]));
  const unknown = (id) => ({ id, label: id ?? 'Unknown', icon: '🧩', color: '#64748b', accent: lighten('#64748b'), env: [], missing: [] });
  return { list: all, get: (id) => byId[id] ?? unknown(id) };
}

export const SystemsContext = createContext(buildSystems());
export const useSystems = () => useContext(SystemsContext);

/** Execution models from GET /api/executors, in order; `get` never returns undefined. */
export function buildModels(executors = {}) {
  const list = Object.entries(executors).map(([id, m]) => ({ id, ...m, short: m.short || m.label || id, color: m.color || '#64748b' }));
  const byId = Object.fromEntries(list.map((m) => [m.id, m]));
  return { list, ids: list.map((m) => m.id), get: (id) => byId[id] ?? { id, label: id ?? 'Unknown', short: id ?? '?', color: '#64748b' } };
}

export const ModelsContext = createContext(buildModels());
export const useModels = () => useContext(ModelsContext);

export const STATUS_META = {
  pending: { label: 'Pending', color: '#94a3b8' },
  queued: { label: 'Queued', color: '#f59e0b' },
  running: { label: 'Running', color: '#3b82f6' },
  success: { label: 'Done', color: '#22c55e' },
  failed: { label: 'Failed', color: '#ef4444' },
  cancelled: { label: 'Cancelled', color: '#a855f7' },
};

export const toISO = (d) => d.toLocaleDateString('en-CA');
export const todayISO = () => toISO(new Date());

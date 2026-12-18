import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { seedData } from './seed.js';
import { defaultSystems } from './systems.js';
import { builtinEnv } from './systemEnv.js';
import { migrateExecutors, setExecutorIds } from './models.js';

export const DB_PATH = process.env.AGENT_CAL_DB || path.resolve(process.cwd(), 'data', 'db.json');

export const id = () => crypto.randomUUID().slice(0, 8);

let db;
let writeTimer = null;

export function load() {
  if (fs.existsSync(DB_PATH)) {
    db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    // Back-fill any settings keys added in newer versions
    const defaults = seedData().settings;
    db.settings = { ...defaults, ...db.settings };
    // Runs interrupted by a server restart can never complete
    for (const t of db.tasks) if (t.status === 'running' || t.status === 'queued') t.status = 'cancelled';
  } else {
    db = seedData();
  }
  migrateExecutors(db.settings);
  setExecutorIds(Object.keys(db.settings.executors));
  db.recurrences ??= [];
  db.systems ??= defaultSystems();
  for (const s of db.systems) s.env ??= builtinEnv(s.id);
  flush();
  return db;
}

export function get() {
  return db;
}

function flush() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const tmp = `${DB_PATH}.tmp`;
  // File-backed skills live in skills/**/SKILL.md, so only persist UI-created ones
  fs.writeFileSync(tmp, JSON.stringify({ ...db, skills: db.skills.filter((s) => s.source !== 'file') }, null, 2));
  fs.renameSync(tmp, DB_PATH);
}

export function save() {
  clearTimeout(writeTimer);
  writeTimer = setTimeout(flush, 150);
}

export function saveNow() {
  clearTimeout(writeTimer);
  flush();
}

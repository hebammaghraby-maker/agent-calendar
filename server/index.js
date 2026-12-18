import { ENV_FILE, loadEnv } from './env.js';
import * as sysEnv from './systemEnv.js';
import * as secretScan from './secretScan.js';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import * as store from './store.js';
import * as orch from './orchestrator.js';
import { modelStatus, refreshAvailability } from './executors.js';
import * as skillFiles from './skillFiles.js';
import { execFile } from 'node:child_process';
import { TEMPLATES as MODEL_TEMPLATES, defaultExecutors, isExecutor, normalizeExecutors, setExecutorIds } from './models.js';
import { autoSystem, normalizeSystems } from './systems.js';
import * as recur from './recurrences.js';
import { validateRule, normalizeRule, addDays } from '../shared/recurrence.js';

const PORT = Number(process.env.PORT || 5174);
const HOST = process.env.HOST || '127.0.0.1'; // runs local commands — keep it on loopback
store.load();

let skillFileErrors = [];
let secretReports = [];
const EXAMPLE_FILE = path.join(path.dirname(ENV_FILE), '.env.example');

const modelOwners = (models) => Object.values(models).map((m) => ({ label: `Model: ${m.label}`, env: m.env }));

/** Adds blank placeholders for every system (or model) variable missing from .env and .env.example. */
function syncEnvKeys(systems) {
  for (const s of systems) {
    if (!s.env?.length) continue;
    try {
      const added = sysEnv.ensureKeys(ENV_FILE, s.label, s.env);
      sysEnv.ensureKeys(EXAMPLE_FILE, s.label, s.env, { hints: true });
      const where = s.label.startsWith('Model: ') ? '⚙ Settings → Execution models' : '🧩 Systems';
      if (added.length) console.log(`🔑 ${s.label}: added ${added.join(', ')} to .env; fill them in with ${where} → 🔑 Variables.`);
    } catch (e) {
      console.error(`Couldn't add ${s.label} variables to .env:`, e.message);
    }
  }
}
// Systems and execution models both declare .env variables; models' sections are labelled "Model: <name>"
const envOwners = () => [...db().systems, ...modelOwners(db().settings.executors)];
const declaredVars = () => [...new Set(envOwners().flatMap((s) => (s.env ?? []).map((x) => x.name)))];

function syncFileSkills() {
  try {
    const reports = secretScan.sweep({
      skillsDir: skillFiles.SKILLS_DIR,
      envFile: ENV_FILE,
      exampleFile: EXAMPLE_FILE,
      backupDir: path.join(path.dirname(store.DB_PATH), 'secret-backups'),
    });
    for (const r of reports) {
      if (r.moved.length) console.log(`🔒 skills/${r.skill}: moved ${r.moved.map((m) => m.var).join(', ')} to .env (backup: ${r.backup})`);
      for (const m of r.manual) console.warn(`⚠ skills/${m.file}: couldn't rewrite ${m.var} automatically; replace the value with the .env reference by hand.`);
    }
    secretReports = [...reports, ...secretReports].slice(0, 20);
  } catch (e) {
    console.error('Secret scan failed:', e);
  }
  const d = store.get();
  const { skills, errors } = skillFiles.scan(skillFiles.SKILLS_DIR, d.systems);
  // A SKILL.md naming a system we don't have yet (e.g. `system: jira`) adds it
  const added = [];
  for (const s of skills) {
    if (s.systemLabel && !d.systems.some((x) => x.id === s.system)) {
      const sys = autoSystem(s.systemLabel, d.systems, s.defaultExecutor);
      d.systems.push(sys);
      added.push(sys);
      console.log(`🧩 Added system "${sys.label}" (used by ${s.file}); customise it with 🧩 Systems in the skill library.`);
    }
    delete s.systemLabel;
  }
  if (added.length) {
    store.save();
    syncEnvKeys(added);
  }
  d.skills = [...d.skills.filter((s) => s.source !== 'file'), ...skills];
  skillFileErrors = errors;
  for (const e of errors) console.warn(`⚠ ${e.file}: ${e.error}`);
  if (added.length) orch.emit({ type: 'systems' });
  orch.emit({ type: 'skills' });
}
syncFileSkills();
skillFiles.watch(syncFileSkills);
syncEnvKeys(modelOwners(store.get().settings.executors));

// Keep recurring tasks generated ahead of today (also rolls the window forward past midnight)
const newTaskId = () => `t-${store.id()}`;
function rollRecurrences() {
  if (recur.materializeAhead(store.get(), newTaskId).length) {
    store.save();
    orch.emit({ type: 'tasks' });
  }
}
rollRecurrences();
setInterval(rollRecurrences, 60 * 60 * 1000).unref();

const app = express();
app.use(express.json({ limit: '1mb' }));

const db = () => store.get();
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));

function validateSkill(body, partial = false) {
  if (!partial || body.name !== undefined) if (!body.name?.trim()) return 'Skill name is required';
  if (!partial || body.system !== undefined) {
    if (!db().systems.some((s) => s.id === body.system)) return `Unknown system "${body.system}"; add it with 🧩 Systems in the skill library first`;
  }
  if (body.defaultExecutor !== undefined && !isExecutor(body.defaultExecutor)) return 'Invalid defaultExecutor';
  return null;
}

app.get('/api/state', (_req, res) => {
  const { skills, tasks, settings, recurrences, systems } = db();
  loadEnv();
  const envStatus = sysEnv.envStatus(declaredVars(), ENV_FILE);
  res.json({ skills, tasks, settings, recurrences, runningDates: orch.runningDates(), systems, envStatus, executors: Object.keys(settings.executors), skillFileErrors, secretReports, skillsDir: skillFiles.SKILLS_DIR });
});

// Systems: the full ordered list is replaced at once (Settings → Systems)
app.put('/api/systems', (req, res) => {
  let next;
  try {
    // Clients that don't send `env` keep the variables a system already has
    const input = Array.isArray(req.body?.systems)
      ? req.body.systems.map((s) => (s?.env === undefined && s?.id ? { ...s, env: db().systems.find((x) => x.id === s.id)?.env } : s))
      : req.body?.systems;
    next = normalizeSystems(input);
  } catch (e) {
    return bad(res, e.message, e.status);
  }
  const keep = new Set(next.map((s) => s.id));
  // SKILL.md files without `system:` are re-inferred against the new list, so only explicit references block removal
  const fileSkills = skillFiles.scan(skillFiles.SKILLS_DIR, next).skills;
  const users = [...db().skills.filter((s) => s.source !== 'file'), ...fileSkills].filter((s) => !keep.has(s.system));
  if (users.length) {
    const label = (id) => db().systems.find((s) => s.id === id)?.label ?? id;
    const detail = Object.entries(Object.groupBy(users, (s) => s.system))
      .map(([id, list]) => `${label(id)} is used by ${list.map((s) => s.name).join(', ')}`).join('; ');
    return bad(res, `${detail}. Move or delete those skills first.`, 409);
  }
  db().systems = next;
  store.save();
  syncEnvKeys(next);
  syncFileSkills();
  orch.emit({ type: 'systems' });
  res.json(next);
});

// System variables: suggestions, status and writing values to .env. Values are never returned.
app.get('/api/systems/suggest', (req, res) => {
  const name = String(req.query.name ?? '').trim();
  if (!name) return bad(res, 'name is required');
  res.json(sysEnv.suggestEnv(name));
});

app.post('/api/env/status', (req, res) => {
  const names = Array.isArray(req.body?.names) ? req.body.names.map(String).filter((n) => !sysEnv.checkName(n)) : [];
  loadEnv();
  res.json(sysEnv.envStatus(names, ENV_FILE));
});

app.put('/api/env', (req, res) => {
  const values = req.body?.values;
  if (!values || typeof values !== 'object' || Array.isArray(values)) return bad(res, 'values must be an object of NAME: value');
  const declared = new Set(declaredVars());
  const unknown = Object.keys(values).filter((n) => !declared.has(n));
  if (unknown.length) return bad(res, `Add ${unknown.join(', ')} to a system's or model's variables first`);
  const sectionOf = (n) => envOwners().find((s) => s.env?.some((x) => x.name === n))?.label ?? 'Systems';
  try {
    sysEnv.writeValues(ENV_FILE, values, sectionOf);
  } catch (e) {
    return bad(res, e.message, e.status ?? 500);
  }
  loadEnv();
  console.log(`🔑 Updated ${Object.keys(values).join(', ')} in .env`);
  orch.emit({ type: 'env' });
  res.json(sysEnv.envStatus(declaredVars(), ENV_FILE));
});

app.get('/api/executors', (req, res) => {
  if (req.query.refresh) refreshAvailability();
  loadEnv();
  const { executors } = db().settings;
  res.json(Object.fromEntries(Object.entries(executors).map(([k, v]) => {
    const { available, reason } = modelStatus(v);
    return [k, { ...v, available, reason }];
  })));
});
app.get('/api/executors/templates', (req, res) => res.json(MODEL_TEMPLATES));

// Skills
const SKILL_FIELDS = ['name', 'system', 'description', 'prompt', 'command', 'defaultExecutor'];
app.post('/api/skills', (req, res) => {
  const err = validateSkill(req.body);
  if (err) return bad(res, err);
  const skill = { id: `sk-${store.id()}`, description: '', prompt: '', command: '', defaultExecutor: 'local', ...pick(req.body, SKILL_FIELDS) };
  db().skills.push(skill);
  store.save();
  res.status(201).json(skill);
});
const FILE_MANAGED = 'This skill is managed by its SKILL.md file. Edit or delete the file instead.';

// Import dropped/uploaded markdown as skills/<slug>/SKILL.md; the watcher also picks up files copied in directly
app.post('/api/skills/import', (req, res) => {
  const { filename, content, overwrite } = req.body;
  if (typeof content !== 'string' || !content.trim()) return bad(res, 'content is required');
  try {
    const file = skillFiles.writeSkillFile({ filename, content, overwrite: !!overwrite }, skillFiles.SKILLS_DIR, db().systems);
    syncFileSkills();
    res.status(201).json(db().skills.find((s) => s.path === file));
  } catch (e) {
    bad(res, e.message, e.status || 400);
  }
});
app.post('/api/skills/:id/reveal', (req, res) => {
  const skill = db().skills.find((s) => s.id === req.params.id && s.source === 'file');
  if (!skill) return bad(res, 'File skill not found', 404);
  // macOS selects the file in Finder; elsewhere open its folder in the desktop file manager
  const [cmd, args] = process.platform === 'darwin' ? ['open', ['-R', skill.path]] : ['xdg-open', [path.dirname(skill.path)]];
  execFile(cmd, args, (err) => (err ? bad(res, err.message, 500) : res.json({ ok: true })));
});
app.put('/api/skills/:id', (req, res) => {
  const skill = db().skills.find((s) => s.id === req.params.id);
  if (!skill) return bad(res, 'Skill not found', 404);
  if (skill.source === 'file') return bad(res, FILE_MANAGED, 409);
  const err = validateSkill(req.body, true);
  if (err) return bad(res, err);
  Object.assign(skill, pick(req.body, SKILL_FIELDS));
  store.save();
  res.json(skill);
});
app.delete('/api/skills/:id', (req, res) => {
  const d = db();
  if (d.skills.find((s) => s.id === req.params.id)?.source === 'file') return bad(res, FILE_MANAGED, 409);
  d.skills = d.skills.filter((s) => s.id !== req.params.id);
  d.tasks = d.tasks.filter((t) => t.skillId !== req.params.id || orch.isTaskRunning(t.id));
  d.recurrences = d.recurrences.filter((r) => r.skillId !== req.params.id);
  store.save();
  res.status(204).end();
});

// Tasks
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
app.post('/api/tasks', (req, res) => {
  const { date, skillId, executor } = req.body;
  if (!DATE_RE.test(date || '')) return bad(res, 'date must be YYYY-MM-DD');
  const skill = db().skills.find((s) => s.id === skillId);
  if (!skill) return bad(res, 'Unknown skillId');
  if (executor && !isExecutor(executor)) return bad(res, 'Invalid executor');
  const order = Math.max(-1, ...db().tasks.filter((t) => t.date === date).map((t) => t.order)) + 1;
  const task = { id: `t-${store.id()}`, date, skillId, executor: executor || skill.defaultExecutor, order, status: 'pending', lastRun: null };
  db().tasks.push(task);
  store.save();
  res.status(201).json(task);
});
app.put('/api/tasks/:id', (req, res) => {
  const task = db().tasks.find((t) => t.id === req.params.id);
  if (!task) return bad(res, 'Task not found', 404);
  if (orch.isTaskRunning(task.id)) return bad(res, 'Task is running', 409);
  const { executor, date } = req.body;
  if (executor !== undefined && !isExecutor(executor)) return bad(res, 'Invalid executor');
  if (date !== undefined && !DATE_RE.test(date)) return bad(res, 'date must be YYYY-MM-DD');
  if (date && date !== task.date) {
    task.order = Math.max(-1, ...db().tasks.filter((t) => t.date === date).map((t) => t.order)) + 1;
    task.status = 'pending';
  }
  Object.assign(task, pick(req.body, ['executor', 'date']));
  store.save();
  res.json(task);
});
app.post('/api/days/:date/reorder', (req, res) => {
  const ids = req.body.ids;
  if (!Array.isArray(ids)) return bad(res, 'ids array required');
  ids.forEach((tid, i) => {
    const t = db().tasks.find((x) => x.id === tid && x.date === req.params.date);
    if (t) t.order = i;
  });
  store.save();
  res.json({ ok: true });
});
app.post('/api/days/:date/copy', (req, res) => {
  const { to } = req.body;
  if (!DATE_RE.test(to || '')) return bad(res, 'to must be YYYY-MM-DD');
  const src = db().tasks.filter((t) => t.date === req.params.date).sort((a, b) => a.order - b.order);
  let order = Math.max(-1, ...db().tasks.filter((t) => t.date === to).map((t) => t.order)) + 1;
  const created = src.map((t) => ({ id: `t-${store.id()}`, date: to, skillId: t.skillId, executor: t.executor, order: order++, status: 'pending', lastRun: null }));
  db().tasks.push(...created);
  store.save();
  res.status(201).json(created);
});
app.delete('/api/tasks/:id', (req, res) => {
  if (orch.isTaskRunning(req.params.id)) return bad(res, 'Task is running', 409);
  const task = db().tasks.find((t) => t.id === req.params.id);
  // Removing one occurrence of a recurring task must not bring it back on the next materialize
  const rec = task?.recurrenceId && db().recurrences.find((r) => r.id === task.recurrenceId);
  if (rec && !rec.skip.includes(task.occurrence ?? task.date)) rec.skip.push(task.occurrence ?? task.date);
  db().tasks = db().tasks.filter((t) => t.id !== req.params.id);
  store.save();
  res.status(204).end();
});

// Recurring schedules
function recurrenceBody(body, existing) {
  const skillId = body.skillId ?? existing?.skillId;
  const skill = db().skills.find((s) => s.id === skillId);
  if (!skill) return { error: 'Unknown skillId' };
  const executor = body.executor ?? existing?.executor ?? skill.defaultExecutor;
  if (!isExecutor(executor)) return { error: 'Invalid executor' };
  const rule = body.rule ?? existing?.rule;
  const err = validateRule(rule);
  if (err) return { error: err };
  return { skillId, executor, rule: normalizeRule(rule) };
}
app.post('/api/recurrences', (req, res) => {
  const fromTask = req.body.fromTaskId && db().tasks.find((t) => t.id === req.body.fromTaskId);
  if (req.body.fromTaskId && !fromTask) return bad(res, 'Task not found', 404);
  if (fromTask?.recurrenceId) return bad(res, 'That task already repeats; edit its schedule instead', 409);
  const body = fromTask ? { skillId: fromTask.skillId, executor: fromTask.executor, ...req.body } : req.body;
  const v = recurrenceBody(body);
  if (v.error) return bad(res, v.error);
  const rec = { id: `r-${store.id()}`, ...v, skip: [] };
  db().recurrences.push(rec);
  // The task the schedule was created from becomes its first occurrence instead of getting a duplicate
  if (fromTask && v.rule.start === fromTask.date) Object.assign(fromTask, { recurrenceId: rec.id, occurrence: fromTask.date, executor: v.executor });
  recur.materializeAhead(db(), newTaskId);
  store.save();
  res.status(201).json(rec);
});
app.put('/api/recurrences/:id', (req, res) => {
  const rec = db().recurrences.find((r) => r.id === req.params.id);
  if (!rec) return bad(res, 'Schedule not found', 404);
  const v = recurrenceBody({ ...req.body, skillId: rec.skillId }, rec);
  if (v.error) return bad(res, v.error);
  // Re-plan from today: upcoming untouched occurrences are regenerated, past and already-run ones stay
  recur.pruneUpcoming(db(), rec.id, recur.localToday(), orch.isTaskRunning);
  Object.assign(rec, v, { skip: rec.skip.filter((d) => d < recur.localToday()) });
  recur.materializeAhead(db(), newTaskId);
  store.save();
  res.json(rec);
});
app.delete('/api/recurrences/:id', (req, res) => {
  const d = db();
  if (!d.recurrences.some((r) => r.id === req.params.id)) return bad(res, 'Schedule not found', 404);
  recur.pruneUpcoming(d, req.params.id, recur.localToday(), orch.isTaskRunning);
  d.recurrences = d.recurrences.filter((r) => r.id !== req.params.id);
  // Keep past and already-run occurrences as ordinary tasks
  for (const t of d.tasks) if (t.recurrenceId === req.params.id) { delete t.recurrenceId; delete t.occurrence; }
  store.save();
  res.status(204).end();
});
// The UI calls this for the visible month so occurrences beyond the rolling horizon appear too
app.post('/api/recurrences/materialize', (req, res) => {
  const { from, to } = req.body;
  if (!DATE_RE.test(from || '') || !DATE_RE.test(to || '') || to < from) return bad(res, 'from/to must be YYYY-MM-DD with from <= to');
  if (to > addDays(from, 62)) return bad(res, 'Range is limited to 63 days');
  const created = recur.materialize(db(), from, to, newTaskId);
  if (created.length) store.save();
  res.json({ created: created.length });
});

// Execution
app.post('/api/tasks/:id/run', (req, res) => {
  const task = db().tasks.find((t) => t.id === req.params.id);
  if (!task) return bad(res, 'Task not found', 404);
  if (orch.isTaskRunning(task.id)) return bad(res, 'Task already running', 409);
  orch.runTask(task);
  res.status(202).json({ ok: true });
});
app.post('/api/tasks/:id/cancel', (req, res) => {
  orch.cancelTask(req.params.id);
  res.json({ ok: true });
});
app.post('/api/days/:date/run', (req, res) => {
  if (orch.runningDates().includes(req.params.date)) return bad(res, 'This day is already running', 409);
  orch.runDay(req.params.date).catch((e) => console.error(e));
  res.status(202).json({ ok: true });
});
app.post('/api/days/:date/cancel', (req, res) => {
  orch.cancelDay(req.params.date);
  res.json({ ok: true });
});

/** Explains which skills, tasks, schedules or systems still use a model that's being removed. */
function removedModelUsers(keepIds) {
  const keep = new Set(keepIds);
  const d = db();
  const label = (id) => d.settings.executors[id]?.label ?? id;
  const uses = {};
  const note = (id, what) => { if (!keep.has(id)) (uses[id] ??= new Set()).add(what); };
  for (const sk of d.skills) {
    note(sk.defaultExecutor, `skill "${sk.name}"`);
    for (const k of Object.keys(sk.executorArgs ?? {})) note(k, `skill "${sk.name}" (executor_args)`);
  }
  for (const t of d.tasks) if (['pending', 'queued', 'running'].includes(t.status)) note(t.executor, `task on ${t.date}`);
  for (const r of d.recurrences) note(r.executor, 'a recurring schedule');
  for (const sys of d.systems) note(sys.defaultExecutor, `system ${sys.label}`);
  const ids = Object.keys(uses);
  if (!ids.length) return null;
  return `${ids.map((id) => `${label(id)} is used by ${[...uses[id]].slice(0, 4).join(', ')}${uses[id].size > 4 ? '…' : ''}`).join('; ')}. Switch those to another model first.`;
}

// Settings
app.put('/api/settings', (req, res) => {
  const s = db().settings;
  Object.assign(s, pick(req.body, ['dryRun', 'parallelBySystem', 'stopOnFailure', 'workdir', 'timeoutSec']));
  const envValues = req.body.envValues ?? {};
  if (typeof envValues !== 'object' || Array.isArray(envValues)) return bad(res, 'envValues must be an object of NAME: value');
  let nextModels = null;
  if (Array.isArray(req.body.executors)) {
    try {
      nextModels = normalizeExecutors(req.body.executors, s.executors);
    } catch (e) {
      return bad(res, e.message, e.status);
    }
    const inUse = removedModelUsers(Object.keys(nextModels));
    if (inUse) return bad(res, inUse, 409);
    const declared = new Set(Object.values(nextModels).flatMap((m) => m.env.map((x) => x.name)));
    const unknown = Object.keys(envValues).filter((n) => !declared.has(n));
    if (unknown.length) return bad(res, `Add ${unknown.join(', ')} to a model's variables first`);
  } else if (req.body.executors) {
    // Older clients send { id: { bin, args } } to edit existing models in place
    for (const [k, v] of Object.entries(req.body.executors)) {
      if (!s.executors[k]) continue;
      if (typeof v.bin !== 'string' || !Array.isArray(v.args) || !v.args.every((a) => typeof a === 'string')) return bad(res, `Invalid executor config for ${k}`);
      s.executors[k] = { ...s.executors[k], bin: v.bin.trim(), args: v.args };
    }
  }
  if (nextModels) {
    syncEnvKeys(modelOwners(nextModels));
    if (Object.keys(envValues).length) {
      const sectionOf = (n) => `Model: ${Object.values(nextModels).find((m) => m.env.some((x) => x.name === n)).label}`;
      try {
        sysEnv.writeValues(ENV_FILE, envValues, sectionOf);
      } catch (e) {
        return bad(res, e.message, e.status ?? 500);
      }
      loadEnv();
      console.log(`🔑 Updated ${Object.keys(envValues).join(', ')} in .env`);
    }
    s.executors = nextModels;
  }
  if (req.body.resetExecutors) {
    const defs = defaultExecutors();
    for (const [id, cfg] of Object.entries(defs)) s.executors[id] = { ...cfg, env: s.executors[id]?.env ?? [], builtin: true };
  }
  if (req.body.executors || req.body.resetExecutors) {
    setExecutorIds(Object.keys(s.executors));
    refreshAvailability();
  }
  store.save();
  orch.emit({ type: 'settings', settings: s });
  res.json(s);
});

// Live events
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  const send = (evt) => res.write(`data: ${JSON.stringify(evt)}\n\n`);
  const unsub = orch.subscribe(send);
  const ping = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => { unsub(); clearInterval(ping); });
});

const dist = path.resolve(process.cwd(), 'dist');
if (process.env.NODE_ENV === 'production' && fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const shutdown = () => { store.saveNow(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

app.listen(PORT, HOST, () => {
  console.log(`Agent Calendar API on http://${HOST}:${PORT}`);
  if (!['127.0.0.1', 'localhost', '::1'].includes(HOST)) {
    console.warn(`⚠ HOST=${HOST} exposes an unauthenticated API that runs commands with your .env credentials. Use 127.0.0.1 unless you know what you're doing.`);
  }
});

import * as store from './store.js';
import { execute } from './executors.js';
import { ENV_FILE, loadEnv } from './env.js';
import { missingRequired } from './systemEnv.js';

const MAX_LOG = 40_000;
const listeners = new Set();
const running = new Map(); // taskId -> cancel fn
const dayRuns = new Map(); // date -> { cancelled }

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function emit(evt) {
  for (const fn of listeners) fn(evt);
}

export function runningDates() {
  return [...dayRuns.keys()];
}

function setStatus(task, status) {
  task.status = status;
  store.save();
  emit({ type: 'task', task });
}

export async function runTask(task) {
  const db = store.get();
  const skill = db.skills.find((s) => s.id === task.skillId);
  if (!skill) {
    task.lastRun = { startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), exitCode: 1, log: 'Skill not found\n' };
    setStatus(task, 'failed');
    return false;
  }
  task.lastRun = { startedAt: new Date().toISOString(), finishedAt: null, exitCode: null, log: '', executor: task.executor };
  setStatus(task, 'running');
  const system = db.systems?.find((s) => s.id === skill.system);
  loadEnv();
  const missing = missingRequired(system, ENV_FILE);
  if (missing.length) {
    const msg = `⚠ ${system.label} setup is incomplete. Not set in .env: ${missing.join(', ')}. Fill ${missing.length > 1 ? 'them' : 'it'} in with 🧩 Systems → 🔑 Variables.\n`;
    task.lastRun.log += msg;
    emit({ type: 'log', taskId: task.id, chunk: msg });
  }
  const { promise, cancel } = execute({
    skill,
    task,
    settings: db.settings,
    onLog: (chunk) => {
      task.lastRun.log = (task.lastRun.log + chunk).slice(-MAX_LOG);
      emit({ type: 'log', taskId: task.id, chunk });
    },
  });
  running.set(task.id, cancel);
  const { exitCode, simulated } = await promise;
  running.delete(task.id);
  Object.assign(task.lastRun, { finishedAt: new Date().toISOString(), exitCode, simulated: !!simulated });
  const ok = exitCode === 0;
  setStatus(task, exitCode === 130 ? 'cancelled' : ok ? 'success' : 'failed');
  return ok;
}

export async function runDay(date) {
  if (dayRuns.has(date)) throw new Error(`Day ${date} is already running`);
  const db = store.get();
  const tasks = db.tasks.filter((t) => t.date === date).sort((a, b) => a.order - b.order);
  if (!tasks.length) throw new Error('No tasks scheduled for this day');

  const ctl = { cancelled: false };
  dayRuns.set(date, ctl);
  emit({ type: 'day', date, state: 'running' });
  tasks.forEach((t) => setStatus(t, 'queued'));

  const { parallelBySystem, stopOnFailure } = db.settings;
  const lanes = parallelBySystem
    ? Object.values(Object.groupBy(tasks, (t) => db.skills.find((s) => s.id === t.skillId)?.system ?? 'unknown'))
    : [tasks];

  const runLane = async (lane) => {
    for (const t of lane) {
      if (ctl.cancelled) { setStatus(t, 'cancelled'); continue; }
      const ok = await runTask(t);
      if (!ok && stopOnFailure) ctl.cancelled = true;
    }
  };
  await Promise.all(lanes.map(runLane));
  dayRuns.delete(date);
  const failed = tasks.some((t) => t.status === 'failed');
  emit({ type: 'day', date, state: ctl.cancelled ? 'cancelled' : failed ? 'failed' : 'success' });
}

export function cancelDay(date) {
  const ctl = dayRuns.get(date);
  if (ctl) ctl.cancelled = true;
  for (const t of store.get().tasks.filter((x) => x.date === date)) {
    running.get(t.id)?.();
    if (t.status === 'queued') setStatus(t, 'cancelled');
  }
}

export function cancelTask(taskId) {
  running.get(taskId)?.();
}

export function isTaskRunning(taskId) {
  return running.has(taskId);
}

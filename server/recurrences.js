import { occurrences, addDays } from '../shared/recurrence.js';

// A recurrence is { id, skillId, executor, rule, skip: [dates] }. Its occurrences become ordinary
// tasks tagged with recurrenceId + occurrence (the date the rule produced), so they run, reorder and
// show logs exactly like hand-placed tasks. Dates removed by the user go into `skip`.

export const HORIZON_DAYS = 62;
export const localToday = () => new Date().toLocaleDateString('en-CA');

/** Creates missing tasks for every recurrence occurrence in [from, to]. Returns the new tasks. */
export function materialize(db, from, to, makeId) {
  const created = [];
  const skills = new Set(db.skills.map((s) => s.id));
  for (const rec of db.recurrences) {
    if (!skills.has(rec.skillId)) continue;
    const have = new Set(db.tasks.filter((t) => t.recurrenceId === rec.id).map((t) => t.occurrence ?? t.date));
    for (const date of occurrences(rec.rule, from, to)) {
      if (have.has(date) || rec.skip.includes(date)) continue;
      const order = Math.max(-1, ...db.tasks.filter((t) => t.date === date).map((t) => t.order)) + 1;
      const task = { id: makeId(), date, skillId: rec.skillId, executor: rec.executor, order, status: 'pending', lastRun: null, recurrenceId: rec.id, occurrence: date };
      db.tasks.push(task);
      created.push(task);
    }
  }
  return created;
}

/** Removes a recurrence's not-yet-run tasks dated on/after `from` (used when its rule changes or it ends). */
export function pruneUpcoming(db, recId, from, isRunning = () => false) {
  const before = db.tasks.length;
  db.tasks = db.tasks.filter((t) => !(t.recurrenceId === recId && t.date >= from && t.status === 'pending' && !t.lastRun && !isRunning(t.id)));
  return before - db.tasks.length;
}

/** Materializes from today through the rolling horizon. */
export const materializeAhead = (db, makeId) => materialize(db, localToday(), addDays(localToday(), HORIZON_DAYS), makeId);

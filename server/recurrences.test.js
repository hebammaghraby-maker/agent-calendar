import test from 'node:test';
import assert from 'node:assert/strict';
import { occurrences, validateRule, describe } from '../shared/recurrence.js';
import { materialize, pruneUpcoming } from './recurrences.js';

test('recurrence rules produce the right dates', () => {
  // 2027-01-01 is a Friday
  assert.deepEqual(occurrences({ freq: 'daily', start: '2027-01-01', interval: 3 }, '2027-01-01', '2027-01-10'), ['2027-01-01', '2027-01-04', '2027-01-07', '2027-01-10']);
  assert.deepEqual(occurrences({ freq: 'weekdays', start: '2027-01-01' }, '2027-01-01', '2027-01-05'), ['2027-01-01', '2027-01-04', '2027-01-05']);
  // Every 2 weeks on Mon + Fri, counted in whole weeks from the start week
  assert.deepEqual(occurrences({ freq: 'weekly', start: '2027-01-01', interval: 2, weekdays: [1, 5] }, '2027-01-01', '2027-01-29'), ['2027-01-01', '2027-01-11', '2027-01-15', '2027-01-25', '2027-01-29']);
  // The 31st falls back to the last day of short months
  assert.deepEqual(occurrences({ freq: 'monthly_date', start: '2027-01-31', interval: 1, monthDay: 31 }, '2027-01-01', '2027-04-30'), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  // First Monday and last Friday, across a DST change; `end` is inclusive
  assert.deepEqual(occurrences({ freq: 'monthly_nth', start: '2027-01-01', interval: 1, nth: 1, weekday: 1 }, '2027-01-01', '2027-04-30'), ['2027-01-04', '2027-02-01', '2027-03-01', '2027-04-05']);
  assert.deepEqual(occurrences({ freq: 'monthly_nth', start: '2027-01-01', end: '2027-03-26', interval: 1, nth: -1, weekday: 5 }, '2027-01-01', '2027-12-31'), ['2027-01-29', '2027-02-26', '2027-03-26']);
  assert.equal(describe({ freq: 'monthly_nth', start: '2027-01-01', interval: 2, nth: -1, weekday: 5 }), 'Every 2 months on the last Friday');
  assert.match(validateRule({ freq: 'weekly', start: '2027-01-01', weekdays: [] }), /weekday/);
});

test('materialize creates each occurrence once, honours skips and re-plans only untouched upcoming tasks', () => {
  let n = 0;
  const db = {
    skills: [{ id: 's1' }],
    tasks: [],
    recurrences: [{ id: 'r1', skillId: 's1', executor: 'coco', rule: { freq: 'daily', start: '2027-01-01', interval: 1 }, skip: ['2027-01-02'] }],
  };
  const made = materialize(db, '2027-01-01', '2027-01-04', () => `t${++n}`);
  assert.deepEqual(made.map((t) => t.date), ['2027-01-01', '2027-01-03', '2027-01-04']);
  assert.equal(materialize(db, '2027-01-01', '2027-01-04', () => `t${++n}`).length, 0);

  // A moved occurrence keeps its original occurrence date, so it is not regenerated
  db.tasks[1].date = '2027-01-09';
  db.tasks[2].status = 'success';
  assert.equal(materialize(db, '2027-01-01', '2027-01-04', () => `t${++n}`).length, 0);

  assert.equal(pruneUpcoming(db, 'r1', '2027-01-02'), 1);
  assert.deepEqual(db.tasks.map((t) => t.date), ['2027-01-01', '2027-01-04']);
});

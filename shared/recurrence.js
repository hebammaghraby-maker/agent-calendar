// Recurrence rules, shared by the server (which creates the tasks) and the UI (which describes them).
// Dates are ISO YYYY-MM-DD strings and all arithmetic is done in UTC so DST never shifts a day.

export const FREQS = ['daily', 'weekdays', 'weekly', 'monthly_date', 'monthly_nth'];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const NTH_NAMES = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', '-1': 'last' };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_DAY = 86_400_000;

const parse = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const fmt = (dt) => dt.toISOString().slice(0, 10);
const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const ordinal = (n) => {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th';
  return `${n}${suffix}`;
};
export const addDays = (iso, n) => fmt(new Date(parse(iso).getTime() + n * MS_DAY));

/** Returns an error message, or null when the rule is valid. */
export function validateRule(r) {
  if (!r || typeof r !== 'object') return 'rule is required';
  if (!FREQS.includes(r.freq)) return `freq must be one of ${FREQS.join(', ')}`;
  if (!DATE_RE.test(r.start ?? '')) return 'start must be YYYY-MM-DD';
  if (r.end != null && r.end !== '' && (!DATE_RE.test(r.end) || r.end < r.start)) return 'end must be YYYY-MM-DD on or after start';
  if (r.interval != null && !(Number.isInteger(r.interval) && r.interval >= 1 && r.interval <= 365)) return 'interval must be a whole number from 1 to 365';
  if (r.freq === 'weekly' && !(Array.isArray(r.weekdays) && r.weekdays.length && r.weekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))) return 'weekly rules need at least one weekday (0=Sun … 6=Sat)';
  if (r.freq === 'monthly_date' && !(Number.isInteger(r.monthDay) && r.monthDay >= 1 && r.monthDay <= 31)) return 'monthDay must be 1–31';
  if (r.freq === 'monthly_nth') {
    if (![1, 2, 3, 4, -1].includes(r.nth)) return 'nth must be 1, 2, 3, 4 or -1 (last)';
    if (!(Number.isInteger(r.weekday) && r.weekday >= 0 && r.weekday <= 6)) return 'weekday must be 0–6 (0=Sun)';
  }
  return null;
}

/** Keeps only the fields that matter for the rule's freq. */
export function normalizeRule(r) {
  const out = { freq: r.freq, start: r.start, end: r.end || null };
  if (r.freq !== 'weekdays') out.interval = r.interval ?? 1;
  if (r.freq === 'weekly') out.weekdays = [...new Set(r.weekdays)].sort((a, b) => a - b);
  if (r.freq === 'monthly_date') out.monthDay = r.monthDay;
  if (r.freq === 'monthly_nth') Object.assign(out, { nth: r.nth, weekday: r.weekday });
  return out;
}

/** True when the rule produces an occurrence on `iso`. */
export function occursOn(r, iso) {
  if (iso < r.start || (r.end && iso > r.end)) return false;
  const d = parse(iso);
  const s = parse(r.start);
  const interval = r.interval ?? 1;
  const dow = d.getUTCDay();
  const months = (d.getUTCFullYear() - s.getUTCFullYear()) * 12 + d.getUTCMonth() - s.getUTCMonth();
  switch (r.freq) {
    case 'daily':
      return Math.round((d - s) / MS_DAY) % interval === 0;
    case 'weekdays':
      return dow >= 1 && dow <= 5;
    case 'weekly': {
      if (!r.weekdays.includes(dow)) return false;
      // Whole weeks (Sunday-based) between the start week and this week
      const weeks = Math.round((d.getTime() - dow * MS_DAY - (s.getTime() - s.getUTCDay() * MS_DAY)) / (7 * MS_DAY));
      return weeks % interval === 0;
    }
    case 'monthly_date':
      // The 29th–31st fall on the last day in shorter months
      return months % interval === 0 && d.getUTCDate() === Math.min(r.monthDay, daysInMonth(d.getUTCFullYear(), d.getUTCMonth()));
    case 'monthly_nth': {
      if (months % interval || dow !== r.weekday) return false;
      const day = d.getUTCDate();
      return r.nth === -1 ? day + 7 > daysInMonth(d.getUTCFullYear(), d.getUTCMonth()) : Math.ceil(day / 7) === r.nth;
    }
    default:
      return false;
  }
}

/** All occurrence dates in [from, to], inclusive. */
export function occurrences(r, from, to) {
  const out = [];
  const last = r.end && r.end < to ? r.end : to;
  for (let iso = from > r.start ? from : r.start; iso <= last; iso = addDays(iso, 1)) if (occursOn(r, iso)) out.push(iso);
  return out;
}

/** Human-readable summary, e.g. "Every 2 weeks on Mon, Thu". */
export function describe(r) {
  const n = r.interval ?? 1;
  const every = (unit, single) => (n === 1 ? single : `Every ${n} ${unit}s`);
  let text;
  switch (r.freq) {
    case 'daily': text = every('day', 'Daily'); break;
    case 'weekdays': text = 'Every weekday (Mon–Fri)'; break;
    case 'weekly': text = `${every('week', 'Weekly')} on ${r.weekdays.map((d) => DAY_NAMES[d].slice(0, 3)).join(', ')}`; break;
    case 'monthly_date': text = `${every('month', 'Monthly')} on the ${ordinal(r.monthDay)}`; break;
    case 'monthly_nth': text = `${every('month', 'Monthly')} on the ${NTH_NAMES[r.nth]} ${DAY_NAMES[r.weekday]}`; break;
    default: text = r.freq;
  }
  return r.end ? `${text}, until ${r.end}` : text;
}

/** A rule of the given freq that matches `iso`, used to prefill the repeat form. */
export function defaultRule(freq, iso) {
  const d = parse(iso);
  const day = d.getUTCDate();
  const week = Math.ceil(day / 7);
  return normalizeRule({ freq, start: iso, interval: 1, weekdays: [d.getUTCDay()], monthDay: day, nth: week > 4 ? -1 : week, weekday: d.getUTCDay() });
}

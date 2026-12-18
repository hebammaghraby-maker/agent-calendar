import React from 'react';
import { STATUS_META, toISO, todayISO, useSystems } from './meta.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function Calendar({ month, setMonth, selected, onSelect, tasks, skills, recurrences = [], runningDates, onDropSkill, onDropTask }) {
  const systems = useSystems();
  const recIds = new Set(recurrences.map((r) => r.id));
  const skillsById = Object.fromEntries(skills.map((s) => [s.id, s]));
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = new Date(first);
  start.setDate(1 - first.getDay());
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
  const byDate = Object.groupBy(tasks, (t) => t.date);
  const today = todayISO();
  const shift = (n) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  const handleDrop = (e, iso) => {
    e.preventDefault();
    e.currentTarget.classList.remove('drag-over');
    const skillId = e.dataTransfer.getData('application/x-skill');
    const taskId = e.dataTransfer.getData('application/x-task');
    if (skillId) onDropSkill(iso, skillId);
    else if (taskId) onDropTask(iso, taskId);
  };

  return (
    <section className="panel calendar">
      <header className="cal-header">
        <button onClick={() => shift(-1)} aria-label="Previous month">‹</button>
        <h2>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        <button onClick={() => shift(1)} aria-label="Next month">›</button>
        <button className="ghost" onClick={() => { setMonth(new Date()); onSelect(today); }}>Today</button>
      </header>
      <div className="cal-grid">
        {WEEKDAYS.map((w) => <div key={w} className="cal-weekday">{w}</div>)}
        {days.map((d) => {
          const iso = toISO(d);
          const list = (byDate[iso] || []).sort((a, b) => a.order - b.order);
          const inMonth = d.getMonth() === month.getMonth();
          const cls = ['cal-day', !inMonth && 'out', iso === today && 'today', iso === selected && 'selected', runningDates.includes(iso) && 'running'].filter(Boolean).join(' ');
          return (
            <div
              key={iso}
              className={cls}
              onClick={() => onSelect(iso)}
              onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('drag-over'); }}
              onDragLeave={(e) => e.currentTarget.classList.remove('drag-over')}
              onDrop={(e) => handleDrop(e, iso)}
            >
              <span className="day-num">{d.getDate()}</span>
              <div className="chips">
                {list.slice(0, 3).map((t) => {
                  const sk = skillsById[t.skillId];
                  const sys = sk ? systems.get(sk.system) : {};
                  return (
                    <div
                      key={t.id}
                      className="chip"
                      draggable
                      onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.setData('application/x-task', t.id); }}
                      style={{ borderLeftColor: sys.color }}
                      title={`${sk?.name} · ${STATUS_META[t.status]?.label}${recIds.has(t.recurrenceId) ? ' · repeating' : ''}`}
                    >
                      <i className="dot" style={{ background: STATUS_META[t.status]?.color }} />
                      {sys.icon} {recIds.has(t.recurrenceId) && '🔁'}{sk?.name ?? '(deleted)'}
                    </div>
                  );
                })}
                {list.length > 3 && <div className="more">+{list.length - 3} more</div>}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

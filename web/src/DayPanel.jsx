import React, { useEffect, useRef, useState } from 'react';
import { STATUS_META, useModels, useSystems } from './meta.js';
import { describe } from '../../shared/recurrence.js';

export default function DayPanel({ date, tasks, skills, recurrences = [], onRepeat, executors, isRunning, actions, onManageSystems }) {
  const systems = useSystems();
  const models = useModels();
  const recById = Object.fromEntries(recurrences.map((r) => [r.id, r]));
  const skillsById = Object.fromEntries(skills.map((s) => [s.id, s]));
  const list = tasks.filter((t) => t.date === date).sort((a, b) => a.order - b.order);
  const [logTaskId, setLogTaskId] = useState(null);
  const [newSkill, setNewSkill] = useState('');
  const [newExec, setNewExec] = useState('');
  const [copyTo, setCopyTo] = useState('');
  const logRef = useRef(null);
  const logTask = list.find((t) => t.id === logTaskId);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logTask?.lastRun?.log]);

  useEffect(() => {
    const r = list.find((t) => t.status === 'running');
    if (r && !logTask) setLogTaskId(r.id);
  }, [list.map((t) => t.status).join()]);

  const move = (idx, dir) => {
    const ids = list.map((t) => t.id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    actions.reorder(date, ids);
  };

  const pretty = new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const needsSetup = [...new Set(list.map((t) => skillsById[t.skillId]?.system).filter(Boolean))]
    .map((id) => systems.get(id)).filter((s) => s.missing.length);

  return (
    <aside className="panel daypanel">
      <header className="panel-header">
        <div>
          <h3>{pretty}</h3>
          <small>{list.length} skill{list.length !== 1 && 's'} scheduled</small>
        </div>
        {isRunning
          ? <button className="danger" onClick={() => actions.cancelDay(date)}>⏹ Stop day</button>
          : <button className="primary" disabled={!list.length} onClick={() => actions.runDay(date)}>▶ Run day</button>}
      </header>

      {needsSetup.map((s) => (
        <div key={s.id} className="setup-warning" role="status">
          <span>⚠ {s.icon} {s.label} isn't set up: <code>{s.missing.join(', ')}</code> {s.missing.length > 1 ? 'are' : 'is'} empty in <code>.env</code></span>
          <button type="button" onClick={() => onManageSystems?.(s.id)}>🔑 Set up</button>
        </div>
      ))}

      <ul className="task-list">
        {list.map((t, i) => {
          const sk = skillsById[t.skillId];
          const sys = sk ? systems.get(sk.system) : {};
          const st = STATUS_META[t.status];
          const busy = t.status === 'running';
          const rec = recById[t.recurrenceId];
          return (
            <li key={t.id} className={`task ${t.id === logTaskId ? 'active' : ''}`} style={{ borderLeftColor: sys.color }}>
              <div className="task-main" onClick={() => setLogTaskId(t.id)}>
                <span className="task-name">{sys.icon} {sk?.name ?? '(deleted skill)'}{rec && <span className="repeat-badge" title={describe(rec.rule)}> 🔁</span>}</span>
                <span className={`status ${t.status}`} style={{ background: st.color }}>{st.label}</span>
              </div>
              <div className="task-controls">
                <select
                  value={t.executor}
                  disabled={busy}
                  onChange={(e) => actions.updateTask(t.id, { executor: e.target.value })}
                  style={{ borderColor: models.get(t.executor).color }}
                  title="Execution model"
                >
                  {!models.ids.includes(t.executor) && <option value={t.executor}>{t.executor} (removed)</option>}
                  {models.list.map((m) => (
                    <option key={m.id} value={m.id}>{m.short}{m.available === false ? ' (n/a)' : ''}</option>
                  ))}
                </select>
                <button className="icon" onClick={() => move(i, -1)} disabled={i === 0} title="Move up">↑</button>
                <button className="icon" onClick={() => move(i, 1)} disabled={i === list.length - 1} title="Move down">↓</button>
                {busy
                  ? <button className="icon" onClick={() => actions.cancelTask(t.id)} title="Stop">⏹</button>
                  : <button className="icon" onClick={() => { setLogTaskId(t.id); actions.runTask(t.id); }} title="Run now">▶</button>}
                <button className={`icon ${rec ? 'on' : ''}`} onClick={() => onRepeat(t)} title={rec ? `Repeats: ${describe(rec.rule)} (edit)` : 'Repeat…'}>🔁</button>
                <button className="icon" disabled={busy} onClick={() => actions.deleteTask(t.id)} title={rec ? 'Remove this occurrence only' : 'Remove'}>✕</button>
              </div>
            </li>
          );
        })}
        {!list.length && <li className="empty">Nothing scheduled. Drag a skill here from the library, or add one below.</li>}
      </ul>

      <form className="add-task" onSubmit={(e) => { e.preventDefault(); if (newSkill) { actions.addTask(date, newSkill, newExec || undefined); setNewSkill(''); } }}>
        <select value={newSkill} onChange={(e) => setNewSkill(e.target.value)}>
          <option value="">+ Add skill…</option>
          {[...new Set([...systems.list.map((s) => s.id), ...skills.map((s) => s.system)])].map((k) => {
            const v = systems.get(k);
            const group = skills.filter((s) => s.system === k);
            return group.length > 0 && (
              <optgroup key={k} label={`${v.icon} ${v.label}`}>
                {group.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </optgroup>
            );
          })}
        </select>
        <select value={newExec} onChange={(e) => setNewExec(e.target.value)} title="Execution model">
          <option value="">default model</option>
          {models.list.map((m) => <option key={m.id} value={m.id}>{m.short}</option>)}
        </select>
        <button type="submit" disabled={!newSkill}>Add</button>
      </form>

      {list.length > 0 && (
        <form className="copy-day" onSubmit={(e) => { e.preventDefault(); if (copyTo) actions.copyDay(date, copyTo); }}>
          <span>Copy this day's plan to</span>
          <input type="date" value={copyTo} onChange={(e) => setCopyTo(e.target.value)} />
          <button type="submit" disabled={!copyTo}>Copy</button>
        </form>
      )}

      <div className="log">
        <div className="log-title">
          {logTask ? <>📜 {skillsById[logTask.skillId]?.name} · <b>{models.get(logTask.lastRun?.executor ?? logTask.executor).short}</b>
            {logTask.lastRun?.exitCode != null && <> · exit {logTask.lastRun.exitCode}</>}
            {logTask.lastRun?.simulated && <> · simulated</>}</> : 'Select a task to view its output'}
        </div>
        <pre ref={logRef}>{logTask?.lastRun?.log || (logTask ? 'No runs yet.' : '')}</pre>
      </div>
    </aside>
  );
}

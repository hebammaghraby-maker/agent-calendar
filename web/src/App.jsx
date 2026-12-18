import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { ModelsContext, SystemsContext, buildModels, buildSystems, todayISO, toISO } from './meta.js';
import Office from './Office.jsx';
import Calendar from './Calendar.jsx';
import DayPanel from './DayPanel.jsx';
import SkillLibrary from './SkillLibrary.jsx';
import { SkillModal, SettingsModal, RepeatModal, SystemsModal } from './Modals.jsx';

export default function App() {
  const [state, setState] = useState(null);
  const [executors, setExecutors] = useState({});
  const [selected, setSelected] = useState(todayISO());
  const [month, setMonth] = useState(new Date());
  const [editingSkill, setEditingSkill] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showSystems, setShowSystems] = useState(false);
  const [toast, setToast] = useState(null);
  const [repeating, setRepeating] = useState(null); // { task } or { recurrence }

  const reload = useCallback(async () => setState(await api.state()), []);
  const loadExecutors = useCallback(async (refresh) => setExecutors(await api.executors(refresh)), []);

  useEffect(() => {
    reload();
    loadExecutors();
    const es = new EventSource('/api/events');
    es.onmessage = (m) => {
      const evt = JSON.parse(m.data);
      if (evt.type === 'day' && evt.state !== 'running') setToast(`${evt.date}: day run ${evt.state}`);
      setState((s) => {
        if (!s) return s;
        if (evt.type === 'skills' || evt.type === 'tasks' || evt.type === 'systems' || evt.type === 'env') {
          reload();
          return s;
        }
        if (evt.type === 'settings') return { ...s, settings: evt.settings };
        if (evt.type === 'task') {
          return { ...s, tasks: s.tasks.map((t) => (t.id === evt.task.id ? evt.task : t)) };
        }
        if (evt.type === 'log') {
          return {
            ...s,
            tasks: s.tasks.map((t) => (t.id === evt.taskId && t.lastRun ? { ...t, lastRun: { ...t.lastRun, log: (t.lastRun.log + evt.chunk).slice(-40000) } } : t)),
          };
        }
        if (evt.type === 'day') {
          const others = s.runningDates.filter((d) => d !== evt.date);
          return { ...s, runningDates: evt.state === 'running' ? [...others, evt.date] : others };
        }
        return s;
      });
    };
    es.onerror = () => setTimeout(reload, 2000);
    return () => es.close();
  }, [reload, loadExecutors]);

  // Generate recurring occurrences for the whole visible month grid (6 weeks starting on Sunday)
  useEffect(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - first.getDay());
    const end = new Date(start);
    end.setDate(start.getDate() + 41);
    api.materialize(toISO(start), toISO(end)).then((r) => r.created && reload()).catch(() => {});
  }, [month, state?.recurrences?.length, reload]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const wrap = (fn, refresh = true) => async (...args) => {
    try {
      await fn(...args);
      if (refresh) await reload();
    } catch (e) {
      setToast(`⚠ ${e.message}`);
    }
  };

  const actions = {
    addTask: wrap((date, skillId, executor) => api.createTask({ date, skillId, executor })),
    updateTask: wrap((id, patch) => api.updateTask(id, patch)),
    deleteTask: wrap((id) => api.deleteTask(id)),
    reorder: wrap((date, ids) => api.reorder(date, ids)),
    copyDay: wrap(async (date, to) => { await api.copyDay(date, to); setToast(`Copied plan to ${to}`); }),
    runTask: wrap((id) => api.runTask(id), false),
    cancelTask: wrap((id) => api.cancelTask(id), false),
    runDay: wrap((date) => api.runDay(date), false),
    cancelDay: wrap((date) => api.cancelDay(date), false),
  };

  const saveSkill = wrap(async (s) => {
    if (s.id) await api.updateSkill(s.id, s);
    else await api.createSkill(s);
    setEditingSkill(null);
  });
  const deleteSkill = wrap(async (id) => { await api.deleteSkill(id); setEditingSkill(null); });
  const saveSettings = wrap(async (s) => { await api.updateSettings(s); setShowSettings(false); await Promise.all([loadExecutors(), reload()]); });
  // Opens the Systems editor, optionally scrolled to one system's variables
  const manageSystems = (id) => setShowSystems(typeof id === 'string' ? id : true);
  // Systems first (so new variables are declared), then the typed values go to .env
  const saveSystems = wrap(async (list, values = {}) => {
    await api.updateSystems(list);
    const n = Object.keys(values).length;
    if (n) await api.updateEnv(values);
    setShowSystems(false);
    setToast(n ? `🧩 Systems saved · 🔑 ${n} value${n > 1 ? 's' : ''} written to .env` : '🧩 Systems saved');
  });
  const importSkills = async (files) => {
    let ok = 0;
    for (const file of files) {
      const content = await file.text();
      try {
        await api.importSkill(file.name, content, false).catch((e) => {
          if (e.status === 409 && confirm(`${e.message}. Overwrite it?`)) return api.importSkill(file.name, content, true);
          if (e.status === 409) return Promise.reject(Object.assign(e, { skipped: true }));
          throw e;
        });
        ok++;
      } catch (e) {
        if (!e.skipped) setToast(`⚠ ${file.name}: ${e.message}`);
      }
    }
    if (ok) setToast(`📄 Imported ${ok} skill${ok > 1 ? 's' : ''}`);
    await reload();
  };
  const saveRepeat = wrap(async ({ rule, executor }) => {
    if (repeating.recurrence) await api.updateRecurrence(repeating.recurrence.id, { rule, executor });
    else await api.createRecurrence({ fromTaskId: repeating.task.id, rule, executor });
    setRepeating(null);
    setToast('🔁 Repeat schedule saved');
  });
  const deleteRepeat = wrap(async (id) => { await api.deleteRecurrence(id); setRepeating(null); setToast('Stopped repeating'); });
  const openRepeat = (task) => {
    const recurrence = state.recurrences.find((r) => r.id === task.recurrenceId);
    setRepeating(recurrence ? { recurrence, task } : { task });
  };
  const toggleDryRun = async () => {
    const dryRun = !state.settings.dryRun;
    setState((s) => ({ ...s, settings: { ...s.settings, dryRun } }));
    try {
      const settings = await api.updateSettings({ dryRun });
      setState((s) => ({ ...s, settings }));
    } catch (e) {
      setToast(`⚠ ${e.message}`);
      reload();
    }
  };

  const systems = useMemo(() => buildSystems(state?.systems, state?.envStatus), [state?.systems, state?.envStatus]);
  const models = useMemo(() => buildModels(executors), [executors]);

  if (!state) return <div className="loading">Booting the office… ☕</div>;
  const isRunning = state.runningDates.includes(selected);

  return (
    <SystemsContext.Provider value={systems}>
    <ModelsContext.Provider value={models}>
    <div className="app">
      <header className="topbar">
        <h1>🗓️ Agent Calendar <small>skill orchestrator</small></h1>
        <div className="exec-status">
          {models.list.map((v) => (
            <span key={v.id} className="exec-pill" title={`${v.label} — ${v.available ? 'available' : v.reason ?? 'not available'}`}>
              <i style={{ background: v.available ? '#22c55e' : '#ef4444' }} />{v.short}
            </span>
          ))}
          <button className="ghost icon" onClick={() => loadExecutors(true)} title="Re-detect CLIs and API keys">⟳</button>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={!state.settings.dryRun}
          className={`mode-toggle ${state.settings.dryRun ? 'dry' : 'live'}`}
          onClick={toggleDryRun}
          title={state.settings.dryRun ? 'Dry run: runs are simulated. Click to execute for real.' : 'Live: runs execute for real. Click to simulate instead.'}
        >
          {state.settings.dryRun ? '🧪 Dry run' : '⚡ Live'}
        </button>
        <button onClick={() => setShowSettings(true)}>⚙ Settings</button>
      </header>

      <Office date={selected} tasks={state.tasks} skills={state.skills} settings={state.settings} isRunning={isRunning} />

      <main className="layout">
        <SkillLibrary recurrences={state.recurrences} onEditRecurrence={(recurrence) => setRepeating({ recurrence })} skills={state.skills} errors={state.skillFileErrors} secretReports={state.secretReports} onEdit={setEditingSkill} onNew={() => setEditingSkill({})} onImport={importSkills} onManageSystems={manageSystems} />
        <Calendar
          month={month}
          setMonth={setMonth}
          selected={selected}
          onSelect={setSelected}
          tasks={state.tasks}
          skills={state.skills}
          recurrences={state.recurrences}
          runningDates={state.runningDates}
          onDropSkill={(date, skillId) => { setSelected(date); actions.addTask(date, skillId); }}
          onDropTask={(date, taskId) => actions.updateTask(taskId, { date })}
        />
        <DayPanel date={selected} tasks={state.tasks} skills={state.skills} recurrences={state.recurrences} onRepeat={openRepeat} executors={executors} isRunning={isRunning} actions={actions} onManageSystems={manageSystems} />
      </main>

      {editingSkill && <SkillModal skill={editingSkill} executors={executors} onSave={saveSkill} onDelete={deleteSkill} onReveal={wrap((id) => api.revealSkill(id), false)} onClose={() => setEditingSkill(null)} onManageSystems={() => setShowSystems(true)} />}
      {showSettings && <SettingsModal settings={state.settings} executors={executors} envStatus={state.envStatus ?? {}} onSave={saveSettings} onClose={() => setShowSettings(false)} />}
      {showSystems && <SystemsModal skills={state.skills} executors={executors} envStatus={state.envStatus ?? {}} focusId={typeof showSystems === 'string' ? showSystems : null} onSave={saveSystems} onClose={() => setShowSystems(false)} />}
      {repeating && (
        <RepeatModal
          task={repeating.task}
          recurrence={repeating.recurrence}
          skill={state.skills.find((s) => s.id === (repeating.recurrence ?? repeating.task).skillId)}
          executors={executors}
          onSave={saveRepeat}
          onDelete={deleteRepeat}
          onClose={() => setRepeating(null)}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
    </ModelsContext.Provider>
    </SystemsContext.Provider>
  );
}

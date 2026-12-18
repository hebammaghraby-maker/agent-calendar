import React, { useEffect, useState } from 'react';
import { todayISO, useSystems } from './meta.js';
import { api } from './api.js';
import { DAY_NAMES, NTH_NAMES, defaultRule, normalizeRule, validateRule, occurrences, describe, addDays } from '../../shared/recurrence.js';

function Modal({ title, onClose, children }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <header className="panel-header"><h3>{title}</h3><button className="ghost" onClick={onClose}>✕</button></header>
        {children}
      </div>
    </div>
  );
}

export function SkillModal({ skill, executors, onSave, onDelete, onReveal, onClose, onManageSystems }) {
  const systems = useSystems();
  const fromFile = skill?.source === 'file';
  const [f, setF] = useState(() => {
    const first = systems.list[0];
    return { name: '', system: first?.id ?? '', description: '', prompt: '', command: '', defaultExecutor: first?.defaultExecutor ?? 'githubcopilot', ...skill };
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setSystem = (e) => {
    const sys = systems.get(e.target.value);
    // New skills follow the system's default model until the user picks one
    setF({ ...f, system: sys.id, ...(!skill?.id && !f.executorTouched && sys.defaultExecutor && { defaultExecutor: sys.defaultExecutor }) });
  };
  const systemOptions = systems.list.some((s) => s.id === f.system) ? systems.list : [...systems.list, systems.get(f.system)];
  return (
    <Modal title={fromFile ? 'Skill (from SKILL.md)' : skill?.id ? 'Edit skill' : 'New skill'} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); const { executorTouched, ...rest } = f; onSave(rest); }}>
        {fromFile && (
          <div className="file-note">📄 Loaded from <code>{skill.file}</code>. Edit that file; changes reload automatically.</div>
        )}
        <fieldset className="plain" disabled={fromFile}>
        <label>Name<input value={f.name} onChange={set('name')} required autoFocus /></label>
        <div className="row">
          <label>System
            <span className="inline-pick">
              <select value={f.system} onChange={setSystem}>
                {systemOptions.map((s) => <option key={s.id} value={s.id}>{s.icon} {s.label}</option>)}
              </select>
              {!fromFile && onManageSystems && <button type="button" className="icon" onClick={onManageSystems} title="Add or edit systems">＋</button>}
            </span>
          </label>
          <label>Default execution model
            <select value={f.defaultExecutor} onChange={(e) => setF({ ...f, defaultExecutor: e.target.value, executorTouched: true })}>
              {Object.entries(executors).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
            </select>
          </label>
        </div>
        <label>Description<input value={f.description} onChange={set('description')} /></label>
        <label>Agent prompt <small>(sent to Copilot / Codex / CoCo)</small>
          <textarea rows={fromFile ? 10 : 4} value={f.prompt} onChange={set('prompt')} />
        </label>
        <label>Local shell command <small>(used by the Local executor)</small>
          <textarea rows={2} className="mono" value={f.command} onChange={set('command')} />
        </label>
        </fieldset>
        {fromFile ? (
          <footer className="modal-actions">
            <button type="button" onClick={() => onReveal(skill.id)}>Show in Finder</button>
            <span className="spacer" />
            <button type="button" className="primary" onClick={onClose}>Close</button>
          </footer>
        ) : (
        <footer className="modal-actions">
          {skill?.id && <button type="button" className="danger" onClick={() => confirm(`Delete "${skill.name}" and its scheduled tasks?`) && onDelete(skill.id)}>Delete</button>}
          <span className="spacer" />
          <button type="button" className="ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">Save</button>
        </footer>
        )}
      </form>
    </Modal>
  );
}

const toRow = ([id, m], i) => ({ ...m, id, args: m.args.join('\n'), env: (m.env ?? []).map(withKey), _k: `m${i}`, _open: false });

const KIND_HINT = {
  cli: <>Runs the binary with these arguments, one per line, with no shell in between. Placeholders: <code>{'{prompt}'}</code> <code>{'{command}'}</code> <code>{'{workdir}'}</code> <code>{'{date}'}</code> <code>{'{system}'}</code> <code>{'{skill}'}</code> <code>{'{skilldir}'}</code>.</>,
  agent: <>Built-in agent with <code>run_command</code>, <code>read_file</code> and <code>list_dir</code> tools. Options: <code>--model</code>, <code>--allow "python3 *"</code> (shell commands it may run; none by default), <code>--max-turns</code>,
    Ollama: <code>--host</code> <code>--ctx</code>; any OpenAI-compatible API: <code>--provider openai</code> <code>--base-url</code> <code>--key-var</code> (the .env variable holding the key). Skills can override these with <code>executor_args.&lt;model id&gt;</code>.</>,
};

export function SettingsModal({ settings, executors, envStatus = {}, onSave, onClose }) {
  const [f, setF] = useState(() => ({ ...settings }));
  const [rows, setRows] = useState(() => Object.entries(settings.executors).map(toRow));
  const [templates, setTemplates] = useState([]);
  const [tpl, setTpl] = useState('');
  const [seq, setSeq] = useState(rows.length);
  useEffect(() => {
    api.modelTemplates().then(setTemplates, () => {});
  }, []);
  const update = (k, patch) => setRows((rs) => rs.map((r) => (r._k === k ? { ...r, ...patch } : r)));
  const add = () => {
    const t = templates.find((x) => x.id === tpl);
    if (!t) return;
    const { id, note, ...rest } = t;
    const taken = (r) => r.id === id || r.label.toLowerCase() === t.label.toLowerCase();
    const n = rows.filter((r) => r.id?.startsWith(id) || r.label.startsWith(t.label)).length;
    const row = {
      ...structuredClone(rest),
      ...(rows.some(taken) ? { label: `${t.label} ${n + 1}`, short: `${t.short} ${n + 1}` } : { id }),
      args: t.args.join('\n'),
      env: t.env.map(withKey),
      _note: note,
      _new: true,
      _k: `m${seq}`,
      _open: t.env.length > 0,
    };
    setRows((rs) => [...rs, row]);
    setSeq((x) => x + 1);
    setTpl('');
    setTimeout(() => document.getElementById(`model-${row._k}`)?.scrollIntoView({ block: 'center' }), 0);
  };
  const submit = (e) => {
    e.preventDefault();
    const envValues = {};
    onSave({
      dryRun: f.dryRun,
      parallelBySystem: f.parallelBySystem,
      stopOnFailure: f.stopOnFailure,
      workdir: f.workdir,
      timeoutSec: Number(f.timeoutSec) || 900,
      executors: rows.map((r) => ({
        ...(r.id && { id: r.id }),
        label: r.label,
        short: r.short,
        color: r.color,
        kind: r.kind,
        bin: r.kind === 'cli' ? r.bin : r.bin ?? '',
        args: r.args.split('\n').filter((a) => a.length),
        env: r.env.filter((v) => v.name).map(({ _k, value, ...v }) => {
          if (value) envValues[v.name] = value;
          return v;
        }),
      })),
      envValues,
    });
  };
  return (
    <Modal title="Orchestrator settings" onClose={onClose}>
      <form className="form" onSubmit={submit} autoComplete="off">
        <div className="row checks">
          <label className="check"><input type="checkbox" checked={f.dryRun} onChange={(e) => setF({ ...f, dryRun: e.target.checked })} /> Dry run (simulate everything)</label>
          <label className="check"><input type="checkbox" checked={f.parallelBySystem} onChange={(e) => setF({ ...f, parallelBySystem: e.target.checked })} /> Run systems in parallel</label>
          <label className="check"><input type="checkbox" checked={f.stopOnFailure} onChange={(e) => setF({ ...f, stopOnFailure: e.target.checked })} /> Stop day on first failure</label>
        </div>
        <div className="row">
          <label>Working directory<input className="mono" placeholder="(server cwd)" value={f.workdir} onChange={(e) => setF({ ...f, workdir: e.target.value })} /></label>
          <label style={{ maxWidth: 140 }}>Timeout (s)<input type="number" min={10} value={f.timeoutSec} onChange={(e) => setF({ ...f, timeoutSec: e.target.value })} /></label>
        </div>
        <h4>Execution models</h4>
        <p className="hint">
          Each model is either a <b>CLI</b> agent the app launches (Copilot, Codex, Gemini CLI, Claude Code…) or the <b>built-in agent</b> talking to Ollama or any
          OpenAI-compatible API (OpenAI, Gemini, Anthropic, Meta, OpenRouter…). Add one from a template, put its API key under <b>🔑 Variables</b>, and Save.
          A model can only be removed once no skill, task, schedule or system uses it.
        </p>
        <div className="row add-model">
          <select value={tpl} onChange={(e) => setTpl(e.target.value)} aria-label="Model template">
            <option value="">Choose a template…</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <button type="button" disabled={!tpl} onClick={add}>＋ Add model</button>
        </div>
        {rows.map((r) => {
          const live = executors[r.id];
          const note = r._note ?? templates.find((t) => t.id === r.id)?.note;
          const dot = r._new || !live ? '#cbd5e1' : live.available ? '#22c55e' : '#ef4444';
          return (
            <fieldset key={r._k} id={`model-${r._k}`} className="exec-fieldset" style={{ borderColor: r.color }}>
              <legend>
                <i className="avail" style={{ background: dot }} title={r._new || !live ? 'checked after saving' : live.available ? 'ready' : live.reason} />
                {r.label || 'New model'} {r.id && <small className="muted"><code>{r.id}</code>{r.builtin && ' · built-in'}</small>}
              </legend>
              <div className="row">
                <label>Name<input value={r.label} required onChange={(e) => update(r._k, { label: e.target.value })} /></label>
                <label style={{ maxWidth: 120 }}>Short name<input value={r.short} maxLength={16} onChange={(e) => update(r._k, { short: e.target.value })} /></label>
                <label className="sys-color">Colour<input type="color" value={r.color} onChange={(e) => update(r._k, { color: e.target.value })} /></label>
                <label style={{ maxWidth: 150 }}>Type
                  <select value={r.kind} disabled={r.builtin} onChange={(e) => update(r._k, { kind: e.target.value })}>
                    <option value="cli">CLI agent</option>
                    <option value="agent">Built-in agent</option>
                  </select>
                </label>
                {!r.builtin && <div className="sys-btns"><button type="button" className="icon" onClick={() => setRows((rs) => rs.filter((x) => x._k !== r._k))} title="Remove">✕</button></div>}
              </div>
              <div className="row">
                {r.kind === 'cli' && <label style={{ maxWidth: 160 }}>Binary<input className="mono" required value={r.bin} onChange={(e) => update(r._k, { bin: e.target.value })} /></label>}
                <label>{r.kind === 'cli' ? 'Arguments' : 'Agent options'}<textarea className="mono" rows={r.kind === 'agent' ? 6 : 3} value={r.args} onChange={(e) => update(r._k, { args: e.target.value })} /></label>
              </div>
              <p className="hint">{KIND_HINT[r.kind]}{note && <><br />ℹ {note}</>}</p>
              {!r.builtin || r.env.length ? <SystemVars owner="model" row={r} status={envStatus} onChange={(env) => update(r._k, { env })} onToggle={() => update(r._k, { _open: !r._open })} /> : null}
            </fieldset>
          );
        })}
        <footer className="modal-actions">
          <button type="button" className="ghost" onClick={() => confirm('Reset the built-in models (Copilot, Codex, CoCo, Local AI, Local shell) to their default commands? Models you added are kept.') && onSave({ resetExecutors: true })}>Reset built-ins</button>
          <span className="spacer" />
          <button type="button" className="ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">Save</button>
        </footer>
      </form>
    </Modal>
  );
}

const NEW_COLORS = ['#0f766e', '#be123c', '#7c3aed', '#b45309', '#0369a1', '#4d7c0f', '#c026d3', '#475569'];

let varSeq = 0;
const withKey = (v) => ({ ...v, _k: `v${varSeq++}` });
const VAR_STATUS = {
  typed: { icon: '✎', cls: 'ok', title: 'Will be written to .env when you save' },
  set: { icon: '✓', cls: 'ok', title: 'Set in .env' },
  environment: { icon: '✓', cls: 'ok', title: "Set in the server's own environment, which takes precedence over .env" },
  missing: { icon: '○', cls: 'missing', title: 'Not set' },
};

/** The 🔑 Variables section of one system: what it needs in .env, with values typed here written on save. */
function SystemVars({ row, status, onChange, onToggle, owner = 'system' }) {
  const [fresh, setFresh] = useState({});
  const [checked, setChecked] = useState(null);
  const [busy, setBusy] = useState(false);
  const vars = row.env;
  const st = (v) => (v.value ? 'typed' : fresh[v.name] ?? status[v.name] ?? 'missing');
  const required = vars.filter((v) => v.required && v.name);
  const ready = required.filter((v) => st(v) !== 'missing').length;
  const setVar = (k, patch) => onChange(vars.map((v) => (v._k === k ? { ...v, ...patch } : v)));
  const suggest = async () => {
    setBusy(true);
    try {
      const { vars: list } = await api.suggestEnv(row.label || 'System');
      onChange([...vars, ...list.filter((x) => !vars.some((v) => v.name === x.name)).map(withKey)]);
    } finally {
      setBusy(false);
    }
  };
  const check = async () => {
    setBusy(true);
    try {
      const res = await api.envStatus(vars.map((v) => v.name).filter(Boolean));
      setFresh(res);
      setChecked(required.filter((v) => !v.value && res[v.name] === 'missing').map((v) => v.name));
    } finally {
      setBusy(false);
    }
  };
  const summary = !vars.length ? 'none yet' : required.length ? `${ready}/${required.length} required set` : `${vars.length} optional`;
  return (
    <div className="sys-env">
      <button type="button" className={`sys-env-toggle ${required.length && ready < required.length ? 'warn' : ''}`} aria-expanded={!!row._open} onClick={onToggle}>
        {row._open ? '▾' : '▸'} 🔑 Variables <small>{summary}</small>
      </button>
      {row._open && (
        <div className="sys-env-body">
          <p className="hint">
            {owner === 'model' ? 'API keys and settings this model needs in' : "What this system's skills read from"} <code>.env</code>. Values you type are written to <code>.env</code> when you save and are never shown again;
            the names (with hints) are also added to <code>.env.example</code> for your teammates.
          </p>
          {vars.map((v) => {
            const s = VAR_STATUS[st(v)];
            const saved = st(v) === 'set' || st(v) === 'environment';
            return (
              <div key={v._k} className="var-row">
                <input
                  className="var-name"
                  value={v.name}
                  placeholder="NAME"
                  aria-label="Variable name"
                  onChange={(e) => setVar(v._k, { name: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })}
                />
                <input
                  className="var-value"
                  type={v.secret ? 'password' : 'text'}
                  autoComplete={v.secret ? 'new-password' : 'off'}
                  value={v.value ?? ''}
                  aria-label={`Value for ${v.name || 'variable'}`}
                  placeholder={saved ? (st(v) === 'environment' ? 'set in environment' : 'saved in .env · type to replace') : v.required ? 'value (required)' : 'value (optional)'}
                  onChange={(e) => setVar(v._k, { value: e.target.value })}
                />
                <span className={`var-status ${s.cls}`} title={s.title}>{s.icon}</span>
                <label className="var-flag" title="Skills can't run properly without it; you'll be warned before runs"><input type="checkbox" checked={v.required} onChange={(e) => setVar(v._k, { required: e.target.checked })} />req</label>
                <label className="var-flag" title="Secret: masked here and in run logs"><input type="checkbox" checked={v.secret} onChange={(e) => setVar(v._k, { secret: e.target.checked })} />🔒</label>
                <button type="button" className="icon" title="Remove (the line stays in .env)" onClick={() => onChange(vars.filter((x) => x._k !== v._k))}>✕</button>
                <input className="var-hint" value={v.hint ?? ''} placeholder="Hint, e.g. where to get it" aria-label={`Hint for ${v.name || 'variable'}`} onChange={(e) => setVar(v._k, { hint: e.target.value })} />
              </div>
            );
          })}
          <div className="row sys-env-actions">
            <button type="button" onClick={() => onChange([...vars, withKey({ name: '', hint: '', secret: false, required: true })])}>＋ Variable</button>
            {owner === 'system' && <button type="button" disabled={busy} onClick={suggest} title="Add the usual variables for this kind of system">✨ Suggest</button>}
            <button type="button" disabled={busy || !vars.length} onClick={check} title="Check which required variables still have no value">✓ Check</button>
            {checked && (
              <span className={checked.length ? 'check-bad' : 'check-ok'} role="status">
                {checked.length ? `⚠ Missing: ${checked.join(', ')}` : '✓ All required variables are set'}
                {vars.some((v) => v.value) && ' (typed values count once saved)'}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Add, edit, reorder and remove systems, and onboard their .env variables. The whole list is saved at once. */
export function SystemsModal({ skills, executors, envStatus = {}, focusId, onSave, onClose }) {
  const systems = useSystems();
  const [rows, setRows] = useState(() => systems.list.map((s, i) => ({
    ...s,
    keywords: (s.keywords ?? []).join(', '),
    env: (s.env ?? []).map(withKey),
    _k: i,
    _open: s.id === focusId,
  })));
  const [keySeq, setKeySeq] = useState(systems.list.length);
  useEffect(() => {
    if (focusId) document.getElementById(`sys-${focusId}`)?.scrollIntoView({ block: 'center' });
  }, [focusId]);
  const counts = Object.fromEntries(Object.entries(Object.groupBy(skills, (s) => s.system)).map(([k, v]) => [k, v.length]));
  const update = (k, patch) => setRows((rs) => rs.map((r) => (r._k === k ? { ...r, ...patch } : r)));
  const move = (i, dir) => setRows((rs) => {
    const next = [...rs];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    return next;
  });
  const add = () => {
    setRows((rs) => [...rs, { label: '', icon: '🧩', color: NEW_COLORS[rs.length % NEW_COLORS.length], defaultExecutor: 'githubcopilot', keywords: '', env: [], _k: keySeq, _open: true }]);
    setKeySeq((n) => n + 1);
  };
  // New systems get their usual variables as soon as they're named (Jira → JIRA_URL, JIRA_EMAIL, JIRA_API_TOKEN)
  const autoSuggest = async (r) => {
    if (r.id || !r.label.trim() || r.env.length) return;
    try {
      const { vars } = await api.suggestEnv(r.label.trim());
      setRows((rs) => rs.map((x) => (x._k === r._k && !x.env.length ? { ...x, env: vars.map(withKey), _open: true } : x)));
    } catch { /* suggestions are optional */ }
  };
  const submit = (e) => {
    e.preventDefault();
    const values = {};
    const list = rows.map(({ _k, _open, accent, missing, ...r }) => ({
      ...r,
      keywords: r.keywords.split(',').map((w) => w.trim()).filter(Boolean),
      env: r.env.filter((v) => v.name).map(({ _k: _, value, ...v }) => {
        if (value) values[v.name] = value;
        return v;
      }),
    }));
    onSave(list, values);
  };
  return (
    <Modal title="Systems" onClose={onClose}>
      <form className="form" onSubmit={submit} autoComplete="off">
        <p className="hint">
          Each system gets a desk in the office and a group in the skill library. To onboard one: <b>＋ Add system</b>, give it a name
          (well-known systems get their usual variables), fill in the values under <b>🔑 Variables</b>, then <b>✓ Check</b> and <b>Save</b>.
          In a SKILL.md, set <code>system:</code> to the id or name; a new name adds the system automatically.
          Keywords pick the system for SKILL.md files that leave <code>system:</code> out. A system can only be removed once no skills use it.
        </p>
        {rows.map((r, i) => (
          <fieldset key={r._k} id={r.id ? `sys-${r.id}` : undefined} className="system-row" style={{ borderLeftColor: r.color }}>
            <div className="row">
              <label className="sys-icon">Icon<input value={r.icon} onChange={(e) => update(r._k, { icon: e.target.value })} aria-label="Icon" /></label>
              <label>Name
                <input value={r.label} required autoFocus={!r.id && i === rows.length - 1} placeholder="e.g. Jira" onChange={(e) => update(r._k, { label: e.target.value })} onBlur={() => autoSuggest(r)} />
              </label>
              <label className="sys-color">Colour<input type="color" value={r.color} onChange={(e) => update(r._k, { color: e.target.value })} /></label>
              <label style={{ maxWidth: 170 }}>Default model
                <select value={r.defaultExecutor} onChange={(e) => update(r._k, { defaultExecutor: e.target.value })}>
                  {Object.entries(executors).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
                </select>
              </label>
              <div className="sys-btns">
                <button type="button" className="icon" disabled={i === 0} onClick={() => move(i, -1)} title="Move up (desk order)">↑</button>
                <button type="button" className="icon" disabled={i === rows.length - 1} onClick={() => move(i, 1)} title="Move down">↓</button>
                <button
                  type="button"
                  className="icon"
                  disabled={rows.length === 1}
                  onClick={() => setRows((rs) => rs.filter((x) => x._k !== r._k))}
                  title={counts[r.id] ? `Used by ${counts[r.id]} skill(s); saving will fail unless they move` : 'Remove'}
                >✕</button>
              </div>
            </div>
            <label>Keywords <small>comma-separated, for SKILL.md files without <code>system:</code></small>
              <input value={r.keywords} placeholder="e.g. ticket, sprint, epic" onChange={(e) => update(r._k, { keywords: e.target.value })} />
            </label>
            <SystemVars row={r} status={envStatus} onChange={(env) => update(r._k, { env })} onToggle={() => update(r._k, { _open: !r._open })} />
            <small className="muted">
              {r.id ? <>id <code>{r.id}</code> · </> : 'new · '}
              {counts[r.id] ? `${counts[r.id]} skill${counts[r.id] > 1 ? 's' : ''}` : 'no skills yet'}
            </small>
          </fieldset>
        ))}
        <footer className="modal-actions">
          <button type="button" onClick={add}>＋ Add system</button>
          <span className="spacer" />
          <button type="button" className="ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">Save</button>
        </footer>
      </form>
    </Modal>
  );
}

const FREQ_LABELS = {
  daily: 'Daily / every N days',
  weekdays: 'Every weekday (Mon–Fri)',
  weekly: 'Weekly on chosen days',
  monthly_date: 'Monthly on a date',
  monthly_nth: 'Monthly on the nth weekday',
};
const UNIT = { daily: 'day', weekly: 'week', monthly_date: 'month', monthly_nth: 'month' };

/** Create or edit a recurring schedule. `recurrence` is set when editing; otherwise `task` seeds it. */
export function RepeatModal({ task, recurrence, skill, executors, onSave, onDelete, onClose }) {
  const [rule, setRule] = useState(() => recurrence?.rule ?? defaultRule('weekly', task.date));
  const [executor, setExecutor] = useState(recurrence?.executor ?? task.executor);
  const set = (patch) => setRule((r) => ({ ...r, ...patch }));
  const changeFreq = (freq) => {
    const base = defaultRule(freq, rule.start);
    setRule({ ...base, end: rule.end, interval: freq === 'weekdays' ? undefined : rule.interval ?? 1 });
  };
  const toggleDay = (d) => set({ weekdays: rule.weekdays.includes(d) ? rule.weekdays.filter((x) => x !== d) : [...rule.weekdays, d].sort((a, b) => a - b) });
  const clean = normalizeRule({ ...rule, interval: Number(rule.interval) || 1 });
  const error = validateRule(clean);
  const preview = error ? [] : occurrences(clean, clean.start > todayISO() ? clean.start : todayISO(), addDays(todayISO(), 400)).slice(0, 6);

  return (
    <Modal title={recurrence ? 'Edit repeat schedule' : 'Repeat this task'} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (!error) onSave({ rule: clean, executor }); }}>
        <div className="file-note">🔁 <b>{skill?.name ?? '(deleted skill)'}</b> — occurrences appear on the calendar as normal tasks. Nothing runs automatically; use ▶ or <b>Run day</b>.</div>
        <div className="row">
          <label>Repeats
            <select value={rule.freq} onChange={(e) => changeFreq(e.target.value)}>
              {Object.entries(FREQ_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {rule.freq !== 'weekdays' && (
            <label style={{ maxWidth: 150 }}>Every
              <span className="inline">
                <input type="number" min={1} max={365} value={rule.interval ?? 1} onChange={(e) => set({ interval: e.target.value })} />
                {UNIT[rule.freq]}{Number(rule.interval) > 1 ? 's' : ''}
              </span>
            </label>
          )}
          <label style={{ maxWidth: 150 }}>Model
            <select value={executor} onChange={(e) => setExecutor(e.target.value)}>
              {Object.entries(executors).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
            </select>
          </label>
        </div>
        {rule.freq === 'weekly' && (
          <div className="weekday-picker" role="group" aria-label="Days of the week">
            {DAY_NAMES.map((n, d) => (
              <label key={n} className={`day-toggle ${rule.weekdays.includes(d) ? 'on' : ''}`}>
                <input type="checkbox" checked={rule.weekdays.includes(d)} onChange={() => toggleDay(d)} />{n.slice(0, 3)}
              </label>
            ))}
          </div>
        )}
        {rule.freq === 'monthly_date' && (
          <label style={{ maxWidth: 220 }}>Day of month
            <input type="number" min={1} max={31} value={rule.monthDay} onChange={(e) => set({ monthDay: Number(e.target.value) })} />
            <small>29–31 fall on the last day in shorter months</small>
          </label>
        )}
        {rule.freq === 'monthly_nth' && (
          <div className="row">
            <label>On the
              <select value={rule.nth} onChange={(e) => set({ nth: Number(e.target.value) })}>
                {[1, 2, 3, 4, -1].map((n) => <option key={n} value={n}>{NTH_NAMES[n]}</option>)}
              </select>
            </label>
            <label>Weekday
              <select value={rule.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>
                {DAY_NAMES.map((n, d) => <option key={n} value={d}>{n}</option>)}
              </select>
            </label>
          </div>
        )}
        <div className="row">
          <label>Starts<input type="date" value={rule.start} onChange={(e) => e.target.value && set({ start: e.target.value })} required /></label>
          <label>Ends <small>(optional)</small><input type="date" value={rule.end ?? ''} min={rule.start} onChange={(e) => set({ end: e.target.value || null })} /></label>
        </div>
        <div className="repeat-preview">
          {error ? <span className="err">⚠ {error}</span> : <>
            <b>{describe(clean)}</b>
            <span>Next: {preview.length ? preview.map((d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })).join(' · ') : 'no upcoming dates'}</span>
          </>}
        </div>
        {recurrence && <p className="hint">Saving re-plans upcoming occurrences that haven't run yet. Past and completed runs are kept.</p>}
        <footer className="modal-actions">
          {recurrence && <button type="button" className="danger" onClick={() => confirm('Stop repeating? Upcoming occurrences that have not run are removed; past runs are kept.') && onDelete(recurrence.id)}>Stop repeating</button>}
          <span className="spacer" />
          <button type="button" className="ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={!!error}>Save</button>
        </footer>
      </form>
    </Modal>
  );
}

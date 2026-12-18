import React, { useRef, useState } from 'react';
import { useModels, useSystems } from './meta.js';
import { describe } from '../../shared/recurrence.js';

const hasFiles = (e) => [...e.dataTransfer.types].includes('Files');

export default function SkillLibrary({ skills, recurrences = [], onEditRecurrence, errors, secretReports = [], onEdit, onNew, onImport, onManageSystems }) {
  const systems = useSystems();
  const models = useModels();
  const skillsById = Object.fromEntries(skills.map((s) => [s.id, s]));
  const groups = Object.groupBy(skills, (s) => s.system);
  const systemIds = [...new Set([...systems.list.map((s) => s.id), ...Object.keys(groups)])];
  const [dropping, setDropping] = useState(false);
  const [dismissed, setDismissed] = useState(() => new Set());
  const secrets = secretReports.filter((r) => !dismissed.has(r.at + r.skill));
  const input = useRef(null);
  const importFiles = (files) => {
    const md = [...files].filter((f) => /\.md$/i.test(f.name));
    if (md.length) onImport(md);
  };
  return (
    <aside
      className={`panel library ${dropping ? 'file-drop' : ''}`}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false); }}
      onDrop={(e) => { if (hasFiles(e)) { e.preventDefault(); setDropping(false); importFiles(e.dataTransfer.files); } }}
    >
      <header className="panel-header">
        <h3>Skill library</h3>
        <div className="row-btns">
          <button onClick={onManageSystems} title="Systems: add, edit or remove">🧩</button>
          <button onClick={() => input.current.click()} title="Import SKILL.md files">⬆ .md</button>
          <button onClick={onNew}>+ New</button>
        </div>
        <input ref={input} type="file" accept=".md,text/markdown" multiple hidden onChange={(e) => { importFiles(e.target.files); e.target.value = ''; }} />
      </header>
      <p className="hint">Drag a skill onto a calendar day to schedule it. Drop <code>SKILL.md</code> files here to import them.</p>
      {errors?.length > 0 && (
        <div className="skill-errors">
          {errors.map((e) => <div key={e.file} title={e.error}>⚠ <b>{e.file}</b>: {e.error}</div>)}
        </div>
      )}
      {secrets.length > 0 && (
        <div className="secret-notes">
          {secrets.map((r) => (
            <div key={r.at + r.skill}>
              <button className="close" title="Dismiss" onClick={() => setDismissed((d) => new Set(d).add(r.at + r.skill))}>×</button>
              {r.moved.length > 0 && (
                <div title={r.backup ? `Originals backed up to ${r.backup}` : ''}>
                  🔒 <b>{r.skill}</b>: moved {r.moved.map((m) => <code key={m.var}>{m.var}</code>).reduce((a, b) => [a, ', ', b])} to <code>.env</code>
                </div>
              )}
              {r.manual.map((m) => <div key={m.var + m.file} className="warn">⚠ {m.file}: couldn't rewrite <code>{m.var}</code> automatically. Replace the value with the .env reference by hand.</div>)}
              {r.notes.map((n) => <div key={n} className="muted">{n}</div>)}
            </div>
          ))}
        </div>
      )}
      {systemIds.map((sys) => {
        const meta = systems.get(sys);
        return (
        <div key={sys} className="skill-group">
          <h4 style={{ color: meta.color }}>
            {meta.icon} {meta.label}
            {meta.missing?.length > 0 && (
              <button type="button" className="key-warn" onClick={() => onManageSystems(meta.id)} title={`Not set in .env: ${meta.missing.join(', ')}. Click to set up.`}>🔑 setup</button>
            )}
          </h4>
          {(groups[sys] || []).map((s) => (
            <div
              key={s.id}
              className="skill-card"
              draggable
              onDragStart={(e) => e.dataTransfer.setData('application/x-skill', s.id)}
              onClick={() => onEdit(s)}
              title={s.source === 'file' ? `${s.file}\n${s.description}` : s.description}
              style={{ borderLeftColor: meta.color }}
            >
              <span>{s.source === 'file' && <span className="file-badge" title="Loaded from SKILL.md">📄</span>}{s.name}</span>
              <span className="exec-tag" style={{ background: models.get(s.defaultExecutor).color }}>{models.get(s.defaultExecutor).short}</span>
            </div>
          ))}
          {!groups[sys]?.length && <div className="empty">No skills yet</div>}
        </div>
        );
      })}
      <button className="add-system" onClick={onManageSystems}>🧩 Add or edit systems…</button>
      {recurrences.length > 0 && (
        <div className="skill-group">
          <h4>🔁 Repeating</h4>
          {recurrences.map((r) => {
            const sk = skillsById[r.skillId];
            return (
              <div key={r.id} className="skill-card repeat-card" onClick={() => onEditRecurrence(r)} title="Edit schedule" style={{ borderLeftColor: systems.get(sk?.system).color }}>
                <span>{sk?.name ?? '(missing skill)'}<small>{describe(r.rule)}</small></span>
                <span className="exec-tag" style={{ background: models.get(r.executor).color }}>{models.get(r.executor).short}</span>
              </div>
            );
          })}
        </div>
      )}
      {dropping && <div className="drop-overlay">📄 Drop SKILL.md files to import</div>}
    </aside>
  );
}

import React, { useEffect, useState } from 'react';
import { useModels, useSystems } from './meta.js';

const PER_ROW = 4;
const ROW_GAP = 210;

/** Desks wrap into rows of four, each row centred under the window. */
function deskLayout(ids) {
  return ids.map((id, i) => {
    const row = Math.floor(i / PER_ROW);
    const inRow = Math.min(PER_ROW, ids.length - row * PER_ROW);
    return { id, x: 535 - (inRow - 1) * 95 + (i % PER_ROW) * 190, y: 300 + row * ROW_GAP };
  });
}

function deskState(tasks, skillsById, system) {
  const mine = tasks.filter((t) => skillsById[t.skillId]?.system === system);
  const running = mine.find((t) => t.status === 'running');
  if (running) return { mood: 'working', task: running };
  const queued = mine.find((t) => t.status === 'queued');
  if (queued) return { mood: 'waiting', task: queued };
  const failed = mine.find((t) => t.status === 'failed');
  if (failed) return { mood: 'failed', task: failed };
  if (mine.length && mine.every((t) => t.status === 'success')) return { mood: 'success', task: mine.at(-1) };
  if (mine.length) return { mood: 'ready', task: mine[0], count: mine.length };
  return { mood: 'idle' };
}

const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function bubbleText(st, skillsById) {
  const name = st.task ? skillsById[st.task.skillId]?.name ?? '' : '';
  switch (st.mood) {
    case 'working': return `⚙️ ${trunc(name, 20)}`;
    case 'waiting': return `⏳ Next: ${trunc(name, 16)}`;
    case 'failed': return `😱 ${trunc(name, 18)} failed`;
    case 'success': return '✅ All done!';
    case 'ready': return `📋 ${st.count} task${st.count > 1 ? 's' : ''} today`;
    default: return null;
  }
}

function Monitor({ mood, color }) {
  return (
    <g>
      <rect x={-34} y={-62} width={68} height={46} rx={4} fill="#1f2937" />
      <rect x={-30} y={-58} width={60} height={38} rx={2} fill={mood === 'failed' ? '#3b0d0d' : '#0b1220'} />
      {mood === 'working' && (
        <g className="code-scroll" clipPath="url(#screenClip)">
          {Array.from({ length: 10 }).map((_, i) => (
            <rect key={i} x={-26 + (i % 3) * 4} y={-54 + i * 6} width={14 + ((i * 7) % 28)} height={2.5} rx={1} fill={i % 2 ? color : '#94a3b8'} opacity={0.9} />
          ))}
        </g>
      )}
      {mood === 'success' && <path d="M-12 -40 l8 8 l16 -16" stroke="#22c55e" strokeWidth={5} fill="none" strokeLinecap="round" />}
      {mood === 'failed' && <text x={0} y={-30} textAnchor="middle" fontSize={22} fill="#ef4444" fontWeight="bold">✕</text>}
      {(mood === 'idle' || mood === 'ready' || mood === 'waiting') && (
        <circle className="screensaver" cx={0} cy={-39} r={5} fill={color} opacity={0.8} />
      )}
      <rect x={-6} y={-16} width={12} height={8} fill="#374151" />
      <rect x={-16} y={-9} width={32} height={4} rx={2} fill="#374151" />
    </g>
  );
}

function Character({ mood, shirt, hat }) {
  const mouth = {
    working: <ellipse cx={0} cy={-93} rx={3} ry={2.5} fill="#7c2d12" />,
    success: <path d="M-6 -95 q6 7 12 0" stroke="#7c2d12" strokeWidth={2} fill="none" strokeLinecap="round" />,
    failed: <path d="M-6 -91 q6 -6 12 0" stroke="#7c2d12" strokeWidth={2} fill="none" strokeLinecap="round" />,
  }[mood] ?? <line x1={-5} y1={-93} x2={5} y2={-93} stroke="#7c2d12" strokeWidth={2} strokeLinecap="round" />;
  return (
    <g className={`agent mood-${mood}`}>
      {/* chair */}
      <rect x={-22} y={-92} width={44} height={56} rx={10} fill="#334155" />
      <rect x={-3} y={-36} width={6} height={22} fill="#475569" />
      <rect x={-18} y={-16} width={36} height={5} rx={2} fill="#475569" />
      {/* body */}
      <path d="M-18 -40 q0 -34 18 -34 q18 0 18 34 z" fill={shirt} />
      {/* head */}
      <g className="head">
        <circle cx={0} cy={-100} r={16} fill="#f5d0a9" />
        <path d="M-16 -104 q2 -18 16 -18 q14 0 16 18 q-8 -8 -16 -6 q-8 -2 -16 6z" fill="#3f2a1d" />
        {/* executor-coloured headset */}
        <path d="M-17 -100 a17 17 0 0 1 34 0" stroke={hat} strokeWidth={4} fill="none" />
        <rect x={-20} y={-104} width={6} height={10} rx={2} fill={hat} />
        <rect x={14} y={-104} width={6} height={10} rx={2} fill={hat} />
        <path d="M-17 -96 q-2 8 10 8" stroke={hat} strokeWidth={2} fill="none" />
        <g className="eyes">
          <circle cx={-6} cy={-101} r={2} fill="#111" />
          <circle cx={6} cy={-101} r={2} fill="#111" />
        </g>
        {mouth}
        {mood === 'failed' && <path d="M14 -112 q3 5 0 8 q-3 -3 0 -8z" fill="#60a5fa" className="sweat" />}
      </g>
      {/* arms */}
      <g className="arm arm-l"><rect x={-20} y={-62} width={7} height={22} rx={3} fill={shirt} transform="rotate(-25 -16 -62)" /></g>
      <g className="arm arm-r"><rect x={13} y={-62} width={7} height={22} rx={3} fill={shirt} transform="rotate(25 16 -62)" /></g>
    </g>
  );
}

function Desk({ meta, x, y, st, execColor, skillsById }) {
  const text = bubbleText(st, skillsById);
  return (
    <g transform={`translate(${x}, ${y})`}>
      <title>{meta.label}</title>
      <ellipse cx={0} cy={4} rx={92} ry={8} fill="#000" opacity={0.12} />
      <g transform="translate(0, -6)">
        <Character mood={st.mood} shirt={meta.color} hat={execColor} />
      </g>
      {/* desk */}
      <rect x={-90} y={-48} width={180} height={10} rx={3} fill="#a16207" />
      <rect x={-84} y={-38} width={8} height={38} fill="#854d0e" />
      <rect x={76} y={-38} width={8} height={38} fill="#854d0e" />
      <rect x={40} y={-38} width={36} height={28} fill="#92400e" />
      <g transform="translate(-54,-48)"><Monitor mood={st.mood} color={meta.accent} /></g>
      <rect x={-22} y={-54} width={44} height={5} rx={2} fill="#e5e7eb" className={st.mood === 'working' ? 'keyboard-active' : ''} />
      {/* mug */}
      <g transform="translate(62,-48)">
        <rect x={-6} y={-12} width={12} height={12} rx={2} fill="#f8fafc" />
        <path d="M6 -9 q5 0 5 4 q0 4 -5 4" stroke="#f8fafc" strokeWidth={2} fill="none" />
        {(st.mood === 'idle' || st.mood === 'ready') && <path className="steam" d="M-2 -14 q-3 -5 0 -9 q3 -4 0 -8" stroke="#cbd5e1" strokeWidth={1.5} fill="none" />}
      </g>
      {/* nameplate */}
      <rect x={-34} y={-30} width={68} height={14} rx={3} fill="#fef3c7" stroke="#b45309" />
      <text x={0} y={-20} textAnchor="middle" fontSize={9} fontWeight="700" fill="#78350f">{meta.icon} {trunc(meta.label, 11)}</text>
      {st.mood === 'idle' && <text className="zzz" x={22} y={-150} fontSize={14} fill="#64748b">z z z</text>}
      {st.mood === 'failed' && (
        <g className="smoke"><circle cx={10} cy={-125} r={7} fill="#9ca3af" opacity={0.6} /><circle cx={18} cy={-138} r={9} fill="#9ca3af" opacity={0.45} /></g>
      )}
      {st.mood === 'success' && (
        <g className="confetti">
          {['#f43f5e', '#facc15', '#22c55e', '#3b82f6', '#a855f7'].map((c, i) => (
            <rect key={c} x={-30 + i * 14} y={-160} width={4} height={7} fill={c} style={{ animationDelay: `${i * 0.15}s` }} />
          ))}
        </g>
      )}
      {text && (
        <g transform="translate(0,-178)"><g className={`bubble bubble-${st.mood}`}>
          <rect x={-78} y={-16} width={156} height={26} rx={13} fill="#fff" stroke="#cbd5e1" />
          <path d="M-6 10 l6 9 l6 -9z" fill="#fff" stroke="#cbd5e1" />
          <rect x={-5} y={8} width={10} height={3} fill="#fff" />
          <text x={0} y={2} textAnchor="middle" fontSize={11} fill="#0f172a">{text}</text>
        </g></g>
      )}
    </g>
  );
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const h = (now.getHours() % 12) * 30 + now.getMinutes() * 0.5;
  const m = now.getMinutes() * 6;
  const s = now.getSeconds() * 6;
  return (
    <g transform="translate(940,60)">
      <circle r={24} fill="#fff" stroke="#334155" strokeWidth={3} />
      {Array.from({ length: 12 }).map((_, i) => (
        <line key={i} x1={0} y1={-20} x2={0} y2={-17} stroke="#334155" strokeWidth={2} transform={`rotate(${i * 30})`} />
      ))}
      <line y2={-11} stroke="#0f172a" strokeWidth={3} strokeLinecap="round" transform={`rotate(${h})`} />
      <line y2={-17} stroke="#0f172a" strokeWidth={2} strokeLinecap="round" transform={`rotate(${m})`} />
      <line y2={-19} stroke="#ef4444" strokeWidth={1} transform={`rotate(${s})`} />
      <circle r={2} fill="#0f172a" />
    </g>
  );
}

export default function Office({ date, tasks, skills, settings, isRunning }) {
  const systems = useSystems();
  const models = useModels();
  const skillsById = Object.fromEntries(skills.map((s) => [s.id, s]));
  const dayTasks = tasks.filter((t) => t.date === date).sort((a, b) => a.order - b.order);
  const done = dayTasks.filter((t) => ['success', 'failed', 'cancelled'].includes(t.status)).length;
  const pct = dayTasks.length ? done / dayTasks.length : 0;
  const hour = new Date().getHours();
  const night = hour < 6 || hour >= 19;
  const deskIds = [...new Set([...systems.list.map((s) => s.id), ...dayTasks.map((t) => skillsById[t.skillId]?.system).filter(Boolean)])];
  const desks = deskLayout(deskIds);
  const height = 320 + (Math.ceil(deskIds.length / PER_ROW) - 1) * ROW_GAP;
  const wallPct = `${((250 / height) * 100).toFixed(2)}%`;

  return (
    <div className="office" style={{ background: `linear-gradient(#f1ede4 0 ${wallPct}, #d6c3a5 ${wallPct})` }}>
      <svg viewBox={`0 0 1000 ${height}`} style={{ maxHeight: height > 320 ? Math.round((300 * height * 0.85) / 320) : undefined }} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Office scene showing agents per system">
        <defs>
          <clipPath id="screenClip"><rect x={-30} y={-58} width={60} height={38} /></clipPath>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={night ? '#0f172a' : '#7dd3fc'} />
            <stop offset="1" stopColor={night ? '#312e81' : '#e0f2fe'} />
          </linearGradient>
          <pattern id="floor" width="40" height="20" patternUnits="userSpaceOnUse">
            <rect width="40" height="20" fill="#d6c3a5" />
            <path d="M0 20 H40 M20 0 V20" stroke="#c4ae8c" strokeWidth="1" />
          </pattern>
        </defs>
        {/* wall + floor */}
        <rect width={1000} height={250} fill="#f1ede4" />
        <rect y={236} width={1000} height={14} fill="#cbbfa8" />
        <rect y={250} width={1000} height={height - 250} fill="url(#floor)" />
        {/* window */}
        <g transform="translate(340,24)">
          <rect width={300} height={92} rx={4} fill="url(#sky)" stroke="#94a3b8" strokeWidth={5} />
          <line x1={150} y1={0} x2={150} y2={92} stroke="#94a3b8" strokeWidth={4} />
          {night
            ? <><circle cx={250} cy={26} r={11} fill="#fef9c3" /><circle cx={60} cy={20} r={1.5} fill="#fff" /><circle cx={110} cy={45} r={1.2} fill="#fff" /><circle cx={200} cy={60} r={1.4} fill="#fff" /></>
            : <><circle cx={250} cy={28} r={14} fill="#fde047" /><g className="cloud"><ellipse cx={70} cy={35} rx={26} ry={10} fill="#fff" /><ellipse cx={88} cy={28} rx={16} ry={10} fill="#fff" /></g></>}
          <g fill="#64748b" opacity={0.5}>
            <rect x={10} y={60} width={24} height={32} /><rect x={40} y={50} width={18} height={42} /><rect x={180} y={55} width={30} height={37} /><rect x={220} y={66} width={22} height={26} />
          </g>
        </g>
        <Clock />
        {/* whiteboard with day progress (the orchestrator's board) */}
        <g transform="translate(24,30)">
          <rect width={130} height={110} rx={4} fill="#fff" stroke="#94a3b8" strokeWidth={4} />
          <text x={65} y={20} textAnchor="middle" fontSize={11} fontWeight="700" fill="#1e293b">🗓️ {date}</text>
          <text x={65} y={38} textAnchor="middle" fontSize={10} fill="#475569">{dayTasks.length ? `${done}/${dayTasks.length} skills complete` : 'No skills scheduled'}</text>
          <rect x={12} y={46} width={106} height={10} rx={5} fill="#e2e8f0" />
          <rect x={12} y={46} width={106 * pct} height={10} rx={5} fill={isRunning ? '#3b82f6' : '#22c55e'} className={isRunning ? 'progress-running' : ''} />
          <text x={65} y={74} textAnchor="middle" fontSize={10} fill="#475569">{settings.dryRun ? '🧪 Dry-run mode' : '⚡ Live execution'}</text>
          <text x={65} y={90} textAnchor="middle" fontSize={10} fill="#475569">{settings.parallelBySystem ? '⇉ parallel by system' : '→ sequential'}</text>
          <rect x={30} y={110} width={4} height={30} fill="#94a3b8" /><rect x={96} y={110} width={4} height={30} fill="#94a3b8" />
        </g>
        {/* plant */}
        <g transform="translate(975,300)">
          <rect x={-12} y={-24} width={24} height={24} rx={3} fill="#b45309" />
          <g className="plant"><ellipse cx={-8} cy={-38} rx={7} ry={16} fill="#16a34a" transform="rotate(-20 -8 -38)" /><ellipse cx={8} cy={-40} rx={7} ry={18} fill="#22c55e" transform="rotate(18 8 -40)" /><ellipse cx={0} cy={-46} rx={6} ry={18} fill="#15803d" /></g>
        </g>
        {/* water cooler */}
        <g transform="translate(100,300)">
          <rect x={-14} y={-62} width={28} height={62} rx={3} fill="#e2e8f0" stroke="#94a3b8" />
          <rect x={-11} y={-96} width={22} height={34} rx={8} fill="#93c5fd" opacity={0.8} />
          <rect x={-4} y={-44} width={8} height={4} fill="#3b82f6" />
        </g>
        {desks.map(({ id, x, y }) => {
          const st = deskState(dayTasks, skillsById, id);
          const execColor = st.task ? models.get(st.task.executor).color : '#cbd5e1';
          return <Desk key={id} meta={systems.get(id)} x={x} y={y} st={st} execColor={execColor} skillsById={skillsById} />;
        })}
      </svg>
      <div className="office-legend">
        <span>Headset colour = execution model:</span>
        {models.list.map((v) => (
          <span key={v.id} className="legend-item"><i style={{ background: v.color }} />{v.short}</span>
        ))}
      </div>
    </div>
  );
}

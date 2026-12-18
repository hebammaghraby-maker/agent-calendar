import { spawn, execFileSync } from 'node:child_process';
import os from 'node:os';
import { loadEnv, envFileKeys } from './env.js';
import { expandEnvRefs, isSecretName } from './secretScan.js';
import { runLocalAgent, parseAgentArgs } from './localAgent.js';

const availabilityCache = new Map();

export function isAvailable(bin) {
  if (availabilityCache.has(bin)) return availabilityCache.get(bin);
  let ok = false;
  try {
    execFileSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', bin], { stdio: 'ignore' });
    ok = true;
  } catch {
    ok = false;
  }
  availabilityCache.set(bin, ok);
  return ok;
}

/**
 * Whether a model can run for real. CLI models need their binary; API agents need their key variable
 * (call loadEnv() first); Ollama agents need `ollama` unless --host points elsewhere.
 */
export function modelStatus(cfg) {
  if (cfg.kind !== 'agent') return isAvailable(cfg.bin) ? { available: true } : { available: false, reason: `"${cfg.bin}" not found on PATH` };
  const o = parseAgentArgs(cfg.args);
  if (o.provider === 'openai') {
    return !o.keyVar || process.env[o.keyVar] ? { available: true } : { available: false, reason: `${o.keyVar} is not set in .env` };
  }
  const local = /\/\/(127\.0\.0\.1|localhost)(:|$)/.test(o.host);
  return !local || isAvailable('ollama') ? { available: true } : { available: false, reason: '"ollama" not found on PATH' };
}

export function refreshAvailability() {
  availabilityCache.clear();
}

/** Builds an argv array from a template; placeholders are substituted per-arg so no shell quoting is needed. */
export function buildArgs(template, vars) {
  return template.map((a) => a.replace(/\{(prompt|command|workdir|date|system|skill|skilldir)\}/g, (_, k) => vars[k] ?? ''));
}

// ${VAR} references to .env values are filled in for identifiers; secrets stay as references so
// they never end up in an LLM prompt (the agent's shell still has them in its environment).
export function composePrompt(skill, task, { keys = envFileKeys(), missing } = {}) {
  const x = (s) => expandEnvRefs(s, { keys, secrets: false, missing });
  const prompt = [
    `You are executing the scheduled skill "${skill.name}" on the ${skill.system} system for ${task.date}.`,
    skill.description ? `Context: ${x(skill.description)}` : '',
    skill.dir ? `The skill's folder (SKILL.md plus any scripts/references it mentions) is: ${skill.dir} — use this path wherever the instructions say <skill_dir>.` : '',
    skill.dir ? `Skill instructions from ${skill.file}:\n\n${x(skill.prompt)}\n` : `Instructions: ${x(skill.prompt || skill.command)}`,
    skill.runInstructions ? `Run configuration for this scheduled run (takes precedence where the instructions ask for it):\n${x(skill.runInstructions)}\n` : '',
  ];
  const secretRefs = [...new Set(prompt.join('\n').match(/\$\{[A-Z_][A-Z0-9_]*\}/g) ?? [])].filter((r) => isSecretName(r.slice(2, -1)));
  if (secretRefs.length) prompt.push(`${secretRefs.join(', ')} are secrets already set as environment variables in your shell. Reference them from the environment; never print or echo their values.`);
  prompt.push('This is an unattended scheduled run: nobody can answer questions or approve steps. Work non-interactively and finish with a short summary of what you did.');
  return prompt.filter(Boolean).join('\n');
}

function maskSecrets(s) {
  for (const [k, v] of Object.entries(process.env)) if (isSecretName(k) && v && v.length >= 6) s = s.split(v).join('***');
  return s;
}

const simulatedLines = (skill, executor) => [
  `[sim] ${executor} picking up "${skill.name}"…`,
  `[sim] connecting to ${skill.system}…`,
  `[sim] working on: ${(skill.prompt || skill.command || '').slice(0, 120)}`,
  '[sim] analysing results…',
  `[sim] ✔ "${skill.name}" finished (dry run — no real commands executed)`,
];

/**
 * Executes a task. Returns { promise, cancel }. promise resolves to { exitCode, simulated }.
 * onLog is called with string chunks.
 */
export function execute({ skill, task, settings, onLog }) {
  const cfg = settings.executors[task.executor];
  const fail = (msg) => {
    onLog(`✖ ${msg}\n`);
    return { promise: Promise.resolve({ exitCode: 1 }), cancel() {} };
  };
  if (!cfg) return fail(`Unknown executor "${task.executor}"`);
  // Markdown instructions aren't shell code, so models that run `{command}` need an explicit one
  if (cfg.kind !== 'agent' && cfg.args.some((a) => a.includes('{command}')) && !skill.command) {
    return fail(`"${skill.name}" has no shell command for ${cfg.label}. Pick an agent model or add a \`command\`.`);
  }
  const command = skill.command;

  if (!settings.dryRun) loadEnv();
  const status = settings.dryRun ? { available: true } : modelStatus(cfg);
  // A missing API key is a setup problem, not something to paper over with a simulation
  if (!status.available && cfg.kind === 'agent' && parseAgentArgs(cfg.args).provider === 'openai') {
    return fail(`${cfg.label}: ${status.reason}. Add it in ⚙ Settings → Execution models → 🔑 Variables.`);
  }
  const simulate = settings.dryRun || !status.available;
  if (simulate) {
    if (!settings.dryRun) onLog(`⚠ ${status.reason} — falling back to simulation.\n`);
    const lines = simulatedLines(skill, cfg.label);
    let i = 0;
    let timer;
    let finish;
    const promise = new Promise((resolve) => {
      finish = resolve;
      const tick = () => {
        if (i < lines.length) {
          onLog(lines[i++] + '\n');
          timer = setTimeout(tick, 600 + Math.random() * 900);
        } else resolve({ exitCode: 0, simulated: true });
      };
      tick();
    });
    return {
      promise,
      cancel() {
        clearTimeout(timer);
        onLog('⏹ cancelled\n');
        finish({ exitCode: 130, simulated: true });
      },
    };
  }

  const missing = new Set();
  const workdir = (settings.workdir || '').replace(/^~(?=$|\/)/, os.homedir()) || process.cwd();
  const skillArgs = (skill.executorArgs?.[task.executor] ?? []).map((a) => expandEnvRefs(a, { missing }));
  const prompt = composePrompt(skill, task, { missing });
  if (missing.size) onLog(`⚠ Not set in .env: ${[...missing].join(', ')}\n`);
  const args = buildArgs([...cfg.args, ...skillArgs], {
    prompt,
    command,
    workdir,
    skilldir: skill.dir ?? '',
    date: task.date,
    system: skill.system,
    skill: skill.name,
  });
  const env = { ...process.env, AGENT_CAL_DATE: task.date, AGENT_CAL_SYSTEM: skill.system, AGENT_CAL_SKILL: skill.name, AGENT_CAL_SKILL_DIR: skill.dir ?? '' };

  if (cfg.kind === 'agent') {
    return runLocalAgent({ args, prompt, workdir, env, label: cfg.label, timeoutSec: settings.timeoutSec, mask: maskSecrets, onLog });
  }

  onLog(maskSecrets(`$ ${cfg.bin} ${args.map((a) => (/\s/.test(a) ? JSON.stringify(a.length > 80 ? a.slice(0, 77) + '…' : a) : a)).join(' ')}\n`));

  const child = spawn(cfg.bin, args, {
    cwd: workdir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  const timeout = setTimeout(() => {
    onLog(`\n⏱ Timed out after ${settings.timeoutSec}s\n`);
    kill();
  }, (settings.timeoutSec || 900) * 1000);
  function kill() {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  child.stdout.on('data', (d) => onLog(d.toString()));
  child.stderr.on('data', (d) => onLog(d.toString()));
  const promise = new Promise((resolve) => {
    child.on('error', (e) => { clearTimeout(timeout); onLog(`✖ ${e.message}\n`); resolve({ exitCode: 127 }); });
    child.on('close', (code, signal) => { clearTimeout(timeout); resolve({ exitCode: code ?? (signal ? 130 : 1) }); });
  });
  return { promise, cancel: kill };
}

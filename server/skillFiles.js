import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { executorIds, isExecutor } from './models.js';
import { defaultSystems, findSystem, inferSystem, systemId } from './systems.js';

export const SKILLS_DIR = path.resolve(process.cwd(), process.env.AGENT_CAL_SKILLS_DIR || 'skills');

export const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'skill';

/**
 * Parses a SKILL.md: YAML frontmatter (name, description, and optional system / executor / command,
 * either top-level or under `metadata:`) followed by a markdown body used as the agent instructions.
 * A `system:` that isn't in `systems` is returned as a new id plus `systemLabel` so the caller can add it.
 */
export function parseSkillMarkdown(text, fallbackName = '', systems = defaultSystems()) {
  const m = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/);
  let meta = {};
  let body = text;
  if (m) {
    meta = YAML.parse(m[1]) ?? {};
    body = m[2];
    if (typeof meta !== 'object' || Array.isArray(meta)) throw new Error('Frontmatter must be a YAML mapping');
  }
  const md = { ...(typeof meta.metadata === 'object' ? meta.metadata : {}), ...meta };
  const heading = body.match(/^#\s+(.+)$/m)?.[1];
  const name = String(md.name ?? md.title ?? heading ?? fallbackName).trim();
  if (!name) throw new Error('Skill needs a name (frontmatter `name:` or a `# Heading`)');

  const description = String(md.description ?? '').trim();
  const prompt = body.trim();
  let system;
  let systemLabel;
  if (md.system != null) {
    if (typeof md.system !== 'string' || !systemId(md.system)) {
      throw new Error(`system must be a name like "github" or "jira" (got ${JSON.stringify(md.system)})`);
    }
    const known = findSystem(md.system, systems);
    system = known?.id ?? systemId(md.system);
    if (!known) systemLabel = md.system.trim();
  } else {
    system = inferSystem(`${name} ${description} ${prompt}`, systems);
  }
  const executor = md.executor ?? md.defaultExecutor;
  if (executor !== undefined && !isExecutor(executor)) {
    throw new Error(`executor must be one of ${executorIds().join(', ')} (got "${executor}")`);
  }
  const command = md.command == null ? '' : String(md.command).trim();
  const executorArgs = parseExecutorArgs(md.executor_args ?? md.executorArgs);
  const runInstructions = md.run_instructions ?? md.runInstructions;
  return {
    name,
    description,
    system,
    ...(systemLabel && { systemLabel }),
    defaultExecutor: executor
      ?? (command && !prompt ? 'local' : systems.find((s) => s.id === system)?.defaultExecutor ?? 'githubcopilot'),
    command,
    prompt,
    ...(executorArgs && { executorArgs }),
    ...(runInstructions != null && { runInstructions: String(runInstructions).trim() }),
  };
}

/** `executor_args: { coco: [-c, MYCONN] }` — extra CLI args appended for that execution model only. */
function parseExecutorArgs(v) {
  if (v == null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error('executor_args must map an executor to a list of arguments');
  for (const [k, args] of Object.entries(v)) {
    if (!isExecutor(k)) throw new Error(`executor_args: unknown executor "${k}" (use ${executorIds().join(', ')})`);
    if (!Array.isArray(args) || !args.every((a) => ['string', 'number'].includes(typeof a))) {
      throw new Error(`executor_args.${k} must be a list of strings`);
    }
    v[k] = args.map(String);
  }
  return v;
}

/** Finds `**​/SKILL.md` (any depth) plus loose top-level `*.md` files (except README.md). */
function findSkillFiles(dir) {
  const found = [];
  const walk = (d, depth) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/^skill\.md$/i.test(e.name)) found.push(p);
      else if (depth === 0 && /\.md$/i.test(e.name) && !/^readme\.md$/i.test(e.name)) found.push(p);
    }
  };
  if (fs.existsSync(dir)) walk(dir, 0);
  return found.sort();
}

export function scan(dir = SKILLS_DIR, systems = defaultSystems()) {
  const skills = [];
  const errors = [];
  const seen = new Map();
  for (const file of findSkillFiles(dir)) {
    const rel = path.relative(dir, file);
    const isSkillMd = /^skill\.md$/i.test(path.basename(file));
    // skills/local/ is git-ignored private storage; drop the prefix so ids don't change when a skill moves there
    const key = (isSkillMd ? path.dirname(rel) : rel.replace(/\.md$/i, '')).replace(/^local(?:[\\/]|$)/, '');
    const id = `md-${slugify(key)}`;
    if (seen.has(id)) {
      errors.push({ file: path.join(path.basename(dir), rel), error: `Same skill id as ${seen.get(id)}; rename one of the folders` });
      continue;
    }
    try {
      const parsed = parseSkillMarkdown(fs.readFileSync(file, 'utf8'), path.basename(key), systems);
      seen.set(id, path.join(path.basename(dir), rel));
      skills.push({
        id,
        ...parsed,
        source: 'file',
        file: path.join(path.basename(dir), rel),
        path: file,
        dir: path.dirname(file),
      });
    } catch (e) {
      errors.push({ file: path.join(path.basename(dir), rel), error: e.message });
    }
  }
  return { skills, errors };
}

/** Writes uploaded markdown to <dir>/<slug>/SKILL.md after validating it. */
export function writeSkillFile({ filename = '', content, overwrite = false }, dir = SKILLS_DIR, systems = defaultSystems()) {
  const fallback = /^skill\.md$/i.test(filename) ? '' : filename.replace(/\.md$/i, '');
  const parsed = parseSkillMarkdown(content, fallback, systems);
  const target = path.join(dir, slugify(parsed.name), 'SKILL.md');
  if (fs.existsSync(target) && !overwrite) {
    const err = new Error(`A skill already exists at ${path.relative(path.dirname(dir), target)}`);
    err.status = 409;
    throw err;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

export function watch(onChange, dir = SKILLS_DIR) {
  fs.mkdirSync(dir, { recursive: true });
  let timer;
  try {
    return fs.watch(dir, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(onChange, 300);
    });
  } catch (e) {
    console.warn(`Skill folder watching unavailable (${e.message}); restart to pick up new SKILL.md files.`);
    return null;
  }
}

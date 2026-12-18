import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import YAML from 'yaml';
import { slugify } from './skillFiles.js';
import { envLine, isSecretName } from './env.js';

export { isSecretName };

/**
 * Finds secrets (and, in "identifiers" mode, environment-specific values such as connection names,
 * account identifiers, hosts and emails) in skill folders, moves them into .env and rewrites the
 * files to reference the new variable instead. Originals are backed up first.
 */

export const MODES = ['identifiers', 'secrets', 'off'];

const MAX_BYTES = 1_000_000;
const SKIP_DIRS = new Set(['node_modules', '__pycache__', '.venv', 'venv', '.git']);
const LANG_BY_EXT = {
  '.md': 'md', '.markdown': 'md',
  '.py': 'py',
  '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.ts': 'js',
  '.sh': 'sh', '.bash': 'sh', '.zsh': 'sh', '.command': 'sh',
  '.txt': 'text', '.sql': 'text', '.json': 'text', '.yaml': 'text', '.yml': 'text', '.toml': 'text',
  '.ini': 'text', '.cfg': 'text', '.conf': 'text', '.properties': 'text', '.csv': 'text', '.ps1': 'text', '.rb': 'text', '.r': 'text',
};

const TOKEN_PATTERNS = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, kind: 'PRIVATE_KEY' },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g, kind: 'GITHUB_TOKEN' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g, kind: 'GITHUB_TOKEN' },
  { re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/g, kind: 'API_KEY' },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, kind: 'AWS_ACCESS_KEY' },
  { re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, kind: 'SLACK_TOKEN' },
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, kind: 'TOKEN' },
  { re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]+:([^\s@/'"]+)@/g, kind: 'PASSWORD', group: 1 },
];
const ID_PATTERNS = [
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g, kind: 'EMAIL', skip: (v) => /^git@|@(example|test)\.|noreply/i.test(v) },
  { re: /\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.snowflakecomputing\.com\b/gi, kind: 'SNOWFLAKE_HOST' },
  { re: /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|corp|intranet|lan)\b/gi, kind: 'HOST' },
  { re: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g, kind: 'HOST' },
];
const SECRET_KEY = /(?:pass(?:word|wd|phrase)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|credentials?|pat)$/i;
const ID_KEY = /(?:account(?:[_-]?(?:identifier|locator|name|id))?|connection(?:[_-]?name)?|host(?:name)?|server(?:[_-]?url)?|base[_-]?url|user(?:name)?|login|e?mail|site(?:[_-]?(?:id|name))?|org(?:anization)?(?:[_-]?name)?|tenant(?:[_-]?id)?)$/i;
// CLI flags whose value is environment specific; short -c only counts after cortex/snow/snowsql
const FLAG_KIND = {
  '--connection': 'CONNECTION', '--account': 'ACCOUNT', '--user': 'USER', '--username': 'USER', '--host': 'HOST',
  '--server': 'SERVER', '--site': 'SITE', '--password': 'PASSWORD', '--token': 'TOKEN', '--api-key': 'API_KEY',
  '--token-value': 'TOKEN', '--pat-secret': 'PAT_SECRET', '--private-key-passphrase': 'PASSPHRASE',
};
const COCO_SHORT = { '-c': 'CONNECTION', '-a': 'ACCOUNT', '-u': 'USER' };
const ASSIGN = /(?<![\w$])(["']?)([A-Za-z_][\w.-]*)\1\s*(?::=|=>|:|=)\s*(?:(["'`])((?:\\.|(?!\3)[^\\\n])*)\3|([^\s"'`,;#)}\]]+))/g;
const KV_LINE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?`?([A-Za-z_][\w .-]*?)`?(?:\*\*|__)?\s*[:=]\s*(?:\*\*|__)?\s*`?([^\s`]+)`?\s*$/;
const FLAG_RE = /(?:^|[\s"'[,])(--[a-z][a-z-]*)(?:=|[\s,]+)(["']?)([^\s"',\]]+)\2/g;
const SHORT_RE = /\b(?:cortex|snow|snowsql)\b[^\n]*?\s(-[cau])\s+(["']?)([^\s"']+)\2/g;

function plausible(v, secret) {
  if (!v) return false;
  v = v.trim();
  if (v.length < (secret ? 6 : 3)) return false;
  if (/^\$|\$\{|%\(|\{\{|^<.*>$|^\[.*\]$|os\.environ|process\.env|getenv|^env[.(:]/i.test(v)) return false;
  if (/^(true|false|null|none|nil|yes|no|on|off|required|optional|string|str|int|bool|example|placeholder|changeme|redacted|default|\.\.\.|…)$/i.test(v)) return false;
  if (/^(your|my|example|sample|dummy|test|fake)[-_ ]/i.test(v) || /^x{3,}$/i.test(v) || /^[*•.]+$/.test(v)) return false;
  if (/^[\d.,:]+$/.test(v)) return false;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|::1)(:\d+)?$/i.test(v)) return false;
  if (!secret && /\s/.test(v)) return false;
  return true;
}

const upperSnake = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').toUpperCase();

/** Collects candidate values from one piece of text. `add(value, kind, secret)`. */
function detectText(text, add, { identifiers, assign, unquoted, flags }) {
  for (const p of TOKEN_PATTERNS) for (const m of text.matchAll(p.re)) add(m[p.group ?? 0], p.kind, true);
  if (identifiers) {
    for (const p of ID_PATTERNS) for (const m of text.matchAll(p.re)) if (!p.skip?.(m[0])) add(m[0], p.kind, false);
  }
  if (assign) {
    for (const m of text.matchAll(ASSIGN)) {
      const value = m[4] ?? (unquoted ? m[5] : undefined);
      if (value !== undefined) classifyKey(m[2], value, add, identifiers);
    }
  }
  if (flags) {
    for (const m of text.matchAll(FLAG_RE)) flagValue(m[1], m[3], add, identifiers);
    for (const m of text.matchAll(SHORT_RE)) flagValue(m[1], m[3], add, identifiers, true);
  }
}

function classifyKey(key, value, add, identifiers) {
  const last = key.split('.').pop();
  if (SECRET_KEY.test(last)) add(value, upperSnake(last), true);
  else if (identifiers && ID_KEY.test(last)) add(value, upperSnake(last), false);
}

function flagValue(flag, value, add, identifiers, short = false) {
  const kind = short ? COCO_SHORT[flag] : FLAG_KIND[flag];
  if (!kind) return;
  const secret = isSecretName(kind) || kind === 'PASSPHRASE';
  if (secret || identifiers) add(value, secret && !isSecretName(kind) ? `${kind}_SECRET` : kind, secret);
}

function detectFrontmatter(meta, add, identifiers) {
  const walk = (v, key) => {
    if (typeof v === 'string') {
      detectText(v, add, { identifiers, assign: false, flags: true });
      if (key) classifyKey(key, v, add, identifiers);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(meta);
  const args = meta.executor_args ?? meta.executorArgs ?? meta.metadata?.executor_args;
  for (const [executor, list] of Object.entries(args && typeof args === 'object' ? args : {})) {
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length - 1; i++) {
      const flag = String(list[i]);
      if (FLAG_KIND[flag] || (executor === 'coco' && COCO_SHORT[flag])) flagValue(flag, String(list[i + 1]), add, identifiers, !FLAG_KIND[flag]);
    }
  }
}

const splitFrontmatter = (text) => {
  const m = text.match(/^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/);
  return m ? { start: m[1].length, end: m[1].length + m[2].length, yaml: m[2] } : null;
};

function detectFile(text, lang, add, identifiers) {
  if (lang === 'md') {
    const fm = splitFrontmatter(text);
    let body = text;
    if (fm) {
      try {
        const meta = YAML.parse(fm.yaml);
        if (meta && typeof meta === 'object') detectFrontmatter(meta, add, identifiers);
      } catch { /* skillFiles reports parse errors */ }
      body = text.slice(fm.end);
    }
    detectText(body, add, { identifiers, assign: false, flags: true });
    let fenced = false;
    for (const line of body.split('\n')) {
      if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
      if (fenced) detectText(line, add, { identifiers: false, assign: true, unquoted: true });
      else {
        const m = line.match(KV_LINE);
        if (m) classifyKey(m[1].trim().replace(/\s+/g, '_'), m[2], add, identifiers);
      }
    }
    return;
  }
  const code = lang === 'py' || lang === 'js';
  detectText(text, add, { identifiers, assign: true, unquoted: !code, flags: lang === 'sh' || lang === 'text' });
}

/** Lightweight string/comment tokenizer for py, js and sh — enough to rewrite literals safely. */
function scanLiterals(text, lang) {
  const out = [];
  const py = lang === 'py', js = lang === 'js', sh = lang === 'sh';
  let i = 0;
  const lineEnd = (k) => { const e = text.indexOf('\n', k); return e < 0 ? text.length : e; };
  while (i < text.length) {
    const c = text[i];
    if ((py || (sh && (i === 0 || /\s/.test(text[i - 1])))) && c === '#') { const end = lineEnd(i); out.push({ type: 'comment', start: i, end }); i = end; continue; }
    if (js && c === '/' && text[i + 1] === '/') { const end = lineEnd(i); out.push({ type: 'comment', start: i, end }); i = end; continue; }
    if (js && c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); const end = e < 0 ? text.length : e + 2; out.push({ type: 'comment', start: i, end }); i = end; continue; }
    if (c === '"' || c === "'" || (js && c === '`')) {
      let p = 0;
      if (py) while (p < 2 && /[rbufRBUF]/.test(text[i - p - 1] ?? '')) p++;
      if (p && /\w/.test(text[i - p - 1] ?? '')) p = 0;
      const q = py && text.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      const multiline = q.length === 3 || c === '`' || sh;
      let j = i + q.length;
      while (j < text.length && !text.startsWith(q, j)) {
        if (text[j] === '\\' && !(sh && c === "'")) { j += 2; continue; }
        if (text[j] === '\n' && !multiline) break;
        j++;
      }
      const end = Math.min(j + q.length, text.length);
      out.push({ type: 'str', start: i - p, end, prefix: text.slice(i - p, i), quote: q, bodyStart: i + q.length, bodyEnd: Math.min(j, text.length) });
      i = end;
      continue;
    }
    i++;
  }
  return out;
}

const WORD = /[A-Za-z0-9_-]/;
function findOccurrences(text, values) {
  const hits = [];
  const taken = [];
  for (const [value, info] of [...values].sort((a, b) => b[0].length - a[0].length)) {
    for (let k = text.indexOf(value); k >= 0; k = text.indexOf(value, k + value.length)) {
      const end = k + value.length;
      if ((WORD.test(value[0]) && WORD.test(text[k - 1] ?? '')) || (WORD.test(value.at(-1)) && WORD.test(text[end] ?? ''))) continue;
      if (taken.some(([s, e]) => k < e && end > s)) continue;
      taken.push([k, end]);
      hits.push({ start: k, end, value, var: info.var });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

function rebuildLiteral(text, tok, ms, lang) {
  if (lang === 'sh') {
    let s = text.slice(tok.start, tok.end);
    for (const m of [...ms].reverse()) {
      const rel = [m.start - tok.start, m.end - tok.start];
      s = s.slice(0, rel[0]) + (tok.quote === "'" ? `'"\${${m.var}}"'` : `\${${m.var}}`) + s.slice(rel[1]);
    }
    return s;
  }
  const prefix = tok.prefix.toLowerCase();
  if (lang === 'py' && prefix.includes('b')) return null;
  const q2 = tok.quote.includes('"') ? "'" : '"';
  const ref = (v, inner = false) => (lang === 'py' ? `os.environ[${inner ? q2 : '"'}${v}${inner ? q2 : '"'}]` : `process.env.${v}`);
  if ((lang === 'py' && prefix.includes('f')) || tok.quote === '`') {
    let s = text.slice(tok.start, tok.end);
    for (const m of [...ms].reverse()) {
      s = s.slice(0, m.start - tok.start) + (lang === 'py' ? `{${ref(m.var, true)}}` : `\${${ref(m.var)}}`) + s.slice(m.end - tok.start);
    }
    return s;
  }
  const parts = [];
  let pos = tok.bodyStart;
  const lit = (a, b) => {
    const s = text.slice(a, b);
    if (/(?:^|[^\\])(?:\\\\)*\\$/.test(s)) throw new Error('escape at split point');
    if (s) parts.push(`${tok.prefix}${tok.quote}${s}${tok.quote}`);
  };
  try {
    for (const m of ms) { lit(pos, m.start); parts.push(ref(m.var)); pos = m.end; }
    lit(pos, tok.bodyEnd);
  } catch { return null; }
  return parts.length === 1 ? parts[0] : `(${parts.join(' + ')})`;
}

function ensurePythonOsImport(text) {
  if (/^\s*import\s+(?:[\w.]+\s*,\s*)*os\b|^\s*import os\b/m.test(text)) return text;
  const lines = text.split('\n');
  let at = lines.findIndex((l) => /^(import|from)\s/.test(l));
  if (at >= 0 && /^from __future__/.test(lines[at])) while (at < lines.length && /^from __future__/.test(lines[at])) at++;
  if (at < 0) { at = 0; while (at < lines.length && /^#/.test(lines[at])) at++; }
  lines.splice(at, 0, 'import os');
  return lines.join('\n');
}

/** Rewrites code files: returns { text, manual: [vars that could not be rewritten safely] }. */
function rewriteCode(text, hits, lang) {
  const toks = scanLiterals(text, lang);
  const manual = [];
  const edits = [];
  const byTok = new Map();
  for (const h of hits) {
    const tok = toks.find((t) => h.start >= (t.bodyStart ?? t.start) && h.end <= (t.bodyEnd ?? t.end));
    if (!tok) {
      if (lang === 'sh') edits.push({ start: h.start, end: h.end, text: `\${${h.var}}` });
      else manual.push(h.var);
    } else if (tok.type === 'comment') edits.push({ start: h.start, end: h.end, text: `\${${h.var}}` });
    else byTok.set(tok, [...(byTok.get(tok) ?? []), h]);
  }
  for (const [tok, ms] of byTok) {
    const rebuilt = rebuildLiteral(text, tok, ms, lang);
    if (rebuilt == null) manual.push(...ms.map((m) => m.var));
    else edits.push({ start: tok.start, end: tok.end, text: rebuilt });
  }
  let out = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  if (lang === 'py' && out.includes('os.environ[') && out !== text) out = ensurePythonOsImport(out);
  return { text: out, manual };
}

/** Rewrites markdown; YAML frontmatter is quoted where needed and checked to still parse the same. */
function rewriteMarkdown(text, hits) {
  const fm = splitFrontmatter(text);
  const manual = [];
  let out = text;
  const edits = hits.map((h) => {
    let rep = `\${${h.var}}`;
    if (fm && h.start >= fm.start && h.end <= fm.end) {
      const lineStart = text.lastIndexOf('\n', h.start - 1) + 1;
      const before = text.slice(lineStart, h.start).replace(/"[^"]*"|'[^']*'/g, '');
      const inQuotes = /["']/.test(before);
      const depth = (before.match(/[[{]/g)?.length ?? 0) - (before.match(/[\]}]/g)?.length ?? 0);
      if (!inQuotes && (depth > 0 || /^\s*[\w-]+:\s*$|^\s*-\s*$/.test(before))) rep = `"${rep}"`;
    }
    return { ...h, rep };
  });
  for (const e of [...edits].reverse()) out = out.slice(0, e.start) + e.rep + out.slice(e.end);
  if (fm) {
    const newFm = splitFrontmatter(out);
    const subst = (v) => (typeof v === 'string' ? hits.reduce((s, h) => s.split(h.value).join(`\${${h.var}}`), v)
      : Array.isArray(v) ? v.map(subst) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, subst(x)])) : v);
    try {
      if (JSON.stringify(YAML.parse(newFm.yaml)) !== JSON.stringify(subst(YAML.parse(fm.yaml)))) throw new Error('mismatch');
    } catch {
      return { text, manual: [...new Set(hits.map((h) => h.var))] };
    }
  }
  return { text: out, manual };
}

function readEnv(file) {
  return fs.existsSync(file) ? parseEnv(fs.readFileSync(file, 'utf8')) : {};
}

function listFiles(dir) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) files.push(p);
    }
  };
  walk(dir);
  return files;
}

function langOf(file, text) {
  const lang = LANG_BY_EXT[path.extname(file).toLowerCase()];
  if (lang) return lang;
  if (!path.extname(file) && /^#!.*\b(ba|z)?sh\b/.test(text)) return 'sh';
  if (!path.extname(file) && /^#!.*python/.test(text)) return 'py';
  return null;
}

/** Skill units: folders holding a SKILL.md (whole tree) and loose top-level .md files. */
function skillUnits(skillsDir) {
  const units = [];
  if (!fs.existsSync(skillsDir)) return units;
  for (const e of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(skillsDir, e.name);
    if (e.isFile() && /\.md$/i.test(e.name) && !/^readme\.md$/i.test(e.name)) units.push({ name: e.name.replace(/\.md$/i, ''), files: [p] });
  }
  const dirs = new Set();
  for (const f of listFiles(skillsDir)) if (/^skill\.md$/i.test(path.basename(f))) dirs.add(path.dirname(f));
  const sorted = [...dirs].sort((a, b) => b.length - a.length);
  const owner = new Map();
  for (const d of sorted) for (const f of listFiles(d)) if (!owner.has(f)) owner.set(f, d);
  for (const d of sorted) {
    units.push({ name: path.relative(skillsDir, d), files: [...owner].filter(([, o]) => o === d).map(([f]) => f) });
  }
  return units;
}

/**
 * Scans all skills and moves what it finds into envFile. Returns one report per skill that changed:
 * { skill, at, moved: [{ var, kind, secret, files }], manual: [{ var, file }], notes: [] }.
 */
export function sweep({
  skillsDir, envFile, exampleFile, backupDir, mode = process.env.AGENT_CAL_SECRET_SCAN || 'identifiers', now = new Date(),
}) {
  if (mode === 'off' || !MODES.includes(mode)) return [];
  const identifiers = mode === 'identifiers';
  const reports = [];
  for (const unit of skillUnits(skillsDir)) {
    const docs = [];
    const values = new Map();
    for (const file of unit.files) {
      let text;
      try {
        if (fs.statSync(file).size > MAX_BYTES) continue;
        text = fs.readFileSync(file, 'utf8');
      } catch { continue; }
      if (text.includes('\0')) continue;
      const lang = langOf(file, text);
      if (!lang) continue;
      docs.push({ file, text, lang });
      detectFile(text, lang, (value, kind, secret) => {
        value = String(value).trim();
        if (!plausible(value, secret)) return;
        const prev = values.get(value);
        if (!prev || (secret && !prev.secret)) values.set(value, { kind, secret });
      }, identifiers);
    }
    if (!values.size) continue;

    const env = readEnv(envFile);
    const byValue = new Map(Object.entries(env).filter(([, v]) => v).map(([k, v]) => [v, k]));
    const isPrivate = /^local(?:[\\/]|$)/.test(unit.name);
    const prefix = upperSnake(slugify(unit.name.replace(/^local[\\/]/, '')));
    const used = new Set(Object.keys(env));
    const added = [];
    for (const [value, info] of values) {
      if (byValue.has(value)) { info.var = byValue.get(value); continue; }
      let base = upperSnake(info.kind);
      if (!base.startsWith(prefix)) base = `${prefix}_${base}`;
      if (info.secret && !isSecretName(base)) base += '_SECRET';
      if (!info.secret && isSecretName(base)) base += '_ID';
      let name = base;
      for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
      const line = envLine(name, value);
      if (!line) { info.var = null; continue; }
      used.add(name);
      info.var = name;
      added.push({ name, line, value });
    }
    const resolvable = new Map([...values].filter(([, i]) => i.var));

    const report = { skill: unit.name, at: now.toISOString(), moved: [], manual: [], notes: [] };
    const changed = [];
    for (const doc of docs) {
      const hits = findOccurrences(doc.text, resolvable);
      if (!hits.length) continue;
      const { text, manual } = doc.lang === 'md' ? rewriteMarkdown(doc.text, hits)
        : doc.lang === 'text' ? { text: [...hits].reverse().reduce((s, h) => s.slice(0, h.start) + `\${${h.var}}` + s.slice(h.end), doc.text), manual: [] }
          : rewriteCode(doc.text, hits, doc.lang);
      const rel = path.relative(skillsDir, doc.file);
      for (const v of new Set(manual)) report.manual.push({ var: v, file: rel });
      if (text === doc.text) continue;
      if (doc.lang === 'text') report.notes.push(`${rel} now contains \${VAR} placeholders; make sure whatever reads it expands environment variables.`);
      changed.push({ ...doc, rel, newText: text, vars: new Set(hits.map((h) => h.var).filter((v) => !manual.includes(v))) });
    }
    if (!changed.length && !report.manual.length) continue;

    const usedVars = new Set(changed.flatMap((c) => [...c.vars]));
    const toAppend = added.filter((a) => usedVars.has(a.name) || report.manual.some((m) => m.var === a.name));
    if (toAppend.length) {
      const header = `# ── moved from skills/${unit.name} by the Agent Calendar secret scan (${now.toISOString().slice(0, 10)}) ──\n`;
      const existing = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
      fs.writeFileSync(envFile, `${existing.trim() ? existing.replace(/\n*$/, '\n\n') : ''}${header}${toAppend.map((a) => a.line).join('\n')}\n`, { mode: 0o600 });
      for (const a of toAppend) if (process.env[a.name] === undefined) process.env[a.name] = a.value;
      // .env.example is committed, so private skills (skills/local/) don't advertise their variable names there
      if (exampleFile && !isPrivate) {
        const ex = fs.existsSync(exampleFile) ? fs.readFileSync(exampleFile, 'utf8') : '';
        const missing = toAppend.filter((a) => !new RegExp(`^${a.name}=`, 'm').test(ex));
        if (missing.length) fs.writeFileSync(exampleFile, `${ex.trim() ? ex.replace(/\n*$/, '\n\n') : ''}${header}${missing.map((a) => `${a.name}=`).join('\n')}\n`);
      }
    }
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    for (const c of changed) {
      const backup = path.join(backupDir, stamp, c.rel);
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.writeFileSync(backup, c.text, { mode: 0o600 });
      fs.writeFileSync(c.file, c.newText);
    }
    if (changed.length) report.backup = path.join(backupDir, stamp);
    for (const [, info] of resolvable) {
      const files = changed.filter((c) => c.vars.has(info.var)).map((c) => c.rel);
      if (files.length) report.moved.push({ var: info.var, kind: info.kind, secret: info.secret, files });
    }
    reports.push(report);
  }
  return reports;
}

/**
 * Substitutes ${VAR} references for keys in `keys` (normally those loaded from .env). When
 * `secrets` is false, secret-looking names stay as references so they never reach an LLM prompt.
 */
export function expandEnvRefs(s, { keys, secrets = true, missing } = {}) {
  if (typeof s !== 'string') return s;
  return s.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (ref, k) => {
    if (keys && !keys.has(k)) return ref;
    if (!secrets && isSecretName(k)) return ref;
    if (process.env[k] === undefined) { missing?.add(k); return ref; }
    return process.env[k];
  });
}

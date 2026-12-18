import fs from 'node:fs';
import { parseEnv } from 'node:util';
import { envLine, isSecretName } from './env.js';

/**
 * Per-system .env variables: templates for well-known systems, validation, status, and safe
 * in-place edits of .env / .env.example. Values never leave the server; the UI only sees status.
 */

const NAME_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
// Variables that would change how the app, Node or child processes behave if set from the UI
const RESERVED = /^(PATH|HOME|SHELL|USER|LOGNAME|PWD|TMPDIR|LANG|PORT|HOST|NODE_.*|NPM_.*|DYLD_.*|LD_.*|PYTHON(PATH|HOME|STARTUP)|AGENT_CAL_.*)$/;
const MAX_VARS = 30;

const v = (name, hint, opts = {}) => ({ name, hint, secret: opts.secret ?? isSecretName(name), required: opts.required ?? true });

const BUILTIN_ENV = {
  github: [v('GH_TOKEN', 'Personal access token; blank uses your `gh auth login` session', { required: false })],
  tableau: [
    v('TABLEAU_SERVER_URL', 'e.g. https://prod-useast-a.online.tableau.com'),
    v('TABLEAU_SITE', 'Site content URL; blank for the default site', { required: false }),
    v('TABLEAU_PAT_NAME', 'Personal access token name'),
    v('TABLEAU_PAT_SECRET', 'Personal access token secret'),
  ],
  snowflake: [
    v('SNOWFLAKE_DEFAULT_CONNECTION_NAME', 'Connection name from ~/.snowflake/connections.toml', { required: false }),
    v('SNOWFLAKE_ACCOUNT', 'e.g. myorg-myaccount', { required: false }),
    v('SNOWFLAKE_USER', '', { required: false }),
    v('SNOWFLAKE_ROLE', '', { required: false }),
    v('SNOWFLAKE_WAREHOUSE', '', { required: false }),
    v('SNOWFLAKE_DATABASE', '', { required: false }),
    v('SNOWFLAKE_SCHEMA', '', { required: false }),
  ],
  desktop: [],
};

export const TEMPLATES = {
  jira: [v('JIRA_URL', 'e.g. https://yourco.atlassian.net'), v('JIRA_EMAIL', 'Account email for the API token'), v('JIRA_API_TOKEN', 'id.atlassian.com → Security → API tokens')],
  confluence: [v('CONFLUENCE_URL', 'e.g. https://yourco.atlassian.net/wiki'), v('CONFLUENCE_EMAIL', ''), v('CONFLUENCE_API_TOKEN', 'id.atlassian.com → Security → API tokens')],
  servicenow: [v('SERVICENOW_INSTANCE', 'e.g. yourco.service-now.com'), v('SERVICENOW_USER', ''), v('SERVICENOW_PASSWORD', '')],
  'power-bi': [v('POWERBI_TENANT_ID', 'Entra ID tenant'), v('POWERBI_CLIENT_ID', 'App registration (service principal) id'), v('POWERBI_CLIENT_SECRET', ''), v('POWERBI_WORKSPACE_ID', 'Default workspace', { required: false })],
  salesforce: [v('SALESFORCE_INSTANCE_URL', 'e.g. https://yourco.my.salesforce.com'), v('SALESFORCE_USERNAME', ''), v('SALESFORCE_PASSWORD', ''), v('SALESFORCE_SECURITY_TOKEN', '')],
  databricks: [v('DATABRICKS_HOST', 'e.g. https://adb-123.azuredatabricks.net'), v('DATABRICKS_TOKEN', 'User settings → Developer → Access tokens'), v('DATABRICKS_WAREHOUSE_ID', 'SQL warehouse for queries', { required: false })],
  slack: [v('SLACK_BOT_TOKEN', 'xoxb-… from your Slack app'), v('SLACK_DEFAULT_CHANNEL', 'e.g. #data-alerts', { required: false })],
  'microsoft-teams': [v('TEAMS_WEBHOOK_URL', 'Incoming webhook / Workflows URL', { secret: true })],
  'azure-devops': [v('AZURE_DEVOPS_ORG_URL', 'e.g. https://dev.azure.com/yourorg'), v('AZURE_DEVOPS_PROJECT', '', { required: false }), v('AZURE_DEVOPS_EXT_PAT', 'Personal access token (used by `az devops`)', { secret: true })],
  azure: [v('AZURE_TENANT_ID', ''), v('AZURE_CLIENT_ID', ''), v('AZURE_CLIENT_SECRET', 'Blank uses your `az login` session', { required: false }), v('AZURE_SUBSCRIPTION_ID', '', { required: false })],
  aws: [v('AWS_PROFILE', 'Profile from ~/.aws/config; or set the keys below', { required: false }), v('AWS_REGION', 'e.g. us-east-1'), v('AWS_ACCESS_KEY_ID', '', { required: false, secret: true }), v('AWS_SECRET_ACCESS_KEY', '', { required: false })],
  gcp: [v('GOOGLE_CLOUD_PROJECT', ''), v('GOOGLE_APPLICATION_CREDENTIALS', 'Path to a service-account JSON key', { required: false })],
  'dbt-cloud': [v('DBT_CLOUD_HOST', 'e.g. cloud.getdbt.com', { required: false }), v('DBT_CLOUD_ACCOUNT_ID', ''), v('DBT_CLOUD_API_TOKEN', '')],
  airflow: [v('AIRFLOW_URL', 'e.g. https://airflow.yourco.com'), v('AIRFLOW_USERNAME', ''), v('AIRFLOW_PASSWORD', '')],
  jenkins: [v('JENKINS_URL', ''), v('JENKINS_USER', ''), v('JENKINS_API_TOKEN', '')],
  gitlab: [v('GITLAB_HOST', 'e.g. https://gitlab.com', { required: false }), v('GITLAB_TOKEN', 'Personal access token')],
  looker: [v('LOOKERSDK_BASE_URL', 'e.g. https://yourco.cloud.looker.com'), v('LOOKERSDK_CLIENT_ID', ''), v('LOOKERSDK_CLIENT_SECRET', '')],
  datadog: [v('DD_SITE', 'e.g. datadoghq.com', { required: false }), v('DD_API_KEY', ''), v('DD_APP_KEY', '', { secret: true })],
  pagerduty: [v('PAGERDUTY_API_TOKEN', '')],
  sharepoint: [v('SHAREPOINT_SITE_URL', 'e.g. https://yourco.sharepoint.com/sites/data'), v('SHAREPOINT_TENANT_ID', ''), v('SHAREPOINT_CLIENT_ID', ''), v('SHAREPOINT_CLIENT_SECRET', '')],
};
const ALIASES = {
  powerbi: 'power-bi', 'service-now': 'servicenow', snow: 'servicenow', sfdc: 'salesforce', teams: 'microsoft-teams', 'ms-teams': 'microsoft-teams',
  ado: 'azure-devops', 'azure-dev-ops': 'azure-devops', dbt: 'dbt-cloud', bigquery: 'gcp', 'google-cloud': 'gcp', 'google-bigquery': 'gcp',
  'amazon-web-services': 'aws', s3: 'aws', redshift: 'aws', atlassian: 'jira', 'jira-cloud': 'jira', 'apache-airflow': 'airflow', mwaa: 'airflow',
};

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const clone = (list) => list.map((x) => ({ ...x }));

export const builtinEnv = (id) => clone(BUILTIN_ENV[id] ?? []);

/** Template for a known system, else `<NAME>_URL` + `<NAME>_TOKEN`. */
export function suggestEnv(label) {
  const key = slug(label);
  const tpl = TEMPLATES[ALIASES[key] ?? key] ?? BUILTIN_ENV[key];
  if (tpl) return { known: true, vars: clone(tpl) };
  const prefix = String(label).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, '_$1') || 'SYSTEM';
  return { known: false, vars: [v(`${prefix}_URL`, 'Base URL'), v(`${prefix}_TOKEN`, 'API token or key')] };
}

const fail = (msg) => Object.assign(new Error(msg), { status: 400 });

export function checkName(name) {
  if (!NAME_RE.test(name)) return `"${name}" isn't a valid variable name (use A–Z, 0–9 and _, starting with a letter)`;
  if (RESERVED.test(name)) return `${name} is reserved and can't be set from the app`;
  return null;
}

export function normalizeEnvVars(input, label) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw fail(`Variables for ${label} must be a list`);
  if (input.length > MAX_VARS) throw fail(`${label} has more than ${MAX_VARS} variables`);
  const seen = new Set();
  return input.map((x) => {
    const name = String(x?.name ?? '').trim().toUpperCase();
    const err = checkName(name);
    if (err) throw fail(`${label}: ${err}`);
    if (seen.has(name)) throw fail(`${label} lists ${name} twice`);
    seen.add(name);
    return { name, hint: String(x.hint ?? '').trim().slice(0, 200), secret: x.secret === undefined ? isSecretName(name) : !!x.secret, required: x.required !== false };
  });
}

const readFile = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

/** `set`: non-blank in .env; `environment`: only in the server's own environment (takes precedence); `missing`. */
export function envStatus(names, file) {
  const fromFile = parseEnv(readFile(file));
  return Object.fromEntries([...new Set(names)].map((n) => {
    const inFile = !!fromFile[n];
    const inEnv = !!process.env[n];
    const shellWins = inEnv && process.env[n] !== fromFile[n];
    return [n, inFile && !shellWins ? 'set' : inEnv ? 'environment' : 'missing'];
  }));
}

/** Required variables of a system that have no value anywhere. */
export function missingRequired(system, file) {
  const req = (system?.env ?? []).filter((x) => x.required).map((x) => x.name);
  const st = envStatus(req, file);
  return req.filter((n) => st[n] === 'missing');
}

const lineRe = (name) => new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=.*$`, 'm');

/** Inserts lines at the end of the `# ---- <label> …` block, or appends a new block. */
function insertBlock(text, label, lines) {
  if (!lines.length) return text;
  const all = text.split('\n');
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = all.findIndex((l) => new RegExp(`^#\\s*-{2,}\\s*${esc}(\\s|\\(|-|$)`, 'i').test(l));
  if (start === -1) {
    const body = text.replace(/\n*$/, '');
    return `${body ? `${body}\n\n` : ''}# ---- ${label} ----\n${lines.join('\n')}\n`;
  }
  let end = start + 1;
  while (end < all.length && all[end].trim() !== '' && !/^#\s*(-{2,}|──)/.test(all[end])) end++;
  all.splice(end, 0, ...lines);
  return all.join('\n');
}

/**
 * Adds blank `NAME=` placeholders for a system's variables that aren't in the file yet.
 * With `hints`, a `# hint` comment goes above each new key (used for .env.example).
 */
export function ensureKeys(file, label, vars, { hints = false } = {}) {
  const text = readFile(file);
  const missing = vars.filter((x) => !lineRe(x.name).test(text));
  if (!missing.length) return [];
  const lines = missing.flatMap((x) => [...(hints && x.hint ? [`# ${x.hint}${x.required ? '' : ' (optional)'}`] : []), `${x.name}=`]);
  fs.writeFileSync(file, insertBlock(text, label, lines), { mode: 0o600 });
  return missing.map((x) => x.name);
}

/**
 * Sets values in .env, replacing existing lines in place and appending new ones under the
 * system's section. An empty value blanks the key. Verifies the result parses as intended.
 */
export function writeValues(file, values, sectionOf = () => 'Systems') {
  let text = readFile(file);
  const before = parseEnv(text);
  const appends = new Map();
  for (const [name, value] of Object.entries(values)) {
    const err = checkName(name);
    if (err) throw fail(err);
    if (typeof value !== 'string' || /[\r\n\0]/.test(value)) throw fail(`${name} must be a single line of text`);
    if (value.length > 4096) throw fail(`${name} is too long`);
    const line = value === '' ? `${name}=` : envLine(name, value);
    if (!line) throw fail(`${name} contains a mix of quotes that can't be stored in .env; edit .env by hand`);
    if (lineRe(name).test(text)) text = text.replace(lineRe(name), () => line);
    else {
      const sec = sectionOf(name);
      appends.set(sec, [...(appends.get(sec) ?? []), line]);
    }
  }
  for (const [sec, lines] of appends) text = insertBlock(text, sec, lines);
  const after = parseEnv(text);
  const changedOthers = Object.keys(before).filter((k) => !(k in values) && before[k] !== after[k]);
  const wrong = Object.keys(values).filter((k) => (after[k] ?? '') !== values[k]);
  if (changedOthers.length || wrong.length) throw fail(`Couldn't update .env safely (${[...wrong, ...changedOthers].join(', ')}); edit it by hand`);
  fs.writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`, { mode: 0o600 });
  // The file now holds secrets; keep it private even if it was created world-readable
  try { fs.chmodSync(file, 0o600); } catch { /* not fatal (e.g. on a filesystem without permissions) */ }
}

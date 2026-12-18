import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

// Loads .env into process.env. Real environment variables win, and blank values are skipped
// so placeholders like `GH_TOKEN=` don't override CLI logins in child processes.
export const ENV_FILE = path.resolve(process.cwd(), '.env');
const fromFile = new Set();

const SECRET_NAME = /(PASSWORD|PASSWD|PASSPHRASE|SECRET|TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIALS?|_PAT)(_\d+)?$/;
export const isSecretName = (name) => SECRET_NAME.test(name);

/** A `KEY=value` line that parses back to exactly `value`, or null if it can't be written on one line. */
export function envLine(key, value) {
  const candidates = [value, `'${value}'`, `"${value.replace(/\n/g, '\\n')}"`, `\`${value}\``];
  const ok = candidates.find((c) => !/\n/.test(c) && parseEnv(`${key}=${c}`)[key] === value);
  return ok === undefined ? null : `${key}=${ok}`;
}

/** (Re)loads .env; keys that came from the file are refreshed (or dropped once blanked) so edits apply without a restart. */
export function loadEnv() {
  const parsed = fs.existsSync(ENV_FILE) ? parseEnv(fs.readFileSync(ENV_FILE, 'utf8')) : {};
  for (const k of fromFile) {
    if (!parsed[k]) {
      delete process.env[k];
      fromFile.delete(k);
    }
  }
  for (const [k, v] of Object.entries(parsed)) {
    if (v === '') continue;
    if (process.env[k] === undefined || fromFile.has(k)) {
      process.env[k] = v;
      fromFile.add(k);
    }
  }
}

/** Keys currently defined (non-blank) in .env. */
export function envFileKeys() {
  return new Set(fs.existsSync(ENV_FILE) ? Object.entries(parseEnv(fs.readFileSync(ENV_FILE, 'utf8'))).filter(([, v]) => v !== '').map(([k]) => k) : []);
}

loadEnv();

async function req(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `${res.status} ${res.statusText}`), { status: res.status });
  return data;
}

export const api = {
  state: () => req('GET', '/api/state'),
  modelTemplates: () => req('GET', '/api/executors/templates'),
  executors: (refresh) => req('GET', `/api/executors${refresh ? '?refresh=1' : ''}`),
  createSkill: (s) => req('POST', '/api/skills', s),
  updateSkill: (id, s) => req('PUT', `/api/skills/${id}`, s),
  deleteSkill: (id) => req('DELETE', `/api/skills/${id}`),
  importSkill: (filename, content, overwrite) => req('POST', '/api/skills/import', { filename, content, overwrite }),
  revealSkill: (id) => req('POST', `/api/skills/${id}/reveal`),
  createTask: (t) => req('POST', '/api/tasks', t),
  updateTask: (id, t) => req('PUT', `/api/tasks/${id}`, t),
  deleteTask: (id) => req('DELETE', `/api/tasks/${id}`),
  reorder: (date, ids) => req('POST', `/api/days/${date}/reorder`, { ids }),
  copyDay: (date, to) => req('POST', `/api/days/${date}/copy`, { to }),
  runTask: (id) => req('POST', `/api/tasks/${id}/run`),
  cancelTask: (id) => req('POST', `/api/tasks/${id}/cancel`),
  runDay: (date) => req('POST', `/api/days/${date}/run`),
  cancelDay: (date) => req('POST', `/api/days/${date}/cancel`),
  updateSettings: (s) => req('PUT', '/api/settings', s),
  updateSystems: (systems) => req('PUT', '/api/systems', { systems }),
  suggestEnv: (name) => req('GET', `/api/systems/suggest?name=${encodeURIComponent(name)}`),
  envStatus: (names) => req('POST', '/api/env/status', { names }),
  updateEnv: (values) => req('PUT', '/api/env', { values }),
  createRecurrence: (r) => req('POST', '/api/recurrences', r),
  updateRecurrence: (id, r) => req('PUT', `/api/recurrences/${id}`, r),
  deleteRecurrence: (id) => req('DELETE', `/api/recurrences/${id}`),
  materialize: (from, to) => req('POST', '/api/recurrences/materialize', { from, to }),
};

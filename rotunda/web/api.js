// Thin client for the Rotunda API. Same origin in dev and production.
const TOKEN_KEY = 'rotunda.token';
const NAME_KEY = 'rotunda.name';

export const session = {
  get token() {
    return localStorage.getItem(TOKEN_KEY);
  },
  get name() {
    return localStorage.getItem(NAME_KEY);
  },
  set(token, name) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(NAME_KEY, name);
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(NAME_KEY);
  },
};

async function call(method, path, body, { keepalive = false } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (session.token) headers['x-auth-token'] = session.token;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, keepalive });
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  register: (username, password, code) => call('POST', '/api/register', { username, password, code }),
  login: (username, password) => call('POST', '/api/login', { username, password }),
  load: () => call('GET', '/api/save'),
  save: (save, opts) => call('PUT', '/api/save', { save }, opts),
  leaderboard: () => call('GET', '/api/leaderboard'),
};

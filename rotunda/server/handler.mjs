// API for accounts, saves and the leaderboard.
// Runs as an AWS Lambda (Function URL event format) and, via local.mjs, on localhost.
//
//   POST /api/register    { username, password, code? }  -> { token, username }
//   POST /api/login       { username, password }         -> { token, username }
//   GET  /api/save        (auth)                         -> { save, serverNow }
//   PUT  /api/save        (auth) { save }                -> { ok, serverNow }
//   GET  /api/leaderboard                                -> { players: [...] }
//
// Auth: send the token in the `X-Auth-Token` header.
import crypto from 'node:crypto';

const TOKEN_TTL_DAYS = 60;
const MAX_SAVE_BYTES = 64 * 1024;

export function makeHandler(store, opts = {}) {
  const secret = opts.tokenSecret || process.env.TOKEN_SECRET;
  const signupCode = opts.signupCode ?? process.env.SIGNUP_CODE ?? '';
  if (!secret) throw new Error('TOKEN_SECRET is not set');

  const sign = (username) => {
    const exp = Date.now() + TOKEN_TTL_DAYS * 86400e3;
    const body = Buffer.from(JSON.stringify({ u: username, exp })).toString('base64url');
    const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    return `${body}.${mac}`;
  };

  const verify = (token) => {
    if (!token || typeof token !== 'string') return null;
    const [body, mac] = token.split('.');
    if (!body || !mac) return null;
    const want = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    const a = Buffer.from(mac);
    const b = Buffer.from(want);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const { u, exp } = JSON.parse(Buffer.from(body, 'base64url').toString());
      return exp > Date.now() ? u : null;
    } catch {
      return null;
    }
  };

  return async function handler(event) {
    const method = event.requestContext?.http?.method || event.httpMethod || 'GET';
    const path = (event.rawPath || event.path || '/').replace(/\/+$/, '');
    const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    let body = {};
    if (event.body) {
      try {
        const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body;
        body = JSON.parse(raw);
      } catch {
        return json(400, { error: 'Bad JSON' });
      }
    }

    try {
      if (method === 'POST' && path === '/api/register') {
        const username = cleanName(body.username);
        if (!username) return json(400, { error: 'Username: 3–20 letters, numbers, _ or -' });
        if (typeof body.password !== 'string' || body.password.length < 6)
          return json(400, { error: 'Password must be at least 6 characters' });
        if (signupCode && body.code !== signupCode) return json(403, { error: 'Wrong invite code' });
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = await scrypt(body.password, salt);
        const created = await store.createUser({
          username,
          display: String(body.username).trim(),
          salt,
          hash,
          createdAt: Date.now(),
        });
        if (!created) return json(409, { error: 'That name is taken' });
        return json(200, { token: sign(username), username: created.display });
      }

      if (method === 'POST' && path === '/api/login') {
        const username = cleanName(body.username);
        const user = username && (await store.getUser(username));
        if (!user || typeof body.password !== 'string') return json(401, { error: 'Wrong name or password' });
        const hash = await scrypt(body.password, user.salt);
        if (!crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex')))
          return json(401, { error: 'Wrong name or password' });
        return json(200, { token: sign(username), username: user.display });
      }

      if (path === '/api/save') {
        const username = verify(headers['x-auth-token']);
        if (!username) return json(401, { error: 'Please log in again' });
        if (method === 'GET') {
          const user = await store.getUser(username);
          if (!user) return json(401, { error: 'Please log in again' });
          return json(200, { save: user.save ? JSON.parse(user.save) : null, serverNow: Date.now() });
        }
        if (method === 'PUT') {
          const save = body.save;
          if (!save || typeof save !== 'object') return json(400, { error: 'No save' });
          const raw = JSON.stringify(save);
          if (raw.length > MAX_SAVE_BYTES) return json(413, { error: 'Save too large' });
          const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
          await store.putSave(username, raw, {
            lifetimePeople: num(save.lifetimePeople),
            runPeople: num(save.runPeople),
            rebirths: num(save.rebirths),
            won: !!save.won,
            bestRunTime: save.bestRunTime == null ? null : num(save.bestRunTime),
            updatedAt: Date.now(),
          });
          return json(200, { ok: true, serverNow: Date.now() });
        }
      }

      if (method === 'GET' && path === '/api/leaderboard') {
        const users = await store.listUsers();
        const players = users
          .map((u) => ({
            name: u.display,
            people: u.lifetimePeople || 0,
            run: u.runPeople || 0,
            rebirths: u.rebirths || 0,
            won: !!u.won,
            bestRunTime: u.bestRunTime ?? null,
            updatedAt: u.updatedAt || u.createdAt,
          }))
          .sort((a, b) => b.people - a.people)
          .slice(0, 100);
        return json(200, { players });
      }

      if (method === 'GET' && path === '/api/health') return json(200, { ok: true });

      return json(404, { error: 'Not found' });
    } catch (err) {
      console.error(err);
      return json(500, { error: 'Server error' });
    }
  };
}

function cleanName(n) {
  if (typeof n !== 'string') return null;
  const t = n.trim();
  return /^[A-Za-z0-9_-]{3,20}$/.test(t) ? t.toLowerCase() : null;
}

function scrypt(password, salt) {
  return new Promise((res, rej) =>
    crypto.scrypt(password, salt, 32, (err, key) => (err ? rej(err) : res(key.toString('hex')))),
  );
}

function json(statusCode, data) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(data),
  };
}

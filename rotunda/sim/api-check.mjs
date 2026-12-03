// Smoke test for the API handler with an in-memory store. `npm run check`
import assert from 'node:assert/strict';
import { makeHandler } from '../server/handler.mjs';

const mem = {};
const store = {
  getUser: async (u) => (mem[u] ? { ...mem[u] } : null),
  createUser: async (x) => (mem[x.username] ? null : ((mem[x.username] = x), x)),
  putSave: async (u, save, meta) => Object.assign(mem[u], { save, ...meta }),
  listUsers: async () => Object.values(mem),
};
const h = makeHandler(store, { tokenSecret: 'test', signupCode: 'door' });
const call = async (method, path, body, token) => {
  const r = await h({ rawPath: path, requestContext: { http: { method } }, headers: token ? { 'X-Auth-Token': token } : {}, body: body && JSON.stringify(body) });
  return { status: r.statusCode, ...JSON.parse(r.body) };
};

assert.equal((await call('POST', '/api/register', { username: 'Ada', password: 'secret1' })).status, 403);
const reg = await call('POST', '/api/register', { username: 'Ada', password: 'secret1', code: 'door' });
assert.equal(reg.status, 200);
assert.equal((await call('POST', '/api/register', { username: 'ada', password: 'secret1', code: 'door' })).status, 409);
assert.equal((await call('POST', '/api/login', { username: 'ADA', password: 'nope' })).status, 401);
const log = await call('POST', '/api/login', { username: 'ada', password: 'secret1' });
assert.equal(log.status, 200);
assert.equal((await call('GET', '/api/save', null, 'bad.token')).status, 401);
assert.equal((await call('GET', '/api/save', null, log.token)).save, null);
assert.equal((await call('PUT', '/api/save', { save: { lifetimePeople: 1234, rebirths: 2, money: 5 } }, log.token)).status, 200);
assert.equal((await call('GET', '/api/save', null, log.token)).save.money, 5);
const lb = await call('GET', '/api/leaderboard');
assert.deepEqual(lb.players.map((p) => [p.name, p.people, p.rebirths]), [['Ada', 1234, 2]]);
assert.ok(!JSON.stringify(lb).includes('hash'));
console.log('API checks passed');

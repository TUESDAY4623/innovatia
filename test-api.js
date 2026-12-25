// Automated API tests for innovatia (uses in-memory storage when MONGODB_URI is unset)
process.env.NODE_ENV = 'test';
delete process.env.MONGODB_URI;
process.env.PORT = process.env.TEST_PORT || '5095';

const app = require('./server.js');
const BASE = `http://localhost:${process.env.PORT}`;

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.error(`  ❌ ${name}`); }
}
async function j(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  return [r.status, await r.json().catch(() => null)];
}

const server = app.listen(process.env.PORT, async () => {
  try {
    let [s, h] = await j('GET', '/api/health');
    check('health 200 + memory storage', s === 200 && h.storage === 'memory');

    [s] = await j('GET', '/api/teams');
    check('list empty 200', s === 200);

    let created;
    [s, created] = await j('POST', '/api/teams', { name: 'Team Alpha', round1: 10, round2: 20 });
    check('create 201 with total 30', s === 201 && created.total === 30);

    [s] = await j('POST', '/api/teams', { name: 'Team Alpha' });
    check('duplicate name 409', s === 409);

    [s] = await j('POST', '/api/teams', { name: '  ' });
    check('blank name 400', s === 400);

    let upd;
    [s, upd] = await j('PATCH', '/api/teams/' + created._id, { round3: 30 });
    check('patch total 60', s === 200 && upd.total === 60);

    [s] = await j('GET', '/api/teams/' + created._id);
    check('get by id 200', s === 200);

    [s] = await j('PATCH', '/api/teams/nope', { round1: 1 });
    check('patch missing 404', s === 404);

    [s] = await j('DELETE', '/api/teams/' + created._id);
    check('delete 200', s === 200);

    [s] = await j('DELETE', '/api/teams/' + created._id);
    check('delete missing 404', s === 404);

    const html = await fetch(BASE + '/');
    check('static index.html 200', html.status === 200);
  } finally {
    console.log(`\n${pass} passed, ${fail} failed`);
    server.close(() => { process.exitCode = fail ? 1 : 0; });
  }
});

// js/api-server.js as the panel runs it: starting, advertising its port, stopping and port clashes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const net = require('node:net');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'portablestudio-srv-'));
process.env.PORTABLESTUDIO_HOME = path.join(tmp, 'home');
process.env.PORTABLESTUDIO_DOCS = path.join(tmp, 'docs');
process.env.PORTABLESTUDIO_TEMPLATES = path.join(tmp, 'templates');

const ROOT = path.join(__dirname, '..');
const core = (n) => require(path.join(ROOT, 'core', n));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

async function until(check) {
  const end = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${check}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

function loadServer(port) {
  const ctx = {
    process,
    window: { addEventListener() {} },
    Host: { info: { app: 'illustrator' }, node: require, core },
    Studio: {
      status: () => ({ app: 'illustrator' }),
      core: {
        paths: { ...core('paths'), PORTS: { illustrator: port } },
        settings: core('settings'), brands: core('brands'), templates: core('templates'),
        color: core('color'), packs: core('packs'), license: core('license'),
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(`${fs.readFileSync(path.join(ROOT, 'js', 'api-server.js'), 'utf8')}\nthis.ApiServer = ApiServer;`, ctx);
  return ctx.ApiServer;
}

test('starts, answers with the saved token, stops and can start again', async () => {
  const port = await freePort();
  const api = loadServer(port);
  const runtime = core('paths').paths.runtimeFile('illustrator');
  for (let round = 0; round < 2; round++) {
    api.start();
    await until(() => api.state.running);
    assert.equal(JSON.parse(fs.readFileSync(runtime, 'utf8')).port, port);
    const res = await fetch(`http://127.0.0.1:${port}/v1/status`, {
      headers: { Authorization: `Bearer ${core('settings').load().apiToken}`, Connection: 'close' },
    });
    assert.deepEqual(await res.json(), { ok: true, data: { app: 'illustrator' } });
    api.stop();
    assert.equal(api.state.running, false);
    assert.equal(fs.existsSync(runtime), false);
  }
});

test('a port that is already taken is reported, not thrown', async () => {
  const port = await freePort();
  const blocker = net.createServer();
  await new Promise((r) => blocker.listen(port, '127.0.0.1', r));
  try {
    const api = loadServer(port);
    api.start();
    await until(() => api.state.error);
    assert.match(api.state.error, /already in use/);
    assert.equal(api.state.running, false);
  } finally {
    blocker.close();
  }
});

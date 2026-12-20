// One test per bug fixed in 0.4.0, so none of them can come back unnoticed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'portablestudio-reg-'));
process.env.PORTABLESTUDIO_HOME = path.join(tmp, 'home');
process.env.PORTABLESTUDIO_DOCS = path.join(tmp, 'docs');
process.env.PORTABLESTUDIO_TEMPLATES = path.join(tmp, 'templates');
process.env.ANTHROPIC_API_KEY = '';

const ROOT = path.join(__dirname, '..');
const { createApi } = require('../core/api');
const brands = require('../core/brands');
const color = require('../core/color');
const copy = require('../core/copy');
const httpClient = require('../core/http');
const license = require('../core/license');
const packs = require('../core/packs');
const corePaths = require('../core/paths');
const settings = require('../core/settings');
const templates = require('../core/templates');
const { createZip, readZip } = require('../core/zip');

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
});

// ---- files and names ----
test('brand names cannot escape or break the output folder', () => {
  const { safeFileName } = corePaths;
  assert.equal(safeFileName('..'), 'Untitled');
  assert.equal(safeFileName('.'), 'Untitled');
  assert.equal(safeFileName('Acme Inc.'), 'Acme Inc'); // Windows drops trailing dots
  assert.equal(safeFileName('CON'), '_CON'); // reserved device name
  assert.equal(safeFileName('Nike: Air/Max'), 'Nike AirMax');
  assert.equal(safeFileName('.hidden co'), '.hidden co');
});

test('file URLs keep # and ? in folder names', () => {
  const p = process.platform === 'win32' ? 'C:\\Clients\\#1 Coffee\\100% logo.png' : '/Clients/#1 Coffee/100% logo?.png';
  const url = corePaths.fileUrl(p);
  assert.ok(!url.includes('#'));
  assert.equal(require('node:url').fileURLToPath(url), p);
});

test('JSON files saved with a byte order mark still load', () => {
  const f = path.join(tmp, 'bom.json');
  fs.writeFileSync(f, '\ufeff{"a":1}');
  assert.deepEqual(corePaths.readJson(f, {}), { a: 1 });
});

// ---- brands ----
test('updating with an invalid colour keeps the saved colour', () => {
  const b = brands.save({ name: 'Keep Colours', colors: { primary: '#112233' } });
  assert.equal(brands.update(b.id, { colors: { primary: 'reddish' } }).colors.primary, '#112233');
});

// ---- templates ----
test('one broken template.json does not hide the whole library', () => {
  const dir = process.env.PORTABLESTUDIO_TEMPLATES;
  const add = (folder, meta) => {
    fs.mkdirSync(path.join(dir, folder), { recursive: true });
    fs.writeFileSync(path.join(dir, folder, 'template.json'), JSON.stringify(meta));
  };
  add('good', { id: 'good', name: 'Good', app: 'illustrator', file: 'template.ai' });
  add('nameless', { app: 'illustrator', file: 'template.ai' });
  add('copied-folder', { id: 'good', name: 'Copy', app: 'illustrator', file: 'template.ai' });
  add('half.downloading', { id: 'half', name: 'Half', app: 'illustrator', file: 'template.ai' });
  assert.deepEqual(templates.list().map((t) => t.id).sort(), ['copied-folder', 'good', 'nameless']);
});

// ---- colour ----
test('contrast ratings use the exact ratio, not the rounded one', () => {
  // Find greys whose ratio rounds up to a threshold that they do not reach.
  const lum = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = (h) => { const { r, g, b } = color.hexToRgb(h); return 0.2126 * lum(r) + 0.7152 * lum(g) + 0.0722 * lum(b); };
  let checked = 0;
  for (let r = 0; r < 256 && checked < 3; r++) {
    for (let g = 60; g < 160 && checked < 3; g++) {
      const hex = color.rgbToHex({ r, g, b: 100 });
      const exact = 1.05 / (L(hex) + 0.05);
      if (exact < 4.5 && exact >= 4.495) {
        assert.equal(color.describe(hex).contrast.white.rating, 'AA Large', `${hex} is ${exact}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 0);
});

// ---- AI copy ----
const okResponse = { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"headline":"H","values":[],"slides":[]}' }] };
async function requestFor(model) {
  settings.update({ aiModel: model });
  let sent;
  const client = { beta: { messages: { create: async (req) => { sent = req; return okResponse; } } } };
  try {
    await copy.generateCopy(brands.normalize({ name: 'X' }), { client });
  } finally {
    settings.update({ aiModel: settings.DEFAULTS.aiModel });
  }
  return sent;
}

test('AI copy only sends options the chosen model accepts', async () => {
  const opus = await requestFor('claude-opus-5-5');
  assert.equal(opus.output_config.effort, 'medium');
  assert.equal(opus.fallbacks, 'default');
  const haiku = await requestFor('claude-haiku-5-5');
  assert.equal(haiku.output_config.effort, 'medium');
  assert.equal('fallbacks' in haiku, false);
  assert.equal('betas' in haiku, false);
});

test('a saved Haiku 4.5 choice moves to Haiku 5.5', async () => {
  // Haiku 4.5 rejects the effort option, so this choice in the panel could never work.
  assert.equal((await requestFor('claude-haiku-4-5')).model, 'claude-haiku-5-5');
});

test('the SDK error classes used for friendly messages exist', () => {
  const sdk = require('@anthropic-ai/sdk');
  for (const n of ['AuthenticationError', 'RateLimitError', 'APIConnectionError', 'APIError']) {
    assert.equal(typeof sdk.default[n], 'function', n);
  }
});

// ---- http ----
test('a connection dropped mid-download fails instead of hanging', async () => {
  const { server, port } = await listen((req, res) => {
    res.writeHead(200, { 'Content-Length': 1000 });
    res.write('partial');
    setTimeout(() => res.destroy(), 20);
  });
  let timer;
  const hang = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('HUNG')), 1500); });
  try {
    await assert.rejects(Promise.race([httpClient.request(`http://127.0.0.1:${port}/`), hang]), (e) => e.message !== 'HUNG');
  } finally {
    clearTimeout(timer);
    server.close();
  }
});

// ---- local API ----
async function withApi(studio, fn) {
  const { server, port } = await listen(createApi({ studio, brands, templates, color, packs, license, settings, getToken: () => 't' }));
  const call = (method, route, raw) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: route, method, headers: { Authorization: 'Bearer t' } }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(d) }));
    });
    req.on('error', reject);
    req.end(raw);
  });
  try {
    await fn(call);
  } finally {
    server.close();
  }
}

test('an oversized API request gets a 413 answer, not a dropped connection', () => withApi({}, async (call) => {
  const r = await call('POST', '/v1/brands', Buffer.alloc(6 * 1024 * 1024, 'a'));
  assert.equal(r.status, 413);
}));

test('the API rejects malformed bodies with clear messages', () => withApi({ generate: async () => ({}) }, async (call) => {
  for (const raw of ['null', '[1]', '"x"']) {
    const r = await call('POST', '/v1/brands', raw);
    assert.equal(r.status, 400);
    assert.match(r.body.error, /JSON object/);
  }
  const g = await call('POST', '/v1/generate', JSON.stringify({ brand: { name: 'X' }, templateIds: 'abc' }));
  assert.equal(g.status, 400);
  assert.match(g.body.error, /templateIds/);
}));

test('saving copy never overwrites the rest of the brand', async () => {
  const saved = brands.save({ name: 'Copy Safe', tagline: 'Keep me', colors: { primary: '#010203' } });
  const studio = { writeCopy: async () => ({ headline: 'New' }) };
  await withApi(studio, async (call) => {
    await call('POST', '/v1/copy', JSON.stringify({ brand: { id: saved.id, name: 'Copy Safe' }, save: true }));
    const after = brands.get(saved.id);
    assert.equal(after.copy.headline, 'New');
    assert.equal(after.tagline, 'Keep me');
    assert.equal(after.colors.primary, '#010203');
    const r = await call('POST', '/v1/copy', JSON.stringify({ brand: { name: 'Unsaved' }, save: true }));
    assert.equal(r.status, 400);
    assert.match(r.body.error, /saved brand/);
  });
});

// ---- licence ----
test('a rate-limited licence check does not revoke a valid licence', async () => {
  settings.update({ license: { key: 'K', instanceId: 'i', status: 'active', lastValidated: new Date().toISOString() } });
  try {
    await assert.rejects(license.validate(async () => ({ status: 429, json: { message: 'Too Many Attempts.' } })), /unavailable/);
    assert.equal(settings.load().license.status, 'active');
  } finally {
    settings.update({ license: settings.DEFAULTS.license });
  }
});

// ---- packs ----
test('a pack zip cannot pollute Object.prototype', () => {
  const f = path.join(tmp, 'proto.zip');
  fs.writeFileSync(f, createZip([
    { name: 'pack.json', data: Buffer.from('{"id":"p"}') },
    { name: 'templates/__proto__/polluted', data: Buffer.from('x') },
  ]));
  try {
    assert.throws(() => packs.installPackFile(f), /Invalid template id/);
    assert.equal({}.polluted, undefined);
  } finally {
    delete Object.prototype.polluted;
  }
});

test('a pack with one bad template installs nothing', () => {
  const f = path.join(tmp, 'half.zip');
  const t = (id, file) => ({ name: `templates/${id}/template.json`, data: Buffer.from(JSON.stringify({ name: id, file })) });
  fs.writeFileSync(f, createZip([
    { name: 'pack.json', data: Buffer.from('{"id":"p"}') },
    t('first-ok', 'template.ai'), { name: 'templates/first-ok/template.ai', data: Buffer.from('x') },
    t('second-bad', 'template.ai'),
  ]));
  assert.throws(() => packs.installPackFile(f), /missing template\.ai/);
  assert.equal(fs.existsSync(path.join(process.env.PORTABLESTUDIO_TEMPLATES, 'first-ok')), false);
});

test('damaged zip entries are detected', () => {
  const zip = createZip([{ name: 'a.txt', data: Buffer.from('hello') }]);
  zip[zip.indexOf('hello')] ^= 1;
  assert.throws(() => readZip(zip), /damaged/i);
  assert.throws(() => readZip(zip.subarray(10)), /zip/i);
});

test('a web catalog cannot read local files or use odd links', async () => {
  const local = path.join(tmp, 'private');
  fs.mkdirSync(local, { recursive: true });
  fs.writeFileSync(path.join(local, 'template.json'), '{"name":"x","file":"template.ai"}');
  fs.writeFileSync(path.join(local, 'template.ai'), 'secret');
  const { server, port } = await listen((req, res) => res.end(JSON.stringify({
    packs: [
      { id: 'steal', purchaseUrl: 'file:///C:/evil.exe', templates: [{ id: 'stolen', path: `${require('node:url').pathToFileURL(local)}/` }] },
      { id: 'no-path', purchaseUrl: 'https://shop.example/x', templates: [{ id: 'nothing' }] },
    ],
  })));
  const url = `http://127.0.0.1:${port}/catalog.json`;
  try {
    await assert.rejects(packs.installPack(url, 'steal'), /Refused/);
    await assert.rejects(packs.installPack(url, 'no-path'), /path/);
    const catalog = await packs.loadCatalog(url);
    assert.equal(catalog.packs[0].purchaseUrl, '');
    assert.equal(catalog.packs[1].purchaseUrl, 'https://shop.example/x');
  } finally {
    server.close();
  }
});

// ---- host scripts ----
function hostBrand() {
  const ctx = { PortableStudio: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'host', 'lib', 'brand.jsx'), 'utf8'), ctx);
  return ctx.PortableStudio.brand;
}

test('multi-line copy uses the paragraph break Illustrator reports back', () => {
  const v = hostBrand().buildValues({ name: 'X', copy: { about: 'One\nTwo\r\nThree' } });
  assert.equal(v['copy.about'], 'One\rTwo\rThree');
});

test('values missing from an update keep what the document still shows', () => {
  const merged = hostBrand().mergeValues({ 'copy.headline': 'Old', 'brand.name': 'A' }, { 'brand.name': 'B' });
  assert.equal(merged['copy.headline'], 'Old');
  assert.equal(merged['brand.name'], 'B');
});

// ---- studio (panel logic, run with a stand-in for the Adobe host) ----
function loadStudio(call) {
  const ctx = {
    console, Buffer, process, setTimeout, Promise,
    Host: {
      info: { app: 'illustrator', root: ROOT.replace(/\\/g, '/') },
      node: require,
      core: (n) => require(path.join(ROOT, 'core', n)),
      call,
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'studio.js'), 'utf8') + '\nthis.Studio = Studio;', ctx);
  ctx.Studio.init();
  return ctx.Studio;
}

function realTemplate(id) {
  const dir = path.join(process.env.PORTABLESTUDIO_TEMPLATES, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'template.ai'), id);
  fs.writeFileSync(path.join(dir, 'template.json'), JSON.stringify({ id, name: id, app: 'illustrator', file: 'template.ai', pages: 1 }));
}

test('one failing template does not lose the rest of a batch', async () => {
  realTemplate('batch-a');
  realTemplate('batch-b');
  const studio = loadStudio(async (name, arg) => {
    if (arg.templateId === 'batch-a') throw new Error('Illustrator hiccup');
    return { outputs: {}, report: { warnings: [] } };
  });
  const res = await studio.generate({ brand: { name: 'Batch' }, templateIds: ['batch-a', 'batch-b'] });
  assert.equal(res.results.length, 2);
  assert.equal(res.results[0].failed, true);
  assert.match(res.results[0].reason, /hiccup/);
  assert.ok(res.results[1].outputDir);
  await assert.rejects(studio.generate({ brand: { name: 'Batch' }, templateIds: ['batch-a'] }), /hiccup/);
});

test('a changed image gets a new link name, so updates notice it', async () => {
  realTemplate('links');
  const photo = path.join(tmp, 'photo.jpg');
  const seen = [];
  const studio = loadStudio(async (name, arg) => {
    seen.push(path.basename(arg.brand.images.photo1));
    return { outputs: {}, report: { warnings: [] } };
  });
  const run = () => studio.generate({ brand: { name: 'Links', images: { photo1: photo } }, templateIds: ['links'] });
  fs.writeFileSync(photo, 'one');
  await run();
  await run();
  fs.writeFileSync(photo, 'two');
  await run();
  assert.equal(seen[0], seen[1]);
  assert.notEqual(seen[1], seen[2]);
});

// ---- release ----
test('the version is the same everywhere it is written', () => {
  const { version } = require('../package.json');
  const manifest = fs.readFileSync(path.join(ROOT, 'CSXS', 'manifest.xml'), 'utf8');
  assert.equal(manifest.match(/ExtensionBundleVersion="([^"]+)"/)[1], version);
  assert.equal(manifest.match(/<Extension Id="[^"]+" Version="([^"]+)"/)[1], version);
  assert.equal(require('../package-lock.json').version, version);
});

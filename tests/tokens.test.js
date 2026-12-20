// Design tokens, text-safe colours and moving brands between files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'portablestudio-tokens-'));
process.env.PORTABLESTUDIO_DOCS = path.join(tmp, 'docs');
process.env.PORTABLESTUDIO_TEMPLATES = path.join(tmp, 'templates');

const brands = require('../core/brands');
const color = require('../core/color');
const templates = require('../core/templates');
const tokens = require('../core/tokens');

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const brand = { name: 'Evil */ Co', colors: { primary: '#E4572E' }, fonts: { heading: 'Odd "Font"' } };

test('tokens cover colours and fonts and cannot break out of comments or strings', () => {
  const t = tokens.buildTokens(brand);
  assert.match(t.css, /--color-primary: #E4572E;/);
  assert.match(t.css, /--color-primary-tint-20: #/);
  assert.match(t.css, /--font-heading: "Odd \\"Font\\"";/);
  assert.equal(t.css.match(/\*\//g).length, 1);
  assert.match(t.scss, /^\$color-accent: #/m);
  assert.match(t.tailwind, /@theme \{/);
  assert.equal(t.json.color.primary.base.$value, '#E4572E');
  assert.equal(t.json.font.heading.$type, 'fontFamily');
  assert.equal('body' in t.json.font, false);
});

test('the .ase file holds global swatches named like the template roles', () => {
  const { ase } = tokens.buildTokens(brand);
  assert.equal(ase.toString('ascii', 0, 4), 'ASEF');
  assert.equal(ase.readUInt32BE(8), 3);
  let p = 12;
  const found = [];
  for (let i = 0; i < 3; i++) {
    assert.equal(ase.readUInt16BE(p), 1);
    const len = ase.readUInt32BE(p + 2);
    const body = ase.subarray(p + 6, p + 6 + len);
    const n = body.readUInt16BE(0);
    const name = Buffer.from(body.subarray(2, 2 + n * 2)).swap16().toString('utf16le').replace(/\0$/, '');
    const o = 2 + n * 2;
    assert.equal(body.toString('ascii', o, o + 4), 'RGB ');
    const rgb = [0, 1, 2].map((k) => Math.round(body.readFloatBE(o + 4 + k * 4) * 255));
    assert.equal(body.readUInt16BE(o + 16), 0);
    assert.equal(len, o + 18);
    found.push([name, rgb]);
    p += 6 + len;
  }
  assert.equal(p, ase.length);
  assert.deepEqual(found[0], ['Primary', [228, 87, 46]]);
  assert.deepEqual(found.map((f) => f[0]), ['Primary', 'Secondary', 'Accent']);
});

test('text-safe shades always reach AA and leave readable colours alone', () => {
  for (const hex of ['#E4572E', '#F3A712', '#FFFFFF', '#000000', '#808080', '#29335C']) {
    const d = color.describe(hex);
    assert.notEqual(color.describe(d.textSafe.onWhite).contrast.white.rating, 'Fail');
    assert.match(color.describe(d.textSafe.onWhite).contrast.white.rating, /^AA(A)?$/);
    assert.match(color.describe(d.textSafe.onBlack).contrast.black.rating, /^AA(A)?$/);
  }
  assert.equal(color.describe('#29335C').textSafe.onWhite, '#29335C');
});

test('brands can be exported, imported as new profiles and duplicated', () => {
  const saved = brands.save({ name: 'Café Lumen', tagline: 'Hi', logos: { mark: path.join(tmp, 'gone.svg') } });
  const file = brands.exportToFile(saved, tmp);
  const { brand: copy, missing } = brands.importFromFile(file);
  assert.notEqual(copy.id, saved.id);
  assert.equal(copy.tagline, 'Hi');
  assert.deepEqual(missing, [path.join(tmp, 'gone.svg')]);
  assert.equal(brands.duplicate(saved.id).name, 'Café Lumen copy');
  fs.writeFileSync(path.join(tmp, 'x.json'), '[]');
  assert.throws(() => brands.importFromFile(path.join(tmp, 'x.json')), /not a PortableStudio brand/);
});

test('templates can be deleted, but only inside the library', () => {
  const dir = path.join(process.env.PORTABLESTUDIO_TEMPLATES, 'old');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'template.json'), '{"name":"Old","app":"illustrator","file":"template.ai"}');
  templates.remove('old');
  assert.equal(fs.existsSync(dir), false);
  assert.throws(() => templates.remove('../docs'), /Invalid template id/);
});

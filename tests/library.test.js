// The user's templates live outside the extension folder, because updating replaces that folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'portablestudio-lib-'));
const USER = process.env.PORTABLESTUDIO_TEMPLATES = path.join(tmp, 'user');
const BUILTIN = process.env.PORTABLESTUDIO_BUILTIN_TEMPLATES = path.join(tmp, 'extension', 'templates');

const templates = require('../core/templates');
const ROOT = path.join(__dirname, '..');

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function add(base, id, name = id) {
  fs.mkdirSync(path.join(base, id), { recursive: true });
  fs.writeFileSync(path.join(base, id, 'template.ai'), name);
  fs.writeFileSync(path.join(base, id, 'template.json'), JSON.stringify({ id, name, app: 'illustrator', file: 'template.ai' }));
}

test('by default the library is in Documents, not in the extension folder', () => {
  const saved = { ...process.env };
  delete process.env.PORTABLESTUDIO_TEMPLATES;
  delete process.env.PORTABLESTUDIO_BUILTIN_TEMPLATES;
  process.env.PORTABLESTUDIO_DOCS = path.join(tmp, 'docs');
  try {
    const { paths } = require('../core/paths');
    assert.equal(paths.templates(), path.join(tmp, 'docs', 'Templates'));
    assert.equal(paths.builtinTemplates(), path.join(ROOT, 'templates'));
  } finally {
    Object.assign(process.env, saved);
    delete process.env.PORTABLESTUDIO_DOCS;
  }
});

test('every bundled template is listed as built-in', () => {
  const shipped = fs.readdirSync(path.join(ROOT, 'templates'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.deepEqual([...templates.BUNDLED].sort(), shipped.sort());
});

test('templates saved in the extension folder by older versions move to the library', () => {
  add(BUILTIN, 'logo-presentation');
  add(BUILTIN, 'my-client-template');
  add(BUILTIN, 'bought-pack');
  add(USER, 'bought-pack', 'newer copy');
  assert.deepEqual(templates.migrateOld(), ['my-client-template']);
  assert.ok(fs.existsSync(path.join(USER, 'my-client-template', 'template.ai')));
  assert.equal(templates.get('bought-pack').name, 'newer copy');
  templates.remove('my-client-template');
  assert.deepEqual(templates.migrateOld(), []); // a deleted template must not come back
});

test('built-in templates cannot be deleted, and editing one changes a copy', () => {
  assert.equal(templates.get('logo-presentation').builtin, true);
  assert.throws(() => templates.remove('logo-presentation'), /built-in/i);
  const mine = templates.editable('logo-presentation');
  assert.ok(mine.filePath.startsWith(USER));
  assert.equal(templates.get('logo-presentation').builtin, false);
  assert.equal(templates.list().filter((t) => t.id === 'logo-presentation').length, 1);
  templates.remove('logo-presentation'); // removes the copy; the original is back
  assert.equal(templates.get('logo-presentation').builtin, true);
});

test('a new template never takes the id of a built-in one', () => {
  assert.equal(templates.createSlot('Logo Presentation', '.ai').id, 'logo-presentation-2');
});

test('installers keep templates when they replace an older version', () => {
  const iss = fs.readFileSync(path.join(ROOT, 'installer/windows/PortableStudio.iss'), 'utf8');
  const wiped = [...iss.matchAll(/^Type: filesandordirs; Name: "\{app\}\\([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(wiped.includes('core') && wiped.includes('vendor'));
  assert.ok(!wiped.includes('*') && !wiped.includes('templates'));
});

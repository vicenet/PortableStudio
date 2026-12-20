// Where PortableStudio keeps its files. Shared by the panel (CEP Node) and the MCP server.
'use strict';
const os = require('os');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

// Each host app's panel serves the local API on its own port.
const PORTS = { illustrator: 7391, photoshop: 7392 };

function appDataDir() {
  if (process.env.PORTABLESTUDIO_HOME) return process.env.PORTABLESTUDIO_HOME;
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'PortableStudio');
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'PortableStudio');
  return path.join(os.homedir(), '.config', 'portablestudio');
}

// User-visible files (brands, output) live in Documents.
function documentsDir() {
  if (process.env.PORTABLESTUDIO_DOCS) return process.env.PORTABLESTUDIO_DOCS;
  return path.join(os.homedir(), 'Documents', 'PortableStudio');
}

const paths = {
  root: ROOT,
  config: path.join(ROOT, 'config'),
  // The user's own templates and installed packs. Not inside the extension: updating replaces that
  // folder, and the macOS package installs it where users can't write.
  templates: () => process.env.PORTABLESTUDIO_TEMPLATES || path.join(documentsDir(), 'Templates'),
  // Templates that ship with PortableStudio (none when only PORTABLESTUDIO_TEMPLATES is set, as in tests).
  builtinTemplates: () => process.env.PORTABLESTUDIO_BUILTIN_TEMPLATES ||
    (process.env.PORTABLESTUDIO_TEMPLATES ? null : path.join(ROOT, 'templates')),
  appData: appDataDir,
  settingsFile: () => path.join(appDataDir(), 'settings.json'),
  runtimeFile: (app) => path.join(appDataDir(), 'runtime', `${app}.json`),
  brands: () => path.join(documentsDir(), 'Brands'),
  output: () => path.join(documentsDir(), 'Output'),
};

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); // Notepad may add a BOM
  } catch (e) {
    if (fallback !== undefined && (e.code === 'ENOENT' || e instanceof SyntaxError)) return fallback;
    throw e;
  }
}

function writeJson(file, data, mode) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
  .trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

// Safe as one folder or file name on Windows and macOS. Windows silently drops trailing dots (and
// Adobe then can't find the folder), and a name like ".." would leave the output folder.
function safeFileName(s) {
  const name = String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim().slice(0, 120).replace(/[. ]+$/, '');
  if (!name) return 'Untitled';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? `_${name}` : name;
}

// file:// URL for <img src>. Unlike encodeURI, this also escapes # and ?.
const fileUrl = (file) => pathToFileURL(file).toString();

// Documents/PortableStudio/Output/<brand>/<date time> - <label>
function brandOutputDir(brandName, label) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return ensureDir(path.join(paths.output(), safeFileName(brandName), `${stamp} - ${safeFileName(label)}`));
}

// Rejects ids that could escape their folder (../, slashes, etc.).
const isSafeId = (id) => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,80}$/i.test(id);

module.exports = { PORTS, paths, ensureDir, readJson, writeJson, slugify, safeFileName, isSafeId, fileUrl, brandOutputDir };

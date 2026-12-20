// Template library on disk: <id>/{template.ai|psd, thumbnail.png, template.json}, in two places: the
// templates that ship with PortableStudio, and the user's library in Documents. A user template with
// the same id as a built-in one replaces it.
'use strict';
const fs = require('fs');
const path = require('path');
const { paths, readJson, writeJson, slugify, isSafeId } = require('./paths');

const BUNDLED = ['essential-brand-guidelines', 'instagram-carousel', 'logo-presentation', 'sample-brand-guidelines'];

function loadConfig() {
  return {
    industries: readJson(path.join(paths.config, 'industries.json')),
    categories: readJson(path.join(paths.config, 'categories.json')),
    app: readJson(process.env.PORTABLESTUDIO_APP_CONFIG || path.join(paths.config, 'app.json'), {}),
  };
}

function list({ app, industry, category } = {}) {
  const dir = paths.templates();
  const own = !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && isSafeId(d.name)) // skips unfinished "<id>.downloading" folders
    .map((d) => d.name);
  return [...new Set([...own, ...(paths.builtinTemplates() ? BUNDLED : [])])]
    .map(find)
    .filter((t) => t && (!app || t.app === app) && matches(t, industry, category))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function readTemplate(dir) {
  const metaFile = path.join(dir, 'template.json');
  if (!fs.existsSync(metaFile)) return null;
  try {
    const meta = readJson(metaFile);
    meta.id = path.basename(dir); // the folder is what get() looks up, even if it was copied by hand
    meta.name = String(meta.name || meta.id);
    meta.dir = dir;
    meta.filePath = path.join(dir, path.basename(meta.file));
    meta.thumbPath = meta.thumbnail ? path.join(dir, path.basename(meta.thumbnail)) : null;
    meta.industries = meta.industries && meta.industries.length ? meta.industries : ['general'];
    return meta;
  } catch (e) {
    return null;
  }
}

function find(id) {
  const own = readTemplate(path.join(paths.templates(), id));
  if (own) return { ...own, builtin: false };
  const shipped = paths.builtinTemplates() && BUNDLED.includes(id) && readTemplate(path.join(paths.builtinTemplates(), id));
  return shipped ? { ...shipped, builtin: true } : null;
}

// Moves templates that versions before 0.4 saved inside the extension folder to the library.
// Returns the ids moved. Skipped in a source checkout, where that folder is the project's own.
function migrateOld() {
  const from = paths.builtinTemplates();
  if (!from || !fs.existsSync(from) || fs.existsSync(path.join(from, '..', '.git'))) return [];
  const moved = [];
  for (const d of fs.readdirSync(from, { withFileTypes: true })) {
    if (!d.isDirectory() || !isSafeId(d.name) || BUNDLED.includes(d.name) || !readTemplate(path.join(from, d.name))) continue;
    const dest = path.join(paths.templates(), d.name);
    if (fs.existsSync(dest)) continue;
    copyDir(path.join(from, d.name), dest);
    fs.rmSync(path.join(from, d.name), { recursive: true, force: true });
    moved.push(d.name);
  }
  return moved;
}

// Template folders are flat. Copied under a temporary name so a half-finished copy is never used.
function copyDir(src, dest) {
  const tmp = `${dest}.copying`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const f of fs.readdirSync(src, { withFileTypes: true })) {
    if (f.isFile()) fs.copyFileSync(path.join(src, f.name), path.join(tmp, f.name));
  }
  fs.renameSync(tmp, dest);
}

// The template to open for editing: a built-in one is copied to the library first.
function editable(id) {
  const t = get(id);
  if (!t.builtin) return t;
  copyDir(t.dir, path.join(paths.templates(), id));
  return get(id);
}

function get(id) {
  if (!isSafeId(id)) throw new Error(`Invalid template id: ${id}`);
  const t = find(id);
  if (!t) throw new Error(`Template not found: ${id}`);
  return t;
}

function matches(t, industry, category) {
  const industryOk = !industry || industry === 'general' ||
    t.industries.includes('general') || t.industries.includes(industry);
  return industryOk && (!category || t.category === category);
}

// Creates an empty templates/<id> folder and returns its paths.
function createSlot(name, ext) {
  const base = slugify(name) || 'template';
  let id = base;
  for (let n = 2; BUNDLED.includes(id) || fs.existsSync(path.join(paths.templates(), id)); n++) id = `${base}-${n}`;
  const dir = path.join(paths.templates(), id);
  fs.mkdirSync(dir, { recursive: true });
  return { id, dir, file: path.join(dir, 'template' + ext), thumb: path.join(dir, 'thumbnail.png') };
}

function writeMeta(slot, fields, scan) {
  const meta = {
    id: slot.id,
    name: fields.name,
    app: scan.app,
    category: fields.category,
    industries: fields.industries && fields.industries.length ? fields.industries : ['general'],
    description: fields.description || '',
    file: path.basename(slot.file),
    thumbnail: fs.existsSync(slot.thumb) ? 'thumbnail.png' : null,
    pages: scan.pages,
    size: { width: scan.width, height: scan.height },
    tags: [...scan.tags, ...scan.placeholders, ...scan.colorRoles.map((r) => `color.${r}`)],
    fontRoles: scan.fontStyles,
    author: fields.author || '',
    version: 1,
    created: new Date().toISOString().slice(0, 10),
  };
  writeJson(path.join(slot.dir, 'template.json'), meta);
  return meta;
}

// Deletes a template from the library. Deleting an edited built-in template restores the original.
function remove(id) {
  const t = get(id);
  if (t.builtin) throw new Error('Built-in templates can\'t be deleted.');
  fs.rmSync(t.dir, { recursive: true, force: true });
  return true;
}

function removeSlot(slot) {
  fs.rmSync(slot.dir, { recursive: true, force: true });
}

// What the API/MCP returns: no absolute paths beyond what a client needs.
function publicView(t) {
  return {
    id: t.id, name: t.name, app: t.app, category: t.category, industries: t.industries,
    description: t.description || '', pages: t.pages, size: t.size, tags: t.tags || [],
    thumbnail: t.thumbPath || null,
  };
}

module.exports = { BUNDLED, loadConfig, list, get, find, editable, migrateOld, matches, createSlot, writeMeta, remove, removeSlot, publicView };

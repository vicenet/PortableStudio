// Design tokens: a brand's colours and fonts as files that developers and other design apps can use.
//   tokens.css       CSS custom properties
//   tokens.scss      Sass variables
//   tailwind.css     Tailwind CSS v4 @theme
//   tokens.json      Design Tokens (W3C community group format)
//   <brand>.ase      Adobe swatches; global colours named Primary, Secondary and Accent, so loading
//                    them in Illustrator gives the swatches that templates need
'use strict';
const fs = require('fs');
const path = require('path');
const { brandOutputDir, slugify, writeJson } = require('./paths');
const { COLOR_ROLES, FONT_ROLES, normalize } = require('./brands');
const color = require('./color');

const comment = (s) => String(s).replace(/\*\//g, '').replace(/\s+/g, ' ').trim();
const cssString = (s) => `"${String(s).replace(/[\r\n]+/g, ' ').replace(/["\\]/g, '\\$&')}"`;
const title = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// [['color-primary', '#E4572E'], ['color-primary-tint-20', ...], ..., ['font-heading', '"Inter Bold"']]
function tokenList(brand) {
  const out = [];
  for (const role of COLOR_ROLES) {
    const d = color.describe(brand.colors[role]);
    out.push([`color-${role}`, d.hex], [`color-on-${role}`, d.bestText]);
    for (const t of d.tints) out.push([`color-${role}-tint-${t.amount}`, t.hex]);
    for (const s of d.shades) out.push([`color-${role}-shade-${s.amount}`, s.hex]);
    out.push([`color-${role}-text`, d.textSafe.onWhite]);
  }
  for (const role of FONT_ROLES) if (brand.fonts[role].name) out.push([`font-${role}`, cssString(brand.fonts[role].name)]);
  return out;
}

function tokenJson(brand) {
  const out = { $description: `${brand.name} design tokens`, color: {}, font: {} };
  for (const role of COLOR_ROLES) {
    const d = color.describe(brand.colors[role]);
    const entry = (hex) => ({ $type: 'color', $value: hex });
    out.color[role] = { base: entry(d.hex), on: entry(d.bestText), text: entry(d.textSafe.onWhite), tint: {}, shade: {} };
    for (const t of d.tints) out.color[role].tint[t.amount] = entry(t.hex);
    for (const s of d.shades) out.color[role].shade[s.amount] = entry(s.hex);
  }
  for (const role of FONT_ROLES) {
    if (brand.fonts[role].name) out.font[role] = { $type: 'fontFamily', $value: brand.fonts[role].name };
  }
  return out;
}

// Adobe Swatch Exchange file with one global RGB colour per entry.
function buildAse(swatches) {
  const blocks = swatches.map(({ name, hex }) => {
    const { r, g, b } = color.hexToRgb(hex);
    const chars = Buffer.from(`${name}\0`, 'utf16le').swap16();
    const body = Buffer.alloc(2 + chars.length + 4 + 12 + 2);
    body.writeUInt16BE(chars.length / 2, 0);
    chars.copy(body, 2);
    let o = 2 + chars.length;
    body.write('RGB ', o, 'ascii');
    o += 4;
    for (const v of [r, g, b]) { body.writeFloatBE(v / 255, o); o += 4; }
    body.writeUInt16BE(0, o); // 0 = global
    const head = Buffer.alloc(6);
    head.writeUInt16BE(0x0001, 0); // colour entry
    head.writeUInt32BE(body.length, 2);
    return Buffer.concat([head, body]);
  });
  const header = Buffer.alloc(12);
  header.write('ASEF', 0, 'ascii');
  header.writeUInt16BE(1, 4); // version 1.0
  header.writeUInt32BE(blocks.length, 8);
  return Buffer.concat([header, ...blocks]);
}

function buildTokens(input) {
  const brand = normalize(input);
  if (!brand.name) throw new Error('The brand needs a name.');
  const list = tokenList(brand);
  const banner = `/* ${comment(brand.name)} design tokens, made with PortableStudio */\n`;
  const vars = list.map(([k, v]) => `  --${k}: ${v};\n`).join('');
  return {
    css: `${banner}:root {\n${vars}}\n`,
    scss: banner + list.map(([k, v]) => `$${k}: ${v};\n`).join(''),
    tailwind: `${banner}@theme {\n${vars}}\n`,
    json: tokenJson(brand),
    ase: buildAse(COLOR_ROLES.map((r) => ({ name: title(r), hex: brand.colors[r] }))),
  };
}

// Writes every format into a new timestamped output folder.
function exportTokens({ brand }) {
  const t = buildTokens(brand);
  const dir = brandOutputDir(brand.name, 'Design Tokens');
  const files = [];
  const write = (name, data) => {
    files.push(path.join(dir, name));
    fs.writeFileSync(files[files.length - 1], data);
  };
  write('tokens.css', t.css);
  write('tokens.scss', t.scss);
  write('tailwind.css', t.tailwind);
  write(`${slugify(brand.name) || 'brand'}.ase`, t.ase);
  files.push(path.join(dir, 'tokens.json'));
  writeJson(files[files.length - 1], t.json);
  return { outputDir: dir, files, css: t.css };
}

module.exports = { buildTokens, exportTokens, buildAse };

#!/usr/bin/env node
// Starts the packaged MCP server the way a client would, from a copy with no node_modules nearby,
// so a dependency that didn't make it into the bundle fails the build. Run after scripts/package.js.
'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { version } = require('../package.json');

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'portablestudio-package-'));
  const app = path.join(tmp, 'app');
  fs.cpSync(path.join(__dirname, '..', 'dist', `PortableStudio-${version}`), app, { recursive: true });
  const client = new Client({ name: 'check-package', version: '1.0.0' });
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    assert.ok(!res.isError, `${name}: ${res.content[0].text}`);
    return JSON.parse(res.content[0].text);
  };
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [path.join(app, 'mcp', 'server.js')],
      env: { ...process.env, PORTABLESTUDIO_HOME: path.join(tmp, 'home'), PORTABLESTUDIO_DOCS: path.join(tmp, 'docs') },
    }));
    assert.equal(client.getServerVersion().version, version);
    assert.equal((await call('list_templates')).length, 4);
    const brand = await call('save_brand', { name: 'Package Check' });
    const { files } = await call('export_design_tokens', { brandId: brand.id });
    assert.ok(files.every((f) => fs.existsSync(f)));
    const Anthropic = require(path.join(app, 'vendor', 'anthropic-sdk.js')).default;
    assert.equal(typeof new Anthropic({ apiKey: 'test' }).beta.messages.create, 'function');
    console.log(`Packaged build works (${version}).`);
  } finally {
    await client.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../../../../');
const config = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'));
const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
const guide = fs.readFileSync(path.join(root, 'docs/integrations/craft-anything.md'), 'utf8');

test('Craft Anything MCP integration defaults to public web observation with restricted local permissions', () => {
  const server = config.mcpServers?.['craft-anything'];
  assert.ok(server, 'project MCP config must register Craft Anything');
  assert.equal(server.command, 'craft-anything-cli');

  const args = server.args;
  assert.ok(Array.isArray(args));
  assert.ok(args.includes('--clean-room'));
  assert.ok(args.includes('--restricted'));
  assert.ok(args.includes('--allow-web'));
  assert.ok(args.includes('--allow-capture'));
  assert.ok(!args.includes('--deep'), 'Deep mode must not be enabled by default');
  assert.ok(!args.includes('--allow-run'), 'local command execution must keep its consent gate');

  const projectIndex = args.indexOf('--project');
  assert.ok(projectIndex >= 0);
  assert.equal(args[projectIndex + 1], '.craft-anything/auto-one.cany');
});

test('Craft Anything investigation data is kept out of Git', () => {
  assert.match(ignore, /^\.craft-anything\/$/m);
  assert.match(guide, /Vercel/);
  assert.match(guide, /early alpha/);
  assert.match(guide, /실제 로컬 MCP 핸드셰이크는 아직 검증하지 못했습니다/);
});

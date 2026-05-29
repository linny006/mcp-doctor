#!/usr/bin/env node
// mcp-doctor — diagnose + manage your Claude Desktop / Claude Code MCP servers.
// Reads claude_desktop_config.json, pings each server, suggests fixes.
// Source data: github.com/linny006/mcp-servers-live (live-indexed, refreshed every 15min).
// No external dependencies. Works on Node 18+.

'use strict';

const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const INDEX_URL = 'https://raw.githubusercontent.com/linny006/mcp-servers-live/master/data/items.json';
const VERSION = '0.1.1';

// ── ANSI colors ────────────────────────────────────────────────────
const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  blue: '\x1b[34m', cyan: '\x1b[36m', gray: '\x1b[90m',
};
const isTTY = process.stdout.isTTY;
const c = (color, text) => isTTY ? `${C[color]}${text}${C.reset}` : text;

// ── HTTP / npm registry queries ────────────────────────────────────
function fetchJSON(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': `mcp-doctor/${VERSION}` }, timeout: timeoutMs }, (res) => {
      if (res.statusCode === 404) { resolve(null); return; }
      if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode} fetching ${url}`)); return; }
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(body)); }
        catch (e) { reject(new Error(`Invalid JSON from ${url}`)); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

// ── Locate claude_desktop_config.json ──────────────────────────────
function findClaudeConfig() {
  const home = os.homedir();
  const candidates = process.platform === 'darwin' ? [
    path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
  ] : process.platform === 'win32' ? [
    path.join(process.env.APPDATA || '', 'Claude', 'claude_desktop_config.json'),
  ] : [
    // Linux: not officially supported but some users symlink
    path.join(home, '.config', 'Claude', 'claude_desktop_config.json'),
    path.join(home, '.claude', 'claude_desktop_config.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// ── Parse server config ────────────────────────────────────────────
function parseServers(configPath) {
  let raw;
  try { raw = fs.readFileSync(configPath, 'utf8'); }
  catch (e) { return { error: `Cannot read ${configPath}: ${e.message}` }; }
  let cfg;
  try { cfg = JSON.parse(raw); }
  catch (e) { return { error: `Invalid JSON in ${configPath}: ${e.message}` }; }
  const servers = cfg.mcpServers || {};
  return { servers, raw: cfg };
}

// ── Health check a single server ───────────────────────────────────
async function checkServer(name, def) {
  const result = { name, def, status: 'unknown', details: [], fixes: [] };

  // Heuristic 1: npx/npm runner — check if package exists on npm registry
  if (def.command === 'npx' || (Array.isArray(def.args) && def.args.some(a => typeof a === 'string' && /^@?[\w/-]+$/.test(a)))) {
    // Find the package name (first arg that looks like a package after flags)
    const args = def.args || [];
    let pkg = null;
    for (const a of args) {
      if (a === '-y' || a === '--yes' || a.startsWith('-')) continue;
      if (typeof a === 'string' && (a.includes('/') || /^@?[a-z0-9][\w.-]*$/i.test(a))) {
        pkg = a;
        break;
      }
    }
    if (pkg) {
      result.details.push(`npm package: ${pkg}`);
      const npmUrl = `https://registry.npmjs.org/${encodeURIComponent(pkg).replace(/%40/, '@')}`;
      const data = await fetchJSON(npmUrl).catch(() => null);
      if (!data) {
        result.status = 'error';
        result.details.push(c('red', `package not found on npm`));
        result.fixes.push(`Package ${pkg} not on npm. May be renamed/private. Check upstream repo.`);
        return result;
      }
      const latest = data['dist-tags'] && data['dist-tags'].latest;
      result.details.push(`latest version: ${latest}`);
      const time = data.time && data.time[latest];
      if (time) {
        const daysSince = Math.floor((Date.now() - new Date(time).getTime()) / 86400000);
        result.details.push(`last published: ${daysSince} days ago`);
        if (daysSince > 180) {
          result.status = 'warn';
          result.fixes.push(`Package not updated in ${daysSince} days. May be unmaintained.`);
        }
      }
      if (result.status === 'unknown') result.status = 'ok';
      return result;
    }
  }

  // Heuristic 2: command points to a local file — check if it exists
  if (def.command && /^\//.test(def.command)) {
    if (fs.existsSync(def.command)) {
      result.status = 'ok';
      result.details.push(`local binary: ${def.command}`);
    } else {
      result.status = 'error';
      result.details.push(c('red', `local binary not found: ${def.command}`));
      result.fixes.push(`${def.command} does not exist on disk. Server will fail to launch.`);
    }
    return result;
  }

  // Heuristic 3: uvx / python — check pypi
  if (def.command === 'uvx' || def.command === 'uv') {
    const args = def.args || [];
    const pkg = args.find(a => typeof a === 'string' && !a.startsWith('-') && a !== 'run');
    if (pkg) {
      result.details.push(`pypi package: ${pkg}`);
      const data = await fetchJSON(`https://pypi.org/pypi/${encodeURIComponent(pkg)}/json`).catch(() => null);
      if (data) {
        result.status = 'ok';
        result.details.push(`latest: ${data.info && data.info.version}`);
      } else {
        result.status = 'warn';
        result.details.push(`not found on pypi (may be private or named differently)`);
      }
      return result;
    }
  }

  // Heuristic 4: http URL — try a HEAD ping
  if (def.url || (typeof def.command === 'string' && /^https?:\/\//.test(def.command))) {
    const url = def.url || def.command;
    result.details.push(`http endpoint: ${url}`);
    // Just verify resolution + 2xx/3xx response
    const ok = await new Promise((resolve) => {
      try {
        const req = https.request(url, { method: 'HEAD', timeout: 5000 }, (res) => {
          resolve(res.statusCode >= 200 && res.statusCode < 500);
        });
        req.on('error', () => resolve(false));
        req.on('timeout', () => { req.destroy(); resolve(false); });
        req.end();
      } catch (_) { resolve(false); }
    });
    if (ok) {
      result.status = 'ok';
    } else {
      result.status = 'error';
      result.fixes.push(`Endpoint ${url} unreachable.`);
    }
    return result;
  }

  // Fallback: can't tell
  result.status = 'unknown';
  result.details.push(c('dim', '(could not auto-diagnose — manual check needed)'));
  return result;
}

// ── List command: pull from index, show available servers ──────────
async function cmdList() {
  console.log(c('bold', `\n📚 Available MCP servers (linny006/mcp-servers-live)`));
  console.log(c('dim', `   Live index, refreshed every 15 minutes.\n`));
  const items = await fetchJSON(INDEX_URL);
  const withInstall = items
    .filter(i => i.install_info && i.install_info.install_cmd)
    .sort((a, b) => (b.stars || 0) - (a.stars || 0));
  console.log(c('bold', `  ⚡ ${withInstall.length} of ${items.length} have detected install commands (most-starred first)\n`));

  withInstall.slice(0, 30).forEach((item, i) => {
    const name = c('bold', item.name);
    const stars = c('yellow', `⭐${item.stars || 0}`);
    const kind = c('cyan', `[${item.install_info.install_kind}]`);
    console.log(`  ${(i + 1).toString().padStart(2)}. ${name} ${stars} ${kind}`);
    console.log(`      ${c('dim', (item.description || '').slice(0, 100))}`);
  });
  if (withInstall.length > 30) {
    console.log(c('dim', `\n  ... and ${withInstall.length - 30} more. See https://linny006.github.io/mcp-servers-live/popular/`));
  }
  console.log();
  console.log(c('bold', 'Browse full index in browser:'));
  console.log(c('cyan', '  https://linny006.github.io/mcp-servers-live/'));
}

// ── Check command: scan installed config ───────────────────────────
async function cmdCheck() {
  console.log(c('bold', `\n🩺 mcp-doctor v${VERSION}\n`));

  const configPath = findClaudeConfig();
  if (!configPath) {
    console.log(c('yellow', '⚠ Could not find claude_desktop_config.json'));
    console.log(c('dim', '  Looked in:'));
    if (process.platform === 'darwin') {
      console.log(c('dim', '    ~/Library/Application Support/Claude/claude_desktop_config.json'));
    } else if (process.platform === 'win32') {
      console.log(c('dim', '    %APPDATA%\\Claude\\claude_desktop_config.json'));
    } else {
      console.log(c('dim', '    ~/.config/Claude/claude_desktop_config.json'));
      console.log(c('dim', '    ~/.claude/claude_desktop_config.json'));
    }
    console.log();
    console.log(c('cyan', 'Run `mcp-doctor list` to browse available servers anyway.'));
    return;
  }

  console.log(c('cyan', `🔍 Reading ${configPath}`));
  const { servers, error } = parseServers(configPath);
  if (error) {
    console.log(c('red', `✗ ${error}`));
    process.exit(1);
  }

  const names = Object.keys(servers);
  if (!names.length) {
    console.log(c('yellow', '\n⚠ Config has no `mcpServers` entries.'));
    console.log(c('cyan', '\nRun `mcp-doctor list` to browse + install some.'));
    return;
  }

  console.log(c('green', `✓ Found ${names.length} configured server(s)\n`));
  console.log(c('bold', 'Running health checks...\n'));

  const results = await Promise.all(names.map((n) => checkServer(n, servers[n])));

  let ok = 0, warn = 0, err = 0, unk = 0;
  for (const r of results) {
    const icon = r.status === 'ok' ? c('green', '✅') :
                 r.status === 'warn' ? c('yellow', '⚠ ') :
                 r.status === 'error' ? c('red', '❌') : c('dim', '? ');
    const name = c('bold', r.name.padEnd(20));
    console.log(`  ${icon} ${name} ${c('dim', r.details.join(' · '))}`);
    if (r.status === 'ok') ok++;
    else if (r.status === 'warn') warn++;
    else if (r.status === 'error') err++;
    else unk++;
  }

  console.log();
  const summary = [
    ok > 0 ? c('green', `${ok} ok`) : null,
    warn > 0 ? c('yellow', `${warn} warning`) : null,
    err > 0 ? c('red', `${err} error`) : null,
    unk > 0 ? c('dim', `${unk} unknown`) : null,
  ].filter(Boolean).join(' · ');
  console.log(c('bold', `Summary: ${summary}`));

  const fixes = results.filter((r) => r.fixes.length);
  if (fixes.length) {
    console.log();
    console.log(c('bold', '🔧 Recommendations:'));
    for (const r of fixes) {
      console.log(`  ${c('yellow', r.name)}:`);
      for (const f of r.fixes) console.log(`    • ${f}`);
    }
  }
  console.log();
  console.log(c('dim', `Browse more servers: https://linny006.github.io/mcp-servers-live/`));
}

// ── Help ───────────────────────────────────────────────────────────
function cmdHelp() {
  console.log(`${c('bold', `mcp-doctor v${VERSION}`)}

Diagnose and discover Claude Desktop / Claude Code MCP servers.

${c('bold', 'Usage:')}
  ${c('cyan', 'mcp-doctor check')}      Run health checks on your configured servers
  ${c('cyan', 'mcp-doctor list')}       Show available MCP servers from the live index
  ${c('cyan', 'mcp-doctor help')}       Show this message

${c('bold', 'Quick start:')}
  ${c('cyan', 'npx github:linny006/mcp-doctor check')}

${c('bold', 'Where it reads your config:')}
  macOS:   ~/Library/Application Support/Claude/claude_desktop_config.json
  Windows: %APPDATA%\\Claude\\claude_desktop_config.json
  Linux:   ~/.config/Claude/claude_desktop_config.json (community)

${c('bold', 'Source:')}
  Data:   ${c('cyan', 'https://github.com/linny006/mcp-servers-live')}
  CLI:    ${c('cyan', 'https://github.com/linny006/mcp-doctor')}
`);
}

// ── Main ───────────────────────────────────────────────────────────
const cmd = (process.argv[2] || 'check').toLowerCase();
(async () => {
  try {
    if (cmd === 'check' || cmd === 'c') await cmdCheck();
    else if (cmd === 'list' || cmd === 'ls' || cmd === 'l') await cmdList();
    else if (cmd === 'help' || cmd === '-h' || cmd === '--help') cmdHelp();
    else { console.log(c('red', `Unknown command: ${cmd}\n`)); cmdHelp(); process.exit(1); }
  } catch (e) {
    console.error(c('red', `\n✗ ${e.message}`));
    if (process.env.DEBUG) console.error(e.stack);
    process.exit(1);
  }
})();

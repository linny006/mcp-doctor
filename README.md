<!--
SEO: mcp doctor, mcp server diagnostics, claude desktop config, mcp health check,
     mcp servers list, model context protocol cli, claude mcp install, mcp troubleshoot
-->

# mcp-doctor

> Diagnose your Claude Desktop / Claude Code MCP servers in 2 seconds. Discover new ones from a live index. CLI, no install.

[![Stars](https://img.shields.io/github/stars/linny006/mcp-doctor?style=for-the-badge&logo=github)](https://github.com/linny006/mcp-doctor/stargazers)
[![Source](https://img.shields.io/badge/data-live--every--15min-blue?style=for-the-badge)](https://github.com/linny006/mcp-servers-live)
[![License](https://img.shields.io/badge/license-MIT-green?style=for-the-badge)]()

```bash
npx github:linny006/mcp-doctor check
```

That's it. The CLI finds your `claude_desktop_config.json`, health-checks every configured MCP server, and tells you exactly what's broken and how to fix it.

---

## What it does

### `mcp-doctor check`

```
$ npx github:linny006/mcp-doctor check

🩺 mcp-doctor v0.1.0

🔍 Reading ~/Library/Application Support/Claude/claude_desktop_config.json
✓ Found 4 configured server(s)

Running health checks...

  ✅ filesystem           npm package: @modelcontextprotocol/server-filesystem · latest: 2026.1.14 · 5 days ago
  ⚠  github               npm package: @modelcontextprotocol/server-github · latest: 2025.4.8 · 414 days ago
  ❌ nonexistent          npm package: @fake/xyz · package not found on npm
  ❌ supabase-http        http endpoint unreachable: https://supabase-mcp.example.com/mcp

Summary: 1 ok · 1 warning · 2 error

🔧 Recommendations:
  github:
    • Package not updated in 414 days. May be unmaintained.
  nonexistent:
    • Package @fake/xyz not on npm. May be renamed/private. Check upstream repo.
  supabase-http:
    • Endpoint https://supabase-mcp.example.com/mcp unreachable.
```

For each server in your config, the tool figures out the transport (npx/uvx/pip/http) and verifies:

| Transport detected | Checked |
|---|---|
| **npm** (`npx @org/pkg`) | Package exists on npm registry, latest version, last published date |
| **pypi** (`uvx pkg`, `uv run`) | Package exists on PyPI, latest version |
| **http** (`url:` field) | Endpoint resolves with 2xx/3xx HEAD |
| **local binary** (`command: "/path/..."`) | File exists |
| anything else | Reported as `unknown` (manual check) |

If a server is older than 180 days on its package registry, it's flagged as a warning.

### `mcp-doctor list`

Browse the live index of MCP servers — auto-refreshed from GitHub every 15 minutes by [linny006/mcp-servers-live](https://github.com/linny006/mcp-servers-live).

```
$ npx github:linny006/mcp-doctor list

📚 Available MCP servers (linny006/mcp-servers-live)
   Live index, refreshed every 15 minutes.

  ⚡ 9 of 50 have detected install commands

   1. ruvnet/ruflo ⭐55808 [claude mcp add]
      🌊 The leading agent orchestration platform for Claude...
   2. autoworks-ai/autovault ⭐2 [npm install -g]
      Local-first vault for agent skills with MCP, validation, signing...
   3. Neurave9751/mcp-guard ⭐0 [pip install]
      Scan MCP servers for vulnerabilities to identify and fix security gaps
   ...

Browse full index in browser:
  https://linny006.github.io/mcp-servers-live/
```

## Quick start

```bash
# Health-check your installed MCP servers
npx github:linny006/mcp-doctor check

# Browse new servers to add
npx github:linny006/mcp-doctor list
```

No install, no `node_modules`, no globals. `npx` downloads, runs once, and exits.

## Where it looks for your config

| Platform | Path |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |
| Linux (community) | `~/.config/Claude/claude_desktop_config.json` or `~/.claude/claude_desktop_config.json` |

If you keep your config somewhere non-standard, you can set `$CLAUDE_CONFIG` (planned for v0.2).

## Requirements

- Node.js 18+ (`node --version`)

That's all. ~350 lines of vanilla Node, zero npm dependencies.

## Privacy

- No analytics, no phone-home, no telemetry
- Two HTTPS calls per run: pull our live index from raw.githubusercontent.com, and one HEAD/GET per server you have installed to check its registry/endpoint
- Open the source: [`index.js`](./index.js)

## Why this exists

Anyone who's set up MCP servers knows the pain: edit a JSON file, restart Claude Desktop, hope it works. If something's wrong you find out by clicking around — no error messages, no diagnostics.

`mcp-doctor check` gives you:
- ✅ exact status per server
- 📦 latest registry version (in case yours is stale)
- 🔧 actionable fix when something's broken
- 🔍 pointer to the live index when you want to add more

All in 2 seconds, no install.

## Related projects

- 🎯 **[cursor-rules-picker](https://github.com/linny006/cursor-rules-picker)** — companion CLI: pick + install a `.cursorrules` for your project
- 📊 **[mcp-servers-live](https://github.com/linny006/mcp-servers-live)** — the live MCP server index this CLI reads from
- 🌐 **[Browse all servers](https://linny006.github.io/mcp-servers-live/)** — searchable web view of the same data

## Contributing

PRs welcome. Common changes:

- **Add a transport detector**: extend `checkServer()` in `index.js` to recognize a new launcher pattern
- **Improve fix recommendations**: when a check fails, suggest a specific replacement from the live index
- **Add a command**: `add <name>`, `upgrade <name>`, `remove <name>` are all natural extensions

## License

MIT — see [LICENSE](./LICENSE)

# pitchapi-mcp

A local [MCP](https://modelcontextprotocol.io) server for [PitchAPI](https://pitchapi.dev): football results, shot-level
expected goals, lineups and event-derived analytics for 77 leagues, as nine read-only tools an assistant can call.

It runs on your machine over stdio. No hosted endpoint, no OAuth, no account beyond a PitchAPI key.

**The MCP server is part of the Pro and Data plans.** A free key can still call every data endpoint over HTTP; an MCP
request on a free key answers `403 PLAN_UPGRADE_REQUIRED` naming the feature. Nothing to reinstall after upgrading —
the same key works.

## Quick start

```bash
npx -y pitchapi-mcp
```

That is the whole install, provided `PITCHAPI_API_KEY` is in the environment and the key's plan includes the server.
Get a key at <https://pitchapi.dev/get-api-key>; Pro is €4.99 a month and Data €9.99.

## Client configuration

**Claude Desktop** — `claude_desktop_config.json` (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "pitchapi": {
      "command": "npx",
      "args": ["-y", "pitchapi-mcp"],
      "env": { "PITCHAPI_API_KEY": "pk_live_your_key" }
    }
  }
}
```

On Windows, wrap the command: `"command": "cmd"`, `"args": ["/c", "npx", "-y", "pitchapi-mcp"]`.

**Claude Code**:

```bash
claude mcp add pitchapi --env PITCHAPI_API_KEY=pk_live_your_key -- npx -y pitchapi-mcp
```

**Cursor** — `~/.cursor/mcp.json`, the same `mcpServers` shape as Claude Desktop.

**VS Code** — `.vscode/mcp.json`, which uses a `servers` key and expects the transport named:

```json
{
  "servers": {
    "pitchapi": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "pitchapi-mcp"],
      "env": { "PITCHAPI_API_KEY": "pk_live_your_key" }
    }
  }
}
```

## Tools

| Tool | Answers |
|---|---|
| `find_league` | Which competition? Returns opaque league ids from the 77-league catalogue |
| `list_matches` | What was played on a date, or across a competition's season |
| `get_match` | One fixture: sides, score, status, season, round, referee, stadium |
| `get_match_stats` | The box score: possession, shots, corners, fouls, cards, duels |
| `get_match_shots` | Every shot with coordinates and xG — the only source of goal times |
| `get_match_analytics` | xT, VAEP, PPDA, field tilt, xG chain, xG buildup, pass networks, momentum |
| `get_lineups` | Formations, XIs, benches, coaches — and whether they are confirmed |
| `get_live_match` | The live snapshot: clock, score, on-pitch XI, full event list |
| `get_metric_definition` | What a metric means, and where our definition differs from the usual one |

Plus one resource, `pitchapi://metrics`, carrying the same glossary as markdown for clients that expose resources to the
model.

`get_match_analytics` takes an `include` list — `team`, `players`, `network`, `momentum` — because those are four
independent endpoints. The default is `team` alone; each entry is one API request, and `players` and `network` are large.

## What it deliberately does not do

Written into the tool descriptions rather than discovered late:

- **No raw events and no heatmaps.** Both are large, and neither answers a question a chat window asks well.
- **No in-match chronology for a finished match.** No card minutes, no substitution minutes, no running score. Goal
  times come from the shotmap; the full timeline exists only while the match is live.
- **No league-wide aggregates.** No standings, no top scorers, no form tables.
- **No search over teams or players.** `/teams/{id}` and `/players/{id}` resolve an id you already hold.
- **No computation.** Every number is what the API returned. The server composes and trims; it never derives, averages
  or re-ranks.

## Plan limits

The server requires Pro or Data. Both are 1,200 requests a minute with no daily cap, 600 a minute on the live snapshot,
and the whole archive back to 2021. An MCP request on a free key answers `PLAN_UPGRADE_REQUIRED` naming the feature; a
season outside the plan answers the same code naming the season. The tools report either as a fact rather than
retrying.

A match that exists but was never rated returns no analytics. That is reported per requested part and does not fail the
call — the scoreline, shots and box score are still there.

## Configuration

| Variable | Required | Default |
|---|---|---|
| `PITCHAPI_API_KEY` | yes | — |
| `PITCHAPI_BASE_URL` | no | `https://api.pitchapi.dev` |

The key is sent as `X-API-KEY`, never in a query string, and is never logged or echoed into a tool result.

## Development

```bash
npm ci
npm run build
npm test            # unit, in-process protocol, and a real stdio end-to-end run
npm run typecheck
npm run check:package
```

`test/fixtures.ts` holds documents shaped like the API's own, including the fields this server drops — the drops are the
thing under test. `.github/workflows/contract.yml` runs daily against the live OpenAPI description to notice when those
shapes move.

Requires Node 20 or newer; the published tarball is plain ESM, built with `tsc`, no bundler.

## Licence

MIT. See [LICENSE](LICENSE).

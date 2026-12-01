# PitchAPI MCP Server — Implementation, Testing and Deployment Spec

Status: draft for implementation
Target release: `pitchapi-mcp@0.1.0`
Package: `pitchapi-mcp` (npm, unscoped — confirmed unclaimed on 2026-12-01)
Repository: `github.com/pitchapi/mcp` (public)
Registry name: `dev.pitchapi/mcp` (DNS-verified namespace)

---

## 1. Scope

A local **stdio** MCP server that exposes PitchAPI's football data to an LLM as a small
number of coarse, read-only tools.

### In scope
- Nine tools and one resource (section 3).
- A local process spawned by the MCP client (`npx -y pitchapi-mcp`).
- Payload shaping: every response is trimmed for a context window before it is returned.
- Plan/limit-aware error messages that a model can act on.

### Non-goals (v1)
- **No remote/HTTP MCP endpoint.** Deferred by decision; see section 8.3 for why, and what
  shape it must take if it is ever built (a separate service, never a route in the Go API).
- **No heatmaps.** Explicitly excluded.
- **No raw event feeds.** Explicitly excluded. See section 7 for what this costs.
- **No writes of any kind** — no webhook or export management, no billing.
- **No computation.** The server composes and trims API responses; it never derives,
  averages or ranks anything itself. A second analytics implementation that can disagree
  with the pipeline is a bug, not a feature.
- **No caching of match data beyond process lifetime** (section 6.4).

---

## 2. Transport and SDK

| Decision | Value | Why |
|---|---|---|
| Protocol era | MCP `2026-07-28` via SDK v2 | v1 (`@modelcontextprotocol/sdk`) is supported only until ~2027-01, so starting there is choosing a sunset |
| Package | `@modelcontextprotocol/server@^2.4.0` | v2 high-level server, separate from v1's monolithic SDK |
| stdio wiring | `serveStdio(factory)` from `@modelcontextprotocol/server/stdio` | It is the **only** wiring that serves both protocol eras. A hand-wired `McpServer` + `StdioServerTransport` serves the 2025 era only |
| Schema library | `zod@^4.2.0` | SDK v2 has Zod as a hard dependency, not a peer. Zod 3 schemas **throw** at `tools/list`; Zod 4.0–4.1 only warn |
| Node floor | `>=20` | The SDK's `engines`; note this is stricter than the `pitchapi` SDK's `>=18` |
| Build | `tsc` (no bundler) | Small CLI; bundling hides what `publint`/`attw` inspect |

### Hard constraints that produce silent failures

1. **stdout is the wire.** Nothing but MCP messages may be written to it. No `console.log`,
   `console.info`, `console.debug`, `process.stdout.write`. All logging goes to stderr.
   The SDK's own diagnostics default to `console`, and `console.debug` is a stdout alias —
   pass an explicit stderr logger to `McpServer`'s options or the first debug diagnostic
   poisons the stream.
2. **The shebang is load-bearing.** Line 1 of `src/index.ts` is `#!/usr/bin/env node`; CI
   asserts `head -1 dist/index.js`.
3. **EOF on stdin is the shutdown signal.** Let the event loop drain; do not call
   `process.exit()` mid-write. Handle `SIGINT`/`SIGTERM` only for a human or supervisor.
4. **`bin` must be an object with a name-matching key**: `{"bin": {"pitchapi-mcp": "./dist/index.js"}}`
   satisfies both of npx's resolution rules. A bare string works but relies on one rule only.

---

## 3. Tool surface

Nine tools. Every tool returns `content: [{type: "text", text: <JSON>}]`; `outputSchema` is
used **only** where the shape is small and stable (`get_match`, `get_metric_definition`).
For the large payloads an `outputSchema` buys nothing a model reads and turns schema drift
into a runtime validation error.

Common annotations: `{readOnlyHint: true, openWorldHint: true}`.

### 3.1 `find_league(query: string)`

- **Endpoint**: `GET /v1/leagues` (no search parameter exists — filter client-side over 77 rows).
- **Trimming**: return at most 8 hits, each `{id, name, country_code, seasons}`.
  Drop `image_url` and `is_free` (the latter is `true` for every row by construction).
- **Cache**: the catalogue in process memory for the process lifetime. The API's own handler
  runs 1 + 77 queries per uncached call; it is edge-cached for an hour, but a model may call
  this repeatedly.
- **Description must say**: ids are opaque and prefixed — `l_` league, `m_` match, `t_` team,
  `p_` player, `s_` shot.

### 3.2 `list_matches(...)`

Two modes, one tool.

| Param | Type | Applies to | Notes |
|---|---|---|---|
| `date` | `YYYY-MM-DD` | mode A | Returns every covered match that day |
| `league_id` | `l_XXXXXX` | mode B | Season-wide listing |
| `season` | string | mode B | e.g. `2025/2026`; the API defaults to the last season **with results** |
| `status` | `played \| upcoming \| all` | both | Default `played` |
| `from`, `to` | `YYYY-MM-DD` | mode B | **Optional client-side window.** The league route returns the whole season — 380 rows, ~131 KB — and has no matchweek parameter |
| `limit` | int 1–100 | both | Default 40. Response states `showing N of M` when truncated |

Trimming: `200 B/row`. Drop all six `image_url` values (≈45% of a row) and the root `date`
echo. Keep `id, date, time_utc, status, score_home, score_away, home_team{id,name},
away_team{id,name}` and `league{id,name}`.

**Known limitation to state in the description**: listing rows carry no `round_name`, so
"matchweek 11" cannot be resolved without fetching each match summary.

### 3.3 `get_match(match_id)`

- `GET /v1/matches/{id}` — 572 B raw, ~370 B trimmed.
- Drop the three `image_url` values. Keep everything else, including `season` (the field that
  explains a later 403), `round_name` (the only matchweek label in the API), `referee`, `stadium`.
- `status` in practice is `not_started | started | finished | canceled | awarded | postponed`.
  Do **not** validate against the OpenAPI enum, which lists only the first three.

### 3.4 `get_match_stats(match_id)`

- `GET /v1/matches/{id}/stats`.
- Included because box-score stats (possession, shots, corners, fouls) exist **only** here and
  in `/advanced` for rated matches. With events and heatmaps excluded, a non-rated match would
  otherwise have no team stats at all.

### 3.5 `get_match_shots(match_id)`

- `GET /v1/matches/{id}/shots` — 399 B/shot raw, 207 B trimmed (~5.5 KB at 26 shots).
- **Keep**: `player{id,name}, team_id, x, y, expected_goals, is_on_target, minute,
  minute_added, event_type, situation, is_own_goal, shot_type`.
- **Drop**: `id`, `player.position_id`, both `image_url`s, `keeper`, `goal_crossed_y`,
  `goal_crossed_z`, `blocked_x`, `blocked_y`, `expected_goals_on_target`, `is_saved_off_line`,
  `is_inside_box` (derivable).
- **Description must say**: this is the only in-scope source of "who scored and when" — a goal
  is a shot with `event_type: "Goal"`. It does not carry assists.
- Empty shotmap is a 200 with `periods: []`, never an error.

### 3.6 `get_match_analytics(match_id, include?)`

`include` is `("team" | "players" | "network" | "momentum")[]`, **default `["team"]`**.
One flag = one API request. The four routes are independent.

| Flag | Route | Raw | Trimmed | Answers |
|---|---|---|---|---|
| `team` | `/advanced` | 2.8 KB | ~2.2 KB | Pressing, territory, tempo, passing volume |
| `players` | `/advanced/players` | **25.7 KB** | ~12 KB | xG chain, xG buildup, xAG — **the only source of the first two** |
| `network` | `/advanced/network` | **21–32 KB** | 5–8 KB | Passing structure of the starting XI |
| `momentum` | `/momentum` | 2.6 KB | ~2 KB | The game's swing |

Rules:

- **`team` keeps**: `actions`, `possession_value.{xt_total, vaep_total}`,
  `passing.{passes, pass_accuracy, progressive_passes, key_passes, passes_into_box, crosses, assists}`,
  `carrying.{progressive_carries, carries_into_box, take_ons_won}`,
  `creation.{sca, gca, xag}`, `defending.{ppda, high_turnovers, counterpress_regains_5s, duels_won, interceptions, tackles}`,
  `territory.{possession_pct, field_tilt, box_entries}`, `tempo.{direct_speed, buildup_attacks, direct_attacks}`.
  Drop `passing.progressive_pass_distance`, `carrying.carry_distance`,
  `carrying.progressive_carry_distance`, `carrying.miscontrols`, `passing.switches`,
  `passing.through_balls`, `defending.opponent_passes`, `defending.challenges`,
  `defending.avg_defensive_action_x`, `territory.avg_action_x`, `creation.chances_created`
  (identical to `key_passes`), `creation.second_assists`, `sca_breakdown`.
- **`players` gets a `limit`** (default 10 of 26, max 26). The API returns them sorted by
  `possession_value.vaep_total` (or `actions`); returning the top N of *its* ranking is honest,
  ours would not be.
- **`network` keeps** `team`, `window.kind`, `centralization`, nodes `{player_id, name}` and
  edges reduced to `{from_id, to_id, passes}`, cut to the top 15 by weight. Drop all graph
  measures (`degree`, `strength`, `betweenness`, `clustering`).
- **`momentum`** decimates to ~30 points plus the peak minute. `points: []` is a legitimate 200.
- **Semantics that must be in the description**, or the model will misreport:
  `window.kind` is `first_substitution` — the network describes the starting XI, not 90 minutes —
  and `avg_x`/`avg_y` are where a player passed from, not their average position.

### 3.7 `get_lineups(match_id)`

- `GET /v1/matches/{id}/lineups` — 5.6 KB raw, 4.3 KB trimmed.
- Keep `formation`, `confirmed`, `coach.name`, and per player `player_id, name, shirt_number,
  position_id, is_captain`. Drop `pitch_x`, `pitch_y`, `image_url`, `lineup_type`
  (redundant with `confirmed`).
- **Description must say**: check `confirmed` before trusting an upcoming XI.
  `starters: null` means no lineup was ever published — that is not the same as a prediction.

### 3.8 `get_live_match(match_id)`

- `GET /v1/matches/{id}/live` — **46–57 KB raw, target ~10 KB**.
- Drop, in this order: per-player `stats` inside `lineups` (~34 KB — replace the XI with
  `on_pitch`), `stats_halves` (~10.6 KB), both `image_url`, `clock.elapsed_seconds`,
  `lineup_type`.
- Keep: `status`, `live`, `clock{period, minute, display}`, scores, teams, **`events[]` complete**
  (the only chronology the API has), `on_pitch[]` reduced to `{player_id, name, shirt_number, status}`,
  `stats[]` filtered to possession, shots, shots on target, xG, cards, corners, fouls, and
  `age_seconds`, `stale`.
- **Description must say**: the free plan allows 60 live requests per minute, so do not poll
  faster than every 10 s. Outside the live window the API returns `live: false` with no events.

### 3.9 `get_metric_definition(metric)`

- Answers from the same glossary that backs `pitchapi://metrics`, without a request.
- Exists because **resources are application-controlled**: many hosts never surface them to the
  model, so the glossary would be invisible in exactly the clients where it matters most.

### 3.10 Resource `pitchapi://metrics`

`registerResource("metrics", "pitchapi://metrics", {title, description, mimeType: "text/markdown"}, read)`,
returning `{contents: [{uri, mimeType, text}]}`. Content is the metric glossary: xG, xAG,
xG chain, xG buildup, VAEP, PV, PPDA, xT, field tilt, progressive passes, and where our
definition differs from the conventional one. Generate it from the same source the docs site
uses, and pin the copy at build time so the package does not fetch it at runtime.

---

## 4. Configuration

| Variable | Required | Default | Notes |
|---|---|---|---|
| `PITCHAPI_API_KEY` | yes | — | `pk_live_…` / `pk_test_…`. Same name the Python SDK reads. |
| `PITCHAPI_BASE_URL` | no | `https://api.pitchapi.dev` | Exists for tests and self-hosting, not for users. |

- Sent as `X-API-KEY`. **Never** as `?api_key=` — the API's access log records the full URI,
  which is why the live SSE route accepts the header only.
- Never echoed into a tool result, never logged, never included in an error message.
- A missing key is a startup error on stderr with a non-zero exit, not a tool error — the
  process cannot do useful work without it.
- Send `User-Agent: pitchapi-mcp/<version>` so agent traffic is distinguishable in the API's
  logs and metrics.

---

## 5. Error mapping

The API envelope is `{"error": {"code", "message"}}`. There is **no `request_id` field** —
the id is the `X-Request-Id` header.

| API code | HTTP | Tool behaviour |
|---|---|---|
| `ANALYTICS_UNAVAILABLE` | 404 | **Partial success.** The match exists but was never rated. Report which flags returned nothing; do not fail the tool |
| `RESOURCE_NOT_FOUND` | 404 | `isError: true`, and name the id shape so the model can retry with a real one |
| `PLAN_UPGRADE_REQUIRED` | 403 | `isError: true`, quoting the API message — it names the refused season and the oldest free one |
| `INVALID_PARAMETER` | 400 | `isError: true`; this is a client bug, so say which argument was wrong |
| `UNAUTHORIZED` | 401 | `isError: true`; tells the user to set `PITCHAPI_API_KEY` |
| `RATE_LIMIT_EXCEEDED` | 429 | `isError: true` with `Retry-After`; instruct one retry at most |
| `DAILY_QUOTA_EXCEEDED` | 429 | `isError: true`; the free daily cap resets 00:00 UTC, so retrying today will not help |
| `LIVE_UNAVAILABLE` | 503 | `isError: true`; live data is not configured on this deployment |
| `SUBSCRIPTION_SUSPENDED` | 403 | `isError: true`; the key is valid but billing is not |
| `INTERNAL_SERVER_ERROR` | 500 | `isError: true`, retry once with backoff |

Rules:

- **A tool handler cannot produce a protocol-level error.** The SDK converts everything it
  throws — including a thrown `ProtocolError` — into an `isError: true` result. So the choice
  is never "which channel", only "how good is the message". Every message names the fix.
- **A 429 must never surface as a transport error.** Several MCP clients treat one as a dead
  server and stop calling tools for the session.
- Schema validation failures never reach the handler; the SDK returns
  `Input validation error: …` and the model may correct itself.
- Consider `maxToolInputElements` on the server options: it caps combined array/object
  elements in one `arguments` payload and rejects oversized calls before the schema runs.

---

## 6. Behaviour and limits

0. **The server is a Pro and Data feature.** Enforced by the API, not by this package:
   `middleware.MCPGate` refuses any request whose `User-Agent` starts with `pitchapi-mcp/`
   when the key's tier is Free, answering `403 PLAN_UPGRADE_REQUIRED` with a message naming
   the feature and linking to the plans. It sits directly after auth and before the rate
   limiter, so a refusal costs the customer no quota, and it counts every MCP request in
   `pitchapi_mcp_requests_total{tier,result}` — the only usage signal a locally-run server
   can give.
   This is a product boundary, not a security boundary: a stdio server runs on the
   customer's machine, so the client identifies itself and nothing stops a determined free
   key from sending another `User-Agent`. What it buys is a real entitlement for anything
   using the published package, and a measurable one.
1. **Plan window.** Free keys read the current season and the previous one. As of 2026-12-01
   that is 2025/2026 and 2026/2027 for fall-spring leagues, 2025 and 2026 for calendar-year
   leagues. Seasons *after* the window are also free, because fixtures are published early.
2. **Budget the server must respect.** Free: 600 req/min, 15,000/day, 60 live/min. A full
   `get_match_analytics` with all four flags is 4 requests; a league-wide sweep is seconds of
   a day's quota. The tool descriptions state per-call cost; the server never fans out
   unprompted.
3. **No automatic retries** except a single retry on `INTERNAL_SERVER_ERROR` with backoff.
4. **Caching**: the league catalogue only, for the process lifetime. Nothing else — a tool
   that silently returns yesterday's match is worse than a slow one.
5. **`limit` defaults** are deliberately small (40 rows, 10 players) and every truncation is
   reported to the model as `showing N of M`.

---

## 7. What v1 deliberately cannot do

Recording this so the tool descriptions do not over-promise:

- **In-match chronology for a finished match**: no card minutes, no substitution minutes, no
  goal sequence, no running score. Only `/events` has them, and live `events[]` disappears
  once the match leaves the live window.
- **Goal times** only via the shotmap, and **never assists** for a finished match.
- **League-wide questions**: no standings, no top-scorer list, no team form.
- **Matchweek**: listing rows carry no `round_name`.
- **Team or player browsing**: `/teams/{id}` and `/players/{id}` resolve an id you already hold;
  there is no search.

---

## 8. Implementation plan

### 8.1 Repository layout

```
pitchapi/mcp
├── .github/workflows/{ci.yml,release.yml}
├── openapi/openapi.yaml        # copy of the API spec, re-copied on contract change
├── src/
│   ├── index.ts                # bin entry: shebang, env, serveStdio(factory)
│   ├── server.ts               # createServer(api): tool + resource registration
│   ├── client.ts               # thin API client over fetch: base URL, X-API-KEY, UA, errors
│   ├── trim.ts                 # pure payload-shaping functions, one per tool
│   ├── errors.ts               # error.code -> actionable message
│   └── glossary.md             # pinned metric definitions (also the resource body)
├── test/
│   ├── trim.test.ts            # fixtures -> expected shapes
│   ├── server.test.ts          # InMemoryTransport against a stub client
│   └── stdio.test.ts           # spawns dist/index.js against a local fixture server
└── package.json, tsconfig.json, README.md, RELEASING.md
```

`client.ts` is deliberately **not** a dependency on the published `pitchapi` TS SDK: the SDK is
typed for the full API surface, while this server needs six paths and its own trimming. Sharing
it would couple an MCP release to an SDK release for no benefit.

### 8.2 Milestones

| # | Deliverable | Exit criteria |
|---|---|---|
| M1 | Repo, build, CI skeleton | `npm run build` emits `dist/` with a shebang; `publint` + `attw --profile esm-only` clean |
| M2 | `client.ts` + `errors.ts` | Every error code in section 5 maps to a message naming the fix; unit-tested |
| M3 | `trim.ts` for all 8 data tools | Fixtures captured once from the live API; each trim asserts a byte budget ceiling |
| M4 | Server registration, 9 tools + resource | `tools/list` snapshot test; every `inputSchema` root is an object |
| M5 | stdio E2E | Real binary answers `tools/list` and one tool call over a spawned process |
| M6 | Docs + publish | README with client config for Claude Desktop, Cursor, VS Code; `0.1.0` on npm with provenance |

### 8.3 Remote endpoint — explicitly deferred

If it is ever built, it must be a **separate service** (`pitchapi/mcp-remote`, small container)
that speaks MCP to the client and plain HTTPS to `api.pitchapi.dev`. Not a route in the Go API:
that would put a new protocol surface inside a middleware order that AGENTS.md documents as
load-bearing, behind a 30 s `WriteTimeout` that already broke one streaming feature. Reasons for
deferring: remote MCP's auth story is OAuth 2.1, we have `X-API-KEY`, and many clients accept one
or the other but not both; and none of the directory listings that matter require a hosted server.

---

## 9. Testing

### 9.1 Layers

| Layer | What it proves | Network |
|---|---|---|
| Unit — `trim.ts` | Payload shaping, field drops, byte ceilings | none |
| Unit — `errors.ts` | Every code maps to an actionable message | none |
| In-process — `server.test.ts` | Schemas advertised correctly, handlers wired, `isError` semantics | none |
| stdio E2E — `stdio.test.ts` | The real binary speaks the protocol; no stdout poison; shebang present | local fixture server only |
| Contract — scheduled | The six paths we call still exist and still carry the fields we read | live spec only |

### 9.2 Specific assertions worth having

- `tools.every(t => t.inputSchema.type === "object")`.
- A **snapshot of `tools/list`**, so a description or schema regression is a visible diff.
- `tools/list` includes all nine names, and every description that takes an id mentions the id format.
- A schema rejection returns `isError: true` and the handler never ran.
- `get_match_analytics` with `["team","network"]` against an unrated match returns **success**
  with a per-flag note, not `isError`.
- A 429 from the stub returns `isError: true` containing `Retry-After`, never a thrown error.
- Byte ceilings: `get_live_match` trimmed < 15 KB; `get_match_analytics(["all"])` trimmed < 40 KB.

### 9.3 E2E without network

`PITCHAPI_BASE_URL` points the spawned process at a local `node:http` server serving captured
fixtures. The client under test is `Client` from `@modelcontextprotocol/client` with
`StdioClientTransport`, spawning `process.execPath dist/index.js`. This catches, in one test,
a stray `console.log`, a missing shebang and an import-time crash.

### 9.4 Contract test

A scheduled job (daily, not per-PR) fetches `https://pitchapi.dev/openapi.json` and asserts that
`/v1/leagues`, `/v1/date/{date}`, `/v1/leagues/{id}/matches`, `/v1/matches/{id}`,
`/v1/matches/{id}/stats`, `/v1/matches/{id}/shots`, `/v1/matches/{id}/lineups`,
`/v1/matches/{id}/live`, `/v1/matches/{id}/advanced`, `/v1/matches/{id}/advanced/players`,
`/v1/matches/{id}/advanced/network`, `/v1/matches/{id}/momentum` all exist. A silent removal is
otherwise a runtime 404 for every user.

### 9.5 CI gates

```
npm run build
head -1 dist/index.js | grep -q '^#!/usr/bin/env node'
npm test
npx publint
npx attw --pack . --profile esm-only
npm pack --dry-run     # file list contains dist/index.js + dist/index.d.ts, nothing from src/ or test/
```

Node matrix: 20 and 24 (20 is the `engines` floor, 24 is what trusted publishing needs).

---

## 10. Deployment and distribution

### 10.1 npm publish

Trusted publishing (OIDC), no token — the same configuration as `pitchapi/sdk-typescript`.

| Setting | Value |
|---|---|
| Workflow | `release.yml` |
| Environment | `npm` |
| Allowed actions | **`npm publish`, not stage-only** |
| Trigger | `git tag v0.1.0 && git push origin v0.1.0` |

Constraints from lived experience:
- `repository.url` in `package.json` must match the GitHub repo exactly, or publish fails `ENEEDAUTH`.
- A new trusted publisher expires if it does not complete a successful publish within **two days**.
- CI needs Node ≥ 22.14 and npm ≥ 11.5.1; the release workflow runs Node 24 and asserts the CLI version.
- Provenance is automatic under OIDC for a public repo — no `--provenance` flag.

### 10.2 MCP Registry

`server.json` with `name: "dev.pitchapi/mcp"` and `mcpName` in `package.json` **identical**.
`description` is capped at 100 characters.

- **DNS auth is required** for that namespace: a TXT record on the **apex** `pitchapi.dev`
  (`v=MCPv1; k=ed25519; p=<base64 pubkey>`). GitHub device login can only publish
  `io.github.*`, not an org namespace.
- Generate the Ed25519 key with OpenSSL ≥ 3.0 — macOS LibreSSL fails.
- HTTP auth (`.well-known`) is a worse fit here: the registry fetches from Google Cloud, and the
  origin's ufw rules allow only Cloudflare ranges.
- `mcp-publisher validate` before `publish`; pin the publisher version and verify the release with cosign.

### 10.3 Directories (in order)

1. **Glama** — indexes the GitHub repo; the badge it returns is the entry format for punkpeye's list.
2. **punkpeye/awesome-mcp-servers** → `### 🏃 Sports` row, with the Glama badge.
3. **public-apis** → the `### MCP Servers` row (`Name | Description | Auth | Transport | Install`),
   `Install` linking only to listings that resolve.
4. Smithery and PulseMCP, which ingest from the registry.

### 10.4 Docs site (separate repo)

- A `/docs/mcp` page, added through the page registry in `web/src/lib/docs/pages.ts` — not as a
  hand-written route, because that registry builds the sidebar, search index, sitemap and `llms.txt`
  and asserts uniqueness at build time.
- Client config snippets for Claude Desktop, Cursor and VS Code, each a copy-paste block.
- An entry in `llms.txt` so an assistant can discover the server without a human reading the page.

### 10.5 Observability

stdio servers have no server side. The only signal is the `User-Agent: pitchapi-mcp/<version>`
on every request, visible in the API's nginx log and joinable to API metrics. Ship it from
`0.1.0` — retrofitting it later leaves the first release invisible.

---

## 11. Bugs found during the research (out of MCP scope, worth fixing separately)

1. **Extra-time shots are dropped.** `Encoder.Shots` emits only `FirstHalf`, `SecondHalf` and
   `Unknown` buckets, while the Opta shot extractor writes `FirstHalfExtra`/`SecondHalfExtra`.
   A cup final's extra-time winner is invisible in `/shots`. Data loss, not a formatting choice.
2. **`?status=` (empty) is accepted as `played`** by `ParseMatchStatusFilter`, while
   `openapi/openapi.yaml` states empty is rejected. The spec is wrong, or the code is.
3. **The Python SDK README says every error carries `request_id`.** The envelope has no such
   field; it is the `X-Request-Id` response header. Documentation fix in a published package.

---

## 12. Open questions

1. Does `registerResource`'s `cacheHint` apply usefully to a static glossary, or should the
   glossary simply be inlined in the tool descriptions?
2. Should `get_match_stats` also be reachable from `get_match` behind a flag, now that both
   exist? Current answer: no — flags on `get_match_analytics` earn their place because the four
   routes answer one question; `get_match` and `get_match_stats` answer two.
3. Which free-tier guard bites first for a heavy agent session in practice — 600/min or
   15,000/day — and should the server warn before either is exhausted?

---

## 13. Delivery record

Implemented in this repository against `@modelcontextprotocol/server` 2.4.0. Where the
code disagrees with the sections above, the code is what shipped; the disagreements are
listed here rather than silently left in the spec.

### Where the implementation departs from this document

1. **There is no `logger` option on `McpServer` in SDK v2.** Section 2's advice to "pass an
   explicit stderr logger to `McpServer`'s options" describes an API that does not exist.
   The rule that matters still holds and is enforced instead by construction: this package
   never calls `console.*`, and the only writes are `process.stderr.write` in `index.ts`.
   The SDK's own `.mjs` output contains no runtime `console.log` (the two hits in the
   published package are inside a JSDoc comment), and `console.warn` goes to stderr anyway.
2. **`outputSchema` is declared only on `get_metric_definition`.** Section 3 says
   `get_match` too. A probe against 2.4.0 showed that a handler whose `structuredContent`
   violates its schema has its *entire* result replaced with
   `Output validation error: …`, `isError: true` — the model loses the data, not just the
   typing. `get_match` has fourteen nullable fields for a 370-byte payload, so the schema
   would buy nothing and risk exactly that.
3. **An all-`ANALYTICS_UNAVAILABLE` analytics call is a success.** Section 5 says to fail
   when nothing comes back; section 9.2 says `["team","network"]` on an unrated match must
   succeed. Resolved in favour of 9.2: a match that exists but was never rated is a fact,
   and failing it invites a retry that fails identically. A 403, a 429, a 404 or a network
   fault still fails the call, and the distinction is in `server.ts`.
4. **Shots are returned as one chronological list, not the API's period buckets.** Each
   shot keeps its `period`, extra time included, because "when did the goal happen" is the
   question the tool exists to answer.
5. **A league listing carries the league once at the root**, not on every row — that is
   what `/leagues/{id}/matches` returns, and `/date/{date}` is the only listing whose rows
   need their own league.
6. **`node --test`-free testing**: vitest, and the contract test is `scripts/contract.mjs`
   rather than a workflow-only script so it can be run by hand.
7. **No `attw`.** The package is a CLI with a `bin` and no `exports` or `main`, so attw has
   no entrypoint to check. `publint` plus an asserted tarball file list (in `ci.yml`)
   covers the same ground.

### Verified against the live API

`node scripts/contract.mjs` passes against `https://pitchapi.dev/openapi.json`: all twelve
paths exist and all seven schemas still carry every field `src/trim.ts` reads. Note that
the spec's paths are relative to `servers[0].url` (`https://api.pitchapi.dev/v1`), so
`/v1` is *not* part of the `paths` keys.

The stdio end-to-end test asserts the `User-Agent` (`pitchapi-mcp/<version>`) and the
`X-API-KEY` header on every request the binary makes, which is the only observability a
stdio server can have.

### The plan gate, added after the first release

`MCPGate` in `internal/middleware/mcp.go`, mounted in the data-route group of
`internal/api/router.go`, with the message and the tier predicate that every other
entitlement already uses (`middleware.IsPaidTier`, never `tier == "pro"`). The client-side
half is one line: `describeError` for `PLAN_UPGRADE_REQUIRED` now quotes the API's message
and stops there. The previous version appended "free keys read the current season…", which
was correct for a refused season and wrong for a refused feature.

### Still open from section 12

1. `cacheHint` on the static glossary was not set: `resources/read` results default to
   `ttlMs: 0`, and a bundled markdown document gains nothing from a cache the client
   cannot persist across processes. Revisit if a host turns out to re-read it per turn.
2. `get_match_stats` remains a separate tool; no flag was added to `get_match`.
3. No pre-emptive warning before the 600/min or 15,000/day guard. The server reports the
   limit when the API refuses (`Retry-After` quoted verbatim) rather than tracking a local
   budget it cannot see the other users of — the key may be shared with a dashboard.

#!/usr/bin/env node
/**
 * The contract test. Daily, not per pull request.
 *
 * This server reads twelve routes and a fixed handful of fields in each. If a
 * route is renamed or a field is dropped, the failure for every user is a
 * runtime 404 or a payload of nulls — silent, because nothing in this
 * repository talks to the live API at test time.
 *
 * No dependencies: it runs on the global `fetch` in Node 20+.
 *
 *     node scripts/contract.mjs [base-url]
 */

const BASE = process.argv[2] ?? 'https://pitchapi.dev';

/**
 * The paths this server calls, and why each one matters. Written without the
 * `/v1` prefix: the spec's paths are relative to `servers[0].url`, which is
 * `https://api.pitchapi.dev/v1`.
 */
const PATHS = [
  ['/leagues', 'find_league'],
  ['/date/{date}', 'list_matches, date mode'],
  ['/leagues/{id}/matches', 'list_matches, league mode'],
  ['/matches/{id}', 'get_match'],
  ['/matches/{id}/stats', 'get_match_stats'],
  ['/matches/{id}/shots', 'get_match_shots'],
  ['/matches/{id}/lineups', 'get_lineups'],
  ['/matches/{id}/live', 'get_live_match'],
  ['/matches/{id}/advanced', 'get_match_analytics: team'],
  ['/matches/{id}/advanced/players', 'get_match_analytics: players'],
  ['/matches/{id}/advanced/network', 'get_match_analytics: network'],
  ['/matches/{id}/momentum', 'get_match_analytics: momentum'],
];

/**
 * Fields read by `src/trim.ts`. A field missing here means a trim silently
 * produces `undefined`, which is the worst failure shape: a plausible payload
 * with a hole in it.
 */
const SCHEMAS = [
  ['Match', ['id', 'league', 'season', 'home_team', 'away_team', 'status', 'score_home', 'score_away', 'round_name']],
  ['Shot', ['x', 'y', 'expected_goals', 'is_on_target', 'minute', 'event_type', 'situation', 'shot_type', 'player', 'team_id']],
  ['MomentumPoint', ['minute', 'value']],
  ['Momentum', ['match_id', 'points']],
  ['LineupSide', ['formation', 'confirmed', 'starters', 'subs']],
  ['MatchStats', ['match_id', 'home_team', 'away_team', 'periods']],
  ['LiveSnapshot', ['match_id', 'status', 'live', 'clock', 'events', 'stats', 'on_pitch']],
];

const failures = [];

async function main() {
  const response = await fetch(`${BASE}/openapi.json`, { headers: { accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(`${BASE}/openapi.json answered HTTP ${String(response.status)}`);
  }
  const spec = await response.json();

  for (const [path, usedBy] of PATHS) {
    if (spec.paths?.[path]?.get === undefined) {
      failures.push(`missing GET ${path} (used by ${usedBy})`);
    }
  }

  for (const [name, fields] of SCHEMAS) {
    const schema = spec.components?.schemas?.[name];
    if (schema === undefined) {
      failures.push(`missing schema ${name}`);
      continue;
    }
    for (const field of fields) {
      if (schema.properties?.[field] === undefined) {
        failures.push(`schema ${name} no longer has "${field}"`);
      }
    }
  }

  if (failures.length > 0) {
    console.error(`contract broken against ${BASE}:`);
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(`contract holds against ${BASE}: ${String(PATHS.length)} paths, ${String(SCHEMAS.length)} schemas`);
}

await main();

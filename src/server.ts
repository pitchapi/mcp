import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import type { ApiClient } from './client.js';
import { ApiError, describeError } from './errors.js';
import { GLOSSARY_MARKDOWN, lookupMetric } from './glossary.js';
import {
  findLeague,
  trimDateMatches,
  trimLeagueMatches,
  trimLineups,
  trimLive,
  trimMatch,
  trimMomentum,
  trimNetwork,
  trimPlayerAnalytics,
  trimShots,
  trimStats,
  trimTeamAnalytics,
} from './trim.js';
import type {
  AdvancedNetworkResponse,
  AdvancedPlayersResponse,
  AdvancedTeamsResponse,
  DateResponse,
  LeagueMatchesResponse,
  LeaguesListResponse,
  LineupsResponse,
  LiveResponse,
  MatchResponse,
  MatchStatsResponse,
  MomentumResponse,
  ShotsResponse,
} from './api-types.js';
import { VERSION } from './version.js';

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

/** Compact JSON: indentation is pure token cost to a model. */
function ok(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value) }] };
}

function fail(err: unknown): ToolResult {
  return { content: [{ type: 'text', text: describeError(err) }], isError: true };
}

const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const;

const INSTRUCTIONS = `PitchAPI serves football data for 77 leagues: fixtures, results, shot-level expected goals, lineups, box-score
stats and advanced analytics derived from the raw event feed. Everything here is read-only.

Ids are opaque tokens: a one-letter prefix and exactly six base62 characters — m_ match, l_ league, t_ team, p_ player,
s_ shot. Never construct one; get it from find_league or list_matches.

There is no search over teams or players, no standings and no top-scorer list. Resolving a league name starts with
find_league; resolving a date or a competition's season starts with list_matches; everything else starts with a match id.

A match that was never rated returns ANALYTICS_UNAVAILABLE for analytics but still has a scoreline, shots and box-score
stats. Report that limit rather than retrying. For a finished match, goal times come from get_match_shots (a goal is a
shot with event_type "Goal"); there is no event-level chronology outside the live window.`;

/**
 * Builds one server instance. `serveStdio` calls this per connection, so
 * nothing registered here may hold per-connection state — the league
 * catalogue cache below is per factory invocation, deliberately.
 */
export function createServer(api: ApiClient): McpServer {
  const server = new McpServer(
    { name: 'pitchapi', version: VERSION },
    {
      capabilities: { tools: {}, resources: {} },
      instructions: INSTRUCTIONS,
      // Our arguments are a handful of scalars. A payload with hundreds of
      // elements is a confused model, not a request worth spending a request on.
      maxToolInputElements: 64,
    },
  );

  // The catalogue is 77 rows and costs the API 1 + 77 queries when it is not
  // edge-cached. A model may call find_league repeatedly in one conversation,
  // and the catalogue changes between seasons, not between calls.
  let catalogue: Promise<LeaguesListResponse> | undefined;
  const loadCatalogue = (): Promise<LeaguesListResponse> => {
    catalogue ??= api.get<LeaguesListResponse>('/v1/leagues');
    // A failed fetch must not poison the cache for the rest of the session.
    catalogue.catch(() => {
      catalogue = undefined;
    });
    return catalogue;
  };

  server.registerTool(
    'find_league',
    {
      title: 'Find a league',
      description:
        'Search the 77-league catalogue by name or country code and get opaque league ids (l_XXXXXX) for list_matches. ' +
        'The API has no search endpoint, so this filters the catalogue locally. League names repeat across countries — ' +
        'Premier League is England, Russia, Egypt and Canada — so check country_code. Each hit lists the seasons the ' +
        'league has matches for, which is what list_matches accepts.',
      inputSchema: z.object({
        query: z
          .string()
          .min(1)
          .describe('Part of a league name, or a three-letter country code such as ENG, ESP, ITA, GER. Case-insensitive.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ query }) => {
      try {
        const document = await loadCatalogue();
        return ok(findLeague(document.leagues, query));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'list_matches',
    {
      title: 'List matches',
      description:
        'Fixtures and results, either for one date (date) or across a league season (league_id, optionally season). ' +
        'Give exactly one of date or league_id.\n\n' +
        'The league form returns the whole season — 380 rows for a top flight — so pass from/to to ask for a window; ' +
        'they are applied before limit. Rows carry no round_name, so "matchweek 11" cannot be resolved without fetching ' +
        'each match with get_match. status defaults to played; use upcoming for fixtures and all for both.\n\n' +
        'Free keys read the current season and the previous one; older seasons answer PLAN_UPGRADE_REQUIRED.',
      inputSchema: z.object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('UTC date, YYYY-MM-DD. Every covered match played that day.'),
        league_id: z.string().regex(/^l_[0-9A-Za-z]{6}$/).optional().describe('League id from find_league, e.g. l_0aB3xZ.'),
        season: z
          .string()
          .optional()
          .describe('Season label for the league form: "2025/2026" for a European league, "2026" for a calendar-year one. Defaults to the last season with results.'),
        status: z.enum(['played', 'upcoming', 'all']).default('played').describe('Match status filter.'),
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Earliest date to include, YYYY-MM-DD. League form only.'),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Latest date to include, YYYY-MM-DD. League form only.'),
        limit: z.number().int().min(1).max(100).default(40).describe('Maximum rows to return.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ date, league_id, season, status, from, to, limit }) => {
      if ((date === undefined) === (league_id === undefined)) {
        return fail(
          new ApiError(
            'INVALID_PARAMETER',
            'give exactly one of date or league_id',
            0,
          ),
        );
      }
      try {
        if (date !== undefined) {
          const document = await api.get<DateResponse>(`/v1/date/${date}`, { status });
          return ok(trimDateMatches(document, limit));
        }
        const document = await api.get<LeagueMatchesResponse>(`/v1/leagues/${league_id ?? ''}/matches`, {
          season,
          status,
        });
        return ok(trimLeagueMatches(document, { limit, from, to }));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_match',
    {
      title: 'Get a match',
      description:
        'One match summary by match id (m_XXXXXX): both sides, the score, status, kickoff in UTC, the season, the round ' +
        'name — the only matchweek label this API has — plus referee and stadium. Start here after list_matches.',
      inputSchema: z.object({
        match_id: z.string().regex(/^m_[0-9A-Za-z]{6}$/).describe('Match id, e.g. m_0aB3xZ.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ match_id }) => {
      try {
        return ok(trimMatch(await api.get<MatchResponse>(`/v1/matches/${match_id}`)));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_match_stats',
    {
      title: 'Get match team stats',
      description:
        'The box score for one match id (m_XXXXXX): possession, shots, shots on target, corners, fouls, cards, passes, ' +
        'duels — the provider’s team figures, grouped as the provider groups them. This is the only source of these ' +
        'numbers for a match that was never rated for analytics, so it is the right first call when a question is about ' +
        'who dominated.',
      inputSchema: z.object({
        match_id: z.string().regex(/^m_[0-9A-Za-z]{6}$/).describe('Match id, e.g. m_0aB3xZ.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ match_id }) => {
      try {
        return ok(trimStats(await api.get<MatchStatsResponse>(`/v1/matches/${match_id}/stats`)));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_match_shots',
    {
      title: 'Get every shot',
      description:
        'Every shot of one match id (m_XXXXXX), with pitch coordinates, expected goals, situation and outcome, in one ' +
        'chronological list carrying its period (extra time included). This is the only source of "who scored and when" for a finished match: a goal is a ' +
        'shot with event_type "Goal". It carries no assists, and an empty shotmap is a real answer for competitions covered ' +
        'without shot-level detail.',
      inputSchema: z.object({
        match_id: z.string().regex(/^m_[0-9A-Za-z]{6}$/).describe('Match id, e.g. m_0aB3xZ.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ match_id }) => {
      try {
        return ok(trimShots(await api.get<ShotsResponse>(`/v1/matches/${match_id}/shots`)));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_match_analytics',
    {
      title: 'Get advanced analytics',
      description:
        'Analytics derived from the raw event feed for one match id (m_XXXXXX), in four independent parts selected by ' +
        'include. Each entry is one API request; the default is ["team"] alone, which answers most "how did they play" questions.\n\n' +
        'team — team rollups: xT, VAEP, possession, PPDA, field tilt, tempo, passing volume. ~2 KB.\n' +
        'players — per-player rollups, and the ONLY source of xG chain and xG buildup. Sorted by the API on ' +
        'possession_value.vaep_total. Large: ~12 KB for the top 10.\n' +
        'network — the pass graph of each starting eleven. Large: ~5-8 KB. Two things are easy to get wrong: the window ' +
        'closes at each team’s first substitution, so it is not the full ninety minutes, and node avg_x/avg_y are where a ' +
        'player passed FROM, not their average position.\n' +
        'momentum — the minute-by-minute pressure curve as one signed series, positive favouring home. ~2 KB. Some matches ' +
        'carry none.\n\n' +
        'A match that was never rated returns ANALYTICS_UNAVAILABLE per part. Parts are independent, so the result reports ' +
        'which ones came back and which did not rather than failing the call: the scoreline and shots still exist for such a ' +
        'match. Nothing here is computed by this server — the numbers are the pipeline’s.',
      inputSchema: z.object({
        match_id: z.string().regex(/^m_[0-9A-Za-z]{6}$/).describe('Match id, e.g. m_0aB3xZ.'),
        include: z
          .array(z.enum(['team', 'players', 'network', 'momentum']))
          .min(1)
          .default(['team'])
          .describe('Which parts to fetch. One part = one API request; players and network are large.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(26)
          .default(10)
          .describe('How many players to return when include contains "players". The API’s ranking is kept.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ match_id, include, limit }) => {
      const wanted = [...new Set(include)];
      const parts: Record<string, unknown> = {};
      const unavailable: Record<string, string> = {};
      // A gap in the data ("never rated") is a fact the model can act on; a
      // plan refusal or a bad id is a failure. Only the second fails the call.
      let fatal: string | undefined;

      await Promise.all(
        wanted.map(async (part) => {
          try {
            switch (part) {
              case 'team':
                parts['team'] = trimTeamAnalytics(
                  await api.get<AdvancedTeamsResponse>(`/v1/matches/${match_id}/advanced`),
                );
                return;
              case 'players':
                parts['players'] = trimPlayerAnalytics(
                  await api.get<AdvancedPlayersResponse>(`/v1/matches/${match_id}/advanced/players`),
                  limit,
                );
                return;
              case 'network':
                parts['network'] = trimNetwork(
                  await api.get<AdvancedNetworkResponse>(`/v1/matches/${match_id}/advanced/network`),
                );
                return;
              case 'momentum':
                parts['momentum'] = trimMomentum(
                  await api.get<MomentumResponse>(`/v1/matches/${match_id}/momentum`),
                );
                return;
            }
          } catch (err) {
            const message = describeError(err);
            unavailable[part] = message;
            if (!(err instanceof ApiError && err.code === 'ANALYTICS_UNAVAILABLE')) {
              fatal ??= message;
            }
          }
        }),
      );

      if (Object.keys(parts).length === 0 && fatal !== undefined) {
        return fail(new Error(fatal));
      }

      const result: Record<string, unknown> = { match_id, include: wanted, ...parts };
      if (Object.keys(unavailable).length > 0) {
        result['unavailable'] = unavailable;
      }
      if (Object.keys(parts).length === 0) {
        // Everything asked for was an analytics gap. This is a successful
        // answer — the match exists, the analytics do not — and failing it
        // would invite a retry that fails identically.
        result['note'] =
          'This match exists but was never rated, so none of the requested parts are available. The scoreline, shots ' +
          'and team stats are still there: ask for get_match, get_match_shots or get_match_stats instead.';
      }
      return ok(result);
    },
  );

  server.registerTool(
    'get_lineups',
    {
      title: 'Get lineups',
      description:
        'Both teams’ formations, starting eleven, bench, coach and captain for a match id (m_XXXXXX). Check `confirmed` ' +
        'before trusting an upcoming XI: false means it is a prediction, not a team sheet. `starters: null` means no lineup ' +
        'was ever published, which is different again. Shirt numbers are strings because that is how the source stores them.',
      inputSchema: z.object({
        match_id: z.string().regex(/^m_[0-9A-Za-z]{6}$/).describe('Match id, e.g. m_0aB3xZ.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ match_id }) => {
      try {
        return ok(trimLineups(await api.get<LineupsResponse>(`/v1/matches/${match_id}/lineups`)));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_live_match',
    {
      title: 'Get the live snapshot',
      description:
        'The current state of a match id (m_XXXXXX) that is in play: clock, score, who is on the pitch, the full event ' +
        'list (the only chronology this API has: goals with assists, cards and substitutions, each with its minute), and ' +
        'a short set of team stats.\n\n' +
        'The free plan allows 60 live requests per minute, so do not poll faster than every 10 seconds. Outside the live ' +
        'window the answer is live: false with no events — for a finished match, get_match_shots carries the goal minutes. ' +
        'age_seconds and stale say how old the snapshot is; stale means the provider has not been heard from recently.',
      inputSchema: z.object({
        match_id: z.string().regex(/^m_[0-9A-Za-z]{6}$/).describe('Match id, e.g. m_0aB3xZ.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ match_id }) => {
      try {
        return ok(trimLive(await api.get<LiveResponse>(`/v1/matches/${match_id}/live`)));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    'get_metric_definition',
    {
      title: 'Explain a metric',
      description:
        'What a metric means and where our definition differs from the conventional one — xG, xGOT, xAG, xG chain, xG ' +
        'buildup, xT, VAEP, PV, PPDA, field tilt, progressive passes, progressive carries, key passes, direct speed, high ' +
        'turnovers, the pass network and momentum. Answers from a glossary bundled with the server: no API request, no ' +
        'quota. Call this before explaining a number to a user, because several of these are not what the widely used ' +
        'definition says.',
      inputSchema: z.object({
        metric: z
          .string()
          .min(1)
          .describe('A metric name or field, e.g. "ppda", "xg_chain", "field tilt", "vaep".'),
      }),
      outputSchema: z.object({
        metric: z.string(),
        title: z.string(),
        field: z.string(),
        definition: z.string(),
      }),
      annotations: READ_ONLY,
    },
    async ({ metric }) => {
      const { match, available } = lookupMetric(metric);
      if (match === null) {
        return fail(
          new Error(`no glossary entry for "${metric}". This glossary covers: ${available.join(', ')}.`),
        );
      }
      const payload = {
        metric,
        title: match.title,
        field: match.key,
        definition: match.body,
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        structuredContent: payload,
      };
    },
  );

  server.registerResource(
    'metrics',
    'pitchapi://metrics',
    {
      title: 'Metric glossary',
      description:
        'Every metric this API serves: how it is computed, and where our definition differs from the conventional one.',
      mimeType: 'text/markdown',
    },
    (uri) => {
      return Promise.resolve({
        contents: [{ uri: uri.href, mimeType: 'text/markdown', text: GLOSSARY_MARKDOWN }],
      });
    },
  );

  return server;
}

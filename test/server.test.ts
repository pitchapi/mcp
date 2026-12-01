import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';

import { ApiClient } from '../src/client.js';
import { createServer } from '../src/server.js';

import {
  dateDoc,
  leaguesDoc,
  leagueMatchesDoc,
  lineupsDoc,
  liveDoc,
  matchDoc,
  momentumDoc,
  networkDoc,
  playersAdvancedDoc,
  shotsDoc,
  statsDoc,
  teamsAdvancedDoc,
} from './fixtures.js';

const BASE = 'https://api.example.test';

/** m_000002 exists but was never rated: analytics 404s, everything else answers. */
const UNRATED = 'm_000002';

type Route = () => Response;

function routeFor(path: string): Route {
  const advancedUnavailable = () =>
    json({ error: { code: 'ANALYTICS_UNAVAILABLE', message: 'no analytics for this match' } }, 404);

  if (path.endsWith('/advanced')) {
    return path.includes(UNRATED) ? advancedUnavailable : () => json({ data: teamsAdvancedDoc() });
  }
  if (path.endsWith('/advanced/players')) {
    return path.includes(UNRATED) ? advancedUnavailable : () => json({ data: playersAdvancedDoc() });
  }
  if (path.endsWith('/advanced/network')) {
    return path.includes(UNRATED) ? advancedUnavailable : () => json({ data: networkDoc() });
  }
  if (path.endsWith('/momentum')) {
    return path.includes(UNRATED) ? advancedUnavailable : () => json({ data: momentumDoc() });
  }
  if (path.endsWith('/stats')) {
    return () => json({ data: statsDoc() });
  }
  if (path.endsWith('/shots')) {
    return () => json({ data: shotsDoc() });
  }
  if (path.endsWith('/lineups')) {
    return () => json({ data: lineupsDoc() });
  }
  if (path.endsWith('/live')) {
    return () => json({ data: liveDoc() });
  }
  if (path.endsWith('/matches')) {
    return () => json({ data: leagueMatchesDoc() });
  }
  if (path.startsWith('/v1/leagues/')) {
    return () => json({ data: leaguesDoc() });
  }
  if (path === '/v1/leagues') {
    return () => json({ data: leaguesDoc() });
  }
  if (path.startsWith('/v1/date/')) {
    return () => json({ data: dateDoc() });
  }
  if (path.startsWith('/v1/matches/')) {
    return () => json({ data: matchDoc() });
  }
  return () => json({ error: { code: 'RESOURCE_NOT_FOUND', message: `no stub for ${path}` } }, 404);
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

interface Harness {
  client: Client;
  /** Every path requested, in order. */
  requests: string[];
  close: () => Promise<void>;
}

const open: Harness[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((h) => h.close()));
});

async function harness(override?: (url: URL) => Response | undefined): Promise<Harness> {
  const requests: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    requests.push(url.pathname);
    const overridden = override?.(url);
    if (overridden !== undefined) {
      return overridden;
    }
    return routeFor(url.pathname)();
  }) as typeof globalThis.fetch;

  const api = new ApiClient({ apiKey: 'pk_test_abc', baseUrl: BASE, fetch: fetchImpl, retryDelayMs: 0 });
  const server = createServer(api);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0.0.0' });

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  const result: Harness = {
    client,
    requests,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
  open.push(result);
  return result;
}

function textOf(result: { content?: unknown; isError?: boolean }): string {
  const content = result.content as { type: string; text?: string }[] | undefined;
  const first = content?.[0];
  if (first?.type !== 'text' || first.text === undefined) {
    throw new Error(`expected one text block, got ${JSON.stringify(result)}`);
  }
  return first.text;
}

describe('tools/list', () => {
  it('advertises exactly the nine tools, with an object schema on each', async () => {
    const { client } = await harness();
    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual([
      'find_league',
      'get_lineups',
      'get_live_match',
      'get_match',
      'get_match_analytics',
      'get_match_shots',
      'get_match_stats',
      'get_metric_definition',
      'list_matches',
    ]);

    for (const tool of tools) {
      const schema = tool.inputSchema as { type?: string; properties?: Record<string, unknown> };
      expect(schema.type, `${tool.name} input schema`).toBe('object');
      expect(schema.properties, `${tool.name} has properties`).toBeDefined();
      expect(tool.description ?? '', `${tool.name} description`).not.toBe('');
      expect(tool.annotations?.readOnlyHint, `${tool.name} is read-only`).toBe(true);
    }
  });

  it('names the id format on every tool that takes one', async () => {
    const { client } = await harness();
    const { tools } = await client.listTools();
    const takesMatchId = tools.filter((t) =>
      Object.prototype.hasOwnProperty.call((t.inputSchema as { properties?: object }).properties ?? {}, 'match_id'),
    );
    expect(takesMatchId).toHaveLength(6);
    for (const tool of takesMatchId) {
      expect(tool.description ?? '', `${tool.name} names m_`).toContain('m_');
    }
  });

  it('matches the committed snapshot, so a description change is a visible diff', async () => {
    const { client } = await harness();
    const { tools } = await client.listTools();
    // Order-insensitive on purpose: the SDK's registration order is not part of
    // the contract, the content is.
    const normalised = [...tools].sort((a, b) => a.name.localeCompare(b.name));
    await expect(JSON.stringify(normalised, null, 2)).toMatchFileSnapshot('./__snapshots__/tools.json');
  });
});

describe('find_league', () => {
  it('returns trimmed hits', async () => {
    const { client } = await harness();
    const text = textOf(await client.callTool({ name: 'find_league', arguments: { query: 'Premier' } }));
    const parsed = JSON.parse(text) as { returned: number; leagues: { name: string; country_code: string }[] };
    expect(parsed.returned).toBe(4);
    expect(parsed.leagues.map((l) => l.country_code)).toContain('ENG');
    expect(text).not.toContain('image_url');
  });

  it('fetches the catalogue once per session, however often it is asked', async () => {
    const { client, requests } = await harness();
    await client.callTool({ name: 'find_league', arguments: { query: 'Premier' } });
    await client.callTool({ name: 'find_league', arguments: { query: 'Liga' } });
    await client.callTool({ name: 'find_league', arguments: { query: 'A' } });
    expect(requests.filter((p) => p === '/v1/leagues')).toHaveLength(1);
  });

  it('turns a rate limit into an error result rather than a transport failure', async () => {
    const { client } = await harness((url) =>
      url.pathname === '/v1/leagues'
        ? json({ error: { code: 'RATE_LIMIT_EXCEEDED', message: 'rate limit exceeded' } }, 429, { 'retry-after': '17' })
        : undefined,
    );
    const result = await client.callTool({ name: 'find_league', arguments: { query: 'Premier' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('17 seconds');
  });

  it('rejects an empty query before the handler runs', async () => {
    const { client, requests } = await harness();
    const result = await client.callTool({ name: 'find_league', arguments: { query: '' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Input validation error');
    expect(requests).toHaveLength(0);
  });
});

describe('list_matches', () => {
  it('answers a date', async () => {
    const { client } = await harness();
    const parsed = JSON.parse(
      textOf(await client.callTool({ name: 'list_matches', arguments: { date: '2026-11-30' } })),
    ) as { mode: string; showing: number };
    expect(parsed.mode).toBe('date');
    expect(parsed.showing).toBe(2);
  });

  it('answers a league window and applies the limit', async () => {
    const { client } = await harness();
    const parsed = JSON.parse(
      textOf(
        await client.callTool({
          name: 'list_matches',
          arguments: { league_id: 'l_000001', from: '2026-12-01', to: '2026-12-31', limit: 5 },
        }),
      ),
    ) as { mode: string; showing: number; total: number; note: string };
    expect(parsed.mode).toBe('league');
    expect(parsed.showing).toBe(5);
    expect(parsed.total).toBe(30);
    expect(parsed.note).toContain('Showing 5 of 30');
  });

  it('refuses a call with neither mode, and one with both', async () => {
    const { client, requests } = await harness();
    const neither = await client.callTool({ name: 'list_matches', arguments: {} });
    expect(neither.isError).toBe(true);
    expect(textOf(neither)).toContain('exactly one of date or league_id');

    const both = await client.callTool({
      name: 'list_matches',
      arguments: { date: '2026-11-30', league_id: 'l_000001' },
    });
    expect(both.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
});

describe('get_match', () => {
  it('returns the trimmed summary', async () => {
    const { client } = await harness();
    const parsed = JSON.parse(
      textOf(await client.callTool({ name: 'get_match', arguments: { match_id: 'm_000001' } })),
    ) as { round_name: string; season: string };
    expect(parsed.round_name).toBe('Round 13');
    expect(parsed.season).toBe('2026/2027');
  });

  it('rejects an id that is not a match id, without reaching the API', async () => {
    const { client, requests } = await harness();
    const result = await client.callTool({ name: 'get_match', arguments: { match_id: 'l_000001' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Input validation error');
    expect(requests).toHaveLength(0);
  });

  it('explains a 404 with the id shape instead of echoing the status', async () => {
    const { client } = await harness((url) =>
      url.pathname === '/v1/matches/m_000009'
        ? json({ error: { code: 'RESOURCE_NOT_FOUND', message: 'match not found' } }, 404)
        : undefined,
    );
    const result = await client.callTool({ name: 'get_match', arguments: { match_id: 'm_000009' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('m_');
    expect(textOf(result)).toContain('find_league');
  });
});

describe('get_match_stats and get_match_shots', () => {
  it('keeps format_type on stats and flattens the shotmap', async () => {
    const { client } = await harness();
    const stats = JSON.parse(
      textOf(await client.callTool({ name: 'get_match_stats', arguments: { match_id: 'm_000001' } })),
    ) as { periods: { groups: { items: { format_type: string }[] }[] }[] };
    expect(stats.periods[0]?.groups[0]?.items[0]?.format_type).toBe('integer');

    const shots = JSON.parse(
      textOf(await client.callTool({ name: 'get_match_shots', arguments: { match_id: 'm_000001' } })),
    ) as { count: number; shots: { minute: number; event_type: string }[] };
    expect(shots.count).toBe(5);
    expect(shots.shots.filter((s) => s.event_type === 'Goal').map((s) => s.minute)).toEqual([78, 103]);
  });
});

describe('get_match_analytics', () => {
  it('defaults to the team rollup alone', async () => {
    const { client, requests } = await harness();
    const parsed = JSON.parse(
      textOf(await client.callTool({ name: 'get_match_analytics', arguments: { match_id: 'm_000001' } })),
    ) as { include: string[]; team: unknown };
    expect(parsed.include).toEqual(['team']);
    expect(parsed.team).toBeDefined();
    expect(requests).toEqual(['/v1/matches/m_000001/advanced']);
  });

  it('fetches one route per flag', async () => {
    const { client, requests } = await harness();
    const parsed = JSON.parse(
      textOf(
        await client.callTool({
          name: 'get_match_analytics',
          arguments: { match_id: 'm_000001', include: ['team', 'players', 'network', 'momentum'], limit: 5 },
        }),
      ),
    ) as { players: { showing: number }; network: { networks: unknown[] }; momentum: { peak: { minute: number } } };
    expect(requests.sort()).toEqual([
      '/v1/matches/m_000001/advanced',
      '/v1/matches/m_000001/advanced/network',
      '/v1/matches/m_000001/advanced/players',
      '/v1/matches/m_000001/momentum',
    ]);
    expect(parsed.players.showing).toBe(5);
    expect(parsed.network.networks).toHaveLength(1);
    expect(parsed.momentum.peak.minute).toBe(64);
  });

  it('reports an unrated match as a partial success, not a failure', async () => {
    const { client } = await harness();
    const result = await client.callTool({
      name: 'get_match_analytics',
      arguments: { match_id: UNRATED, include: ['team', 'network'] },
    });
    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(textOf(result)) as { unavailable: Record<string, string>; note: string };
    // Requests run concurrently, so the map's order is not part of the contract.
    expect(Object.keys(parsed.unavailable).sort()).toEqual(['network', 'team']);
    expect(parsed.unavailable['team']).toContain('never rated');
    expect(parsed.note).toContain('scoreline');
  });

  it('still succeeds when every requested part is a gap, because the match exists', async () => {
    const { client } = await harness();
    const result = await client.callTool({
      name: 'get_match_analytics',
      arguments: { match_id: UNRATED, include: ['team'] },
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('get_match_shots');
  });

  it('fails when the reason is not an analytics gap', async () => {
    const { client } = await harness((url) =>
      url.pathname === '/v1/matches/m_000001/advanced'
        ? json({ error: { code: 'PLAN_UPGRADE_REQUIRED', message: 'season 2019/2020 is not included' } }, 403)
        : undefined,
    );
    const result = await client.callTool({
      name: 'get_match_analytics',
      arguments: { match_id: 'm_000001', include: ['team'] },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('2019/2020');
  });

  it('rejects an unknown flag', async () => {
    const { client, requests } = await harness();
    const result = await client.callTool({
      name: 'get_match_analytics',
      arguments: { match_id: 'm_000001', include: ['heatmaps'] },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Input validation error');
    expect(requests).toHaveLength(0);
  });
});

describe('get_lineups and get_live_match', () => {
  it('carries the confirmed flag and a null lineup through', async () => {
    const { client } = await harness();
    const parsed = JSON.parse(
      textOf(await client.callTool({ name: 'get_lineups', arguments: { match_id: 'm_000001' } })),
    ) as { home: { confirmed: boolean }; away: { confirmed: boolean; starters: unknown } };
    expect(parsed.home.confirmed).toBe(true);
    expect(parsed.away.confirmed).toBe(false);
    expect(parsed.away.starters).toBeNull();
  });

  it('returns a compact live document with the events intact', async () => {
    const { client } = await harness();
    const text = textOf(await client.callTool({ name: 'get_live_match', arguments: { match_id: 'm_000001' } }));
    const parsed = JSON.parse(text) as { live: boolean; events: { type: string }[] };
    expect(parsed.live).toBe(true);
    expect(parsed.events).toHaveLength(2);
    expect(text).not.toContain('lineups');
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThan(15_000);
  });

  it('reports a 503 from an unconfigured deployment as an error with a cause', async () => {
    const { client } = await harness((url) =>
      url.pathname === '/v1/matches/m_000001/live'
        ? json({ error: { code: 'LIVE_UNAVAILABLE', message: 'live is not configured' } }, 503)
        : undefined,
    );
    const result = await client.callTool({ name: 'get_live_match', arguments: { match_id: 'm_000001' } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('not enabled');
  });
});

describe('the glossary', () => {
  it('serves the resource as markdown', async () => {
    const { client } = await harness();
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(['pitchapi://metrics']);

    const read = await client.readResource({ uri: 'pitchapi://metrics' });
    const first = read.contents[0];
    expect(first?.mimeType).toBe('text/markdown');
    const markdown = 'text' in (first ?? {}) ? (first as { text: string }).text : '';
    expect(markdown).toContain('## ');
    expect(markdown).toContain('PPDA');
    expect(Buffer.byteLength(markdown, 'utf8')).toBeGreaterThan(2_000);
  });

  it('answers the tool from the same glossary, with structured content', async () => {
    const { client, requests } = await harness();
    const result = await client.callTool({ name: 'get_metric_definition', arguments: { metric: 'xg_chain' } });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as { field: string; definition: string };
    expect(structured.field).toBe('xg_chain');
    expect(structured.definition).toContain('possession chain');
    expect(requests).toHaveLength(0);
  });

  it('accepts a loose name and names the alternatives when it cannot match', async () => {
    const { client } = await harness();
    const loose = await client.callTool({ name: 'get_metric_definition', arguments: { metric: 'Expected Threat' } });
    expect((loose.structuredContent as { field: string }).field).toBe('xt_total');

    const missing = await client.callTool({ name: 'get_metric_definition', arguments: { metric: 'zonal marking' } });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain('ppda');
  });
});
